using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Nawly.Abstraction.IServices.Sms;
using Nawly.Shared.Common.Results;

namespace Nawly.Persistence.Adapters;

/// <summary>
/// Development-only SMS sender that logs dispatched templates in Development.
/// Strictly prohibited in non-Development environments.
/// </summary>
public sealed class NullSmsSender : ISmsSender
{
    private readonly ILogger<NullSmsSender> _logger;

    public NullSmsSender(
        ILogger<NullSmsSender> logger,
        IHostEnvironment hostEnvironment)
    {
        if (!hostEnvironment.IsDevelopment())
        {
            throw new InvalidOperationException(
                "NullSmsSender cannot be registered or instantiated in non-Development environments.");
        }

        _logger = logger;
    }

    public Task<Result> SendAsync(
        string phoneNumber,
        string templateId,
        IReadOnlyDictionary<string, string> parameters,
        string purpose,
        CancellationToken ct = default)
    {
        if (_logger.IsEnabled(LogLevel.Information))
        {
            if (parameters.TryGetValue("code", out var otpCode) && !string.IsNullOrWhiteSpace(otpCode))
            {
                _logger.LogInformation(
                    "[Dev Fake SMS] Sent template '{TemplateKey}' ({Purpose}) to {PhoneNumber} | OTP Code: {OtpCode}",
                    templateId,
                    purpose,
                    phoneNumber,
                    otpCode);
            }
            else
            {
                var keys = parameters.Count == 0 ? "<none>" : string.Join(", ", parameters.Keys);
                _logger.LogInformation(
                    "[NullSmsSender] Purpose={Purpose}, Template={Template}, Phone={Phone}, ParamKeys=[{Keys}]",
                    purpose,
                    templateId,
                    phoneNumber,
                    keys);
            }
        }

        return Task.FromResult(Result.Success());
    }
}
