using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace Nawly.Web.Hubs;

[AllowAnonymous]
public sealed class StoreCatalogHub : Hub
{
    public async Task JoinStore(string storeKey)
    {
        if (string.IsNullOrWhiteSpace(storeKey))
            return;

        await Groups.AddToGroupAsync(Context.ConnectionId, $"catalog-store:{storeKey.Trim().ToLowerInvariant()}");
    }

    public async Task LeaveStore(string storeKey)
    {
        if (string.IsNullOrWhiteSpace(storeKey))
            return;

        await Groups.RemoveFromGroupAsync(Context.ConnectionId, $"catalog-store:{storeKey.Trim().ToLowerInvariant()}");
    }
}
