using Microsoft.EntityFrameworkCore;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Storage;
using Nawly.Persistence.Adapters;
using Nawly.Persistence.Contexts;

namespace Nawly.Web.Workers;

/// <summary>
/// Periodically purges expired operational/ephemeral rows (processed outbox messages,
/// expired OTP challenges, expired idempotency keys, old refresh tokens, and historical courier GPS pings)
/// so PostgreSQL table sizes remain bounded in production.
/// </summary>
public sealed class DataRetentionCleanupWorker(
    IServiceScopeFactory scopeFactory,
    ILogger<DataRetentionCleanupWorker> logger) : BackgroundService
{
    private static readonly TimeSpan InitialDelay = TimeSpan.FromMinutes(2);
    private static readonly TimeSpan CleanupInterval = TimeSpan.FromHours(6);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await Task.Delay(InitialDelay, stoppingToken);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            return;
        }

        using var timer = new PeriodicTimer(CleanupInterval);
        do
        {
            try
            {
                await RunCleanupIterationAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Error in DataRetentionCleanupWorker iteration.");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    public async Task RunCleanupIterationAsync(CancellationToken ct = default)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
        if (!dbContext.Database.IsRelational())
            return;

        var clock = scope.ServiceProvider.GetRequiredService<IClock>();
        var fileStorage = scope.ServiceProvider.GetRequiredService<IFileStorage>();
        var now = clock.UtcNow;
        var sevenDaysAgo = now.AddDays(-7);
        var thirtyDaysAgo = now.AddDays(-30);

        var outboxDeleted = await dbContext.OutboxMessages
            .IgnoreQueryFilters()
            .Where(m => m.ProcessedAt != null && m.ProcessedAt < sevenDaysAgo)
            .ExecuteDeleteAsync(ct);

        var otpDeleted = await dbContext.OtpChallenges
            .IgnoreQueryFilters()
            .Where(o => o.ExpiresAt < sevenDaysAgo)
            .ExecuteDeleteAsync(ct);

        var idemDeleted = await dbContext.IdempotencyRecords
            .IgnoreQueryFilters()
            .Where(r => r.ExpiresAt < sevenDaysAgo)
            .ExecuteDeleteAsync(ct);

        var refreshDeleted = await dbContext.RefreshTokens
            .IgnoreQueryFilters()
            .Where(t => (t.ExpiresAt < thirtyDaysAgo) || (t.RevokedAt != null && t.RevokedAt < thirtyDaysAgo))
            .ExecuteDeleteAsync(ct);

        var gpsDeleted = await dbContext.CourierLocationHistories
            .IgnoreQueryFilters()
            .Where(l => l.RecordedAt < thirtyDaysAgo)
            .ExecuteDeleteAsync(ct);

        var referencedKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        var courierMediaRefs = await dbContext.CourierProfiles
            .IgnoreQueryFilters()
            .Select(c => new { c.NationalIdImageRef, c.PhotoRef })
            .ToListAsync(ct);

        foreach (var entry in courierMediaRefs)
        {
            AddNormalizedRef(referencedKeys, entry.NationalIdImageRef);
            AddNormalizedRef(referencedKeys, entry.PhotoRef);
        }

        var storeMediaRefs = await dbContext.Stores
            .IgnoreQueryFilters()
            .Where(s => s.LogoRef != null || s.CoverRef != null)
            .Select(s => new { s.LogoRef, s.CoverRef })
            .ToListAsync(ct);

        foreach (var entry in storeMediaRefs)
        {
            AddNormalizedRef(referencedKeys, entry.LogoRef);
            AddNormalizedRef(referencedKeys, entry.CoverRef);
        }

        var deliveryProofRefs = await dbContext.Deliveries
            .IgnoreQueryFilters()
            .Where(d => d.ProofPhotoRef != null)
            .Select(d => d.ProofPhotoRef!)
            .ToListAsync(ct);

        foreach (var proofRef in deliveryProofRefs)
        {
            AddNormalizedRef(referencedKeys, proofRef);
        }

        var supportAttachmentRefs = await dbContext.SupportMessages
            .IgnoreQueryFilters()
            .Where(m => m.AttachmentRef != null)
            .Select(m => m.AttachmentRef!)
            .ToListAsync(ct);

        foreach (var attachmentRef in supportAttachmentRefs)
        {
            AddNormalizedRef(referencedKeys, attachmentRef);
        }

        var kycOrphansPurged = await fileStorage.PurgeOrphanedPrivateUploadsAsync(
            referencedKeys,
            now.AddHours(-24),
            ct);

        var totalPurged = outboxDeleted + otpDeleted + idemDeleted + refreshDeleted + gpsDeleted + kycOrphansPurged;
        if (totalPurged > 0)
        {
            logger.LogInformation(
                "DataRetentionCleanupWorker purged {Total} expired items (outbox={Outbox}, otp={Otp}, idempotency={Idem}, refresh={Refresh}, gps={Gps}, kycOrphans={KycOrphans}).",
                totalPurged, outboxDeleted, otpDeleted, idemDeleted, refreshDeleted, gpsDeleted, kycOrphansPurged);
        }
    }

    private static void AddNormalizedRef(HashSet<string> referencedKeys, string? rawRef)
    {
        if (string.IsNullOrWhiteSpace(rawRef))
            return;

        referencedKeys.Add(LocalDiskFileStorage.NormalizeStorageKey(rawRef));
    }
}
