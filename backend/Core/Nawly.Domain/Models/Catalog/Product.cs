using Nawly.Domain.Models.Common;
using Nawly.Domain.ValueObjects;
using Nawly.Shared.Common.Results;

namespace Nawly.Domain.Models.Catalog;

public class Product : BaseGuidEntity
{
    public Guid StoreId { get; set; }
    public Guid MenuCategoryId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string NameAr { get; set; } = string.Empty;
    public string NormalizedSearchText { get; set; } = string.Empty;
    public string? Description { get; set; }
    public string? DescriptionAr { get; set; }
    public string? ImageRef { get; set; }
    public decimal Price { get; set; }
    public decimal? CompareAtPrice { get; set; }
    public bool IsAvailable { get; set; } = true;
    public bool SoldOutUntilNextOpening { get; set; }
    public int? StockQuantity { get; set; }
    public string? Sku { get; set; }
    public string? Barcode { get; set; }
    public int? PrepMinutes { get; set; }
    public int SortOrder { get; set; }
    public uint RowVersion { get; set; }

    public Store Store { get; set; } = null!;
    public MenuCategory MenuCategory { get; set; } = null!;
    public ICollection<ProductOptionGroup> OptionGroups { get; set; } = [];

    public bool IsOrderable => IsAvailable && !IsDeleted && (!StockQuantity.HasValue || StockQuantity.Value > 0);

    public void RefreshNormalizedSearchText()
        => NormalizedSearchText = ArabicNormalizer.CombineAndNormalize(Name, NameAr, Description, DescriptionAr, Sku, Barcode);

    public void DecrementStock(int quantity)
    {
        if (!StockQuantity.HasValue) return;
        StockQuantity = Math.Max(0, StockQuantity.Value - quantity);
        if (StockQuantity == 0)
            IsAvailable = false;
    }

    public void RestoreStock(int quantity)
    {
        if (!StockQuantity.HasValue || quantity <= 0) return;
        var wasZero = StockQuantity.Value == 0;
        StockQuantity = StockQuantity.Value + quantity;
        if (wasZero && !SoldOutUntilNextOpening)
            IsAvailable = true;
    }

    public Result ValidateSelectedOptions(IReadOnlyCollection<Guid> selectedOptionIds)
    {
        var distinctOptionIds = selectedOptionIds.Distinct().ToList();
        var activeGroups = OptionGroups.Where(g => !g.IsDeleted).ToList();
        var validOptions = activeGroups
            .SelectMany(g => g.Options
                .Where(o => !o.IsDeleted && o.IsAvailable)
                .Select(o => (Group: g, Option: o)))
            .ToDictionary(x => x.Option.Id);

        foreach (var optId in distinctOptionIds)
        {
            if (!validOptions.ContainsKey(optId))
            {
                return Result.Failure(Error.Validation(
                    "cart.invalid_option",
                    $"Selected option '{optId}' is invalid or unavailable for product '{Name}'."));
            }
        }

        foreach (var group in activeGroups)
        {
            var selectedInGroup = distinctOptionIds.Count(id =>
                validOptions.TryGetValue(id, out var entry) && entry.Group.Id == group.Id);

            var minRequired = group.IsRequired ? Math.Max(1, group.MinSelect) : Math.Max(0, group.MinSelect);
            if (selectedInGroup < minRequired)
            {
                return Result.Failure(Error.Validation(
                    "cart.option_group_min",
                    $"Option group '{group.Name}' requires at least {minRequired} selection(s)."));
            }

            if (group.MaxSelect > 0 && selectedInGroup > group.MaxSelect)
            {
                return Result.Failure(Error.Validation(
                    "cart.option_group_max",
                    $"Option group '{group.Name}' allows at most {group.MaxSelect} selection(s)."));
            }
        }

        return Result.Success();
    }
}
