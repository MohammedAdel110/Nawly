using Nawly.Domain.Contracts.SpecificationPattern.BaseSpec;
using Nawly.Domain.Models.Engagement;
using Nawly.Shared.Common.Params.Review;

namespace Nawly.Services.Specifications.ReviewSpec;

public sealed class ReviewsFilterSpecification : BaseSpecifications<Review, Guid>
{
    public ReviewsFilterSpecification(ReviewQueryParams queryParams)
    {
        var storeId = queryParams.StoreId;
        var status = queryParams.Status;
        var rating = queryParams.Rating;

        Criteria = r => !r.IsDeleted
            && (storeId == null || r.StoreId == storeId)
            && (status == null || r.Status == status)
            && (rating == null || r.StoreRating == rating);

        AddInclude(r => r.Store);
        AddInclude("Customer.User");
        AddOrderBy(r => r.CreatedAt, isDescending: true);
        ApplyPaging(queryParams.PageSize, queryParams.PageIndex);
        ApplyAsNoTracking();
        ApplySplitQuery();
    }
}

public sealed class ReviewsCountSpecification : BaseSpecifications<Review, Guid>
{
    public ReviewsCountSpecification(ReviewQueryParams queryParams)
    {
        var storeId = queryParams.StoreId;
        var status = queryParams.Status;
        var rating = queryParams.Rating;

        Criteria = r => !r.IsDeleted
            && (storeId == null || r.StoreId == storeId)
            && (status == null || r.Status == status)
            && (rating == null || r.StoreRating == rating);
    }
}

public sealed class ReviewByOrderIdSpecification : BaseSpecifications<Review, Guid>
{
    public ReviewByOrderIdSpecification(Guid orderId)
        : base(r => !r.IsDeleted && r.OrderId == orderId)
    {
        AddInclude(r => r.Store);
        AddInclude("Customer.User");
    }
}

public sealed class ReviewByIdWithDetailsSpecification : BaseSpecifications<Review, Guid>
{
    public ReviewByIdWithDetailsSpecification(Guid reviewId, bool asNoTracking = false)
        : base(r => !r.IsDeleted && r.Id == reviewId)
    {
        AddInclude(r => r.Store);
        AddInclude("Customer.User");
        if (asNoTracking)
            ApplyAsNoTracking();
    }
}

public sealed class VisibleReviewsForStoreSpecification : BaseSpecifications<Review, Guid>
{
    public VisibleReviewsForStoreSpecification(Guid storeId)
        : base(r => !r.IsDeleted && r.StoreId == storeId && r.Status == Nawly.Shared.EnumHelper.SupportEnums.ReviewStatus.Visible)
    {
        ApplyAsNoTracking();
    }
}

public sealed class VisibleReviewsForCourierSpecification : BaseSpecifications<Review, Guid>
{
    public VisibleReviewsForCourierSpecification(Guid courierId)
        : base(r => !r.IsDeleted && r.CourierId == courierId && r.CourierRating != null && r.Status == Nawly.Shared.EnumHelper.SupportEnums.ReviewStatus.Visible)
    {
        ApplyAsNoTracking();
    }
}
