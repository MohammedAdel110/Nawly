using Nawly.Services.Validators;
using Nawly.Shared.DTOs.Auth.Login;
using Nawly.Shared.DTOs.Auth.Otp;
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Tests;

public sealed class AuthSecurityValidatorsTests
{
    [Fact]
    public void RegisterCustomerDtoValidator_AcceptsValidEgyptianMobilePasswordAndOtp()
    {
        var validator = new RegisterCustomerDtoValidator();
        var dto = new RegisterCustomerDto(
            FullName: "أحمد محمود",
            PhoneNumber: "01012345678",
            Password: "nawaUser2026",
            OtpCode: "482910");

        var result = validator.Validate(dto);

        Assert.True(result.IsValid);
    }

    [Theory]
    [InlineData("", "01012345678", "nawaUser2026", "482910")]
    [InlineData("أحمد محمود", "01999999999", "nawaUser2026", "482910")]
    [InlineData("أحمد محمود", "01012345678", "12345678", "482910")]
    [InlineData("أحمد محمود", "01012345678", "abcdefgh", "482910")]
    [InlineData("أحمد محمود", "01012345678", "nawaUser2026", "12345")]
    public void RegisterCustomerDtoValidator_RejectsInvalidPayloads(
        string fullName,
        string phone,
        string password,
        string otp)
    {
        var validator = new RegisterCustomerDtoValidator();
        var dto = new RegisterCustomerDto(fullName, phone, password, otp);

        var result = validator.Validate(dto);

        Assert.False(result.IsValid);
    }

    [Fact]
    public void ResetPasswordWithOtpDtoValidator_ValidatesPhoneOtpAndNewPassword()
    {
        var validator = new ResetPasswordWithOtpDtoValidator();

        var valid = validator.Validate(new ResetPasswordWithOtpDto("01123456789", "654321", "newPass2026"));
        var weak = validator.Validate(new ResetPasswordWithOtpDto("01123456789", "654321", "short1"));

        Assert.True(valid.IsValid);
        Assert.False(weak.IsValid);
    }

    [Fact]
    public void RequestOtpDtoValidator_SupportsRegisterAndPasswordResetPurposes()
    {
        var validator = new RequestOtpDtoValidator();

        Assert.True(validator.Validate(new RequestOtpDto("+201012345678", OtpPurpose.Register)).IsValid);
        Assert.True(validator.Validate(new RequestOtpDto("+201012345678", OtpPurpose.PasswordReset)).IsValid);
        Assert.True(validator.Validate(new RequestOtpDto("+201012345678", OtpPurpose.Login)).IsValid);
    }
}
