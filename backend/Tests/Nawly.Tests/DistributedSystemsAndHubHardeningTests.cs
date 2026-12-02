using System.Security.Claims;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Options;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Courier;
using Nawly.Abstraction.IServices.Dispatch;
using Nawly.Abstraction.IServices.Notification;
using Nawly.Domain.Contracts;
using Nawly.Domain.Contracts.GenericReposPattern;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Contracts.SpecificationPattern;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Events;
using Nawly.Domain.Models.Delivery;
using Nawly.Domain.Models.Identity;
using Nawly.Domain.Models.Platform;
using Nawly.Persistence.Implementations.SpecificReposPattern;
using Nawly.Services.ServicesImplementation;
using Nawly.Services.ServicesImplementation.Delivery;
using Nawly.Shared.Common.Configuration;
using Nawly.Shared.Common.Pagination;
using Nawly.Shared.Common.Params.Courier;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Admin;
using Nawly.Shared.DTOs.Catalog;
using Nawly.Shared.DTOs.Courier;
using Nawly.Shared.DTOs.Delivery;
using Nawly.Shared.DTOs.Order;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.EnumHelper.DeliveryEnums;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.UserEnums;
using Nawly.Web.Hubs;
using DeliveryEntity = Nawly.Domain.Models.Delivery.Delivery;
using OrderEntity = Nawly.Domain.Models.Ordering.Order;

namespace Nawly.Tests;

public sealed class DistributedSystemsAndHubHardeningTests
{
    [Fact]
    public void OrderRepository_ComputeCustomerLockKey_MixesAll16BytesOfUuidV7()
    {
        var baseGuid = Guid.CreateVersion7();
        Span<byte> bytes1 = stackalloc byte[16];
        Span<byte> bytes2 = stackalloc byte[16];
        baseGuid.TryWriteBytes(bytes1);
        baseGuid.TryWriteBytes(bytes2);

        // Keep identical first 8 bytes (timestamp + version), mutate only byte 15 in random suffix.
        bytes2[15] ^= 0x5A;
        var guidSamePrefixDifferentSuffix = new Guid(bytes2);

        var key1 = OrderRepository.ComputeCustomerLockKey(baseGuid);
        var key2 = OrderRepository.ComputeCustomerLockKey(guidSamePrefixDifferentSuffix);

        Assert.NotEqual(key1, key2);
        var expectedXor = BitConverter.ToInt64(bytes2[..8]) ^ BitConverter.ToInt64(bytes2[8..]);
        Assert.Equal(expectedXor, key2);
    }

    [Fact]
    public async Task DispatchHub_UpdateLocation_ValidatesNullAndBounds_AndThrottlesBurstsPerConnection()
    {
        var courierService = new SpyCourierService();
        var clock = new MutableClock(new DateTimeOffset(2026, 12, 2, 10, 0, 0, TimeSpan.Zero));
        var userId = Guid.NewGuid();
        var connId = $"conn-{Guid.NewGuid():N}";
        var principal = new ClaimsPrincipal(new ClaimsIdentity(
        [
            new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
            new Claim(ClaimTypes.Role, RoleNames.Courier)
        ],
        "Bearer"));

        var hub = new DispatchHub(courierService, clock)
        {
            Context = new StubHubCallerContext(connId, principal)
        };

        try
        {
            // Null & out-of-range inputs must throw HubException without calling courierService
            await Assert.ThrowsAsync<HubException>(() => hub.UpdateLocation(null));
            await Assert.ThrowsAsync<HubException>(() => hub.UpdateLocation(new CourierLocationUpdateDto(91d, 31d)));
            await Assert.ThrowsAsync<HubException>(() => hub.UpdateLocation(new CourierLocationUpdateDto(-91d, 31d)));
            await Assert.ThrowsAsync<HubException>(() => hub.UpdateLocation(new CourierLocationUpdateDto(30d, 181d)));
            await Assert.ThrowsAsync<HubException>(() => hub.UpdateLocation(new CourierLocationUpdateDto(double.NaN, 31d)));
            await Assert.ThrowsAsync<HubException>(() => hub.UpdateLocation(new CourierLocationUpdateDto(30d, 31d, Heading: 361d)));
            await Assert.ThrowsAsync<HubException>(() => hub.UpdateLocation(new CourierLocationUpdateDto(30d, 31d, Speed: -0.5d)));
            Assert.Equal(0, courierService.UpdateLocationCalls);

            // First valid update executes
            await hub.UpdateLocation(new CourierLocationUpdateDto(30.2286, 31.2816, Heading: 90d, Speed: 15d));
            Assert.Equal(1, courierService.UpdateLocationCalls);

            // Burst 500ms later (even across a transient new Hub instance sharing ConnectionId) is dropped silently
            clock.UtcNow = clock.UtcNow.AddMilliseconds(500);
            var secondTransientHub = new DispatchHub(courierService, clock)
            {
                Context = new StubHubCallerContext(connId, principal)
            };
            await secondTransientHub.UpdateLocation(new CourierLocationUpdateDto(30.2290, 31.2820));
            Assert.Equal(1, courierService.UpdateLocationCalls);

            // Update after MinLocationUpdateInterval (1s total) succeeds
            clock.UtcNow = clock.UtcNow.AddMilliseconds(600);
            await secondTransientHub.UpdateLocation(new CourierLocationUpdateDto(30.2295, 31.2825));
            Assert.Equal(2, courierService.UpdateLocationCalls);

            // Disconnecting clears throttle entry cleanly
            await secondTransientHub.OnDisconnectedAsync(null);
            clock.UtcNow = clock.UtcNow.AddMilliseconds(100);
            await secondTransientHub.UpdateLocation(new CourierLocationUpdateDto(30.2300, 31.2830));
            Assert.Equal(3, courierService.UpdateLocationCalls);
        }
        finally
        {
            await hub.OnDisconnectedAsync(null);
        }
    }

    [Fact]
    public async Task DeliveryService_AssignCourierManuallyAsync_NotifiesCompetingPendingOffers()
    {
        var adminUserId = Guid.NewGuid();
        var clock = new MutableClock(new DateTimeOffset(2026, 12, 2, 10, 0, 0, TimeSpan.Zero));

        var courierA = new CourierProfile
        {
            Id = Guid.NewGuid(),
            UserId = Guid.NewGuid(),
            Status = CourierStatus.Approved,
            User = new AppUser { Id = Guid.NewGuid(), FullName = "Courier A", PhoneNumber = "+201011110001" }
        };
        var courierB = new CourierProfile
        {
            Id = Guid.NewGuid(),
            UserId = Guid.NewGuid(),
            Status = CourierStatus.Approved,
            User = new AppUser { Id = Guid.NewGuid(), FullName = "Courier B", PhoneNumber = "+201011110002" }
        };
        var assignedCourierC = new CourierProfile
        {
            Id = Guid.NewGuid(),
            UserId = Guid.NewGuid(),
            Status = CourierStatus.Approved,
            User = new AppUser { Id = Guid.NewGuid(), FullName = "Courier C", PhoneNumber = "+201011110003" }
        };

        var delivery = new DeliveryEntity
        {
            Id = Guid.NewGuid(),
            OrderId = Guid.NewGuid(),
            CreatedAt = clock.UtcNow.AddMinutes(-5)
        };
        var offerA = delivery.CreateOffer(courierA.Id, 1, clock.UtcNow.AddMinutes(-4), TimeSpan.FromMinutes(10));
        var offerB = delivery.CreateOffer(courierB.Id, 1, clock.UtcNow.AddMinutes(-4), TimeSpan.FromMinutes(10));
        delivery.ClearDomainEvents();

        var notifier = new SpyRealtimeNotifier();
        var sut = new DeliveryService(
            new ManualAssignUnitOfWork(assignedCourierC),
            new SingleDeliveryRepository(delivery),
            new StubOrderRepository(),
            new StubDispatchStrategy(),
            notifier,
            new NoOpDomainEventDispatcher(),
            new StubCurrentUser(adminUserId),
            clock,
            Options.Create(new NawlyOperationalOptions()),
            new SecretCodeProtector("UnitTest-Code-Pepper-At-Least-32-Bytes-2026!#"));

        var result = await sut.AssignCourierManuallyAsync(
            adminUserId,
            delivery.Id,
            new AssignCourierRequestDto(assignedCourierC.Id, "Manual dispatch override"),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(assignedCourierC.Id, delivery.CourierId);
        Assert.Equal(DeliveryStatus.Assigned, delivery.Status);
        Assert.Equal(DeliveryOfferResponse.Cancelled, offerA.Response);
        Assert.Equal(DeliveryOfferResponse.Cancelled, offerB.Response);

        Assert.Contains((courierA.Id, offerA.Id), notifier.ExpiredOffers);
        Assert.Contains((courierB.Id, offerB.Id), notifier.ExpiredOffers);
        Assert.Equal(2, notifier.ExpiredOffers.Count);
    }

    private sealed class StubHubCallerContext(string connectionId, ClaimsPrincipal user) : HubCallerContext
    {
        private readonly Dictionary<object, object?> _items = [];
        private readonly FeatureCollection _features = new();

        public override string ConnectionId => connectionId;
        public override string? UserIdentifier => user.FindFirstValue(ClaimTypes.NameIdentifier);
        public override ClaimsPrincipal? User => user;
        public override IDictionary<object, object?> Items => _items;
        public override IFeatureCollection Features => _features;
        public override CancellationToken ConnectionAborted => CancellationToken.None;
        public override void Abort() { }
    }

    private sealed class SpyCourierService : ICourierService
    {
        public int UpdateLocationCalls { get; private set; }

        public Task<Result> UpdateLocationAsync(Guid userId, CourierLocationUpdateDto request, CancellationToken ct = default)
        {
            UpdateLocationCalls++;
            return Task.FromResult(Result.Success());
        }

        public Task<Result<CourierProfileDto>> ApplyAsync(ApplyCourierDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<CourierProfileDto>> GetProfileByUserIdAsync(Guid userId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<CourierProfileDto>> UpdateProfileAsync(Guid userId, UpdateCourierProfileDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<CourierProfileDto>> ToggleOnlineAsync(Guid userId, ToggleCourierOnlineDto request, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<CourierEarningsDto>> GetEarningsAsync(Guid userId, DateTimeOffset periodStart, DateTimeOffset periodEnd, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<Result<PaginationResponse<CourierProfileDto>>> SearchCouriersAsync(CourierQueryParams queryParams, CancellationToken ct = default) => throw new NotImplementedException();
    }

    private sealed class SpyRealtimeNotifier : IRealtimeNotifier
    {
        public List<(Guid CourierId, Guid OfferId)> ExpiredOffers { get; } = [];

        public Task NotifyOfferExpiredOrTakenAsync(Guid courierId, Guid offerId, CancellationToken ct = default)
        {
            ExpiredOffers.Add((courierId, offerId));
            return Task.CompletedTask;
        }

        public Task NotifyOrderStatusChangedAsync(Guid orderId, Guid customerId, Guid storeId, OrderStatus status, DateTimeOffset? estimatedDeliveryAt, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyNewOrderAsync(Guid storeId, OrderSummaryDto order, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyCourierAssignedAsync(Guid orderId, Guid courierId, string courierFirstName, string maskedPhone, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyCourierLocationAsync(Guid orderId, double latitude, double longitude, DateTimeOffset recordedAt, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyDeliveryOfferAsync(Guid courierId, DeliveryOfferDto offer, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyDispatchAlertAsync(Guid orderId, string reason, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyStoreAvailabilityChangedAsync(StoreAvailabilityChangedDto update, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyProductAvailabilityChangedAsync(ProductAvailabilityChangedDto update, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class ManualAssignUnitOfWork(CourierProfile assignedCourier) : IUnitOfWork
    {
        private readonly InMemoryRepo<CourierProfile> _couriers = new([assignedCourier]);
        private readonly InMemoryRepo<AuditLog> _audits = new([]);

        public IGenericRepo<TEntity, TKey> GetRepository<TEntity, TKey>() where TEntity : class, IEntity<TKey>
        {
            if (typeof(TEntity) == typeof(CourierProfile))
                return (IGenericRepo<TEntity, TKey>)(object)_couriers;
            if (typeof(TEntity) == typeof(AuditLog))
                return (IGenericRepo<TEntity, TKey>)(object)_audits;

            throw new NotSupportedException(typeof(TEntity).Name);
        }

        public Task<int> SaveChangesAsync(CancellationToken cancellationToken = default) => Task.FromResult(1);
        public Task<TResult> ExecuteInTransactionAsync<TResult>(Func<CancellationToken, Task<TResult>> operation, CancellationToken cancellationToken = default) where TResult : Result
            => operation(cancellationToken);
        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private sealed class InMemoryRepo<TEntity>(IEnumerable<TEntity> items) : IGenericRepo<TEntity, Guid>
        where TEntity : class, IEntity<Guid>
    {
        private readonly List<TEntity> _items = items.ToList();

        public Task<IReadOnlyList<TEntity>> GetAllAsync(CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<TEntity>>(_items);
        public Task<IReadOnlyList<TEntity>> GetAllWithSpecAsync(ISpecifications<TEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<TEntity>>(_items);
        public Task<TEntity?> GetByIdAsync(Guid id, CancellationToken cancellationToken = default) => Task.FromResult(_items.FirstOrDefault(x => x.Id == id));
        public Task<TEntity?> GetByIdWithSpecAsync(ISpecifications<TEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(_items.FirstOrDefault());
        public Task<int> GetCountAsync(ISpecifications<TEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(_items.Count);
        public Task<bool> AnyAsync(ISpecifications<TEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(_items.Count > 0);
        public Task AddAsync(TEntity entity, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task AddRangeAsync(IEnumerable<TEntity> entities, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public void Update(TEntity entity) { }
        public void Delete(TEntity entity) { }
    }

    private sealed class SingleDeliveryRepository(DeliveryEntity delivery) : IDeliveryRepository
    {
        public Task<bool> TryAssignCourierAtomicallyAsync(Guid deliveryId, Guid courierId, DateTimeOffset assignedAtUtc, CancellationToken cancellationToken = default) => Task.FromResult(true);
        public Task<CourierProfile?> LockAndGetCourierByIdAsync(Guid courierId, CancellationToken cancellationToken = default) => Task.FromResult<CourierProfile?>(null);
        public Task<CourierProfile?> LockAndGetCourierByUserIdAsync(Guid userId, CancellationToken cancellationToken = default) => Task.FromResult<CourierProfile?>(null);
        public Task<DeliveryEntity?> GetByOrderIdAsync(Guid orderId, CancellationToken cancellationToken = default) => Task.FromResult(delivery.OrderId == orderId ? delivery : null);
        public Task<IReadOnlyList<DeliveryEntity>> GetActiveByCourierIdAsync(Guid courierId, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<DeliveryEntity>>([]);
        public Task<IReadOnlyList<CourierProfile>> GetEligibleCouriersForDispatchAsync(DateTimeOffset locationUpdatedSinceUtc, decimal? maxCashOnHand = null, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<CourierProfile>>([]);
        public Task<IReadOnlyList<DeliveryEntity>> GetAllAsync(CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<DeliveryEntity>>([delivery]);
        public Task<IReadOnlyList<DeliveryEntity>> GetAllWithSpecAsync(ISpecifications<DeliveryEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<DeliveryEntity>>([delivery]);
        public Task<DeliveryEntity?> GetByIdAsync(Guid id, CancellationToken cancellationToken = default) => Task.FromResult(delivery.Id == id ? delivery : null);
        public Task<DeliveryEntity?> GetByIdWithSpecAsync(ISpecifications<DeliveryEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult<DeliveryEntity?>(delivery);
        public Task<int> GetCountAsync(ISpecifications<DeliveryEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(1);
        public Task<bool> AnyAsync(ISpecifications<DeliveryEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(true);
        public Task AddAsync(DeliveryEntity entity, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task AddRangeAsync(IEnumerable<DeliveryEntity> entities, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public void Update(DeliveryEntity entity) { }
        public void Delete(DeliveryEntity entity) { }
    }

    private sealed class StubOrderRepository : IOrderRepository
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

    private sealed class StubDispatchStrategy : IDispatchStrategy
    {
        public IReadOnlyList<Guid> SelectCandidatesForWave(IReadOnlyList<DispatchCandidate> candidates, double storeLatitude, double storeLongitude, int wave)
            => [];
    }

    private sealed class NoOpDomainEventDispatcher : IDomainEventDispatcher
    {
        public Task DispatchAsync(IEnumerable<IDomainEvent> events, CancellationToken cancellationToken = default) => Task.CompletedTask;
    }

    private sealed class StubCurrentUser(Guid userId) : ICurrentUser
    {
        public Guid? UserId => userId;
        public Guid? StoreId => null;
        public IReadOnlyCollection<string> Roles => [RoleNames.AdminOperations];
        public bool IsAuthenticated => true;
        public string? IpAddress => "127.0.0.1";
        public string? UserAgent => "NawlyTests";
        public string? CorrelationId => "test-corr";
        public bool HasRole(string role) => Roles.Contains(role, StringComparer.OrdinalIgnoreCase);
    }

    private sealed class MutableClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = utcNow;
        public DateTimeOffset CairoNow => UtcNow.ToOffset(TimeSpan.FromHours(2));
        public TimeOnly CairoLocalTime => TimeOnly.FromDateTime(CairoNow.DateTime);
        public DayOfWeek CairoDayOfWeek => CairoNow.DayOfWeek;
        public DateOnly CairoDate => DateOnly.FromDateTime(CairoNow.DateTime);
        public DateTimeOffset ToCairoTime(DateTimeOffset utcTime) => utcTime.ToOffset(TimeSpan.FromHours(2));
    }
}
