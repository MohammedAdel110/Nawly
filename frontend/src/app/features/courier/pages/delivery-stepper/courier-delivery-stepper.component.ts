import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  CourierProfileDto,
  DeliveryDto,
  DeliveryFailureReason,
} from '../../../../core/models/api.models';
import { CourierPortalService } from '../../../../core/services/courier-portal.service';
import { ToastService } from '../../../../core/services/toast.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyCourierShellComponent } from '../../components/courier-shell/nawly-courier-shell.component';

@Component({
  selector: 'nawly-courier-delivery-stepper',
  standalone: true,
  imports: [FormsModule, RouterLink, NawlyCourierShellComponent],
  template: `
    <nawly-courier-shell [profile]="profile()">
      <div class="max-w-4xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <a
          routerLink="/courier"
          class="inline-flex items-center gap-1.5 text-xs font-label font-bold text-slate-500 hover:text-light-primary"
        >
          <span class="material-symbols-outlined text-base" aria-hidden="true">
            {{ i18n.isRtl() ? 'arrow_forward' : 'arrow_back' }}
          </span>
          <span>{{ i18n.pick('العودة للوحة التوصيل', 'Back to Duty Board') }}</span>
        </a>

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
          <div class="nawly-skeleton h-80 w-full rounded-3xl"></div>
        } @else if (delivery(); as del) {
          <section class="nawly-card p-6 sm:p-8 space-y-6">
            <div class="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <span class="font-code text-xs font-bold text-light-primary">#{{ del.orderNumber }}</span>
                <h1 class="text-2xl font-headline font-bold text-slate-900 mt-1">
                  {{ i18n.pick('خطوات تنفيذ التوصيلة', 'Delivery Execution Stepper') }}
                </h1>
              </div>

              <div class="text-end">
                <span class="block text-xs text-slate-500">{{ i18n.pick('أجرة التوصيل', 'Courier Payout') }}</span>
                <strong class="text-xl font-headline font-extrabold text-emerald-700 nawly-price">
                  {{ i18n.formatEgp(del.courierPayout) }}
                </strong>
              </div>
            </div>

            <!-- Route Cards: Store Pickup & Customer Dropoff -->
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                <div class="flex items-center gap-2 text-light-primary text-xs font-label font-bold">
                  <span class="material-symbols-outlined text-base" aria-hidden="true">storefront</span>
                  <span>{{ i18n.pick('1. الاستلام من المتجر', '1. Store Pickup') }}</span>
                </div>
                <p class="font-headline font-bold text-slate-900">
                  {{ del.storeNameAr || del.storeName || i18n.pick('المتجر', 'Store') }}
                </p>
                @if (del.storeAddress) {
                  <p class="text-xs text-slate-600">{{ del.storeAddress }}</p>
                }
                <div class="flex flex-wrap items-center gap-3 pt-1">
                  @if (del.storePhone) {
                    <a
                      [href]="'tel:' + del.storePhone"
                      class="inline-flex items-center gap-1 text-xs font-code font-bold text-light-primary hover:underline ltr-num"
                      dir="ltr"
                    >
                      <span class="material-symbols-outlined text-sm" aria-hidden="true">call</span>
                      <span>{{ del.storePhone }}</span>
                    </a>
                  }
                  @if (buildMapsUrl(del.storeLatitude, del.storeLongitude, del.storeAddress); as storeMapUrl) {
                    <a
                      [href]="storeMapUrl"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex items-center gap-1 text-xs font-label font-bold text-slate-700 hover:text-light-primary underline"
                    >
                      <span class="material-symbols-outlined text-sm" aria-hidden="true">directions</span>
                      <span>{{ i18n.pick('اتجاهات الخريطة', 'Navigate') }}</span>
                    </a>
                  }
                </div>
              </div>

              <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                <div class="flex items-center gap-2 text-emerald-700 text-xs font-label font-bold">
                  <span class="material-symbols-outlined text-base" aria-hidden="true">person_pin_circle</span>
                  <span>{{ i18n.pick('2. التسليم للعميل', '2. Customer Dropoff') }}</span>
                </div>
                <p class="font-headline font-bold text-slate-900">
                  {{ del.customerName || i18n.pick('عميل نوى', 'Customer') }}
                </p>
                <p class="text-xs text-slate-600">
                  {{ del.areaName }} @if (del.deliveryAddress && del.deliveryAddress !== del.areaName) { — {{ del.deliveryAddress }} }
                </p>
                <div class="flex flex-wrap items-center gap-3 pt-1">
                  @if (del.customerPhone) {
                    <a
                      [href]="'tel:' + del.customerPhone"
                      class="inline-flex items-center gap-1 text-xs font-code font-bold text-emerald-700 hover:underline ltr-num"
                      dir="ltr"
                    >
                      <span class="material-symbols-outlined text-sm" aria-hidden="true">call</span>
                      <span>{{ del.customerPhone }}</span>
                    </a>
                  }
                  @if (buildMapsUrl(del.customerLatitude, del.customerLongitude, del.deliveryAddress); as custMapUrl) {
                    <a
                      [href]="custMapUrl"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex items-center gap-1 text-xs font-label font-bold text-slate-700 hover:text-emerald-700 underline"
                    >
                      <span class="material-symbols-outlined text-sm" aria-hidden="true">directions</span>
                      <span>{{ i18n.pick('موقع العميل على الخريطة', 'Navigate') }}</span>
                    </a>
                  }
                </div>
              </div>
            </div>

            @if (del.codAmount > 0) {
              <div class="p-4 rounded-2xl border border-amber-200 bg-amber-50 flex flex-wrap items-center justify-between gap-2 text-sm text-amber-950">
                <span class="font-label font-bold flex items-center gap-2">
                  <span class="material-symbols-outlined text-amber-700" aria-hidden="true">payments</span>
                  <span>{{ i18n.pick('المبلغ المطلوب تحصيله كاش عند التسليم:', 'Cash to Collect on Delivery (COD):') }}</span>
                </span>
                <strong class="text-lg font-headline font-extrabold nawly-price">
                  {{ i18n.formatEgp(del.codAmount) }}
                </strong>
              </div>
            }

            <!-- Stepper Actions -->
            @if (del.status === 'Assigned') {
              <button
                type="button"
                [disabled]="acting()"
                (click)="runStep('arrivedStore')"
                class="nawly-btn-primary w-full py-4 text-base"
              >
                <span class="material-symbols-outlined" aria-hidden="true">where_to_vote</span>
                <span>{{ acting() ? i18n.dict().loading : i18n.pick('تأكيد الوصول إلى المتجر', 'Confirm Arrival at Store') }}</span>
              </button>
            } @else if (del.status === 'AtStore') {
              <button
                type="button"
                [disabled]="acting()"
                (click)="runStep('pickedUp')"
                class="nawly-btn-primary w-full py-4 text-base"
              >
                <span class="material-symbols-outlined" aria-hidden="true">inventory_2</span>
                <span>{{ acting() ? i18n.dict().loading : i18n.pick('تم استلام الطلب والانطلاق للعميل', 'Picked Up — Start Trip to Customer') }}</span>
              </button>
            } @else if (del.status === 'PickedUp') {
              <button
                type="button"
                [disabled]="acting()"
                (click)="runStep('arrivedCustomer')"
                class="nawly-btn-primary w-full py-4 text-base"
              >
                <span class="material-symbols-outlined" aria-hidden="true">home_pin</span>
                <span>{{ acting() ? i18n.dict().loading : i18n.pick('وصلت إلى عنوان العميل', 'Arrived at Customer Location') }}</span>
              </button>
            } @else if (del.status === 'AtCustomer') {
              <form (ngSubmit)="confirmDelivered()" class="p-5 rounded-2xl border border-emerald-200 bg-emerald-50/60 space-y-4">
                <h2 class="text-base font-headline font-bold text-emerald-950">
                  {{ i18n.pick('تأكيد التسليم وإدخال كود العميل (4 أرقام)', 'Confirm Handover & 4-Digit PIN') }}
                </h2>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label for="pin-code" class="nawly-label">{{ i18n.pick('رمز تأكيد التسليم من العميل', 'Customer Confirmation PIN') }}</label>
                    <input
                      id="pin-code"
                      name="pinCode"
                      type="text"
                      maxlength="4"
                      inputmode="numeric"
                      required
                      [(ngModel)]="pinCode"
                      placeholder="1234"
                      class="nawly-input font-code text-center text-lg font-bold tracking-widest ltr-num"
                      dir="ltr"
                    />
                  </div>
                  @if (del.codAmount > 0) {
                    <div>
                      <label for="cod-collected" class="nawly-label">{{ i18n.pick('المبلغ النقدي المستلم (ج.م)', 'Cash Collected (EGP)') }}</label>
                      <input
                        id="cod-collected"
                        name="codCollectedAmount"
                        type="number"
                        readonly
                        [(ngModel)]="codCollectedAmount"
                        class="nawly-input ltr-num bg-slate-100"
                        dir="ltr"
                      />
                    </div>
                  }
                </div>

                <div class="flex flex-wrap items-center gap-3">
                  <label class="nawly-btn-outline text-xs cursor-pointer">
                    <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">photo_camera</span>
                    <span>
                      {{
                        uploadingProof()
                          ? i18n.pick('جاري الرفع...', 'Uploading...')
                          : proofPhotoRef
                            ? i18n.pick('تم إرفاق صورة التسليم ✓', 'Proof Photo Attached ✓')
                            : i18n.pick('إرفاق صورة تسليم (اختياري)', 'Attach Proof Photo (Optional)')
                      }}
                    </span>
                    <input type="file" accept="image/*" class="sr-only" (change)="uploadProof($event)" />
                  </label>
                </div>

                <button type="submit" [disabled]="acting()" class="nawly-btn-primary w-full bg-emerald-600 hover:bg-emerald-700">
                  <span class="material-symbols-outlined" aria-hidden="true">task_alt</span>
                  <span>{{ acting() ? i18n.dict().loading : i18n.pick('إتمام وتسليم الطلب نهائياً', 'Complete & Mark Delivered') }}</span>
                </button>
              </form>
            } @else if (del.status === 'Delivered') {
              <div class="nawly-banner-success">
                <span class="material-symbols-outlined shrink-0" aria-hidden="true">verified</span>
                <span>
                  {{ i18n.pick('تم تسليم هذا الطلب بنجاح وإضافة أجرتك إلى رصيد الأرباح.', 'Delivered cleanly and credited to your payout ledger.') }}
                </span>
              </div>
            } @else if (del.status === 'Failed') {
              <div class="nawly-banner-error">
                <span class="material-symbols-outlined shrink-0" aria-hidden="true">report</span>
                <span>
                  {{ i18n.pick('تم تسجيل تعذر تسليم هذه التوصيلة:', 'Delivery marked as failed:') }}
                  {{ del.failureNote || del.failureReasonCode }}
                </span>
              </div>
            } @else if (del.status === 'Cancelled') {
              <div class="nawly-banner-warning">
                <span class="material-symbols-outlined shrink-0" aria-hidden="true">cancel</span>
                <span>
                  {{ i18n.pick('تم إلغاء الطلب المرتبط بهذه التوصيلة.', 'The associated order was cancelled.') }}
                </span>
              </div>
            }

            <!-- Report Delivery Issue (for active non-terminal deliveries) -->
            @if (del.status !== 'Delivered' && del.status !== 'Failed' && del.status !== 'Cancelled') {
              <div class="pt-4 border-t border-slate-100">
                @if (!showFailPanel()) {
                  <button
                    type="button"
                    (click)="showFailPanel.set(true)"
                    class="text-xs font-label font-bold text-rose-700 hover:underline cursor-pointer"
                  >
                    {{ i18n.pick('الإبلاغ عن مشكلة أو تعذر التسليم', 'Report delivery failure / issue') }}
                  </button>
                } @else {
                  <form (ngSubmit)="submitFailure()" class="p-4 rounded-2xl border border-rose-200 bg-rose-50/70 space-y-3">
                    <p class="text-sm font-headline font-bold text-rose-950">
                      {{ i18n.pick('تسجيل سبب تعذر التسليم', 'Report Failed Delivery') }}
                    </p>
                    <select name="failReason" [(ngModel)]="failReason" class="nawly-select text-sm">
                      <option value="CustomerUnreachable">{{ i18n.pick('العميل لا يرد / غير متاح', 'Customer Unreachable') }}</option>
                      <option value="WrongAddress">{{ i18n.pick('العنوان غير صحيح', 'Wrong Address') }}</option>
                      <option value="CustomerRefused">{{ i18n.pick('رفض العميل الاستلام', 'Customer Refused') }}</option>
                      <option value="StoreDelay">{{ i18n.pick('تأخير كبير من المتجر', 'Store Delay') }}</option>
                      <option value="ItemDamaged">{{ i18n.pick('تلف الصنف أثناء النقل', 'Item Damaged') }}</option>
                      <option value="VehicleBreakdown">{{ i18n.pick('عطل في المركبة', 'Vehicle Breakdown') }}</option>
                      <option value="Other">{{ i18n.pick('سبب آخر', 'Other') }}</option>
                    </select>
                    <input
                      type="text"
                      name="failNote"
                      [(ngModel)]="failNote"
                      [placeholder]="i18n.pick('تفاصيل إضافية (اختياري)...', 'Additional notes (optional)...')"
                      class="nawly-input text-sm"
                    />
                    <div class="flex gap-2">
                      <button type="button" (click)="showFailPanel.set(false)" class="nawly-btn-outline text-xs">
                        {{ i18n.dict().cancel }}
                      </button>
                      <button type="submit" [disabled]="acting()" class="min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-label font-bold cursor-pointer">
                        {{ i18n.pick('تأكيد تعذر التسليم', 'Submit Failure') }}
                      </button>
                    </div>
                  </form>
                }
              </div>
            }
          </section>
        }
      </div>
    </nawly-courier-shell>
  `,
})
export class CourierDeliveryStepperComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly courierApi = inject(CourierPortalService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly profile = signal<CourierProfileDto | null>(null);
  protected readonly delivery = signal<DeliveryDto | null>(null);
  protected readonly loading = signal(true);
  protected readonly acting = signal(false);
  protected readonly uploadingProof = signal(false);
  protected readonly showFailPanel = signal(false);
  protected readonly apiError = signal<ParsedApiError | null>(null);

  protected pinCode = '';
  protected codCollectedAmount: number | null = null;
  protected proofPhotoRef: string | null = null;
  protected failReason: DeliveryFailureReason = 'CustomerUnreachable';
  protected failNote = '';

  private deliveryId = '';

  ngOnInit(): void {
    this.deliveryId = this.route.snapshot.paramMap.get('id') ?? '';
    this.loadAll();
  }

  protected loadAll(): void {
    if (!this.deliveryId) return;
    this.loading.set(true);
    this.apiError.set(null);

    forkJoin({
      profile: this.courierApi.getProfile().pipe(catchError(() => of(null))),
      delivery: this.courierApi.getDeliveryById(this.deliveryId),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ profile, delivery }) => {
          if (profile) this.profile.set(profile);
          this.delivery.set(delivery);
          this.codCollectedAmount = delivery.codAmount > 0 ? delivery.codAmount : null;
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  protected runStep(step: 'arrivedStore' | 'pickedUp' | 'arrivedCustomer'): void {
    if (!this.delivery()) return;
    this.acting.set(true);

    const req$ =
      step === 'arrivedStore'
        ? this.courierApi.markArrivedAtStore(this.deliveryId)
        : step === 'pickedUp'
          ? this.courierApi.markPickedUp(this.deliveryId)
          : this.courierApi.markArrivedAtCustomer(this.deliveryId);

    req$.pipe(finalize(() => this.acting.set(false))).subscribe({
      next: (updated) => {
        this.delivery.set(updated);
        this.toast.success(this.i18n.pick('تم تحديث حالة التوصيلة بنجاح.', 'Delivery status updated.'));
      },
      error: (err: unknown) => {
        this.toast.error(parseHttpError(err, this.i18n.locale()).message);
      },
    });
  }

  protected uploadProof(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    this.uploadingProof.set(true);
    this.courierApi
      .uploadMedia(file, 'delivery-proof')
      .pipe(
        finalize(() => {
          this.uploadingProof.set(false);
          input.value = '';
        }),
      )
      .subscribe({
        next: (res) => {
          this.proofPhotoRef = res.publicUrl || res.storageKey;
          this.toast.success(this.i18n.pick('تم إرفاق صورة التسليم.', 'Proof photo uploaded.'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected confirmDelivered(): void {
    const cleanPin = this.pinCode.trim();
    if (!/^[0-9]{4}$/.test(cleanPin)) {
      this.toast.error(
        this.i18n.pick('يرجى إدخال كود تأكيد من 4 أرقام صحيح.', 'Enter the 4-digit customer confirmation PIN.'),
      );
      return;
    }

    this.acting.set(true);
    this.courierApi
      .markDelivered(this.deliveryId, {
        code: cleanPin,
        codCollectedAmount: this.codCollectedAmount,
        proofPhotoRef: this.proofPhotoRef,
      })
      .pipe(finalize(() => this.acting.set(false)))
      .subscribe({
        next: (updated) => {
          this.delivery.set(updated);
          this.toast.success(this.i18n.pick('تم إتمام التوصيل بنجاح!', 'Delivery completed!'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected buildMapsUrl(
    lat?: number | null,
    lng?: number | null,
    address?: string | null,
  ): string | null {
    if (typeof lat === 'number' && typeof lng === 'number') {
      return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
    }
    if (address?.trim()) {
      return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address.trim() + ', Nawa, Qalyubia, Egypt')}`;
    }
    return null;
  }

  protected submitFailure(): void {
    this.acting.set(true);
    this.courierApi
      .markFailed(this.deliveryId, {
        reasonCode: this.failReason,
        note: this.failNote.trim() || null,
      })
      .pipe(finalize(() => this.acting.set(false)))
      .subscribe({
        next: (updated) => {
          this.delivery.set(updated);
          this.showFailPanel.set(false);
          this.toast.info(this.i18n.pick('تم تسجيل تعذر التسليم.', 'Delivery marked failed.'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }
}
