import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { CourierProfileDto, CourierStatus } from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';
import { courierStatusMeta, formatDateTime } from '../../utils/admin-format.util';

const COURIER_STATUSES: readonly CourierStatus[] = ['Pending', 'Approved', 'Suspended', 'Rejected'];

@Component({
  selector: 'nawly-admin-couriers',
  standalone: true,
  imports: [FormsModule, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="اعتماد وإدارة المناديب والحد النقدي"
      titleEn="Courier Approvals & Fleet Directory"
      subtitleAr="مراجعة طلبات انضمام المناديب، مراقبة حالة الاتصال، والعهدة النقدية المحصلة (COD)."
      subtitleEn="Review courier onboarding applications, monitor live availability, and track COD cash on hand."
    >
      <button
        shellActions
        type="button"
        class="nawly-btn-outline"
        [disabled]="loading()"
        (click)="loadCouriers()"
      >
        <span class="material-symbols-outlined text-lg" aria-hidden="true">refresh</span>
        <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
      </button>

      <!-- Filters -->
      <section class="nawly-card p-4 sm:p-5 space-y-4">
        <form (ngSubmit)="applyFilters()" class="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div class="md:col-span-5">
            <label for="courierSearch" class="nawly-label">
              {{ i18n.pick('بحث بالاسم أو رقم الهاتف', 'Search name or phone') }}
            </label>
            <input
              id="courierSearch"
              name="courierSearch"
              type="search"
              class="nawly-input"
              [(ngModel)]="searchQuery"
              [placeholder]="i18n.pick('اسم المندوب أو 010...', 'Courier name or 010...')"
            />
          </div>

          <div class="md:col-span-3">
            <label for="courierStatus" class="nawly-label">
              {{ i18n.pick('حالة الاعتماد', 'Approval Status') }}
            </label>
            <select
              id="courierStatus"
              name="courierStatus"
              class="nawly-select"
              [(ngModel)]="statusFilter"
              (ngModelChange)="applyFilters()"
            >
              <option value="">{{ i18n.pick('كل الحالات', 'All Statuses') }}</option>
              @for (st of statuses; track st) {
                <option [value]="st">{{ i18n.pick(cBadge(st).ar, cBadge(st).en) }}</option>
              }
            </select>
          </div>

          <div class="md:col-span-2">
            <label for="onlineFilter" class="nawly-label">
              {{ i18n.pick('الاتصال', 'Availability') }}
            </label>
            <select
              id="onlineFilter"
              name="onlineFilter"
              class="nawly-select"
              [(ngModel)]="onlineFilter"
              (ngModelChange)="applyFilters()"
            >
              <option value="all">{{ i18n.pick('الكل', 'All') }}</option>
              <option value="online">{{ i18n.pick('متصل الآن', 'Online Only') }}</option>
              <option value="offline">{{ i18n.pick('غير متصل', 'Offline Only') }}</option>
            </select>
          </div>

          <div class="md:col-span-2">
            <button type="submit" class="nawly-btn-primary w-full">
              <span class="material-symbols-outlined text-lg" aria-hidden="true">search</span>
              <span>{{ i18n.pick('بحث', 'Search') }}</span>
            </button>
          </div>
        </form>
      </section>

      @if (loading()) {
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          @for (n of [1, 2, 3, 4]; track n) {
            <div class="nawly-skeleton h-44 w-full rounded-2xl"></div>
          }
        </div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-card p-6 space-y-4">
          <div class="nawly-banner-error" role="alert">
            <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
            <span>{{ err }}</span>
          </div>
          <button type="button" class="nawly-btn-primary" (click)="loadCouriers()">
            {{ i18n.dict().retry }}
          </button>
        </div>
      } @else if (couriers().length === 0) {
        <div class="nawly-card p-10 text-center space-y-2">
          <span class="material-symbols-outlined text-4xl text-slate-400" aria-hidden="true">two_wheeler</span>
          <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
            {{ i18n.pick('لا يوجد مناديب مطابقون للبحث', 'No couriers match current filters') }}
          </h3>
        </div>
      } @else {
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          @for (c of couriers(); track c.id) {
            <div class="nawly-card p-5 space-y-4">
              <div class="flex items-start justify-between gap-3">
                <div class="space-y-1">
                  <div class="flex items-center gap-2">
                    <span
                      class="w-2.5 h-2.5 rounded-full shrink-0"
                      [class.bg-emerald-500]="c.isOnline"
                      [class.bg-slate-300]="!c.isOnline"
                    ></span>
                    <h3 class="text-lg font-headline font-bold text-[#0F1D33]">{{ c.fullName }}</h3>
                  </div>
                  <p class="text-xs font-code text-slate-600 ltr-num">{{ c.phoneNumber }}</p>
                </div>

                <span
                  class="px-2.5 py-1 rounded-full text-xs font-label font-bold border shrink-0"
                  [class]="cBadge(c.status).classes"
                >
                  {{ i18n.pick(cBadge(c.status).ar, cBadge(c.status).en) }}
                </span>
              </div>

              <div class="grid grid-cols-3 gap-2 p-3 rounded-xl bg-slate-50 text-xs">
                <div>
                  <span class="text-slate-500 block">{{ i18n.pick('المركبة', 'Vehicle') }}</span>
                  <strong class="text-[#0F1D33]">{{ c.vehicleType }}</strong>
                </div>
                <div>
                  <span class="text-slate-500 block">{{ i18n.pick('العهدة النقدية', 'Cash on Hand') }}</span>
                  <strong class="nawly-price text-amber-800">{{ i18n.formatEgp(c.cashOnHand) }}</strong>
                </div>
                <div>
                  <span class="text-slate-500 block">{{ i18n.pick('التقييم', 'Rating') }}</span>
                  <strong class="ltr-num text-[#0F1D33]">★ {{ c.ratingAvg.toFixed(1) }} ({{ c.ratingCount }})</strong>
                </div>
              </div>

              @if (c.lastDeliveredAt) {
                <p class="text-[11px] text-slate-500">
                  {{ i18n.pick('آخر توصيلة:', 'Last delivery:') }}
                  <span class="ltr-num">{{ fmtDate(c.lastDeliveredAt) }}</span>
                </p>
              }

              @if (c.rejectionReason) {
                <p class="text-xs text-rose-700 bg-rose-50 px-3 py-2 rounded-xl">
                  {{ i18n.pick('سبب الرفض:', 'Rejection reason:') }} {{ c.rejectionReason }}
                </p>
              }

              <!-- Action Row -->
              <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                @if (c.status !== 'Approved') {
                  <button
                    type="button"
                    class="nawly-btn-primary !min-h-[40px] !py-1.5 !px-4 !text-xs"
                    [disabled]="processingId() === c.id"
                    (click)="approveCourier(c.id)"
                  >
                    <span class="material-symbols-outlined text-base" aria-hidden="true">verified_user</span>
                    <span>{{ i18n.pick('اعتماد المندوب', 'Approve Courier') }}</span>
                  </button>
                }

                @if (c.status !== 'Rejected') {
                  <button
                    type="button"
                    class="nawly-btn-outline !min-h-[40px] !py-1.5 !px-4 !text-xs !text-rose-700 !border-rose-200"
                    [disabled]="processingId() === c.id"
                    (click)="openRejectPanel(c.id)"
                  >
                    <span class="material-symbols-outlined text-base" aria-hidden="true">block</span>
                    <span>{{ i18n.pick('رفض الطلب', 'Reject') }}</span>
                  </button>
                }
              </div>

              <!-- Reject Form -->
              @if (rejectingCourierId() === c.id) {
                <form
                  (ngSubmit)="submitRejectCourier(c.id)"
                  class="p-3.5 rounded-xl bg-rose-50/60 border border-rose-200 space-y-2.5"
                >
                  <label [for]="'rejectReason-' + c.id" class="nawly-label !text-xs">
                    {{ i18n.pick('سبب رفض المندوب', 'Reason for rejecting courier') }}
                  </label>
                  <input
                    [id]="'rejectReason-' + c.id"
                    name="rejectReasonText"
                    type="text"
                    class="nawly-input !min-h-[42px]"
                    [(ngModel)]="rejectReasonText"
                    required
                    [placeholder]="i18n.pick('مثال: صورة البطاقة غير واضحة...', 'e.g. National ID photo blurry...')"
                  />
                  <div class="flex gap-2">
                    <button
                      type="submit"
                      class="min-h-[40px] px-4 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer disabled:opacity-55"
                      [disabled]="processingId() === c.id || !rejectReasonText.trim()"
                    >
                      {{ i18n.pick('تأكيد الرفض', 'Confirm Reject') }}
                    </button>
                    <button
                      type="button"
                      class="nawly-btn-outline !min-h-[40px] !py-1 !px-3 !text-xs"
                      (click)="rejectingCourierId.set(null)"
                    >
                      {{ i18n.dict().cancel }}
                    </button>
                  </div>
                </form>
              }
            </div>
          }
        </div>

        <!-- Pagination -->
        <div class="nawly-card px-4 py-3 flex items-center justify-between text-xs text-slate-600">
          <span>
            {{ i18n.pick('الإجمالي:', 'Total:') }} <strong class="ltr-num">{{ totalCount() }}</strong>
            — {{ i18n.pick('صفحة', 'Page') }} <strong class="ltr-num">{{ pageIndex() }}</strong> / <strong class="ltr-num">{{ totalPages() }}</strong>
          </span>
          <div class="flex gap-2">
            <button
              type="button"
              class="nawly-btn-outline !min-h-[38px] !py-1.5 !px-3 !text-xs"
              [disabled]="pageIndex() <= 1 || loading()"
              (click)="goPage(pageIndex() - 1)"
            >
              {{ i18n.dict().back }}
            </button>
            <button
              type="button"
              class="nawly-btn-outline !min-h-[38px] !py-1.5 !px-3 !text-xs"
              [disabled]="pageIndex() >= totalPages() || loading()"
              (click)="goPage(pageIndex() + 1)"
            >
              {{ i18n.dict().next }}
            </button>
          </div>
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminCouriersComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly adminApi = inject(AdminApiService);
  private readonly toast = inject(ToastService);

  protected readonly statuses = COURIER_STATUSES;
  protected readonly cBadge = courierStatusMeta;

  protected searchQuery = '';
  protected statusFilter: CourierStatus | '' = '';
  protected onlineFilter: 'all' | 'online' | 'offline' = 'all';

  protected readonly pageIndex = signal(1);
  protected readonly pageSize = 20;
  protected readonly totalCount = signal(0);
  protected readonly couriers = signal<CourierProfileDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly errorMsg = signal<string | null>(null);

  protected readonly processingId = signal<string | null>(null);
  protected readonly rejectingCourierId = signal<string | null>(null);
  protected rejectReasonText = '';

  protected readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.totalCount() / this.pageSize)),
  );

  ngOnInit(): void {
    this.loadCouriers();
  }

  protected fmtDate(iso: string | null | undefined): string {
    return formatDateTime(iso, this.i18n.locale());
  }

  protected applyFilters(): void {
    this.pageIndex.set(1);
    this.loadCouriers();
  }

  protected goPage(page: number): void {
    this.pageIndex.set(page);
    this.loadCouriers();
  }

  protected loadCouriers(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    const isOnline =
      this.onlineFilter === 'online' ? true : this.onlineFilter === 'offline' ? false : null;

    this.adminApi
      .getCouriers({
        search: this.searchQuery || null,
        status: this.statusFilter || null,
        isOnline,
        pageIndex: this.pageIndex(),
        pageSize: this.pageSize,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => {
          this.couriers.set(res.data ?? []);
          this.totalCount.set(res.totalCount ?? 0);
        },
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected approveCourier(courierId: string): void {
    this.processingId.set(courierId);
    this.adminApi
      .reviewCourier(courierId, { approved: true, rejectionReason: null })
      .pipe(finalize(() => this.processingId.set(null)))
      .subscribe({
        next: (updated) => {
          this.couriers.update((list) =>
            list.map((c) => (c.id === updated.id ? updated : c)),
          );
          this.toast.success(
            this.i18n.pick('تم اعتماد المندوب بنجاح.', 'Courier approved successfully.'),
          );
        },
        error: (err) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected openRejectPanel(courierId: string): void {
    this.rejectingCourierId.set(courierId);
    this.rejectReasonText = '';
  }

  protected submitRejectCourier(courierId: string): void {
    if (!this.rejectReasonText.trim()) return;
    this.processingId.set(courierId);
    this.adminApi
      .reviewCourier(courierId, {
        approved: false,
        rejectionReason: this.rejectReasonText.trim(),
      })
      .pipe(finalize(() => this.processingId.set(null)))
      .subscribe({
        next: (updated) => {
          this.couriers.update((list) =>
            list.map((c) => (c.id === updated.id ? updated : c)),
          );
          this.rejectingCourierId.set(null);
          this.toast.success(
            this.i18n.pick('تم رفض طلب المندوب.', 'Courier application rejected.'),
          );
        },
        error: (err) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
