using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Nawly.Web;
using Nawly.Abstraction.IServices.Notification;
using Nawly.Abstraction.IServices.Payment;
using Nawly.Domain.Models.Catalog;
using Nawly.Domain.Models.Identity;
using Nawly.Domain.Models.Ordering;
using Nawly.Domain.Models.Payments;
using Nawly.Domain.Models.Platform;
using Nawly.Persistence.Adapters;
using Nawly.Persistence.Contexts;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Auth.Login;
using Nawly.Shared.DTOs.Cart;
using Nawly.Shared.DTOs.Catalog;
using Nawly.Shared.DTOs.Delivery;
using Nawly.Shared.DTOs.Order;
using Nawly.Shared.DTOs.Payment;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;
using Nawly.Shared.EnumHelper.StoreEnums;
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Tests.Integration;

public sealed class PaymentRefundAndWebhookIntegrationTests(NawlyApiFactory factory)
    : IClassFixture<NawlyApiFactory>
{
    private const string TestWebhookSecret = "Integration-Payment-Webhook-Secret-At-Least-32-Bytes-2026!#";
    private static JsonSerializerOptions Json => NawlyApiFactory.JsonOptions;

    [Fact]
    public async Task PartialAndFullRefunds_UpdatePaymentStatusAccurately_AndPreventOverRefund()
    {
        var realtimeSpy = new RecordingRealtimeNotifier();
        await using var onlineFactory = CreateOnlinePaymentsFactory(realtimeSpy);
        await EnsureOnlinePaymentsEnabledSettingAsync(onlineFactory.Services);

        var customerInfo = await EnsureCustomerAndLoginAsync(onlineFactory, "+201099990101", "CustPay@2026!");
        var adminToken = await EnsureUserWithRoleAndLoginAsync(onlineFactory, "+201099990102", "FinAdmin@2026!", RoleNames.AdminFinance);

        Guid payment1Id;
        Guid payment2Id;
        await using (var scope = onlineFactory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var storeId = await db.Stores.Where(s => s.Status == StoreStatus.Active && !s.IsDeleted).Select(s => s.Id).FirstAsync();

            payment1Id = await SeedCapturedOnlinePaymentAsync(
                db,
                customerInfo.CustomerProfileId,
                storeId,
                amount: 100m,
                providerTxnId: $"sbx_txn_partial_{Guid.NewGuid():N}");

            payment2Id = await SeedCapturedOnlinePaymentAsync(
                db,
                customerInfo.CustomerProfileId,
                storeId,
                amount: 100m,
                providerTxnId: $"sbx_txn_race_{Guid.NewGuid():N}");
        }

        using var adminClient = CreateAuthenticatedClient(onlineFactory, adminToken);

        // 1. Partial refund of 60 EGP on 100 EGP payment -> PartiallyRefunded (NOT Refunded), RemainingRefundable = 40 EGP
        var partialRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/payments/{payment1Id}/refund",
            new RefundRequestDto(60m, "partial_item_missing"),
            Json);
        Assert.Equal(HttpStatusCode.OK, partialRes.StatusCode);
        var partialDto = await partialRes.Content.ReadFromJsonAsync<RefundDto>(Json);
        Assert.NotNull(partialDto);
        Assert.Equal(RefundStatus.Completed, partialDto!.Status);
        Assert.Equal(60m, partialDto.Amount);

        await using (var scope = onlineFactory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var payment = await db.Payments.Include(p => p.Refunds).FirstAsync(p => p.Id == payment1Id);
            Assert.Equal(PaymentStatus.PartiallyRefunded, payment.Status);
            Assert.Equal(60m, payment.TotalRefunded);
            Assert.Equal(40m, payment.RemainingRefundable);

            var ledgerEntries = await db.LedgerEntries
                .AsNoTracking()
                .Where(e => e.PaymentId == payment1Id && e.ReferenceType == "Refund")
                .ToListAsync();
            Assert.Equal(2, ledgerEntries.Count);
            Assert.Equal(60m, ledgerEntries.Where(e => e.Direction == Nawly.Shared.EnumHelper.FinanceEnums.LedgerDirection.Debit).Sum(e => e.Amount));
            Assert.Equal(60m, ledgerEntries.Where(e => e.Direction == Nawly.Shared.EnumHelper.FinanceEnums.LedgerDirection.Credit).Sum(e => e.Amount));
        }

        // 2. Attempting to refund 50 EGP (exceeding remaining 40 EGP) -> 400 BadRequest
        var overRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/payments/{payment1Id}/refund",
            new RefundRequestDto(50m, "over_refund"),
            Json);
        Assert.Equal(HttpStatusCode.BadRequest, overRes.StatusCode);
        Assert.Equal("payment.invalid_refund_amount", await ReadProblemCodeAsync(overRes));

        // 3. Subsequent 40 EGP refund transitions payment to Refunded with RemainingRefundable == 0
        var finalRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/payments/{payment1Id}/refund",
            new RefundRequestDto(40m, "remainder_refund"),
            Json);
        Assert.Equal(HttpStatusCode.OK, finalRes.StatusCode);

        await using (var scope = onlineFactory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var payment = await db.Payments.Include(p => p.Refunds).FirstAsync(p => p.Id == payment1Id);
            Assert.Equal(PaymentStatus.Refunded, payment.Status);
            Assert.Equal(100m, payment.TotalRefunded);
            Assert.Equal(0m, payment.RemainingRefundable);
        }

        // 4. Further refund attempt on fully Refunded payment -> 409 Conflict
        var afterFullRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/payments/{payment1Id}/refund",
            new RefundRequestDto(1m, "after_full"),
            Json);
        Assert.Equal(HttpStatusCode.Conflict, afterFullRes.StatusCode);
        Assert.Equal("payment.not_refundable", await ReadProblemCodeAsync(afterFullRes));

        // 5. Concurrent refund requests (two 70 EGP refunds on a 100 EGP payment): at most one succeeds, never over-refunded, zero 500s
        using var adminClient2 = CreateAuthenticatedClient(onlineFactory, adminToken);
        var concurrentResponses = await Task.WhenAll(
            adminClient.PostAsJsonAsync($"/api/v1/admin/payments/{payment2Id}/refund", new RefundRequestDto(70m, "race_a"), Json),
            adminClient2.PostAsJsonAsync($"/api/v1/admin/payments/{payment2Id}/refund", new RefundRequestDto(70m, "race_b"), Json));

        Assert.DoesNotContain(concurrentResponses, r => (int)r.StatusCode >= 500);
        Assert.Equal(1, concurrentResponses.Count(r => r.StatusCode == HttpStatusCode.OK));
        Assert.Equal(1, concurrentResponses.Count(r => r.StatusCode is HttpStatusCode.Conflict or HttpStatusCode.BadRequest));

        await using (var scope = onlineFactory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var payment2 = await db.Payments.Include(p => p.Refunds).FirstAsync(p => p.Id == payment2Id);
            Assert.Equal(PaymentStatus.PartiallyRefunded, payment2.Status);
            Assert.Equal(70m, payment2.TotalRefunded);
            Assert.Equal(30m, payment2.RemainingRefundable);
            Assert.Equal(1, payment2.Refunds.Count(r => !r.IsDeleted && r.Status == RefundStatus.Completed));
        }
    }

    [Fact]
    public async Task WebhookProcessing_EnforcesStateGuards_AmountCurrencyValidation_AndCancelledOrderAlert()
    {
        var realtimeSpy = new RecordingRealtimeNotifier();
        await using var onlineFactory = CreateOnlinePaymentsFactory(realtimeSpy);
        await EnsureOnlinePaymentsEnabledSettingAsync(onlineFactory.Services);

        var customerInfo = await EnsureCustomerAndLoginAsync(onlineFactory, "+201099990103", "CustWeb@2026!");
        var adminToken = await EnsureUserWithRoleAndLoginAsync(onlineFactory, "+201099990104", "FinWeb@2026!", RoleNames.AdminFinance);

        using var customerClient = CreateAuthenticatedClient(onlineFactory, customerInfo.AccessToken);
        using var adminClient = CreateAuthenticatedClient(onlineFactory, adminToken);
        using var webhookClient = onlineFactory.CreateClient();

        var product = await EnsureOpenStoreAndProductAsync(onlineFactory, price: 120m);

        // Place Order 1 (Card, PendingPayment) & initiate payment
        var (order1, payment1Init, payment1Entity) = await PlaceOnlineOrderAndInitiateAsync(
            onlineFactory,
            customerClient,
            product.Id);

        // Sub-case A: Mismatched amount (pay 50 EGP when expected > 50 EGP) -> 400 payment.webhook_amount_mismatch & audit event committed
        var badAmountEvtId = $"evt_amt_{Guid.NewGuid():N}";
        var badAmountRes = await SendSignedWebhookAsync(
            webhookClient,
            PaymentProvider.Paymob,
            new
            {
                eventId = badAmountEvtId,
                providerOrderId = payment1Entity.ProviderOrderId,
                providerTransactionId = "sbx_txn_bad_amt",
                success = true,
                amount = 10.00m,
                currency = "EGP"
            });
        Assert.Equal(HttpStatusCode.BadRequest, badAmountRes.StatusCode);
        Assert.Equal("payment.webhook_amount_mismatch", await ReadProblemCodeAsync(badAmountRes));

        // Sub-case B: Mismatched currency ("USD" instead of "EGP") -> 400 payment.webhook_amount_mismatch & audit event committed
        var badCurrEvtId = $"evt_cur_{Guid.NewGuid():N}";
        var badCurrRes = await SendSignedWebhookAsync(
            webhookClient,
            PaymentProvider.Paymob,
            new
            {
                eventId = badCurrEvtId,
                providerOrderId = payment1Entity.ProviderOrderId,
                providerTransactionId = "sbx_txn_bad_cur",
                success = true,
                amount = payment1Entity.Amount,
                currency = "USD"
            });
        Assert.Equal(HttpStatusCode.BadRequest, badCurrRes.StatusCode);
        Assert.Equal("payment.webhook_amount_mismatch", await ReadProblemCodeAsync(badCurrRes));

        await using (var scope = onlineFactory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var p1Db = await db.Payments.AsNoTracking().FirstAsync(p => p.Id == payment1Init.PaymentId);
            Assert.Equal(PaymentStatus.Pending, p1Db.Status);

            var amtEvt = await db.PaymentWebhookEvents.AsNoTracking().FirstAsync(e => e.ExternalEventId == badAmountEvtId);
            Assert.Equal("AmountOrCurrencyMismatch", amtEvt.Result);
            Assert.False(string.IsNullOrWhiteSpace(amtEvt.Error));

            var curEvt = await db.PaymentWebhookEvents.AsNoTracking().FirstAsync(e => e.ExternalEventId == badCurrEvtId);
            Assert.Equal("AmountOrCurrencyMismatch", curEvt.Result);
        }

        // Sub-case C1: Valid capture webhook -> payment Captured, order Placed
        var validEvtId = $"evt_ok_{Guid.NewGuid():N}";
        var validTxnId = $"sbx_txn_ok_{Guid.NewGuid():N}";
        var validRes = await SendSignedWebhookAsync(
            webhookClient,
            PaymentProvider.Paymob,
            new
            {
                eventId = validEvtId,
                providerOrderId = payment1Entity.ProviderOrderId,
                providerTransactionId = validTxnId,
                success = true,
                amount = payment1Entity.Amount,
                currency = "egp"
            });
        Assert.Equal(HttpStatusCode.OK, validRes.StatusCode);

        // Sub-case C2: Late Failed webhook must NOT overwrite Captured payment
        var lateFailEvtId = $"evt_late_fail_{Guid.NewGuid():N}";
        var lateFailRes = await SendSignedWebhookAsync(
            webhookClient,
            PaymentProvider.Paymob,
            new
            {
                eventId = lateFailEvtId,
                providerOrderId = payment1Entity.ProviderOrderId,
                success = false,
                failureCode = "late_timeout"
            });
        Assert.Equal(HttpStatusCode.OK, lateFailRes.StatusCode);
        var lateFailDto = await lateFailRes.Content.ReadFromJsonAsync<WebhookProcessResultDto>(Json);
        Assert.True(lateFailDto!.Accepted);
        Assert.Equal(PaymentStatus.Captured, lateFailDto.ResultingStatus);

        // Full refund, then late Captured webhook must NOT overwrite Refunded payment
        var fullRefundRes = await adminClient.PostAsJsonAsync(
            $"/api/v1/admin/payments/{payment1Init.PaymentId}/refund",
            new RefundRequestDto(payment1Entity.Amount, "full_refund_before_late_webhook"),
            Json);
        Assert.Equal(HttpStatusCode.OK, fullRefundRes.StatusCode);

        var lateCaptureEvtId = $"evt_late_cap_{Guid.NewGuid():N}";
        var lateCaptureRes = await SendSignedWebhookAsync(
            webhookClient,
            PaymentProvider.Paymob,
            new
            {
                eventId = lateCaptureEvtId,
                providerOrderId = payment1Entity.ProviderOrderId,
                providerTransactionId = validTxnId,
                success = true,
                amount = payment1Entity.Amount,
                currency = "EGP"
            });
        Assert.Equal(HttpStatusCode.OK, lateCaptureRes.StatusCode);
        var lateCaptureDto = await lateCaptureRes.Content.ReadFromJsonAsync<WebhookProcessResultDto>(Json);
        Assert.True(lateCaptureDto!.Accepted);
        Assert.Equal(PaymentStatus.Refunded, lateCaptureDto.ResultingStatus);

        await using (var scope = onlineFactory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var order1Db = await db.Orders.AsNoTracking().FirstAsync(o => o.Id == order1.Id);
            Assert.Equal(OrderStatus.Placed, order1Db.Status);

            var p1Db = await db.Payments.AsNoTracking().FirstAsync(p => p.Id == payment1Init.PaymentId);
            Assert.Equal(PaymentStatus.Refunded, p1Db.Status);

            var lateFailEvt = await db.PaymentWebhookEvents.AsNoTracking().FirstAsync(e => e.ExternalEventId == lateFailEvtId);
            Assert.Equal("IgnoredStateTransition", lateFailEvt.Result);

            var lateCapEvt = await db.PaymentWebhookEvents.AsNoTracking().FirstAsync(e => e.ExternalEventId == lateCaptureEvtId);
            Assert.Equal("IgnoredStateTransition", lateCapEvt.Result);
        }

        // Sub-case D: Cancelled order receives late Captured webhook -> payment Captured, order stays Cancelled, dispatch alert fired
        var (order2, payment2Init, payment2Entity) = await PlaceOnlineOrderAndInitiateAsync(
            onlineFactory,
            customerClient,
            product.Id);

        var cancelOrder2Res = await customerClient.PostAsJsonAsync(
            $"/api/v1/orders/{order2.Id}/cancel",
            new CancelOrderDto(CancelReasonCode.CustomerChangedMind, "Cancelled before webhook"),
            Json);
        Assert.Equal(HttpStatusCode.OK, cancelOrder2Res.StatusCode);

        realtimeSpy.DispatchAlerts.Clear();
        var cancelledCaptureEvtId = $"evt_cancel_cap_{Guid.NewGuid():N}";
        var cancelledCaptureRes = await SendSignedWebhookAsync(
            webhookClient,
            PaymentProvider.Paymob,
            new
            {
                eventId = cancelledCaptureEvtId,
                providerOrderId = payment2Entity.ProviderOrderId,
                providerTransactionId = $"sbx_txn_cancel_{Guid.NewGuid():N}",
                success = true,
                amount = payment2Entity.Amount,
                currency = "EGP"
            });
        Assert.Equal(HttpStatusCode.OK, cancelledCaptureRes.StatusCode);

        await using (var scope = onlineFactory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var order2Db = await db.Orders.AsNoTracking().FirstAsync(o => o.Id == order2.Id);
            Assert.Equal(OrderStatus.Cancelled, order2Db.Status);

            var p2Db = await db.Payments.AsNoTracking().FirstAsync(p => p.Id == payment2Init.PaymentId);
            Assert.Equal(PaymentStatus.Captured, p2Db.Status);

            var cancelEvt = await db.PaymentWebhookEvents.AsNoTracking().FirstAsync(e => e.ExternalEventId == cancelledCaptureEvtId);
            Assert.Equal("CapturedForCancelledOrder", cancelEvt.Result);
        }

        var alert = Assert.Single(realtimeSpy.DispatchAlerts, a => a.OrderId == order2.Id);
        Assert.Contains("Manual refund required", alert.Reason, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task CancelPaidOnlineOrder_TriggersRefundPostCommit_AndPersistsCancellationEvenIfGatewayRefundFails()
    {
        var realtimeSpy = new RecordingRealtimeNotifier();
        var gatewayState = new GatewayFailureControl();

        await using var onlineFactory = factory.WithWebHostBuilder(builder =>
        {
            builder.UseSetting("Payments:OnlinePaymentsEnabled", "true");
            builder.UseSetting("Payments:WebhookSecret", TestWebhookSecret);
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<IRealtimeNotifier>();
                services.AddSingleton<IRealtimeNotifier>(realtimeSpy);

                services.RemoveAll<IPaymentGateway>();
                services.AddSingleton<IPaymentGateway>(sp =>
                    new ControllablePaymentGateway(
                        new SandboxPaymentGateway(sp.GetRequiredService<IConfiguration>()),
                        gatewayState));
            });
        });

        await EnsureOnlinePaymentsEnabledSettingAsync(onlineFactory.Services);

        var customerInfo = await EnsureCustomerAndLoginAsync(onlineFactory, "+201099990105", "CustCancel@2026!");
        using var customerClient = CreateAuthenticatedClient(onlineFactory, customerInfo.AccessToken);
        using var webhookClient = onlineFactory.CreateClient();

        var product = await EnsureOpenStoreAndProductAsync(onlineFactory, price: 90m);

        // Sub-case A: Paid online order cancelled while gateway refund succeeds -> order Cancelled + payment Refunded
        var (order1, payment1Init, payment1Entity) = await PlaceOnlineOrderAndInitiateAsync(
            onlineFactory,
            customerClient,
            product.Id);

        Assert.Equal(
            HttpStatusCode.OK,
            (await SendSignedWebhookAsync(
                webhookClient,
                PaymentProvider.Paymob,
                new
                {
                    eventId = $"evt_paid_1_{Guid.NewGuid():N}",
                    providerOrderId = payment1Entity.ProviderOrderId,
                    providerTransactionId = $"sbx_txn_c1_{Guid.NewGuid():N}",
                    success = true,
                    amount = payment1Entity.Amount,
                    currency = "EGP"
                })).StatusCode);

        var cancel1Res = await customerClient.PostAsJsonAsync(
            $"/api/v1/orders/{order1.Id}/cancel",
            new CancelOrderDto(CancelReasonCode.CustomerChangedMind, "Auto refund should succeed"),
            Json);
        Assert.Equal(HttpStatusCode.OK, cancel1Res.StatusCode);

        await using (var scope = onlineFactory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var o1Db = await db.Orders.AsNoTracking().FirstAsync(o => o.Id == order1.Id);
            Assert.Equal(OrderStatus.Cancelled, o1Db.Status);

            var p1Db = await db.Payments.Include(p => p.Refunds).AsNoTracking().FirstAsync(p => p.Id == payment1Init.PaymentId);
            Assert.Equal(PaymentStatus.Refunded, p1Db.Status);
            var r1 = Assert.Single(p1Db.Refunds, r => !r.IsDeleted);
            Assert.Equal(RefundStatus.Completed, r1.Status);
        }

        // Sub-case B: Paid online order cancelled while gateway refund fails -> cancellation STILL commits, refund marked Failed, alert fired
        var (order2, payment2Init, payment2Entity) = await PlaceOnlineOrderAndInitiateAsync(
            onlineFactory,
            customerClient,
            product.Id);

        Assert.Equal(
            HttpStatusCode.OK,
            (await SendSignedWebhookAsync(
                webhookClient,
                PaymentProvider.Paymob,
                new
                {
                    eventId = $"evt_paid_2_{Guid.NewGuid():N}",
                    providerOrderId = payment2Entity.ProviderOrderId,
                    providerTransactionId = $"sbx_txn_c2_{Guid.NewGuid():N}",
                    success = true,
                    amount = payment2Entity.Amount,
                    currency = "EGP"
                })).StatusCode);

        gatewayState.ShouldFailRefund = true;
        realtimeSpy.DispatchAlerts.Clear();

        var cancel2Res = await customerClient.PostAsJsonAsync(
            $"/api/v1/orders/{order2.Id}/cancel",
            new CancelOrderDto(CancelReasonCode.CustomerChangedMind, "Gateway will fail refund"),
            Json);
        Assert.Equal(HttpStatusCode.OK, cancel2Res.StatusCode);

        await using (var scope = onlineFactory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var o2Db = await db.Orders.AsNoTracking().FirstAsync(o => o.Id == order2.Id);
            Assert.Equal(OrderStatus.Cancelled, o2Db.Status);

            var p2Db = await db.Payments.Include(p => p.Refunds).AsNoTracking().FirstAsync(p => p.Id == payment2Init.PaymentId);
            Assert.Equal(PaymentStatus.Captured, p2Db.Status);
            var r2 = Assert.Single(p2Db.Refunds, r => !r.IsDeleted);
            Assert.Equal(RefundStatus.Failed, r2.Status);
        }

        var alert = Assert.Single(realtimeSpy.DispatchAlerts, a => a.OrderId == order2.Id);
        Assert.Contains("Manual refund required", alert.Reason, StringComparison.OrdinalIgnoreCase);
    }

    private Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program> CreateOnlinePaymentsFactory(RecordingRealtimeNotifier realtimeSpy)
    {
        return factory.WithWebHostBuilder(builder =>
        {
            builder.UseSetting("Payments:OnlinePaymentsEnabled", "true");
            builder.UseSetting("Payments:WebhookSecret", TestWebhookSecret);
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<IRealtimeNotifier>();
                services.AddSingleton<IRealtimeNotifier>(realtimeSpy);
            });
        });
    }

    private static async Task EnsureOnlinePaymentsEnabledSettingAsync(IServiceProvider services)
    {
        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
        var setting = await db.SystemSettings.FirstOrDefaultAsync(s => s.Key == "Payments:OnlinePaymentsEnabled");
        if (setting is null)
        {
            db.SystemSettings.Add(new SystemSetting
            {
                Key = "Payments:OnlinePaymentsEnabled",
                Value = "true",
                Type = "bool",
                Description = "Online payments integration test override"
            });
        }
        else
        {
            setting.Value = "true";
        }

        await db.SaveChangesAsync();
    }

    private static HttpClient CreateAuthenticatedClient(
        Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program> webFactory,
        string accessToken)
    {
        var client = webFactory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        return client;
    }

    private static async Task<LoginResponseDto> LoginAsync(
        Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program> webFactory,
        string identifier,
        string password)
    {
        using var anon = webFactory.CreateClient();
        var res = await anon.PostAsJsonAsync(
            "/api/v1/auth/login/password",
            new LoginRequestDto(identifier, password, "PaymentIntegrationTests"),
            Json);

        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var dto = await res.Content.ReadFromJsonAsync<LoginResponseDto>(Json);
        Assert.NotNull(dto?.Tokens?.AccessToken);
        return dto!;
    }

    private static async Task<(Guid CustomerProfileId, string AccessToken)> EnsureCustomerAndLoginAsync(
        Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program> webFactory,
        string e164Phone,
        string password)
    {
        Guid customerId;
        await using (var scope = webFactory.Services.CreateAsyncScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var existing = await userManager.Users.FirstOrDefaultAsync(u => u.PhoneNumber == e164Phone);
            if (existing is null)
            {
                existing = new AppUser
                {
                    FullName = $"Payment Customer {e164Phone[^4..]}",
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
                customerId = await db.CustomerProfiles
                    .Where(c => c.UserId == existing.Id)
                    .Select(c => c.Id)
                    .FirstAsync();
            }
        }

        var login = await LoginAsync(webFactory, e164Phone, password);
        return (customerId, login.Tokens!.AccessToken);
    }

    private static async Task<string> EnsureUserWithRoleAndLoginAsync(
        Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program> webFactory,
        string e164Phone,
        string password,
        string roleName)
    {
        await using (var scope = webFactory.Services.CreateAsyncScope())
        {
            var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
            var existing = await userManager.Users.FirstOrDefaultAsync(u => u.PhoneNumber == e164Phone);
            if (existing is null)
            {
                existing = new AppUser
                {
                    FullName = $"Test {roleName}",
                    PhoneNumber = e164Phone,
                    PhoneNumberConfirmed = true,
                    UserName = e164Phone,
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                Assert.True((await userManager.CreateAsync(existing, password)).Succeeded);
                await userManager.AddToRoleAsync(existing, roleName);
            }
        }

        var login = await LoginAsync(webFactory, e164Phone, password);
        return login.Tokens!.AccessToken;
    }

    private static async Task<Guid> SeedCapturedOnlinePaymentAsync(
        NawlyDbContext db,
        Guid customerProfileId,
        Guid storeId,
        decimal amount,
        string providerTxnId)
    {
        var now = DateTimeOffset.UtcNow;
        var order = Order.CreateNew(
            $"NW-PAY-{Guid.NewGuid():N}"[..16],
            customerProfileId,
            storeId,
            PaymentMethod.Card,
            FulfilmentType.Pickup,
            Guid.NewGuid(),
            now,
            customerProfileId);

        order.Subtotal = amount;
        order.Total = amount;
        order.Currency = "EGP";
        order.CustomerName = "Refund Seed Customer";
        order.CustomerPhone = "+201099990101";
        order.AddressLabel = "Pickup";
        order.AreaName = "Pickup";
        order.AddressDescription = "Pickup";
        order.ConfirmOnlinePayment(now);

        var payment = new Payment
        {
            OrderId = order.Id,
            Method = PaymentMethod.Card,
            Provider = PaymentProvider.Paymob,
            ProviderOrderId = $"sbx_ord_{Guid.NewGuid():N}",
            ProviderTransactionId = providerTxnId,
            Amount = amount,
            Currency = "EGP",
            Status = PaymentStatus.Captured,
            IdempotencyKey = Guid.NewGuid(),
            InitiatedAt = now,
            CompletedAt = now
        };

        db.Orders.Add(order);
        db.Payments.Add(payment);
        await db.SaveChangesAsync();
        return payment.Id;
    }

    private static async Task<ProductDto> EnsureOpenStoreAndProductAsync(
        Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program> webFactory,
        decimal price)
    {
        var storeLogin = await LoginAsync(webFactory, "01000000010", "NawlyDemo@2026!");
        using var storeClient = CreateAuthenticatedClient(webFactory, storeLogin.Tokens!.AccessToken);

        await storeClient.PostAsync("/api/v1/store-portal/resume", null);

        var open24Hours = Enum.GetValues<DayOfWeek>()
            .Select(day => new StoreOpeningHourDto(day, new TimeOnly(0, 0), new TimeOnly(23, 59), CrossesMidnight: false))
            .ToList();
        var hoursRes = await storeClient.PutAsJsonAsync("/api/v1/store-portal/opening-hours", open24Hours, Json);
        Assert.Equal(HttpStatusCode.NoContent, hoursRes.StatusCode);

        var menu = await storeClient.GetFromJsonAsync<StoreMenuDto>("/api/v1/store-portal/menu", Json);
        var categoryId = menu!.Categories[0].Id;

        var prodRes = await storeClient.PostAsJsonAsync(
            "/api/v1/store-portal/menu/products",
            new UpsertProductDto(
                categoryId,
                $"Online Test Item {Guid.NewGuid():N}"[..24],
                "صنف أونلاين",
                "Integration test online payment product",
                "منتج اختبار",
                null,
                price,
                null,
                true,
                50,
                $"SKU-ONL-{Guid.NewGuid():N}"[..16],
                null,
                10,
                1),
            Json);
        Assert.Equal(HttpStatusCode.Created, prodRes.StatusCode);
        return (await prodRes.Content.ReadFromJsonAsync<ProductDto>(Json))!;
    }

    private static async Task<(OrderDetailsDto Order, InitiatePaymentResponseDto PaymentInit, Payment PaymentEntity)> PlaceOnlineOrderAndInitiateAsync(
        Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program> webFactory,
        HttpClient customerClient,
        Guid productId)
    {
        var cartRes = await customerClient.PostAsJsonAsync(
            "/api/v1/cart/items",
            new UpsertCartItemDto(productId, 1, null, [], true),
            Json);
        Assert.Equal(HttpStatusCode.OK, cartRes.StatusCode);

        var placeKey = Guid.NewGuid();
        var placeReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/orders")
        {
            Content = JsonContent.Create(
                new PlaceOrderRequestDto(null, FulfilmentType.Pickup, PaymentMethod.Card, null, null, false, placeKey),
                options: Json)
        };
        placeReq.Headers.Add("Idempotency-Key", placeKey.ToString());
        var placeRes = await customerClient.SendAsync(placeReq);
        Assert.Equal(HttpStatusCode.Created, placeRes.StatusCode);
        var order = (await placeRes.Content.ReadFromJsonAsync<OrderDetailsDto>(Json))!;

        var initReq = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/payments/orders/{order.Id}/initiate");
        initReq.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
        var initRes = await customerClient.SendAsync(initReq);
        Assert.Equal(HttpStatusCode.OK, initRes.StatusCode);
        var initDto = (await initRes.Content.ReadFromJsonAsync<InitiatePaymentResponseDto>(Json))!;

        await using var scope = webFactory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
        var paymentEntity = await db.Payments.AsNoTracking().FirstAsync(p => p.Id == initDto.PaymentId);
        return (order, initDto, paymentEntity);
    }

    private static async Task<HttpResponseMessage> SendSignedWebhookAsync(
        HttpClient client,
        PaymentProvider provider,
        object payload)
    {
        var rawJson = JsonSerializer.Serialize(payload, Json);
        var signature = ComputeHmacSha256Hex(rawJson, TestWebhookSecret);

        var req = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/webhooks/payments/{provider}")
        {
            Content = new StringContent(rawJson, Encoding.UTF8, "application/json")
        };
        req.Headers.Add("X-Signature", signature);
        return await client.SendAsync(req);
    }

    private static string ComputeHmacSha256Hex(string payload, string secret)
    {
        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(secret));
        return Convert.ToHexStringLower(hmac.ComputeHash(Encoding.UTF8.GetBytes(payload)));
    }

    private static async Task<string?> ReadProblemCodeAsync(HttpResponseMessage response)
    {
        var raw = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(raw);
        if (doc.RootElement.TryGetProperty("code", out var codeProp))
            return codeProp.GetString();

        return doc.RootElement.TryGetProperty("title", out var titleProp)
            ? titleProp.GetString()
            : null;
    }

    private sealed class RecordingRealtimeNotifier : IRealtimeNotifier
    {
        public ConcurrentQueue<(Guid OrderId, string Reason)> DispatchAlerts { get; } = new();

        public Task NotifyOrderStatusChangedAsync(Guid orderId, Guid customerId, Guid storeId, OrderStatus status, DateTimeOffset? estimatedDeliveryAt, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyNewOrderAsync(Guid storeId, OrderSummaryDto order, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyCourierAssignedAsync(Guid orderId, Guid courierId, string courierFirstName, string maskedPhone, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyCourierLocationAsync(Guid orderId, double latitude, double longitude, DateTimeOffset recordedAt, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyDeliveryOfferAsync(Guid courierId, DeliveryOfferDto offer, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyOfferExpiredOrTakenAsync(Guid courierId, Guid offerId, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyDispatchAlertAsync(Guid orderId, string reason, CancellationToken ct = default)
        {
            DispatchAlerts.Enqueue((orderId, reason));
            return Task.CompletedTask;
        }
        public Task NotifyStoreAvailabilityChangedAsync(StoreAvailabilityChangedDto update, CancellationToken ct = default) => Task.CompletedTask;
        public Task NotifyProductAvailabilityChangedAsync(ProductAvailabilityChangedDto update, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class GatewayFailureControl
    {
        public bool ShouldFailRefund { get; set; }
    }

    private sealed class ControllablePaymentGateway(
        SandboxPaymentGateway inner,
        GatewayFailureControl control) : IPaymentGateway
    {
        public Task<Result<GatewayIntentionResult>> CreateIntentionAsync(GatewayIntentionRequest request, CancellationToken ct = default)
            => inner.CreateIntentionAsync(request, ct);

        public bool VerifyWebhookSignature(string rawPayload, IReadOnlyDictionary<string, string> headers)
            => inner.VerifyWebhookSignature(rawPayload, headers);

        public Task<Result<GatewayTransactionStatus>> GetTransactionStatusAsync(string providerOrderId, CancellationToken ct = default)
            => inner.GetTransactionStatusAsync(providerOrderId, ct);

        public Task<Result<GatewayRefundResult>> RefundAsync(string providerTransactionId, decimal amount, string reason, CancellationToken ct = default)
        {
            if (control.ShouldFailRefund)
            {
                return Task.FromResult(Result.Failure<GatewayRefundResult>(
                    Error.Unprocessable("payment.gateway_refund_failed", "Simulated payment gateway refund failure.")));
            }

            return inner.RefundAsync(providerTransactionId, amount, reason, ct);
        }
    }
}
