import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  StoreDetailsDto,
  StoreStatus,
  StoreSummaryDto,
} from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';
import { storeStatusMeta } from '../../utils/admin-format.util';

const STORE_STATUSES: readonly StoreStatus[] = [
  'Pending',
  'Active',
  'Suspended',
  'Rejected',
  'Closed',
];

@Component({
  selector: 'nawly-admin-stores',
  standalone: true,
  imports: [FormsModule, RouterLink, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="اعتماد وإدارة المتاجر"
      titleEn="Store Approvals & Directory"
      subtitleAr="فحص طلبات انضمام متاجر نوى، تحديد نسبة العمولة المخصصة، والاعتماد أو الرفض."
      subtitleEn="Inspect merchant applications, configure custom commission rates, and approve or reject stores."
    >
      <button
        shellActions
        type="button"
        class="nawly-btn-outline"
        [disabled]="loading()"
        (click)="loadStores()"
      >
        <span class="material-symbols-outlined text-lg" aria-hidden="true">refresh</span>
        <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
      </button>

      <!-- Status Tabs + Search -->
      <section class="nawly-card p-4 sm:p-5 space-y-4">
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="min-h-[40px] px-4 py-1.5 rounded-xl text-xs font-label font-bold border transition-colors cursor-pointer"
            [class.bg-[#0F1D33]]="statusFilter === ''"
            [class.text-white]="statusFilter === ''"
            [class.border-[#0F1D33]]="statusFilter === ''"
            [class.bg-white]="statusFilter !== ''"
            [class.text-slate-700]="statusFilter !== ''"
            [class.border-slate-200]="statusFilter !== ''"
            (click)="selectStatus('')"
          >
            {{ i18n.pick('الكل', 'All') }}
          </button>
          @for (st of statuses; track st) {
            <button
              type="button"
              class="min-h-[40px] px-4 py-1.5 rounded-xl text-xs font-label font-bold border transition-colors cursor-pointer"
              [class.bg-[#E84E0F]]="statusFilter === st"
              [class.text-white]="statusFilter === st"
              [class.border-[#E84E0F]]="statusFilter === st"
              [class.bg-white]="statusFilter !== st"
              [class.text-slate-700]="statusFilter !== st"
              [class.border-slate-200]="statusFilter !== st"
              (click)="selectStatus(st)"
            >
              {{ i18n.pick(stBadge(st).ar, stBadge(st).en) }}
            </button>
          }
        </div>

        <form (ngSubmit)="applySearch()" class="flex flex-col sm:flex-row gap-3">
          <input
            name="storeSearch"
            type="search"
            class="nawly-input flex-1"
            [(ngModel)]="searchQuery"
            [placeholder]="i18n.pick('ابحث باسم المتجر بالعربية أو الإنجليزية...', 'Search store name...')"
          />
          <button type="submit" class="nawly-btn-primary shrink-0">
            <span class="material-symbols-outlined text-lg" aria-hidden="true">search</span>
            <span>{{ i18n.pick('بحث', 'Search') }}</span>
          </button>
        </form>
      </section>

      @if (loading()) {
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          @for (n of [1, 2, 3, 4]; track n) {
            <div class="nawly-skeleton h-40 w-full rounded-2xl"></div>
          }
        </div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-card p-6 space-y-4">
          <div class="nawly-banner-error" role="alert">
            <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
            <span>{{ err }}</span>
          </div>
          <button type="button" class="nawly-btn-primary" (click)="loadStores()">
            {{ i18n.dict().retry }}
          </button>
        </div>
      } @else if (stores().length === 0) {
        <div class="nawly-card p-10 text-center space-y-2">
          <span class="material-symbols-outlined text-4xl text-slate-400" aria-hidden="true">storefront</span>
          <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
            {{ i18n.pick('لا توجد متاجر في هذا التصنيف', 'No stores match current filter') }}
          </h3>
        </div>
      } @else {
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          @for (st of stores(); track st.id) {
            <div class="nawly-card p-5 flex flex-col justify-between gap-4">
              <div class="space-y-2">
                <div class="flex items-start justify-between gap-3">
                  <div>
                    <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
                      {{ i18n.pick(st.nameAr, st.name) }}
                    </h3>
                    <p class="text-xs text-slate-500">
                      {{ i18n.pick(st.categoryNameAr, st.categoryName) }} •
                      <span class="font-code">{{ st.slug }}</span>
                    </p>
                  </div>
                  <span
                    class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-label font-bold border shrink-0"
                    [class]="stBadge(st.status).classes"
                  >
                    {{ i18n.pick(stBadge(st.status).ar, stBadge(st.status).en) }}
                  </span>
                </div>

                <div class="flex flex-wrap items-center gap-3 text-xs text-slate-600 pt-1">
                  <span>
                    {{ i18n.pick('الحد الأدنى:', 'Min Order:') }}
                    <strong class="nawly-price">{{ i18n.formatEgp(st.minOrderAmount) }}</strong>
                  </span>
                  <span>•</span>
                  <span>
                    {{ i18n.pick('التوصيل:', 'Mode:') }}
                    <strong>{{ st.deliveryMode }}</strong>
                  </span>
                  <span>•</span>
                  <span class="ltr-num">★ {{ st.ratingAvg.toFixed(1) }} ({{ st.ratingCount }})</span>
                </div>
              </div>

              <div class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                <a
                  [routerLink]="['/stores', st.slug]"
                  class="text-xs font-label font-bold text-slate-600 hover:text-[#E84E0F] inline-flex items-center gap-1"
                >
                  <span class="material-symbols-outlined text-sm" aria-hidden="true">open_in_new</span>
                  <span>{{ i18n.pick('معاينة المتجر', 'Public View') }}</span>
                </a>

                <button
                  type="button"
                  class="nawly-btn-dark !min-h-[40px] !py-1.5 !px-4 !text-xs"
                  (click)="inspectStore(st.id)"
                >
                  <span class="material-symbols-outlined text-base" aria-hidden="true">fact_check</span>
                  <span>{{ i18n.pick('فحص ومراجعة', 'Inspect & Review') }}</span>
                </button>
              </div>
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

      <!-- Store Inspection & Review Drawer / Modal -->
      @if (drawerOpen()) {
        <div
          class="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex justify-end"
          role="dialog"
          aria-modal="true"
          [attr.aria-label]="i18n.pick('مراجعة بيانات المتجر', 'Inspect Store Details')"
          (click)="closeDrawer()"
        >
          <div
            class="bg-white w-full max-w-xl h-full shadow-2xl overflow-y-auto p-6 space-y-6"
            (click)="$event.stopPropagation()"
          >
            <div class="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 class="text-xl font-headline font-bold text-[#0F1D33]">
                {{ i18n.pick('فحص واعتماد المتجر', 'Store Review & Decision') }}
              </h3>
              <button
                type="button"
                class="w-10 h-10 rounded-xl border border-slate-200 flex items-center justify-center cursor-pointer"
                (click)="closeDrawer()"
                [attr.aria-label]="i18n.dict().close"
              >
                <span class="material-symbols-outlined" aria-hidden="true">close</span>
              </button>
            </div>

            @if (loadingDetail()) {
              <div class="space-y-3">
                <div class="nawly-skeleton h-24 w-full rounded-2xl"></div>
                <div class="nawly-skeleton h-48 w-full rounded-2xl"></div>
              </div>
            } @else if (selectedStore(); as det) {
              <div class="space-y-4 text-sm">
                <div class="flex items-center justify-between gap-2">
                  <div>
                    <h4 class="text-lg font-headline font-bold text-[#0F1D33]">
                      {{ det.nameAr }} / {{ det.name }}
                    </h4>
                    <p class="text-xs text-slate-500">
                      {{ i18n.pick(det.categoryNameAr, det.categoryName) }}
                    </p>
                  </div>
                  <span
                    class="px-3 py-1 rounded-full text-xs font-label font-bold border"
                    [class]="stBadge(det.status).classes"
                  >
                    {{ i18n.pick(stBadge(det.status).ar, stBadge(det.status).en) }}
                  </span>
                </div>

                @if (det.descriptionAr || det.description) {
                  <p class="p-3 rounded-xl bg-slate-50 text-slate-700 text-xs">
                    {{ i18n.pick(det.descriptionAr, det.description) }}
                  </p>
                }

                <div class="grid grid-cols-2 gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs">
                  <div>
                    <span class="text-slate-500 block">{{ i18n.pick('هاتف المتجر', 'Store Phone') }}</span>
                    <strong class="font-code ltr-num text-[#0F1D33]">{{ det.phone }}</strong>
                  </div>
                  <div>
                    <span class="text-slate-500 block">{{ i18n.pick('نظام التوصيل', 'Delivery Mode') }}</span>
                    <strong class="text-[#0F1D33]">{{ det.deliveryMode }}</strong>
                  </div>
                  <div>
                    <span class="text-slate-500 block">{{ i18n.pick('الحد الأدنى للطلب', 'Min Order') }}</span>
                    <strong class="nawly-price text-[#0F1D33]">{{ i18n.formatEgp(det.minOrderAmount) }}</strong>
                  </div>
                  <div>
                    <span class="text-slate-500 block">{{ i18n.pick('وقت التجهيز', 'Prep Time') }}</span>
                    <strong class="ltr-num text-[#0F1D33]">{{ det.defaultPrepMinutes }} min</strong>
                  </div>
                  <div class="col-span-2">
                    <span class="text-slate-500 block">{{ i18n.pick('العنوان التفصيلي', 'Address') }}</span>
                    <strong class="text-[#0F1D33]">{{ det.addressText }}</strong>
                  </div>
                </div>

                @if (det.rejectionReason) {
                  <div class="nawly-banner-warning">
                    <span class="material-symbols-outlined shrink-0" aria-hidden="true">info</span>
                    <span>{{ i18n.pick('سبب الرفض السابق:', 'Rejection reason:') }} {{ det.rejectionReason }}</span>
                  </div>
                }

                <!-- Review Decision Form -->
                <div class="p-4 rounded-2xl border border-slate-200 space-y-4">
                  <h5 class="font-headline font-bold text-[#0F1D33]">
                    {{ i18n.pick('قرار لجنة مراجعة الشركاء', 'Onboarding Review Action') }}
                  </h5>

                  @if (reviewError(); as rErr) {
                    <div class="nawly-banner-error" role="alert">
                      <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
                      <span>{{ rErr }}</span>
                    </div>
                  }

                  <div>
                    <label for="commissionOverride" class="nawly-label">
                      {{ i18n.pick('نسبة عمولة مخصصة % (اختياري عند القبول)', 'Commission Rate Override % (Optional)') }}
                    </label>
                    <input
                      id="commissionOverride"
                      name="commissionOverride"
                      type="number"
                      step="0.5"
                      min="0"
                      max="100"
                      class="nawly-input"
                      [(ngModel)]="commissionOverrideInput"
                      [placeholder]="i18n.pick('اتركه فارغاً لاستخدام النسبة الافتراضية للنظام', 'Leave blank to use platform default')"
                    />
                  </div>

                  <div>
                    <label for="storeRejectReason" class="nawly-label">
                      {{ i18n.pick('سبب الرفض (مطلوب في حالة الرفض)', 'Rejection Reason (Required to reject)') }}
                    </label>
                    <textarea
                      id="storeRejectReason"
                      name="storeRejectReason"
                      class="nawly-textarea"
                      [(ngModel)]="rejectionReason"
                      [placeholder]="i18n.pick('يرجى كتابة سبب واضح لصاحب المتجر...', 'Explain clearly why the application is rejected...')"
                    ></textarea>
                  </div>

                  <div class="flex flex-wrap gap-3">
                    <button
                      type="button"
                      class="nawly-btn-primary flex-1"
                      [disabled]="submittingReview()"
                      (click)="submitStoreReview(det.id, true)"
                    >
                      <span class="material-symbols-outlined text-lg" aria-hidden="true">check_circle</span>
                      <span>{{ i18n.pick('اعتماد وتفعيل المتجر', 'Approve Store') }}</span>
                    </button>

                    <button
                      type="button"
                      class="min-h-[48px] px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-label font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-55"
                      [disabled]="submittingReview() || !rejectionReason.trim()"
                      (click)="submitStoreReview(det.id, false)"
                    >
                      <span class="material-symbols-outlined text-lg" aria-hidden="true">cancel</span>
                      <span>{{ i18n.pick('رفض الطلب', 'Reject') }}</span>
                    </button>
                  </div>
                </div>
              </div>
            }
          </div>
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminStoresComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly adminApi = inject(AdminApiService);
  private readonly toast = inject(ToastService);

  protected readonly statuses = STORE_STATUSES;
  protected readonly stBadge = storeStatusMeta;

  protected statusFilter: StoreStatus | '' = '';
  protected searchQuery = '';

  protected readonly pageIndex = signal(1);
  protected readonly pageSize = 20;
  protected readonly totalCount = signal(0);
  protected readonly stores = signal<StoreSummaryDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly errorMsg = signal<string | null>(null);

  protected readonly drawerOpen = signal(false);
  protected readonly loadingDetail = signal(false);
  protected readonly selectedStore = signal<StoreDetailsDto | null>(null);
  protected readonly submittingReview = signal(false);
  protected readonly reviewError = signal<string | null>(null);

  protected commissionOverrideInput: number | null = null;
  protected rejectionReason = '';

  protected readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.totalCount() / this.pageSize)),
  );

  ngOnInit(): void {
    this.loadStores();
  }

  protected selectStatus(st: StoreStatus | ''): void {
    this.statusFilter = st;
    this.pageIndex.set(1);
    this.loadStores();
  }

  protected applySearch(): void {
    this.pageIndex.set(1);
    this.loadStores();
  }

  protected goPage(page: number): void {
    this.pageIndex.set(page);
    this.loadStores();
  }

  protected loadStores(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getStores({
        search: this.searchQuery || null,
        status: this.statusFilter || null,
        pageIndex: this.pageIndex(),
        pageSize: this.pageSize,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => {
          this.stores.set(res.data ?? []);
          this.totalCount.set(res.totalCount ?? 0);
        },
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected inspectStore(storeId: string): void {
    this.drawerOpen.set(true);
    this.loadingDetail.set(true);
    this.selectedStore.set(null);
    this.reviewError.set(null);
    this.commissionOverrideInput = null;
    this.rejectionReason = '';

    this.adminApi
      .getStoreById(storeId)
      .pipe(finalize(() => this.loadingDetail.set(false)))
      .subscribe({
        next: (det) => {
          this.selectedStore.set(det);
          this.rejectionReason = det.rejectionReason ?? '';
        },
        error: (err) => {
          this.reviewError.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected closeDrawer(): void {
    this.drawerOpen.set(false);
    this.selectedStore.set(null);
  }

  protected submitStoreReview(storeId: string, approved: boolean): void {
    if (!approved && !this.rejectionReason.trim()) return;
    this.submittingReview.set(true);
    this.reviewError.set(null);

    const rate =
      approved && this.commissionOverrideInput !== null && Number.isFinite(Number(this.commissionOverrideInput))
        ? Number(this.commissionOverrideInput)
        : null;

    this.adminApi
      .reviewStore(storeId, {
        approved,
        rejectionReason: approved ? null : this.rejectionReason.trim(),
        commissionRateOverride: rate,
      })
      .pipe(finalize(() => this.submittingReview.set(false)))
      .subscribe({
        next: (updated) => {
          this.selectedStore.set(updated);
          this.toast.success(
            approved
              ? this.i18n.pick('تم اعتماد المتجر بنجاح.', 'Store approved successfully.')
              : this.i18n.pick('تم رفض طلب المتجر.', 'Store application rejected.'),
          );
          this.loadStores();
        },
        error: (err) => this.reviewError.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
