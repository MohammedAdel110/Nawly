using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Attachment;

namespace Nawly.Abstraction.IServices.Storage;

public sealed record StoredFileReadResult(
    Stream Stream,
    string ContentType,
    string FileName);

public interface IFileStorage
{
    Task<Result<UploadedFileDto>> UploadAsync(
        Stream content,
        string fileName,
        string contentType,
        string folder,
        CancellationToken ct = default);

    Task<Result> DeleteAsync(string storageKey, CancellationToken ct = default);

    Task<Result<string>> GetSignedUrlAsync(string storageKey, TimeSpan validity, CancellationToken ct = default);

    Task<Result<StoredFileReadResult>> OpenPrivateReadAsync(
        string storageKey,
        long? expiresUnixSeconds,
        string? signature,
        bool bypassSignatureForAuthorizedStaff,
        CancellationToken ct = default);

    /// <summary>
    /// Purges unreferenced expired uploads strictly from anonymous pre-registration courier KYC storage.
    /// </summary>
    Task<int> PurgeOrphanedPrivateUploadsAsync(
        IReadOnlySet<string> referencedStorageKeys,
        DateTimeOffset olderThanUtc,
        CancellationToken ct = default);
}
