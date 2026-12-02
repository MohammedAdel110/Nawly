using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Notification;
using Nawly.Abstraction.IServices.Order;
using Nawly.Abstraction.IServices.Payment;
using Nawly.Abstraction.IServices.Review;
using Nawly.Domain.Contracts;
using Nawly.Domain.Contracts.GenericReposPattern;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Contracts.SpecificationPattern;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Events;
using Nawly.Domain.Models.Catalog;
using Nawly.Domain.Models.Delivery;
using Nawly.Domain.Models.Identity;
using Nawly.Domain.Models.Ordering;
using Nawly.Domain.Models.Platform;
using Nawly.Presentation.Controllers.Order;
using Nawly.Presentation.Controllers.Payment;
using Nawly.Services.ServicesImplementation;
using Nawly.Services.ServicesImplementation.Order;
using Nawly.Services.ServicesImplementation.Pricing.StrategyPattern;
using Nawly.Shared.Common.Configuration;
using Nawly.Shared.Common.Pagination;
using Nawly.Shared.Common.Params.Order;
using Nawly.Shared.Common.Params.Payment;
using Nawly.Shared.Common.Params.Review;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Catalog;
using Nawly.Shared.DTOs.Delivery;
using Nawly.Shared.DTOs.Order;
using Nawly.Shared.DTOs.Payment;
using Nawly.Shared.DTOs.Review;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;
using Nawly.Shared.EnumHelper.StoreEnums;
using Nawly.Shared.EnumHelper.UserEnums;
using OrderEntity = Nawly.Domain.Models.Ordering.Order;
using PaymentEntity = Nawly.Domain.Models.Payments.Payment;

namespace Nawly.Tests;

public sealed class CheckoutIdempotencyAndStockLockingTests
{
    [Fact]
    public async Task OrdersController_PlaceOrder_MissingEmptyOrInvalidIdempotencyKey_Returns400AndNeverCallsService()
    {
        var userId = Guid.NewGuid();
        var orderService = new SpyOrderService();

        // Case A: Missing header and null fallback -> 400 order.idempotency_required
        var controllerMissing = CreateOrdersController(orderService, userId);
        var resMissing = await controllerMissing.PlaceOrder(
            new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, IdempotencyKey: null),
            CancellationToken.None);
        AssertProblemResult(resMissing, 400, "order.idempotency_required");

        // Case B: Missing header and Guid.Empty fallback -> 400 order.idempotency_required
        var controllerEmptyFallback = CreateOrdersController(orderService, userId);
        var resEmptyFallback = await controllerEmptyFallback.PlaceOrder(
            new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, IdempotencyKey: Guid.Empty),
            CancellationToken.None);
        AssertProblemResult(resEmptyFallback, 400, "order.idempotency_required");

        // Case C: Non-GUID header -> 400 order.invalid_idempotency_key
        var controllerMalformed = CreateOrdersController(orderService, userId, idempotencyHeader: "not-a-guid");
        var resMalformed = await controllerMalformed.PlaceOrder(
            new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, IdempotencyKey: null),
            CancellationToken.None);
        AssertProblemResult(resMalformed, 400, "order.invalid_idempotency_key");

        Assert.Equal(0, orderService.PlaceOrderCalls);
    }

    [Fact]
    public async Task PaymentsController_InitiatePayment_MissingEmptyOrInvalidIdempotencyKey_Returns400AndNeverCallsService()
    {
        var userId = Guid.NewGuid();
        var orderId = Guid.NewGuid();
        var paymentService = new SpyPaymentService();
        var orderService = new SpyOrderService();

        // Case A: Missing header -> 400 payment.idempotency_required
        var controllerMissing = CreatePaymentsController(paymentService, orderService, userId);
        var resMissing = await controllerMissing.InitiatePayment(orderId, CancellationToken.None);
        AssertProblemResult(resMissing, 400, "payment.idempotency_required");

        // Case B: Whitespace header -> 400 payment.idempotency_required
        var controllerWhitespace = CreatePaymentsController(paymentService, orderService, userId, idempotencyHeader: "   ");
        var resWhitespace = await controllerWhitespace.InitiatePayment(orderId, CancellationToken.None);
        AssertProblemResult(resWhitespace, 400, "payment.idempotency_required");

        // Case C: All-zero GUID header -> 400 payment.invalid_idempotency_key
        var controllerZero = CreatePaymentsController(paymentService, orderService, userId, idempotencyHeader: Guid.Empty.ToString());
        var resZero = await controllerZero.InitiatePayment(orderId, CancellationToken.None);
        AssertProblemResult(resZero, 400, "payment.invalid_idempotency_key");

        Assert.Equal(0, paymentService.InitiateCalls);
    }

    [Fact]
    public async Task OrderService_PlaceOrderAndCancel_AggregatesDuplicateProducts_LocksInAscendingProductIdOrder_AndDetectsSoldOut()
    {
        var userId = Guid.NewGuid();
        var customerId = Guid.NewGuid();
        var storeId = Guid.NewGuid();
        var lowProductId = Guid.Parse("00000000-0000-0000-0000-000000000001");
        var highProductId = Guid.Parse("ffffffff-ffff-ffff-ffff-ffffffffffff");
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 1, 12, 0, 0, TimeSpan.Zero));

        var customer = new CustomerProfile
        {
            Id = customerId,
            UserId = userId,
            CreatedAt = clock.UtcNow
        };
        var user = new AppUser
        {
            Id = userId,
            FullName = "Unit Test Customer",
            PhoneNumber = "+201000000999",
            Status = UserStatus.Active
        };
        var store = new Store
        {
            Id = storeId,
            Name = "Test Kitchen",
            NameAr = "مطبخ اختبار",
            Status = StoreStatus.Active,
            IsAcceptingOrders = true,
            DeliveryMode = DeliveryMode.PlatformCourier,
            MinOrderAmount = 10m,
            OpeningHours =
            [
                new StoreOpeningHour
                {
                    StoreId = storeId,
                    DayOfWeek = clock.CairoDayOfWeek,
                    OpensAt = new TimeOnly(0, 0),
                    ClosesAt = new TimeOnly(23, 59)
                }
            ]
        };

        var highProduct = new Product
        {
            Id = highProductId,
            StoreId = storeId,
            Name = "Signature Burger",
            NameAr = "برجر",
            Price = 50m,
            IsAvailable = true,
            StockQuantity = 2
        };
        var lowProduct = new Product
        {
            Id = lowProductId,
            StoreId = storeId,
            Name = "Crispy Fries",
            NameAr = "بطاطس",
            Price = 20m,
            IsAvailable = true,
            StockQuantity = 5
        };

        // Cart has duplicate highProductId lines separated by lowProductId, deliberately unsorted
        var cart = new Cart
        {
            Id = Guid.NewGuid(),
            CustomerId = customerId,
            StoreId = storeId,
            Store = store,
            Items =
            [
                new CartItem
                {
                    ProductId = highProductId,
                    Product = highProduct,
                    Quantity = 1,
                    Note = "No onions"
                },
                new CartItem
                {
                    ProductId = lowProductId,
                    Product = lowProduct,
                    Quantity = 2,
                    Note = null
                },
                new CartItem
                {
                    ProductId = highProductId,
                    Product = highProduct,
                    Quantity = 1,
                    Note = "Extra spicy"
                }
            ]
        };

        var unitOfWork = new FakeUnitOfWork(customer, user, cart);
        var orderRepo = new SpyOrderRepository();
        var realtime = new SpyRealtimeNotifier();
        var sut = new OrderService(
            unitOfWork,
            orderRepo,
            new FakeDeliveryRepository(),
            new SpyPaymentService(),
            new DefaultPricingPolicy(),
            new DefaultCommissionPolicy(),
            realtime,
            new NoOpDomainEventDispatcher(),
            new StubCurrentUser(userId),
            clock,
            Options.Create(new NawlyOperationalOptions()),
            new SecretCodeProtector("UnitTest-Code-Pepper-At-Least-32-Bytes-2026!#"));

        var placeResult = await sut.PlaceOrderAsync(
            userId,
            new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash),
            Guid.NewGuid(),
            CancellationToken.None);

        Assert.True(placeResult.IsSuccess);
        Assert.Equal(3, placeResult.Value.Items.Count);

        // Stock decrements must execute in strict ascending ProductId order and aggregate duplicate lines (1 + 1 = 2)
        Assert.Equal(
            [(lowProductId, 2), (highProductId, 2)],
            orderRepo.DecrementCalls);

        // Because total qty 2 equals StockQuantity 2 on highProductId, sold-out notification must fire ONLY for highProductId
        var soldOutNotification = Assert.Single(realtime.AvailabilityUpdates);
        Assert.Equal(highProductId, soldOutNotification.ProductId);
        Assert.False(soldOutNotification.IsAvailable);

        // Now cancel the placed order and verify RestoreStockAtomicallyAsync also aggregates and sorts ascending by ProductId
        var cancelResult = await sut.CancelByCustomerAsync(
            userId,
            placeResult.Value.Id,
            new CancelOrderDto(CancelReasonCode.CustomerChangedMind, "Testing sorted restore"),
            CancellationToken.None);

        Assert.True(cancelResult.IsSuccess);
        Assert.Equal(
            [(lowProductId, 2), (highProductId, 2)],
            orderRepo.RestoreCalls);
    }

    private static OrdersController CreateOrdersController(
        IOrderService orderService,
        Guid userId,
        string? idempotencyHeader = null)
    {
        var services = new ServiceCollection()
            .AddSingleton<ICurrentUser>(new StubCurrentUser(userId))
            .BuildServiceProvider();

        var httpContext = new DefaultHttpContext { RequestServices = services };
        httpContext.Request.Path = "/api/v1/orders";
        if (idempotencyHeader is not null)
            httpContext.Request.Headers["Idempotency-Key"] = idempotencyHeader;

        return new OrdersController(orderService, new StubReviewService())
        {
            ControllerContext = new ControllerContext { HttpContext = httpContext }
        };
    }

    private static PaymentsController CreatePaymentsController(
        IPaymentService paymentService,
        IOrderService orderService,
        Guid userId,
        string? idempotencyHeader = null)
    {
        var services = new ServiceCollection()
            .AddSingleton<ICurrentUser>(new StubCurrentUser(userId))
            .BuildServiceProvider();

        var httpContext = new DefaultHttpContext { RequestServices = services };
        httpContext.Request.Path = "/api/v1/payments/orders/test/initiate";
        if (idempotencyHeader is not null)
            httpContext.Request.Headers["Idempotency-Key"] = idempotencyHeader;

        return new PaymentsController(paymentService, orderService)
        {
            ControllerContext = new ControllerContext { HttpContext = httpContext }
        };
    }

    private static void AssertProblemResult(IActionResult actionResult, int expectedStatus, string expectedCode)
    {
        var objectResult = Assert.IsType<ObjectResult>(actionResult);
        Assert.Equal(expectedStatus, objectResult.StatusCode);
        var problem = Assert.IsType<ProblemDetails>(objectResult.Value);
        Assert.Equal(expectedCode, problem.Title);
        Assert.Equal(expectedCode, problem.Extensions["code"]?.ToString());
    }

    private sealed class SpyOrderService : IOrderService
    {
        public int PlaceOrderCalls { get; private set; }

        public Task<Result<OrderDetailsDto>> PlaceOrderAsync(Guid userId, PlaceOrderRequestDto request, Guid idempotencyKey, CancellationToken ct = default)
        {
            PlaceOrderCalls++;
            throw new InvalidOperationException("PlaceOrderAsync should not be called when Idempotency-Key is missing or invalid.");
        }

        public Task<Result<PaginationResponse<OrderSummaryDto>>> GetCustomerOrdersAsync(Guid customerId, OrderQueryParams queryParams, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<PaginationResponse<OrderSummaryDto>>> GetStoreOrdersAsync(Guid storeId, OrderQueryParams queryParams, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<PaginationResponse<OrderSummaryDto>>> SearchOrdersAsync(OrderQueryParams queryParams, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> GetOrderDetailsAsync(Guid orderId, Guid actorUserId, IReadOnlyCollection<string> actorRoles, Guid? actorStoreId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> AcceptOrderAsync(Guid storeId, Guid orderId, Guid actorUserId, AcceptOrderDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> RejectOrderAsync(Guid storeId, Guid orderId, Guid actorUserId, RejectOrderDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> MarkPreparingAsync(Guid storeId, Guid orderId, Guid actorUserId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> MarkReadyForPickupAsync(Guid storeId, Guid orderId, Guid actorUserId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> MarkOutForSelfDeliveryAsync(Guid storeId, Guid orderId, Guid actorUserId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> CompleteStoreOrderAsync(Guid storeId, Guid orderId, Guid actorUserId, string? confirmationCode = null, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> CancelByCustomerAsync(Guid customerId, Guid orderId, CancelOrderDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<OrderDetailsDto>> AdminChangeStatusAsync(Guid adminUserId, Guid orderId, AdminChangeOrderStatusDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<int> AutoRejectExpiredOrdersAsync(TimeSpan timeout, CancellationToken ct = default) => throw new NotImplementedException();
    }

    private sealed class SpyPaymentService : IPaymentService
    {
        public int InitiateCalls { get; private set; }

        public Task<bool> IsOnlinePaymentsEnabledAsync(CancellationToken ct = default) => Task.FromResult(true);

        public Task<Result<InitiatePaymentResponseDto>> InitiateAsync(Guid userId, Guid orderId, Guid idempotencyKey, CancellationToken ct = default)
        {
            InitiateCalls++;
            throw new InvalidOperationException("InitiateAsync should not be called when Idempotency-Key is missing or invalid.");
        }

        public Task<Result<WebhookProcessResultDto>> ProcessWebhookAsync(PaymentProvider provider, string rawPayload, IReadOnlyDictionary<string, string> headers, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<PaginationResponse<PaymentDto>>> SearchPaymentsAsync(PaymentQueryParams queryParams, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<PaymentDto>> GetByOrderIdAsync(Guid orderId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<RefundDto>> RequestRefundAsync(Guid adminUserId, Guid paymentId, RefundRequestDto request, CancellationToken ct = default) => throw new NotImplementedException();
    }

    private sealed class StubReviewService : IReviewService
    {
        public Task<Result<ReviewDto>> CreateReviewAsync(Guid customerUserId, Guid orderId, CreateReviewDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<PaginationResponse<ReviewDto>>> GetReviewsAsync(ReviewQueryParams queryParams, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<ReviewDto>> ReplyToReviewAsync(Guid storeId, Guid reviewId, ReplyReviewDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<ReviewDto>> ModerateReviewAsync(Guid adminUserId, Guid reviewId, ModerateReviewDto request, CancellationToken ct = default) => throw new NotImplementedException();
    }

    private sealed class FakeUnitOfWork(CustomerProfile customer, AppUser user, Cart cart) : IUnitOfWork
    {
        private readonly InMemoryGenericRepo<CustomerProfile, Guid> _customers = new(_ => customer, _ => customer);
        private readonly InMemoryGenericRepo<Cart, Guid> _carts = new(_ => cart, _ => cart);
        private readonly InMemoryGenericRepo<AppUser, Guid> _users = new(_ => user, _ => user);
        private readonly InMemoryGenericRepo<SystemSetting, Guid> _settings = new(_ => null, _ => null);
        private readonly InMemoryGenericRepo<PaymentEntity, Guid> _payments = new(_ => null, _ => null);

        public IGenericRepo<TEntity, TKey> GetRepository<TEntity, TKey>() where TEntity : class, IEntity<TKey>
        {
            if (typeof(TEntity) == typeof(CustomerProfile))
                return (IGenericRepo<TEntity, TKey>)(object)_customers;
            if (typeof(TEntity) == typeof(Cart))
                return (IGenericRepo<TEntity, TKey>)(object)_carts;
            if (typeof(TEntity) == typeof(AppUser))
                return (IGenericRepo<TEntity, TKey>)(object)_users;
            if (typeof(TEntity) == typeof(SystemSetting))
                return (IGenericRepo<TEntity, TKey>)(object)_settings;
            if (typeof(TEntity) == typeof(PaymentEntity))
                return (IGenericRepo<TEntity, TKey>)(object)_payments;

            throw new NotSupportedException($"Unexpected repository request for {typeof(TEntity).Name}.");
        }

        public Task<int> SaveChangesAsync(CancellationToken cancellationToken = default) => Task.FromResult(1);

        public Task<TResult> ExecuteInTransactionAsync<TResult>(
            Func<CancellationToken, Task<TResult>> operation,
            CancellationToken cancellationToken = default) where TResult : Result
            => operation(cancellationToken);

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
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

    private sealed class SpyOrderRepository : IOrderRepository
    {
        private OrderEntity? _storedOrder;

        public List<(Guid ProductId, int Quantity)> DecrementCalls { get; } = [];
        public List<(Guid ProductId, int Quantity)> RestoreCalls { get; } = [];

        public Task<OrderEntity?> GetByOrderNumberAsync(string orderNumber, CancellationToken cancellationToken = default) => Task.FromResult<OrderEntity?>(null);
        public Task<OrderEntity?> GetByIdempotencyKeyAsync(Guid customerId, Guid idempotencyKey, CancellationToken cancellationToken = default) => Task.FromResult<OrderEntity?>(null);
        public Task AcquireCustomerCheckoutLockAsync(Guid customerId, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task<int> GetNextDailySequenceAsync(DateOnly cairoDate, CancellationToken cancellationToken = default) => Task.FromResult(1);
        public Task<IReadOnlyList<OrderEntity>> GetExpiredUnacceptedOrdersAsync(DateTimeOffset placedBeforeUtc, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<OrderEntity>>([]);

        public Task<bool> TryDecrementStockAtomicallyAsync(Guid productId, int quantity, CancellationToken cancellationToken = default)
        {
            DecrementCalls.Add((productId, quantity));
            return Task.FromResult(true);
        }

        public Task RestoreStockAtomicallyAsync(Guid productId, int quantity, CancellationToken cancellationToken = default)
        {
            RestoreCalls.Add((productId, quantity));
            return Task.CompletedTask;
        }

        public Task<Result<int>> TryClaimCouponAtomicallyAsync(Guid couponId, Guid userId, DateTimeOffset utcNow, CancellationToken cancellationToken = default) => throw new NotImplementedException();
        public Task<bool> ReleaseCouponRedemptionByOrderAsync(Guid orderId, DateTimeOffset utcNow, CancellationToken cancellationToken = default) => Task.FromResult(true);

        public Task<IReadOnlyList<OrderEntity>> GetAllAsync(CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<OrderEntity>>([]);
        public Task<IReadOnlyList<OrderEntity>> GetAllWithSpecAsync(ISpecifications<OrderEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<OrderEntity>>([]);
        public Task<OrderEntity?> GetByIdAsync(Guid id, CancellationToken cancellationToken = default) => Task.FromResult(_storedOrder?.Id == id ? _storedOrder : null);
        public Task<OrderEntity?> GetByIdWithSpecAsync(ISpecifications<OrderEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(_storedOrder);
        public Task<int> GetCountAsync(ISpecifications<OrderEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(0);
        public Task<bool> AnyAsync(ISpecifications<OrderEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(false);
        public Task AddAsync(OrderEntity entity, CancellationToken cancellationToken = default)
        {
            _storedOrder = entity;
            return Task.CompletedTask;
        }
        public Task AddRangeAsync(IEnumerable<OrderEntity> entities, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public void Update(OrderEntity entity) => _storedOrder = entity;
        public void Delete(OrderEntity entity) { }
    }

    private sealed class FakeDeliveryRepository : IDeliveryRepository
    {
        public Task<bool> TryAssignCourierAtomicallyAsync(Guid deliveryId, Guid courierId, DateTimeOffset assignedAtUtc, CancellationToken cancellationToken = default) => Task.FromResult(false);
        public Task<CourierProfile?> LockAndGetCourierByIdAsync(Guid courierId, CancellationToken cancellationToken = default) => Task.FromResult<CourierProfile?>(null);
        public Task<CourierProfile?> LockAndGetCourierByUserIdAsync(Guid userId, CancellationToken cancellationToken = default) => Task.FromResult<CourierProfile?>(null);
        public Task<Delivery?> GetByOrderIdAsync(Guid orderId, CancellationToken cancellationToken = default) => Task.FromResult<Delivery?>(null);
        public Task<IReadOnlyList<Delivery>> GetActiveByCourierIdAsync(Guid courierId, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<Delivery>>([]);
        public Task<IReadOnlyList<CourierProfile>> GetEligibleCouriersForDispatchAsync(DateTimeOffset locationUpdatedSinceUtc, decimal? maxCashOnHand = null, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<CourierProfile>>([]);
        public Task<IReadOnlyList<Delivery>> GetAllAsync(CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<Delivery>>([]);
        public Task<IReadOnlyList<Delivery>> GetAllWithSpecAsync(ISpecifications<Delivery, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<Delivery>>([]);
        public Task<Delivery?> GetByIdAsync(Guid id, CancellationToken cancellationToken = default) => Task.FromResult<Delivery?>(null);
        public Task<Delivery?> GetByIdWithSpecAsync(ISpecifications<Delivery, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult<Delivery?>(null);
        public Task<int> GetCountAsync(ISpecifications<Delivery, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(0);
        public Task<bool> AnyAsync(ISpecifications<Delivery, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(false);
        public Task AddAsync(Delivery entity, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task AddRangeAsync(IEnumerable<Delivery> entities, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public void Update(Delivery entity) { }
        public void Delete(Delivery entity) { }
    }

    private sealed class SpyRealtimeNotifier : IRealtimeNotifier
    {
        public List<ProductAvailabilityChangedDto> AvailabilityUpdates { get; } = [];

        public Task NotifyOrderStatusChangedAsync(Guid orderId, Guid customerId, Guid storeId, OrderStatus status, DateTimeOffset? estimatedDeliveryAt, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyNewOrderAsync(Guid storeId, OrderSummaryDto order, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyCourierAssignedAsync(Guid orderId, Guid courierId, string courierFirstName, string maskedPhone, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyCourierLocationAsync(Guid orderId, double latitude, double longitude, DateTimeOffset recordedAt, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyDeliveryOfferAsync(Guid courierId, DeliveryOfferDto offer, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyOfferExpiredOrTakenAsync(Guid courierId, Guid offerId, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyDispatchAlertAsync(Guid orderId, string reason, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyStoreAvailabilityChangedAsync(StoreAvailabilityChangedDto update, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyProductAvailabilityChangedAsync(ProductAvailabilityChangedDto update, CancellationToken ct = default)
        {
            AvailabilityUpdates.Add(update);
            return Task.CompletedTask;
        }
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
