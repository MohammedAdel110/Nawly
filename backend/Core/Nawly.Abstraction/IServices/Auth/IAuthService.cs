using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Auth.Login;
using Nawly.Shared.DTOs.Auth.Otp;
using Nawly.Shared.DTOs.Auth.Token;

namespace Nawly.Abstraction.IServices.Auth;

public interface IAuthService
{
    Task<Result<RequestOtpResponseDto>> RequestOtpAsync(RequestOtpDto request, CancellationToken ct = default);
    Task<Result<LoginResponseDto>> VerifyOtpAsync(VerifyOtpDto request, CancellationToken ct = default);
    Task<Result<LoginResponseDto>> RegisterCustomerAsync(RegisterCustomerDto request, CancellationToken ct = default);
    Task<Result<LoginResponseDto>> ResetPasswordWithOtpAsync(ResetPasswordWithOtpDto request, CancellationToken ct = default);
    Task<Result<LoginResponseDto>> LoginWithPasswordAsync(LoginRequestDto request, CancellationToken ct = default);
    Task<Result<LoginResponseDto>> VerifyMfaAsync(VerifyMfaRequestDto request, CancellationToken ct = default);
    Task<Result<MfaSetupResponseDto>> SetupMfaAsync(Guid userId, CancellationToken ct = default);
    Task<Result<EnableMfaResponseDto>> EnableMfaAsync(Guid userId, EnableMfaRequestDto request, CancellationToken ct = default);
    Task<Result> DisableMfaAsync(Guid userId, DisableMfaRequestDto request, CancellationToken ct = default);
    Task<Result<AuthTokenDto>> RefreshTokenAsync(string refreshToken, CancellationToken ct = default);
    Task<Result> LogoutAsync(Guid? userId, string? refreshToken, CancellationToken ct = default);
    Task<Result> LogoutAllSessionsAsync(Guid userId, CancellationToken ct = default);
    Task<Result<IReadOnlyList<SessionDto>>> GetActiveSessionsAsync(Guid userId, Guid? currentJwtId = null, CancellationToken ct = default);
    Task<Result> RevokeSessionAsync(Guid userId, Guid sessionId, CancellationToken ct = default);
}
