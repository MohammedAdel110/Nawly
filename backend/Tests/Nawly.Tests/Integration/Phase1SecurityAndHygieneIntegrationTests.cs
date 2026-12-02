using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.IdentityModel.Tokens;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Token;
using Nawly.Domain.Models.Catalog;
using Nawly.Domain.Models.Identity;
using Nawly.Persistence.Adapters;
using Nawly.Persistence.Contexts;
using Nawly.Shared.Common.Pagination;
using Nawly.Shared.DTOs.Attachment;
using Nawly.Shared.DTOs.Auth.Login;
using Nawly.Shared.DTOs.Auth.Otp;
using Nawly.Shared.DTOs.Auth.Token;
using Nawly.Shared.DTOs.Catalog;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.EnumHelper.DeliveryEnums;
using Nawly.Shared.EnumHelper.StoreEnums;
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

    [Fact]
    public async Task Auth_MfaChallengeToken_IsRejectedOnAuthorizeEndpoints_WhileSucceedingOnMfaVerify_And_JsonWebTokenFallbackEnforcesRevocation()
    {
        using var anon = factory.CreateClient();
        const string mfaPhone = "+201077770022";
        const string mfaPass = "MfaBypassCheck@2026!";

        Guid userId;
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
                    FullName = "MFA Isolation User",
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

            userId = mfaUser.Id;
            await userManager.ResetAuthenticatorKeyAsync(mfaUser);
            await userManager.SetTwoFactorEnabledAsync(mfaUser, true);
            authenticatorKey = (await userManager.GetAuthenticatorKeyAsync(mfaUser))!;
        }

        // 1. Login returns an MFA challenge token with distinct audience ("{Audience}.mfa")
        var loginRes = await LoginAsync(mfaPhone, mfaPass);
        Assert.True(loginRes.RequiresMfa);
        Assert.Null(loginRes.Tokens);
        Assert.False(string.IsNullOrWhiteSpace(loginRes.MfaChallengeToken));

        var rawMfaJwt = new JwtSecurityTokenHandler().ReadJwtToken(loginRes.MfaChallengeToken!);
        Assert.Contains("Nawly.Clients.mfa", rawMfaJwt.Audiences);

        // 2. MFA challenge token MUST be rejected (401) across [Authorize] endpoints and SignalR hubs
        using (var mfaBearerClient = CreateAuthenticatedClient(loginRes.MfaChallengeToken!))
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await mfaBearerClient.GetAsync("/api/v1/profile")).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await mfaBearerClient.GetAsync("/api/v1/addresses")).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await mfaBearerClient.GetAsync("/api/v1/orders")).StatusCode);

            var hubRes = await anon.PostAsync(
                $"/hubs/order-tracking/negotiate?negotiateVersion=1&access_token={Uri.EscapeDataString(loginRes.MfaChallengeToken!)}",
                null);
            Assert.Equal(HttpStatusCode.Unauthorized, hubRes.StatusCode);
        }

        // 3. Defense-in-depth: even if a token carries the normal audience, "mfa_challenge: true" is rejected by OnTokenValidated
        var config = factory.Services.GetRequiredService<IConfiguration>();
        var jwtSecret = config["Jwt:SecretKey"] ?? "Nawly-Dev-JWT-Signing-Key-Change-In-Production-2026!";
        var issuer = config["Jwt:Issuer"] ?? "Nawly.Api";
        var audience = config["Jwt:Audience"] ?? "Nawly.Clients";
        var signingKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtSecret));
        var creds = new SigningCredentials(signingKey, SecurityAlgorithms.HmacSha256);
        var nowUtc = DateTime.UtcNow;

        var craftedMfaNormalAudToken = new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(
            issuer: issuer,
            audience: audience,
            claims:
            [
                new Claim(JwtRegisteredClaimNames.Sub, userId.ToString()),
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim("mfa_challenge", "true")
            ],
            notBefore: nowUtc.AddSeconds(-5),
            expires: nowUtc.AddMinutes(5),
            signingCredentials: creds));

        using (var craftedClient = CreateAuthenticatedClient(craftedMfaNormalAudToken))
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await craftedClient.GetAsync("/api/v1/profile")).StatusCode);
        }

        // 4. The exact same MfaChallengeToken still completes /api/v1/auth/mfa/verify cleanly
        var totpCode = ComputeCurrentTotp(authenticatorKey);
        var verifyRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/mfa/verify",
            new VerifyMfaRequestDto(loginRes.MfaChallengeToken!, totpCode, false, "MfaIsolationTest"),
            Json);
        Assert.Equal(HttpStatusCode.OK, verifyRes.StatusCode);
        var verifiedLogin = await verifyRes.Content.ReadFromJsonAsync<LoginResponseDto>(Json);
        Assert.NotNull(verifiedLogin?.Tokens?.AccessToken);

        using (var fullAccessClient = CreateAuthenticatedClient(verifiedLogin!.Tokens!.AccessToken))
        {
            Assert.Equal(HttpStatusCode.OK, (await fullAccessClient.GetAsync("/api/v1/profile")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await fullAccessClient.GetAsync("/api/v1/addresses")).StatusCode);
        }

        // 5. Verify OnTokenValidated extracts JsonWebToken.ValidFrom when iat & iat_ms claims are omitted
        var tokenWithoutIatOldNbf = new JwtSecurityToken(
            issuer: issuer,
            audience: audience,
            claims:
            [
                new Claim(JwtRegisteredClaimNames.Sub, userId.ToString()),
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim(ClaimTypes.Role, RoleNames.Customer)
            ],
            notBefore: nowUtc.AddSeconds(-30),
            expires: nowUtc.AddMinutes(10),
            signingCredentials: creds);

        var tokenWithoutIatNewNbf = new JwtSecurityToken(
            issuer: issuer,
            audience: audience,
            claims:
            [
                new Claim(JwtRegisteredClaimNames.Sub, userId.ToString()),
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim(ClaimTypes.Role, RoleNames.Customer)
            ],
            notBefore: nowUtc,
            expires: nowUtc.AddMinutes(10),
            signingCredentials: creds);

        Assert.DoesNotContain(tokenWithoutIatOldNbf.Claims, c => c.Type is "iat" or "iat_ms");
        Assert.DoesNotContain(tokenWithoutIatNewNbf.Claims, c => c.Type is "iat" or "iat_ms");

        var oldNbfJwt = new JwtSecurityTokenHandler().WriteToken(tokenWithoutIatOldNbf);
        var newNbfJwt = new JwtSecurityTokenHandler().WriteToken(tokenWithoutIatNewNbf);

        using (var preRevokeClient = CreateAuthenticatedClient(oldNbfJwt))
        {
            Assert.Equal(HttpStatusCode.OK, (await preRevokeClient.GetAsync("/api/v1/profile")).StatusCode);
        }

        var revocationCache = factory.Services.GetRequiredService<ISessionRevocationCache>();
        revocationCache.RevokeUserTokensIssuedBefore(userId, new DateTimeOffset(nowUtc.AddSeconds(-10), TimeSpan.Zero));

        using (var revokedClient = CreateAuthenticatedClient(oldNbfJwt))
        using (var postCutoffClient = CreateAuthenticatedClient(newNbfJwt))
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await revokedClient.GetAsync("/api/v1/profile")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await postCutoffClient.GetAsync("/api/v1/profile")).StatusCode);
        }
    }

    [Fact]
    public async Task Discovery_StoresAndProducts_NeverLeakPendingSuspendedOrRejectedStores()
    {
        using var anon = factory.CreateClient();
        var runToken = Guid.NewGuid().ToString("N")[..8];
        var nonActiveStoreIds = new List<Guid>();
        Guid pendingStoreId;
        Guid suspendedStoreId;
        Guid rejectedStoreId;

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var area = await db.Areas.AsNoTracking().FirstAsync();
            var category = await db.StoreCategories.AsNoTracking().FirstAsync();
            var activeStore = await db.Stores.FirstAsync(s => s.Slug == "el-aseel-nawa");
            var activeCategory = await db.MenuCategories.FirstAsync(c => c.StoreId == activeStore.Id);

            Store AddNonActiveStoreWithProduct(StoreStatus status, string phoneSuffix)
            {
                var store = new Store
                {
                    Slug = $"secretleak-{status.ToString().ToLowerInvariant()}-{runToken}",
                    Name = $"SecretLeakStore {status} {runToken}",
                    NameAr = $"متجر غير مفعل {status} {runToken}",
                    CategoryId = category.Id,
                    AreaId = area.Id,
                    Phone = $"+201999{phoneSuffix}",
                    AddressText = "Nawa Test Street",
                    Status = status,
                    DeliveryMode = DeliveryMode.PlatformCourier,
                    MinOrderAmount = 20m,
                    IsAcceptingOrders = true,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                store.RefreshNormalizedSearchText();

                var menuCat = new MenuCategory
                {
                    StoreId = store.Id,
                    Name = $"HiddenCat {status}",
                    NameAr = $"قسم مخفي {status}",
                    SortOrder = 1,
                    CreatedAt = DateTimeOffset.UtcNow
                };

                var dish = new Product
                {
                    StoreId = store.Id,
                    MenuCategoryId = menuCat.Id,
                    Name = $"SecretLeakDishXYZ {status} {runToken}",
                    NameAr = $"طبق سري {status} {runToken}",
                    Price = 45m,
                    IsAvailable = true,
                    StockQuantity = 10,
                    SortOrder = 1,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                dish.RefreshNormalizedSearchText();

                db.Stores.Add(store);
                db.MenuCategories.Add(menuCat);
                db.Products.Add(dish);
                return store;
            }

            var pendingStore = AddNonActiveStoreWithProduct(StoreStatus.Pending, $"11{runToken[..4]}");
            var suspendedStore = AddNonActiveStoreWithProduct(StoreStatus.Suspended, $"22{runToken[..4]}");
            var rejectedStore = AddNonActiveStoreWithProduct(StoreStatus.Rejected, $"33{runToken[..4]}");

            pendingStoreId = pendingStore.Id;
            suspendedStoreId = suspendedStore.Id;
            rejectedStoreId = rejectedStore.Id;
            nonActiveStoreIds.AddRange([pendingStoreId, suspendedStoreId, rejectedStoreId]);

            // Add an unavailable product under an Active store to verify default AvailableOnly ??= true filtering
            var hiddenUnavailableProduct = new Product
            {
                StoreId = activeStore.Id,
                MenuCategoryId = activeCategory.Id,
                Name = $"HiddenUnavailableDishXYZ {runToken}",
                NameAr = $"طبق غير متاح {runToken}",
                Price = 60m,
                IsAvailable = false,
                StockQuantity = 0,
                SortOrder = 99,
                CreatedAt = DateTimeOffset.UtcNow
            };
            hiddenUnavailableProduct.RefreshNormalizedSearchText();
            db.Products.Add(hiddenUnavailableProduct);

            await db.SaveChangesAsync();
        }

        // 1. Anonymous /api/v1/discovery/stores?status=Pending|Suspended|Rejected must ignore caller status and return ONLY Active stores
        foreach (var query in new[]
        {
            "/api/v1/discovery/stores?status=Pending",
            "/api/v1/discovery/stores?status=Suspended",
            "/api/v1/discovery/stores?status=Rejected",
            $"/api/v1/discovery/stores?search=SecretLeakStore"
        })
        {
            var res = await anon.GetAsync(query);
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var page = await res.Content.ReadFromJsonAsync<PaginationResponse<StoreSummaryDto>>(Json);
            Assert.NotNull(page);
            Assert.All(page!.Data, s => Assert.Equal(StoreStatus.Active, s.Status));
            Assert.DoesNotContain(page.Data, s => nonActiveStoreIds.Contains(s.Id));
        }

        // 2. Anonymous /api/v1/discovery/products must NEVER leak products from Pending, Suspended, or Rejected stores
        var secretDishSearch = await anon.GetFromJsonAsync<PaginationResponse<ProductDto>>(
            $"/api/v1/discovery/products?search=SecretLeakDishXYZ%20{runToken}&availableOnly=false",
            Json);
        Assert.NotNull(secretDishSearch);
        Assert.Equal(0, secretDishSearch!.TotalCount);
        Assert.Empty(secretDishSearch.Data);

        foreach (var nonActiveStoreId in nonActiveStoreIds)
        {
            var byStore = await anon.GetFromJsonAsync<PaginationResponse<ProductDto>>(
                $"/api/v1/discovery/products?storeId={nonActiveStoreId}&availableOnly=false",
                Json);
            Assert.NotNull(byStore);
            Assert.Equal(0, byStore!.TotalCount);
            Assert.Empty(byStore.Data);
        }

        // 3. Default AvailableOnly ??= true excludes unavailable items by default while permitting explicit ?availableOnly=false for Active stores
        var defaultUnavailable = await anon.GetFromJsonAsync<PaginationResponse<ProductDto>>(
            $"/api/v1/discovery/products?search=HiddenUnavailableDishXYZ%20{runToken}",
            Json);
        Assert.NotNull(defaultUnavailable);
        Assert.Empty(defaultUnavailable!.Data);

        var explicitUnavailable = await anon.GetFromJsonAsync<PaginationResponse<ProductDto>>(
            $"/api/v1/discovery/products?search=HiddenUnavailableDishXYZ%20{runToken}&availableOnly=false",
            Json);
        Assert.NotNull(explicitUnavailable);
        var found = Assert.Single(explicitUnavailable!.Data);
        Assert.False(found.IsAvailable);
    }

    [Fact]
    public async Task Auth_FailedPasswordResetPreservesOriginalPassword_And_OtpVerificationIsAtomicUnderConcurrency()
    {
        using var anon = factory.CreateClient();

        async Task EnsureCustomerAsync(string e164Phone, string password)
        {
            await using var scope = factory.Services.CreateAsyncScope();
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();

            if (await userManager.FindByNameAsync(e164Phone) is null)
            {
                var user = new AppUser
                {
                    FullName = $"OTP Race User {e164Phone[^4..]}",
                    PhoneNumber = e164Phone,
                    PhoneNumberConfirmed = true,
                    UserName = e164Phone,
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                Assert.True((await userManager.CreateAsync(user, password)).Succeeded);
                Assert.True((await userManager.AddToRoleAsync(user, RoleNames.Customer)).Succeeded);
                db.CustomerProfiles.Add(new CustomerProfile { UserId = user.Id, CreatedAt = DateTimeOffset.UtcNow });
                await db.SaveChangesAsync();
            }
        }

        // 1. Failed password validation during ResetPasswordWithOtpAsync must NEVER remove the existing password or consume the OTP
        const string resetPhone = "+201077770031";
        const string originalPass = "OriginalPass2026!";
        const string newValidPass = "NewValidPass2026!";
        await EnsureCustomerAsync(resetPhone, originalPass);

        Assert.Equal(HttpStatusCode.OK, (await anon.PostAsJsonAsync("/api/v1/auth/otp/request", new RequestOtpDto(resetPhone, OtpPurpose.PasswordReset), Json)).StatusCode);
        var resetOtp = factory.SmsSender.GetLatestOtp(resetPhone, nameof(OtpPurpose.PasswordReset));
        Assert.False(string.IsNullOrWhiteSpace(resetOtp));

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var authService = scope.ServiceProvider.GetRequiredService<IAuthService>();
            var invalidReset = await authService.ResetPasswordWithOtpAsync(
                new ResetPasswordWithOtpDto(resetPhone, resetOtp!, "NODIGITSORLOWER"));
            Assert.True(invalidReset.IsFailure);
            Assert.Equal("auth.password_reset_failed", invalidReset.Error.Code);
        }

        // Existing password remains intact after failed reset
        var stillLogsIn = await LoginAsync(resetPhone, originalPass);
        Assert.NotNull(stillLogsIn.Tokens?.AccessToken);

        // Failed transaction rolled back OTP consumption, so the exact same OTP succeeds with a valid password
        var validResetRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/password/reset",
            new ResetPasswordWithOtpDto(resetPhone, resetOtp!, newValidPass, "ResetTest"),
            Json);
        Assert.Equal(HttpStatusCode.OK, validResetRes.StatusCode);

        var oldPassAfterReset = await anon.PostAsJsonAsync(
            "/api/v1/auth/login/password",
            new LoginRequestDto(resetPhone, originalPass, "ResetTest"),
            Json);
        Assert.Equal(HttpStatusCode.Unauthorized, oldPassAfterReset.StatusCode);

        var newPassLogin = await LoginAsync(resetPhone, newValidPass);
        Assert.NotNull(newPassLogin.Tokens?.AccessToken);

        // 2. Concurrent valid OTP verification requests cannot consume the same OTP twice (exactly 1 wins, 5 fail with 401)
        const string otpReplayPhone = "+201077770032";
        await EnsureCustomerAsync(otpReplayPhone, "OtpRacePass2026!");

        Assert.Equal(HttpStatusCode.OK, (await anon.PostAsJsonAsync("/api/v1/auth/otp/request", new RequestOtpDto(otpReplayPhone, OtpPurpose.Login), Json)).StatusCode);
        var validOtp = factory.SmsSender.GetLatestOtp(otpReplayPhone, nameof(OtpPurpose.Login));
        Assert.False(string.IsNullOrWhiteSpace(validOtp));

        var replayResponses = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ =>
            anon.PostAsJsonAsync(
                "/api/v1/auth/otp/verify",
                new VerifyOtpDto(otpReplayPhone, validOtp!, OtpPurpose.Login, "OtpReplayRace"),
                Json)));

        Assert.DoesNotContain(replayResponses, r => (int)r.StatusCode >= 500);
        Assert.Single(replayResponses, r => r.StatusCode == HttpStatusCode.OK);
        Assert.Equal(5, replayResponses.Count(r => r.StatusCode == HttpStatusCode.Unauthorized));

        // 3. Concurrent wrong OTP guesses cannot bypass MaxAllowedAttempts (5) and lock out the challenge
        const string otpAttemptPhone = "+201077770033";
        await EnsureCustomerAsync(otpAttemptPhone, "OtpAttemptPass2026!");

        Assert.Equal(HttpStatusCode.OK, (await anon.PostAsJsonAsync("/api/v1/auth/otp/request", new RequestOtpDto(otpAttemptPhone, OtpPurpose.Login), Json)).StatusCode);
        var realOtpForAttemptTest = factory.SmsSender.GetLatestOtp(otpAttemptPhone, nameof(OtpPurpose.Login));
        Assert.False(string.IsNullOrWhiteSpace(realOtpForAttemptTest));
        var wrongOtp = realOtpForAttemptTest == "000000" ? "999999" : "000000";

        var badAttemptResponses = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ =>
            anon.PostAsJsonAsync(
                "/api/v1/auth/otp/verify",
                new VerifyOtpDto(otpAttemptPhone, wrongOtp, OtpPurpose.Login, "OtpAttemptRace"),
                Json)));

        Assert.DoesNotContain(badAttemptResponses, r => (int)r.StatusCode >= 500);
        Assert.All(badAttemptResponses, r => Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode));

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var lockedChallenge = await db.OtpChallenges
                .AsNoTracking()
                .OrderByDescending(c => c.CreatedAt)
                .FirstAsync(c => c.PhoneNumber == otpAttemptPhone && c.Purpose == OtpPurpose.Login);

            Assert.Equal(OtpChallenge.MaxAllowedAttempts, lockedChallenge.Attempts);
            Assert.NotNull(lockedChallenge.ConsumedAt);
        }

        // Submitting the real OTP after 5 failed guesses must still be rejected (401)
        var lockedOutRealRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/otp/verify",
            new VerifyOtpDto(otpAttemptPhone, realOtpForAttemptTest!, OtpPurpose.Login, "OtpAttemptRace"),
            Json);
        Assert.Equal(HttpStatusCode.Unauthorized, lockedOutRealRes.StatusCode);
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
