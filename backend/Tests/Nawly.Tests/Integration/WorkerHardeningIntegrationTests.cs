using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Domain.Events;
using Nawly.Domain.Models.Delivery;
using Nawly.Domain.Models.Identity;
using Nawly.Domain.Models.Platform;
using Nawly.Persistence.Contexts;
using Nawly.Persistence.Interceptors;
using Nawly.Shared.Common.Configuration;
using Nawly.Shared.EnumHelper.DeliveryEnums;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.UserEnums;
using Nawly.Web.Workers;
using OrderEntity = Nawly.Domain.Models.Ordering.Order;

namespace Nawly.Tests.Integration;

public sealed class WorkerHardeningIntegrationTests(NawlyApiFactory factory)
    : IClassFixture<NawlyApiFactory>
{
    [Fact]
    public async Task OutboxProcessorWorker_Respects15SecondDefaultGraceWindow_AndHonorsBypassFlag()
    {
        Assert.Equal(TimeSpan.FromSeconds(15), OutboxProcessorWorker.DefaultGraceWindow);

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var store = await db.Stores.AsNoTracking().FirstAsync(s => !s.IsDeleted);
            var customer = await db.CustomerProfiles.AsNoTracking().FirstAsync(c => !c.IsDeleted);
            var orderId = await db.Orders.AsNoTracking().Where(o => !o.IsDeleted).Select(o => o.Id).FirstOrDefaultAsync();
            if (orderId == Guid.Empty)
            {
                var createdOrder = new OrderEntity
                {
                    OrderNumber = $"NWL-OUTBOX-{Guid.NewGuid():N}"[..20],
                    CustomerId = customer.Id,
                    StoreId = store.Id,
                    CustomerName = "Outbox Test Customer",
                    CustomerPhone = "+201000000020",
                    AddressLabel = "Home",
                    AreaName = "Nawa",
                    AddressDescription = "Main St",
                    Total = 50m,
                    Subtotal = 50m,
                    IdempotencyKey = Guid.NewGuid()
                };
                db.Orders.Add(createdOrder);
                orderId = createdOrder.Id;
            }

            // Occurred 5 seconds ago: outside the old 2s window, but still inside the new 15s grace window.
            var evt = new OrderAcceptedEvent(orderId, store.Id, customer.Id, 15);
            var recentEventId = evt.EventId;
            var fiveSecondsAgo = DateTimeOffset.UtcNow.AddSeconds(-5);
            db.OutboxMessages.Add(new OutboxMessage
            {
                Id = recentEventId,
                Type = nameof(OrderAcceptedEvent),
                PayloadJson = JsonSerializer.Serialize<object>(evt),
                OccurredAt = fiveSecondsAgo,
                CreatedAt = fiveSecondsAgo
            });
            await db.SaveChangesAsync();

            var worker = new OutboxProcessorWorker(
                scope.ServiceProvider.GetRequiredService<IServiceScopeFactory>(),
                NullLogger<OutboxProcessorWorker>.Instance);

            // Default poll must NOT prematurely pick up a 5-second-old message
            await worker.ProcessPendingOutboxMessagesAsync(CancellationToken.None, bypassGraceWindow: false);
            var afterNormalPoll = await db.OutboxMessages.AsNoTracking().FirstAsync(m => m.Id == recentEventId);
            Assert.Null(afterNormalPoll.ProcessedAt);

            // Bypassing grace window picks it up cleanly
            await worker.ProcessPendingOutboxMessagesAsync(CancellationToken.None, bypassGraceWindow: true);
            var afterBypass = await db.OutboxMessages.AsNoTracking().FirstAsync(m => m.Id == recentEventId);
            Assert.NotNull(afterBypass.ProcessedAt);
        }
    }

    [Fact]
    public async Task DispatchEscalationWorker_AtomicExpiration_DoesNotOverwriteAlreadyAcceptedOffer()
    {
        Guid orderId;
        Guid deliveryId;
        Guid expiredPendingOfferId;
        Guid alreadyAcceptedOfferId;

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var store = await db.Stores.AsNoTracking().FirstAsync(s => !s.IsDeleted);
            var customer = await db.CustomerProfiles.AsNoTracking().FirstAsync(c => !c.IsDeleted);
            var couriers = await db.CourierProfiles.AsNoTracking().Where(c => !c.IsDeleted).Take(3).ToListAsync();
            if (couriers.Count < 2)
            {
                var userManager = scope.ServiceProvider.GetRequiredService<UserManager<AppUser>>();
                var secondUser = new AppUser
                {
                    FullName = "Second Escalation Courier",
                    PhoneNumber = "+201077770095",
                    PhoneNumberConfirmed = true,
                    UserName = "+201077770095",
                    Status = UserStatus.Active,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                Assert.True((await userManager.CreateAsync(secondUser, "CourierEsc@2026!")).Succeeded);
                Assert.True((await userManager.AddToRoleAsync(secondUser, RoleNames.Courier)).Succeeded);

                var secondCourier = new CourierProfile
                {
                    UserId = secondUser.Id,
                    Status = CourierStatus.Approved,
                    VehicleType = VehicleType.Motorcycle,
                    NationalIdImageRef = "courier-kyc/esc2.png",
                    IsOnline = true,
                    CreatedAt = DateTimeOffset.UtcNow
                };
                db.CourierProfiles.Add(secondCourier);
                await db.SaveChangesAsync();
                couriers.Add(secondCourier);
            }

            var order = new OrderEntity
            {
                OrderNumber = $"NWL-ESC-{Guid.NewGuid():N}"[..20],
                CustomerId = customer.Id,
                StoreId = store.Id,
                CustomerName = "Escalation Test Customer",
                CustomerPhone = "+201000000020",
                AddressLabel = "Home",
                AreaName = "Nawa",
                AddressDescription = "Main St",
                Total = 75m,
                Subtotal = 75m,
                IdempotencyKey = Guid.NewGuid()
            };
            db.Orders.Add(order);
            orderId = order.Id;

            var delivery = new Nawly.Domain.Models.Delivery.Delivery
            {
                OrderId = order.Id,
                DistanceKm = 2.0,
                CourierPayout = 18m,
                CodAmount = 75m,
                CreatedAt = DateTimeOffset.UtcNow.AddMinutes(-5)
            };

            var expiredOffer = delivery.CreateOffer(couriers[0].Id, 1, DateTimeOffset.UtcNow.AddMinutes(-4), TimeSpan.FromMinutes(2));
            var acceptedOffer = delivery.CreateOffer(couriers[1].Id, 1, DateTimeOffset.UtcNow.AddMinutes(-4), TimeSpan.FromMinutes(2));
            acceptedOffer.Response = DeliveryOfferResponse.Accepted;
            acceptedOffer.RespondedAt = DateTimeOffset.UtcNow.AddSeconds(-30);

            // Keep a third valid future offer so the worker focuses on expiring expiredOffer without creating wave 2 noise
            _ = delivery.CreateOffer(couriers.Count > 2 ? couriers[2].Id : couriers[0].Id, 1, DateTimeOffset.UtcNow, TimeSpan.FromMinutes(10));

            deliveryId = delivery.Id;
            expiredPendingOfferId = expiredOffer.Id;
            alreadyAcceptedOfferId = acceptedOffer.Id;

            db.Deliveries.Add(delivery);
            await db.SaveChangesAsync();
        }

        await using (var runScope = factory.Services.CreateAsyncScope())
        {
            var worker = new DispatchEscalationWorker(
                runScope.ServiceProvider.GetRequiredService<IServiceScopeFactory>(),
                runScope.ServiceProvider.GetRequiredService<IOptions<NawlyOperationalOptions>>(),
                NullLogger<DispatchEscalationWorker>.Instance);

            await worker.ProcessPendingDispatchesAsync(CancellationToken.None);
        }

        await using (var verifyScope = factory.Services.CreateAsyncScope())
        {
            var db = verifyScope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            var expiredAfter = await db.DeliveryOffers.AsNoTracking().FirstAsync(o => o.Id == expiredPendingOfferId);
            var acceptedAfter = await db.DeliveryOffers.AsNoTracking().FirstAsync(o => o.Id == alreadyAcceptedOfferId);

            Assert.Equal(DeliveryOfferResponse.Expired, expiredAfter.Response);
            Assert.Equal(DeliveryOfferResponse.Accepted, acceptedAfter.Response);

            // Clean up test rows so other suite queries don't pick them up
            await db.DeliveryOffers.Where(o => o.DeliveryId == deliveryId).ExecuteDeleteAsync();
            await db.Deliveries.Where(d => d.Id == deliveryId).ExecuteDeleteAsync();
            await db.Orders.Where(o => o.Id == orderId).ExecuteDeleteAsync();
        }
    }

    [Fact]
    public async Task AuditableAndSoftDeleteInterceptor_PreservesServiceAssignedUpdatedBy_WhenCurrentUserIsNull()
    {
        string connString;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            connString = db.Database.GetConnectionString()!;
        }

        var fixedNow = new DateTimeOffset(2026, 12, 2, 10, 30, 0, TimeSpan.Zero);
        var clock = new FixedClock(fixedNow);
        var optionsWithoutUser = new DbContextOptionsBuilder<NawlyDbContext>()
            .UseNpgsql(connString)
            .UseSnakeCaseNamingConvention()
            .AddInterceptors(new AuditableAndSoftDeleteInterceptor(clock, currentUser: null))
            .Options;

        var actorGuid = Guid.NewGuid();
        var optionsWithUser = new DbContextOptionsBuilder<NawlyDbContext>()
            .UseNpgsql(connString)
            .UseSnakeCaseNamingConvention()
            .AddInterceptors(new AuditableAndSoftDeleteInterceptor(clock, new StubCurrentUser(actorGuid)))
            .Options;

        var settingKey = $"AuditInterceptorTest:{Guid.NewGuid():N}";
        Guid settingId;

        await using (var dbNoUser = new NawlyDbContext(optionsWithoutUser))
        {
            var setting = new SystemSetting
            {
                Key = settingKey,
                Value = "v1",
                Type = "string",
                CreatedBy = "seed-actor"
            };
            dbNoUser.SystemSettings.Add(setting);
            await dbNoUser.SaveChangesAsync();
            settingId = setting.Id;
        }

        await using (var dbModifyNoUser = new NawlyDbContext(optionsWithoutUser))
        {
            var tracked = await dbModifyNoUser.SystemSettings.FirstAsync(s => s.Id == settingId);
            tracked.Value = "v2";
            tracked.UpdatedBy = "service-admin-actor";
            await dbModifyNoUser.SaveChangesAsync();
        }

        await using (var verifyModify = new NawlyDbContext(optionsWithoutUser))
        {
            var persisted = await verifyModify.SystemSettings.AsNoTracking().FirstAsync(s => s.Id == settingId);
            Assert.Equal("service-admin-actor", persisted.UpdatedBy);
        }

        await using (var dbWithUser = new NawlyDbContext(optionsWithUser))
        {
            var tracked = await dbWithUser.SystemSettings.FirstAsync(s => s.Id == settingId);
            tracked.Value = "v3";
            await dbWithUser.SaveChangesAsync();
        }

        await using (var verifyActor = new NawlyDbContext(optionsWithoutUser))
        {
            var persisted = await verifyActor.SystemSettings.AsNoTracking().FirstAsync(s => s.Id == settingId);
            Assert.Equal(actorGuid.ToString(), persisted.UpdatedBy);
        }

        await using (var dbDeleteNoUser = new NawlyDbContext(optionsWithoutUser))
        {
            var tracked = await dbDeleteNoUser.SystemSettings.FirstAsync(s => s.Id == settingId);
            tracked.UpdatedBy = "cleanup-actor";
            dbDeleteNoUser.SystemSettings.Remove(tracked);
            await dbDeleteNoUser.SaveChangesAsync();
        }

        await using (var verifyDelete = new NawlyDbContext(optionsWithoutUser))
        {
            var persisted = await verifyDelete.SystemSettings.IgnoreQueryFilters().AsNoTracking().FirstAsync(s => s.Id == settingId);
            Assert.True(persisted.IsDeleted);
            Assert.Equal("cleanup-actor", persisted.UpdatedBy);

            await verifyDelete.SystemSettings.IgnoreQueryFilters().Where(s => s.Id == settingId).ExecuteDeleteAsync();
        }
    }

    private sealed class StubCurrentUser(Guid userId) : ICurrentUser
    {
        public Guid? UserId => userId;
        public Guid? StoreId => null;
        public IReadOnlyCollection<string> Roles => [RoleNames.AdminSuper];
        public bool IsAuthenticated => true;
        public string? IpAddress => "127.0.0.1";
        public string? UserAgent => "NawlyTests";
        public string? CorrelationId => "test-corr";
        public bool HasRole(string role) => Roles.Contains(role, StringComparer.OrdinalIgnoreCase);
    }

    private sealed class FixedClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow => utcNow;
        public DateTimeOffset CairoNow => utcNow.ToOffset(TimeSpan.FromHours(2));
        public TimeOnly CairoLocalTime => TimeOnly.FromDateTime(CairoNow.DateTime);
        public DayOfWeek CairoDayOfWeek => CairoNow.DayOfWeek;
        public DateOnly CairoDate => DateOnly.FromDateTime(CairoNow.DateTime);
        public DateTimeOffset ToCairoTime(DateTimeOffset utcTime) => utcTime.ToOffset(TimeSpan.FromHours(2));
    }
}
