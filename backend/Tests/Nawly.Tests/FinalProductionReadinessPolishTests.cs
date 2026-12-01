using System.Net;
using System.Reflection;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.HttpsPolicy;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Nawly.Abstraction.IServices.Attachment;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Catalog;
using Nawly.Abstraction.IServices.Finance;
using Nawly.Abstraction.IServices.Notification;
using Nawly.Abstraction.IServices.Order;
using Nawly.Abstraction.IServices.Payment;
using Nawly.Abstraction.IServices.Review;
using Nawly.Abstraction.IServices.Sms;
using Nawly.Abstraction.IServices.Storage;
using Nawly.Abstraction.IServices.Store;
using Nawly.Persistence.Adapters;
using Nawly.Persistence.ProgramExtensions;
using Nawly.Persistence.Seeds;
using Nawly.Presentation.Controllers.Notification;
using Nawly.Presentation.Controllers.StorePortal;
using Nawly.Services;
using Nawly.Shared.Common.Configuration;
using Nawly.Shared.Common.Pagination;
using Nawly.Shared.Common.Params.Catalog;
using Nawly.Shared.Common.Params.Finance;
using Nawly.Shared.Common.Params.Notification;
using Nawly.Shared.Common.Params.Order;
using Nawly.Shared.Common.Params.Review;
using Nawly.Shared.Common.Params.Store;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Attachment;
using Nawly.Shared.DTOs.Catalog;
using Nawly.Shared.DTOs.Finance;
using Nawly.Shared.DTOs.Notification;
using Nawly.Shared.DTOs.Order;
using Nawly.Shared.DTOs.Payment;
using Nawly.Shared.DTOs.Review;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.EnumHelper.NotificationEnums;
using Nawly.Shared.EnumHelper.UserEnums;
using Nawly.Tests.Integration;
using Nawly.Web;

namespace Nawly.Tests;

public sealed class FinalProductionReadinessPolishTests : IClassFixture<NawlyApiFactory>
{
    private const string ValidProdConn = "Host=10.0.0.10;Port=5432;Database=nawly_prod;Username=nawly_prod;Password=StrongProdDbPassword_2026!#";
    private const string ValidJwtSecret = "Prod-Jwt-Signing-Secret-With-At-Least-32-Bytes-2026!#";
    private const string ValidCodePepper = "Prod-Hmac-Code-Pepper-With-At-Least-32-Bytes-2026!#";
    private const string ValidStorageSecret = "Prod-Storage-Signing-Key-At-Least-32-Bytes-2026!#";
    private const string ValidSmsEndpoint = "https://sms.provider.example.eg/v1/messages";
    private const string ValidSmsApiKey = "live_sms_api_key_998877665544332211";
    private const string ValidWebhookSecret = "Prod-Webhook-Secret-With-At-Least-32-Bytes-2026!#";
    private const string DevFallbackVapidKey = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8";

    private readonly NawlyApiFactory _factory;

    public FinalProductionReadinessPolishTests(NawlyApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public void NotificationsController_GetVapidPublicKey_OnlyFallsBackInDevelopment()
    {
        var notifService = new StubNotificationService();

        // Development without WebPush:PublicKey -> returns fallback 200 OK
        var devController = new NotificationsController(
            notifService,
            new ConfigurationBuilder().Build(),
            new FakeHostEnvironment(Environments.Development));
        var devResult = Assert.IsType<OkObjectResult>(devController.GetVapidPublicKey());
        var devJson = JsonSerializer.Serialize(devResult.Value);
        Assert.Contains(DevFallbackVapidKey, devJson);

        // Production without WebPush:PublicKey -> 503 ServiceUnavailable
        var prodUnconfigured = new NotificationsController(
            notifService,
            new ConfigurationBuilder().Build(),
            new FakeHostEnvironment(Environments.Production));
        var prodFail = Assert.IsType<ObjectResult>(prodUnconfigured.GetVapidPublicKey());
        Assert.Equal(503, prodFail.StatusCode);
        var prodProblem = Assert.IsType<ProblemDetails>(prodFail.Value);
        Assert.Equal("notification.web_push_unavailable", prodProblem.Extensions["code"]?.ToString());

        // Staging with accidental DevFallbackVapidKey configured -> still 503 ServiceUnavailable
        var stagingFallbackConfigured = new NotificationsController(
            notifService,
            BuildConfig(new Dictionary<string, string?> { ["WebPush:PublicKey"] = DevFallbackVapidKey }),
            new FakeHostEnvironment(Environments.Staging));
        var stagingFail = Assert.IsType<ObjectResult>(stagingFallbackConfigured.GetVapidPublicKey());
        Assert.Equal(503, stagingFail.StatusCode);

        // Production with real WebPush:PublicKey -> 200 OK returning configured key
        const string prodKey = "BProdCustomVapidPublicKey_ValidRealKey_2026_XYZ";
        var prodConfigured = new NotificationsController(
            notifService,
            BuildConfig(new Dictionary<string, string?> { ["WebPush:PublicKey"] = prodKey }),
            new FakeHostEnvironment(Environments.Production));
        var prodOk = Assert.IsType<OkObjectResult>(prodConfigured.GetVapidPublicKey());
        Assert.Contains(prodKey, JsonSerializer.Serialize(prodOk.Value));
    }

    [Fact]
    public async Task StorePortalController_CompleteOrder_EnforcesPinVerifyRateLimit_AndSupportsBodyWithQueryFallback()
    {
        var method = typeof(StorePortalController).GetMethod(nameof(StorePortalController.CompleteOrder));
        Assert.NotNull(method);
        var rateLimitAttr = method!.GetCustomAttribute<EnableRateLimitingAttribute>();
        Assert.NotNull(rateLimitAttr);
        Assert.Equal("pin-verify", rateLimitAttr!.PolicyName);

        var orderService = new CapturingOrderService();
        var storeId = Guid.NewGuid();
        var userId = Guid.NewGuid();
        var orderId = Guid.NewGuid();

        var services = new ServiceCollection()
            .AddSingleton<ICurrentUser>(new StubStoreCurrentUser(userId, storeId))
            .BuildServiceProvider();

        var controller = new StorePortalController(
            new StubStoreService(),
            new StubCatalogService(),
            orderService,
            new StubFinanceService(),
            new StubReviewService(),
            new StubAttachmentService())
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext { RequestServices = services }
            }
        };

        // Body takes precedence over query param
        await controller.CompleteOrder(orderId, new CompleteStoreOrderDto("4321"), null, "9999", CancellationToken.None);
        Assert.Equal("4321", orderService.LastConfirmationCode);

        // Query param fallback still works for rolling deploys
        await controller.CompleteOrder(orderId, null, null, "1234", CancellationToken.None);
        Assert.Equal("1234", orderService.LastConfirmationCode);

        // Empty body + no query param passes null cleanly (e.g., Pickup completion)
        await controller.CompleteOrder(orderId, null, null, null, CancellationToken.None);
        Assert.Null(orderService.LastConfirmationCode);
    }

    [Fact]
    public async Task HealthEndpoints_BypassHttpsRedirection_WhenHttpsPortIsConfigured()
    {
        await using var probeFactory = _factory.WithWebHostBuilder(builder =>
        {
            builder.ConfigureTestServices(services =>
            {
                services.PostConfigure<HttpsRedirectionOptions>(opts =>
                {
                    opts.HttpsPort = 8443;
                    opts.RedirectStatusCode = StatusCodes.Status307TemporaryRedirect;
                });
            });
        });

        using var client = probeFactory.CreateClient(new WebApplicationFactoryClientOptions
        {
            AllowAutoRedirect = false,
            BaseAddress = new Uri("http://localhost")
        });

        var healthRes = await client.GetAsync("/health");
        Assert.Equal(HttpStatusCode.OK, healthRes.StatusCode);

        var readyRes = await client.GetAsync("/health/ready");
        Assert.Equal(HttpStatusCode.OK, readyRes.StatusCode);

        var apiRes = await client.GetAsync("/api/v1/discovery/areas");
        Assert.Equal(HttpStatusCode.TemporaryRedirect, apiRes.StatusCode);
        Assert.Equal("https", apiRes.Headers.Location?.Scheme);
        Assert.Equal(8443, apiRes.Headers.Location?.Port);
    }

    [Fact]
    public void OperationalOptions_ProvidesPayoutAndTravelDefaults_AndBindsOverrides()
    {
        var defaults = ApplicationServiceExtensions.BindOperationalOptions(new ConfigurationBuilder().Build());
        Assert.Equal(12m, defaults.BaseCourierPayout);
        Assert.Equal(3m, defaults.PerKmCourierPayout);
        Assert.Equal(15, defaults.DefaultTravelMinutes);

        var overridden = ApplicationServiceExtensions.BindOperationalOptions(BuildConfig(new Dictionary<string, string?>
        {
            ["Operations:BaseCourierPayout"] = "18.5",
            ["Operations:PerKmCourierPayout"] = "4.25",
            ["Operations:DefaultTravelMinutes"] = "22"
        }));
        Assert.Equal(18.5m, overridden.BaseCourierPayout);
        Assert.Equal(4.25m, overridden.PerKmCourierPayout);
        Assert.Equal(22, overridden.DefaultTravelMinutes);
    }

    [Fact]
    public void ValidateStartupGuards_EnforcesConsistentProdAndStagingInvariantsAcrossEnvironments()
    {
        // Custom non-Dev/non-Staging environment ("Prod") must be treated as strict Production
        var customProdEnv = new FakeHostEnvironment("Prod");
        var customProdConfigWithDemo = BuildValidProdConfig(cfg => cfg["Seeding:EnableDemoData"] = "true");

        Assert.Throws<InvalidOperationException>(() =>
            new ServiceCollection().AddPersistenceServices(customProdConfigWithDemo, customProdEnv));

        var prodProviderWithDemo = new ServiceCollection()
            .AddSingleton<ISmsSender>(new StubLiveSmsSender())
            .AddSingleton<IPaymentGateway>(new DisabledPaymentGateway())
            .BuildServiceProvider();
        Assert.Throws<InvalidOperationException>(() =>
            Program.ValidateStartupGuards(prodProviderWithDemo, customProdConfigWithDemo, customProdEnv));

        var prodProviderWithSandbox = new ServiceCollection()
            .AddSingleton<ISmsSender>(new StubLiveSmsSender())
            .AddSingleton<IPaymentGateway>(new SandboxPaymentGateway(BuildValidProdConfig()))
            .BuildServiceProvider();
        Assert.Throws<InvalidOperationException>(() =>
            Program.ValidateStartupGuards(prodProviderWithSandbox, BuildValidProdConfig(), customProdEnv));

        // Staging enforces DemoPassword when EnableDemoData=true and rejects SandboxPaymentGateway when OnlinePaymentsEnabled=false
        var stagingEnv = new FakeHostEnvironment(Environments.Staging);
        var stagingBadDemoConfig = BuildValidProdConfig(cfg =>
        {
            cfg["Seeding:EnableDemoData"] = "true";
            cfg["Seeding:DemoPassword"] = SeederAsync.DevDefaultDemoPassword;
        });
        var stagingOkProvider = new ServiceCollection()
            .AddSingleton<ISmsSender>(new StubLiveSmsSender())
            .AddSingleton<IPaymentGateway>(new DisabledPaymentGateway())
            .BuildServiceProvider();
        Assert.Throws<InvalidOperationException>(() =>
            Program.ValidateStartupGuards(stagingOkProvider, stagingBadDemoConfig, stagingEnv));

        var stagingSandboxDisabledProvider = new ServiceCollection()
            .AddSingleton<ISmsSender>(new StubLiveSmsSender())
            .AddSingleton<IPaymentGateway>(new SandboxPaymentGateway(BuildValidProdConfig()))
            .BuildServiceProvider();
        Assert.Throws<InvalidOperationException>(() =>
            Program.ValidateStartupGuards(stagingSandboxDisabledProvider, BuildValidProdConfig(), stagingEnv));

        // Valid Staging with online payments disabled + demo disabled succeeds
        Program.ValidateStartupGuards(stagingOkProvider, BuildValidProdConfig(), stagingEnv);

        // Valid Staging with online payments enabled + valid webhook secret succeeds
        var stagingOnlineConfig = BuildValidProdConfig(cfg =>
        {
            cfg["Payments:OnlinePaymentsEnabled"] = "true";
            cfg["Payments:WebhookSecret"] = ValidWebhookSecret;
        });
        var stagingSandboxProvider = new ServiceCollection()
            .AddSingleton<ISmsSender>(new StubLiveSmsSender())
            .AddSingleton<IPaymentGateway>(new SandboxPaymentGateway(stagingOnlineConfig))
            .BuildServiceProvider();
        Program.ValidateStartupGuards(stagingSandboxProvider, stagingOnlineConfig, stagingEnv);
    }

    private static IConfiguration BuildValidProdConfig(Action<Dictionary<string, string?>>? mutate = null)
    {
        var values = new Dictionary<string, string?>
        {
            ["ConnectionStrings:DefaultConnection"] = ValidProdConn,
            ["Jwt:SecretKey"] = ValidJwtSecret,
            ["Security:CodePepper"] = ValidCodePepper,
            ["Storage:SigningSecret"] = ValidStorageSecret,
            ["Sms:EndpointUrl"] = ValidSmsEndpoint,
            ["Sms:ApiKey"] = ValidSmsApiKey,
            ["Seeding:EnableDemoData"] = "false",
            ["Payments:OnlinePaymentsEnabled"] = "false"
        };

        mutate?.Invoke(values);
        return BuildConfig(values);
    }

    private static IConfiguration BuildConfig(Dictionary<string, string?> values)
        => new ConfigurationBuilder().AddInMemoryCollection(values).Build();

    private sealed class FakeHostEnvironment(string environmentName) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = environmentName;
        public string ApplicationName { get; set; } = "Nawly.Web";
        public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    private sealed class StubLiveSmsSender : ISmsSender
    {
        public Task<Result> SendAsync(string phoneNumber, string templateId, IReadOnlyDictionary<string, string> parameters, string purpose, CancellationToken ct = default)
            => Task.FromResult(Result.Success());
    }

    private sealed class StubStoreCurrentUser(Guid userId, Guid storeId) : ICurrentUser
    {
        public Guid? UserId => userId;
        public Guid? StoreId => storeId;
        public IReadOnlyCollection<string> Roles => [RoleNames.StoreOwner];
        public bool IsAuthenticated => true;
        public string? IpAddress => "127.0.0.1";
        public string? UserAgent => "NawlyTests";
        public string? CorrelationId => "test-corr";
        public bool HasRole(string role) => Roles.Contains(role, StringComparer.OrdinalIgnoreCase);
    }

    private sealed class CapturingOrderService : IOrderService
    {
        public string? LastConfirmationCode { get; private set; }

        public Task<Result<OrderDetailsDto>> CompleteStoreOrderAsync(Guid storeId, Guid orderId, Guid actorUserId, string? confirmationCode = null, CancellationToken ct = default)
        {
            LastConfirmationCode = confirmationCode;
            return Task.FromResult(Result.Failure<OrderDetailsDto>(Error.Validation("test.captured", "captured")));
        }

        public Task<Result<OrderDetailsDto>> PlaceOrderAsync(Guid userId, PlaceOrderRequestDto request, Guid idempotencyKey, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<PaginationResponse<OrderSummaryDto>>> GetCustomerOrdersAsync(Guid customerId, OrderQueryParams queryParams, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<PaginationResponse<OrderSummaryDto>>> GetStoreOrdersAsync(Guid storeId, OrderQueryParams queryParams, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<PaginationResponse<OrderSummaryDto>>> SearchOrdersAsync(OrderQueryParams queryParams, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> GetOrderDetailsAsync(Guid orderId, Guid actorUserId, IReadOnlyCollection<string> actorRoles, Guid? actorStoreId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> AcceptOrderAsync(Guid storeId, Guid orderId, Guid actorUserId, AcceptOrderDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> RejectOrderAsync(Guid storeId, Guid orderId, Guid actorUserId, RejectOrderDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> MarkPreparingAsync(Guid storeId, Guid orderId, Guid actorUserId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> MarkReadyForPickupAsync(Guid storeId, Guid orderId, Guid actorUserId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> MarkOutForSelfDeliveryAsync(Guid storeId, Guid orderId, Guid actorUserId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> CancelByCustomerAsync(Guid customerId, Guid orderId, CancelOrderDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> AdminChangeStatusAsync(Guid adminUserId, Guid orderId, AdminChangeOrderStatusDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<int> AutoRejectExpiredOrdersAsync(TimeSpan timeout, CancellationToken ct = default) => throw new NotImplementedException();
    }

    private sealed class StubNotificationService : INotificationService
    {
        public Task<Result<PaginationResponse<NotificationDto>>> GetUserNotificationsAsync(Guid userId, NotificationQueryParams queryParams, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<int>> GetUnreadCountAsync(Guid userId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result> MarkAsReadAsync(Guid userId, Guid notificationId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result> MarkAllAsReadAsync(Guid userId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result> SaveWebPushSubscriptionAsync(Guid userId, WebPushSubscriptionDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result> RemoveWebPushSubscriptionAsync(Guid userId, string endpoint, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result> SendToUserAsync(Guid userId, NotificationType type, string title, string body, NotificationChannelFlags channels, string? dataJson = null, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<int>> BroadcastAsync(Guid adminUserId, BroadcastNotificationDto request, CancellationToken ct = default) => throw new NotImplementedException();
    }

    private sealed class StubStoreService : IStoreService
    {
        public Task<Result<PaginationResponse<StoreSummaryDto>>> SearchStoresAsync(StoreQueryParams queryParams, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<StoreDetailsDto>> GetStoreBySlugAsync(string slug, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<StoreDetailsDto>> GetStoreByIdAsync(Guid storeId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<IReadOnlyList<StoreCategoryDto>>> GetCategoriesAsync(bool activeOnly = true, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<StoreCategoryDto>> UpsertCategoryAsync(Guid? categoryId, UpsertStoreCategoryDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<StoreDetailsDto>> ApplyAsync(ApplyStoreDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<StoreDetailsDto>> UpdateSettingsAsync(Guid storeId, Guid actorUserId, UpdateStoreSettingsDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result> UpdateOpeningHoursAsync(Guid storeId, Guid actorUserId, IReadOnlyList<StoreOpeningHourDto> hours, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result> PauseStoreAsync(Guid storeId, Guid actorUserId, PauseStoreDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result> ResumeStoreAsync(Guid storeId, Guid actorUserId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<IReadOnlyList<StoreStaffDto>>> GetStaffAsync(Guid storeId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<StoreStaffDto>> AddStaffAsync(Guid storeId, Guid actorUserId, AddStoreStaffDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result> RemoveStaffAsync(Guid storeId, Guid actorUserId, Guid staffUserId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<StoreDashboardDto>> GetDashboardAsync(Guid storeId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<IReadOnlyList<StoreSummaryDto>>> GetFavoritesAsync(Guid userId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result> AddFavoriteAsync(Guid userId, Guid storeId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result> RemoveFavoriteAsync(Guid userId, Guid storeId, CancellationToken ct = default) => throw new NotImplementedException();
    }

    private sealed class StubCatalogService : ICatalogService
    {
        public Task<Result<StoreMenuDto>> GetStoreMenuAsync(Guid storeId, bool includeUnavailable = false, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<ProductDto>> GetProductByIdAsync(Guid storeId, Guid productId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<PaginationResponse<ProductDto>>> SearchProductsAsync(ProductQueryParams queryParams, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<MenuCategoryDto>> CreateMenuCategoryAsync(Guid storeId, UpsertMenuCategoryDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<MenuCategoryDto>> UpdateMenuCategoryAsync(Guid storeId, Guid categoryId, UpsertMenuCategoryDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result> DeleteMenuCategoryAsync(Guid storeId, Guid categoryId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<ProductDto>> CreateProductAsync(Guid storeId, UpsertProductDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<ProductDto>> UpdateProductAsync(Guid storeId, Guid productId, UpsertProductDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result> DeleteProductAsync(Guid storeId, Guid productId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<ProductDto>> ToggleProductAvailabilityAsync(Guid storeId, Guid productId, ToggleProductAvailabilityDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<ProductOptionGroupDto>> UpsertOptionGroupAsync(Guid storeId, Guid productId, Guid? groupId, UpsertProductOptionGroupDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result> DeleteOptionGroupAsync(Guid storeId, Guid productId, Guid groupId, CancellationToken ct = default) => throw new NotImplementedException();
    }

    private sealed class StubFinanceService : IFinanceService
    {
        public Task RecordOrderCompletedLedgerAsync(Guid orderId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<PaginationResponse<SettlementDto>>> GetSettlementsAsync(SettlementQueryParams queryParams, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<SettlementDto>> GetSettlementByIdAsync(Guid settlementId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<IReadOnlyList<SettlementDto>>> GenerateSettlementsAsync(Guid adminUserId, GenerateSettlementsRequestDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<SettlementDto>> ApproveSettlementAsync(Guid adminUserId, Guid settlementId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<SettlementDto>> MarkSettlementPaidAsync(Guid adminUserId, Guid settlementId, MarkSettlementPaidDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<IReadOnlyList<Shared.DTOs.Courier.CourierCashSummaryDto>>> GetCourierCashSummariesAsync(CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result> ReconcileCourierCashAsync(Guid adminUserId, ReconcileCourierCashDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<IReadOnlyList<LedgerEntryDto>>> GetLedgerEntriesAsync(Shared.EnumHelper.FinanceEnums.LedgerAccountType? accountType, Guid? accountId, CancellationToken ct = default) => throw new NotImplementedException();
    }

    private sealed class StubReviewService : IReviewService
    {
        public Task<Result<ReviewDto>> CreateReviewAsync(Guid customerUserId, Guid orderId, CreateReviewDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<PaginationResponse<ReviewDto>>> GetReviewsAsync(ReviewQueryParams queryParams, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<ReviewDto>> ReplyToReviewAsync(Guid storeId, Guid reviewId, ReplyReviewDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<ReviewDto>> ModerateReviewAsync(Guid adminUserId, Guid reviewId, ModerateReviewDto request, CancellationToken ct = default) => throw new NotImplementedException();
    }

    private sealed class StubAttachmentService : IAttachmentService
    {
        public Task<Result<UploadedFileDto>> UploadImageAsync(Stream content, string fileName, string contentType, long sizeBytes, string folder, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<string>> GetDownloadUrlAsync(string storageKey, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<StoredFileReadResult>> OpenPrivateMediaAsync(string storageKey, long? expiresUnixSeconds, string? signature, bool bypassSignatureForAuthorizedStaff, CancellationToken ct = default) => throw new NotImplementedException();
    }
}
