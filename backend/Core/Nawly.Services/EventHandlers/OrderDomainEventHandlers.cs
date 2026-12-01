using Nawly.Abstraction.IServices.Delivery;
using Nawly.Abstraction.IServices.Finance;
using Nawly.Abstraction.IServices.Notification;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Events;
using Nawly.Domain.Models.Identity;
using Nawly.Services.Specifications.OrderSpec;
using Nawly.Services.Specifications.PaymentSpec;
using Nawly.Shared.EnumHelper.NotificationEnums;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Shared.EnumHelper.PaymentEnums;
using Nawly.Shared.EnumHelper.StoreEnums;

namespace Nawly.Services.EventHandlers;

internal static class OrderNotificationHelper
{
    public static async Task NotifyCustomerAsync(
        IUnitOfWork unitOfWork,
        IRealtimeNotifier realtimeNotifier,
        INotificationService notificationService,
        Guid orderId,
        Guid customerProfileId,
        Guid storeId,
        OrderStatus status,
        NotificationType notificationType,
        string title,
        string body,
        DateTimeOffset? estimatedDeliveryAt,
        CancellationToken ct)
    {
        var customer = await unitOfWork.GetRepository<CustomerProfile, Guid>().GetByIdAsync(customerProfileId, ct);
        var customerUserId = customer?.UserId ?? customerProfileId;

        await realtimeNotifier.NotifyOrderStatusChangedAsync(
            orderId,
            customerUserId,
            storeId,
            status,
            estimatedDeliveryAt,
            ct);

        await notificationService.SendToUserAsync(
            customerUserId,
            notificationType,
            title,
            body,
            NotificationChannelFlags.InApp,
            null,
            ct);
    }

    public static async Task CancelPendingPaymentIfAnyAsync(
        IUnitOfWork unitOfWork,
        Guid orderId,
        CancellationToken ct)
    {
        var paymentRepo = unitOfWork.GetRepository<Domain.Models.Payments.Payment, Guid>();
        var payment = await paymentRepo.GetByIdWithSpecAsync(new PaymentByOrderIdSpecification(orderId, asNoTracking: false), ct);
        if (payment is { Status: PaymentStatus.Unpaid or PaymentStatus.Pending })
        {
            payment.Status = PaymentStatus.Cancelled;
            payment.UpdatedAt = DateTimeOffset.UtcNow;
            paymentRepo.Update(payment);
            await unitOfWork.SaveChangesAsync(ct);
        }
    }
}

public sealed class OrderDeliveredEventHandler(
    IUnitOfWork unitOfWork,
    IFinanceService financeService,
    IRealtimeNotifier realtimeNotifier,
    INotificationService notificationService) : IDomainEventHandler<OrderDeliveredEvent>
{
    public async Task HandleAsync(OrderDeliveredEvent domainEvent, CancellationToken cancellationToken = default)
    {
        await financeService.RecordOrderCompletedLedgerAsync(domainEvent.OrderId, cancellationToken);

        await OrderNotificationHelper.NotifyCustomerAsync(
            unitOfWork,
            realtimeNotifier,
            notificationService,
            domainEvent.OrderId,
            domainEvent.CustomerId,
            domainEvent.StoreId,
            OrderStatus.Delivered,
            NotificationType.OrderDelivered,
            "Order Delivered",
            "Your order has been delivered. Enjoy!",
            null,
            cancellationToken);
    }
}

public sealed class OrderAcceptedEventHandler(
    IUnitOfWork unitOfWork,
    IRealtimeNotifier realtimeNotifier,
    INotificationService notificationService) : IDomainEventHandler<OrderAcceptedEvent>
{
    public Task HandleAsync(OrderAcceptedEvent domainEvent, CancellationToken cancellationToken = default)
        => OrderNotificationHelper.NotifyCustomerAsync(
            unitOfWork,
            realtimeNotifier,
            notificationService,
            domainEvent.OrderId,
            domainEvent.CustomerId,
            domainEvent.StoreId,
            OrderStatus.Accepted,
            NotificationType.OrderAccepted,
            "Order Accepted",
            $"The store accepted your order (prep ~{domainEvent.PrepMinutes} min).",
            domainEvent.OccurredAt.AddMinutes(domainEvent.PrepMinutes + 20),
            cancellationToken);
}

public sealed class OrderPreparingEventHandler(
    IUnitOfWork unitOfWork,
    IRealtimeNotifier realtimeNotifier,
    INotificationService notificationService) : IDomainEventHandler<OrderPreparingEvent>
{
    public Task HandleAsync(OrderPreparingEvent domainEvent, CancellationToken cancellationToken = default)
        => OrderNotificationHelper.NotifyCustomerAsync(
            unitOfWork,
            realtimeNotifier,
            notificationService,
            domainEvent.OrderId,
            domainEvent.CustomerId,
            domainEvent.StoreId,
            OrderStatus.Preparing,
            NotificationType.OrderPreparing,
            "Order Preparing",
            "Your order is now being prepared.",
            null,
            cancellationToken);
}

public sealed class OrderReadyForPickupEventHandler(
    IUnitOfWork unitOfWork,
    IOrderRepository orderRepository,
    IDeliveryService deliveryService,
    IRealtimeNotifier realtimeNotifier,
    INotificationService notificationService) : IDomainEventHandler<OrderReadyForPickupEvent>
{
    public async Task HandleAsync(OrderReadyForPickupEvent domainEvent, CancellationToken cancellationToken = default)
    {
        if (domainEvent.FulfilmentType == FulfilmentType.Delivery)
        {
            var order = await orderRepository.GetByIdWithSpecAsync(
                new OrderWithDetailsSpecification(domainEvent.OrderId, asNoTracking: true),
                cancellationToken);

            if (order is not null
                && !order.IsTerminal
                && order.Store.DeliveryMode == DeliveryMode.PlatformCourier)
            {
                var createResult = await deliveryService.CreateForOrderAsync(domainEvent.OrderId, cancellationToken);
                if (createResult.IsFailure)
                {
                    throw new InvalidOperationException(
                        $"Failed creating delivery for ReadyForPickup order {domainEvent.OrderId}: {createResult.Error.Code} ({createResult.Error.Message}).");
                }
            }
        }

        await OrderNotificationHelper.NotifyCustomerAsync(
            unitOfWork,
            realtimeNotifier,
            notificationService,
            domainEvent.OrderId,
            domainEvent.CustomerId,
            domainEvent.StoreId,
            OrderStatus.ReadyForPickup,
            NotificationType.OrderReady,
            "Order Ready",
            domainEvent.FulfilmentType == FulfilmentType.Pickup
                ? "Your order is ready for pickup at the store."
                : "Your order is ready and awaiting courier pickup.",
            null,
            cancellationToken);
    }
}

public sealed class OrderPickedUpEventHandler(
    IUnitOfWork unitOfWork,
    IRealtimeNotifier realtimeNotifier,
    INotificationService notificationService) : IDomainEventHandler<OrderPickedUpEvent>
{
    public Task HandleAsync(OrderPickedUpEvent domainEvent, CancellationToken cancellationToken = default)
        => OrderNotificationHelper.NotifyCustomerAsync(
            unitOfWork,
            realtimeNotifier,
            notificationService,
            domainEvent.OrderId,
            domainEvent.CustomerId,
            domainEvent.StoreId,
            OrderStatus.PickedUp,
            NotificationType.OrderPickedUp,
            "Order Picked Up",
            "Your courier is on the way with your order.",
            null,
            cancellationToken);
}

public sealed class OrderRejectedEventHandler(
    IUnitOfWork unitOfWork,
    IRealtimeNotifier realtimeNotifier,
    INotificationService notificationService) : IDomainEventHandler<OrderRejectedEvent>
{
    public async Task HandleAsync(OrderRejectedEvent domainEvent, CancellationToken cancellationToken = default)
    {
        await OrderNotificationHelper.CancelPendingPaymentIfAnyAsync(unitOfWork, domainEvent.OrderId, cancellationToken);

        await OrderNotificationHelper.NotifyCustomerAsync(
            unitOfWork,
            realtimeNotifier,
            notificationService,
            domainEvent.OrderId,
            domainEvent.CustomerId,
            domainEvent.StoreId,
            OrderStatus.Rejected,
            NotificationType.OrderRejected,
            "Order Rejected",
            domainEvent.ReasonText ?? "Sorry, the store could not fulfill your order.",
            null,
            cancellationToken);
    }
}

public sealed class OrderCancelledEventHandler(
    IUnitOfWork unitOfWork,
    IRealtimeNotifier realtimeNotifier,
    INotificationService notificationService) : IDomainEventHandler<OrderCancelledEvent>
{
    public async Task HandleAsync(OrderCancelledEvent domainEvent, CancellationToken cancellationToken = default)
    {
        await OrderNotificationHelper.CancelPendingPaymentIfAnyAsync(unitOfWork, domainEvent.OrderId, cancellationToken);

        await OrderNotificationHelper.NotifyCustomerAsync(
            unitOfWork,
            realtimeNotifier,
            notificationService,
            domainEvent.OrderId,
            domainEvent.CustomerId,
            domainEvent.StoreId,
            OrderStatus.Cancelled,
            NotificationType.OrderCancelled,
            "Order Cancelled",
            "Your order has been cancelled.",
            null,
            cancellationToken);
    }
}

public sealed class OrderFailedEventHandler(
    IUnitOfWork unitOfWork,
    IRealtimeNotifier realtimeNotifier,
    INotificationService notificationService) : IDomainEventHandler<OrderFailedEvent>
{
    public Task HandleAsync(OrderFailedEvent domainEvent, CancellationToken cancellationToken = default)
        => OrderNotificationHelper.NotifyCustomerAsync(
            unitOfWork,
            realtimeNotifier,
            notificationService,
            domainEvent.OrderId,
            domainEvent.CustomerId,
            domainEvent.StoreId,
            OrderStatus.Failed,
            NotificationType.OrderCancelled,
            "Delivery Failed",
            domainEvent.Reason ?? "We could not complete delivery of your order.",
            null,
            cancellationToken);
}
