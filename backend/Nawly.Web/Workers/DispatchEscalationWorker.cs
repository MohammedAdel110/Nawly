using System.Collections.Concurrent;
using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Delivery;
using Nawly.Abstraction.IServices.Notification;
using Nawly.Persistence.Contexts;
using Nawly.Shared.Common.Configuration;
using Nawly.Shared.EnumHelper.DeliveryEnums;
using Nawly.Shared.EnumHelper.OrderEnums;

namespace Nawly.Web.Workers;

public sealed class DispatchEscalationWorker(
    IServiceScopeFactory scopeFactory,
    IOptions<NawlyOperationalOptions> operationalOptions,
    ILogger<DispatchEscalationWorker> logger) : BackgroundService
{
    private static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(15);
    private static readonly TimeSpan AlertCooldown = TimeSpan.FromMinutes(5);
    private readonly ConcurrentDictionary<Guid, DateTimeOffset> _lastAlertedAt = new();

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(PollInterval);

        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await ProcessPendingDispatchesAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Error in DispatchEscalationWorker iteration.");
            }
        }
    }

    public async Task ProcessPendingDispatchesAsync(CancellationToken ct)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
        var deliveryService = scope.ServiceProvider.GetRequiredService<IDeliveryService>();
        var realtimeNotifier = scope.ServiceProvider.GetRequiredService<IRealtimeNotifier>();
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();

        var utcNow = clock.UtcNow;

        var defaultMaxWaves = Math.Clamp(operationalOptions.Value.DispatchMaxWaves, 1, 10);
        var maxWavesSetting = await dbContext.SystemSettings
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Key == "Dispatch:MaxWaves", ct);
        var maxWaves = maxWavesSetting is not null && int.TryParse(maxWavesSetting.Value?.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsedMaxWaves) && parsedMaxWaves > 0
            ? Math.Clamp(parsedMaxWaves, 1, 10)
            : defaultMaxWaves;

        var pendingDeliveries = await LoadPendingDeliveriesAsync(dbContext, ct);
        if (pendingDeliveries.Count == 0)
            return;

        var expiredCandidates = pendingDeliveries
            .SelectMany(d => d.Offers)
            .Where(o => !o.IsDeleted && o.Response == DeliveryOfferResponse.Pending && o.ExpiresAt <= utcNow)
            .Select(o => o.Id)
            .Distinct()
            .ToList();

        var expiredNotifications = new List<(Guid CourierId, Guid OfferId)>();

        if (expiredCandidates.Count > 0)
        {
            if (dbContext.Database.IsRelational())
            {
                var updated = await dbContext.DeliveryOffers
                    .Where(o => expiredCandidates.Contains(o.Id)
                        && !o.IsDeleted
                        && o.Response == DeliveryOfferResponse.Pending
                        && o.ExpiresAt <= utcNow)
                    .ExecuteUpdateAsync(
                        setters => setters
                            .SetProperty(o => o.Response, DeliveryOfferResponse.Expired)
                            .SetProperty(o => o.RespondedAt, utcNow)
                            .SetProperty(o => o.UpdatedAt, utcNow),
                        ct);

                if (updated > 0)
                {
                    var confirmedExpired = await dbContext.DeliveryOffers
                        .AsNoTracking()
                        .Where(o => expiredCandidates.Contains(o.Id)
                            && !o.IsDeleted
                            && o.Response == DeliveryOfferResponse.Expired)
                        .Select(o => new { o.CourierId, o.Id })
                        .ToListAsync(ct);

                    expiredNotifications.AddRange(confirmedExpired.Select(x => (x.CourierId, x.Id)));
                }
            }
            else
            {
                var offersToExpire = await dbContext.DeliveryOffers
                    .Where(o => expiredCandidates.Contains(o.Id)
                        && !o.IsDeleted
                        && o.Response == DeliveryOfferResponse.Pending
                        && o.ExpiresAt <= utcNow)
                    .ToListAsync(ct);

                foreach (var offer in offersToExpire)
                {
                    offer.Response = DeliveryOfferResponse.Expired;
                    offer.RespondedAt = utcNow;
                    offer.UpdatedAt = utcNow;
                    expiredNotifications.Add((offer.CourierId, offer.Id));
                }

                if (offersToExpire.Count > 0)
                    await dbContext.SaveChangesAsync(ct);
            }

            // Reload fresh pending deliveries so concurrent offer acceptances are excluded from further wave escalation.
            pendingDeliveries = await LoadPendingDeliveriesAsync(dbContext, ct);
        }

        foreach (var (courierId, offerId) in expiredNotifications)
            await realtimeNotifier.NotifyOfferExpiredOrTakenAsync(courierId, offerId, ct);

        foreach (var delivery in pendingDeliveries)
        {
            var hasValidPending = delivery.Offers.Any(o => !o.IsDeleted && o.Response == DeliveryOfferResponse.Pending && o.ExpiresAt > utcNow);
            if (hasValidPending)
                continue;

            var maxWave = delivery.Offers.Count > 0 ? delivery.Offers.Max(o => o.Wave) : 0;
            if (maxWave < maxWaves)
            {
                if (maxWave == 0 && delivery.CreatedAt > utcNow.AddSeconds(-10))
                    continue;

                var nextWave = maxWave + 1;
                await deliveryService.DispatchWaveAsync(delivery.Id, nextWave, ct);
            }
            else if (!_lastAlertedAt.TryGetValue(delivery.Id, out var lastAlert) || utcNow - lastAlert >= AlertCooldown)
            {
                _lastAlertedAt[delivery.Id] = utcNow;
                await realtimeNotifier.NotifyDispatchAlertAsync(
                    delivery.OrderId,
                    $"All {maxWaves} dispatch waves expired without courier acceptance; manual assignment recommended.",
                    ct);
            }
        }

        // Prune stale alert tracking entries no longer awaiting dispatch.
        var activeIds = pendingDeliveries.Select(d => d.Id).ToHashSet();
        foreach (var trackedId in _lastAlertedAt.Keys)
        {
            if (!activeIds.Contains(trackedId))
                _lastAlertedAt.TryRemove(trackedId, out _);
        }
    }

    private static Task<List<Nawly.Domain.Models.Delivery.Delivery>> LoadPendingDeliveriesAsync(
        NawlyDbContext dbContext,
        CancellationToken ct)
        => dbContext.Deliveries
            .AsNoTracking()
            .Include(d => d.Offers)
            .Include(d => d.Order)
            .Where(d => !d.IsDeleted
                && d.CourierId == null
                && (d.Status == DeliveryStatus.Unassigned || d.Status == DeliveryStatus.Offered)
                && !d.Order.IsDeleted
                && d.Order.Status != OrderStatus.Cancelled
                && d.Order.Status != OrderStatus.Rejected)
            .ToListAsync(ct);
}
