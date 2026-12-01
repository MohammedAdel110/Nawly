using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Nawly.Abstraction.IServices.Finance;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Models.Finance;
using Nawly.Domain.Models.Identity;
using Nawly.Persistence.Contexts;
using Nawly.Shared.DTOs.Address;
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
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Tests.Integration;

public sealed class LedgerAndSettlementIntegrityIntegrationTests(NawlyApiFactory factory)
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
            new LoginRequestDto(identifier, password, "FinanceHardeningTests"),
            Json);

        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var dto = await res.Content.ReadFromJsonAsync<LoginResponseDto>(Json);
        Assert.NotNull(dto?.Tokens?.AccessToken);
        return dto!;
    }

    private async Task<string> EnsureCustomerAndLoginAsync(string e164Phone, string password)
    {
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var existing = await userManager.Users.FirstOrDefaultAsync(u => u.PhoneNumber == e164Phone);
            if (existing is null)
            {
                existing = new AppUser
                {
                    FullName = $"Finance Test Customer {e164Phone[^4..]}",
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
                    FullName = $"Finance Courier {e164Phone[^4..]}",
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

            var profile = await db.CourierProfiles.FirstOrDefaultAsync(c => c.UserId == existing.Id);
            if (profile is null)
            {
                profile = new CourierProfile
                {
                    UserId = existing.Id,
                    Status = CourierStatus.Approved,
                    VehicleType = VehicleType.Motorcycle,
                    NationalIdImageRef = "courier-kyc/fin.png",
                    IsOnline = true,
                    LastLat = 30.2226,
                    LastLng = 31.3056,
                    LastLocationAt = DateTimeOffset.UtcNow,
                    MaxConcurrentDeliveries = 2,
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

    [Fact]
    public async Task LedgerBalanceEnforcement_FailsLoudlyOnImbalance_And_PreventsDuplicateOrderEntriesUnderConcurrency()
    {
        // 1. Direct EnsureBalancedBatch check rejects one-sided and unbalanced batches loudly
        var now = DateTimeOffset.UtcNow;
        var imbalancedBatch = new List<LedgerEntry>
        {
            LedgerEntry.Create("Test", "1", "leg_a", LedgerAccountType.Store, Guid.NewGuid(), LedgerEntryKind.OrderRevenue, LedgerDirection.Credit, 100m, "Credit 100", now),
            LedgerEntry.Create("Test", "1", "leg_b", LedgerAccountType.Platform, null, LedgerEntryKind.CashCollected, LedgerDirection.Debit, 92.50m, "Debit 92.50", now)
        };
        Assert.Throws<InvalidOperationException>(() => LedgerEntry.EnsureBalancedBatch(imbalancedBatch, "TestImbalance"));

        // 2. Integration test: Corrupt an order's Total so it disagrees with its components -> RecordOrderCompletedLedgerAsync MUST throw and write 0 entries!
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        var customerToken = await EnsureCustomerAndLoginAsync("+201066660001", "FinCust@2026!");
        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        using var customerClient = CreateAuthenticatedClient(customerToken);

        await storeClient.PostAsync("/api/v1/store-portal/resume", null);
        var store = await customerClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/discovery/stores/el-aseel-nawa", Json);
        var menu = await customerClient.GetFromJsonAsync<StoreMenuDto>($"/api/v1/discovery/stores/{store!.Id}/menu", Json);
        var product = menu!.Categories.SelectMany(c => c.Products).First(p => p.IsAvailable && p.OptionGroups.All(g => !g.IsRequired));

        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 2, null, [], true), Json)).StatusCode);

        var idem1 = Guid.NewGuid();
        var req1 = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, null, null, false, idem1), options: Json)
        };
        req1.Headers.Add("Idempotency-Key", idem1.ToString());
        var res1 = await customerClient.SendAsync(req1);
        Assert.Equal(HttpStatusCode.Created, res1.StatusCode);
        var corruptedOrder = (await res1.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            // Introduce a 7.50 EGP accounting discrepancy in orders.total
            await db.Orders
                .Where(o => o.Id == corruptedOrder.Id)
                .ExecuteUpdateAsync(s => s.SetProperty(o => o.Total, o => o.Total + 7.50m));

            var financeService = scope.ServiceProvider.GetRequiredService<IFinanceService>();
            await Assert.ThrowsAsync<InvalidOperationException>(() =>
                financeService.RecordOrderCompletedLedgerAsync(corruptedOrder.Id));

            var leakedCount = await db.LedgerEntries.CountAsync(e => e.OrderId == corruptedOrder.Id);
            Assert.Equal(0, leakedCount);
        }

        // 3. Valid order: 5 concurrent RecordOrderCompletedLedgerAsync invocations record exact balanced entries ONCE via DB unique constraints
        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 2, null, [], true), Json)).StatusCode);

        var idem2 = Guid.NewGuid();
        var req2 = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Cash, null, null, false, idem2), options: Json)
        };
        req2.Headers.Add("Idempotency-Key", idem2.ToString());
        var res2 = await customerClient.SendAsync(req2);
        Assert.Equal(HttpStatusCode.Created, res2.StatusCode);
        var validOrder = (await res2.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

        await Task.WhenAll(Enumerable.Range(0, 5).Select(async _ =>
        {
            await using var scope = factory.Services.CreateAsyncScope();
            var fin = scope.ServiceProvider.GetRequiredService<IFinanceService>();
            await fin.RecordOrderCompletedLedgerAsync(validOrder.Id);
        }));

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var entries = await db.LedgerEntries.AsNoTracking().Where(e => e.OrderId == validOrder.Id).ToListAsync();
            Assert.NotEmpty(entries);
            Assert.Single(entries, e => e.AccountType == LedgerAccountType.Store && e.Kind == LedgerEntryKind.OrderRevenue);

            var credits = entries.Where(e => e.Direction == LedgerDirection.Credit).Sum(e => e.Amount);
            var debits = entries.Where(e => e.Direction == LedgerDirection.Debit).Sum(e => e.Amount);
            Assert.Equal(credits, debits);
        }
    }

    [Fact]
    public async Task ConcurrentSettlementGeneration_PreventsDoubleSettlement_And_MarkPaidWritesBalancingLedgerEntries()
    {
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        var customerToken = await EnsureCustomerAndLoginAsync("+201066660010", "FinCust@2026!");
        var (courierId, courierToken) = await EnsureDedicatedCourierAsync("+201066660011", "FinCour@2026!");

        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);
        using var customerClient = CreateAuthenticatedClient(customerToken);
        using var courierClient = CreateAuthenticatedClient(courierToken);

        await storeClient.PostAsync("/api/v1/store-portal/resume", null);
        var areas = await customerClient.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var addrRes = await customerClient.PostAsJsonAsync(
            "/api/v1/addresses",
            new CreateAddressDto("Home", areas![0].Id, "Finance St", null, null, null, 30.2286, 31.2816, "01066660010", null, true),
            Json);
        var address = (await addrRes.Content.ReadFromJsonAsync<AddressDto>(Json))!;

        var store = await customerClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/discovery/stores/el-aseel-nawa", Json);
        var menu = await customerClient.GetFromJsonAsync<StoreMenuDto>($"/api/v1/discovery/stores/{store!.Id}/menu", Json);
        var product = menu!.Categories.SelectMany(c => c.Products).First(p => p.IsAvailable && p.OptionGroups.All(g => !g.IsRequired));

        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 2, null, [], true), Json)).StatusCode);

        var idem = Guid.NewGuid();
        var placeReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(new PlaceOrderRequestDto(address.Id, FulfilmentType.Delivery, PaymentMethod.Cash, null, null, false, idem), options: Json)
        };
        placeReq.Headers.Add("Idempotency-Key", idem.ToString());
        var placeRes = await customerClient.SendAsync(placeReq);
        Assert.Equal(HttpStatusCode.Created, placeRes.StatusCode);
        var order = (await placeRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsJsonAsync($"/api/v1/store-portal/orders/{order.Id}/accept", new AcceptOrderDto(10), Json)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsync($"/api/v1/store-portal/orders/{order.Id}/ready", null)).StatusCode);

        Guid deliveryId;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var del = await db.Deliveries.FirstAsync(d => d.OrderId == order.Id);
            deliveryId = del.Id;
        }

        Assert.Equal(
            HttpStatusCode.OK,
            (await adminClient.PostAsJsonAsync($"/api/v1/admin/deliveries/{deliveryId}/assign", new Nawly.Shared.DTOs.Admin.AssignCourierRequestDto(courierId, "Assign dedicated courier"), Json)).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsync($"/api/v1/courier/deliveries/{deliveryId}/arrived-store", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsync($"/api/v1/courier/deliveries/{deliveryId}/picked-up", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsync($"/api/v1/courier/deliveries/{deliveryId}/arrived-customer", null)).StatusCode);

        var custOrder = await customerClient.GetFromJsonAsync<OrderDetailsDto>($"/api/v1/orders/{order.Id}", Json);
        var pin = custOrder!.DeliveryConfirmationCode!;
        Assert.Equal(
            HttpStatusCode.OK,
            (await courierClient.PostAsJsonAsync($"/api/v1/courier/deliveries/{deliveryId}/delivered", new ConfirmDeliveryCodeDto(pin, order.Total), Json)).StatusCode);

        // 1. Fire 6 concurrent GenerateSettlements calls targeting our dedicated courier -> must produce AT MOST 1 settlement!
        var genDto = new GenerateSettlementsRequestDto(
            SettlementPartyType.Courier,
            courierId,
            DateTimeOffset.UtcNow.AddDays(-1),
            DateTimeOffset.UtcNow.AddHours(1));

        var genResponses = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ =>
            adminClient.PostAsJsonAsync("/api/v1/admin/finance/settlements/generate", genDto, Json)));

        Assert.DoesNotContain(genResponses, r => (int)r.StatusCode >= 500);
        var createdBatches = new List<SettlementDto>();
        foreach (var resp in genResponses.Where(r => r.IsSuccessStatusCode))
        {
            var list = await resp.Content.ReadFromJsonAsync<List<SettlementDto>>(Json);
            if (list is not null)
                createdBatches.AddRange(list);
        }

        // Only 1 settlement may exist for courierId's unsettled entries across all 6 concurrent requests!
        Assert.Single(createdBatches);
        var courierSettlement = createdBatches[0];
        Assert.NotEqual(0m, courierSettlement.NetAmount);
        Assert.True(courierSettlement.NetAmount > 0m);

        // 2. Approve & Mark Settlement Paid -> must atomically write balancing LedgerEntryKind.Settlement pair!
        Assert.Equal(HttpStatusCode.OK, (await adminClient.PostAsync($"/api/v1/admin/finance/settlements/{courierSettlement.Id}/approve", null)).StatusCode);

        var paidRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/finance/settlements/{courierSettlement.Id}/mark-paid",
            new MarkSettlementPaidDto($"STL-PAID-{courierSettlement.Id:N}"[..24]),
            Json);
        Assert.Equal(HttpStatusCode.OK, paidRes.StatusCode);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var settlementLedgerEntries = await db.LedgerEntries
                .AsNoTracking()
                .Where(e => e.ReferenceType == "Settlement" && e.ReferenceId == courierSettlement.Id.ToString("D"))
                .ToListAsync();

            Assert.Equal(2, settlementLedgerEntries.Count);
            Assert.All(settlementLedgerEntries, e =>
            {
                Assert.Equal(LedgerEntryKind.Settlement, e.Kind);
                Assert.Equal(courierSettlement.Id, e.SettlementId);
                Assert.Equal(Math.Abs(courierSettlement.NetAmount), e.Amount);
            });

            var stlCredits = settlementLedgerEntries.Where(e => e.Direction == LedgerDirection.Credit).Sum(e => e.Amount);
            var stlDebits = settlementLedgerEntries.Where(e => e.Direction == LedgerDirection.Debit).Sum(e => e.Amount);
            Assert.Equal(stlCredits, stlDebits);

            // Global ledger invariant across entire database: SUM(Credits) == SUM(Debits)!
            var allEntries = await db.LedgerEntries.AsNoTracking().ToListAsync();
            var globalCredits = allEntries.Where(e => e.Direction == LedgerDirection.Credit).Sum(e => e.Amount);
            var globalDebits = allEntries.Where(e => e.Direction == LedgerDirection.Debit).Sum(e => e.Amount);
            Assert.Equal(globalCredits, globalDebits);
        }

        // 3. Duplicate courier cash reconciliation receipt reference is rejected with 409 Conflict (no double deduction)
        var recDto = new ReconcileCourierCashDto(courierId, 10m, $"DUP-RCPT-{Guid.NewGuid():N}"[..20], "First receipt");
        var rec1 = await adminClient.PostAsJsonAsync("/api/v1/admin/finance/couriers/reconcile", recDto, Json);
        Assert.Equal(HttpStatusCode.NoContent, rec1.StatusCode);

        var rec2 = await adminClient.PostAsJsonAsync("/api/v1/admin/finance/couriers/reconcile", recDto, Json);
        Assert.Equal(HttpStatusCode.Conflict, rec2.StatusCode);
    }

    [Fact]
    public async Task FullCodCycle_SeparatesCourierPayoutSettlementFromCashReconciliation_And_PreservesCashOnHandInvariant()
    {
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        var customerToken = await EnsureCustomerAndLoginAsync("+201066660021", "CodCycle@2026!");
        var (courierId, courierToken) = await EnsureDedicatedCourierAsync("+201066660020", "CodCycle@2026!");

        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);
        using var customerClient = CreateAuthenticatedClient(customerToken);
        using var courierClient = CreateAuthenticatedClient(courierToken);

        await storeClient.PostAsync("/api/v1/store-portal/resume", null);
        var areas = await customerClient.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var addrRes = await customerClient.PostAsJsonAsync(
            "/api/v1/addresses",
            new CreateAddressDto("COD Cycle St", areas![0].Id, "Canal Rd", null, null, null, 30.2286, 31.2816, "01066660021", null, true),
            Json);
        var address = (await addrRes.Content.ReadFromJsonAsync<AddressDto>(Json))!;

        var store = await customerClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/discovery/stores/el-aseel-nawa", Json);
        var menu = await customerClient.GetFromJsonAsync<StoreMenuDto>($"/api/v1/discovery/stores/{store!.Id}/menu", Json);
        var product = menu!.Categories.SelectMany(c => c.Products).First(p => p.IsAvailable && p.OptionGroups.All(g => !g.IsRequired));

        Assert.Equal(
            HttpStatusCode.OK,
            (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 2, null, [], true), Json)).StatusCode);

        var placeReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(new PlaceOrderRequestDto(address.Id, FulfilmentType.Delivery, PaymentMethod.Cash, null, null, false, Guid.NewGuid()), options: Json)
        };
        placeReq.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
        var placeRes = await customerClient.SendAsync(placeReq);
        Assert.Equal(HttpStatusCode.Created, placeRes.StatusCode);
        var order = (await placeRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsJsonAsync($"/api/v1/store-portal/orders/{order.Id}/accept", new AcceptOrderDto(10), Json)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await storeClient.PostAsync($"/api/v1/store-portal/orders/{order.Id}/ready", null)).StatusCode);

        Guid deliveryId;
        decimal expectedPayout;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var del = await db.Deliveries.AsNoTracking().FirstAsync(d => d.OrderId == order.Id);
            deliveryId = del.Id;
            expectedPayout = del.CourierPayout;
        }

        Assert.Equal(
            HttpStatusCode.OK,
            (await adminClient.PostAsJsonAsync($"/api/v1/admin/deliveries/{deliveryId}/assign", new Nawly.Shared.DTOs.Admin.AssignCourierRequestDto(courierId, "COD cycle test"), Json)).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsync($"/api/v1/courier/deliveries/{deliveryId}/arrived-store", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsync($"/api/v1/courier/deliveries/{deliveryId}/picked-up", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsync($"/api/v1/courier/deliveries/{deliveryId}/arrived-customer", null)).StatusCode);

        var custOrder = await customerClient.GetFromJsonAsync<OrderDetailsDto>($"/api/v1/orders/{order.Id}", Json);
        var pin = custOrder!.DeliveryConfirmationCode!;
        Assert.Equal(
            HttpStatusCode.OK,
            (await courierClient.PostAsJsonAsync($"/api/v1/courier/deliveries/{deliveryId}/delivered", new ConfirmDeliveryCodeDto(pin, order.Total), Json)).StatusCode);

        // 1. After COD delivery completion: CashOnHand == GetCourierCashBalanceAsync == order.Total
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var ledgerRepo = scope.ServiceProvider.GetRequiredService<ILedgerRepository>();
            var courier = await db.CourierProfiles.AsNoTracking().FirstAsync(c => c.Id == courierId);
            var cashBalance = await ledgerRepo.GetCourierCashBalanceAsync(courierId);

            Assert.Equal(order.Total, courier.CashOnHand);
            Assert.Equal(order.Total, cashBalance);
        }

        // 2. Courier settlement settles payout ONLY (excludes CashCollected, keeps CashOnHand intact until handover)
        var genDto = new GenerateSettlementsRequestDto(
            SettlementPartyType.Courier,
            courierId,
            DateTimeOffset.UtcNow.AddDays(-1),
            DateTimeOffset.UtcNow.AddHours(1));
        var genRes = await adminClient.PostAsJsonAsync("/api/v1/admin/finance/settlements/generate", genDto, Json);
        Assert.Equal(HttpStatusCode.Created, genRes.StatusCode);
        var settlements = (await genRes.Content.ReadFromJsonAsync<List<SettlementDto>>(Json))!;
        var settlement = Assert.Single(settlements);

        Assert.Equal(expectedPayout, settlement.GrossAmount);
        Assert.Equal(0m, settlement.AdjustmentsAmount);
        Assert.Equal(expectedPayout, settlement.NetAmount);

        Assert.Equal(HttpStatusCode.OK, (await adminClient.PostAsync($"/api/v1/admin/finance/settlements/{settlement.Id}/approve", null)).StatusCode);
        Assert.Equal(
            HttpStatusCode.OK,
            (await adminClient.PostAsJsonAsync($"/api/v1/admin/finance/settlements/{settlement.Id}/mark-paid", new MarkSettlementPaidDto("COD-STL-1"), Json)).StatusCode);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var courier = await db.CourierProfiles.AsNoTracking().FirstAsync(c => c.Id == courierId);
            Assert.Equal(order.Total, courier.CashOnHand);

            var courierEntries = await db.LedgerEntries
                .AsNoTracking()
                .Where(e => e.AccountType == LedgerAccountType.Courier && e.AccountId == courierId)
                .ToListAsync();

            var nonCashBalance = courierEntries
                .Where(e => e.Kind != LedgerEntryKind.CashCollected)
                .Sum(e => e.Direction == LedgerDirection.Credit ? e.Amount : -e.Amount);
            Assert.Equal(0m, nonCashBalance);
        }

        // 3. Partial cash reconciliation -> preserves CashOnHand == GetCourierCashBalanceAsync, rejects overpayment
        var partialAmount = decimal.Round(order.Total / 2m, 2, MidpointRounding.AwayFromZero);
        var remainingAmount = decimal.Round(order.Total - partialAmount, 2, MidpointRounding.AwayFromZero);

        var partialRes = await adminClient.PostAsJsonAsync(
            "/api/v1/admin/finance/couriers/reconcile",
            new ReconcileCourierCashDto(courierId, partialAmount, $"PARTIAL-{Guid.NewGuid():N}"[..20], "Mid-shift drop"),
            Json);
        Assert.Equal(HttpStatusCode.NoContent, partialRes.StatusCode);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var ledgerRepo = scope.ServiceProvider.GetRequiredService<ILedgerRepository>();
            var courier = await db.CourierProfiles.AsNoTracking().FirstAsync(c => c.Id == courierId);
            var cashBalance = await ledgerRepo.GetCourierCashBalanceAsync(courierId);

            Assert.Equal(remainingAmount, courier.CashOnHand);
            Assert.Equal(remainingAmount, cashBalance);
        }

        var overpayRes = await adminClient.PostAsJsonAsync(
            "/api/v1/admin/finance/couriers/reconcile",
            new ReconcileCourierCashDto(courierId, remainingAmount + 1m, $"OVERPAY-{Guid.NewGuid():N}"[..20], "Excess attempt"),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, overpayRes.StatusCode);

        // 4. Final cash reconciliation -> CashOnHand == 0 & GetCourierCashBalanceAsync == 0
        var finalRes = await adminClient.PostAsJsonAsync(
            "/api/v1/admin/finance/couriers/reconcile",
            new ReconcileCourierCashDto(courierId, remainingAmount, $"FINAL-{Guid.NewGuid():N}"[..20], "End-of-shift drop"),
            Json);
        Assert.Equal(HttpStatusCode.NoContent, finalRes.StatusCode);

        // 5. Re-running settlement generation MUST produce 0 settlements (cash handover credits are never swept into payout settlements!)
        var rerunGenRes = await adminClient.PostAsJsonAsync("/api/v1/admin/finance/settlements/generate", genDto, Json);
        Assert.Equal(HttpStatusCode.Created, rerunGenRes.StatusCode);
        var rerunSettlements = (await rerunGenRes.Content.ReadFromJsonAsync<List<SettlementDto>>(Json))!;
        Assert.Empty(rerunSettlements);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var ledgerRepo = scope.ServiceProvider.GetRequiredService<ILedgerRepository>();
            var courier = await db.CourierProfiles.AsNoTracking().FirstAsync(c => c.Id == courierId);
            Assert.Equal(0m, courier.CashOnHand);
            Assert.Equal(0m, await ledgerRepo.GetCourierCashBalanceAsync(courierId));

            var courierEntries = await db.LedgerEntries
                .AsNoTracking()
                .Where(e => e.AccountType == LedgerAccountType.Courier && e.AccountId == courierId)
                .ToListAsync();
            var courierNetAll = courierEntries.Sum(e => e.Direction == LedgerDirection.Credit ? e.Amount : -e.Amount);
            Assert.Equal(0m, courierNetAll);

            var allEntries = await db.LedgerEntries.AsNoTracking().ToListAsync();
            Assert.Equal(
                allEntries.Where(e => e.Direction == LedgerDirection.Credit).Sum(e => e.Amount),
                allEntries.Where(e => e.Direction == LedgerDirection.Debit).Sum(e => e.Amount));
        }
    }
}
