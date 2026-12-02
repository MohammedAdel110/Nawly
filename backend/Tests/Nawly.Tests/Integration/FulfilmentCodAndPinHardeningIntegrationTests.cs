using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Nawly.Domain.Events;
using Nawly.Domain.Models.Identity;
using Nawly.Domain.Models.Platform;
using Nawly.Persistence.Contexts;
using Nawly.Shared.Common.Configuration;
using Nawly.Shared.Common.Pagination;
using Nawly.Shared.DTOs.Address;
using Nawly.Shared.DTOs.Admin;
using Nawly.Shared.DTOs.Auth.Login;
using Nawly.Shared.DTOs.Cart;
using Nawly.Shared.DTOs.Catalog;
using Nawly.Shared.DTOs.Courier;
using Nawly.Shared.DTOs.Delivery;
using Nawly.Shared.DTOs.Geography;
using Nawly.Shared.DTOs.Order;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.EnumHelper.DeliveryEnums;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;
using Nawly.Shared.EnumHelper.StoreEnums;
using Nawly.Shared.EnumHelper.UserEnums;
using Nawly.Web.Workers;

namespace Nawly.Tests.Integration;

public sealed class FulfilmentCodAndPinHardeningIntegrationTests(NawlyApiFactory factory)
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
            new LoginRequestDto(identifier, password, "FulfilmentHardeningTests"),
            Json);

        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var dto = await res.Content.ReadFromJsonAsync<LoginResponseDto>(Json);
        Assert.NotNull(dto?.Tokens?.AccessToken);
        return dto!;
    }

    private async Task<(Guid UserId, Guid CourierId, string AccessToken)> EnsureApprovedCourierAsync(
        string e164Phone,
        string password,
        int maxConcurrentDeliveries = 1,
        decimal initialCashOnHand = 0m)
    {
        Guid userId;
        Guid courierId;

        using (var scope = factory.Services.CreateScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();

            var existing = await userManager.Users.FirstOrDefaultAsync(u => u.PhoneNumber == e164Phone);
            if (existing is null)
            {
                existing = new AppUser
                {
                    FullName = $"Courier {e164Phone[^4..]}",
                    PhoneNumber = e164Phone,
                    PhoneNumberConfirmed = true,
                    UserName = e164Phone,
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                var created = await userManager.CreateAsync(existing, password);
                Assert.True(created.Succeeded);
                await userManager.AddToRoleAsync(existing, RoleNames.Courier);
            }

            userId = existing.Id;
            var profile = await db.CourierProfiles.FirstOrDefaultAsync(c => c.UserId == userId);
            if (profile is null)
            {
                profile = new CourierProfile
                {
                    UserId = userId,
                    Status = CourierStatus.Approved,
                    VehicleType = VehicleType.Motorcycle,
                    NationalIdImageRef = "courier-kyc/test.png",
                    IsOnline = true,
                    LastLat = 30.2226,
                    LastLng = 31.3056,
                    LastLocationAt = DateTimeOffset.UtcNow,
                    MaxConcurrentDeliveries = maxConcurrentDeliveries,
                    CashOnHand = initialCashOnHand,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                db.CourierProfiles.Add(profile);
            }
            else
            {
                profile.Status = CourierStatus.Approved;
                profile.IsOnline = true;
                profile.MaxConcurrentDeliveries = maxConcurrentDeliveries;
                profile.CashOnHand = initialCashOnHand;
                profile.LastLocationAt = DateTimeOffset.UtcNow;
            }

            await db.SaveChangesAsync();
            courierId = profile.Id;
        }

        var login = await LoginAsync(e164Phone, password);
        return (userId, courierId, login.Tokens!.AccessToken);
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
                existing = new AppUser
                {
                    FullName = $"Customer {e164Phone[^4..]}",
                    PhoneNumber = e164Phone,
                    PhoneNumberConfirmed = true,
                    UserName = e164Phone,
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                var created = await userManager.CreateAsync(existing, password);
                Assert.True(created.Succeeded);
                await userManager.AddToRoleAsync(existing, RoleNames.Customer);

                db.CustomerProfiles.Add(new CustomerProfile
                {
                    UserId = existing.Id,
                    CreatedAt = DateTimeOffset.UtcNow
                });
                await db.SaveChangesAsync();
            }
        }

        var login = await LoginAsync(e164Phone, password);
        return login.Tokens!.AccessToken;
    }

    [Fact]
    public async Task OperationalOptions_UnifiedSingleSourceOfTruth_And_CourierLocationIgnoresClientTimestamp()
    {
        // 1. Verify unified IOptions<NawlyOperationalOptions> matches seeded SystemSettings (COD = 300, Timeout = 5, MaxCash = 2000)
        using (var scope = factory.Services.CreateScope())
        {
            var options = scope.ServiceProvider.GetRequiredService<IOptions<NawlyOperationalOptions>>().Value;
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();

            Assert.Equal(300m, options.NewAccountCodLimitEgp);
            Assert.Equal(5, options.StoreAcceptTimeoutMinutes);
            Assert.Equal(2000m, options.MaxCourierCashOnHandLimitEgp);

            var seededCod = await db.SystemSettings.AsNoTracking().FirstAsync(s => s.Key == "Checkout:NewAccountCodLimitEgp");
            var seededTimeout = await db.SystemSettings.AsNoTracking().FirstAsync(s => s.Key == "Order:StoreAcceptTimeoutMinutes");
            var seededMaxCash = await db.SystemSettings.AsNoTracking().FirstAsync(s => s.Key == "Courier:MaxCashOnHandLimitEgp");

            Assert.Equal("300", seededCod.Value);
            Assert.Equal("5", seededTimeout.Value);
            Assert.Equal("2000", seededMaxCash.Value);
        }

        // 2. Verify client-supplied RecordedAt (+7 days in the future) is ignored in favor of server UTC time
        var (_, courierId, courierToken) = await EnsureApprovedCourierAsync("+201077770001", "CourPass@2026!");
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            await db.CourierProfiles.Where(c => c.Id == courierId).ExecuteUpdateAsync(s => s.SetProperty(c => c.LastLocationAt, (DateTimeOffset?)null));
        }

        using var courierClient = CreateAuthenticatedClient(courierToken);

        var forgedFutureTimestamp = DateTimeOffset.UtcNow.AddDays(7);
        var beforeUtc = DateTimeOffset.UtcNow.AddSeconds(-5);

        var locRes = await courierClient.PostAsJsonAsync(
            "/api/v1/courier/location",
            new CourierLocationUpdateDto(30.2230, 31.3060, Heading: 90, Speed: 15, RecordedAt: forgedFutureTimestamp),
            Json);
        Assert.Equal(HttpStatusCode.NoContent, locRes.StatusCode);

        var afterUtc = DateTimeOffset.UtcNow.AddSeconds(5);

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var profile = await db.CourierProfiles.AsNoTracking().FirstAsync(c => c.Id == courierId);
            Assert.NotNull(profile.LastLocationAt);
            Assert.InRange(profile.LastLocationAt!.Value, beforeUtc, afterUtc);

            var latestHistory = await db.CourierLocationHistories
                .AsNoTracking()
                .Where(h => h.CourierId == courierId)
                .OrderByDescending(h => h.CreatedAt)
                .FirstAsync();
            Assert.InRange(latestHistory.RecordedAt, beforeUtc, afterUtc);
        }
    }

    [Fact]
    public async Task OutboxDeliveryCreation_PinOwnershipProtection_EncryptedPinStorage_And_CourierOfferLimits()
    {
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        var customerToken = await EnsureCustomerAndLoginAsync("+201077770010", "CustPass@2026!");
        var (_, assignedCourierId, assignedCourierToken) = await EnsureApprovedCourierAsync("+201077770011", "CourPass@2026!", maxConcurrentDeliveries: 1, initialCashOnHand: 0m);
        var (_, intruderCourierId, intruderCourierToken) = await EnsureApprovedCourierAsync("+201077770012", "CourPass@2026!", maxConcurrentDeliveries: 1, initialCashOnHand: 0m);

        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);
        using var customerClient = CreateAuthenticatedClient(customerToken);
        using var assignedCourierClient = CreateAuthenticatedClient(assignedCourierToken);
        using var intruderCourierClient = CreateAuthenticatedClient(intruderCourierToken);

        await storeClient.PostAsync("/api/v1/store-portal/resume", null);
        await assignedCourierClient.PostAsJsonAsync("/api/v1/courier/location", new CourierLocationUpdateDto(30.2226, 31.3056), Json);

        var areas = await customerClient.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var addrRes = await customerClient.PostAsJsonAsync(
            "/api/v1/addresses",
            new CreateAddressDto("Home", areas![0].Id, "Nawa Main St", null, null, null, 30.2231, 31.3060, "01077770010", null, true),
            Json);
        var address = (await addrRes.Content.ReadFromJsonAsync<AddressDto>(Json))!;

        var store = await customerClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/discovery/stores/el-aseel-nawa", Json);
        var menu = await customerClient.GetFromJsonAsync<StoreMenuDto>($"/api/v1/discovery/stores/{store!.Id}/menu", Json);
        var product = menu!.Categories.SelectMany(c => c.Products).First(p => p.IsAvailable && p.OptionGroups.All(g => !g.IsRequired));

        async Task<OrderDetailsDto> PlaceReadyOrderAsync()
        {
            await customerClient.DeleteAsync("/api/v1/cart");
            Assert.Equal(
                HttpStatusCode.OK,
                (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 2, null, [], true), Json)).StatusCode);

            var idem = Guid.NewGuid();
            var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
            {
                Content = JsonContent.Create(new PlaceOrderRequestDto(address.Id, FulfilmentType.Delivery, PaymentMethod.Cash, null, null, false, idem), options: Json)
            };
            req.Headers.Add("Idempotency-Key", idem.ToString());
            var res = await customerClient.SendAsync(req);
            Assert.Equal(HttpStatusCode.Created, res.StatusCode);
            var placed = (await res.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

            Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsJsonAsync($"/api/v1/store-portal/orders/{placed.Id}/accept", new AcceptOrderDto(10), Json)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsync($"/api/v1/store-portal/orders/{placed.Id}/ready", null)).StatusCode);
            return placed;
        }

        // 1. Place Order 1 & Order 2; verify ReadyForPickup created Delivery via Outbox event handler
        var order1 = await PlaceReadyOrderAsync();
        var order2 = await PlaceReadyOrderAsync();

        // Simulate crash recovery via OutboxProcessorWorker: enqueue an unprocessed OrderReadyForPickupEvent after deleting Order 2's delivery
        Guid order2DeliveryId;
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var existingDel2 = await db.Deliveries.AsNoTracking().FirstOrDefaultAsync(d => d.OrderId == order2.Id);
            Assert.NotNull(existingDel2);

            await db.DeliveryOffers.Where(o => o.DeliveryId == existingDel2!.Id).ExecuteDeleteAsync();
            await db.Deliveries.Where(d => d.Id == existingDel2!.Id).ExecuteDeleteAsync();

            var replayEvent = new OrderReadyForPickupEvent(order2.Id, order2.StoreId, order2.CustomerId, FulfilmentType.Delivery);
            db.OutboxMessages.Add(new OutboxMessage
            {
                Id = replayEvent.EventId,
                Type = nameof(OrderReadyForPickupEvent),
                PayloadJson = JsonSerializer.Serialize<object>(replayEvent),
                OccurredAt = DateTimeOffset.UtcNow.AddSeconds(-10),
                CreatedAt = DateTimeOffset.UtcNow.AddSeconds(-10)
            });
            await db.SaveChangesAsync();

            var worker = new OutboxProcessorWorker(
                scope.ServiceProvider.GetRequiredService<IServiceScopeFactory>(),
                NullLogger<OutboxProcessorWorker>.Instance);
            await worker.ProcessPendingOutboxMessagesAsync(CancellationToken.None, bypassGraceWindow: true);

            var recoveredDelivery = await db.Deliveries.AsNoTracking().FirstOrDefaultAsync(d => d.OrderId == order2.Id);
            Assert.NotNull(recoveredDelivery);
            order2DeliveryId = recoveredDelivery!.Id;
        }

        // Ensure assignedCourier has pending offers on both Order 1 and Order 2 so we can test atomic courier limits on AcceptOfferAsync!
        Guid offer1Id;
        Guid offer2Id;
        Guid delivery1Id;
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var del1 = await db.Deliveries.Include(d => d.Offers).FirstAsync(d => d.OrderId == order1.Id);
            var del2 = await db.Deliveries.Include(d => d.Offers).FirstAsync(d => d.Id == order2DeliveryId);
            delivery1Id = del1.Id;

            var existingOffer1 = del1.Offers.FirstOrDefault(o => o.CourierId == assignedCourierId && o.Response == DeliveryOfferResponse.Pending);
            if (existingOffer1 is null)
            {
                existingOffer1 = del1.CreateOffer(assignedCourierId, 1, DateTimeOffset.UtcNow, TimeSpan.FromMinutes(5));
            }
            else
            {
                existingOffer1.ExpiresAt = DateTimeOffset.UtcNow.AddMinutes(5);
            }
            offer1Id = existingOffer1.Id;

            var existingOffer2 = del2.Offers.FirstOrDefault(o => o.CourierId == assignedCourierId && o.Response == DeliveryOfferResponse.Pending);
            if (existingOffer2 is null)
            {
                existingOffer2 = del2.CreateOffer(assignedCourierId, 1, DateTimeOffset.UtcNow, TimeSpan.FromMinutes(5));
            }
            else
            {
                existingOffer2.ExpiresAt = DateTimeOffset.UtcNow.AddMinutes(5);
            }
            await db.SaveChangesAsync();
            offer2Id = existingOffer2.Id;
        }

        // 2a. Enforce COD cash-on-hand limit on AcceptOfferAsync: set CashOnHand = 1990 (limit = 2000), order1 Total >= 70 -> 409 Conflict!
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var c = await db.CourierProfiles.FirstAsync(x => x.Id == assignedCourierId);
            c.CashOnHand = 1990m;
            await db.SaveChangesAsync();
        }

        var codBlockedRes = await assignedCourierClient.PostAsync($"/api/v1/courier/offers/{offer1Id}/accept", null);
        Assert.Equal(HttpStatusCode.Conflict, codBlockedRes.StatusCode);

        // Reset CashOnHand = 0 -> Offer 1 acceptance now succeeds!
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var c = await db.CourierProfiles.FirstAsync(x => x.Id == assignedCourierId);
            c.CashOnHand = 0m;
            await db.SaveChangesAsync();
        }

        var accept1Res = await assignedCourierClient.PostAsync($"/api/v1/courier/offers/{offer1Id}/accept", null);
        Assert.Equal(HttpStatusCode.OK, accept1Res.StatusCode);

        // 2b. Enforce MaxConcurrentDeliveries = 1 on AcceptOfferAsync: Offer 2 acceptance fails with 409 Conflict!
        var concurrentBlockedRes = await assignedCourierClient.PostAsync($"/api/v1/courier/offers/{offer2Id}/accept", null);
        Assert.Equal(HttpStatusCode.Conflict, concurrentBlockedRes.StatusCode);

        // 3. Advance Delivery 1 to AtCustomer and verify encrypted PIN storage + courier ownership check before PinAttempts increment
        Assert.Equal(HttpStatusCode.OK, (await assignedCourierClient.PostAsync($"/api/v1/courier/deliveries/{delivery1Id}/arrived-store", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await assignedCourierClient.PostAsync($"/api/v1/courier/deliveries/{delivery1Id}/picked-up", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await assignedCourierClient.PostAsync($"/api/v1/courier/deliveries/{delivery1Id}/arrived-customer", null)).StatusCode);

        var customerOrderView = await customerClient.GetFromJsonAsync<OrderDetailsDto>($"/api/v1/orders/{order1.Id}", Json);
        var validPin = customerOrderView!.DeliveryConfirmationCode!;
        Assert.Equal(4, validPin.Length);

        // Verify PostgreSQL stores AEAD ciphertext ("ag1:...") and NEVER plaintext PIN
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var rawOrder = await db.Orders.AsNoTracking().FirstAsync(o => o.Id == order1.Id);
            Assert.NotNull(rawOrder.DeliveryPinCiphertext);
            Assert.StartsWith("ag1:", rawOrder.DeliveryPinCiphertext, StringComparison.Ordinal);
            Assert.DoesNotContain(validPin, rawOrder.DeliveryPinCiphertext, StringComparison.Ordinal);
        }

        // Intruder courier sends 5 wrong PIN guesses -> ALL 5 return 403 Forbidden AND PinAttempts stays 0!
        var wrongPin = validPin == "0000" ? "9999" : "0000";
        for (var i = 0; i < 5; i++)
        {
            var intruderRes = await intruderCourierClient.PostAsJsonAsync(
                $"/api/v1/courier/deliveries/{delivery1Id}/delivered",
                new ConfirmDeliveryCodeDto(wrongPin, order1.Total),
                Json);
            Assert.Equal(HttpStatusCode.Forbidden, intruderRes.StatusCode);
        }

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var checkDel = await db.Deliveries.AsNoTracking().FirstAsync(d => d.Id == delivery1Id);
            Assert.Equal(0, checkDel.PinAttempts);
            Assert.False(checkDel.IsPinLocked);
        }

        // Legitimate assigned courier delivers cleanly on first try, and ciphertext is wiped on terminal transition
        var legitDeliverRes = await assignedCourierClient.PostAsJsonAsync(
            $"/api/v1/courier/deliveries/{delivery1Id}/delivered",
            new ConfirmDeliveryCodeDto(validPin, order1.Total),
            Json);
        Assert.Equal(HttpStatusCode.OK, legitDeliverRes.StatusCode);

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var deliveredOrder = await db.Orders.AsNoTracking().FirstAsync(o => o.Id == order1.Id);
            Assert.Null(deliveredOrder.DeliveryPinCiphertext);
        }
    }

    [Fact]
    public async Task SelfDeliveryCompletion_RejectsBlankAndInvalidPin_AndSucceedsWithValidCustomerPin()
    {
        using var anon = factory.CreateClient();
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);

        var zones = await anon.GetFromJsonAsync<List<DeliveryZoneDto>>("/api/v1/discovery/zones", Json);
        var areas = await anon.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var cats = await anon.GetFromJsonAsync<List<StoreCategoryDto>>("/api/v1/discovery/categories", Json);

        var ownerPhone = "01177770099";
        var applyRes = await anon.PostAsJsonAsync(
            "/api/v1/discovery/stores/apply",
            new ApplyStoreDto(
                OwnerFullName: "Self Delivery Owner",
                OwnerPhone: ownerPhone,
                OwnerPassword: "SelfStore@2026!",
                StoreName: "Self Delivery Grill",
                StoreNameAr: "مشويات التوصيل الذاتي",
                Description: "Self delivery test store",
                DescriptionAr: "مطعم توصيل خاص",
                CategoryId: cats![0].Id,
                AreaId: areas![0].Id,
                AddressText: "شارع المحطة نوى",
                StorePhone: "01177770098",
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
            (await adminClient.PostAsJsonAsync($"/api/v1/admin/stores/{selfStore.Id}/review", new ReviewApplicationDto(true, null, 0.10m), Json)).StatusCode);

        var selfOwnerLogin = await LoginAsync(ownerPhone, "SelfStore@2026!");
        using var selfStoreClient = CreateAuthenticatedClient(selfOwnerLogin.Tokens!.AccessToken);

        // Configure 24h opening hours for all days and resume accepting orders so store is guaranteed open
        var allDayHours = Enum.GetValues<DayOfWeek>()
            .Select(d => new StoreOpeningHourDto(d, new TimeOnly(0, 0), new TimeOnly(23, 59), false))
            .ToList();
        Assert.Equal(HttpStatusCode.NoContent, (await selfStoreClient.PutAsJsonAsync("/api/v1/store-portal/opening-hours", allDayHours, Json)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await selfStoreClient.PostAsync("/api/v1/store-portal/resume", null)).StatusCode);

        var catRes = await selfStoreClient.PostAsJsonAsync(
            "/api/v1/store-portal/menu/categories",
            new UpsertMenuCategoryDto("Meals", "وجبات", 1),
            Json);
        var menuCat = (await catRes.Content.ReadFromJsonAsync<MenuCategoryDto>(Json))!;

        var prodRes = await selfStoreClient.PostAsJsonAsync(
            "/api/v1/store-portal/menu/products",
            new UpsertProductDto(menuCat.Id, "Mixed Grill", "مشويات مشكل", null, null, null, 120m, null, true, 10, "SELF-01", null, 15, 1),
            Json);
        var prod = (await prodRes.Content.ReadFromJsonAsync<ProductDto>(Json))!;

        var customerToken = await EnsureCustomerAndLoginAsync("+201077770020", "CustPass@2026!");
        using var customerClient = CreateAuthenticatedClient(customerToken);

        var addrRes = await customerClient.PostAsJsonAsync(
            "/api/v1/addresses",
            new CreateAddressDto("Home", areas[0].Id, "Main Rd", null, null, null, 30.2286, 31.2816, "01077770020", null, true),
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

        // 1. Blank/missing confirmationCode MUST be rejected (400 BadRequest) — never skipped!
        var blankPinRes = await selfStoreClient.PostAsync($"/api/v1/store-portal/orders/{order.Id}/complete", null);
        Assert.Equal(HttpStatusCode.BadRequest, blankPinRes.StatusCode);

        var whitespacePinRes = await selfStoreClient.PostAsJsonAsync(
            $"/api/v1/store-portal/orders/{order.Id}/complete",
            new CompleteStoreOrderDto("  "),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, whitespacePinRes.StatusCode);

        // 2. Wrong PIN via [FromBody] MUST be rejected (400 BadRequest)
        var wrongPin = validPin == "0000" ? "9999" : "0000";
        var wrongPinRes = await selfStoreClient.PostAsJsonAsync(
            $"/api/v1/store-portal/orders/{order.Id}/complete",
            new CompleteStoreOrderDto(wrongPin),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, wrongPinRes.StatusCode);

        // 3. Valid 4-digit PIN via [FromBody] completes the self-delivery order!
        var validPinRes = await selfStoreClient.PostAsJsonAsync(
            $"/api/v1/store-portal/orders/{order.Id}/complete",
            new CompleteStoreOrderDto(validPin),
            Json);
        Assert.Equal(HttpStatusCode.OK, validPinRes.StatusCode);
        var completed = (await validPinRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;
        Assert.Equal(OrderStatus.Delivered, completed.Status);
    }
}
