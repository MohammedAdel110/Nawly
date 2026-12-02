using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Notification;
using Nawly.Abstraction.IServices.Order;
using Nawly.Abstraction.IServices.Payment;
using Nawly.Abstraction.IServices.Pricing;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Events;
using Nawly.Domain.Models.Catalog;
using Nawly.Domain.Models.Common;
using Nawly.Domain.Models.Identity;
using Nawly.Domain.Models.Ordering;
using Nawly.Domain.Models.Promotions;
using Nawly.Services.Mapping.OrderMapping;
using Nawly.Services.Specifications.DeliverySpec;
using Nawly.Services.Specifications.OrderSpec;
using Nawly.Services.Specifications.PaymentSpec;
using Nawly.Services.Specifications.PromotionSpec;
using Nawly.Shared.Common.Configuration;
using Nawly.Shared.Common.Pagination;
using Nawly.Shared.Common.Params.Order;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Catalog;
using Nawly.Shared.DTOs.Order;
using Nawly.Shared.DTOs.Payment;
using Nawly.Shared.EnumHelper.DeliveryEnums;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;
using Nawly.Shared.EnumHelper.PromotionEnums;
using Nawly.Shared.EnumHelper.StoreEnums;
using AddressEntity = Nawly.Domain.Models.Geography.Address;
using CartEntity = Nawly.Domain.Models.Ordering.Cart;
using DeliveryEntity = Nawly.Domain.Models.Delivery.Delivery;
using OrderEntity = Nawly.Domain.Models.Ordering.Order;

namespace Nawly.Services.ServicesImplementation.Order;

public sealed class OrderService(
    IUnitOfWork unitOfWork,
    IOrderRepository orderRepository,
    IDeliveryRepository deliveryRepository,
    IPaymentService paymentService,
    IPricingPolicy pricingPolicy,
    ICommissionPolicy commissionPolicy,
    IRealtimeNotifier realtimeNotifier,
    IDomainEventDispatcher domainEventDispatcher,
    ICurrentUser currentUser,
    IClock clock,
    IOptions<NawlyOperationalOptions> operationalOptions,
    SecretCodeProtector secretCodeProtector,
    ILogger<OrderService>? logger = null) : IOrderService
{

    public async Task<Result<OrderDetailsDto>> PlaceOrderAsync(
        Guid userId,
        PlaceOrderRequestDto request,
        Guid idempotencyKey,
        CancellationToken ct = default)
    {
        var effectiveIdempotencyKey = idempotencyKey != Guid.Empty
            ? idempotencyKey
            : request.IdempotencyKey ?? Guid.Empty;

        if (effectiveIdempotencyKey == Guid.Empty)
            return Result.Failure<OrderDetailsDto>(Error.Validation("order.idempotency_required", "Idempotency-Key header is required."));

        var customer = await ServiceHelpers.ResolveOrCreateCustomerProfileAsync(unitOfWork, userId, ct);
        var existingOrder = await orderRepository.GetByIdempotencyKeyAsync(customer.Id, effectiveIdempotencyKey, ct);
        if (existingOrder is not null)
            return Result.Success(existingOrder.ToDetailsDto(OrderActorRole.Customer));

        Result<PlaceOrderTxOutcome> txOutcome;
        try
        {
            txOutcome = await unitOfWork.ExecuteInTransactionAsync(async txCt =>
            {
                await orderRepository.AcquireCustomerCheckoutLockAsync(customer.Id, txCt);

                var committedExisting = await orderRepository.GetByIdempotencyKeyAsync(customer.Id, effectiveIdempotencyKey, txCt);
                if (committedExisting is not null)
                    return Result.Success(new PlaceOrderTxOutcome(committedExisting, [], IsIdempotentReplay: true));

                var cartRepo = unitOfWork.GetRepository<CartEntity, Guid>();
                var cart = await cartRepo.GetByIdWithSpecAsync(new ActiveCartByCustomerSpecification(customer.Id), txCt);
                if (cart is null || cart.Items.Count == 0)
                    return Result.Failure<PlaceOrderTxOutcome>(Error.Unprocessable("order.empty_cart", "Cannot place an order with an empty cart."));

                var store = cart.Store;
                if (!store.IsCurrentlyOpen(clock.CairoLocalTime, clock.CairoDayOfWeek, clock.UtcNow))
                    return Result.Failure<PlaceOrderTxOutcome>(Error.Unprocessable("order.store_closed", "The store is currently closed or paused."));

                if (request.FulfilmentType == FulfilmentType.Delivery && store.DeliveryMode == DeliveryMode.PickupOnly)
                    return Result.Failure<PlaceOrderTxOutcome>(Error.Unprocessable("order.pickup_only", "This store supports pickup only."));

                AddressEntity? address = null;
                decimal zoneBaseFee = 0m;
                decimal? zonePerKmFee = null;
                double? distanceKm = null;
                decimal? freeThreshold = null;
                decimal minOrder = store.MinOrderAmount;
                var travelMinutes = await ServiceHelpers.GetIntSettingAsync(
                    unitOfWork,
                    "Delivery:DefaultTravelMinutes",
                    operationalOptions.Value.DefaultTravelMinutes,
                    txCt);

                if (request.FulfilmentType == FulfilmentType.Delivery)
                {
                    if (!request.AddressId.HasValue)
                        return Result.Failure<PlaceOrderTxOutcome>(Error.Validation("order.address_required", "Delivery address is required."));

                    address = await unitOfWork
                        .GetRepository<AddressEntity, Guid>()
                        .GetByIdWithSpecAsync(new AddressByIdSpecification(request.AddressId.Value, customer.Id, asNoTracking: true), txCt);

                    if (address is null || !address.Area.IsActive || !address.Area.Zone.IsActive)
                        return Result.Failure<PlaceOrderTxOutcome>(Error.NotFound("order.address_not_found", "Selected delivery address or zone is unavailable."));

                    var zone = address.Area.Zone;
                    var storeZone = store.DeliveryZones.FirstOrDefault(dz => !dz.IsDeleted && dz.ZoneId == zone.Id);
                    if (store.DeliveryZones.Count > 0 && storeZone is null)
                        return Result.Failure<PlaceOrderTxOutcome>(Error.Unprocessable("order.address_out_of_range", "Store does not deliver to this area."));

                    zoneBaseFee = storeZone?.FeeOverride ?? zone.BaseFee;
                    zonePerKmFee = zone.PerKmFee;
                    freeThreshold = zone.FreeDeliveryThreshold;
                    minOrder = Math.Max(store.MinOrderAmount, storeZone?.MinOrderOverride ?? zone.MinOrderAmount);
                    travelMinutes = zone.EstimatedTravelMinutes;

                    var storePt = store.GetGeoPoint();
                    var addrPt = address.GetGeoPoint();
                    if (storePt is not null && addrPt is not null)
                        distanceKm = storePt.HaversineDistanceKm(addrPt);

                    if (addrPt is not null && !Geography.GeographyService.IsPointWithinZonePolygon(zone.PolygonGeoJson, addrPt.Latitude, addrPt.Longitude))
                        return Result.Failure<PlaceOrderTxOutcome>(Error.Unprocessable("order.address_outside_polygon", "Delivery address coordinates fall outside the configured zone boundary."));
                }

                var orderItems = new List<OrderItem>();
                var stockChecks = new List<(Product Product, int Quantity)>();
                decimal subtotal = 0m;

                foreach (var cartItem in cart.Items.Where(i => !i.IsDeleted))
                {
                    var product = cartItem.Product;
                    if (product is null || !product.IsOrderable)
                        return Result.Failure<PlaceOrderTxOutcome>(Error.Unprocessable("order.item_unavailable", $"{product?.Name ?? "Item"} is currently unavailable."));

                    var selectedIds = cartItem.Options.Where(o => !o.IsDeleted).Select(o => o.ProductOptionId).ToList();
                    var optCheck = product.ValidateSelectedOptions(selectedIds);
                    if (optCheck.IsFailure)
                        return Result.Failure<PlaceOrderTxOutcome>(optCheck.Error);

                    var selectedOptionSnapshots = cartItem.Options
                        .Where(o => !o.IsDeleted && o.ProductOption is not null)
                        .Select(o => new OrderItemOption
                        {
                            GroupName = o.ProductOption.Group?.Name ?? string.Empty,
                            GroupNameAr = o.ProductOption.Group?.NameAr ?? string.Empty,
                            OptionName = o.ProductOption.Name,
                            OptionNameAr = o.ProductOption.NameAr,
                            PriceDelta = o.ProductOption.PriceDelta
                        })
                        .ToList();

                    var unitPrice = product.Price + selectedOptionSnapshots.Sum(o => o.PriceDelta);
                    var lineTotal = decimal.Round(unitPrice * cartItem.Quantity, 2, MidpointRounding.AwayFromZero);
                    subtotal += lineTotal;

                    stockChecks.Add((product, cartItem.Quantity));

                    var orderItem = new OrderItem
                    {
                        ProductId = product.Id,
                        ProductName = product.Name,
                        ProductNameAr = product.NameAr,
                        UnitPrice = unitPrice,
                        Quantity = cartItem.Quantity,
                        LineTotal = lineTotal,
                        Note = cartItem.Note,
                        Options = selectedOptionSnapshots
                    };
                    orderItems.Add(orderItem);
                }

                subtotal = decimal.Round(subtotal, 2, MidpointRounding.AwayFromZero);
                if (subtotal < minOrder)
                    return Result.Failure<PlaceOrderTxOutcome>(Error.Unprocessable("order.min_order_not_met", $"Minimum order for this store is {minOrder:0.00} EGP."));

                var aggregatedStockChecks = stockChecks
                    .GroupBy(x => x.Product.Id)
                    .OrderBy(g => g.Key)
                    .Select(g => (Product: g.First().Product, TotalQuantity: g.Sum(x => x.Quantity)))
                    .ToList();

                foreach (var (prod, totalQty) in aggregatedStockChecks)
                {
                    if (prod.StockQuantity.HasValue && prod.StockQuantity.Value < totalQty)
                    {
                        return Result.Failure<PlaceOrderTxOutcome>(Error.Unprocessable(
                            "order.insufficient_stock",
                            $"Only {prod.StockQuantity.Value} left of {prod.Name}."));
                    }
                }

                Coupon? coupon = null;
                decimal discountAmount = 0m;
                decimal storeFundedDiscount = 0m;

                if (!string.IsNullOrWhiteSpace(request.CouponCode))
                {
                    var normalizedCode = request.CouponCode.Trim().ToUpperInvariant();
                    coupon = await unitOfWork.GetRepository<Coupon, Guid>().GetByIdWithSpecAsync(new CouponByCodeSpecification(normalizedCode), txCt);
                    if (coupon is null)
                        return Result.Failure<PlaceOrderTxOutcome>(Error.Unprocessable("order.invalid_coupon", "Coupon code not found."));

                    var redemptionRepo = unitOfWork.GetRepository<CouponRedemption, Guid>();
                    var userRedemptions = await redemptionRepo.GetCountAsync(new CouponRedemptionsCountSpecification(coupon.Id, userId), txCt);

                    var preCouponDelivery = pricingPolicy.CalculateQuote(new PricingQuoteInput(
                        subtotal, zoneBaseFee, zonePerKmFee, distanceKm, freeThreshold,
                        request.FulfilmentType, request.PaymentMethod, 0m, false)).DeliveryFee;

                    var couponCalc = coupon.CalculateDiscount(subtotal, preCouponDelivery, store.Id, coupon.UsedCount, userRedemptions, clock.UtcNow);
                    if (couponCalc.IsFailure)
                        return Result.Failure<PlaceOrderTxOutcome>(couponCalc.Error);

                    discountAmount = couponCalc.Value;
                    if (coupon.FundedBy == CouponFundingSource.Store && coupon.Type != CouponType.FreeDelivery)
                        storeFundedDiscount = discountAmount;
                }

                var quote = pricingPolicy.CalculateQuote(new PricingQuoteInput(
                    subtotal,
                    zoneBaseFee,
                    zonePerKmFee,
                    distanceKm,
                    freeThreshold,
                    request.FulfilmentType,
                    request.PaymentMethod,
                    discountAmount,
                    coupon?.Type == CouponType.FreeDelivery));

                if (request.PaymentMethod != PaymentMethod.Cash)
                {
                    var onlineEnabled = await paymentService.IsOnlinePaymentsEnabledAsync(txCt);
                    if (!onlineEnabled)
                        return Result.Failure<PlaceOrderTxOutcome>(Error.Unprocessable("order.payment_method_disabled", "Only Cash payment is currently supported."));
                }
                else
                {
                    if (customer.IsCodBlocked)
                        return Result.Failure<PlaceOrderTxOutcome>(Error.Forbidden("order.cod_blocked", "Cash on Delivery is unavailable for this account."));

                    var codCap = await ServiceHelpers.GetDecimalSettingAsync(
                        unitOfWork,
                        "Checkout:NewAccountCodLimitEgp",
                        operationalOptions.Value.NewAccountCodLimitEgp,
                        txCt);
                    if (customer.IsNewAccountForCodCap() && quote.Total > codCap)
                        return Result.Failure<PlaceOrderTxOutcome>(Error.Unprocessable("order.cod_limit_exceeded", $"New accounts can pay Cash on Delivery up to {codCap:0.00} EGP."));
                }

                // 1. Atomically decrement aggregated stock in deterministic ascending ProductId order inside the explicit
                //    transaction to prevent PostgreSQL 40P01 row-lock deadlocks and accurately detect sold-out products.
                var soldOutProducts = new List<Guid>();
                foreach (var (prod, totalQty) in aggregatedStockChecks)
                {
                    var claimed = await orderRepository.TryDecrementStockAtomicallyAsync(prod.Id, totalQty, txCt);
                    if (!claimed)
                    {
                        return Result.Failure<PlaceOrderTxOutcome>(Error.Conflict(
                            "order.insufficient_stock",
                            $"'{prod.Name}' just sold out or has insufficient stock."));
                    }

                    if (prod.StockQuantity.HasValue && prod.StockQuantity.Value - totalQty <= 0)
                        soldOutProducts.Add(prod.Id);
                }

                // 2. Atomically claim coupon redemption (row-locked UsedCount < UsageLimitTotal + per-user slot check) inside the same transaction.
                var couponUserSequence = 1;
                if (coupon is not null)
                {
                    var claimResult = await orderRepository.TryClaimCouponAtomicallyAsync(coupon.Id, userId, clock.UtcNow, txCt);
                    if (claimResult.IsFailure)
                        return Result.Failure<PlaceOrderTxOutcome>(claimResult.Error);

                    couponUserSequence = claimResult.Value;
                }

                var defaultCommissionRate = await ServiceHelpers.GetDecimalSettingAsync(
                    unitOfWork,
                    "Finance:DefaultCommissionRate",
                    operationalOptions.Value.DefaultCommissionRate,
                    txCt);
                var effectiveRate = Math.Clamp(store.CommissionRate ?? defaultCommissionRate, 0m, 1m);
                var commissionAmount = commissionPolicy.CalculateCommission(quote.Subtotal, storeFundedDiscount, store.CommissionRate, defaultCommissionRate);

                var sequence = await orderRepository.GetNextDailySequenceAsync(clock.CairoDate, txCt);
                var orderNumber = $"NAW-{clock.CairoDate:yyyyMMdd}-{sequence:D4}";

                var order = OrderEntity.CreateNew(
                    orderNumber,
                    customer.Id,
                    store.Id,
                    request.PaymentMethod,
                    request.FulfilmentType,
                    effectiveIdempotencyKey,
                    clock.UtcNow,
                    actorUserId: userId);

                var user = await unitOfWork.GetRepository<AppUser, Guid>().GetByIdAsync(userId, txCt);

                order.Subtotal = quote.Subtotal;
                order.DeliveryFee = quote.DeliveryFee;
                order.ServiceFee = quote.ServiceFee;
                order.TaxAmount = quote.TaxAmount;
                order.DiscountAmount = quote.DiscountAmount;
                order.StoreFundedDiscount = storeFundedDiscount;
                order.CashRounding = quote.CashRounding;
                order.Total = quote.Total;
                order.CouponId = coupon?.Id;
                order.CommissionRate = effectiveRate;
                order.CommissionAmount = commissionAmount;
                order.CustomerNote = request.CustomerNote?.Trim();
                order.LeaveAtDoor = request.LeaveAtDoor;
                order.CustomerName = user?.FullName ?? "Customer";
                order.CustomerPhone = address?.ContactPhone ?? user?.PhoneNumber ?? string.Empty;

                if (request.FulfilmentType == FulfilmentType.Pickup)
                {
                    order.AddressLabel = string.Empty;
                    order.AreaName = string.Empty;
                    order.AddressDescription = string.Empty;
                    order.Building = null;
                    order.Floor = null;
                    order.Apartment = null;
                    order.Latitude = null;
                    order.Longitude = null;
                    order.DeliveryNotes = null;
                }
                else
                {
                    order.AddressLabel = address?.Label ?? string.Empty;
                    order.AreaName = address?.Area?.Name ?? string.Empty;
                    order.AddressDescription = address?.Description ?? string.Empty;
                    order.Building = address?.Building;
                    order.Floor = address?.Floor;
                    order.Apartment = address?.Apartment;
                    order.Latitude = address?.Latitude;
                    order.Longitude = address?.Longitude;
                    order.DeliveryNotes = address?.Notes;
                }

                order.EstimatedReadyAt = clock.UtcNow.AddMinutes(store.EffectivePrepMinutes);
                order.EstimatedDeliveryAt = clock.UtcNow.AddMinutes(store.EffectivePrepMinutes + travelMinutes);
                order.Store = store;

                if (request.FulfilmentType == FulfilmentType.Delivery)
                {
                    var deliveryPin = RandomNumberGenerator.GetInt32(1000, 10000).ToString();
                    order.DeliveryPinCiphertext = secretCodeProtector.ProtectDeliveryPin(deliveryPin, order.Id);
                }

                foreach (var item in orderItems)
                    order.AddItem(item);

                await orderRepository.AddAsync(order, txCt);

                if (request.PaymentMethod == PaymentMethod.Cash)
                {
                    await unitOfWork.GetRepository<Domain.Models.Payments.Payment, Guid>().AddAsync(new Domain.Models.Payments.Payment
                    {
                        OrderId = order.Id,
                        Method = PaymentMethod.Cash,
                        Provider = PaymentProvider.Cash,
                        Amount = order.Total,
                        Currency = order.Currency,
                        Status = PaymentStatus.Unpaid,
                        IdempotencyKey = effectiveIdempotencyKey,
                        InitiatedAt = clock.UtcNow,
                        CreatedAt = clock.UtcNow
                    }, txCt);
                }

                if (coupon is not null)
                {
                    await unitOfWork.GetRepository<CouponRedemption, Guid>().AddAsync(new CouponRedemption
                    {
                        CouponId = coupon.Id,
                        UserId = userId,
                        OrderId = order.Id,
                        UserRedemptionSequence = couponUserSequence,
                        Amount = discountAmount,
                        RedeemedAt = clock.UtcNow
                    }, txCt);
                }

                cart.Items.Clear();
                cart.IsDeleted = true;
                cart.DeletedAt = clock.UtcNow;
                cartRepo.Update(cart);

                await unitOfWork.SaveChangesAsync(txCt);

                return Result.Success(new PlaceOrderTxOutcome(order, soldOutProducts, IsIdempotentReplay: false));
            }, ct);
        }
        catch (DbUpdateException ex) when (ex is not DbUpdateConcurrencyException)
        {
            var message = ex.InnerException?.Message ?? ex.Message;
            if (message.Contains("ix_orders_customer_id_idempotency_key", StringComparison.OrdinalIgnoreCase))
            {
                var racedOrder = await orderRepository.GetByIdempotencyKeyAsync(customer.Id, effectiveIdempotencyKey, ct);
                if (racedOrder is not null)
                    return Result.Success(racedOrder.ToDetailsDto(OrderActorRole.Customer));
            }

            if (message.Contains("ix_coupon_redemptions_coupon_id_user_id_user_redemption_sequen", StringComparison.OrdinalIgnoreCase))
            {
                return Result.Failure<OrderDetailsDto>(Error.Unprocessable("coupon.user_limit_reached", "You have already used this coupon."));
            }

            if (message.Contains("ck_coupons_used_count_bounds", StringComparison.OrdinalIgnoreCase))
            {
                return Result.Failure<OrderDetailsDto>(Error.Unprocessable("coupon.usage_limit_reached", "Coupon usage limit has been reached."));
            }

            throw;
        }

        if (txOutcome.IsFailure)
            return Result.Failure<OrderDetailsDto>(txOutcome.Error);

        var (placedOrder, soldOutProductIds, isReplay) = txOutcome.Value;
        if (!isReplay)
        {
            foreach (var soldOutId in soldOutProductIds)
            {
                await realtimeNotifier.NotifyProductAvailabilityChangedAsync(
                    new ProductAvailabilityChangedDto(placedOrder.StoreId, soldOutId, IsAvailable: false, clock.UtcNow),
                    ct);
            }

            if (placedOrder.Status == OrderStatus.Placed)
                await realtimeNotifier.NotifyNewOrderAsync(placedOrder.StoreId, placedOrder.ToSummaryDto(), ct);

            await DispatchAndClearAsync(placedOrder, ct);
        }

        return Result.Success(placedOrder.ToDetailsDto(OrderActorRole.Customer));
    }

    public async Task<Result<PaginationResponse<OrderSummaryDto>>> GetCustomerOrdersAsync(
        Guid customerId,
        OrderQueryParams queryParams,
        CancellationToken ct = default)
    {
        var customer = await ServiceHelpers.ResolveCustomerProfileAsync(unitOfWork, customerId, ct);
        var scopedParams = new OrderQueryParams
        {
            PageIndex = queryParams.PageIndex,
            PageSize = queryParams.PageSize,
            Search = queryParams.Search,
            Status = queryParams.Status,
            FromDate = queryParams.FromDate,
            ToDate = queryParams.ToDate,
            CustomerId = customer?.Id ?? customerId
        };

        return await SearchOrdersAsync(scopedParams, ct);
    }

    public Task<Result<PaginationResponse<OrderSummaryDto>>> GetStoreOrdersAsync(
        Guid storeId,
        OrderQueryParams queryParams,
        CancellationToken ct = default)
    {
        var scopedParams = new OrderQueryParams
        {
            PageIndex = queryParams.PageIndex,
            PageSize = queryParams.PageSize,
            Search = queryParams.Search,
            Status = queryParams.Status,
            FromDate = queryParams.FromDate,
            ToDate = queryParams.ToDate,
            StoreId = storeId
        };

        return SearchOrdersAsync(scopedParams, ct);
    }

    public async Task<Result<PaginationResponse<OrderSummaryDto>>> SearchOrdersAsync(
        OrderQueryParams queryParams,
        CancellationToken ct = default)
    {
        var items = await orderRepository.GetAllWithSpecAsync(new OrdersFilterSpecification(queryParams), ct);
        var total = await orderRepository.GetCountAsync(new OrdersCountSpecification(queryParams), ct);

        return Result.Success(new PaginationResponse<OrderSummaryDto>(
            queryParams.PageIndex,
            queryParams.PageSize,
            total,
            items.Select(o => o.ToSummaryDto()).ToList()));
    }

    public async Task<Result<OrderDetailsDto>> GetOrderDetailsAsync(
        Guid orderId,
        Guid actorUserId,
        IReadOnlyCollection<string> actorRoles,
        Guid? actorStoreId,
        CancellationToken ct = default)
    {
        var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(orderId, asNoTracking: true), ct);
        if (order is null)
            return Result.Failure<OrderDetailsDto>(Error.NotFound("order.not_found", "Order not found."));

        var isAdmin = actorRoles.Any(r => r.StartsWith("Admin", StringComparison.OrdinalIgnoreCase));
        var isStoreActor = actorStoreId.HasValue && actorStoreId.Value == order.StoreId;
        var customer = await ServiceHelpers.ResolveCustomerProfileAsync(unitOfWork, actorUserId, ct);
        var isOwner = customer is not null && customer.Id == order.CustomerId;

        DeliveryEntity? orderDelivery = null;
        if (order.FulfilmentType == FulfilmentType.Delivery)
            orderDelivery = await deliveryRepository.GetByOrderIdAsync(order.Id, ct);

        var isCourier = orderDelivery?.Courier?.UserId == actorUserId;

        if (!isAdmin && !isStoreActor && !isOwner && !isCourier)
            return Result.Failure<OrderDetailsDto>(Error.Forbidden("order.forbidden", "You do not have access to this order."));

        var viewerRole = isAdmin
            ? OrderActorRole.Admin
            : isOwner
                ? OrderActorRole.Customer
                : isStoreActor
                    ? OrderActorRole.Store
                    : OrderActorRole.Courier;

        var courierFirstName = orderDelivery?.Courier?.User?.FullName.Split(' ', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
        var rawCourierPhone = orderDelivery?.Courier?.User?.PhoneNumber;
        var courierPhone = string.IsNullOrWhiteSpace(rawCourierPhone) ? null : rawCourierPhone;
        var revealedConfirmationCode = viewerRole == OrderActorRole.Customer && order.Status == OrderStatus.PickedUp
            ? secretCodeProtector.UnprotectDeliveryPin(order.DeliveryPinCiphertext, order.Id)
            : null;

        return Result.Success(order.ToDetailsDto(viewerRole, courierFirstName, courierPhone, revealedConfirmationCode));
    }

    public async Task<Result<OrderDetailsDto>> AcceptOrderAsync(
        Guid storeId,
        Guid orderId,
        Guid actorUserId,
        AcceptOrderDto request,
        CancellationToken ct = default)
    {
        var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(orderId), ct);
        if (order is null || order.StoreId != storeId)
            return Result.Failure<OrderDetailsDto>(Error.NotFound("order.not_found", "Order not found."));

        if (order.Store.Status != StoreStatus.Active)
            return Result.Failure<OrderDetailsDto>(Error.Forbidden("store.not_active", "Only active stores can accept orders."));

        var defaultTravelMinutes = await ServiceHelpers.GetIntSettingAsync(
            unitOfWork,
            "Delivery:DefaultTravelMinutes",
            operationalOptions.Value.DefaultTravelMinutes,
            ct);
        var existingZoneDelta = order.FulfilmentType == FulfilmentType.Delivery
            && order.EstimatedDeliveryAt.HasValue
            && order.EstimatedReadyAt.HasValue
            ? (int)Math.Round((order.EstimatedDeliveryAt.Value - order.EstimatedReadyAt.Value).TotalMinutes)
            : 0;
        var travelMinutes = existingZoneDelta > 0 ? existingZoneDelta : defaultTravelMinutes;
        var result = order.Accept(actorUserId, request.PrepMinutes, travelMinutes, clock.UtcNow);
        if (result.IsFailure)
            return Result.Failure<OrderDetailsDto>(result.Error);

        orderRepository.Update(order);
        await unitOfWork.SaveChangesAsync(ct);
        await DispatchAndClearAsync(order, ct);

        return Result.Success(order.ToDetailsDto(OrderActorRole.Store));
    }

    public async Task<Result<OrderDetailsDto>> RejectOrderAsync(
        Guid storeId,
        Guid orderId,
        Guid actorUserId,
        RejectOrderDto request,
        CancellationToken ct = default)
    {
        var txOutcome = await unitOfWork.ExecuteInTransactionAsync(async txCt =>
        {
            var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(orderId), txCt);
            if (order is null || order.StoreId != storeId)
                return Result.Failure<CancelOrderTxOutcome>(Error.NotFound("order.not_found", "Order not found."));

            var result = order.Reject(actorUserId, request.ReasonCode, request.ReasonText, clock.UtcNow);
            if (result.IsFailure)
                return Result.Failure<CancelOrderTxOutcome>(result.Error);

            orderRepository.Update(order);

            // Persist status transition FIRST (enforcing xmin concurrency token) before restoring stock or coupons.
            await unitOfWork.SaveChangesAsync(txCt);

            var (expiredOffers, cancelledDelivery, pendingRefund) = await RollbackOrderResourcesInTransactionAsync(order, actorUserId, request.ReasonCode.ToString(), txCt);
            await unitOfWork.SaveChangesAsync(txCt);

            return Result.Success(new CancelOrderTxOutcome(order, expiredOffers, cancelledDelivery, pendingRefund));
        }, ct);

        if (txOutcome.IsFailure)
            return Result.Failure<OrderDetailsDto>(txOutcome.Error);

        var (rejectedOrder, pendingOffers, cancelledDel, pendingRefundPostCommit) = txOutcome.Value;
        foreach (var (courierId, offerId) in pendingOffers)
            await realtimeNotifier.NotifyOfferExpiredOrTakenAsync(courierId, offerId, ct);

        await DispatchAndClearAsync(rejectedOrder, ct);
        await DispatchAndClearAsync(cancelledDel, ct);
        await ProcessPendingOnlineRefundPostCommitAsync(rejectedOrder, pendingRefundPostCommit, ct);
        return Result.Success(rejectedOrder.ToDetailsDto(OrderActorRole.Store));
    }

    public async Task<Result<OrderDetailsDto>> MarkPreparingAsync(
        Guid storeId,
        Guid orderId,
        Guid actorUserId,
        CancellationToken ct = default)
    {
        var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(orderId), ct);
        if (order is null || order.StoreId != storeId)
            return Result.Failure<OrderDetailsDto>(Error.NotFound("order.not_found", "Order not found."));

        if (order.Store.Status != StoreStatus.Active)
            return Result.Failure<OrderDetailsDto>(Error.Forbidden("store.not_active", "Only active stores can update orders."));

        var result = order.StartPreparing(actorUserId, clock.UtcNow);
        if (result.IsFailure)
            return Result.Failure<OrderDetailsDto>(result.Error);

        orderRepository.Update(order);
        await unitOfWork.SaveChangesAsync(ct);
        await DispatchAndClearAsync(order, ct);

        return Result.Success(order.ToDetailsDto(OrderActorRole.Store));
    }

    public async Task<Result<OrderDetailsDto>> MarkReadyForPickupAsync(
        Guid storeId,
        Guid orderId,
        Guid actorUserId,
        CancellationToken ct = default)
    {
        var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(orderId), ct);
        if (order is null || order.StoreId != storeId)
            return Result.Failure<OrderDetailsDto>(Error.NotFound("order.not_found", "Order not found."));

        if (order.Store.Status != StoreStatus.Active)
            return Result.Failure<OrderDetailsDto>(Error.Forbidden("store.not_active", "Only active stores can update orders."));

        var result = order.MarkReadyForPickup(actorUserId, clock.UtcNow);
        if (result.IsFailure)
            return Result.Failure<OrderDetailsDto>(result.Error);

        orderRepository.Update(order);
        await unitOfWork.SaveChangesAsync(ct);

        // Delivery creation is triggered reliably via the transactional Outbox (OrderReadyForPickupEventHandler).
        await DispatchAndClearAsync(order, ct);

        return Result.Success(order.ToDetailsDto(OrderActorRole.Store));
    }

    public async Task<Result<OrderDetailsDto>> MarkOutForSelfDeliveryAsync(
        Guid storeId,
        Guid orderId,
        Guid actorUserId,
        CancellationToken ct = default)
    {
        var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(orderId), ct);
        if (order is null || order.StoreId != storeId)
            return Result.Failure<OrderDetailsDto>(Error.NotFound("order.not_found", "Order not found."));

        if (order.Store.Status != StoreStatus.Active)
            return Result.Failure<OrderDetailsDto>(Error.Forbidden("store.not_active", "Only active stores can dispatch orders."));

        if (order.FulfilmentType != FulfilmentType.Delivery || order.Store.DeliveryMode != DeliveryMode.SelfDelivery)
            return Result.Failure<OrderDetailsDto>(Error.Validation("order.not_self_delivery", "Only self-delivery store orders can use this action."));

        var result = order.MarkPickedUp(actorUserId, OrderActorRole.Store, null, clock.UtcNow);
        if (result.IsFailure)
            return Result.Failure<OrderDetailsDto>(result.Error);

        orderRepository.Update(order);
        await unitOfWork.SaveChangesAsync(ct);
        await DispatchAndClearAsync(order, ct);

        return Result.Success(order.ToDetailsDto(OrderActorRole.Store));
    }

    public async Task<Result<OrderDetailsDto>> CompleteStoreOrderAsync(
        Guid storeId,
        Guid orderId,
        Guid actorUserId,
        string? confirmationCode = null,
        CancellationToken ct = default)
    {
        var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(orderId), ct);
        if (order is null || order.StoreId != storeId)
            return Result.Failure<OrderDetailsDto>(Error.NotFound("order.not_found", "Order not found."));

        if (order.Store.Status != StoreStatus.Active)
            return Result.Failure<OrderDetailsDto>(Error.Forbidden("store.not_active", "Only active stores can complete orders."));

        var isPickup = order.FulfilmentType == FulfilmentType.Pickup;
        var isSelfDelivery = order.FulfilmentType == FulfilmentType.Delivery && order.Store.DeliveryMode == DeliveryMode.SelfDelivery;

        if (!isPickup && !isSelfDelivery)
        {
            return Result.Failure<OrderDetailsDto>(Error.Validation(
                "order.platform_courier_required",
                "Platform-courier deliveries must be completed by the assigned courier with customer PIN verification."));
        }

        if (isSelfDelivery)
        {
            if (order.Status != OrderStatus.PickedUp)
            {
                return Result.Failure<OrderDetailsDto>(Error.Conflict(
                    "order.invalid_transition",
                    $"Cannot transition order from '{order.Status}' to '{OrderStatus.Delivered}'."));
            }

            if (order.IsDeliveryPinLocked)
            {
                return Result.Failure<OrderDetailsDto>(Error.Locked(
                    "order.pin_locked",
                    "Too many invalid PIN attempts. Please contact operations support."));
            }

            if (string.IsNullOrWhiteSpace(confirmationCode))
            {
                return Result.Failure<OrderDetailsDto>(Error.Validation(
                    "order.pin_required",
                    "4-digit delivery confirmation code is required to complete a self-delivery order."));
            }

            if (!secretCodeProtector.VerifyProtectedDeliveryPin(confirmationCode, order.Id, order.DeliveryPinCiphertext))
            {
                order.DeliveryPinAttempts += 1;
                order.UpdatedAt = clock.UtcNow;
                orderRepository.Update(order);
                await unitOfWork.SaveChangesAsync(ct);

                if (order.IsDeliveryPinLocked)
                {
                    await realtimeNotifier.NotifyDispatchAlertAsync(
                        order.Id,
                        $"Self-delivery PIN locked after {order.DeliveryPinAttempts} failed attempts on order {order.OrderNumber}.",
                        ct);
                    return Result.Failure<OrderDetailsDto>(Error.Locked(
                        "order.pin_locked",
                        "Too many invalid PIN attempts. Delivery confirmation is locked."));
                }

                return Result.Failure<OrderDetailsDto>(Error.Validation(
                    "order.invalid_pin",
                    "Invalid 4-digit delivery confirmation code."));
            }
        }

        var result = order.MarkDelivered(actorUserId, OrderActorRole.Store, null, clock.UtcNow);
        if (result.IsFailure)
            return Result.Failure<OrderDetailsDto>(result.Error);

        var customer = await unitOfWork.GetRepository<CustomerProfile, Guid>().GetByIdAsync(order.CustomerId, ct);
        customer?.RecordDeliveryCompleted();

        orderRepository.Update(order);
        await unitOfWork.SaveChangesAsync(ct);
        await DispatchAndClearAsync(order, ct);

        return Result.Success(order.ToDetailsDto(OrderActorRole.Store));
    }

    public async Task<Result<OrderDetailsDto>> CancelByCustomerAsync(
        Guid customerId,
        Guid orderId,
        CancelOrderDto request,
        CancellationToken ct = default)
    {
        var txOutcome = await unitOfWork.ExecuteInTransactionAsync(async txCt =>
        {
            var customer = await ServiceHelpers.ResolveCustomerProfileAsync(unitOfWork, customerId, txCt);
            var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(orderId), txCt);

            if (order is null || customer is null || order.CustomerId != customer.Id)
                return Result.Failure<CancelOrderTxOutcome>(Error.NotFound("order.not_found", "Order not found."));

            var result = order.Cancel(customerId, OrderActorRole.Customer, request.ReasonCode, request.ReasonText, clock.UtcNow);
            if (result.IsFailure)
                return Result.Failure<CancelOrderTxOutcome>(result.Error);

            orderRepository.Update(order);

            // Persist status transition FIRST (enforcing xmin concurrency token) before restoring stock or coupons.
            await unitOfWork.SaveChangesAsync(txCt);

            var (expiredOffers, cancelledDelivery, pendingRefund) = await RollbackOrderResourcesInTransactionAsync(order, customerId, request.ReasonCode.ToString(), txCt);
            await unitOfWork.SaveChangesAsync(txCt);

            return Result.Success(new CancelOrderTxOutcome(order, expiredOffers, cancelledDelivery, pendingRefund));
        }, ct);

        if (txOutcome.IsFailure)
            return Result.Failure<OrderDetailsDto>(txOutcome.Error);

        var (cancelledOrder, pendingOffers, cancelledDel, pendingRefundPostCommit) = txOutcome.Value;
        foreach (var (courierId, offerId) in pendingOffers)
            await realtimeNotifier.NotifyOfferExpiredOrTakenAsync(courierId, offerId, ct);

        await DispatchAndClearAsync(cancelledOrder, ct);
        await DispatchAndClearAsync(cancelledDel, ct);
        await ProcessPendingOnlineRefundPostCommitAsync(cancelledOrder, pendingRefundPostCommit, ct);
        return Result.Success(cancelledOrder.ToDetailsDto(OrderActorRole.Customer));
    }

    public async Task<Result<OrderDetailsDto>> AdminChangeStatusAsync(
        Guid adminUserId,
        Guid orderId,
        AdminChangeOrderStatusDto request,
        CancellationToken ct = default)
    {
        var txOutcome = await unitOfWork.ExecuteInTransactionAsync(async txCt =>
        {
            var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(orderId), txCt);
            if (order is null)
                return Result.Failure<CancelOrderTxOutcome>(Error.NotFound("order.not_found", "Order not found."));

            var oldStatus = order.Status;
            var reason = request.ReasonCode ?? CancelReasonCode.AdminIntervention;
            var txNow = clock.UtcNow;
            DeliveryEntity? affectedDelivery = null;
            IReadOnlyList<(Guid CourierId, Guid OfferId)> expiredOffers = [];

            if (request.NewStatus == OrderStatus.Delivered)
            {
                DeliveryEntity? delivery = null;
                if (order.FulfilmentType == FulfilmentType.Delivery)
                    delivery = await deliveryRepository.GetByOrderIdAsync(order.Id, txCt);

                var transition = order.MarkDelivered(adminUserId, OrderActorRole.Admin, delivery?.CourierId, txNow);
                if (transition.IsFailure)
                    return Result.Failure<CancelOrderTxOutcome>(transition.Error);

                if (delivery is not null && !delivery.IsTerminal && delivery.CourierId is Guid assignedCourierId)
                {
                    var courier = await deliveryRepository.LockAndGetCourierByIdAsync(assignedCourierId, txCt);
                    decimal? codCollected = order.PaymentMethod == PaymentMethod.Cash
                        ? (delivery.CodAmount > 0m ? delivery.CodAmount : (order.Total > 0m ? order.Total : null))
                        : null;

                    var deliveryResult = delivery.MarkDelivered(assignedCourierId, codCollected, proofPhotoRef: null, txNow);
                    if (deliveryResult.IsFailure)
                        return Result.Failure<CancelOrderTxOutcome>(deliveryResult.Error);

                    if (courier is not null)
                    {
                        if (codCollected.HasValue && codCollected.Value > 0m)
                            courier.AddCashOnHand(codCollected.Value);

                        courier.LastDeliveredAt = txNow;
                        courier.UpdatedAt = txNow;
                        unitOfWork.GetRepository<CourierProfile, Guid>().Update(courier);
                    }

                    deliveryRepository.Update(delivery);
                    affectedDelivery = delivery;
                }

                var customer = await unitOfWork.GetRepository<CustomerProfile, Guid>().GetByIdAsync(order.CustomerId, txCt);
                if (customer is not null)
                {
                    customer.RecordDeliveryCompleted();
                    unitOfWork.GetRepository<CustomerProfile, Guid>().Update(customer);
                }
            }
            else
            {
                Result transition = request.NewStatus switch
                {
                    OrderStatus.Cancelled => order.Cancel(adminUserId, OrderActorRole.Admin, reason, request.ReasonText, txNow),
                    OrderStatus.Rejected => order.Reject(adminUserId, reason, request.ReasonText, txNow, OrderActorRole.Admin),
                    OrderStatus.Failed => order.MarkFailed(adminUserId, OrderActorRole.Admin, reason, request.ReasonText, txNow),
                    _ => Result.Failure(Error.Validation("order.unsupported_admin_transition", $"Admin transition to '{request.NewStatus}' is not supported."))
                };

                if (transition.IsFailure)
                    return Result.Failure<CancelOrderTxOutcome>(transition.Error);

                if (request.NewStatus == OrderStatus.Failed && order.FulfilmentType == FulfilmentType.Delivery)
                {
                    var delivery = await deliveryRepository.GetByOrderIdAsync(order.Id, txCt);
                    if (delivery is not null && !delivery.IsTerminal)
                    {
                        var pendingDeliveryOffers = delivery.Offers
                            .Where(o => !o.IsDeleted && o.Response == DeliveryOfferResponse.Pending)
                            .Select(o => (o.CourierId, o.Id))
                            .ToList();

                        if (delivery.CourierId is Guid assignedCourierId)
                        {
                            var deliveryFail = delivery.MarkFailed(
                                assignedCourierId,
                                DeliveryFailureReason.Other,
                                request.ReasonText,
                                proofPhotoRef: null,
                                txNow);
                            if (deliveryFail.IsFailure)
                                return Result.Failure<CancelOrderTxOutcome>(deliveryFail.Error);
                        }
                        else
                        {
                            delivery.CancelForOrderCancellation(txNow);
                        }

                        expiredOffers = pendingDeliveryOffers;
                        deliveryRepository.Update(delivery);
                        affectedDelivery = delivery;
                    }
                }
            }

            orderRepository.Update(order);

            await ServiceHelpers.WriteAuditLogAsync(
                unitOfWork,
                clock,
                currentUser,
                adminUserId,
                "AdminChangeOrderStatus",
                nameof(OrderEntity),
                order.Id.ToString(),
                oldStatus.ToString(),
                $"{request.NewStatus} ({reason})",
                txCt);

            // Persist status transition & audit log FIRST (enforcing xmin concurrency token) before restoring stock or coupons.
            await unitOfWork.SaveChangesAsync(txCt);

            PendingOnlineRefund? pendingRefund = null;
            if (request.NewStatus is OrderStatus.Cancelled or OrderStatus.Rejected)
            {
                (expiredOffers, affectedDelivery, pendingRefund) = await RollbackOrderResourcesInTransactionAsync(order, adminUserId, reason.ToString(), txCt);
                await unitOfWork.SaveChangesAsync(txCt);
            }

            return Result.Success(new CancelOrderTxOutcome(order, expiredOffers, affectedDelivery, pendingRefund));
        }, ct);

        if (txOutcome.IsFailure)
            return Result.Failure<OrderDetailsDto>(txOutcome.Error);

        var (updatedOrder, pendingOffers, cancelledDel, pendingRefundPostCommit) = txOutcome.Value;
        foreach (var (courierId, offerId) in pendingOffers)
            await realtimeNotifier.NotifyOfferExpiredOrTakenAsync(courierId, offerId, ct);

        await DispatchAndClearAsync(updatedOrder, ct);
        await DispatchAndClearAsync(cancelledDel, ct);
        await ProcessPendingOnlineRefundPostCommitAsync(updatedOrder, pendingRefundPostCommit, ct);
        return Result.Success(updatedOrder.ToDetailsDto(OrderActorRole.Admin));
    }

    public async Task<int> AutoRejectExpiredOrdersAsync(TimeSpan timeout, CancellationToken ct = default)
    {
        var thresholdUtc = clock.UtcNow.Subtract(timeout);
        var expiredCandidates = await orderRepository.GetExpiredUnacceptedOrdersAsync(thresholdUtc, ct);
        if (expiredCandidates.Count == 0)
            return 0;

        var processedCount = 0;
        foreach (var candidate in expiredCandidates)
        {
            try
            {
                var txOutcome = await unitOfWork.ExecuteInTransactionAsync(async txCt =>
                {
                    var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(candidate.Id), txCt);
                    if (order is null || order.Status != OrderStatus.Placed || order.PlacedAt >= thresholdUtc)
                        return Result.Failure<CancelOrderTxOutcome>(Error.Conflict("order.no_longer_expired", "Order was already processed."));

                    var result = order.Cancel(null, OrderActorRole.System, CancelReasonCode.StoreTimeout, "Auto-cancelled due to store acceptance timeout.", clock.UtcNow);
                    if (result.IsFailure)
                        return Result.Failure<CancelOrderTxOutcome>(result.Error);

                    orderRepository.Update(order);

                    // Persist status transition FIRST (enforcing xmin concurrency token) before restoring stock or coupons.
                    await unitOfWork.SaveChangesAsync(txCt);

                    var (expiredOffers, cancelledDelivery, pendingRefund) = await RollbackOrderResourcesInTransactionAsync(order, null, nameof(CancelReasonCode.StoreTimeout), txCt);
                    await unitOfWork.SaveChangesAsync(txCt);

                    return Result.Success(new CancelOrderTxOutcome(order, expiredOffers, cancelledDelivery, pendingRefund));
                }, ct);

                if (txOutcome.IsSuccess)
                {
                    processedCount++;
                    var (cancelledOrder, pendingOffers, cancelledDel, pendingRefundPostCommit) = txOutcome.Value;
                    foreach (var (courierId, offerId) in pendingOffers)
                        await realtimeNotifier.NotifyOfferExpiredOrTakenAsync(courierId, offerId, ct);

                    await DispatchAndClearAsync(cancelledOrder, ct);
                    await DispatchAndClearAsync(cancelledDel, ct);
                    await ProcessPendingOnlineRefundPostCommitAsync(cancelledOrder, pendingRefundPostCommit, ct);
                }
            }
            catch (DbUpdateConcurrencyException)
            {
                // Store or customer modified the order concurrently; skip safely without restoring stock.
            }
        }

        return processedCount;
    }

    private async Task<(IReadOnlyList<(Guid CourierId, Guid OfferId)> PendingOffers, DeliveryEntity? CancelledDelivery, PendingOnlineRefund? PendingRefund)> RollbackOrderResourcesInTransactionAsync(
        OrderEntity order,
        Guid? actorUserId,
        string reasonCode,
        CancellationToken ct)
    {
        var aggregatedRestorations = order.Items
            .Where(i => i.ProductId.HasValue && i.Quantity > 0)
            .GroupBy(i => i.ProductId!.Value)
            .OrderBy(g => g.Key)
            .Select(g => (ProductId: g.Key, TotalQuantity: g.Sum(i => i.Quantity)))
            .ToList();

        foreach (var (productId, totalQty) in aggregatedRestorations)
        {
            await orderRepository.RestoreStockAtomicallyAsync(productId, totalQty, ct);
        }

        if (order.CouponId.HasValue)
        {
            await orderRepository.ReleaseCouponRedemptionByOrderAsync(order.Id, clock.UtcNow, ct);
        }

        var pendingOffers = new List<(Guid CourierId, Guid OfferId)>();
        DeliveryEntity? cancelledDelivery = null;
        if (order.FulfilmentType == FulfilmentType.Delivery)
        {
            var delivery = await deliveryRepository.GetByOrderIdAsync(order.Id, ct);
            if (delivery is not null && !delivery.IsTerminal)
            {
                pendingOffers.AddRange(delivery.Offers
                    .Where(o => !o.IsDeleted && o.Response == DeliveryOfferResponse.Pending)
                    .Select(o => (o.CourierId, o.Id)));

                delivery.CancelForOrderCancellation(clock.UtcNow);
                deliveryRepository.Update(delivery);
                cancelledDelivery = delivery;
            }
        }

        var payment = await unitOfWork
            .GetRepository<Domain.Models.Payments.Payment, Guid>()
            .GetByIdWithSpecAsync(new PaymentByOrderIdSpecification(order.Id, asNoTracking: true), ct);

        PendingOnlineRefund? pendingRefund = null;
        if (payment is { Method: not PaymentMethod.Cash, Status: PaymentStatus.Captured or PaymentStatus.Paid or PaymentStatus.PartiallyRefunded }
            && payment.RemainingRefundable > 0m)
        {
            pendingRefund = new PendingOnlineRefund(
                payment.Id,
                payment.RemainingRefundable,
                actorUserId ?? Guid.Empty,
                reasonCode);
        }

        return (pendingOffers, cancelledDelivery, pendingRefund);
    }

    private async Task ProcessPendingOnlineRefundPostCommitAsync(
        OrderEntity order,
        PendingOnlineRefund? pendingRefund,
        CancellationToken ct)
    {
        if (pendingRefund is null)
            return;

        try
        {
            var refundResult = await paymentService.RequestRefundAsync(
                pendingRefund.ActorUserId,
                pendingRefund.PaymentId,
                new RefundRequestDto(pendingRefund.Amount, pendingRefund.ReasonCode),
                ct);

            if (refundResult.IsFailure)
            {
                logger?.LogError(
                    "Post-commit refund failed for cancelled order {OrderId} ({OrderNumber}), payment {PaymentId}: {ErrorCode} - {ErrorMessage}",
                    order.Id,
                    order.OrderNumber,
                    pendingRefund.PaymentId,
                    refundResult.Error.Code,
                    refundResult.Error.Message);

                await realtimeNotifier.NotifyDispatchAlertAsync(
                    order.Id,
                    $"Automatic refund of {pendingRefund.Amount:0.00} EGP failed after order {order.OrderNumber} cancellation ({refundResult.Error.Code}: {refundResult.Error.Message}). Manual refund required.",
                    ct);
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger?.LogError(
                ex,
                "Post-commit refund threw an unhandled exception for cancelled order {OrderId} ({OrderNumber}), payment {PaymentId}",
                order.Id,
                order.OrderNumber,
                pendingRefund.PaymentId);

            await realtimeNotifier.NotifyDispatchAlertAsync(
                order.Id,
                $"Automatic refund of {pendingRefund.Amount:0.00} EGP encountered an error after order {order.OrderNumber} cancellation. Manual refund required.",
                ct);
        }
    }

    private sealed record PlaceOrderTxOutcome(
        OrderEntity Order,
        IReadOnlyList<Guid> SoldOutProductIds,
        bool IsIdempotentReplay);

    private sealed record PendingOnlineRefund(
        Guid PaymentId,
        decimal Amount,
        Guid ActorUserId,
        string ReasonCode);

    private sealed record CancelOrderTxOutcome(
        OrderEntity Order,
        IReadOnlyList<(Guid CourierId, Guid OfferId)> ExpiredOffers,
        DeliveryEntity? CancelledDelivery,
        PendingOnlineRefund? PendingRefund = null);

    private async Task DispatchAndClearAsync(IHasDomainEvents? aggregate, CancellationToken ct)
    {
        if (aggregate is null || aggregate.DomainEvents.Count == 0)
            return;

        var events = aggregate.DomainEvents.ToList();
        aggregate.ClearDomainEvents();
        await domainEventDispatcher.DispatchAsync(events, ct);
    }
}
