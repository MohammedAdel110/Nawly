using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Nawly.Domain.Exceptions;
using Nawly.Domain.Exceptions.BusinessRule;

namespace Nawly.Web.Middleware;

public sealed class GlobalExceptionMiddleware(
    RequestDelegate next,
    ILogger<GlobalExceptionMiddleware> logger,
    IWebHostEnvironment environment)
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await next(context);
        }
        catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested)
        {
            logger.LogInformation(
                "Request {Method} {Path} was cancelled by client (CorrelationId: {CorrelationId})",
                context.Request.Method,
                context.Request.Path,
                context.TraceIdentifier);

            if (!context.Response.HasStarted)
                context.Response.StatusCode = 499;
        }
        catch (DbUpdateConcurrencyException ex)
        {
            logger.LogWarning(
                ex,
                "Optimistic concurrency conflict on {Method} {Path} (CorrelationId: {CorrelationId})",
                context.Request.Method,
                context.Request.Path,
                context.TraceIdentifier);

            if (context.Response.HasStarted)
                throw;

            await WriteProblemDetailsAsync(
                context,
                StatusCodes.Status409Conflict,
                "common.concurrency_conflict",
                "This record was modified by another request. Please refresh and try again.");
        }
        catch (Exception ex) when (TryMapDomainException(ex, out var statusCode, out var code, out var detail, out var errors))
        {
            logger.LogWarning(
                ex,
                "Domain exception on {Method} {Path} mapped to HTTP {StatusCode} ({Code}) (CorrelationId: {CorrelationId})",
                context.Request.Method,
                context.Request.Path,
                statusCode,
                code,
                context.TraceIdentifier);

            if (context.Response.HasStarted)
                throw;

            await WriteProblemDetailsAsync(context, statusCode, code, detail, errors);
        }
        catch (Exception ex)
        {
            logger.LogError(
                ex,
                "Unhandled exception while processing {Method} {Path} (CorrelationId: {CorrelationId})",
                context.Request.Method,
                context.Request.Path,
                context.TraceIdentifier);

            if (context.Response.HasStarted)
                throw;

            var detail = environment.IsDevelopment()
                ? ex.Message
                : "An unexpected error occurred. Please retry or contact support.";

            await WriteProblemDetailsAsync(
                context,
                StatusCodes.Status500InternalServerError,
                "server.unexpected_error",
                detail);
        }
    }

    private static bool TryMapDomainException(
        Exception exception,
        out int statusCode,
        out string code,
        out string detail,
        out IEnumerable<string>? errors)
    {
        switch (exception)
        {
            case BadRequestCustomException ex:
                statusCode = StatusCodes.Status400BadRequest;
                code = ex.Code;
                detail = ex.Message;
                errors = ex.Errors;
                return true;

            case UnauthorizedCustomException ex:
                statusCode = StatusCodes.Status401Unauthorized;
                code = ex.Code;
                detail = ex.Message;
                errors = null;
                return true;

            case ForbiddenCustomException ex:
                statusCode = StatusCodes.Status403Forbidden;
                code = ex.Code;
                detail = ex.Message;
                errors = null;
                return true;

            case NotFoundCustomException ex:
                statusCode = StatusCodes.Status404NotFound;
                code = ex.Code;
                detail = ex.Message;
                errors = null;
                return true;

            case ConflictCustomException ex:
                statusCode = StatusCodes.Status409Conflict;
                code = ex.Code;
                detail = ex.Message;
                errors = null;
                return true;

            case BusinessRuleValidationException ex:
                statusCode = StatusCodes.Status422UnprocessableEntity;
                code = ex.Code;
                detail = ex.Message;
                errors = null;
                return true;

            default:
                statusCode = default;
                code = string.Empty;
                detail = string.Empty;
                errors = null;
                return false;
        }
    }

    private static async Task WriteProblemDetailsAsync(
        HttpContext context,
        int statusCode,
        string code,
        string detail,
        IEnumerable<string>? errors = null)
    {
        context.Response.StatusCode = statusCode;
        context.Response.ContentType = "application/problem+json";

        var problemDetails = new ProblemDetails
        {
            Status = statusCode,
            Title = code,
            Detail = detail,
            Type = $"https://httpstatuses.io/{statusCode}",
            Instance = context.Request.Path.Value
        };

        problemDetails.Extensions["code"] = code;
        problemDetails.Extensions["correlationId"] = context.TraceIdentifier;

        if (errors is not null)
        {
            var errorArray = errors.Where(e => !string.IsNullOrWhiteSpace(e)).ToArray();
            if (errorArray.Length > 0)
                problemDetails.Extensions["errors"] = errorArray;
        }

        await JsonSerializer.SerializeAsync(context.Response.Body, problemDetails, JsonOptions, context.RequestAborted);
    }
}
