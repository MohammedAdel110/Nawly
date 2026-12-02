import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize, forkJoin } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  AreaDto,
  DeliveryZoneDto,
  UpsertAreaDto,
  UpsertDeliveryZoneDto,
} from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';

@Component({
  selector: 'nawly-admin-zones-areas',
  standalone: true,
  imports: [FormsModule, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="نطاقات التوصيل ومناطق نوى"
      titleEn="Delivery Zones & Village Areas"
      subtitleAr="إدارة تسعير التوصيل والحد الأدنى للطلبات في نطاقات نوى والأحياء والمناطق التابعة لها."
      subtitleEn="Manage delivery fee zones, free-delivery thresholds, and Nawa village neighborhoods/areas."
    >
      <div shellActions class="flex flex-wrap gap-2">
        <button type="button" class="nawly-btn-outline" (click)="openZoneForm()">
          <span class="material-symbols-outlined text-lg" aria-hidden="true">add_location_alt</span>
          <span>{{ i18n.pick('نطاق توصيل جديد', 'New Zone') }}</span>
        </button>
        <button type="button" class="nawly-btn-primary" [disabled]="zones().length === 0" (click)="openAreaForm()">
          <span class="material-symbols-outlined text-lg" aria-hidden="true">pin_drop</span>
          <span>{{ i18n.pick('منطقة / حي جديد', 'New Area') }}</span>
        </button>
      </div>

      <!-- Zone Form -->
      @if (zoneFormOpen()) {
        <section class="nawly-card p-5 sm:p-6 space-y-4 border-orange-200">
          <div class="flex items-center justify-between">
            <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
              {{
                editingZoneId()
                  ? i18n.pick('تعديل نطاق التوصيل', 'Edit Delivery Zone')
                  : i18n.pick('إضافة نطاق توصيل جديد', 'Create Delivery Zone')
              }}
            </h3>
            <button type="button" class="nawly-btn-outline !min-h-[38px] !py-1.5 !px-3 !text-xs" (click)="zoneFormOpen.set(false)">
              {{ i18n.dict().cancel }}
            </button>
          </div>

          @if (zoneError(); as zErr) {
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
              <span>{{ zErr }}</span>
            </div>
          }

          <form (ngSubmit)="saveZone()" class="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div class="md:col-span-4">
              <label for="zoneNameAr" class="nawly-label">{{ i18n.pick('اسم النطاق بالعربية', 'Arabic Name') }}</label>
              <input id="zoneNameAr" name="zNameAr" type="text" class="nawly-input" [(ngModel)]="zoneForm.nameAr" required />
            </div>
            <div class="md:col-span-4">
              <label for="zoneNameEn" class="nawly-label">{{ i18n.pick('اسم النطاق بالإنجليزية', 'English Name') }}</label>
              <input id="zoneNameEn" name="zName" type="text" class="nawly-input" [(ngModel)]="zoneForm.name" required />
            </div>
            <div class="md:col-span-2">
              <label for="zoneBaseFee" class="nawly-label">{{ i18n.pick('رسوم التوصيل (ج.م)', 'Base Fee (EGP)') }}</label>
              <input id="zoneBaseFee" name="baseFee" type="number" step="0.5" min="0" class="nawly-input" [(ngModel)]="zoneForm.baseFee" required />
            </div>
            <div class="md:col-span-2">
              <label for="zonePerKm" class="nawly-label">{{ i18n.pick('لكل كم إضافي', 'Per Km Fee') }}</label>
              <input id="zonePerKm" name="perKmFee" type="number" step="0.5" min="0" class="nawly-input" [(ngModel)]="zoneForm.perKmFee" />
            </div>

            <div class="md:col-span-3">
              <label for="zoneMinOrder" class="nawly-label">{{ i18n.pick('الحد الأدنى للطلب', 'Min Order (EGP)') }}</label>
              <input id="zoneMinOrder" name="minOrder" type="number" min="0" class="nawly-input" [(ngModel)]="zoneForm.minOrderAmount" required />
            </div>
            <div class="md:col-span-3">
              <label for="zoneFreeThresh" class="nawly-label">{{ i18n.pick('حد التوصيل المجاني', 'Free Delivery Threshold') }}</label>
              <input id="zoneFreeThresh" name="freeThresh" type="number" min="0" class="nawly-input" [(ngModel)]="zoneForm.freeDeliveryThreshold" />
            </div>
            <div class="md:col-span-3">
              <label for="zoneEta" class="nawly-label">{{ i18n.pick('زمن التوصيل التقريبي (دقيقة)', 'Est. Travel Minutes') }}</label>
              <input id="zoneEta" name="eta" type="number" min="1" class="nawly-input" [(ngModel)]="zoneForm.estimatedTravelMinutes" required />
            </div>
            <div class="md:col-span-3 flex items-center gap-2 pb-3">
              <input id="zoneActive" name="zActive" type="checkbox" class="w-5 h-5 accent-[#E84E0F]" [(ngModel)]="zoneForm.isActive" />
              <label for="zoneActive" class="text-sm font-bold text-[#0F1D33] cursor-pointer">
                {{ i18n.pick('النطاق مفعل', 'Active Zone') }}
              </label>
            </div>

            <div class="md:col-span-12 flex justify-end">
              <button type="submit" class="nawly-btn-primary" [disabled]="savingZone() || !zoneForm.name.trim() || !zoneForm.nameAr.trim()">
                {{ savingZone() ? i18n.dict().loading : i18n.pick('حفظ النطاق', 'Save Zone') }}
              </button>
            </div>
          </form>
        </section>
      }

      <!-- Area Form -->
      @if (areaFormOpen()) {
        <section class="nawly-card p-5 sm:p-6 space-y-4 border-sky-200">
          <div class="flex items-center justify-between">
            <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
              {{
                editingAreaId()
                  ? i18n.pick('تعديل المنطقة / الحي', 'Edit Village Area')
                  : i18n.pick('إضافة منطقة / حي جديد في نوى', 'Create Village Area')
              }}
            </h3>
            <button type="button" class="nawly-btn-outline !min-h-[38px] !py-1.5 !px-3 !text-xs" (click)="areaFormOpen.set(false)">
              {{ i18n.dict().cancel }}
            </button>
          </div>

          @if (areaError(); as aErr) {
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
              <span>{{ aErr }}</span>
            </div>
          }

          <form (ngSubmit)="saveArea()" class="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div class="md:col-span-3">
              <label for="areaZone" class="nawly-label">{{ i18n.pick('النطاق التابع له', 'Parent Zone') }}</label>
              <select id="areaZone" name="zoneId" class="nawly-select" [(ngModel)]="areaForm.zoneId" required>
                @for (z of zones(); track z.id) {
                  <option [value]="z.id">{{ i18n.pick(z.nameAr, z.name) }}</option>
                }
              </select>
            </div>
            <div class="md:col-span-3">
              <label for="areaNameAr" class="nawly-label">{{ i18n.pick('اسم المنطقة بالعربية', 'Arabic Name') }}</label>
              <input id="areaNameAr" name="aNameAr" type="text" class="nawly-input" [(ngModel)]="areaForm.nameAr" required />
            </div>
            <div class="md:col-span-3">
              <label for="areaNameEn" class="nawly-label">{{ i18n.pick('اسم المنطقة بالإنجليزية', 'English Name') }}</label>
              <input id="areaNameEn" name="aName" type="text" class="nawly-input" [(ngModel)]="areaForm.name" required />
            </div>
            <div class="md:col-span-1">
              <label for="areaSort" class="nawly-label">{{ i18n.pick('ترتيب', 'Order') }}</label>
              <input id="areaSort" name="aSort" type="number" class="nawly-input" [(ngModel)]="areaForm.sortOrder" required />
            </div>
            <div class="md:col-span-2 flex items-center gap-2 pb-3">
              <input id="areaActive" name="aActive" type="checkbox" class="w-5 h-5 accent-[#E84E0F]" [(ngModel)]="areaForm.isActive" />
              <label for="areaActive" class="text-sm font-bold text-[#0F1D33] cursor-pointer">
                {{ i18n.pick('مفعلة', 'Active') }}
              </label>
            </div>

            <div class="md:col-span-12 flex justify-end">
              <button type="submit" class="nawly-btn-primary" [disabled]="savingArea() || !areaForm.zoneId || !areaForm.name.trim() || !areaForm.nameAr.trim()">
                {{ savingArea() ? i18n.dict().loading : i18n.pick('حفظ المنطقة', 'Save Area') }}
              </button>
            </div>
          </form>
        </section>
      }

      @if (loading()) {
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div class="nawly-skeleton h-64 w-full rounded-2xl"></div>
          <div class="nawly-skeleton h-64 w-full rounded-2xl"></div>
        </div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-card p-6 space-y-4">
          <div class="nawly-banner-error" role="alert">
            <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
            <span>{{ err }}</span>
          </div>
          <button type="button" class="nawly-btn-primary" (click)="loadAll()">
            {{ i18n.dict().retry }}
          </button>
        </div>
      } @else {
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <!-- Delivery Zones Column -->
          <section class="lg:col-span-5 space-y-3">
            <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
              {{ i18n.pick('نطاقات التوصيل', 'Delivery Zones') }}
              <span class="text-xs text-slate-500 ltr-num">({{ zones().length }})</span>
            </h3>

            @for (z of zones(); track z.id) {
              <div class="nawly-card p-4 space-y-2.5">
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <h4 class="font-headline font-bold text-[#0F1D33]">{{ z.nameAr }} / {{ z.name }}</h4>
                    <p class="text-xs text-slate-500">
                      {{ i18n.pick('التوصيل:', 'Base Fee:') }}
                      <strong class="nawly-price text-[#E84E0F]">{{ i18n.formatEgp(z.baseFee) }}</strong>
                      • {{ i18n.pick('أدنى طلب:', 'Min:') }}
                      <strong class="nawly-price">{{ i18n.formatEgp(z.minOrderAmount) }}</strong>
                      • <span class="ltr-num">{{ z.estimatedTravelMinutes }}m</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    class="nawly-btn-outline !min-h-[36px] !py-1 !px-3 !text-xs shrink-0"
                    (click)="openZoneForm(z)"
                  >
                    {{ i18n.pick('تعديل', 'Edit') }}
                  </button>
                </div>
                <div class="flex items-center gap-2 text-[11px]">
                  <span
                    class="px-2 py-0.5 rounded-full font-bold border"
                    [class.bg-emerald-50]="z.isActive"
                    [class.text-emerald-800]="z.isActive"
                    [class.border-emerald-200]="z.isActive"
                    [class.bg-slate-100]="!z.isActive"
                    [class.text-slate-600]="!z.isActive"
                  >
                    {{ z.isActive ? i18n.pick('نشط', 'Active') : i18n.pick('غير نشط', 'Inactive') }}
                  </span>
                  @if (z.freeDeliveryThreshold) {
                    <span class="text-slate-500">
                      {{ i18n.pick('مجاني فوق:', 'Free above:') }} {{ i18n.formatEgp(z.freeDeliveryThreshold) }}
                    </span>
                  }
                </div>
              </div>
            }
          </section>

          <!-- Village Areas Column -->
          <section class="lg:col-span-7 space-y-3">
            <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
              {{ i18n.pick('مناطق وأحياء نوى', 'Nawa Village Areas') }}
              <span class="text-xs text-slate-500 ltr-num">({{ areas().length }})</span>
            </h3>

            <div class="nawly-card overflow-hidden">
              <div class="overflow-x-auto">
                <table class="w-full text-sm text-start border-collapse">
                  <thead class="bg-slate-50 border-b border-slate-200 text-xs font-label font-bold text-slate-600">
                    <tr>
                      <th class="py-3 px-4 text-start">{{ i18n.pick('المنطقة / الحي', 'Area') }}</th>
                      <th class="py-3 px-4 text-start">{{ i18n.pick('النطاق', 'Zone') }}</th>
                      <th class="py-3 px-4 text-start">{{ i18n.pick('الحالة', 'Status') }}</th>
                      <th class="py-3 px-4 text-end">{{ i18n.pick('إجراء', 'Action') }}</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-slate-100">
                    @for (a of areas(); track a.id) {
                      <tr class="hover:bg-slate-50/70">
                        <td class="py-3 px-4">
                          <p class="font-bold text-[#0F1D33]">{{ a.nameAr }}</p>
                          <p class="text-xs text-slate-500">{{ a.name }} • #{{ a.sortOrder }}</p>
                        </td>
                        <td class="py-3 px-4 text-xs font-semibold text-slate-700">
                          {{ i18n.pick(a.zoneNameAr, a.zoneName) }}
                        </td>
                        <td class="py-3 px-4">
                          <span
                            class="px-2 py-0.5 rounded-full text-xs font-bold border"
                            [class.bg-emerald-50]="a.isActive"
                            [class.text-emerald-800]="a.isActive"
                            [class.border-emerald-200]="a.isActive"
                            [class.bg-slate-100]="!a.isActive"
                            [class.text-slate-600]="!a.isActive"
                          >
                            {{ a.isActive ? i18n.pick('مفعلة', 'Active') : i18n.pick('مخفية', 'Hidden') }}
                          </span>
                        </td>
                        <td class="py-3 px-4 text-end">
                          <button
                            type="button"
                            class="nawly-btn-outline !min-h-[34px] !py-1 !px-3 !text-xs"
                            (click)="openAreaForm(a)"
                          >
                            {{ i18n.pick('تعديل', 'Edit') }}
                          </button>
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminZonesAreasComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly adminApi = inject(AdminApiService);
  private readonly toast = inject(ToastService);

  protected readonly zones = signal<DeliveryZoneDto[]>([]);
  protected readonly areas = signal<AreaDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly errorMsg = signal<string | null>(null);

  protected readonly zoneFormOpen = signal(false);
  protected readonly editingZoneId = signal<string | null>(null);
  protected readonly savingZone = signal(false);
  protected readonly zoneError = signal<string | null>(null);
  protected zoneForm: UpsertDeliveryZoneDto = this.emptyZoneForm();

  protected readonly areaFormOpen = signal(false);
  protected readonly editingAreaId = signal<string | null>(null);
  protected readonly savingArea = signal(false);
  protected readonly areaError = signal<string | null>(null);
  protected areaForm: UpsertAreaDto = this.emptyAreaForm();

  ngOnInit(): void {
    this.loadAll();
  }

  private emptyZoneForm(): UpsertDeliveryZoneDto {
    return {
      name: '',
      nameAr: '',
      baseFee: 15,
      perKmFee: 0,
      minOrderAmount: 50,
      freeDeliveryThreshold: null,
      estimatedTravelMinutes: 25,
      isActive: true,
    };
  }

  private emptyAreaForm(): UpsertAreaDto {
    return {
      zoneId: this.zones()[0]?.id ?? '',
      name: '',
      nameAr: '',
      sortOrder: this.areas().length + 1,
      isActive: true,
    };
  }

  protected loadAll(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    forkJoin({
      zones: this.adminApi.getZones(),
      areas: this.adminApi.getAreas(),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ zones, areas }) => {
          this.zones.set(zones ?? []);
          this.areas.set([...(areas ?? [])].sort((a, b) => a.sortOrder - b.sortOrder));
        },
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected openZoneForm(zone?: DeliveryZoneDto): void {
    this.zoneError.set(null);
    if (zone) {
      this.editingZoneId.set(zone.id);
      this.zoneForm = {
        name: zone.name,
        nameAr: zone.nameAr,
        baseFee: zone.baseFee,
        perKmFee: zone.perKmFee,
        minOrderAmount: zone.minOrderAmount,
        freeDeliveryThreshold: zone.freeDeliveryThreshold,
        estimatedTravelMinutes: zone.estimatedTravelMinutes,
        isActive: zone.isActive,
      };
    } else {
      this.editingZoneId.set(null);
      this.zoneForm = this.emptyZoneForm();
    }
    this.zoneFormOpen.set(true);
  }

  protected saveZone(): void {
    if (!this.zoneForm.name.trim() || !this.zoneForm.nameAr.trim()) return;
    this.savingZone.set(true);
    this.zoneError.set(null);

    const payload: UpsertDeliveryZoneDto = {
      name: this.zoneForm.name.trim(),
      nameAr: this.zoneForm.nameAr.trim(),
      baseFee: Number(this.zoneForm.baseFee) || 0,
      perKmFee: this.zoneForm.perKmFee != null ? Number(this.zoneForm.perKmFee) : 0,
      minOrderAmount: Number(this.zoneForm.minOrderAmount) || 0,
      freeDeliveryThreshold:
        this.zoneForm.freeDeliveryThreshold != null && Number(this.zoneForm.freeDeliveryThreshold) > 0
          ? Number(this.zoneForm.freeDeliveryThreshold)
          : null,
      estimatedTravelMinutes: Number(this.zoneForm.estimatedTravelMinutes) || 20,
      isActive: this.zoneForm.isActive,
    };

    const id = this.editingZoneId();
    const req$ = id ? this.adminApi.updateZone(id, payload) : this.adminApi.createZone(payload);

    req$.pipe(finalize(() => this.savingZone.set(false))).subscribe({
      next: () => {
        this.zoneFormOpen.set(false);
        this.toast.success(this.i18n.pick('تم حفظ نطاق التوصيل.', 'Delivery zone saved.'));
        this.loadAll();
      },
      error: (err) => this.zoneError.set(parseHttpError(err, this.i18n.locale()).message),
    });
  }

  protected openAreaForm(area?: AreaDto): void {
    this.areaError.set(null);
    if (area) {
      this.editingAreaId.set(area.id);
      this.areaForm = {
        zoneId: area.zoneId,
        name: area.name,
        nameAr: area.nameAr,
        sortOrder: area.sortOrder,
        isActive: area.isActive,
      };
    } else {
      this.editingAreaId.set(null);
      this.areaForm = this.emptyAreaForm();
    }
    this.areaFormOpen.set(true);
  }

  protected saveArea(): void {
    if (!this.areaForm.zoneId || !this.areaForm.name.trim() || !this.areaForm.nameAr.trim()) return;
    this.savingArea.set(true);
    this.areaError.set(null);

    const payload: UpsertAreaDto = {
      zoneId: this.areaForm.zoneId,
      name: this.areaForm.name.trim(),
      nameAr: this.areaForm.nameAr.trim(),
      sortOrder: Number(this.areaForm.sortOrder) || 0,
      isActive: this.areaForm.isActive,
    };

    const id = this.editingAreaId();
    const req$ = id ? this.adminApi.updateArea(id, payload) : this.adminApi.createArea(payload);

    req$.pipe(finalize(() => this.savingArea.set(false))).subscribe({
      next: () => {
        this.areaFormOpen.set(false);
        this.toast.success(this.i18n.pick('تم حفظ المنطقة بنجاح.', 'Village area saved.'));
        this.loadAll();
      },
      error: (err) => this.areaError.set(parseHttpError(err, this.i18n.locale()).message),
    });
  }
}
