using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Nawly.Persistence.Adapters;
using Nawly.Services.ServicesImplementation.Attachment;
using Nawly.Shared.DTOs.Attachment;
using SkiaSharp;

namespace Nawly.Tests;

public sealed class MediaStorageAndOrientationTests
{
    private static readonly byte[] TinyValidPng = Convert.FromBase64String(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");

    [Fact]
    public async Task PurgeOrphanedPrivateUploadsAsync_DeletesOnlyUnreferencedOldCourierKyc_PreservesStoreKycAndPublicDeliveries()
    {
        var tempRoot = Path.Combine(Path.GetTempPath(), $"nawly_orphan_scope_{Guid.NewGuid():N}");
        var publicRoot = Path.Combine(tempRoot, "public");
        var privateRoot = Path.Combine(tempRoot, "private");
        Directory.CreateDirectory(tempRoot);

        try
        {
            var storage = CreateStorage(publicRoot, privateRoot);

            var oldOrphanCourierKyc = await UploadTinyPngAsync(storage, MediaStorageFolders.CourierKyc, "orphan-old.png");
            var oldReferencedCourierKyc = await UploadTinyPngAsync(storage, MediaStorageFolders.CourierKyc, "referenced-old.png");
            var freshOrphanCourierKyc = await UploadTinyPngAsync(storage, MediaStorageFolders.CourierKyc, "orphan-fresh.png");
            var oldStoreKyc = await UploadTinyPngAsync(storage, MediaStorageFolders.StoreKyc, "store-doc-old.png");
            var oldDeliveryProof = await UploadTinyPngAsync(storage, MediaStorageFolders.Deliveries, "delivery-proof-old.png");

            var oldOrphanCourierKycPath = ResolveDiskPath(privateRoot, oldOrphanCourierKyc);
            var oldReferencedCourierKycPath = ResolveDiskPath(privateRoot, oldReferencedCourierKyc);
            var freshOrphanCourierKycPath = ResolveDiskPath(privateRoot, freshOrphanCourierKyc);
            var oldStoreKycPath = ResolveDiskPath(privateRoot, oldStoreKyc);
            var oldDeliveryProofPath = ResolveDiskPath(publicRoot, oldDeliveryProof);

            var staleUtc = DateTime.UtcNow.AddHours(-48);
            File.SetLastWriteTimeUtc(oldOrphanCourierKycPath, staleUtc);
            File.SetLastWriteTimeUtc(oldReferencedCourierKycPath, staleUtc);
            File.SetLastWriteTimeUtc(oldStoreKycPath, staleUtc);
            File.SetLastWriteTimeUtc(oldDeliveryProofPath, staleUtc);

            var referencedKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                oldReferencedCourierKyc
            };

            var deletedCount = await storage.PurgeOrphanedPrivateUploadsAsync(
                referencedKeys,
                DateTimeOffset.UtcNow.AddHours(-24));

            Assert.Equal(1, deletedCount);
            Assert.False(File.Exists(oldOrphanCourierKycPath));
            Assert.True(File.Exists(oldReferencedCourierKycPath));
            Assert.True(File.Exists(freshOrphanCourierKycPath));
            Assert.True(File.Exists(oldStoreKycPath));
            Assert.True(File.Exists(oldDeliveryProofPath));

            var orphanRead = await storage.OpenPrivateReadAsync(oldOrphanCourierKyc, null, null, bypassSignatureForAuthorizedStaff: true);
            Assert.True(orphanRead.IsFailure);
            Assert.Equal(404, orphanRead.Error.StatusCode);

            var referencedRead = await storage.OpenPrivateReadAsync(oldReferencedCourierKyc, null, null, bypassSignatureForAuthorizedStaff: true);
            Assert.True(referencedRead.IsSuccess);
            await referencedRead.Value.Stream.DisposeAsync();

            var storeKycRead = await storage.OpenPrivateReadAsync(oldStoreKyc, null, null, bypassSignatureForAuthorizedStaff: true);
            Assert.True(storeKycRead.IsSuccess);
            await storeKycRead.Value.Stream.DisposeAsync();
        }
        finally
        {
            if (Directory.Exists(tempRoot))
                Directory.Delete(tempRoot, recursive: true);
        }
    }

    [Theory]
    [InlineData((ushort)1, SKEncodedOrigin.TopLeft, 40, 20, 10, 5, 30, 5, 10, 15, 30, 15)]
    [InlineData((ushort)2, SKEncodedOrigin.TopRight, 40, 20, 30, 5, 10, 5, 30, 15, 10, 15)]
    [InlineData((ushort)3, SKEncodedOrigin.BottomRight, 40, 20, 30, 15, 10, 15, 30, 5, 10, 5)]
    [InlineData((ushort)4, SKEncodedOrigin.BottomLeft, 40, 20, 10, 15, 30, 15, 10, 5, 30, 5)]
    [InlineData((ushort)5, SKEncodedOrigin.LeftTop, 20, 40, 5, 10, 5, 30, 15, 10, 15, 30)]
    [InlineData((ushort)6, SKEncodedOrigin.RightTop, 20, 40, 15, 10, 15, 30, 5, 10, 5, 30)]
    [InlineData((ushort)7, SKEncodedOrigin.RightBottom, 20, 40, 15, 30, 15, 10, 5, 30, 5, 10)]
    [InlineData((ushort)8, SKEncodedOrigin.LeftBottom, 20, 40, 5, 30, 5, 10, 15, 30, 15, 10)]
    public async Task UploadImageAsync_ExifOrientation_NormalizesPixelsUprightAndStripsExif(
        ushort exifOrientationTag,
        SKEncodedOrigin expectedRawOrigin,
        int expectedWidth,
        int expectedHeight,
        int redX,
        int redY,
        int greenX,
        int greenY,
        int blueX,
        int blueY,
        int yellowX,
        int yellowY)
    {
        var tempRoot = Path.Combine(Path.GetTempPath(), $"nawly_exif_orient_{Guid.NewGuid():N}");
        var publicRoot = Path.Combine(tempRoot, "public");
        var privateRoot = Path.Combine(tempRoot, "private");
        Directory.CreateDirectory(tempRoot);

        try
        {
            var storage = CreateStorage(publicRoot, privateRoot);
            var attachmentService = new AttachmentService(storage);

            var exifJpegBytes = BuildQuadrantJpegWithExifOrientation(40, 20, exifOrientationTag);

            using (var preCodec = SKCodec.Create(new MemoryStream(exifJpegBytes)))
            {
                Assert.NotNull(preCodec);
                Assert.Equal(40, preCodec.Info.Width);
                Assert.Equal(20, preCodec.Info.Height);
                Assert.Equal(expectedRawOrigin, preCodec.EncodedOrigin);
            }

            await using var uploadStream = new MemoryStream(exifJpegBytes);
            var uploadResult = await attachmentService.UploadImageAsync(
                uploadStream,
                "national-id.jpg",
                "image/jpeg",
                exifJpegBytes.Length,
                MediaStorageFolders.CourierKyc);

            Assert.True(uploadResult.IsSuccess);
            Assert.StartsWith($"{MediaStorageFolders.CourierKyc}/", uploadResult.Value.StorageKey);

            var readResult = await storage.OpenPrivateReadAsync(
                uploadResult.Value.StorageKey,
                expiresUnixSeconds: null,
                signature: null,
                bypassSignatureForAuthorizedStaff: true);

            Assert.True(readResult.IsSuccess);
            await using var storedBuffer = new MemoryStream();
            await using (readResult.Value.Stream)
            {
                await readResult.Value.Stream.CopyToAsync(storedBuffer);
            }

            storedBuffer.Position = 0;
            using var storedCodec = SKCodec.Create(storedBuffer);
            Assert.NotNull(storedCodec);
            Assert.Equal(SKEncodedOrigin.TopLeft, storedCodec.EncodedOrigin);
            Assert.Equal(expectedWidth, storedCodec.Info.Width);
            Assert.Equal(expectedHeight, storedCodec.Info.Height);

            using var storedBitmap = SKBitmap.Decode(storedCodec);
            Assert.NotNull(storedBitmap);
            Assert.Equal(expectedWidth, storedBitmap.Width);
            Assert.Equal(expectedHeight, storedBitmap.Height);

            var redPixel = storedBitmap.GetPixel(redX, redY);
            Assert.True(redPixel.Red > 200 && redPixel.Green < 55 && redPixel.Blue < 55,
                $"Expected Red at ({redX},{redY}) for {expectedRawOrigin}, got RGB({redPixel.Red},{redPixel.Green},{redPixel.Blue}).");

            var greenPixel = storedBitmap.GetPixel(greenX, greenY);
            Assert.True(greenPixel.Red < 55 && greenPixel.Green > 200 && greenPixel.Blue < 55,
                $"Expected Green at ({greenX},{greenY}) for {expectedRawOrigin}, got RGB({greenPixel.Red},{greenPixel.Green},{greenPixel.Blue}).");

            var bluePixel = storedBitmap.GetPixel(blueX, blueY);
            Assert.True(bluePixel.Red < 55 && bluePixel.Green < 55 && bluePixel.Blue > 200,
                $"Expected Blue at ({blueX},{blueY}) for {expectedRawOrigin}, got RGB({bluePixel.Red},{bluePixel.Green},{bluePixel.Blue}).");

            var yellowPixel = storedBitmap.GetPixel(yellowX, yellowY);
            Assert.True(yellowPixel.Red > 200 && yellowPixel.Green > 200 && yellowPixel.Blue < 55,
                $"Expected Yellow at ({yellowX},{yellowY}) for {expectedRawOrigin}, got RGB({yellowPixel.Red},{yellowPixel.Green},{yellowPixel.Blue}).");
        }
        finally
        {
            if (Directory.Exists(tempRoot))
                Directory.Delete(tempRoot, recursive: true);
        }
    }

    private static byte[] BuildQuadrantJpegWithExifOrientation(int width, int height, ushort orientation)
    {
        using var bitmap = new SKBitmap(width, height, SKColorType.Rgba8888, SKAlphaType.Opaque);
        using (var canvas = new SKCanvas(bitmap))
        {
            var halfW = width / 2f;
            var halfH = height / 2f;

            using var redPaint = new SKPaint { Color = new SKColor(255, 0, 0), Style = SKPaintStyle.Fill };
            using var greenPaint = new SKPaint { Color = new SKColor(0, 255, 0), Style = SKPaintStyle.Fill };
            using var bluePaint = new SKPaint { Color = new SKColor(0, 0, 255), Style = SKPaintStyle.Fill };
            using var yellowPaint = new SKPaint { Color = new SKColor(255, 255, 0), Style = SKPaintStyle.Fill };

            canvas.DrawRect(0, 0, halfW, halfH, redPaint);
            canvas.DrawRect(halfW, 0, halfW, halfH, greenPaint);
            canvas.DrawRect(0, halfH, halfW, halfH, bluePaint);
            canvas.DrawRect(halfW, halfH, halfW, halfH, yellowPaint);
            canvas.Flush();
        }

        using var image = SKImage.FromBitmap(bitmap);
        using var encoded = image.Encode(SKEncodedImageFormat.Jpeg, 100);
        var rawJpeg = encoded.ToArray();

        Assert.True(rawJpeg.Length > 2 && rawJpeg[0] == 0xFF && rawJpeg[1] == 0xD8);

        // Minimal valid EXIF APP1 segment (34 bytes length = 2 length bytes + 6 "Exif\0\0" + 8 TIFF header + 18 IFD0)
        var app1Segment = new byte[]
        {
            0xFF, 0xE1,
            0x00, 0x22,
            0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // "Exif\0\0"
            0x49, 0x49,                         // Little-endian "II"
            0x2A, 0x00,                         // TIFF magic 42
            0x08, 0x00, 0x00, 0x00,             // IFD0 offset = 8
            0x01, 0x00,                         // 1 IFD entry
            0x12, 0x01,                         // Tag 0x0112 (Orientation)
            0x03, 0x00,                         // Type 3 (SHORT)
            0x01, 0x00, 0x00, 0x00,             // Count = 1
            (byte)(orientation & 0xFF), (byte)(orientation >> 8), 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00              // Next IFD = 0
        };

        var result = new byte[2 + app1Segment.Length + (rawJpeg.Length - 2)];
        result[0] = rawJpeg[0];
        result[1] = rawJpeg[1];
        app1Segment.CopyTo(result, 2);
        Buffer.BlockCopy(rawJpeg, 2, result, 2 + app1Segment.Length, rawJpeg.Length - 2);
        return result;
    }

    private static LocalDiskFileStorage CreateStorage(string publicRoot, string privateRoot)
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Storage:SigningSecret"] = "Prod-Storage-Signing-Key-At-Least-32-Bytes-2026!#",
                ["Storage:LocalRootPath"] = publicRoot,
                ["Storage:PrivateRootPath"] = privateRoot
            })
            .Build();

        return new LocalDiskFileStorage(config, new FakeHostEnvironment(Environments.Production));
    }

    private static async Task<string> UploadTinyPngAsync(LocalDiskFileStorage storage, string folder, string fileName)
    {
        await using var stream = new MemoryStream(TinyValidPng);
        var upload = await storage.UploadAsync(stream, fileName, "image/png", folder);
        Assert.True(upload.IsSuccess);
        return upload.Value.StorageKey;
    }

    private static string ResolveDiskPath(string rootDirectory, string storageKey)
        => Path.Combine(rootDirectory, storageKey.Replace('/', Path.DirectorySeparatorChar));

    private sealed class FakeHostEnvironment(string environmentName) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = environmentName;
        public string ApplicationName { get; set; } = "Nawly.Web";
        public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
