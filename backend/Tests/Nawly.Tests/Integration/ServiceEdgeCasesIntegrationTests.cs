using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Nawly.Domain.Models.Catalog;
using Nawly.Domain.Models.Identity;
using Nawly.Persistence.Contexts;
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
using Nawly.Shared.DTOs.Promotion;
using Nawly.Shared.DTOs.Review;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.DTOs.Support;
using Nawly.Shared.EnumHelper.DeliveryEnums;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;
using Nawly.Shared.EnumHelper.PromotionEnums;
using Nawly.Shared.EnumHelper.StoreEnums;
using Nawly.Shared.EnumHelper.SupportEnums;
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Tests.Integration;

public sealed class ServiceEdgeCasesIntegrationTests(NawlyApiFactory factory)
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
            new LoginRequestDto(identifier, password, "ServiceEdgeCaseTests"),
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
                    FullName = $"Edge Test Customer {e164Phone[^4..]}",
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
                customerId = (await db.CustomerProfiles.FirstAsync(c => c.UserId == existing.Id)).Id;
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
                    FullName = $"Edge Test Courier {e164Phone[^4..]}",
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
                    NationalIdImageRef = "courier-kyc/edge-test.png",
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

    [Fact]
    public async Task StoreSearch_WithOpenNowTrue_ReturnsAccurateTotalCountAndFullPages()
    {
        using var anon = factory.CreateClient();
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);

        var zones = await anon.GetFromJsonAsync<List<DeliveryZoneDto>>("/api/v1/discovery/zones", Json);
        var areas = await anon.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var cats = await anon.GetFromJsonAsync<List<StoreCategoryDto>>("/api/v1/discovery/categories", Json);

        async Task<Guid> CreateApprovedStoreAsync(string ownerPhone, string storePhone, string name, bool isPausedHighestRated)
        {
            var applyRes = await anon.PostAsJsonAsync(
                "/api/v1/discovery/stores/apply",
                new ApplyStoreDto(
                    OwnerFullName: $"{name} Owner",
                    OwnerPhone: ownerPhone,
                    OwnerPassword: "OpenNowPass1!",
                    StoreName: name,
                    StoreNameAr: name,
                    Description: "OpenNow pagination test store",
                    DescriptionAr: "متجر اختبار",
                    CategoryId: cats![0].Id,
                    AreaId: areas![0].Id,
                    AddressText: "شارع نوى الرئيسي",
                    StorePhone: storePhone,
                    Latitude: 30.2291,
                    Longitude: 31.2825,
                    DeliveryMode: DeliveryMode.PlatformCourier,
                    MinOrderAmount: 20m,
                    DefaultPrepMinutes: 15,
                    DeliveryZoneIds: [zones![0].Id]),
                Json);
            Assert.Equal(HttpStatusCode.Created, applyRes.StatusCode);
            var created = (await applyRes.Content.ReadFromJsonAsync<StoreDetailsDto>(Json))!;

            Assert.Equal(
                HttpStatusCode.OK,
                (await adminClient.PostAsJsonAsync($"/api/v1/admin/stores/{created.Id}/review", new ReviewApplicationDto(true, null, 0.10m), Json)).StatusCode);

            var ownerLogin = await LoginAsync(ownerPhone, "OpenNowPass1!");
            using var ownerClient = CreateAuthenticatedClient(ownerLogin.Tokens!.AccessToken);

            var allDayHours = Enum.GetValues<DayOfWeek>()
                .Select(d => new StoreOpeningHourDto(d, new TimeOnly(0, 0), new TimeOnly(23, 59), false))
                .ToList();
            Assert.Equal(HttpStatusCode.NoContent, (await ownerClient.PutAsJsonAsync("/api/v1/store-portal/opening-hours", allDayHours, Json)).StatusCode);

            if (isPausedHighestRated)
            {
                await using var scope = factory.Services.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
                var entity = await db.Stores.FirstAsync(s => s.Id == created.Id);
                entity.RatingAvg = 5.0m;
                entity.PausedUntil = DateTimeOffset.UtcNow.AddHours(6);
                await db.SaveChangesAsync();
            }
            else
            {
                await ownerClient.PostAsync("/api/v1/store-portal/resume", null);
            }

            return created.Id;
        }

        // Highest-rated store is explicitly paused/closed so it sorts first in SQL by rating desc;
        // two open 24/7 stores guarantee at least 2 pages when querying pageSize=1.
        var pausedStoreId = await CreateApprovedStoreAsync("01077770071", "01077770081", "Paused Top Rated Store", isPausedHighestRated: true);
        var openStore1Id = await CreateApprovedStoreAsync("01077770072", "01077770082", "Open Store Alpha", isPausedHighestRated: false);
        var openStore2Id = await CreateApprovedStoreAsync("01077770073", "01077770083", "Open Store Beta", isPausedHighestRated: false);

        var allActive = await anon.GetFromJsonAsync<PaginationResponse<StoreSummaryDto>>("/api/v1/discovery/stores?pageSize=50&pageIndex=1", Json);
        Assert.NotNull(allActive);
        var expectedOpenCount = allActive!.Data.Count(s => s.IsOpenNow);
        Assert.True(expectedOpenCount >= 2);
        Assert.Contains(allActive.Data, s => s.Id == pausedStoreId && !s.IsOpenNow);

        var page1 = await anon.GetFromJsonAsync<PaginationResponse<StoreSummaryDto>>("/api/v1/discovery/stores?openNow=true&pageSize=1&pageIndex=1", Json);
        var page2 = await anon.GetFromJsonAsync<PaginationResponse<StoreSummaryDto>>("/api/v1/discovery/stores?openNow=true&pageSize=1&pageIndex=2", Json);

        Assert.NotNull(page1);
        Assert.NotNull(page2);
        Assert.Equal(expectedOpenCount, page1!.TotalCount);
        Assert.Equal(expectedOpenCount, page2!.TotalCount);
        Assert.Single(page1.Data);
        Assert.Single(page2.Data);
        Assert.True(page1.Data[0].IsOpenNow);
        Assert.True(page2.Data[0].IsOpenNow);
        Assert.NotEqual(page1.Data[0].Id, page2.Data[0].Id);
        Assert.DoesNotContain(page1.Data, s => s.Id == pausedStoreId);
        Assert.DoesNotContain(page2.Data, s => s.Id == pausedStoreId);
        Assert.Contains(allActive.Data, s => s.Id == openStore1Id || s.Id == openStore2Id);
    }

    [Fact]
    public async Task SupportTicket_AssignedCourierCanLinkOrder_WhileUnassignedCourierGets403()
    {
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        var (_, customerToken) = await EnsureCustomerAndLoginAsync("+201077770074", "EdgePass1!");
        var (assignedCourierId, assignedCourierToken) = await EnsureDedicatedCourierAsync("+201077770075", "EdgePass1!");
        var (_, otherCourierToken) = await EnsureDedicatedCourierAsync("+201077770076", "EdgePass1!");

        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);
        using var customerClient = CreateAuthenticatedClient(customerToken);
        using var assignedCourierClient = CreateAuthenticatedClient(assignedCourierToken);
        using var otherCourierClient = CreateAuthenticatedClient(otherCourierToken);

        await storeClient.PostAsync("/api/v1/store-portal/resume", null);
        var areas = await customerClient.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var addrRes = await customerClient.PostAsJsonAsync(
            "/api/v1/addresses",
            new CreateAddressDto("Courier Ticket Home", areas![0].Id, "Main Rd", null, null, null, 30.2286, 31.2816, "01077770074", null, true),
            Json);
        var address = (await addrRes.Content.ReadFromJsonAsync<AddressDto>(Json))!;

        var store = await customerClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/discovery/stores/el-aseel-nawa", Json);
        var menu = await customerClient.GetFromJsonAsync<StoreMenuDto>($"/api/v1/discovery/stores/{store!.Id}/menu", Json);
        var product = menu!.Categories.SelectMany(c => c.Products).First(p => p.IsAvailable && p.OptionGroups.All(g => !g.IsRequired));

        Assert.Equal(HttpStatusCode.OK, (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(product.Id, 1, null, [], true), Json)).StatusCode);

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
            deliveryId = await db.Deliveries.AsNoTracking().Where(d => d.OrderId == order.Id).Select(d => d.Id).FirstAsync();
        }

        Assert.Equal(
            HttpStatusCode.OK,
            (await adminClient.PostAsJsonAsync($"/api/v1/admin/deliveries/{deliveryId}/assign", new AssignCourierRequestDto(assignedCourierId, "Support link check"), Json)).StatusCode);

        // Assigned courier CAN open a ticket linked to this order (201 Created)
        var assignedTicketRes = await assignedCourierClient.PostAsJsonAsync(
            "/api/v1/profile/tickets",
            new CreateSupportTicketDto(order.Id, TicketCategory.Other, "Customer unreachable", "Called twice without answer", null),
            Json);
        Assert.Equal(HttpStatusCode.Created, assignedTicketRes.StatusCode);

        // Unassigned courier MUST be forbidden (403 Forbidden)
        var otherTicketRes = await otherCourierClient.PostAsJsonAsync(
            "/api/v1/profile/tickets",
            new CreateSupportTicketDto(order.Id, TicketCategory.Other, "Unauthorized probe", "Not my delivery", null),
            Json);
        Assert.Equal(HttpStatusCode.Forbidden, otherTicketRes.StatusCode);
    }

    [Fact]
    public async Task CouponUpdate_ToExistingCode_Returns409Conflict_And_InvalidLimitsReturn400()
    {
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);

        var starts = DateTimeOffset.UtcNow;
        var ends = starts.AddDays(10);

        UpsertCouponDto MakeCoupon(string code, decimal? maxDiscount = 50m, int? usageLimit = 100) => new(
            code,
            CouponType.Percent,
            15m,
            maxDiscount,
            50m,
            starts,
            ends,
            usageLimit,
            2,
            null,
            CouponFundingSource.Platform,
            true);

        var resA = await adminClient.PostAsJsonAsync("/api/v1/admin/coupons", MakeCoupon("COUPON_A"), Json);
        var resB = await adminClient.PostAsJsonAsync("/api/v1/admin/coupons", MakeCoupon("COUPON_B"), Json);
        Assert.Equal(HttpStatusCode.Created, resA.StatusCode);
        Assert.Equal(HttpStatusCode.Created, resB.StatusCode);
        var couponB = (await resB.Content.ReadFromJsonAsync<CouponDto>(Json))!;

        // Renaming COUPON_B to duplicate COUPON_A must return 409 Conflict (not 500)
        var conflictRes = await adminClient.PutAsJsonAsync($"/api/v1/admin/coupons/{couponB.Id}", MakeCoupon("coupon_a"), Json);
        Assert.Equal(HttpStatusCode.Conflict, conflictRes.StatusCode);

        // Updating COUPON_B with its own code succeeds (200 OK)
        var selfUpdateRes = await adminClient.PutAsJsonAsync($"/api/v1/admin/coupons/{couponB.Id}", MakeCoupon("COUPON_B", maxDiscount: 75m), Json);
        Assert.Equal(HttpStatusCode.OK, selfUpdateRes.StatusCode);

        // Invalid UsageLimitTotal=0 or MaxDiscount=0 rejected cleanly (400 BadRequest)
        Assert.Equal(HttpStatusCode.BadRequest, (await adminClient.PostAsJsonAsync("/api/v1/admin/coupons", MakeCoupon("COUPON_C", usageLimit: 0), Json)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await adminClient.PostAsJsonAsync("/api/v1/admin/coupons", MakeCoupon("COUPON_D", maxDiscount: 0m), Json)).StatusCode);
    }

    [Fact]
    public async Task AddressUpdate_UnsettingIsDefault_ClearsCustomerDefaultAddressId()
    {
        var (customerProfileId, customerToken) = await EnsureCustomerAndLoginAsync("+201077770077", "EdgePass1!");
        using var client = CreateAuthenticatedClient(customerToken);

        var areas = await client.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var areaId = areas![0].Id;

        var createRes = await client.PostAsJsonAsync(
            "/api/v1/addresses",
            new CreateAddressDto("Primary Home", areaId, "Street 1", "Bldg 3", "2", "4", 30.229, 31.282, "01077770077", null, true),
            Json);
        Assert.Equal(HttpStatusCode.Created, createRes.StatusCode);
        var created = (await createRes.Content.ReadFromJsonAsync<AddressDto>(Json))!;
        Assert.True(created.IsDefault);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var customer = await db.CustomerProfiles.AsNoTracking().FirstAsync(c => c.Id == customerProfileId);
            Assert.Equal(created.Id, customer.DefaultAddressId);
        }

        // Update the default address with IsDefault = false -> must clear CustomerProfile.DefaultAddressId
        var updateRes = await client.PutAsJsonAsync(
            $"/api/v1/addresses/{created.Id}",
            new UpdateAddressDto("Secondary Home", areaId, "Street 1 Updated", "Bldg 3", "2", "4", 30.229, 31.282, "01077770077", null, false),
            Json);
        Assert.Equal(HttpStatusCode.OK, updateRes.StatusCode);
        var updated = (await updateRes.Content.ReadFromJsonAsync<AddressDto>(Json))!;
        Assert.False(updated.IsDefault);

        await using (var verifyScope = factory.Services.CreateAsyncScope())
        {
            var db = verifyScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var customer = await db.CustomerProfiles.AsNoTracking().FirstAsync(c => c.Id == customerProfileId);
            Assert.Null(customer.DefaultAddressId);
        }
    }

    [Fact]
    public async Task ReviewCreate_ConcurrentDuplicateSubmissions_OneSucceedsAndOthersReturn409Conflict_AndModerateUpdatesAggregatesAtomically()
    {
        var storeLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        var adminLogin = await LoginAsync("01000000001", "Admin@Nawly2026!");
        var (_, customerToken) = await EnsureCustomerAndLoginAsync("+201077770078", "EdgePass1!");
        var (courierId, courierToken) = await EnsureDedicatedCourierAsync("+201077770079", "EdgePass1!");

        using var storeClient = CreateAuthenticatedClient(storeLogin.Tokens!.AccessToken);
        using var adminClient = CreateAuthenticatedClient(adminLogin.Tokens!.AccessToken);
        using var customerClient = CreateAuthenticatedClient(customerToken);
        using var courierClient = CreateAuthenticatedClient(courierToken);

        await storeClient.PostAsync("/api/v1/store-portal/resume", null);
        var areas = await customerClient.GetFromJsonAsync<List<AreaDto>>("/api/v1/discovery/areas", Json);
        var addrRes = await customerClient.PostAsJsonAsync(
            "/api/v1/addresses",
            new CreateAddressDto("Review Test Home", areas![0].Id, "Review St", null, null, null, 30.2286, 31.2816, "01077770078", null, true),
            Json);
        var address = (await addrRes.Content.ReadFromJsonAsync<AddressDto>(Json))!;

        // Create a dedicated approved store so rating aggregation assertions are isolated to this store's reviews
        var zones = await adminClient.GetFromJsonAsync<List<DeliveryZoneDto>>("/api/v1/discovery/zones", Json);
        var cats = await adminClient.GetFromJsonAsync<List<StoreCategoryDto>>("/api/v1/discovery/categories", Json);
        using var anon = factory.CreateClient();
        var applyStoreRes = await anon.PostAsJsonAsync(
            "/api/v1/discovery/stores/apply",
            new ApplyStoreDto(
                "Review Store Owner",
                "01077770080",
                "RevStore@2026!",
                "Review Race Kitchen",
                "مطبخ اختبار التقييمات",
                "Isolated rating test store",
                "اختبار التقييمات",
                cats![0].Id,
                areas[0].Id,
                "شارع المراجعة",
                "01077770090",
                30.2291,
                31.2825,
                DeliveryMode.PlatformCourier,
                20m,
                15,
                zones!.Select(z => z.Id).ToList()),
            Json);
        Assert.Equal(HttpStatusCode.Created, applyStoreRes.StatusCode);
        var revStore = (await applyStoreRes.Content.ReadFromJsonAsync<StoreDetailsDto>(Json))!;

        Assert.Equal(
            HttpStatusCode.OK,
            (await adminClient.PostAsJsonAsync($"/api/v1/admin/stores/{revStore.Id}/review", new ReviewApplicationDto(true, null, 0.10m), Json)).StatusCode);

        var revOwnerLogin = await LoginAsync("01077770080", "RevStore@2026!");
        using var revOwnerClient = CreateAuthenticatedClient(revOwnerLogin.Tokens!.AccessToken);

        var allDayHours = Enum.GetValues<DayOfWeek>()
            .Select(d => new StoreOpeningHourDto(d, new TimeOnly(0, 0), new TimeOnly(23, 59), false))
            .ToList();
        Assert.Equal(HttpStatusCode.NoContent, (await revOwnerClient.PutAsJsonAsync("/api/v1/store-portal/opening-hours", allDayHours, Json)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await revOwnerClient.PostAsync("/api/v1/store-portal/resume", null)).StatusCode);

        var menuCat = (await (await revOwnerClient.PostAsJsonAsync("/api/v1/store-portal/menu/categories", new UpsertMenuCategoryDto("Meals", "وجبات", 1), Json))
            .Content.ReadFromJsonAsync<MenuCategoryDto>(Json))!;
        var prod = (await (await revOwnerClient.PostAsJsonAsync("/api/v1/store-portal/menu/products", new UpsertProductDto(menuCat.Id, "Meal 1", "وجبة", null, null, null, 80m, null, true, 10, "REV-1", null, 15, 1), Json))
            .Content.ReadFromJsonAsync<ProductDto>(Json))!;

        Assert.Equal(HttpStatusCode.OK, (await customerClient.PostAsJsonAsync("/api/v1/cart/items", new UpsertCartItemDto(prod.Id, 1, null, [], true), Json)).StatusCode);

        var idem = Guid.NewGuid();
        var placeReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(new PlaceOrderRequestDto(address.Id, FulfilmentType.Delivery, PaymentMethod.Cash, null, null, false, idem), options: Json)
        };
        placeReq.Headers.Add("Idempotency-Key", idem.ToString());
        var placeRes = await customerClient.SendAsync(placeReq);
        Assert.Equal(HttpStatusCode.Created, placeRes.StatusCode);
        var order = (await placeRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

        Assert.Equal(HttpStatusCode.OK, (await revOwnerClient.PostAsJsonAsync($"/api/v1/store-portal/orders/{order.Id}/accept", new AcceptOrderDto(10), Json)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await revOwnerClient.PostAsync($"/api/v1/store-portal/orders/{order.Id}/ready", null)).StatusCode);

        Guid deliveryId;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            deliveryId = await db.Deliveries.AsNoTracking().Where(d => d.OrderId == order.Id).Select(d => d.Id).FirstAsync();
        }

        Assert.Equal(HttpStatusCode.OK, (await adminClient.PostAsJsonAsync($"/api/v1/admin/deliveries/{deliveryId}/assign", new AssignCourierRequestDto(courierId, "Review race test"), Json)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsync($"/api/v1/courier/deliveries/{deliveryId}/arrived-store", null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsync($"/api/v1/courier/deliveries/{deliveryId}/picked-up", null)).StatusCode);

        var custOrder = await customerClient.GetFromJsonAsync<OrderDetailsDto>($"/api/v1/orders/{order.Id}", Json);
        Assert.Equal(HttpStatusCode.OK, (await courierClient.PostAsJsonAsync($"/api/v1/courier/deliveries/{deliveryId}/delivered", new ConfirmDeliveryCodeDto(custOrder!.DeliveryConfirmationCode!, order.Total), Json)).StatusCode);

        // 1. Fire 4 concurrent review submissions -> ZERO 500s; 1 Created, 3 Conflict
        var reviewTasks = Enumerable.Range(0, 4).Select(_ =>
            customerClient.PostAsJsonAsync(
                $"/api/v1/orders/{order.Id}/review",
                new CreateReviewDto(5, 4, "Concurrent review test"),
                Json));

        var responses = await Task.WhenAll(reviewTasks);
        Assert.DoesNotContain(responses, r => (int)r.StatusCode >= 500);
        var createdResponses = responses.Where(r => r.StatusCode == HttpStatusCode.Created).ToList();
        var conflictResponses = responses.Where(r => r.StatusCode == HttpStatusCode.Conflict).ToList();
        Assert.Single(createdResponses);
        Assert.Equal(3, conflictResponses.Count);

        var createdReview = (await createdResponses[0].Content.ReadFromJsonAsync<ReviewDto>(Json))!;

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var storeAfter = await db.Stores.AsNoTracking().FirstAsync(s => s.Id == revStore.Id);
            Assert.Equal(1, storeAfter.RatingCount);
            Assert.Equal(5m, storeAfter.RatingAvg);
        }

        // 2. Admin moderates the review to Hidden -> atomically updates Review.Status and recalculates aggregates
        var moderateRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/reviews/{createdReview.Id}/moderate",
            new ModerateReviewDto(ReviewStatus.Hidden, "Moderation transaction check"),
            Json);
        Assert.Equal(HttpStatusCode.OK, moderateRes.StatusCode);

        await using (var verifyScope = factory.Services.CreateAsyncScope())
        {
            var db = verifyScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var moderatedReview = await db.Reviews.AsNoTracking().FirstAsync(r => r.Id == createdReview.Id);
            var storeAfterModeration = await db.Stores.AsNoTracking().FirstAsync(s => s.Id == revStore.Id);
            var courierAfterModeration = await db.CourierProfiles.AsNoTracking().FirstAsync(c => c.Id == courierId);

            Assert.Equal(ReviewStatus.Hidden, moderatedReview.Status);
            Assert.Equal(0, storeAfterModeration.RatingCount);
            Assert.Equal(0m, storeAfterModeration.RatingAvg);
            Assert.Equal(0, courierAfterModeration.RatingCount);
            Assert.Equal(0m, courierAfterModeration.RatingAvg);
        }
    }
}
