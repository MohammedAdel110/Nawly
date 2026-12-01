using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Nawly.Abstraction.IServices.Notification;
using Nawly.Web.Hubs;
using Nawly.Web.Workers;

namespace Nawly.Web.Extensions;

public static class WebRealtimeExtensions
{
    public static IServiceCollection AddWebRealtimeAndWorkers(this IServiceCollection services)
    {
        services.AddSignalR()
            .AddJsonProtocol(options =>
            {
                options.PayloadSerializerOptions.Converters.Add(
                    new JsonStringEnumConverter(namingPolicy: null, allowIntegerValues: false));
            });
        services.Replace(ServiceDescriptor.Singleton<IRealtimeNotifier, SignalRRealtimeNotifier>());

        services.AddHostedService<OutboxProcessorWorker>();
        services.AddHostedService<OrderTimeoutWorker>();
        services.AddHostedService<DispatchEscalationWorker>();
        services.AddHostedService<DataRetentionCleanupWorker>();

        return services;
    }

    public static void ConfigureHubDispatcherOptions(HttpConnectionDispatcherOptions options)
    {
        options.CloseOnAuthenticationExpiration = true;
    }

    public static WebApplication MapNawlyHubs(this WebApplication app)
    {
        app.MapHub<OrderTrackingHub>("/hubs/order-tracking", ConfigureHubDispatcherOptions);
        app.MapHub<DispatchHub>("/hubs/dispatch", ConfigureHubDispatcherOptions);
        app.MapHub<StoreOrdersHub>("/hubs/store-orders", ConfigureHubDispatcherOptions);
        app.MapHub<StoreCatalogHub>("/hubs/store-catalog", ConfigureHubDispatcherOptions);

        return app;
    }
}
