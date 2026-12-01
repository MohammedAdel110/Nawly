using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Nawly.Domain.Events;
using Nawly.Domain.Models.Common;
using Nawly.Domain.Models.Platform;

namespace Nawly.Persistence.Interceptors;

/// <summary>
/// Persists raised domain events into the transactional outbox table within the same database commit,
/// deduplicating against both ChangeTracker-staged outbox rows and already-flushed rows in the active transaction.
/// </summary>
public sealed class OutboxDomainEventsInterceptor : SaveChangesInterceptor
{
    public override InterceptionResult<int> SavingChanges(DbContextEventData eventData, InterceptionResult<int> result)
    {
        var context = eventData.Context;
        if (context is not null)
        {
            var candidates = GetUntrackedCandidateEvents(context);
            if (candidates.Count > 0)
            {
                var candidateIds = candidates.Select(e => e.EventId).ToList();
                var existingIds = context.Set<OutboxMessage>()
                    .AsNoTracking()
                    .IgnoreQueryFilters()
                    .Where(m => candidateIds.Contains(m.Id))
                    .Select(m => m.Id)
                    .ToHashSet();

                StageOutboxMessages(context, candidates, existingIds);
            }
        }

        return base.SavingChanges(eventData, result);
    }

    public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
        DbContextEventData eventData,
        InterceptionResult<int> result,
        CancellationToken cancellationToken = default)
    {
        var context = eventData.Context;
        if (context is not null)
        {
            var candidates = GetUntrackedCandidateEvents(context);
            if (candidates.Count > 0)
            {
                var candidateIds = candidates.Select(e => e.EventId).ToList();
                var existingList = await context.Set<OutboxMessage>()
                    .AsNoTracking()
                    .IgnoreQueryFilters()
                    .Where(m => candidateIds.Contains(m.Id))
                    .Select(m => m.Id)
                    .ToListAsync(cancellationToken);

                StageOutboxMessages(context, candidates, existingList.ToHashSet());
            }
        }

        return await base.SavingChangesAsync(eventData, result, cancellationToken);
    }

    private static List<IDomainEvent> GetUntrackedCandidateEvents(DbContext context)
    {
        var distinctEvents = new List<IDomainEvent>();
        var seenInBatch = new HashSet<Guid>();

        foreach (var entry in context.ChangeTracker.Entries<IHasDomainEvents>())
        {
            if (entry.Entity.DomainEvents.Count == 0)
                continue;

            foreach (var domainEvent in entry.Entity.DomainEvents)
            {
                if (seenInBatch.Add(domainEvent.EventId))
                    distinctEvents.Add(domainEvent);
            }
        }

        if (distinctEvents.Count == 0)
            return distinctEvents;

        var trackedOutboxIds = context.ChangeTracker
            .Entries<OutboxMessage>()
            .Where(e => e.State is EntityState.Added or EntityState.Unchanged or EntityState.Modified)
            .Select(e => e.Entity.Id)
            .ToHashSet();

        return distinctEvents
            .Where(ev => !trackedOutboxIds.Contains(ev.EventId))
            .ToList();
    }

    private static void StageOutboxMessages(
        DbContext context,
        IEnumerable<IDomainEvent> candidates,
        HashSet<Guid> existingDatabaseIds)
    {
        var outboxSet = context.Set<OutboxMessage>();

        foreach (var domainEvent in candidates)
        {
            if (existingDatabaseIds.Contains(domainEvent.EventId))
                continue;

            outboxSet.Add(new OutboxMessage
            {
                Id = domainEvent.EventId,
                Type = domainEvent.GetType().Name,
                PayloadJson = JsonSerializer.Serialize<object>(domainEvent),
                OccurredAt = domainEvent.OccurredAt,
                CreatedAt = domainEvent.OccurredAt
            });
        }
    }
}
