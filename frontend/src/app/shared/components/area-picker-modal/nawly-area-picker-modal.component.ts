import { NgTemplateOutlet } from '@angular/common';
import { Component, OnInit, computed, effect, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { I18nService } from '../../../core/i18n/i18n.service';
import { AddressDto, AreaDto, DeliveryZoneDto } from '../../../core/models/api.models';
import { AreaSelectionService } from '../../../core/services/area-selection.service';
import { AuthService } from '../../../core/services/auth.service';
import { CartService } from '../../../core/services/cart.service';
import { DiscoveryService } from '../../../core/services/discovery.service';
import { ToastService } from '../../../core/services/toast.service';
import { NawlyAppShellPublicComponent } from '../app-shell-public/nawly-app-shell-public.component';

interface ZoneWithAreas {
  zone: DeliveryZoneDto;
  areas: AreaDto[];
}

@Component({
  selector: 'nawly-area-picker-modal',
  standalone: true,
  imports: [NgTemplateOutlet, NawlyAppShellPublicComponent],
  template: `
    @if (mode() === 'page') {
      <nawly-app-shell-public [brandBadge]="i18n.pick('تحديد منطقة التوصيل', 'Delivery Area')">
        <div class="max-w-3xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-10">
          <div class="bg-white rounded-3xl border border-light-outline-variant shadow-md overflow-hidden">
            <ng-container *ngTemplateOutlet="pickerBody" />
          </div>
        </div>
      </nawly-app-shell-public>
    } @else if (areaSelection.modalOpen()) {
      <div
        class="fixed inset-0 z-[60] bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="area-picker-title"
        (click)="close()"
      >
        <div
          class="bg-white w-full sm:max-w-2xl rounded-t-3xl sm:rounded-3xl border border-light-outline-variant shadow-2xl max-h-[90dvh] flex flex-col overflow-hidden"
          (click)="$event.stopPropagation()"
        >
          <ng-container *ngTemplateOutlet="pickerBody" />
        </div>
      </div>
    }

    <ng-template #pickerBody>
      <!-- Header -->
      <div class="px-6 py-5 border-b border-slate-100 flex items-start justify-between gap-4 bg-white">
        <div class="space-y-1.5">
          <span
            class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-label font-bold bg-light-primary-container text-light-on-primary-container"
          >
            <span class="material-symbols-outlined text-sm text-light-primary" aria-hidden="true">
              location_on
            </span>
            <span>{{ i18n.pick('قرية نوى، مركز شبين القناطر، القليوبية', 'Nawa Village, Qalyubia') }}</span>
          </span>

          <h2 id="area-picker-title" class="text-xl sm:text-2xl font-headline font-bold text-slate-900">
            {{ i18n.pick('أين تريد توصيل طلبك اليوم؟', 'Where should we deliver today?') }}
          </h2>
          <p class="text-sm text-slate-600">
            {{
              i18n.pick(
                'اختر منطقتك بالقرية لعرض المحلات التي توصل إليك وحساب رسوم التوصيل بوضوح.',
                'Choose your Nawa neighborhood to see stores that deliver to you and exact delivery fees.'
              )
            }}
          </p>
        </div>

        @if (mode() === 'modal') {
          <button
            type="button"
            class="w-11 h-11 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-500 flex items-center justify-center shrink-0 cursor-pointer"
            [attr.aria-label]="i18n.dict().close"
            (click)="close()"
          >
            <span class="material-symbols-outlined text-xl" aria-hidden="true">close</span>
          </button>
        }
      </div>

      <!-- Scrollable Content -->
      <div class="p-6 space-y-5 overflow-y-auto flex-1">
        @if (!cartService.isEmpty() && pendingAreaId() && pendingAreaId() !== areaSelection.selectedAreaId()) {
          <div class="nawly-banner-warning" role="alert">
            <span class="material-symbols-outlined text-warning shrink-0 mt-0.5" aria-hidden="true">warning</span>
            <span class="text-sm">
              {{
                i18n.pick(
                  'تغيير منطقة التوصيل قد يؤثر على توفر التوصيل للأصناف الموجودة حالياً في سلتك.',
                  'Changing your delivery area may affect delivery availability for items currently in your cart.'
                )
              }}
            </span>
          </div>
        }

        <!-- Search Box (when there are many areas) -->
        <div class="relative">
          <span
            class="pointer-events-none absolute inset-y-0 start-0 flex w-11 items-center justify-center text-slate-400"
            aria-hidden="true"
          >
            <span class="material-symbols-outlined text-xl">search</span>
          </span>
          <input
            type="search"
            [value]="searchQuery()"
            (input)="onSearch($event)"
            [placeholder]="i18n.pick('ابحث باسم الحارة أو الشارع في نوى...', 'Search neighborhood or street in Nawa...')"
            class="w-full h-12 ps-11 pe-4 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white focus:border-light-primary focus:outline-none text-sm text-slate-900"
          />
        </div>

        <!-- Signed-in Saved Addresses Shortcut -->
        @if (auth.isAuthenticated() && addresses().length > 0) {
          <div class="space-y-2.5">
            <div class="flex items-center justify-between gap-2">
              <h3 class="text-xs font-label font-bold uppercase tracking-wider text-slate-500">
                {{ i18n.pick('عناويني المحفوظة', 'My Saved Addresses') }}
              </h3>
              @if (defaultAddress(); as defAddr) {
                <button
                  type="button"
                  class="text-xs font-label font-bold text-light-primary hover:underline cursor-pointer"
                  (click)="selectFromAddress(defAddr)"
                >
                  {{ i18n.pick('استخدام العنوان الافتراضي', 'Use my default address') }}
                </button>
              }
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              @for (addr of addresses(); track addr.id) {
                <button
                  type="button"
                  class="text-start p-3 rounded-xl border transition-all flex items-start gap-2.5 cursor-pointer"
                  [class.border-light-primary]="pendingAreaId() === addr.areaId"
                  [class.bg-light-primary-container/35]="pendingAreaId() === addr.areaId"
                  [class.border-slate-200]="pendingAreaId() !== addr.areaId"
                  [class.hover:bg-slate-50]="pendingAreaId() !== addr.areaId"
                  (click)="selectFromAddress(addr)"
                >
                  <span class="material-symbols-outlined text-lg text-light-primary mt-0.5 shrink-0" aria-hidden="true">
                    home_pin
                  </span>
                  <div class="min-w-0">
                    <div class="flex items-center gap-1.5">
                      <span class="text-sm font-label font-bold text-slate-900 truncate">{{ addr.label }}</span>
                      @if (addr.isDefault) {
                        <span class="px-1.5 py-0.5 rounded bg-light-primary text-white text-[10px] font-bold">
                          {{ i18n.pick('افتراضي', 'Default') }}
                        </span>
                      }
                    </div>
                    <p class="text-xs text-slate-600 truncate">
                      {{ i18n.pick(addr.areaNameAr, addr.areaName) }} — {{ addr.description }}
                    </p>
                  </div>
                </button>
              }
            </div>
          </div>
        }

        <!-- Zones & Areas List -->
        @if (areaSelection.loading()) {
          <div class="space-y-3">
            <div class="nawly-skeleton h-16 w-full"></div>
            <div class="nawly-skeleton h-16 w-full"></div>
            <div class="nawly-skeleton h-16 w-full"></div>
          </div>
        } @else if (groupedZones().length === 0) {
          <div class="rounded-2xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
            {{ i18n.pick('لا توجد مناطق مطابقة لبحثك.', 'No matching Nawa areas found.') }}
          </div>
        } @else {
          <div class="space-y-5">
            @for (group of groupedZones(); track group.zone.id) {
              <div class="space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <h3 class="text-sm font-headline font-bold text-slate-900">
                    {{ i18n.pick(group.zone.nameAr, group.zone.name) }}
                  </h3>
                  <span class="text-xs font-label font-bold text-light-primary bg-light-primary-container px-2.5 py-1 rounded-full">
                    {{ i18n.pick('توصيل من', 'Delivery from') }}
                    <span class="nawly-price ms-1">{{ i18n.formatEgp(group.zone.baseFee) }}</span>
                  </span>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  @for (area of group.areas; track area.id) {
                    <label
                      class="flex items-center justify-between gap-3 p-3.5 rounded-xl border-2 cursor-pointer transition-all min-h-[56px]"
                      [class.border-light-primary]="pendingAreaId() === area.id"
                      [class.bg-light-primary-container/30]="pendingAreaId() === area.id"
                      [class.border-slate-200]="pendingAreaId() !== area.id"
                      [class.bg-white]="pendingAreaId() !== area.id"
                      [class.hover:border-slate-300]="pendingAreaId() !== area.id"
                    >
                      <div class="flex items-center gap-3 min-w-0">
                        <input
                          type="radio"
                          name="nawly-area-picker"
                          [value]="area.id"
                          [checked]="pendingAreaId() === area.id"
                          (change)="pendingAreaId.set(area.id)"
                          class="w-5 h-5 text-light-primary border-slate-300 focus:ring-light-primary shrink-0"
                        />
                        <span class="text-sm font-label font-bold text-slate-900 leading-snug">
                          {{ i18n.pick(area.nameAr, area.name) }}
                        </span>
                      </div>
                      <span class="text-[11px] font-label font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-md shrink-0">
                        <span class="nawly-price">{{ i18n.formatEgp(group.zone.baseFee) }}</span>
                      </span>
                    </label>
                  }
                </div>
              </div>
            }
          </div>
        }
      </div>

      <!-- Footer Controls -->
      <div class="px-6 py-4 border-t border-slate-100 bg-slate-50/80 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          class="min-h-[48px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-sm font-label font-bold cursor-pointer transition-colors"
          (click)="browseAllAreas()"
        >
          {{ i18n.pick('تصفح كل مناطق نوى', 'Browse all areas') }}
        </button>

        <div class="flex items-center gap-2.5 ms-auto">
          @if (mode() === 'modal') {
            <button
              type="button"
              class="min-h-[48px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-sm font-label font-bold cursor-pointer"
              (click)="close()"
            >
              {{ i18n.dict().cancel }}
            </button>
          }

          <button
            type="button"
            class="nawly-btn-primary text-sm"
            [disabled]="!pendingAreaId()"
            (click)="confirmSelection()"
          >
            <span class="material-symbols-outlined text-lg" aria-hidden="true">check_circle</span>
            <span>{{ i18n.pick('تأكيد المنطقة', 'Confirm area') }}</span>
          </button>
        </div>
      </div>
    </ng-template>
  `,
})
export class NawlyAreaPickerModalComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly discovery = inject(DiscoveryService);
  private readonly toast = inject(ToastService);
  protected readonly auth = inject(AuthService);
  protected readonly areaSelection = inject(AreaSelectionService);
  protected readonly cartService = inject(CartService);
  protected readonly i18n = inject(I18nService);

  readonly mode = input<'modal' | 'page'>('modal');

  protected readonly searchQuery = signal('');
  protected readonly pendingAreaId = signal<string | null>(this.areaSelection.selectedAreaId());
  protected readonly addresses = signal<AddressDto[]>([]);

  protected readonly defaultAddress = computed(
    () => this.addresses().find((a) => a.isDefault) ?? this.addresses()[0] ?? null,
  );

  protected readonly groupedZones = computed<ZoneWithAreas[]>(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const zones = this.areaSelection.zones();
    const areas = this.areaSelection.areas();

    const groups: ZoneWithAreas[] = [];
    for (const zone of zones) {
      const matchingAreas = areas.filter((a) => {
        if (a.zoneId !== zone.id) return false;
        if (!q) return true;
        return `${a.nameAr} ${a.name} ${zone.nameAr} ${zone.name}`.toLowerCase().includes(q);
      });
      if (matchingAreas.length > 0) {
        groups.push({ zone, areas: matchingAreas });
      }
    }
    return groups;
  });

  constructor() {
    effect(() => {
      const open = this.areaSelection.modalOpen();
      if (open || this.mode() === 'page') {
        this.pendingAreaId.set(this.areaSelection.selectedAreaId());
        this.areaSelection.ensureLoaded();
        if (this.auth.isAuthenticated()) {
          this.loadAddresses();
        }
      }
    });
  }

  ngOnInit(): void {
    this.areaSelection.ensureLoaded();
    if (this.auth.isAuthenticated()) {
      this.loadAddresses();
    }
  }

  protected onSearch(event: Event): void {
    this.searchQuery.set((event.target as HTMLInputElement).value);
  }

  protected selectFromAddress(addr: AddressDto): void {
    this.pendingAreaId.set(addr.areaId);
  }

  protected confirmSelection(): void {
    const chosenId = this.pendingAreaId();
    if (!chosenId) return;

    const area = this.areaSelection.areas().find((a) => a.id === chosenId);
    if (area) {
      this.areaSelection.selectArea(area);
      this.toast.success(
        this.i18n.pick(
          `تم تحديد منطقة التوصيل: ${area.nameAr}`,
          `Delivery area set to: ${area.name}`,
        ),
      );
    }

    if (this.mode() === 'modal') {
      this.areaSelection.closeModal();
    } else {
      void this.router.navigateByUrl('/stores');
    }
  }

  protected browseAllAreas(): void {
    this.areaSelection.clearArea();
    this.pendingAreaId.set(null);
    this.toast.info(this.i18n.pick('عرض جميع محلات قرية نوى.', 'Showing stores across all Nawa areas.'));
    if (this.mode() === 'modal') {
      this.areaSelection.closeModal();
    } else {
      void this.router.navigateByUrl('/stores');
    }
  }

  protected close(): void {
    this.areaSelection.closeModal();
  }

  private loadAddresses(): void {
    this.discovery.getMyAddresses().subscribe({
      next: (list) => this.addresses.set(list ?? []),
      error: () => {},
    });
  }
}
