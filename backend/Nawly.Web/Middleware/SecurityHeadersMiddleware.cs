namespace Nawly.Web.Middleware;

/// <summary>
/// Appends defensive security response headers across API responses.
/// </summary>
public sealed class SecurityHeadersMiddleware(RequestDelegate next)
{
    public Task InvokeAsync(HttpContext context)
    {
        context.Response.OnStarting(() =>
        {
            var headers = context.Response.Headers;
            headers.TryAdd("X-Content-Type-Options", "nosniff");
            headers.TryAdd("X-Frame-Options", "DENY");
            headers.TryAdd("Referrer-Policy", "strict-origin-when-cross-origin");
            headers.TryAdd("X-Permitted-Cross-Domain-Policies", "none");
            headers.TryAdd("Permissions-Policy", "camera=(self), geolocation=(self), microphone=(), payment=()");
            if (!context.Request.Path.StartsWithSegments("/swagger") &&
                !context.Request.Path.StartsWithSegments("/scalar"))
            {
                headers.TryAdd(
                    "Content-Security-Policy",
                    "default-src 'self'; img-src 'self' data: blob:; font-src 'self' https://fonts.gstatic.com data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'self'");
            }
            return Task.CompletedTask;
        });

        return next(context);
    }
}
