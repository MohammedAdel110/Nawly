using System.Collections.Concurrent;
using Nawly.Abstraction.IServices.Auth;

namespace Nawly.Services.ServicesImplementation.Auth;

public sealed class InMemorySessionRevocationCache : ISessionRevocationCache
{
    private static readonly TimeSpan RetentionWindow = TimeSpan.FromHours(2);
    private readonly ConcurrentDictionary<Guid, DateTimeOffset> _revokedBeforeByUser = new();
    private readonly ConcurrentDictionary<Guid, byte> _suspendedUsers = new();

    public void RevokeUserTokensIssuedBefore(Guid userId, DateTimeOffset cutoffUtc)
    {
        _revokedBeforeByUser.AddOrUpdate(
            userId,
            cutoffUtc,
            (_, existing) => cutoffUtc > existing ? cutoffUtc : existing);

        PruneStaleEntries(cutoffUtc);
    }

    public void MarkUserSuspended(Guid userId)
    {
        _suspendedUsers[userId] = 1;
        RevokeUserTokensIssuedBefore(userId, DateTimeOffset.UtcNow);
    }

    public void ClearSuspension(Guid userId)
    {
        _suspendedUsers.TryRemove(userId, out _);
    }

    public bool IsTokenRevoked(Guid userId, DateTimeOffset? tokenIssuedAtUtc)
    {
        if (_suspendedUsers.ContainsKey(userId))
            return true;

        if (!_revokedBeforeByUser.TryGetValue(userId, out var cutoffUtc))
            return false;

        if (!tokenIssuedAtUtc.HasValue)
            return true;

        // Allow 1-second tolerance only if issued strictly after revocation; JWT 'iat' is whole seconds.
        return tokenIssuedAtUtc.Value <= cutoffUtc;
    }

    private void PruneStaleEntries(DateTimeOffset nowUtc)
    {
        if (_revokedBeforeByUser.Count < 1024)
            return;

        var threshold = nowUtc - RetentionWindow;
        foreach (var kvp in _revokedBeforeByUser)
        {
            if (kvp.Value < threshold)
                _revokedBeforeByUser.TryRemove(kvp.Key, out _);
        }
    }
}
