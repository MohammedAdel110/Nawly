using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Domain.Contracts;
using Nawly.Domain.Contracts.GenericReposPattern;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Contracts.SpecificationPattern;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Models.Catalog;
using Nawly.Domain.Models.Delivery;
using Nawly.Domain.Models.Engagement;
using Nawly.Domain.Models.Identity;
using Nawly.Domain.Models.Ordering;
using Nawly.Domain.Models.Platform;
using Nawly.Services.ServicesImplementation;
using Nawly.Services.ServicesImplementation.Review;
using Nawly.Services.Validators;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Promotion;
using Nawly.Shared.DTOs.Review;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PromotionEnums;
using Nawly.Shared.EnumHelper.UserEnums;
using OrderEntity = Nawly.Domain.Models.Ordering.Order;
using StoreEntity = Nawly.Domain.Models.Catalog.Store;

namespace Nawly.Tests;

public sealed class ServiceEdgeCasesAndValidationTests
{
    [Fact]
    public async Task ServiceHelpers_GetDecimalAndIntSettingAsync_UseInvariantCultureUnderCommaDecimalLocale()
    {
        var settingDecimal = new SystemSetting { Key = "Finance:Commission", Value = "150.50", Type = "decimal" };
        var settingInt = new SystemSetting { Key = "Dispatch:TimeoutSec", Value = "42", Type = "int" };
        var uow = new SettingsUnitOfWork([settingDecimal, settingInt]);

        var previousCulture = CultureInfo.CurrentCulture;
        var previousUiCulture = CultureInfo.CurrentUICulture;
        try
        {
            var german = CultureInfo.GetCultureInfo("de-DE");
            CultureInfo.CurrentCulture = german;
            CultureInfo.CurrentUICulture = german;

            var decimalVal = await ServiceHelpers.GetDecimalSettingAsync(uow, "Finance:Commission", 10m, CancellationToken.None);
            var intVal = await ServiceHelpers.GetIntSettingAsync(uow, "Dispatch:TimeoutSec", 5, CancellationToken.None);

            Assert.Equal(150.50m, decimalVal);
            Assert.Equal(42, intVal);
        }
        finally
        {
            CultureInfo.CurrentCulture = previousCulture;
            CultureInfo.CurrentUICulture = previousUiCulture;
        }
    }

    [Fact]
    public void UpsertCouponDtoValidator_RejectsNonPositiveUsageLimitsMaxDiscountAndNegativeMinOrder()
    {
        var validator = new UpsertCouponDtoValidator();
        var starts = DateTimeOffset.UtcNow;
        var ends = starts.AddDays(5);

        UpsertCouponDto MakeDto(
            decimal? maxDiscount = 50m,
            decimal? minOrder = 100m,
            int? totalLimit = 10,
            int? perUserLimit = 2) => new(
            "SAVE20",
            CouponType.Percent,
            20m,
            maxDiscount,
            minOrder,
            starts,
            ends,
            totalLimit,
            perUserLimit,
            null,
            CouponFundingSource.Platform,
            true);

        Assert.True(validator.Validate(MakeDto()).IsValid);
        Assert.True(validator.Validate(MakeDto(null, null, null, null)).IsValid);

        Assert.False(validator.Validate(MakeDto(maxDiscount: 0m)).IsValid);
        Assert.False(validator.Validate(MakeDto(maxDiscount: -5m)).IsValid);
        Assert.False(validator.Validate(MakeDto(minOrder: -1m)).IsValid);
        Assert.False(validator.Validate(MakeDto(totalLimit: 0)).IsValid);
        Assert.False(validator.Validate(MakeDto(totalLimit: -3)).IsValid);
        Assert.False(validator.Validate(MakeDto(perUserLimit: 0)).IsValid);
        Assert.False(validator.Validate(MakeDto(perUserLimit: -2)).IsValid);
    }

    [Fact]
    public async Task ReviewService_CreateReviewAsync_DuplicateOrderUniqueIndexViolation_Returns409Conflict()
    {
        var userId = Guid.NewGuid();
        var customerId = Guid.NewGuid();
        var storeId = Guid.NewGuid();
        var orderId = Guid.NewGuid();

        var customer = new CustomerProfile
        {
            Id = customerId,
            UserId = userId,
            User = new AppUser { Id = userId, FullName = "Reviewer" }
        };
        var store = new StoreEntity
        {
            Id = storeId,
            Name = "Test Store",
            NameAr = "متجر"
        };
        var order = new OrderEntity
        {
            Id = orderId,
            CustomerId = customerId,
            StoreId = storeId,
            FulfilmentType = FulfilmentType.Pickup
        };
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 2, 10, 0, 0, TimeSpan.Zero));
        Assert.True(order.Accept(userId, 10, 15, clock.UtcNow).IsSuccess);
        Assert.True(order.MarkReadyForPickup(userId, clock.UtcNow).IsSuccess);
        Assert.True(order.MarkDelivered(userId, OrderActorRole.Store, null, clock.UtcNow).IsSuccess);
        order.ClearDomainEvents();

        var uow = new DuplicateReviewThrowingUnitOfWork(customer, store);
        var orderRepo = new SingleOrderRepository(order);
        var deliveryRepo = new EmptyDeliveryRepository();
        var sut = new ReviewService(uow, orderRepo, deliveryRepo, new StubCurrentUser(userId), clock);

        var result = await sut.CreateReviewAsync(userId, orderId, new CreateReviewDto(5, null, "Great"), CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal(409, result.Error.StatusCode);
        Assert.Equal("review.already_submitted", result.Error.Code);
    }

    private sealed class SettingsUnitOfWork(IEnumerable<SystemSetting> settings) : IUnitOfWork
    {
        private readonly InMemoryRepo<SystemSetting> _settings = new(settings);

        public IGenericRepo<TEntity, TKey> GetRepository<TEntity, TKey>() where TEntity : class, IEntity<TKey>
            => typeof(TEntity) == typeof(SystemSetting)
                ? (IGenericRepo<TEntity, TKey>)(object)_settings
                : throw new NotSupportedException(typeof(TEntity).Name);

        public Task<int> SaveChangesAsync(CancellationToken cancellationToken = default) => Task.FromResult(0);
        public Task<TResult> ExecuteInTransactionAsync<TResult>(Func<CancellationToken, Task<TResult>> operation, CancellationToken cancellationToken = default) where TResult : Result
            => operation(cancellationToken);
        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private sealed class DuplicateReviewThrowingUnitOfWork(CustomerProfile customer, StoreEntity store) : IUnitOfWork
    {
        private readonly InMemoryRepo<CustomerProfile> _customers = new([customer]);
        private readonly InMemoryRepo<Review> _reviews = new([]);
        private readonly InMemoryRepo<StoreEntity> _stores = new([store]);

        public IGenericRepo<TEntity, TKey> GetRepository<TEntity, TKey>() where TEntity : class, IEntity<TKey>
        {
            if (typeof(TEntity) == typeof(CustomerProfile))
                return (IGenericRepo<TEntity, TKey>)(object)_customers;
            if (typeof(TEntity) == typeof(Review))
                return (IGenericRepo<TEntity, TKey>)(object)_reviews;
            if (typeof(TEntity) == typeof(StoreEntity))
                return (IGenericRepo<TEntity, TKey>)(object)_stores;

            throw new NotSupportedException(typeof(TEntity).Name);
        }

        public Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
            => throw new DbUpdateException(
                "An error occurred while saving the entity changes.",
                new Exception("23505: duplicate key value violates unique constraint \"ix_reviews_order_id\""));

        public Task<TResult> ExecuteInTransactionAsync<TResult>(Func<CancellationToken, Task<TResult>> operation, CancellationToken cancellationToken = default) where TResult : Result
            => operation(cancellationToken);

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private sealed class InMemoryRepo<TEntity>(IEnumerable<TEntity> items) : IGenericRepo<TEntity, Guid>
        where TEntity : class, IEntity<Guid>
    {
        private readonly List<TEntity> _items = items.ToList();

        public Task<IReadOnlyList<TEntity>> GetAllAsync(CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<TEntity>>(_items);
        public Task<IReadOnlyList<TEntity>> GetAllWithSpecAsync(ISpecifications<TEntity, Guid> specifications, CancellationToken cancellationToken = default)
        {
            var pred = specifications.Criteria?.Compile();
            return Task.FromResult<IReadOnlyList<TEntity>>(pred is null ? _items : _items.Where(pred).ToList());
        }
        public Task<TEntity?> GetByIdAsync(Guid id, CancellationToken cancellationToken = default) => Task.FromResult(_items.FirstOrDefault(e => e.Id == id));
        public Task<TEntity?> GetByIdWithSpecAsync(ISpecifications<TEntity, Guid> specifications, CancellationToken cancellationToken = default)
        {
            var pred = specifications.Criteria?.Compile();
            return Task.FromResult(pred is null ? _items.FirstOrDefault() : _items.FirstOrDefault(pred));
        }
        public Task<int> GetCountAsync(ISpecifications<TEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(_items.Count);
        public Task<bool> AnyAsync(ISpecifications<TEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(_items.Count > 0);
        public Task AddAsync(TEntity entity, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task AddRangeAsync(IEnumerable<TEntity> entities, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public void Update(TEntity entity) { }
        public void Delete(TEntity entity) { }
    }

    private sealed class SingleOrderRepository(OrderEntity order) : IOrderRepository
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
        public Task<IReadOnlyList<OrderEntity>> GetAllAsync(CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<OrderEntity>>([order]);
        public Task<IReadOnlyList<OrderEntity>> GetAllWithSpecAsync(ISpecifications<OrderEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<OrderEntity>>([order]);
        public Task<OrderEntity?> GetByIdAsync(Guid id, CancellationToken cancellationToken = default) => Task.FromResult(order.Id == id ? order : null);
        public Task<OrderEntity?> GetByIdWithSpecAsync(ISpecifications<OrderEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult<OrderEntity?>(order);
        public Task<int> GetCountAsync(ISpecifications<OrderEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(1);
        public Task<bool> AnyAsync(ISpecifications<OrderEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(true);
        public Task AddAsync(OrderEntity entity, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task AddRangeAsync(IEnumerable<OrderEntity> entities, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public void Update(OrderEntity entity) { }
        public void Delete(OrderEntity entity) { }
    }

    private sealed class EmptyDeliveryRepository : IDeliveryRepository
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
