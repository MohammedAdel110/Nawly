namespace Nawly.Shared.DTOs.Auth.Login;

public sealed record LoginRequestDto(string Identifier, string Password, string? DeviceName = null);

public sealed record RegisterCustomerDto(
    string FullName,
    string PhoneNumber,
    string Password,
    string OtpCode,
    string? Email = null,
    string? DeviceName = null);

public sealed record ResetPasswordWithOtpDto(
    string PhoneNumber,
    string OtpCode,
    string NewPassword,
    string? DeviceName = null);

public sealed record VerifyMfaRequestDto(string ChallengeToken, string Code, bool IsRecoveryCode = false, string? DeviceName = null);

public sealed record LoginResponseDto(
    bool RequiresMfa,
    string? MfaChallengeToken,
    Token.AuthTokenDto? Tokens);
