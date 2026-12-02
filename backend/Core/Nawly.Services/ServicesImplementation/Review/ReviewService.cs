using Microsoft.EntityFrameworkCore;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Review;
using Nawly.Domain.Contracts.SpecificReposPattern;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Models.Catalog;
using Nawly.Domain.Models.Engagement;
using Nawly.Domain.Models.Identity;
using Nawly.Services.Mapping.ReviewMapping;
using Nawly.Services.Specifications.OrderSpec;
using Nawly.Services.Specifications.ReviewSpec;
using Nawly.Shared.Common.Pagination;
using Nawly.Shared.Common.Params.Review;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Review;
using Nawly.Shared.EnumHelper.OrderEnums;
using StoreEntity = Nawly.Domain.Models.Catalog.Store;

namespace Nawly.Services.ServicesImplementation.Review;

public sealed class ReviewService(
    IUnitOfWork unitOfWork,
    IOrderRepository orderRepository,
    IDeliveryRepository deliveryRepository,
    ICurrentUser currentUser,
    IClock clock) : IReviewService
{
    public async Task<Result<ReviewDto>> CreateReviewAsync(
        Guid customerUserId,
        Guid orderId,
        CreateReviewDto request,
        CancellationToken ct = default)
    {
        try
        {
            return await unitOfWork.ExecuteInTransactionAsync(async txCt =>
            {
                var customer = await ServiceHelpers.ResolveCustomerProfileAsync(unitOfWork, customerUserId, txCt);
                if (customer is null)
                    return Result.Failure<ReviewDto>(Error.NotFound("review.order_not_found", "Order not found."));

                var order = await orderRepository.GetByIdWithSpecAsync(new OrderWithDetailsSpecification(orderId, asNoTracking: true), txCt);
                if (order is null || order.CustomerId != customer.Id)
                    return Result.Failure<ReviewDto>(Error.NotFound("review.order_not_found", "Order not found."));

                if (order.Status != OrderStatus.Delivered)
                    return Result.Failure<ReviewDto>(Error.Unprocessable("review.order_not_delivered", "Only delivered orders can be reviewed."));

                var reviewRepo = unitOfWork.GetRepository<Domain.Models.Engagement.Review, Guid>();
                var existing = await reviewRepo.GetByIdWithSpecAsync(new ReviewByOrderIdSpecification(orderId), txCt);
                if (existing is not null)
                    return Result.Failure<ReviewDto>(Error.Conflict("review.already_submitted", "You have already reviewed this order."));

                var delivery = await deliveryRepository.GetByOrderIdAsync(orderId, txCt);
                var courierId = delivery?.CourierId;

                var storeRepo = unitOfWork.GetRepository<StoreEntity, Guid>();
                var store = await storeRepo.GetByIdAsync(order.StoreId, txCt);
                if (store is not null)
                {
                    store.UpdateRatingAggregate(request.StoreRating);
                    storeRepo.Update(store);
                }

                if (courierId.HasValue && request.CourierRating.HasValue)
                {
                    var courierRepo = unitOfWork.GetRepository<CourierProfile, Guid>();
                    var courier = await courierRepo.GetByIdAsync(courierId.Value, txCt);
                    if (courier is not null)
                    {
                        var total = (courier.RatingAvg * courier.RatingCount) + request.CourierRating.Value;
                        courier.RatingCount++;
                        courier.RatingAvg = decimal.Round(total / courier.RatingCount, 2, MidpointRounding.AwayFromZero);
                        courierRepo.Update(courier);
                    }
                }

                var review = new Domain.Models.Engagement.Review
                {
                    OrderId = order.Id,
                    CustomerId = customer.Id,
                    Customer = customer,
                    StoreId = order.StoreId,
                    Store = store!,
                    CourierId = courierId,
                    StoreRating = request.StoreRating,
                    CourierRating = courierId.HasValue ? request.CourierRating : null,
                    Comment = request.Comment?.Trim(),
                    CreatedAt = clock.UtcNow
                };

                await reviewRepo.AddAsync(review, txCt);
                await unitOfWork.SaveChangesAsync(txCt);
                return Result.Success(review.ToDto());
            }, ct);
        }
        catch (DbUpdateException ex) when (IsDuplicateOrderReviewViolation(ex))
        {
            return Result.Failure<ReviewDto>(Error.Conflict("review.already_submitted", "You have already reviewed this order."));
        }
    }

    public async Task<Result<PaginationResponse<ReviewDto>>> GetReviewsAsync(
        ReviewQueryParams queryParams,
        CancellationToken ct = default)
    {
        var repo = unitOfWork.GetRepository<Domain.Models.Engagement.Review, Guid>();
        var items = await repo.GetAllWithSpecAsync(new ReviewsFilterSpecification(queryParams), ct);
        var count = await repo.GetCountAsync(new ReviewsCountSpecification(queryParams), ct);

        return Result.Success(new PaginationResponse<ReviewDto>(
            queryParams.PageIndex,
            queryParams.PageSize,
            count,
            items.Select(r => r.ToDto()).ToList()));
    }

    public async Task<Result<ReviewDto>> ReplyToReviewAsync(
        Guid storeId,
        Guid reviewId,
        ReplyReviewDto request,
        CancellationToken ct = default)
    {
        var repo = unitOfWork.GetRepository<Domain.Models.Engagement.Review, Guid>();
        var review = await repo.GetByIdWithSpecAsync(new ReviewByIdWithDetailsSpecification(reviewId), ct);
        if (review is null || review.StoreId != storeId)
            return Result.Failure<ReviewDto>(Error.NotFound("review.not_found", "Review not found."));

        review.StoreReply = request.Reply.Trim();
        review.StoreRepliedAt = clock.UtcNow;
        review.UpdatedAt = clock.UtcNow;
        repo.Update(review);
        await unitOfWork.SaveChangesAsync(ct);

        return Result.Success(review.ToDto());
    }

    public async Task<Result<ReviewDto>> ModerateReviewAsync(
        Guid adminUserId,
        Guid reviewId,
        ModerateReviewDto request,
        CancellationToken ct = default)
    {
        return await unitOfWork.ExecuteInTransactionAsync(async txCt =>
        {
            var repo = unitOfWork.GetRepository<Domain.Models.Engagement.Review, Guid>();
            var review = await repo.GetByIdWithSpecAsync(new ReviewByIdWithDetailsSpecification(reviewId), txCt);
            if (review is null)
                return Result.Failure<ReviewDto>(Error.NotFound("review.not_found", "Review not found."));

            var oldStatus = review.Status;
            review.Status = request.Status;
            review.UpdatedAt = clock.UtcNow;
            review.UpdatedBy = adminUserId.ToString();
            repo.Update(review);
            await unitOfWork.SaveChangesAsync(txCt);

            // Recalculate Store and Courier visible rating aggregates atomically inside the same transaction.
            var storeReviews = await repo.GetAllWithSpecAsync(new VisibleReviewsForStoreSpecification(review.StoreId), txCt);
            var storeRepo = unitOfWork.GetRepository<StoreEntity, Guid>();
            var store = await storeRepo.GetByIdAsync(review.StoreId, txCt);
            if (store is not null)
            {
                store.RatingCount = storeReviews.Count;
                store.RatingAvg = storeReviews.Count > 0
                    ? decimal.Round((decimal)storeReviews.Average(r => r.StoreRating), 2, MidpointRounding.AwayFromZero)
                    : 0m;
                storeRepo.Update(store);
            }

            if (review.CourierId.HasValue)
            {
                var courierReviews = await repo.GetAllWithSpecAsync(new VisibleReviewsForCourierSpecification(review.CourierId.Value), txCt);
                var courierRepo = unitOfWork.GetRepository<CourierProfile, Guid>();
                var courier = await courierRepo.GetByIdAsync(review.CourierId.Value, txCt);
                if (courier is not null)
                {
                    courier.RatingCount = courierReviews.Count;
                    courier.RatingAvg = courierReviews.Count > 0
                        ? decimal.Round((decimal)courierReviews.Average(r => r.CourierRating!.Value), 2, MidpointRounding.AwayFromZero)
                        : 0m;
                    courierRepo.Update(courier);
                }
            }

            await ServiceHelpers.WriteAuditLogAsync(
                unitOfWork,
                clock,
                currentUser,
                adminUserId,
                "ModerateReview",
                nameof(Domain.Models.Engagement.Review),
                review.Id.ToString(),
                oldStatus.ToString(),
                $"{request.Status} ({request.Reason})",
                txCt);

            await unitOfWork.SaveChangesAsync(txCt);

            return Result.Success(review.ToDto());
        }, ct);
    }

    private static bool IsDuplicateOrderReviewViolation(DbUpdateException ex)
    {
        if (ex is DbUpdateConcurrencyException)
            return false;

        var msg = ex.InnerException?.Message ?? ex.Message;
        return msg.Contains("ix_reviews_order_id", StringComparison.OrdinalIgnoreCase);
    }
}
