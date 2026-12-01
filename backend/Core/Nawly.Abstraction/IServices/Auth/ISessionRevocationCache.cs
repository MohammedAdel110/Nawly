namespace Nawly.Abstraction.IServices.Auth;

/// <summary>
/// Tracks immediate session/JWT invalidations triggered by user suspension,
/// account deletion, password changes, or global logout-all actions.
/// </summary>
public interface ISessionRevocationCache
{
    void RevokeUserTokensIssuedBefore(Guid userId, DateTimeOffset cutoffUtc);
    void ClearSuspension(Guid userId);
    void MarkUserSuspended(Guid userId);
    bool IsTokenRevoked(Guid userId, DateTimeOffset? tokenIssuedAtUtc);
}
