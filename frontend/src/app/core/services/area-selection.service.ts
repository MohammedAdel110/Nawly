import { Injectable, computed, inject, signal } from '@angular/core';
import { finalize, forkJoin } from 'rxjs';
import { AreaDto, DeliveryZoneDto } from '../models/api.models';
import { DiscoveryService } from './discovery.service';

const AREA_STORAGE_KEY = 'nawly.selected.area.v1';

export interface StoredAreaSelection {
  id: string;
  zoneId: string;
  name: string;
  nameAr: string;
  zoneName: string;
  zoneNameAr: string;
  baseFee?: number;
}

@Injectable({ providedIn: 'root' })
export class AreaSelectionService {
  private readonly discovery = inject(DiscoveryService);

  private readonly selectedAreaSignal = signal<StoredAreaSelection | null>(this.readStoredArea());
  private readonly modalOpenSignal = signal(false);
  private readonly zonesSignal = signal<DeliveryZoneDto[]>([]);
  private readonly areasSignal = signal<AreaDto[]>([]);
  private readonly loadingSignal = signal(false);
  private readonly loadedSignal = signal(false);

  readonly selectedArea = this.selectedAreaSignal.asReadonly();
  readonly selectedAreaId = computed(() => this.selectedAreaSignal()?.id ?? null);
  readonly modalOpen = this.modalOpenSignal.asReadonly();
  readonly zones = this.zonesSignal.asReadonly();
  readonly areas = this.areasSignal.asReadonly();
  readonly loading = this.loadingSignal.asReadonly();
  readonly loaded = this.loadedSignal.asReadonly();

  ensureLoaded(force = false): void {
    if ((this.loadedSignal() && !force) || this.loadingSignal()) {
      return;
    }

    this.loadingSignal.set(true);
    forkJoin({
      zones: this.discovery.getZones(),
      areas: this.discovery.getAreas(),
    })
      .pipe(finalize(() => this.loadingSignal.set(false)))
      .subscribe({
        next: ({ zones, areas }) => {
          this.zonesSignal.set(zones.filter((z) => z.isActive));
          const activeAreas = areas
            .filter((a) => a.isActive)
            .sort((a, b) => a.sortOrder - b.sortOrder);
          this.areasSignal.set(activeAreas);
          this.loadedSignal.set(true);

          const current = this.selectedAreaSignal();
          if (current) {
            const matchedArea = activeAreas.find((a) => a.id === current.id);
            if (!matchedArea) {
              this.clearArea();
            } else {
              const matchedZone = zones.find((z) => z.id === matchedArea.zoneId);
              this.persistArea(this.toStored(matchedArea, matchedZone));
            }
          }
        },
        error: () => {
          // Keep any existing data silently
        },
      });
  }

  openModal(): void {
    this.ensureLoaded();
    this.modalOpenSignal.set(true);
  }

  closeModal(): void {
    this.modalOpenSignal.set(false);
  }

  selectArea(area: AreaDto, zone?: DeliveryZoneDto | null): void {
    const resolvedZone = zone ?? this.zonesSignal().find((z) => z.id === area.zoneId) ?? null;
    const stored = this.toStored(area, resolvedZone);
    this.persistArea(stored);
  }

  selectAreaById(areaId: string | null | undefined): void {
    if (!areaId) {
      this.clearArea();
      return;
    }
    const found = this.areasSignal().find((a) => a.id === areaId);
    if (found) {
      this.selectArea(found);
      return;
    }
    // If areas not loaded yet, ensure loaded and store minimal id until sync
    this.ensureLoaded();
    const existing = this.selectedAreaSignal();
    if (!existing || existing.id !== areaId) {
      this.persistArea({
        id: areaId,
        zoneId: '',
        name: '',
        nameAr: '',
        zoneName: '',
        zoneNameAr: '',
      });
    }
  }

  clearArea(): void {
    this.selectedAreaSignal.set(null);
    try {
      globalThis.localStorage?.removeItem(AREA_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
  }

  private toStored(area: AreaDto, zone?: DeliveryZoneDto | null): StoredAreaSelection {
    return {
      id: area.id,
      zoneId: area.zoneId,
      name: area.name,
      nameAr: area.nameAr,
      zoneName: area.zoneName,
      zoneNameAr: area.zoneNameAr,
      baseFee: zone?.baseFee,
    };
  }

  private persistArea(selection: StoredAreaSelection): void {
    this.selectedAreaSignal.set(selection);
    try {
      globalThis.localStorage?.setItem(AREA_STORAGE_KEY, JSON.stringify(selection));
    } catch {
      // Ignore storage quota errors
    }
  }

  private readStoredArea(): StoredAreaSelection | null {
    try {
      const raw = globalThis.localStorage?.getItem(AREA_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as StoredAreaSelection;
      return parsed?.id ? parsed : null;
    } catch {
      return null;
    }
  }
}
