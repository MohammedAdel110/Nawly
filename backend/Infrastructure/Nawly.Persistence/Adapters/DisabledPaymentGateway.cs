using Nawly.Abstraction.IServices.Payment;
using Nawly.Shared.Common.Results;

namespace Nawly.Persistence.Adapters;

/// <summary>
/// Null-object / fail-closed payment gateway registered when online payments are disabled (Phase 1 Cash-on-Delivery launch).
/// Ensures no external or sandbox payment operations can execute.
/// </summary>
public sealed class DisabledPaymentGateway : IPaymentGateway
{
    private static readonly Error DisabledError = Error.ServiceUnavailable(
        "payment.online_disabled",
        "Online payments are disabled; only Cash on Delivery is supported.");

    public Task<Result<GatewayIntentionResult>> CreateIntentionAsync(
        GatewayIntentionRequest request,
        CancellationToken ct = default)
        => Task.FromResult(Result.Failure<GatewayIntentionResult>(DisabledError));

    public bool VerifyWebhookSignature(string rawPayload, IReadOnlyDictionary<string, string> headers)
        => false;

    public Task<Result<GatewayTransactionStatus>> GetTransactionStatusAsync(
        string providerOrderId,
        CancellationToken ct = default)
        => Task.FromResult(Result.Failure<GatewayTransactionStatus>(DisabledError));

    public Task<Result<GatewayRefundResult>> RefundAsync(
        string providerTransactionId,
        decimal amount,
        string reason,
        CancellationToken ct = default)
        => Task.FromResult(Result.Failure<GatewayRefundResult>(DisabledError));
}
