using Microsoft.AspNetCore.Identity;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Profile;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Models.Identity;
using Nawly.Services.Mapping.AddressMapping;
using Nawly.Services.Mapping.ProfileMapping;
using Nawly.Services.Specifications.AuthSpec;
using Nawly.Services.Specifications.OrderSpec;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Profile;
using Nawly.Shared.EnumHelper.UserEnums;
using AddressEntity = Nawly.Domain.Models.Geography.Address;
using OrderEntity = Nawly.Domain.Models.Ordering.Order;

namespace Nawly.Services.ServicesImplementation.Profile;

public sealed class ProfileService(
    IUnitOfWork unitOfWork,
    UserManager<AppUser> userManager,
    ICurrentUser currentUser,
    IClock clock,
    ISessionRevocationCache? sessionRevocationCache = null) : IProfileService
{
    public async Task<Result<ProfileDto>> GetProfileAsync(Guid userId, CancellationToken ct = default)
    {
        var user = await unitOfWork.GetRepository<AppUser, Guid>().GetByIdAsync(userId, ct);
        if (user is null || user.Status == UserStatus.Deleted)
            return Result.Failure<ProfileDto>(Error.NotFound("profile.not_found", "User profile not found."));

        var roles = currentUser.UserId == userId
            ? currentUser.Roles.ToList()
            : [];

        return Result.Success(user.ToProfileDto(roles));
    }

    public async Task<Result<ProfileDto>> UpdateProfileAsync(Guid userId, UpdateProfileDto request, CancellationToken ct = default)
    {
        var userRepo = unitOfWork.GetRepository<AppUser, Guid>();
        var user = await userRepo.GetByIdAsync(userId, ct);
        if (user is null || user.Status == UserStatus.Deleted)
            return Result.Failure<ProfileDto>(Error.NotFound("profile.not_found", "User profile not found."));

        var newEmail = string.IsNullOrWhiteSpace(request.Email) ? null : request.Email.Trim();
        if (newEmail is not null && !string.Equals(user.Email, newEmail, StringComparison.OrdinalIgnoreCase))
        {
            var emailOwner = await userManager.FindByEmailAsync(newEmail);
            if (emailOwner is not null && emailOwner.Id != user.Id)
            {
                return Result.Failure<ProfileDto>(
                    Error.Conflict("profile.email_already_used", "This email address is already linked to another account."));
            }
        }

        user.FullName = request.FullName.Trim();
        user.Email = newEmail;
        user.NormalizedEmail = user.Email is null
            ? null
            : (userManager.NormalizeEmail(user.Email) ?? user.Email.ToUpperInvariant());
        user.PreferredLanguage = request.PreferredLanguage;
        user.UpdatedAt = clock.UtcNow;

        userRepo.Update(user);
        await unitOfWork.SaveChangesAsync(ct);

        var roles = currentUser.UserId == userId
            ? currentUser.Roles.ToList()
            : [];

        return Result.Success(user.ToProfileDto(roles));
    }

    public async Task<Result<UserDataExportDto>> ExportUserDataAsync(Guid userId, CancellationToken ct = default)
    {
        var user = await unitOfWork.GetRepository<AppUser, Guid>().GetByIdAsync(userId, ct);
        if (user is null || user.Status == UserStatus.Deleted)
            return Result.Failure<UserDataExportDto>(Error.NotFound("profile.not_found", "User profile not found."));

        var customer = await ServiceHelpers.ResolveCustomerProfileAsync(unitOfWork, userId, ct);
        var addresses = customer is null
            ? []
            : await unitOfWork.GetRepository<AddressEntity, Guid>().GetAllWithSpecAsync(new AddressesByCustomerSpecification(customer.Id), ct);

        var completedCount = customer is null
            ? 0
            : await unitOfWork.GetRepository<OrderEntity, Guid>().GetCountAsync(new CustomerCompletedOrdersCountSpecification(customer.Id), ct);

        var roles = currentUser.UserId == userId
            ? currentUser.Roles.ToList()
            : [];

        var export = new UserDataExportDto(
            user.ToProfileDto(roles),
            addresses.Select(a => a.ToDto()).ToList(),
            completedCount,
            clock.UtcNow);

        return Result.Success(export);
    }

    public async Task<Result> RequestAccountDeletionAsync(Guid userId, CancellationToken ct = default)
    {
        var userRepo = unitOfWork.GetRepository<AppUser, Guid>();
        var user = await userRepo.GetByIdAsync(userId, ct);
        if (user is null || user.Status == UserStatus.Deleted)
            return Result.Failure(Error.NotFound("profile.not_found", "User profile not found."));

        user.Status = UserStatus.PendingDeletion;
        user.UpdatedAt = clock.UtcNow;
        userRepo.Update(user);

        var tokenRepo = unitOfWork.GetRepository<RefreshToken, Guid>();
        var activeTokens = await tokenRepo.GetAllWithSpecAsync(new ActiveRefreshTokensByUserIdSpecification(userId, clock.UtcNow), ct);
        foreach (var rt in activeTokens)
        {
            rt.Revoke("AccountDeletionRequested", clock.UtcNow);
            tokenRepo.Update(rt);
        }

        sessionRevocationCache?.MarkUserSuspended(userId);

        await unitOfWork.SaveChangesAsync(ct);
        return Result.Success();
    }

    public async Task<Result> ChangePasswordAsync(Guid userId, ChangePasswordDto request, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(request.NewPassword))
            return Result.Failure(Error.Validation("profile.weak_password", "New password is required."));

        var txResult = await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            var txNow = clock.UtcNow;
            var user = await userManager.FindByIdAsync(userId.ToString());
            if (user is null || user.Status == UserStatus.Deleted)
                return Result.Failure(Error.NotFound("profile.not_found", "User profile not found."));

            var hasPassword = await userManager.HasPasswordAsync(user);
            IdentityResult passwordResult;
            if (hasPassword)
            {
                if (string.IsNullOrEmpty(request.CurrentPassword))
                    return Result.Failure(Error.Unauthorized("auth.invalid_credentials", "Current password is incorrect."));

                passwordResult = await userManager.ChangePasswordAsync(user, request.CurrentPassword, request.NewPassword);
            }
            else
            {
                passwordResult = await userManager.AddPasswordAsync(user, request.NewPassword);
            }

            if (!passwordResult.Succeeded)
            {
                if (passwordResult.Errors.Any(e => string.Equals(e.Code, nameof(IdentityErrorDescriber.PasswordMismatch), StringComparison.Ordinal)))
                    return Result.Failure(Error.Unauthorized("auth.invalid_credentials", "Current password is incorrect."));

                return Result.Failure(Error.Validation(
                    "profile.weak_password",
                    string.Join("; ", passwordResult.Errors.Select(e => e.Description))));
            }

            if (!hasPassword)
            {
                var stampResult = await userManager.UpdateSecurityStampAsync(user);
                if (!stampResult.Succeeded)
                {
                    return Result.Failure(Error.Validation(
                        "profile.password_change_failed",
                        string.Join("; ", stampResult.Errors.Select(e => e.Description))));
                }
            }

            user.UpdatedAt = txNow;
            var updateResult = await userManager.UpdateAsync(user);
            if (!updateResult.Succeeded)
            {
                return Result.Failure(Error.Validation(
                    "profile.password_change_failed",
                    string.Join("; ", updateResult.Errors.Select(e => e.Description))));
            }

            var tokenRepo = unitOfWork.GetRepository<RefreshToken, Guid>();
            var activeTokens = await tokenRepo.GetAllWithSpecAsync(new ActiveRefreshTokensByUserIdSpecification(userId, txNow), token);
            foreach (var rt in activeTokens)
            {
                rt.Revoke("PasswordChanged", txNow);
                tokenRepo.Update(rt);
            }

            await unitOfWork.SaveChangesAsync(token);
            return Result.Success();
        }, ct);

        if (txResult.IsFailure)
            return txResult;

        sessionRevocationCache?.RevokeUserTokensIssuedBefore(userId, clock.UtcNow);
        return Result.Success();
    }
}
