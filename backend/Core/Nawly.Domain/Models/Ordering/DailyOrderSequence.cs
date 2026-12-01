namespace Nawly.Domain.Models.Ordering;

public sealed class DailyOrderSequence
{
    public DateOnly CairoDate { get; set; }
    public int LastValue { get; set; }
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
}
