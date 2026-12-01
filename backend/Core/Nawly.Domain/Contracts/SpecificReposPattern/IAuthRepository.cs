namespace Nawly.Domain.Contracts.SpecificReposPattern;

public interface IAuthRepository
{
    Task<bool> TryConsumeMfaChallengeAsync(
        Guid challengeId,
        int maxAttempts,
        DateTimeOffset utcNow,
        CancellationToken ct = default);

    Task<int> RecordFailedMfaAttemptAsync(
        Guid challengeId,
        int maxAttempts,
        DateTimeOffset utcNow,
        CancellationToken ct = default);

    Task<bool> TryRotateRefreshTokenAtomicallyAsync(
        Guid tokenId,
        Guid replacedByTokenId,
        DateTimeOffset utcNow,
        CancellationToken ct = default);

    Task RevokeRefreshTokenFamilyAsync(
        Guid familyId,
        string reason,
        DateTimeOffset utcNow,
        CancellationToken ct = default);
}
