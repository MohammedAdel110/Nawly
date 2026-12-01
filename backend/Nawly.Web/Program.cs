using System.Text;
using System.Text.Json.Serialization;
using Nawly.Abstraction.IServices.Payment;
using Nawly.Abstraction.IServices.Sms;
using Nawly.Persistence.Adapters;
using Nawly.Persistence.ProgramExtensions;
using Nawly.Persistence.Seeds;
using Nawly.Presentation.Filters;
using Nawly.Services;
using Nawly.Web.Extensions;
using Nawly.Web.Middleware;

namespace Nawly.Web
{
    public class Program
    {
        public static async Task Main(string[] args)
        {
            var builder = WebApplication.CreateBuilder(args);
            builder.AddNawlyStructuredLogging();

            // ==========================================
            // 1. Database, Identity & Infrastructure Adapters
            // 2. Application Services
            // 3. Security, CORS, Rate limiting
            // ==========================================
            builder.Services.AddPersistenceServices(builder.Configuration, builder.Environment);
            builder.Services.AddApplicationServices(builder.Configuration, builder.Environment.IsDevelopment());
            builder.Services.AddWebSecurityServices(builder.Configuration, builder.Environment);
            builder.Services.AddWebRealtimeAndWorkers();

            // ==========================================
            // 4. Controllers & Global Validation Filter
            // ==========================================
            builder.Services.AddControllers(options => options.Filters.Add<ValidationActionFilter>())
                .AddApplicationPart(typeof(Nawly.Presentation.AssemblyReference).Assembly)
                .AddJsonOptions(options =>
                {
                    options.JsonSerializerOptions.Converters.Add(
                        new JsonStringEnumConverter(namingPolicy: null, allowIntegerValues: false));
                });

            // ==========================================
            // 5. OpenAPI (Development only, per SRS §3.2) & Health Checks
            // ==========================================
            builder.Services.AddWebObservabilityServices();

            var app = builder.Build();

            ValidateStartupGuards(app.Services, app.Configuration, app.Environment);

            app.UseForwardedHeaders();

            if (!app.Environment.IsDevelopment())
                app.UseHsts();

            app.UseMiddleware<CorrelationIdMiddleware>();
            app.UseMiddleware<GlobalExceptionMiddleware>();
            app.UseMiddleware<SecurityHeadersMiddleware>();

            await app.Services.SeedDatabaseAsync();

            app.MapNawlyObservabilityEndpoints();

            // Never redirect container/orchestrator plain-HTTP liveness & readiness probes (/health, /health/ready)
            // even when ASPNETCORE_HTTPS_PORT or HttpsRedirection:HttpsPort is configured behind a reverse proxy.
            app.UseWhen(
                ctx => !ctx.Request.Path.StartsWithSegments("/health"),
                branch => branch.UseHttpsRedirection());
            app.UseStaticFiles(new StaticFileOptions
            {
                OnPrepareResponse = ctx =>
                {
                    ctx.Context.Response.Headers.TryAdd("X-Content-Type-Options", "nosniff");
                    if (ctx.Context.Request.Path.StartsWithSegments("/uploads"))
                    {
                        ctx.Context.Response.Headers.TryAdd(
                            "Content-Security-Policy",
                            "default-src 'none'; img-src 'self'; style-src 'none'; script-src 'none'");
                    }
                }
            });

            app.UseCors("NawlyCors");

            app.UseAuthentication();
            app.UseRateLimiter();
            app.UseAuthorization();

            app.MapControllers();
            app.MapNawlyHubs();

            app.Run();
        }

        public static void ValidateStartupGuards(
            IServiceProvider services,
            IConfiguration configuration,
            IHostEnvironment environment)
        {
            if (environment.IsDevelopment())
                return;

            var smsSender = services.GetRequiredService<ISmsSender>();
            if (smsSender is NullSmsSender)
            {
                throw new InvalidOperationException(
                    "NullSmsSender cannot be active in non-Development environments.");
            }

            var enableDemoData = configuration.GetValue<bool>("Seeding:EnableDemoData");
            var onlinePaymentsEnabled = configuration.GetValue<bool>("Payments:OnlinePaymentsEnabled", false);
            var paymentGateway = services.GetRequiredService<IPaymentGateway>();

            if (!environment.IsStaging())
            {
                if (enableDemoData)
                {
                    throw new InvalidOperationException(
                        "Seeding:EnableDemoData cannot be enabled in Production.");
                }

                if (paymentGateway is SandboxPaymentGateway)
                {
                    throw new InvalidOperationException(
                        "SandboxPaymentGateway cannot be active in Production.");
                }

                if (onlinePaymentsEnabled && paymentGateway is DisabledPaymentGateway)
                {
                    throw new InvalidOperationException(
                        "Payments:OnlinePaymentsEnabled is true in Production, but DisabledPaymentGateway is active.");
                }

                return;
            }

            // Staging parity with PersistenceServiceExtensions
            if (enableDemoData)
            {
                var demoPassword = configuration["Seeding:DemoPassword"];
                if (string.IsNullOrWhiteSpace(demoPassword) ||
                    string.Equals(demoPassword, SeederAsync.DevDefaultDemoPassword, StringComparison.Ordinal) ||
                    string.Equals(demoPassword, SeederAsync.DevDefaultAdminPassword, StringComparison.Ordinal) ||
                    demoPassword.Contains("CHANGE_ME", StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidOperationException(
                        "Seeding:DemoPassword must be explicitly configured with a non-default secret when Seeding:EnableDemoData is enabled outside Development.");
                }
            }

            if (!onlinePaymentsEnabled && paymentGateway is SandboxPaymentGateway)
            {
                throw new InvalidOperationException(
                    "SandboxPaymentGateway cannot be active in Staging when Payments:OnlinePaymentsEnabled is false.");
            }

            if (onlinePaymentsEnabled)
            {
                var webhookSecret = configuration["Payments:WebhookSecret"];
                if (string.IsNullOrWhiteSpace(webhookSecret) ||
                    Encoding.UTF8.GetByteCount(webhookSecret) < 32 ||
                    webhookSecret.Contains("CHANGE_ME", StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidOperationException(
                        "Payments:WebhookSecret must be configured with at least 32 bytes when Payments:OnlinePaymentsEnabled is enabled outside Development.");
                }
            }
        }
    }
}
