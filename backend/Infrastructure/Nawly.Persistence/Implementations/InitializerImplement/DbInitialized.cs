using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Nawly.Domain.Contracts.DbInitializer;
using Nawly.Domain.Models.Identity;
using Nawly.Persistence.Seeds;
using AppDbContext = Nawly.Persistence.Contexts.NawlyDbContext;

namespace Nawly.Persistence.Implementations.InitializerImplement;

public sealed class DbInitialized(
    AppDbContext dbContext,
    RoleManager<AppRole> roleManager,
    UserManager<AppUser> userManager,
    IConfiguration configuration,
    IHostEnvironment environment,
    ILogger<DbInitialized> logger) : IDbInitializer
{
    private const long MigrationAdvisoryLockKey = 782941023L;

    public async Task DataSeedAsync(CancellationToken cancellationToken = default)
    {
        var isNpgsql = dbContext.Database.ProviderName?.Contains("Npgsql", StringComparison.OrdinalIgnoreCase) == true;
        var lockAcquired = false;

        if (isNpgsql && await dbContext.Database.CanConnectAsync(cancellationToken))
        {
            await dbContext.Database.OpenConnectionAsync(cancellationToken);
            await dbContext.Database.ExecuteSqlRawAsync($"SELECT pg_advisory_lock({MigrationAdvisoryLockKey});", cancellationToken);
            lockAcquired = true;
        }

        try
        {
            if (dbContext.Database.IsRelational())
            {
                var pending = await dbContext.Database.GetPendingMigrationsAsync(cancellationToken);
                if (pending.Any())
                {
                    logger.LogInformation("Applying pending database migrations: {Migrations}", string.Join(", ", pending));
                    await dbContext.Database.MigrateAsync(cancellationToken);
                }
            }

            await SeederAsync.SeedAsync(dbContext, roleManager, userManager, configuration, environment, logger, cancellationToken);
        }
        finally
        {
            if (lockAcquired)
            {
                try
                {
                    await dbContext.Database.ExecuteSqlRawAsync($"SELECT pg_advisory_unlock({MigrationAdvisoryLockKey});", CancellationToken.None);
                }
                finally
                {
                    await dbContext.Database.CloseConnectionAsync();
                }
            }
        }
    }
}
