using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Nawly.Domain.Events;
using Nawly.Domain.Models.Identity;
using Nawly.Domain.Models.Ordering;
using Nawly.Persistence.Contexts;
using Nawly.Shared.DTOs.Address;
using Nawly.Shared.DTOs.Admin;
using Nawly.Shared.DTOs.Auth.Login;
using Nawly.Shared.DTOs.Cart;
using Nawly.Shared.DTOs.Catalog;
using Nawly.Shared.DTOs.Geography;
using Nawly.Shared.DTOs.Order;
using Nawly.Shared.DTOs.Promotion;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.EnumHelper.DeliveryEnums;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;
using Nawly.Shared.EnumHelper.PromotionEnums;
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Tests.Integration;

public sealed class OrderAndCouponConcurrencyIntegrationTests(NawlyApiFactory factory)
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
            new LoginRequestDto(identifier, password, "ConcurrencyIntegrationTests"),
            Json);

        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var dto = await res.Content.ReadFromJsonAsync<LoginResponseDto>(Json);
        Assert.NotNull(dto?.Tokens?.AccessToken);
        return dto!;
    }

    private async Task<string> EnsureCustomerAndLoginAsync(string e164Phone, string password)
    {
        using (var scope = factory.Services.CreateScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var existing = await userManager.Users.FirstOrDefaultAsync(u => u.PhoneNumber == e164Phone);
            if (existing is null)
            {
                var user = new AppUser
                {
                    FullName = $"Concurrency Customer {e164Phone[^4..]}",
                    PhoneNumber = e164Phone,
                    PhoneNumberConfirmed = true,
                    UserName = e164Phone,
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                var created = await userManager.CreateAsync(user, password);
                Assert.True(created.Succeeded);
                await userManager.AddToRoleAsync(user, RoleNames.Customer);

                db.CustomerProfiles.Add(new CustomerProfile
                {
                    UserId = user.Id,
                    CreatedAt = DateTimeOffset.UtcNow
                });
                await db.SaveChangesAsync();
            }
        }

        var login = await LoginAsync(e164Phone, password);
        return login.Tokens!.AccessToken;
    }

    [Fact]
    public async Task ConcurrentPlaceOrder_SameIdempotencyKeyRace_CreatesSingleOrderAndNeverLeaksStock()
    {
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        await storeClient.PostAsync("/api/v1/store-portal/resume", null);

        var menu = await storeClient.GetFromJsonAsync<StoreMenuDto>("/api/v1/store-portal/menu", Json);
        var categoryId = menu!.Categories[0].Id;

        var createProdRes = await storeClient.PostAsJsonAsync(
            "/api/v1/store-portal/menu/products",
            new UpsertProductDto(categoryId, "Idem Race Dish", "طبق اختبار التكرار", "Test", "اختبار", null, 60m, null, true, 6, "SKU-IDEM-RACE", null, 15, 1),
            Json);
        Assert.Equal(HttpStatusCode.Created, createProdRes.StatusCode);
        var product = (await createProdRes.Content.ReadFromJsonAsync<ProductDto>(Json))!;

        var custToken = await EnsureCustomerAndLoginAsync("+201088880001", "ConcPass@2026!");
        using var customerClient = CreateAuthenticatedClient(custToken);

        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 2, null, [], true), Json)).StatusCode);

        var sharedIdempotencyKey = Guid.NewGuid();

        HttpRequestMessage BuildDuplicateRequest()
        {
            var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
            {
                Content = JsonContent.Create(
                    new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, null, null, false, sharedIdempotencyKey),
                    options: Json)
            };
            req.Headers.Add("Idempotency-Key", sharedIdempotencyKey.ToString());
            return req;
        }

        var responses = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => customerClient.SendAsync(BuildDuplicateRequest())));

        Assert.DoesNotContain(responses, r => (int)r.StatusCode >= 500);
        Assert.All(responses, r => Assert.Equal(HttpStatusCode.Created, r.StatusCode));

        var orderDtos = await Task.WhenAll(responses.Select(r => r.Content.ReadFromJsonAsync<OrderDetailsDto>(Json)));
        var distinctOrderIds = orderDtos.Select(o => o!.Id).Distinct().ToList();
        Assert.Single(distinctOrderIds);

        // Stock started at 6, order quantity was 2 -> must be 4 (zero stock leaked by the 5 duplicate concurrent requests)
        var afterProd = await storeClient.GetFromJsonAsync<ProductDto>($"/api/v1/store-portal/menu/products/{product.Id}", Json);
        Assert.Equal(4, afterProd!.StockQuantity);
    }

    [Fact]
    public async Task ConcurrentCancellationAndStoreRejection_RestoresStockAndCouponExactlyOnce_Returning409ToLosers()
    {
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);

        await storeClient.PostAsync("/api/v1/store-portal/resume", null);
        var storeDetails = await storeClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/store-portal/settings", Json);
        var menu = await storeClient.GetFromJsonAsync<StoreMenuDto>("/api/v1/store-portal/menu", Json);
        var categoryId = menu!.Categories[0].Id;

        var createProdRes = await storeClient.PostAsJsonAsync(
            "/api/v1/store-portal/menu/products",
            new UpsertProductDto(categoryId, "Cancel Race Dish", "طبق إلغاء متزامن", "Test", "اختبار", null, 50m, null, true, 10, "SKU-CANCEL-RACE", null, 15, 1),
            Json);
        Assert.Equal(HttpStatusCode.Created, createProdRes.StatusCode);
        var product = (await createProdRes.Content.ReadFromJsonAsync<ProductDto>(Json))!;

        var couponCode = $"CNCL_{Guid.NewGuid():N}"[..12].ToUpperInvariant();
        var couponRes = await adminClient.PostAsJsonAsync(
            "/api/v1/admin/coupons",
            new UpsertCouponDto(
                couponCode,
                CouponType.Fixed,
                15m,
                null,
                50m,
                DateTimeOffset.UtcNow.AddHours(-1),
                DateTimeOffset.UtcNow.AddDays(5),
                1,
                1,
                storeDetails!.Id,
                CouponFundingSource.Platform,
                true),
            Json);
        Assert.Equal(HttpStatusCode.Created, couponRes.StatusCode);
        var couponDto = (await couponRes.Content.ReadFromJsonAsync<CouponDto>(Json))!;

        var custToken = await EnsureCustomerAndLoginAsync("+201088880002", "ConcPass@2026!");
        using var customerClient = CreateAuthenticatedClient(custToken);

        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 3, null, [], true), Json)).StatusCode);

        var placeReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, couponCode, null, false), options: Json)
        };
        placeReq.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
        var placeRes = await customerClient.SendAsync(placeReq);
        Assert.Equal(HttpStatusCode.Created, placeRes.StatusCode);
        var order = (await placeRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

        var afterPlaceProd = await storeClient.GetFromJsonAsync<ProductDto>($"/api/v1/store-portal/menu/products/{product.Id}", Json);
        Assert.Equal(7, afterPlaceProd!.StockQuantity);

        // Fire 4 concurrent customer cancellations + 2 concurrent store rejections against the same Placed order
        var cancelTasks = Enumerable.Range(0, 4).Select(_ =>
            customerClient.PostAsJsonAsync(
                $"/api/v1/orders/{order.Id}/cancel",
                new CancelOrderDto(CancelReasonCode.CustomerChangedMind, "Concurrent cancel race"),
                Json));

        var rejectTasks = Enumerable.Range(0, 2).Select(_ =>
            storeClient.PostAsJsonAsync(
                $"/api/v1/store-portal/orders/{order.Id}/reject",
                new RejectOrderDto(CancelReasonCode.ItemsUnavailable, "Concurrent reject race"),
                Json));

        var raceResponses = await Task.WhenAll(cancelTasks.Concat(rejectTasks));

        Assert.DoesNotContain(raceResponses, r => (int)r.StatusCode >= 500);
        Assert.Equal(1, raceResponses.Count(r => r.StatusCode == HttpStatusCode.OK));
        Assert.Equal(5, raceResponses.Count(r => r.StatusCode == HttpStatusCode.Conflict));

        // Stock must be restored from 7 back to 10 (never > 10), and Coupon.UsedCount must be back to 0!
        var afterCancelProd = await storeClient.GetFromJsonAsync<ProductDto>($"/api/v1/store-portal/menu/products/{product.Id}", Json);
        Assert.Equal(10, afterCancelProd!.StockQuantity);

        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
        var couponEntity = await db.Coupons.AsNoTracking().FirstAsync(c => c.Id == couponDto.Id);
        var activeRedemptions = await db.CouponRedemptions.CountAsync(r => r.CouponId == couponDto.Id);
        Assert.Equal(0, couponEntity.UsedCount);
        Assert.Equal(0, activeRedemptions);
    }

    [Fact]
    public async Task ConcurrentCouponRedemption_EnforcesGlobalMaxUsesAtomically_AndRollsBackStockOnRejectedCheckouts()
    {
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);

        await storeClient.PostAsync("/api/v1/store-portal/resume", null);
        var storeDetails = await storeClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/store-portal/settings", Json);
        var menu = await storeClient.GetFromJsonAsync<StoreMenuDto>("/api/v1/store-portal/menu", Json);
        var categoryId = menu!.Categories[0].Id;

        // Initial stock = 20; 6 concurrent customers try to redeem a UsageLimitTotal = 2 coupon (1 unit each)
        var createProdRes = await storeClient.PostAsJsonAsync(
            "/api/v1/store-portal/menu/products",
            new UpsertProductDto(categoryId, "Coupon Race Meal", "وجبة كوبون متزامن", "Test", "اختبار", null, 70m, null, true, 20, "SKU-CPN-RACE", null, 15, 1),
            Json);
        Assert.Equal(HttpStatusCode.Created, createProdRes.StatusCode);
        var product = (await createProdRes.Content.ReadFromJsonAsync<ProductDto>(Json))!;

        var couponCode = $"CAP2_{Guid.NewGuid():N}"[..12].ToUpperInvariant();
        var couponRes = await adminClient.PostAsJsonAsync(
            "/api/v1/admin/coupons",
            new UpsertCouponDto(
                couponCode,
                CouponType.Fixed,
                20m,
                null,
                50m,
                DateTimeOffset.UtcNow.AddHours(-1),
                DateTimeOffset.UtcNow.AddDays(5),
                UsageLimitTotal: 2,
                UsageLimitPerUser: 1,
                storeDetails!.Id,
                CouponFundingSource.Platform,
                true),
            Json);
        Assert.Equal(HttpStatusCode.Created, couponRes.StatusCode);
        var couponDto = (await couponRes.Content.ReadFromJsonAsync<CouponDto>(Json))!;

        var clients = new List<HttpClient>();
        try
        {
            for (var i = 0; i < 6; i++)
            {
                var token = await EnsureCustomerAndLoginAsync($"+20108888001{i}", "ConcPass@2026!");
                var client = CreateAuthenticatedClient(token);
                clients.Add(client);

                var addCartRes = await client.PostAsJsonAsync(
                    "/api/v1/cart/items",
                    new UpsertCartItemDto(product.Id, 1, null, [], true),
                    Json);
                Assert.Equal(HttpStatusCode.OK, addCartRes.StatusCode);
            }

            HttpRequestMessage BuildCouponCheckout()
            {
                var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
                {
                    Content = JsonContent.Create(
                        new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, couponCode, null, false),
                        options: Json)
                };
                req.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
                return req;
            }

            var responses = await Task.WhenAll(clients.Select(c => c.SendAsync(BuildCouponCheckout())));

            Assert.DoesNotContain(responses, r => (int)r.StatusCode >= 500);
            Assert.Equal(2, responses.Count(r => r.StatusCode == HttpStatusCode.Created));
            Assert.Equal(4, responses.Count(r => r.StatusCode == HttpStatusCode.UnprocessableEntity));

            // Critical verification:
            // 1. Coupon UsedCount == 2 and active redemptions == 2 (zero over-redemption).
            // 2. StockQuantity == 18 (20 - 2), proving the 4 rejected coupon checkouts rolled back their stock decrements!
            var afterRaceProd = await storeClient.GetFromJsonAsync<ProductDto>($"/api/v1/store-portal/menu/products/{product.Id}", Json);
            Assert.Equal(18, afterRaceProd!.StockQuantity);

            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var couponEntity = await db.Coupons.AsNoTracking().FirstAsync(c => c.Id == couponDto.Id);
            var activeRedemptions = await db.CouponRedemptions.CountAsync(r => r.CouponId == couponDto.Id);
            Assert.Equal(2, couponEntity.UsedCount);
            Assert.Equal(2, activeRedemptions);
        }
        finally
        {
            foreach (var c in clients)
                c.Dispose();
        }
    }

    [Fact]
    public async Task CancelAndRejectFlows_DoubleSaveChanges_RestoresStockCancelsDelivery_And_PersistsExactSingleOutboxMessages()
    {
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        var custToken = await EnsureCustomerAndLoginAsync("+201088880099", "OutboxPass@2026!");

        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);
        using var customerClient = CreateAuthenticatedClient(custToken);

        await storeClient.PostAsync("/api/v1/store-portal/resume", null);
        var menu = await storeClient.GetFromJsonAsync<StoreMenuDto>("/api/v1/store-portal/menu", Json);
        var categoryId = menu!.Categories[0].Id;

        var createProdRes = await storeClient.PostAsJsonAsync(
            "/api/v1/store-portal/menu/products",
            new UpsertProductDto(categoryId, "Outbox Cancel Dish", "طبق اختبار الصندوق", "Test", "اختبار", null, 45m, null, true, 3, "SKU-OUTBOX-CNCL", null, 15, 1),
            Json);
        Assert.Equal(HttpStatusCode.Created, createProdRes.StatusCode);
        var product = (await createProdRes.Content.ReadFromJsonAsync<ProductDto>(Json))!;

        // 1. CancelByCustomerAsync: decrements stock 3 -> 1, double-SaveChanges cancels -> stock 3, single OutboxMessage per event
        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 2, null, [], true), Json)).StatusCode);

        var placeCancelReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, null, null, false), options: Json)
        };
        placeCancelReq.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
        var placedForCancelRes = await customerClient.SendAsync(placeCancelReq);
        Assert.Equal(HttpStatusCode.Created, placedForCancelRes.StatusCode);
        var order1 = (await placedForCancelRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

        var cancelRes = await customerClient.PostAsJsonAsync(
            $"/api/v1/orders/{order1.Id}/cancel",
            new CancelOrderDto(CancelReasonCode.CustomerChangedMind, "Customer double-save test"),
            Json);
        Assert.Equal(HttpStatusCode.OK, cancelRes.StatusCode);
        var cancelledDto = (await cancelRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;
        Assert.Equal(OrderStatus.Cancelled, cancelledDto.Status);

        var prodAfterCancel = await storeClient.GetFromJsonAsync<ProductDto>($"/api/v1/store-portal/menu/products/{product.Id}", Json);
        Assert.Equal(3, prodAfterCancel!.StockQuantity);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var allOutbox1 = await db.OutboxMessages.AsNoTracking().IgnoreQueryFilters().ToListAsync();
            var order1Outbox = allOutbox1
                .Where(m => m.PayloadJson.Contains(order1.Id.ToString(), StringComparison.OrdinalIgnoreCase))
                .ToList();

            var placed = Assert.Single(order1Outbox, m => m.Type == "OrderPlacedEvent");
            var cancelled = Assert.Single(order1Outbox, m => m.Type == "OrderCancelledEvent");
            Assert.NotNull(placed.ProcessedAt);
            Assert.NotNull(cancelled.ProcessedAt);
        }

        // 2. RejectOrderAsync: decrements stock 3 -> 1, double-SaveChanges rejects -> stock 3, single OutboxMessage per event
        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 2, null, [], true), Json)).StatusCode);

        var placeRejectReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, null, null, false), options: Json)
        };
        placeRejectReq.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
        var placedForRejectRes = await customerClient.SendAsync(placeRejectReq);
        Assert.Equal(HttpStatusCode.Created, placedForRejectRes.StatusCode);
        var order2 = (await placedForRejectRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

        var rejectRes = await storeClient.PostAsJsonAsync(
            $"/api/v1/store-portal/orders/{order2.Id}/reject",
            new RejectOrderDto(CancelReasonCode.ItemsUnavailable, "Store double-save test"),
            Json);
        Assert.Equal(HttpStatusCode.OK, rejectRes.StatusCode);
        var rejectedDto = (await rejectRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;
        Assert.Equal(OrderStatus.Rejected, rejectedDto.Status);

        var prodAfterReject = await storeClient.GetFromJsonAsync<ProductDto>($"/api/v1/store-portal/menu/products/{product.Id}", Json);
        Assert.Equal(3, prodAfterReject!.StockQuantity);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var allOutbox2 = await db.OutboxMessages.AsNoTracking().IgnoreQueryFilters().ToListAsync();
            var order2Outbox = allOutbox2
                .Where(m => m.PayloadJson.Contains(order2.Id.ToString(), StringComparison.OrdinalIgnoreCase))
                .ToList();

            var placed = Assert.Single(order2Outbox, m => m.Type == "OrderPlacedEvent");
            var rejected = Assert.Single(order2Outbox, m => m.Type == "OrderRejectedEvent");
            Assert.NotNull(placed.ProcessedAt);
            Assert.NotNull(rejected.ProcessedAt);
        }

        // 3. Cancellation with active Delivery + stock restoration + DeliveryStatusChangedEvent outbox verification
        var areas = await customerClient.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var addrRes = await customerClient.PostAsJsonAsync(
            "/api/v1/addresses",
            new CreateAddressDto("OutboxTestHome", areas![0].Id, "Outbox St", null, null, null, 30.2286, 31.2816, "01088880099", null, true),
            Json);
        var address = (await addrRes.Content.ReadFromJsonAsync<AddressDto>(Json))!;

        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 2, null, [], true), Json)).StatusCode);

        var placeDeliveryReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(new PlaceOrderRequestDto(address.Id, FulfilmentType.Delivery, PaymentMethod.Cash, null, null, false), options: Json)
        };
        placeDeliveryReq.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
        var placeDeliveryRes = await customerClient.SendAsync(placeDeliveryReq);
        Assert.Equal(HttpStatusCode.Created, placeDeliveryRes.StatusCode);
        var order3 = (await placeDeliveryRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsJsonAsync($"/api/v1/store-portal/orders/{order3.Id}/accept", new AcceptOrderDto(10), Json)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsync($"/api/v1/store-portal/orders/{order3.Id}/ready", null)).StatusCode);

        var adminCancelRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/orders/{order3.Id}/status",
            new AdminChangeOrderStatusDto(OrderStatus.Cancelled, CancelReasonCode.AdminIntervention, "Cancel with active delivery"),
            Json);
        Assert.Equal(HttpStatusCode.OK, adminCancelRes.StatusCode);

        var prodAfterAdminCancel = await storeClient.GetFromJsonAsync<ProductDto>($"/api/v1/store-portal/menu/products/{product.Id}", Json);
        Assert.Equal(3, prodAfterAdminCancel!.StockQuantity);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var delivery = await db.Deliveries.AsNoTracking().FirstAsync(d => d.OrderId == order3.Id);
            Assert.Equal(DeliveryStatus.Cancelled, delivery.Status);

            var allOutbox3 = await db.OutboxMessages.AsNoTracking().IgnoreQueryFilters().ToListAsync();
            var order3Outbox = allOutbox3
                .Where(m => m.PayloadJson.Contains(order3.Id.ToString(), StringComparison.OrdinalIgnoreCase))
                .ToList();

            var cancelledEvt = Assert.Single(order3Outbox, m => m.Type == "OrderCancelledEvent");
            var deliveryCancelledEvt = Assert.Single(order3Outbox, m =>
                m.Type == "DeliveryStatusChangedEvent" &&
                JsonSerializer.Deserialize<DeliveryStatusChangedEvent>(m.PayloadJson)?.ToStatus == DeliveryStatus.Cancelled);
            Assert.NotNull(cancelledEvt.ProcessedAt);
            Assert.NotNull(deliveryCancelledEvt.ProcessedAt);
        }

        // 4. OutboxDomainEventsInterceptor rollback & ChangeTracker.Clear() resilience directly on NawlyDbContext
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var customer = await db.CustomerProfiles.AsNoTracking().FirstAsync();
            var store = await db.Stores.AsNoTracking().FirstAsync();

            // 4a. Transaction rolls back -> re-saving the same aggregate instance MUST still persist its OutboxMessage
            var rolledBackOrder = Order.CreateNew(
                $"NAW-TEST-RB-{Guid.NewGuid():N}"[..20],
                customer.Id,
                store.Id,
                PaymentMethod.Cash,
                FulfilmentType.Pickup,
                Guid.NewGuid(),
                DateTimeOffset.UtcNow,
                customer.UserId);
            var rbEventId = Assert.Single(rolledBackOrder.DomainEvents).EventId;

            var strategy = db.Database.CreateExecutionStrategy();

            await strategy.ExecuteAsync(async () =>
            {
                await using var tx1 = await db.Database.BeginTransactionAsync();
                db.Orders.Add(rolledBackOrder);
                await db.SaveChangesAsync();
                await tx1.RollbackAsync();
                db.ChangeTracker.Clear();
            });

            db.Orders.Add(rolledBackOrder);
            await db.SaveChangesAsync();
            Assert.Equal(1, await db.OutboxMessages.CountAsync(m => m.Id == rbEventId));

            // 4b. Flush -> ChangeTracker.Clear() -> re-attach same entity with uncleared DomainEvents -> SaveChangesAsync again:
            //     must NOT throw 23505 or create duplicate OutboxMessage rows!
            db.ChangeTracker.Clear();
            var detachedReattachOrder = Order.CreateNew(
                $"NAW-TEST-CL-{Guid.NewGuid():N}"[..20],
                customer.Id,
                store.Id,
                PaymentMethod.Cash,
                FulfilmentType.Pickup,
                Guid.NewGuid(),
                DateTimeOffset.UtcNow,
                customer.UserId);
            var clEventId = Assert.Single(detachedReattachOrder.DomainEvents).EventId;

            await strategy.ExecuteAsync(async () =>
            {
                await using var tx2 = await db.Database.BeginTransactionAsync();
                db.Orders.Add(detachedReattachOrder);
                await db.SaveChangesAsync();
                db.ChangeTracker.Clear();

                db.Orders.Attach(detachedReattachOrder);
                detachedReattachOrder.CustomerNote = "second flush after ChangeTracker.Clear";
                db.Entry(detachedReattachOrder).Property(o => o.CustomerNote).IsModified = true;
                await db.SaveChangesAsync();

                await tx2.CommitAsync();
            });

            Assert.Equal(1, await db.OutboxMessages.CountAsync(m => m.Id == clEventId));
        }
    }

    [Fact]
    public async Task Checkout_DuplicateProductLines_OppositeCartOrderConcurrency_And_MissingIdempotencyKey_BehaveAtomically()
    {
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        await storeClient.PostAsync("/api/v1/store-portal/resume", null);

        var menu = await storeClient.GetFromJsonAsync<StoreMenuDto>("/api/v1/store-portal/menu", Json);
        var categoryId = menu!.Categories[0].Id;

        var dupProdRes = await storeClient.PostAsJsonAsync(
            "/api/v1/store-portal/menu/products",
            new UpsertProductDto(categoryId, "Duplicate Line Dish", "طبق مكرر", "Test", "اختبار", null, 35m, null, true, 2, "SKU-DUP-LINE", null, 15, 1),
            Json);
        Assert.Equal(HttpStatusCode.Created, dupProdRes.StatusCode);
        var dupProduct = (await dupProdRes.Content.ReadFromJsonAsync<ProductDto>(Json))!;

        var custToken = await EnsureCustomerAndLoginAsync("+201088880050", "ConcPass@2026!");
        using var customerClient = CreateAuthenticatedClient(custToken);

        // 1. Missing Idempotency-Key header & body key -> 400 BadRequest (order.idempotency_required)
        var missingKeyRes = await customerClient.PostAsJsonAsync(
            "/api/v1/orders",
            new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, null, null, false, IdempotencyKey: null),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, missingKeyRes.StatusCode);
        var missingKeyProblem = await missingKeyRes.Content.ReadFromJsonAsync<JsonElement>(Json);
        Assert.Equal("order.idempotency_required", missingKeyProblem.GetProperty("code").GetString());

        // 2. Duplicate-product cart lines exceeding stock (1 + 2 = 3 > 2) -> 422 insufficient_stock, StockQuantity remains 2
        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(dupProduct.Id, 1, "Line A", [], true), Json)).StatusCode);
        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(dupProduct.Id, 2, "Line B", [], false), Json)).StatusCode);

        var exceedReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, null, null, false), options: Json)
        };
        exceedReq.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
        var exceedRes = await customerClient.SendAsync(exceedReq);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, exceedRes.StatusCode);
        var exceedProblem = await exceedRes.Content.ReadFromJsonAsync<JsonElement>(Json);
        Assert.Equal("order.insufficient_stock", exceedProblem.GetProperty("code").GetString());

        var afterExceed = await storeClient.GetFromJsonAsync<ProductDto>($"/api/v1/store-portal/menu/products/{dupProduct.Id}", Json);
        Assert.Equal(2, afterExceed!.StockQuantity);

        // 3. Duplicate-product cart lines exhausting stock (1 + 1 = 2 == 2) -> 201 Created, stock=0 & IsAvailable=false, cancel -> stock=2 & IsAvailable=true
        Assert.Equal(HttpStatusCode.NoContent, (await customerClient.DeleteAsync("/api/v1/cart")).StatusCode);
        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(dupProduct.Id, 1, "No onions", [], true), Json)).StatusCode);
        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(dupProduct.Id, 1, "Extra spicy", [], false), Json)).StatusCode);

        var exactReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, null, null, false), options: Json)
        };
        exactReq.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
        var exactRes = await customerClient.SendAsync(exactReq);
        Assert.Equal(HttpStatusCode.Created, exactRes.StatusCode);
        var placedExact = (await exactRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;
        Assert.Equal(2, placedExact.Items.Count);

        var afterSoldOut = await storeClient.GetFromJsonAsync<ProductDto>($"/api/v1/store-portal/menu/products/{dupProduct.Id}", Json);
        Assert.Equal(0, afterSoldOut!.StockQuantity);
        Assert.False(afterSoldOut.IsAvailable);

        var cancelDupRes = await customerClient.PostAsJsonAsync(
            $"/api/v1/orders/{placedExact.Id}/cancel",
            new CancelOrderDto(CancelReasonCode.CustomerChangedMind, "Restore aggregated duplicate lines"),
            Json);
        Assert.Equal(HttpStatusCode.OK, cancelDupRes.StatusCode);

        var afterRestore = await storeClient.GetFromJsonAsync<ProductDto>($"/api/v1/store-portal/menu/products/{dupProduct.Id}", Json);
        Assert.Equal(2, afterRestore!.StockQuantity);
        Assert.True(afterRestore.IsAvailable);

        // 4. Opposite-order concurrent checkouts ([ProdA, ProdB] vs [ProdB, ProdA]) must never deadlock (40P01)
        var prodARes = await storeClient.PostAsJsonAsync(
            "/api/v1/store-portal/menu/products",
            new UpsertProductDto(categoryId, "Lock Order A", "منتج أ", "Test", "اختبار", null, 25m, null, true, 10, "SKU-LOCK-A", null, 15, 1),
            Json);
        var prodBRes = await storeClient.PostAsJsonAsync(
            "/api/v1/store-portal/menu/products",
            new UpsertProductDto(categoryId, "Lock Order B", "منتج ب", "Test", "اختبار", null, 30m, null, true, 10, "SKU-LOCK-B", null, 15, 1),
            Json);
        var prodA = (await prodARes.Content.ReadFromJsonAsync<ProductDto>(Json))!;
        var prodB = (await prodBRes.Content.ReadFromJsonAsync<ProductDto>(Json))!;

        var concurrentClients = new List<HttpClient>(4);
        try
        {
            for (var idx = 0; idx < 4; idx++)
            {
                var token = await EnsureCustomerAndLoginAsync($"+20108888005{idx + 1}", "ConcPass@2026!");
                var client = CreateAuthenticatedClient(token);
                concurrentClients.Add(client);

                var firstId = idx % 2 == 0 ? prodA.Id : prodB.Id;
                var secondId = idx % 2 == 0 ? prodB.Id : prodA.Id;

                Assert.Equal(
                    HttpStatusCode.OK,
                    (await client.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(firstId, 1, null, [], true), Json)).StatusCode);
                Assert.Equal(
                    HttpStatusCode.OK,
                    (await client.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(secondId, 1, null, [], false), Json)).StatusCode);
            }

            var checkoutResponses = await Task.WhenAll(concurrentClients.Select(client =>
            {
                var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
                {
                    Content = JsonContent.Create(new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, null, null, false), options: Json)
                };
                req.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
                return client.SendAsync(req);
            }));

            Assert.DoesNotContain(checkoutResponses, r => (int)r.StatusCode >= 500);
            Assert.All(checkoutResponses, r => Assert.Equal(HttpStatusCode.Created, r.StatusCode));

            var finalA = await storeClient.GetFromJsonAsync<ProductDto>($"/api/v1/store-portal/menu/products/{prodA.Id}", Json);
            var finalB = await storeClient.GetFromJsonAsync<ProductDto>($"/api/v1/store-portal/menu/products/{prodB.Id}", Json);
            Assert.Equal(6, finalA!.StockQuantity);
            Assert.Equal(6, finalB!.StockQuantity);
        }
        finally
        {
            foreach (var client in concurrentClients)
                client.Dispose();
        }
    }
}
