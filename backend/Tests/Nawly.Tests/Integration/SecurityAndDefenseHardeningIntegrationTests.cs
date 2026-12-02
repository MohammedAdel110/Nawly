using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Models.Catalog;
using Nawly.Domain.Models.Delivery;
using Nawly.Domain.Models.Identity;
using Nawly.Persistence.Contexts;
using Nawly.Services.ServicesImplementation;
using Nawly.Shared.Common.Pagination;
using Nawly.Shared.DTOs.Address;
using Nawly.Shared.DTOs.Admin;
using Nawly.Shared.DTOs.Auth.Login;
using Nawly.Shared.DTOs.Auth.Otp;
using Nawly.Shared.DTOs.Cart;
using Nawly.Shared.DTOs.Catalog;
using Nawly.Shared.DTOs.Delivery;
using Nawly.Shared.DTOs.Geography;
using Nawly.Shared.DTOs.Notification;
using Nawly.Shared.DTOs.Order;
using Nawly.Shared.DTOs.Profile;
using Nawly.Shared.DTOs.Review;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.EnumHelper.DeliveryEnums;
using Nawly.Shared.EnumHelper.NotificationEnums;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;
using Nawly.Shared.EnumHelper.StoreEnums;
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Tests.Integration;

public sealed class SecurityAndDefenseHardeningIntegrationTests(NawlyApiFactory factory)
    : IClassFixture<NawlyApiFactory>
{
    private static JsonSerializerOptions Json => NawlyApiFactory.JsonOptions;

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
    public async Task AdminOtpLogin_BlockedOnRequestAndVerify_And_MfaEnrollmentLifecycleAndLockoutWorkEndToEnd()
    {
        using var anon = factory.CreateClient();

        // 1. Admin user requesting Login OTP triggers decoy path (200 OK, zero SMS sent)
        const string adminPhone = "+201000000001";
        var otpReqRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/otp/request",
            new RequestOtpDto(adminPhone, OtpPurpose.Login),
            Json);
        Assert.Equal(HttpStatusCode.OK, otpReqRes.StatusCode);
        Assert.Null(factory.SmsSender.GetLatestOtp(adminPhone, nameof(OtpPurpose.Login)));

        // Even if a non-decoy valid OtpChallenge exists for the admin, VerifyOtp rejects it (401) and does not consume it.
        const string seededPlainCode = "654321";
        Guid manualChallengeId;
        await using (var setupScope = factory.Services.CreateAsyncScope())
        {
            var db = setupScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var protector = setupScope.ServiceProvider.GetRequiredService<SecretCodeProtector>();
            var challenge = new OtpChallenge
            {
                PhoneNumber = adminPhone,
                Purpose = OtpPurpose.Login,
                CodeHash = protector.HashSecretCode(seededPlainCode),
                Attempts = 0,
                ExpiresAt = DateTimeOffset.UtcNow.AddMinutes(5),
                CreatedAt = DateTimeOffset.UtcNow
            };
            db.OtpChallenges.Add(challenge);
            await db.SaveChangesAsync();
            manualChallengeId = challenge.Id;
        }

        try
        {
            var verifyAdminOtpRes = await anon.PostAsJsonAsync(
                "/api/v1/auth/otp/verify",
                new VerifyOtpDto(adminPhone, seededPlainCode, OtpPurpose.Login, "AdminOtpTest"),
                Json);
            Assert.Equal(HttpStatusCode.Unauthorized, verifyAdminOtpRes.StatusCode);

            await using var checkScope = factory.Services.CreateAsyncScope();
            var db = checkScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var persisted = await db.OtpChallenges.AsNoTracking().FirstAsync(c => c.Id == manualChallengeId);
            Assert.Null(persisted.ConsumedAt);
        }
        finally
        {
            await using var cleanScope = factory.Services.CreateAsyncScope();
            var db = cleanScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            await db.OtpChallenges.IgnoreQueryFilters().Where(c => c.Id == manualChallengeId).ExecuteDeleteAsync();
        }

        // 2. Full MFA enrollment lifecycle on a fresh user: setup -> enable -> password+MFA login -> disable
        const string mfaUserPhone = "+201088880041";
        const string mfaUserPass = "MfaEnroll@2026!";
        Guid mfaUserId;

        await using (var userScope = factory.Services.CreateAsyncScope())
        {
            var userManager = userScope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var db = userScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var existing = await userManager.FindByNameAsync(mfaUserPhone);
            if (existing is null)
            {
                existing = new AppUser
                {
                    FullName = "MFA Enrollment Tester",
                    PhoneNumber = mfaUserPhone,
                    PhoneNumberConfirmed = true,
                    UserName = mfaUserPhone,
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                Assert.True((await userManager.CreateAsync(existing, mfaUserPass)).Succeeded);
                Assert.True((await userManager.AddToRoleAsync(existing, RoleNames.Customer)).Succeeded);
                db.CustomerProfiles.Add(new CustomerProfile { UserId = existing.Id, CreatedAt = DateTimeOffset.UtcNow });
                await db.SaveChangesAsync();
            }

            mfaUserId = existing.Id;
        }

        var initialLogin = await LoginAsync(mfaUserPhone, mfaUserPass);
        Assert.False(initialLogin.RequiresMfa);
        Assert.NotNull(initialLogin.Tokens?.AccessToken);

        using var userClient = CreateAuthenticatedClient(initialLogin.Tokens!.AccessToken);

        // Setup MFA
        var setupRes = await userClient.PostAsync("/api/v1/auth/mfa/setup", null);
        Assert.Equal(HttpStatusCode.OK, setupRes.StatusCode);
        var setupDto = (await setupRes.Content.ReadFromJsonAsync<MfaSetupResponseDto>(Json))!;
        Assert.False(string.IsNullOrWhiteSpace(setupDto.SharedKey));
        Assert.StartsWith("otpauth://totp/Nawly:", setupDto.AuthenticatorUri, StringComparison.Ordinal);
        Assert.Contains($"secret={Uri.EscapeDataString(setupDto.SharedKey)}", setupDto.AuthenticatorUri, StringComparison.Ordinal);

        // Enable rejects wrong TOTP code
        var wrongEnableRes = await userClient.PostAsJsonAsync(
            "/api/v1/auth/mfa/enable",
            new EnableMfaRequestDto("000000"),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, wrongEnableRes.StatusCode);

        // Enable succeeds with valid TOTP code and returns 10 recovery codes
        var enableCode = ComputeCurrentTotp(setupDto.SharedKey);
        var enableRes = await userClient.PostAsJsonAsync(
            "/api/v1/auth/mfa/enable",
            new EnableMfaRequestDto(enableCode),
            Json);
        Assert.Equal(HttpStatusCode.OK, enableRes.StatusCode);
        var enableDto = (await enableRes.Content.ReadFromJsonAsync<EnableMfaResponseDto>(Json))!;
        Assert.Equal(10, enableDto.RecoveryCodes.Count);
        Assert.All(enableDto.RecoveryCodes, rc => Assert.False(string.IsNullOrWhiteSpace(rc)));

        // Password login now requires MFA
        var mfaChallengeLogin = await LoginAsync(mfaUserPhone, mfaUserPass);
        Assert.True(mfaChallengeLogin.RequiresMfa);
        Assert.False(string.IsNullOrWhiteSpace(mfaChallengeLogin.MfaChallengeToken));

        var mfaVerifyRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/mfa/verify",
            new VerifyMfaRequestDto(mfaChallengeLogin.MfaChallengeToken!, ComputeCurrentTotp(setupDto.SharedKey), false, "MfaEnroll"),
            Json);
        Assert.Equal(HttpStatusCode.OK, mfaVerifyRes.StatusCode);
        var mfaVerifiedDto = (await mfaVerifyRes.Content.ReadFromJsonAsync<LoginResponseDto>(Json))!;
        Assert.NotNull(mfaVerifiedDto.Tokens?.AccessToken);

        using var mfaSessionClient = CreateAuthenticatedClient(mfaVerifiedDto.Tokens!.AccessToken);

        // Disable rejects wrong password (401), then succeeds with right password (204)
        var badDisableRes = await mfaSessionClient.PostAsJsonAsync(
            "/api/v1/auth/mfa/disable",
            new DisableMfaRequestDto("WrongPassword1!"),
            Json);
        Assert.Equal(HttpStatusCode.Unauthorized, badDisableRes.StatusCode);

        var okDisableRes = await mfaSessionClient.PostAsJsonAsync(
            "/api/v1/auth/mfa/disable",
            new DisableMfaRequestDto(mfaUserPass),
            Json);
        Assert.Equal(HttpStatusCode.NoContent, okDisableRes.StatusCode);

        var postDisableLogin = await LoginAsync(mfaUserPhone, mfaUserPass);
        Assert.False(postDisableLogin.RequiresMfa);
        Assert.NotNull(postDisableLogin.Tokens?.AccessToken);

        // 3. MFA failures increment Identity AccessFailedCount and enforce lockout (MaxFailedAccessAttempts = 5)
        const string lockoutPhone = "+201088880042";
        const string lockoutPass = "MfaLockout@2026!";
        string lockoutSecret;

        await using (var lockScope = factory.Services.CreateAsyncScope())
        {
            var userManager = lockScope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var db = lockScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var lockUser = await userManager.FindByNameAsync(lockoutPhone);
            if (lockUser is null)
            {
                lockUser = new AppUser
                {
                    FullName = "MFA Lockout User",
                    PhoneNumber = lockoutPhone,
                    PhoneNumberConfirmed = true,
                    UserName = lockoutPhone,
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                Assert.True((await userManager.CreateAsync(lockUser, lockoutPass)).Succeeded);
                Assert.True((await userManager.AddToRoleAsync(lockUser, RoleNames.Customer)).Succeeded);
                db.CustomerProfiles.Add(new CustomerProfile { UserId = lockUser.Id, CreatedAt = DateTimeOffset.UtcNow });
                await db.SaveChangesAsync();
            }

            await userManager.ResetAuthenticatorKeyAsync(lockUser);
            await userManager.SetTwoFactorEnabledAsync(lockUser, true);
            lockoutSecret = (await userManager.GetAuthenticatorKeyAsync(lockUser))!;
        }

        // Challenge 1: 3 failed MFA attempts
        var lockLogin1 = await LoginAsync(lockoutPhone, lockoutPass);
        Assert.True(lockLogin1.RequiresMfa);
        for (var i = 0; i < 3; i++)
        {
            var fail1 = await anon.PostAsJsonAsync(
                "/api/v1/auth/mfa/verify",
                new VerifyMfaRequestDto(lockLogin1.MfaChallengeToken!, "000000", false, "LockTest"),
                Json);
            Assert.Equal(HttpStatusCode.Unauthorized, fail1.StatusCode);
        }

        // Challenge 2: password login succeeds while under 5 failures (AccessFailedCount=3 preserved)
        var lockLogin2 = await LoginAsync(lockoutPhone, lockoutPass);
        Assert.True(lockLogin2.RequiresMfa);

        // 2 more failed MFA attempts reach 5 -> locks account out!
        for (var i = 0; i < 2; i++)
        {
            var fail2 = await anon.PostAsJsonAsync(
                "/api/v1/auth/mfa/verify",
                new VerifyMfaRequestDto(lockLogin2.MfaChallengeToken!, "000000", false, "LockTest"),
                Json);
            Assert.Equal(HttpStatusCode.Unauthorized, fail2.StatusCode);
        }

        // Even a valid TOTP on Challenge 2 AND a fresh password login are now rejected (401) due to lockout
        var blockedValidMfa = await anon.PostAsJsonAsync(
            "/api/v1/auth/mfa/verify",
            new VerifyMfaRequestDto(lockLogin2.MfaChallengeToken!, ComputeCurrentTotp(lockoutSecret), false, "LockTest"),
            Json);
        Assert.Equal(HttpStatusCode.Unauthorized, blockedValidMfa.StatusCode);

        var blockedPasswordLogin = await anon.PostAsJsonAsync(
            "/api/v1/auth/login/password",
            new LoginRequestDto(lockoutPhone, lockoutPass, "LockTest"),
            Json);
        Assert.Equal(HttpStatusCode.Unauthorized, blockedPasswordLogin.StatusCode);

        // Touch mfaUserId to ensure unused variable analyzer stays quiet
        Assert.NotEqual(Guid.Empty, mfaUserId);
    }

    [Fact]
    public async Task DeliveryFailure_FromPrePickupAndAdminFail_MaintainsOrderDeliveryConsistencyAndFreesCourier()
    {
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);
        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);

        Assert.Equal(HttpStatusCode.NoContent, (await storeClient.PostAsync("/api/v1/store-portal/resume", null)).StatusCode);
        var open24Hours = Enum.GetValues<DayOfWeek>()
            .Select(d => new StoreOpeningHourDto(d, new TimeOnly(0, 0), new TimeOnly(23, 59), false))
            .ToList();
        Assert.Equal(HttpStatusCode.NoContent, (await storeClient.PutAsJsonAsync("/api/v1/store-portal/opening-hours", open24Hours, Json)).StatusCode);

        var menu = await storeClient.GetFromJsonAsync<StoreMenuDto>("/api/v1/store-portal/menu", Json);
        var productRes = await storeClient.PostAsJsonAsync(
            "/api/v1/store-portal/menu/products",
            new UpsertProductDto(menu!.Categories[0].Id, "Failure Consistency Dish", "طبق اختبار الفشل", "Test", "اختبار", null, 60m, null, true, 20, "FAIL-01", null, 5, 1),
            Json);
        Assert.Equal(HttpStatusCode.Created, productRes.StatusCode);
        var product = (await productRes.Content.ReadFromJsonAsync<ProductDto>(Json))!;

        // Create isolated customer & courier for this test
        const string custPhone = "+201088880050";
        const string custPass = "FailCust@2026!";
        const string courPhone = "+201088880051";
        const string courPass = "FailCour@2026!";
        Guid customerProfileId;
        Guid courierProfileId;

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();

            var custUser = await userManager.FindByNameAsync(custPhone);
            if (custUser is null)
            {
                custUser = new AppUser
                {
                    FullName = "Failure Consistency Customer",
                    PhoneNumber = custPhone,
                    PhoneNumberConfirmed = true,
                    UserName = custPhone,
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                Assert.True((await userManager.CreateAsync(custUser, custPass)).Succeeded);
                Assert.True((await userManager.AddToRoleAsync(custUser, RoleNames.Customer)).Succeeded);
                var cp = new CustomerProfile { UserId = custUser.Id, CreatedAt = DateTimeOffset.UtcNow };
                db.CustomerProfiles.Add(cp);
                await db.SaveChangesAsync();
                customerProfileId = cp.Id;
            }
            else
            {
                customerProfileId = (await db.CustomerProfiles.AsNoTracking().FirstAsync(c => c.UserId == custUser.Id)).Id;
            }

            var courUser = await userManager.FindByNameAsync(courPhone);
            if (courUser is null)
            {
                courUser = new AppUser
                {
                    FullName = "Failure Consistency Courier",
                    PhoneNumber = courPhone,
                    PhoneNumberConfirmed = true,
                    UserName = courPhone,
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                Assert.True((await userManager.CreateAsync(courUser, courPass)).Succeeded);
                Assert.True((await userManager.AddToRoleAsync(courUser, RoleNames.Courier)).Succeeded);
                var courier = new CourierProfile
                {
                    UserId = courUser.Id,
                    Status = CourierStatus.Approved,
                    VehicleType = VehicleType.Motorcycle,
                    NationalIdImageRef = "courier-kyc/fail-test.png",
                    IsOnline = true,
                    MaxConcurrentDeliveries = 2,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                db.CourierProfiles.Add(courier);
                await db.SaveChangesAsync();
                courierProfileId = courier.Id;
            }
            else
            {
                courierProfileId = (await db.CourierProfiles.AsNoTracking().FirstAsync(c => c.UserId == courUser.Id)).Id;
            }
        }

        var custLogin = await LoginAsync(custPhone, custPass);
        var courLogin = await LoginAsync(courPhone, courPass);
        using var customerClient = CreateAuthenticatedClient(custLogin.Tokens!.AccessToken);
        using var courierClient = CreateAuthenticatedClient(courLogin.Tokens!.AccessToken);

        var areas = await customerClient.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var addrRes = await customerClient.PostAsJsonAsync(
            "/api/v1/addresses",
            new CreateAddressDto("Home", areas![0].Id, "Main Rd", null, null, null, 30.2286, 31.2816, "01088880050", null, true),
            Json);
        var addr = (await addrRes.Content.ReadFromJsonAsync<AddressDto>(Json))!;

        async Task<(OrderDetailsDto Order, Guid DeliveryId)> CreateReadyOrderWithDeliveryAsync()
        {
            Assert.Equal(HttpStatusCode.OK, (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 1, null, [], true), Json)).StatusCode);
            var idem = Guid.NewGuid();
            var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
            {
                Content = JsonContent.Create(new PlaceOrderRequestDto(addr.Id, FulfilmentType.Delivery, PaymentMethod.Cash, null, null, false, idem), options: Json)
            };
            req.Headers.Add("Idempotency-Key", idem.ToString());
            var placeRes = await customerClient.SendAsync(req);
            Assert.Equal(HttpStatusCode.Created, placeRes.StatusCode);
            var ord = (await placeRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

            Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsJsonAsync($"/api/v1/store-portal/orders/{ord.Id}/accept", new AcceptOrderDto(10), Json)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsync($"/api/v1/store-portal/orders/{ord.Id}/ready", null)).StatusCode);

            await using var scope = factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var del = await db.Deliveries.AsNoTracking().FirstAsync(d => d.OrderId == ord.Id);
            return (ord, del.Id);
        }

        // Part A: Courier marks Assigned delivery (pre-pickup, Order is ReadyForPickup) as Failed -> both Delivery & Order transition to Failed + NoShow recorded
        var (order1, delivery1Id) = await CreateReadyOrderWithDeliveryAsync();
        Assert.Equal(
            HttpStatusCode.OK,
            (await adminClient.PostAsJsonAsync($"/api/v1/admin/deliveries/{delivery1Id}/assign", new AssignCourierRequestDto(courierProfileId, "Test assign 1"), Json)).StatusCode);

        var courierFailRes = await courierClient.PostAsJsonAsync(
            $"/api/v1/courier/deliveries/{delivery1Id}/failed",
            new FailDeliveryDto(DeliveryFailureReason.CustomerUnreachable, "No answer at door"),
            Json);
        Assert.Equal(HttpStatusCode.OK, courierFailRes.StatusCode);
        var failedDelDto = (await courierFailRes.Content.ReadFromJsonAsync<DeliveryDto>(Json))!;
        Assert.Equal(DeliveryStatus.Failed, failedDelDto.Status);

        await using (var verifyAScope = factory.Services.CreateAsyncScope())
        {
            var db = verifyAScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var ord1After = await db.Orders.AsNoTracking().FirstAsync(o => o.Id == order1.Id);
            var custAfter = await db.CustomerProfiles.AsNoTracking().FirstAsync(c => c.Id == customerProfileId);
            Assert.Equal(OrderStatus.Failed, ord1After.Status);
            Assert.True(custAfter.NoShowCount >= 1);
        }

        // Part B: Admin transitions Order 2 (ReadyForPickup with Assigned delivery) to Failed -> Delivery also fails & courier active list is freed
        var (order2, delivery2Id) = await CreateReadyOrderWithDeliveryAsync();
        Assert.Equal(
            HttpStatusCode.OK,
            (await adminClient.PostAsJsonAsync($"/api/v1/admin/deliveries/{delivery2Id}/assign", new AssignCourierRequestDto(courierProfileId, "Test assign 2"), Json)).StatusCode);

        await using (var beforeAdminFailScope = factory.Services.CreateAsyncScope())
        {
            var delRepo = beforeAdminFailScope.ServiceProvider.GetRequiredService<IDeliveryRepository>();
            var activeBefore = await delRepo.GetActiveByCourierIdAsync(courierProfileId);
            Assert.Contains(activeBefore, d => d.Id == delivery2Id);
        }

        var adminFail2Res = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/orders/{order2.Id}/status",
            new AdminChangeOrderStatusDto(OrderStatus.Failed, CancelReasonCode.AdminIntervention, "Admin closed stuck order"),
            Json);
        Assert.Equal(HttpStatusCode.OK, adminFail2Res.StatusCode);
        var ord2AfterDto = (await adminFail2Res.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;
        Assert.Equal(OrderStatus.Failed, ord2AfterDto.Status);

        await using (var afterAdminFailScope = factory.Services.CreateAsyncScope())
        {
            var db = afterAdminFailScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var delRepo = afterAdminFailScope.ServiceProvider.GetRequiredService<IDeliveryRepository>();

            var del2After = await db.Deliveries.AsNoTracking().FirstAsync(d => d.Id == delivery2Id);
            var activeAfter = await delRepo.GetActiveByCourierIdAsync(courierProfileId);
            Assert.Equal(DeliveryStatus.Failed, del2After.Status);
            Assert.DoesNotContain(activeAfter, d => d.Id == delivery2Id);
        }

        // Part C: Admin fails unassigned Order 3 (Offered delivery with pending offer) -> Delivery & pending offer become Cancelled
        var (order3, delivery3Id) = await CreateReadyOrderWithDeliveryAsync();
        await using (var ensureOfferScope = factory.Services.CreateAsyncScope())
        {
            var db = ensureOfferScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var trackedDel3 = await db.Deliveries.Include(d => d.Offers).FirstAsync(d => d.Id == delivery3Id);
            if (!trackedDel3.Offers.Any(o => o.Response == DeliveryOfferResponse.Pending))
            {
                trackedDel3.CreateOffer(courierProfileId, 1, DateTimeOffset.UtcNow, TimeSpan.FromMinutes(5));
                await db.SaveChangesAsync();
            }
        }

        var adminFail3Res = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/orders/{order3.Id}/status",
            new AdminChangeOrderStatusDto(OrderStatus.Failed, CancelReasonCode.AdminIntervention, "Unassigned order failed"),
            Json);
        Assert.Equal(HttpStatusCode.OK, adminFail3Res.StatusCode);

        await using (var verifyCScope = factory.Services.CreateAsyncScope())
        {
            var db = verifyCScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var del3After = await db.Deliveries.Include(d => d.Offers).AsNoTracking().FirstAsync(d => d.Id == delivery3Id);
            Assert.Equal(DeliveryStatus.Cancelled, del3After.Status);
            Assert.All(del3After.Offers, o => Assert.Equal(DeliveryOfferResponse.Cancelled, o.Response));
        }
    }

    [Fact]
    public async Task NotificationBroadcast_WithNonJsonDataJson_PersistsValidJsonbWithout500()
    {
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);

        var uniqueTitle = $"JSONB Safety Broadcast {Guid.NewGuid():N}";
        const string plainMalformedPayload = "plain text not json {broken";

        var res = await adminClient.PostAsJsonAsync(
            "/api/v1/admin/notifications/broadcast",
            new BroadcastNotificationDto(
                UserRole.Courier,
                uniqueTitle,
                "Broadcast body",
                NotificationChannelFlags.InApp,
                plainMalformedPayload),
            Json);

        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var sentCount = await res.Content.ReadFromJsonAsync<int>(Json);
        Assert.True(sentCount >= 1);

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
        var saved = await db.Notifications.AsNoTracking().FirstOrDefaultAsync(n => n.Title == uniqueTitle);
        Assert.NotNull(saved);
        Assert.False(string.IsNullOrWhiteSpace(saved!.DataJson));

        using var doc = JsonDocument.Parse(saved.DataJson!);
        Assert.Equal(plainMalformedPayload, doc.RootElement.GetProperty("note").GetString());
    }

    [Fact]
    public async Task ProfileUpdate_RejectsCaseDifferentDuplicateEmail_With409Conflict()
    {
        const string userAPhone = "+201088880061";
        const string userBPhone = "+201088880062";
        const string userBPass = "ProfileDup@2026!";

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            if (await userManager.FindByNameAsync(userAPhone) is null)
            {
                var userA = new AppUser
                {
                    FullName = "Email Owner A",
                    PhoneNumber = userAPhone,
                    PhoneNumberConfirmed = true,
                    UserName = userAPhone,
                    Email = "MixedCase.Owner@Nawly.Test",
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                Assert.True((await userManager.CreateAsync(userA, "ProfileDup@2026!")).Succeeded);
                Assert.True((await userManager.AddToRoleAsync(userA, RoleNames.Customer)).Succeeded);
            }

            if (await userManager.FindByNameAsync(userBPhone) is null)
            {
                var userB = new AppUser
                {
                    FullName = "Email Updater B",
                    PhoneNumber = userBPhone,
                    PhoneNumberConfirmed = true,
                    UserName = userBPhone,
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                Assert.True((await userManager.CreateAsync(userB, userBPass)).Succeeded);
                Assert.True((await userManager.AddToRoleAsync(userB, RoleNames.Customer)).Succeeded);
            }
        }

        var loginB = await LoginAsync(userBPhone, userBPass);
        using var clientB = CreateAuthenticatedClient(loginB.Tokens!.AccessToken);

        var dupRes = await clientB.PutAsJsonAsync(
            "/api/v1/profile",
            new UpdateProfileDto("Email Updater B", "mixedcase.owner@nawly.test", PreferredLanguage.En),
            Json);

        Assert.Equal(HttpStatusCode.Conflict, dupRes.StatusCode);
        var problem = await dupRes.Content.ReadFromJsonAsync<JsonElement>(Json);
        Assert.Equal("profile.email_already_used", problem.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Discovery_GetStoreReviews_Returns404ForPendingOrSuspendedStores_And200ForActive()
    {
        using var anon = factory.CreateClient();

        var zones = await anon.GetFromJsonAsync<List<DeliveryZoneDto>>("/api/v1/discovery/zones", Json);
        var areas = await anon.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var cats = await anon.GetFromJsonAsync<List<StoreCategoryDto>>("/api/v1/discovery/categories", Json);

        // Apply a new store (remains in StoreStatus.Pending)
        var applyRes = await anon.PostAsJsonAsync(
            "/api/v1/discovery/stores/apply",
            new ApplyStoreDto(
                OwnerFullName: "Pending Reviews Owner",
                OwnerPhone: "01188880071",
                OwnerPassword: "PendingStore@2026!",
                StoreName: "Pending Review Store",
                StoreNameAr: "متجر معلق للمراجعات",
                Description: "Test pending store",
                DescriptionAr: "اختبار",
                CategoryId: cats![0].Id,
                AreaId: areas![0].Id,
                AddressText: "Nawa",
                StorePhone: "01188880072",
                Latitude: 30.2225,
                Longitude: 31.3055,
                DeliveryMode: DeliveryMode.PlatformCourier,
                MinOrderAmount: 20m,
                DefaultPrepMinutes: 15,
                DeliveryZoneIds: zones!.Select(z => z.Id).ToList()),
            Json);
        Assert.Equal(HttpStatusCode.Created, applyRes.StatusCode);
        var pendingStore = (await applyRes.Content.ReadFromJsonAsync<StoreDetailsDto>(Json))!;
        Assert.Equal(StoreStatus.Pending, pendingStore.Status);

        var pendingReviewsRes = await anon.GetAsync($"/api/v1/discovery/stores/{pendingStore.Id}/reviews");
        Assert.Equal(HttpStatusCode.NotFound, pendingReviewsRes.StatusCode);

        var activeStore = await anon.GetFromJsonAsync<StoreDetailsDto>("/api/v1/discovery/stores/el-aseel-nawa", Json);
        var activeReviewsRes = await anon.GetAsync($"/api/v1/discovery/stores/{activeStore!.Id}/reviews");
        Assert.Equal(HttpStatusCode.OK, activeReviewsRes.StatusCode);
        var page = await activeReviewsRes.Content.ReadFromJsonAsync<PaginationResponse<ReviewDto>>(Json);
        Assert.NotNull(page);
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
