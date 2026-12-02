using Microsoft.EntityFrameworkCore;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Models.Ordering;
using Nawly.Domain.Models.Promotions;
using Nawly.Persistence.Implementations.ReposPattern;
using Nawly.Shared.Common.Results;
using Nawly.Shared.EnumHelper.OrderEnums;
using AppDbContext = Nawly.Persistence.Contexts.NawlyDbContext;

namespace Nawly.Persistence.Implementations.SpecificReposPattern;

public sealed class OrderRepository(AppDbContext dbContext)
    : GenericRepo<Order, Guid>(dbContext), IOrderRepository
{
    private static readonly TimeZoneInfo CairoTimeZone = ResolveCairoTimeZone();

    public async Task<Order?> GetByOrderNumberAsync(string orderNumber, CancellationToken cancellationToken = default)
        => await DbSet
            .Include(o => o.Store)
            .Include(o => o.Items)
                .ThenInclude(i => i.Options)
            .Include(o => o.StatusHistory)
            .AsSplitQuery()
            .FirstOrDefaultAsync(o => o.OrderNumber == orderNumber, cancellationToken);

    public async Task<Order?> GetByIdempotencyKeyAsync(
        Guid customerId,
        Guid idempotencyKey,
        CancellationToken cancellationToken = default)
        => await DbSet
            .Include(o => o.Store)
            .Include(o => o.Items)
                .ThenInclude(i => i.Options)
            .Include(o => o.StatusHistory)
            .AsSplitQuery()
            .FirstOrDefaultAsync(
                o => o.CustomerId == customerId && o.IdempotencyKey == idempotencyKey,
                cancellationToken);

    public static long ComputeCustomerLockKey(Guid customerId)
    {
        Span<byte> bytes = stackalloc byte[16];
        customerId.TryWriteBytes(bytes);
        return BitConverter.ToInt64(bytes[..8]) ^ BitConverter.ToInt64(bytes[8..]);
    }

    public async Task AcquireCustomerCheckoutLockAsync(
        Guid customerId,
        CancellationToken cancellationToken = default)
    {
        var isNpgsql = DbContext.Database.ProviderName?
            .Contains("Npgsql", StringComparison.OrdinalIgnoreCase) == true;

        if (!isNpgsql)
            return;

        var lockKey = ComputeCustomerLockKey(customerId);
        await DbContext.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT pg_advisory_xact_lock({lockKey});",
            cancellationToken);
    }

    public async Task<int> GetNextDailySequenceAsync(DateOnly cairoDate, CancellationToken cancellationToken = default)
    {
        var isNpgsql = DbContext.Database.ProviderName?
            .Contains("Npgsql", StringComparison.OrdinalIgnoreCase) == true;

        if (isNpgsql)
        {
            var nowUtc = DateTimeOffset.UtcNow;

            var rows = await DbContext.Database
                .SqlQuery<int>($"""
                    INSERT INTO daily_order_sequences (cairo_date, last_value, updated_at)
                    VALUES ({cairoDate}, 1, {nowUtc})
                    ON CONFLICT (cairo_date) DO UPDATE
                    SET last_value = daily_order_sequences.last_value + 1,
                        updated_at = {nowUtc}
                    RETURNING daily_order_sequences.last_value AS "Value"
                    """)
                .ToListAsync(cancellationToken);

            return rows[0];
        }

        // Non-relational / test fallback using Cairo calendar day boundaries in UTC.
        var startLocal = cairoDate.ToDateTime(TimeOnly.MinValue);
        var startUtc = new DateTimeOffset(startLocal, CairoTimeZone.GetUtcOffset(startLocal)).ToUniversalTime();
        var endUtc = startUtc.AddDays(1);

        var count = await DbSet
            .IgnoreQueryFilters()
            .CountAsync(o => o.PlacedAt >= startUtc && o.PlacedAt < endUtc, cancellationToken);

        return count + 1;
    }

    public async Task<IReadOnlyList<Order>> GetExpiredUnacceptedOrdersAsync(
        DateTimeOffset placedBeforeUtc,
        CancellationToken cancellationToken = default)
        => await DbSet
            .Include(o => o.Items)
            .Include(o => o.StatusHistory)
            .Where(o => o.Status == OrderStatus.Placed && o.PlacedAt < placedBeforeUtc)
            .OrderBy(o => o.PlacedAt)
            .ToListAsync(cancellationToken);

    public async Task<bool> TryDecrementStockAtomicallyAsync(
        Guid productId,
        int quantity,
        CancellationToken cancellationToken = default)
    {
        if (quantity <= 0)
            return false;

        if (DbContext.Database.IsRelational())
        {
            var affected = await DbContext.Products
                .Where(p => p.Id == productId
                    && !p.IsDeleted
                    && p.IsAvailable
                    && (p.StockQuantity == null || p.StockQuantity >= quantity))
                .ExecuteUpdateAsync(
                    setters => setters
                        .SetProperty(
                            p => p.StockQuantity,
                            p => p.StockQuantity == null ? null : p.StockQuantity - quantity)
                        .SetProperty(
                            p => p.IsAvailable,
                            p => p.StockQuantity == null || p.StockQuantity - quantity > 0),
                    cancellationToken);

            var tracked = DbContext.ChangeTracker.Entries<Domain.Models.Catalog.Product>()
                .FirstOrDefault(e => e.Entity.Id == productId);
            if (tracked is not null)
                tracked.State = EntityState.Detached;

            return affected > 0;
        }

        var product = await DbContext.Products.FirstOrDefaultAsync(
            p => p.Id == productId && !p.IsDeleted && p.IsAvailable,
            cancellationToken);
        if (product is null || (product.StockQuantity.HasValue && product.StockQuantity.Value < quantity))
            return false;

        product.DecrementStock(quantity);
        return true;
    }

    public async Task RestoreStockAtomicallyAsync(
        Guid productId,
        int quantity,
        CancellationToken cancellationToken = default)
    {
        if (quantity <= 0)
            return;

        if (DbContext.Database.IsRelational())
        {
            await DbContext.Products
                .Where(p => p.Id == productId && !p.IsDeleted && p.StockQuantity != null)
                .ExecuteUpdateAsync(
                    setters => setters
                        .SetProperty(p => p.StockQuantity, p => p.StockQuantity + quantity)
                        .SetProperty(
                            p => p.IsAvailable,
                            p => p.StockQuantity == 0 && !p.SoldOutUntilNextOpening ? true : p.IsAvailable),
                    cancellationToken);

            var tracked = DbContext.ChangeTracker.Entries<Domain.Models.Catalog.Product>()
                .FirstOrDefault(e => e.Entity.Id == productId);
            if (tracked is not null)
                tracked.State = EntityState.Detached;

            return;
        }

        var product = await DbContext.Products.FirstOrDefaultAsync(
            p => p.Id == productId && !p.IsDeleted,
            cancellationToken);
        product?.RestoreStock(quantity);
    }

    public async Task<Result<int>> TryClaimCouponAtomicallyAsync(
        Guid couponId,
        Guid userId,
        DateTimeOffset utcNow,
        CancellationToken cancellationToken = default)
    {
        if (DbContext.Database.IsRelational())
        {
            var updated = await DbContext.Coupons
                .Where(c => c.Id == couponId
                    && !c.IsDeleted
                    && c.IsActive
                    && c.StartsAt <= utcNow
                    && c.EndsAt >= utcNow
                    && (c.UsageLimitTotal == null || c.UsedCount < c.UsageLimitTotal))
                .ExecuteUpdateAsync(
                    setters => setters
                        .SetProperty(c => c.UsedCount, c => c.UsedCount + 1)
                        .SetProperty(c => c.UpdatedAt, utcNow),
                    cancellationToken);

            var trackedCoupon = DbContext.ChangeTracker.Entries<Coupon>()
                .FirstOrDefault(e => e.Entity.Id == couponId);
            if (trackedCoupon is not null)
                trackedCoupon.State = EntityState.Detached;

            if (updated == 0)
            {
                var current = await DbContext.Coupons
                    .AsNoTracking()
                    .FirstOrDefaultAsync(c => c.Id == couponId && !c.IsDeleted, cancellationToken);

                if (current is null || !current.IsActive)
                    return Result.Failure<int>(Error.Unprocessable("coupon.inactive", "Coupon is inactive."));

                if (utcNow < current.StartsAt || utcNow > current.EndsAt)
                    return Result.Failure<int>(Error.Unprocessable("coupon.expired", "Coupon is outside its validity window."));

                return Result.Failure<int>(Error.Unprocessable("coupon.usage_limit_reached", "Coupon usage limit has been reached."));
            }

            // Now holding the exclusive row-level lock on coupons, read active user redemptions with a fresh statement snapshot.
            var couponLimits = await DbContext.Coupons
                .AsNoTracking()
                .Where(c => c.Id == couponId)
                .Select(c => new { c.UsageLimitPerUser })
                .FirstAsync(cancellationToken);

            var usedSlots = await DbContext.CouponRedemptions
                .Where(r => r.CouponId == couponId && r.UserId == userId && !r.IsDeleted)
                .Select(r => r.UserRedemptionSequence)
                .ToListAsync(cancellationToken);

            if (couponLimits.UsageLimitPerUser.HasValue && usedSlots.Count >= couponLimits.UsageLimitPerUser.Value)
            {
                return Result.Failure<int>(Error.Unprocessable("coupon.user_limit_reached", "You have already used this coupon."));
            }

            var usedSet = usedSlots.ToHashSet();
            var nextSlot = 1;
            while (usedSet.Contains(nextSlot))
                nextSlot++;

            return Result.Success(nextSlot);
        }

        var fallbackCoupon = await DbContext.Coupons.FirstOrDefaultAsync(c => c.Id == couponId && !c.IsDeleted, cancellationToken);
        if (fallbackCoupon is null || !fallbackCoupon.IsActive)
            return Result.Failure<int>(Error.Unprocessable("coupon.inactive", "Coupon is inactive."));
        if (utcNow < fallbackCoupon.StartsAt || utcNow > fallbackCoupon.EndsAt)
            return Result.Failure<int>(Error.Unprocessable("coupon.expired", "Coupon is outside its validity window."));
        if (fallbackCoupon.UsageLimitTotal.HasValue && fallbackCoupon.UsedCount >= fallbackCoupon.UsageLimitTotal.Value)
            return Result.Failure<int>(Error.Unprocessable("coupon.usage_limit_reached", "Coupon usage limit has been reached."));

        var existingUserCount = await DbContext.CouponRedemptions
            .CountAsync(r => r.CouponId == couponId && r.UserId == userId && !r.IsDeleted, cancellationToken);
        if (fallbackCoupon.UsageLimitPerUser.HasValue && existingUserCount >= fallbackCoupon.UsageLimitPerUser.Value)
            return Result.Failure<int>(Error.Unprocessable("coupon.user_limit_reached", "You have already used this coupon."));

        fallbackCoupon.UsedCount++;
        return Result.Success(existingUserCount + 1);
    }

    public async Task<bool> ReleaseCouponRedemptionByOrderAsync(
        Guid orderId,
        DateTimeOffset utcNow,
        CancellationToken cancellationToken = default)
    {
        if (DbContext.Database.IsRelational())
        {
            var activeRedemption = await DbContext.CouponRedemptions
                .AsNoTracking()
                .FirstOrDefaultAsync(r => r.OrderId == orderId && !r.IsDeleted, cancellationToken);

            if (activeRedemption is null)
                return false;

            var softDeleted = await DbContext.CouponRedemptions
                .Where(r => r.Id == activeRedemption.Id && !r.IsDeleted)
                .ExecuteUpdateAsync(
                    setters => setters
                        .SetProperty(r => r.IsDeleted, true)
                        .SetProperty(r => r.DeletedAt, utcNow)
                        .SetProperty(r => r.UpdatedAt, utcNow),
                    cancellationToken);

            var trackedRedemption = DbContext.ChangeTracker.Entries<CouponRedemption>()
                .FirstOrDefault(e => e.Entity.Id == activeRedemption.Id);
            if (trackedRedemption is not null)
                trackedRedemption.State = EntityState.Detached;

            if (softDeleted <= 0)
                return false;

            await DbContext.Coupons
                .Where(c => c.Id == activeRedemption.CouponId && c.UsedCount > 0)
                .ExecuteUpdateAsync(
                    setters => setters
                        .SetProperty(c => c.UsedCount, c => c.UsedCount - 1)
                        .SetProperty(c => c.UpdatedAt, utcNow),
                    cancellationToken);

            var trackedCoupon = DbContext.ChangeTracker.Entries<Coupon>()
                .FirstOrDefault(e => e.Entity.Id == activeRedemption.CouponId);
            if (trackedCoupon is not null)
                trackedCoupon.State = EntityState.Detached;

            return true;
        }

        var redemption = await DbContext.CouponRedemptions
            .FirstOrDefaultAsync(r => r.OrderId == orderId && !r.IsDeleted, cancellationToken);
        if (redemption is null)
            return false;

        redemption.IsDeleted = true;
        redemption.DeletedAt = utcNow;
        var coupon = await DbContext.Coupons.FirstOrDefaultAsync(c => c.Id == redemption.CouponId, cancellationToken);
        if (coupon is { UsedCount: > 0 })
            coupon.UsedCount--;

        return true;
    }

    private static TimeZoneInfo ResolveCairoTimeZone()
    {
        try
        {
            return TimeZoneInfo.FindSystemTimeZoneById("Africa/Cairo");
        }
        catch (TimeZoneNotFoundException)
        {
            return TimeZoneInfo.FindSystemTimeZoneById("Egypt Standard Time");
        }
    }
}
