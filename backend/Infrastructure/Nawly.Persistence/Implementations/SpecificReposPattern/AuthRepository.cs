using Microsoft.EntityFrameworkCore;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Shared.EnumHelper.UserEnums;
using AppDbContext = Nawly.Persistence.Contexts.NawlyDbContext;

namespace Nawly.Persistence.Implementations.SpecificReposPattern;

public sealed class AuthRepository(AppDbContext dbContext) : IAuthRepository
{
    public async Task<bool> TryConsumeMfaChallengeAsync(
        Guid challengeId,
        int maxAttempts,
        DateTimeOffset utcNow,
        CancellationToken ct = default)
    {
        var updated = await dbContext.OtpChallenges
            .Where(c => c.Id == challengeId
                        && c.Purpose == OtpPurpose.MfaChallenge
                        && c.ConsumedAt == null
                        && c.Attempts < maxAttempts
                        && c.ExpiresAt > utcNow)
            .ExecuteUpdateAsync(
                setters => setters
                    .SetProperty(c => c.ConsumedAt, utcNow)
                    .SetProperty(c => c.UpdatedAt, utcNow),
                ct);

        return updated == 1;
    }

    public async Task<int> RecordFailedMfaAttemptAsync(
        Guid challengeId,
        int maxAttempts,
        DateTimeOffset utcNow,
        CancellationToken ct = default)
    {
        return await dbContext.OtpChallenges
            .Where(c => c.Id == challengeId
                        && c.Purpose == OtpPurpose.MfaChallenge
                        && c.ConsumedAt == null)
            .ExecuteUpdateAsync(
                setters => setters
                    .SetProperty(c => c.Attempts, c => c.Attempts + 1)
                    .SetProperty(c => c.ConsumedAt, c => c.Attempts + 1 >= maxAttempts ? utcNow : c.ConsumedAt)
                    .SetProperty(c => c.UpdatedAt, utcNow),
                ct);
    }

    public async Task<bool> TryRotateRefreshTokenAtomicallyAsync(
        Guid tokenId,
        Guid replacedByTokenId,
        DateTimeOffset utcNow,
        CancellationToken ct = default)
    {
        var updated = await dbContext.RefreshTokens
            .Where(r => r.Id == tokenId
                        && r.RevokedAt == null
                        && r.ExpiresAt > utcNow)
            .ExecuteUpdateAsync(
                setters => setters
                    .SetProperty(r => r.RevokedAt, utcNow)
                    .SetProperty(r => r.RevokedReason, "Rotated")
                    .SetProperty(r => r.ReplacedByTokenId, replacedByTokenId)
                    .SetProperty(r => r.UpdatedAt, utcNow),
                ct);

        return updated == 1;
    }

    public async Task RevokeRefreshTokenFamilyAsync(
        Guid familyId,
        string reason,
        DateTimeOffset utcNow,
        CancellationToken ct = default)
    {
        await dbContext.RefreshTokens
            .Where(r => r.FamilyId == familyId && r.RevokedAt == null)
            .ExecuteUpdateAsync(
                setters => setters
                    .SetProperty(r => r.RevokedAt, utcNow)
                    .SetProperty(r => r.RevokedReason, reason)
                    .SetProperty(r => r.UpdatedAt, utcNow),
                ct);
    }
}
