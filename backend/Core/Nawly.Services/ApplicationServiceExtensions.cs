using System.Globalization;
using System.Text;
using FluentValidation;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Nawly.Abstraction.IServices.Address;
using Nawly.Abstraction.IServices.Admin;
using Nawly.Abstraction.IServices.Attachment;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Cart;
using Nawly.Abstraction.IServices.Catalog;
using Nawly.Abstraction.IServices.Courier;
using Nawly.Abstraction.IServices.Delivery;
using Nawly.Abstraction.IServices.Dispatch;
using Nawly.Abstraction.IServices.Finance;
using Nawly.Abstraction.IServices.Geography;
using Nawly.Abstraction.IServices.Notification;
using Nawly.Abstraction.IServices.Order;
using Nawly.Abstraction.IServices.Payment;
using Nawly.Abstraction.IServices.Pricing;
using Nawly.Abstraction.IServices.Profile;
using Nawly.Abstraction.IServices.Promotion;
using Nawly.Abstraction.IServices.Review;
using Nawly.Abstraction.IServices.Store;
using Nawly.Abstraction.IServices.Support;
using Nawly.Abstraction.IServices.Token;
using Nawly.Domain.Events;
using Nawly.Services.EventHandlers;
using Nawly.Services.ServicesImplementation;
using Nawly.Services.ServicesImplementation.Address;
using Nawly.Services.ServicesImplementation.Admin;
using Nawly.Services.ServicesImplementation.Attachment;
using Nawly.Services.ServicesImplementation.Auth;
using Nawly.Services.ServicesImplementation.Cart;
using Nawly.Services.ServicesImplementation.Catalog;
using Nawly.Services.ServicesImplementation.Courier;
using Nawly.Services.ServicesImplementation.Delivery;
using Nawly.Services.ServicesImplementation.Dispatch.StrategyPattern;
using Nawly.Services.ServicesImplementation.Finance;
using Nawly.Services.ServicesImplementation.Geography;
using Nawly.Services.ServicesImplementation.Notification;
using Nawly.Services.ServicesImplementation.Notification.StrategyPattern;
using Nawly.Services.ServicesImplementation.Order;
using Nawly.Services.ServicesImplementation.Payment;
using Nawly.Services.ServicesImplementation.Pricing.StrategyPattern;
using Nawly.Services.ServicesImplementation.Profile;
using Nawly.Services.ServicesImplementation.Promotion;
using Nawly.Services.ServicesImplementation.Review;
using Nawly.Services.ServicesImplementation.Store;
using Nawly.Services.ServicesImplementation.Support;
using Nawly.Services.ServicesImplementation.Token;
using Nawly.Services.Validators;
using Nawly.Shared.Common.Configuration;

namespace Nawly.Services;

/// <summary>
/// Registers Core application services, business policies/strategies,
/// FluentValidation validators, and in-process domain event handlers.
/// </summary>
public static class ApplicationServiceExtensions
{
    private const string DevJwtFallbackSecret = "Nawly-Dev-JWT-Signing-Key-Change-In-Production-2026!";
    private const string DevCodePepperFallback = "Nawly-Internal-HMAC-Code-Pepper-v1-2026";

    public static IServiceCollection AddApplicationServices(
        this IServiceCollection services,
        IConfiguration configuration,
        bool isDevelopment = false)
    {
        var jwtSecret = ResolveAndValidateJwtSecret(configuration, isDevelopment);
        services.AddSingleton(new JwtSigningOptions(jwtSecret));

        var codePepper = ResolveAndValidateCodePepper(configuration, isDevelopment);
        services.AddSingleton(new SecretCodeProtector(codePepper));

        services.Configure<NawlyOperationalOptions>(options => BindOperationalOptions(configuration, options));

        services.AddValidatorsFromAssemblyContaining<RequestOtpDtoValidator>();

        // Policies & Strategies
        services.AddSingleton<IClock, SystemClock>();
        services.AddSingleton<ISessionRevocationCache, InMemorySessionRevocationCache>();
        services.AddSingleton<IPricingPolicy, DefaultPricingPolicy>();
        services.AddSingleton<ICommissionPolicy, DefaultCommissionPolicy>();
        services.AddScoped<IDispatchStrategy, WaveDispatchStrategy>();
        services.AddScoped<INotificationStrategy, InAppNotificationStrategy>();
        services.AddScoped<INotificationStrategy, SmsNotificationStrategy>();
        services.AddScoped<INotificationStrategy, WebPushNotificationStrategy>();

        // Domain Event Dispatcher & Handlers
        services.AddScoped<IDomainEventDispatcher, InProcessDomainEventDispatcher>();
        services.AddScoped<IDomainEventHandler<OrderAcceptedEvent>, OrderAcceptedEventHandler>();
        services.AddScoped<IDomainEventHandler<OrderPreparingEvent>, OrderPreparingEventHandler>();
        services.AddScoped<IDomainEventHandler<OrderReadyForPickupEvent>, OrderReadyForPickupEventHandler>();
        services.AddScoped<IDomainEventHandler<OrderPickedUpEvent>, OrderPickedUpEventHandler>();
        services.AddScoped<IDomainEventHandler<OrderDeliveredEvent>, OrderDeliveredEventHandler>();
        services.AddScoped<IDomainEventHandler<OrderRejectedEvent>, OrderRejectedEventHandler>();
        services.AddScoped<IDomainEventHandler<OrderCancelledEvent>, OrderCancelledEventHandler>();
        services.AddScoped<IDomainEventHandler<OrderFailedEvent>, OrderFailedEventHandler>();
        services.AddScoped<IDomainEventHandler<DeliveryAssignedEvent>, DeliveryAssignedEventHandler>();
        services.AddScoped<IDomainEventHandler<DispatchEscalatedEvent>, DispatchEscalatedEventHandler>();

        // Core Application Services
        services.AddScoped<ITokenService, TokenService>();
        services.AddScoped<IAuthService, AuthService>();
        services.AddScoped<IGeographyService, GeographyService>();
        services.AddScoped<IAddressService, AddressService>();
        services.AddScoped<IProfileService, ProfileService>();
        services.AddScoped<IStoreService, StoreService>();
        services.AddScoped<ICatalogService, CatalogService>();
        services.AddScoped<ICartService, CartService>();
        services.AddScoped<IOrderService, OrderService>();
        services.AddScoped<IPaymentService, PaymentService>();
        services.AddScoped<IDeliveryService, DeliveryService>();
        services.AddScoped<ICourierService, CourierService>();
        services.AddScoped<IPromotionService, PromotionService>();
        services.AddScoped<IFinanceService, FinanceService>();
        services.AddScoped<IReviewService, ReviewService>();
        services.AddScoped<INotificationService, NotificationService>();
        services.AddScoped<ISupportService, SupportService>();
        services.AddScoped<IAdminService, AdminService>();
        services.AddScoped<IAttachmentService, AttachmentService>();

        return services;
    }

    private static string ResolveAndValidateJwtSecret(IConfiguration configuration, bool isDevelopment)
    {
        var secret = configuration["Jwt:SecretKey"];
        if (isDevelopment)
        {
            return string.IsNullOrWhiteSpace(secret) || Encoding.UTF8.GetByteCount(secret) < 32
                ? DevJwtFallbackSecret
                : secret;
        }

        if (string.IsNullOrWhiteSpace(secret) ||
            Encoding.UTF8.GetByteCount(secret) < 32 ||
            string.Equals(secret, DevJwtFallbackSecret, StringComparison.Ordinal) ||
            secret.Contains("CHANGE_ME", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException(
                "Jwt:SecretKey must be explicitly configured with a unique secret of at least 32 bytes in non-Development environments.");
        }

        return secret;
    }

    private static string ResolveAndValidateCodePepper(IConfiguration configuration, bool isDevelopment)
    {
        var pepper = configuration["Security:CodePepper"]
                     ?? configuration["NAWLY_CODE_PEPPER"]
                     ?? Environment.GetEnvironmentVariable("NAWLY_CODE_PEPPER");

        if (isDevelopment)
        {
            return string.IsNullOrWhiteSpace(pepper) || Encoding.UTF8.GetByteCount(pepper) < 32
                ? DevCodePepperFallback
                : pepper;
        }

        if (string.IsNullOrWhiteSpace(pepper) ||
            Encoding.UTF8.GetByteCount(pepper) < 32 ||
            string.Equals(pepper, DevCodePepperFallback, StringComparison.Ordinal) ||
            pepper.Contains("CHANGE_ME", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException(
                "Code pepper ('Security:CodePepper' or 'NAWLY_CODE_PEPPER') must be explicitly configured with a unique secret of at least 32 bytes in non-Development environments.");
        }

        return pepper;
    }

    public static NawlyOperationalOptions BindOperationalOptions(
        IConfiguration configuration,
        NawlyOperationalOptions? target = null)
    {
        var options = target ?? new NawlyOperationalOptions();

        if (TryReadDecimal(configuration, "Operations:DefaultCommissionRate", "Finance:DefaultCommissionRate", out var commission)
            && commission is >= 0m and <= 1m)
        {
            options.DefaultCommissionRate = commission;
        }

        if (TryReadDecimal(configuration, "Operations:NewAccountCodLimitEgp", "Checkout:NewAccountCodLimitEgp", out var codLimit)
            && codLimit > 0m)
        {
            options.NewAccountCodLimitEgp = codLimit;
        }

        if (TryReadInt(configuration, "Operations:StoreAcceptTimeoutMinutes", "Order:StoreAcceptTimeoutMinutes", out var timeoutMins)
            && timeoutMins > 0)
        {
            options.StoreAcceptTimeoutMinutes = timeoutMins;
        }

        if (TryReadDecimal(configuration, "Operations:MaxCourierCashOnHandLimitEgp", "Courier:MaxCashOnHandLimitEgp", out var maxCash)
            && maxCash > 0m)
        {
            options.MaxCourierCashOnHandLimitEgp = maxCash;
        }

        if (TryReadInt(configuration, "Operations:DispatchOfferValiditySeconds", "Dispatch:OfferValiditySeconds", out var validitySecs)
            && validitySecs > 0)
        {
            options.DispatchOfferValiditySeconds = validitySecs;
        }

        if (TryReadInt(configuration, "Operations:DispatchMaxWaves", "Dispatch:MaxWaves", out var maxWaves)
            && maxWaves > 0)
        {
            options.DispatchMaxWaves = maxWaves;
        }

        if (TryReadDecimal(configuration, "Operations:BaseCourierPayout", "Courier:BasePayoutEgp", out var basePayout)
            && basePayout >= 0m)
        {
            options.BaseCourierPayout = basePayout;
        }

        if (TryReadDecimal(configuration, "Operations:PerKmCourierPayout", "Courier:PerKmPayoutEgp", out var perKmPayout)
            && perKmPayout >= 0m)
        {
            options.PerKmCourierPayout = perKmPayout;
        }

        if (TryReadInt(configuration, "Operations:DefaultTravelMinutes", "Delivery:DefaultTravelMinutes", out var defaultTravelMinutes)
            && defaultTravelMinutes > 0)
        {
            options.DefaultTravelMinutes = defaultTravelMinutes;
        }

        return options;
    }

    private static bool TryReadDecimal(IConfiguration cfg, string primaryKey, string fallbackKey, out decimal value)
    {
        var raw = cfg[primaryKey] ?? cfg[fallbackKey];
        return decimal.TryParse(raw, NumberStyles.Number, CultureInfo.InvariantCulture, out value);
    }

    private static bool TryReadInt(IConfiguration cfg, string primaryKey, string fallbackKey, out int value)
    {
        var raw = cfg[primaryKey] ?? cfg[fallbackKey];
        return int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out value);
    }
}
