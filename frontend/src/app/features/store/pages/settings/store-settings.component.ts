import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  DeliveryMode,
  DeliveryZoneDto,
  StoreDetailsDto,
  UpdateStoreSettingsDto,
} from '../../../../core/models/api.models';
import { DiscoveryService, resolveMediaUrl } from '../../../../core/services/discovery.service';
import { StorePortalService } from '../../../../core/services/store-portal.service';
import { ToastService } from '../../../../core/services/toast.service';
import { normalizeEgyptianMobile } from '../../../../core/utils/phone.util';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyStoreShellComponent } from '../../components/store-shell/nawly-store-shell.component';

@Component({
  selector: 'nawly-store-settings',
  standalone: true,
  imports: [FormsModule, RouterLink, NawlyStoreShellComponent],
  template: `
    <nawly-store-shell [store]="store()">
      <div class="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 class="text-2xl sm:text-3xl font-headline font-bold text-slate-900">
              {{ i18n.pick('إعدادات المتجر والشعار ونطاقات التوصيل', 'Store Profile, Branding & Zones') }}
            </h1>
            <p class="text-sm text-slate-600 mt-1">
              {{
                i18n.pick(
                  'تحكم ببيانات المتجر، صور الغلاف والشعار، أوقات التحضير، وحالة استقبال الطلبات.',
                  'Manage store details, logo & cover media, prep times, and delivery coverage.'
                )
              }}
            </p>
          </div>

          <!-- Quick Sub-Portal Navigation -->
          <div class="flex flex-wrap items-center gap-2">
            <a routerLink="/store/hours" class="nawly-btn-outline text-xs">
              <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">schedule</span>
              <span>{{ i18n.pick('مواعيد العمل', 'Hours') }}</span>
            </a>
            <a routerLink="/store/staff" class="nawly-btn-outline text-xs">
              <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">group</span>
              <span>{{ i18n.pick('فريق العمل', 'Staff') }}</span>
            </a>
            <a routerLink="/store/reviews" class="nawly-btn-outline text-xs">
              <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">reviews</span>
              <span>{{ i18n.pick('التقييمات', 'Reviews') }}</span>
            </a>
            <a routerLink="/store/finance" class="nawly-btn-outline text-xs">
              <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">account_balance</span>
              <span>{{ i18n.pick('المالية', 'Finance') }}</span>
            </a>
          </div>
        </div>

        @if (apiError(); as err) {
          <div class="nawly-card p-6 space-y-4">
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
              <span>{{ err.message }}</span>
            </div>
            <button type="button" class="nawly-btn-primary" (click)="loadAll()">
              {{ i18n.dict().retry }}
            </button>
          </div>
        } @else if (loading()) {
          <div class="nawly-card p-6 space-y-4">
            <div class="nawly-skeleton h-12 w-full"></div>
            <div class="nawly-skeleton h-12 w-full"></div>
            <div class="nawly-skeleton h-32 w-full"></div>
          </div>
        } @else {
          <form (ngSubmit)="saveSettings()" class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <!-- Main Settings Form (8/12) -->
            <section class="lg:col-span-8 nawly-card p-6 sm:p-8 space-y-6">
              @if (formError()) {
                <div class="nawly-banner-error" role="alert">
                  <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
                  <span>{{ formError() }}</span>
                </div>
              }

              <!-- Accepting Orders Toggle -->
              <label class="flex items-center justify-between gap-4 p-4 rounded-2xl border border-slate-200 bg-slate-50 cursor-pointer">
                <div>
                  <span class="block font-headline font-bold text-slate-900">
                    {{ i18n.pick('استقبال الطلبات من العملاء', 'Accept Incoming Customer Orders') }}
                  </span>
                  <span class="block text-xs text-slate-500 mt-0.5">
                    {{
                      i18n.pick(
                        'إيقاف هذا الخيار يُغلق الطلب من المتجر مؤقتاً دون الحاجة لتعديل مواعيد العمل.',
                        'Turn off to stop new orders while keeping your weekly opening hours intact.'
                      )
                    }}
                  </span>
                </div>
                <input
                  type="checkbox"
                  name="isAcceptingOrders"
                  [(ngModel)]="isAcceptingOrders"
                  class="w-6 h-6 rounded text-light-primary border-slate-300 focus:ring-light-primary shrink-0"
                />
              </label>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label for="st-name-ar" class="nawly-label">{{ i18n.pick('اسم المتجر (بالعربية)', 'Store Name (Arabic)') }}</label>
                  <input id="st-name-ar" name="nameAr" type="text" required [(ngModel)]="nameAr" class="nawly-input" />
                </div>
                <div>
                  <label for="st-name-en" class="nawly-label">{{ i18n.pick('اسم المتجر (بالإنجليزية)', 'Store Name (English)') }}</label>
                  <input id="st-name-en" name="name" type="text" required [(ngModel)]="name" class="nawly-input" dir="ltr" />
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label for="st-desc-ar" class="nawly-label">{{ i18n.pick('وصف المتجر (عربي)', 'Description (Arabic)') }}</label>
                  <textarea id="st-desc-ar" name="descriptionAr" rows="3" [(ngModel)]="descriptionAr" class="nawly-textarea"></textarea>
                </div>
                <div>
                  <label for="st-desc-en" class="nawly-label">{{ i18n.pick('وصف المتجر (إنجليزي)', 'Description (English)') }}</label>
                  <textarea id="st-desc-en" name="description" rows="3" [(ngModel)]="description" class="nawly-textarea" dir="ltr"></textarea>
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label for="st-phone" class="nawly-label">{{ i18n.pick('هاتف المتجر للتواصل', 'Store Phone') }}</label>
                  <input id="st-phone" name="phone" type="tel" required [(ngModel)]="phone" class="nawly-input ltr-num" dir="ltr" />
                </div>
                <div>
                  <label for="st-mode" class="nawly-label">{{ i18n.pick('طريقة التوصيل', 'Delivery Mode') }}</label>
                  <select id="st-mode" name="deliveryMode" [(ngModel)]="deliveryMode" class="nawly-select">
                    <option value="PlatformCourier">{{ i18n.pick('عبر كباتن منصة نوى', 'NAWA Platform Couriers') }}</option>
                    <option value="SelfDelivery">{{ i18n.pick('توصيل ذاتي بواسطة المحل', 'Store Self-Delivery') }}</option>
                    <option value="PickupOnly">{{ i18n.pick('استلام من المحل فقط', 'Customer Pickup Only') }}</option>
                  </select>
                </div>
              </div>

              <div>
                <label for="st-address" class="nawly-label">{{ i18n.pick('العنوان التفصيلي بالقرية', 'Street Address') }}</label>
                <input id="st-address" name="addressText" type="text" required [(ngModel)]="addressText" class="nawly-input" />
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label for="st-min" class="nawly-label">{{ i18n.pick('الحد الأدنى للطلب (ج.م)', 'Min Order (EGP)') }}</label>
                  <input id="st-min" name="minOrderAmount" type="number" min="0" step="1" [(ngModel)]="minOrderAmount" class="nawly-input ltr-num" dir="ltr" />
                </div>
                <div>
                  <label for="st-prep" class="nawly-label">{{ i18n.pick('زمن التجهيز الأساسي (د)', 'Base Prep (min)') }}</label>
                  <input id="st-prep" name="defaultPrepMinutes" type="number" min="5" max="180" [(ngModel)]="defaultPrepMinutes" class="nawly-input ltr-num" dir="ltr" />
                </div>
                <div>
                  <label for="st-busy" class="nawly-label">{{ i18n.pick('وقت إضافي للزحام (د)', 'Busy Extra (min)') }}</label>
                  <input id="st-busy" name="busyExtraMinutes" type="number" min="0" max="120" [(ngModel)]="busyExtraMinutes" class="nawly-input ltr-num" dir="ltr" />
                </div>
              </div>

              <!-- Delivery Zones Checkboxes -->
              @if (zones().length > 0) {
                <div class="pt-2 border-t border-slate-100 space-y-3">
                  <p class="nawly-label mb-0">{{ i18n.pick('نطاقات التوصيل المخدومة في نوى', 'Served Delivery Zones') }}</p>
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    @for (z of zones(); track z.id) {
                      <label class="flex items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 hover:border-light-primary/60 cursor-pointer">
                        <div class="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            [checked]="isZoneSelected(z.id)"
                            (change)="toggleZone(z.id, $event)"
                            class="w-4 h-4 rounded text-light-primary border-slate-300"
                          />
                          <span class="text-sm font-label font-bold text-slate-900">
                            {{ i18n.pick(z.nameAr, z.name) }}
                          </span>
                        </div>
                        <span class="text-xs font-code font-bold text-light-primary nawly-price">
                          {{ i18n.formatEgp(z.baseFee) }}
                        </span>
                      </label>
                    }
                  </div>
                </div>
              }

              <div class="pt-4 border-t border-slate-100 flex justify-end">
                <button type="submit" [disabled]="saving()" class="nawly-btn-primary">
                  <span class="material-symbols-outlined text-lg" aria-hidden="true">save</span>
                  <span>
                    {{ saving() ? i18n.pick('جاري الحفظ...', 'Saving Settings...') : i18n.pick('حفظ التعديلات', 'Save Store Settings') }}
                  </span>
                </button>
              </div>
            </section>

            <!-- Right Column: Media Upload & Shortcuts (4/12) -->
            <aside class="lg:col-span-4 space-y-5">
              <div class="nawly-card p-6 space-y-5">
                <h2 class="text-base font-headline font-bold text-slate-900 pb-3 border-b border-slate-100">
                  {{ i18n.pick('الشعار وصورة الغلاف', 'Logo & Cover Media') }}
                </h2>

                <!-- Logo Upload -->
                <div class="space-y-2.5">
                  <p class="text-xs font-label font-bold text-slate-700">{{ i18n.pick('شعار المتجر (Logo)', 'Store Logo') }}</p>
                  <div class="flex items-center gap-3">
                    @if (previewUrl(logoRef); as img) {
                      <img [src]="img" alt="Logo preview" class="w-16 h-16 rounded-2xl object-cover border border-slate-200" />
                    } @else {
                      <div class="w-16 h-16 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center">
                        <span class="material-symbols-outlined text-3xl" aria-hidden="true">storefront</span>
                      </div>
                    }
                    <label class="nawly-btn-outline text-xs cursor-pointer">
                      <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">upload</span>
                      <span>{{ uploadingLogo() ? i18n.pick('جاري الرفع...', 'Uploading...') : i18n.pick('تغيير الشعار', 'Upload Logo') }}</span>
                      <input type="file" accept="image/*" class="sr-only" (change)="onUploadImage($event, 'logo')" />
                    </label>
                  </div>
                </div>

                <!-- Cover Upload -->
                <div class="space-y-2.5 pt-3 border-t border-slate-100">
                  <p class="text-xs font-label font-bold text-slate-700">{{ i18n.pick('صورة الغلاف (Cover)', 'Store Cover Banner') }}</p>
                  @if (previewUrl(coverRef); as cover) {
                    <img [src]="cover" alt="Cover preview" class="w-full h-28 rounded-2xl object-cover border border-slate-200" />
                  } @else {
                    <div class="w-full h-24 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center text-xs">
                      {{ i18n.pick('لا توجد صورة غلاف مرفوعة', 'No custom cover uploaded') }}
                    </div>
                  }
                  <label class="nawly-btn-outline w-full text-xs cursor-pointer justify-center">
                    <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">add_photo_alternate</span>
                    <span>{{ uploadingCover() ? i18n.pick('جاري الرفع...', 'Uploading...') : i18n.pick('رفع صورة الغلاف', 'Upload Cover Image') }}</span>
                    <input type="file" accept="image/*" class="sr-only" (change)="onUploadImage($event, 'cover')" />
                  </label>
                </div>
              </div>

              <div class="nawly-card p-5 space-y-2.5">
                <a routerLink="/store/orders/history" class="nawly-btn-outline w-full text-xs justify-between">
                  <span>{{ i18n.pick('سجل الطلبات المكتملة والسابقة', 'Store Order History') }}</span>
                  <span class="material-symbols-outlined text-base" aria-hidden="true">history</span>
                </a>
                <a routerLink="/store/menu" class="nawly-btn-outline w-full text-xs justify-between">
                  <span>{{ i18n.pick('إدارة أقسام وأصناف المنيو', 'Manage Menu & Products') }}</span>
                  <span class="material-symbols-outlined text-base" aria-hidden="true">restaurant_menu</span>
                </a>
              </div>
            </aside>
          </form>
        }
      </div>
    </nawly-store-shell>
  `,
})
export class StoreSettingsComponent implements OnInit {
  private readonly storePortal = inject(StorePortalService);
  private readonly discovery = inject(DiscoveryService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly store = signal<StoreDetailsDto | null>(null);
  protected readonly zones = signal<DeliveryZoneDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly uploadingLogo = signal(false);
  protected readonly uploadingCover = signal(false);
  protected readonly apiError = signal<ParsedApiError | null>(null);
  protected readonly formError = signal<string | null>(null);

  protected name = '';
  protected nameAr = '';
  protected description = '';
  protected descriptionAr = '';
  protected phone = '';
  protected addressText = '';
  protected deliveryMode: DeliveryMode = 'PlatformCourier';
  protected minOrderAmount = 0;
  protected defaultPrepMinutes = 20;
  protected busyExtraMinutes = 0;
  protected isAcceptingOrders = true;
  protected logoRef: string | null = null;
  protected coverRef: string | null = null;
  protected selectedZoneIds = new Set<string>();

  ngOnInit(): void {
    this.loadAll();
  }

  protected loadAll(): void {
    this.loading.set(true);
    this.apiError.set(null);

    forkJoin({
      settings: this.storePortal.getSettings(),
      zones: this.discovery.getZones().pipe(catchError(() => of([] as DeliveryZoneDto[]))),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ settings, zones }) => {
          this.store.set(settings);
          this.zones.set(zones.filter((z) => z.isActive));
          this.hydrateForm(settings);
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  protected previewUrl(ref: string | null | undefined): string | null {
    return resolveMediaUrl(ref);
  }

  protected isZoneSelected(zoneId: string): boolean {
    return this.selectedZoneIds.has(zoneId);
  }

  protected toggleZone(zoneId: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    if (checked) {
      this.selectedZoneIds.add(zoneId);
    } else {
      this.selectedZoneIds.delete(zoneId);
    }
  }

  protected onUploadImage(event: Event, kind: 'logo' | 'cover'): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    if (kind === 'logo') this.uploadingLogo.set(true);
    else this.uploadingCover.set(true);

    this.storePortal
      .uploadMedia(file)
      .pipe(
        finalize(() => {
          this.uploadingLogo.set(false);
          this.uploadingCover.set(false);
          input.value = '';
        }),
      )
      .subscribe({
        next: (uploaded) => {
          const ref = uploaded.publicUrl || uploaded.storageKey;
          if (kind === 'logo') this.logoRef = ref;
          else this.coverRef = ref;
          this.toast.success(
            this.i18n.pick(
              'تم رفع الصورة بنجاح. اضغط "حفظ التعديلات" لتطبيقها على المتجر.',
              'Image uploaded. Click Save to apply to storefront.',
            ),
          );
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected saveSettings(): void {
    this.formError.set(null);
    const normalizedPhone = normalizeEgyptianMobile(this.phone);
    if (!normalizedPhone) {
      this.formError.set(
        this.i18n.pick(
          'يرجى إدخال رقم هاتف مصري صحيح للمتجر (010/011/012/015).',
          'Please enter a valid Egyptian mobile number for the store.',
        ),
      );
      return;
    }

    const dto: UpdateStoreSettingsDto = {
      name: this.name.trim(),
      nameAr: this.nameAr.trim(),
      description: this.description.trim() || null,
      descriptionAr: this.descriptionAr.trim() || null,
      phone: normalizedPhone,
      addressText: this.addressText.trim(),
      latitude: this.store()?.latitude ?? null,
      longitude: this.store()?.longitude ?? null,
      deliveryMode: this.deliveryMode,
      minOrderAmount: Number(this.minOrderAmount) || 0,
      defaultPrepMinutes: Math.max(5, Math.min(180, Number(this.defaultPrepMinutes) || 20)),
      busyExtraMinutes: Math.max(0, Math.min(120, Number(this.busyExtraMinutes) || 0)),
      isAcceptingOrders: this.isAcceptingOrders,
      logoRef: this.logoRef,
      coverRef: this.coverRef,
      deliveryZoneIds: [...this.selectedZoneIds],
    };

    this.saving.set(true);
    this.storePortal
      .updateSettings(dto)
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: (updated) => {
          this.store.set(updated);
          this.hydrateForm(updated);
          this.toast.success(
            this.i18n.pick(
              'تم حفظ إعدادات المتجر وتحديث صفحة العملاء مباشرة.',
              'Store settings saved and broadcast live.',
            ),
          );
        },
        error: (err: unknown) => {
          this.formError.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  private hydrateForm(st: StoreDetailsDto): void {
    this.name = st.name;
    this.nameAr = st.nameAr;
    this.description = st.description ?? '';
    this.descriptionAr = st.descriptionAr ?? '';
    this.phone = st.phone;
    this.addressText = st.addressText;
    this.deliveryMode = st.deliveryMode;
    this.minOrderAmount = st.minOrderAmount;
    this.defaultPrepMinutes = st.defaultPrepMinutes;
    this.busyExtraMinutes = st.busyExtraMinutes;
    this.isAcceptingOrders = st.isAcceptingOrders;
    this.logoRef = st.logoRef;
    this.coverRef = st.coverRef;
    this.selectedZoneIds = new Set(st.deliveryZoneIds ?? []);
  }
}
