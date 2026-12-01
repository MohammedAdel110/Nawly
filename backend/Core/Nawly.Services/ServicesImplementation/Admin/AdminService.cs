using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Nawly.Abstraction.IServices.Admin;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Notification;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Models.Engagement;
using Nawly.Domain.Models.Identity;
using Nawly.Domain.Models.Platform;
using Nawly.Services.Mapping.AuthMapping;
using Nawly.Services.Mapping.CourierMapping;
using Nawly.Services.Mapping.ProfileMapping;
using Nawly.Services.Mapping.StoreMapping;
using Nawly.Services.Specifications.AdminSpec;
using Nawly.Services.Specifications.AuthSpec;
using Nawly.Services.Specifications.CourierSpec;
using Nawly.Services.Specifications.OrderSpec;
using Nawly.Services.Specifications.StoreSpec;
using Nawly.Shared.Common.Pagination;
using Nawly.Shared.Common.Params.Admin;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Admin;
using Nawly.Shared.DTOs.Courier;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.EnumHelper.DeliveryEnums;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.StoreEnums;
using Nawly.Shared.EnumHelper.UserEnums;
using OrderEntity = Nawly.Domain.Models.Ordering.Order;
using StoreEntity = Nawly.Domain.Models.Catalog.Store;

namespace Nawly.Services.ServicesImplementation.Admin;

public sealed class AdminService(
    IUnitOfWork unitOfWork,
    UserManager<AppUser> userManager,
    ISessionRevocationCache sessionRevocationCache,
    ICurrentUser currentUser,
    IClock clock,
    IRealtimeNotifier realtimeNotifier) : IAdminService
{
    public async Task<Result<PlatformDashboardDto>> GetDashboardAsync(CancellationToken ct = default)
    {
        var cairoDate = clock.CairoDate;
        var todayStartUtc = new DateTimeOffset(cairoDate.Year, cairoDate.Month, cairoDate.Day, 0, 0, 0, clock.CairoNow.Offset).ToUniversalTime();

        var orderRepo = unitOfWork.GetRepository<OrderEntity, Guid>();
        var todayOrders = await orderRepo.GetAllWithSpecAsync(new CustomerOrdersCountSinceSpecification(null, todayStartUtc), ct);
        var todayGmv = decimal.Round(
            todayOrders.Where(o => o.Status is not (OrderStatus.Cancelled or OrderStatus.Rejected)).Sum(o => o.Total),
            2,
            MidpointRounding.AwayFromZero);

        var activeOrders = await orderRepo.GetCountAsync(new ActiveOrdersCountSpecification(), ct);
        var delayedOrders = await orderRepo.GetCountAsync(new DelayedOrdersCountSpecification(clock.UtcNow), ct);
        var pendingStores = await unitOfWork.GetRepository<StoreEntity, Guid>().GetCountAsync(new PendingStoresCountSpecification(), ct);
        var pendingCouriers = await unitOfWork.GetRepository<CourierProfile, Guid>().GetCountAsync(new PendingCouriersCountSpecification(), ct);
        var onlineCouriers = await unitOfWork.GetRepository<CourierProfile, Guid>().GetCountAsync(new OnlineCouriersCountSpecification(), ct);
        var openTickets = await unitOfWork.GetRepository<SupportTicket, Guid>().GetCountAsync(new OpenSupportTicketsCountSpecification(), ct);

        return Result.Success(new PlatformDashboardDto(
            todayOrders.Count,
            todayGmv,
            activeOrders,
            delayedOrders,
            pendingStores,
            pendingCouriers,
            onlineCouriers,
            openTickets));
    }

    public async Task<Result<PaginationResponse<AdminUserDto>>> GetUsersAsync(
        UserQueryParams queryParams,
        CancellationToken ct = default)
    {
        var repo = unitOfWork.GetRepository<AppUser, Guid>();
        HashSet<Guid>? roleUserIds = null;

        if (queryParams.Role.HasValue)
        {
            var roleName = queryParams.Role.Value.ToString();
            var usersInRole = await userManager.GetUsersInRoleAsync(roleName);
            roleUserIds = usersInRole.Select(u => u.Id).ToHashSet();
        }

        var users = await repo.GetAllWithSpecAsync(new UsersFilterSpecification(queryParams, roleUserIds), ct);
        var count = await repo.GetCountAsync(new UsersCountSpecification(queryParams, roleUserIds), ct);

        // Batch-resolve admin role memberships without N+1 GetRolesAsync per user row.
        var adminRoleLookup = new Dictionary<Guid, List<string>>();
        foreach (var adminRole in RoleNames.AdminRoles)
        {
            var members = await userManager.GetUsersInRoleAsync(adminRole);
            foreach (var m in members)
            {
                if (!adminRoleLookup.TryGetValue(m.Id, out var list))
                {
                    list = [];
                    adminRoleLookup[m.Id] = list;
                }
                list.Add(adminRole);
            }
        }

        var dtos = new List<AdminUserDto>(users.Count);
        foreach (var u in users)
        {
            adminRoleLookup.TryGetValue(u.Id, out var identityRoles);
            var roles = ResolveUserRoles(u, identityRoles ?? []);
            dtos.Add(u.ToAdminUserDto(roles));
        }

        return Result.Success(new PaginationResponse<AdminUserDto>(queryParams.PageIndex, queryParams.PageSize, count, dtos));
    }

    public async Task<Result> SuspendUserAsync(
        Guid adminUserId,
        Guid targetUserId,
        SuspendUserDto request,
        CancellationToken ct = default)
    {
        if (adminUserId == targetUserId)
            return Result.Failure(Error.Conflict("admin.cannot_suspend_self", "You cannot suspend your own account."));

        var repo = unitOfWork.GetRepository<AppUser, Guid>();
        var user = await repo.GetByIdAsync(targetUserId, ct);
        if (user is null)
            return Result.Failure(Error.NotFound("admin.user_not_found", "User not found."));

        var targetRoles = await userManager.GetRolesAsync(user);
        if (targetRoles.Any(RoleNames.IsAdminRole))
        {
            var actorRoles = currentUser.Roles;
            var actorIsSuper = actorRoles.Any(r => string.Equals(r, RoleNames.AdminSuper, StringComparison.OrdinalIgnoreCase))
                || (actorRoles.Count == 0 && await IsUserSuperAdminAsync(adminUserId));

            if (!actorIsSuper)
                return Result.Failure(Error.Forbidden("admin.cannot_suspend_admin", "Only Super Admins can suspend administrator accounts."));

            if (targetRoles.Any(r => string.Equals(r, RoleNames.AdminSuper, StringComparison.OrdinalIgnoreCase)))
            {
                var superAdmins = await userManager.GetUsersInRoleAsync(RoleNames.AdminSuper);
                var otherActiveSupers = superAdmins.Count(a => a.Id != targetUserId && a.Status == UserStatus.Active);
                if (otherActiveSupers == 0)
                    return Result.Failure(Error.Conflict("admin.last_super_admin", "Cannot suspend the last active Super Admin."));
            }
        }

        var previous = user.Status;
        user.Status = UserStatus.Suspended;
        user.UpdatedAt = clock.UtcNow;
        user.UpdatedBy = adminUserId.ToString();
        repo.Update(user);

        var tokenRepo = unitOfWork.GetRepository<RefreshToken, Guid>();
        var activeTokens = await tokenRepo.GetAllWithSpecAsync(new ActiveRefreshTokensByUserIdSpecification(targetUserId, clock.UtcNow), ct);
        foreach (var rt in activeTokens)
        {
            rt.Revoke("account_suspended", clock.UtcNow);
            tokenRepo.Update(rt);
        }

        var courierRepo = unitOfWork.GetRepository<CourierProfile, Guid>();
        var courierProfile = await courierRepo.GetByIdWithSpecAsync(new CourierByUserIdSpecification(targetUserId), ct);
        if (courierProfile is { IsOnline: true })
        {
            courierProfile.IsOnline = false;
            courierProfile.UpdatedAt = clock.UtcNow;
            courierRepo.Update(courierProfile);
        }

        await WriteAuditAsync(adminUserId, "SuspendUser", nameof(AppUser), user.Id.ToString(), previous.ToString(), request.Reason, ct);
        await unitOfWork.SaveChangesAsync(ct);

        sessionRevocationCache.MarkUserSuspended(targetUserId);
        sessionRevocationCache.RevokeUserTokensIssuedBefore(targetUserId, clock.UtcNow);

        return Result.Success();
    }

    public async Task<Result> ActivateUserAsync(Guid adminUserId, Guid targetUserId, CancellationToken ct = default)
    {
        var repo = unitOfWork.GetRepository<AppUser, Guid>();
        var user = await repo.GetByIdAsync(targetUserId, ct);
        if (user is null)
            return Result.Failure(Error.NotFound("admin.user_not_found", "User not found."));

        var previous = user.Status;
        user.Status = UserStatus.Active;
        user.UpdatedAt = clock.UtcNow;
        user.UpdatedBy = adminUserId.ToString();
        repo.Update(user);

        await WriteAuditAsync(adminUserId, "ActivateUser", nameof(AppUser), user.Id.ToString(), previous.ToString(), nameof(UserStatus.Active), ct);
        await unitOfWork.SaveChangesAsync(ct);

        sessionRevocationCache.ClearSuspension(targetUserId);
        return Result.Success();
    }

    public async Task<Result<StoreDetailsDto>> ReviewStoreApplicationAsync(
        Guid adminUserId,
        Guid storeId,
        ReviewApplicationDto request,
        CancellationToken ct = default)
    {
        var repo = unitOfWork.GetRepository<StoreEntity, Guid>();
        var store = await repo.GetByIdWithSpecAsync(new StoreWithDetailsSpecification(storeId, asNoTracking: false), ct);
        if (store is null)
            return Result.Failure<StoreDetailsDto>(Error.NotFound("store.not_found", "Store not found."));

        var previous = store.Status;
        if (request.Approved)
        {
            store.Status = StoreStatus.Active;
            store.ApprovedAt = clock.UtcNow;
            store.ApprovedBy = adminUserId;
            store.RejectionReason = null;
            if (request.CommissionRateOverride.HasValue)
                store.CommissionRate = Math.Clamp(request.CommissionRateOverride.Value, 0m, 1m);
        }
        else
        {
            store.Status = StoreStatus.Rejected;
            store.RejectionReason = request.RejectionReason?.Trim();
        }

        store.UpdatedAt = clock.UtcNow;
        store.UpdatedBy = adminUserId.ToString();
        repo.Update(store);

        await WriteAuditAsync(
            adminUserId,
            request.Approved ? "ApproveStore" : "RejectStore",
            nameof(StoreEntity),
            store.Id.ToString(),
            previous.ToString(),
            store.Status.ToString(),
            ct);

        await unitOfWork.SaveChangesAsync(ct);

        var now = clock.UtcNow;
        var cairoTime = clock.CairoLocalTime;
        var cairoDay = clock.CairoDayOfWeek;
        await realtimeNotifier.NotifyStoreAvailabilityChangedAsync(
            store.ToAvailabilityChangedDto(cairoTime, cairoDay, now),
            ct);

        return Result.Success(store.ToDetailsDto(cairoTime, cairoDay, now));
    }

    public async Task<Result<CourierProfileDto>> ReviewCourierApplicationAsync(
        Guid adminUserId,
        Guid courierId,
        ReviewApplicationDto request,
        CancellationToken ct = default)
    {
        var repo = unitOfWork.GetRepository<CourierProfile, Guid>();
        var courier = await repo.GetByIdWithSpecAsync(new CourierByIdWithUserSpecification(courierId), ct);
        if (courier is null || courier.IsDeleted)
            return Result.Failure<CourierProfileDto>(Error.NotFound("courier.not_found", "Courier profile not found."));

        var previous = courier.Status;
        if (request.Approved)
        {
            courier.Status = CourierStatus.Approved;
            courier.RejectionReason = null;
        }
        else
        {
            courier.Status = CourierStatus.Rejected;
            courier.RejectionReason = request.RejectionReason?.Trim();
        }

        courier.UpdatedAt = clock.UtcNow;
        courier.UpdatedBy = adminUserId.ToString();
        repo.Update(courier);

        await WriteAuditAsync(
            adminUserId,
            request.Approved ? "ApproveCourier" : "RejectCourier",
            nameof(CourierProfile),
            courier.Id.ToString(),
            previous.ToString(),
            courier.Status.ToString(),
            ct);

        await unitOfWork.SaveChangesAsync(ct);
        return Result.Success(courier.ToDto());
    }

    public async Task<Result<IReadOnlyList<SystemSettingDto>>> GetSystemSettingsAsync(CancellationToken ct = default)
    {
        var settings = await unitOfWork
            .GetRepository<SystemSetting, Guid>()
            .GetAllWithSpecAsync(new SystemSettingsSpecification(), ct);

        return Result.Success<IReadOnlyList<SystemSettingDto>>(
            settings
                .Where(s => !s.Key.StartsWith("order.daily_seq.", StringComparison.OrdinalIgnoreCase))
                .Select(s => s.ToDto())
                .ToList());
    }

    public async Task<Result<SystemSettingDto>> UpsertSystemSettingAsync(
        Guid adminUserId,
        SystemSettingDto request,
        CancellationToken ct = default)
    {
        var repo = unitOfWork.GetRepository<SystemSetting, Guid>();
        var existing = await repo.GetByIdWithSpecAsync(new SystemSettingsSpecification(request.Key.Trim()), ct);

        if (existing is null)
        {
            existing = new SystemSetting
            {
                Key = request.Key.Trim(),
                Value = request.Value,
                Type = request.Type,
                Description = request.Description,
                CreatedAt = clock.UtcNow,
                CreatedBy = adminUserId.ToString()
            };
            await repo.AddAsync(existing, ct);
            await WriteAuditAsync(adminUserId, "CreateSetting", nameof(SystemSetting), existing.Key, null, request.Value, ct);
        }
        else
        {
            var oldValue = existing.Value;
            existing.Value = request.Value;
            existing.Type = request.Type;
            existing.Description = request.Description;
            existing.UpdatedAt = clock.UtcNow;
            existing.UpdatedBy = adminUserId.ToString();
            repo.Update(existing);
            await WriteAuditAsync(adminUserId, "UpdateSetting", nameof(SystemSetting), existing.Key, oldValue, request.Value, ct);
        }

        await unitOfWork.SaveChangesAsync(ct);
        return Result.Success(existing.ToDto());
    }

    public async Task<Result<PaginationResponse<AuditLogDto>>> GetAuditLogsAsync(
        AuditLogQueryParams queryParams,
        CancellationToken ct = default)
    {
        var repo = unitOfWork.GetRepository<AuditLog, Guid>();
        var items = await repo.GetAllWithSpecAsync(new AuditLogsFilterSpecification(queryParams), ct);
        var count = await repo.GetCountAsync(new AuditLogsCountSpecification(queryParams), ct);

        return Result.Success(new PaginationResponse<AuditLogDto>(
            queryParams.PageIndex,
            queryParams.PageSize,
            count,
            items.Select(l => l.ToDto()).ToList()));
    }

    private static IReadOnlyList<string> ResolveUserRoles(AppUser user, IEnumerable<string> identityRoles)
    {
        var set = new HashSet<string>(identityRoles, StringComparer.Ordinal);
        if (user.CustomerProfile is not null && !user.CustomerProfile.IsDeleted)
            set.Add(RoleNames.Customer);
        if (user.CourierProfile is not null && !user.CourierProfile.IsDeleted)
            set.Add(RoleNames.Courier);

        foreach (var assignment in user.StoreStaffAssignments.Where(s => !s.IsDeleted && s.IsActive))
        {
            set.Add(assignment.StoreRole == StoreRole.Owner ? RoleNames.StoreOwner : RoleNames.StoreStaff);
        }

        return set.ToList();
    }

    private async Task<bool> IsUserSuperAdminAsync(Guid userId)
    {
        var actor = await userManager.FindByIdAsync(userId.ToString());
        return actor is not null && await userManager.IsInRoleAsync(actor, RoleNames.AdminSuper);
    }

    private Task WriteAuditAsync(
        Guid adminUserId,
        string action,
        string entityType,
        string entityId,
        string? oldVal,
        string? newVal,
        CancellationToken ct)
        => ServiceHelpers.WriteAuditLogAsync(unitOfWork, clock, currentUser, adminUserId, action, entityType, entityId, oldVal, newVal, ct);
}
