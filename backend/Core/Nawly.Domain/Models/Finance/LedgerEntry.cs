using Nawly.Domain.Models.Common;
using Nawly.Shared.EnumHelper.FinanceEnums;

namespace Nawly.Domain.Models.Finance;

/// <summary>
/// Immutable append-only financial ledger entry (SRS §5.7, §6.3).
/// Corrections are made exclusively via reversing entries.
/// </summary>
public class LedgerEntry : BaseGuidEntity
{
    public LedgerAccountType AccountType { get; set; }
    public Guid? AccountId { get; set; }
    public Guid? OrderId { get; set; }
    public Guid? DeliveryId { get; set; }
    public Guid? PaymentId { get; set; }
    public string ReferenceType { get; set; } = string.Empty;
    public string ReferenceId { get; set; } = string.Empty;
    public string EntryCode { get; set; } = string.Empty;
    public string IdempotencyKey { get; set; } = string.Empty;
    public LedgerEntryKind Kind { get; set; }
    public LedgerDirection Direction { get; set; }
    public decimal Amount { get; set; }
    public string Description { get; set; } = string.Empty;
    public Guid? SettlementId { get; set; }

    public Settlement? Settlement { get; set; }

    public static string BuildIdempotencyKey(
        string referenceType,
        string referenceId,
        LedgerAccountType accountType,
        Guid? accountId,
        string entryCode,
        LedgerDirection direction)
    {
        var partySegment = accountId?.ToString("N") ?? "platform";
        return $"{referenceType.Trim()}:{referenceId.Trim()}:{accountType}:{partySegment}:{entryCode.Trim()}:{direction}";
    }

    public static LedgerEntry Create(
        string referenceType,
        string referenceId,
        string entryCode,
        LedgerAccountType accountType,
        Guid? accountId,
        LedgerEntryKind kind,
        LedgerDirection direction,
        decimal amount,
        string description,
        DateTimeOffset createdAt,
        Guid? orderId = null,
        Guid? deliveryId = null,
        Guid? paymentId = null,
        Guid? settlementId = null,
        string? createdBy = null)
    {
        var rounded = decimal.Round(amount, 2, MidpointRounding.AwayFromZero);
        return new LedgerEntry
        {
            ReferenceType = referenceType.Trim(),
            ReferenceId = referenceId.Trim(),
            EntryCode = entryCode.Trim(),
            IdempotencyKey = BuildIdempotencyKey(referenceType, referenceId, accountType, accountId, entryCode, direction),
            AccountType = accountType,
            AccountId = accountId,
            OrderId = orderId,
            DeliveryId = deliveryId,
            PaymentId = paymentId,
            SettlementId = settlementId,
            Kind = kind,
            Direction = direction,
            Amount = rounded,
            Description = description,
            CreatedAt = createdAt,
            CreatedBy = createdBy
        };
    }

    /// <summary>
    /// Validates that a double-entry journal batch has at least two positive entries, complete idempotency keys,
    /// and strictly balances to zero (<c>SUM(Credits) == SUM(Debits)</c>). Throws <see cref="InvalidOperationException"/> on any imbalance.
    /// </summary>
    public static void EnsureBalancedBatch(IReadOnlyList<LedgerEntry> entries, string transactionContext)
    {
        ArgumentNullException.ThrowIfNull(entries);

        if (entries.Count == 0)
            return;

        if (entries.Count < 2)
        {
            throw new InvalidOperationException(
                $"Double-entry ledger violation in '{transactionContext}': batch contains only {entries.Count} entry; at least 2 opposing entries are required.");
        }

        foreach (var entry in entries)
        {
            if (entry.Amount <= 0m)
            {
                throw new InvalidOperationException(
                    $"Double-entry ledger violation in '{transactionContext}': entry '{entry.EntryCode}' has non-positive amount {entry.Amount:0.00}.");
            }

            if (string.IsNullOrWhiteSpace(entry.ReferenceType) ||
                string.IsNullOrWhiteSpace(entry.ReferenceId) ||
                string.IsNullOrWhiteSpace(entry.EntryCode) ||
                string.IsNullOrWhiteSpace(entry.IdempotencyKey))
            {
                throw new InvalidOperationException(
                    $"Double-entry ledger violation in '{transactionContext}': entry '{entry.Kind}' is missing ReferenceType, ReferenceId, EntryCode, or IdempotencyKey.");
            }
        }

        var totalCredits = decimal.Round(
            entries.Where(e => e.Direction == LedgerDirection.Credit).Sum(e => e.Amount),
            2,
            MidpointRounding.AwayFromZero);
        var totalDebits = decimal.Round(
            entries.Where(e => e.Direction == LedgerDirection.Debit).Sum(e => e.Amount),
            2,
            MidpointRounding.AwayFromZero);

        if (totalCredits != totalDebits)
        {
            throw new InvalidOperationException(
                $"Double-entry ledger imbalance in '{transactionContext}': Credits ({totalCredits:0.00} EGP) != Debits ({totalDebits:0.00} EGP), delta = {totalCredits - totalDebits:+0.00;-0.00;0.00} EGP.");
        }
    }
}
