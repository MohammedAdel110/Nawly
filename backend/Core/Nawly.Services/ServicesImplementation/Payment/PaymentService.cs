using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Notification;
using Nawly.Abstraction.IServices.Payment;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Events;
using Nawly.Domain.Models.Finance;
using Nawly.Domain.Models.Payments;
using Nawly.Services.Mapping.OrderMapping;
using Nawly.Services.Mapping.PaymentMapping;
using Nawly.Services.Specifications.OrderSpec;
using Nawly.Services.Specifications.PaymentSpec;
using Nawly.Shared.Common.Pagination;
using Nawly.Shared.Common.Params.Payment;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Payment;
using Nawly.Shared.EnumHelper.FinanceEnums;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;

namespace Nawly.Services.ServicesImplementation.Payment;

public sealed class PaymentService(
    IUnitOfWork unitOfWork,
    IOrderRepository orderRepository,
    IPaymentGateway paymentGateway,
    IDomainEventDispatcher domainEventDispatcher,
    IRealtimeNotifier realtimeNotifier,
    ICurrentUser currentUser,
    IConfiguration configuration,
    IClock clock,
    SecretCodeProtector secretCodeProtector) : IPaymentService
{
    private static readonly Error OnlinePaymentsDisabledError = Error.ServiceUnavailable(
        "payment.online_disabled",
        "Online payments are currently disabled; only Cash on Delivery is supported.");

    public async Task<bool> IsOnlinePaymentsEnabledAsync(CancellationToken ct = default)
    {
        var rawConfig = configuration["Payments:OnlinePaymentsEnabled"];
        if (!string.IsNullOrWhiteSpace(rawConfig) && bool.TryParse(rawConfig, out var configEnabled))
        {
            if (!configEnabled)
                return false;

            return await ServiceHelpers.GetBoolSettingAsync(unitOfWork, "Payments:OnlinePaymentsEnabled", fallback: true, ct);
        }

        return await ServiceHelpers.GetBoolSettingAsync(unitOfWork, "Payments:OnlinePaymentsEnabled", fallback: false, ct);
    }

    public async Task<Result<InitiatePaymentResponseDto>> InitiateAsync(
        Guid userId,
        Guid orderId,
        Guid idempotencyKey,
        CancellationToken ct = default)
    {
        if (!await IsOnlinePaymentsEnabledAsync(ct))
            return Result.Failure<InitiatePaymentResponseDto>(OnlinePaymentsDisabledError);

        var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(orderId), ct);
        if (order is null)
            return Result.Failure<InitiatePaymentResponseDto>(Error.NotFound("payment.order_not_found", "Order not found."));

        var customer = await ServiceHelpers.ResolveCustomerProfileAsync(unitOfWork, userId, ct);
        if (customer is null || order.CustomerId != customer.Id)
            return Result.Failure<InitiatePaymentResponseDto>(Error.Forbidden("payment.forbidden", "You do not have access to pay for this order."));

        if (order.PaymentMethod == PaymentMethod.Cash)
            return Result.Failure<InitiatePaymentResponseDto>(Error.Validation("payment.cash_not_online", "Cash orders do not require online payment initiation."));

        if (order.Status != OrderStatus.PendingPayment)
            return Result.Failure<InitiatePaymentResponseDto>(Error.Conflict("payment.invalid_order_state", "Order is no longer awaiting payment."));

        if (idempotencyKey == Guid.Empty)
            return Result.Failure<InitiatePaymentResponseDto>(Error.Validation("payment.idempotency_required", "Idempotency-Key header is required."));

        var effectiveKey = idempotencyKey;
        var paymentRepo = unitOfWork.GetRepository<Domain.Models.Payments.Payment, Guid>();
        var existing = await paymentRepo.GetByIdWithSpecAsync(new PaymentByIdempotencyKeySpecification(order.Id, effectiveKey), ct);

        if (existing is not null && !string.IsNullOrWhiteSpace(existing.ProviderOrderId) && existing.Status == PaymentStatus.Pending)
        {
            var baseCallback = configuration["Payments:CallbackUrl"] ?? "https://nawly.local/api/v1/payments/webhook";
            var replayIntention = await paymentGateway.CreateIntentionAsync(
                new GatewayIntentionRequest(
                    existing.Id,
                    order.Id,
                    order.OrderNumber,
                    existing.Amount,
                    existing.Currency,
                    order.CustomerName,
                    order.CustomerPhone,
                    existing.Method,
                    baseCallback),
                ct);

            if (replayIntention.IsFailure)
                return Result.Failure<InitiatePaymentResponseDto>(replayIntention.Error);

            return Result.Success(new InitiatePaymentResponseDto(
                existing.Id,
                order.Id,
                existing.Provider,
                replayIntention.Value.RedirectUrl,
                replayIntention.Value.ClientSecret,
                replayIntention.Value.ExpiresAt));
        }

        var provider = order.PaymentMethod switch
        {
            PaymentMethod.Wallet => PaymentProvider.Paymob,
            PaymentMethod.Card => PaymentProvider.Paymob,
            _ => PaymentProvider.Fawry
        };

        var payment = new Domain.Models.Payments.Payment
        {
            OrderId = order.Id,
            Method = order.PaymentMethod,
            Provider = provider,
            Amount = order.Total,
            Currency = order.Currency,
            Status = PaymentStatus.Pending,
            IdempotencyKey = effectiveKey,
            InitiatedAt = clock.UtcNow
        };

        var callbackUrl = configuration["Payments:CallbackUrl"] ?? "https://nawly.local/api/v1/payments/webhook";
        var intentionResult = await paymentGateway.CreateIntentionAsync(
            new GatewayIntentionRequest(
                payment.Id,
                order.Id,
                order.OrderNumber,
                payment.Amount,
                payment.Currency,
                order.CustomerName,
                order.CustomerPhone,
                payment.Method,
                callbackUrl),
            ct);

        if (intentionResult.IsFailure)
        {
            payment.Status = PaymentStatus.Failed;
            payment.FailureCode = intentionResult.Error.Code;
            await paymentRepo.AddAsync(payment, ct);
            await unitOfWork.SaveChangesAsync(ct);
            return Result.Failure<InitiatePaymentResponseDto>(intentionResult.Error);
        }

        payment.ProviderOrderId = intentionResult.Value.ProviderOrderId;
        await paymentRepo.AddAsync(payment, ct);
        await unitOfWork.SaveChangesAsync(ct);

        return Result.Success(new InitiatePaymentResponseDto(
            payment.Id,
            order.Id,
            payment.Provider,
            intentionResult.Value.RedirectUrl,
            intentionResult.Value.ClientSecret,
            intentionResult.Value.ExpiresAt));
    }

    public async Task<Result<WebhookProcessResultDto>> ProcessWebhookAsync(
        PaymentProvider provider,
        string rawPayload,
        IReadOnlyDictionary<string, string> headers,
        CancellationToken ct = default)
    {
        if (!await IsOnlinePaymentsEnabledAsync(ct))
            return Result.Failure<WebhookProcessResultDto>(OnlinePaymentsDisabledError);

        if (!paymentGateway.VerifyWebhookSignature(rawPayload, headers))
            return Result.Failure<WebhookProcessResultDto>(Error.Unauthorized("payment.invalid_webhook_signature", "Webhook signature verification failed."));

        string externalEventId;
        string? providerOrderId = null;
        string? providerTransactionId = null;
        string? failureCode = null;
        string? payloadCurrency = null;
        decimal? payloadAmount = null;
        bool isSuccess = false;

        try
        {
            using var doc = JsonDocument.Parse(rawPayload);
            var root = doc.RootElement;

            externalEventId = TryGetString(root, "eventId")
                ?? TryGetString(root, "id")
                ?? secretCodeProtector.HashSecretCode(rawPayload, deterministic: true);

            providerOrderId = TryGetString(root, "providerOrderId")
                ?? TryGetString(root, "orderId");

            providerTransactionId = TryGetString(root, "providerTransactionId")
                ?? TryGetString(root, "transactionId");

            failureCode = TryGetString(root, "failureCode");
            payloadCurrency = TryGetString(root, "currency");

            if (!TryGetOptionalAmount(root, out payloadAmount))
                return Result.Failure<WebhookProcessResultDto>(Error.Validation("payment.invalid_webhook_payload", "Invalid webhook amount format."));

            if (root.TryGetProperty("success", out var successProp) && successProp.ValueKind is JsonValueKind.True or JsonValueKind.False)
            {
                isSuccess = successProp.GetBoolean();
            }
            else
            {
                var statusText = TryGetString(root, "status");
                isSuccess = string.Equals(statusText, "Captured", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(statusText, "Paid", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(statusText, "Succeeded", StringComparison.OrdinalIgnoreCase);
            }
        }
        catch (JsonException)
        {
            return Result.Failure<WebhookProcessResultDto>(Error.Validation("payment.invalid_webhook_payload", "Malformed JSON webhook payload."));
        }

        var signatureHeader = headers
            .FirstOrDefault(h => h.Key.Contains("signature", StringComparison.OrdinalIgnoreCase))
            .Value ?? string.Empty;

        var txOutcome = await unitOfWork.ExecuteInTransactionAsync(async txCt =>
        {
            var txNow = clock.UtcNow;
            var webhookRepo = unitOfWork.GetRepository<PaymentWebhookEvent, Guid>();
            var paymentRepo = unitOfWork.GetRepository<Domain.Models.Payments.Payment, Guid>();

            var existingEvent = await webhookRepo.GetByIdWithSpecAsync(
                new WebhookEventByExternalIdSpecification(provider, externalEventId),
                txCt);

            if (existingEvent is { ProcessedAt: not null })
            {
                var matched = string.IsNullOrWhiteSpace(providerOrderId)
                    ? null
                    : await paymentRepo.GetByIdWithSpecAsync(
                        new PaymentByProviderOrderIdSpecification(provider, providerOrderId),
                        txCt);

                return Result.Success(new WebhookTxOutcome(
                    new WebhookProcessResultDto(
                        Accepted: true,
                        AlreadyProcessed: true,
                        EventId: externalEventId,
                        OrderId: matched?.OrderId,
                        ResultingStatus: matched?.Status),
                    ConfirmedOrder: null,
                    CancelledOrderAlertId: null,
                    CancelledOrderAlertMessage: null,
                    CommittedFailureError: null));
            }

            var webhookEvent = existingEvent ?? new PaymentWebhookEvent
            {
                Provider = provider,
                ExternalEventId = externalEventId,
                PayloadHash = secretCodeProtector.HashSecretCode(rawPayload, deterministic: true),
                Signature = signatureHeader,
                ReceivedAt = txNow
            };

            Domain.Models.Payments.Payment? payment = null;
            if (!string.IsNullOrWhiteSpace(providerOrderId))
            {
                payment = await paymentRepo.GetByIdWithSpecAsync(
                    new PaymentByProviderOrderIdSpecification(provider, providerOrderId),
                    txCt);
            }

            Domain.Models.Ordering.Order? confirmedOrder = null;
            Guid? cancelledOrderAlertId = null;
            string? cancelledOrderAlertMessage = null;

            if (payment is not null)
            {
                // State guard: never downgrade or overwrite a captured/paid/refunded payment from late/duplicate webhooks.
                if (payment.Status is PaymentStatus.Captured or PaymentStatus.Paid or PaymentStatus.Refunded or PaymentStatus.PartiallyRefunded)
                {
                    webhookEvent.Result = "IgnoredStateTransition";
                    webhookEvent.ProcessedAt = txNow;
                    if (existingEvent is null)
                        await webhookRepo.AddAsync(webhookEvent, txCt);
                    else
                        webhookRepo.Update(webhookEvent);

                    await unitOfWork.SaveChangesAsync(txCt);

                    return Result.Success(new WebhookTxOutcome(
                        new WebhookProcessResultDto(
                            Accepted: true,
                            AlreadyProcessed: false,
                            EventId: externalEventId,
                            OrderId: payment.OrderId,
                            ResultingStatus: payment.Status),
                        ConfirmedOrder: null,
                        CancelledOrderAlertId: null,
                        CancelledOrderAlertMessage: null,
                        CommittedFailureError: null));
                }

                if (isSuccess)
                {
                    var amountMismatch = payloadAmount.HasValue &&
                        decimal.Round(payloadAmount.Value, 2, MidpointRounding.AwayFromZero) != payment.Amount;
                    var currencyMismatch = !string.IsNullOrWhiteSpace(payloadCurrency) &&
                        !string.Equals(payloadCurrency.Trim(), payment.Currency, StringComparison.OrdinalIgnoreCase);

                    if (amountMismatch || currencyMismatch)
                    {
                        var receivedAmountText = payloadAmount.HasValue
                            ? payloadAmount.Value.ToString("0.00", CultureInfo.InvariantCulture)
                            : "n/a";
                        var receivedCurrencyText = string.IsNullOrWhiteSpace(payloadCurrency)
                            ? "n/a"
                            : payloadCurrency.Trim();
                        var mismatchDetails = $"Expected {payment.Amount:0.00} {payment.Currency}, received {receivedAmountText} {receivedCurrencyText}.";
                        if (mismatchDetails.Length > 500)
                            mismatchDetails = mismatchDetails[..500];

                        webhookEvent.Result = "AmountOrCurrencyMismatch";
                        webhookEvent.Error = mismatchDetails;
                        webhookEvent.ProcessedAt = txNow;

                        if (existingEvent is null)
                            await webhookRepo.AddAsync(webhookEvent, txCt);
                        else
                            webhookRepo.Update(webhookEvent);

                        await unitOfWork.SaveChangesAsync(txCt);

                        return Result.Success(new WebhookTxOutcome(
                            Response: null,
                            ConfirmedOrder: null,
                            CancelledOrderAlertId: null,
                            CancelledOrderAlertMessage: null,
                            CommittedFailureError: Error.Validation(
                                "payment.webhook_amount_mismatch",
                                "Webhook payment amount or currency does not match the expected payment.")));
                    }

                    payment.ProviderTransactionId = providerTransactionId ?? payment.ProviderTransactionId;
                    payment.Status = PaymentStatus.Captured;
                    payment.CompletedAt = txNow;
                    payment.UpdatedAt = txNow;

                    var order = await orderRepository.GetByIdWithSpecAsync(
                        new OrderWithDetailsSpecification(payment.OrderId),
                        txCt);

                    if (order is { Status: OrderStatus.Cancelled or OrderStatus.Rejected })
                    {
                        // Never confirm/reopen a cancelled or rejected order; alert ops post-commit for manual refund.
                        webhookEvent.Result = "CapturedForCancelledOrder";
                        cancelledOrderAlertId = order.Id;
                        cancelledOrderAlertMessage =
                            $"Online payment {payment.Id} ({payment.Amount:0.00} {payment.Currency}) was captured for already {order.Status} order {order.OrderNumber}. Manual refund required.";
                    }
                    else if (order is { Status: OrderStatus.PendingPayment })
                    {
                        var confirmResult = order.ConfirmOnlinePayment(txNow);
                        if (confirmResult.IsSuccess)
                        {
                            orderRepository.Update(order);
                            confirmedOrder = order;
                        }

                        webhookEvent.Result = payment.Status.ToString();
                    }
                    else
                    {
                        webhookEvent.Result = payment.Status.ToString();
                    }
                }
                else
                {
                    payment.ProviderTransactionId = providerTransactionId ?? payment.ProviderTransactionId;
                    payment.Status = PaymentStatus.Failed;
                    payment.FailureCode = failureCode ?? "gateway_declined";
                    payment.UpdatedAt = txNow;
                    webhookEvent.Result = payment.Status.ToString();
                }

                paymentRepo.Update(payment);
            }
            else
            {
                webhookEvent.Result = "PaymentNotMatched";
            }

            webhookEvent.ProcessedAt = txNow;
            if (existingEvent is null)
                await webhookRepo.AddAsync(webhookEvent, txCt);
            else
                webhookRepo.Update(webhookEvent);

            await unitOfWork.SaveChangesAsync(txCt);

            return Result.Success(new WebhookTxOutcome(
                new WebhookProcessResultDto(
                    Accepted: true,
                    AlreadyProcessed: false,
                    EventId: externalEventId,
                    OrderId: payment?.OrderId,
                    ResultingStatus: payment?.Status),
                ConfirmedOrder: confirmedOrder,
                CancelledOrderAlertId: cancelledOrderAlertId,
                CancelledOrderAlertMessage: cancelledOrderAlertMessage,
                CommittedFailureError: null));
        }, ct);

        if (txOutcome.IsFailure)
            return Result.Failure<WebhookProcessResultDto>(txOutcome.Error);

        if (txOutcome.Value.CommittedFailureError is not null)
            return Result.Failure<WebhookProcessResultDto>(txOutcome.Value.CommittedFailureError);

        if (txOutcome.Value.CancelledOrderAlertId is Guid alertOrderId &&
            !string.IsNullOrWhiteSpace(txOutcome.Value.CancelledOrderAlertMessage))
        {
            await realtimeNotifier.NotifyDispatchAlertAsync(alertOrderId, txOutcome.Value.CancelledOrderAlertMessage, ct);
        }

        if (txOutcome.Value.ConfirmedOrder is { } confirmed)
        {
            await realtimeNotifier.NotifyNewOrderAsync(confirmed.StoreId, confirmed.ToSummaryDto(), ct);
            if (confirmed.DomainEvents.Count > 0)
            {
                var events = confirmed.DomainEvents.ToList();
                confirmed.ClearDomainEvents();
                await domainEventDispatcher.DispatchAsync(events, ct);
            }
        }

        return Result.Success(txOutcome.Value.Response!);
    }

    public async Task<Result<PaginationResponse<PaymentDto>>> SearchPaymentsAsync(PaymentQueryParams queryParams, CancellationToken ct = default)
    {
        var repo = unitOfWork.GetRepository<Domain.Models.Payments.Payment, Guid>();
        var items = await repo.GetAllWithSpecAsync(new PaymentsFilterSpecification(queryParams), ct);
        var total = await repo.GetCountAsync(new PaymentsCountSpecification(queryParams), ct);

        return Result.Success(new PaginationResponse<PaymentDto>(
            queryParams.PageIndex,
            queryParams.PageSize,
            total,
            items.Select(p => p.ToDto()).ToList()));
    }

    public async Task<Result<PaymentDto>> GetByOrderIdAsync(Guid orderId, CancellationToken ct = default)
    {
        var payment = await unitOfWork
            .GetRepository<Domain.Models.Payments.Payment, Guid>()
            .GetByIdWithSpecAsync(new PaymentByOrderIdSpecification(orderId), ct);

        return payment is null
            ? Result.Failure<PaymentDto>(Error.NotFound("payment.not_found", "Payment not found for this order."))
            : Result.Success(payment.ToDto());
    }

    public async Task<Result<RefundDto>> RequestRefundAsync(
        Guid adminUserId,
        Guid paymentId,
        RefundRequestDto request,
        CancellationToken ct = default)
    {
        if (!await IsOnlinePaymentsEnabledAsync(ct))
            return Result.Failure<RefundDto>(OnlinePaymentsDisabledError);

        var roundedAmount = decimal.Round(request.Amount, 2, MidpointRounding.AwayFromZero);
        if (roundedAmount <= 0m)
        {
            return Result.Failure<RefundDto>(Error.Validation(
                "payment.invalid_refund_amount",
                "Refund amount must be greater than zero."));
        }

        var normalizedReason = string.IsNullOrWhiteSpace(request.ReasonCode)
            ? "refund"
            : request.ReasonCode.Trim();

        Result<PendingRefundReservation> reservationResult;
        try
        {
            reservationResult = await unitOfWork.ExecuteInTransactionAsync(async txCt =>
            {
                var txNow = clock.UtcNow;
                var paymentRepo = unitOfWork.GetRepository<Domain.Models.Payments.Payment, Guid>();
                var refundRepo = unitOfWork.GetRepository<Refund, Guid>();

                var payment = await paymentRepo.GetByIdWithSpecAsync(
                    new PaymentWithRefundsSpecification(paymentId),
                    txCt);
                if (payment is null)
                    return Result.Failure<PendingRefundReservation>(Error.NotFound("payment.not_found", "Payment not found."));

                if (payment.Status is not (PaymentStatus.Captured or PaymentStatus.Paid or PaymentStatus.PartiallyRefunded))
                {
                    return Result.Failure<PendingRefundReservation>(Error.Conflict(
                        "payment.not_refundable",
                        "Only captured or paid payments can be refunded."));
                }

                if (string.IsNullOrWhiteSpace(payment.ProviderTransactionId))
                {
                    return Result.Failure<PendingRefundReservation>(Error.Unprocessable(
                        "payment.missing_provider_transaction",
                        "Provider transaction ID is missing."));
                }

                var reservedOrRefunded = payment.Refunds
                    .Where(r => !r.IsDeleted && r.Status is RefundStatus.Completed or RefundStatus.Pending)
                    .Sum(r => r.Amount);
                var availableToRefund = Math.Max(0m, payment.Amount - reservedOrRefunded);

                if (roundedAmount > availableToRefund)
                {
                    return Result.Failure<PendingRefundReservation>(Error.Validation(
                        "payment.invalid_refund_amount",
                        $"Refund amount must be between 0.01 and {availableToRefund:0.00} EGP."));
                }

                var pendingRefund = new Refund
                {
                    PaymentId = payment.Id,
                    Amount = roundedAmount,
                    ReasonCode = normalizedReason,
                    Status = RefundStatus.Pending,
                    RequestedBy = adminUserId,
                    RequestedAt = txNow,
                    CreatedAt = txNow
                };

                await refundRepo.AddAsync(pendingRefund, txCt);
                // Bump UpdatedAt on Payment so PostgreSQL xmin optimistic concurrency serializes concurrent refund reservations.
                payment.UpdatedAt = txNow;
                paymentRepo.Update(payment);
                await unitOfWork.SaveChangesAsync(txCt);

                return Result.Success(new PendingRefundReservation(
                    pendingRefund.Id,
                    payment.ProviderTransactionId));
            }, ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            return Result.Failure<RefundDto>(Error.Conflict(
                "payment.concurrent_refund_conflict",
                "Another refund is currently being processed for this payment. Please refresh and retry."));
        }

        if (reservationResult.IsFailure)
            return Result.Failure<RefundDto>(reservationResult.Error);

        var reservation = reservationResult.Value;

        var gatewayResult = await paymentGateway.RefundAsync(
            reservation.ProviderTransactionId,
            roundedAmount,
            normalizedReason,
            ct);

        var finalizeResult = await unitOfWork.ExecuteInTransactionAsync(async txCt =>
        {
            var txNow = clock.UtcNow;
            var paymentRepo = unitOfWork.GetRepository<Domain.Models.Payments.Payment, Guid>();
            var refundRepo = unitOfWork.GetRepository<Refund, Guid>();

            var payment = await paymentRepo.GetByIdWithSpecAsync(
                new PaymentWithRefundsSpecification(paymentId),
                txCt);
            var refund = payment?.Refunds.FirstOrDefault(r => r.Id == reservation.RefundId)
                ?? await refundRepo.GetByIdAsync(reservation.RefundId, txCt);

            if (payment is null || refund is null)
            {
                return Result.Failure<FinalizeRefundTxOutcome>(Error.NotFound(
                    "payment.not_found",
                    "Payment or refund record not found."));
            }

            if (gatewayResult.IsFailure)
            {
                refund.Status = RefundStatus.Failed;
                refund.UpdatedAt = txNow;
                refundRepo.Update(refund);
                await unitOfWork.SaveChangesAsync(txCt);

                return Result.Success(new FinalizeRefundTxOutcome(null, gatewayResult.Error));
            }

            // Capture remaining refundable BEFORE flipping refund.Status to Completed so TotalRefunded does not double count this refund.
            var remainingBeforeRefund = payment.RemainingRefundable;
            var isFullRefund = refund.Amount >= remainingBeforeRefund;

            refund.Status = gatewayResult.Value.Status;
            refund.ProviderRefundId = gatewayResult.Value.ProviderRefundId;
            refund.CompletedAt = gatewayResult.Value.Status == RefundStatus.Completed ? txNow : null;
            refund.UpdatedAt = txNow;
            refundRepo.Update(refund);

            if (refund.Status == RefundStatus.Completed)
            {
                payment.Status = isFullRefund ? PaymentStatus.Refunded : PaymentStatus.PartiallyRefunded;
                payment.UpdatedAt = txNow;
                paymentRepo.Update(payment);

                var ledgerRepo = unitOfWork.GetRepository<LedgerEntry, Guid>();
                var refundRefId = refund.Id.ToString("D");
                var refundEntries = new List<LedgerEntry>
                {
                    LedgerEntry.Create(
                        referenceType: "Refund",
                        referenceId: refundRefId,
                        entryCode: "platform_refund_outflow",
                        accountType: LedgerAccountType.Platform,
                        accountId: null,
                        kind: LedgerEntryKind.Refund,
                        direction: LedgerDirection.Debit,
                        amount: refund.Amount,
                        description: $"Refund processed for payment {payment.Id} ({refund.ReasonCode})",
                        createdAt: txNow,
                        orderId: payment.OrderId,
                        paymentId: payment.Id),
                    LedgerEntry.Create(
                        referenceType: "Refund",
                        referenceId: refundRefId,
                        entryCode: "customer_refund_credit",
                        accountType: LedgerAccountType.Customer,
                        accountId: payment.Order?.CustomerId,
                        kind: LedgerEntryKind.Refund,
                        direction: LedgerDirection.Credit,
                        amount: refund.Amount,
                        description: $"Customer refund credited for payment {payment.Id} ({refund.ReasonCode})",
                        createdAt: txNow,
                        orderId: payment.OrderId,
                        paymentId: payment.Id)
                };

                LedgerEntry.EnsureBalancedBatch(refundEntries, $"Refund:{refund.Id}");
                await ledgerRepo.AddRangeAsync(refundEntries, txCt);
            }

            if (adminUserId != Guid.Empty)
            {
                await ServiceHelpers.WriteAuditLogAsync(
                    unitOfWork,
                    clock,
                    currentUser,
                    adminUserId,
                    "RequestRefund",
                    nameof(Refund),
                    refund.Id.ToString(),
                    null,
                    $"{refund.Amount:0.00} EGP ({refund.ReasonCode})",
                    txCt);
            }

            await unitOfWork.SaveChangesAsync(txCt);
            return Result.Success(new FinalizeRefundTxOutcome(refund.ToDto(), null));
        }, ct);

        if (finalizeResult.IsFailure)
            return Result.Failure<RefundDto>(finalizeResult.Error);

        if (finalizeResult.Value.GatewayError is not null)
            return Result.Failure<RefundDto>(finalizeResult.Value.GatewayError);

        return Result.Success(finalizeResult.Value.Refund!);
    }

    private static string? TryGetString(JsonElement root, string propertyName)
    {
        if (!root.TryGetProperty(propertyName, out var prop))
            return null;

        return prop.ValueKind switch
        {
            JsonValueKind.String => prop.GetString(),
            JsonValueKind.Number => prop.GetRawText(),
            _ => null
        };
    }

    private static bool TryGetOptionalAmount(JsonElement root, out decimal? amount)
    {
        amount = null;
        if (!root.TryGetProperty("amount", out var prop) || prop.ValueKind == JsonValueKind.Null)
            return true;

        if (prop.ValueKind == JsonValueKind.Number)
        {
            if (prop.TryGetDecimal(out var numeric))
            {
                amount = numeric;
                return true;
            }

            return false;
        }

        if (prop.ValueKind == JsonValueKind.String)
        {
            var raw = prop.GetString();
            if (string.IsNullOrWhiteSpace(raw))
                return true;

            if (decimal.TryParse(raw.Trim(), NumberStyles.Number, CultureInfo.InvariantCulture, out var parsed))
            {
                amount = parsed;
                return true;
            }

            return false;
        }

        return false;
    }

    private sealed record WebhookTxOutcome(
        WebhookProcessResultDto? Response,
        Domain.Models.Ordering.Order? ConfirmedOrder,
        Guid? CancelledOrderAlertId,
        string? CancelledOrderAlertMessage,
        Error? CommittedFailureError);

    private sealed record PendingRefundReservation(
        Guid RefundId,
        string ProviderTransactionId);

    private sealed record FinalizeRefundTxOutcome(
        RefundDto? Refund,
        Error? GatewayError);
}
