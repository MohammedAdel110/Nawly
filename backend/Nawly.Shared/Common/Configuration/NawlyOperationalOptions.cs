namespace Nawly.Shared.Common.Configuration;

/// <summary>
/// Single source of truth for operational platform thresholds bound via <c>IOptions&lt;NawlyOperationalOptions&gt;</c>.
/// Eliminates configuration drift across seeding, checkout/order services, dispatch, and background workers.
/// </summary>
public sealed class NawlyOperationalOptions
{
    public const string SectionName = "Operations";

    public decimal DefaultCommissionRate { get; set; } = 0.12m;
    public decimal NewAccountCodLimitEgp { get; set; } = 300m;
    public int StoreAcceptTimeoutMinutes { get; set; } = 5;
    public decimal MaxCourierCashOnHandLimitEgp { get; set; } = 2000m;
    public int DispatchOfferValiditySeconds { get; set; } = 30;
    public int DispatchMaxWaves { get; set; } = 3;
    public decimal BaseCourierPayout { get; set; } = 12m;
    public decimal PerKmCourierPayout { get; set; } = 3m;
    public int DefaultTravelMinutes { get; set; } = 15;
}
