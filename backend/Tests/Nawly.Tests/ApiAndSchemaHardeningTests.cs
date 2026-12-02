using System.Text.Json;
using FluentValidation;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Nawly.Domain.Exceptions;
using Nawly.Domain.Exceptions.BusinessRule;
using Nawly.Domain.Exceptions.NotFoundHandler;
using Nawly.Domain.Models.Catalog;
using Nawly.Presentation.Controllers.StorePortal;
using Nawly.Presentation.Filters;
using Nawly.Services.Validators;
using Nawly.Shared.DTOs.Store;
using Nawly.Shared.EnumHelper.DeliveryEnums;
using Nawly.Shared.EnumHelper.OrderEnums;
using Nawly.Web.Middleware;

namespace Nawly.Tests;

public sealed class ApiAndSchemaHardeningTests
{
    public sealed record SampleBatchItem(string Code);

    public sealed class SampleBatchItemValidator : AbstractValidator<SampleBatchItem>
    {
        public SampleBatchItemValidator()
        {
            RuleFor(x => x.Code).NotEmpty().WithMessage("Code is required.");
        }
    }

    [Fact]
    public async Task ValidationActionFilter_ValidatesStoreOpeningHoursCollection_AndElementEnumerableFallback()
    {
        var filter = new ValidationActionFilter();

        // 1. Registered IValidator<IReadOnlyList<StoreOpeningHourDto>> matched via parameter interface type
        var openingHoursServices = new ServiceCollection()
            .AddSingleton<IValidator<IReadOnlyList<StoreOpeningHourDto>>, StoreOpeningHoursListValidator>()
            .BuildServiceProvider();

        var hoursParam = new ParameterDescriptor
        {
            Name = "hours",
            ParameterType = typeof(IReadOnlyList<StoreOpeningHourDto>)
        };

        // > 21 slots must fail immediately with 400
        var oversized = Enumerable.Range(0, StoreOpeningHoursListValidator.MaxOpeningHourSlots + 1)
            .Select(i => new StoreOpeningHourDto((DayOfWeek)(i % 7), new TimeOnly(8, 0), new TimeOnly(12, 0), false))
            .ToList();
        var oversizedResult = await ExecuteFilterAsync(filter, openingHoursServices, hoursParam, oversized);
        AssertValidationFailure(oversizedResult, expectedKey: "hours");

        // Invalid range (ClosesAt <= OpensAt when CrossesMidnight == false) -> 400
        var invalidSameDay = new List<StoreOpeningHourDto>
        {
            new(DayOfWeek.Monday, new TimeOnly(22, 0), new TimeOnly(8, 0), false)
        };
        var invalidSameDayResult = await ExecuteFilterAsync(filter, openingHoursServices, hoursParam, invalidSameDay);
        Assert.NotNull(invalidSameDayResult);

        // Invalid overnight (ClosesAt >= OpensAt when CrossesMidnight == true) -> 400
        var invalidOvernight = new List<StoreOpeningHourDto>
        {
            new(DayOfWeek.Tuesday, new TimeOnly(8, 0), new TimeOnly(22, 0), true)
        };
        var invalidOvernightResult = await ExecuteFilterAsync(filter, openingHoursServices, hoursParam, invalidOvernight);
        Assert.NotNull(invalidOvernightResult);

        // Null item inside list -> 400
        var withNullItem = new List<StoreOpeningHourDto> { null! };
        var nullItemResult = await ExecuteFilterAsync(filter, openingHoursServices, hoursParam, withNullItem);
        Assert.NotNull(nullItemResult);

        // Valid mix of overnight shift, regular shift, and empty array [] -> allowed
        var validHours = new List<StoreOpeningHourDto>
        {
            new(DayOfWeek.Friday, new TimeOnly(20, 0), new TimeOnly(2, 0), true),
            new(DayOfWeek.Saturday, new TimeOnly(9, 0), new TimeOnly(18, 0), false)
        };
        Assert.Null(await ExecuteFilterAsync(filter, openingHoursServices, hoursParam, validHours));
        Assert.Null(await ExecuteFilterAsync(filter, openingHoursServices, hoursParam, new List<StoreOpeningHourDto>()));

        // 2. Fallback element-wise IEnumerable<T> validation when only IValidator<T> is registered
        var fallbackServices = new ServiceCollection()
            .AddSingleton<IValidator<SampleBatchItem>, SampleBatchItemValidator>()
            .BuildServiceProvider();

        var batchParam = new ParameterDescriptor
        {
            Name = "items",
            ParameterType = typeof(IReadOnlyList<SampleBatchItem>)
        };

        var invalidBatch = new List<SampleBatchItem> { new(""), new("OK") };
        var fallbackResult = await ExecuteFilterAsync(filter, fallbackServices, batchParam, invalidBatch);
        var problem = AssertValidationFailure(fallbackResult, expectedKey: "[0].Code");
        Assert.DoesNotContain("[1].Code", problem.Errors.Keys);

        var nullElementBatch = new List<SampleBatchItem> { null! };
        var nullBatchResult = await ExecuteFilterAsync(filter, fallbackServices, batchParam, nullElementBatch);
        AssertValidationFailure(nullBatchResult, expectedKey: "[0]");
    }

    [Fact]
    public async Task GlobalExceptionMiddleware_MapsAllDomainCustomExceptions_ToProperRfc9457StatusCodes()
    {
        var env = new FakeWebHostEnvironment(Environments.Production);

        await AssertMappedExceptionAsync(
            env,
            new BadRequestCustomException("Invalid filter combination.", "order.bad_filter", ["err1", "err2"]),
            expectedStatus: StatusCodes.Status400BadRequest,
            expectedCode: "order.bad_filter",
            expectedDetail: "Invalid filter combination.",
            expectedErrors: ["err1", "err2"]);

        await AssertMappedExceptionAsync(
            env,
            new UnauthorizedCustomException("Token expired.", "auth.token_expired"),
            expectedStatus: StatusCodes.Status401Unauthorized,
            expectedCode: "auth.token_expired",
            expectedDetail: "Token expired.");

        await AssertMappedExceptionAsync(
            env,
            new ForbiddenCustomException("Store mismatch.", "store.forbidden"),
            expectedStatus: StatusCodes.Status403Forbidden,
            expectedCode: "store.forbidden",
            expectedDetail: "Store mismatch.");

        await AssertMappedExceptionAsync(
            env,
            new NotFoundCustomException("Resource missing.", "catalog.not_found"),
            expectedStatus: StatusCodes.Status404NotFound,
            expectedCode: "catalog.not_found",
            expectedDetail: "Resource missing.");

        var missingStoreId = Guid.NewGuid();
        await AssertMappedExceptionAsync(
            env,
            new EntityNotFoundException<Store>(missingStoreId),
            expectedStatus: StatusCodes.Status404NotFound,
            expectedCode: "store.not_found",
            expectedDetail: $"Store with key '{missingStoreId}' was not found.");

        await AssertMappedExceptionAsync(
            env,
            new ConflictCustomException("Duplicate idempotency key.", "order.conflict"),
            expectedStatus: StatusCodes.Status409Conflict,
            expectedCode: "order.conflict",
            expectedDetail: "Duplicate idempotency key.");

        await AssertMappedExceptionAsync(
            env,
            new InvalidOrderStatusTransitionException(OrderStatus.Placed, OrderStatus.Delivered),
            expectedStatus: StatusCodes.Status409Conflict,
            expectedCode: "order.invalid_transition",
            expectedDetail: "Invalid order status transition from 'Placed' to 'Delivered'.");

        await AssertMappedExceptionAsync(
            env,
            new InvalidDeliveryStatusTransitionException(DeliveryStatus.Unassigned, DeliveryStatus.Delivered),
            expectedStatus: StatusCodes.Status409Conflict,
            expectedCode: "delivery.invalid_transition",
            expectedDetail: "Invalid delivery status transition from 'Unassigned' to 'Delivered'.");

        await AssertMappedExceptionAsync(
            env,
            new BusinessRuleValidationException("Minimum basket not reached.", "order.below_minimum"),
            expectedStatus: StatusCodes.Status422UnprocessableEntity,
            expectedCode: "order.below_minimum",
            expectedDetail: "Minimum basket not reached.");
    }

    private static async Task<IActionResult?> ExecuteFilterAsync(
        ValidationActionFilter filter,
        IServiceProvider services,
        ParameterDescriptor parameter,
        object argumentValue)
    {
        var httpContext = new DefaultHttpContext { RequestServices = services };
        httpContext.Request.Path = "/api/v1/store-portal/opening-hours";
        var actionDescriptor = new ActionDescriptor
        {
            Parameters = [parameter]
        };
        var actionContext = new ActionContext(httpContext, new RouteData(), actionDescriptor, new ModelStateDictionary());
        var executingContext = new ActionExecutingContext(
            actionContext,
            new List<IFilterMetadata>(),
            new Dictionary<string, object?> { [parameter.Name] = argumentValue },
            controller: new object());

        var nextCalled = false;
        await filter.OnActionExecutionAsync(
            executingContext,
            () =>
            {
                nextCalled = true;
                return Task.FromResult(new ActionExecutedContext(actionContext, new List<IFilterMetadata>(), controller: new object()));
            });

        if (nextCalled)
            Assert.Null(executingContext.Result);

        return executingContext.Result;
    }

    private static ValidationProblemDetails AssertValidationFailure(IActionResult? result, string expectedKey)
    {
        var badRequest = Assert.IsType<BadRequestObjectResult>(result);
        var problem = Assert.IsType<ValidationProblemDetails>(badRequest.Value);
        Assert.Equal(StatusCodes.Status400BadRequest, problem.Status);
        Assert.Equal("common.validation_failed", problem.Extensions["code"]?.ToString());
        Assert.True(problem.Errors.ContainsKey(expectedKey), $"Expected validation key '{expectedKey}' in {string.Join(", ", problem.Errors.Keys)}.");
        return problem;
    }

    private static async Task AssertMappedExceptionAsync(
        IWebHostEnvironment env,
        Exception thrownException,
        int expectedStatus,
        string expectedCode,
        string expectedDetail,
        string[]? expectedErrors = null)
    {
        var middleware = new GlobalExceptionMiddleware(
            _ => Task.FromException(thrownException),
            NullLogger<GlobalExceptionMiddleware>.Instance,
            env);

        var context = new DefaultHttpContext
        {
            TraceIdentifier = "trace-domain-ex"
        };
        context.Request.Method = HttpMethods.Post;
        context.Request.Path = "/api/v1/test-endpoint";
        context.Response.Body = new MemoryStream();

        await middleware.InvokeAsync(context);

        Assert.Equal(expectedStatus, context.Response.StatusCode);
        Assert.Equal("application/problem+json", context.Response.ContentType);

        context.Response.Body.Position = 0;
        var json = await JsonSerializer.DeserializeAsync<JsonElement>(context.Response.Body);
        Assert.Equal(expectedStatus, json.GetProperty("status").GetInt32());
        Assert.Equal(expectedCode, json.GetProperty("title").GetString());
        Assert.Equal(expectedCode, json.GetProperty("code").GetString());
        Assert.Equal(expectedDetail, json.GetProperty("detail").GetString());
        Assert.Equal($"https://httpstatuses.io/{expectedStatus}", json.GetProperty("type").GetString());
        Assert.Equal("trace-domain-ex", json.GetProperty("correlationId").GetString());

        if (expectedErrors is not null)
        {
            var actualErrors = json.GetProperty("errors").EnumerateArray().Select(e => e.GetString()).ToArray();
            Assert.Equal(expectedErrors, actualErrors);
        }
    }

    private sealed class FakeWebHostEnvironment(string environmentName) : IWebHostEnvironment
    {
        public string EnvironmentName { get; set; } = environmentName;
        public string ApplicationName { get; set; } = "Nawly.Web";
        public string WebRootPath { get; set; } = AppContext.BaseDirectory;
        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
        public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
