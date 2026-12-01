using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Nawly.Abstraction.IServices.Payment;
using Nawly.Shared.Common.Results;
using Nawly.Shared.EnumHelper.PaymentEnums;

namespace Nawly.Persistence.Adapters;

/// <summary>
/// Deterministic sandbox payment gateway for local development and non-production testing when live Paymob/Fawry credentials are absent.
/// Strictly prohibited in Production.
/// </summary>
public sealed class SandboxPaymentGateway : IPaymentGateway
{
    private readonly IConfiguration _configuration;

    public SandboxPaymentGateway(
        IConfiguration configuration,
        IHostEnvironment? hostEnvironment = null)
    {
        if (hostEnvironment is not null && !hostEnvironment.IsDevelopment() && !hostEnvironment.IsStaging())
        {
            throw new InvalidOperationException(
                "SandboxPaymentGateway cannot be registered or instantiated in Production.");
        }

        _configuration = configuration;
    }

    public Task<Result<GatewayIntentionResult>> CreateIntentionAsync(
        GatewayIntentionRequest request,
        CancellationToken ct = default)
    {
        var providerOrderId = $"sbx_ord_{request.PaymentId:N}";
        var baseRedirect = _configuration["Payments:SandboxCheckoutBaseUrl"]?.TrimEnd('/')
            ?? "https://sandbox.nawly.local/pay";

        var redirectUrl = $"{baseRedirect}/{providerOrderId}?order={Uri.EscapeDataString(request.OrderNumber)}&amount={request.Amount:0.00}";
        var clientSecret = $"sbx_sec_{Guid.NewGuid():N}";
        var expiresAt = DateTimeOffset.UtcNow.AddMinutes(30);

        return Task.FromResult(Result.Success(new GatewayIntentionResult(
            providerOrderId,
            redirectUrl,
            clientSecret,
            expiresAt)));
    }

    public bool VerifyWebhookSignature(string rawPayload, IReadOnlyDictionary<string, string> headers)
    {
        var configuredSecret = _configuration["Payments:WebhookSecret"];
        if (string.IsNullOrWhiteSpace(configuredSecret))
            return false;

        var headerEntry = headers.FirstOrDefault(h =>
            h.Key.Contains("signature", StringComparison.OrdinalIgnoreCase) ||
            h.Key.Equals("hmac", StringComparison.OrdinalIgnoreCase));

        if (string.IsNullOrWhiteSpace(headerEntry.Value))
            return false;

        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(configuredSecret));
        var computed = Convert.ToHexStringLower(hmac.ComputeHash(Encoding.UTF8.GetBytes(rawPayload)));
        var provided = headerEntry.Value.Trim().ToLowerInvariant();

        if (computed.Length != provided.Length)
            return false;

        return CryptographicOperations.FixedTimeEquals(
            Encoding.UTF8.GetBytes(computed),
            Encoding.UTF8.GetBytes(provided));
    }

    public Task<Result<GatewayTransactionStatus>> GetTransactionStatusAsync(
        string providerOrderId,
        CancellationToken ct = default)
        => Task.FromResult(Result.Success(new GatewayTransactionStatus(
            $"sbx_txn_{providerOrderId}",
            providerOrderId,
            PaymentStatus.Captured,
            0m)));

    public Task<Result<GatewayRefundResult>> RefundAsync(
        string providerTransactionId,
        decimal amount,
        string reason,
        CancellationToken ct = default)
        => Task.FromResult(Result.Success(new GatewayRefundResult(
            $"sbx_ref_{Guid.NewGuid():N}",
            RefundStatus.Completed)));
}
