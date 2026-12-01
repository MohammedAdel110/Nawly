using System.Diagnostics.Metrics;
using Microsoft.EntityFrameworkCore;
using Microsoft.OpenApi;
using Nawly.Persistence.Contexts;
using Scalar.AspNetCore;

namespace Nawly.Web.Extensions;

public static class NawlyMetrics
{
    public static readonly Meter Meter = new("Nawly.Platform", "1.0.0");
    public static readonly Counter<long> ReadinessChecks = Meter.CreateCounter<long>("nawly.health.readiness_checks");
}

/// <summary>
/// Configures structured JSON logging, OpenAPI JWT Bearer security documentation,
/// Scalar UI navigation, and liveness/readiness health endpoints.
/// </summary>
public static class WebObservabilityExtensions
{
    private const string BearerSchemeId = "Bearer";

    public static WebApplicationBuilder AddNawlyStructuredLogging(this WebApplicationBuilder builder)
    {
        if (!builder.Environment.IsDevelopment())
        {
            builder.Logging.ClearProviders();
            builder.Logging.AddJsonConsole(options =>
            {
                options.IncludeScopes = true;
                options.UseUtcTimestamp = true;
                options.TimestampFormat = "yyyy-MM-ddTHH:mm:ss.fffZ";
            });
        }

        return builder;
    }

    public static IServiceCollection AddWebObservabilityServices(this IServiceCollection services)
    {
        services.AddHealthChecks();

        services.AddOpenApi(options =>
        {
            options.AddDocumentTransformer((document, _, _) =>
            {
                document.Info.Title = "Nawly Delivery Platform API (Nawa, Qalyubia)";
                document.Info.Version = "v1";

                document.Components ??= new OpenApiComponents();
                document.Components.SecuritySchemes ??= new Dictionary<string, IOpenApiSecurityScheme>();

                document.Components.SecuritySchemes[BearerSchemeId] = new OpenApiSecurityScheme
                {
                    Type = SecuritySchemeType.Http,
                    Scheme = "bearer",
                    BearerFormat = "JWT",
                    In = ParameterLocation.Header,
                    Name = "Authorization",
                    Description = "Enter JWT Bearer token."
                };

                document.Security ??= [];
                document.Security.Add(new OpenApiSecurityRequirement
                {
                    [new OpenApiSecuritySchemeReference(BearerSchemeId, document)] = []
                });

                return Task.CompletedTask;
            });
        });

        return services;
    }

    public static WebApplication MapNawlyObservabilityEndpoints(this WebApplication app)
    {
        if (app.Environment.IsDevelopment())
        {
            app.MapOpenApi();

            app.MapScalarApiReference(options =>
            {
                options.WithTitle("Nawly Delivery Platform API Reference");
                options.AddPreferredSecuritySchemes(BearerSchemeId);
            });

            // Opening http://localhost:5082/ directly in a browser opens Scalar API reference UI.
            app.MapGet("/", () => Results.Redirect("/scalar/v1"))
                .AllowAnonymous()
                .ExcludeFromDescription();
        }

        app.MapHealthChecks("/health")
            .AllowAnonymous()
            .DisableRateLimiting()
            .ExcludeFromDescription();

        app.MapGet("/health/ready", async (NawlyDbContext dbContext, CancellationToken ct) =>
        {
            NawlyMetrics.ReadinessChecks.Add(1);
            var canConnect = await dbContext.Database.CanConnectAsync(ct);

            var payload = new
            {
                status = canConnect ? "Healthy" : "Unhealthy",
                timestampUtc = DateTimeOffset.UtcNow
            };

            return canConnect
                ? Results.Ok(payload)
                : Results.Json(payload, statusCode: StatusCodes.Status503ServiceUnavailable);
        })
        .AllowAnonymous()
        .DisableRateLimiting()
        .ExcludeFromDescription();

        app.MapGet("/api/v1/admin/diagnostics/health", async (NawlyDbContext dbContext, CancellationToken ct) =>
        {
            NawlyMetrics.ReadinessChecks.Add(1);
            var canConnect = await dbContext.Database.CanConnectAsync(ct);
            var deadLetterOutbox = canConnect
                ? await dbContext.OutboxMessages.AsNoTracking().CountAsync(m => m.ProcessedAt == null && m.Attempts >= 5, ct)
                : -1;

            var payload = new
            {
                status = canConnect ? "Healthy" : "Unhealthy",
                database = canConnect ? "Connected" : "Unreachable",
                deadLetterOutboxCount = deadLetterOutbox,
                timestampUtc = DateTimeOffset.UtcNow
            };

            return canConnect
                ? Results.Ok(payload)
                : Results.Json(payload, statusCode: StatusCodes.Status503ServiceUnavailable);
        })
        .RequireAuthorization("AdminOps")
        .ExcludeFromDescription();

        return app;
    }
}
