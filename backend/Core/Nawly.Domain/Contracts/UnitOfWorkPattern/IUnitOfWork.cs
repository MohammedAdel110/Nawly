using Nawly.Domain.Contracts.GenericReposPattern;
using Nawly.Shared.Common.Results;

namespace Nawly.Domain.Contracts.UnitOfWorkPattern;

public interface IUnitOfWork : IAsyncDisposable
{
    IGenericRepo<TEntity, TKey> GetRepository<TEntity, TKey>() where TEntity : class, IEntity<TKey>;
    Task<int> SaveChangesAsync(CancellationToken cancellationToken = default);

    /// <summary>
    /// Executes <paramref name="operation"/> inside an explicit database transaction using the configured EF Core
    /// execution strategy. Commits only when the returned <typeparamref name="TResult"/> succeeds; rolls back
    /// automatically on failure results or thrown exceptions.
    /// </summary>
    Task<TResult> ExecuteInTransactionAsync<TResult>(
        Func<CancellationToken, Task<TResult>> operation,
        CancellationToken cancellationToken = default)
        where TResult : Result;
}
