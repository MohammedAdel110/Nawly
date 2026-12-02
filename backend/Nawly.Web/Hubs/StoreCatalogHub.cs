using System.Collections.Concurrent;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace Nawly.Web.Hubs;

[AllowAnonymous]
public sealed class StoreCatalogHub : Hub
{
    public const int MaxStoreKeyLength = 160;
    public const int MaxGroupsPerConnection = 20;

    // Hub instances are transient per SignalR invocation, so per-connection group membership is tracked statically by ConnectionId.
    private static readonly ConcurrentDictionary<string, HashSet<string>> ConnectionGroups = new(StringComparer.Ordinal);

    public async Task JoinStore(string? storeKey)
    {
        if (string.IsNullOrWhiteSpace(storeKey))
            throw new HubException("Invalid store key.");

        var trimmed = storeKey.Trim();
        if (!IsValidStoreKey(trimmed))
            throw new HubException("Invalid store key.");

        var normalized = trimmed.ToLowerInvariant();
        var connId = string.IsNullOrEmpty(Context.ConnectionId) ? "unknown" : Context.ConnectionId;
        var groupSet = ConnectionGroups.GetOrAdd(connId, _ => new HashSet<string>(StringComparer.Ordinal));

        var added = false;
        lock (groupSet)
        {
            if (!groupSet.Contains(normalized))
            {
                if (groupSet.Count >= MaxGroupsPerConnection)
                    throw new HubException($"A connection cannot join more than {MaxGroupsPerConnection} store groups.");

                groupSet.Add(normalized);
                added = true;
            }
        }

        try
        {
            await Groups.AddToGroupAsync(Context.ConnectionId, $"catalog-store:{normalized}");
        }
        catch
        {
            if (added)
            {
                lock (groupSet)
                {
                    groupSet.Remove(normalized);
                }
            }

            throw;
        }
    }

    public async Task LeaveStore(string? storeKey)
    {
        if (string.IsNullOrWhiteSpace(storeKey))
            return;

        var normalized = storeKey.Trim().ToLowerInvariant();
        var connId = string.IsNullOrEmpty(Context.ConnectionId) ? "unknown" : Context.ConnectionId;
        if (ConnectionGroups.TryGetValue(connId, out var groupSet))
        {
            lock (groupSet)
            {
                groupSet.Remove(normalized);
            }
        }

        await Groups.RemoveFromGroupAsync(Context.ConnectionId, $"catalog-store:{normalized}");
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        if (!string.IsNullOrEmpty(Context.ConnectionId))
            ConnectionGroups.TryRemove(Context.ConnectionId, out _);

        await base.OnDisconnectedAsync(exception);
    }

    public static bool IsValidStoreKey(string key)
        => !string.IsNullOrEmpty(key)
           && key.Length <= MaxStoreKeyLength
           && key.All(static c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_');
}
