using System.Globalization;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Domain.Contracts.SpecificationPattern.BaseSpec;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Models.Identity;
using Nawly.Domain.Models.Platform;
using Nawly.Services.Specifications.AdminSpec;
using Nawly.Services.Specifications.OrderSpec;

namespace Nawly.Services.ServicesImplementation;

internal static class ServiceHelpers
{
    private static readonly PasswordHasher<AppUser> PasswordHasher = new();
    private static readonly Lazy<AppUser> DummyPasswordUser = new(() =>
    {
        var user = new AppUser { Id = Guid.Empty, UserName = "dummy-timing-guard" };
        user.PasswordHash = PasswordHasher.HashPassword(user, "Nawly-Timing-Equalizer-Dummy-Password-2026!");
        return user;
    });

    public static async Task<CustomerProfile> ResolveOrCreateCustomerProfileAsync(
        IUnitOfWork unitOfWork,
        Guid userId,
        CancellationToken ct)
    {
        var repo = unitOfWork.GetRepository<CustomerProfile, Guid>();
        var existing = await repo.GetByIdWithSpecAsync(new CustomerProfileByUserIdSpecification(userId), ct);
        if (existing is not null)
            return existing;

        var profile = new CustomerProfile { UserId = userId };
        await repo.AddAsync(profile, ct);
        await unitOfWork.SaveChangesAsync(ct);
        return profile;
    }

    public static async Task<CustomerProfile?> ResolveCustomerProfileAsync(
        IUnitOfWork unitOfWork,
        Guid userId,
        CancellationToken ct)
    {
        var repo = unitOfWork.GetRepository<CustomerProfile, Guid>();
        return await repo.GetByIdWithSpecAsync(new CustomerProfileByUserIdSpecification(userId), ct);
    }

    public static string HashPassword(AppUser user, string password)
        => PasswordHasher.HashPassword(user, password);

    public static bool VerifyPassword(AppUser user, string password)
    {
        if (string.IsNullOrWhiteSpace(user.PasswordHash) || string.IsNullOrEmpty(password))
            return false;

        var result = PasswordHasher.VerifyHashedPassword(user, user.PasswordHash, password);
        return result is PasswordVerificationResult.Success or PasswordVerificationResult.SuccessRehashNeeded;
    }

    public static void EqualizePasswordVerificationTiming(string password)
    {
        var dummy = DummyPasswordUser.Value;
        _ = PasswordHasher.VerifyHashedPassword(dummy, dummy.PasswordHash!, password ?? string.Empty);
    }

    public static string GenerateSlug(string source)
    {
        var sb = new StringBuilder(source.Length);
        var prevHyphen = false;

        foreach (var ch in source.Trim().ToLowerInvariant())
        {
            if (char.IsAsciiLetterOrDigit(ch))
            {
                sb.Append(ch);
                prevHyphen = false;
            }
            else if (!prevHyphen && sb.Length > 0)
            {
                sb.Append('-');
                prevHyphen = true;
            }
        }

        var clean = sb.ToString().Trim('-');
        if (string.IsNullOrWhiteSpace(clean))
            clean = "store";

        var suffix = Guid.NewGuid().ToString("N")[..6];
        return $"{clean}-{suffix}";
    }

    public static async Task<decimal> GetDecimalSettingAsync(
        IUnitOfWork unitOfWork,
        string key,
        decimal fallback,
        CancellationToken ct)
    {
        var setting = await unitOfWork
            .GetRepository<SystemSetting, Guid>()
            .GetByIdWithSpecAsync(new SystemSettingsSpecification(key), ct);

        return setting is not null && decimal.TryParse(setting.Value?.Trim(), NumberStyles.Number, CultureInfo.InvariantCulture, out var parsed)
            ? parsed
            : fallback;
    }

    public static async Task<int> GetIntSettingAsync(
        IUnitOfWork unitOfWork,
        string key,
        int fallback,
        CancellationToken ct)
    {
        var setting = await unitOfWork
            .GetRepository<SystemSetting, Guid>()
            .GetByIdWithSpecAsync(new SystemSettingsSpecification(key), ct);

        return setting is not null && int.TryParse(setting.Value?.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed) && parsed > 0
            ? parsed
            : fallback;
    }

    public static async Task<bool> GetBoolSettingAsync(
        IUnitOfWork unitOfWork,
        string key,
        bool fallback,
        CancellationToken ct)
    {
        var setting = await unitOfWork
            .GetRepository<SystemSetting, Guid>()
            .GetByIdWithSpecAsync(new SystemSettingsSpecification(key), ct);

        return setting is not null && bool.TryParse(setting.Value, out var parsed)
            ? parsed
            : fallback;
    }

    public static async Task WriteAuditLogAsync(
        IUnitOfWork unitOfWork,
        IClock clock,
        ICurrentUser? currentUser,
        Guid actorUserId,
        string action,
        string entityType,
        string entityId,
        string? oldVal,
        string? newVal,
        CancellationToken ct)
    {
        var resolvedRole = currentUser?.Roles is { Count: > 0 } roles
            ? string.Join(",", roles)
            : "Admin";

        if (resolvedRole.Length > 60)
            resolvedRole = resolvedRole[..60];

        await unitOfWork.GetRepository<AuditLog, Guid>().AddAsync(new AuditLog
        {
            UserId = actorUserId,
            Role = resolvedRole,
            Action = action,
            EntityType = entityType,
            EntityId = entityId,
            OldValuesJson = NormalizeJsonColumn(oldVal),
            NewValuesJson = NormalizeJsonColumn(newVal),
            IpAddress = currentUser?.IpAddress,
            UserAgent = currentUser?.UserAgent,
            CorrelationId = currentUser?.CorrelationId,
            At = clock.UtcNow,
            CreatedAt = clock.UtcNow
        }, ct);
    }

    public static string? NormalizeJsonColumn(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
            return null;

        var trimmed = raw.Trim();
        if (trimmed.StartsWith('{') || trimmed.StartsWith('['))
        {
            try
            {
                using var _ = JsonDocument.Parse(trimmed);
                return trimmed;
            }
            catch (JsonException)
            {
                // Fall through and wrap as string value object
            }
        }

        return JsonSerializer.Serialize(new { value = raw });
    }
}

internal sealed class UserByPhoneSpecification(string e164Phone)
    : BaseSpecifications<AppUser, Guid>(u => u.PhoneNumber == e164Phone);
