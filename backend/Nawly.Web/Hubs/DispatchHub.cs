using System.Collections.Concurrent;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Courier;
using Nawly.Shared.DTOs.Courier;
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Web.Hubs;

[Authorize]
public sealed class DispatchHub(
    ICourierService courierService,
    IClock? clock = null) : Hub
{
    public static readonly TimeSpan MinLocationUpdateInterval = TimeSpan.FromSeconds(1);

    // Hub instances are transient per SignalR invocation, so per-connection throttling must be keyed by ConnectionId.
    private static readonly ConcurrentDictionary<string, DateTimeOffset> LastLocationUpdateByConnection = new(StringComparer.Ordinal);

    public override async Task OnConnectedAsync()
    {
        var rawCourierId = Context.User?.FindFirstValue("courier_id");
        if (Guid.TryParse(rawCourierId, out var courierId) && courierId != Guid.Empty)
            await Groups.AddToGroupAsync(Context.ConnectionId, $"courier:{courierId}");

        if (RoleNames.AdminRoles.Any(r => Context.User?.IsInRole(r) == true))
            await Groups.AddToGroupAsync(Context.ConnectionId, "admin:dispatch");

        await base.OnConnectedAsync();
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        if (!string.IsNullOrEmpty(Context.ConnectionId))
            LastLocationUpdateByConnection.TryRemove(Context.ConnectionId, out _);

        await base.OnDisconnectedAsync(exception);
    }

    public async Task UpdateLocation(CourierLocationUpdateDto? request)
    {
        if (Context.User?.IsInRole("Courier") != true)
            throw new HubException("Only couriers can stream location updates.");

        var rawUserId = Context.User.FindFirstValue(ClaimTypes.NameIdentifier)
                        ?? Context.User.FindFirstValue("sub");
        if (!Guid.TryParse(rawUserId, out var userId) || userId == Guid.Empty)
            throw new HubException("Authentication required.");

        if (request is null)
            throw new HubException("Location update payload is required.");

        if (!double.IsFinite(request.Latitude) || request.Latitude is < -90d or > 90d)
            throw new HubException("Latitude must be between -90 and 90 degrees.");

        if (!double.IsFinite(request.Longitude) || request.Longitude is < -180d or > 180d)
            throw new HubException("Longitude must be between -180 and 180 degrees.");

        if (request.Heading.HasValue && (!double.IsFinite(request.Heading.Value) || request.Heading.Value is < 0d or > 360d))
            throw new HubException("Heading must be between 0 and 360 degrees.");

        if (request.Speed.HasValue && (!double.IsFinite(request.Speed.Value) || request.Speed.Value < 0d))
            throw new HubException("Speed must be non-negative.");

        var throttleKey = string.IsNullOrWhiteSpace(Context.ConnectionId)
            ? $"user:{userId}"
            : Context.ConnectionId;
        var nowUtc = clock?.UtcNow ?? DateTimeOffset.UtcNow;

        if (!TryAcquireLocationSlot(throttleKey, nowUtc))
            return;

        var result = await courierService.UpdateLocationAsync(userId, request, Context.ConnectionAborted);
        if (result.IsFailure)
            throw new HubException(result.Error.Message);
    }

    private static bool TryAcquireLocationSlot(string connectionKey, DateTimeOffset nowUtc)
    {
        while (true)
        {
            if (!LastLocationUpdateByConnection.TryGetValue(connectionKey, out var lastAt))
            {
                if (LastLocationUpdateByConnection.TryAdd(connectionKey, nowUtc))
                    return true;

                continue;
            }

            if (nowUtc - lastAt < MinLocationUpdateInterval)
                return false;

            if (LastLocationUpdateByConnection.TryUpdate(connectionKey, nowUtc, lastAt))
                return true;
        }
    }
}
