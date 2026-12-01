using System.Text;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Notification;
using Nawly.Abstraction.IServices.Payment;
using Nawly.Abstraction.IServices.Sms;
using Nawly.Abstraction.IServices.Storage;
using Nawly.Domain.Contracts.DbInitializer;
using Nawly.Domain.Contracts.GenericReposPattern;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Models.Identity;
using Nawly.Persistence.Adapters;
using Nawly.Persistence.Implementations.InitializerImplement;
using Nawly.Persistence.Implementations.ReposPattern;
using Nawly.Persistence.Implementations.SpecificReposPattern;
using Nawly.Persistence.Implementations.UoWPattern;
using Nawly.Persistence.Interceptors;
using Nawly.Persistence.Seeds;
using AppDbContext = Nawly.Persistence.Contexts.NawlyDbContext;

namespace Nawly.Persistence.ProgramExtensions;

public static class PersistenceServiceExtensions
{
    public static IServiceCollection AddPersistenceServices(
        this IServiceCollection services,
        IConfiguration configuration,
        IHostEnvironment environment)
    {
        var isDevelopment = environment.IsDevelopment();
        var isStrictProduction = !isDevelopment && !environment.IsStaging();

        var connectionString = configuration.GetConnectionString("DefaultConnection");
        if (string.IsNullOrWhiteSpace(connectionString) ||
            (!isDevelopment && connectionString.Contains("CHANGE_ME", StringComparison.OrdinalIgnoreCase)))
        {
            throw new InvalidOperationException(
                "Connection string 'DefaultConnection' must be configured with valid credentials (placeholder values are not permitted outside Development).");
        }

        // Fail fast at startup if media storage signing key is missing or uses a development key outside Development.
        _ = LocalDiskFileStorage.ResolveAndValidateSigningKey(configuration, environment);

        // Fail fast at startup if demo data seeding is enabled in Production, or lacks explicit non-default password outside Development.
        var enableDemoData = configuration.GetValue<bool>("Seeding:EnableDemoData");
        if (enableDemoData)
        {
            if (isStrictProduction)
            {
                throw new InvalidOperationException(
                    "Seeding:EnableDemoData cannot be enabled in Production.");
            }

            if (!isDevelopment)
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
        }

        services.AddScoped<AuditableAndSoftDeleteInterceptor>();
        services.AddScoped<OutboxDomainEventsInterceptor>();

        services.AddDbContext<AppDbContext>((serviceProvider, options) =>
        {
            options.UseNpgsql(connectionString, npgsql =>
                npgsql.MigrationsAssembly(typeof(AppDbContext).Assembly.FullName)
                    .EnableRetryOnFailure(maxRetryCount: 3, maxRetryDelay: TimeSpan.FromSeconds(5), errorCodesToAdd: null));

            options.UseSnakeCaseNamingConvention();
            options.AddInterceptors(
                serviceProvider.GetRequiredService<AuditableAndSoftDeleteInterceptor>(),
                serviceProvider.GetRequiredService<OutboxDomainEventsInterceptor>());
        });

        services.AddMemoryCache();
        services.AddHttpClient("NawlySms");

        services.AddIdentityCore<AppUser>(options =>
        {
            options.User.RequireUniqueEmail = false;
            options.Password.RequireDigit = true;
            options.Password.RequireLowercase = true;
            options.Password.RequireUppercase = false;
            options.Password.RequireNonAlphanumeric = false;
            options.Password.RequiredLength = 8;

            options.Lockout.AllowedForNewUsers = true;
            options.Lockout.MaxFailedAccessAttempts = 5;
            options.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(15);
        })
        .AddRoles<AppRole>()
        .AddEntityFrameworkStores<AppDbContext>()
        .AddDefaultTokenProviders();

        services.AddScoped<IUnitOfWork, UnitOfWork>();
        services.AddScoped(typeof(IGenericRepo<,>), typeof(GenericRepo<,>));
        services.AddScoped<IOrderRepository, OrderRepository>();
        services.AddScoped<IDeliveryRepository, DeliveryRepository>();
        services.AddScoped<ILedgerRepository, LedgerRepository>();
        services.AddScoped<IStoreRepository, StoreRepository>();
        services.AddScoped<IAuthRepository, AuthRepository>();

        services.AddScoped<IDbInitializer, DbInitialized>();

        services.TryAddScoped<ICurrentUser, DefaultCurrentUser>();

        // SMS Sender: NullSmsSender is strictly restricted to Development; non-Development fails fast if live SMS provider is unconfigured.
        if (isDevelopment)
        {
            if (!string.IsNullOrWhiteSpace(configuration["Sms:EndpointUrl"]))
                services.TryAddSingleton<ISmsSender, HttpSmsSender>();
            else
                services.TryAddSingleton<ISmsSender, NullSmsSender>();
        }
        else
        {
            HttpSmsSender.ValidateConfiguration(configuration);
            services.TryAddSingleton<ISmsSender, HttpSmsSender>();
        }

        services.TryAddSingleton<IFileStorage, LocalDiskFileStorage>();
        services.TryAddSingleton<IRealtimeNotifier, NullRealtimeNotifier>();

        // Payment Gateway: SandboxPaymentGateway is strictly prohibited in Production; Phase 1 COD uses DisabledPaymentGateway when OnlinePaymentsEnabled is false.
        var onlinePaymentsEnabled = configuration.GetValue<bool>("Payments:OnlinePaymentsEnabled", false);
        if (isStrictProduction)
        {
            var hasSandboxRegistered = services.Any(d =>
                d.ServiceType == typeof(IPaymentGateway) &&
                (d.ImplementationType == typeof(SandboxPaymentGateway) || d.ImplementationInstance is SandboxPaymentGateway));

            if (hasSandboxRegistered)
            {
                throw new InvalidOperationException(
                    "SandboxPaymentGateway cannot be registered in Production.");
            }

            if (onlinePaymentsEnabled && !services.Any(d => d.ServiceType == typeof(IPaymentGateway)))
            {
                throw new InvalidOperationException(
                    "Payments:OnlinePaymentsEnabled is true in Production, but no live production IPaymentGateway is registered. SandboxPaymentGateway is prohibited in Production.");
            }

            services.TryAddSingleton<IPaymentGateway, DisabledPaymentGateway>();
        }
        else if (!isDevelopment)
        {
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

                services.TryAddSingleton<IPaymentGateway, SandboxPaymentGateway>();
            }
            else
            {
                services.TryAddSingleton<IPaymentGateway, DisabledPaymentGateway>();
            }
        }
        else
        {
            services.TryAddSingleton<IPaymentGateway, SandboxPaymentGateway>();
        }

        return services;
    }
}
