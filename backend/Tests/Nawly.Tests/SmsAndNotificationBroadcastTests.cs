using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Notification;
using Nawly.Domain.Contracts;
using Nawly.Domain.Contracts.GenericReposPattern;
using Nawly.Domain.Contracts.SpecificationPattern;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Models.Catalog;
using Nawly.Domain.Models.Identity;
using Nawly.Domain.Models.Platform;
using Nawly.Persistence.Adapters;
using Nawly.Services.ServicesImplementation.Notification;
using Nawly.Services.ServicesImplementation.Notification.StrategyPattern;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Notification;
using Nawly.Shared.EnumHelper.NotificationEnums;
using Nawly.Shared.EnumHelper.StoreEnums;
using Nawly.Shared.EnumHelper.UserEnums;
using NotificationEntity = Nawly.Domain.Models.Engagement.Notification;

namespace Nawly.Tests;

public sealed class SmsAndNotificationBroadcastTests
{
    [Fact]
    public void HttpSmsSender_BuildLocalizedMessage_PreservesOtpTemplate_AndFormatsTitleAndBody()
    {
        var otpMsg = HttpSmsSender.BuildLocalizedMessage(
            "Login",
            new Dictionary<string, string>
            {
                ["code"] = "482910",
                ["title"] = "Ignored",
                ["body"] = "Ignored"
            });
        Assert.Contains("482910", otpMsg);
        Assert.Contains("كود التحقق الخاص بك", otpMsg);

        var titledBodyMsg = HttpSmsSender.BuildLocalizedMessage(
            nameof(NotificationType.SystemBroadcast),
            new Dictionary<string, string>
            {
                ["title"] = "إشعار هام",
                ["body"] = "يتم توصيل طلبك الآن"
            });
        Assert.Equal("إشعار هام: يتم توصيل طلبك الآن", titledBodyMsg);

        var bodyOnlyMsg = HttpSmsSender.BuildLocalizedMessage(
            nameof(NotificationType.OrderDelivered),
            new Dictionary<string, string>
            {
                ["title"] = "   ",
                ["body"] = "تم تسليم طلبك"
            });
        Assert.Equal("تم تسليم طلبك", bodyOnlyMsg);

        var titleOnlyMsg = HttpSmsSender.BuildLocalizedMessage(
            nameof(NotificationType.SystemBroadcast),
            new Dictionary<string, string>
            {
                ["title"] = "تنبيه",
                ["body"] = ""
            });
        Assert.Equal("تنبيه", titleOnlyMsg);

        var fallbackMsg = HttpSmsSender.BuildLocalizedMessage(
            nameof(NotificationType.SystemBroadcast),
            new Dictionary<string, string>());
        Assert.Equal("إشعار من نوى (SystemBroadcast)", fallbackMsg);
    }

    [Fact]
    public async Task SmsNotificationStrategy_ThroughHttpSmsSender_SendsFormattedTitleAndBodyInJsonPayload()
    {
        var handler = new RecordingHttpMessageHandler();
        var clientFactory = new StubHttpClientFactory(() => new HttpClient(handler, disposeHandler: false));
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Sms:EndpointUrl"] = "https://sms.example.test/send",
                ["Sms:SenderId"] = "NAWLY",
                ["Sms:ApiKey"] = "test-api-key-123456"
            })
            .Build();

        var sender = new HttpSmsSender(clientFactory, config, NullLogger<HttpSmsSender>.Instance);
        var userId = Guid.NewGuid();
        var user = new AppUser
        {
            Id = userId,
            PhoneNumber = "+201011112222",
            FullName = "SMS Receiver",
            Status = UserStatus.Active
        };

        var unitOfWork = new FakeNotificationUnitOfWork([user]);
        var strategy = new SmsNotificationStrategy(unitOfWork, sender);

        var res = await strategy.SendAsync(
            userId,
            NotificationType.OrderAccepted,
            "Order Accepted",
            "Your order is being prepared.",
            null,
            CancellationToken.None);

        Assert.True(res.IsSuccess);
        Assert.NotNull(handler.LastRequestBody);
        Assert.Equal("Bearer", handler.LastAuthScheme);
        Assert.Equal("test-api-key-123456", handler.LastAuthParameter);

        using var doc = JsonDocument.Parse(handler.LastRequestBody!);
        Assert.Equal("+201011112222", doc.RootElement.GetProperty("recipient").GetString());
        Assert.Equal("OrderAccepted", doc.RootElement.GetProperty("templateId").GetString());
        Assert.Equal("Order Accepted: Your order is being prepared.", doc.RootElement.GetProperty("message").GetString());
    }

    [Fact]
    public async Task NotificationService_BroadcastAsync_TargetsExactRole_RespectsIsDeleted_AndRejectsInvalidRole()
    {
        var activeCustomer = new AppUser
        {
            Id = Guid.NewGuid(),
            FullName = "Active Customer",
            Status = UserStatus.Active,
            CustomerProfile = new CustomerProfile { UserId = Guid.Empty, IsDeleted = false }
        };
        activeCustomer.CustomerProfile.UserId = activeCustomer.Id;

        var deletedCustomer = new AppUser
        {
            Id = Guid.NewGuid(),
            FullName = "Deleted CustomerProfile",
            Status = UserStatus.Active,
            CustomerProfile = new CustomerProfile { UserId = Guid.Empty, IsDeleted = true }
        };
        deletedCustomer.CustomerProfile.UserId = deletedCustomer.Id;

        var activeCourier = new AppUser
        {
            Id = Guid.NewGuid(),
            FullName = "Active Courier",
            Status = UserStatus.Active,
            CourierProfile = new CourierProfile { UserId = Guid.Empty, IsDeleted = false }
        };
        activeCourier.CourierProfile.UserId = activeCourier.Id;

        var deletedCourier = new AppUser
        {
            Id = Guid.NewGuid(),
            FullName = "Deleted CourierProfile",
            Status = UserStatus.Active,
            CourierProfile = new CourierProfile { UserId = Guid.Empty, IsDeleted = true }
        };
        deletedCourier.CourierProfile.UserId = deletedCourier.Id;

        var activeStoreOwner = new AppUser
        {
            Id = Guid.NewGuid(),
            FullName = "Active StoreOwner",
            Status = UserStatus.Active,
            StoreStaffAssignments =
            [
                new StoreStaff { StoreId = Guid.NewGuid(), StoreRole = StoreRole.Owner, IsActive = true, IsDeleted = false }
            ]
        };

        var activeStoreStaff = new AppUser
        {
            Id = Guid.NewGuid(),
            FullName = "Active StoreStaff",
            Status = UserStatus.Active,
            StoreStaffAssignments =
            [
                new StoreStaff { StoreId = Guid.NewGuid(), StoreRole = StoreRole.OrderHandler, IsActive = true, IsDeleted = false }
            ]
        };

        var removedStoreStaff = new AppUser
        {
            Id = Guid.NewGuid(),
            FullName = "Removed StoreStaff",
            Status = UserStatus.Active,
            StoreStaffAssignments =
            [
                new StoreStaff { StoreId = Guid.NewGuid(), StoreRole = StoreRole.OrderHandler, IsActive = false, IsDeleted = true }
            ]
        };

        var activeAdminOps = new AppUser
        {
            Id = Guid.NewGuid(),
            FullName = "Active AdminOps",
            Status = UserStatus.Active
        };

        var suspendedAdminOps = new AppUser
        {
            Id = Guid.NewGuid(),
            FullName = "Suspended AdminOps",
            Status = UserStatus.Suspended
        };

        var activeAdminSuper = new AppUser
        {
            Id = Guid.NewGuid(),
            FullName = "Active AdminSuper",
            Status = UserStatus.Active
        };

        var allUsers = new[]
        {
            activeCustomer,
            deletedCustomer,
            activeCourier,
            deletedCourier,
            activeStoreOwner,
            activeStoreStaff,
            removedStoreStaff,
            activeAdminOps,
            suspendedAdminOps,
            activeAdminSuper
        };

        var usersByRole = new Dictionary<string, IList<AppUser>>(StringComparer.OrdinalIgnoreCase)
        {
            [RoleNames.Customer] = [activeCustomer, deletedCustomer],
            [RoleNames.Courier] = [activeCourier, deletedCourier],
            [RoleNames.StoreOwner] = [activeStoreOwner],
            [RoleNames.StoreStaff] = [activeStoreStaff, removedStoreStaff],
            [RoleNames.AdminOperations] = [activeAdminOps, suspendedAdminOps],
            [RoleNames.AdminSuper] = [activeAdminSuper]
        };

        var unitOfWork = new FakeNotificationUnitOfWork(allUsers);
        var userManager = CreateUserManager(usersByRole);
        var clock = new FixedClock(new DateTimeOffset(2026, 12, 2, 10, 0, 0, TimeSpan.Zero));
        var adminId = activeAdminSuper.Id;
        var sut = new NotificationService(
            unitOfWork,
            [],
            new StubCurrentUser(adminId, RoleNames.AdminSuper),
            clock,
            userManager,
            NullLogger<NotificationService>.Instance);

        async Task<IReadOnlyList<Guid>> RunBroadcastAsync(UserRole? role)
        {
            unitOfWork.Notifications.Clear();
            var res = await sut.BroadcastAsync(
                adminId,
                new BroadcastNotificationDto(role, "System Title", "System Body", NotificationChannelFlags.InApp),
                CancellationToken.None);
            Assert.True(res.IsSuccess);
            Assert.Equal(res.Value, unitOfWork.Notifications.Count);
            return unitOfWork.Notifications.Select(n => n.UserId).ToList();
        }

        // 1. StoreStaff targets ONLY active StoreStaff (never all users)
        Assert.Equal([activeStoreStaff.Id], await RunBroadcastAsync(UserRole.StoreStaff));

        // 2. StoreOwner targets ONLY active StoreOwner (never StoreStaff)
        Assert.Equal([activeStoreOwner.Id], await RunBroadcastAsync(UserRole.StoreOwner));

        // 3. AdminOperations targets ONLY active AdminOperations (excludes suspended AdminOps, AdminSuper, customers)
        Assert.Equal([activeAdminOps.Id], await RunBroadcastAsync(UserRole.AdminOperations));

        // 4. AdminFinance has no users -> 0 targets (never falls back to all active users)
        Assert.Empty(await RunBroadcastAsync(UserRole.AdminFinance));

        // 5. Courier & Customer exclude soft-deleted profiles (!IsDeleted)
        Assert.Equal([activeCourier.Id], await RunBroadcastAsync(UserRole.Courier));
        Assert.Equal([activeCustomer.Id], await RunBroadcastAsync(UserRole.Customer));

        // 6. Null TargetRole targets all active users (excludes suspended AdminOps)
        var allActiveTargets = await RunBroadcastAsync(null);
        Assert.Equal(allUsers.Count(u => u.Status == UserStatus.Active), allActiveTargets.Count);
        Assert.DoesNotContain(suspendedAdminOps.Id, allActiveTargets);

        // 7. Invalid enum value fails cleanly without persisting notifications
        unitOfWork.Notifications.Clear();
        var invalidRes = await sut.BroadcastAsync(
            adminId,
            new BroadcastNotificationDto((UserRole)999, "Bad", "Role", NotificationChannelFlags.InApp),
            CancellationToken.None);
        Assert.True(invalidRes.IsFailure);
        Assert.Equal("notification.invalid_target_role", invalidRes.Error.Code);
        Assert.Empty(unitOfWork.Notifications);
    }

    private static UserManager<AppUser> CreateUserManager(IReadOnlyDictionary<string, IList<AppUser>> usersByRole)
    {
        var store = new InMemoryUserRoleStore(usersByRole);
        return new UserManager<AppUser>(
            store,
            Options.Create(new IdentityOptions()),
            new PasswordHasher<AppUser>(),
            [],
            [],
            new UpperInvariantLookupNormalizer(),
            new IdentityErrorDescriber(),
            services: null!,
            NullLogger<UserManager<AppUser>>.Instance);
    }

    private sealed class RecordingHttpMessageHandler : HttpMessageHandler
    {
        public string? LastRequestBody { get; private set; }
        public string? LastAuthScheme { get; private set; }
        public string? LastAuthParameter { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            LastAuthScheme = request.Headers.Authorization?.Scheme;
            LastAuthParameter = request.Headers.Authorization?.Parameter;
            LastRequestBody = request.Content is not null
                ? await request.Content.ReadAsStringAsync(cancellationToken)
                : null;

            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"ok\":true}", Encoding.UTF8, "application/json")
            };
        }
    }

    private sealed class StubHttpClientFactory(Func<HttpClient> factory) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => factory();
    }

    private sealed class FakeNotificationUnitOfWork(IEnumerable<AppUser> users) : IUnitOfWork
    {
        private readonly InMemoryUsersRepo _users = new(users);
        private readonly InMemoryNotificationsRepo _notifications = new([]);
        private readonly InMemoryAuditLogsRepo _auditLogs = new();

        public List<NotificationEntity> Notifications => _notifications.Items;

        public IGenericRepo<TEntity, TKey> GetRepository<TEntity, TKey>() where TEntity : class, IEntity<TKey>
        {
            if (typeof(TEntity) == typeof(AppUser))
                return (IGenericRepo<TEntity, TKey>)(object)_users;
            if (typeof(TEntity) == typeof(NotificationEntity))
                return (IGenericRepo<TEntity, TKey>)(object)_notifications;
            if (typeof(TEntity) == typeof(AuditLog))
                return (IGenericRepo<TEntity, TKey>)(object)_auditLogs;

            throw new NotSupportedException($"Unexpected repository request for {typeof(TEntity).Name}.");
        }

        public Task<int> SaveChangesAsync(CancellationToken cancellationToken = default) => Task.FromResult(1);

        public Task<TResult> ExecuteInTransactionAsync<TResult>(
            Func<CancellationToken, Task<TResult>> operation,
            CancellationToken cancellationToken = default) where TResult : Result
            => operation(cancellationToken);

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private sealed class InMemoryUsersRepo(IEnumerable<AppUser> users) : IGenericRepo<AppUser, Guid>
    {
        private readonly List<AppUser> _users = users.ToList();

        public Task<IReadOnlyList<AppUser>> GetAllAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IReadOnlyList<AppUser>>(_users);

        public Task<IReadOnlyList<AppUser>> GetAllWithSpecAsync(ISpecifications<AppUser, Guid> specifications, CancellationToken cancellationToken = default)
        {
            if (specifications.Criteria is null)
                return Task.FromResult<IReadOnlyList<AppUser>>(_users);

            var predicate = specifications.Criteria.Compile();
            return Task.FromResult<IReadOnlyList<AppUser>>(_users.Where(predicate).ToList());
        }

        public Task<AppUser?> GetByIdAsync(Guid id, CancellationToken cancellationToken = default)
            => Task.FromResult(_users.FirstOrDefault(u => u.Id == id));

        public Task<AppUser?> GetByIdWithSpecAsync(ISpecifications<AppUser, Guid> specifications, CancellationToken cancellationToken = default)
        {
            if (specifications.Criteria is null)
                return Task.FromResult(_users.FirstOrDefault());

            var predicate = specifications.Criteria.Compile();
            return Task.FromResult(_users.FirstOrDefault(predicate));
        }

        public Task<int> GetCountAsync(ISpecifications<AppUser, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(0);
        public Task<bool> AnyAsync(ISpecifications<AppUser, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(false);
        public Task AddAsync(AppUser entity, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task AddRangeAsync(IEnumerable<AppUser> entities, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public void Update(AppUser entity) { }
        public void Delete(AppUser entity) { }
    }

    private sealed class InMemoryNotificationsRepo(List<NotificationEntity> items) : IGenericRepo<NotificationEntity, Guid>
    {
        public List<NotificationEntity> Items { get; } = items;

        public Task<IReadOnlyList<NotificationEntity>> GetAllAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IReadOnlyList<NotificationEntity>>(Items);

        public Task<IReadOnlyList<NotificationEntity>> GetAllWithSpecAsync(ISpecifications<NotificationEntity, Guid> specifications, CancellationToken cancellationToken = default)
            => Task.FromResult<IReadOnlyList<NotificationEntity>>(Items);

        public Task<NotificationEntity?> GetByIdAsync(Guid id, CancellationToken cancellationToken = default)
            => Task.FromResult(Items.FirstOrDefault(n => n.Id == id));

        public Task<NotificationEntity?> GetByIdWithSpecAsync(ISpecifications<NotificationEntity, Guid> specifications, CancellationToken cancellationToken = default)
            => Task.FromResult<NotificationEntity?>(null);

        public Task<int> GetCountAsync(ISpecifications<NotificationEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(Items.Count);
        public Task<bool> AnyAsync(ISpecifications<NotificationEntity, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(Items.Count > 0);
        public Task AddAsync(NotificationEntity entity, CancellationToken cancellationToken = default)
        {
            Items.Add(entity);
            return Task.CompletedTask;
        }
        public Task AddRangeAsync(IEnumerable<NotificationEntity> entities, CancellationToken cancellationToken = default)
        {
            Items.AddRange(entities);
            return Task.CompletedTask;
        }
        public void Update(NotificationEntity entity) { }
        public void Delete(NotificationEntity entity) => Items.Remove(entity);
    }

    private sealed class InMemoryAuditLogsRepo : IGenericRepo<AuditLog, Guid>
    {
        public Task<IReadOnlyList<AuditLog>> GetAllAsync(CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<AuditLog>>([]);
        public Task<IReadOnlyList<AuditLog>> GetAllWithSpecAsync(ISpecifications<AuditLog, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult<IReadOnlyList<AuditLog>>([]);
        public Task<AuditLog?> GetByIdAsync(Guid id, CancellationToken cancellationToken = default) => Task.FromResult<AuditLog?>(null);
        public Task<AuditLog?> GetByIdWithSpecAsync(ISpecifications<AuditLog, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult<AuditLog?>(null);
        public Task<int> GetCountAsync(ISpecifications<AuditLog, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(0);
        public Task<bool> AnyAsync(ISpecifications<AuditLog, Guid> specifications, CancellationToken cancellationToken = default) => Task.FromResult(false);
        public Task AddAsync(AuditLog entity, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public Task AddRangeAsync(IEnumerable<AuditLog> entities, CancellationToken cancellationToken = default) => Task.CompletedTask;
        public void Update(AuditLog entity) { }
        public void Delete(AuditLog entity) { }
    }

    private sealed class InMemoryUserRoleStore(IReadOnlyDictionary<string, IList<AppUser>> usersByRole)
        : IUserRoleStore<AppUser>
    {
        public Task<IList<AppUser>> GetUsersInRoleAsync(string roleName, CancellationToken cancellationToken)
            => Task.FromResult<IList<AppUser>>(usersByRole.TryGetValue(roleName, out var list) ? [.. list] : []);

        public Task AddToRoleAsync(AppUser user, string roleName, CancellationToken cancellationToken) => throw new NotImplementedException();
        public Task RemoveFromRoleAsync(AppUser user, string roleName, CancellationToken cancellationToken) => throw new NotImplementedException();
        public Task<IList<string>> GetRolesAsync(AppUser user, CancellationToken cancellationToken) => throw new NotImplementedException();
        public Task<bool> IsInRoleAsync(AppUser user, string roleName, CancellationToken cancellationToken) => throw new NotImplementedException();
        public Task<string> GetUserIdAsync(AppUser user, CancellationToken cancellationToken) => Task.FromResult(user.Id.ToString());
        public Task<string?> GetUserNameAsync(AppUser user, CancellationToken cancellationToken) => Task.FromResult(user.UserName);
        public Task SetUserNameAsync(AppUser user, string? userName, CancellationToken cancellationToken) => throw new NotImplementedException();
        public Task<string?> GetNormalizedUserNameAsync(AppUser user, CancellationToken cancellationToken) => Task.FromResult(user.NormalizedUserName);
        public Task SetNormalizedUserNameAsync(AppUser user, string? normalizedName, CancellationToken cancellationToken) => throw new NotImplementedException();
        public Task<IdentityResult> CreateAsync(AppUser user, CancellationToken cancellationToken) => throw new NotImplementedException();
        public Task<IdentityResult> UpdateAsync(AppUser user, CancellationToken cancellationToken) => throw new NotImplementedException();
        public Task<IdentityResult> DeleteAsync(AppUser user, CancellationToken cancellationToken) => throw new NotImplementedException();
        public Task<AppUser?> FindByIdAsync(string userId, CancellationToken cancellationToken) => throw new NotImplementedException();
        public Task<AppUser?> FindByNameAsync(string normalizedUserName, CancellationToken cancellationToken) => throw new NotImplementedException();
        public void Dispose() { }
    }

    private sealed class StubCurrentUser(Guid userId, params string[] roles) : ICurrentUser
    {
        public Guid? UserId => userId;
        public Guid? StoreId => null;
        public IReadOnlyCollection<string> Roles => roles;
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
