using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Nawly.Abstraction.IServices.Order;
using Nawly.Persistence.Contexts;
using Nawly.Shared.Common.Configuration;

namespace Nawly.Web.Workers;

public sealed class OrderTimeoutWorker(
    IServiceScopeFactory scopeFactory,
    IOptions<NawlyOperationalOptions> operationalOptions,
    ILogger<OrderTimeoutWorker> logger) : BackgroundService
{
    private static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(30);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(PollInterval);

        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await using var scope = scopeFactory.CreateAsyncScope();
                var dbContext = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
                var setting = await dbContext.SystemSettings
                    .AsNoTracking()
                    .FirstOrDefaultAsync(s => s.Key == "Order:StoreAcceptTimeoutMinutes", stoppingToken);

                var defaultMinutes = Math.Clamp(operationalOptions.Value.StoreAcceptTimeoutMinutes, 1, 180);
                var minutes = setting is not null && int.TryParse(setting.Value, out var parsed) && parsed > 0
                    ? Math.Clamp(parsed, 1, 180)
                    : defaultMinutes;

                var orderService = scope.ServiceProvider.GetRequiredService<IOrderService>();
                var rejected = await orderService.AutoRejectExpiredOrdersAsync(TimeSpan.FromMinutes(minutes), stoppingToken);

                if (rejected > 0)
                    logger.LogInformation("OrderTimeoutWorker auto-rejected {Count} expired pending order(s).", rejected);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Error in OrderTimeoutWorker iteration.");
            }
        }
    }
}
