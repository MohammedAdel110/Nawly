using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.Tokens;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Token;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Models.Identity;
using Nawly.Shared.DTOs.Auth.Token;
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Services.ServicesImplementation.Token;

public sealed record JwtSigningOptions(string SecretKey);

public sealed class TokenService(
    IConfiguration configuration,
    IClock clock,
    IUnitOfWork unitOfWork,
    SecretCodeProtector secretCodeProtector,
    ICurrentUser? currentUser = null,
    JwtSigningOptions? signingOptions = null) : ITokenService
{
    private readonly SymmetricSecurityKey _signingKey = CreateSigningKey(signingOptions?.SecretKey ?? configuration["Jwt:SecretKey"]);

    public async Task<IssuedTokensResult> GenerateTokensAsync(
        Guid userId,
        string phoneNumber,
        string fullName,
        PreferredLanguage preferredLanguage,
        IReadOnlyCollection<string> roles,
        Guid? storeId = null,
        Guid? courierId = null,
        CancellationToken ct = default,
        string? deviceName = null,
        Guid? familyId = null,
        bool autoSave = true)
    {
        var now = clock.UtcNow;
        var accessMinutes = int.TryParse(configuration["Jwt:AccessTokenMinutes"], out var mins) && mins > 0 ? mins : 15;
        var refreshDays = int.TryParse(configuration["Jwt:RefreshTokenDays"], out var days) && days > 0 ? days : 14;

        var accessExpires = now.AddMinutes(accessMinutes);
        var refreshExpires = now.AddDays(refreshDays);
        var jti = Guid.CreateVersion7();

        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, userId.ToString()),
            new(ClaimTypes.NameIdentifier, userId.ToString()),
            new(JwtRegisteredClaimNames.Jti, jti.ToString()),
            new(JwtRegisteredClaimNames.Iat, now.ToUnixTimeSeconds().ToString(), ClaimValueTypes.Integer64),
            new("iat_ms", now.ToUnixTimeMilliseconds().ToString(), ClaimValueTypes.Integer64),
            new(JwtRegisteredClaimNames.PhoneNumber, phoneNumber),
            new(JwtRegisteredClaimNames.Name, fullName),
            new("preferred_language", preferredLanguage.ToString())
        };

        foreach (var role in roles)
            claims.Add(new Claim(ClaimTypes.Role, role));

        if (storeId.HasValue)
            claims.Add(new Claim("store_id", storeId.Value.ToString()));

        if (courierId.HasValue)
            claims.Add(new Claim("courier_id", courierId.Value.ToString()));

        var accessToken = WriteJwt(claims, now, accessExpires);
        var rawRefreshToken = GenerateRefreshToken();
        var refreshEntity = new RefreshToken
        {
            UserId = userId,
            TokenHash = HashToken(rawRefreshToken),
            JwtId = jti,
            FamilyId = familyId ?? Guid.CreateVersion7(),
            DeviceName = string.IsNullOrWhiteSpace(deviceName) ? null : deviceName.Trim(),
            CreatedByIp = currentUser?.IpAddress,
            UserAgent = currentUser?.UserAgent,
            ExpiresAt = refreshExpires,
            CreatedAt = now
        };

        await unitOfWork.GetRepository<RefreshToken, Guid>().AddAsync(refreshEntity, ct);
        if (autoSave)
            await unitOfWork.SaveChangesAsync(ct);

        var dto = new AuthTokenDto(
            accessToken,
            accessExpires,
            userId,
            fullName,
            preferredLanguage,
            roles.ToList(),
            storeId,
            rawRefreshToken,
            refreshExpires);

        return new IssuedTokensResult(dto, rawRefreshToken, refreshExpires, refreshEntity.Id);
    }

    public string GenerateRefreshToken()
    {
        var bytes = RandomNumberGenerator.GetBytes(64);
        return Convert.ToBase64String(bytes)
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');
    }

    public string HashToken(string rawToken)
        => secretCodeProtector.HashSecretCode(rawToken, deterministic: true);

    public string GenerateMfaChallengeToken(Guid userId, Guid? challengeId = null)
    {
        var now = clock.UtcNow;
        var resolvedChallengeId = challengeId ?? Guid.CreateVersion7();
        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, userId.ToString()),
            new(JwtRegisteredClaimNames.Jti, resolvedChallengeId.ToString("D")),
            new("mfa_challenge", "true")
        };

        return WriteJwt(claims, now, now.AddMinutes(5), audience: GetMfaAudience());
    }

    public Guid? ValidateMfaChallengeToken(string challengeToken)
        => ValidateMfaChallengeTokenWithId(challengeToken)?.UserId;

    public (Guid UserId, Guid ChallengeId)? ValidateMfaChallengeTokenWithId(string challengeToken)
    {
        if (string.IsNullOrWhiteSpace(challengeToken))
            return null;

        var handler = new JwtSecurityTokenHandler { MapInboundClaims = false };
        var parameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidIssuer = GetIssuer(),
            ValidateAudience = true,
            ValidAudience = GetMfaAudience(),
            ValidateIssuerSigningKey = true,
            IssuerSigningKey = GetSigningKey(),
            ValidateLifetime = true,
            ClockSkew = TimeSpan.FromSeconds(15)
        };

        try
        {
            var principal = handler.ValidateToken(challengeToken, parameters, out _);
            if (!string.Equals(principal.FindFirst("mfa_challenge")?.Value, "true", StringComparison.Ordinal))
                return null;

            var sub = principal.FindFirst(JwtRegisteredClaimNames.Sub)?.Value;
            var jti = principal.FindFirst(JwtRegisteredClaimNames.Jti)?.Value;
            if (!Guid.TryParse(sub, out var userId) || !Guid.TryParse(jti, out var challengeId))
                return null;

            return (userId, challengeId);
        }
        catch
        {
            return null;
        }
    }

    private string WriteJwt(
        IEnumerable<Claim> claims,
        DateTimeOffset notBefore,
        DateTimeOffset expires,
        string? audience = null)
    {
        var credentials = new SigningCredentials(GetSigningKey(), SecurityAlgorithms.HmacSha256);
        var token = new JwtSecurityToken(
            issuer: GetIssuer(),
            audience: audience ?? GetAudience(),
            claims: claims,
            notBefore: notBefore.UtcDateTime,
            expires: expires.UtcDateTime,
            signingCredentials: credentials);

        return new JwtSecurityTokenHandler().WriteToken(token);
    }

    private SymmetricSecurityKey GetSigningKey() => _signingKey;

    private static SymmetricSecurityKey CreateSigningKey(string? secret)
    {
        if (string.IsNullOrWhiteSpace(secret) || Encoding.UTF8.GetByteCount(secret) < 32)
        {
            throw new InvalidOperationException(
                "Jwt:SecretKey must be configured and at least 32 UTF-8 bytes.");
        }

        return new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secret));
    }

    private string GetIssuer() => configuration["Jwt:Issuer"] ?? "Nawly.Api";
    private string GetAudience() => configuration["Jwt:Audience"] ?? "Nawly.Clients";
    private string GetMfaAudience() => $"{GetAudience()}.mfa";
}
