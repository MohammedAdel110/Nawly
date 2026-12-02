using FluentValidation;
using Nawly.Domain.ValueObjects;
using Nawly.Shared.DTOs.Auth.Login;
using Nawly.Shared.DTOs.Auth.Otp;
using Nawly.Shared.DTOs.Profile;
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Services.Validators;

public sealed class RequestOtpDtoValidator : AbstractValidator<RequestOtpDto>
{
    public RequestOtpDtoValidator()
    {
        RuleFor(x => x.PhoneNumber)
            .NotEmpty()
            .Must(p => PhoneNumber.TryParseEgyptianMobile(p, out _))
            .WithMessage("Phone number must be a valid Egyptian mobile number.");

        RuleFor(x => x.Purpose)
            .IsInEnum()
            .NotEqual(OtpPurpose.MfaChallenge)
            .WithMessage("Unsupported OTP purpose.");
    }
}

public sealed class VerifyOtpDtoValidator : AbstractValidator<VerifyOtpDto>
{
    public VerifyOtpDtoValidator()
    {
        RuleFor(x => x.PhoneNumber)
            .NotEmpty()
            .Must(p => PhoneNumber.TryParseEgyptianMobile(p, out _))
            .WithMessage("Phone number must be a valid Egyptian mobile number.");

        RuleFor(x => x.Code)
            .NotEmpty()
            .Length(6)
            .Matches("^[0-9]{6}$")
            .WithMessage("OTP code must be 6 numeric digits.");

        RuleFor(x => x.Purpose)
            .IsInEnum()
            .NotEqual(OtpPurpose.MfaChallenge)
            .WithMessage("Unsupported OTP purpose.");
    }
}

public sealed class RegisterCustomerDtoValidator : AbstractValidator<RegisterCustomerDto>
{
    public RegisterCustomerDtoValidator()
    {
        RuleFor(x => x.FullName)
            .NotEmpty()
            .MinimumLength(2)
            .MaximumLength(150);

        RuleFor(x => x.PhoneNumber)
            .NotEmpty()
            .Must(p => PhoneNumber.TryParseEgyptianMobile(p, out _))
            .WithMessage("Phone number must be a valid Egyptian mobile number.");

        RuleFor(x => x.Password)
            .NotEmpty()
            .MinimumLength(8)
            .MaximumLength(128)
            .Matches("[a-z]")
            .WithMessage("Password must be at least 8 characters and include a lowercase English letter and a digit.")
            .Matches("[0-9]")
            .WithMessage("Password must include at least one numeric digit.");

        RuleFor(x => x.OtpCode)
            .NotEmpty()
            .Length(6)
            .Matches("^[0-9]{6}$")
            .WithMessage("OTP code must be 6 numeric digits.");

        RuleFor(x => x.Email)
            .EmailAddress()
            .MaximumLength(150)
            .When(x => !string.IsNullOrWhiteSpace(x.Email));
    }
}

public sealed class ResetPasswordWithOtpDtoValidator : AbstractValidator<ResetPasswordWithOtpDto>
{
    public ResetPasswordWithOtpDtoValidator()
    {
        RuleFor(x => x.PhoneNumber)
            .NotEmpty()
            .Must(p => PhoneNumber.TryParseEgyptianMobile(p, out _))
            .WithMessage("Phone number must be a valid Egyptian mobile number.");

        RuleFor(x => x.OtpCode)
            .NotEmpty()
            .Length(6)
            .Matches("^[0-9]{6}$")
            .WithMessage("OTP code must be 6 numeric digits.");

        RuleFor(x => x.NewPassword)
            .NotEmpty()
            .MinimumLength(8)
            .MaximumLength(128)
            .Matches("[a-z]")
            .WithMessage("Password must be at least 8 characters and include a lowercase English letter and a digit.")
            .Matches("[0-9]")
            .WithMessage("Password must include at least one numeric digit.");
    }
}

public sealed class LoginRequestDtoValidator : AbstractValidator<LoginRequestDto>
{
    public LoginRequestDtoValidator()
    {
        RuleFor(x => x.Identifier)
            .NotEmpty()
            .MaximumLength(150);

        RuleFor(x => x.Password)
            .NotEmpty()
            .MinimumLength(6)
            .MaximumLength(128);
    }
}

public sealed class UpdateProfileDtoValidator : AbstractValidator<UpdateProfileDto>
{
    public UpdateProfileDtoValidator()
    {
        RuleFor(x => x.FullName).NotEmpty().MaximumLength(150);
        RuleFor(x => x.Email)
            .EmailAddress()
            .MaximumLength(150)
            .When(x => !string.IsNullOrWhiteSpace(x.Email));
        RuleFor(x => x.PreferredLanguage).IsInEnum();
    }
}

public sealed class ChangePasswordDtoValidator : AbstractValidator<ChangePasswordDto>
{
    public ChangePasswordDtoValidator()
    {
        RuleFor(x => x.CurrentPassword)
            .MaximumLength(128)
            .When(x => !string.IsNullOrEmpty(x.CurrentPassword));

        RuleFor(x => x.NewPassword)
            .NotEmpty()
            .MinimumLength(8)
            .MaximumLength(128)
            .Matches("[a-z]")
            .WithMessage("Password must be at least 8 characters and include a lowercase English letter and a digit.")
            .Matches("[0-9]")
            .WithMessage("Password must include at least one numeric digit.");
    }
}

public sealed class EnableMfaRequestDtoValidator : AbstractValidator<EnableMfaRequestDto>
{
    public EnableMfaRequestDtoValidator()
    {
        RuleFor(x => x.Code)
            .NotEmpty()
            .Must(IsSixDigitCode)
            .WithMessage("Verification code must be 6 numeric digits.");
    }

    private static bool IsSixDigitCode(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
            return false;

        var normalized = raw.Trim().Replace(" ", string.Empty).Replace("-", string.Empty);
        return normalized.Length == 6 && normalized.All(char.IsAsciiDigit);
    }
}

public sealed class DisableMfaRequestDtoValidator : AbstractValidator<DisableMfaRequestDto>
{
    public DisableMfaRequestDtoValidator()
    {
        RuleFor(x => x.CurrentPassword)
            .NotEmpty()
            .MaximumLength(128);
    }
}
