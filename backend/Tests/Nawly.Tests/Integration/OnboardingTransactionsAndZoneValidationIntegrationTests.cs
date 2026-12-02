using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Nawly.Abstraction.IServices.Courier;
using Nawly.Abstraction.IServices.Store;
using Nawly.Domain.Models.Geography;
using Nawly.Domain.Models.Identity;
using Nawly.Persistence.Contexts;
using Nawly.Shared.DTOs.Auth.Login;
using Nawly.Shared.DTOs.Courier;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.EnumHelper.DeliveryEnums;
using Nawly.Shared.EnumHelper.StoreEnums;

namespace Nawly.Tests.Integration;

public sealed class OnboardingTransactionsAndZoneValidationIntegrationTests(NawlyApiFactory factory)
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
            new LoginRequestDto(identifier, password, "OnboardingTxTests"),
            Json);

        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var dto = await res.Content.ReadFromJsonAsync<LoginResponseDto>(Json);
        Assert.NotNull(dto);
        return dto!;
    }

    private async Task<(Guid CategoryId, Guid AreaId, Guid ActiveZoneId, Guid InactiveZoneId)> EnsureZoneFixtureDataAsync()
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();

        var category = await db.StoreCategories
            .AsNoTracking()
            .FirstAsync(c => !c.IsDeleted && c.IsActive);

        var area = await db.Areas
            .AsNoTracking()
            .FirstAsync(a => !a.IsDeleted && a.IsActive);

        var activeZone = await db.DeliveryZones
            .AsNoTracking()
            .FirstAsync(z => !z.IsDeleted && z.IsActive);

        var inactiveZone = await db.DeliveryZones
            .AsNoTracking()
            .FirstOrDefaultAsync(z => !z.IsDeleted && !z.IsActive && z.Name == "Inactive Audit Test Zone");

        if (inactiveZone is null)
        {
            inactiveZone = new DeliveryZone
            {
                Name = "Inactive Audit Test Zone",
                NameAr = "منطقة اختبار غير مفعلة",
                BaseFee = 15m,
                MinOrderAmount = 0m,
                IsActive = false,
                CreatedAt = DateTimeOffset.UtcNow
            };
            db.DeliveryZones.Add(inactiveZone);
            await db.SaveChangesAsync();
        }

        return (category.Id, area.Id, activeZone.Id, inactiveZone.Id);
    }

    [Fact]
    public async Task StoreApply_WithInvalidOrInactiveDeliveryZoneIds_ReturnsBadRequest_LeavesNoOrphanAppUser_AndAllowsReapply()
    {
        var (categoryId, areaId, activeZoneId, inactiveZoneId) = await EnsureZoneFixtureDataAsync();
        using var anon = factory.CreateClient();

        const string ownerPhone = "01077770051";
        const string normalizedOwnerPhone = "+201077770051";

        ApplyStoreDto BuildApplyDto(IReadOnlyList<Guid> zoneIds) => new(
            OwnerFullName: "Store Apply Validation Owner",
            OwnerPhone: ownerPhone,
            OwnerPassword: "StorePass123!",
            StoreName: "Zone Validation Store",
            StoreNameAr: "متجر التحقق من المناطق",
            Description: "Validation test store",
            DescriptionAr: "متجر اختبار",
            CategoryId: categoryId,
            AreaId: areaId,
            AddressText: "شارع المحطة، نوى",
            StorePhone: "01077770091",
            Latitude: 30.2291,
            Longitude: 31.2825,
            DeliveryMode: DeliveryMode.PlatformCourier,
            MinOrderAmount: 25m,
            DefaultPrepMinutes: 15,
            DeliveryZoneIds: zoneIds);

        // 1. Non-existent DeliveryZoneId must return 400 BadRequest (never 500) and create no AppUser
        var missingZoneRes = await anon.PostAsJsonAsync(
            "/api/v1/discovery/stores/apply",
            BuildApplyDto([Guid.NewGuid()]),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, missingZoneRes.StatusCode);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            Assert.Null(await userManager.FindByNameAsync(normalizedOwnerPhone));
        }

        // 2. Inactive DeliveryZoneId must return 400 BadRequest and leave no AppUser
        var inactiveZoneRes = await anon.PostAsJsonAsync(
            "/api/v1/discovery/stores/apply",
            BuildApplyDto([inactiveZoneId]),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, inactiveZoneRes.StatusCode);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            Assert.Null(await userManager.FindByNameAsync(normalizedOwnerPhone));
        }

        // 3. Re-applying with the exact same owner phone and valid active DeliveryZoneId succeeds (201 Created)
        var validRes = await anon.PostAsJsonAsync(
            "/api/v1/discovery/stores/apply",
            BuildApplyDto([activeZoneId]),
            Json);
        Assert.Equal(HttpStatusCode.Created, validRes.StatusCode);
    }

    [Fact]
    public async Task StoreUpdateSettings_WithInvalidOrInactiveDeliveryZoneIds_ReturnsBadRequest_AndPreservesExistingZones()
    {
        var (_, _, _, inactiveZoneId) = await EnsureZoneFixtureDataAsync();
        var ownerLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        using var ownerClient = CreateAuthenticatedClient(ownerLogin.Tokens!.AccessToken);

        var original = await ownerClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/store-portal/settings", Json);
        Assert.NotNull(original);
        Assert.NotNull(original!.DeliveryZoneIds);
        Assert.NotEmpty(original.DeliveryZoneIds!);

        UpdateStoreSettingsDto BuildUpdateDto(IReadOnlyList<Guid>? zoneIds) => new(
            Name: original.Name,
            NameAr: original.NameAr,
            Description: original.Description,
            DescriptionAr: original.DescriptionAr,
            Phone: original.Phone,
            AddressText: original.AddressText,
            Latitude: original.Latitude,
            Longitude: original.Longitude,
            DeliveryMode: original.DeliveryMode,
            MinOrderAmount: original.MinOrderAmount,
            DefaultPrepMinutes: original.DefaultPrepMinutes,
            BusyExtraMinutes: original.BusyExtraMinutes,
            IsAcceptingOrders: original.IsAcceptingOrders,
            LogoRef: original.LogoRef,
            CoverRef: original.CoverRef,
            DeliveryZoneIds: zoneIds);

        // Non-existent zone ID returns 400 BadRequest
        var badMissingRes = await ownerClient.PutAsJsonAsync(
            "/api/v1/store-portal/settings",
            BuildUpdateDto([Guid.NewGuid()]),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, badMissingRes.StatusCode);

        // Inactive zone ID returns 400 BadRequest
        var badInactiveRes = await ownerClient.PutAsJsonAsync(
            "/api/v1/store-portal/settings",
            BuildUpdateDto([inactiveZoneId]),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, badInactiveRes.StatusCode);

        // Existing active delivery zones must remain completely intact
        var afterInvalid = await ownerClient.GetFromJsonAsync<StoreDetailsDto>("/api/v1/store-portal/settings", Json);
        Assert.NotNull(afterInvalid);
        Assert.Equal(
            original.DeliveryZoneIds!.OrderBy(x => x),
            afterInvalid!.DeliveryZoneIds!.OrderBy(x => x));

        // Re-submitting the valid existing zones succeeds cleanly (200 OK)
        var validRes = await ownerClient.PutAsJsonAsync(
            "/api/v1/store-portal/settings",
            BuildUpdateDto(original.DeliveryZoneIds),
            Json);
        Assert.Equal(HttpStatusCode.OK, validRes.StatusCode);
    }

    [Fact]
    public async Task StoreAndCourierApply_RollbackAppUser_WhenDatabaseSaveFailsAfterUserCreation()
    {
        var (categoryId, areaId, activeZoneId, _) = await EnsureZoneFixtureDataAsync();
        using var anon = factory.CreateClient();

        // 1. Invalid AreaId on courier apply returns 404 without creating an orphan AppUser, allowing immediate reapply
        const string courierInvalidAreaPhone = "01077770052";
        const string courierInvalidAreaNormalized = "+201077770052";

        var invalidAreaRes = await anon.PostAsJsonAsync(
            "/api/v1/courier/apply",
            new ApplyCourierDto("Rollback Courier Area", courierInvalidAreaPhone, "CourierPass123!", VehicleType.Motorcycle, "/uploads/id.jpg", null, null, Guid.NewGuid()),
            Json);
        Assert.Equal(HttpStatusCode.NotFound, invalidAreaRes.StatusCode);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            Assert.Null(await userManager.FindByNameAsync(courierInvalidAreaNormalized));
        }

        var validReapplyRes = await anon.PostAsJsonAsync(
            "/api/v1/courier/apply",
            new ApplyCourierDto("Rollback Courier Area", courierInvalidAreaPhone, "CourierPass123!", VehicleType.Motorcycle, "/uploads/id.jpg", null, null, null),
            Json);
        Assert.Equal(HttpStatusCode.Created, validReapplyRes.StatusCode);

        // 2. Database constraint failure AFTER userManager.CreateAsync in CourierService.ApplyAsync rolls back the AppUser
        const string courierDbFailPhone = "01077770053";
        const string courierDbFailNormalized = "+201077770053";
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var courierService = scope.ServiceProvider.GetRequiredService<ICourierService>();
            await Assert.ThrowsAsync<DbUpdateException>(() => courierService.ApplyAsync(
                new ApplyCourierDto(
                    "DB Fail Courier",
                    courierDbFailPhone,
                    "CourierPass123!",
                    VehicleType.Motorcycle,
                    new string('x', 350),
                    null)));
        }

        await using (var verifyScope = factory.Services.CreateAsyncScope())
        {
            var userManager = verifyScope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            Assert.Null(await userManager.FindByNameAsync(courierDbFailNormalized));
        }

        // 3. Database check-constraint failure AFTER userManager.CreateAsync in StoreService.ApplyAsync rolls back the AppUser
        const string storeDbFailPhone = "01077770054";
        const string storeDbFailNormalized = "+201077770054";
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var storeService = scope.ServiceProvider.GetRequiredService<IStoreService>();
            await Assert.ThrowsAsync<DbUpdateException>(() => storeService.ApplyAsync(
                new ApplyStoreDto(
                    OwnerFullName: "DB Fail Store Owner",
                    OwnerPhone: storeDbFailPhone,
                    OwnerPassword: "StorePass123!",
                    StoreName: "DB Constraint Fail Store",
                    StoreNameAr: "متجر فشل القيد",
                    Description: null,
                    DescriptionAr: null,
                    CategoryId: categoryId,
                    AreaId: areaId,
                    AddressText: "شارع نوى الرئيسي",
                    StorePhone: "01077770094",
                    Latitude: null,
                    Longitude: null,
                    DeliveryMode: DeliveryMode.PlatformCourier,
                    MinOrderAmount: -1m,
                    DefaultPrepMinutes: 15,
                    DeliveryZoneIds: [activeZoneId])));
        }

        await using (var verifyScope = factory.Services.CreateAsyncScope())
        {
            var userManager = verifyScope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            Assert.Null(await userManager.FindByNameAsync(storeDbFailNormalized));
        }
    }
}
