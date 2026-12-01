using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Nawly.Abstraction.IServices.Token;
using Nawly.Domain.Models.Identity;
using Nawly.Persistence.Adapters;
using Nawly.Persistence.Contexts;
using Nawly.Shared.DTOs.Attachment;
using Nawly.Shared.DTOs.Auth.Login;
using Nawly.Shared.DTOs.Auth.Otp;
using Nawly.Shared.DTOs.Auth.Token;
using Nawly.Shared.EnumHelper.UserEnums;
using Nawly.Web.Workers;

namespace Nawly.Tests.Integration;

public sealed class Phase1SecurityAndHygieneIntegrationTests(NawlyApiFactory factory)
    : IClassFixture<NawlyApiFactory>
{
    private static JsonSerializerOptions Json => NawlyApiFactory.JsonOptions;

    private static readonly byte[] ValidOneByOnePng = Convert.FromBase64String(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");

    private HttpClient CreateAuthenticatedClient(string accessToken)
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        return client;
    }

    private async Task<LoginResponseDto> LoginAsync(string identifier, string password)
    {
        using var anon = factory.CreateClient();
        var res = await anon.PostAsJsonAsync(
            "/api/v1/auth/login/password",
            new LoginRequestDto(identifier, password, "SecurityHardeningTests"),
            Json);

        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var dto = await res.Content.ReadFromJsonAsync<LoginResponseDto>(Json);
        Assert.NotNull(dto);
        return dto!;
    }

    [Fact]
    public async Task Auth_OtpAndLoginAntiEnumeration_And_SmsFailureDoesNotFailSilently()
    {
        using var anon = factory.CreateClient();

        // 1. OTP request for Register returns identical 200 OK shape for existing and non-existent phones,
        //    only dispatching an SMS when the phone is eligible.
        var existingRegOtpRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/otp/request",
            new RequestOtpDto("01000000020", OtpPurpose.Register),
            Json);
        Assert.Equal(HttpStatusCode.OK, existingRegOtpRes.StatusCode);
        var existingRegPayload = await existingRegOtpRes.Content.ReadFromJsonAsync<RequestOtpResponseDto>(Json);
        Assert.NotNull(existingRegPayload);
        Assert.Null(factory.SmsSender.GetLatestOtp("+201000000020", nameof(OtpPurpose.Register)));

        const string freshRegPhone = "01077770001";
        var newRegOtpRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/otp/request",
            new RequestOtpDto(freshRegPhone, OtpPurpose.Register),
            Json);
        Assert.Equal(HttpStatusCode.OK, newRegOtpRes.StatusCode);
        var newRegPayload = await newRegOtpRes.Content.ReadFromJsonAsync<RequestOtpResponseDto>(Json);
        Assert.NotNull(newRegPayload);
        Assert.Equal(existingRegPayload!.CooldownSeconds, newRegPayload!.CooldownSeconds);
        Assert.False(string.IsNullOrWhiteSpace(factory.SmsSender.GetLatestOtp("+201077770001", nameof(OtpPurpose.Register))));

        // 2. OTP request for PasswordReset returns identical 200 OK shape for unregistered vs registered phones.
        var unknownResetOtpRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/otp/request",
            new RequestOtpDto("01077770002", OtpPurpose.PasswordReset),
            Json);
        Assert.Equal(HttpStatusCode.OK, unknownResetOtpRes.StatusCode);
        Assert.Null(factory.SmsSender.GetLatestOtp("+201077770002", nameof(OtpPurpose.PasswordReset)));

        // 3. Password login returns identical 401 ("auth.invalid_credentials") across non-existent, wrong password, suspended, and passwordless accounts.
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();

            if (await userManager.FindByNameAsync("+201077770003") is null)
            {
                var suspendedUser = new AppUser
                {
                    FullName = "Suspended Account",
                    PhoneNumber = "+201077770003",
                    PhoneNumberConfirmed = true,
                    UserName = "+201077770003",
                    Status = UserStatus.Suspended,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                Assert.True((await userManager.CreateAsync(suspendedUser, "Pass@2026!")).Succeeded);
            }

            if (await userManager.FindByNameAsync("+201077770004") is null)
            {
                var passwordlessUser = new AppUser
                {
                    FullName = "Passwordless Account",
                    PhoneNumber = "+201077770004",
                    PhoneNumberConfirmed = true,
                    UserName = "+201077770004",
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                Assert.True((await userManager.CreateAsync(passwordlessUser)).Succeeded);
            }
        }

        var loginProbes = new[]
        {
            new LoginRequestDto("01077779999", "AnyPass@2026!", "Probe"), // Non-existent
            new LoginRequestDto("01000000020", "WrongPass@2026!", "Probe"), // Wrong password
            new LoginRequestDto("01077770003", "Pass@2026!", "Probe"), // Suspended account
            new LoginRequestDto("01077770004", "AnyPass@2026!", "Probe") // Passwordless account
        };

        var errorCodes = new List<string>();
        var errorDetails = new List<string>();
        foreach (var probe in loginProbes)
        {
            var res = await anon.PostAsJsonAsync("/api/v1/auth/login/password", probe, Json);
            Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
            var body = await res.Content.ReadFromJsonAsync<JsonElement>(Json);
            errorCodes.Add(body.GetProperty("code").GetString()!);
            errorDetails.Add(body.GetProperty("detail").GetString()!);
        }

        Assert.All(errorCodes, c => Assert.Equal("auth.invalid_credentials", c));
        Assert.Single(errorDetails.Distinct());

        // 4. SMS gateway failure must NOT be swallowed — returns 503 ServiceUnavailable and does not lock cooldown.
        const string smsFailPhone = "01077770005";
        try
        {
            factory.SmsSender.SimulateFailure = true;
            var failRes = await anon.PostAsJsonAsync(
                "/api/v1/auth/otp/request",
                new RequestOtpDto(smsFailPhone, OtpPurpose.Register),
                Json);

            Assert.Equal(HttpStatusCode.ServiceUnavailable, failRes.StatusCode);
            var failJson = await failRes.Content.ReadFromJsonAsync<JsonElement>(Json);
            Assert.Equal("sms.delivery_failed", failJson.GetProperty("code").GetString());
        }
        finally
        {
            factory.SmsSender.SimulateFailure = false;
        }

        // Retrying immediately once gateway recovers succeeds (wasn't stuck in cooldown from the failed send).
        var recoverRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/otp/request",
            new RequestOtpDto(smsFailPhone, OtpPurpose.Register),
            Json);
        Assert.Equal(HttpStatusCode.OK, recoverRes.StatusCode);
    }

    [Fact]
    public async Task Auth_MfaChallengeToken_IsSingleUseAndAttemptCapped_And_RefreshRotationIsAtomic()
    {
        using var anon = factory.CreateClient();
        const string mfaPhone = "+201077770010";
        const string mfaPass = "MfaStrongPass@2026!";

        string authenticatorKey;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();

            var mfaUser = await userManager.FindByNameAsync(mfaPhone);
            if (mfaUser is null)
            {
                mfaUser = new AppUser
                {
                    FullName = "MFA Hardened User",
                    PhoneNumber = mfaPhone,
                    PhoneNumberConfirmed = true,
                    UserName = mfaPhone,
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                Assert.True((await userManager.CreateAsync(mfaUser, mfaPass)).Succeeded);
                Assert.True((await userManager.AddToRoleAsync(mfaUser, RoleNames.Customer)).Succeeded);
                db.CustomerProfiles.Add(new CustomerProfile { UserId = mfaUser.Id, CreatedAt = DateTimeOffset.UtcNow });
                await db.SaveChangesAsync();
            }

            await userManager.ResetAuthenticatorKeyAsync(mfaUser);
            await userManager.SetTwoFactorEnabledAsync(mfaUser, true);
            authenticatorKey = (await userManager.GetAuthenticatorKeyAsync(mfaUser))!;
        }

        // 1. Exceeding 3 failed attempts invalidates the MFA challenge token even if a valid TOTP is later supplied.
        var loginRes1 = await LoginAsync(mfaPhone, mfaPass);
        Assert.True(loginRes1.RequiresMfa);
        Assert.False(string.IsNullOrWhiteSpace(loginRes1.MfaChallengeToken));

        for (var i = 0; i < 3; i++)
        {
            var badMfa = await anon.PostAsJsonAsync(
                "/api/v1/auth/mfa/verify",
                new VerifyMfaRequestDto(loginRes1.MfaChallengeToken!, "000000", false, "MfaTest"),
                Json);
            Assert.Equal(HttpStatusCode.Unauthorized, badMfa.StatusCode);
        }

        var validCode = ComputeCurrentTotp(authenticatorKey);
        var lockedChallengeRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/mfa/verify",
            new VerifyMfaRequestDto(loginRes1.MfaChallengeToken!, validCode, false, "MfaTest"),
            Json);
        Assert.Equal(HttpStatusCode.Unauthorized, lockedChallengeRes.StatusCode);

        // 2. Fresh MFA challenge token succeeds once and cannot be replayed immediately afterward.
        var loginRes2 = await LoginAsync(mfaPhone, mfaPass);
        Assert.True(loginRes2.RequiresMfa);
        var validCode2 = ComputeCurrentTotp(authenticatorKey);

        var okMfa = await anon.PostAsJsonAsync(
            "/api/v1/auth/mfa/verify",
            new VerifyMfaRequestDto(loginRes2.MfaChallengeToken!, validCode2, false, "MfaTest"),
            Json);
        Assert.Equal(HttpStatusCode.OK, okMfa.StatusCode);
        var mfaLoginDto = await okMfa.Content.ReadFromJsonAsync<LoginResponseDto>(Json);
        Assert.NotNull(mfaLoginDto?.Tokens?.RefreshToken);

        var replayMfa = await anon.PostAsJsonAsync(
            "/api/v1/auth/mfa/verify",
            new VerifyMfaRequestDto(loginRes2.MfaChallengeToken!, validCode2, false, "MfaTest"),
            Json);
        Assert.Equal(HttpStatusCode.Unauthorized, replayMfa.StatusCode);

        // 3a. Sequential refresh rotation (T1 -> T2): T1 is marked Rotated and ReplacedByTokenId points to committed T2.
        var token1Raw = mfaLoginDto!.Tokens!.RefreshToken!;
        var seqRes = await anon.PostAsJsonAsync("/api/v1/auth/token/refresh", new RefreshTokenRequestDto(token1Raw), Json);
        Assert.Equal(HttpStatusCode.OK, seqRes.StatusCode);
        var token2Dto = (await seqRes.Content.ReadFromJsonAsync<AuthTokenDto>(Json))!;
        Assert.False(string.IsNullOrWhiteSpace(token2Dto.RefreshToken));
        Assert.NotEqual(token1Raw, token2Dto.RefreshToken);

        Guid familyId;
        Guid token2Id;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var tokenSvc = scope.ServiceProvider.GetRequiredService<ITokenService>();

            var t1Hash = tokenSvc.HashToken(token1Raw);
            var t2Hash = tokenSvc.HashToken(token2Dto.RefreshToken!);

            var t1Row = await db.RefreshTokens.AsNoTracking().FirstAsync(r => r.TokenHash == t1Hash);
            var t2Row = await db.RefreshTokens.AsNoTracking().FirstAsync(r => r.TokenHash == t2Hash);

            Assert.Equal(t1Row.FamilyId, t2Row.FamilyId);
            Assert.NotNull(t1Row.RevokedAt);
            Assert.Equal("Rotated", t1Row.RevokedReason);
            Assert.Equal(t2Row.Id, t1Row.ReplacedByTokenId);
            Assert.Null(t2Row.RevokedAt);

            familyId = t1Row.FamilyId;
            token2Id = t2Row.Id;
        }

        // 3b. 5 concurrent refresh rotation calls on T2: 1 winner creates T3, 4 concurrent losers roll back cleanly,
        //     and reuse detection revokes the entire token family (including T3).
        var refreshResponses = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ =>
            anon.PostAsJsonAsync("/api/v1/auth/token/refresh", new RefreshTokenRequestDto(token2Dto.RefreshToken!), Json)));

        Assert.DoesNotContain(refreshResponses, r => (int)r.StatusCode >= 500);
        var winnerResponse = Assert.Single(refreshResponses, r => r.StatusCode == HttpStatusCode.OK);
        Assert.Equal(4, refreshResponses.Count(r => r.StatusCode == HttpStatusCode.Unauthorized));

        var token3Dto = (await winnerResponse.Content.ReadFromJsonAsync<AuthTokenDto>(Json))!;
        Assert.False(string.IsNullOrWhiteSpace(token3Dto.RefreshToken));

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var tokenSvc = scope.ServiceProvider.GetRequiredService<ITokenService>();
            var t3Hash = tokenSvc.HashToken(token3Dto.RefreshToken!);

            var familyTokens = await db.RefreshTokens
                .AsNoTracking()
                .Where(r => r.FamilyId == familyId)
                .ToListAsync();

            // Exactly T1, T2, T3 — all 4 concurrent loser inserts were rolled back cleanly!
            Assert.Equal(3, familyTokens.Count);

            var t2AfterRace = Assert.Single(familyTokens, r => r.Id == token2Id);
            var t3Row = Assert.Single(familyTokens, r => r.TokenHash == t3Hash);
            Assert.Equal(t3Row.Id, t2AfterRace.ReplacedByTokenId);
            Assert.NotNull(t3Row.RevokedAt);
            Assert.Equal("ReuseDetected", t3Row.RevokedReason);
        }

        // Token T3 from the compromised family is now unusable.
        var useT3Res = await anon.PostAsJsonAsync("/api/v1/auth/token/refresh", new RefreshTokenRequestDto(token3Dto.RefreshToken!), Json);
        Assert.Equal(HttpStatusCode.Unauthorized, useT3Res.StatusCode);
    }

    [Fact]
    public async Task SignalR_HubEndpoints_EnforceCloseOnAuthenticationExpiration()
    {
        var dispatcherOptions = new HttpConnectionDispatcherOptions();
        Assert.False(dispatcherOptions.CloseOnAuthenticationExpiration);
        Nawly.Web.Extensions.WebRealtimeExtensions.ConfigureHubDispatcherOptions(dispatcherOptions);
        Assert.True(dispatcherOptions.CloseOnAuthenticationExpiration);

        var endpointDataSource = factory.Services.GetRequiredService<EndpointDataSource>();
        var hubEndpoints = endpointDataSource.Endpoints
            .OfType<RouteEndpoint>()
            .Where(e => e.RoutePattern.RawText?.StartsWith("/hubs/", StringComparison.OrdinalIgnoreCase) == true &&
                        !e.RoutePattern.RawText.EndsWith("/negotiate", StringComparison.OrdinalIgnoreCase))
            .ToList();

        Assert.Contains(hubEndpoints, e => e.RoutePattern.RawText == "/hubs/order-tracking");
        Assert.Contains(hubEndpoints, e => e.RoutePattern.RawText == "/hubs/dispatch");
        Assert.Contains(hubEndpoints, e => e.RoutePattern.RawText == "/hubs/store-orders");
        Assert.Contains(hubEndpoints, e => e.RoutePattern.RawText == "/hubs/store-catalog");

        using var anon = factory.CreateClient();
        foreach (var path in new[] { "/hubs/order-tracking", "/hubs/dispatch", "/hubs/store-orders" })
        {
            var negotiateRes = await anon.PostAsync($"{path}/negotiate?negotiateVersion=1", null);
            Assert.Equal(HttpStatusCode.Unauthorized, negotiateRes.StatusCode);
        }

        var publicCatalogNegotiate = await anon.PostAsync("/hubs/store-catalog/negotiate?negotiateVersion=1", null);
        Assert.Equal(HttpStatusCode.OK, publicCatalogNegotiate.StatusCode);
    }

    [Fact]
    public async Task Uploads_ServerControlledPaths_SkiaSharpReencoding_KycEncryptedAtRest_And_OrphanedKycCleanup()
    {
        using var anon = factory.CreateClient();
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        var courierLogin = await LoginAsync("01000000030", "NawlyDemo@2026!");

        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);
        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        using var courierClient = CreateAuthenticatedClient(courierLogin.Tokens!.AccessToken);

        // 1. Store portal upload ignores arbitrary client folder inputs and always lands under "catalog/".
        using (var storeForm = new MultipartFormDataContent())
        {
            var imgContent = new ByteArrayContent(ValidOneByOnePng);
            imgContent.Headers.ContentType = new MediaTypeHeaderValue("image/png");
            storeForm.Add(imgContent, "file", "menu-item.png");
            storeForm.Add(new StringContent("../../evil-path"), "folder");

            var storeUpRes = await storeClient.PostAsync("/api/v1/store-portal/media/upload", storeForm);
            Assert.Equal(HttpStatusCode.Created, storeUpRes.StatusCode);
            var storeUploaded = (await storeUpRes.Content.ReadFromJsonAsync<UploadedFileDto>(Json))!;
            Assert.StartsWith("catalog/", storeUploaded.StorageKey, StringComparison.OrdinalIgnoreCase);
        }

        // 2. Courier portal upload accepts only whitelisted kinds and rejects arbitrary folder/kind values.
        using (var badCourierForm = new MultipartFormDataContent())
        {
            var imgContent = new ByteArrayContent(ValidOneByOnePng);
            imgContent.Headers.ContentType = new MediaTypeHeaderValue("image/png");
            badCourierForm.Add(imgContent, "file", "probe.png");
            badCourierForm.Add(new StringContent("../secrets"), "kind");

            var badKindRes = await courierClient.PostAsync("/api/v1/courier/media/upload", badCourierForm);
            Assert.Equal(HttpStatusCode.BadRequest, badKindRes.StatusCode);
        }

        // 3. Corrupted payload spoofing PNG magic bytes is rejected by ImageSharp re-encoder (400 BadRequest).
        using (var corruptForm = new MultipartFormDataContent())
        {
            byte[] spoofedPng = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0xDE, 0xAD, 0xBE, 0xEF];
            var corruptContent = new ByteArrayContent(spoofedPng);
            corruptContent.Headers.ContentType = new MediaTypeHeaderValue("image/png");
            corruptForm.Add(corruptContent, "file", "fake.png");

            var corruptRes = await anon.PostAsync("/api/v1/courier/apply/upload", corruptForm);
            Assert.Equal(HttpStatusCode.BadRequest, corruptRes.StatusCode);
        }

        // 4. Polyglot PNG (ValidOneByOnePng + trailing "<script>alert(1)</script>") uploaded anonymously:
        //    - Stored under server-controlled "courier-kyc/"
        //    - Encrypted at rest on disk with AES-256-GCM ("NWKYC01\0") — neither raw PNG header nor script payload on disk
        //    - Authenticated AdminOps read decrypts and returns re-encoded clean PNG without "<script>" bytes!
        var scriptTrailer = "<script>alert(1)</script>"u8.ToArray();
        var polyglotBytes = new byte[ValidOneByOnePng.Length + scriptTrailer.Length];
        ValidOneByOnePng.CopyTo(polyglotBytes, 0);
        scriptTrailer.CopyTo(polyglotBytes, ValidOneByOnePng.Length);

        UploadedFileDto uploadedKyc;
        using (var kycForm = new MultipartFormDataContent())
        {
            var polyContent = new ByteArrayContent(polyglotBytes);
            polyContent.Headers.ContentType = new MediaTypeHeaderValue("image/png");
            kycForm.Add(polyContent, "file", "national-id.png");

            var kycRes = await anon.PostAsync("/api/v1/courier/apply/upload", kycForm);
            Assert.Equal(HttpStatusCode.Created, kycRes.StatusCode);
            uploadedKyc = (await kycRes.Content.ReadFromJsonAsync<UploadedFileDto>(Json))!;
        }

        Assert.StartsWith("courier-kyc/", uploadedKyc.StorageKey, StringComparison.OrdinalIgnoreCase);

        var diskPath = Path.Combine(factory.PrivateUploadsPath, uploadedKyc.StorageKey.Replace('/', Path.DirectorySeparatorChar));
        Assert.True(File.Exists(diskPath));
        var onDiskBytes = await File.ReadAllBytesAsync(diskPath);
        Assert.Equal("NWKYC01\0"u8.ToArray(), onDiskBytes[..8]);
        Assert.DoesNotContain("<script>", Encoding.ASCII.GetString(onDiskBytes), StringComparison.OrdinalIgnoreCase);

        var decryptedReadRes = await adminClient.GetAsync($"/api/v1/media/private/{uploadedKyc.StorageKey}");
        Assert.Equal(HttpStatusCode.OK, decryptedReadRes.StatusCode);
        var returnedBytes = await decryptedReadRes.Content.ReadAsByteArrayAsync();
        Assert.Equal(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }, returnedBytes[..8]);
        Assert.DoesNotContain("<script>", Encoding.ASCII.GetString(returnedBytes), StringComparison.OrdinalIgnoreCase);

        // 5. Orphaned KYC cleanup removes backdated unreferenced KYC files while preserving DB-referenced KYC files.
        using var referencedForm = new MultipartFormDataContent();
        var refContent = new ByteArrayContent(ValidOneByOnePng);
        refContent.Headers.ContentType = new MediaTypeHeaderValue("image/png");
        referencedForm.Add(refContent, "file", "referenced.png");
        var refRes = await anon.PostAsync("/api/v1/courier/apply/upload", referencedForm);
        Assert.Equal(HttpStatusCode.Created, refRes.StatusCode);
        var refUploaded = (await refRes.Content.ReadFromJsonAsync<UploadedFileDto>(Json))!;
        var refDiskPath = Path.Combine(factory.PrivateUploadsPath, refUploaded.StorageKey.Replace('/', Path.DirectorySeparatorChar));

        // Link refUploaded.StorageKey to an existing courier's PhotoRef so it is referenced
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var courier = await db.CourierProfiles.FirstAsync();
            courier.PhotoRef = refUploaded.StorageKey;
            await db.SaveChangesAsync();
        }

        var oldUtc = DateTime.UtcNow.AddHours(-48);
        File.SetLastWriteTimeUtc(diskPath, oldUtc);
        File.SetLastWriteTimeUtc(refDiskPath, oldUtc);

        var cleanupWorker = new DataRetentionCleanupWorker(
            factory.Services.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<DataRetentionCleanupWorker>.Instance);
        await cleanupWorker.RunCleanupIterationAsync();

        Assert.False(File.Exists(diskPath));
        Assert.True(File.Exists(refDiskPath));
    }

    private static string ComputeCurrentTotp(string base32Secret)
    {
        var secretBytes = DecodeBase32(base32Secret);
        var timestep = DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 30;
        Span<byte> counter = stackalloc byte[8];
        for (var i = 7; i >= 0; i--)
        {
            counter[i] = (byte)(timestep & 0xFF);
            timestep >>= 8;
        }

        using var hmac = new HMACSHA1(secretBytes);
        var hash = hmac.ComputeHash(counter.ToArray());
        var offset = hash[^1] & 0x0F;
        var binary = ((hash[offset] & 0x7F) << 24)
                     | ((hash[offset + 1] & 0xFF) << 16)
                     | ((hash[offset + 2] & 0xFF) << 8)
                     | (hash[offset + 3] & 0xFF);
        var otp = binary % 1_000_000;
        return otp.ToString("D6");
    }

    private static byte[] DecodeBase32(string base32)
    {
        const string alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        var cleaned = base32.Trim().Replace(" ", string.Empty).TrimEnd('=').ToUpperInvariant();
        var bytes = new List<byte>(cleaned.Length * 5 / 8);
        var buffer = 0;
        var bitsLeft = 0;

        foreach (var c in cleaned)
        {
            var val = alphabet.IndexOf(c);
            if (val < 0)
                continue;

            buffer = (buffer << 5) | val;
            bitsLeft += 5;
            if (bitsLeft >= 8)
            {
                bytes.Add((byte)((buffer >> (bitsLeft - 8)) & 0xFF));
                bitsLeft -= 8;
            }
        }

        return bytes.ToArray();
    }
}
