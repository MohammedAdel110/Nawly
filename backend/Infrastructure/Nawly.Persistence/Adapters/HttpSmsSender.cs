using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Nawly.Abstraction.IServices.Sms;
using Nawly.Shared.Common.Results;

namespace Nawly.Persistence.Adapters;

/// <summary>
/// Configurable production HTTP SMS adapter supporting standard Egyptian/MENA JSON SMS gateways
/// (CEQUENS, Unifonic, VictoryLink webhook bridge, or custom HTTP provider).
/// </summary>
public sealed class HttpSmsSender(
    IHttpClientFactory httpClientFactory,
    IConfiguration configuration,
    ILogger<HttpSmsSender> logger) : ISmsSender
{
    public static void ValidateConfiguration(IConfiguration configuration)
    {
        var endpoint = configuration["Sms:EndpointUrl"];
        if (string.IsNullOrWhiteSpace(endpoint) ||
            !Uri.TryCreate(endpoint, UriKind.Absolute, out var parsedUri) ||
            (parsedUri.Scheme != Uri.UriSchemeHttps && parsedUri.Scheme != Uri.UriSchemeHttp))
        {
            throw new InvalidOperationException(
                "Sms:EndpointUrl must be configured as a valid absolute HTTP/HTTPS URL in non-Development environments.");
        }

        var apiKey = configuration["Sms:ApiKey"];
        if (string.IsNullOrWhiteSpace(apiKey) || apiKey.Contains("CHANGE_ME", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException(
                "Sms:ApiKey must be explicitly configured in non-Development environments.");
        }
    }

    public async Task<Result> SendAsync(
        string phoneNumber,
        string templateId,
        IReadOnlyDictionary<string, string> parameters,
        string purpose,
        CancellationToken ct = default)
    {
        var endpoint = configuration["Sms:EndpointUrl"];
        if (string.IsNullOrWhiteSpace(endpoint))
        {
            logger.LogError("SMS gateway endpoint ('Sms:EndpointUrl') is not configured; cannot deliver '{Purpose}' SMS.", purpose);
            return Result.Failure(Error.Unprocessable("sms.provider_not_configured", "SMS delivery service is temporarily unavailable."));
        }

        var senderId = configuration["Sms:SenderId"] ?? "NAWLY";
        var apiKey = configuration["Sms:ApiKey"];
        var bodyText = BuildLocalizedMessage(templateId, parameters);

        try
        {
            using var client = httpClientFactory.CreateClient("NawlySms");
            client.Timeout = TimeSpan.FromSeconds(10);

            using var req = new HttpRequestMessage(HttpMethod.Post, endpoint)
            {
                Content = JsonContent.Create(new
                {
                    senderId,
                    recipient = phoneNumber,
                    templateId,
                    purpose,
                    message = bodyText
                })
            };

            if (!string.IsNullOrWhiteSpace(apiKey))
                req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);

            using var resp = await client.SendAsync(req, ct);
            if (!resp.IsSuccessStatusCode)
            {
                logger.LogWarning(
                    "SMS gateway returned HTTP {StatusCode} for template '{TemplateId}' ({Purpose}).",
                    (int)resp.StatusCode,
                    templateId,
                    purpose);
                return Result.Failure(Error.Unprocessable("sms.gateway_rejected", "Unable to dispatch verification SMS right now."));
            }

            return Result.Success();
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogError(ex, "SMS gateway transport error for '{TemplateId}' ({Purpose}).", templateId, purpose);
            return Result.Failure(Error.Unprocessable("sms.transport_failed", "Unable to reach SMS gateway. Please retry shortly."));
        }
    }

    public static string BuildLocalizedMessage(string templateId, IReadOnlyDictionary<string, string>? parameters)
    {
        if (parameters is not null)
        {
            if (TryGetNonEmptyParameter(parameters, "code", out var code))
                return $"كود التحقق الخاص بك في منصة نوى (NAWA) هو: {code}. صالح لمدة 5 دقائق. لا تشاركه مع أحد.";

            var hasTitle = TryGetNonEmptyParameter(parameters, "title", out var title);
            var hasBody = TryGetNonEmptyParameter(parameters, "body", out var body);

            if (hasTitle && hasBody)
                return $"{title}: {body}";

            if (hasBody)
                return body;

            if (hasTitle)
                return title;
        }

        return $"إشعار من نوى ({templateId})";
    }

    private static bool TryGetNonEmptyParameter(IReadOnlyDictionary<string, string> parameters, string key, out string value)
    {
        if (parameters.TryGetValue(key, out var raw) && !string.IsNullOrWhiteSpace(raw))
        {
            value = raw.Trim();
            return true;
        }

        foreach (var kvp in parameters)
        {
            if (string.Equals(kvp.Key, key, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(kvp.Value))
            {
                value = kvp.Value.Trim();
                return true;
            }
        }

        value = string.Empty;
        return false;
    }
}
