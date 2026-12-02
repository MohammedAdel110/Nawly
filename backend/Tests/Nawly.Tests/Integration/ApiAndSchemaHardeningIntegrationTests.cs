using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Models.Catalog;
using Nawly.Domain.Models.Finance;
using Nawly.Domain.Models.Identity;
using Nawly.Persistence.Contexts;
using Nawly.Shared.DTOs.Address;
using Nawly.Shared.DTOs.Admin;
using Nawly.Shared.DTOs.Auth.Login;
using Nawly.Shared.DTOs.Cart;
using Nawly.Shared.DTOs.Catalog;
using Nawly.Shared.DTOs.Courier;
using Nawly.Shared.DTOs.Delivery;
using Nawly.Shared.DTOs.Finance;
using Nawly.Shared.DTOs.Geography;
using Nawly.Shared.DTOs.Order;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.EnumHelper.DeliveryEnums;
using Nawly.Shared.EnumHelper.FinanceEnums;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;
using Nawly.Shared.EnumHelper.StoreEnums;
using Nawly.Shared.EnumHelper.UserEnums;
using OrderEntity = Nawly.Domain.Models.Ordering.Order;

namespace Nawly.Tests.Integration;

public sealed class ApiAndSchemaHardeningIntegrationTests(NawlyApiFactory factory)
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
            new LoginRequestDto(identifier, password, "ApiAndSchemaHardeningTests"),
            Json);

        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var dto = await res.Content.ReadFromJsonAsync<LoginResponseDto>(Json);
        Assert.NotNull(dto?.Tokens?.AccessToken);
        return dto!;
    }

    [Fact]
    public async Task StorePortal_UpdateOpeningHours_ValidatesInvalidRangesAndExcessiveSlots_WhileAcceptingValidArray()
    {
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);

        try
        {
            // 1. Invalid time range (closes before opens without CrossesMidnight) -> 400 BadRequest
            var invalidRangeRes = await storeClient.PutAsJsonAsync(
                "/api/v1/store-portal/opening-hours",
                new List<StoreOpeningHourDto>
                {
                    new(DayOfWeek.Monday, new TimeOnly(23, 0), new TimeOnly(8, 0), false)
                },
                Json);
            Assert.Equal(HttpStatusCode.BadRequest, invalidRangeRes.StatusCode);
            var rangeProblem = await invalidRangeRes.Content.ReadFromJsonAsync<JsonElement>(Json);
            Assert.Equal("common.validation_failed", rangeProblem.GetProperty("code").GetString());

            // 2. Oversized payload (22 slots > max 21) -> 400 BadRequest
            var oversizedSlots = Enumerable.Range(0, 22)
                .Select(i => new StoreOpeningHourDto((DayOfWeek)(i % 7), new TimeOnly(9, 0), new TimeOnly(17, 0), false))
                .ToList();
            var oversizedRes = await storeClient.PutAsJsonAsync("/api/v1/store-portal/opening-hours", oversizedSlots, Json);
            Assert.Equal(HttpStatusCode.BadRequest, oversizedRes.StatusCode);
            var oversizedProblem = await oversizedRes.Content.ReadFromJsonAsync<JsonElement>(Json);
            Assert.Equal("common.validation_failed", oversizedProblem.GetProperty("code").GetString());

            // 3. Valid array with daytime + overnight shift -> 204 NoContent
            var validHours = new List<StoreOpeningHourDto>
            {
                new(DayOfWeek.Saturday, new TimeOnly(9, 0), new TimeOnly(23, 0), false),
                new(DayOfWeek.Friday, new TimeOnly(20, 0), new TimeOnly(2, 0), true)
            };
            var validRes = await storeClient.PutAsJsonAsync("/api/v1/store-portal/opening-hours", validHours, Json);
            Assert.Equal(HttpStatusCode.NoContent, validRes.StatusCode);

            // 4. Empty array [] (closed all week) remains valid -> 204 NoContent
            var emptyRes = await storeClient.PutAsJsonAsync(
                "/api/v1/store-portal/opening-hours",
                new List<StoreOpeningHourDto>(),
                Json);
            Assert.Equal(HttpStatusCode.NoContent, emptyRes.StatusCode);
        }
        finally
        {
            // Restore seeded store 24h hours so shared fixture store remains open
            var open24Hours = Enum.GetValues<DayOfWeek>()
                .Select(d => new StoreOpeningHourDto(d, new TimeOnly(0, 0), new TimeOnly(23, 59), false))
                .ToList();
            await storeClient.PutAsJsonAsync("/api/v1/store-portal/opening-hours", open24Hours, Json);
        }
    }

    [Fact]
    public async Task StorePortal_CompleteOrder_RejectsQueryStringConfirmationCode_AndRequiresBody()
    {
        using var anon = factory.CreateClient();
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);

        var zones = await anon.GetFromJsonAsync<List<DeliveryZoneDto>>("/api/v1/discovery/zones", Json);
        var areas = await anon.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var cats = await anon.GetFromJsonAsync<List<StoreCategoryDto>>("/api/v1/discovery/categories", Json);

        var ownerPhone = "01177770199";
        var applyRes = await anon.PostAsJsonAsync(
            "/api/v1/discovery/stores/apply",
            new ApplyStoreDto(
                OwnerFullName: "Query Pin Owner",
                OwnerPhone: ownerPhone,
                OwnerPassword: "SelfStore@2026!",
                StoreName: "Body Only Pin Kitchen",
                StoreNameAr: "مطبخ اختبار الرمز",
                Description: "Body-only confirmation PIN test store",
                DescriptionAr: "مطعم لاختبار رمز التأكيد",
                CategoryId: cats![0].Id,
                AreaId: areas![0].Id,
                AddressText: "شارع المحطة نوى",
                StorePhone: "01177770198",
                Latitude: 30.2227,
                Longitude: 31.3057,
                DeliveryMode: DeliveryMode.SelfDelivery,
                MinOrderAmount: 30m,
                DefaultPrepMinutes: 15,
                DeliveryZoneIds: zones!.Select(z => z.Id).ToList()),
            Json);
        Assert.Equal(HttpStatusCode.Created, applyRes.StatusCode);
        var selfStore = (await applyRes.Content.ReadFromJsonAsync<StoreDetailsDto>(Json))!;

        Assert.Equal(
            HttpStatusCode.OK,
            (await adminClient.PostAsJsonAsync($"/api/v1/admin/stores/{selfStore.Id}/review", new ReviewApplicationDto(true, null, 0.125m), Json)).StatusCode);

        var selfOwnerLogin = await LoginAsync(ownerPhone, "SelfStore@2026!");
        using var selfStoreClient = CreateAuthenticatedClient(selfOwnerLogin.Tokens!.AccessToken);

        var allDayHours = Enum.GetValues<DayOfWeek>()
            .Select(d => new StoreOpeningHourDto(d, new TimeOnly(0, 0), new TimeOnly(23, 59), false))
            .ToList();
        Assert.Equal(HttpStatusCode.NoContent, (await selfStoreClient.PutAsJsonAsync("/api/v1/store-portal/opening-hours", allDayHours, Json)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await selfStoreClient.PostAsync("/api/v1/store-portal/resume", null)).StatusCode);

        var catRes = await selfStoreClient.PostAsJsonAsync(
            "/api/v1/store-portal/menu/categories",
            new UpsertMenuCategoryDto("Grills", "مشويات", 1),
            Json);
        var menuCat = (await catRes.Content.ReadFromJsonAsync<MenuCategoryDto>(Json))!;

        var prodRes = await selfStoreClient.PostAsJsonAsync(
            "/api/v1/store-portal/menu/products",
            new UpsertProductDto(menuCat.Id, "Body Pin Platter", "طبق مشويات", null, null, null, 110m, null, true, 10, "PIN-BODY-01", null, 15, 1),
            Json);
        var prod = (await prodRes.Content.ReadFromJsonAsync<ProductDto>(Json))!;

        // Create/login customer
        string customerToken;
        using (var scope = factory.Services.CreateAsyncScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var customerPhone = "+201077770120";
            var existing = await userManager.FindByNameAsync(customerPhone);
            if (existing is null)
            {
                existing = new AppUser
                {
                    FullName = "Query Pin Test Customer",
                    PhoneNumber = customerPhone,
                    PhoneNumberConfirmed = true,
                    UserName = customerPhone,
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                Assert.True((await userManager.CreateAsync(existing, "CustPass@2026!")).Succeeded);
                Assert.True((await userManager.AddToRoleAsync(existing, RoleNames.Customer)).Succeeded);
                db.CustomerProfiles.Add(new CustomerProfile { UserId = existing.Id, CreatedAt = DateTimeOffset.UtcNow });
                await db.SaveChangesAsync();
            }

            customerToken = (await LoginAsync("01077770120", "CustPass@2026!")).Tokens!.AccessToken;
        }

        using var customerClient = CreateAuthenticatedClient(customerToken);
        var addrRes = await customerClient.PostAsJsonAsync(
            "/api/v1/addresses",
            new CreateAddressDto("Home", areas[0].Id, "Main Rd", null, null, null, 30.2286, 31.2816, "01077770120", null, true),
            Json);
        var addr = (await addrRes.Content.ReadFromJsonAsync<AddressDto>(Json))!;

        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(prod.Id, 1, null, [], true), Json)).StatusCode);

        var idem = Guid.NewGuid();
        var placeReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(new PlaceOrderRequestDto(addr.Id, FulfilmentType.Delivery, PaymentMethod.Cash, null, null, false, idem), options: Json)
        };
        placeReq.Headers.Add("Idempotency-Key", idem.ToString());
        var placeRes = await customerClient.SendAsync(placeReq);
        Assert.Equal(HttpStatusCode.Created, placeRes.StatusCode);
        var order = (await placeRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

        Assert.Equal(HttpStatusCode.OK, (await selfStoreClient.PostAsJsonAsync($"/api/v1/store-portal/orders/{order.Id}/accept", new AcceptOrderDto(10), Json)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await selfStoreClient.PostAsync($"/api/v1/store-portal/orders/{order.Id}/ready", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await selfStoreClient.PostAsync($"/api/v1/store-portal/orders/{order.Id}/out-for-delivery", null)).StatusCode);

        var customerOrder = await customerClient.GetFromJsonAsync<OrderDetailsDto>($"/api/v1/orders/{order.Id}", Json);
        var validPin = customerOrder!.DeliveryConfirmationCode!;
        Assert.Equal(4, validPin.Length);

        // Sending PIN in URL query string MUST be ignored -> 400 BadRequest (missing code)
        var queryPinRes = await selfStoreClient.PostAsync(
            $"/api/v1/store-portal/orders/{order.Id}/complete?confirmationCode={Uri.EscapeDataString(validPin)}",
            null);
        Assert.Equal(HttpStatusCode.BadRequest, queryPinRes.StatusCode);

        // Sending PIN in JSON body succeeds -> 200 OK
        var bodyPinRes = await selfStoreClient.PostAsJsonAsync(
            $"/api/v1/store-portal/orders/{order.Id}/complete",
            new CompleteStoreOrderDto(validPin),
            Json);
        Assert.Equal(HttpStatusCode.OK, bodyPinRes.StatusCode);
        var completed = (await bodyPinRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;
        Assert.Equal(OrderStatus.Delivered, completed.Status);
    }

    [Fact]
    public async Task CommissionRate_SchemaPrecisionAndCheckConstraint_PreservesFourDecimalsAndRejectsPercentages()
    {
        Guid categoryId;
        Guid areaId;
        Guid customerId;
        Guid? storeId = null;
        Guid? orderId = null;

        await using (var setupScope = factory.Services.CreateAsyncScope())
        {
            var db = setupScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            categoryId = await db.StoreCategories.AsNoTracking().Select(c => c.Id).FirstAsync();
            areaId = await db.Areas.AsNoTracking().Select(a => a.Id).FirstAsync();
            customerId = await db.CustomerProfiles.AsNoTracking().Select(c => c.Id).FirstAsync();

            var store = new Store
            {
                Slug = $"comm-precision-{Guid.NewGuid():N}",
                Name = "Commission Precision Store",
                NameAr = "متجر دقة العمولة",
                CategoryId = categoryId,
                AreaId = areaId,
                Phone = "+201055550111",
                AddressText = "Nawa Center",
                Status = StoreStatus.Active,
                CommissionRate = 0.125m,
                CreatedAt = DateTimeOffset.UtcNow
            };
            store.RefreshNormalizedSearchText();
            db.Stores.Add(store);
            await db.SaveChangesAsync();
            storeId = store.Id;

            var order = OrderEntity.CreateNew(
                $"NAW-COMM-{Guid.NewGuid():N}"[..20],
                customerId,
                store.Id,
                PaymentMethod.Cash,
                FulfilmentType.Pickup,
                Guid.NewGuid(),
                DateTimeOffset.UtcNow);
            order.Subtotal = 100m;
            order.Total = 100m;
            order.CommissionRate = 0.125m;
            order.CommissionAmount = 12.50m;
            order.CustomerName = "Precision Test";
            order.CustomerPhone = "+201000000020";
            order.AreaName = "Nawa";
            order.AddressDescription = "Pickup";
            db.Orders.Add(order);
            await db.SaveChangesAsync();
            orderId = order.Id;
        }

        try
        {
            await using (var verifyScope = factory.Services.CreateAsyncScope())
            {
                var db = verifyScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
                var persistedStore = await db.Stores.AsNoTracking().FirstAsync(s => s.Id == storeId);
                var persistedOrder = await db.Orders.AsNoTracking().FirstAsync(o => o.Id == orderId);

                Assert.Equal(0.1250m, persistedStore.CommissionRate);
                Assert.Equal(0.1250m, persistedOrder.CommissionRate);
            }

            // Percentage-style store value (> 1) rejected by ck_stores_commission_range
            await using (var invalidStoreScope = factory.Services.CreateAsyncScope())
            {
                var db = invalidStoreScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
                var invalidStore = new Store
                {
                    Slug = $"comm-invalid-{Guid.NewGuid():N}",
                    Name = "Invalid Commission Store",
                    NameAr = "متجر عمولة مرفوضة",
                    CategoryId = categoryId,
                    AreaId = areaId,
                    Phone = "+201055550112",
                    AddressText = "Nawa",
                    Status = StoreStatus.Pending,
                    CommissionRate = 12m,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                invalidStore.RefreshNormalizedSearchText();
                db.Stores.Add(invalidStore);
                await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
            }

            // Negative store value (< 0) rejected by ck_stores_commission_range
            await using (var negativeStoreScope = factory.Services.CreateAsyncScope())
            {
                var db = negativeStoreScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
                var negativeStore = new Store
                {
                    Slug = $"comm-neg-{Guid.NewGuid():N}",
                    Name = "Negative Commission Store",
                    NameAr = "متجر عمولة سالبة",
                    CategoryId = categoryId,
                    AreaId = areaId,
                    Phone = "+201055550113",
                    AddressText = "Nawa",
                    Status = StoreStatus.Pending,
                    CommissionRate = -0.01m,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                negativeStore.RefreshNormalizedSearchText();
                db.Stores.Add(negativeStore);
                await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
            }

            // Percentage-style order value (> 1) rejected by ck_orders_commission_range
            await using (var invalidOrderScope = factory.Services.CreateAsyncScope())
            {
                var db = invalidOrderScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
                var invalidOrder = OrderEntity.CreateNew(
                    $"NAW-BAD-{Guid.NewGuid():N}"[..20],
                    customerId,
                    storeId!.Value,
                    PaymentMethod.Cash,
                    FulfilmentType.Pickup,
                    Guid.NewGuid(),
                    DateTimeOffset.UtcNow);
                invalidOrder.Subtotal = 100m;
                invalidOrder.Total = 100m;
                invalidOrder.CommissionRate = 1.5m;
                invalidOrder.CustomerName = "Invalid Order";
                invalidOrder.CustomerPhone = "+201000000020";
                invalidOrder.AreaName = "Nawa";
                invalidOrder.AddressDescription = "Pickup";
                db.Orders.Add(invalidOrder);
                await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
            }
        }
        finally
        {
            await using var cleanupScope = factory.Services.CreateAsyncScope();
            var db = cleanupScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            if (orderId.HasValue)
                await db.Orders.IgnoreQueryFilters().Where(o => o.Id == orderId.Value).ExecuteDeleteAsync();
            if (storeId.HasValue)
                await db.Stores.IgnoreQueryFilters().Where(s => s.Id == storeId.Value).ExecuteDeleteAsync();
        }
    }

    [Fact]
    public async Task Finance_GetCourierCashSummaries_PopulatesUnreconciledCountAndLastReconciledAt_AcrossPartialAndFullHandovers()
    {
        Guid courierUserId = Guid.Empty;
        Guid courierId = Guid.Empty;
        var order1Id = Guid.NewGuid();
        var order2Id = Guid.NewGuid();
        var order3Id = Guid.NewGuid();

        await using (var setupScope = factory.Services.CreateAsyncScope())
        {
            var userManager = setupScope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var db = setupScope.ServiceProvider.GetRequiredService<NawlyDbContext>();

            var uniqueSuffix = Guid.NewGuid().ToString("N")[..6];
            var phone = $"+20109{Random.Shared.Next(1000000, 9999999)}";
            var courierUser = new AppUser
            {
                FullName = $"Cash Summary Courier {uniqueSuffix}",
                PhoneNumber = phone,
                PhoneNumberConfirmed = true,
                UserName = phone,
                Status = UserStatus.Active,
                CreatedAt = DateTimeOffset.UtcNow
            };
            Assert.True((await userManager.CreateAsync(courierUser, "CourierCash@2026!")).Succeeded);
            Assert.True((await userManager.AddToRoleAsync(courierUser, RoleNames.Courier)).Succeeded);
            courierUserId = courierUser.Id;

            var courier = new CourierProfile
            {
                UserId = courierUser.Id,
                Status = CourierStatus.Approved,
                VehicleType = VehicleType.Motorcycle,
                NationalIdImageRef = $"courier-kyc/cash-{uniqueSuffix}.png",
                CashOnHand = 250m,
                IsOnline = true,
                CreatedAt = DateTimeOffset.UtcNow
            };
            db.CourierProfiles.Add(courier);
            await db.SaveChangesAsync();
            courierId = courier.Id;

            var t0 = DateTimeOffset.UtcNow.AddMinutes(-20);
            db.LedgerEntries.AddRange(
                LedgerEntry.Create(
                    referenceType: "Order",
                    referenceId: order1Id.ToString("D"),
                    entryCode: "courier_cod_collected",
                    accountType: LedgerAccountType.Courier,
                    accountId: courierId,
                    kind: LedgerEntryKind.CashCollected,
                    direction: LedgerDirection.Debit,
                    amount: 100m,
                    description: "COD Order 1",
                    createdAt: t0,
                    orderId: order1Id),
                LedgerEntry.Create(
                    referenceType: "Order",
                    referenceId: order2Id.ToString("D"),
                    entryCode: "courier_cod_collected",
                    accountType: LedgerAccountType.Courier,
                    accountId: courierId,
                    kind: LedgerEntryKind.CashCollected,
                    direction: LedgerDirection.Debit,
                    amount: 150m,
                    description: "COD Order 2",
                    createdAt: t0.AddMinutes(5),
                    orderId: order2Id));
            await db.SaveChangesAsync();
        }

        try
        {
            var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
            using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);

            // 1. Before any reconciliation: 2 unreconciled COD orders, null LastReconciledAt
            var initialList = await adminClient.GetFromJsonAsync<List<CourierCashSummaryDto>>("/api/v1/admin/finance/couriers/cash", Json);
            var initial = Assert.Single(initialList!, r => r.CourierId == courierId);
            Assert.Equal(250m, initial.CashOnHand);
            Assert.Equal(2, initial.UnreconciledCashOrdersCount);
            Assert.Null(initial.LastReconciledAt);

            // 2. Reconcile oldest order's full 100 EGP -> 1 unreconciled order remaining, LastReconciledAt populated
            var rec1Res = await adminClient.PostAsJsonAsync(
                "/api/v1/admin/finance/couriers/reconcile",
                new ReconcileCourierCashDto(courierId, 100m, $"RCPT-1-{Guid.NewGuid():N}"[..16], "Partial handover 1"),
                Json);
            Assert.Equal(HttpStatusCode.NoContent, rec1Res.StatusCode);

            var afterRec1List = await adminClient.GetFromJsonAsync<List<CourierCashSummaryDto>>("/api/v1/admin/finance/couriers/cash", Json);
            var afterRec1 = Assert.Single(afterRec1List!, r => r.CourierId == courierId);
            Assert.Equal(150m, afterRec1.CashOnHand);
            Assert.Equal(1, afterRec1.UnreconciledCashOrdersCount);
            Assert.NotNull(afterRec1.LastReconciledAt);
            var firstReconciledAt = afterRec1.LastReconciledAt!.Value;

            // 3. Partial handover of 50 EGP (100 EGP still unpaid on Order 2) -> still 1 unreconciled order, timestamp advances
            await Task.Delay(25);
            var rec2Res = await adminClient.PostAsJsonAsync(
                "/api/v1/admin/finance/couriers/reconcile",
                new ReconcileCourierCashDto(courierId, 50m, $"RCPT-2-{Guid.NewGuid():N}"[..16], "Partial handover 2"),
                Json);
            Assert.Equal(HttpStatusCode.NoContent, rec2Res.StatusCode);

            var afterRec2List = await adminClient.GetFromJsonAsync<List<CourierCashSummaryDto>>("/api/v1/admin/finance/couriers/cash", Json);
            var afterRec2 = Assert.Single(afterRec2List!, r => r.CourierId == courierId);
            Assert.Equal(100m, afterRec2.CashOnHand);
            Assert.Equal(1, afterRec2.UnreconciledCashOrdersCount);
            Assert.NotNull(afterRec2.LastReconciledAt);
            Assert.True(afterRec2.LastReconciledAt!.Value >= firstReconciledAt);
            var secondReconciledAt = afterRec2.LastReconciledAt!.Value;

            // 4. Collect 3rd COD order (80 EGP -> 180 EGP CashOnHand) -> 2 unreconciled orders, LastReconciledAt preserved
            await using (var addOrderScope = factory.Services.CreateAsyncScope())
            {
                var db = addOrderScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
                var trackedCourier = await db.CourierProfiles.FirstAsync(c => c.Id == courierId);
                trackedCourier.AddCashOnHand(80m);
                db.LedgerEntries.Add(LedgerEntry.Create(
                    referenceType: "Order",
                    referenceId: order3Id.ToString("D"),
                    entryCode: "courier_cod_collected",
                    accountType: LedgerAccountType.Courier,
                    accountId: courierId,
                    kind: LedgerEntryKind.CashCollected,
                    direction: LedgerDirection.Debit,
                    amount: 80m,
                    description: "COD Order 3",
                    createdAt: DateTimeOffset.UtcNow,
                    orderId: order3Id));
                await db.SaveChangesAsync();
            }

            var afterOrder3List = await adminClient.GetFromJsonAsync<List<CourierCashSummaryDto>>("/api/v1/admin/finance/couriers/cash", Json);
            var afterOrder3 = Assert.Single(afterOrder3List!, r => r.CourierId == courierId);
            Assert.Equal(180m, afterOrder3.CashOnHand);
            Assert.Equal(2, afterOrder3.UnreconciledCashOrdersCount);
            Assert.Equal(secondReconciledAt, afterOrder3.LastReconciledAt);

            // 5. Full handover of remaining 180 EGP -> 0 unreconciled orders in repository stats & LastReconciledAt updated
            await Task.Delay(25);
            var recFinalRes = await adminClient.PostAsJsonAsync(
                "/api/v1/admin/finance/couriers/reconcile",
                new ReconcileCourierCashDto(courierId, 180m, $"RCPT-3-{Guid.NewGuid():N}"[..16], "Final settlement"),
                Json);
            Assert.Equal(HttpStatusCode.NoContent, recFinalRes.StatusCode);

            await using (var finalVerifyScope = factory.Services.CreateAsyncScope())
            {
                var ledgerRepo = finalVerifyScope.ServiceProvider.GetRequiredService<ILedgerRepository>();
                var finalStats = await ledgerRepo.GetCourierCashReconciliationStatsAsync([courierId]);
                Assert.True(finalStats.TryGetValue(courierId, out var courierStats));
                Assert.Equal(0, courierStats!.UnreconciledCashOrdersCount);
                Assert.NotNull(courierStats.LastReconciledAt);
                Assert.True(courierStats.LastReconciledAt!.Value >= secondReconciledAt);
            }
        }
        finally
        {
            await using var cleanupScope = factory.Services.CreateAsyncScope();
            var db = cleanupScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            if (courierId != Guid.Empty)
            {
                await db.LedgerEntries
                    .IgnoreQueryFilters()
                    .Where(e => e.AccountType == LedgerAccountType.Courier && e.AccountId == courierId)
                    .ExecuteDeleteAsync();

                var receiptPrefix = $"{courierId:N}:";
                await db.LedgerEntries
                    .IgnoreQueryFilters()
                    .Where(e => e.ReferenceType == "CashReconciliation" && e.ReferenceId.StartsWith(receiptPrefix))
                    .ExecuteDeleteAsync();

                await db.CourierProfiles.IgnoreQueryFilters().Where(c => c.Id == courierId).ExecuteDeleteAsync();
            }

            if (courierUserId != Guid.Empty)
            {
                await db.Users.IgnoreQueryFilters().Where(u => u.Id == courierUserId).ExecuteDeleteAsync();
            }
        }
    }
}
