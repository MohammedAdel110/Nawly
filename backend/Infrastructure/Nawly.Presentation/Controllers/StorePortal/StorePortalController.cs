using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.AspNetCore.RateLimiting;
using Nawly.Abstraction.IServices.Attachment;
using Nawly.Abstraction.IServices.Catalog;
using Nawly.Abstraction.IServices.Finance;
using Nawly.Abstraction.IServices.Order;
using Nawly.Abstraction.IServices.Review;
using Nawly.Abstraction.IServices.Store;
using Nawly.Presentation.Extensions;
using Nawly.Shared.Common.Params.Finance;
using Nawly.Shared.Common.Params.Order;
using Nawly.Shared.Common.Params.Review;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Attachment;
using Nawly.Shared.DTOs.Catalog;
using Nawly.Shared.DTOs.Finance;
using Nawly.Shared.DTOs.Order;
using Nawly.Shared.DTOs.Review;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.EnumHelper.FinanceEnums;
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Presentation.Controllers.StorePortal;

[Authorize(Policy = "VendorOrderAccess")]
[Route("api/v1/store-portal")]
public sealed class StorePortalController(
    IStoreService storeService,
    ICatalogService catalogService,
    IOrderService orderService,
    IFinanceService financeService,
    IReviewService reviewService,
    IAttachmentService attachmentService) : ApiBaseController
{
    [HttpGet("dashboard")]
    public async Task<IActionResult> GetDashboard([FromQuery] Guid? storeId, CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await storeService.GetDashboardAsync(resolvedStoreId, ct);
        return HandleResult(result);
    }

    [HttpGet("orders")]
    public async Task<IActionResult> GetOrders(
        [FromQuery] OrderQueryParams queryParams,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await orderService.GetStoreOrdersAsync(resolvedStoreId, queryParams, ct);
        return HandleResult(result);
    }

    [HttpGet("orders/{orderId:guid}")]
    public async Task<IActionResult> GetOrderDetails(Guid orderId, [FromQuery] Guid? storeId, CancellationToken ct)
    {
        if (!TryGetAuthenticatedUserId(out var userId))
            return UnauthorizedProblem();

        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await orderService.GetOrderDetailsAsync(
            orderId,
            userId,
            CurrentUser.Roles,
            resolvedStoreId,
            ct);

        return HandleResult(result);
    }

    [HttpPost("orders/{orderId:guid}/accept")]
    public async Task<IActionResult> AcceptOrder(
        Guid orderId,
        [FromBody] AcceptOrderDto request,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryGetAuthenticatedUserId(out var userId))
            return UnauthorizedProblem();

        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await orderService.AcceptOrderAsync(resolvedStoreId, orderId, userId, request, ct);
        return HandleResult(result);
    }

    [HttpPost("orders/{orderId:guid}/reject")]
    public async Task<IActionResult> RejectOrder(
        Guid orderId,
        [FromBody] RejectOrderDto request,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryGetAuthenticatedUserId(out var userId))
            return UnauthorizedProblem();

        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await orderService.RejectOrderAsync(resolvedStoreId, orderId, userId, request, ct);
        return HandleResult(result);
    }

    [HttpPost("orders/{orderId:guid}/preparing")]
    public async Task<IActionResult> MarkPreparing(Guid orderId, [FromQuery] Guid? storeId, CancellationToken ct)
    {
        if (!TryGetAuthenticatedUserId(out var userId))
            return UnauthorizedProblem();

        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await orderService.MarkPreparingAsync(resolvedStoreId, orderId, userId, ct);
        return HandleResult(result);
    }

    [HttpPost("orders/{orderId:guid}/ready")]
    public async Task<IActionResult> MarkReadyForPickup(Guid orderId, [FromQuery] Guid? storeId, CancellationToken ct)
    {
        if (!TryGetAuthenticatedUserId(out var userId))
            return UnauthorizedProblem();

        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await orderService.MarkReadyForPickupAsync(resolvedStoreId, orderId, userId, ct);
        return HandleResult(result);
    }

    [HttpPost("orders/{orderId:guid}/out-for-delivery")]
    public async Task<IActionResult> MarkOutForSelfDelivery(Guid orderId, [FromQuery] Guid? storeId, CancellationToken ct)
    {
        if (!TryGetAuthenticatedUserId(out var userId))
            return UnauthorizedProblem();

        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await orderService.MarkOutForSelfDeliveryAsync(resolvedStoreId, orderId, userId, ct);
        return HandleResult(result);
    }

    [EnableRateLimiting("pin-verify")]
    [HttpPost("orders/{orderId:guid}/complete")]
    public async Task<IActionResult> CompleteOrder(
        Guid orderId,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] CompleteStoreOrderDto? request = null,
        [FromQuery] Guid? storeId = null,
        [FromQuery] string? confirmationCode = null,
        CancellationToken ct = default)
    {
        if (!TryGetAuthenticatedUserId(out var userId))
            return UnauthorizedProblem();

        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var effectiveCode = !string.IsNullOrWhiteSpace(request?.ConfirmationCode)
            ? request.ConfirmationCode
            : confirmationCode;

        var result = await orderService.CompleteStoreOrderAsync(resolvedStoreId, orderId, userId, effectiveCode, ct);
        return HandleResult(result);
    }

    [HttpGet("settings")]
    public async Task<IActionResult> GetSettings([FromQuery] Guid? storeId, CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await storeService.GetStoreByIdAsync(resolvedStoreId, ct);
        return HandleResult(result);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpPut("settings")]
    public async Task<IActionResult> UpdateSettings(
        [FromBody] UpdateStoreSettingsDto request,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryGetAuthenticatedUserId(out var userId))
            return UnauthorizedProblem();

        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await storeService.UpdateSettingsAsync(resolvedStoreId, userId, request, ct);
        return HandleResult(result);
    }

    [HttpGet("opening-hours")]
    public async Task<IActionResult> GetOpeningHours([FromQuery] Guid? storeId, CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await storeService.GetStoreByIdAsync(resolvedStoreId, ct);
        if (result.IsFailure)
            return HandleResult(result);

        return Ok(result.Value.OpeningHours);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpPut("opening-hours")]
    public async Task<IActionResult> UpdateOpeningHours(
        [FromBody] IReadOnlyList<StoreOpeningHourDto> hours,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryGetAuthenticatedUserId(out var userId))
            return UnauthorizedProblem();

        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await storeService.UpdateOpeningHoursAsync(resolvedStoreId, userId, hours, ct);
        return HandleResult(result);
    }

    [HttpPost("pause")]
    public async Task<IActionResult> PauseStore(
        [FromBody] PauseStoreDto request,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryGetAuthenticatedUserId(out var userId))
            return UnauthorizedProblem();

        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await storeService.PauseStoreAsync(resolvedStoreId, userId, request, ct);
        return HandleResult(result);
    }

    [HttpPost("resume")]
    public async Task<IActionResult> ResumeStore([FromQuery] Guid? storeId, CancellationToken ct)
    {
        if (!TryGetAuthenticatedUserId(out var userId))
            return UnauthorizedProblem();

        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await storeService.ResumeStoreAsync(resolvedStoreId, userId, ct);
        return HandleResult(result);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpGet("staff")]
    public async Task<IActionResult> GetStaff([FromQuery] Guid? storeId, CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await storeService.GetStaffAsync(resolvedStoreId, ct);
        return HandleResult(result);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpPost("staff")]
    public async Task<IActionResult> AddStaff(
        [FromBody] AddStoreStaffDto request,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryGetAuthenticatedUserId(out var userId))
            return UnauthorizedProblem();

        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await storeService.AddStaffAsync(resolvedStoreId, userId, request, ct);
        return HandleResult(result, StatusCodes.Status201Created);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpDelete("staff/{staffUserId:guid}")]
    public async Task<IActionResult> RemoveStaff(Guid staffUserId, [FromQuery] Guid? storeId, CancellationToken ct)
    {
        if (!TryGetAuthenticatedUserId(out var userId))
            return UnauthorizedProblem();

        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await storeService.RemoveStaffAsync(resolvedStoreId, userId, staffUserId, ct);
        return HandleResult(result);
    }

    [HttpGet("menu")]
    public async Task<IActionResult> GetMenu([FromQuery] Guid? storeId, CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await catalogService.GetStoreMenuAsync(resolvedStoreId, includeUnavailable: true, ct);
        return HandleResult(result);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpPost("menu/categories")]
    public async Task<IActionResult> CreateMenuCategory(
        [FromBody] UpsertMenuCategoryDto request,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await catalogService.CreateMenuCategoryAsync(resolvedStoreId, request, ct);
        return HandleResult(result, StatusCodes.Status201Created);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpPut("menu/categories/{categoryId:guid}")]
    public async Task<IActionResult> UpdateMenuCategory(
        Guid categoryId,
        [FromBody] UpsertMenuCategoryDto request,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await catalogService.UpdateMenuCategoryAsync(resolvedStoreId, categoryId, request, ct);
        return HandleResult(result);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpDelete("menu/categories/{categoryId:guid}")]
    public async Task<IActionResult> DeleteMenuCategory(Guid categoryId, [FromQuery] Guid? storeId, CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await catalogService.DeleteMenuCategoryAsync(resolvedStoreId, categoryId, ct);
        return HandleResult(result);
    }

    [HttpGet("menu/products/{productId:guid}")]
    public async Task<IActionResult> GetProductById(Guid productId, [FromQuery] Guid? storeId, CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await catalogService.GetProductByIdAsync(resolvedStoreId, productId, ct);
        return HandleResult(result);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpPost("menu/products")]
    public async Task<IActionResult> CreateProduct(
        [FromBody] UpsertProductDto request,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await catalogService.CreateProductAsync(resolvedStoreId, request, ct);
        return HandleResult(result, StatusCodes.Status201Created);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpPut("menu/products/{productId:guid}")]
    public async Task<IActionResult> UpdateProduct(
        Guid productId,
        [FromBody] UpsertProductDto request,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await catalogService.UpdateProductAsync(resolvedStoreId, productId, request, ct);
        return HandleResult(result);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpDelete("menu/products/{productId:guid}")]
    public async Task<IActionResult> DeleteProduct(Guid productId, [FromQuery] Guid? storeId, CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await catalogService.DeleteProductAsync(resolvedStoreId, productId, ct);
        return HandleResult(result);
    }

    [HttpPatch("menu/products/{productId:guid}/availability")]
    public async Task<IActionResult> ToggleProductAvailability(
        Guid productId,
        [FromBody] ToggleProductAvailabilityDto request,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await catalogService.ToggleProductAvailabilityAsync(resolvedStoreId, productId, request, ct);
        return HandleResult(result);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpPost("menu/products/{productId:guid}/option-groups")]
    public async Task<IActionResult> CreateOptionGroup(
        Guid productId,
        [FromBody] UpsertProductOptionGroupDto request,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await catalogService.UpsertOptionGroupAsync(resolvedStoreId, productId, null, request, ct);
        return HandleResult(result, StatusCodes.Status201Created);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpPut("menu/products/{productId:guid}/option-groups/{groupId:guid}")]
    public async Task<IActionResult> UpdateOptionGroup(
        Guid productId,
        Guid groupId,
        [FromBody] UpsertProductOptionGroupDto request,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await catalogService.UpsertOptionGroupAsync(resolvedStoreId, productId, groupId, request, ct);
        return HandleResult(result);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpDelete("menu/products/{productId:guid}/option-groups/{groupId:guid}")]
    public async Task<IActionResult> DeleteOptionGroup(
        Guid productId,
        Guid groupId,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await catalogService.DeleteOptionGroupAsync(resolvedStoreId, productId, groupId, ct);
        return HandleResult(result);
    }

    [HttpGet("reviews")]
    public async Task<IActionResult> GetReviews(
        [FromQuery] ReviewQueryParams queryParams,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        queryParams.StoreId = resolvedStoreId;
        var result = await reviewService.GetReviewsAsync(queryParams, ct);
        return HandleResult(result);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpPost("reviews/{reviewId:guid}/reply")]
    public async Task<IActionResult> ReplyToReview(
        Guid reviewId,
        [FromBody] ReplyReviewDto request,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await reviewService.ReplyToReviewAsync(resolvedStoreId, reviewId, request, ct);
        return HandleResult(result);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [EnableRateLimiting("media-upload")]
    [HttpPost("media/upload")]
    [RequestSizeLimit(5 * 1024 * 1024)]
    public async Task<IActionResult> UploadMedia(
        IFormFile? file,
        [FromQuery] Guid? storeId = null,
        CancellationToken ct = default)
    {
        if (!TryResolveStoreId(storeId, out _, out var errorResult))
            return errorResult!;

        if (file is null || file.Length <= 0)
        {
            return HandleResult(Result.Failure<UploadedFileDto>(
                Error.Validation("attachment.file_required", "Image file is required.")));
        }

        await using var stream = file.OpenReadStream();
        var result = await attachmentService.UploadImageAsync(
            stream,
            file.FileName,
            file.ContentType ?? string.Empty,
            file.Length,
            MediaStorageFolders.Catalog,
            ct);

        return HandleResult(result, StatusCodes.Status201Created);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpGet("finance/ledger")]
    public async Task<IActionResult> GetFinanceLedger([FromQuery] Guid? storeId, CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await financeService.GetLedgerEntriesAsync(LedgerAccountType.Store, resolvedStoreId, ct);
        return HandleResult(result);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpGet("finance/settlements")]
    public async Task<IActionResult> GetSettlements(
        [FromQuery] SettlementQueryParams queryParams,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        queryParams.PartyType = SettlementPartyType.Store;
        queryParams.PartyId = resolvedStoreId;

        var result = await financeService.GetSettlementsAsync(queryParams, ct);
        return HandleResult(result);
    }

    [Authorize(Policy = "VendorOwnerAccess")]
    [HttpGet("finance/settlements/{settlementId:guid}")]
    public async Task<IActionResult> GetSettlementById(
        Guid settlementId,
        [FromQuery] Guid? storeId,
        CancellationToken ct)
    {
        if (!TryResolveStoreId(storeId, out var resolvedStoreId, out var errorResult))
            return errorResult!;

        var result = await financeService.GetSettlementByIdAsync(settlementId, ct);
        if (result.IsFailure)
            return HandleResult(result);

        if (result.Value.PartyType != SettlementPartyType.Store || result.Value.PartyId != resolvedStoreId)
        {
            return HandleResult(Result.Failure<SettlementDto>(Error.Forbidden(
                "store.forbidden_settlement_scope",
                "You do not have permission to view another party's settlement.")));
        }

        return HandleResult(result);
    }

    private bool TryResolveStoreId(Guid? explicitStoreId, out Guid resolvedStoreId, out IActionResult? errorResult)
    {
        if (CurrentUser.Roles.Any(RoleNames.IsAdminRole))
        {
            var candidate = explicitStoreId ?? CurrentUser.StoreId;
            if (candidate is { } adminStoreId && adminStoreId != Guid.Empty)
            {
                resolvedStoreId = adminStoreId;
                errorResult = null;
                return true;
            }

            resolvedStoreId = Guid.Empty;
            errorResult = Result.Failure(Error.Forbidden(
                "store.context_missing",
                "Specify a valid storeId query parameter for admin store portal access."))
                .ToActionResult(this);
            return false;
        }

        if (CurrentUser.StoreId is not { } tokenStoreId || tokenStoreId == Guid.Empty)
        {
            resolvedStoreId = Guid.Empty;
            errorResult = Result.Failure(Error.Forbidden(
                "store.context_missing",
                "Authenticated vendor account is not linked to an active store."))
                .ToActionResult(this);
            return false;
        }

        if (explicitStoreId.HasValue && explicitStoreId.Value != tokenStoreId)
        {
            resolvedStoreId = Guid.Empty;
            errorResult = Result.Failure(Error.Forbidden(
                "store.forbidden_store_scope",
                "You do not have permission to access another store's portal."))
                .ToActionResult(this);
            return false;
        }

        resolvedStoreId = tokenStoreId;
        errorResult = null;
        return true;
    }
}
