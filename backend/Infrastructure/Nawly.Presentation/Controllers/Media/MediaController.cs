using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Nawly.Abstraction.IServices.Attachment;
using Nawly.Shared.EnumHelper.UserEnums;

namespace Nawly.Presentation.Controllers.Media;

[Route("api/v1/media")]
public sealed class MediaController(IAttachmentService attachmentService) : ApiBaseController
{
    [AllowAnonymous]
    [HttpGet("private/{**storageKey}")]
    public async Task<IActionResult> GetPrivateMedia(
        string storageKey,
        [FromQuery] long? exp,
        [FromQuery] string? sig,
        CancellationToken ct)
    {
        var isAuthorizedAdmin = CurrentUser.IsAuthenticated &&
            (CurrentUser.HasRole(RoleNames.AdminSuper) || CurrentUser.HasRole(RoleNames.AdminOperations));

        var result = await attachmentService.OpenPrivateMediaAsync(storageKey, exp, sig, isAuthorizedAdmin, ct);
        if (result.IsFailure)
            return HandleResult(result);

        Response.Headers["Cache-Control"] = "private, no-store, max-age=0";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        Response.Headers["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; style-src 'none'; script-src 'none'";

        return File(result.Value.Stream, result.Value.ContentType, enableRangeProcessing: false);
    }

    [Authorize(Policy = "AdminOps")]
    [HttpGet("signed-url")]
    public async Task<IActionResult> GetSignedUrl([FromQuery] string storageKey, CancellationToken ct)
    {
        var result = await attachmentService.GetDownloadUrlAsync(storageKey, ct);
        if (result.IsFailure)
            return HandleResult(result);

        return Ok(new { url = result.Value });
    }
}
