using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Nawly.Domain.Contracts.DbInitializer;

namespace Nawly.Persistence.ProgramExtensions;

public static class DbInitializerExtension
{
    public static async Task SeedDatabaseAsync(this IServiceProvider services, CancellationToken cancellationToken = default)
    {
        await using var scope = services.CreateAsyncScope();
        var env = scope.ServiceProvider.GetService<IHostEnvironment>();
        var logger = scope.ServiceProvider
            .GetRequiredService<ILoggerFactory>()
            .CreateLogger(typeof(DbInitializerExtension).FullName!);

        try
        {
            var initializer = scope.ServiceProvider.GetRequiredService<IDbInitializer>();
            await initializer.DataSeedAsync(cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            if (env is not null && !env.IsDevelopment())
            {
                logger.LogCritical(ex, "Database migration/seeding failed in {Environment} environment. Aborting startup.", env.EnvironmentName);
                throw;
            }

            logger.LogWarning(
                ex,
                "Database migration/seeding skipped or failed at startup in Development. Verify PostgreSQL connection string and credentials before serving live traffic.");
        }
    }
}
