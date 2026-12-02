using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Notification;
using Nawly.Abstraction.IServices.Payment;
using Nawly.Abstraction.IServices.Sms;
using Nawly.Domain.Contracts;
using Nawly.Domain.Contracts.GenericReposPattern;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Contracts.SpecificationPattern;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Events;
using Nawly.Domain.Models.Delivery;
using Nawly.Domain.Models.Identity;
using Nawly.Domain.Models.Payments;
using Nawly.Domain.Models.Platform;
using Nawly.Persistence.Adapters;
using Nawly.Persistence.ProgramExtensions;
using Nawly.Services.ServicesImplementation;
using Nawly.Services.ServicesImplementation.Order;
using Nawly.Services.ServicesImplementation.Payment;
using Nawly.Services.ServicesImplementation.Pricing.StrategyPattern;
using Nawly.Shared.Common.Configuration;
using Nawly.Shared.Common.Pagination;
using Nawly.Shared.Common.Params.Payment;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Catalog;
using Nawly.Shared.DTOs.Delivery;
using Nawly.Shared.DTOs.Order;
using Nawly.Shared.DTOs.Payment;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;
using Nawly.Shared.EnumHelper.StoreEnums;
using Nawly.Shared.EnumHelper.UserEnums;
using Nawly.Web;
using DeliveryEntity = Nawly.Domain.Models.Delivery.Delivery;
using OrderEntity = Nawly.Domain.Models.Ordering.Order;
using PaymentEntity = Nawly.Domain.Models.Payments.Payment;
using StoreEntity = Nawly.Domain.Models.Catalog.Store;

namespace Nawly.Tests;

public sealed class PaymentAndStartupHardeningTests
{
    private const string ValidProdConn = "Host=10.0.0.10;Port=5432;Database=nawly_prod;Username=nawly_prod;Password=StrongProdDbPassword_2026!#";
    private const string ValidJwtSecret = "Prod-Jwt-Signing-Secret-With-At-Least-32-Bytes-2026!#";
    private const string ValidCodePepper = "Prod-Hmac-Code-Pepper-With-At-Least-32-Bytes-2026!#";
    private const string ValidStorageSecret = "Prod-Storage-Signing-Key-At-Least-32-Bytes-2026!#";
    private const string ValidSmsEndpoint = "https://sms.provider.example.eg/v1/messages";
    private const string ValidSmsApiKey = "live_sms_api_key_998877665544332211";
    private const string ValidWebhookSecret = "Prod-Payment-Webhook-Secret-At-Least-32-Bytes-2026!#";

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("too-short")]
    [InlineData("CHANGE_ME_Prod-Webhook-Secret-At-Least-32-Bytes")]
    public void ProductionStartup_OnlinePaymentsEnabled_RejectsInvalidWebhookSecretInBothDiAndStartupGuards(string? invalidSecret)
    {
        var prodEnv = new FakeHostEnvironment(Environments.Production);
        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["ConnectionStrings:DefaultConnection"] = ValidProdConn,
            ["Jwt:SecretKey"] = ValidJwtSecret,
            ["Security:CodePepper"] = ValidCodePepper,
            ["Storage:SigningSecret"] = ValidStorageSecret,
            ["Sms:EndpointUrl"] = ValidSmsEndpoint,
            ["Sms:ApiKey"] = ValidSmsApiKey,
            ["Seeding:EnableDemoData"] = "false",
            ["Payments:OnlinePaymentsEnabled"] = "true",
            ["Payments:WebhookSecret"] = invalidSecret
        });

        var services = new ServiceCollection();
        services.AddSingleton<IPaymentGateway>(new StubLivePaymentGateway());

        Assert.Throws<InvalidOperationException>(() =>
            services.AddPersistenceServices(config, prodEnv));

        var provider = new ServiceCollection()
            .AddSingleton<ISmsSender>(new StubLiveSmsSender())
            .AddSingleton<IPaymentGateway>(new StubLivePaymentGateway())
            .BuildServiceProvider();

        Assert.Throws<InvalidOperationException>(() =>
            Program.ValidateStartupGuards(provider, config, prodEnv));
    }

    [Fact]
    public void ProductionStartup_OnlinePaymentsEnabled_WithLiveGatewayAndStrongWebhookSecret_Succeeds()
    {
        var prodEnv = new FakeHostEnvironment(Environments.Production);
        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["ConnectionStrings:DefaultConnection"] = ValidProdConn,
            ["Jwt:SecretKey"] = ValidJwtSecret,
            ["Security:CodePepper"] = ValidCodePepper,
            ["Storage:SigningSecret"] = ValidStorageSecret,
            ["Sms:EndpointUrl"] = ValidSmsEndpoint,
            ["Sms:ApiKey"] = ValidSmsApiKey,
            ["Seeding:EnableDemoData"] = "false",
            ["Payments:OnlinePaymentsEnabled"] = "true",
            ["Payments:WebhookSecret"] = ValidWebhookSecret
        });

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IPaymentGateway>(new StubLivePaymentGateway());
        services.AddPersistenceServices(config, prodEnv);

        var provider = new ServiceCollection()
            .AddSingleton<ISmsSender>(new StubLiveSmsSender())
            .AddSingleton<IPaymentGateway>(new StubLivePaymentGateway())
            .BuildServiceProvider();

        var ex = Record.Exception(() => Program.ValidateStartupGuards(provider, config, prodEnv));
        Assert.Null(ex);
    }

    [Fact]
    public void Payment_TotalRefunded_IgnoresSoftDeletedAndNonCompletedRefunds()
    {
        var payment = new PaymentEntity
        {
            OrderId = Guid.NewGuid(),
            Method = PaymentMethod.Card,
            Provider = PaymentProvider.Paymob,
            Amount = 100m,
            Currency = "EGP",
            Status = PaymentStatus.PartiallyRefunded,
            Refunds =
            [
                new Refund { Amount = 25m, Status = RefundStatus.Completed, IsDeleted = false },
                new Refund { Amount = 50m, Status = RefundStatus.Completed, IsDeleted = true },
                new Refund { Amount = 30m, Status = RefundStatus.Pending, IsDeleted = false },
                new Refund { Amount = 40m, Status = RefundStatus.Failed, IsDeleted = false }
            ]
        };

        Assert.Equal(25m, payment.TotalRefunded);
        Assert.Equal(75m, payment.RemainingRefundable);
    }

    [Fact]
    public async Task PaymentService_RequestRefundAsync_DbUpdateConcurrencyException_Returns409AndNeverCallsGateway()
    {
        var uow = new ThrowingConcurrencyUnitOfWork();
        var gateway = new SpyPaymentGateway();
        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["Payments:OnlinePaymentsEnabled"] = "true"
        });

        var sut = new PaymentService(
            uow,
            new DummyOrderRepository(),
            gateway,
            new NoOpDomainEventDispatcher(),
            new SpyRealtimeNotifier(),
            new StubCurrentUser(Guid.NewGuid()),
            config,
            new FixedClock(DateTimeOffset.UtcNow),
            new SecretCodeProtector("UnitTest-Code-Pepper-At-Least-32-Bytes-2026!#"));

        var result = await sut.RequestRefundAsync(
            Guid.NewGuid(),
            Guid.NewGuid(),
            new RefundRequestDto(50m, "duplicate_click"),
            CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal(409, result.Error.StatusCode);
        Assert.Equal("payment.concurrent_refund_conflict", result.Error.Code);
        Assert.Equal(0, gateway.RefundCalls);
    }

    [Fact]
    public async Task OrderService_CancelPaidOnlineOrder_TriggersRefundPostCommit_AndAlertsOnGatewayFailureWithoutRollingBack()
    {
        var customerUserId = Guid.NewGuid();
        var customerProfile = new CustomerProfile
        {
            Id = Guid.NewGuid(),
            UserId = customerUserId
        };
        var store = new StoreEntity
        {
            Id = Guid.NewGuid(),
            Name = "Test Store",
            NameAr = "متجر",
            Status = StoreStatus.Active
        };

        var order1 = OrderEntity.CreateNew(
            "NW-POST-1",
            customerProfile.Id,
            store.Id,
            PaymentMethod.Card,
            FulfilmentType.Pickup,
            Guid.NewGuid(),
            DateTimeOffset.UtcNow,
            customerUserId);
        order1.ConfirmOnlinePayment(DateTimeOffset.UtcNow);
        order1.Store = store;
        order1.Total = 100m;

        var payment1 = new PaymentEntity
        {
            Id = Guid.NewGuid(),
            OrderId = order1.Id,
            Method = PaymentMethod.Card,
            Provider = PaymentProvider.Paymob,
            ProviderTransactionId = "sbx_txn_1",
            Amount = 100m,
            Currency = "EGP",
            Status = PaymentStatus.Captured
        };

        // Case 1: Post-commit refund succeeds AFTER transaction commits
        var uow = new TrackingOrderCancelUnitOfWork(customerProfile, [payment1]);
        var orderRepo = new InMemoryOrderRepo(order1);
        var paymentService = new SpyPaymentService(uow)
        {
            NextResult = _ => Result.Success(new RefundDto(
                Guid.NewGuid(),
                payment1.Id,
                100m,
                CancelReasonCode.CustomerChangedMind.ToString(),
                RefundStatus.Completed,
                "sbx_ref_1",
                customerUserId,
                DateTimeOffset.UtcNow,
                DateTimeOffset.UtcNow))
        };
        var realtime = new SpyRealtimeNotifier();
        var sut = CreateOrderService(uow, orderRepo, paymentService, realtime, customerUserId);

        var cancelSuccess = await sut.CancelByCustomerAsync(
            customerUserId,
            order1.Id,
            new CancelOrderDto(CancelReasonCode.CustomerChangedMind, "Changed mind"),
            CancellationToken.None);

        Assert.True(cancelSuccess.IsSuccess);
        Assert.Equal(OrderStatus.Cancelled, cancelSuccess.Value.Status);
        var call1 = Assert.Single(paymentService.Calls);
        Assert.False(call1.WasInsideTransaction);
        Assert.Equal(payment1.Id, call1.PaymentId);
        Assert.Equal(100m, call1.Request.Amount);
        Assert.Empty(realtime.DispatchAlerts);

        // Case 2: Post-commit refund fails -> order stays Cancelled and dispatch alert fires
        var order2 = OrderEntity.CreateNew(
            "NW-POST-2",
            customerProfile.Id,
            store.Id,
            PaymentMethod.Card,
            FulfilmentType.Pickup,
            Guid.NewGuid(),
            DateTimeOffset.UtcNow,
            customerUserId);
        order2.ConfirmOnlinePayment(DateTimeOffset.UtcNow);
        order2.Store = store;
        order2.Total = 150m;

        var payment2 = new PaymentEntity
        {
            Id = Guid.NewGuid(),
            OrderId = order2.Id,
            Method = PaymentMethod.Card,
            Provider = PaymentProvider.Paymob,
            ProviderTransactionId = "sbx_txn_2",
            Amount = 150m,
            Currency = "EGP",
            Status = PaymentStatus.Captured
        };

        uow.AddPayment(payment2);
        orderRepo.StoreOrder(order2);
        paymentService.Calls.Clear();
        paymentService.NextResult = _ => Result.Failure<RefundDto>(
            Error.Unprocessable("payment.gateway_down", "Simulated gateway outage."));

        var cancelWithFailedRefund = await sut.CancelByCustomerAsync(
            customerUserId,
            order2.Id,
            new CancelOrderDto(CancelReasonCode.CustomerChangedMind, "Need refund"),
            CancellationToken.None);

        Assert.True(cancelWithFailedRefund.IsSuccess);
        Assert.Equal(OrderStatus.Cancelled, cancelWithFailedRefund.Value.Status);
        var call2 = Assert.Single(paymentService.Calls);
        Assert.False(call2.WasInsideTransaction);
        Assert.Equal(payment2.Id, call2.PaymentId);
        Assert.Equal(150m, call2.Request.Amount);

        var alert = Assert.Single(realtime.DispatchAlerts);
        Assert.Equal(order2.Id, alert.OrderId);
        Assert.Contains("Manual refund required", alert.Reason, StringComparison.OrdinalIgnoreCase);
    }

    private static OrderService CreateOrderService(
        IUnitOfWork unitOfWork,
        IOrderRepository orderRepository,
        IPaymentService paymentService,
        IRealtimeNotifier realtimeNotifier,
        Guid userId) => new(
            unitOfWork,
            orderRepository,
            new FakeDeliveryRepository(),
            paymentService,
            new DefaultPricingPolicy(),
            new DefaultCommissionPolicy(),
            realtimeNotifier,
            new NoOpDomainEventDispatcher(),
            new StubCurrentUser(userId),
            new FixedClock(DateTimeOffset.UtcNow),
            Options.Create(new NawlyOperationalOptions()),
            new SecretCodeProtector("UnitTest-Code-Pepper-At-Least-32-Bytes-2026!#"),
            NullLogger<OrderService>.Instance);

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

    private sealed class StubLivePaymentGateway : IPaymentGateway
    {
        public Task<Result<GatewayIntentionResult>> CreateIntentionAsync(GatewayIntentionRequest request, CancellationToken ct = default)
            => throw new NotImplementedException();

        public bool VerifyWebhookSignature(string rawPayload, IReadOnlyDictionary<string, string> headers) => true;

        public Task<Result<GatewayTransactionStatus>> GetTransactionStatusAsync(string providerOrderId, CancellationToken ct = default)
            => throw new NotImplementedException();

        public Task<Result<GatewayRefundResult>> RefundAsync(string providerTransactionId, decimal amount, string reason, CancellationToken ct = default)
            => throw new NotImplementedException();
    }

    private sealed class SpyPaymentGateway : IPaymentGateway
    {
        public int RefundCalls { get; private set; }

        public Task<Result<GatewayIntentionResult>> CreateIntentionAsync(GatewayIntentionRequest request, CancellationToken ct = default)
            => throw new NotImplementedException();

        public bool VerifyWebhookSignature(string rawPayload, IReadOnlyDictionary<string, string> headers) => true;

        public Task<Result<GatewayTransactionStatus>> GetTransactionStatusAsync(string providerOrderId, CancellationToken ct = default)
            => throw new NotImplementedException();

        public Task<Result<GatewayRefundResult>> RefundAsync(string providerTransactionId, decimal amount, string reason, CancellationToken ct = default)
        {
            RefundCalls++;
            return Task.FromResult(Result.Success(new GatewayRefundResult("sbx_ref_unused", RefundStatus.Completed)));
        }
    }

    private sealed class ThrowingConcurrencyUnitOfWork : IUnitOfWork
    {
        private readonly InMemoryGenericRepo<SystemSetting, Guid> _settings = new(_ => null, _ => null);

        public IGenericRepo<TEntity, TKey> GetRepository<TEntity, TKey>() where TEntity : class, IEntity<TKey>
        {
            if (typeof(TEntity) == typeof(SystemSetting))
                return (IGenericRepo<TEntity, TKey>)(object)_settings;

            throw new NotSupportedException($"Unexpected repository {typeof(TEntity).Name}.");
        }

        public Task<int> SaveChangesAsync(CancellationToken cancellationToken = default) => Task.FromResult(0);

        public Task<TResult> ExecuteInTransactionAsync<TResult>(
            Func<CancellationToken, Task<TResult>> operation,
            CancellationToken cancellationToken = default) where TResult : Result
            => throw new DbUpdateConcurrencyException("Simulated PostgreSQL xmin conflict.");

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private sealed class TrackingOrderCancelUnitOfWork(
        CustomerProfile customer,
        IEnumerable<PaymentEntity> initialPayments) : IUnitOfWork
    {
        private readonly Dictionary<Guid, PaymentEntity> _payments = initialPayments.ToDictionary(p => p.OrderId);
        private readonly InMemoryGenericRepo<CustomerProfile, Guid> _customers = new(_ => customer, _ => customer);
        private readonly InMemoryGenericRepo<SystemSetting, Guid> _settings = new(_ => null, _ => null);
        private readonly InMemoryGenericRepo<AuditLog, Guid> _auditLogs = new(_ => null, _ => null);

        public bool InTransaction { get; private set; }

        public void AddPayment(PaymentEntity payment) => _payments[payment.OrderId] = payment;

        public IGenericRepo<TEntity, TKey> GetRepository<TEntity, TKey>() where TEntity : class, IEntity<TKey>
        {
            if (typeof(TEntity) == typeof(CustomerProfile))
                return (IGenericRepo<TEntity, TKey>)(object)_customers;

            if (typeof(TEntity) == typeof(SystemSetting))
                return (IGenericRepo<TEntity, TKey>)(object)_settings;

            if (typeof(TEntity) == typeof(AuditLog))
                return (IGenericRepo<TEntity, TKey>)(object)_auditLogs;

            if (typeof(TEntity) == typeof(PaymentEntity))
            {
                return (IGenericRepo<TEntity, TKey>)(object)new InMemoryGenericRepo<PaymentEntity, Guid>(
                    id => _payments.Values.FirstOrDefault(p => p.Id == id),
                    spec => _payments.Values.AsQueryable().Where(spec.Criteria!).FirstOrDefault());
            }

            throw new NotSupportedException($"Unexpected repository request for {typeof(TEntity).Name}.");
        }

        public Task<int> SaveChangesAsync(CancellationToken cancellationToken = default) => Task.FromResult(1);

        public async Task<TResult> ExecuteInTransactionAsync<TResult>(
            Func<CancellationToken, Task<TResult>> operation,
            CancellationToken cancellationToken = default) where TResult : Result
        {
            InTransaction = true;
            try
            {
                return await operation(cancellationToken);
            }
            finally
            {
                InTransaction = false;
            }
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private sealed class SpyPaymentService(TrackingOrderCancelUnitOfWork uow) : IPaymentService
    {
        public List<(Guid AdminUserId, Guid PaymentId, RefundRequestDto Request, bool WasInsideTransaction)> Calls { get; } = [];
        public Func<RefundRequestDto, Result<RefundDto>>? NextResult { get; set; }

        public Task<bool> IsOnlinePaymentsEnabledAsync(CancellationToken ct = default) => Task.FromResult(true);

        public Task<Result<InitiatePaymentResponseDto>> InitiateAsync(Guid userId, Guid orderId, Guid idempotencyKey, CancellationToken ct = default)
            => throw new NotImplementedException();

        public Task<Result<WebhookProcessResultDto>> ProcessWebhookAsync(PaymentProvider provider, string rawPayload, IReadOnlyDictionary<string, string> headers, CancellationToken ct = default)
            => throw new NotImplementedException();

        public Task<Result<PaginationResponse<PaymentDto>>> SearchPaymentsAsync(PaymentQueryParams queryParams, CancellationToken ct = default)
            => throw new NotImplementedException();

        public Task<Result<PaymentDto>> GetByOrderIdAsync(Guid orderId, CancellationToken ct = default)
            => throw new NotImplementedException();

        public Task<Result<RefundDto>> RequestRefundAsync(Guid adminUserId, Guid paymentId, RefundRequestDto request, CancellationToken ct = default)
        {
            Calls.Add((adminUserId, paymentId, request, uow.InTransaction));
            return Task.FromResult(NextResult!(request));
        }
    }

    private sealed class InMemoryGenericRepo<TEntity, TKey>(
        Func<TKey, TEntity?> byId,
        Func<ISpecifications<TEntity, TKey>, TEntity?> bySpec)
        : IGenericRepo<TEntity, TKey> where TEntity : class, IEntity<TKey>
    {
        public Task<IReadOnlyList<TEntity>> GetAllAsync(CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<TEntity>>([]);
        public Task<IReadOnlyList<TEntity>> GetAllWithSpecAsync(ISpecifications<TEntity, TKey> specifications, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<TEntity>>([]);
        public Task<TEntity?> GetByIdAsync(TKey id, CancellationToken cancellationToken = default) => Task.FromResult(byId(id));
        public Task<TEntity?> GetByIdWithSpecAsync(ISpecifications<TEntity, TKey> specifications, CancellationToken cancellationToken = default) => Task.FromResult(bySpec(specifications));
        public Task<int> GetCountAsync(ISpecifications<TEntity, TKey> specifications, CancellationToken cancellationToken = default) => Task.FromResult(0);
        public Task<bool> AnyAsync(ISpecifications<TEntity, TKey> specifications, CancellationToken cancellationToken = default) => Task.FromResult(false);
        public Task AddAsync(TEntity entity, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task AddRangeAsync(IEnumerable<TEntity> entities, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public void Update(TEntity entity) { }
        public void Delete(TEntity entity) { }
    }

    private sealed class InMemoryOrderRepo(OrderEntity initialOrder) : IOrderRepository
    {
        private readonly Dictionary<Guid, OrderEntity> _orders = new() { [initialOrder.Id] = initialOrder };

        public void StoreOrder(OrderEntity order) => _orders[order.Id] = order;

        public Task<OrderEntity?> GetByOrderNumberAsync(string orderNumber, CancellationToken cancellationToken = default) => Task.FromResult<OrderEntity?>(null);
        public Task<OrderEntity?> GetByIdempotencyKeyAsync(Guid customerId, Guid idempotencyKey, CancellationToken cancellationToken = default) => Task.FromResult<OrderEntity?>(null);
        public Task AcquireCustomerCheckoutLockAsync(Guid customerId, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task<int> GetNextDailySequenceAsync(DateOnly cairoDate, CancellationToken cancellationToken = default) => Task.FromResult(1);
        public Task<IReadOnlyList<OrderEntity>> GetExpiredUnacceptedOrdersAsync(DateTimeOffset placedBeforeUtc, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<OrderEntity>>([]);
        public Task<bool> TryDecrementStockAtomicallyAsync(Guid productId, int quantity, CancellationToken cancellationToken = default) => Task.FromResult(true);
        public Task RestoreStockAtomicallyAsync(Guid productId, int quantity, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task<Result<int>> TryClaimCouponAtomicallyAsync(Guid couponId, Guid userId, DateTimeOffset utcNow, CancellationToken cancellationToken = default) => throw new NotImplementedException();
        public Task<bool> ReleaseCouponRedemptionByOrderAsync(Guid orderId, DateTimeOffset utcNow, CancellationToken cancellationToken = default) => Task.FromResult(true);
        public Task<IReadOnlyList<OrderEntity>> GetAllAsync(CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<OrderEntity>>([.. _orders.Values]);
        public Task<IReadOnlyList<OrderEntity>> GetAllWithSpecAsync(ISpecifications<OrderEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<OrderEntity>>([]);
        public Task<OrderEntity?> GetByIdAsync(Guid id, CancellationToken cancellationToken = default) => Task.FromResult(_orders.GetValueOrDefault(id));
        public Task<OrderEntity?> GetByIdWithSpecAsync(ISpecifications<OrderEntity, Guid> specifications, CancellationToken cancellationToken = default)
            => Task.FromResult(_orders.Values.AsQueryable().Where(specifications.Criteria!).FirstOrDefault());
        public Task<int> GetCountAsync(ISpecifications<OrderEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(0);
        public Task<bool> AnyAsync(ISpecifications<OrderEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(false);
        public Task AddAsync(OrderEntity entity, CancellationToken cancellationToken = default) { _orders[entity.Id] = entity; return Task.CompletedTask; }
        public Task AddRangeAsync(IEnumerable<OrderEntity> entities, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public void Update(OrderEntity entity) => _orders[entity.Id] = entity;
        public void Delete(OrderEntity entity) { }
    }

    private sealed class DummyOrderRepository : IOrderRepository
    {
        public Task<OrderEntity?> GetByOrderNumberAsync(string orderNumber, CancellationToken cancellationToken = default) => Task.FromResult<OrderEntity?>(null);
        public Task<OrderEntity?> GetByIdempotencyKeyAsync(Guid customerId, Guid idempotencyKey, CancellationToken cancellationToken = default) => Task.FromResult<OrderEntity?>(null);
        public Task AcquireCustomerCheckoutLockAsync(Guid customerId, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task<int> GetNextDailySequenceAsync(DateOnly cairoDate, CancellationToken cancellationToken = default) => Task.FromResult(1);
        public Task<IReadOnlyList<OrderEntity>> GetExpiredUnacceptedOrdersAsync(DateTimeOffset placedBeforeUtc, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<OrderEntity>>([]);
        public Task<bool> TryDecrementStockAtomicallyAsync(Guid productId, int quantity, CancellationToken cancellationToken = default) => Task.FromResult(true);
        public Task RestoreStockAtomicallyAsync(Guid productId, int quantity, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task<Result<int>> TryClaimCouponAtomicallyAsync(Guid couponId, Guid userId, DateTimeOffset utcNow, CancellationToken cancellationToken = default) => throw new NotImplementedException();
        public Task<bool> ReleaseCouponRedemptionByOrderAsync(Guid orderId, DateTimeOffset utcNow, CancellationToken cancellationToken = default) => Task.FromResult(true);
        public Task<IReadOnlyList<OrderEntity>> GetAllAsync(CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<OrderEntity>>([]);
        public Task<IReadOnlyList<OrderEntity>> GetAllWithSpecAsync(ISpecifications<OrderEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<OrderEntity>>([]);
        public Task<OrderEntity?> GetByIdAsync(Guid id, CancellationToken cancellationToken = default) => Task.FromResult<OrderEntity?>(null);
        public Task<OrderEntity?> GetByIdWithSpecAsync(ISpecifications<OrderEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult<OrderEntity?>(null);
        public Task<int> GetCountAsync(ISpecifications<OrderEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(0);
        public Task<bool> AnyAsync(ISpecifications<OrderEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(false);
        public Task AddAsync(OrderEntity entity, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task AddRangeAsync(IEnumerable<OrderEntity> entities, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public void Update(OrderEntity entity) { }
        public void Delete(OrderEntity entity) { }
    }

    private sealed class FakeDeliveryRepository : IDeliveryRepository
    {
        public Task<bool> TryAssignCourierAtomicallyAsync(Guid deliveryId, Guid courierId, DateTimeOffset assignedAtUtc, CancellationToken cancellationToken = default) => Task.FromResult(false);
        public Task<CourierProfile?> LockAndGetCourierByIdAsync(Guid courierId, CancellationToken cancellationToken = default) => Task.FromResult<CourierProfile?>(null);
        public Task<CourierProfile?> LockAndGetCourierByUserIdAsync(Guid userId, CancellationToken cancellationToken = default) => Task.FromResult<CourierProfile?>(null);
        public Task<DeliveryEntity?> GetByOrderIdAsync(Guid orderId, CancellationToken cancellationToken = default) => Task.FromResult<DeliveryEntity?>(null);
        public Task<IReadOnlyList<DeliveryEntity>> GetActiveByCourierIdAsync(Guid courierId, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<DeliveryEntity>>([]);
        public Task<IReadOnlyList<CourierProfile>> GetEligibleCouriersForDispatchAsync(DateTimeOffset locationUpdatedSinceUtc, decimal? maxCashOnHand = null, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<CourierProfile>>([]);
        public Task<IReadOnlyList<DeliveryEntity>> GetAllAsync(CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<DeliveryEntity>>([]);
        public Task<IReadOnlyList<DeliveryEntity>> GetAllWithSpecAsync(ISpecifications<DeliveryEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<DeliveryEntity>>([]);
        public Task<DeliveryEntity?> GetByIdAsync(Guid id, CancellationToken cancellationToken = default) => Task.FromResult<DeliveryEntity?>(null);
        public Task<DeliveryEntity?> GetByIdWithSpecAsync(ISpecifications<DeliveryEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult<DeliveryEntity?>(null);
        public Task<int> GetCountAsync(ISpecifications<DeliveryEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(0);
        public Task<bool> AnyAsync(ISpecifications<DeliveryEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(false);
        public Task AddAsync(DeliveryEntity entity, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task AddRangeAsync(IEnumerable<DeliveryEntity> entities, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public void Update(DeliveryEntity entity) { }
        public void Delete(DeliveryEntity entity) { }
    }

    private sealed class SpyRealtimeNotifier : IRealtimeNotifier
    {
        public List<(Guid OrderId, string Reason)> DispatchAlerts { get; } = [];

        public Task NotifyOrderStatusChangedAsync(Guid orderId, Guid customerId, Guid storeId, OrderStatus status, DateTimeOffset? estimatedDeliveryAt, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyNewOrderAsync(Guid storeId, OrderSummaryDto order, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyCourierAssignedAsync(Guid orderId, Guid courierId, string courierFirstName, string maskedPhone, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyCourierLocationAsync(Guid orderId, double latitude, double longitude, DateTimeOffset recordedAt, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyDeliveryOfferAsync(Guid courierId, DeliveryOfferDto offer, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyOfferExpiredOrTakenAsync(Guid courierId, Guid offerId, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyDispatchAlertAsync(Guid orderId, string reason, CancellationToken ct = default)
        {
            DispatchAlerts.Add((orderId, reason));
            return Task.CompletedTask;
        }
        public Task NotifyStoreAvailabilityChangedAsync(StoreAvailabilityChangedDto update, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyProductAvailabilityChangedAsync(ProductAvailabilityChangedDto update, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class NoOpDomainEventDispatcher : IDomainEventDispatcher
    {
        public Task DispatchAsync(IEnumerable<IDomainEvent> events, CancellationToken cancellationToken = default) => Task.CompletedTask;
    }

    private sealed class StubCurrentUser(Guid userId) : ICurrentUser
    {
        public Guid? UserId => userId;
        public Guid? StoreId => null;
        public IReadOnlyCollection<string> Roles => [RoleNames.Customer];
        public bool IsAuthenticated => true;
        public string? IpAddress => "127.0.0.1";
        public string? UserAgent => "NawlyTests";
        public string? CorrelationId => "test-corr";
        public bool HasRole(string role) => Roles.Contains(role, StringComparer.OrdinalIgnoreCase);
    }

    private sealed class FixedClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow => utcNow;
        public DateTimeOffset CairoNow => utcNow.ToOffset(TimeSpan.FromHours(2));
        public TimeOnly CairoLocalTime => TimeOnly.FromDateTime(CairoNow.DateTime);
        public DayOfWeek CairoDayOfWeek => CairoNow.DayOfWeek;
        public DateOnly CairoDate => DateOnly.FromDateTime(CairoNow.DateTime);
        public DateTimeOffset ToCairoTime(DateTimeOffset utcTime) => utcTime.ToOffset(TimeSpan.FromHours(2));
    }
}
