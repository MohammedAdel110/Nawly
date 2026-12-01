using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Nawly.Abstraction.IServices.Payment;
using Nawly.Shared.Common.Results;

namespace Nawly.Presentation.Filters;

/// <summary>
/// Hard-locks online payment initiation, webhook, and refund endpoints when <c>Payments:OnlinePaymentsEnabled</c> is false.
/// Runs as an <see cref="IAsyncResourceFilter"/> before model binding, request body buffering, and action execution.
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class OnlinePaymentsGateAttribute() : TypeFilterAttribute(typeof(OnlinePaymentsGateFilter));

public sealed class OnlinePaymentsGateFilter(IPaymentService paymentService) : IAsyncResourceFilter
{
    public async Task OnResourceExecutionAsync(ResourceExecutingContext context, ResourceExecutionDelegate next)
    {
        if (!await paymentService.IsOnlinePaymentsEnabledAsync(context.HttpContext.RequestAborted))
        {
            var error = Error.ServiceUnavailable(
                "payment.online_disabled",
                "Online payments are disabled for Phase 1; only Cash on Delivery is supported.");

            var problemDetails = new ProblemDetails
            {
                Status = StatusCodes.Status503ServiceUnavailable,
                Title = error.Code,
                Detail = error.Message,
                Type = "https://httpstatuses.io/503",
                Instance = context.HttpContext.Request.Path.Value
            };
            problemDetails.Extensions["code"] = error.Code;
            problemDetails.Extensions["traceId"] = context.HttpContext.TraceIdentifier;

            context.Result = new ObjectResult(problemDetails)
            {
                StatusCode = StatusCodes.Status503ServiceUnavailable
            };
            return;
        }

        await next();
    }
}
