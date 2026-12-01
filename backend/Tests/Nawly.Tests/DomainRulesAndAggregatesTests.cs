using Nawly.Domain.Models.Catalog;
using Nawly.Domain.Models.Finance;
using Nawly.Domain.Models.Ordering;
using Nawly.Domain.Models.Promotions;
using Nawly.Domain.ValueObjects;
using Nawly.Shared.EnumHelper.FinanceEnums;
using Nawly.Shared.EnumHelper.PromotionEnums;
using Nawly.Shared.EnumHelper.StoreEnums;

namespace Nawly.Tests;

public sealed class DomainRulesAndAggregatesTests
{
    private static readonly DateTimeOffset Now = new(2026, 11, 28, 12, 0, 0, TimeSpan.Zero);

    [Theory]
    [InlineData("01012345678", "+201012345678")]
    [InlineData("01198765432", "+201198765432")]
    [InlineData("01234567890", "+201234567890")]
    [InlineData("01554836549", "+201554836549")]
    [InlineData("+20 101 234 5678", "+201012345678")]
    [InlineData("00201234567890", "+201234567890")]
    [InlineData("201554836549", "+201554836549")]
    [InlineData("1012345678", "+201012345678")]
    public void PhoneNumber_ValidEgyptianFormats_NormalizeToE164(string raw, string expected)
    {
        var ok = PhoneNumber.TryParseEgyptianMobile(raw, out var parsed);

        Assert.True(ok);
        Assert.NotNull(parsed);
        Assert.Equal(expected, parsed!.Value);
        Assert.Contains("***", parsed.Mask());
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("01312345678")]
    [InlineData("01912345678")]
    [InlineData("0101234567")]
    [InlineData("010123456789")]
    [InlineData("+966501234567")]
    public void PhoneNumber_InvalidInputs_ReturnFalse(string raw)
    {
        var ok = PhoneNumber.TryParseEgyptianMobile(raw, out var parsed);

        Assert.False(ok);
        Assert.Null(parsed);
    }

    [Fact]
    public void Coupon_PercentageWithMaxCap_RespectsCapAndMinOrderAndLimits()
    {
        var storeId = Guid.NewGuid();
        var coupon = new Coupon
        {
            Code = "NAWA25",
            Type = CouponType.Percent,
            Value = 25m,
            MaxDiscount = 30m,
            MinOrderAmount = 100m,
            StartsAt = Now.AddDays(-1),
            EndsAt = Now.AddDays(7),
            UsageLimitTotal = 10,
            UsageLimitPerUser = 1,
            StoreId = storeId,
            IsActive = true
        };

        // 25% of 200 = 50, capped at MaxDiscount = 30
        var valid = coupon.CalculateDiscount(200m, 15m, storeId, totalRedemptions: 3, userRedemptions: 0, Now);
        Assert.True(valid.IsSuccess);
        Assert.Equal(30m, valid.Value);

        // Below minimum order
        var belowMin = coupon.CalculateDiscount(80m, 15m, storeId, 0, 0, Now);
        Assert.True(belowMin.IsFailure);
        Assert.Equal("coupon.min_order_not_met", belowMin.Error.Code);

        // Wrong store
        var wrongStore = coupon.CalculateDiscount(200m, 15m, Guid.NewGuid(), 0, 0, Now);
        Assert.True(wrongStore.IsFailure);
        Assert.Equal("coupon.store_mismatch", wrongStore.Error.Code);

        // User limit reached
        var userLimit = coupon.CalculateDiscount(200m, 15m, storeId, 3, userRedemptions: 1, Now);
        Assert.True(userLimit.IsFailure);
        Assert.Equal("coupon.user_limit_reached", userLimit.Error.Code);

        // Total usage limit reached
        var totalLimit = coupon.CalculateDiscount(200m, 15m, storeId, totalRedemptions: 10, 0, Now);
        Assert.True(totalLimit.IsFailure);
        Assert.Equal("coupon.usage_limit_reached", totalLimit.Error.Code);

        // Expired
        var expired = coupon.CalculateDiscount(200m, 15m, storeId, 0, 0, Now.AddDays(10));
        Assert.True(expired.IsFailure);
        Assert.Equal("coupon.expired", expired.Error.Code);
    }

    [Fact]
    public void Coupon_FixedAndFreeDelivery_NeverExceedApplicableAmount()
    {
        var storeId = Guid.NewGuid();
        var fixedCoupon = new Coupon
        {
            Code = "FLAT100",
            Type = CouponType.Fixed,
            Value = 100m,
            StartsAt = Now.AddHours(-1),
            EndsAt = Now.AddHours(5),
            IsActive = true
        };

        var cappedAtSubtotal = fixedCoupon.CalculateDiscount(65m, 15m, storeId, 0, 0, Now);
        Assert.True(cappedAtSubtotal.IsSuccess);
        Assert.Equal(65m, cappedAtSubtotal.Value);

        var freeDel = new Coupon
        {
            Code = "FREEDEL",
            Type = CouponType.FreeDelivery,
            Value = 0m,
            StartsAt = Now.AddHours(-1),
            EndsAt = Now.AddHours(5),
            IsActive = true
        };

        var delDiscount = freeDel.CalculateDiscount(120m, 18.50m, storeId, 0, 0, Now);
        Assert.True(delDiscount.IsSuccess);
        Assert.Equal(18.50m, delDiscount.Value);
    }

    [Fact]
    public void Store_IsCurrentlyOpen_HandlesRegularOvernightAndPauseCorrectly()
    {
        var store = new Store
        {
            Name = "Al-Aseel",
            NameAr = "الأصيل للمأكولات",
            Status = StoreStatus.Active,
            IsAcceptingOrders = true,
            OpeningHours =
            [
                new StoreOpeningHour
                {
                    DayOfWeek = DayOfWeek.Saturday,
                    OpensAt = new TimeOnly(18, 0),
                    ClosesAt = new TimeOnly(2, 0),
                    CrossesMidnight = true
                }
            ]
        };

        store.RefreshNormalizedSearchText();
        Assert.Contains("الاصيل", store.NormalizedSearchText);

        // Saturday 21:00 -> open
        Assert.True(store.IsCurrentlyOpen(new TimeOnly(21, 0), DayOfWeek.Saturday, Now));

        // Sunday 01:30 (spillover from Saturday CrossesMidnight) -> open
        Assert.True(store.IsCurrentlyOpen(new TimeOnly(1, 30), DayOfWeek.Sunday, Now));

        // Sunday 03:00 -> closed
        Assert.False(store.IsCurrentlyOpen(new TimeOnly(3, 0), DayOfWeek.Sunday, Now));

        // Paused in the future -> closed
        store.PausedUntil = Now.AddMinutes(30);
        Assert.False(store.IsCurrentlyOpen(new TimeOnly(21, 0), DayOfWeek.Saturday, Now));

        // Pause expired -> open again
        store.PausedUntil = Now.AddMinutes(-1);
        Assert.True(store.IsCurrentlyOpen(new TimeOnly(21, 0), DayOfWeek.Saturday, Now));

        // Rating aggregate calculation
        store.UpdateRatingAggregate(5);
        store.UpdateRatingAggregate(4);
        Assert.Equal(2, store.RatingCount);
        Assert.Equal(4.50m, store.RatingAvg);
    }

    [Fact]
    public void Cart_UpsertMergeDifferentStoreConflictAndReplacement_BehaveDeterministically()
    {
        var storeA = Guid.NewGuid();
        var storeB = Guid.NewGuid();
        var prod1 = Guid.NewGuid();
        var opt1 = Guid.NewGuid();

        var cart = new Cart
        {
            CustomerId = Guid.NewGuid(),
            StoreId = storeA
        };

        Assert.True(cart.UpsertItem(prod1, 2, "extra spicy", [opt1], Now, false, storeA).IsSuccess);
        Assert.True(cart.UpsertItem(prod1, 3, "extra spicy", [opt1], Now, false, storeA).IsSuccess);
        Assert.Single(cart.Items);
        Assert.Equal(5, cart.Items.First().Quantity);

        // Different note creates separate line item
        Assert.True(cart.UpsertItem(prod1, 1, null, [opt1], Now, false, storeA).IsSuccess);
        Assert.Equal(2, cart.Items.Count);

        // Adding from Store B without replacement flag fails with conflict
        var conflict = cart.UpsertItem(Guid.NewGuid(), 1, null, [], Now, replaceCartIfDifferentStore: false, storeB);
        Assert.True(conflict.IsFailure);
        Assert.Equal("cart.different_store", conflict.Error.Code);

        // Adding from Store B with replacement clears Store A items and switches StoreId
        var replaced = cart.UpsertItem(Guid.NewGuid(), 2, null, [], Now, replaceCartIfDifferentStore: true, storeB);
        Assert.True(replaced.IsSuccess);
        Assert.Equal(storeB, cart.StoreId);
        Assert.Single(cart.Items);
    }

    [Fact]
    public void Settlement_StateTransitions_EnforceDraftToApprovedToPaid()
    {
        var adminId = Guid.NewGuid();
        var settlement = new Settlement
        {
            PartyType = SettlementPartyType.Store,
            PartyId = Guid.NewGuid(),
            GrossAmount = 1000m,
            CommissionAmount = 120m,
            NetAmount = 880m
        };

        // Cannot mark paid before approval
        var prematurePay = settlement.MarkPaid("BANK-REF-001", Now);
        Assert.True(prematurePay.IsFailure);

        // Approve succeeds
        Assert.True(settlement.Approve(adminId, Now).IsSuccess);
        Assert.Equal(SettlementStatus.Approved, settlement.Status);

        // Cannot approve twice
        Assert.True(settlement.Approve(adminId, Now).IsFailure);

        // Empty payment reference rejected
        Assert.True(settlement.MarkPaid("  ", Now).IsFailure);

        // Valid payment reference marks Paid
        Assert.True(settlement.MarkPaid("INSTAPAY-998877", Now.AddMinutes(5)).IsSuccess);
        Assert.Equal(SettlementStatus.Paid, settlement.Status);
        Assert.Equal("INSTAPAY-998877", settlement.PaymentReference);
    }
}
