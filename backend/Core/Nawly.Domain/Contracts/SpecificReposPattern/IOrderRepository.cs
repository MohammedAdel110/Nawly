using Nawly.Domain.Contracts.GenericReposPattern;
using Nawly.Domain.Models.Ordering;
using Nawly.Shared.Common.Results;

namespace Nawly.Domain.Contracts.SpecificReposPattern;

public interface IOrderRepository : IGenericRepo<Order, Guid>
{
    Task<Order?> GetByOrderNumberAsync(string orderNumber, CancellationToken cancellationToken = default);
    Task<Order?> GetByIdempotencyKeyAsync(Guid customerId, Guid idempotencyKey, CancellationToken cancellationToken = default);
    Task AcquireCustomerCheckoutLockAsync(Guid customerId, CancellationToken cancellationToken = default);
    Task<int> GetNextDailySequenceAsync(DateOnly cairoDate, CancellationToken cancellationToken = default);
    Task<IReadOnlyList<Order>> GetExpiredUnacceptedOrdersAsync(DateTimeOffset placedBeforeUtc, CancellationToken cancellationToken = default);
    Task<bool> TryDecrementStockAtomicallyAsync(Guid productId, int quantity, CancellationToken cancellationToken = default);
    Task RestoreStockAtomicallyAsync(Guid productId, int quantity, CancellationToken cancellationToken = default);
    Task<Result<int>> TryClaimCouponAtomicallyAsync(Guid couponId, Guid userId, DateTimeOffset utcNow, CancellationToken cancellationToken = default);
    Task<bool> ReleaseCouponRedemptionByOrderAsync(Guid orderId, DateTimeOffset utcNow, CancellationToken cancellationToken = default);
}
