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
}
