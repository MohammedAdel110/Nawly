using System.Text.Json;
using Nawly.Abstraction.IServices.Auth;
using Nawly.Abstraction.IServices.Geography;
using Nawly.Domain.Contracts.UnitOfWorkPattern;
using Nawly.Domain.Models.Geography;
using Nawly.Services.Mapping.GeographyMapping;
using Nawly.Services.Specifications.StoreSpec;
using Nawly.Shared.Common.Results;
using Nawly.Shared.DTOs.Geography;

namespace Nawly.Services.ServicesImplementation.Geography;

public sealed class GeographyService(
    IUnitOfWork unitOfWork,
    IClock clock) : IGeographyService
{
    public async Task<Result<IReadOnlyList<DeliveryZoneDto>>> GetZonesAsync(
        bool activeOnly = true,
        CancellationToken ct = default)
    {
        var zones = await unitOfWork
            .GetRepository<DeliveryZone, Guid>()
            .GetAllWithSpecAsync(new DeliveryZonesListSpecification(activeOnly), ct);

        return Result.Success<IReadOnlyList<DeliveryZoneDto>>(zones.Select(z => z.ToDto()).ToList());
    }

    public async Task<Result<IReadOnlyList<AreaDto>>> GetAreasAsync(
        Guid? zoneId = null,
        bool activeOnly = true,
        CancellationToken ct = default)
    {
        var areas = await unitOfWork
            .GetRepository<Area, Guid>()
            .GetAllWithSpecAsync(new AreasListSpecification(zoneId, activeOnly), ct);

        return Result.Success<IReadOnlyList<AreaDto>>(areas.Select(a => a.ToDto()).ToList());
    }

    public async Task<Result<DeliveryZoneDto>> CreateZoneAsync(UpsertDeliveryZoneDto request, CancellationToken ct = default)
    {
        if (!TryNormalizeGeoJson(request.PolygonGeoJson, out var polygonJson))
            return Result.Failure<DeliveryZoneDto>(Error.Validation("geography.invalid_geojson", "PolygonGeoJson must be valid JSON when provided."));

        var zone = new DeliveryZone
        {
            Name = request.Name.Trim(),
            NameAr = request.NameAr.Trim(),
            BaseFee = request.BaseFee,
            PerKmFee = request.PerKmFee,
            MinOrderAmount = request.MinOrderAmount,
            FreeDeliveryThreshold = request.FreeDeliveryThreshold,
            EstimatedTravelMinutes = request.EstimatedTravelMinutes,
            IsActive = request.IsActive,
            PolygonGeoJson = polygonJson,
            CreatedAt = clock.UtcNow
        };

        await unitOfWork.GetRepository<DeliveryZone, Guid>().AddAsync(zone, ct);
        await unitOfWork.SaveChangesAsync(ct);

        return Result.Success(zone.ToDto());
    }

    public async Task<Result<DeliveryZoneDto>> UpdateZoneAsync(
        Guid zoneId,
        UpsertDeliveryZoneDto request,
        CancellationToken ct = default)
    {
        if (!TryNormalizeGeoJson(request.PolygonGeoJson, out var polygonJson))
            return Result.Failure<DeliveryZoneDto>(Error.Validation("geography.invalid_geojson", "PolygonGeoJson must be valid JSON when provided."));

        var repo = unitOfWork.GetRepository<DeliveryZone, Guid>();
        var zone = await repo.GetByIdAsync(zoneId, ct);
        if (zone is null || zone.IsDeleted)
            return Result.Failure<DeliveryZoneDto>(Error.NotFound("geography.zone_not_found", "Delivery zone not found."));

        zone.Name = request.Name.Trim();
        zone.NameAr = request.NameAr.Trim();
        zone.BaseFee = request.BaseFee;
        zone.PerKmFee = request.PerKmFee;
        zone.MinOrderAmount = request.MinOrderAmount;
        zone.FreeDeliveryThreshold = request.FreeDeliveryThreshold;
        zone.EstimatedTravelMinutes = request.EstimatedTravelMinutes;
        zone.IsActive = request.IsActive;
        zone.PolygonGeoJson = polygonJson;
        zone.UpdatedAt = clock.UtcNow;

        repo.Update(zone);
        await unitOfWork.SaveChangesAsync(ct);

        return Result.Success(zone.ToDto());
    }

    public async Task<Result<AreaDto>> CreateAreaAsync(UpsertAreaDto request, CancellationToken ct = default)
    {
        var zone = await unitOfWork.GetRepository<DeliveryZone, Guid>().GetByIdAsync(request.ZoneId, ct);
        if (zone is null || zone.IsDeleted)
            return Result.Failure<AreaDto>(Error.NotFound("geography.zone_not_found", "Delivery zone not found."));

        var area = new Area
        {
            ZoneId = request.ZoneId,
            Name = request.Name.Trim(),
            NameAr = request.NameAr.Trim(),
            SortOrder = request.SortOrder,
            IsActive = request.IsActive,
            CreatedAt = clock.UtcNow,
            Zone = zone
        };

        await unitOfWork.GetRepository<Area, Guid>().AddAsync(area, ct);
        await unitOfWork.SaveChangesAsync(ct);

        return Result.Success(area.ToDto());
    }

    public async Task<Result<AreaDto>> UpdateAreaAsync(Guid areaId, UpsertAreaDto request, CancellationToken ct = default)
    {
        var areaRepo = unitOfWork.GetRepository<Area, Guid>();
        var area = await areaRepo.GetByIdAsync(areaId, ct);
        if (area is null || area.IsDeleted)
            return Result.Failure<AreaDto>(Error.NotFound("geography.area_not_found", "Area not found."));

        var zone = await unitOfWork.GetRepository<DeliveryZone, Guid>().GetByIdAsync(request.ZoneId, ct);
        if (zone is null || zone.IsDeleted)
            return Result.Failure<AreaDto>(Error.NotFound("geography.zone_not_found", "Delivery zone not found."));

        area.ZoneId = request.ZoneId;
        area.Zone = zone;
        area.Name = request.Name.Trim();
        area.NameAr = request.NameAr.Trim();
        area.SortOrder = request.SortOrder;
        area.IsActive = request.IsActive;
        area.UpdatedAt = clock.UtcNow;

        areaRepo.Update(area);
        await unitOfWork.SaveChangesAsync(ct);

        return Result.Success(area.ToDto());
    }

    internal static bool IsPointWithinZonePolygon(string? polygonGeoJson, double latitude, double longitude)
    {
        if (string.IsNullOrWhiteSpace(polygonGeoJson))
            return true;

        try
        {
            using var doc = JsonDocument.Parse(polygonGeoJson);
            var geom = ExtractGeometryElement(doc.RootElement);
            if (geom is null || !geom.Value.TryGetProperty("type", out var typeProp))
                return true;

            var type = typeProp.GetString();
            if (!geom.Value.TryGetProperty("coordinates", out var coords) || coords.ValueKind != JsonValueKind.Array)
                return true;

            if (string.Equals(type, "Polygon", StringComparison.OrdinalIgnoreCase))
                return IsPointInPolygonRings(coords, longitude, latitude);

            if (string.Equals(type, "MultiPolygon", StringComparison.OrdinalIgnoreCase))
            {
                foreach (var poly in coords.EnumerateArray())
                {
                    if (poly.ValueKind == JsonValueKind.Array && IsPointInPolygonRings(poly, longitude, latitude))
                        return true;
                }
                return false;
            }

            return true;
        }
        catch (JsonException)
        {
            return true;
        }
    }

    private static bool TryNormalizeGeoJson(string? raw, out string? normalized)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            normalized = null;
            return true;
        }

        try
        {
            using var doc = JsonDocument.Parse(raw);
            var geom = ExtractGeometryElement(doc.RootElement);
            if (geom is null || !geom.Value.TryGetProperty("type", out var typeProp) || !geom.Value.TryGetProperty("coordinates", out var coords))
            {
                normalized = null;
                return false;
            }

            var type = typeProp.GetString();
            if (coords.ValueKind != JsonValueKind.Array)
            {
                normalized = null;
                return false;
            }

            var validStructure = string.Equals(type, "Polygon", StringComparison.OrdinalIgnoreCase)
                ? ValidatePolygonRings(coords)
                : string.Equals(type, "MultiPolygon", StringComparison.OrdinalIgnoreCase)
                  && coords.GetArrayLength() > 0
                  && coords.EnumerateArray().All(ValidatePolygonRings);

            if (!validStructure)
            {
                normalized = null;
                return false;
            }

            normalized = raw.Trim();
            return true;
        }
        catch (JsonException)
        {
            normalized = null;
            return false;
        }
    }

    private static JsonElement? ExtractGeometryElement(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object)
            return null;

        if (root.TryGetProperty("type", out var t) && string.Equals(t.GetString(), "Feature", StringComparison.OrdinalIgnoreCase))
            return root.TryGetProperty("geometry", out var geom) && geom.ValueKind == JsonValueKind.Object ? geom : null;

        return root;
    }

    private static bool ValidatePolygonRings(JsonElement rings)
    {
        if (rings.ValueKind != JsonValueKind.Array || rings.GetArrayLength() == 0)
            return false;

        foreach (var ring in rings.EnumerateArray())
        {
            if (ring.ValueKind != JsonValueKind.Array || ring.GetArrayLength() < 4)
                return false;

            foreach (var pt in ring.EnumerateArray())
            {
                if (pt.ValueKind != JsonValueKind.Array || pt.GetArrayLength() < 2)
                    return false;
                if (!pt[0].TryGetDouble(out var lng) || !pt[1].TryGetDouble(out var lat))
                    return false;
                if (lng is < -180d or > 180d || lat is < -90d or > 90d)
                    return false;
            }
        }

        return true;
    }

    private static bool IsPointInPolygonRings(JsonElement rings, double xLng, double yLat)
    {
        if (rings.ValueKind != JsonValueKind.Array || rings.GetArrayLength() == 0)
            return true;

        var outerRing = rings[0];
        if (!RayCastRing(outerRing, xLng, yLat))
            return false;

        for (var i = 1; i < rings.GetArrayLength(); i++)
        {
            if (RayCastRing(rings[i], xLng, yLat))
                return false;
        }

        return true;
    }

    private static bool RayCastRing(JsonElement ring, double x, double y)
    {
        var n = ring.GetArrayLength();
        if (n < 3) return false;

        var inside = false;
        for (int i = 0, j = n - 1; i < n; j = i++)
        {
            var xi = ring[i][0].GetDouble();
            var yi = ring[i][1].GetDouble();
            var xj = ring[j][0].GetDouble();
            var yj = ring[j][1].GetDouble();

            var intersect = ((yi > y) != (yj > y))
                            && (x < ((xj - xi) * (y - yi) / ((yj - yi) + 1e-15)) + xi);
            if (intersect)
                inside = !inside;
        }

        return inside;
    }
}
