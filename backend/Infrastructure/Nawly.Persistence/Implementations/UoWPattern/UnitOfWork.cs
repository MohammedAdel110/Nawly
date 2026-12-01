using System.Collections.Concurrent;
using System.Data;
using Microsoft.EntityFrameworkCore;
using Nawly.Domain.Contracts;
using Nawly.Domain.Contracts.GenericReposPattern;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Persistence.Implementations.ReposPattern;
using Nawly.Shared.Common.Results;
using AppDbContext = Nawly.Persistence.Contexts.NawlyDbContext;

namespace Nawly.Persistence.Implementations.UoWPattern;

public sealed class UnitOfWork(AppDbContext dbContext) : IUnitOfWork
{
    private readonly ConcurrentDictionary<Type, object> _repositories = new();

    public IGenericRepo<TEntity, TKey> GetRepository<TEntity, TKey>()
        where TEntity : class, IEntity<TKey>
    {
        return (IGenericRepo<TEntity, TKey>)_repositories.GetOrAdd(
            typeof(TEntity),
            static (_, context) => new GenericRepo<TEntity, TKey>(context),
            dbContext);
    }

    public Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
        => dbContext.SaveChangesAsync(cancellationToken);

    public async Task<TResult> ExecuteInTransactionAsync<TResult>(
        Func<CancellationToken, Task<TResult>> operation,
        CancellationToken cancellationToken = default)
        where TResult : Result
    {
        if (!dbContext.Database.IsRelational() || dbContext.Database.CurrentTransaction is not null)
        {
            return await operation(cancellationToken);
        }

        var strategy = dbContext.Database.CreateExecutionStrategy();
        return await strategy.ExecuteAsync(async ct =>
        {
            dbContext.ChangeTracker.Clear();
            await using var transaction = await dbContext.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
            try
            {
                var result = await operation(ct);
                if (result.IsFailure)
                {
                    await transaction.RollbackAsync(ct);
                    dbContext.ChangeTracker.Clear();
                    return result;
                }

                await transaction.CommitAsync(ct);
                return result;
            }
            catch
            {
                await transaction.RollbackAsync(CancellationToken.None);
                dbContext.ChangeTracker.Clear();
                throw;
            }
        }, cancellationToken);
    }

    public ValueTask DisposeAsync()
        => dbContext.DisposeAsync();
}
