using Microsoft.EntityFrameworkCore;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Models.Finance;
using Nawly.Persistence.Implementations.ReposPattern;
using Nawly.Shared.EnumHelper.FinanceEnums;
using AppDbContext = Nawly.Persistence.Contexts.NawlyDbContext;

namespace Nawly.Persistence.Implementations.SpecificReposPattern;

public sealed class LedgerRepository(AppDbContext dbContext)
    : GenericRepo<LedgerEntry, Guid>(dbContext), ILedgerRepository
{
    public async Task<IReadOnlyList<LedgerEntry>> GetUnsettledEntriesAsync(
        LedgerAccountType accountType,
        Guid accountId,
        DateTimeOffset periodStartUtc,
        DateTimeOffset periodEndUtc,
        CancellationToken cancellationToken = default)
    {
        var excludeCashCollected = accountType == LedgerAccountType.Courier;

        return await DbSet
            .Where(e => e.AccountType == accountType
                && e.AccountId == accountId
                && e.SettlementId == null
                && e.Kind != LedgerEntryKind.Settlement
                && (!excludeCashCollected || e.Kind != LedgerEntryKind.CashCollected)
                && e.CreatedAt >= periodStartUtc
                && e.CreatedAt <= periodEndUtc)
            .OrderBy(e => e.CreatedAt)
            .ToListAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<LedgerEntry>> ClaimUnsettledEntriesForSettlementAsync(
        LedgerAccountType accountType,
        Guid accountId,
        DateTimeOffset periodStartUtc,
        DateTimeOffset periodEndUtc,
        CancellationToken cancellationToken = default)
    {
        var isNpgsql = DbContext.Database.ProviderName?
            .Contains("Npgsql", StringComparison.OrdinalIgnoreCase) == true;

        if (isNpgsql)
        {
            var rawAccountType = (int)accountType;
            var cashCollectedKind = (int)LedgerEntryKind.CashCollected;
            var settlementKind = (int)LedgerEntryKind.Settlement;
            var excludeCashCollected = accountType == LedgerAccountType.Courier;

            return await DbSet
                .FromSqlInterpolated($"""
                    SELECT *
                    FROM ledger_entries
                    WHERE is_deleted = false
                      AND account_type = {rawAccountType}
                      AND account_id = {accountId}
                      AND settlement_id IS NULL
                      AND kind <> {settlementKind}
                      AND ({!excludeCashCollected} OR kind <> {cashCollectedKind})
                      AND created_at >= {periodStartUtc}
                      AND created_at <= {periodEndUtc}
                    ORDER BY created_at, id
                    FOR UPDATE SKIP LOCKED
                    """)
                .AsNoTracking()
                .ToListAsync(cancellationToken);
        }

        return await GetUnsettledEntriesAsync(accountType, accountId, periodStartUtc, periodEndUtc, cancellationToken);
    }

    public async Task<int> TryAssignSettlementAtomicallyAsync(
        IReadOnlyCollection<Guid> ledgerEntryIds,
        Guid settlementId,
        DateTimeOffset updatedAtUtc,
        CancellationToken cancellationToken = default)
    {
        if (ledgerEntryIds.Count == 0)
            return 0;

        if (DbContext.Database.IsRelational())
        {
            var affected = await DbSet
                .Where(e => ledgerEntryIds.Contains(e.Id) && e.SettlementId == null && !e.IsDeleted)
                .ExecuteUpdateAsync(
                    setters => setters
                        .SetProperty(e => e.SettlementId, settlementId)
                        .SetProperty(e => e.UpdatedAt, updatedAtUtc),
                    cancellationToken);

            foreach (var tracked in DbContext.ChangeTracker.Entries<LedgerEntry>()
                         .Where(e => ledgerEntryIds.Contains(e.Entity.Id))
                         .ToList())
            {
                tracked.State = EntityState.Detached;
            }

            return affected;
        }

        var items = await DbSet
            .Where(e => ledgerEntryIds.Contains(e.Id) && e.SettlementId == null && !e.IsDeleted)
            .ToListAsync(cancellationToken);

        foreach (var item in items)
        {
            item.SettlementId = settlementId;
            item.UpdatedAt = updatedAtUtc;
        }

        return items.Count;
    }

    public async Task<decimal> GetCourierCashBalanceAsync(Guid courierId, CancellationToken cancellationToken = default)
        => await DbSet
            .Where(e => e.AccountType == LedgerAccountType.Courier
                && e.AccountId == courierId
                && e.Kind == LedgerEntryKind.CashCollected)
            .SumAsync(
                e => e.Direction == LedgerDirection.Debit ? e.Amount : -e.Amount,
                cancellationToken);

    public async Task<decimal> GetStoreBalanceSummaryAsync(Guid storeId, CancellationToken cancellationToken = default)
        => await DbSet
            .Where(e => e.AccountType == LedgerAccountType.Store
                && e.AccountId == storeId
                && e.SettlementId == null)
            .SumAsync(
                e => e.Direction == LedgerDirection.Credit ? e.Amount : -e.Amount,
                cancellationToken);

    public async Task<IReadOnlyDictionary<Guid, CourierCashReconciliationStats>> GetCourierCashReconciliationStatsAsync(
        IReadOnlyCollection<Guid> courierIds,
        CancellationToken cancellationToken = default)
    {
        if (courierIds.Count == 0)
            return new Dictionary<Guid, CourierCashReconciliationStats>();

        var distinctIds = courierIds.Where(id => id != Guid.Empty).Distinct().ToList();
        if (distinctIds.Count == 0)
            return new Dictionary<Guid, CourierCashReconciliationStats>();

        var directionAggregates = await DbSet
            .AsNoTracking()
            .Where(e => !e.IsDeleted
                && e.AccountType == LedgerAccountType.Courier
                && e.AccountId.HasValue
                && distinctIds.Contains(e.AccountId.Value)
                && e.Kind == LedgerEntryKind.CashCollected)
            .GroupBy(e => new { CourierId = e.AccountId!.Value, e.Direction })
            .Select(g => new
            {
                g.Key.CourierId,
                g.Key.Direction,
                TotalAmount = g.Sum(e => e.Amount),
                LatestCreatedAt = g.Max(e => (DateTimeOffset?)e.CreatedAt)
            })
            .ToListAsync(cancellationToken);

        var statsByCourier = new Dictionary<Guid, (decimal UnreconciledBalance, DateTimeOffset? LastReconciledAt)>();
        foreach (var group in directionAggregates.GroupBy(x => x.CourierId))
        {
            var collected = group
                .Where(x => x.Direction == LedgerDirection.Debit)
                .Sum(x => x.TotalAmount);
            var reconciled = group
                .Where(x => x.Direction == LedgerDirection.Credit)
                .Sum(x => x.TotalAmount);
            var lastReconciledAt = group
                .Where(x => x.Direction == LedgerDirection.Credit)
                .Select(x => x.LatestCreatedAt)
                .Max();

            statsByCourier[group.Key] = (Math.Max(0m, collected - reconciled), lastReconciledAt);
        }

        var activeBalanceCourierIds = statsByCourier
            .Where(kvp => kvp.Value.UnreconciledBalance > 0m)
            .Select(kvp => kvp.Key)
            .ToList();

        var unreconciledCounts = new Dictionary<Guid, int>();
        if (activeBalanceCourierIds.Count > 0)
        {
            var debitEntries = await DbSet
                .AsNoTracking()
                .Where(e => !e.IsDeleted
                    && e.AccountType == LedgerAccountType.Courier
                    && e.AccountId.HasValue
                    && activeBalanceCourierIds.Contains(e.AccountId.Value)
                    && e.Kind == LedgerEntryKind.CashCollected
                    && e.Direction == LedgerDirection.Debit)
                .OrderByDescending(e => e.CreatedAt)
                .ThenByDescending(e => e.Id)
                .Select(e => new
                {
                    CourierId = e.AccountId!.Value,
                    e.OrderId,
                    e.Id,
                    e.Amount
                })
                .ToListAsync(cancellationToken);

            foreach (var group in debitEntries.GroupBy(e => e.CourierId))
            {
                var targetBalance = statsByCourier[group.Key].UnreconciledBalance;
                var covered = 0m;
                var orderKeys = new HashSet<Guid>();

                foreach (var entry in group)
                {
                    if (covered >= targetBalance)
                        break;

                    orderKeys.Add(entry.OrderId ?? entry.Id);
                    covered += entry.Amount;
                }

                unreconciledCounts[group.Key] = orderKeys.Count;
            }
        }

        var result = new Dictionary<Guid, CourierCashReconciliationStats>(statsByCourier.Count);
        foreach (var (courierId, (unreconciledBalance, lastReconciledAt)) in statsByCourier)
        {
            var count = unreconciledBalance > 0m && unreconciledCounts.TryGetValue(courierId, out var c) ? c : 0;
            result[courierId] = new CourierCashReconciliationStats(count, lastReconciledAt);
        }

        return result;
    }
}
