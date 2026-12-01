using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Domain.Contracts.SpecificationPattern.BaseSpec;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Models.Identity;
using Nawly.Domain.Models.Platform;
using Nawly.Services.Specifications.AdminSpec;
using Nawly.Services.Specifications.OrderSpec;

namespace Nawly.Services.ServicesImplementation;

internal static class ServiceHelpers
{
    private static readonly PasswordHasher<AppUser> PasswordHasher = new();
    private static readonly Lazy<AppUser> DummyPasswordUser = new(() =>
    {
        var user = new AppUser { Id = Guid.Empty, UserName = "dummy-timing-guard" };
        user.PasswordHash = PasswordHasher.HashPassword(user, "Nawly-Timing-Equalizer-Dummy-Password-2026!");
        return user;
    });
    private const string HmacPrefix = "h1:";
    private const string AeadPinPrefix = "ag1:";
    private static readonly byte[] DeliveryPinHkdfInfo = Encoding.UTF8.GetBytes("nawly-delivery-pin-aead-v1");

    private static byte[]? _secretCodePepper;

    internal static void ConfigureCodePepper(string pepper)
    {
        if (string.IsNullOrWhiteSpace(pepper) || Encoding.UTF8.GetByteCount(pepper) < 32)
        {
            throw new InvalidOperationException(
                "Secret code pepper must be configured and at least 32 UTF-8 bytes.");
        }

        _secretCodePepper = Encoding.UTF8.GetBytes(pepper);
    }

    private static byte[] GetSecretCodePepper()
        => _secretCodePepper ?? throw new InvalidOperationException(
            "Secret code pepper has not been initialized. Ensure AddApplicationServices startup configuration has executed.");

    public static async Task<CustomerProfile> ResolveOrCreateCustomerProfileAsync(
        IUnitOfWork unitOfWork,
        Guid userId,
        CancellationToken ct)
    {
        var repo = unitOfWork.GetRepository<CustomerProfile, Guid>();
        var existing = await repo.GetByIdWithSpecAsync(new CustomerProfileByUserIdSpecification(userId), ct);
        if (existing is not null)
            return existing;

        var profile = new CustomerProfile { UserId = userId };
        await repo.AddAsync(profile, ct);
        await unitOfWork.SaveChangesAsync(ct);
        return profile;
    }

    public static async Task<CustomerProfile?> ResolveCustomerProfileAsync(
        IUnitOfWork unitOfWork,
        Guid userId,
        CancellationToken ct)
    {
        var repo = unitOfWork.GetRepository<CustomerProfile, Guid>();
        return await repo.GetByIdWithSpecAsync(new CustomerProfileByUserIdSpecification(userId), ct);
    }

    public static string HashPassword(AppUser user, string password)
        => PasswordHasher.HashPassword(user, password);

    public static bool VerifyPassword(AppUser user, string password)
    {
        if (string.IsNullOrWhiteSpace(user.PasswordHash) || string.IsNullOrEmpty(password))
            return false;

        var result = PasswordHasher.VerifyHashedPassword(user, user.PasswordHash, password);
        return result is PasswordVerificationResult.Success or PasswordVerificationResult.SuccessRehashNeeded;
    }

    public static void EqualizePasswordVerificationTiming(string password)
    {
        var dummy = DummyPasswordUser.Value;
        _ = PasswordHasher.VerifyHashedPassword(dummy, dummy.PasswordHash!, password ?? string.Empty);
    }

    /// <summary>
    /// Hashes short numeric codes (OTPs, 4-digit PINs) with a random per-challenge 16-byte salt + HMAC-SHA256,
    /// or hashes high-entropy tokens (refresh tokens, webhook payloads) deterministically via HMAC-SHA256 when deterministic=true.
    /// </summary>
    public static string HashSecretCode(string rawCode, bool deterministic = false)
    {
        var pepper = GetSecretCodePepper();
        var normalized = rawCode.Trim();
        if (deterministic)
        {
            var mac = HMACSHA256.HashData(pepper, Encoding.UTF8.GetBytes(normalized));
            return Convert.ToHexStringLower(mac);
        }

        Span<byte> salt = stackalloc byte[16];
        RandomNumberGenerator.Fill(salt);
        var saltHex = Convert.ToHexStringLower(salt);
        var payload = Encoding.UTF8.GetBytes($"{saltHex}:{normalized}");
        var digest = HMACSHA256.HashData(pepper, payload);
        return $"{HmacPrefix}{saltHex}:{Convert.ToHexStringLower(digest)}";
    }

    public static bool VerifySecretCode(string rawCode, string? hash)
    {
        if (string.IsNullOrWhiteSpace(rawCode) || string.IsNullOrWhiteSpace(hash))
            return false;

        var normalized = rawCode.Trim();

        if (hash.StartsWith(HmacPrefix, StringComparison.Ordinal))
        {
            var rest = hash.AsSpan(HmacPrefix.Length);
            var colonIdx = rest.IndexOf(':');
            if (colonIdx <= 0)
                return false;

            var saltHex = rest[..colonIdx].ToString();
            var storedHex = rest[(colonIdx + 1)..].ToString();
            var payload = Encoding.UTF8.GetBytes($"{saltHex}:{normalized}");
            var computedHex = Convert.ToHexStringLower(HMACSHA256.HashData(GetSecretCodePepper(), payload));

            return storedHex.Length == computedHex.Length &&
                   CryptographicOperations.FixedTimeEquals(
                       Encoding.UTF8.GetBytes(computedHex),
                       Encoding.UTF8.GetBytes(storedHex));
        }

        // Deterministic HMAC check + legacy unsalted SHA256 fallback
        var detHex = HashSecretCode(normalized, deterministic: true);
        if (hash.Length == detHex.Length &&
            CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(detHex), Encoding.UTF8.GetBytes(hash)))
        {
            return true;
        }

        var legacyHex = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(normalized)));
        return hash.Length == legacyHex.Length &&
               CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(legacyHex), Encoding.UTF8.GetBytes(hash));
    }

    /// <summary>
    /// Encrypts a 4-digit delivery confirmation PIN with AES-256-GCM using an HKDF-SHA256 subkey derived from
    /// the server secret pepper and binds <paramref name="orderId"/> as Associated Authenticated Data (AAD),
    /// allowing customer-only display during <c>PickedUp</c> without storing plaintext or a redundant hash in PostgreSQL.
    /// </summary>
    public static string ProtectDeliveryPin(string rawPin, Guid orderId)
    {
        var normalized = rawPin.Trim();
        var key = DeriveDeliveryPinAeadKey();
        Span<byte> nonce = stackalloc byte[12];
        RandomNumberGenerator.Fill(nonce);

        var plaintext = Encoding.UTF8.GetBytes(normalized);
        var ciphertext = new byte[plaintext.Length];
        Span<byte> tag = stackalloc byte[16];
        var aad = Encoding.UTF8.GetBytes(orderId.ToString("N"));

        using var aesGcm = new AesGcm(key, tagSizeInBytes: 16);
        aesGcm.Encrypt(nonce, plaintext, ciphertext, tag, aad);

        return $"{AeadPinPrefix}{Convert.ToHexStringLower(nonce)}:{Convert.ToHexStringLower(ciphertext)}:{Convert.ToHexStringLower(tag)}";
    }

    public static string? UnprotectDeliveryPin(string? protectedPin, Guid orderId)
    {
        if (string.IsNullOrWhiteSpace(protectedPin) || !protectedPin.StartsWith(AeadPinPrefix, StringComparison.Ordinal))
            return null;

        var parts = protectedPin[AeadPinPrefix.Length..].Split(':');
        if (parts.Length != 3)
            return null;

        try
        {
            var nonce = Convert.FromHexString(parts[0]);
            var ciphertext = Convert.FromHexString(parts[1]);
            var tag = Convert.FromHexString(parts[2]);
            if (nonce.Length != 12 || tag.Length != 16 || ciphertext.Length == 0)
                return null;

            var key = DeriveDeliveryPinAeadKey();
            var plaintext = new byte[ciphertext.Length];
            var aad = Encoding.UTF8.GetBytes(orderId.ToString("N"));

            using var aesGcm = new AesGcm(key, tagSizeInBytes: 16);
            aesGcm.Decrypt(nonce, ciphertext, tag, plaintext, aad);
            return Encoding.UTF8.GetString(plaintext);
        }
        catch (CryptographicException)
        {
            return null;
        }
        catch (FormatException)
        {
            return null;
        }
    }

    public static bool VerifyProtectedDeliveryPin(string? candidatePin, Guid orderId, string? protectedPin)
    {
        if (string.IsNullOrWhiteSpace(candidatePin) || string.IsNullOrWhiteSpace(protectedPin))
            return false;

        var expected = UnprotectDeliveryPin(protectedPin, orderId);
        if (string.IsNullOrEmpty(expected))
            return false;

        var candidateBytes = Encoding.UTF8.GetBytes(candidatePin.Trim());
        var expectedBytes = Encoding.UTF8.GetBytes(expected);

        return candidateBytes.Length == expectedBytes.Length &&
               CryptographicOperations.FixedTimeEquals(candidateBytes, expectedBytes);
    }

    private static byte[] DeriveDeliveryPinAeadKey()
        => HKDF.DeriveKey(HashAlgorithmName.SHA256, GetSecretCodePepper(), outputLength: 32, info: DeliveryPinHkdfInfo);

    public static string GenerateSlug(string source)
    {
        var sb = new StringBuilder(source.Length);
        var prevHyphen = false;

        foreach (var ch in source.Trim().ToLowerInvariant())
        {
            if (char.IsAsciiLetterOrDigit(ch))
            {
                sb.Append(ch);
                prevHyphen = false;
            }
            else if (!prevHyphen && sb.Length > 0)
            {
                sb.Append('-');
                prevHyphen = true;
            }
        }

        var clean = sb.ToString().Trim('-');
        if (string.IsNullOrWhiteSpace(clean))
            clean = "store";

        var suffix = Guid.NewGuid().ToString("N")[..6];
        return $"{clean}-{suffix}";
    }

    public static async Task<decimal> GetDecimalSettingAsync(
        IUnitOfWork unitOfWork,
        string key,
        decimal fallback,
        CancellationToken ct)
    {
        var setting = await unitOfWork
            .GetRepository<SystemSetting, Guid>()
            .GetByIdWithSpecAsync(new SystemSettingsSpecification(key), ct);

        return setting is not null && decimal.TryParse(setting.Value, out var parsed)
            ? parsed
            : fallback;
    }

    public static async Task<int> GetIntSettingAsync(
        IUnitOfWork unitOfWork,
        string key,
        int fallback,
        CancellationToken ct)
    {
        var setting = await unitOfWork
            .GetRepository<SystemSetting, Guid>()
            .GetByIdWithSpecAsync(new SystemSettingsSpecification(key), ct);

        return setting is not null && int.TryParse(setting.Value, out var parsed) && parsed > 0
            ? parsed
            : fallback;
    }

    public static async Task<bool> GetBoolSettingAsync(
        IUnitOfWork unitOfWork,
        string key,
        bool fallback,
        CancellationToken ct)
    {
        var setting = await unitOfWork
            .GetRepository<SystemSetting, Guid>()
            .GetByIdWithSpecAsync(new SystemSettingsSpecification(key), ct);

        return setting is not null && bool.TryParse(setting.Value, out var parsed)
            ? parsed
            : fallback;
    }

    public static async Task WriteAuditLogAsync(
        IUnitOfWork unitOfWork,
        IClock clock,
        ICurrentUser? currentUser,
        Guid actorUserId,
        string action,
        string entityType,
        string entityId,
        string? oldVal,
        string? newVal,
        CancellationToken ct)
    {
        var resolvedRole = currentUser?.Roles is { Count: > 0 } roles
            ? string.Join(",", roles)
            : "Admin";

        if (resolvedRole.Length > 60)
            resolvedRole = resolvedRole[..60];

        await unitOfWork.GetRepository<AuditLog, Guid>().AddAsync(new AuditLog
        {
            UserId = actorUserId,
            Role = resolvedRole,
            Action = action,
            EntityType = entityType,
            EntityId = entityId,
            OldValuesJson = NormalizeJsonColumn(oldVal),
            NewValuesJson = NormalizeJsonColumn(newVal),
            IpAddress = currentUser?.IpAddress,
            UserAgent = currentUser?.UserAgent,
            CorrelationId = currentUser?.CorrelationId,
            At = clock.UtcNow,
            CreatedAt = clock.UtcNow
        }, ct);
    }

    public static string? NormalizeJsonColumn(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
            return null;

        var trimmed = raw.Trim();
        if (trimmed.StartsWith('{') || trimmed.StartsWith('['))
        {
            try
            {
                using var _ = JsonDocument.Parse(trimmed);
                return trimmed;
            }
            catch (JsonException)
            {
                // Fall through and wrap as string value object
            }
        }

        return JsonSerializer.Serialize(new { value = raw });
    }
}

internal sealed class UserByPhoneSpecification(string e164Phone)
    : BaseSpecifications<AppUser, Guid>(u => u.PhoneNumber == e164Phone);
