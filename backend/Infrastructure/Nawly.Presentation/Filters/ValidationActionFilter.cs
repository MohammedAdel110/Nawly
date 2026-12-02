using System.Collections;
using FluentValidation;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace Nawly.Presentation.Filters;

/// <summary>
/// Automatically runs registered FluentValidation validators for controller action arguments
/// and returns an RFC 9457 ValidationProblemDetails response on failure.
/// </summary>
public sealed class ValidationActionFilter : IAsyncActionFilter
{
    public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        foreach (var (paramName, arg) in context.ActionArguments)
        {
            if (arg is null)
                continue;

            var argType = arg.GetType();
            if (argType.IsPrimitive || arg is string || arg is Guid || arg is CancellationToken || arg is byte[])
                continue;

            var declaredType = context.ActionDescriptor.Parameters
                .FirstOrDefault(p => string.Equals(p.Name, paramName, StringComparison.Ordinal))?
                .ParameterType;

            var (validator, targetType) = ResolveValidator(context.HttpContext.RequestServices, argType, declaredType);
            if (validator is not null)
            {
                var validationContextType = typeof(ValidationContext<>).MakeGenericType(targetType);
                if (Activator.CreateInstance(validationContextType, arg) is not IValidationContext validationContext)
                    continue;

                var validationResult = await validator.ValidateAsync(validationContext, context.HttpContext.RequestAborted);
                if (!validationResult.IsValid)
                {
                    var errors = validationResult.Errors
                        .GroupBy(e => e.PropertyName)
                        .ToDictionary(
                            g => g.Key,
                            g => g.Select(e => e.ErrorMessage).Distinct().ToArray());

                    context.Result = BuildValidationErrorResult(context, errors);
                    return;
                }

                continue;
            }

            if (arg is IEnumerable enumerable && arg is not IDictionary)
            {
                var elementType = GetEnumerableElementType(argType);
                if (elementType is null
                    || elementType.IsPrimitive
                    || elementType == typeof(string)
                    || elementType == typeof(Guid)
                    || elementType == typeof(byte))
                {
                    continue;
                }

                var elementValidatorType = typeof(IValidator<>).MakeGenericType(elementType);
                if (context.HttpContext.RequestServices.GetService(elementValidatorType) is not IValidator elementValidator)
                    continue;

                var elementContextType = typeof(ValidationContext<>).MakeGenericType(elementType);
                var collectedErrors = new Dictionary<string, List<string>>(StringComparer.Ordinal);
                var index = 0;

                foreach (var item in enumerable)
                {
                    if (item is null)
                    {
                        AddCollectedError(collectedErrors, $"[{index}]", "Item cannot be null.");
                        index++;
                        continue;
                    }

                    if (Activator.CreateInstance(elementContextType, item) is not IValidationContext itemContext)
                    {
                        index++;
                        continue;
                    }

                    var itemResult = await elementValidator.ValidateAsync(itemContext, context.HttpContext.RequestAborted);
                    if (!itemResult.IsValid)
                    {
                        foreach (var failure in itemResult.Errors)
                        {
                            var key = string.IsNullOrEmpty(failure.PropertyName)
                                ? $"[{index}]"
                                : $"[{index}].{failure.PropertyName}";
                            AddCollectedError(collectedErrors, key, failure.ErrorMessage);
                        }
                    }

                    index++;
                }

                if (collectedErrors.Count > 0)
                {
                    var errors = collectedErrors.ToDictionary(
                        kvp => kvp.Key,
                        kvp => kvp.Value.Distinct().ToArray(),
                        StringComparer.Ordinal);

                    context.Result = BuildValidationErrorResult(context, errors);
                    return;
                }
            }
        }

        await next();
    }

    private static (IValidator? Validator, Type TargetType) ResolveValidator(
        IServiceProvider services,
        Type runtimeType,
        Type? declaredType)
    {
        var runtimeValidatorType = typeof(IValidator<>).MakeGenericType(runtimeType);
        if (services.GetService(runtimeValidatorType) is IValidator runtimeValidator)
            return (runtimeValidator, runtimeType);

        if (declaredType is not null && declaredType != runtimeType)
        {
            var declaredValidatorType = typeof(IValidator<>).MakeGenericType(declaredType);
            if (services.GetService(declaredValidatorType) is IValidator declaredValidator)
                return (declaredValidator, declaredType);
        }

        return (null, runtimeType);
    }

    private static Type? GetEnumerableElementType(Type type)
    {
        if (type.IsGenericType && type.GetGenericTypeDefinition() == typeof(IEnumerable<>))
            return type.GetGenericArguments()[0];

        return type.GetInterfaces()
            .FirstOrDefault(i => i.IsGenericType && i.GetGenericTypeDefinition() == typeof(IEnumerable<>))?
            .GetGenericArguments()[0];
    }

    private static void AddCollectedError(IDictionary<string, List<string>> collected, string key, string message)
    {
        if (!collected.TryGetValue(key, out var list))
        {
            list = [];
            collected[key] = list;
        }

        list.Add(message);
    }

    private static BadRequestObjectResult BuildValidationErrorResult(
        ActionExecutingContext context,
        IDictionary<string, string[]> errors)
    {
        var problemDetails = new ValidationProblemDetails(errors)
        {
            Status = StatusCodes.Status400BadRequest,
            Title = "One or more validation errors occurred.",
            Detail = "Request validation failed.",
            Type = "https://httpstatuses.io/400",
            Instance = context.HttpContext.Request.Path.Value
        };

        problemDetails.Extensions["code"] = "common.validation_failed";
        problemDetails.Extensions["traceId"] = context.HttpContext.TraceIdentifier;

        return new BadRequestObjectResult(problemDetails);
    }
}
