using System.Security.Cryptography;
using System.Text;

namespace Nawly.Services.ServicesImplementation;

/// <summary>
/// Per-container immutable cryptographic helper holding the HMAC secret code pepper
/// and derived AES-256-GCM delivery PIN subkey, eliminating shared mutable static state across test/host instances.
/// </summary>
public sealed class SecretCodeProtector
{
    private const string HmacPrefix = "h1:";
    private const string AeadPinPrefix = "ag1:";
    private static readonly byte[] DeliveryPinHkdfInfo = Encoding.UTF8.GetBytes("nawly-delivery-pin-aead-v1");

    private readonly byte[] _pepperBytes;
    private readonly byte[] _deliveryPinAeadKey;

    public SecretCodeProtector(string pepper)
    {
        if (string.IsNullOrWhiteSpace(pepper) || Encoding.UTF8.GetByteCount(pepper) < 32)
        {
            throw new InvalidOperationException(
                "Secret code pepper must be configured and at least 32 UTF-8 bytes.");
        }

        _pepperBytes = Encoding.UTF8.GetBytes(pepper);
        _deliveryPinAeadKey = HKDF.DeriveKey(
            HashAlgorithmName.SHA256,
            _pepperBytes,
            outputLength: 32,
            info: DeliveryPinHkdfInfo);
    }

    /// <summary>
    /// Hashes short numeric codes (OTPs, 4-digit PINs) with a random per-challenge 16-byte salt + HMAC-SHA256,
    /// or hashes high-entropy tokens (refresh tokens, webhook payloads) deterministically via HMAC-SHA256 when deterministic=true.
    /// </summary>
    public string HashSecretCode(string rawCode, bool deterministic = false)
    {
        var normalized = rawCode.Trim();
        if (deterministic)
        {
            var mac = HMACSHA256.HashData(_pepperBytes, Encoding.UTF8.GetBytes(normalized));
            return Convert.ToHexStringLower(mac);
        }

        Span<byte> salt = stackalloc byte[16];
        RandomNumberGenerator.Fill(salt);
        var saltHex = Convert.ToHexStringLower(salt);
        var payload = Encoding.UTF8.GetBytes($"{saltHex}:{normalized}");
        var digest = HMACSHA256.HashData(_pepperBytes, payload);
        return $"{HmacPrefix}{saltHex}:{Convert.ToHexStringLower(digest)}";
    }

    public bool VerifySecretCode(string rawCode, string? hash)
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
            var computedHex = Convert.ToHexStringLower(HMACSHA256.HashData(_pepperBytes, payload));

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
    public string ProtectDeliveryPin(string rawPin, Guid orderId)
    {
        var normalized = rawPin.Trim();
        Span<byte> nonce = stackalloc byte[12];
        RandomNumberGenerator.Fill(nonce);

        var plaintext = Encoding.UTF8.GetBytes(normalized);
        var ciphertext = new byte[plaintext.Length];
        Span<byte> tag = stackalloc byte[16];
        var aad = Encoding.UTF8.GetBytes(orderId.ToString("N"));

        using var aesGcm = new AesGcm(_deliveryPinAeadKey, tagSizeInBytes: 16);
        aesGcm.Encrypt(nonce, plaintext, ciphertext, tag, aad);

        return $"{AeadPinPrefix}{Convert.ToHexStringLower(nonce)}:{Convert.ToHexStringLower(ciphertext)}:{Convert.ToHexStringLower(tag)}";
    }

    public string? UnprotectDeliveryPin(string? protectedPin, Guid orderId)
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

            var plaintext = new byte[ciphertext.Length];
            var aad = Encoding.UTF8.GetBytes(orderId.ToString("N"));

            using var aesGcm = new AesGcm(_deliveryPinAeadKey, tagSizeInBytes: 16);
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

    public bool VerifyProtectedDeliveryPin(string? candidatePin, Guid orderId, string? protectedPin)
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
}
