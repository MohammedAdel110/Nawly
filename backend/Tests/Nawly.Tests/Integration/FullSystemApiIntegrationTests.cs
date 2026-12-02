using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Nawly.Shared.Common.Pagination;
using Nawly.Shared.DTOs.Address;
using Nawly.Shared.DTOs.Admin;
using Nawly.Shared.DTOs.Auth.Login;
using Nawly.Shared.DTOs.Auth.Otp;
using Nawly.Shared.DTOs.Auth.Token;
using Nawly.Shared.DTOs.Cart;
using Nawly.Shared.DTOs.Catalog;
using Nawly.Shared.DTOs.Courier;
using Nawly.Shared.DTOs.Delivery;
using Nawly.Shared.DTOs.Finance;
using Nawly.Shared.DTOs.Geography;
using Nawly.Shared.DTOs.Notification;
using Nawly.Shared.DTOs.Order;
using Nawly.Shared.DTOs.Profile;
using Nawly.Shared.DTOs.Promotion;
using Nawly.Shared.DTOs.Review;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.DTOs.Support;
using Nawly.Shared.EnumHelper.DeliveryEnums;
using Nawly.Shared.EnumHelper.FinanceEnums;
using Nawly.Shared.EnumHelper.NotificationEnums;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;
using Nawly.Shared.EnumHelper.PromotionEnums;
using Nawly.Shared.EnumHelper.StoreEnums;
using Nawly.Shared.EnumHelper.SupportEnums;
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Tests.Integration;

public sealed class FullSystemApiIntegrationTests(NawlyApiFactory factory)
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
            new LoginRequestDto(identifier, password, "IntegrationTestSuite"),
            Json);

        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var dto = await res.Content.ReadFromJsonAsync<LoginResponseDto>(Json);
        Assert.NotNull(dto?.Tokens?.AccessToken);
        return dto!;
    }

    [Fact]
    public async Task HealthAndPublicDiscovery_Endpoints_ReturnSeededCatalogAndNormalizedArabicSearch()
    {
        using var client = factory.CreateClient();

        var zones = await client.GetFromJsonAsync<List<DeliveryZoneDto>>("/api/v1/discovery/zones", Json);
        Assert.NotNull(zones);
        Assert.NotEmpty(zones!);

        var areas = await client.GetFromJsonAsync<List<AreaDto>>($"/api/v1/discovery/areas?zoneId={zones![0].Id}", Json);
        Assert.NotNull(areas);
        Assert.NotEmpty(areas!);

        var categories = await client.GetFromJsonAsync<List<StoreCategoryDto>>("/api/v1/discovery/categories", Json);
        Assert.NotNull(categories);
        Assert.NotEmpty(categories!);

        var banners = await client.GetFromJsonAsync<List<BannerDto>>("/api/v1/discovery/banners", Json);
        Assert.NotNull(banners);

        // Search stores with un-hamzated Arabic ("الاصيل" matches "الأصيل")
        var storesPage = await client.GetFromJsonAsync<PaginationResponse<StoreSummaryDto>>(
            "/api/v1/discovery/stores?search=%D8%A7%D9%84%D8%A7%D8%B5%D9%8A%D9%84",
            Json);
        Assert.NotNull(storesPage);
        Assert.Contains(storesPage!.Data, s => s.Slug == "el-aseel-nawa" && s.Status == StoreStatus.Active);

        var store = await client.GetFromJsonAsync<StoreDetailsDto>("/api/v1/discovery/stores/el-aseel-nawa", Json);
        Assert.NotNull(store);
        Assert.Equal("el-aseel-nawa", store!.Slug);

        var storeById = await client.GetFromJsonAsync<StoreDetailsDto>($"/api/v1/discovery/stores/by-id/{store.Id}", Json);
        Assert.NotNull(storeById);
        Assert.Equal(store.Id, storeById!.Id);

        var menu = await client.GetFromJsonAsync<StoreMenuDto>($"/api/v1/discovery/stores/{store.Id}/menu", Json);
        Assert.NotNull(menu);
        Assert.NotEmpty(menu!.Categories);
        Assert.Contains(menu.Categories, c => c.Products.Count > 0);

        var prodSearch = await client.GetFromJsonAsync<PaginationResponse<ProductDto>>(
            "/api/v1/discovery/products?search=%D9%83%D8%B4%D8%B1%D9%8A",
            Json);
        Assert.NotNull(prodSearch);
        Assert.NotEmpty(prodSearch!.Data);
    }

    [Fact]
    public async Task Auth_OtpRegistration_RefreshTokenRotation_Sessions_PasswordChange_And_ProfileExport()
    {
        using var anon = factory.CreateClient();

        // 1. Duplicate phone registration OTP must return generic 200 OK (anti-enumeration) without dispatching an SMS
        var dupOtpRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/otp/request",
            new RequestOtpDto("01000000020", OtpPurpose.Register),
            Json);
        Assert.Equal(HttpStatusCode.OK, dupOtpRes.StatusCode);
        Assert.Null(factory.SmsSender.GetLatestOtp("+201000000020", nameof(OtpPurpose.Register)));

        var blockedDupRegRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/register",
            new RegisterCustomerDto("Duplicate Probe", "01000000020", "TestPass123!", "000000"),
            Json);
        Assert.Equal(HttpStatusCode.Unauthorized, blockedDupRegRes.StatusCode);

        // 2. Request OTP for brand-new customer phone and complete registration
        const string newPhone = "01099887766";
        var otpReqRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/otp/request",
            new RequestOtpDto(newPhone, OtpPurpose.Register),
            Json);
        Assert.Equal(HttpStatusCode.OK, otpReqRes.StatusCode);

        var otpCode = factory.SmsSender.GetLatestOtp("+201099887766", nameof(OtpPurpose.Register));
        Assert.False(string.IsNullOrWhiteSpace(otpCode));

        var regRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/register",
            new RegisterCustomerDto(
                FullName: "سارة محمود",
                PhoneNumber: newPhone,
                Password: "TestPass123!",
                OtpCode: otpCode!,
                Email: "sara.test@nawly.local",
                DeviceName: "EdgeTest"),
            Json);
        Assert.Equal(HttpStatusCode.Created, regRes.StatusCode == HttpStatusCode.OK ? HttpStatusCode.Created : regRes.StatusCode);
        var regLogin = await regRes.Content.ReadFromJsonAsync<LoginResponseDto>(Json);
        Assert.NotNull(regLogin?.Tokens?.AccessToken);
        Assert.NotNull(regLogin?.Tokens?.RefreshToken);
        Assert.Contains(RoleNames.Customer, regLogin!.Tokens!.Roles);

        // 3. Refresh token rotation + reuse detection
        var oldRefresh = regLogin.Tokens.RefreshToken!;
        var refreshRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/token/refresh",
            new RefreshTokenRequestDto(oldRefresh),
            Json);
        Assert.Equal(HttpStatusCode.OK, refreshRes.StatusCode);
        var rotated = await refreshRes.Content.ReadFromJsonAsync<AuthTokenDto>(Json);
        Assert.NotNull(rotated?.AccessToken);

        // Reusing already-rotated refresh token must fail with 401
        var reuseRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/token/refresh",
            new RefreshTokenRequestDto(oldRefresh),
            Json);
        Assert.Equal(HttpStatusCode.Unauthorized, reuseRes.StatusCode);

        // Fresh login after family revocation
        var freshLogin = await LoginAsync(newPhone, "TestPass123!");
        using var userClient = CreateAuthenticatedClient(freshLogin.Tokens!.AccessToken);

        // 4. Profile read, update, sessions list, password change, and GDPR data export
        var profile = await userClient.GetFromJsonAsync<ProfileDto>("/api/v1/profile", Json);
        Assert.Equal("سارة محمود", profile!.FullName);

        var updProfileRes = await userClient.PutAsJsonAsync(
            "/api/v1/profile",
            new UpdateProfileDto("سارة محمود المعدلة", "sara.updated@nawly.local", PreferredLanguage.En),
            Json);
        Assert.Equal(HttpStatusCode.OK, updProfileRes.StatusCode);

        var sessions = await userClient.GetFromJsonAsync<List<SessionDto>>("/api/v1/auth/sessions", Json);
        Assert.NotNull(sessions);
        Assert.NotEmpty(sessions!);

        // Wrong current password rejected with 401
        var badPwdRes = await userClient.PostAsJsonAsync(
            "/api/v1/profile/password",
            new ChangePasswordDto("WrongCurrent123!", "NewPass456!"),
            Json);
        Assert.Equal(HttpStatusCode.Unauthorized, badPwdRes.StatusCode);

        // Valid password change succeeds, immediately revokes pre-change access token, and works immediately on login
        var okPwdRes = await userClient.PostAsJsonAsync(
            "/api/v1/profile/password",
            new ChangePasswordDto("TestPass123!", "NewPass456!"),
            Json);
        Assert.Equal(HttpStatusCode.NoContent, okPwdRes.StatusCode);

        var revokedExportRes = await userClient.GetAsync("/api/v1/profile/export");
        Assert.Equal(HttpStatusCode.Unauthorized, revokedExportRes.StatusCode);

        var relogin = await LoginAsync(newPhone, "NewPass456!");
        Assert.NotNull(relogin.Tokens?.AccessToken);

        using var reloginClient = CreateAuthenticatedClient(relogin.Tokens!.AccessToken);
        var exportData = await reloginClient.GetFromJsonAsync<UserDataExportDto>("/api/v1/profile/export", Json);
        Assert.NotNull(exportData);
        Assert.Equal("سارة محمود المعدلة", exportData!.Profile.FullName);
    }

    [Fact]
    public async Task SavedAddresses_And_StoreFavorites_FullCrudLifecycle()
    {
        var login = await LoginAsync("01000000020", "NawlyDemo@2026!");
        using var client = CreateAuthenticatedClient(login.Tokens!.AccessToken);

        var areas = await client.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var areaId = areas![0].Id;

        // Create two addresses and switch default
        var create1 = await client.PostAsJsonAsync(
            "/api/v1/addresses",
            new CreateAddressDto("العمل", areaId, "شارع المدرسة الثانوية", "مبنى 2", "1", "2", 30.229, 31.282, "01012345678", "بجوار البوابة", false),
            Json);
        Assert.Equal(HttpStatusCode.Created, create1.StatusCode);
        var addr1 = (await create1.Content.ReadFromJsonAsync<AddressDto>(Json))!;

        var setDef = await client.PostAsync($"/api/v1/addresses/{addr1.Id}/default", null);
        Assert.Equal(HttpStatusCode.OK, setDef.StatusCode);

        var upd = await client.PutAsJsonAsync(
            $"/api/v1/addresses/{addr1.Id}",
            new UpdateAddressDto("العمل المحدث", areaId, "شارع المحطة الرئيسي", "مبنى 5", "3", "6", 30.230, 31.283, "01012345678", null, true),
            Json);
        Assert.Equal(HttpStatusCode.OK, upd.StatusCode);
        var updatedDto = (await upd.Content.ReadFromJsonAsync<AddressDto>(Json))!;
        Assert.Equal("العمل المحدث", updatedDto.Label);
        Assert.True(updatedDto.IsDefault);

        var del = await client.DeleteAsync($"/api/v1/addresses/{addr1.Id}");
        Assert.Equal(HttpStatusCode.NoContent, del.StatusCode);

        // Favorites add -> list -> idempotent re-add -> remove
        var store = await client.GetFromJsonAsync<StoreDetailsDto>("/api/v1/discovery/stores/el-aseel-nawa", Json);
        var favAdd = await client.PostAsync($"/api/v1/discovery/favorites/{store!.Id}", null);
        Assert.Equal(HttpStatusCode.NoContent, favAdd.StatusCode);

        var favList = await client.GetFromJsonAsync<List<StoreSummaryDto>>("/api/v1/discovery/favorites", Json);
        Assert.Contains(favList!, s => s.Id == store.Id);

        var favRemove = await client.DeleteAsync($"/api/v1/discovery/favorites/{store.Id}");
        Assert.Equal(HttpStatusCode.NoContent, favRemove.StatusCode);
    }

    [Fact]
    public async Task FullOrderLifecycle_Checkout_Idempotency_Kitchen_WaveDispatch_DeliveryPin_Ledger_Review_StoreReply_And_AdminModeration()
    {
        var customerLogin = await LoginAsync("01000000020", "NawlyDemo@2026!");
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        var courierLogin = await LoginAsync("01000000030", "NawlyDemo@2026!");
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");

        using var customerClient = CreateAuthenticatedClient(customerLogin.Tokens!.AccessToken);
        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        using var courierClient = CreateAuthenticatedClient(courierLogin.Tokens!.AccessToken);
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);

        // Ensure store is open & unpaused
        await storeClient.PostAsync("/api/v1/store-portal/resume", null);

        // Ensure customer has a delivery address
        var addresses = await customerClient.GetFromJsonAsync<List<AddressDto>>("/api/v1/addresses", Json);
        Guid addressId;
        if (addresses is { Count: > 0 })
        {
            addressId = addresses[0].Id;
        }
        else
        {
            var areas = await customerClient.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
            var createdAddr = await customerClient.PostAsJsonAsync(
                "/api/v1/addresses",
                new CreateAddressDto("المنزل", areas![0].Id, "بجوار المسجد الكبير", null, null, null, 30.2285, 31.2815, "01000000020", null, true),
                Json);
            addressId = (await createdAddr.Content.ReadFromJsonAsync<AddressDto>(Json))!.Id;
        }

        // Courier goes online and pings fresh GPS location so automatic Wave 1 dispatch selects them
        await courierClient.PostAsJsonAsync("/api/v1/courier/online", new ToggleCourierOnlineDto(true), Json);
        var locRes = await courierClient.PostAsJsonAsync(
            "/api/v1/courier/location",
            new CourierLocationUpdateDto(30.2286, 31.2819),
            Json);
        Assert.Equal(HttpStatusCode.NoContent, locRes.StatusCode);

        // Clear cart, add 2 items from el-aseel-nawa so subtotal >= 40 EGP
        await customerClient.DeleteAsync("/api/v1/cart");
        var store = await customerClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/discovery/stores/el-aseel-nawa", Json);
        var menu = await customerClient.GetFromJsonAsync<StoreMenuDto>($"/api/v1/discovery/stores/{store!.Id}/menu", Json);
        var product = menu!.Categories.SelectMany(c => c.Products).First(p => p.IsAvailable && p.OptionGroups.All(g => !g.IsRequired));

        var cartRes = await customerClient.PostAsJsonAsync(
            "/api/v1/cart/items",
            new UpsertCartItemDto(product.Id, 2, "بدون شطة", [], true),
            Json);
        Assert.Equal(HttpStatusCode.OK, cartRes.StatusCode);

        // Quote cart
        var quoteRes = await customerClient.PostAsJsonAsync(
            "/api/v1/cart/quote",
            new CartQuoteRequestDto(addressId, FulfilmentType.Delivery, PaymentMethod.Cash, null),
            Json);
        Assert.Equal(HttpStatusCode.OK, quoteRes.StatusCode);
        var quote = (await quoteRes.Content.ReadFromJsonAsync<CartQuoteResponseDto>(Json))!;
        Assert.Empty(quote.Violations);
        Assert.True(quote.Total > 0m);

        // Place order with Idempotency-Key + verify idempotent replay returns identical Order.Id
        var idemKey = Guid.NewGuid();
        var placeReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(
                new PlaceOrderRequestDto(addressId, FulfilmentType.Delivery, PaymentMethod.Cash, null, "اتصل عند الوصول", false, idemKey),
                options: Json)
        };
        placeReq.Headers.Add("Idempotency-Key", idemKey.ToString());
        var placeRes = await customerClient.SendAsync(placeReq);
        Assert.Equal(HttpStatusCode.Created, placeRes.StatusCode);
        var placedOrder = (await placeRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;
        Assert.StartsWith("NAW-", placedOrder.OrderNumber, StringComparison.Ordinal);
        // Privacy rule: 4-digit delivery PIN is masked while Placed, revealed once PickedUp
        Assert.Null(placedOrder.DeliveryConfirmationCode);

        var replayReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(
                new PlaceOrderRequestDto(addressId, FulfilmentType.Delivery, PaymentMethod.Cash, null, "اتصل عند الوصول", false, idemKey),
                options: Json)
        };
        replayReq.Headers.Add("Idempotency-Key", idemKey.ToString());
        var replayRes = await customerClient.SendAsync(replayReq);
        var replayedOrder = (await replayRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;
        Assert.Equal(placedOrder.Id, replayedOrder.Id);

        // Premature review before delivery must fail with 422
        var prematureReview = await customerClient.PostAsJsonAsync(
            $"/api/v1/orders/{placedOrder.Id}/review",
            new CreateReviewDto(5, 5, "Too early"),
            Json);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, prematureReview.StatusCode);

        // Store Kitchen pipeline: Accept -> Preparing -> ReadyForPickup (triggers automatic Wave 1 dispatch!)
        var acceptRes = await storeClient.PostAsJsonAsync(
            $"/api/v1/store-portal/orders/{placedOrder.Id}/accept",
            new AcceptOrderDto(20),
            Json);
        Assert.Equal(HttpStatusCode.OK, acceptRes.StatusCode);

        // Customer cannot cancel once Accepted/Preparing without admin intervention
        var prepRes = await storeClient.PostAsync($"/api/v1/store-portal/orders/{placedOrder.Id}/preparing", null);
        Assert.Equal(HttpStatusCode.OK, prepRes.StatusCode);

        var lateCancel = await customerClient.PostAsJsonAsync(
            $"/api/v1/orders/{placedOrder.Id}/cancel",
            new CancelOrderDto(CancelReasonCode.CustomerChangedMind, "Too late"),
            Json);
        Assert.True((int)lateCancel.StatusCode is 409 or 422);

        var readyRes = await storeClient.PostAsync($"/api/v1/store-portal/orders/{placedOrder.Id}/ready", null);
        Assert.Equal(HttpStatusCode.OK, readyRes.StatusCode);

        // Courier sees pending Wave 1 offer, accepts it, and executes full delivery stepper
        var offers = await courierClient.GetFromJsonAsync<List<DeliveryOfferDto>>("/api/v1/courier/offers", Json);
        Assert.NotNull(offers);
        var matchingOffer = offers!.FirstOrDefault(o => o.OrderNumber == placedOrder.OrderNumber);
        Assert.NotNull(matchingOffer);

        var claimRes = await courierClient.PostAsync($"/api/v1/courier/offers/{matchingOffer!.OfferId}/accept", null);
        Assert.Equal(HttpStatusCode.OK, claimRes.StatusCode);
        var delivery = (await claimRes.Content.ReadFromJsonAsync<DeliveryDto>(Json))!;
        Assert.Equal(DeliveryStatus.Assigned, delivery.Status);
        Assert.False(string.IsNullOrWhiteSpace(delivery.CourierName));

        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsync($"/api/v1/courier/deliveries/{delivery.Id}/arrived-store", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsync($"/api/v1/courier/deliveries/{delivery.Id}/picked-up", null)).StatusCode);

        // Once PickedUp, customer's order details expose the 4-digit delivery confirmation PIN
        var pickedUpOrderDetails = await customerClient.GetFromJsonAsync<OrderDetailsDto>($"/api/v1/orders/{placedOrder.Id}", Json);
        Assert.NotNull(pickedUpOrderDetails);
        Assert.False(string.IsNullOrWhiteSpace(pickedUpOrderDetails!.DeliveryConfirmationCode));
        var pinCode = pickedUpOrderDetails.DeliveryConfirmationCode!;

        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsync($"/api/v1/courier/deliveries/{delivery.Id}/arrived-customer", null)).StatusCode);

        // Invalid 4-digit PIN must be rejected with 400
        var wrongPin = pinCode == "0000" ? "9999" : "0000";
        var badPinRes = await courierClient.PostAsJsonAsync(
            $"/api/v1/courier/deliveries/{delivery.Id}/delivered",
            new ConfirmDeliveryCodeDto(wrongPin, delivery.CodAmount),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, badPinRes.StatusCode);

        // Correct 4-digit PIN completes delivery, records double-entry ledger, and updates courier cash on hand
        var deliveredRes = await courierClient.PostAsJsonAsync(
            $"/api/v1/courier/deliveries/{delivery.Id}/delivered",
            new ConfirmDeliveryCodeDto(pinCode, delivery.CodAmount),
            Json);
        Assert.Equal(HttpStatusCode.OK, deliveredRes.StatusCode);

        var earnings = await courierClient.GetFromJsonAsync<CourierEarningsDto>("/api/v1/courier/earnings", Json);
        Assert.NotNull(earnings);
        Assert.True(earnings!.CompletedDeliveriesCount >= 1);
        Assert.True(earnings.CashOnHand >= delivery.CodAmount);

        var storeLedger = await storeClient.GetFromJsonAsync<List<LedgerEntryDto>>("/api/v1/store-portal/finance/ledger", Json);
        Assert.Contains(storeLedger!, e => e.OrderId == placedOrder.Id && e.Kind == LedgerEntryKind.OrderRevenue);
        Assert.Contains(storeLedger!, e => e.OrderId == placedOrder.Id && e.Kind == LedgerEntryKind.Commission);

        // Customer submits 5-star Store + Courier Review (the exact scenario that previously hit 23505 pk_stores!)
        var reviewRes = await customerClient.PostAsJsonAsync(
            $"/api/v1/orders/{placedOrder.Id}/review",
            new CreateReviewDto(5, 5, "كشري ممتاز وتوصيل سريع جداً في نوى!"),
            Json);
        Assert.Equal(HttpStatusCode.Created, reviewRes.StatusCode);
        var createdReview = (await reviewRes.Content.ReadFromJsonAsync<ReviewDto>(Json))!;
        Assert.Equal(5, createdReview.StoreRating);
        Assert.Equal(5, createdReview.CourierRating);
        Assert.False(string.IsNullOrWhiteSpace(createdReview.StoreName));
        Assert.False(string.IsNullOrWhiteSpace(createdReview.CustomerFirstName));

        // Duplicate review on same order must return 409 Conflict
        var dupReviewRes = await customerClient.PostAsJsonAsync(
            $"/api/v1/orders/{placedOrder.Id}/review",
            new CreateReviewDto(4, 4, "Duplicate"),
            Json);
        Assert.Equal(HttpStatusCode.Conflict, dupReviewRes.StatusCode);

        // Store replies to review
        var replyRes = await storeClient.PostAsJsonAsync(
            $"/api/v1/store-portal/reviews/{createdReview.Id}/reply",
            new ReplyReviewDto("نورتنا يا فندم وبالهنا والشفا!"),
            Json);
        Assert.Equal(HttpStatusCode.OK, replyRes.StatusCode);
        var repliedReview = (await replyRes.Content.ReadFromJsonAsync<ReviewDto>(Json))!;
        Assert.Equal("نورتنا يا فندم وبالهنا والشفا!", repliedReview.StoreReply);

        // Public storefront shows visible review
        var pubReviewsBefore = await customerClient.GetFromJsonAsync<PaginationResponse<ReviewDto>>(
            $"/api/v1/discovery/stores/{store.Id}/reviews",
            Json);
        Assert.Contains(pubReviewsBefore!.Data, r => r.Id == createdReview.Id);

        // Admin hides review -> disappears from public storefront!
        var modRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/reviews/{createdReview.Id}/moderate",
            new ModerateReviewDto(ReviewStatus.Hidden, "Moderation test"),
            Json);
        Assert.Equal(HttpStatusCode.OK, modRes.StatusCode);

        var pubReviewsAfter = await customerClient.GetFromJsonAsync<PaginationResponse<ReviewDto>>(
            $"/api/v1/discovery/stores/{store.Id}/reviews",
            Json);
        Assert.DoesNotContain(pubReviewsAfter!.Data, r => r.Id == createdReview.Id);
    }

    [Fact]
    public async Task PartnerOnboarding_StoreAndCourierApplications_AdminReview_RoleAccess_CatalogAndStaffManagement()
    {
        using var anon = factory.CreateClient();
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);

        var zones = await anon.GetFromJsonAsync<List<DeliveryZoneDto>>("/api/v1/discovery/zones", Json);
        var areas = await anon.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var cats = await anon.GetFromJsonAsync<List<StoreCategoryDto>>("/api/v1/discovery/categories", Json);

        // 1. Apply as a brand-new Store Partner
        var applyStoreRes = await anon.PostAsJsonAsync(
            "/api/v1/discovery/stores/apply",
            new ApplyStoreDto(
                OwnerFullName: "طارق عبد الله",
                OwnerPhone: "01122334455",
                OwnerPassword: "StorePass123!",
                StoreName: "Al-Baraka Bakery Nawa",
                StoreNameAr: "مخبز البركة - نوى",
                Description: "Fresh baladi bread and pastries",
                DescriptionAr: "عيش بلدي وفطائر طازجة",
                CategoryId: cats![0].Id,
                AreaId: areas![0].Id,
                AddressText: "شارع الوحدة المحلية، نوى",
                StorePhone: "01122334456",
                Latitude: 30.2291,
                Longitude: 31.2825,
                DeliveryMode: DeliveryMode.PlatformCourier,
                MinOrderAmount: 30m,
                DefaultPrepMinutes: 15,
                DeliveryZoneIds: [zones![0].Id]),
            Json);
        Assert.Equal(HttpStatusCode.Created, applyStoreRes.StatusCode);
        var appliedStore = (await applyStoreRes.Content.ReadFromJsonAsync<StoreDetailsDto>(Json))!;
        Assert.Equal(StoreStatus.Pending, appliedStore.Status);

        // Admin approves the new store
        var approveStoreRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/stores/{appliedStore.Id}/review",
            new ReviewApplicationDto(true, null, 0.10m),
            Json);
        Assert.Equal(HttpStatusCode.OK, approveStoreRes.StatusCode);

        // New Store Owner logs in -> has StoreOwner role + store_id claim -> manages menu, options, hours, settings, staff!
        var newOwnerLogin = await LoginAsync("01122334455", "StorePass123!");
        Assert.Contains(RoleNames.StoreOwner, newOwnerLogin.Tokens!.Roles);
        using var newStoreClient = CreateAuthenticatedClient(newOwnerLogin.Tokens.AccessToken);

        var catCreateRes = await newStoreClient.PostAsJsonAsync(
            "/api/v1/store-portal/menu/categories",
            new UpsertMenuCategoryDto("Pastries", "المعجنات والفطائر", 1),
            Json);
        Assert.Equal(HttpStatusCode.Created, catCreateRes.StatusCode);
        var menuCat = (await catCreateRes.Content.ReadFromJsonAsync<MenuCategoryDto>(Json))!;

        var prodCreateRes = await newStoreClient.PostAsJsonAsync(
            "/api/v1/store-portal/menu/products",
            new UpsertProductDto(menuCat.Id, "Feteer Meshaltet", "فطير مشلتت فلاحي", "With honey", "بالعسل والقشطة", null, 75m, 90m, true, 20, "FTR-01", null, 20, 1),
            Json);
        Assert.Equal(HttpStatusCode.Created, prodCreateRes.StatusCode);
        var prod = (await prodCreateRes.Content.ReadFromJsonAsync<ProductDto>(Json))!;

        var optGroupRes = await newStoreClient.PostAsJsonAsync(
            $"/api/v1/store-portal/menu/products/{prod.Id}/option-groups",
            new UpsertProductOptionGroupDto(
                "Size",
                "الحجم",
                true,
                1,
                1,
                1,
                [
                    new UpsertProductOptionDto("Medium", "وسط", 0m, true, 1),
                    new UpsertProductOptionDto("Large", "كبير", 25m, true, 2)
                ]),
            Json);
        Assert.Equal(HttpStatusCode.Created, optGroupRes.StatusCode);
        var optGroup = (await optGroupRes.Content.ReadFromJsonAsync<ProductOptionGroupDto>(Json))!;
        Assert.Equal(2, optGroup.Options.Count);

        var hoursUpdateRes = await newStoreClient.PutAsJsonAsync(
            "/api/v1/store-portal/opening-hours",
            new List<StoreOpeningHourDto>
            {
                new(DayOfWeek.Saturday, new TimeOnly(8, 0), new TimeOnly(23, 0), false),
                new(DayOfWeek.Sunday, new TimeOnly(8, 0), new TimeOnly(23, 0), false)
            },
            Json);
        Assert.Equal(HttpStatusCode.NoContent, hoursUpdateRes.StatusCode);

        // Add Store Staff -> verify staff member can log in with StoreStaff role -> remove staff
        var addStaffRes = await newStoreClient.PostAsJsonAsync(
            "/api/v1/store-portal/staff",
            new AddStoreStaffDto("مصطفى كاشير", "01288776655", "StaffPass123!", StoreRole.OrderHandler),
            Json);
        Assert.Equal(HttpStatusCode.Created, addStaffRes.StatusCode);
        var addedStaff = (await addStaffRes.Content.ReadFromJsonAsync<StoreStaffDto>(Json))!;

        var staffLogin = await LoginAsync("01288776655", "StaffPass123!");
        Assert.Contains(RoleNames.StoreStaff, staffLogin.Tokens!.Roles);

        var remStaffRes = await newStoreClient.DeleteAsync($"/api/v1/store-portal/staff/{addedStaff.UserId}");
        Assert.Equal(HttpStatusCode.NoContent, remStaffRes.StatusCode);

        // 2. Apply as a brand-new Courier Partner
        var applyCourierRes = await anon.PostAsJsonAsync(
            "/api/v1/courier/apply",
            new ApplyCourierDto("كريم سامي", "01566778899", "CourierPass123!", VehicleType.Motorcycle, "/uploads/id.jpg", null),
            Json);
        Assert.Equal(HttpStatusCode.Created, applyCourierRes.StatusCode);
        var appliedCourier = (await applyCourierRes.Content.ReadFromJsonAsync<CourierProfileDto>(Json))!;
        Assert.Equal(CourierStatus.Pending, appliedCourier.Status);

        var newCourierLogin = await LoginAsync("01566778899", "CourierPass123!");
        Assert.Contains(RoleNames.Courier, newCourierLogin.Tokens!.Roles);
        using var newCourierClient = CreateAuthenticatedClient(newCourierLogin.Tokens.AccessToken);

        // Pending courier cannot go online yet (403)
        var prematureOnline = await newCourierClient.PostAsJsonAsync(
            "/api/v1/courier/online",
            new ToggleCourierOnlineDto(true),
            Json);
        Assert.Equal(HttpStatusCode.Forbidden, prematureOnline.StatusCode);

        // Admin approves courier -> FullName & PhoneNumber preserved -> Courier goes online & updates vehicle!
        var approveCourierRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/couriers/{appliedCourier.Id}/review",
            new ReviewApplicationDto(true, null, null),
            Json);
        Assert.Equal(HttpStatusCode.OK, approveCourierRes.StatusCode);
        var approvedCourierDto = (await approveCourierRes.Content.ReadFromJsonAsync<CourierProfileDto>(Json))!;
        Assert.Equal(CourierStatus.Approved, approvedCourierDto.Status);
        Assert.Equal("كريم سامي", approvedCourierDto.FullName);

        var onlineOk = await newCourierClient.PostAsJsonAsync(
            "/api/v1/courier/online",
            new ToggleCourierOnlineDto(true),
            Json);
        Assert.Equal(HttpStatusCode.OK, onlineOk.StatusCode);

        var updVeh = await newCourierClient.PutAsJsonAsync(
            "/api/v1/courier/profile",
            new UpdateCourierProfileDto(VehicleType.Scooter, null),
            Json);
        Assert.Equal(HttpStatusCode.OK, updVeh.StatusCode);
    }

    [Fact]
    public async Task SupportTickets_Notifications_Settlements_CashReconciliation_And_AdminManagement()
    {
        var customerLogin = await LoginAsync("01000000020", "NawlyDemo@2026!");
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        using var customerClient = CreateAuthenticatedClient(customerLogin.Tokens!.AccessToken);
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);

        // 1. Support Ticket full conversation & status lifecycle
        var createTicketRes = await customerClient.PostAsJsonAsync(
            "/api/v1/profile/tickets",
            new CreateSupportTicketDto(null, TicketCategory.AccountIssue, "استفسار عن العناوين", "كيف أضيف عنواناً ثانياً في نوى؟", null),
            Json);
        Assert.Equal(HttpStatusCode.Created, createTicketRes.StatusCode);
        var ticket = (await createTicketRes.Content.ReadFromJsonAsync<SupportTicketDto>(Json))!;

        var adminReplyRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/tickets/{ticket.Id}/messages",
            new ReplySupportTicketDto("يمكنك الإضافة من صفحة العناوين المحفوظة.", null, TicketStatus.InProgress),
            Json);
        Assert.Equal(HttpStatusCode.OK, adminReplyRes.StatusCode);

        var custReplyRes = await customerClient.PostAsJsonAsync(
            $"/api/v1/profile/tickets/{ticket.Id}/messages",
            new ReplySupportTicketDto("تمام شكراً جزيلاً!", null),
            Json);
        Assert.Equal(HttpStatusCode.OK, custReplyRes.StatusCode);

        var adminResolveRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/tickets/{ticket.Id}/status",
            new UpdateTicketStatusDto(TicketStatus.Resolved),
            Json);
        Assert.Equal(HttpStatusCode.OK, adminResolveRes.StatusCode);

        var custCloseRes = await customerClient.PostAsync($"/api/v1/profile/tickets/{ticket.Id}/close", null);
        Assert.Equal(HttpStatusCode.OK, custCloseRes.StatusCode);
        var closedTicket = (await custCloseRes.Content.ReadFromJsonAsync<SupportTicketDto>(Json))!;
        Assert.Equal(TicketStatus.Closed, closedTicket.Status);
        Assert.Equal(3, closedTicket.Messages.Count);

        // 2. Admin Broadcast -> Customer Unread Count -> Mark All Read
        var broadcastRes = await adminClient.PostAsJsonAsync(
            "/api/v1/admin/notifications/broadcast",
            new BroadcastNotificationDto(UserRole.Customer, "عرض الجمعة في نوى", "توصيل مجاني للطلبات فوق 200 جنيه!", NotificationChannelFlags.InApp),
            Json);
        Assert.Equal(HttpStatusCode.OK, broadcastRes.StatusCode);

        var unreadBefore = await customerClient.GetFromJsonAsync<JsonElement>("/api/v1/notifications/unread-count", Json);
        var countVal = unreadBefore.ValueKind == JsonValueKind.Number
            ? unreadBefore.GetInt32()
            : unreadBefore.GetProperty("count").GetInt32();
        Assert.True(countVal >= 1);

        Assert.Equal(HttpStatusCode.NoContent, (await customerClient.PostAsync("/api/v1/notifications/read-all", null)).StatusCode);

        // 3. Admin Geography, Categories, Coupons, Banners, Settings, Users & Audit Logs
        var zoneRes = await adminClient.PostAsJsonAsync(
            "/api/v1/admin/zones",
            new UpsertDeliveryZoneDto("Nawa North Outskirts", "أطراف نوى الشمالية", 15m, 2m, 50m, 250m, 25, true),
            Json);
        Assert.Equal(HttpStatusCode.Created, zoneRes.StatusCode);
        var zone = (await zoneRes.Content.ReadFromJsonAsync<DeliveryZoneDto>(Json))!;

        var areaRes = await adminClient.PostAsJsonAsync(
            "/api/v1/admin/areas",
            new UpsertAreaDto(zone.Id, "Ezbet El-Nakhl", "عزبة النخل", 5, true),
            Json);
        Assert.Equal(HttpStatusCode.Created, areaRes.StatusCode);

        var couponRes = await adminClient.PostAsJsonAsync(
            "/api/v1/admin/coupons",
            new UpsertCouponDto(
                "TESTIT15",
                CouponType.Fixed,
                15m,
                null,
                50m,
                DateTimeOffset.UtcNow.AddDays(-1),
                DateTimeOffset.UtcNow.AddDays(10),
                100,
                2,
                null,
                CouponFundingSource.Platform,
                true),
            Json);
        Assert.Equal(HttpStatusCode.Created, couponRes.StatusCode);

        var bannerRes = await adminClient.PostAsJsonAsync(
            "/api/v1/admin/banners",
            new UpsertBannerDto(
                "Nawa Feast",
                "عروض أهل نوى",
                "/images/hero.jpg",
                BannerTargetType.ExternalUrl,
                null,
                "/stores",
                DateTimeOffset.UtcNow.AddHours(-1),
                DateTimeOffset.UtcNow.AddDays(5),
                1,
                true),
            Json);
        Assert.Equal(HttpStatusCode.Created, bannerRes.StatusCode);
        var banner = (await bannerRes.Content.ReadFromJsonAsync<BannerDto>(Json))!;
        Assert.Equal(HttpStatusCode.NoContent, (await adminClient.DeleteAsync($"/api/v1/admin/banners/{banner.Id}")).StatusCode);

        var settingRes = await adminClient.PutAsJsonAsync(
            "/api/v1/admin/settings",
            new SystemSettingDto("Platform:SupportWhatsapp", "+201000000001", "string", "Official support WhatsApp"),
            Json);
        Assert.Equal(HttpStatusCode.OK, settingRes.StatusCode);

        // Users directory includes real Identity roles (e.g., AdminSuper) + Suspend & Activate user audit jsonb check
        var usersPage = await adminClient.GetFromJsonAsync<PaginationResponse<AdminUserDto>>("/api/v1/admin/users?pageSize=50", Json);
        Assert.Contains(usersPage!.Data, u => u.Roles.Contains(RoleNames.AdminSuper));

        var customerUser = usersPage.Data.First(u => u.PhoneNumber.EndsWith("0020", StringComparison.Ordinal));
        var suspendRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/users/{customerUser.Id}/suspend",
            new SuspendUserDto("QA temporary suspension check"),
            Json);
        Assert.Equal(HttpStatusCode.NoContent, suspendRes.StatusCode);

        var activateRes = await adminClient.PostAsync($"/api/v1/admin/users/{customerUser.Id}/activate", null);
        Assert.Equal(HttpStatusCode.NoContent, activateRes.StatusCode);

        // Settlements generation -> approval -> mark paid
        var genRes = await adminClient.PostAsJsonAsync(
            "/api/v1/admin/finance/settlements/generate",
            new GenerateSettlementsRequestDto(null, null, DateTimeOffset.UtcNow.AddDays(-2), DateTimeOffset.UtcNow.AddDays(1)),
            Json);
        Assert.True(genRes.StatusCode is HttpStatusCode.OK or HttpStatusCode.Created);
        var generatedSettlements = (await genRes.Content.ReadFromJsonAsync<List<SettlementDto>>(Json))!;
        foreach (var stl in generatedSettlements)
        {
            var appRes = await adminClient.PostAsync($"/api/v1/admin/finance/settlements/{stl.Id}/approve", null);
            Assert.Equal(HttpStatusCode.OK, appRes.StatusCode);

            var paidRes = await adminClient.PostAsJsonAsync(
                $"/api/v1/admin/finance/settlements/{stl.Id}/mark-paid",
                new MarkSettlementPaidDto($"SETTLE-{stl.Id.ToString("N")[..8]}"),
                Json);
            Assert.Equal(HttpStatusCode.OK, paidRes.StatusCode);
        }

        // Courier COD cash reconciliation if any courier has cash on hand
        var cashSummaries = await adminClient.GetFromJsonAsync<List<CourierCashSummaryDto>>("/api/v1/admin/finance/couriers/cash", Json);
        if (cashSummaries is { Count: > 0 })
        {
            var target = cashSummaries[0];
            var recRes = await adminClient.PostAsJsonAsync(
                "/api/v1/admin/finance/couriers/reconcile",
                new ReconcileCourierCashDto(target.CourierId, target.CashOnHand, "RCPT-IT-001", "End of shift cash handover"),
                Json);
            Assert.Equal(HttpStatusCode.NoContent, recRes.StatusCode);
        }

        var auditLogs = await adminClient.GetFromJsonAsync<PaginationResponse<AuditLogDto>>("/api/v1/admin/audit-logs", Json);
        Assert.NotNull(auditLogs);
        Assert.NotEmpty(auditLogs!.Data);
    }

    [Fact]
    public async Task OrderCancellation_StoreRejection_PickupOrderReview_AdminManualAssign_And_FailedDelivery_EdgeCases()
    {
        var customerLogin = await LoginAsync("01000000020", "NawlyDemo@2026!");
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        var courierLogin = await LoginAsync("01000000030", "NawlyDemo@2026!");
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");

        using var customerClient = CreateAuthenticatedClient(customerLogin.Tokens!.AccessToken);
        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        using var courierClient = CreateAuthenticatedClient(courierLogin.Tokens!.AccessToken);
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);

        await storeClient.PostAsync("/api/v1/store-portal/resume", null);
        var store = await customerClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/discovery/stores/el-aseel-nawa", Json);
        var menu = await customerClient.GetFromJsonAsync<StoreMenuDto>($"/api/v1/discovery/stores/{store!.Id}/menu", Json);
        var product = menu!.Categories.SelectMany(c => c.Products).First(p => p.IsAvailable && p.OptionGroups.All(g => !g.IsRequired));

        var addresses = await customerClient.GetFromJsonAsync<List<AddressDto>>("/api/v1/addresses", Json);
        Guid addressId;
        if (addresses is { Count: > 0 })
        {
            addressId = addresses[0].Id;
        }
        else
        {
            var areas = await customerClient.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
            var created = await customerClient.PostAsJsonAsync(
                "/api/v1/addresses",
                new CreateAddressDto("المنزل", areas![0].Id, "شارع المحطة نوى", null, null, null, 30.2285, 31.2815, "01000000020", null, true),
                Json);
            addressId = (await created.Content.ReadFromJsonAsync<AddressDto>(Json))!.Id;
        }

        async Task<OrderDetailsDto> PlaceTestOrderAsync(FulfilmentType fulfilmentType)
        {
            await customerClient.DeleteAsync("/api/v1/cart");
            await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 2, null, [], true), Json);
            var idem = Guid.NewGuid();
            var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
            {
                Content = JsonContent.Create(
                    new PlaceOrderRequestDto(fulfilmentType == FulfilmentType.Delivery ? addressId : null, fulfilmentType, PaymentMethod.Cash, null, null, false, idem),
                    options: Json)
            };
            req.Headers.Add("Idempotency-Key", idem.ToString());
            var resp = await customerClient.SendAsync(req);
            Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
            return (await resp.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;
        }

        // 1. Customer early cancellation while Placed
        var orderToCancel = await PlaceTestOrderAsync(FulfilmentType.Delivery);
        var cancelRes = await customerClient.PostAsJsonAsync(
            $"/api/v1/orders/{orderToCancel.Id}/cancel",
            new CancelOrderDto(CancelReasonCode.CustomerChangedMind, "Testing early cancellation"),
            Json);
        Assert.Equal(HttpStatusCode.OK, cancelRes.StatusCode);
        Assert.Equal(OrderStatus.Cancelled, (await cancelRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!.Status);

        // 2. Store rejection of incoming Placed order
        var orderToReject = await PlaceTestOrderAsync(FulfilmentType.Delivery);
        var rejectRes = await storeClient.PostAsJsonAsync(
            $"/api/v1/store-portal/orders/{orderToReject.Id}/reject",
            new RejectOrderDto(CancelReasonCode.ItemsUnavailable, "Ingredient out of stock"),
            Json);
        Assert.Equal(HttpStatusCode.OK, rejectRes.StatusCode);
        Assert.Equal(OrderStatus.Rejected, (await rejectRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!.Status);

        // 3. Self-Pickup order -> zero delivery fee -> Admin completes -> Store-only review
        var pickupOrder = await PlaceTestOrderAsync(FulfilmentType.Pickup);
        Assert.Equal(0m, pickupOrder.DeliveryFee);
        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsJsonAsync($"/api/v1/store-portal/orders/{pickupOrder.Id}/accept", new AcceptOrderDto(15), Json)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsync($"/api/v1/store-portal/orders/{pickupOrder.Id}/preparing", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsync($"/api/v1/store-portal/orders/{pickupOrder.Id}/ready", null)).StatusCode);

        var adminCompleteRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/orders/{pickupOrder.Id}/status",
            new AdminChangeOrderStatusDto(OrderStatus.Delivered, null, "Customer collected order at store counter"),
            Json);
        Assert.Equal(HttpStatusCode.OK, adminCompleteRes.StatusCode);

        var pickupReviewRes = await customerClient.PostAsJsonAsync(
            $"/api/v1/orders/{pickupOrder.Id}/review",
            new CreateReviewDto(4, null, "استلام سريع من المحل!"),
            Json);
        Assert.Equal(HttpStatusCode.Created, pickupReviewRes.StatusCode);
        var pickupReview = (await pickupReviewRes.Content.ReadFromJsonAsync<ReviewDto>(Json))!;
        Assert.Null(pickupReview.CourierRating);

        // 4. Admin Manual Courier Dispatch + Courier Failed Delivery (CustomerUnreachable)
        var orderToFail = await PlaceTestOrderAsync(FulfilmentType.Delivery);
        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsJsonAsync($"/api/v1/store-portal/orders/{orderToFail.Id}/accept", new AcceptOrderDto(15), Json)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsync($"/api/v1/store-portal/orders/{orderToFail.Id}/preparing", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsync($"/api/v1/store-portal/orders/{orderToFail.Id}/ready", null)).StatusCode);

        var courierProfile = await courierClient.GetFromJsonAsync<CourierProfileDto>("/api/v1/courier/profile", Json);
        var deliveriesPage = await adminClient.GetFromJsonAsync<PaginationResponse<DeliveryDto>>(
            $"/api/v1/admin/deliveries?search={orderToFail.OrderNumber}",
            Json);
        var targetDelivery = deliveriesPage!.Data.First(d => d.OrderId == orderToFail.Id);

        var manualAssignRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/deliveries/{targetDelivery.Id}/assign",
            new AssignCourierRequestDto(courierProfile!.Id, "Manual dispatch test"),
            Json);
        Assert.Equal(HttpStatusCode.OK, manualAssignRes.StatusCode);
        var manuallyAssigned = (await manualAssignRes.Content.ReadFromJsonAsync<DeliveryDto>(Json))!;
        Assert.Equal(courierProfile.Id, manuallyAssigned.CourierId);
        Assert.False(string.IsNullOrWhiteSpace(manuallyAssigned.CourierName));
        Assert.False(string.IsNullOrWhiteSpace(manuallyAssigned.CourierPhone));

        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsync($"/api/v1/courier/deliveries/{targetDelivery.Id}/arrived-store", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsync($"/api/v1/courier/deliveries/{targetDelivery.Id}/picked-up", null)).StatusCode);

        var failDeliveryRes = await courierClient.PostAsJsonAsync(
            $"/api/v1/courier/deliveries/{targetDelivery.Id}/failed",
            new FailDeliveryDto(DeliveryFailureReason.CustomerUnreachable, "Customer phone off after 3 calls"),
            Json);
        Assert.Equal(HttpStatusCode.OK, failDeliveryRes.StatusCode);
        Assert.Equal(DeliveryStatus.Failed, (await failDeliveryRes.Content.ReadFromJsonAsync<DeliveryDto>(Json))!.Status);

        var failedOrderCheck = await adminClient.GetFromJsonAsync<OrderDetailsDto>($"/api/v1/admin/orders/{orderToFail.Id}", Json);
        Assert.Equal(OrderStatus.Failed, failedOrderCheck!.Status);
    }
}
