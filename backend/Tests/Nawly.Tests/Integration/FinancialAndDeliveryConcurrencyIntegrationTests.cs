using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Models.Identity;
using Nawly.Domain.Models.Platform;
using Nawly.Persistence.Contexts;
using Nawly.Shared.DTOs.Address;
using Nawly.Shared.DTOs.Admin;
using Nawly.Shared.DTOs.Auth.Login;
using Nawly.Shared.DTOs.Cart;
using Nawly.Shared.DTOs.Catalog;
using Nawly.Shared.DTOs.Delivery;
using Nawly.Shared.DTOs.Finance;
using Nawly.Shared.DTOs.Geography;
using Nawly.Shared.DTOs.Order;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.EnumHelper.DeliveryEnums;
using Nawly.Shared.EnumHelper.FinanceEnums;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Tests.Integration;

public sealed class FinancialAndDeliveryConcurrencyIntegrationTests(NawlyApiFactory factory)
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
            new LoginRequestDto(identifier, password, "FinancialConcurrencyTests"),
            Json);

        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var dto = await res.Content.ReadFromJsonAsync<LoginResponseDto>(Json);
        Assert.NotNull(dto?.Tokens?.AccessToken);
        return dto!;
    }

    private async Task<(Guid CustomerProfileId, string AccessToken)> EnsureCustomerAndLoginAsync(string e164Phone, string password)
    {
        Guid customerId;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var existing = await userManager.Users.FirstOrDefaultAsync(u => u.PhoneNumber == e164Phone);
            if (existing is null)
            {
                existing = new AppUser
                {
                    FullName = $"Financial Test Customer {e164Phone[^4..]}",
                    PhoneNumber = e164Phone,
                    PhoneNumberConfirmed = true,
                    UserName = e164Phone,
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                Assert.True((await userManager.CreateAsync(existing, password)).Succeeded);
                await userManager.AddToRoleAsync(existing, RoleNames.Customer);

                var profile = new CustomerProfile
                {
                    UserId = existing.Id,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                db.CustomerProfiles.Add(profile);
                await db.SaveChangesAsync();
                customerId = profile.Id;
            }
            else
            {
                var profile = await db.CustomerProfiles.FirstAsync(c => c.UserId == existing.Id);
                customerId = profile.Id;
            }
        }

        var login = await LoginAsync(e164Phone, password);
        return (customerId, login.Tokens!.AccessToken);
    }

    private async Task<(Guid CourierId, string AccessToken)> EnsureDedicatedCourierAsync(string e164Phone, string password)
    {
        Guid courierId;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var existing = await userManager.Users.FirstOrDefaultAsync(u => u.PhoneNumber == e164Phone);
            if (existing is null)
            {
                existing = new AppUser
                {
                    FullName = $"Financial Test Courier {e164Phone[^4..]}",
                    PhoneNumber = e164Phone,
                    PhoneNumberConfirmed = true,
                    UserName = e164Phone,
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                Assert.True((await userManager.CreateAsync(existing, password)).Succeeded);
                await userManager.AddToRoleAsync(existing, RoleNames.Courier);
            }

            var profile = await db.CourierProfiles.FirstOrDefaultAsync(c => c.UserId == existing.Id);
            if (profile is null)
            {
                profile = new CourierProfile
                {
                    UserId = existing.Id,
                    Status = CourierStatus.Approved,
                    VehicleType = VehicleType.Motorcycle,
                    NationalIdImageRef = "courier-kyc/fin-conc.png",
                    IsOnline = true,
                    LastLat = 30.2226,
                    LastLng = 31.3056,
                    LastLocationAt = DateTimeOffset.UtcNow,
                    MaxConcurrentDeliveries = 3,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                db.CourierProfiles.Add(profile);
                await db.SaveChangesAsync();
            }

            courierId = profile.Id;
        }

        var login = await LoginAsync(e164Phone, password);
        return (courierId, login.Tokens!.AccessToken);
    }

    private async Task<(OrderDetailsDto Order, Guid DeliveryId)> CreatePickedUpCodOrderAsync(
        HttpClient customerClient,
        HttpClient storeClient,
        HttpClient adminClient,
        HttpClient courierClient,
        Guid courierId,
        Guid addressId,
        Guid productId,
        int quantity = 1)
    {
        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync(
                "/api/v1/cart/items",
                new UpsertCartItemDto(productId, quantity, null, [], true),
                Json)).StatusCode);

        var idempotencyKey = Guid.NewGuid();
        var placeReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(
                new PlaceOrderRequestDto(addressId, FulfilmentType.Delivery, PaymentMethod.Cash, null, null, false, idempotencyKey),
                options: Json)
        };
        placeReq.Headers.Add("Idempotency-Key", idempotencyKey.ToString());
        var placeRes = await customerClient.SendAsync(placeReq);
        Assert.Equal(HttpStatusCode.Created, placeRes.StatusCode);
        var order = (await placeRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsJsonAsync($"/api/v1/store-portal/orders/{order.Id}/accept", new AcceptOrderDto(10), Json)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsync($"/api/v1/store-portal/orders/{order.Id}/ready", null)).StatusCode);

        Guid deliveryId;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            deliveryId = await db.Deliveries
                .AsNoTracking()
                .Where(d => d.OrderId == order.Id)
                .Select(d => d.Id)
                .FirstAsync();
        }

        Assert.Equal(
            HttpStatusCode.OK,
            (await adminClient.PostAsJsonAsync(
                $"/api/v1/admin/deliveries/{deliveryId}/assign",
                new AssignCourierRequestDto(courierId, "Financial concurrency test assign"),
                Json)).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsync($"/api/v1/courier/deliveries/{deliveryId}/arrived-store", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsync($"/api/v1/courier/deliveries/{deliveryId}/picked-up", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsync($"/api/v1/courier/deliveries/{deliveryId}/arrived-customer", null)).StatusCode);

        return (order, deliveryId);
    }

    [Fact]
    public async Task AdminChangeStatus_MarkDeliveredOnCodOrder_UpdatesDelivery_IncrementsCashOnHand_AndMatchesLedger()
    {
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        var (customerProfileId, customerToken) = await EnsureCustomerAndLoginAsync("+201077770061", "FinTestPass1!");
        var (courierId, courierToken) = await EnsureDedicatedCourierAsync("+201077770062", "FinTestPass1!");

        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);
        using var customerClient = CreateAuthenticatedClient(customerToken);
        using var courierClient = CreateAuthenticatedClient(courierToken);

        await storeClient.PostAsync("/api/v1/store-portal/resume", null);
        var areas = await customerClient.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var addrRes = await customerClient.PostAsJsonAsync(
            "/api/v1/addresses",
            new CreateAddressDto("Admin Deliver Home", areas![0].Id, "Main Canal Rd", null, null, null, 30.2286, 31.2816, "01077770061", null, true),
            Json);
        var address = (await addrRes.Content.ReadFromJsonAsync<AddressDto>(Json))!;

        var store = await customerClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/discovery/stores/el-aseel-nawa", Json);
        var menu = await customerClient.GetFromJsonAsync<StoreMenuDto>($"/api/v1/discovery/stores/{store!.Id}/menu", Json);
        var product = menu!.Categories.SelectMany(c => c.Products).First(p => p.IsAvailable && p.OptionGroups.All(g => !g.IsRequired));

        var (order, deliveryId) = await CreatePickedUpCodOrderAsync(
            customerClient,
            storeClient,
            adminClient,
            courierClient,
            courierId,
            address.Id,
            product.Id);

        decimal cashBefore;
        int completedBefore;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            cashBefore = (await db.CourierProfiles.AsNoTracking().FirstAsync(c => c.Id == courierId)).CashOnHand;
            completedBefore = (await db.CustomerProfiles.AsNoTracking().FirstAsync(c => c.Id == customerProfileId)).CompletedOrders;
        }

        // Admin overrides order status directly to Delivered
        var adminDeliverRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/orders/{order.Id}/status",
            new AdminChangeOrderStatusDto(OrderStatus.Delivered, null, "Customer confirmed receipt by phone"),
            Json);
        Assert.Equal(HttpStatusCode.OK, adminDeliverRes.StatusCode);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var ledgerRepo = scope.ServiceProvider.GetRequiredService<ILedgerRepository>();

            var delivery = await db.Deliveries.AsNoTracking().FirstAsync(d => d.Id == deliveryId);
            Assert.Equal(DeliveryStatus.Delivered, delivery.Status);
            Assert.NotNull(delivery.DeliveredAt);
            Assert.Equal(order.Total, delivery.CodCollectedAmount);

            var courier = await db.CourierProfiles.AsNoTracking().FirstAsync(c => c.Id == courierId);
            Assert.Equal(cashBefore + order.Total, courier.CashOnHand);
            Assert.NotNull(courier.LastDeliveredAt);

            var customer = await db.CustomerProfiles.AsNoTracking().FirstAsync(c => c.Id == customerProfileId);
            Assert.Equal(completedBefore + 1, customer.CompletedOrders);

            var codEntry = await db.LedgerEntries
                .AsNoTracking()
                .FirstOrDefaultAsync(e => e.OrderId == order.Id && e.EntryCode == "courier_cod_collected");
            Assert.NotNull(codEntry);
            Assert.Equal(order.Total, codEntry!.Amount);

            var ledgerCashBalance = await ledgerRepo.GetCourierCashBalanceAsync(courierId);
            Assert.Equal(courier.CashOnHand, ledgerCashBalance);
        }

        // Admin reconciles exact COD cash -> succeeds (no drift / excess error) and brings CashOnHand back to cashBefore
        var recRes = await adminClient.PostAsJsonAsync(
            "/api/v1/admin/finance/couriers/reconcile",
            new ReconcileCourierCashDto(courierId, order.Total, $"ADM-DEL-{order.Id:N}"[..20], "Post-admin delivery reconciliation"),
            Json);
        Assert.Equal(HttpStatusCode.NoContent, recRes.StatusCode);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var courier = await db.CourierProfiles.AsNoTracking().FirstAsync(c => c.Id == courierId);
            Assert.Equal(cashBefore, courier.CashOnHand);
        }
    }

    [Fact]
    public async Task OnlinePaymentsHardOffInConfig_OverridesDbSystemSetting_InQuoteAndPlaceOrder()
    {
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        var (_, customerToken) = await EnsureCustomerAndLoginAsync("+201077770063", "FinTestPass1!");
        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        using var customerClient = CreateAuthenticatedClient(customerToken);

        await storeClient.PostAsync("/api/v1/store-portal/resume", null);
        var areas = await customerClient.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var addrRes = await customerClient.PostAsJsonAsync(
            "/api/v1/addresses",
            new CreateAddressDto("HardOff Check Home", areas![0].Id, "Nawa Station Rd", null, null, null, 30.2286, 31.2816, "01077770063", null, true),
            Json);
        var address = (await addrRes.Content.ReadFromJsonAsync<AddressDto>(Json))!;

        var store = await customerClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/discovery/stores/el-aseel-nawa", Json);
        var menu = await customerClient.GetFromJsonAsync<StoreMenuDto>($"/api/v1/discovery/stores/{store!.Id}/menu", Json);
        var product = menu!.Categories.SelectMany(c => c.Products).First(p => p.IsAvailable && p.OptionGroups.All(g => !g.IsRequired));

        int? originalStock = null;
        string? originalSettingValue = null;
        var createdSettingRow = false;

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var prodEntity = await db.Products.FirstAsync(p => p.Id == product.Id);
            originalStock = prodEntity.StockQuantity;
            prodEntity.StockQuantity = 10;

            var setting = await db.SystemSettings.FirstOrDefaultAsync(s => s.Key == "Payments:OnlinePaymentsEnabled" && !s.IsDeleted);
            if (setting is null)
            {
                createdSettingRow = true;
                db.SystemSettings.Add(new SystemSetting
                {
                    Key = "Payments:OnlinePaymentsEnabled",
                    Value = "true",
                    Type = "bool",
                    Description = "Test override probe",
                    CreatedAt = DateTimeOffset.UtcNow
                });
            }
            else
            {
                originalSettingValue = setting.Value;
                setting.Value = "true";
            }

            await db.SaveChangesAsync();
        }

        try
        {
            Assert.Equal(
                HttpStatusCode.OK,
                (await customerClient.PostAsJsonAsync(
                    "/api/v1/cart/items",
                    new UpsertCartItemDto(product.Id, 2, null, [], true),
                    Json)).StatusCode);

            // 1. CartService.QuoteCartAsync must respect Payments:OnlinePaymentsEnabled=false hard-off in config
            var quoteRes = await customerClient.PostAsJsonAsync(
                "/api/v1/cart/quote",
                new CartQuoteRequestDto(address.Id, FulfilmentType.Delivery, PaymentMethod.Card, null),
                Json);
            Assert.Equal(HttpStatusCode.OK, quoteRes.StatusCode);
            var quote = (await quoteRes.Content.ReadFromJsonAsync<CartQuoteResponseDto>(Json))!;
            Assert.False(quote.IsValid);
            Assert.Contains(quote.Violations, v => v.Code == "checkout.payment_method_disabled");

            // 2. OrderService.PlaceOrderAsync must also reject with 422 without deducting stock or creating PendingPayment order
            var idemKey = Guid.NewGuid();
            var placeReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
            {
                Content = JsonContent.Create(
                    new PlaceOrderRequestDto(address.Id, FulfilmentType.Delivery, PaymentMethod.Card, null, null, false, idemKey),
                    options: Json)
            };
            placeReq.Headers.Add("Idempotency-Key", idemKey.ToString());
            var placeRes = await customerClient.SendAsync(placeReq);
            Assert.Equal(HttpStatusCode.UnprocessableEntity, placeRes.StatusCode);

            await using var verifyScope = factory.Services.CreateAsyncScope();
            var db = verifyScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var prodAfter = await db.Products.AsNoTracking().FirstAsync(p => p.Id == product.Id);
            Assert.Equal(10, prodAfter.StockQuantity);

            var pendingPaymentOrders = await db.Orders
                .AsNoTracking()
                .CountAsync(o => o.Customer.User.PhoneNumber == "+201077770063" && o.Status == OrderStatus.PendingPayment);
            Assert.Equal(0, pendingPaymentOrders);
        }
        finally
        {
            await using var cleanupScope = factory.Services.CreateAsyncScope();
            var db = cleanupScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var prodEntity = await db.Products.FirstAsync(p => p.Id == product.Id);
            prodEntity.StockQuantity = originalStock;

            var setting = await db.SystemSettings.FirstOrDefaultAsync(s => s.Key == "Payments:OnlinePaymentsEnabled" && !s.IsDeleted);
            if (setting is not null)
            {
                if (createdSettingRow)
                    db.SystemSettings.Remove(setting);
                else
                    setting.Value = originalSettingValue ?? "false";
            }

            await db.SaveChangesAsync();
        }
    }

    [Fact]
    public async Task DeliveryMarkDelivered_ConcurrentWithAdminCashReconciliation_SerializesCleanlyWithout409()
    {
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        var (_, customerToken) = await EnsureCustomerAndLoginAsync("+201077770064", "FinTestPass1!");
        var (courierId, courierToken) = await EnsureDedicatedCourierAsync("+201077770065", "FinTestPass1!");

        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);
        using var customerClient = CreateAuthenticatedClient(customerToken);
        using var courierClient = CreateAuthenticatedClient(courierToken);

        await storeClient.PostAsync("/api/v1/store-portal/resume", null);
        var areas = await customerClient.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var addrRes = await customerClient.PostAsJsonAsync(
            "/api/v1/addresses",
            new CreateAddressDto("Concurrency Home", areas![0].Id, "Canal Rd", null, null, null, 30.2286, 31.2816, "01077770064", null, true),
            Json);
        var address = (await addrRes.Content.ReadFromJsonAsync<AddressDto>(Json))!;

        var store = await customerClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/discovery/stores/el-aseel-nawa", Json);
        var menu = await customerClient.GetFromJsonAsync<StoreMenuDto>($"/api/v1/discovery/stores/{store!.Id}/menu", Json);
        var product = menu!.Categories.SelectMany(c => c.Products).First(p => p.IsAvailable && p.OptionGroups.All(g => !g.IsRequired));

        // 1. Complete Order 1 first so courier holds real COD cash in CashOnHand and Ledger
        var (order1, delivery1Id) = await CreatePickedUpCodOrderAsync(
            customerClient,
            storeClient,
            adminClient,
            courierClient,
            courierId,
            address.Id,
            product.Id);

        var custOrder1 = await customerClient.GetFromJsonAsync<OrderDetailsDto>($"/api/v1/orders/{order1.Id}", Json);
        var deliver1Res = await courierClient.PostAsJsonAsync(
            $"/api/v1/courier/deliveries/{delivery1Id}/delivered",
            new ConfirmDeliveryCodeDto(custOrder1!.DeliveryConfirmationCode!, order1.Total),
            Json);
        Assert.Equal(HttpStatusCode.OK, deliver1Res.StatusCode);

        // 2. Drive Order 2 to ArrivedAtCustomer with PIN ready
        var (order2, delivery2Id) = await CreatePickedUpCodOrderAsync(
            customerClient,
            storeClient,
            adminClient,
            courierClient,
            courierId,
            address.Id,
            product.Id);

        var custOrder2 = await customerClient.GetFromJsonAsync<OrderDetailsDto>($"/api/v1/orders/{order2.Id}", Json);
        var pin2 = custOrder2!.DeliveryConfirmationCode!;

        // 3. Race MarkDeliveredAsync (Order 2 COD +order2.Total) concurrently against Admin ReconcileCourierCashAsync (-order1.Total)
        var courierDeliverTask = courierClient.PostAsJsonAsync(
            $"/api/v1/courier/deliveries/{delivery2Id}/delivered",
            new ConfirmDeliveryCodeDto(pin2, order2.Total),
            Json);

        var adminReconcileTask = adminClient.PostAsJsonAsync(
            "/api/v1/admin/finance/couriers/reconcile",
            new ReconcileCourierCashDto(courierId, order1.Total, $"CONC-RCPT-{Guid.NewGuid():N}"[..20], "Concurrent shift reconciliation"),
            Json);

        await Task.WhenAll(courierDeliverTask, adminReconcileTask);

        var courierDeliverRes = await courierDeliverTask;
        var adminReconcileRes = await adminReconcileTask;
        Assert.Equal(HttpStatusCode.OK, courierDeliverRes.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, adminReconcileRes.StatusCode);

        // 4. Both CashOnHand and Ledger balance must equal order2.Total cleanly with zero lost update or drift
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
        var ledgerRepo = scope.ServiceProvider.GetRequiredService<ILedgerRepository>();

        var courier = await db.CourierProfiles.AsNoTracking().FirstAsync(c => c.Id == courierId);
        var ledgerBalance = await ledgerRepo.GetCourierCashBalanceAsync(courierId);
        Assert.Equal(order2.Total, courier.CashOnHand);
        Assert.Equal(courier.CashOnHand, ledgerBalance);
    }
}
