import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  AddressDto,
  AreaDto,
  CreateAddressDto,
  UpdateAddressDto,
} from '../../../../core/models/api.models';
import { AreaSelectionService } from '../../../../core/services/area-selection.service';
import { AuthService } from '../../../../core/services/auth.service';
import { CustomerApiService } from '../../../../core/services/customer-api.service';
import { DiscoveryService } from '../../../../core/services/discovery.service';
import { ToastService } from '../../../../core/services/toast.service';
import { formatLocalEgyptianPhone, normalizeEgyptianMobile } from '../../../../core/utils/phone.util';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';

interface LabelPreset {
  icon: string;
  ar: string;
  en: string;
}

const LABEL_PRESETS: readonly LabelPreset[] = [
  { icon: 'home', ar: 'المنزل', en: 'Home' },
  { icon: 'work', ar: 'العمل', en: 'Work' },
  { icon: 'family_restroom', ar: 'بيت العائلة', en: 'Family Home' },
];

@Component({
  selector: 'nawly-saved-addresses',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, NawlyAppShellPublicComponent],
  template: `
    <nawly-app-shell-public [brandBadge]="i18n.pick('العناوين المحفوظة', 'Saved Addresses')">
      <div class="mx-auto max-w-6xl w-full px-4 py-8 sm:px-6 lg:px-8 space-y-6">
        <!-- Breadcrumb -->
        <nav aria-label="Breadcrumb" class="flex items-center gap-2 text-xs font-label font-semibold text-slate-500">
          <a routerLink="/" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('الرئيسية', 'Home') }}
          </a>
          <span aria-hidden="true">/</span>
          <a routerLink="/account/profile" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('حسابي', 'My Account') }}
          </a>
          <span aria-hidden="true">/</span>
          <span class="text-slate-900 font-bold">
            {{ i18n.pick('العناوين المحفوظة', 'Saved Addresses') }}
          </span>
        </nav>

        <!-- Hero Header -->
        <header class="nawly-mesh-hero rounded-3xl p-6 sm:p-8 text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-5">
          <div class="space-y-1.5">
            <span class="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-label font-bold text-orange-200">
              <span class="material-symbols-outlined text-base" aria-hidden="true">pin_drop</span>
              <span>{{ i18n.pick('توصيل قرية نوى والعزب المجاورة', 'Nawa Village & Hamlets Delivery') }}</span>
            </span>
            <h1 class="text-2xl sm:text-3xl font-headline font-bold">
              {{ i18n.pick('عناوين التوصيل المحفوظة', 'Saved Delivery Addresses') }}
            </h1>
            <p class="text-sm text-slate-300 max-w-2xl">
              {{
                i18n.pick(
                  'احفظ عناوينك وعلاماتك المميزة في قرية نوى لتسريع الطلب وتسهيل وصول كابتن التوصيل لباب بيتك.',
                  'Save your Nawa street landmarks, building details, and mobile number for faster checkout and accurate delivery.'
                )
              }}
            </p>
          </div>

          @if (!formOpen()) {
            <button
              type="button"
              (click)="openCreateForm()"
              class="nawly-btn-primary shrink-0"
            >
              <span class="material-symbols-outlined text-lg" aria-hidden="true">add_location_alt</span>
              <span>{{ i18n.pick('إضافة عنوان جديد', 'Add New Address') }}</span>
            </button>
          }
        </header>

        @if (errorBanner()) {
          <div role="alert" class="nawly-banner-error justify-between">
            <div class="flex items-center gap-2">
              <span class="material-symbols-outlined text-lg shrink-0" aria-hidden="true">error</span>
              <span>{{ errorBanner() }}</span>
            </div>
            <button type="button" (click)="errorBanner.set(null)" class="text-xs font-bold hover:underline cursor-pointer">
              {{ i18n.dict().close }}
            </button>
          </div>
        }

        <!-- Expandable Create / Edit Address Card -->
        @if (formOpen()) {
          <section class="nawly-card p-6 sm:p-8 border-2 border-light-primary/25 space-y-6">
            <div class="flex items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div class="flex items-center gap-3">
                <div class="w-11 h-11 rounded-2xl bg-light-primary-container text-light-primary flex items-center justify-center shrink-0">
                  <span class="material-symbols-outlined text-2xl" aria-hidden="true">
                    {{ editingId() ? 'edit_location_alt' : 'add_location_alt' }}
                  </span>
                </div>
                <div>
                  <h2 class="text-lg font-headline font-bold text-slate-900">
                    {{
                      editingId()
                        ? i18n.pick('تعديل العنوان المحفوظ', 'Edit Saved Address')
                        : i18n.pick('إضافة عنوان توصيل جديد', 'Add Delivery Address')
                    }}
                  </h2>
                  <p class="text-xs text-slate-500">
                    {{ i18n.pick('اختر المنطقة داخل نوى واكتب أقرب علامة مميزة للكابتن.', 'Choose your Nawa area and enter the nearest street landmark.') }}
                  </p>
                </div>
              </div>

              <button
                type="button"
                (click)="closeForm()"
                class="w-10 h-10 rounded-xl border border-slate-200 hover:bg-slate-50 flex items-center justify-center text-slate-500 cursor-pointer"
                [attr.aria-label]="i18n.dict().close"
              >
                <span class="material-symbols-outlined text-xl" aria-hidden="true">close</span>
              </button>
            </div>

            <form (ngSubmit)="onSubmitForm()" class="space-y-5">
              <!-- Label Presets + Custom Label -->
              <div class="space-y-2.5">
                <label for="addr-label" class="nawly-label">
                  {{ i18n.pick('تسمية العنوان', 'Address Label') }}
                </label>
                <div class="flex flex-wrap gap-2">
                  @for (preset of presets; track preset.en) {
                    <button
                      type="button"
                      (click)="selectPreset(preset)"
                      class="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-label font-bold transition-colors cursor-pointer"
                      [class.border-light-primary]="isPresetSelected(preset)"
                      [class.bg-light-primary-container]="isPresetSelected(preset)"
                      [class.text-light-primary]="isPresetSelected(preset)"
                      [class.border-slate-200]="!isPresetSelected(preset)"
                      [class.bg-white]="!isPresetSelected(preset)"
                      [class.text-slate-700]="!isPresetSelected(preset)"
                    >
                      <span class="material-symbols-outlined text-base" aria-hidden="true">{{ preset.icon }}</span>
                      <span>{{ i18n.pick(preset.ar, preset.en) }}</span>
                    </button>
                  }
                </div>
                <input
                  id="addr-label"
                  name="label"
                  type="text"
                  required
                  maxlength="60"
                  [(ngModel)]="label"
                  [placeholder]="i18n.pick('مثال: المنزل، العمل، بيت العائلة...', 'e.g. Home, Work, Family Home...')"
                  class="nawly-input"
                />
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label for="addr-area" class="nawly-label">
                    {{ i18n.pick('المنطقة / الحي في نوى', 'Area / Neighborhood in Nawa') }}
                  </label>
                  <select
                    id="addr-area"
                    name="areaId"
                    required
                    [(ngModel)]="areaId"
                    class="nawly-select"
                  >
                    <option value="" disabled>
                      {{ i18n.pick('— اختر منطقة التوصيل —', '— Select delivery area —') }}
                    </option>
                    @for (area of areas(); track area.id) {
                      <option [value]="area.id">
                        {{ i18n.pick(area.nameAr, area.name) }} ({{ i18n.pick(area.zoneNameAr, area.zoneName) }})
                      </option>
                    }
                  </select>
                </div>

                <div>
                  <label for="addr-phone" class="nawly-label">
                    {{ i18n.pick('رقم موبايل المستلم', 'Recipient Mobile Number') }}
                  </label>
                  <input
                    id="addr-phone"
                    name="contactPhone"
                    type="tel"
                    dir="ltr"
                    required
                    [(ngModel)]="contactPhone"
                    placeholder="01012345678"
                    class="nawly-input font-code font-semibold ltr-num"
                  />
                  @if (phoneValidationError()) {
                    <p class="mt-1 text-xs font-label font-semibold text-rose-600">{{ phoneValidationError() }}</p>
                  }
                </div>
              </div>

              <div>
                <label for="addr-desc" class="nawly-label">
                  {{ i18n.pick('العنوان التفصيلي وأقرب علامة مميزة', 'Street Address & Nearest Landmark') }}
                </label>
                <input
                  id="addr-desc"
                  name="description"
                  type="text"
                  required
                  maxlength="250"
                  [(ngModel)]="description"
                  [placeholder]="
                    i18n.pick(
                      'مثال: شارع المحطة بجوار صيدلية الشفاء أمام مخبز النور',
                      'e.g. Station St, next to El-Shifa Pharmacy'
                    )
                  "
                  class="nawly-input"
                />
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label for="addr-building" class="nawly-label">
                    {{ i18n.pick('المبنى / المنزل (اختياري)', 'Building / House (Optional)') }}
                  </label>
                  <input
                    id="addr-building"
                    name="building"
                    type="text"
                    maxlength="60"
                    [(ngModel)]="building"
                    [placeholder]="i18n.pick('مثال: منزل الحاج أحمد / عمارة 4', 'e.g. Building 4')"
                    class="nawly-input"
                  />
                </div>

                <div>
                  <label for="addr-floor" class="nawly-label">
                    {{ i18n.pick('الدور (اختياري)', 'Floor (Optional)') }}
                  </label>
                  <input
                    id="addr-floor"
                    name="floor"
                    type="text"
                    maxlength="30"
                    [(ngModel)]="floor"
                    [placeholder]="i18n.pick('مثال: الدور الثاني', 'e.g. 2nd Floor')"
                    class="nawly-input"
                  />
                </div>

                <div>
                  <label for="addr-apt" class="nawly-label">
                    {{ i18n.pick('الشقة (اختياري)', 'Apartment (Optional)') }}
                  </label>
                  <input
                    id="addr-apt"
                    name="apartment"
                    type="text"
                    maxlength="30"
                    [(ngModel)]="apartment"
                    [placeholder]="i18n.pick('مثال: شقة 3', 'e.g. Apt 3')"
                    class="nawly-input"
                  />
                </div>
              </div>

              <div>
                <label for="addr-notes" class="nawly-label">
                  {{ i18n.pick('ملاحظات إضافية لمندوب التوصيل (اختياري)', 'Delivery Instructions (Optional)') }}
                </label>
                <textarea
                  id="addr-notes"
                  name="notes"
                  rows="2"
                  maxlength="300"
                  [(ngModel)]="notes"
                  [placeholder]="i18n.pick('مثال: الجرس على اليمين، أو اتصل عند الوصول...', 'e.g. Ring the right bell or call upon arrival...')"
                  class="nawly-textarea"
                ></textarea>
              </div>

              <label class="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  name="isDefault"
                  [(ngModel)]="isDefault"
                  class="w-5 h-5 accent-[#E84E0F] rounded cursor-pointer"
                />
                <span class="text-sm font-label font-bold text-slate-800">
                  {{ i18n.pick('تعيين كعنوان التوصيل الافتراضي لطلباتي القادمة', 'Set as my default delivery address') }}
                </span>
              </label>

              <div class="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-5">
                <button
                  type="button"
                  (click)="closeForm()"
                  [disabled]="saving()"
                  class="nawly-btn-outline"
                >
                  {{ i18n.dict().cancel }}
                </button>
                <button
                  type="submit"
                  [disabled]="saving() || !canSubmit()"
                  class="nawly-btn-primary"
                >
                  <span class="material-symbols-outlined text-lg" aria-hidden="true">check</span>
                  <span>
                    {{
                      saving()
                        ? i18n.pick('جاري الحفظ...', 'Saving...')
                        : editingId()
                          ? i18n.pick('تحديث العنوان', 'Update Address')
                          : i18n.pick('حفظ العنوان', 'Save Address')
                    }}
                  </span>
                </button>
              </div>
            </form>
          </section>
        }

        <!-- Address List -->
        @if (loading()) {
          <div class="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div class="nawly-skeleton h-48 w-full rounded-2xl"></div>
            <div class="nawly-skeleton h-48 w-full rounded-2xl"></div>
          </div>
        } @else if (addresses().length === 0 && !formOpen()) {
          <section class="max-w-xl mx-auto nawly-card p-8 sm:p-12 text-center space-y-5">
            <div class="w-20 h-20 mx-auto rounded-full bg-light-primary-container text-light-primary flex items-center justify-center">
              <span class="material-symbols-outlined text-4xl" aria-hidden="true">location_on</span>
            </div>
            <div class="space-y-2">
              <h2 class="text-xl font-headline font-bold text-slate-900">
                {{ i18n.pick('لا توجد عناوين محفوظة بعد', 'No saved addresses yet') }}
              </h2>
              <p class="text-sm text-slate-600 leading-relaxed">
                {{
                  i18n.pick(
                    'أضف عنوان بيتك أو عملك في قرية نوى لكي تختاره بضغطة واحدة عند إتمام أي طلب.',
                    'Add your home or work address in Nawa so you can select it in one tap during checkout.'
                  )
                }}
              </p>
            </div>
            <button type="button" (click)="openCreateForm()" class="nawly-btn-primary">
              <span class="material-symbols-outlined text-lg" aria-hidden="true">add_location_alt</span>
              <span>{{ i18n.pick('أضف أول عنوان الآن', 'Add Your First Address') }}</span>
            </button>
          </section>
        } @else {
          <div class="grid grid-cols-1 md:grid-cols-2 gap-5">
            @for (addr of sortedAddresses(); track addr.id) {
              <article
                class="nawly-card p-6 flex flex-col justify-between gap-5"
                [class.border-light-primary]="addr.isDefault"
                [class.ring-2]="addr.isDefault"
                [class.ring-light-primary/15]="addr.isDefault"
              >
                <div class="space-y-3">
                  <div class="flex items-start justify-between gap-3">
                    <div class="flex items-center gap-3 min-w-0">
                      <div
                        class="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0"
                        [class.bg-light-primary]="addr.isDefault"
                        [class.text-white]="addr.isDefault"
                        [class.bg-light-primary-container]="!addr.isDefault"
                        [class.text-light-primary]="!addr.isDefault"
                      >
                        <span class="material-symbols-outlined text-xl" aria-hidden="true">
                          {{ iconForLabel(addr.label) }}
                        </span>
                      </div>

                      <div class="min-w-0">
                        <div class="flex flex-wrap items-center gap-2">
                          <h2 class="text-lg font-headline font-bold text-slate-900 truncate">
                            {{ addr.label }}
                          </h2>
                          @if (addr.isDefault) {
                            <span class="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-label font-bold text-emerald-800">
                              <span class="material-symbols-outlined text-xs" aria-hidden="true">verified</span>
                              <span>{{ i18n.pick('الافتراضي', 'Default') }}</span>
                            </span>
                          }
                        </div>
                        <p class="text-xs font-label font-bold text-light-primary">
                          {{ i18n.pick(addr.areaNameAr, addr.areaName) }}
                          @if (zoneNameFor(addr.areaId); as zName) {
                            <span class="text-slate-500 font-normal"> · {{ zName }}</span>
                          }
                        </p>
                      </div>
                    </div>
                  </div>

                  <p class="text-sm text-slate-800 leading-relaxed font-medium">
                    {{ addr.description }}
                  </p>

                  @if (addr.building || addr.floor || addr.apartment) {
                    <div class="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      @if (addr.building) {
                        <span class="rounded-lg bg-slate-100 px-2.5 py-1 font-label font-semibold">
                          {{ i18n.pick('المبنى:', 'Bldg:') }} {{ addr.building }}
                        </span>
                      }
                      @if (addr.floor) {
                        <span class="rounded-lg bg-slate-100 px-2.5 py-1 font-label font-semibold">
                          {{ i18n.pick('الدور:', 'Floor:') }} {{ addr.floor }}
                        </span>
                      }
                      @if (addr.apartment) {
                        <span class="rounded-lg bg-slate-100 px-2.5 py-1 font-label font-semibold">
                          {{ i18n.pick('شقة:', 'Apt:') }} {{ addr.apartment }}
                        </span>
                      }
                    </div>
                  }

                  @if (addr.notes) {
                    <p class="text-xs text-slate-500 bg-amber-50/70 border border-amber-200/70 rounded-xl px-3 py-2">
                      <span class="font-bold text-amber-900">{{ i18n.pick('ملاحظة للكابتن:', 'Note:') }}</span>
                      {{ addr.notes }}
                    </p>
                  }

                  <div class="flex items-center gap-1.5 text-xs font-code font-bold text-slate-600 pt-1">
                    <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">call</span>
                    <span class="ltr-num" dir="ltr">{{ formatPhone(addr.contactPhone) }}</span>
                  </div>
                </div>

                <!-- Card Actions -->
                <div class="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-slate-100">
                  <div>
                    @if (!addr.isDefault) {
                      <button
                        type="button"
                        [disabled]="busyAddressId() === addr.id"
                        (click)="onSetDefault(addr)"
                        class="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-label font-bold text-slate-700 cursor-pointer disabled:opacity-50"
                      >
                        <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">check_circle</span>
                        <span>{{ i18n.pick('تعيين كافتراضي', 'Set Default') }}</span>
                      </button>
                    }
                  </div>

                  <div class="flex items-center gap-2">
                    <button
                      type="button"
                      [disabled]="busyAddressId() === addr.id"
                      (click)="openEditForm(addr)"
                      class="min-h-[40px] inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-label font-bold text-slate-700 cursor-pointer"
                    >
                      <span class="material-symbols-outlined text-base" aria-hidden="true">edit</span>
                      <span>{{ i18n.pick('تعديل', 'Edit') }}</span>
                    </button>

                    @if (confirmDeleteId() !== addr.id) {
                      <button
                        type="button"
                        [disabled]="busyAddressId() === addr.id"
                        (click)="confirmDeleteId.set(addr.id)"
                        class="min-h-[40px] inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 px-3 py-1.5 text-xs font-label font-bold text-rose-700 cursor-pointer"
                      >
                        <span class="material-symbols-outlined text-base" aria-hidden="true">delete</span>
                        <span>{{ i18n.pick('حذف', 'Delete') }}</span>
                      </button>
                    } @else {
                      <div class="inline-flex items-center gap-1.5 rounded-xl bg-rose-50 border border-rose-200 px-2.5 py-1">
                        <button
                          type="button"
                          [disabled]="busyAddressId() === addr.id"
                          (click)="onConfirmDelete(addr)"
                          class="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-xs font-label font-bold cursor-pointer"
                        >
                          {{ i18n.pick('تأكيد', 'Confirm') }}
                        </button>
                        <button
                          type="button"
                          (click)="confirmDeleteId.set(null)"
                          class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-label font-bold cursor-pointer"
                        >
                          {{ i18n.dict().cancel }}
                        </button>
                      </div>
                    }
                  </div>
                </div>
              </article>
            }
          </div>
        }
      </div>
    </nawly-app-shell-public>
  `,
})
export class SavedAddressesComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly customerApi = inject(CustomerApiService);
  private readonly discovery = inject(DiscoveryService);
  private readonly areaSelection = inject(AreaSelectionService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);

  protected readonly presets = LABEL_PRESETS;
  protected readonly addresses = signal<AddressDto[]>([]);
  protected readonly areas = signal<AreaDto[]>([]);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly formOpen = signal(false);
  protected readonly editingId = signal<string | null>(null);
  protected readonly busyAddressId = signal<string | null>(null);
  protected readonly confirmDeleteId = signal<string | null>(null);
  protected readonly errorBanner = signal<string | null>(null);

  private defaultProfilePhone = '';

  protected label = '';
  protected areaId = '';
  protected description = '';
  protected building = '';
  protected floor = '';
  protected apartment = '';
  protected contactPhone = '';
  protected notes = '';
  protected isDefault = false;

  protected readonly sortedAddresses = computed(() =>
    [...this.addresses()].sort((a, b) => Number(b.isDefault) - Number(a.isDefault)),
  );

  ngOnInit(): void {
    this.loadData();
    if (this.auth.isAuthenticated()) {
      this.auth.getProfile().subscribe({
        next: (profile) => {
          this.defaultProfilePhone = formatLocalEgyptianPhone(profile.phoneNumber).replace(/\s+/g, '');
          if (this.formOpen() && !this.editingId() && !this.contactPhone) {
            this.contactPhone = this.defaultProfilePhone;
          }
        },
        error: () => {},
      });
    }
  }

  protected loadData(): void {
    this.loading.set(true);
    this.errorBanner.set(null);

    this.discovery.getAreas().subscribe({
      next: (list) => {
        const active = list.filter((a) => a.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
        this.areas.set(active);
      },
      error: () => {},
    });

    this.customerApi
      .getAddresses()
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (rows) => this.addresses.set(rows ?? []),
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected openCreateForm(): void {
    this.editingId.set(null);
    this.label = this.i18n.pick('المنزل', 'Home');
    const preselectedArea = this.areaSelection.selectedAreaId();
    this.areaId =
      preselectedArea && this.areas().some((a) => a.id === preselectedArea)
        ? preselectedArea
        : (this.areas()[0]?.id ?? '');
    this.description = '';
    this.building = '';
    this.floor = '';
    this.apartment = '';
    this.contactPhone = this.defaultProfilePhone;
    this.notes = '';
    this.isDefault = this.addresses().length === 0;
    this.formOpen.set(true);
  }

  protected openEditForm(addr: AddressDto): void {
    this.editingId.set(addr.id);
    this.label = addr.label;
    this.areaId = addr.areaId;
    this.description = addr.description;
    this.building = addr.building ?? '';
    this.floor = addr.floor ?? '';
    this.apartment = addr.apartment ?? '';
    this.contactPhone = formatLocalEgyptianPhone(addr.contactPhone).replace(/\s+/g, '');
    this.notes = addr.notes ?? '';
    this.isDefault = addr.isDefault;
    this.formOpen.set(true);
  }

  protected closeForm(): void {
    this.formOpen.set(false);
    this.editingId.set(null);
  }

  protected selectPreset(preset: LabelPreset): void {
    this.label = this.i18n.pick(preset.ar, preset.en);
  }

  protected isPresetSelected(preset: LabelPreset): boolean {
    const clean = this.label.trim();
    return clean === preset.ar || clean.toLowerCase() === preset.en.toLowerCase();
  }

  protected phoneValidationError(): string | null {
    if (!this.contactPhone.trim()) return null;
    return normalizeEgyptianMobile(this.contactPhone) ? null : this.i18n.dict().phoneErrorInvalid;
  }

  protected canSubmit(): boolean {
    return Boolean(
      this.label.trim() &&
        this.areaId &&
        this.description.trim() &&
        normalizeEgyptianMobile(this.contactPhone),
    );
  }

  protected onSubmitForm(): void {
    const normalizedPhone = normalizeEgyptianMobile(this.contactPhone);
    if (!this.canSubmit() || !normalizedPhone) {
      return;
    }

    this.saving.set(true);
    this.errorBanner.set(null);

    const editId = this.editingId();
    if (editId) {
      const payload: UpdateAddressDto = {
        label: this.label.trim(),
        areaId: this.areaId,
        description: this.description.trim(),
        building: this.building.trim() || null,
        floor: this.floor.trim() || null,
        apartment: this.apartment.trim() || null,
        contactPhone: normalizedPhone,
        notes: this.notes.trim() || null,
        isDefault: this.isDefault,
      };

      this.customerApi
        .updateAddress(editId, payload)
        .pipe(finalize(() => this.saving.set(false)))
        .subscribe({
          next: () => {
            this.toast.success(this.i18n.pick('تم تحديث العنوان بنجاح.', 'Address updated successfully.'));
            this.closeForm();
            this.loadData();
          },
          error: (err: unknown) => {
            this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
          },
        });
      return;
    }

    const payload: CreateAddressDto = {
      label: this.label.trim(),
      areaId: this.areaId,
      description: this.description.trim(),
      building: this.building.trim() || null,
      floor: this.floor.trim() || null,
      apartment: this.apartment.trim() || null,
      contactPhone: normalizedPhone,
      notes: this.notes.trim() || null,
      isDefault: this.isDefault,
    };

    this.customerApi
      .createAddress(payload)
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          this.toast.success(this.i18n.pick('تم حفظ العنوان الجديد بنجاح.', 'New address saved successfully.'));
          this.closeForm();
          this.loadData();
        },
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected onSetDefault(addr: AddressDto): void {
    this.busyAddressId.set(addr.id);
    this.customerApi
      .setDefaultAddress(addr.id)
      .pipe(finalize(() => this.busyAddressId.set(null)))
      .subscribe({
        next: () => {
          this.addresses.update((list) =>
            list.map((item) => ({ ...item, isDefault: item.id === addr.id })),
          );
          this.toast.success(
            this.i18n.pick('تم تعيين العنوان كعنوان افتراضي.', 'Default delivery address updated.'),
          );
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected onConfirmDelete(addr: AddressDto): void {
    this.confirmDeleteId.set(null);
    this.busyAddressId.set(addr.id);
    this.customerApi
      .deleteAddress(addr.id)
      .pipe(finalize(() => this.busyAddressId.set(null)))
      .subscribe({
        next: () => {
          this.addresses.update((list) => list.filter((item) => item.id !== addr.id));
          this.toast.info(this.i18n.pick('تم حذف العنوان.', 'Address deleted.'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected formatPhone(raw: string): string {
    return formatLocalEgyptianPhone(raw);
  }

  protected zoneNameFor(areaId: string): string {
    const match = this.areas().find((a) => a.id === areaId);
    if (!match) return '';
    return this.i18n.pick(match.zoneNameAr, match.zoneName);
  }

  protected iconForLabel(label: string): string {
    const low = label.trim().toLowerCase();
    if (low.includes('عمل') || low.includes('work') || low.includes('مكتب')) return 'work';
    if (low.includes('عائل') || low.includes('family')) return 'family_restroom';
    return 'home';
  }
}
