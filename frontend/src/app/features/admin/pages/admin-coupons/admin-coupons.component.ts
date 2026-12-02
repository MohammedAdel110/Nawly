import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  CouponDto,
  CouponFundingSource,
  CouponType,
  UpsertCouponDto,
} from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';
import {
  formatDateShort,
  fromDatetimeLocalValue,
  toDatetimeLocalValue,
} from '../../utils/admin-format.util';

@Component({
  selector: 'nawly-admin-coupons',
  standalone: true,
  imports: [FormsModule, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="الكوبونات والعروض الترويجية"
      titleEn="Coupons & Promotions"
      subtitleAr="إصدار أكواد الخصم والتوصيل المجاني وتحديد حدود الاستخدام وفترة الصلاحية."
      subtitleEn="Create and manage discount promo codes, free-delivery offers, funding sources, and usage caps."
    >
      <button shellActions type="button" class="nawly-btn-primary" (click)="openCreate()">
        <span class="material-symbols-outlined text-lg" aria-hidden="true">add</span>
        <span>{{ i18n.pick('كوبون جديد', 'New Coupon') }}</span>
      </button>

      @if (formOpen()) {
        <section class="nawly-card p-5 sm:p-6 space-y-4 border-orange-200">
          <div class="flex items-center justify-between">
            <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
              {{
                editingId()
                  ? i18n.pick('تعديل الكوبون', 'Edit Coupon')
                  : i18n.pick('إنشاء كوبون ترويجي جديد', 'Create Promo Coupon')
              }}
            </h3>
            <button type="button" class="nawly-btn-outline !min-h-[38px] !py-1.5 !px-3 !text-xs" (click)="formOpen.set(false)">
              {{ i18n.dict().cancel }}
            </button>
          </div>

          @if (formError(); as fErr) {
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
              <span>{{ fErr }}</span>
            </div>
          }

          <form (ngSubmit)="saveCoupon()" class="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div class="md:col-span-3">
              <label for="cCode" class="nawly-label">{{ i18n.pick('كود الكوبون', 'Promo Code') }}</label>
              <input
                id="cCode"
                name="code"
                type="text"
                class="nawly-input font-code uppercase"
                [(ngModel)]="code"
                required
                placeholder="NAWA25"
              />
            </div>

            <div class="md:col-span-3">
              <label for="cType" class="nawly-label">{{ i18n.pick('نوع الخصم', 'Discount Type') }}</label>
              <select id="cType" name="type" class="nawly-select" [(ngModel)]="type">
                <option value="Percent">{{ i18n.pick('نسبة مئوية %', 'Percent %') }}</option>
                <option value="Fixed">{{ i18n.pick('مبلغ ثابت (ج.م)', 'Fixed EGP') }}</option>
                <option value="FreeDelivery">{{ i18n.pick('توصيل مجاني', 'Free Delivery') }}</option>
              </select>
            </div>

            <div class="md:col-span-3">
              <label for="cValue" class="nawly-label">{{ i18n.pick('القيمة', 'Value') }}</label>
              <input id="cValue" name="value" type="number" min="0" step="0.5" class="nawly-input" [(ngModel)]="value" required />
            </div>

            <div class="md:col-span-3">
              <label for="cFunded" class="nawly-label">{{ i18n.pick('ممَوَّل بواسطة', 'Funded By') }}</label>
              <select id="cFunded" name="fundedBy" class="nawly-select" [(ngModel)]="fundedBy">
                <option value="Platform">{{ i18n.pick('منصة نوى', 'Platform') }}</option>
                <option value="Store">{{ i18n.pick('المتجر', 'Store') }}</option>
              </select>
            </div>

            <div class="md:col-span-3">
              <label for="cMaxDisc" class="nawly-label">{{ i18n.pick('أقصى خصم (اختياري)', 'Max Discount (EGP)') }}</label>
              <input id="cMaxDisc" name="maxDiscount" type="number" min="0" class="nawly-input" [(ngModel)]="maxDiscount" />
            </div>

            <div class="md:col-span-3">
              <label for="cMinOrd" class="nawly-label">{{ i18n.pick('أدنى طلب (اختياري)', 'Min Order (EGP)') }}</label>
              <input id="cMinOrd" name="minOrder" type="number" min="0" class="nawly-input" [(ngModel)]="minOrderAmount" />
            </div>

            <div class="md:col-span-3">
              <label for="cLimTot" class="nawly-label">{{ i18n.pick('الحد الإجمالي للاستخدام', 'Total Usage Limit') }}</label>
              <input id="cLimTot" name="limitTotal" type="number" min="1" class="nawly-input" [(ngModel)]="usageLimitTotal" />
            </div>

            <div class="md:col-span-3">
              <label for="cLimUsr" class="nawly-label">{{ i18n.pick('حد الاستخدام للعميل', 'Limit Per User') }}</label>
              <input id="cLimUsr" name="limitUser" type="number" min="1" class="nawly-input" [(ngModel)]="usageLimitPerUser" />
            </div>

            <div class="md:col-span-4">
              <label for="cStarts" class="nawly-label">{{ i18n.pick('يبدأ في', 'Starts At') }}</label>
              <input id="cStarts" name="startsAt" type="datetime-local" class="nawly-input ltr-num" [(ngModel)]="startsAtLocal" required />
            </div>

            <div class="md:col-span-4">
              <label for="cEnds" class="nawly-label">{{ i18n.pick('ينتهي في', 'Ends At') }}</label>
              <input id="cEnds" name="endsAt" type="datetime-local" class="nawly-input ltr-num" [(ngModel)]="endsAtLocal" required />
            </div>

            <div class="md:col-span-4 flex items-center justify-between gap-3">
              <label class="inline-flex items-center gap-2 cursor-pointer">
                <input name="isActive" type="checkbox" class="w-5 h-5 accent-[#E84E0F]" [(ngModel)]="isActive" />
                <span class="text-sm font-bold text-[#0F1D33]">{{ i18n.pick('مفعل', 'Active') }}</span>
              </label>

              <button type="submit" class="nawly-btn-primary" [disabled]="saving() || !code.trim()">
                {{ saving() ? i18n.dict().loading : i18n.pick('حفظ الكوبون', 'Save Coupon') }}
              </button>
            </div>
          </form>
        </section>
      }

      @if (loading()) {
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          @for (n of [1, 2, 3, 4]; track n) {
            <div class="nawly-skeleton h-36 w-full rounded-2xl"></div>
          }
        </div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-card p-6 space-y-4">
          <div class="nawly-banner-error" role="alert">
            <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
            <span>{{ err }}</span>
          </div>
          <button type="button" class="nawly-btn-primary" (click)="loadCoupons()">
            {{ i18n.dict().retry }}
          </button>
        </div>
      } @else if (coupons().length === 0) {
        <div class="nawly-card p-10 text-center space-y-2">
          <span class="material-symbols-outlined text-4xl text-slate-400" aria-hidden="true">confirmation_number</span>
          <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
            {{ i18n.pick('لا توجد كوبونات مضافة بعد', 'No coupons configured yet') }}
          </h3>
        </div>
      } @else {
        <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          @for (cp of coupons(); track cp.id) {
            <div class="nawly-card p-5 flex flex-col justify-between gap-3">
              <div class="space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <span class="px-3 py-1 rounded-xl bg-[#0F1D33] text-amber-300 font-code font-bold text-sm ltr-num">
                    {{ cp.code }}
                  </span>
                  <span
                    class="px-2.5 py-0.5 rounded-full text-xs font-bold border"
                    [class.bg-emerald-50]="cp.isActive"
                    [class.text-emerald-800]="cp.isActive"
                    [class.border-emerald-200]="cp.isActive"
                    [class.bg-slate-100]="!cp.isActive"
                    [class.text-slate-600]="!cp.isActive"
                  >
                    {{ cp.isActive ? i18n.pick('نشط', 'Active') : i18n.pick('متوقف', 'Paused') }}
                  </span>
                </div>

                <p class="text-lg font-headline font-bold text-[#E84E0F]">
                  @if (cp.type === 'Percent') {
                    <span class="ltr-num">{{ cp.value }}%</span> {{ i18n.pick('خصم', 'OFF') }}
                  } @else if (cp.type === 'Fixed') {
                    {{ i18n.formatEgp(cp.value) }} {{ i18n.pick('خصم', 'OFF') }}
                  } @else {
                    {{ i18n.pick('توصيل مجاني', 'Free Delivery') }}
                  }
                </p>

                <div class="text-xs text-slate-600 space-y-1">
                  @if (cp.minOrderAmount) {
                    <p>{{ i18n.pick('أدنى طلب:', 'Min order:') }} {{ i18n.formatEgp(cp.minOrderAmount) }}</p>
                  }
                  <p class="ltr-num text-slate-500">
                    {{ fmtDate(cp.startsAt) }} → {{ fmtDate(cp.endsAt) }}
                  </p>
                </div>
              </div>

              <div class="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                <span class="text-slate-500">{{ cp.fundedBy }}</span>
                <button
                  type="button"
                  class="nawly-btn-outline !min-h-[36px] !py-1 !px-3 !text-xs"
                  (click)="openEdit(cp)"
                >
                  {{ i18n.pick('تعديل', 'Edit') }}
                </button>
              </div>
            </div>
          }
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminCouponsComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly adminApi = inject(AdminApiService);
  private readonly toast = inject(ToastService);

  protected readonly coupons = signal<CouponDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly errorMsg = signal<string | null>(null);

  protected readonly formOpen = signal(false);
  protected readonly editingId = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly formError = signal<string | null>(null);

  protected code = '';
  protected type: CouponType = 'Percent';
  protected value = 10;
  protected maxDiscount: number | null = null;
  protected minOrderAmount: number | null = null;
  protected usageLimitTotal: number | null = null;
  protected usageLimitPerUser: number | null = 1;
  protected fundedBy: CouponFundingSource = 'Platform';
  protected startsAtLocal = '';
  protected endsAtLocal = '';
  protected isActive = true;

  ngOnInit(): void {
    this.loadCoupons();
  }

  protected fmtDate(iso: string | null | undefined): string {
    return formatDateShort(iso, this.i18n.locale());
  }

  protected loadCoupons(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getCoupons(1, 50)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => this.coupons.set(res.data ?? []),
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected openCreate(): void {
    this.editingId.set(null);
    this.code = '';
    this.type = 'Percent';
    this.value = 15;
    this.maxDiscount = 50;
    this.minOrderAmount = 100;
    this.usageLimitTotal = 200;
    this.usageLimitPerUser = 1;
    this.fundedBy = 'Platform';
    const now = new Date();
    const nextMonth = new Date(now.getTime() + 30 * 86400_000);
    this.startsAtLocal = toDatetimeLocalValue(now.toISOString());
    this.endsAtLocal = toDatetimeLocalValue(nextMonth.toISOString());
    this.isActive = true;
    this.formError.set(null);
    this.formOpen.set(true);
  }

  protected openEdit(cp: CouponDto): void {
    this.editingId.set(cp.id);
    this.code = cp.code;
    this.type = cp.type;
    this.value = cp.value;
    this.maxDiscount = cp.maxDiscount;
    this.minOrderAmount = cp.minOrderAmount;
    this.usageLimitTotal = cp.usageLimitTotal;
    this.usageLimitPerUser = cp.usageLimitPerUser;
    this.fundedBy = cp.fundedBy;
    this.startsAtLocal = toDatetimeLocalValue(cp.startsAt);
    this.endsAtLocal = toDatetimeLocalValue(cp.endsAt);
    this.isActive = cp.isActive;
    this.formError.set(null);
    this.formOpen.set(true);
  }

  protected saveCoupon(): void {
    if (!this.code.trim()) return;
    this.saving.set(true);
    this.formError.set(null);

    const dto: UpsertCouponDto = {
      code: this.code.trim().toUpperCase(),
      type: this.type,
      value: this.type === 'FreeDelivery' ? 0 : Number(this.value) || 0,
      maxDiscount: this.maxDiscount != null && Number(this.maxDiscount) > 0 ? Number(this.maxDiscount) : null,
      minOrderAmount: this.minOrderAmount != null && Number(this.minOrderAmount) > 0 ? Number(this.minOrderAmount) : null,
      startsAt: fromDatetimeLocalValue(this.startsAtLocal),
      endsAt: fromDatetimeLocalValue(this.endsAtLocal),
      usageLimitTotal: this.usageLimitTotal != null && Number(this.usageLimitTotal) > 0 ? Number(this.usageLimitTotal) : null,
      usageLimitPerUser: this.usageLimitPerUser != null && Number(this.usageLimitPerUser) > 0 ? Number(this.usageLimitPerUser) : null,
      storeId: null,
      fundedBy: this.fundedBy,
      isActive: this.isActive,
    };

    const id = this.editingId();
    const req$ = id ? this.adminApi.updateCoupon(id, dto) : this.adminApi.createCoupon(dto);

    req$.pipe(finalize(() => this.saving.set(false))).subscribe({
      next: () => {
        this.formOpen.set(false);
        this.toast.success(this.i18n.pick('تم حفظ الكوبون بنجاح.', 'Coupon saved successfully.'));
        this.loadCoupons();
      },
      error: (err) => this.formError.set(parseHttpError(err, this.i18n.locale()).message),
    });
  }
}
