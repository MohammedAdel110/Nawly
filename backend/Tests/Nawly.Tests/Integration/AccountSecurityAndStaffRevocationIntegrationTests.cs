using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Reflection;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.DependencyInjection;
using Nawly.Domain.Models.Identity;
using Nawly.Persistence.Contexts;
using Nawly.Presentation.Controllers.Profile;
using Nawly.Shared.DTOs.Auth.Login;
using Nawly.Shared.DTOs.Auth.Token;
using Nawly.Shared.DTOs.Profile;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.EnumHelper.StoreEnums;
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Tests.Integration;

public sealed class AccountSecurityAndStaffRevocationIntegrationTests(NawlyApiFactory factory)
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
            new LoginRequestDto(identifier, password, "AccountSecurityTests"),
            Json);

        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var dto = await res.Content.ReadFromJsonAsync<LoginResponseDto>(Json);
        Assert.NotNull(dto);
        return dto!;
    }

    [Fact]
    public async Task Profile_ChangePassword_EnforcesPolicy_RateLimitPolicy_AndImmediatelyRevokesOldSession()
    {
        var changePwdMethod = typeof(ProfileController).GetMethod(nameof(ProfileController.ChangePassword));
        Assert.NotNull(changePwdMethod);
        var rateLimitAttr = changePwdMethod!.GetCustomAttribute<EnableRateLimitingAttribute>();
        Assert.NotNull(rateLimitAttr);
        Assert.Equal("auth-login", rateLimitAttr!.PolicyName);

        const string e164Phone = "+201077770041";
        const string initialPassword = "InitialPass1!";
        const string newPassword = "ChangedPass2!";

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();

            if (await userManager.FindByNameAsync(e164Phone) is null)
            {
                var user = new AppUser
                {
                    FullName = "Password Policy Test User",
                    PhoneNumber = e164Phone,
                    PhoneNumberConfirmed = true,
                    UserName = e164Phone,
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                Assert.True((await userManager.CreateAsync(user, initialPassword)).Succeeded);
                Assert.True((await userManager.AddToRoleAsync(user, RoleNames.Customer)).Succeeded);
                db.CustomerProfiles.Add(new CustomerProfile { UserId = user.Id, CreatedAt = DateTimeOffset.UtcNow });
                await db.SaveChangesAsync();
            }
        }

        var oldLogin = await LoginAsync(e164Phone, initialPassword);
        var oldTokens = oldLogin.Tokens!;
        using var oldClient = CreateAuthenticatedClient(oldTokens.AccessToken);

        // Passwords violating ASP.NET Identity policy (digit + lowercase) must be rejected with 400 BadRequest
        // and must leave the current session intact.
        var noDigitRes = await oldClient.PostAsJsonAsync(
            "/api/v1/profile/password",
            new ChangePasswordDto(initialPassword, "alllowercase"),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, noDigitRes.StatusCode);

        var noLowerRes = await oldClient.PostAsJsonAsync(
            "/api/v1/profile/password",
            new ChangePasswordDto(initialPassword, "12345678"),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, noLowerRes.StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await oldClient.GetAsync("/api/v1/profile")).StatusCode);

        // Valid password change succeeds and immediately invalidates both access & refresh tokens
        var changeRes = await oldClient.PostAsJsonAsync(
            "/api/v1/profile/password",
            new ChangePasswordDto(initialPassword, newPassword),
            Json);
        Assert.Equal(HttpStatusCode.NoContent, changeRes.StatusCode);

        Assert.Equal(HttpStatusCode.Unauthorized, (await oldClient.GetAsync("/api/v1/profile")).StatusCode);

        using var anon = factory.CreateClient();
        var refreshRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/token/refresh",
            new RefreshTokenRequestDto(oldTokens.RefreshToken),
            Json);
        Assert.Equal(HttpStatusCode.Unauthorized, refreshRes.StatusCode);

        var newLogin = await LoginAsync(e164Phone, newPassword);
        using var newClient = CreateAuthenticatedClient(newLogin.Tokens!.AccessToken);
        Assert.Equal(HttpStatusCode.OK, (await newClient.GetAsync("/api/v1/profile")).StatusCode);
    }

    [Fact]
    public async Task StorePortal_RemoveStaff_ImmediatelyRevokesJwtRefreshTokenAndStoreStaffRole()
    {
        var ownerLogin = await LoginAsync("01000000010", "NawlyDemo@2026!");
        using var ownerClient = CreateAuthenticatedClient(ownerLogin.Tokens!.AccessToken);

        const string staffPhone = "01077770042";
        const string staffPassword = "StaffPass123!";
        var addStaffRes = await ownerClient.PostAsJsonAsync(
            "/api/v1/store-portal/staff",
            new AddStoreStaffDto("Removed Staff Audit", staffPhone, staffPassword, StoreRole.OrderHandler),
            Json);
        Assert.Equal(HttpStatusCode.Created, addStaffRes.StatusCode);
        var addedStaff = (await addStaffRes.Content.ReadFromJsonAsync<StoreStaffDto>(Json))!;

        var staffLogin = await LoginAsync(staffPhone, staffPassword);
        var staffTokens = staffLogin.Tokens!;
        Assert.Contains(RoleNames.StoreStaff, staffTokens.Roles);

        using var staffClient = CreateAuthenticatedClient(staffTokens.AccessToken);
        Assert.Equal(HttpStatusCode.OK, (await staffClient.GetAsync("/api/v1/store-portal/orders")).StatusCode);

        var removeRes = await ownerClient.DeleteAsync($"/api/v1/store-portal/staff/{addedStaff.UserId}");
        Assert.Equal(HttpStatusCode.NoContent, removeRes.StatusCode);

        // Existing JWT carrying store_id + StoreStaff must be rejected immediately
        Assert.Equal(HttpStatusCode.Unauthorized, (await staffClient.GetAsync("/api/v1/store-portal/orders")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await staffClient.GetAsync("/api/v1/store-portal/dashboard")).StatusCode);

        // Refresh token must also be revoked
        using var anon = factory.CreateClient();
        var refreshRes = await anon.PostAsJsonAsync(
            "/api/v1/auth/token/refresh",
            new RefreshTokenRequestDto(staffTokens.RefreshToken),
            Json);
        Assert.Equal(HttpStatusCode.Unauthorized, refreshRes.StatusCode);

        // Identity StoreStaff role must be removed
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var staffUser = await userManager.FindByIdAsync(addedStaff.UserId.ToString());
            Assert.NotNull(staffUser);
            Assert.False(await userManager.IsInRoleAsync(staffUser!, RoleNames.StoreStaff));
        }

        // Re-logging in must not restore StoreStaff role or StorePortal access
        var relogin = await LoginAsync(staffPhone, staffPassword);
        Assert.DoesNotContain(RoleNames.StoreStaff, relogin.Tokens!.Roles);
        using var reloginClient = CreateAuthenticatedClient(relogin.Tokens.AccessToken);
        Assert.Equal(HttpStatusCode.Forbidden, (await reloginClient.GetAsync("/api/v1/store-portal/orders")).StatusCode);
    }
}
