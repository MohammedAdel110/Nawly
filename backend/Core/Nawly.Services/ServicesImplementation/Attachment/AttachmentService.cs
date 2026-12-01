using Nawly.Abstraction.IServices.Attachment;
using Nawly.Abstraction.IServices.Storage;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Attachment;
using SkiaSharp;

namespace Nawly.Services.ServicesImplementation.Attachment;

public sealed class AttachmentService(IFileStorage fileStorage) : IAttachmentService
{
    public const long MaxImageBytes = 5 * 1024 * 1024;
    public const int MaxImageDimensionPx = 4096;
    public const long MaxImagePixels = 16_000_000;

    private static readonly HashSet<string> AllowedImageContentTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "image/jpeg",
        "image/png",
        "image/webp"
    };

    private static IReadOnlySet<string> AllowedServerFolders => MediaStorageFolders.All;

    public async Task<Result<UploadedFileDto>> UploadImageAsync(
        Stream content,
        string fileName,
        string contentType,
        long sizeBytes,
        string folder,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(fileName))
            return Result.Failure<UploadedFileDto>(Error.Validation("attachment.invalid_name", "File name is required."));

        if (sizeBytes <= 0 || sizeBytes > MaxImageBytes)
            return Result.Failure<UploadedFileDto>(Error.Validation("attachment.invalid_size", "Image size must be between 1 byte and 5 MB."));

        var normalizedContentType = contentType?.Trim() ?? string.Empty;
        if (!AllowedImageContentTypes.Contains(normalizedContentType))
            return Result.Failure<UploadedFileDto>(Error.Validation("attachment.unsupported_type", "Only JPEG, PNG, and WebP images are supported."));

        var serverFolder = string.IsNullOrWhiteSpace(folder) ? string.Empty : folder.Trim().ToLowerInvariant();
        if (!AllowedServerFolders.Contains(serverFolder))
        {
            return Result.Failure<UploadedFileDto>(
                Error.Validation("attachment.invalid_category", "Upload destination category is not permitted."));
        }

        await using var inputBuffer = new MemoryStream();
        await content.CopyToAsync(inputBuffer, ct);
        if (inputBuffer.Length <= 0 || inputBuffer.Length > MaxImageBytes)
        {
            return Result.Failure<UploadedFileDto>(
                Error.Validation("attachment.invalid_size", "Image size must be between 1 byte and 5 MB."));
        }

        var header = new byte[Math.Min(12, (int)inputBuffer.Length)];
        inputBuffer.Position = 0;
        var totalRead = await inputBuffer.ReadAsync(header.AsMemory(0, header.Length), ct);
        inputBuffer.Position = 0;

        if (!HasValidImageSignature(normalizedContentType, header, totalRead))
        {
            return Result.Failure<UploadedFileDto>(Error.Validation(
                "attachment.invalid_signature",
                "File content does not match the declared image format."));
        }

        await using var sanitizedOutput = new MemoryStream();
        string canonicalContentType;
        string safeExt;

        using (var codec = SKCodec.Create(inputBuffer))
        {
            if (codec is null)
            {
                return Result.Failure<UploadedFileDto>(Error.Validation(
                    "attachment.invalid_image",
                    "Uploaded file could not be decoded as a valid image."));
            }

            var info = codec.Info;
            if (info.Width <= 0 ||
                info.Height <= 0 ||
                info.Width > MaxImageDimensionPx ||
                info.Height > MaxImageDimensionPx ||
                (long)info.Width * info.Height > MaxImagePixels)
            {
                return Result.Failure<UploadedFileDto>(Error.Validation(
                    "attachment.dimensions_exceeded",
                    $"Image dimensions must not exceed {MaxImageDimensionPx}x{MaxImageDimensionPx} pixels."));
            }

            var expectedFormat = normalizedContentType.ToLowerInvariant() switch
            {
                "image/png" => SKEncodedImageFormat.Png,
                "image/webp" => SKEncodedImageFormat.Webp,
                _ => SKEncodedImageFormat.Jpeg
            };

            if (codec.EncodedFormat != expectedFormat)
            {
                return Result.Failure<UploadedFileDto>(Error.Validation(
                    "attachment.invalid_signature",
                    "Encoded image format does not match the declared Content-Type."));
            }

            var encodedOrigin = codec.EncodedOrigin;

            // Decode pixels, bake any EXIF orientation into the pixel grid, and re-encode via SkiaSharp
            // so EXIF/IPTC/XMP metadata and any trailing polyglot bytes are stripped safely.
            using var rawBitmap = SKBitmap.Decode(codec);
            if (rawBitmap is null || rawBitmap.Width <= 0 || rawBitmap.Height <= 0)
            {
                return Result.Failure<UploadedFileDto>(Error.Validation(
                    "attachment.invalid_image",
                    "Uploaded file is corrupted or is not a valid image."));
            }

            using var orientedBitmap = ShouldNormalizeOrientation(encodedOrigin)
                ? CreateOrientedBitmap(rawBitmap, encodedOrigin)
                : null;
            var targetBitmap = orientedBitmap ?? rawBitmap;

            using var skImage = SKImage.FromBitmap(targetBitmap);
            if (skImage is null)
            {
                return Result.Failure<UploadedFileDto>(Error.Validation(
                    "attachment.invalid_image",
                    "Uploaded file is corrupted or is not a valid image."));
            }

            int quality;
            if (normalizedContentType.Equals("image/png", StringComparison.OrdinalIgnoreCase))
            {
                canonicalContentType = "image/png";
                safeExt = ".png";
                quality = 100;
            }
            else if (normalizedContentType.Equals("image/webp", StringComparison.OrdinalIgnoreCase))
            {
                canonicalContentType = "image/webp";
                safeExt = ".webp";
                quality = 85;
            }
            else
            {
                canonicalContentType = "image/jpeg";
                safeExt = ".jpg";
                quality = 85;
            }

            using var encoded = skImage.Encode(expectedFormat, quality);
            if (encoded is null || encoded.Size <= 0)
            {
                return Result.Failure<UploadedFileDto>(Error.Validation(
                    "attachment.invalid_image",
                    "Failed to re-encode uploaded image."));
            }

            encoded.SaveTo(sanitizedOutput);
        }

        if (sanitizedOutput.Length <= 0 || sanitizedOutput.Length > MaxImageBytes)
        {
            return Result.Failure<UploadedFileDto>(Error.Validation(
                "attachment.invalid_size",
                "Re-encoded image exceeds the maximum permitted size of 5 MB."));
        }

        sanitizedOutput.Position = 0;
        return await fileStorage.UploadAsync(
            sanitizedOutput,
            $"media{safeExt}",
            canonicalContentType,
            serverFolder,
            ct);
    }

    private static bool ShouldNormalizeOrientation(SKEncodedOrigin origin)
        => origin is SKEncodedOrigin.TopRight
            or SKEncodedOrigin.BottomRight
            or SKEncodedOrigin.BottomLeft
            or SKEncodedOrigin.LeftTop
            or SKEncodedOrigin.RightTop
            or SKEncodedOrigin.RightBottom
            or SKEncodedOrigin.LeftBottom;

    private static SKBitmap CreateOrientedBitmap(SKBitmap source, SKEncodedOrigin origin)
    {
        var w = source.Width;
        var h = source.Height;
        var swapDimensions = origin is SKEncodedOrigin.LeftTop
            or SKEncodedOrigin.RightTop
            or SKEncodedOrigin.RightBottom
            or SKEncodedOrigin.LeftBottom;

        var dstWidth = swapDimensions ? h : w;
        var dstHeight = swapDimensions ? w : h;

        var alphaType = source.AlphaType == SKAlphaType.Opaque ? SKAlphaType.Opaque : SKAlphaType.Premul;
        var dstInfo = new SKImageInfo(dstWidth, dstHeight, SKImageInfo.PlatformColorType, alphaType, source.ColorSpace);
        var destination = new SKBitmap(dstInfo);

        var matrix = origin switch
        {
            SKEncodedOrigin.TopRight => new SKMatrix(-1, 0, w, 0, 1, 0, 0, 0, 1),
            SKEncodedOrigin.BottomRight => new SKMatrix(-1, 0, w, 0, -1, h, 0, 0, 1),
            SKEncodedOrigin.BottomLeft => new SKMatrix(1, 0, 0, 0, -1, h, 0, 0, 1),
            SKEncodedOrigin.LeftTop => new SKMatrix(0, 1, 0, 1, 0, 0, 0, 0, 1),
            SKEncodedOrigin.RightTop => new SKMatrix(0, -1, h, 1, 0, 0, 0, 0, 1),
            SKEncodedOrigin.RightBottom => new SKMatrix(0, -1, h, -1, 0, w, 0, 0, 1),
            SKEncodedOrigin.LeftBottom => new SKMatrix(0, 1, 0, -1, 0, w, 0, 0, 1),
            _ => SKMatrix.Identity
        };

        using var canvas = new SKCanvas(destination);
        canvas.Clear(SKColors.Transparent);
        canvas.SetMatrix(matrix);
        canvas.DrawBitmap(source, 0, 0);
        canvas.Flush();
        return destination;
    }

    private static bool HasValidImageSignature(string contentType, byte[] header, int length)
    {
        if (contentType.Equals("image/jpeg", StringComparison.OrdinalIgnoreCase))
            return length >= 3 && header[0] == 0xFF && header[1] == 0xD8 && header[2] == 0xFF;

        if (contentType.Equals("image/png", StringComparison.OrdinalIgnoreCase))
        {
            return length >= 8 &&
                   header[0] == 0x89 && header[1] == 0x50 && header[2] == 0x4E && header[3] == 0x47 &&
                   header[4] == 0x0D && header[5] == 0x0A && header[6] == 0x1A && header[7] == 0x0A;
        }

        if (contentType.Equals("image/webp", StringComparison.OrdinalIgnoreCase))
        {
            return length >= 12 &&
                   header[0] == 0x52 && header[1] == 0x49 && header[2] == 0x46 && header[3] == 0x46 &&
                   header[8] == 0x57 && header[9] == 0x45 && header[10] == 0x42 && header[11] == 0x50;
        }

        return false;
    }

    public Task<Result<string>> GetDownloadUrlAsync(string storageKey, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(storageKey))
            return Task.FromResult(Result.Failure<string>(Error.Validation("attachment.invalid_key", "Storage key is required.")));

        return fileStorage.GetSignedUrlAsync(storageKey, TimeSpan.FromMinutes(15), ct);
    }

    public Task<Result<StoredFileReadResult>> OpenPrivateMediaAsync(
        string storageKey,
        long? expiresUnixSeconds,
        string? signature,
        bool bypassSignatureForAuthorizedStaff,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(storageKey))
        {
            return Task.FromResult(Result.Failure<StoredFileReadResult>(
                Error.Validation("attachment.invalid_key", "Storage key is required.")));
        }

        return fileStorage.OpenPrivateReadAsync(
            storageKey,
            expiresUnixSeconds,
            signature,
            bypassSignatureForAuthorizedStaff,
            ct);
    }
}
