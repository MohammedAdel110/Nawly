using System.Security.Claims;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Configuration;
using Nawly.Domain.Models.Catalog;
using Nawly.Persistence.Adapters;
using Nawly.Services.Validators;
using Nawly.Shared.DTOs.Delivery;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;
using Nawly.Web.Hubs;
using OrderEntity = Nawly.Domain.Models.Ordering.Order;

namespace Nawly.Tests;

public sealed class SecurityAndDefenseHardeningTests
{
    [Fact]
    public void HttpSmsSender_ValidateConfiguration_RejectsHttpAndAcceptsHttps()
    {
        var httpConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Sms:EndpointUrl"] = "http://sms.provider.example.eg/v1/messages",
                ["Sms:ApiKey"] = "live_sms_api_key_998877665544332211"
            })
            .Build();

        var ex = Assert.Throws<InvalidOperationException>(() => HttpSmsSender.ValidateConfiguration(httpConfig));
        Assert.Contains("HTTPS", ex.Message, StringComparison.OrdinalIgnoreCase);

        var httpsConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Sms:EndpointUrl"] = "https://sms.provider.example.eg/v1/messages",
                ["Sms:ApiKey"] = "live_sms_api_key_998877665544332211"
            })
            .Build();

        HttpSmsSender.ValidateConfiguration(httpsConfig);

        var placeholderKeyConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Sms:EndpointUrl"] = "https://sms.provider.example.eg/v1/messages",
                ["Sms:ApiKey"] = "CHANGE_ME"
            })
            .Build();

        Assert.Throws<InvalidOperationException>(() => HttpSmsSender.ValidateConfiguration(placeholderKeyConfig));
    }

    [Fact]
    public void Product_ValidateSelectedOptions_DeduplicatesOptionIdsAgainstMinSelect()
    {
        var groupId = Guid.NewGuid();
        var optA = new ProductOption { Id = Guid.NewGuid(), GroupId = groupId, Name = "Cheese", NameAr = "جبنة", IsAvailable = true };
        var optB = new ProductOption { Id = Guid.NewGuid(), GroupId = groupId, Name = "Olives", NameAr = "زيتون", IsAvailable = true };
        var group = new ProductOptionGroup
        {
            Id = groupId,
            Name = "Toppings",
            NameAr = "إضافات",
            IsRequired = true,
            MinSelect = 2,
            MaxSelect = 3,
            Options = [optA, optB]
        };

        var product = new Product
        {
            Id = Guid.NewGuid(),
            Name = "Custom Pizza",
            NameAr = "بيتزا",
            Price = 100m,
            IsAvailable = true,
            OptionGroups = [group]
        };

        // Supplying the same option twice must NOT satisfy MinSelect = 2
        var duplicateAttempt = product.ValidateSelectedOptions([optA.Id, optA.Id]);
        Assert.True(duplicateAttempt.IsFailure);
        Assert.Equal("cart.option_group_min", duplicateAttempt.Error.Code);

        // Two distinct valid options pass
        var twoDistinct = product.ValidateSelectedOptions([optA.Id, optB.Id]);
        Assert.True(twoDistinct.IsSuccess);

        // Duplicate plus second distinct option yields 2 distinct options -> passes
        var duplicatePlusDistinct = product.ValidateSelectedOptions([optA.Id, optA.Id, optB.Id]);
        Assert.True(duplicatePlusDistinct.IsSuccess);
    }

    [Fact]
    public void ConfirmDeliveryCodeDtoValidator_ValidatesProofPhotoRefPathSafety()
    {
        var validator = new ConfirmDeliveryCodeDtoValidator();

        Assert.True(validator.Validate(new ConfirmDeliveryCodeDto("1234", null, null)).IsValid);
        Assert.True(validator.Validate(new ConfirmDeliveryCodeDto("1234", null, "")).IsValid);
        Assert.True(validator.Validate(new ConfirmDeliveryCodeDto("1234", 50m, "deliveries/2026/05/proof.jpg")).IsValid);
        Assert.True(validator.Validate(new ConfirmDeliveryCodeDto("1234", 50m, "/uploads/deliveries/2026/05/proof.jpg")).IsValid);

        string[] invalidRefs =
        [
            "../secret.png",
            "deliveries/../secret.png",
            "deliveries\\..\\secret.png",
            "/uploads/catalog/item.png",
            "https://evil.example/img.png",
            "deliveries/",
            "/uploads/deliveries/",
            "   ",
            "deliveries/" + new string('a', 300) + ".jpg"
        ];

        foreach (var badRef in invalidRefs)
        {
            var result = validator.Validate(new ConfirmDeliveryCodeDto("1234", 50m, badRef));
            Assert.False(result.IsValid, $"Expected invalid ProofPhotoRef '{badRef}' to be rejected.");
        }
    }

    [Fact]
    public async Task StoreCatalogHub_JoinStore_ValidatesKeyAndCapsGroupsPerConnection()
    {
        var connId = $"catalog-conn-{Guid.NewGuid():N}";
        var groupManager = new SpyGroupManager();
        var hub = new StoreCatalogHub
        {
            Context = new StubHubCallerContext(connId),
            Groups = groupManager
        };

        try
        {
            string?[] invalidKeys =
            [
                null,
                "",
                "   ",
                "store/../../secret",
                "store with spaces",
                "store:colon",
                new string('a', StoreCatalogHub.MaxStoreKeyLength + 1)
            ];

            foreach (var badKey in invalidKeys)
            {
                await Assert.ThrowsAsync<HubException>(() => hub.JoinStore(badKey));
            }

            Assert.Empty(groupManager.Added);

            // Joining MaxGroupsPerConnection (20) distinct stores succeeds
            for (var i = 0; i < StoreCatalogHub.MaxGroupsPerConnection; i++)
            {
                await hub.JoinStore($"Store-Slug_{i}");
            }

            Assert.Equal(StoreCatalogHub.MaxGroupsPerConnection, groupManager.Added.Count);
            Assert.Contains((connId, "catalog-store:store-slug_0"), groupManager.Added);

            // Idempotent re-join of existing store succeeds even when at cap
            await hub.JoinStore("store-slug_0");

            // 21st distinct store group throws HubException
            await Assert.ThrowsAsync<HubException>(() => hub.JoinStore("store-slug-overflow"));

            // Leaving one group frees a slot
            await hub.LeaveStore("store-slug_0");
            Assert.Contains((connId, "catalog-store:store-slug_0"), groupManager.Removed);
            await hub.JoinStore("store-slug-21st");

            // Disconnecting clears all tracked groups for that connection
            await hub.OnDisconnectedAsync(null);
            await hub.JoinStore("fresh-after-disconnect");
        }
        finally
        {
            await hub.OnDisconnectedAsync(null);
        }
    }

    [Fact]
    public void Order_MarkFailed_AllowsReadyForPickupAndPickedUp_AndRejectsEarlierStatuses()
    {
        var actorId = Guid.NewGuid();
        var now = new DateTimeOffset(2026, 12, 2, 11, 0, 0, TimeSpan.Zero);

        var placed = OrderEntity.CreateNew("ORD-1", Guid.NewGuid(), Guid.NewGuid(), PaymentMethod.Cash, FulfilmentType.Delivery, Guid.NewGuid(), now);
        Assert.True(placed.MarkFailed(actorId, OrderActorRole.Admin, CancelReasonCode.AdminIntervention, "Early fail", now).IsFailure);

        var preparing = OrderEntity.CreateNew("ORD-2", Guid.NewGuid(), Guid.NewGuid(), PaymentMethod.Cash, FulfilmentType.Delivery, Guid.NewGuid(), now);
        Assert.True(preparing.Accept(actorId, 15, 10, now.AddMinutes(1)).IsSuccess);
        Assert.True(preparing.StartPreparing(actorId, now.AddMinutes(2)).IsSuccess);
        Assert.True(preparing.MarkFailed(actorId, OrderActorRole.Admin, CancelReasonCode.AdminIntervention, "Prep fail", now.AddMinutes(3)).IsFailure);

        var ready = OrderEntity.CreateNew("ORD-3", Guid.NewGuid(), Guid.NewGuid(), PaymentMethod.Cash, FulfilmentType.Delivery, Guid.NewGuid(), now);
        Assert.True(ready.Accept(actorId, 15, 10, now.AddMinutes(1)).IsSuccess);
        Assert.True(ready.MarkReadyForPickup(actorId, now.AddMinutes(5)).IsSuccess);
        Assert.True(ready.MarkFailed(actorId, OrderActorRole.Courier, CancelReasonCode.CustomerUnreachable, "No show", now.AddMinutes(10)).IsSuccess);
        Assert.Equal(OrderStatus.Failed, ready.Status);

        var pickedUp = OrderEntity.CreateNew("ORD-4", Guid.NewGuid(), Guid.NewGuid(), PaymentMethod.Cash, FulfilmentType.Delivery, Guid.NewGuid(), now);
        Assert.True(pickedUp.Accept(actorId, 15, 10, now.AddMinutes(1)).IsSuccess);
        Assert.True(pickedUp.MarkReadyForPickup(actorId, now.AddMinutes(5)).IsSuccess);
        Assert.True(pickedUp.MarkPickedUp(actorId, OrderActorRole.Courier, Guid.NewGuid(), now.AddMinutes(8)).IsSuccess);
        Assert.True(pickedUp.MarkFailed(actorId, OrderActorRole.Courier, CancelReasonCode.CourierFault, "Damaged", now.AddMinutes(12)).IsSuccess);
        Assert.Equal(OrderStatus.Failed, pickedUp.Status);
    }

    private sealed class SpyGroupManager : IGroupManager
    {
        public List<(string ConnectionId, string GroupName)> Added { get; } = [];
        public List<(string ConnectionId, string GroupName)> Removed { get; } = [];

        public Task AddToGroupAsync(string connectionId, string groupName, CancellationToken cancellationToken = default)
        {
            Added.Add((connectionId, groupName));
            return Task.CompletedTask;
        }

        public Task RemoveFromGroupAsync(string connectionId, string groupName, CancellationToken cancellationToken = default)
        {
            Removed.Add((connectionId, groupName));
            return Task.CompletedTask;
        }
    }

    private sealed class StubHubCallerContext(string connectionId) : HubCallerContext
    {
        private readonly Dictionary<object, object?> _items = [];
        private readonly FeatureCollection _features = new();

        public override string ConnectionId => connectionId;
        public override string? UserIdentifier => null;
        public override ClaimsPrincipal? User => new(new ClaimsIdentity());
        public override IDictionary<object, object?> Items => _items;
        public override IFeatureCollection Features => _features;
        public override CancellationToken ConnectionAborted => CancellationToken.None;
        public override void Abort() { }
    }
}
