using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Finance;
using Nawly.Abstraction.IServices.Pricing;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Models.Catalog;
using Nawly.Domain.Models.Finance;
using Nawly.Domain.Models.Identity;
using Nawly.Services.Mapping.FinanceMapping;
using Nawly.Services.Specifications.CourierSpec;
using Nawly.Services.Specifications.FinanceSpec;
using Nawly.Services.Specifications.OrderSpec;
using Nawly.Services.Specifications.PaymentSpec;
using Nawly.Shared.Common.Configuration;
using Nawly.Shared.Common.Pagination;
using Nawly.Shared.Common.Params.Finance;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Courier;
using Nawly.Shared.DTOs.Finance;
using Nawly.Shared.EnumHelper.FinanceEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;

namespace Nawly.Services.ServicesImplementation.Finance;

public sealed class FinanceService(
    IUnitOfWork unitOfWork,
    ILedgerRepository ledgerRepository,
    IDeliveryRepository deliveryRepository,
    IOrderRepository orderRepository,
    ICommissionPolicy commissionPolicy,
    ICurrentUser currentUser,
    IClock clock,
    IOptions<NawlyOperationalOptions> operationalOptions) : IFinanceService
{
    public async Task RecordOrderCompletedLedgerAsync(Guid orderId, CancellationToken ct = default)
    {
        try
        {
            await unitOfWork.ExecuteInTransactionAsync(async txCt =>
            {
                var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(orderId, asNoTracking: true), txCt);
                if (order is null)
                    return Result.Success();

                if (order.StoreFundedDiscount < 0m || order.StoreFundedDiscount > order.DiscountAmount)
                {
                    throw new InvalidOperationException(
                        $"Order {order.OrderNumber} ({order.Id}) has invalid StoreFundedDiscount ({order.StoreFundedDiscount:0.00}) exceeding DiscountAmount ({order.DiscountAmount:0.00}).");
                }

                var defaultRate = await ServiceHelpers.GetDecimalSettingAsync(
                    unitOfWork,
                    "Finance:DefaultCommissionRate",
                    operationalOptions.Value.DefaultCommissionRate,
                    txCt);

                var commission = order.CommissionAmount > 0m
                    ? RoundMoney(order.CommissionAmount)
                    : RoundMoney(commissionPolicy.CalculateCommission(order.Subtotal, order.StoreFundedDiscount, order.Store?.CommissionRate, defaultRate));

                var now = clock.UtcNow;
                var refId = order.Id.ToString("D");
                var entries = new List<LedgerEntry>();

                // 1. Gross revenues (Store subtotal + explicit Platform delivery/service/tax revenues)
                if (order.Subtotal > 0m)
                {
                    entries.Add(LedgerEntry.Create(
                        referenceType: "Order",
                        referenceId: refId,
                        entryCode: "store_subtotal",
                        accountType: LedgerAccountType.Store,
                        accountId: order.StoreId,
                        kind: LedgerEntryKind.OrderRevenue,
                        direction: LedgerDirection.Credit,
                        amount: order.Subtotal,
                        description: $"Order {order.OrderNumber} store revenue",
                        createdAt: now,
                        orderId: order.Id));
                }

                if (order.DeliveryFee > 0m)
                {
                    entries.Add(LedgerEntry.Create(
                        referenceType: "Order",
                        referenceId: refId,
                        entryCode: "platform_delivery_fee",
                        accountType: LedgerAccountType.Platform,
                        accountId: null,
                        kind: LedgerEntryKind.OrderRevenue,
                        direction: LedgerDirection.Credit,
                        amount: order.DeliveryFee,
                        description: $"Delivery fee revenue on {order.OrderNumber}",
                        createdAt: now,
                        orderId: order.Id));
                }

                if (order.ServiceFee > 0m)
                {
                    entries.Add(LedgerEntry.Create(
                        referenceType: "Order",
                        referenceId: refId,
                        entryCode: "platform_service_fee",
                        accountType: LedgerAccountType.Platform,
                        accountId: null,
                        kind: LedgerEntryKind.OrderRevenue,
                        direction: LedgerDirection.Credit,
                        amount: order.ServiceFee,
                        description: $"Service fee revenue on {order.OrderNumber}",
                        createdAt: now,
                        orderId: order.Id));
                }

                if (order.TaxAmount > 0m)
                {
                    entries.Add(LedgerEntry.Create(
                        referenceType: "Order",
                        referenceId: refId,
                        entryCode: "platform_tax",
                        accountType: LedgerAccountType.Platform,
                        accountId: null,
                        kind: LedgerEntryKind.OrderRevenue,
                        direction: LedgerDirection.Credit,
                        amount: order.TaxAmount,
                        description: $"Tax collected on {order.OrderNumber}",
                        createdAt: now,
                        orderId: order.Id));
                }

                // 2. Promo discounts (Store-funded vs Platform-funded)
                var platformFundedDiscount = RoundMoney(order.DiscountAmount - order.StoreFundedDiscount);
                if (order.StoreFundedDiscount > 0m)
                {
                    entries.Add(LedgerEntry.Create(
                        referenceType: "Order",
                        referenceId: refId,
                        entryCode: "store_promo_discount",
                        accountType: LedgerAccountType.Store,
                        accountId: order.StoreId,
                        kind: LedgerEntryKind.Discount,
                        direction: LedgerDirection.Debit,
                        amount: order.StoreFundedDiscount,
                        description: $"Store-funded promo discount on {order.OrderNumber}",
                        createdAt: now,
                        orderId: order.Id));
                }

                if (platformFundedDiscount > 0m)
                {
                    entries.Add(LedgerEntry.Create(
                        referenceType: "Order",
                        referenceId: refId,
                        entryCode: "platform_promo_discount",
                        accountType: LedgerAccountType.Platform,
                        accountId: null,
                        kind: LedgerEntryKind.Discount,
                        direction: LedgerDirection.Debit,
                        amount: platformFundedDiscount,
                        description: $"Platform-funded promo discount on {order.OrderNumber}",
                        createdAt: now,
                        orderId: order.Id));
                }

                // 3. Explicit cash rounding adjustment (when COD rounding is enabled)
                if (order.CashRounding < 0m)
                {
                    entries.Add(LedgerEntry.Create(
                        referenceType: "Order",
                        referenceId: refId,
                        entryCode: "platform_cash_rounding",
                        accountType: LedgerAccountType.Platform,
                        accountId: null,
                        kind: LedgerEntryKind.Adjustment,
                        direction: LedgerDirection.Debit,
                        amount: Math.Abs(order.CashRounding),
                        description: $"COD cash rounding downward adjustment on {order.OrderNumber}",
                        createdAt: now,
                        orderId: order.Id));
                }
                else if (order.CashRounding > 0m)
                {
                    entries.Add(LedgerEntry.Create(
                        referenceType: "Order",
                        referenceId: refId,
                        entryCode: "platform_cash_rounding",
                        accountType: LedgerAccountType.Platform,
                        accountId: null,
                        kind: LedgerEntryKind.Adjustment,
                        direction: LedgerDirection.Credit,
                        amount: order.CashRounding,
                        description: $"COD cash rounding upward adjustment on {order.OrderNumber}",
                        createdAt: now,
                        orderId: order.Id));
                }

                // 4. Platform commission (balanced Debit Store / Credit Platform)
                if (commission > 0m)
                {
                    entries.Add(LedgerEntry.Create(
                        referenceType: "Order",
                        referenceId: refId,
                        entryCode: "store_commission",
                        accountType: LedgerAccountType.Store,
                        accountId: order.StoreId,
                        kind: LedgerEntryKind.Commission,
                        direction: LedgerDirection.Debit,
                        amount: commission,
                        description: $"Platform commission on {order.OrderNumber}",
                        createdAt: now,
                        orderId: order.Id));

                    entries.Add(LedgerEntry.Create(
                        referenceType: "Order",
                        referenceId: refId,
                        entryCode: "platform_commission",
                        accountType: LedgerAccountType.Platform,
                        accountId: null,
                        kind: LedgerEntryKind.Commission,
                        direction: LedgerDirection.Credit,
                        amount: commission,
                        description: $"Commission earned on {order.OrderNumber}",
                        createdAt: now,
                        orderId: order.Id));
                }

                var paymentRepo = unitOfWork.GetRepository<Domain.Models.Payments.Payment, Guid>();
                var payment = await paymentRepo.GetByIdWithSpecAsync(new PaymentByOrderIdSpecification(order.Id, asNoTracking: false), txCt);
                if (payment is { Method: PaymentMethod.Cash, Status: PaymentStatus.Unpaid or PaymentStatus.Pending })
                {
                    payment.Status = PaymentStatus.Paid;
                    payment.CompletedAt = now;
                    payment.UpdatedAt = now;
                    paymentRepo.Update(payment);
                }

                // 5. Courier payout (balanced Credit Courier / Debit Platform) & Cash/Payment receivable
                var delivery = await deliveryRepository.GetByOrderIdAsync(order.Id, txCt);
                if (delivery?.CourierId is Guid courierId)
                {
                    if (delivery.CourierPayout > 0m)
                    {
                        entries.Add(LedgerEntry.Create(
                            referenceType: "Order",
                            referenceId: refId,
                            entryCode: "courier_payout_payable",
                            accountType: LedgerAccountType.Courier,
                            accountId: courierId,
                            kind: LedgerEntryKind.CourierPayout,
                            direction: LedgerDirection.Credit,
                            amount: delivery.CourierPayout,
                            description: $"Delivery payout for {order.OrderNumber}",
                            createdAt: now,
                            orderId: order.Id,
                            deliveryId: delivery.Id));

                        entries.Add(LedgerEntry.Create(
                            referenceType: "Order",
                            referenceId: refId,
                            entryCode: "platform_courier_payout_expense",
                            accountType: LedgerAccountType.Platform,
                            accountId: null,
                            kind: LedgerEntryKind.CourierPayout,
                            direction: LedgerDirection.Debit,
                            amount: delivery.CourierPayout,
                            description: $"Courier payout expense for {order.OrderNumber}",
                            createdAt: now,
                            orderId: order.Id,
                            deliveryId: delivery.Id));
                    }

                    if (order.PaymentMethod == PaymentMethod.Cash)
                    {
                        var collected = delivery.CodCollectedAmount ?? order.Total;
                        if (collected > 0m)
                        {
                            entries.Add(LedgerEntry.Create(
                                referenceType: "Order",
                                referenceId: refId,
                                entryCode: "courier_cod_collected",
                                accountType: LedgerAccountType.Courier,
                                accountId: courierId,
                                kind: LedgerEntryKind.CashCollected,
                                direction: LedgerDirection.Debit,
                                amount: collected,
                                description: $"COD collected for {order.OrderNumber}",
                                createdAt: now,
                                orderId: order.Id,
                                deliveryId: delivery.Id,
                                paymentId: payment?.Id));
                        }
                    }
                    else if (order.Total > 0m)
                    {
                        entries.Add(LedgerEntry.Create(
                            referenceType: "Order",
                            referenceId: refId,
                            entryCode: "platform_online_receivable",
                            accountType: LedgerAccountType.Platform,
                            accountId: null,
                            kind: LedgerEntryKind.CashCollected,
                            direction: LedgerDirection.Debit,
                            amount: order.Total,
                            description: $"Online payment receivable for {order.OrderNumber}",
                            createdAt: now,
                            orderId: order.Id,
                            deliveryId: delivery.Id,
                            paymentId: payment?.Id));
                    }
                }
                else if (order.PaymentMethod == PaymentMethod.Cash && order.Total > 0m)
                {
                    entries.Add(LedgerEntry.Create(
                        referenceType: "Order",
                        referenceId: refId,
                        entryCode: "store_direct_cash_collected",
                        accountType: LedgerAccountType.Store,
                        accountId: order.StoreId,
                        kind: LedgerEntryKind.CashCollected,
                        direction: LedgerDirection.Debit,
                        amount: order.Total,
                        description: $"Direct cash collected by store for {order.OrderNumber}",
                        createdAt: now,
                        orderId: order.Id,
                        paymentId: payment?.Id));
                }
                else if (order.PaymentMethod != PaymentMethod.Cash && order.Total > 0m)
                {
                    entries.Add(LedgerEntry.Create(
                        referenceType: "Order",
                        referenceId: refId,
                        entryCode: "platform_online_receivable",
                        accountType: LedgerAccountType.Platform,
                        accountId: null,
                        kind: LedgerEntryKind.CashCollected,
                        direction: LedgerDirection.Debit,
                        amount: order.Total,
                        description: $"Online payment receivable for {order.OrderNumber}",
                        createdAt: now,
                        orderId: order.Id,
                        paymentId: payment?.Id));
                }

                // Strictly enforce SUM(Credits) == SUM(Debits) without any synthetic balancing plug!
                LedgerEntry.EnsureBalancedBatch(entries, $"Order:{order.OrderNumber} ({order.Id})");

                if (entries.Count > 0)
                    await ledgerRepository.AddRangeAsync(entries, txCt);

                await unitOfWork.SaveChangesAsync(txCt);
                return Result.Success();
            }, ct);
        }
        catch (DbUpdateException ex) when (IsDuplicateLedgerEntryViolation(ex))
        {
            // Order ledger batch was already recorded by a concurrent/replayed event; idempotent no-op.
        }
    }

    public async Task<Result<PaginationResponse<SettlementDto>>> GetSettlementsAsync(
        SettlementQueryParams queryParams,
        CancellationToken ct = default)
    {
        var repo = unitOfWork.GetRepository<Settlement, Guid>();
        var items = await repo.GetAllWithSpecAsync(new SettlementsFilterSpecification(queryParams), ct);
        var count = await repo.GetCountAsync(new SettlementsCountSpecification(queryParams), ct);

        return Result.Success(new PaginationResponse<SettlementDto>(
            queryParams.PageIndex,
            queryParams.PageSize,
            count,
            items.Select(s => s.ToDto()).ToList()));
    }

    public async Task<Result<SettlementDto>> GetSettlementByIdAsync(Guid settlementId, CancellationToken ct = default)
    {
        var settlement = await unitOfWork
            .GetRepository<Settlement, Guid>()
            .GetByIdWithSpecAsync(new SettlementWithLinesSpecification(settlementId, asNoTracking: true), ct);

        if (settlement is null)
            return Result.Failure<SettlementDto>(Error.NotFound("finance.settlement_not_found", "Settlement not found."));

        return Result.Success(settlement.ToDto());
    }

    public async Task<Result<IReadOnlyList<SettlementDto>>> GenerateSettlementsAsync(
        Guid adminUserId,
        GenerateSettlementsRequestDto request,
        CancellationToken ct = default)
    {
        if (request.PeriodEnd <= request.PeriodStart)
        {
            return Result.Failure<IReadOnlyList<SettlementDto>>(
                Error.Validation("finance.invalid_period", "PeriodEnd must be after PeriodStart."));
        }

        try
        {
            return await unitOfWork.ExecuteInTransactionAsync(async txCt =>
            {
                var created = new List<SettlementDto>();
                var settlementRepo = unitOfWork.GetRepository<Settlement, Guid>();

                if (request.PartyType is null or SettlementPartyType.Store)
                {
                    var storeIds = request.PartyId.HasValue
                        ? [request.PartyId.Value]
                        : (await unitOfWork.GetRepository<Domain.Models.Catalog.Store, Guid>().GetAllAsync(txCt))
                            .Where(s => !s.IsDeleted)
                            .OrderBy(s => s.Id)
                            .Select(s => s.Id)
                            .ToList();

                    foreach (var storeId in storeIds)
                    {
                        var unsettled = await ledgerRepository.ClaimUnsettledEntriesForSettlementAsync(
                            LedgerAccountType.Store,
                            storeId,
                            request.PeriodStart,
                            request.PeriodEnd,
                            txCt);

                        if (unsettled.Count == 0)
                            continue;

                        var gross = unsettled.Where(e => e.Kind == LedgerEntryKind.OrderRevenue)
                            .Sum(e => e.Direction == LedgerDirection.Credit ? e.Amount : -e.Amount);
                        var commission = unsettled.Where(e => e.Kind == LedgerEntryKind.Commission)
                            .Sum(e => e.Direction == LedgerDirection.Debit ? e.Amount : -e.Amount);
                        var adjustments = unsettled.Where(e => e.Kind is not (LedgerEntryKind.OrderRevenue or LedgerEntryKind.Commission))
                            .Sum(e => e.Direction == LedgerDirection.Credit ? e.Amount : -e.Amount);
                        var net = RoundMoney(gross - commission + adjustments);

                        var settlement = BuildSettlement(
                            SettlementPartyType.Store,
                            storeId,
                            request,
                            gross,
                            commission,
                            adjustments,
                            net,
                            unsettled,
                            adminUserId);

                        await settlementRepo.AddAsync(settlement, txCt);
                        await unitOfWork.SaveChangesAsync(txCt);

                        var entryIds = unsettled.Select(e => e.Id).ToList();
                        var assignedCount = await ledgerRepository.TryAssignSettlementAtomicallyAsync(
                            entryIds,
                            settlement.Id,
                            clock.UtcNow,
                            txCt);

                        if (assignedCount != entryIds.Count)
                        {
                            return Result.Failure<IReadOnlyList<SettlementDto>>(Error.Conflict(
                                "finance.concurrent_settlement_conflict",
                                "One or more store ledger entries were settled concurrently by another request."));
                        }

                        created.Add(settlement.ToDto());
                    }
                }

                // Phase 1 COD Accounting Rule (Option A):
                // Courier payout settlements claim CourierPayout + non-cash adjustments ONLY (CashCollected rows are excluded
                // by ClaimUnsettledEntriesForSettlementAsync). Physical COD cash custody is reconciled exclusively via ReconcileCourierCashAsync.
                if (request.PartyType is null or SettlementPartyType.Courier)
                {
                    var courierIds = request.PartyId.HasValue
                        ? [request.PartyId.Value]
                        : (await unitOfWork.GetRepository<CourierProfile, Guid>().GetAllAsync(txCt))
                            .Where(c => !c.IsDeleted)
                            .OrderBy(c => c.Id)
                            .Select(c => c.Id)
                            .ToList();

                    foreach (var courierId in courierIds)
                    {
                        var unsettled = await ledgerRepository.ClaimUnsettledEntriesForSettlementAsync(
                            LedgerAccountType.Courier,
                            courierId,
                            request.PeriodStart,
                            request.PeriodEnd,
                            txCt);

                        if (unsettled.Count == 0)
                            continue;

                        var gross = unsettled.Where(e => e.Kind == LedgerEntryKind.CourierPayout)
                            .Sum(e => e.Direction == LedgerDirection.Credit ? e.Amount : -e.Amount);
                        var adjustments = unsettled.Where(e => e.Kind is not (LedgerEntryKind.CourierPayout or LedgerEntryKind.CashCollected or LedgerEntryKind.Settlement))
                            .Sum(e => e.Direction == LedgerDirection.Credit ? e.Amount : -e.Amount);
                        var net = RoundMoney(gross + adjustments);

                        var settlement = BuildSettlement(
                            SettlementPartyType.Courier,
                            courierId,
                            request,
                            gross,
                            0m,
                            adjustments,
                            net,
                            unsettled,
                            adminUserId);

                        await settlementRepo.AddAsync(settlement, txCt);
                        await unitOfWork.SaveChangesAsync(txCt);

                        var entryIds = unsettled.Select(e => e.Id).ToList();
                        var assignedCount = await ledgerRepository.TryAssignSettlementAtomicallyAsync(
                            entryIds,
                            settlement.Id,
                            clock.UtcNow,
                            txCt);

                        if (assignedCount != entryIds.Count)
                        {
                            return Result.Failure<IReadOnlyList<SettlementDto>>(Error.Conflict(
                                "finance.concurrent_settlement_conflict",
                                "One or more courier ledger entries were settled concurrently by another request."));
                        }

                        created.Add(settlement.ToDto());
                    }
                }

                if (created.Count > 0)
                {
                    await ServiceHelpers.WriteAuditLogAsync(
                        unitOfWork,
                        clock,
                        currentUser,
                        adminUserId,
                        "GenerateSettlements",
                        nameof(Settlement),
                        $"{created.Count}",
                        null,
                        System.Text.Json.JsonSerializer.Serialize(new
                        {
                            count = created.Count,
                            request.PartyType,
                            request.PeriodStart,
                            request.PeriodEnd
                        }),
                        txCt);

                    await unitOfWork.SaveChangesAsync(txCt);
                }

                return Result.Success<IReadOnlyList<SettlementDto>>(created);
            }, ct);
        }
        catch (DbUpdateException ex) when (ex is not DbUpdateConcurrencyException &&
            (ex.InnerException?.Message ?? ex.Message).Contains("ix_settlement_lines_ledger_entry_id", StringComparison.OrdinalIgnoreCase))
        {
            return Result.Failure<IReadOnlyList<SettlementDto>>(Error.Conflict(
                "finance.concurrent_settlement_conflict",
                "Settlement generation collided with a concurrent settlement run. Please refresh settlements."));
        }
    }

    public async Task<Result<SettlementDto>> ApproveSettlementAsync(Guid adminUserId, Guid settlementId, CancellationToken ct = default)
    {
        var repo = unitOfWork.GetRepository<Settlement, Guid>();
        var settlement = await repo.GetByIdWithSpecAsync(new SettlementWithLinesSpecification(settlementId), ct);
        if (settlement is null)
            return Result.Failure<SettlementDto>(Error.NotFound("finance.settlement_not_found", "Settlement not found."));

        var result = settlement.Approve(adminUserId, clock.UtcNow);
        if (result.IsFailure)
            return Result.Failure<SettlementDto>(result.Error);

        repo.Update(settlement);
        await ServiceHelpers.WriteAuditLogAsync(
            unitOfWork, clock, currentUser, adminUserId, "ApproveSettlement", nameof(Settlement), settlement.Id.ToString(), "Draft", "Approved", ct);
        await unitOfWork.SaveChangesAsync(ct);
        return Result.Success(settlement.ToDto());
    }

    /// <summary>
    /// Marks an approved Store or Courier payout/remittance settlement as Paid and writes its balancing
    /// <see cref="LedgerEntryKind.Settlement"/> double-entry legs inside the same transaction.
    /// Does not modify <see cref="CourierProfile.CashOnHand"/> (physical COD custody is reconciled via <see cref="ReconcileCourierCashAsync"/>).
    /// </summary>
    public async Task<Result<SettlementDto>> MarkSettlementPaidAsync(
        Guid adminUserId,
        Guid settlementId,
        MarkSettlementPaidDto request,
        CancellationToken ct = default)
    {
        try
        {
            return await unitOfWork.ExecuteInTransactionAsync(async txCt =>
            {
                var repo = unitOfWork.GetRepository<Settlement, Guid>();
                var settlement = await repo.GetByIdWithSpecAsync(new SettlementWithLinesSpecification(settlementId), txCt);
                if (settlement is null)
                    return Result.Failure<SettlementDto>(Error.NotFound("finance.settlement_not_found", "Settlement not found."));

                var result = settlement.MarkPaid(request.PaymentReference, clock.UtcNow);
                if (result.IsFailure)
                    return Result.Failure<SettlementDto>(result.Error);

                settlement.UpdatedBy = adminUserId.ToString();
                repo.Update(settlement);

                var netAmount = RoundMoney(settlement.NetAmount);
                if (netAmount != 0m)
                {
                    var absAmount = Math.Abs(netAmount);
                    var partyAccountType = settlement.PartyType == SettlementPartyType.Store
                        ? LedgerAccountType.Store
                        : LedgerAccountType.Courier;
                    var refId = settlement.Id.ToString("D");
                    var now = clock.UtcNow;
                    var actor = adminUserId.ToString();

                    List<LedgerEntry> settlementEntries;
                    if (netAmount > 0m)
                    {
                        // Platform pays net payable out to Store/Courier: Debit Party (clears payable), Credit Platform (cash outflow).
                        settlementEntries =
                        [
                            LedgerEntry.Create(
                                referenceType: "Settlement",
                                referenceId: refId,
                                entryCode: "party_settlement_paid",
                                accountType: partyAccountType,
                                accountId: settlement.PartyId,
                                kind: LedgerEntryKind.Settlement,
                                direction: LedgerDirection.Debit,
                                amount: absAmount,
                                description: $"Settlement {settlement.Id} payout ({settlement.PaymentReference})",
                                createdAt: now,
                                settlementId: settlement.Id,
                                createdBy: actor),
                            LedgerEntry.Create(
                                referenceType: "Settlement",
                                referenceId: refId,
                                entryCode: "platform_settlement_outflow",
                                accountType: LedgerAccountType.Platform,
                                accountId: null,
                                kind: LedgerEntryKind.Settlement,
                                direction: LedgerDirection.Credit,
                                amount: absAmount,
                                description: $"Platform settlement payout {settlement.Id} ({settlement.PaymentReference})",
                                createdAt: now,
                                settlementId: settlement.Id,
                                createdBy: actor)
                        ];
                    }
                    else
                    {
                        // Party remits net cash owed to Platform: Credit Party (clears receivable), Debit Platform (cash inflow).
                        settlementEntries =
                        [
                            LedgerEntry.Create(
                                referenceType: "Settlement",
                                referenceId: refId,
                                entryCode: "party_settlement_remitted",
                                accountType: partyAccountType,
                                accountId: settlement.PartyId,
                                kind: LedgerEntryKind.Settlement,
                                direction: LedgerDirection.Credit,
                                amount: absAmount,
                                description: $"Settlement {settlement.Id} remittance ({settlement.PaymentReference})",
                                createdAt: now,
                                settlementId: settlement.Id,
                                createdBy: actor),
                            LedgerEntry.Create(
                                referenceType: "Settlement",
                                referenceId: refId,
                                entryCode: "platform_settlement_inflow",
                                accountType: LedgerAccountType.Platform,
                                accountId: null,
                                kind: LedgerEntryKind.Settlement,
                                direction: LedgerDirection.Debit,
                                amount: absAmount,
                                description: $"Platform settlement collection {settlement.Id} ({settlement.PaymentReference})",
                                createdAt: now,
                                settlementId: settlement.Id,
                                createdBy: actor)
                        ];
                    }

                    LedgerEntry.EnsureBalancedBatch(settlementEntries, $"Settlement:{settlement.Id}");
                    await ledgerRepository.AddRangeAsync(settlementEntries, txCt);
                }

                await ServiceHelpers.WriteAuditLogAsync(
                    unitOfWork,
                    clock,
                    currentUser,
                    adminUserId,
                    "MarkSettlementPaid",
                    nameof(Settlement),
                    settlement.Id.ToString(),
                    "Approved",
                    settlement.PaymentReference,
                    txCt);

                await unitOfWork.SaveChangesAsync(txCt);
                return Result.Success(settlement.ToDto());
            }, ct);
        }
        catch (DbUpdateException ex) when (IsDuplicateLedgerEntryViolation(ex))
        {
            return Result.Failure<SettlementDto>(Error.Conflict(
                "settlement.already_paid",
                "Settlement payment ledger entry has already been recorded."));
        }
    }

    public async Task<Result<IReadOnlyList<CourierCashSummaryDto>>> GetCourierCashSummariesAsync(CancellationToken ct = default)
    {
        var couriers = await unitOfWork
            .GetRepository<CourierProfile, Guid>()
            .GetAllWithSpecAsync(new CouriersWithCashOnHandSpecification(), ct);

        if (couriers.Count == 0)
            return Result.Success<IReadOnlyList<CourierCashSummaryDto>>([]);

        var statsByCourier = await ledgerRepository.GetCourierCashReconciliationStatsAsync(
            couriers.Select(c => c.Id).ToList(),
            ct);

        var summaries = couriers
            .Select(c =>
            {
                statsByCourier.TryGetValue(c.Id, out var stats);
                return new CourierCashSummaryDto(
                    c.Id,
                    c.User?.FullName ?? string.Empty,
                    c.CashOnHand,
                    stats?.UnreconciledCashOrdersCount ?? 0,
                    stats?.LastReconciledAt);
            })
            .ToList();

        return Result.Success<IReadOnlyList<CourierCashSummaryDto>>(summaries);
    }

    /// <summary>
    /// Reconciles physical COD cash collected by a courier against platform cash custody (Option A).
    /// Serializes on a <c>FOR NO KEY UPDATE</c> row lock on <see cref="CourierProfile"/>, deducts <see cref="CourierProfile.CashOnHand"/>,
    /// and posts a balanced <see cref="LedgerEntryKind.CashCollected"/> offset pair so ledger cash balance matches <c>CashOnHand</c> 1:1.
    /// </summary>
    public async Task<Result> ReconcileCourierCashAsync(
        Guid adminUserId,
        ReconcileCourierCashDto request,
        CancellationToken ct = default)
    {
        if (request.AmountReceived <= 0m)
            return Result.Failure(Error.Validation("finance.invalid_amount", "Amount received must be greater than zero."));

        if (string.IsNullOrWhiteSpace(request.ReceiptReference))
            return Result.Failure(Error.Validation("finance.receipt_required", "Receipt reference is required."));

        try
        {
            return await unitOfWork.ExecuteInTransactionAsync(async txCt =>
            {
                var courierRepo = unitOfWork.GetRepository<CourierProfile, Guid>();
                var courier = await deliveryRepository.LockAndGetCourierByIdAsync(request.CourierId, txCt);
                if (courier is null || courier.IsDeleted)
                    return Result.Failure(Error.NotFound("courier.not_found", "Courier profile not found."));

                var amount = RoundMoney(request.AmountReceived);
                if (amount > courier.CashOnHand)
                {
                    return Result.Failure(Error.Validation(
                        "finance.exceeds_cash_on_hand",
                        $"Amount received ({amount:0.00} EGP) exceeds courier cash on hand ({courier.CashOnHand:0.00} EGP)."));
                }

                var previousCash = courier.CashOnHand;
                courier.DeductCashOnHand(amount);
                courier.UpdatedAt = clock.UtcNow;
                courier.UpdatedBy = adminUserId.ToString();
                courierRepo.Update(courier);

                var normalizedReceipt = request.ReceiptReference.Trim().ToUpperInvariant();
                var refId = $"{courier.Id:N}:{normalizedReceipt}";
                var now = clock.UtcNow;
                var actor = adminUserId.ToString();
                var description = $"Cash reconciliation receipt {request.ReceiptReference.Trim()}" +
                                  (string.IsNullOrWhiteSpace(request.Note) ? string.Empty : $" - {request.Note.Trim()}");

                var reconciliationEntries = new List<LedgerEntry>
                {
                    LedgerEntry.Create(
                        referenceType: "CashReconciliation",
                        referenceId: refId,
                        entryCode: "courier_cash_handover",
                        accountType: LedgerAccountType.Courier,
                        accountId: courier.Id,
                        kind: LedgerEntryKind.CashCollected,
                        direction: LedgerDirection.Credit,
                        amount: amount,
                        description: description,
                        createdAt: now,
                        createdBy: actor),
                    LedgerEntry.Create(
                        referenceType: "CashReconciliation",
                        referenceId: refId,
                        entryCode: "platform_cash_received",
                        accountType: LedgerAccountType.Platform,
                        accountId: null,
                        kind: LedgerEntryKind.CashCollected,
                        direction: LedgerDirection.Debit,
                        amount: amount,
                        description: description,
                        createdAt: now,
                        createdBy: actor)
                };

                LedgerEntry.EnsureBalancedBatch(reconciliationEntries, $"CashReconciliation:{refId}");
                await ledgerRepository.AddRangeAsync(reconciliationEntries, txCt);

                await ServiceHelpers.WriteAuditLogAsync(
                    unitOfWork,
                    clock,
                    currentUser,
                    adminUserId,
                    "ReconcileCourierCash",
                    nameof(CourierProfile),
                    courier.Id.ToString(),
                    previousCash.ToString("0.00"),
                    courier.CashOnHand.ToString("0.00"),
                    txCt);

                await unitOfWork.SaveChangesAsync(txCt);
                return Result.Success();
            }, ct);
        }
        catch (DbUpdateException ex) when (IsDuplicateLedgerEntryViolation(ex))
        {
            return Result.Failure(Error.Conflict(
                "finance.duplicate_reconciliation",
                $"Cash reconciliation receipt '{request.ReceiptReference.Trim()}' has already been recorded for this courier."));
        }
    }

    public async Task<Result<IReadOnlyList<LedgerEntryDto>>> GetLedgerEntriesAsync(
        LedgerAccountType? accountType,
        Guid? accountId,
        CancellationToken ct = default)
    {
        var entries = await ledgerRepository.GetAllWithSpecAsync(new LedgerEntriesByAccountSpecification(accountType, accountId), ct);
        return Result.Success<IReadOnlyList<LedgerEntryDto>>(entries.Select(e => e.ToDto()).ToList());
    }

    private Settlement BuildSettlement(
        SettlementPartyType partyType,
        Guid partyId,
        GenerateSettlementsRequestDto request,
        decimal gross,
        decimal commission,
        decimal adjustments,
        decimal net,
        IReadOnlyList<LedgerEntry> entries,
        Guid adminUserId)
    {
        var settlement = new Settlement
        {
            PartyType = partyType,
            PartyId = partyId,
            PeriodStart = request.PeriodStart,
            PeriodEnd = request.PeriodEnd,
            GrossAmount = RoundMoney(gross),
            CommissionAmount = RoundMoney(commission),
            AdjustmentsAmount = RoundMoney(adjustments),
            NetAmount = net,
            CreatedAt = clock.UtcNow,
            CreatedBy = adminUserId.ToString()
        };

        foreach (var entry in entries)
        {
            settlement.Lines.Add(new SettlementLine
            {
                SettlementId = settlement.Id,
                OrderId = entry.OrderId,
                LedgerEntryId = entry.Id,
                Amount = entry.Direction == LedgerDirection.Credit ? entry.Amount : -entry.Amount
            });
        }

        return settlement;
    }

    private static decimal RoundMoney(decimal value)
        => decimal.Round(value, 2, MidpointRounding.AwayFromZero);

    private static bool IsDuplicateLedgerEntryViolation(DbUpdateException ex)
    {
        if (ex is DbUpdateConcurrencyException)
            return false;

        var msg = ex.InnerException?.Message ?? ex.Message;
        return msg.Contains("ix_ledger_entries_idempotency_key", StringComparison.OrdinalIgnoreCase)
            || msg.Contains("ix_ledger_entries_reference_account_entry_unique", StringComparison.OrdinalIgnoreCase);
    }
}
