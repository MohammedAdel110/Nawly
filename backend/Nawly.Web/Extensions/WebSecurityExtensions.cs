using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Security.Claims;
using System.Text;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.IdentityModel.Tokens;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Web.Extensions;

public static class WebSecurityExtensions
{
    private const string FallbackDevSecret = "Nawly-Dev-JWT-Signing-Key-Change-In-Production-2026!";

    public static IServiceCollection AddWebSecurityServices(
        this IServiceCollection services,
        IConfiguration configuration,
        IHostEnvironment? environment = null)
    {
        services.AddHttpContextAccessor();
        services.Replace(ServiceDescriptor.Scoped<ICurrentUser, HttpCurrentUser>());

        services.Configure<ForwardedHeadersOptions>(options =>
        {
            options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
            options.ForwardLimit = 2;

            // Trust RFC1918 container/reverse-proxy hops (Nginx/Caddy/Docker bridge) + loopback
            options.KnownIPNetworks.Add(new System.Net.IPNetwork(IPAddress.Parse("10.0.0.0"), 8));
            options.KnownIPNetworks.Add(new System.Net.IPNetwork(IPAddress.Parse("172.16.0.0"), 12));
            options.KnownIPNetworks.Add(new System.Net.IPNetwork(IPAddress.Parse("192.168.0.0"), 16));
        });

        var isDevelopment = environment?.IsDevelopment() == true;
        var secret = configuration["Jwt:SecretKey"];
        if (isDevelopment)
        {
            if (string.IsNullOrWhiteSpace(secret) || Encoding.UTF8.GetByteCount(secret) < 32)
                secret = FallbackDevSecret;
        }
        else if (string.IsNullOrWhiteSpace(secret) ||
                 Encoding.UTF8.GetByteCount(secret) < 32 ||
                 string.Equals(secret, FallbackDevSecret, StringComparison.Ordinal) ||
                 secret.Contains("CHANGE_ME", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException(
                "Jwt:SecretKey must be explicitly configured with a unique secret of at least 32 bytes in non-development environments.");
        }

        var issuer = configuration["Jwt:Issuer"] ?? "Nawly.Api";
        var audience = configuration["Jwt:Audience"] ?? "Nawly.Clients";
        var signingKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secret));

        services
            .AddAuthentication(options =>
            {
                options.DefaultAuthenticateScheme = JwtBearerDefaults.AuthenticationScheme;
                options.DefaultChallengeScheme = JwtBearerDefaults.AuthenticationScheme;
                options.DefaultScheme = JwtBearerDefaults.AuthenticationScheme;
            })
            .AddJwtBearer(options =>
            {
                options.RequireHttpsMetadata = environment is not null && !environment.IsDevelopment();
                options.SaveToken = false;
                options.TokenValidationParameters = new TokenValidationParameters
                {
                    ValidateIssuer = true,
                    ValidIssuer = issuer,
                    ValidateAudience = true,
                    ValidAudience = audience,
                    ValidateIssuerSigningKey = true,
                    IssuerSigningKey = signingKey,
                    ValidateLifetime = true,
                    ClockSkew = TimeSpan.FromSeconds(30),
                    NameClaimType = ClaimTypes.NameIdentifier,
                    RoleClaimType = ClaimTypes.Role
                };

                options.Events = new JwtBearerEvents
                {
                    OnMessageReceived = context =>
                    {
                        var accessToken = context.Request.Query["access_token"];
                        var path = context.HttpContext.Request.Path;
                        if (!string.IsNullOrEmpty(accessToken) && path.StartsWithSegments("/hubs"))
                            context.Token = accessToken;

                        return Task.CompletedTask;
                    },
                    OnTokenValidated = context =>
                    {
                        // Defense-in-depth: MFA challenge tokens are already cryptographically isolated via audience ("{Audience}.mfa")
                        // and must never authenticate regular API endpoints or SignalR hubs.
                        if (string.Equals(context.Principal?.FindFirstValue("mfa_challenge"), "true", StringComparison.OrdinalIgnoreCase))
                        {
                            context.Fail("MFA challenge tokens cannot be used to authenticate API requests.");
                            return Task.CompletedTask;
                        }

                        var revocationCache = context.HttpContext.RequestServices.GetService<ISessionRevocationCache>();
                        if (revocationCache is null)
                            return Task.CompletedTask;

                        var rawUserId = context.Principal?.FindFirstValue(ClaimTypes.NameIdentifier)
                                        ?? context.Principal?.FindFirstValue(JwtRegisteredClaimNames.Sub);
                        if (!Guid.TryParse(rawUserId, out var userId))
                            return Task.CompletedTask;

                        DateTimeOffset? issuedAt = null;
                        var rawIatMs = context.Principal?.FindFirstValue("iat_ms");
                        if (long.TryParse(rawIatMs, out var iatMs))
                            issuedAt = DateTimeOffset.FromUnixTimeMilliseconds(iatMs);
                        else if (long.TryParse(context.Principal?.FindFirstValue(JwtRegisteredClaimNames.Iat), out var iatSeconds))
                            issuedAt = DateTimeOffset.FromUnixTimeSeconds(iatSeconds);
                        else if (context.SecurityToken is Microsoft.IdentityModel.JsonWebTokens.JsonWebToken jsonWebToken)
                        {
                            var tokenTime = jsonWebToken.IssuedAt != default ? jsonWebToken.IssuedAt : jsonWebToken.ValidFrom;
                            if (tokenTime != default)
                                issuedAt = new DateTimeOffset(DateTime.SpecifyKind(tokenTime, DateTimeKind.Utc));
                        }
                        else if (context.SecurityToken is JwtSecurityToken jwt && jwt.ValidFrom != default)
                        {
                            issuedAt = new DateTimeOffset(DateTime.SpecifyKind(jwt.ValidFrom, DateTimeKind.Utc));
                        }

                        if (revocationCache.IsTokenRevoked(userId, issuedAt))
                            context.Fail("Session has been revoked or account is suspended.");

                        return Task.CompletedTask;
                    }
                };
            });

        services.AddAuthorizationBuilder()
            .AddPolicy("Customer", policy => policy.RequireRole(RoleNames.Customer))
            .AddPolicy("VendorOwner", policy => policy.RequireRole(RoleNames.StoreOwner))
            .AddPolicy("VendorStaff", policy => policy.RequireRole(RoleNames.StoreStaff))
            .AddPolicy("VendorOwnerAccess", policy => policy.RequireRole(
                RoleNames.StoreOwner,
                RoleNames.AdminSuper,
                RoleNames.AdminOperations))
            .AddPolicy("VendorOrderAccess", policy => policy.RequireRole(
                RoleNames.StoreOwner,
                RoleNames.StoreStaff,
                RoleNames.AdminSuper,
                RoleNames.AdminOperations))
            .AddPolicy("VendorAccess", policy => policy.RequireRole(
                RoleNames.StoreOwner,
                RoleNames.StoreStaff,
                RoleNames.AdminSuper,
                RoleNames.AdminOperations))
            .AddPolicy("Courier", policy => policy.RequireRole(RoleNames.Courier))
            .AddPolicy("Admin", policy => policy.RequireRole(
                RoleNames.AdminSuper,
                RoleNames.AdminOperations,
                RoleNames.AdminFinance,
                RoleNames.AdminSupport))
            .AddPolicy("AdminSuperOnly", policy => policy.RequireRole(RoleNames.AdminSuper))
            .AddPolicy("AdminOps", policy => policy.RequireRole(
                RoleNames.AdminSuper,
                RoleNames.AdminOperations))
            .AddPolicy("AdminFinanceAccess", policy => policy.RequireRole(
                RoleNames.AdminSuper,
                RoleNames.AdminFinance))
            .AddPolicy("AdminSupportAccess", policy => policy.RequireRole(
                RoleNames.AdminSuper,
                RoleNames.AdminOperations,
                RoleNames.AdminSupport));

        var allowedOrigins = configuration.GetSection("Cors:AllowedOrigins").Get<string[]>();
        if (allowedOrigins is null || allowedOrigins.Length == 0)
        {
            allowedOrigins = isDevelopment
                ? ["http://localhost:4200", "https://localhost:4200"]
                : [];
        }

        services.AddCors(options =>
        {
            options.AddPolicy("NawlyCors", policy =>
            {
                policy.WithOrigins(allowedOrigins)
                    .AllowAnyHeader()
                    .AllowAnyMethod()
                    .AllowCredentials();
            });
        });

        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.OnRejected = async (context, token) =>
            {
                context.HttpContext.Response.ContentType = "application/problem+json";
                var problem = new ProblemDetails
                {
                    Status = StatusCodes.Status429TooManyRequests,
                    Title = "common.rate_limited",
                    Detail = "Too many requests. Please wait a moment before retrying.",
                    Type = "https://httpstatuses.io/429",
                    Instance = context.HttpContext.Request.Path.Value
                };
                problem.Extensions["code"] = "common.rate_limited";
                problem.Extensions["traceId"] = context.HttpContext.TraceIdentifier;
                await context.HttpContext.Response.WriteAsJsonAsync(problem, cancellationToken: token);
            };

            options.AddPolicy("auth-otp", httpContext =>
                RateLimitPartition.GetFixedWindowLimiter(
                    GetClientIpPartitionKey(httpContext),
                    _ => new FixedWindowRateLimiterOptions
                    {
                        PermitLimit = environment?.IsDevelopment() == true ? 25 : 5,
                        Window = TimeSpan.FromMinutes(5),
                        QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                        QueueLimit = 0,
                        AutoReplenishment = true
                    }));

            options.AddPolicy("auth-login", httpContext =>
                RateLimitPartition.GetFixedWindowLimiter(
                    GetClientIpPartitionKey(httpContext),
                    _ => new FixedWindowRateLimiterOptions
                    {
                        PermitLimit = environment?.IsDevelopment() == true ? 50 : 10,
                        Window = TimeSpan.FromMinutes(5),
                        QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                        QueueLimit = 0,
                        AutoReplenishment = true
                    }));

            options.AddPolicy("pin-verify", httpContext =>
                RateLimitPartition.GetFixedWindowLimiter(
                    GetPinVerifyPartitionKey(httpContext),
                    _ => new FixedWindowRateLimiterOptions
                    {
                        PermitLimit = environment?.IsDevelopment() == true ? 15 : 5,
                        Window = TimeSpan.FromMinutes(5),
                        QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                        QueueLimit = 0,
                        AutoReplenishment = true
                    }));

            options.AddPolicy("kyc-upload", httpContext =>
                RateLimitPartition.GetFixedWindowLimiter(
                    $"kyc:{GetClientIpPartitionKey(httpContext)}",
                    _ => new FixedWindowRateLimiterOptions
                    {
                        // Anonymous applicants need ~2 documents; allow a few retries, then throttle hard.
                        PermitLimit = environment?.IsDevelopment() == true ? 30 : 6,
                        Window = TimeSpan.FromMinutes(15),
                        QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                        QueueLimit = 0,
                        AutoReplenishment = true
                    }));

            options.AddPolicy("media-upload", httpContext =>
                RateLimitPartition.GetFixedWindowLimiter(
                    $"media:{GetGeneralApiPartitionKey(httpContext)}",
                    _ => new FixedWindowRateLimiterOptions
                    {
                        PermitLimit = 30,
                        Window = TimeSpan.FromMinutes(5),
                        QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                        QueueLimit = 0,
                        AutoReplenishment = true
                    }));

            options.AddPolicy("general-api", httpContext =>
                RateLimitPartition.GetFixedWindowLimiter(
                    GetGeneralApiPartitionKey(httpContext),
                    _ => new FixedWindowRateLimiterOptions
                    {
                        PermitLimit = 600,
                        Window = TimeSpan.FromMinutes(1),
                        QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                        QueueLimit = 0,
                        AutoReplenishment = true
                    }));
        });

        return services;
    }

    public static string GetPinVerifyPartitionKey(HttpContext context)
    {
        var actorKey = GetGeneralApiPartitionKey(context);
        var targetId = TryResolveNormalizedRouteId(context, "orderId")
            ?? TryResolveNormalizedRouteId(context, "deliveryId");

        return targetId is not null
            ? $"pin:{actorKey}:{targetId}"
            : actorKey;
    }

    private static string? TryResolveNormalizedRouteId(HttpContext context, string routeKey)
    {
        if (!context.Request.RouteValues.TryGetValue(routeKey, out var rawValue) || rawValue is null)
            return null;

        var rawText = rawValue.ToString()?.Trim();
        if (string.IsNullOrWhiteSpace(rawText))
            return null;

        // Canonicalize GUIDs (lowercase "D" format) so format/case variations (e.g., "N" or uppercase)
        // cannot bypass the per-order / per-delivery brute-force rate limit.
        return Guid.TryParse(rawText, out var parsedGuid)
            ? parsedGuid.ToString("D")
            : rawText.ToLowerInvariant();
    }

    private static string GetClientIpPartitionKey(HttpContext context)
        => context.Connection.RemoteIpAddress?.ToString() ?? "unknown";

    private static string GetGeneralApiPartitionKey(HttpContext context)
    {
        if (context.User.Identity?.IsAuthenticated == true)
        {
            var userId = context.User.FindFirstValue(ClaimTypes.NameIdentifier)
                ?? context.User.FindFirstValue("sub");
            if (!string.IsNullOrWhiteSpace(userId))
                return $"user:{userId}";
        }

        return $"ip:{GetClientIpPartitionKey(context)}";
    }
}
