namespace Nawly.Shared.DTOs.Attachment;

public sealed record UploadedFileDto(
    string StorageKey,
    string FileName,
    string ContentType,
    long SizeBytes,
    string? PublicUrl = null);

/// <summary>
/// Server-side storage categories. Clients never supply folder names; endpoints map a
/// fixed purpose to one of these values.
/// </summary>
public static class MediaStorageFolders
{
    public const string Catalog = "catalog";
    public const string Deliveries = "deliveries";
    public const string Banners = "banners";
    public const string CourierPhotos = "courier-photos";
    public const string CourierKyc = "courier-kyc";
    public const string StoreKyc = "store-kyc";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        Catalog, Deliveries, Banners, CourierPhotos, CourierKyc, StoreKyc
    };

    public static readonly IReadOnlySet<string> Private = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        CourierKyc, StoreKyc
    };
}
