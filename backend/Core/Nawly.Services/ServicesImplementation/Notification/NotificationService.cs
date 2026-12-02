using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Logging;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Notification;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Models.Engagement;
using Nawly.Domain.Models.Identity;
using Nawly.Services.Mapping.NotificationMapping;
using Nawly.Services.ServicesImplementation.Notification.StrategyPattern;
using Nawly.Services.Specifications.AdminSpec;
using Nawly.Services.Specifications.NotificationSpec;
using Nawly.Shared.Common.Pagination;
using Nawly.Shared.Common.Params.Notification;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Notification;
using Nawly.Shared.EnumHelper.NotificationEnums;
using Nawly.Shared.EnumHelper.StoreEnums;
using Nawly.Shared.EnumHelper.UserEnums;
using NotificationEntity = Nawly.Domain.Models.Engagement.Notification;

namespace Nawly.Services.ServicesImplementation.Notification;

public sealed class NotificationService(
    IUnitOfWork unitOfWork,
    IEnumerable<INotificationStrategy> strategies,
    ICurrentUser currentUser,
    IClock clock,
    UserManager<AppUser>? userManager = null,
    ILogger<NotificationService>? logger = null) : INotificationService
{
    public async Task<Result<PaginationResponse<NotificationDto>>> GetUserNotificationsAsync(
        Guid userId,
        NotificationQueryParams queryParams,
        CancellationToken ct = default)
    {
        var repo = unitOfWork.GetRepository<NotificationEntity, Guid>();
        var items = await repo.GetAllWithSpecAsync(new UserNotificationsSpecification(userId, queryParams), ct);
        var count = await repo.GetCountAsync(new UserNotificationsCountSpecification(userId, queryParams.UnreadOnly == true), ct);

        return Result.Success(new PaginationResponse<NotificationDto>(
            queryParams.PageIndex,
            queryParams.PageSize,
            count,
            items.Select(n => n.ToDto()).ToList()));
    }

    public async Task<Result<int>> GetUnreadCountAsync(Guid userId, CancellationToken ct = default)
    {
        var count = await unitOfWork
            .GetRepository<NotificationEntity, Guid>()
            .GetCountAsync(new UserNotificationsCountSpecification(userId, unreadOnly: true), ct);

        return Result.Success(count);
    }

    public async Task<Result> MarkAsReadAsync(Guid userId, Guid notificationId, CancellationToken ct = default)
    {
        var repo = unitOfWork.GetRepository<NotificationEntity, Guid>();
        var notification = await repo.GetByIdAsync(notificationId, ct);
        if (notification is null || notification.IsDeleted || notification.UserId != userId)
            return Result.Failure(Error.NotFound("notification.not_found", "Notification not found."));

        notification.MarkAsRead(clock.UtcNow);
        repo.Update(notification);
        await unitOfWork.SaveChangesAsync(ct);
        return Result.Success();
    }

    public async Task<Result> MarkAllAsReadAsync(Guid userId, CancellationToken ct = default)
    {
        var repo = unitOfWork.GetRepository<NotificationEntity, Guid>();
        var unread = await repo.GetAllWithSpecAsync(new UnreadNotificationsSpecification(userId), ct);
        if (unread.Count == 0)
            return Result.Success();

        foreach (var item in unread)
        {
            item.MarkAsRead(clock.UtcNow);
            repo.Update(item);
        }

        await unitOfWork.SaveChangesAsync(ct);
        return Result.Success();
    }

    public async Task<Result> SaveWebPushSubscriptionAsync(
        Guid userId,
        WebPushSubscriptionDto request,
        CancellationToken ct = default)
    {
        var repo = unitOfWork.GetRepository<WebPushSubscription, Guid>();
        var existing = await repo.GetByIdWithSpecAsync(new UserWebPushSubscriptionsSpecification(userId, request.Endpoint), ct);

        if (existing is null)
        {
            await repo.AddAsync(new WebPushSubscription
            {
                UserId = userId,
                Endpoint = request.Endpoint,
                P256dh = request.P256dh,
                Auth = request.Auth,
                UserAgent = request.UserAgent,
                LastUsedAt = clock.UtcNow,
                CreatedAt = clock.UtcNow
            }, ct);
        }
        else
        {
            existing.P256dh = request.P256dh;
            existing.Auth = request.Auth;
            existing.UserAgent = request.UserAgent;
            existing.LastUsedAt = clock.UtcNow;
            repo.Update(existing);
        }

        await unitOfWork.SaveChangesAsync(ct);
        return Result.Success();
    }

    public async Task<Result> RemoveWebPushSubscriptionAsync(Guid userId, string endpoint, CancellationToken ct = default)
    {
        var repo = unitOfWork.GetRepository<WebPushSubscription, Guid>();
        var existing = await repo.GetByIdWithSpecAsync(new UserWebPushSubscriptionsSpecification(userId, endpoint), ct);
        if (existing is null)
            return Result.Success();

        existing.IsDeleted = true;
        existing.DeletedAt = clock.UtcNow;
        repo.Update(existing);
        await unitOfWork.SaveChangesAsync(ct);
        return Result.Success();
    }

    public async Task<Result> SendToUserAsync(
        Guid userId,
        NotificationType type,
        string title,
        string body,
        NotificationChannelFlags channels,
        string? dataJson = null,
        CancellationToken ct = default)
    {
        var executed = false;
        var succeededCount = 0;
        Error? lastError = null;

        foreach (var strategy in strategies)
        {
            if (channels.HasFlag(strategy.Channel))
            {
                executed = true;
                var strategyResult = await strategy.SendAsync(userId, type, title, body, dataJson, ct);
                if (strategyResult.IsFailure)
                {
                    lastError = strategyResult.Error;
                    logger?.LogWarning(
                        "Notification delivery failed on channel {Channel} for user {UserId} ({Type}): {ErrorCode} - {ErrorMessage}",
                        strategy.Channel,
                        userId,
                        type,
                        strategyResult.Error.Code,
                        strategyResult.Error.Message);
                }
                else
                {
                    succeededCount++;
                }
            }
        }

        if (executed && succeededCount == 0 && lastError is not null)
            return Result.Failure(lastError);

        if (!executed && channels.HasFlag(NotificationChannelFlags.InApp))
        {
            var repo = unitOfWork.GetRepository<NotificationEntity, Guid>();
            await repo.AddAsync(new NotificationEntity
            {
                UserId = userId,
                Type = type,
                Title = title,
                Body = body,
                DataJson = InAppNotificationStrategy.NormalizeDataJson(dataJson),
                Channels = NotificationChannelFlags.InApp,
                CreatedAt = clock.UtcNow
            }, ct);
            await unitOfWork.SaveChangesAsync(ct);
        }

        return Result.Success();
    }

    public async Task<Result<int>> BroadcastAsync(
        Guid adminUserId,
        BroadcastNotificationDto request,
        CancellationToken ct = default)
    {
        if (request.TargetRole is { } invalidRole && !Enum.IsDefined(invalidRole))
        {
            return Result.Failure<int>(Error.Validation(
                "notification.invalid_target_role",
                $"Unsupported target role '{invalidRole}'."));
        }

        List<AppUser> targets;
        if (request.TargetRole is UserRole targetRole)
        {
            if (targetRole is UserRole.AdminSuper or UserRole.AdminOperations or UserRole.AdminFinance or UserRole.AdminSupport)
            {
                targets = userManager is not null
                    ? (await userManager.GetUsersInRoleAsync(targetRole.ToString()))
                        .Where(u => u.Status == UserStatus.Active)
                        .ToList()
                    : [];
            }
            else
            {
                var users = await unitOfWork
                    .GetRepository<AppUser, Guid>()
                    .GetAllWithSpecAsync(new BroadcastTargetUsersSpecification(), ct);

                HashSet<Guid>? roleUserIds = null;
                if (userManager is not null)
                {
                    roleUserIds = (await userManager.GetUsersInRoleAsync(targetRole.ToString()))
                        .Where(u => u.Status == UserStatus.Active)
                        .Select(u => u.Id)
                        .ToHashSet();
                }

                bool MatchesRole(AppUser u) => roleUserIds is null || roleUserIds.Contains(u.Id);

                targets = targetRole switch
                {
                    UserRole.Courier => users
                        .Where(u => u.Status == UserStatus.Active && MatchesRole(u) && u.CourierProfile is { IsDeleted: false })
                        .ToList(),
                    UserRole.Customer => users
                        .Where(u => u.Status == UserStatus.Active && MatchesRole(u) && u.CustomerProfile is { IsDeleted: false })
                        .ToList(),
                    UserRole.StoreOwner => users
                        .Where(u => u.Status == UserStatus.Active && MatchesRole(u) && u.StoreStaffAssignments.Any(s => s.IsActive && !s.IsDeleted && s.StoreRole == StoreRole.Owner))
                        .ToList(),
                    UserRole.StoreStaff => users
                        .Where(u => u.Status == UserStatus.Active && MatchesRole(u) && u.StoreStaffAssignments.Any(s => s.IsActive && !s.IsDeleted && s.StoreRole != StoreRole.Owner))
                        .ToList(),
                    _ => []
                };
            }
        }
        else
        {
            var users = await unitOfWork
                .GetRepository<AppUser, Guid>()
                .GetAllWithSpecAsync(new BroadcastTargetUsersSpecification(), ct);

            targets = users
                .Where(u => u.Status == UserStatus.Active)
                .ToList();
        }

        var cleanTitle = request.Title.Trim();
        var cleanBody = request.Body.Trim();
        var normalizedDataJson = InAppNotificationStrategy.NormalizeDataJson(request.DataJson);

        if (request.Channels.HasFlag(NotificationChannelFlags.InApp) && targets.Count > 0)
        {
            var notifRepo = unitOfWork.GetRepository<NotificationEntity, Guid>();
            var batch = targets.Select(u => new NotificationEntity
            {
                UserId = u.Id,
                Type = NotificationType.SystemBroadcast,
                Title = cleanTitle,
                Body = cleanBody,
                DataJson = normalizedDataJson,
                Channels = request.Channels,
                CreatedAt = clock.UtcNow
            }).ToList();

            await notifRepo.AddRangeAsync(batch, ct);
        }

        var externalChannels = request.Channels & ~NotificationChannelFlags.InApp;
        if (externalChannels != NotificationChannelFlags.None)
        {
            foreach (var user in targets)
            {
                await SendToUserAsync(
                    user.Id,
                    NotificationType.SystemBroadcast,
                    cleanTitle,
                    cleanBody,
                    externalChannels,
                    normalizedDataJson,
                    ct);
            }
        }

        await ServiceHelpers.WriteAuditLogAsync(
            unitOfWork,
            clock,
            currentUser,
            adminUserId,
            "BroadcastNotification",
            nameof(NotificationEntity),
            $"count:{targets.Count}",
            null,
            cleanTitle,
            ct);

        await unitOfWork.SaveChangesAsync(ct);
        return Result.Success(targets.Count);
    }
}
