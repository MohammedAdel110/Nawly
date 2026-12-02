using Microsoft.EntityFrameworkCore;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Models.Identity;
using Nawly.Shared.EnumHelper.UserEnums;
using AppDbContext = Nawly.Persistence.Contexts.NawlyDbContext;

namespace Nawly.Persistence.Implementations.SpecificReposPattern;

public sealed class AuthRepository(AppDbContext dbContext) : IAuthRepository
{
    public async Task<bool> TryConsumeOtpChallengeAsync(
        Guid challengeId,
        OtpPurpose purpose,
        int maxAttempts,
        DateTimeOffset utcNow,
        CancellationToken ct = default)
    {
        if (dbContext.Database.IsRelational())
        {
            var updated = await dbContext.OtpChallenges
                .Where(c => c.Id == challengeId
                            && c.Purpose == purpose
                            && c.ConsumedAt == null
                            && c.Attempts < maxAttempts
                            && c.ExpiresAt > utcNow)
                .ExecuteUpdateAsync(
                    setters => setters
                        .SetProperty(c => c.ConsumedAt, utcNow)
                        .SetProperty(c => c.UpdatedAt, utcNow),
                    ct);

            DetachTrackedOtpChallenge(challengeId);
            return updated == 1;
        }

        var challenge = await dbContext.OtpChallenges.FirstOrDefaultAsync(
            c => c.Id == challengeId
                 && c.Purpose == purpose
                 && c.ConsumedAt == null
                 && c.Attempts < maxAttempts
                 && c.ExpiresAt > utcNow,
            ct);

        if (challenge is null)
            return false;

        challenge.MarkConsumed(utcNow);
        challenge.UpdatedAt = utcNow;
        await dbContext.SaveChangesAsync(ct);
        return true;
    }

    public async Task<int> RecordFailedOtpAttemptAsync(
        Guid challengeId,
        OtpPurpose purpose,
        int maxAttempts,
        DateTimeOffset utcNow,
        CancellationToken ct = default)
    {
        if (dbContext.Database.IsRelational())
        {
            var updated = await dbContext.OtpChallenges
                .Where(c => c.Id == challengeId
                            && c.Purpose == purpose
                            && c.ConsumedAt == null
                            && c.Attempts < maxAttempts
                            && c.ExpiresAt > utcNow)
                .ExecuteUpdateAsync(
                    setters => setters
                        .SetProperty(c => c.Attempts, c => c.Attempts + 1)
                        .SetProperty(c => c.ConsumedAt, c => c.Attempts + 1 >= maxAttempts ? utcNow : c.ConsumedAt)
                        .SetProperty(c => c.UpdatedAt, utcNow),
                    ct);

            DetachTrackedOtpChallenge(challengeId);
            return updated;
        }

        var challenge = await dbContext.OtpChallenges.FirstOrDefaultAsync(
            c => c.Id == challengeId
                 && c.Purpose == purpose
                 && c.ConsumedAt == null
                 && c.Attempts < maxAttempts
                 && c.ExpiresAt > utcNow,
            ct);

        if (challenge is null)
            return 0;

        challenge.IncrementAttempts();
        if (challenge.Attempts >= maxAttempts)
            challenge.MarkConsumed(utcNow);
        challenge.UpdatedAt = utcNow;
        await dbContext.SaveChangesAsync(ct);
        return 1;
    }

    public Task<bool> TryConsumeMfaChallengeAsync(
        Guid challengeId,
        int maxAttempts,
        DateTimeOffset utcNow,
        CancellationToken ct = default)
        => TryConsumeOtpChallengeAsync(challengeId, OtpPurpose.MfaChallenge, maxAttempts, utcNow, ct);

    public Task<int> RecordFailedMfaAttemptAsync(
        Guid challengeId,
        int maxAttempts,
        DateTimeOffset utcNow,
        CancellationToken ct = default)
        => RecordFailedOtpAttemptAsync(challengeId, OtpPurpose.MfaChallenge, maxAttempts, utcNow, ct);

    private void DetachTrackedOtpChallenge(Guid challengeId)
    {
        var tracked = dbContext.ChangeTracker.Entries<OtpChallenge>()
            .FirstOrDefault(e => e.Entity.Id == challengeId);
        if (tracked is not null)
            tracked.State = EntityState.Detached;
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
