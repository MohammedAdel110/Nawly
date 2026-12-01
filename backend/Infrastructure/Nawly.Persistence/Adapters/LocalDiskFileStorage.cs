using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Nawly.Abstraction.IServices.Storage;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Attachment;

namespace Nawly.Persistence.Adapters;

/// <summary>
/// Hardened filesystem implementation of <see cref="IFileStorage"/> separating public catalog media
/// from private KYC folders stored outside wwwroot, encrypted at rest with AES-256-GCM, and protected via HMAC-signed URLs.
/// </summary>
public sealed class LocalDiskFileStorage : IFileStorage
{
    private const string DevFallbackSigningSecret = "Nawly-Dev-Storage-Signing-Key-Change-In-Production-2026!";
    private const string DevFallbackJwtSecret = "Nawly-Dev-JWT-Signing-Key-Change-In-Production-2026!";
    private const long DefaultMaxPrivateKycStorageBytes = 256L * 1024 * 1024;
    private const int DefaultMaxPrivateKycFileCount = 5000;
    private const int NonceSizeBytes = 12;
    private const int TagSizeBytes = 16;

    private static readonly byte[] EncryptedMagicHeader = "NWKYC01\0"u8.ToArray();
    private static readonly byte[] UrlHmacHkdfInfo = "nawly-media-url-hmac-v1"u8.ToArray();
    private static readonly byte[] KycAeadHkdfInfo = "nawly-kyc-at-rest-aead-v1"u8.ToArray();

    private static IReadOnlySet<string> AllowedFolders => MediaStorageFolders.All;
    private static IReadOnlySet<string> PrivateFolders => MediaStorageFolders.Private;

    private readonly IConfiguration _configuration;
    private readonly string _publicRootDirectory;
    private readonly string _privateRootDirectory;
    private readonly byte[] _urlSigningKey;
    private readonly byte[] _kycEncryptionKey;
    private readonly long _maxPrivateKycStorageBytes;
    private readonly int _maxPrivateKycFileCount;

    public LocalDiskFileStorage(
        IConfiguration configuration,
        IHostEnvironment? hostEnvironment = null)
    {
        _configuration = configuration;
        _publicRootDirectory = ResolvePublicRootDirectory(configuration);
        _privateRootDirectory = ResolvePrivateRootDirectory(configuration);

        var masterKey = ResolveAndValidateSigningKey(configuration, hostEnvironment);
        _urlSigningKey = HKDF.DeriveKey(HashAlgorithmName.SHA256, masterKey, outputLength: 32, info: UrlHmacHkdfInfo);
        _kycEncryptionKey = HKDF.DeriveKey(HashAlgorithmName.SHA256, masterKey, outputLength: 32, info: KycAeadHkdfInfo);

        _maxPrivateKycStorageBytes = long.TryParse(configuration["Storage:MaxPrivateKycBytes"], out var maxBytes) && maxBytes > 0
            ? maxBytes
            : DefaultMaxPrivateKycStorageBytes;
        _maxPrivateKycFileCount = int.TryParse(configuration["Storage:MaxPrivateKycFileCount"], out var maxFiles) && maxFiles > 0
            ? maxFiles
            : DefaultMaxPrivateKycFileCount;
    }

    public async Task<Result<UploadedFileDto>> UploadAsync(
        Stream content,
        string fileName,
        string contentType,
        string folder,
        CancellationToken ct = default)
    {
        var safeFolder = SanitizeSegment(folder, string.Empty);
        if (!AllowedFolders.Contains(safeFolder))
        {
            return Result.Failure<UploadedFileDto>(
                Error.Validation("storage.invalid_folder", "Server storage folder is not permitted."));
        }

        var ext = ResolveCanonicalExtension(contentType);
        if (ext is null)
        {
            return Result.Failure<UploadedFileDto>(
                Error.Validation("storage.unsupported_content_type", "Only JPEG, PNG, and WebP media files may be stored."));
        }

        var isPrivate = PrivateFolders.Contains(safeFolder);
        var baseRoot = isPrivate ? _privateRootDirectory : _publicRootDirectory;

        var uniqueName = $"{Guid.NewGuid():N}{ext}";
        var relativeKey = $"{safeFolder}/{uniqueName}";
        var targetDirectory = Path.Combine(baseRoot, safeFolder);
        Directory.CreateDirectory(targetDirectory);

        var fullPath = Path.Combine(targetDirectory, uniqueName);
        long logicalSizeBytes;

        if (isPrivate)
        {
            await using var plaintextBuffer = new MemoryStream();
            await content.CopyToAsync(plaintextBuffer, ct);
            logicalSizeBytes = plaintextBuffer.Length;

            if (!HasAvailablePrivateKycQuota(logicalSizeBytes))
            {
                return Result.Failure<UploadedFileDto>(
                    Error.TooManyRequests(
                        "storage.kyc_quota_exceeded",
                        "KYC upload storage quota has been reached. Please retry later."));
            }

            var encryptedEnvelope = EncryptKycPayload(plaintextBuffer.ToArray(), relativeKey);
            await File.WriteAllBytesAsync(fullPath, encryptedEnvelope, ct);
        }
        else
        {
            await using var fs = new FileStream(fullPath, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, useAsync: true);
            await content.CopyToAsync(fs, ct);
            logicalSizeBytes = fs.Length;
        }

        string url;
        if (isPrivate)
        {
            url = BuildSignedPrivateUrl(relativeKey, DateTimeOffset.UtcNow.AddMinutes(15));
        }
        else
        {
            var publicBaseUrl = _configuration["Storage:PublicBaseUrl"]?.TrimEnd('/');
            url = string.IsNullOrWhiteSpace(publicBaseUrl)
                ? $"/uploads/{relativeKey}"
                : $"{publicBaseUrl}/{relativeKey}";
        }

        return Result.Success(new UploadedFileDto(
            relativeKey,
            uniqueName,
            contentType,
            logicalSizeBytes,
            url));
    }

    public Task<Result> DeleteAsync(string storageKey, CancellationToken ct = default)
    {
        var (fullPath, _) = ResolveSafePath(storageKey);
        if (fullPath is null)
            return Task.FromResult(Result.Failure(Error.Validation("storage.invalid_key", "Invalid storage key.")));

        if (File.Exists(fullPath))
            File.Delete(fullPath);

        return Task.FromResult(Result.Success());
    }

    public Task<Result<string>> GetSignedUrlAsync(
        string storageKey,
        TimeSpan expiresIn,
        CancellationToken ct = default)
    {
        var (fullPath, isPrivate) = ResolveSafePath(storageKey);
        if (fullPath is null)
            return Task.FromResult(Result.Failure<string>(Error.Validation("storage.invalid_key", "Invalid storage key.")));

        var normalizedKey = NormalizeStorageKey(storageKey);
        if (isPrivate)
        {
            var clamped = expiresIn <= TimeSpan.Zero ? TimeSpan.FromMinutes(15) : expiresIn;
            return Task.FromResult(Result.Success(BuildSignedPrivateUrl(normalizedKey, DateTimeOffset.UtcNow.Add(clamped))));
        }

        var publicBaseUrl = _configuration["Storage:PublicBaseUrl"]?.TrimEnd('/');
        var url = string.IsNullOrWhiteSpace(publicBaseUrl)
            ? $"/uploads/{normalizedKey}"
            : $"{publicBaseUrl}/{normalizedKey}";

        return Task.FromResult(Result.Success(url));
    }

    public async Task<Result<StoredFileReadResult>> OpenPrivateReadAsync(
        string storageKey,
        long? expiresUnixSeconds,
        string? signature,
        bool bypassSignatureForAuthorizedStaff,
        CancellationToken ct = default)
    {
        var (fullPath, isPrivate) = ResolveSafePath(storageKey);
        if (fullPath is null)
            return Result.Failure<StoredFileReadResult>(Error.Validation("storage.invalid_key", "Invalid storage key."));

        var normalizedKey = NormalizeStorageKey(storageKey);

        if (!bypassSignatureForAuthorizedStaff)
        {
            if (!expiresUnixSeconds.HasValue || string.IsNullOrWhiteSpace(signature))
            {
                return Result.Failure<StoredFileReadResult>(
                    Error.Unauthorized("storage.signature_required", "Signed token or administrative authorization is required."));
            }

            var nowUnix = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            if (expiresUnixSeconds.Value < nowUnix)
            {
                return Result.Failure<StoredFileReadResult>(
                    Error.Unauthorized("storage.url_expired", "Signed media URL has expired."));
            }

            var expected = ComputeSignature(normalizedKey, expiresUnixSeconds.Value);
            var provided = signature.Trim().ToLowerInvariant();
            if (expected.Length != provided.Length ||
                !CryptographicOperations.FixedTimeEquals(
                    Encoding.UTF8.GetBytes(expected),
                    Encoding.UTF8.GetBytes(provided)))
            {
                return Result.Failure<StoredFileReadResult>(
                    Error.Forbidden("storage.invalid_signature", "Invalid media URL signature."));
            }
        }

        if (!File.Exists(fullPath))
        {
            return Result.Failure<StoredFileReadResult>(
                Error.NotFound("storage.file_not_found", "Requested media file was not found."));
        }

        var contentType = ResolveContentTypeFromExtension(Path.GetExtension(fullPath));

        if (isPrivate)
        {
            var rawBytes = await File.ReadAllBytesAsync(fullPath, ct);
            if (!TryDecryptKycPayload(rawBytes, normalizedKey, out var decryptedBytes))
            {
                return Result.Failure<StoredFileReadResult>(
                    Error.Forbidden("storage.integrity_check_failed", "Encrypted KYC document failed integrity verification."));
            }

            Stream decryptedStream = new MemoryStream(decryptedBytes, writable: false);
            return Result.Success(new StoredFileReadResult(decryptedStream, contentType, Path.GetFileName(fullPath)));
        }

        Stream stream = new FileStream(fullPath, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, useAsync: true);
        return Result.Success(new StoredFileReadResult(stream, contentType, Path.GetFileName(fullPath)));
    }

    public Task<int> PurgeOrphanedPrivateUploadsAsync(
        IReadOnlySet<string> referencedStorageKeys,
        DateTimeOffset olderThanUtc,
        CancellationToken ct = default)
    {
        if (!Directory.Exists(_privateRootDirectory))
            return Task.FromResult(0);

        // Scope orphan purging strictly to anonymous pre-registration courier KYC uploads
        // so non-courier private folders (e.g., store-kyc) are never removed by KYC cleanup sweeps.
        const string folder = MediaStorageFolders.CourierKyc;
        var folderPath = Path.Combine(_privateRootDirectory, folder);
        if (!Directory.Exists(folderPath))
            return Task.FromResult(0);

        var deletedCount = 0;
        var cutoffUtc = olderThanUtc.UtcDateTime;

        foreach (var filePath in Directory.EnumerateFiles(folderPath))
        {
            ct.ThrowIfCancellationRequested();
            try
            {
                var info = new FileInfo(filePath);
                if (!info.Exists || info.LastWriteTimeUtc >= cutoffUtc)
                    continue;

                var relativeKey = $"{folder}/{info.Name}";
                if (referencedStorageKeys.Contains(relativeKey))
                    continue;

                info.Delete();
                deletedCount++;
            }
            catch (IOException)
            {
                // Skip files concurrently open; next retention sweep will retry.
            }
        }

        return Task.FromResult(deletedCount);
    }

    private bool HasAvailablePrivateKycQuota(long incomingBytes)
    {
        if (!Directory.Exists(_privateRootDirectory))
            return incomingBytes <= _maxPrivateKycStorageBytes;

        long currentBytes = 0;
        var currentFiles = 0;

        foreach (var folder in PrivateFolders)
        {
            var folderPath = Path.Combine(_privateRootDirectory, folder);
            if (!Directory.Exists(folderPath))
                continue;

            foreach (var filePath in Directory.EnumerateFiles(folderPath))
            {
                var info = new FileInfo(filePath);
                if (!info.Exists)
                    continue;

                currentFiles++;
                currentBytes += info.Length;
                if (currentFiles >= _maxPrivateKycFileCount || currentBytes + incomingBytes > _maxPrivateKycStorageBytes)
                    return false;
            }
        }

        return currentFiles < _maxPrivateKycFileCount && currentBytes + incomingBytes <= _maxPrivateKycStorageBytes;
    }

    private byte[] EncryptKycPayload(byte[] plaintext, string relativeKey)
    {
        var envelope = new byte[EncryptedMagicHeader.Length + NonceSizeBytes + TagSizeBytes + plaintext.Length];
        EncryptedMagicHeader.CopyTo(envelope.AsSpan(0, EncryptedMagicHeader.Length));

        var nonceSpan = envelope.AsSpan(EncryptedMagicHeader.Length, NonceSizeBytes);
        var tagSpan = envelope.AsSpan(EncryptedMagicHeader.Length + NonceSizeBytes, TagSizeBytes);
        var cipherSpan = envelope.AsSpan(EncryptedMagicHeader.Length + NonceSizeBytes + TagSizeBytes, plaintext.Length);

        RandomNumberGenerator.Fill(nonceSpan);
        var aad = Encoding.UTF8.GetBytes(relativeKey.ToLowerInvariant());

        using var aesGcm = new AesGcm(_kycEncryptionKey, TagSizeBytes);
        aesGcm.Encrypt(nonceSpan, plaintext, cipherSpan, tagSpan, aad);

        return envelope;
    }

    private bool TryDecryptKycPayload(byte[] rawBytes, string normalizedKey, out byte[] plaintext)
    {
        var headerAndMetaLength = EncryptedMagicHeader.Length + NonceSizeBytes + TagSizeBytes;
        if (rawBytes.Length <= headerAndMetaLength ||
            !rawBytes.AsSpan(0, EncryptedMagicHeader.Length).SequenceEqual(EncryptedMagicHeader))
        {
            plaintext = [];
            return false;
        }

        var nonceSpan = rawBytes.AsSpan(EncryptedMagicHeader.Length, NonceSizeBytes);
        var tagSpan = rawBytes.AsSpan(EncryptedMagicHeader.Length + NonceSizeBytes, TagSizeBytes);
        var cipherSpan = rawBytes.AsSpan(headerAndMetaLength);

        plaintext = new byte[cipherSpan.Length];
        var aad = Encoding.UTF8.GetBytes(normalizedKey.ToLowerInvariant());

        try
        {
            using var aesGcm = new AesGcm(_kycEncryptionKey, TagSizeBytes);
            aesGcm.Decrypt(nonceSpan, cipherSpan, tagSpan, plaintext, aad);
            return true;
        }
        catch (CryptographicException)
        {
            plaintext = [];
            return false;
        }
    }

    private string BuildSignedPrivateUrl(string normalizedKey, DateTimeOffset expiresAtUtc)
    {
        var exp = expiresAtUtc.ToUnixTimeSeconds();
        var sig = ComputeSignature(normalizedKey, exp);
        return $"/api/v1/media/private/{normalizedKey}?exp={exp}&sig={sig}";
    }

    private string ComputeSignature(string normalizedKey, long expUnixSeconds)
    {
        var payload = Encoding.UTF8.GetBytes($"{normalizedKey}|{expUnixSeconds}");
        var mac = HMACSHA256.HashData(_urlSigningKey, payload);
        return Convert.ToHexStringLower(mac);
    }

    private (string? FullPath, bool IsPrivate) ResolveSafePath(string storageKey)
    {
        if (string.IsNullOrWhiteSpace(storageKey))
            return (null, false);

        var normalized = NormalizeStorageKey(storageKey);
        var firstSlash = normalized.IndexOf('/');
        var folder = firstSlash > 0 ? normalized[..firstSlash] : string.Empty;
        if (!AllowedFolders.Contains(folder))
            return (null, false);

        var isPrivate = PrivateFolders.Contains(folder);
        var baseRoot = Path.GetFullPath(isPrivate ? _privateRootDirectory : _publicRootDirectory);
        var rootWithSep = baseRoot.EndsWith(Path.DirectorySeparatorChar)
            ? baseRoot
            : baseRoot + Path.DirectorySeparatorChar;

        var combined = Path.GetFullPath(Path.Combine(baseRoot, normalized));
        return combined.StartsWith(rootWithSep, StringComparison.OrdinalIgnoreCase)
            ? (combined, isPrivate)
            : (null, isPrivate);
    }

    public static string NormalizeStorageKey(string storageKey)
    {
        var trimmed = storageKey.Trim();
        var queryIdx = trimmed.IndexOf('?');
        if (queryIdx >= 0)
            trimmed = trimmed[..queryIdx];

        var normalized = trimmed.Replace('\\', '/').TrimStart('/');
        if (normalized.StartsWith("api/v1/media/private/", StringComparison.OrdinalIgnoreCase))
            normalized = normalized["api/v1/media/private/".Length..];
        else if (normalized.StartsWith("uploads/", StringComparison.OrdinalIgnoreCase))
            normalized = normalized["uploads/".Length..];

        return normalized;
    }

    private static string? ResolveCanonicalExtension(string contentType)
    {
        if (contentType.Equals("image/jpeg", StringComparison.OrdinalIgnoreCase))
            return ".jpg";
        if (contentType.Equals("image/png", StringComparison.OrdinalIgnoreCase))
            return ".png";
        if (contentType.Equals("image/webp", StringComparison.OrdinalIgnoreCase))
            return ".webp";
        return null;
    }

    private static string ResolveContentTypeFromExtension(string ext)
        => ext.ToLowerInvariant() switch
        {
            ".jpg" or ".jpeg" => "image/jpeg",
            ".png" => "image/png",
            ".webp" => "image/webp",
            _ => "application/octet-stream"
        };

    private static string ResolvePublicRootDirectory(IConfiguration configuration)
    {
        var configured = configuration["Storage:LocalRootPath"];
        if (!string.IsNullOrWhiteSpace(configured))
            return Path.GetFullPath(configured);

        return Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), "wwwroot", "uploads"));
    }

    private static string ResolvePrivateRootDirectory(IConfiguration configuration)
    {
        var configured = configuration["Storage:PrivateRootPath"];
        if (!string.IsNullOrWhiteSpace(configured))
            return Path.GetFullPath(configured);

        return Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), "App_Data", "private-uploads"));
    }

    public static byte[] ResolveAndValidateSigningKey(IConfiguration configuration, IHostEnvironment? hostEnvironment)
    {
        var secret = configuration["Storage:SigningSecret"];
        var isDev = hostEnvironment?.IsDevelopment() == true;

        if (isDev)
        {
            var effectiveDevSecret = string.IsNullOrWhiteSpace(secret) || Encoding.UTF8.GetByteCount(secret) < 32
                ? DevFallbackSigningSecret
                : secret;
            return Encoding.UTF8.GetBytes(effectiveDevSecret);
        }

        if (string.IsNullOrWhiteSpace(secret) ||
            Encoding.UTF8.GetByteCount(secret) < 32 ||
            string.Equals(secret, DevFallbackSigningSecret, StringComparison.Ordinal) ||
            string.Equals(secret, DevFallbackJwtSecret, StringComparison.Ordinal) ||
            secret.Contains("CHANGE_ME", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException(
                "Storage:SigningSecret must be explicitly configured with a unique secret of at least 32 bytes in non-Development environments.");
        }

        return Encoding.UTF8.GetBytes(secret);
    }

    private static string SanitizeSegment(string value, string fallback)
    {
        if (string.IsNullOrWhiteSpace(value))
            return fallback;

        var cleaned = new string(value.Trim().ToLowerInvariant()
            .Where(c => char.IsLetterOrDigit(c) || c is '-' or '_')
            .ToArray());

        return string.IsNullOrWhiteSpace(cleaned) ? fallback : cleaned;
    }
}
