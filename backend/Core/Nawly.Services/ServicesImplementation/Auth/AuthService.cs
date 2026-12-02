using System.Security.Cryptography;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Logging;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Sms;
using Nawly.Abstraction.IServices.Token;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Models.Catalog;
using Nawly.Domain.Models.Identity;
using Nawly.Domain.ValueObjects;
using Nawly.Services.Specifications.AuthSpec;
using Nawly.Services.Specifications.CourierSpec;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Auth.Login;
using Nawly.Shared.DTOs.Auth.Otp;
using Nawly.Shared.DTOs.Auth.Token;
using Nawly.Shared.EnumHelper.StoreEnums;
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Services.ServicesImplementation.Auth;

public sealed class AuthService(
    UserManager<AppUser> userManager,
    IUnitOfWork unitOfWork,
    ITokenService tokenService,
    ISmsSender smsSender,
    IClock clock,
    SecretCodeProtector secretCodeProtector,
    ISessionRevocationCache? sessionRevocationCache = null,
    ICurrentUser? currentUser = null,
    IAuthRepository? authRepository = null,
    ILogger<AuthService>? logger = null) : IAuthService
{
    public const int MaxMfaChallengeAttempts = 3;

    private const int OtpCooldownSeconds = 60;
    private const int OtpExpiryMinutes = 5;
    private const int MaxOtpPerPhoneWindow = 5;
    private const int MfaChallengeExpiryMinutes = 5;
    private static readonly TimeSpan OtpPhoneWindow = TimeSpan.FromMinutes(15);

    private static Error GenericInvalidCredentialsError()
        => Error.Unauthorized("auth.invalid_credentials", "Invalid credentials.");

    private static Error GenericInvalidOtpCredentialsError()
        => Error.Unauthorized("auth.invalid_credentials", "Invalid credentials or verification code.");

    public async Task<Result<RequestOtpResponseDto>> RequestOtpAsync(RequestOtpDto request, CancellationToken ct = default)
    {
        if (request.Purpose == OtpPurpose.MfaChallenge)
            return Result.Failure<RequestOtpResponseDto>(Error.Validation("auth.invalid_otp_purpose", "Unsupported OTP purpose."));

        if (!PhoneNumber.TryParseEgyptianMobile(request.PhoneNumber, out var parsed) || parsed is null)
            return Result.Failure<RequestOtpResponseDto>(Error.Validation("auth.invalid_phone", "Phone number must be a valid Egyptian mobile number."));

        var normalized = parsed.Value;
        var otpRepo = unitOfWork.GetRepository<OtpChallenge, Guid>();

        var recentCount = await otpRepo.GetCountAsync(
            new RecentOtpChallengesCountSpecification(normalized, clock.UtcNow - OtpPhoneWindow),
            ct);

        if (recentCount >= MaxOtpPerPhoneWindow)
        {
            return Result.Failure<RequestOtpResponseDto>(
                Error.TooManyRequests("auth.otp_rate_limited", "Too many verification codes requested for this mobile number. Please wait 15 minutes."));
        }

        var existingChallenge = await otpRepo.GetByIdWithSpecAsync(new LatestOtpChallengeSpecification(normalized, request.Purpose), ct);
        if (existingChallenge is not null && !existingChallenge.IsConsumed && (clock.UtcNow - existingChallenge.CreatedAt).TotalSeconds < OtpCooldownSeconds)
            return Result.Failure<RequestOtpResponseDto>(Error.Unprocessable("auth.otp_cooldown", "Please wait before requesting another verification code."));

        var userRepo = unitOfWork.GetRepository<AppUser, Guid>();
        var existingUser = await userRepo.GetByIdWithSpecAsync(new UserByPhoneOrEmailSpecification(normalized), ct);

        var shouldDispatchSms = request.Purpose is OtpPurpose.Register or OtpPurpose.PhoneChange
            ? existingUser is null
            : existingUser is not null && existingUser.Status == UserStatus.Active;

        if (shouldDispatchSms && request.Purpose == OtpPurpose.Login && existingUser is not null)
        {
            var userRoles = await userManager.GetRolesAsync(existingUser);
            if (userRoles.Any(RoleNames.IsAdminRole))
                shouldDispatchSms = false;
        }

        var code = RandomNumberGenerator.GetInt32(100000, 1000000).ToString();
        var codeHash = secretCodeProtector.HashSecretCode(code);
        var expiresAt = clock.UtcNow.AddMinutes(OtpExpiryMinutes);

        if (!shouldDispatchSms)
        {
            // Persist a non-verifiable decoy challenge so cooldown and rate-limit windows behave
            // identically without disclosing whether the phone number is registered or suspended.
            var decoyChallenge = new OtpChallenge
            {
                PhoneNumber = normalized,
                Purpose = request.Purpose,
                CodeHash = codeHash,
                Attempts = OtpChallenge.MaxAllowedAttempts,
                RequestIp = currentUser?.IpAddress,
                ExpiresAt = expiresAt,
                CreatedAt = clock.UtcNow
            };

            await otpRepo.AddAsync(decoyChallenge, ct);
            await unitOfWork.SaveChangesAsync(ct);

            return Result.Success(new RequestOtpResponseDto(expiresAt, OtpCooldownSeconds));
        }

        var templateName = request.Purpose switch
        {
            OtpPurpose.Register => "otp_register",
            OtpPurpose.PasswordReset => "otp_password_reset",
            _ => "otp_login"
        };

        var smsResult = await smsSender.SendAsync(
            normalized,
            templateName,
            new Dictionary<string, string> { ["code"] = code },
            request.Purpose.ToString(),
            ct);

        if (smsResult.IsFailure)
        {
            logger?.LogError(
                "Failed to dispatch OTP SMS for purpose {Purpose}: {ErrorCode} - {ErrorMessage}",
                request.Purpose,
                smsResult.Error.Code,
                smsResult.Error.Message);

            return Result.Failure<RequestOtpResponseDto>(
                Error.ServiceUnavailable("sms.delivery_failed", "Unable to send verification SMS right now. Please try again shortly."));
        }

        var challenge = new OtpChallenge
        {
            PhoneNumber = normalized,
            Purpose = request.Purpose,
            CodeHash = codeHash,
            RequestIp = currentUser?.IpAddress,
            ExpiresAt = expiresAt,
            CreatedAt = clock.UtcNow
        };

        await otpRepo.AddAsync(challenge, ct);
        await unitOfWork.SaveChangesAsync(ct);

        return Result.Success(new RequestOtpResponseDto(challenge.ExpiresAt, OtpCooldownSeconds));
    }

    public async Task<Result<LoginResponseDto>> VerifyOtpAsync(VerifyOtpDto request, CancellationToken ct = default)
    {
        if (request.Purpose != OtpPurpose.Login)
            return Result.Failure<LoginResponseDto>(Error.Validation("auth.invalid_otp_purpose", "This endpoint only verifies login OTP challenges."));

        if (!PhoneNumber.TryParseEgyptianMobile(request.PhoneNumber, out var parsed) || parsed is null)
            return Result.Failure<LoginResponseDto>(Error.Validation("auth.invalid_phone", "Phone number must be a valid Egyptian mobile number."));

        var now = clock.UtcNow;
        var normalized = parsed.Value;
        var otpRepo = unitOfWork.GetRepository<OtpChallenge, Guid>();
        var challenge = await otpRepo.GetByIdWithSpecAsync(new LatestOtpChallengeSpecification(normalized, OtpPurpose.Login), ct);

        var userRepo = unitOfWork.GetRepository<AppUser, Guid>();
        var user = await userRepo.GetByIdWithSpecAsync(new UserByPhoneOrEmailSpecification(normalized), ct);

        if (challenge is null || !challenge.CanVerify(now))
            return Result.Failure<LoginResponseDto>(GenericInvalidOtpCredentialsError());

        if (!secretCodeProtector.VerifySecretCode(request.Code, challenge.CodeHash))
        {
            await RecordFailedOtpAttemptAsync(challenge.Id, OtpPurpose.Login, OtpChallenge.MaxAllowedAttempts, now, ct);
            return Result.Failure<LoginResponseDto>(GenericInvalidOtpCredentialsError());
        }

        if (user is null || user.Status != UserStatus.Active)
            return Result.Failure<LoginResponseDto>(GenericInvalidOtpCredentialsError());

        var userRoles = await userManager.GetRolesAsync(user);
        if (userRoles.Any(RoleNames.IsAdminRole))
            return Result.Failure<LoginResponseDto>(GenericInvalidOtpCredentialsError());

        return await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            var txNow = clock.UtcNow;
            var consumed = await TryConsumeOtpChallengeAsync(challenge.Id, OtpPurpose.Login, OtpChallenge.MaxAllowedAttempts, txNow, token);
            if (!consumed)
                return Result.Failure<LoginResponseDto>(GenericInvalidOtpCredentialsError());

            var trackedUser = await userManager.FindByIdAsync(user.Id.ToString());
            if (trackedUser is null || trackedUser.Status != UserStatus.Active)
                return Result.Failure<LoginResponseDto>(GenericInvalidOtpCredentialsError());

            if (trackedUser.TwoFactorEnabled)
            {
                var challengeToken = await IssueMfaChallengeAsync(trackedUser, saveImmediately: false, token);
                await unitOfWork.SaveChangesAsync(token);
                return Result.Success(new LoginResponseDto(true, challengeToken, null));
            }

            trackedUser.LastLoginAt = txNow;
            trackedUser.PhoneNumberConfirmed = true;
            await userManager.UpdateAsync(trackedUser);

            var issued = await IssueTokensForUserAsync(trackedUser, request.DeviceName, familyIdOverride: null, autoSave: false, token);
            await unitOfWork.SaveChangesAsync(token);
            return Result.Success(new LoginResponseDto(false, null, issued.Tokens));
        }, ct);
    }

    public async Task<Result<LoginResponseDto>> RegisterCustomerAsync(RegisterCustomerDto request, CancellationToken ct = default)
    {
        if (!PhoneNumber.TryParseEgyptianMobile(request.PhoneNumber, out var parsed) || parsed is null)
            return Result.Failure<LoginResponseDto>(Error.Validation("auth.invalid_phone", "Phone number must be a valid Egyptian mobile number."));

        var now = clock.UtcNow;
        var normalized = parsed.Value;
        var otpRepo = unitOfWork.GetRepository<OtpChallenge, Guid>();
        var challenge = await otpRepo.GetByIdWithSpecAsync(new LatestOtpChallengeSpecification(normalized, OtpPurpose.Register), ct);

        if (challenge is null || !challenge.CanVerify(now))
            return Result.Failure<LoginResponseDto>(GenericInvalidOtpCredentialsError());

        if (!secretCodeProtector.VerifySecretCode(request.OtpCode, challenge.CodeHash))
        {
            await RecordFailedOtpAttemptAsync(challenge.Id, OtpPurpose.Register, OtpChallenge.MaxAllowedAttempts, now, ct);
            return Result.Failure<LoginResponseDto>(GenericInvalidOtpCredentialsError());
        }

        var userRepo = unitOfWork.GetRepository<AppUser, Guid>();
        var existingUser = await userRepo.GetByIdWithSpecAsync(new UserByPhoneOrEmailSpecification(normalized), ct);
        if (existingUser is not null)
            return Result.Failure<LoginResponseDto>(GenericInvalidOtpCredentialsError());

        var trimmedEmail = string.IsNullOrWhiteSpace(request.Email) ? null : request.Email.Trim();
        if (trimmedEmail is not null)
        {
            var existingByEmail = await userManager.FindByEmailAsync(trimmedEmail);
            if (existingByEmail is not null)
                return Result.Failure<LoginResponseDto>(Error.Conflict("auth.email_already_registered", "This email address is already in use."));
        }

        return await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            var txNow = clock.UtcNow;
            var consumed = await TryConsumeOtpChallengeAsync(challenge.Id, OtpPurpose.Register, OtpChallenge.MaxAllowedAttempts, txNow, token);
            if (!consumed)
                return Result.Failure<LoginResponseDto>(GenericInvalidOtpCredentialsError());

            var txExistingUser = await unitOfWork
                .GetRepository<AppUser, Guid>()
                .GetByIdWithSpecAsync(new UserByPhoneOrEmailSpecification(normalized), token);
            if (txExistingUser is not null)
                return Result.Failure<LoginResponseDto>(GenericInvalidOtpCredentialsError());

            if (trimmedEmail is not null && await userManager.FindByEmailAsync(trimmedEmail) is not null)
                return Result.Failure<LoginResponseDto>(Error.Conflict("auth.email_already_registered", "This email address is already in use."));

            var user = new AppUser
            {
                UserName = normalized,
                PhoneNumber = normalized,
                PhoneNumberConfirmed = true,
                Email = trimmedEmail,
                FullName = request.FullName.Trim(),
                PreferredLanguage = PreferredLanguage.Ar,
                Status = UserStatus.Active,
                LastLoginAt = txNow,
                CreatedAt = txNow
            };

            var createResult = await userManager.CreateAsync(user, request.Password);
            if (!createResult.Succeeded)
            {
                return Result.Failure<LoginResponseDto>(
                    Error.Validation(
                        "auth.user_creation_failed",
                        string.Join("; ", createResult.Errors.Select(e => e.Description))));
            }

            var roleResult = await userManager.AddToRoleAsync(user, RoleNames.Customer);
            if (!roleResult.Succeeded)
            {
                return Result.Failure<LoginResponseDto>(
                    Error.Validation(
                        "auth.user_creation_failed",
                        string.Join("; ", roleResult.Errors.Select(e => e.Description))));
            }

            await unitOfWork.GetRepository<CustomerProfile, Guid>().AddAsync(new CustomerProfile { UserId = user.Id }, token);
            var issued = await IssueTokensForUserAsync(user, request.DeviceName, familyIdOverride: null, autoSave: false, token);
            await unitOfWork.SaveChangesAsync(token);

            return Result.Success(new LoginResponseDto(false, null, issued.Tokens));
        }, ct);
    }

    public async Task<Result<LoginResponseDto>> ResetPasswordWithOtpAsync(ResetPasswordWithOtpDto request, CancellationToken ct = default)
    {
        if (!PhoneNumber.TryParseEgyptianMobile(request.PhoneNumber, out var parsed) || parsed is null)
            return Result.Failure<LoginResponseDto>(Error.Validation("auth.invalid_phone", "Phone number must be a valid Egyptian mobile number."));

        var now = clock.UtcNow;
        var normalized = parsed.Value;
        var otpRepo = unitOfWork.GetRepository<OtpChallenge, Guid>();
        var challenge = await otpRepo.GetByIdWithSpecAsync(new LatestOtpChallengeSpecification(normalized, OtpPurpose.PasswordReset), ct);

        var userRepo = unitOfWork.GetRepository<AppUser, Guid>();
        var user = await userRepo.GetByIdWithSpecAsync(new UserByPhoneOrEmailSpecification(normalized), ct);

        if (challenge is null || !challenge.CanVerify(now))
            return Result.Failure<LoginResponseDto>(GenericInvalidOtpCredentialsError());

        if (!secretCodeProtector.VerifySecretCode(request.OtpCode, challenge.CodeHash))
        {
            await RecordFailedOtpAttemptAsync(challenge.Id, OtpPurpose.PasswordReset, OtpChallenge.MaxAllowedAttempts, now, ct);
            return Result.Failure<LoginResponseDto>(GenericInvalidOtpCredentialsError());
        }

        if (user is null || user.Status != UserStatus.Active)
            return Result.Failure<LoginResponseDto>(GenericInvalidOtpCredentialsError());

        var txOutcome = await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            var txNow = clock.UtcNow;
            var consumed = await TryConsumeOtpChallengeAsync(challenge.Id, OtpPurpose.PasswordReset, OtpChallenge.MaxAllowedAttempts, txNow, token);
            if (!consumed)
                return Result.Failure<ResetPasswordTxOutcome>(GenericInvalidOtpCredentialsError());

            var trackedUser = await userManager.FindByIdAsync(user.Id.ToString());
            if (trackedUser is null || trackedUser.Status != UserStatus.Active)
                return Result.Failure<ResetPasswordTxOutcome>(GenericInvalidOtpCredentialsError());

            var hasPassword = await userManager.HasPasswordAsync(trackedUser);
            IdentityResult passwordRes;
            if (hasPassword)
            {
                // Use Identity reset token instead of RemovePassword + AddPassword so a validation or DB error
                // never strips the existing password hash.
                var resetToken = await userManager.GeneratePasswordResetTokenAsync(trackedUser);
                passwordRes = await userManager.ResetPasswordAsync(trackedUser, resetToken, request.NewPassword);
            }
            else
            {
                passwordRes = await userManager.AddPasswordAsync(trackedUser, request.NewPassword);
            }

            if (!passwordRes.Succeeded)
            {
                return Result.Failure<ResetPasswordTxOutcome>(
                    Error.Validation(
                        "auth.password_reset_failed",
                        string.Join("; ", passwordRes.Errors.Select(e => e.Description))));
            }

            if (!hasPassword)
                await userManager.UpdateSecurityStampAsync(trackedUser);

            var tokenRepo = unitOfWork.GetRepository<RefreshToken, Guid>();
            var priorTokens = await tokenRepo.GetAllWithSpecAsync(new ActiveRefreshTokensByUserIdSpecification(trackedUser.Id, txNow), token);
            foreach (var rt in priorTokens)
            {
                rt.Revoke("PasswordReset", txNow);
                tokenRepo.Update(rt);
            }

            trackedUser.LastLoginAt = txNow;
            trackedUser.PhoneNumberConfirmed = true;
            trackedUser.AccessFailedCount = 0;
            trackedUser.LockoutEnd = null;
            var updateRes = await userManager.UpdateAsync(trackedUser);
            if (!updateRes.Succeeded)
            {
                return Result.Failure<ResetPasswordTxOutcome>(
                    Error.Validation(
                        "auth.password_reset_failed",
                        string.Join("; ", updateRes.Errors.Select(e => e.Description))));
            }

            if (trackedUser.TwoFactorEnabled)
            {
                var challengeToken = await IssueMfaChallengeAsync(trackedUser, saveImmediately: false, token);
                await unitOfWork.SaveChangesAsync(token);
                return Result.Success(new ResetPasswordTxOutcome(new LoginResponseDto(true, challengeToken, null), trackedUser.Id, txNow));
            }

            var issued = await IssueTokensForUserAsync(trackedUser, request.DeviceName, familyIdOverride: null, autoSave: false, token);
            await unitOfWork.SaveChangesAsync(token);
            return Result.Success(new ResetPasswordTxOutcome(new LoginResponseDto(false, null, issued.Tokens), trackedUser.Id, txNow));
        }, ct);

        if (txOutcome.IsFailure)
            return Result.Failure<LoginResponseDto>(txOutcome.Error);

        sessionRevocationCache?.RevokeUserTokensIssuedBefore(txOutcome.Value.UserId, txOutcome.Value.ResetTimeUtc.AddSeconds(-1));
        return Result.Success(txOutcome.Value.Response);
    }

    public async Task<Result<LoginResponseDto>> LoginWithPasswordAsync(LoginRequestDto request, CancellationToken ct = default)
    {
        var identifier = PhoneNumber.TryParseEgyptianMobile(request.Identifier, out var parsed) && parsed is not null
            ? parsed.Value
            : request.Identifier.Trim();

        var user = await unitOfWork
            .GetRepository<AppUser, Guid>()
            .GetByIdWithSpecAsync(new UserByPhoneOrEmailSpecification(identifier), ct);

        user ??= await userManager.FindByEmailAsync(identifier);

        if (user is null)
        {
            ServiceHelpers.EqualizePasswordVerificationTiming(request.Password);
            return Result.Failure<LoginResponseDto>(GenericInvalidCredentialsError());
        }

        var trackedUser = await userManager.FindByIdAsync(user.Id.ToString()) ?? user;

        if (await userManager.IsLockedOutAsync(trackedUser))
        {
            ServiceHelpers.EqualizePasswordVerificationTiming(request.Password);
            return Result.Failure<LoginResponseDto>(GenericInvalidCredentialsError());
        }

        if (!await userManager.HasPasswordAsync(trackedUser))
        {
            ServiceHelpers.EqualizePasswordVerificationTiming(request.Password);
            return Result.Failure<LoginResponseDto>(GenericInvalidCredentialsError());
        }

        if (!await userManager.CheckPasswordAsync(trackedUser, request.Password))
        {
            await userManager.AccessFailedAsync(trackedUser);
            return Result.Failure<LoginResponseDto>(GenericInvalidCredentialsError());
        }

        if (trackedUser.Status != UserStatus.Active)
            return Result.Failure<LoginResponseDto>(GenericInvalidCredentialsError());

        if (trackedUser.TwoFactorEnabled)
        {
            var challengeToken = await IssueMfaChallengeAsync(trackedUser, saveImmediately: true, ct);
            return Result.Success(new LoginResponseDto(true, challengeToken, null));
        }

        await userManager.ResetAccessFailedCountAsync(trackedUser);

        trackedUser.LastLoginAt = clock.UtcNow;
        await userManager.UpdateAsync(trackedUser);

        var issued = await IssueTokensForUserAsync(trackedUser, request.DeviceName, familyIdOverride: null, autoSave: true, ct);
        return Result.Success(new LoginResponseDto(false, null, issued.Tokens));
    }

    public async Task<Result<LoginResponseDto>> VerifyMfaAsync(VerifyMfaRequestDto request, CancellationToken ct = default)
    {
        var validated = tokenService.ValidateMfaChallengeTokenWithId(request.ChallengeToken);
        if (!validated.HasValue)
            return Result.Failure<LoginResponseDto>(Error.Unauthorized("auth.invalid_mfa_challenge", "MFA challenge token is invalid or expired."));

        var (userId, challengeId) = validated.Value;
        var now = clock.UtcNow;

        var otpRepo = unitOfWork.GetRepository<OtpChallenge, Guid>();
        var challenge = await otpRepo.GetByIdAsync(challengeId, ct);
        if (challenge is null ||
            challenge.Purpose != OtpPurpose.MfaChallenge ||
            challenge.IsConsumed ||
            challenge.Attempts >= MaxMfaChallengeAttempts ||
            now >= challenge.ExpiresAt)
        {
            return Result.Failure<LoginResponseDto>(Error.Unauthorized("auth.invalid_mfa_challenge", "MFA challenge token is invalid or expired."));
        }

        var user = await userManager.FindByIdAsync(userId.ToString());
        if (user is null || user.Status != UserStatus.Active)
            return Result.Failure<LoginResponseDto>(Error.Unauthorized("auth.invalid_mfa_challenge", "MFA challenge token is invalid or expired."));

        if (await userManager.IsLockedOutAsync(user))
            return Result.Failure<LoginResponseDto>(GenericInvalidCredentialsError());

        bool verified;
        if (request.IsRecoveryCode)
        {
            var result = await userManager.RedeemTwoFactorRecoveryCodeAsync(user, request.Code);
            verified = result.Succeeded;
        }
        else
        {
            verified = await userManager.VerifyTwoFactorTokenAsync(
                user,
                userManager.Options.Tokens.AuthenticatorTokenProvider,
                request.Code);
        }

        if (!verified)
        {
            await RecordFailedOtpAttemptAsync(challengeId, OtpPurpose.MfaChallenge, MaxMfaChallengeAttempts, now, ct);
            await userManager.AccessFailedAsync(user);
            return Result.Failure<LoginResponseDto>(Error.Unauthorized("auth.invalid_mfa_code", "Invalid MFA verification code."));
        }

        return await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            var txNow = clock.UtcNow;
            var consumed = await TryConsumeOtpChallengeAsync(challengeId, OtpPurpose.MfaChallenge, MaxMfaChallengeAttempts, txNow, token);

            if (!consumed)
            {
                return Result.Failure<LoginResponseDto>(
                    Error.Unauthorized("auth.invalid_mfa_challenge", "MFA challenge token is invalid, expired, or already used."));
            }

            var trackedUser = await userManager.FindByIdAsync(userId.ToString());
            if (trackedUser is null || trackedUser.Status != UserStatus.Active)
            {
                return Result.Failure<LoginResponseDto>(
                    Error.Unauthorized("auth.invalid_mfa_challenge", "MFA challenge token is invalid or expired."));
            }

            if (await userManager.IsLockedOutAsync(trackedUser))
                return Result.Failure<LoginResponseDto>(GenericInvalidCredentialsError());

            await userManager.ResetAccessFailedCountAsync(trackedUser);

            trackedUser.LastLoginAt = txNow;
            await userManager.UpdateAsync(trackedUser);

            var issued = await IssueTokensForUserAsync(trackedUser, request.DeviceName, familyIdOverride: null, autoSave: false, token);
            await unitOfWork.SaveChangesAsync(token);

            return Result.Success(new LoginResponseDto(false, null, issued.Tokens));
        }, ct);
    }

    public async Task<Result<MfaSetupResponseDto>> SetupMfaAsync(Guid userId, CancellationToken ct = default)
    {
        var user = await userManager.FindByIdAsync(userId.ToString());
        if (user is null || user.Status != UserStatus.Active)
            return Result.Failure<MfaSetupResponseDto>(Error.NotFound("auth.user_not_found", "User not found."));

        var key = await userManager.GetAuthenticatorKeyAsync(user);
        if (string.IsNullOrWhiteSpace(key))
        {
            var resetRes = await userManager.ResetAuthenticatorKeyAsync(user);
            if (!resetRes.Succeeded)
            {
                return Result.Failure<MfaSetupResponseDto>(
                    Error.Validation("auth.mfa_setup_failed", string.Join("; ", resetRes.Errors.Select(e => e.Description))));
            }

            key = await userManager.GetAuthenticatorKeyAsync(user);
            if (string.IsNullOrWhiteSpace(key))
                return Result.Failure<MfaSetupResponseDto>(Error.Validation("auth.mfa_setup_failed", "Unable to initialize authenticator key."));
        }

        var accountLabel = !string.IsNullOrWhiteSpace(user.Email)
            ? user.Email
            : (user.PhoneNumber ?? user.UserName ?? user.Id.ToString("N"));
        var uri = $"otpauth://totp/{Uri.EscapeDataString("Nawly")}:{Uri.EscapeDataString(accountLabel)}?secret={Uri.EscapeDataString(key)}&issuer={Uri.EscapeDataString("Nawly")}&digits=6";

        return Result.Success(new MfaSetupResponseDto(key, uri));
    }

    public async Task<Result<EnableMfaResponseDto>> EnableMfaAsync(Guid userId, EnableMfaRequestDto request, CancellationToken ct = default)
    {
        var user = await userManager.FindByIdAsync(userId.ToString());
        if (user is null || user.Status != UserStatus.Active)
            return Result.Failure<EnableMfaResponseDto>(Error.NotFound("auth.user_not_found", "User not found."));

        var key = await userManager.GetAuthenticatorKeyAsync(user);
        if (string.IsNullOrWhiteSpace(key))
            return Result.Failure<EnableMfaResponseDto>(Error.Validation("auth.mfa_not_initialized", "Authenticator setup must be completed before enabling MFA."));

        var normalizedCode = (request.Code ?? string.Empty).Trim().Replace(" ", string.Empty).Replace("-", string.Empty);
        var verified = await userManager.VerifyTwoFactorTokenAsync(
            user,
            userManager.Options.Tokens.AuthenticatorTokenProvider,
            normalizedCode);

        if (!verified)
            return Result.Failure<EnableMfaResponseDto>(Error.Validation("auth.invalid_mfa_code", "Invalid MFA verification code."));

        return await unitOfWork.ExecuteInTransactionAsync(async _ =>
        {
            var trackedUser = await userManager.FindByIdAsync(userId.ToString());
            if (trackedUser is null || trackedUser.Status != UserStatus.Active)
                return Result.Failure<EnableMfaResponseDto>(Error.NotFound("auth.user_not_found", "User not found."));

            var enableRes = await userManager.SetTwoFactorEnabledAsync(trackedUser, true);
            if (!enableRes.Succeeded)
            {
                return Result.Failure<EnableMfaResponseDto>(
                    Error.Validation("auth.mfa_enable_failed", string.Join("; ", enableRes.Errors.Select(e => e.Description))));
            }

            var recoveryCodes = (await userManager.GenerateNewTwoFactorRecoveryCodesAsync(trackedUser, 10))?.ToList() ?? [];
            return Result.Success(new EnableMfaResponseDto(recoveryCodes));
        }, ct);
    }

    public async Task<Result> DisableMfaAsync(Guid userId, DisableMfaRequestDto request, CancellationToken ct = default)
    {
        var user = await userManager.FindByIdAsync(userId.ToString());
        if (user is null || user.Status != UserStatus.Active)
            return Result.Failure(Error.NotFound("auth.user_not_found", "User not found."));

        if (string.IsNullOrEmpty(request.CurrentPassword) || !await userManager.CheckPasswordAsync(user, request.CurrentPassword))
            return Result.Failure(Error.Unauthorized("auth.invalid_credentials", "Current password is incorrect."));

        return await unitOfWork.ExecuteInTransactionAsync(async _ =>
        {
            var trackedUser = await userManager.FindByIdAsync(userId.ToString());
            if (trackedUser is null || trackedUser.Status != UserStatus.Active)
                return Result.Failure(Error.NotFound("auth.user_not_found", "User not found."));

            var disableRes = await userManager.SetTwoFactorEnabledAsync(trackedUser, false);
            if (!disableRes.Succeeded)
            {
                return Result.Failure(
                    Error.Validation("auth.mfa_disable_failed", string.Join("; ", disableRes.Errors.Select(e => e.Description))));
            }

            var resetRes = await userManager.ResetAuthenticatorKeyAsync(trackedUser);
            if (!resetRes.Succeeded)
            {
                return Result.Failure(
                    Error.Validation("auth.mfa_disable_failed", string.Join("; ", resetRes.Errors.Select(e => e.Description))));
            }

            return Result.Success();
        }, ct);
    }

    public async Task<Result<AuthTokenDto>> RefreshTokenAsync(string refreshToken, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(refreshToken))
            return Result.Failure<AuthTokenDto>(Error.Unauthorized("auth.invalid_refresh_token", "Refresh token is required."));

        var tokenRepo = unitOfWork.GetRepository<RefreshToken, Guid>();
        var tokenHash = tokenService.HashToken(refreshToken);
        var existing = await tokenRepo.GetByIdWithSpecAsync(new RefreshTokenByHashSpecification(tokenHash), ct);

        if (existing is null)
            return Result.Failure<AuthTokenDto>(Error.Unauthorized("auth.invalid_refresh_token", "Invalid refresh token."));

        if (existing.IsRevoked)
        {
            await RevokeFamilyOnReuseAsync(existing.FamilyId, ct);
            return Result.Failure<AuthTokenDto>(Error.Unauthorized("auth.refresh_token_reused", "Refresh token reuse detected. Please log in again."));
        }

        if (existing.IsExpired(clock.UtcNow))
            return Result.Failure<AuthTokenDto>(Error.Unauthorized("auth.refresh_token_expired", "Refresh token has expired."));

        if (existing.User.Status != UserStatus.Active)
            return Result.Failure<AuthTokenDto>(Error.Forbidden("auth.user_suspended", "Your account is currently suspended."));

        var existingId = existing.Id;
        var existingFamilyId = existing.FamilyId;
        var existingDeviceName = existing.DeviceName;
        var existingUserId = existing.UserId;

        var rotationResult = await unitOfWork.ExecuteInTransactionAsync(async token =>
        {
            var txNow = clock.UtcNow;
            var user = await userManager.FindByIdAsync(existingUserId.ToString());
            if (user is null || user.Status != UserStatus.Active)
                return Result.Failure<AuthTokenDto>(Error.Forbidden("auth.user_suspended", "Your account is currently suspended."));

            var issued = await IssueTokensForUserAsync(user, existingDeviceName, existingFamilyId, autoSave: false, token);

            // Persist the new RefreshToken row FIRST so ReplacedByTokenId always points to an existing row
            // inside the transaction; any failure below rolls back the entire transaction including this insert.
            await unitOfWork.SaveChangesAsync(token);

            bool rotated;
            if (authRepository is not null)
            {
                rotated = await authRepository.TryRotateRefreshTokenAtomicallyAsync(
                    existingId,
                    issued.RefreshTokenId,
                    txNow,
                    token);
            }
            else
            {
                var trackedExisting = await tokenRepo.GetByIdAsync(existingId, token);
                if (trackedExisting is null || trackedExisting.IsRevoked || trackedExisting.IsExpired(txNow))
                {
                    rotated = false;
                }
                else
                {
                    trackedExisting.Revoke("Rotated", txNow, issued.RefreshTokenId);
                    tokenRepo.Update(trackedExisting);
                    await unitOfWork.SaveChangesAsync(token);
                    rotated = true;
                }
            }

            if (!rotated)
            {
                return Result.Failure<AuthTokenDto>(
                    Error.Unauthorized("auth.refresh_token_reused", "Refresh token reuse detected. Please log in again."));
            }

            return Result.Success(issued.Tokens);
        }, ct);

        if (rotationResult.IsFailure && rotationResult.Error.Code == "auth.refresh_token_reused")
            await RevokeFamilyOnReuseAsync(existingFamilyId, ct);

        return rotationResult;
    }

    public async Task<Result> LogoutAsync(Guid? userId, string? refreshToken, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(refreshToken))
            return Result.Success();

        var tokenRepo = unitOfWork.GetRepository<RefreshToken, Guid>();
        var existing = await tokenRepo.GetByIdWithSpecAsync(new RefreshTokenByHashSpecification(tokenService.HashToken(refreshToken)), ct);
        if (existing is not null && (!userId.HasValue || existing.UserId == userId.Value) && !existing.IsRevoked)
        {
            existing.Revoke("UserLogout", clock.UtcNow);
            tokenRepo.Update(existing);
            await unitOfWork.SaveChangesAsync(ct);
        }

        return Result.Success();
    }

    public async Task<Result> LogoutAllSessionsAsync(Guid userId, CancellationToken ct = default)
    {
        var now = clock.UtcNow;
        var tokenRepo = unitOfWork.GetRepository<RefreshToken, Guid>();
        var active = await tokenRepo.GetAllWithSpecAsync(new ActiveRefreshTokensByUserIdSpecification(userId, now), ct);
        foreach (var token in active)
        {
            token.Revoke("LogoutAllSessions", now);
            tokenRepo.Update(token);
        }

        sessionRevocationCache?.RevokeUserTokensIssuedBefore(userId, now);

        if (active.Count > 0)
            await unitOfWork.SaveChangesAsync(ct);

        return Result.Success();
    }

    public async Task<Result<IReadOnlyList<SessionDto>>> GetActiveSessionsAsync(
        Guid userId,
        Guid? currentJwtId = null,
        CancellationToken ct = default)
    {
        var active = await unitOfWork
            .GetRepository<RefreshToken, Guid>()
            .GetAllWithSpecAsync(new ActiveRefreshTokensByUserIdSpecification(userId, clock.UtcNow), ct);

        IReadOnlyList<SessionDto> result = active
            .Select(r => new SessionDto(
                r.Id,
                r.DeviceName,
                r.UserAgent,
                r.CreatedByIp,
                r.CreatedAt,
                r.ExpiresAt,
                currentJwtId.HasValue && r.JwtId == currentJwtId.Value))
            .ToList();

        return Result.Success(result);
    }

    public async Task<Result> RevokeSessionAsync(Guid userId, Guid sessionId, CancellationToken ct = default)
    {
        var tokenRepo = unitOfWork.GetRepository<RefreshToken, Guid>();
        var session = await tokenRepo.GetByIdWithSpecAsync(new UserSessionByIdSpecification(sessionId, userId), ct);
        if (session is null)
            return Result.Failure(Error.NotFound("auth.session_not_found", "Session not found."));

        session.Revoke("SessionRevokedByUser", clock.UtcNow);
        tokenRepo.Update(session);
        await unitOfWork.SaveChangesAsync(ct);
        return Result.Success();
    }

    private async Task<string> IssueMfaChallengeAsync(AppUser user, bool saveImmediately, CancellationToken ct)
    {
        var now = clock.UtcNow;
        var challenge = new OtpChallenge
        {
            PhoneNumber = !string.IsNullOrWhiteSpace(user.PhoneNumber)
                ? user.PhoneNumber
                : user.Id.ToString("N")[..20],
            Purpose = OtpPurpose.MfaChallenge,
            RequestIp = currentUser?.IpAddress,
            ExpiresAt = now.AddMinutes(MfaChallengeExpiryMinutes),
            CreatedAt = now
        };
        challenge.CodeHash = secretCodeProtector.HashSecretCode(challenge.Id.ToString("N"), deterministic: true);

        await unitOfWork.GetRepository<OtpChallenge, Guid>().AddAsync(challenge, ct);
        if (saveImmediately)
            await unitOfWork.SaveChangesAsync(ct);

        return tokenService.GenerateMfaChallengeToken(user.Id, challenge.Id);
    }

    private async Task RevokeFamilyOnReuseAsync(Guid familyId, CancellationToken ct)
    {
        var now = clock.UtcNow;
        if (authRepository is not null)
        {
            await authRepository.RevokeRefreshTokenFamilyAsync(familyId, "ReuseDetected", now, ct);
            return;
        }

        var tokenRepo = unitOfWork.GetRepository<RefreshToken, Guid>();
        var familyTokens = await tokenRepo.GetAllWithSpecAsync(new RefreshTokensByFamilyIdSpecification(familyId), ct);
        foreach (var token in familyTokens)
        {
            token.Revoke("ReuseDetected", now);
            tokenRepo.Update(token);
        }
        await unitOfWork.SaveChangesAsync(ct);
    }

    private async Task<IssuedTokensResult> IssueTokensForUserAsync(
        AppUser user,
        string? deviceName,
        Guid? familyIdOverride,
        bool autoSave,
        CancellationToken ct)
    {
        var roleSet = new HashSet<string>(await userManager.GetRolesAsync(user), StringComparer.Ordinal);
        var staff = await unitOfWork
            .GetRepository<StoreStaff, Guid>()
            .GetByIdWithSpecAsync(new ActiveStoreStaffByUserIdSpecification(user.Id), ct);

        if (staff is not null)
            roleSet.Add(staff.StoreRole == StoreRole.Owner ? RoleNames.StoreOwner : RoleNames.StoreStaff);

        var courier = await unitOfWork
            .GetRepository<CourierProfile, Guid>()
            .GetByIdWithSpecAsync(new CourierByUserIdSpecification(user.Id, asNoTracking: true), ct);

        if (courier is not null)
            roleSet.Add(RoleNames.Courier);

        return await tokenService.GenerateTokensAsync(
            user.Id,
            user.PhoneNumber ?? string.Empty,
            user.FullName,
            user.PreferredLanguage,
            roleSet.ToList(),
            staff?.StoreId,
            courier?.Id,
            ct,
            deviceName,
            familyIdOverride,
            autoSave);
    }

    private sealed record ResetPasswordTxOutcome(
        LoginResponseDto Response,
        Guid UserId,
        DateTimeOffset ResetTimeUtc);

    private async Task RecordFailedOtpAttemptAsync(
        Guid challengeId,
        OtpPurpose purpose,
        int maxAttempts,
        DateTimeOffset utcNow,
        CancellationToken ct)
    {
        if (authRepository is not null)
        {
            await authRepository.RecordFailedOtpAttemptAsync(challengeId, purpose, maxAttempts, utcNow, ct);
            return;
        }

        var otpRepo = unitOfWork.GetRepository<OtpChallenge, Guid>();
        var tracked = await otpRepo.GetByIdAsync(challengeId, ct);
        if (tracked is null || tracked.Purpose != purpose || tracked.IsConsumed || tracked.Attempts >= maxAttempts || utcNow >= tracked.ExpiresAt)
            return;

        tracked.IncrementAttempts();
        if (tracked.Attempts >= maxAttempts)
            tracked.MarkConsumed(utcNow);
        otpRepo.Update(tracked);
        await unitOfWork.SaveChangesAsync(ct);
    }

    private async Task<bool> TryConsumeOtpChallengeAsync(
        Guid challengeId,
        OtpPurpose purpose,
        int maxAttempts,
        DateTimeOffset utcNow,
        CancellationToken ct)
    {
        if (authRepository is not null)
            return await authRepository.TryConsumeOtpChallengeAsync(challengeId, purpose, maxAttempts, utcNow, ct);

        var otpRepo = unitOfWork.GetRepository<OtpChallenge, Guid>();
        var tracked = await otpRepo.GetByIdAsync(challengeId, ct);
        if (tracked is null || tracked.Purpose != purpose || tracked.IsConsumed || tracked.Attempts >= maxAttempts || utcNow >= tracked.ExpiresAt)
            return false;

        tracked.MarkConsumed(utcNow);
        otpRepo.Update(tracked);
        return true;
    }
}
