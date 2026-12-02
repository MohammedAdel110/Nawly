using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Delivery;
using Nawly.Abstraction.IServices.Dispatch;
using Nawly.Abstraction.IServices.Notification;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Events;
using Nawly.Domain.Models.Delivery;
using Nawly.Domain.Models.Identity;
using Nawly.Domain.ValueObjects;
using Nawly.Services.Mapping.DeliveryMapping;
using Nawly.Services.Specifications.CourierSpec;
using Nawly.Services.Specifications.DeliverySpec;
using Nawly.Services.Specifications.OrderSpec;
using Nawly.Services.Specifications.PromotionSpec;
using Nawly.Shared.Common.Configuration;
using Nawly.Shared.Common.Pagination;
using Nawly.Shared.Common.Params.Delivery;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Admin;
using Nawly.Shared.DTOs.Delivery;
using Nawly.Shared.EnumHelper.DeliveryEnums;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;
using DeliveryEntity = Nawly.Domain.Models.Delivery.Delivery;
using OrderEntity = Nawly.Domain.Models.Ordering.Order;

namespace Nawly.Services.ServicesImplementation.Delivery;

public sealed class DeliveryService(
    IUnitOfWork unitOfWork,
    IDeliveryRepository deliveryRepository,
    IOrderRepository orderRepository,
    IDispatchStrategy dispatchStrategy,
    IRealtimeNotifier realtimeNotifier,
    IDomainEventDispatcher domainEventDispatcher,
    ICurrentUser currentUser,
    IClock clock,
    IOptions<NawlyOperationalOptions> operationalOptions,
    SecretCodeProtector secretCodeProtector) : IDeliveryService
{
    public async Task<Result<DeliveryDto>> CreateForOrderAsync(Guid orderId, CancellationToken ct = default)
    {
        var existing = await deliveryRepository.GetByOrderIdAsync(orderId, ct);
        if (existing is not null)
        {
            if (existing.Status == DeliveryStatus.Unassigned && existing.Offers.Count == 0)
            {
                await DispatchWaveAsync(existing.Id, 1, ct);
                existing = await deliveryRepository.GetByIdWithSpecAsync(new DeliveryWithDetailsSpecification(existing.Id, asNoTracking: true), ct)
                           ?? existing;
            }

            return Result.Success(existing.ToDto());
        }

        var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(orderId, asNoTracking: true), ct);
        if (order is null)
            return Result.Failure<DeliveryDto>(Error.NotFound("delivery.order_not_found", "Order not found."));

        var distanceKm = 1.5;
        var storePt = order.Store.GetGeoPoint();
        if (storePt is not null && order.Latitude.HasValue && order.Longitude.HasValue)
            distanceKm = storePt.HaversineDistanceKm(new GeoPoint(order.Latitude.Value, order.Longitude.Value));

        var basePayout = await ServiceHelpers.GetDecimalSettingAsync(
            unitOfWork, "Courier:BasePayoutEgp", operationalOptions.Value.BaseCourierPayout, ct);
        var perKmPayout = await ServiceHelpers.GetDecimalSettingAsync(
            unitOfWork, "Courier:PerKmPayoutEgp", operationalOptions.Value.PerKmCourierPayout, ct);
        var payout = decimal.Round(basePayout + ((decimal)distanceKm * perKmPayout), 2, MidpointRounding.AwayFromZero);
        var codAmount = order.PaymentMethod == PaymentMethod.Cash ? order.Total : 0m;

        var delivery = new DeliveryEntity
        {
            OrderId = order.Id,
            DistanceKm = distanceKm,
            CourierPayout = payout,
            CodAmount = codAmount,
            CreatedAt = clock.UtcNow
        };

        try
        {
            await deliveryRepository.AddAsync(delivery, ct);
            await unitOfWork.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (ex is not DbUpdateConcurrencyException &&
            (ex.InnerException?.Message ?? ex.Message).Contains("ix_deliveries_order_id", StringComparison.OrdinalIgnoreCase))
        {
            var raced = await deliveryRepository.GetByOrderIdAsync(orderId, ct);
            if (raced is not null)
                return Result.Success(raced.ToDto());
            throw;
        }

        await DispatchWaveAsync(delivery.Id, 1, ct);

        var reloaded = await deliveryRepository.GetByIdWithSpecAsync(new DeliveryWithDetailsSpecification(delivery.Id, asNoTracking: true), ct);
        return Result.Success(reloaded!.ToDto());
    }

    public async Task<Result<int>> DispatchWaveAsync(Guid deliveryId, int wave, CancellationToken ct = default)
    {
        var delivery = await deliveryRepository.GetByIdWithSpecAsync(new DeliveryWithDetailsSpecification(deliveryId), ct);
        if (delivery is null)
            return Result.Failure<int>(Error.NotFound("delivery.not_found", "Delivery not found."));

        if (delivery.CourierId.HasValue || delivery.Status is not (DeliveryStatus.Unassigned or DeliveryStatus.Offered))
            return Result.Success(0);

        var store = delivery.Order.Store;
        if (!store.Latitude.HasValue || !store.Longitude.HasValue)
            return Result.Success(0);

        var freshLocationCutoff = clock.UtcNow.AddMinutes(-5);
        var maxCashOnHand = await ServiceHelpers.GetDecimalSettingAsync(
            unitOfWork, "Courier:MaxCashOnHandLimitEgp", operationalOptions.Value.MaxCourierCashOnHandLimitEgp, ct);
        var offerValiditySeconds = await ServiceHelpers.GetIntSettingAsync(
            unitOfWork, "Dispatch:OfferValiditySeconds", operationalOptions.Value.DispatchOfferValiditySeconds, ct);
        var maxWaves = await ServiceHelpers.GetIntSettingAsync(
            unitOfWork, "Dispatch:MaxWaves", operationalOptions.Value.DispatchMaxWaves, ct);

        var eligibleCouriers = await deliveryRepository.GetEligibleCouriersForDispatchAsync(
            freshLocationCutoff,
            maxCashOnHand > 0m ? maxCashOnHand : null,
            ct);

        var alreadyOffered = delivery.Offers.Select(o => o.CourierId).ToHashSet();
        var candidates = new List<DispatchCandidate>();

        foreach (var courier in eligibleCouriers)
        {
            if (alreadyOffered.Contains(courier.Id) || !courier.LastLat.HasValue || !courier.LastLng.HasValue)
                continue;

            candidates.Add(new DispatchCandidate(
                courier.Id,
                courier.LastLat.Value,
                courier.LastLng.Value,
                courier.RatingAvg,
                courier.LastDeliveredAt,
                0,
                Math.Max(1, courier.MaxConcurrentDeliveries)));
        }

        var selectedIds = dispatchStrategy.SelectCandidatesForWave(candidates, store.Latitude.Value, store.Longitude.Value, wave);
        if (selectedIds.Count == 0 && candidates.Count > 0)
            selectedIds = dispatchStrategy.SelectCandidatesForWave(candidates, store.Latitude.Value, store.Longitude.Value, 1);

        if (selectedIds.Count == 0)
        {
            if (wave >= maxWaves)
                await realtimeNotifier.NotifyDispatchAlertAsync(delivery.OrderId, "No eligible couriers available for delivery.", ct);

            return Result.Success(0);
        }

        var offerValidity = TimeSpan.FromSeconds(Math.Clamp(offerValiditySeconds, 10, 300));
        var createdOffers = new List<DeliveryOffer>();
        foreach (var courierId in selectedIds)
        {
            var offer = delivery.CreateOffer(courierId, wave, clock.UtcNow, offerValidity);
            offer.Delivery = delivery;
            createdOffers.Add(offer);
        }

        deliveryRepository.Update(delivery);
        await unitOfWork.SaveChangesAsync(ct);

        foreach (var offer in createdOffers)
            await realtimeNotifier.NotifyDeliveryOfferAsync(offer.CourierId, offer.ToDto(), ct);

        await DispatchAndClearAsync(delivery, ct);
        return Result.Success(createdOffers.Count);
    }

    public async Task<Result<IReadOnlyList<DeliveryOfferDto>>> GetPendingOffersForCourierAsync(
        Guid courierUserId,
        CancellationToken ct = default)
    {
        var courier = await unitOfWork
            .GetRepository<CourierProfile, Guid>()
            .GetByIdWithSpecAsync(new CourierByUserIdSpecification(courierUserId, asNoTracking: true), ct);

        if (courier is null)
            return Result.Failure<IReadOnlyList<DeliveryOfferDto>>(Error.NotFound("courier.not_found", "Courier profile not found."));

        var offers = await unitOfWork
            .GetRepository<DeliveryOffer, Guid>()
            .GetAllWithSpecAsync(new PendingOffersForCourierSpecification(courier.Id, clock.UtcNow), ct);

        return Result.Success<IReadOnlyList<DeliveryOfferDto>>(offers.Select(o => o.ToDto()).ToList());
    }

    public async Task<Result<DeliveryDto>> AcceptOfferAsync(Guid courierUserId, Guid offerId, CancellationToken ct = default)
    {
        var txOutcome = await unitOfWork.ExecuteInTransactionAsync(async txCt =>
        {
            // Lock the courier profile row (SELECT ... FOR UPDATE) so concurrent offer acceptances by the same courier serialize atomically.
            var courier = await deliveryRepository.LockAndGetCourierByUserIdAsync(courierUserId, txCt);
            if (courier is null || courier.Status != CourierStatus.Approved)
                return Result.Failure<AcceptOfferTxOutcome>(Error.Forbidden("courier.not_approved", "Courier is not approved."));

            var offer = await unitOfWork
                .GetRepository<DeliveryOffer, Guid>()
                .GetByIdWithSpecAsync(new DeliveryOfferWithDetailsSpecification(offerId, courier.Id), txCt);

            if (offer is null)
                return Result.Failure<AcceptOfferTxOutcome>(Error.NotFound("delivery.offer_not_found", "Delivery offer not found."));

            if (!offer.IsStillValid(clock.UtcNow))
                return Result.Failure<AcceptOfferTxOutcome>(Error.Conflict("delivery.offer_expired", "This delivery offer has expired or been answered."));

            // With the exclusive row lock held on courier_profiles, evaluate active deliveries and COD cash limits atomically.
            var activeDeliveries = await deliveryRepository.GetActiveByCourierIdAsync(courier.Id, txCt);
            var maxConcurrent = Math.Max(1, courier.MaxConcurrentDeliveries);
            if (activeDeliveries.Count >= maxConcurrent)
            {
                return Result.Failure<AcceptOfferTxOutcome>(Error.Conflict(
                    "courier.max_concurrent_deliveries_reached",
                    $"Maximum concurrent active deliveries limit ({maxConcurrent}) has been reached."));
            }

            var maxCashOnHand = await ServiceHelpers.GetDecimalSettingAsync(
                unitOfWork,
                "Courier:MaxCashOnHandLimitEgp",
                operationalOptions.Value.MaxCourierCashOnHandLimitEgp,
                txCt);

            if (offer.Delivery.CodAmount > 0m && maxCashOnHand > 0m)
            {
                var inFlightCod = activeDeliveries.Sum(d => d.CodAmount);
                var projectedCashOnHand = courier.CashOnHand + inFlightCod + offer.Delivery.CodAmount;
                if (courier.CashOnHand >= maxCashOnHand || projectedCashOnHand > maxCashOnHand)
                {
                    return Result.Failure<AcceptOfferTxOutcome>(Error.Conflict(
                        "courier.cod_limit_exceeded",
                        $"Accepting this COD delivery would exceed your maximum cash-on-hand limit of {maxCashOnHand:0.00} EGP. Please reconcile cash on hand first."));
                }
            }

            var claimed = await deliveryRepository.TryAssignCourierAtomicallyAsync(offer.DeliveryId, courier.Id, clock.UtcNow, txCt);
            if (!claimed)
            {
                return Result.Failure<AcceptOfferTxOutcome>(Error.Conflict(
                    "delivery.already_claimed",
                    "Delivery has already been claimed by another courier."));
            }

            var delivery = await deliveryRepository.GetByIdWithSpecAsync(new DeliveryWithDetailsSpecification(offer.DeliveryId), txCt);
            if (delivery is null)
                return Result.Failure<AcceptOfferTxOutcome>(Error.NotFound("delivery.not_found", "Delivery not found."));

            var competingCouriers = delivery.Offers
                .Where(o => o.CourierId != courier.Id && o.Response == DeliveryOfferResponse.Pending)
                .Select(o => (o.CourierId, o.Id))
                .ToList();

            var assignResult = delivery.AssignCourier(courier.Id, clock.UtcNow);
            if (assignResult.IsFailure)
                return Result.Failure<AcceptOfferTxOutcome>(assignResult.Error);

            delivery.Courier = courier;
            deliveryRepository.Update(delivery);
            await unitOfWork.SaveChangesAsync(txCt);

            return Result.Success(new AcceptOfferTxOutcome(delivery, competingCouriers));
        }, ct);

        if (txOutcome.IsFailure)
            return Result.Failure<DeliveryDto>(txOutcome.Error);

        var (assignedDelivery, competing) = txOutcome.Value;
        foreach (var (otherCourierId, otherOfferId) in competing)
            await realtimeNotifier.NotifyOfferExpiredOrTakenAsync(otherCourierId, otherOfferId, ct);

        await DispatchAndClearAsync(assignedDelivery, ct);
        return Result.Success(assignedDelivery.ToDto());
    }

    public async Task<Result> DeclineOfferAsync(Guid courierUserId, Guid offerId, CancellationToken ct = default)
    {
        var courier = await unitOfWork
            .GetRepository<CourierProfile, Guid>()
            .GetByIdWithSpecAsync(new CourierByUserIdSpecification(courierUserId, asNoTracking: true), ct);

        if (courier is null)
            return Result.Failure(Error.NotFound("courier.not_found", "Courier profile not found."));

        var offerRepo = unitOfWork.GetRepository<DeliveryOffer, Guid>();
        var offer = await offerRepo.GetByIdWithSpecAsync(new DeliveryOfferWithDetailsSpecification(offerId, courier.Id), ct);
        if (offer is null)
            return Result.Failure(Error.NotFound("delivery.offer_not_found", "Delivery offer not found."));

        if (offer.Response == DeliveryOfferResponse.Pending)
        {
            offer.Response = DeliveryOfferResponse.Declined;
            offer.RespondedAt = clock.UtcNow;
            offerRepo.Update(offer);
            await unitOfWork.SaveChangesAsync(ct);
        }

        return Result.Success();
    }

    public async Task<Result<DeliveryDto?>> GetActiveDeliveryForCourierAsync(Guid courierUserId, CancellationToken ct = default)
    {
        var courier = await unitOfWork
            .GetRepository<CourierProfile, Guid>()
            .GetByIdWithSpecAsync(new CourierByUserIdSpecification(courierUserId, asNoTracking: true), ct);

        if (courier is null)
            return Result.Failure<DeliveryDto?>(Error.NotFound("courier.not_found", "Courier profile not found."));

        var active = await deliveryRepository.GetByIdWithSpecAsync(new ActiveDeliveryForCourierSpecification(courier.Id), ct);
        return Result.Success<DeliveryDto?>(active?.ToDto());
    }

    public async Task<Result<DeliveryDto>> GetDeliveryByIdForCourierAsync(
        Guid courierUserId,
        Guid deliveryId,
        CancellationToken ct = default)
    {
        var courier = await unitOfWork
            .GetRepository<CourierProfile, Guid>()
            .GetByIdWithSpecAsync(new CourierByUserIdSpecification(courierUserId, asNoTracking: true), ct);

        if (courier is null)
            return Result.Failure<DeliveryDto>(Error.NotFound("courier.not_found", "Courier profile not found."));

        var delivery = await deliveryRepository.GetByIdWithSpecAsync(new DeliveryWithDetailsSpecification(deliveryId, asNoTracking: true), ct);
        if (delivery is null)
            return Result.Failure<DeliveryDto>(Error.NotFound("delivery.not_found", "Delivery not found."));

        if (delivery.CourierId != courier.Id)
            return Result.Failure<DeliveryDto>(Error.Forbidden("delivery.forbidden", "You do not have access to this delivery."));

        return Result.Success(delivery.ToDto());
    }

    public async Task<Result<PaginationResponse<DeliveryDto>>> SearchDeliveriesForCourierAsync(
        Guid courierUserId,
        DeliveryQueryParams queryParams,
        CancellationToken ct = default)
    {
        var courier = await unitOfWork
            .GetRepository<CourierProfile, Guid>()
            .GetByIdWithSpecAsync(new CourierByUserIdSpecification(courierUserId, asNoTracking: true), ct);

        if (courier is null)
            return Result.Failure<PaginationResponse<DeliveryDto>>(Error.NotFound("courier.not_found", "Courier profile not found."));

        queryParams.CourierId = courier.Id;
        var items = await deliveryRepository.GetAllWithSpecAsync(new DeliveriesFilterSpecification(queryParams), ct);
        var count = await deliveryRepository.GetCountAsync(new DeliveriesCountSpecification(queryParams), ct);

        return Result.Success(new PaginationResponse<DeliveryDto>(
            queryParams.PageIndex,
            queryParams.PageSize,
            count,
            items.Select(d => d.ToDto(isAdminViewer: false)).ToList()));
    }

    public async Task<Result<PaginationResponse<DeliveryDto>>> SearchDeliveriesAsync(
        DeliveryQueryParams queryParams,
        CancellationToken ct = default)
    {
        var items = await deliveryRepository.GetAllWithSpecAsync(new DeliveriesFilterSpecification(queryParams), ct);
        var count = await deliveryRepository.GetCountAsync(new DeliveriesCountSpecification(queryParams), ct);

        return Result.Success(new PaginationResponse<DeliveryDto>(
            queryParams.PageIndex,
            queryParams.PageSize,
            count,
            items.Select(d => d.ToDto(isAdminViewer: true)).ToList()));
    }

    public async Task<Result<DeliveryDto>> MarkArrivedAtStoreAsync(Guid courierUserId, Guid deliveryId, CancellationToken ct = default)
    {
        var (courier, delivery, error) = await LoadCourierDeliveryAsync(courierUserId, deliveryId, ct);
        if (error is not null)
            return Result.Failure<DeliveryDto>(error);

        var result = delivery!.MarkArrivedAtStore(courier!.Id, clock.UtcNow);
        if (result.IsFailure)
            return Result.Failure<DeliveryDto>(result.Error);

        deliveryRepository.Update(delivery);
        await unitOfWork.SaveChangesAsync(ct);
        await DispatchAndClearAsync(delivery, ct);
        return Result.Success(delivery.ToDto());
    }

    public async Task<Result<DeliveryDto>> MarkPickedUpAsync(Guid courierUserId, Guid deliveryId, CancellationToken ct = default)
    {
        var (courier, delivery, error) = await LoadCourierDeliveryAsync(courierUserId, deliveryId, ct);
        if (error is not null)
            return Result.Failure<DeliveryDto>(error);

        var result = delivery!.MarkPickedUp(courier!.Id, clock.UtcNow);
        if (result.IsFailure)
            return Result.Failure<DeliveryDto>(result.Error);

        var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(delivery.OrderId), ct);
        if (order is not null && order.Status == OrderStatus.ReadyForPickup)
        {
            var orderResult = order.MarkPickedUp(courierUserId, OrderActorRole.Courier, courier.Id, clock.UtcNow);
            if (orderResult.IsSuccess)
                orderRepository.Update(order);
        }

        deliveryRepository.Update(delivery);
        await unitOfWork.SaveChangesAsync(ct);

        await DispatchAndClearAsync(delivery, ct);
        if (order is not null && order.DomainEvents.Count > 0)
        {
            var events = order.DomainEvents.ToList();
            order.ClearDomainEvents();
            await domainEventDispatcher.DispatchAsync(events, ct);
        }

        return Result.Success(delivery.ToDto());
    }

    public async Task<Result<DeliveryDto>> MarkArrivedAtCustomerAsync(Guid courierUserId, Guid deliveryId, CancellationToken ct = default)
    {
        var (courier, delivery, error) = await LoadCourierDeliveryAsync(courierUserId, deliveryId, ct);
        if (error is not null)
            return Result.Failure<DeliveryDto>(error);

        var result = delivery!.MarkArrivedAtCustomer(courier!.Id, clock.UtcNow);
        if (result.IsFailure)
            return Result.Failure<DeliveryDto>(result.Error);

        deliveryRepository.Update(delivery);
        await unitOfWork.SaveChangesAsync(ct);
        await DispatchAndClearAsync(delivery, ct);
        return Result.Success(delivery.ToDto());
    }

    public async Task<Result<DeliveryDto>> MarkDeliveredAsync(
        Guid courierUserId,
        Guid deliveryId,
        ConfirmDeliveryCodeDto request,
        CancellationToken ct = default)
    {
        var txOutcome = await unitOfWork.ExecuteInTransactionAsync(async txCt =>
        {
            // Serialize against FinanceService.ReconcileCourierCashAsync on CourierProfile row lock (FOR NO KEY UPDATE).
            var courier = await deliveryRepository.LockAndGetCourierByUserIdAsync(courierUserId, txCt);
            if (courier is null)
                return Result.Failure<MarkDeliveredTxOutcome>(Error.NotFound("courier.not_found", "Courier profile not found."));

            var delivery = await deliveryRepository.GetByIdWithSpecAsync(new DeliveryWithDetailsSpecification(deliveryId), txCt);
            if (delivery is null)
                return Result.Failure<MarkDeliveredTxOutcome>(Error.NotFound("delivery.not_found", "Delivery not found."));

            // Enforce courier ownership and valid delivery state BEFORE evaluating or incrementing failed PIN attempts.
            if (delivery.CourierId != courier.Id)
            {
                return Result.Failure<MarkDeliveredTxOutcome>(Error.Forbidden(
                    "delivery.not_assigned_courier",
                    "You are not assigned to this delivery."));
            }

            if (delivery.Status is not (DeliveryStatus.PickedUp or DeliveryStatus.AtCustomer))
            {
                return Result.Failure<MarkDeliveredTxOutcome>(Error.Conflict(
                    "delivery.invalid_transition",
                    $"Cannot transition delivery from '{delivery.Status}' to '{DeliveryStatus.Delivered}'."));
            }

            var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(delivery.OrderId), txCt);
            if (order is null)
                return Result.Failure<MarkDeliveredTxOutcome>(Error.NotFound("delivery.order_not_found", "Associated order not found."));

            if (delivery.IsPinLocked)
            {
                return Result.Failure<MarkDeliveredTxOutcome>(Error.Locked(
                    "delivery.pin_locked",
                    "Too many invalid PIN attempts. Please contact operations support."));
            }

            if (string.IsNullOrWhiteSpace(request.Code) ||
                !secretCodeProtector.VerifyProtectedDeliveryPin(request.Code, order.Id, order.DeliveryPinCiphertext))
            {
                var pinAttemptNow = clock.UtcNow;
                delivery.PinAttempts += 1;
                delivery.UpdatedAt = pinAttemptNow;
                deliveryRepository.Update(delivery);
                await unitOfWork.SaveChangesAsync(txCt);

                var failureError = delivery.IsPinLocked
                    ? Error.Locked("delivery.pin_locked", "Too many invalid PIN attempts. Delivery confirmation is locked.")
                    : Error.Validation("delivery.invalid_pin", "Invalid 4-digit delivery confirmation code.");

                // Return Result.Success so ExecuteInTransactionAsync commits the incremented PinAttempts counter.
                return Result.Success(new MarkDeliveredTxOutcome(
                    null,
                    null,
                    failureError,
                    delivery.IsPinLocked,
                    order.Id,
                    order.OrderNumber,
                    delivery.PinAttempts));
            }

            if (delivery.CodAmount > 0m && request.CodCollectedAmount.HasValue && request.CodCollectedAmount.Value != delivery.CodAmount)
            {
                return Result.Failure<MarkDeliveredTxOutcome>(Error.Validation(
                    "delivery.invalid_cod_amount",
                    $"Collected COD amount must equal {delivery.CodAmount:0.00} EGP."));
            }

            var txNow = clock.UtcNow;
            var codCollected = delivery.CodAmount > 0m ? delivery.CodAmount : (decimal?)null;
            var deliveryResult = delivery.MarkDelivered(courier.Id, codCollected, request.ProofPhotoRef, txNow);
            if (deliveryResult.IsFailure)
                return Result.Failure<MarkDeliveredTxOutcome>(deliveryResult.Error);

            var orderResult = order.MarkDelivered(courierUserId, OrderActorRole.Courier, courier.Id, txNow);
            if (orderResult.IsFailure)
                return Result.Failure<MarkDeliveredTxOutcome>(orderResult.Error);

            if (codCollected.HasValue && codCollected.Value > 0m)
                courier.AddCashOnHand(codCollected.Value);

            courier.LastDeliveredAt = txNow;
            courier.UpdatedAt = txNow;

            var customer = await unitOfWork.GetRepository<CustomerProfile, Guid>().GetByIdAsync(order.CustomerId, txCt);
            if (customer is not null)
            {
                customer.RecordDeliveryCompleted();
                unitOfWork.GetRepository<CustomerProfile, Guid>().Update(customer);
            }

            unitOfWork.GetRepository<CourierProfile, Guid>().Update(courier);
            deliveryRepository.Update(delivery);
            orderRepository.Update(order);
            await unitOfWork.SaveChangesAsync(txCt);

            return Result.Success(new MarkDeliveredTxOutcome(delivery, order, null, false, null, null, 0));
        }, ct);

        if (txOutcome.IsFailure)
            return Result.Failure<DeliveryDto>(txOutcome.Error);

        if (txOutcome.Value.CommittedFailureError is not null)
        {
            if (txOutcome.Value.PinLockedAlertNeeded)
            {
                await realtimeNotifier.NotifyDispatchAlertAsync(
                    txOutcome.Value.AlertOrderId!.Value,
                    $"Delivery PIN locked after {txOutcome.Value.AlertPinAttempts} failed attempts on order {txOutcome.Value.AlertOrderNumber}.",
                    ct);
            }

            return Result.Failure<DeliveryDto>(txOutcome.Value.CommittedFailureError);
        }

        var completedDelivery = txOutcome.Value.Delivery!;
        var completedOrder = txOutcome.Value.Order!;
        await DispatchAndClearAsync(completedDelivery, ct);
        if (completedOrder.DomainEvents.Count > 0)
        {
            var events = completedOrder.DomainEvents.ToList();
            completedOrder.ClearDomainEvents();
            await domainEventDispatcher.DispatchAsync(events, ct);
        }

        return Result.Success(completedDelivery.ToDto());
    }

    public async Task<Result<DeliveryDto>> MarkFailedAsync(
        Guid courierUserId,
        Guid deliveryId,
        FailDeliveryDto request,
        CancellationToken ct = default)
    {
        var txOutcome = await unitOfWork.ExecuteInTransactionAsync(async txCt =>
        {
            var (courier, delivery, error) = await LoadCourierDeliveryAsync(courierUserId, deliveryId, txCt);
            if (error is not null)
                return Result.Failure<(DeliveryEntity Delivery, OrderEntity? Order)>(error);

            var txNow = clock.UtcNow;
            var result = delivery!.MarkFailed(courier!.Id, request.ReasonCode, request.Note, null, txNow);
            if (result.IsFailure)
                return Result.Failure<(DeliveryEntity Delivery, OrderEntity? Order)>(result.Error);

            var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(delivery.OrderId), txCt);
            if (order is not null && order.Status is OrderStatus.ReadyForPickup or OrderStatus.PickedUp)
            {
                var cancelCode = request.ReasonCode == DeliveryFailureReason.CustomerUnreachable
                    ? CancelReasonCode.CustomerUnreachable
                    : CancelReasonCode.CourierFault;
                var orderFailResult = order.MarkFailed(courierUserId, OrderActorRole.Courier, cancelCode, request.Note, txNow);
                if (orderFailResult.IsFailure)
                    return Result.Failure<(DeliveryEntity Delivery, OrderEntity? Order)>(orderFailResult.Error);

                orderRepository.Update(order);

                if (request.ReasonCode == DeliveryFailureReason.CustomerUnreachable)
                {
                    var customer = await unitOfWork.GetRepository<CustomerProfile, Guid>().GetByIdAsync(order.CustomerId, txCt);
                    if (customer is not null)
                    {
                        customer.RecordNoShow();
                        unitOfWork.GetRepository<CustomerProfile, Guid>().Update(customer);
                    }
                }
            }

            deliveryRepository.Update(delivery);
            await unitOfWork.SaveChangesAsync(txCt);

            return Result.Success((delivery, order));
        }, ct);

        if (txOutcome.IsFailure)
            return Result.Failure<DeliveryDto>(txOutcome.Error);

        var (failedDelivery, failedOrder) = txOutcome.Value;
        await DispatchAndClearAsync(failedDelivery, ct);
        if (failedOrder is not null && failedOrder.DomainEvents.Count > 0)
        {
            var events = failedOrder.DomainEvents.ToList();
            failedOrder.ClearDomainEvents();
            await domainEventDispatcher.DispatchAsync(events, ct);
        }

        return Result.Success(failedDelivery.ToDto());
    }

    public async Task<Result<DeliveryDto>> AssignCourierManuallyAsync(
        Guid adminUserId,
        Guid deliveryId,
        AssignCourierRequestDto request,
        CancellationToken ct = default)
    {
        var delivery = await deliveryRepository.GetByIdWithSpecAsync(new DeliveryWithDetailsSpecification(deliveryId), ct);
        if (delivery is null)
            return Result.Failure<DeliveryDto>(Error.NotFound("delivery.not_found", "Delivery not found."));

        var courier = await unitOfWork
            .GetRepository<CourierProfile, Guid>()
            .GetByIdWithSpecAsync(new CourierByIdWithUserSpecification(request.CourierId), ct);
        if (courier is null || courier.Status != CourierStatus.Approved)
            return Result.Failure<DeliveryDto>(Error.NotFound("courier.not_found", "Approved courier not found."));

        if (delivery.CourierId.HasValue && delivery.CourierId.Value != courier.Id)
        {
            var unassign = delivery.UnassignForReassignment(clock.UtcNow);
            if (unassign.IsFailure)
                return Result.Failure<DeliveryDto>(unassign.Error);
        }

        var competingCouriers = delivery.Offers
            .Where(o => !o.IsDeleted && o.CourierId != courier.Id && o.Response == DeliveryOfferResponse.Pending)
            .Select(o => (o.CourierId, o.Id))
            .ToList();

        var assign = delivery.AssignCourier(courier.Id, clock.UtcNow);
        if (assign.IsFailure)
            return Result.Failure<DeliveryDto>(assign.Error);

        delivery.Courier = courier;
        delivery.UpdatedBy = adminUserId.ToString();
        deliveryRepository.Update(delivery);
        await ServiceHelpers.WriteAuditLogAsync(
            unitOfWork,
            clock,
            currentUser,
            adminUserId,
            "delivery.manual_assign",
            "Delivery",
            delivery.Id.ToString(),
            null,
            System.Text.Json.JsonSerializer.Serialize(new { courierId = courier.Id, orderId = delivery.OrderId }),
            ct);
        await unitOfWork.SaveChangesAsync(ct);

        foreach (var (otherCourierId, otherOfferId) in competingCouriers)
            await realtimeNotifier.NotifyOfferExpiredOrTakenAsync(otherCourierId, otherOfferId, ct);

        await DispatchAndClearAsync(delivery, ct);
        return Result.Success(delivery.ToDto(isAdminViewer: true));
    }

    private async Task<(CourierProfile? Courier, DeliveryEntity? Delivery, Error? Error)> LoadCourierDeliveryAsync(
        Guid courierUserId,
        Guid deliveryId,
        CancellationToken ct)
    {
        var courier = await unitOfWork
            .GetRepository<CourierProfile, Guid>()
            .GetByIdWithSpecAsync(new CourierByUserIdSpecification(courierUserId), ct);

        if (courier is null)
            return (null, null, Error.NotFound("courier.not_found", "Courier profile not found."));

        var delivery = await deliveryRepository.GetByIdWithSpecAsync(new DeliveryWithDetailsSpecification(deliveryId), ct);
        if (delivery is null)
            return (courier, null, Error.NotFound("delivery.not_found", "Delivery not found."));

        return (courier, delivery, null);
    }

    private async Task DispatchAndClearAsync(DeliveryEntity delivery, CancellationToken ct)
    {
        if (delivery.DomainEvents.Count == 0)
            return;

        var events = delivery.DomainEvents.ToList();
        delivery.ClearDomainEvents();
        await domainEventDispatcher.DispatchAsync(events, ct);
    }

    private sealed record AcceptOfferTxOutcome(
        DeliveryEntity Delivery,
        IReadOnlyList<(Guid CourierId, Guid OfferId)> CompetingCouriers);

    private sealed record MarkDeliveredTxOutcome(
        DeliveryEntity? Delivery,
        OrderEntity? Order,
        Error? CommittedFailureError,
        bool PinLockedAlertNeeded,
        Guid? AlertOrderId,
        string? AlertOrderNumber,
        int AlertPinAttempts);
}
