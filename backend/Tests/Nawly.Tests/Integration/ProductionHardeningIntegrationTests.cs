using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Nawly.Domain.Models.Identity;
using Nawly.Persistence.Contexts;
using Nawly.Shared.Common.Pagination;
using Nawly.Shared.DTOs.Address;
using Nawly.Shared.DTOs.Admin;
using Nawly.Shared.DTOs.Attachment;
using Nawly.Shared.DTOs.Auth.Login;
using Nawly.Shared.DTOs.Cart;
using Nawly.Shared.DTOs.Catalog;
using Nawly.Shared.DTOs.Courier;
using Nawly.Shared.DTOs.Delivery;
using Nawly.Shared.DTOs.Finance;
using Nawly.Shared.DTOs.Geography;
using Nawly.Shared.DTOs.Order;
using Nawly.Shared.DTOs.Payment;
using Nawly.Shared.DTOs.Promotion;
using Nawly.Shared.DTOs.Review;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.DTOs.Support;
using Nawly.Shared.EnumHelper.FinanceEnums;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;
using Nawly.Shared.EnumHelper.PromotionEnums;
using Nawly.Shared.EnumHelper.StoreEnums;
using Nawly.Shared.EnumHelper.SupportEnums;
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Tests.Integration;

public sealed class ProductionHardeningIntegrationTests(NawlyApiFactory factory)
    : IClassFixture<NawlyApiFactory>
{
    private static JsonSerializerOptions Json => NawlyApiFactory.JsonOptions;

    // Minimal valid 1x1 PNG bytes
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
            new LoginRequestDto(identifier, password, "HardeningIntegrationTests"),
            Json);

        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var dto = await res.Content.ReadFromJsonAsync<LoginResponseDto>(Json);
        Assert.NotNull(dto?.Tokens?.AccessToken);
        return dto!;
    }

    private async Task<string> EnsureUserWithRoleAndLoginAsync(string e164Phone, string password, string roleName)
    {
        using (var scope = factory.Services.CreateScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var existing = await userManager.Users.FirstOrDefaultAsync(u => u.PhoneNumber == e164Phone);
            if (existing is null)
            {
                var user = new AppUser
                {
                    FullName = $"Test {roleName}",
                    PhoneNumber = e164Phone,
                    PhoneNumberConfirmed = true,
                    UserName = e164Phone,
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                var created = await userManager.CreateAsync(user, password);
                Assert.True(created.Succeeded);
                await userManager.AddToRoleAsync(user, roleName);
            }
        }

        var login = await LoginAsync(e164Phone, password);
        return login.Tokens!.AccessToken;
    }

    [Fact]
    public async Task Security_WebhookSignatureFailClosed_PolyglotImageSanitized_And_PrivateKycProtected()
    {
        using var anon = factory.CreateClient();
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);

        var customerLogin = await LoginAsync("01000000020", "NawlyDemo@2026!");
        using var customerClient = CreateAuthenticatedClient(customerLogin.Tokens!.AccessToken);

        // 1. Phase 1 Hard-Lock: When Payments:OnlinePaymentsEnabled is false, initiate, webhook, and refund endpoints return 503 ServiceUnavailable
        var initiateRes = await customerClient.PostAsync($"/api/v1/payments/orders/{Guid.NewGuid()}/initiate", null);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, initiateRes.StatusCode);

        var webhookRes = await anon.PostAsJsonAsync(
            "/api/v1/webhooks/payments/Paymob",
            new { eventId = "evt_forged_1", providerOrderId = "ord_123", success = true },
            Json);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, webhookRes.StatusCode);

        var refundRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/payments/{Guid.NewGuid()}/refund",
            new RefundRequestDto(10m, "phase1_lock_check"),
            Json);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, refundRes.StatusCode);

        // 2. Security headers & restricted readiness check (anonymous /health/ready hides internal telemetry; admin diagnostics exposes deadLetterOutboxCount)
        var readyRes = await anon.GetAsync("/health/ready");
        Assert.Equal(HttpStatusCode.OK, readyRes.StatusCode);
        Assert.True(readyRes.Headers.Contains("X-Content-Type-Options"));
        Assert.True(readyRes.Headers.Contains("Content-Security-Policy"));
        Assert.True(readyRes.Headers.Contains("Permissions-Policy"));

        var readyJson = await readyRes.Content.ReadFromJsonAsync<JsonElement>(Json);
        Assert.False(readyJson.TryGetProperty("deadLetterOutboxCount", out _));
        Assert.False(readyJson.TryGetProperty("database", out _));

        var anonDiagRes = await anon.GetAsync("/api/v1/admin/diagnostics/health");
        Assert.Equal(HttpStatusCode.Unauthorized, anonDiagRes.StatusCode);

        var adminDiagRes = await adminClient.GetAsync("/api/v1/admin/diagnostics/health");
        Assert.Equal(HttpStatusCode.OK, adminDiagRes.StatusCode);
        var adminDiagJson = await adminDiagRes.Content.ReadFromJsonAsync<JsonElement>(Json);
        Assert.True(adminDiagJson.TryGetProperty("deadLetterOutboxCount", out _));

        // 3. Polyglot filename ("exploit.html") with valid PNG magic bytes must be saved as .png in private KYC storage
        using var form = new MultipartFormDataContent();
        var fileContent = new ByteArrayContent(ValidOneByOnePng);
        fileContent.Headers.ContentType = new MediaTypeHeaderValue("image/png");
        form.Add(fileContent, "file", "exploit.html");
        form.Add(new StringContent("national-id"), "slot");

        var uploadRes = await anon.PostAsync("/api/v1/courier/apply/upload", form);
        Assert.Equal(HttpStatusCode.Created, uploadRes.StatusCode);
        var uploaded = (await uploadRes.Content.ReadFromJsonAsync<UploadedFileDto>(Json))!;
        Assert.EndsWith(".png", uploaded.StorageKey, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain(".html", uploaded.StorageKey, StringComparison.OrdinalIgnoreCase);
        Assert.StartsWith("courier-kyc/", uploaded.StorageKey, StringComparison.OrdinalIgnoreCase);

        // Unauthenticated direct static /uploads/ access and unsigned private endpoint access must fail
        var staticProbe = await anon.GetAsync($"/uploads/{uploaded.StorageKey}");
        Assert.Equal(HttpStatusCode.NotFound, staticProbe.StatusCode);

        var unsignedPrivate = await anon.GetAsync($"/api/v1/media/private/{uploaded.StorageKey}");
        Assert.Equal(HttpStatusCode.Unauthorized, unsignedPrivate.StatusCode);

        // AdminOps can inspect private KYC document via authenticated endpoint
        var adminPrivate = await adminClient.GetAsync($"/api/v1/media/private/{uploaded.StorageKey}");
        Assert.Equal(HttpStatusCode.OK, adminPrivate.StatusCode);
        Assert.Equal("image/png", adminPrivate.Content.Headers.ContentType?.MediaType);
    }

    [Fact]
    public async Task Rbac_AdminRoleSeparation_StoreStaffIsolation_SelfSuspendBlocked_And_ImmediateJwtRevocation()
    {
        var superAdminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        using var superAdminClient = CreateAuthenticatedClient(superAdminLogin.Tokens!.AccessToken);

        // 1. AdminSuper cannot suspend their own account
        var selfSuspendRes = await superAdminClient.PostAsJsonAsync(
            $"/api/v1/admin/users/{superAdminLogin.Tokens.UserId}/suspend",
            new SuspendUserDto("Accidental self lock"),
            Json);
        Assert.Equal(HttpStatusCode.Conflict, selfSuspendRes.StatusCode);

        // 2. AdminSupport can read support tickets, but is blocked from Settings, Finance, and suspending AdminSuper
        var supportToken = await EnsureUserWithRoleAndLoginAsync("+201099990001", "Support@Nawly2026!", RoleNames.AdminSupport);
        using var supportClient = CreateAuthenticatedClient(supportToken);

        var ticketsRes = await supportClient.GetAsync("/api/v1/admin/tickets");
        Assert.Equal(HttpStatusCode.OK, ticketsRes.StatusCode);

        var settingsMutateRes = await supportClient.PutAsJsonAsync(
            "/api/v1/admin/settings",
            new SystemSettingDto("Order:StoreAcceptTimeoutMinutes", "15", "int", "Attempted by support"),
            Json);
        Assert.Equal(HttpStatusCode.Forbidden, settingsMutateRes.StatusCode);

        var financeRes = await supportClient.GetAsync("/api/v1/admin/finance/settlements");
        Assert.Equal(HttpStatusCode.Forbidden, financeRes.StatusCode);

        var suspendSuperRes = await supportClient.PostAsJsonAsync(
            $"/api/v1/admin/users/{superAdminLogin.Tokens.UserId}/suspend",
            new SuspendUserDto("Privilege escalation attempt"),
            Json);
        Assert.Equal(HttpStatusCode.Forbidden, suspendSuperRes.StatusCode);

        // 3. StoreOwner adds an OrderHandler staff member; OrderHandler is blocked from owner-only endpoints
        var storeOwnerLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        using var ownerClient = CreateAuthenticatedClient(storeOwnerLogin.Tokens!.AccessToken);

        // Assigning StoreRole.Owner via AddStaff must be rejected
        var addFakeOwnerRes = await ownerClient.PostAsJsonAsync(
            "/api/v1/store-portal/staff",
            new AddStoreStaffDto("Fake Owner", "01099990002", "StaffPass@2026!", StoreRole.Owner),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, addFakeOwnerRes.StatusCode);

        var staffPhone = "01099990003";
        var addStaffRes = await ownerClient.PostAsJsonAsync(
            "/api/v1/store-portal/staff",
            new AddStoreStaffDto("Kitchen Handler", staffPhone, "StaffPass@2026!", StoreRole.OrderHandler),
            Json);
        Assert.Equal(HttpStatusCode.Created, addStaffRes.StatusCode);

        var staffLogin = await LoginAsync(staffPhone, "StaffPass@2026!");
        using var staffClient = CreateAuthenticatedClient(staffLogin.Tokens!.AccessToken);

        Assert.Equal(HttpStatusCode.OK, (await staffClient.GetAsync("/api/v1/store-portal/orders")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staffClient.GetAsync("/api/v1/store-portal/staff")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staffClient.GetAsync("/api/v1/store-portal/finance/ledger")).StatusCode);
        Assert.Equal(
            HttpStatusCode.Forbidden,
            (await staffClient.PostAsJsonAsync("/api/v1/store-portal/menu/categories", new UpsertMenuCategoryDto("Unauthorized", "غير مصرح", 99), Json)).StatusCode);

        // 4. Suspending the staff user immediately revokes their active JWT (401 Unauthorized)
        var suspendStaffRes = await superAdminClient.PostAsJsonAsync(
            $"/api/v1/admin/users/{staffLogin.Tokens.UserId}/suspend",
            new SuspendUserDto("Security revocation check"),
            Json);
        Assert.Equal(HttpStatusCode.NoContent, suspendStaffRes.StatusCode);

        var revokedCall = await staffClient.GetAsync("/api/v1/store-portal/orders");
        Assert.Equal(HttpStatusCode.Unauthorized, revokedCall.StatusCode);

        // Re-activating allows fresh login, and /auth/logout-all immediately revokes active JWTs
        Assert.Equal(HttpStatusCode.NoContent, (await superAdminClient.PostAsync($"/api/v1/admin/users/{staffLogin.Tokens.UserId}/activate", null)).StatusCode);
        var freshStaffLogin = await LoginAsync(staffPhone, "StaffPass@2026!");
        using var freshStaffClient = CreateAuthenticatedClient(freshStaffLogin.Tokens!.AccessToken);
        Assert.Equal(HttpStatusCode.OK, (await freshStaffClient.GetAsync("/api/v1/store-portal/orders")).StatusCode);

        Assert.Equal(HttpStatusCode.NoContent, (await freshStaffClient.PostAsync("/api/v1/auth/logout-all", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await freshStaffClient.GetAsync("/api/v1/store-portal/orders")).StatusCode);
    }

    [Fact]
    public async Task Lifecycle_OptionValidation_StockAndCouponRollback_ConcurrentStock_PickupLedger_ReviewModeration_And_PinLockout()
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
        var storeSettings = await storeClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/store-portal/settings", Json);
        Assert.NotNull(storeSettings);

        var menu = await storeClient.GetFromJsonAsync<StoreMenuDto>("/api/v1/store-portal/menu", Json);
        var categoryId = menu!.Categories[0].Id;

        // 1. Create finite-stock product (StockQuantity = 2, Price = 80 EGP) with Required OptionGroup (Min=1, Max=1)
        var createProdRes = await storeClient.PostAsJsonAsync(
            "/api/v1/store-portal/menu/products",
            new UpsertProductDto(categoryId, "Special Tagine", "طاجن خاص", "Limited", "محدود", null, 80m, null, true, 2, "SKU-LIM-1", null, 15, 1),
            Json);
        Assert.Equal(HttpStatusCode.Created, createProdRes.StatusCode);
        var product = (await createProdRes.Content.ReadFromJsonAsync<ProductDto>(Json))!;

        var optGroupRes = await storeClient.PostAsJsonAsync(
            $"/api/v1/store-portal/menu/products/{product.Id}/option-groups",
            new UpsertProductOptionGroupDto(
                "Spice Level",
                "درجة الحرارة",
                IsRequired: true,
                MinSelect: 1,
                MaxSelect: 1,
                SortOrder: 1,
                Options:
                [
                    new UpsertProductOptionDto("Mild", "عادي", 0m, true, 1),
                    new UpsertProductOptionDto("Spicy", "حار", 5m, true, 2)
                ]),
            Json);
        Assert.Equal(HttpStatusCode.Created, optGroupRes.StatusCode);
        var optGroup = (await optGroupRes.Content.ReadFromJsonAsync<ProductOptionGroupDto>(Json))!;
        var optMildId = optGroup.Options[0].Id;
        var optSpicyId = optGroup.Options[1].Id;

        // Missing required option -> 400; exceeding MaxSelect=1 -> 400
        var missingOptRes = await customerClient.PostAsJsonAsync(
            "/api/v1/cart/items",
            new UpsertCartItemDto(product.Id, 1, null, [], true),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, missingOptRes.StatusCode);

        var tooManyOptRes = await customerClient.PostAsJsonAsync(
            "/api/v1/cart/items",
            new UpsertCartItemDto(product.Id, 1, null, [optMildId, optSpicyId], true),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, tooManyOptRes.StatusCode);

        // 2. Create Store-funded single-use-per-user coupon (10 EGP off)
        var couponCode = $"STORE10_{Guid.NewGuid():N}"[..14].ToUpperInvariant();
        var couponRes = await adminClient.PostAsJsonAsync(
            "/api/v1/admin/coupons",
            new UpsertCouponDto(
                couponCode,
                CouponType.Fixed,
                10m,
                null,
                50m,
                DateTimeOffset.UtcNow.AddHours(-1),
                DateTimeOffset.UtcNow.AddDays(7),
                10,
                1,
                storeSettings!.Id,
                CouponFundingSource.Store,
                true),
            Json);
        Assert.Equal(HttpStatusCode.Created, couponRes.StatusCode);

        // Place order with finite stock + single-use coupon, then cancel -> stock & coupon must both roll back!
        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 1, null, [optMildId], true), Json)).StatusCode);

        var placeCancelReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, couponCode, null, false), options: Json)
        };
        placeCancelReq.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
        var placedForCancelRes = await customerClient.SendAsync(placeCancelReq);
        Assert.Equal(HttpStatusCode.Created, placedForCancelRes.StatusCode);
        var placedForCancel = (await placedForCancelRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

        var afterPlaceProd = await storeClient.GetFromJsonAsync<ProductDto>($"/api/v1/store-portal/menu/products/{product.Id}", Json);
        Assert.Equal(1, afterPlaceProd!.StockQuantity);

        var cancelRes = await customerClient.PostAsJsonAsync(
            $"/api/v1/orders/{placedForCancel.Id}/cancel",
            new CancelOrderDto(CancelReasonCode.CustomerChangedMind, "Testing rollback"),
            Json);
        Assert.Equal(HttpStatusCode.OK, cancelRes.StatusCode);

        var afterCancelProd = await storeClient.GetFromJsonAsync<ProductDto>($"/api/v1/store-portal/menu/products/{product.Id}", Json);
        Assert.Equal(2, afterCancelProd!.StockQuantity);

        // 3. Re-use the restored single-use Store-funded coupon on a Pickup order and complete it via Store Portal!
        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 1, null, [optMildId], true), Json)).StatusCode);

        var pickupReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, couponCode, "Pickup test", false), options: Json)
        };
        pickupReq.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
        var pickupRes = await customerClient.SendAsync(pickupReq);
        Assert.Equal(HttpStatusCode.Created, pickupRes.StatusCode);
        var pickupOrder = (await pickupRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsJsonAsync($"/api/v1/store-portal/orders/{pickupOrder.Id}/accept", new AcceptOrderDto(10), Json)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsync($"/api/v1/store-portal/orders/{pickupOrder.Id}/preparing", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsync($"/api/v1/store-portal/orders/{pickupOrder.Id}/ready", null)).StatusCode);

        var completePickupRes = await storeClient.PostAsync($"/api/v1/store-portal/orders/{pickupOrder.Id}/complete", null);
        Assert.Equal(HttpStatusCode.OK, completePickupRes.StatusCode);
        var completedPickup = (await completePickupRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;
        Assert.Equal(OrderStatus.Delivered, completedPickup.Status);

        // Verify Store-funded discount Debit entry AND strict double-entry balance (SUM(Credits) == SUM(Debits))
        var storeLedger = await storeClient.GetFromJsonAsync<List<LedgerEntryDto>>("/api/v1/store-portal/finance/ledger", Json);
        Assert.Contains(storeLedger!, e => e.OrderId == pickupOrder.Id && e.Kind == LedgerEntryKind.Discount && e.Direction == LedgerDirection.Debit && e.Amount == 10m);

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var orderEntries = await db.LedgerEntries.Where(e => e.OrderId == pickupOrder.Id).ToListAsync();
            var totalCredits = orderEntries.Where(e => e.Direction == LedgerDirection.Credit).Sum(e => e.Amount);
            var totalDebits = orderEntries.Where(e => e.Direction == LedgerDirection.Debit).Sum(e => e.Amount);
            Assert.Equal(totalCredits, totalDebits);
        }

        // 4. Review moderation recalculates Store.RatingAvg
        var revRes = await customerClient.PostAsJsonAsync(
            $"/api/v1/orders/{pickupOrder.Id}/review",
            new CreateReviewDto(1, null, "Testing moderation rating recalculation"),
            Json);
        Assert.Equal(HttpStatusCode.Created, revRes.StatusCode);
        var revDto = (await revRes.Content.ReadFromJsonAsync<ReviewDto>(Json))!;

        var storeWithLowReview = await storeClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/store-portal/settings", Json);
        var countBeforeHide = storeWithLowReview!.RatingCount;
        Assert.True(countBeforeHide >= 1);

        var hideRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/reviews/{revDto.Id}/moderate",
            new ModerateReviewDto(ReviewStatus.Hidden, "Hide 1-star test review"),
            Json);
        Assert.Equal(HttpStatusCode.OK, hideRes.StatusCode);

        var storeAfterHide = await storeClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/store-portal/settings", Json);
        Assert.Equal(countBeforeHide - 1, storeAfterHide!.RatingCount);

        // 5. Concurrent checkouts on last 1 unit in stock: exactly one succeeds, zero oversell, zero 500s
        var secondCustomerToken = await EnsureUserWithRoleAndLoginAsync("+201099990009", "Cust2Pass@2026!", RoleNames.Customer);
        using var customer2Client = CreateAuthenticatedClient(secondCustomerToken);

        // Product currently has StockQuantity = 1 remaining (started at 2, 1 sold in pickupOrder)
        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 1, null, [optMildId], true), Json)).StatusCode);
        Assert.Equal(
            HttpStatusCode.OK,
            (await customer2Client.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 1, null, [optMildId], true), Json)).StatusCode);

        HttpRequestMessage BuildCheckoutRequest()
        {
            var msg = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
            {
                Content = JsonContent.Create(new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, null, null, false), options: Json)
            };
            msg.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
            return msg;
        }

        var raceResults = await Task.WhenAll(
            customerClient.SendAsync(BuildCheckoutRequest()),
            customer2Client.SendAsync(BuildCheckoutRequest()));

        Assert.DoesNotContain(raceResults, r => (int)r.StatusCode >= 500);
        Assert.Equal(1, raceResults.Count(r => r.StatusCode == HttpStatusCode.Created));
        Assert.Equal(1, raceResults.Count(r => r.StatusCode is HttpStatusCode.Conflict or HttpStatusCode.UnprocessableEntity));

        var afterRaceProd = await storeClient.GetFromJsonAsync<ProductDto>($"/api/v1/store-portal/menu/products/{product.Id}", Json);
        Assert.Equal(0, afterRaceProd!.StockQuantity);
        Assert.False(afterRaceProd.IsAvailable);

        // 6. Delivery COD exact-amount enforcement & 5-attempt PIN lockout (423 Locked)
        await storeClient.PutAsJsonAsync(
            $"/api/v1/store-portal/menu/products/{product.Id}",
            new UpsertProductDto(categoryId, "Special Tagine", "طاجن خاص", "Restocked", "متاح", null, 80m, null, true, 10, "SKU-LIM-1", null, 15, 1),
            Json);

        var areas = await customerClient.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var addrRes = await customerClient.PostAsJsonAsync(
            "/api/v1/addresses",
            new CreateAddressDto("Home", areas![0].Id, "Main St", null, null, null, 30.2286, 31.2816, "01000000020", null, true),
            Json);
        var addr = (await addrRes.Content.ReadFromJsonAsync<AddressDto>(Json))!;

        await courierClient.PostAsJsonAsync("/api/v1/courier/online", new ToggleCourierOnlineDto(true), Json);
        await courierClient.PostAsJsonAsync("/api/v1/courier/location", new CourierLocationUpdateDto(30.2285, 31.2815), Json);

        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 1, null, [optMildId], true), Json)).StatusCode);

        var delivOrderReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(new PlaceOrderRequestDto(addr.Id, FulfilmentType.Delivery, PaymentMethod.Cash, null, null, false), options: Json)
        };
        delivOrderReq.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
        var delivOrderRes = await customerClient.SendAsync(delivOrderReq);
        Assert.Equal(HttpStatusCode.Created, delivOrderRes.StatusCode);
        var delivOrder = (await delivOrderRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

        await storeClient.PostAsJsonAsync($"/api/v1/store-portal/orders/{delivOrder.Id}/accept", new AcceptOrderDto(10), Json);
        await storeClient.PostAsync($"/api/v1/store-portal/orders/{delivOrder.Id}/ready", null);

        var courierProfile = await courierClient.GetFromJsonAsync<CourierProfileDto>("/api/v1/courier/profile", Json);
        var deliveriesPage = await adminClient.GetFromJsonAsync<PaginationResponse<DeliveryDto>>(
            $"/api/v1/admin/deliveries?search={delivOrder.OrderNumber}",
            Json);
        var delivery = deliveriesPage!.Data.First(d => d.OrderId == delivOrder.Id);

        if (delivery.CourierId != courierProfile!.Id)
        {
            await adminClient.PostAsJsonAsync(
                $"/api/v1/admin/deliveries/{delivery.Id}/assign",
                new AssignCourierRequestDto(courierProfile.Id, "Ensure assigned for PIN lockout test"),
                Json);
        }

        await courierClient.PostAsync($"/api/v1/courier/deliveries/{delivery.Id}/arrived-store", null);
        await courierClient.PostAsync($"/api/v1/courier/deliveries/{delivery.Id}/picked-up", null);
        await courierClient.PostAsync($"/api/v1/courier/deliveries/{delivery.Id}/arrived-customer", null);

        var customerOrderPickedUp = await customerClient.GetFromJsonAsync<OrderDetailsDto>($"/api/v1/orders/{delivOrder.Id}", Json);
        var validPin = customerOrderPickedUp!.DeliveryConfirmationCode!;
        var wrongPin = validPin == "0000" ? "9999" : "0000";

        // Under-reported COD with valid PIN must be rejected with 400 BadRequest
        var underReportedCodRes = await courierClient.PostAsJsonAsync(
            $"/api/v1/courier/deliveries/{delivery.Id}/delivered",
            new ConfirmDeliveryCodeDto(validPin, 1m),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, underReportedCodRes.StatusCode);

        // Wrong PIN attempts 1..4 return 400 BadRequest; attempt 5 locks the delivery with 423 Locked!
        for (var attempt = 1; attempt <= 4; attempt++)
        {
            var badRes = await courierClient.PostAsJsonAsync(
                $"/api/v1/courier/deliveries/{delivery.Id}/delivered",
                new ConfirmDeliveryCodeDto(wrongPin, delivery.CodAmount),
                Json);
            Assert.Equal(HttpStatusCode.BadRequest, badRes.StatusCode);
        }

        var fifthAttemptRes = await courierClient.PostAsJsonAsync(
            $"/api/v1/courier/deliveries/{delivery.Id}/delivered",
            new ConfirmDeliveryCodeDto(wrongPin, delivery.CodAmount),
            Json);
        Assert.Equal(HttpStatusCode.Locked, fifthAttemptRes.StatusCode);

        // Even the valid PIN is now rejected with 423 Locked once locked out!
        var lockedEvenWithValidPinRes = await courierClient.PostAsJsonAsync(
            $"/api/v1/courier/deliveries/{delivery.Id}/delivered",
            new ConfirmDeliveryCodeDto(validPin, delivery.CodAmount),
            Json);
        Assert.Equal(HttpStatusCode.Locked, lockedEvenWithValidPinRes.StatusCode);
    }
}
