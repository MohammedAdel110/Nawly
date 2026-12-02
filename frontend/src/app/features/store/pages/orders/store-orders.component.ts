import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { catchError, finalize, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  CancelReasonCode,
  OrderStatus,
  OrderSummaryDto,
  StoreDetailsDto,
} from '../../../../core/models/api.models';
import { DispatchRealtimeService } from '../../../../core/services/dispatch-realtime.service';
import { StoreOrdersRealtimeService } from '../../../../core/services/store-orders-realtime.service';
import { StorePortalService } from '../../../../core/services/store-portal.service';
import { StoreRealtimeService } from '../../../../core/services/store-realtime.service';
import { ToastService } from '../../../../core/services/toast.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyStoreShellComponent } from '../../components/store-shell/nawly-store-shell.component';

interface StatusTab {
  status: OrderStatus | null;
  ar: string;
  en: string;
}

const ALL_STATUS_TABS: readonly StatusTab[] = [
  { status: null, ar: 'الكل', en: 'All' },
  { status: 'Placed', ar: 'جديد', en: 'Placed' },
  { status: 'Accepted', ar: 'مقبول', en: 'Accepted' },
  { status: 'Preparing', ar: 'قيد التحضير', en: 'Preparing' },
  { status: 'ReadyForPickup', ar: 'جاهز للتسليم', en: 'Ready' },
  { status: 'PickedUp', ar: 'مع الكابتن', en: 'Picked Up' },
  { status: 'Delivered', ar: 'تم التوصيل', en: 'Delivered' },
  { status: 'Cancelled', ar: 'ملغى', en: 'Cancelled' },
  { status: 'Rejected', ar: 'مرفوض', en: 'Rejected' },
];

const REJECT_REASONS: readonly { code: CancelReasonCode; ar: string; en: string }[] = [
  { code: 'ItemsUnavailable', ar: 'بعض الأصناف غير متاحة حالياً', en: 'Items unavailable' },
  { code: 'StoreTooBusy', ar: 'ضغط عمل شديد بالمتجر', en: 'Store too busy' },
  { code: 'StoreRejected', ar: 'تعذر تنفيذ الطلب', en: 'Cannot fulfill order' },
  { code: 'AddressOutOfRange', ar: 'العنوان خارج نطاق التوصيل', en: 'Address out of range' },
  { code: 'Other', ar: 'سبب آخر', en: 'Other reason' },
];

@Component({
  selector: 'nawly-store-orders',
  standalone: true,
  imports: [FormsModule, RouterLink, NawlyStoreShellComponent],
  template: `
    <nawly-store-shell [store]="store()">
      <div class="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <!-- Header Banner -->
        <section class="nawly-partner-mesh rounded-3xl p-6 sm:p-7 text-white shadow-xl flex flex-col lg:flex-row lg:items-center justify-between gap-5 relative overflow-hidden">
          <div class="nawly-subtle-grid absolute inset-0 opacity-35 pointer-events-none"></div>
          <div class="relative z-10 space-y-2">
            <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-amber-300 text-xs font-label font-bold">
              <span class="material-symbols-outlined text-sm" aria-hidden="true">
                {{ isHistoryMode() ? 'history' : 'receipt_long' }}
              </span>
              <span>
                {{ isHistoryMode() ? i18n.pick('أرشيف وسجل الطلبات', 'Order Archive') : i18n.pick('طابور التشغيل المباشر', 'Live Kitchen Queue') }}
              </span>
            </div>
            <h1 class="text-2xl sm:text-3xl font-headline font-bold text-white">
              {{
                isHistoryMode()
                  ? i18n.pick('سجل طلبات المتجر', 'Store Order History')
                  : i18n.pick('طابور الطلبات المباشر', 'Live Order Queue')
              }}
            </h1>
            <p class="text-sm text-slate-300 max-w-2xl">
              {{
                isHistoryMode()
                  ? i18n.pick(
                      'استعرض جميع الطلبات المكتملة والملغاة والمرفوضة وابحث برقم الطلب.',
                      'Browse completed, cancelled, and rejected store orders and search by order number.'
                    )
                  : i18n.pick(
                      'اقبل الطلبات الجديدة مع تحديد وقت التحضير، وحرّك حالة الطلب خطوة بخطوة حتى التسليم.',
                      'Accept incoming orders with prep time estimates and advance tickets through preparation to pickup.'
                    )
              }}
            </p>
          </div>

          <div class="relative z-10 flex flex-wrap items-center gap-2.5 shrink-0">
            @if (isHistoryMode()) {
              <a
                routerLink="/store/orders"
                class="min-h-[46px] px-4 py-2.5 rounded-xl bg-light-primary hover:bg-[#C83E06] text-white text-xs sm:text-sm font-label font-bold inline-flex items-center gap-2 transition-colors shadow-md"
              >
                <span class="material-symbols-outlined text-lg" aria-hidden="true">bolt</span>
                <span>{{ i18n.pick('الطابور المباشر', 'Live Queue') }}</span>
              </a>
            } @else {
              <a
                routerLink="/store/orders/history"
                class="min-h-[46px] px-4 py-2.5 rounded-xl border border-white/20 bg-white/10 hover:bg-white/20 text-white text-xs sm:text-sm font-label font-bold inline-flex items-center gap-2 transition-colors"
              >
                <span class="material-symbols-outlined text-lg" aria-hidden="true">history</span>
                <span>{{ i18n.pick('سجل الطلبات السابقة', 'Order History') }}</span>
              </a>
            }

            <button
              type="button"
              (click)="loadOrders()"
              [disabled]="loading()"
              class="w-11 h-11 rounded-xl border border-white/20 bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors disabled:opacity-50"
              [attr.aria-label]="i18n.pick('تحديث الطلبات', 'Refresh orders')"
            >
              <span class="material-symbols-outlined text-xl" aria-hidden="true">refresh</span>
            </button>
          </div>
        </section>

        <!-- Search & Status Filter Bar -->
        <section class="nawly-card p-4 sm:p-5 space-y-4">
          <form (ngSubmit)="applySearch()" class="flex flex-col sm:flex-row gap-3">
            <div class="relative flex-1">
              <input
                type="search"
                name="searchQuery"
                [(ngModel)]="searchInput"
                [placeholder]="i18n.pick('ابحث برقم الطلب أو اسم العميل...', 'Search by order number or customer...')"
                class="nawly-input nawly-search-input pe-10"
              />
              @if (searchInput) {
                <button
                  type="button"
                  (click)="clearSearch()"
                  class="absolute inset-y-0 end-2 my-auto w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 flex items-center justify-center cursor-pointer"
                  [attr.aria-label]="i18n.pick('مسح البحث', 'Clear search')"
                >
                  <span class="material-symbols-outlined text-lg" aria-hidden="true">close</span>
                </button>
              }
            </div>
            <button type="submit" class="nawly-btn-secondary shrink-0">
              <span class="material-symbols-outlined text-lg" aria-hidden="true">search</span>
              <span>{{ i18n.pick('بحث', 'Search') }}</span>
            </button>
          </form>

          <!-- Status Filter Tabs -->
          <div
            class="flex items-center gap-2 overflow-x-auto nawly-no-scrollbar pb-1"
            role="tablist"
            [attr.aria-label]="i18n.pick('تصفية حسب حالة الطلب', 'Filter by order status')"
          >
            @for (tab of statusTabs; track tab.en) {
              <button
                type="button"
                role="tab"
                [attr.aria-selected]="selectedStatus() === tab.status"
                (click)="selectStatus(tab.status)"
                class="min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-label font-bold whitespace-nowrap border transition-all cursor-pointer"
                [class.bg-light-primary]="selectedStatus() === tab.status"
                [class.text-white]="selectedStatus() === tab.status"
                [class.border-light-primary]="selectedStatus() === tab.status"
                [class.shadow-xs]="selectedStatus() === tab.status"
                [class.bg-slate-50]="selectedStatus() !== tab.status"
                [class.text-slate-700]="selectedStatus() !== tab.status"
                [class.border-slate-200]="selectedStatus() !== tab.status"
                [class.hover:bg-slate-100]="selectedStatus() !== tab.status"
              >
                {{ i18n.pick(tab.ar, tab.en) }}
              </button>
            }
          </div>
        </section>

        <!-- Orders Content -->
        @if (loading()) {
          <div class="space-y-4">
            <div class="nawly-skeleton h-32 w-full rounded-2xl"></div>
            <div class="nawly-skeleton h-32 w-full rounded-2xl"></div>
            <div class="nawly-skeleton h-32 w-full rounded-2xl"></div>
          </div>
        } @else if (apiError(); as err) {
          <div class="nawly-card p-6 sm:p-8 max-w-xl mx-auto space-y-4">
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">error</span>
              <p>{{ err.message }}</p>
            </div>
            <button type="button" class="nawly-btn-primary" (click)="loadOrders()">
              {{ i18n.dict().retry }}
            </button>
          </div>
        } @else if (displayedOrders().length === 0) {
          <div class="nawly-card p-10 text-center space-y-3">
            <div class="w-16 h-16 mx-auto rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center">
              <span class="material-symbols-outlined text-3xl" aria-hidden="true">inbox</span>
            </div>
            <h2 class="text-base font-headline font-bold text-slate-800">
              {{ i18n.pick('لا توجد طلبات مطابقة للتصفية الحالية', 'No orders match the current filter') }}
            </h2>
            <p class="text-xs text-slate-500 max-w-md mx-auto">
              {{
                i18n.pick(
                  'جرّب اختيار حالة أخرى من التبويبات بالأعلى أو مسح كلمة البحث.',
                  'Try selecting another status tab above or clearing your search query.'
                )
              }}
            </p>
            @if (selectedStatus() !== null || appliedSearch()) {
              <div class="pt-2">
                <button type="button" class="nawly-btn-outline text-xs" (click)="resetFilters()">
                  {{ i18n.pick('إعادة ضبط التصفية', 'Reset filters') }}
                </button>
              </div>
            }
          </div>
        } @else {
          <div class="space-y-4">
            @for (ord of displayedOrders(); track ord.id) {
              <article
                class="nawly-card p-5 sm:p-6 space-y-4"
                [class.border-amber-300]="ord.status === 'Placed'"
                [class.bg-amber-50/25]="ord.status === 'Placed'"
              >
                <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <!-- Left Info -->
                  <div class="space-y-1.5 min-w-0">
                    <div class="flex flex-wrap items-center gap-2.5">
                      <a
                        [routerLink]="['/store/orders', ord.id]"
                        class="font-code font-bold text-base sm:text-lg text-slate-900 hover:text-light-primary ltr-num transition-colors"
                      >
                        #{{ ord.orderNumber }}
                      </a>
                      <span
                        class="px-3 py-0.5 rounded-full text-xs font-label font-bold"
                        [class]="orderBadgeClass(ord.status)"
                      >
                        {{ orderStatusLabel(ord.status) }}
                      </span>
                      <span class="px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-label font-semibold">
                        {{
                          ord.fulfilmentType === 'Pickup'
                            ? i18n.pick('استلام من المحل', 'Store Pickup')
                            : i18n.pick('توصيل للمنزل', 'Delivery')
                        }}
                      </span>
                      <span class="px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 text-xs font-label font-semibold">
                        {{ paymentMethodLabel(ord.paymentMethod) }}
                      </span>
                    </div>

                    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                      <span>
                        <strong class="ltr-num text-slate-900">{{ ord.itemCount }}</strong>
                        {{ ord.itemCount === 1 ? i18n.pick('صنف', 'item') : i18n.pick('أصناف', 'items') }}
                      </span>
                      <span>•</span>
                      <span class="nawly-price font-bold text-sm text-light-primary">
                        {{ i18n.formatEgp(ord.total) }}
                      </span>
                      <span>•</span>
                      <span class="tabular-nums text-slate-500">
                        {{ i18n.pick('تاريخ الطلب:', 'Placed:') }} {{ formatCairoDate(ord.placedAt) }}
                      </span>
                      @if (ord.estimatedDeliveryAt) {
                        <span>•</span>
                        <span class="tabular-nums text-slate-500">
                          {{ i18n.pick('التسليم المتوقع:', 'Est:') }} {{ formatCairoDate(ord.estimatedDeliveryAt) }}
                        </span>
                      }
                    </div>
                  </div>

                  <!-- Quick Actions -->
                  <div class="flex flex-wrap items-center gap-2.5 shrink-0">
                    @if (ord.status === 'Placed') {
                      <div class="inline-flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 h-[44px]">
                        <label [for]="'prep-' + ord.id" class="text-xs font-label font-semibold text-slate-600 whitespace-nowrap">
                          {{ i18n.pick('تحضير (د):', 'Prep (m):') }}
                        </label>
                        <input
                          [id]="'prep-' + ord.id"
                          type="number"
                          min="5"
                          max="180"
                          [ngModel]="getPrepMinutes(ord.id)"
                          (ngModelChange)="setPrepMinutes(ord.id, $event)"
                          class="w-16 h-8 px-2 rounded-lg border border-slate-200 text-center font-code font-bold text-sm text-slate-900 ltr-num focus:outline-none focus:border-light-primary"
                        />
                      </div>

                      <button
                        type="button"
                        [disabled]="actingOrderId() === ord.id"
                        (click)="acceptOrder(ord)"
                        class="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-label font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                      >
                        <span class="material-symbols-outlined text-base" aria-hidden="true">check_circle</span>
                        <span>{{ i18n.pick('قبول الطلب', 'Accept') }}</span>
                      </button>

                      <button
                        type="button"
                        [disabled]="actingOrderId() === ord.id"
                        (click)="openRejectPanel(ord.id)"
                        class="min-h-[44px] px-3.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-label font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                      >
                        <span class="material-symbols-outlined text-base" aria-hidden="true">cancel</span>
                        <span>{{ i18n.pick('رفض', 'Reject') }}</span>
                      </button>
                    } @else if (ord.status === 'Accepted') {
                      <button
                        type="button"
                        [disabled]="actingOrderId() === ord.id"
                        (click)="markPreparing(ord)"
                        class="min-h-[44px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-label font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                      >
                        <span class="material-symbols-outlined text-base" aria-hidden="true">skillet</span>
                        <span>{{ i18n.pick('بدء التحضير', 'Mark Preparing') }}</span>
                      </button>
                    } @else if (ord.status === 'Preparing') {
                      <button
                        type="button"
                        [disabled]="actingOrderId() === ord.id"
                        (click)="markReady(ord)"
                        class="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-label font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                      >
                        <span class="material-symbols-outlined text-base" aria-hidden="true">inventory_2</span>
                        <span>{{ i18n.pick('جاهز للتسليم', 'Mark Ready') }}</span>
                      </button>
                    } @else if (ord.status === 'ReadyForPickup' && ord.fulfilmentType === 'Pickup') {
                      <button
                        type="button"
                        [disabled]="actingOrderId() === ord.id"
                        (click)="completeStoreOrder(ord)"
                        class="min-h-[44px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-label font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                      >
                        <span class="material-symbols-outlined text-base" aria-hidden="true">task_alt</span>
                        <span>{{ i18n.pick('تسليم الطلب للعميل', 'Complete Pickup') }}</span>
                      </button>
                    } @else if (ord.status === 'ReadyForPickup' && ord.fulfilmentType === 'Delivery' && store()?.deliveryMode === 'SelfDelivery') {
                      <button
                        type="button"
                        [disabled]="actingOrderId() === ord.id"
                        (click)="markOutForSelfDelivery(ord)"
                        class="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-label font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                      >
                        <span class="material-symbols-outlined text-base" aria-hidden="true">local_shipping</span>
                        <span>{{ i18n.pick('خرج للتوصيل', 'Out for Delivery') }}</span>
                      </button>
                    } @else if (ord.status === 'PickedUp' && store()?.deliveryMode === 'SelfDelivery') {
                      <button
                        type="button"
                        [disabled]="actingOrderId() === ord.id"
                        (click)="completeStoreOrder(ord)"
                        class="min-h-[44px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-label font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                      >
                        <span class="material-symbols-outlined text-base" aria-hidden="true">task_alt</span>
                        <span>{{ i18n.pick('تم التوصيل', 'Complete Delivery') }}</span>
                      </button>
                    }

                    <a
                      [routerLink]="['/store/orders', ord.id]"
                      class="min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-label font-bold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <span>{{ i18n.pick('التفاصيل', 'Details') }}</span>
                      <span class="material-symbols-outlined text-base rtl:rotate-180" aria-hidden="true">arrow_forward</span>
                    </a>
                  </div>
                </div>

                <!-- Inline Reject Panel -->
                @if (rejectingOrderId() === ord.id) {
                  <div class="pt-4 border-t border-rose-200/70 bg-rose-50/50 -mx-5 sm:-mx-6 -mb-5 sm:-mb-6 p-5 sm:p-6 rounded-b-2xl space-y-3">
                    <div class="flex items-center justify-between gap-2">
                      <h3 class="text-sm font-headline font-bold text-rose-900">
                        {{ i18n.pick('تأكيد رفض الطلب #' + ord.orderNumber, 'Reject Order #' + ord.orderNumber) }}
                      </h3>
                      <button
                        type="button"
                        (click)="cancelRejectPanel()"
                        class="text-xs font-label font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        {{ i18n.dict().cancel }}
                      </button>
                    </div>

                    <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label [for]="'reject-code-' + ord.id" class="nawly-label text-xs">
                          {{ i18n.pick('سبب الرفض', 'Rejection reason') }}
                        </label>
                        <select
                          [id]="'reject-code-' + ord.id"
                          [(ngModel)]="rejectReasonCode"
                          class="nawly-select"
                        >
                          @for (r of rejectReasons; track r.code) {
                            <option [value]="r.code">{{ i18n.pick(r.ar, r.en) }}</option>
                          }
                        </select>
                      </div>

                      <div>
                        <label [for]="'reject-note-' + ord.id" class="nawly-label text-xs">
                          {{ i18n.pick('توضيح إضافي للعميل (اختياري)', 'Additional note for customer (optional)') }}
                        </label>
                        <input
                          [id]="'reject-note-' + ord.id"
                          type="text"
                          [(ngModel)]="rejectReasonText"
                          [placeholder]="i18n.pick('مثال: نفد الصنف المطلوب اليوم', 'e.g. Dish sold out for today')"
                          class="nawly-input"
                        />
                      </div>
                    </div>

                    <div class="flex flex-wrap items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        (click)="cancelRejectPanel()"
                        class="min-h-[42px] px-4 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-label font-bold cursor-pointer"
                      >
                        {{ i18n.dict().cancel }}
                      </button>
                      <button
                        type="button"
                        [disabled]="actingOrderId() === ord.id"
                        (click)="confirmRejectOrder(ord)"
                        class="min-h-[42px] px-5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-label font-bold cursor-pointer disabled:opacity-55"
                      >
                        {{ i18n.pick('تأكيد رفض الطلب', 'Confirm Reject') }}
                      </button>
                    </div>
                  </div>
                }
              </article>
            }
          </div>

          <!-- Pagination -->
          @if (totalPages() > 1) {
            <div class="nawly-card p-4 flex flex-wrap items-center justify-between gap-3">
              <span class="text-xs font-label font-semibold text-slate-600">
                {{ i18n.pick('إجمالي الطلبات:', 'Total orders:') }}
                <strong class="ltr-num text-slate-900">{{ totalCount() }}</strong>
                •
                {{ i18n.pick('صفحة', 'Page') }}
                <strong class="ltr-num">{{ pageIndex() }}</strong>
                {{ i18n.pick('من', 'of') }}
                <strong class="ltr-num">{{ totalPages() }}</strong>
              </span>

              <div class="flex items-center gap-2">
                <button
                  type="button"
                  [disabled]="pageIndex() <= 1 || loading()"
                  (click)="goToPage(pageIndex() - 1)"
                  class="nawly-btn-outline min-h-[40px] px-3.5 py-1.5 text-xs"
                >
                  {{ i18n.pick('السابق', 'Previous') }}
                </button>
                <button
                  type="button"
                  [disabled]="pageIndex() >= totalPages() || loading()"
                  (click)="goToPage(pageIndex() + 1)"
                  class="nawly-btn-outline min-h-[40px] px-3.5 py-1.5 text-xs"
                >
                  {{ i18n.pick('التالي', 'Next') }}
                </button>
              </div>
            </div>
          }
        }
      </div>
    </nawly-store-shell>
  `,
})
export class StoreOrdersComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly storePortal = inject(StorePortalService);
  private readonly storeRealtime = inject(StoreRealtimeService);
  private readonly storeOrdersRealtime = inject(StoreOrdersRealtimeService);
  private readonly dispatchRealtime = inject(DispatchRealtimeService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly statusTabs = ALL_STATUS_TABS;
  protected readonly rejectReasons = REJECT_REASONS;

  protected readonly store = signal<StoreDetailsDto | null>(null);
  protected readonly loading = signal(true);
  protected readonly apiError = signal<ParsedApiError | null>(null);
  protected readonly orders = signal<OrderSummaryDto[]>([]);
  protected readonly totalCount = signal(0);
  protected readonly pageIndex = signal(1);
  protected readonly pageSize = 15;

  protected readonly isHistoryMode = signal(false);
  protected readonly selectedStatus = signal<OrderStatus | null>(null);
  protected readonly appliedSearch = signal('');
  protected searchInput = '';

  protected readonly actingOrderId = signal<string | null>(null);
  protected readonly rejectingOrderId = signal<string | null>(null);
  protected rejectReasonCode: CancelReasonCode = 'ItemsUnavailable';
  protected rejectReasonText = '';

  private readonly prepMinutesMap = signal<Record<string, number>>({});

  protected readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.totalCount() / this.pageSize)),
  );

  protected readonly displayedOrders = computed(() => {
    const list = this.orders();
    const status = this.selectedStatus();
    if (status !== null) {
      return list;
    }
    if (this.isHistoryMode()) {
      const terminal: OrderStatus[] = ['Delivered', 'Cancelled', 'Rejected', 'Failed'];
      const filtered = list.filter((o) => terminal.includes(o.status));
      return filtered.length > 0 || list.length === 0 ? filtered : list;
    }
    return list;
  });

  ngOnInit(): void {
    const historyFromData = Boolean(this.route.snapshot.data['history']);
    const historyFromUrl = this.router.url.includes('/orders/history');
    const history = historyFromData || historyFromUrl;
    this.isHistoryMode.set(history);
    if (history) {
      this.selectedStatus.set('Delivered');
    }

    this.storePortal
      .getSettings()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError(() => of(null)),
      )
      .subscribe((st) => {
        if (st) {
          this.store.set(st);
          void this.storeOrdersRealtime.watchStore(st.id);
        }
      });

    this.loadOrders();
    void this.storeOrdersRealtime.watchStore();

    this.storeOrdersRealtime.newOrderReceived$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((incoming) => {
        const cur = this.store();
        if (cur && incoming.storeId && incoming.storeId !== cur.id) return;

        this.dispatchRealtime.playAlertChime();
        this.toast.info(
          this.i18n.pick(
            `طلب جديد وارد #${incoming.orderNumber}`,
            `New order received #${incoming.orderNumber}`,
          ),
        );

        if (!this.isHistoryMode() && this.pageIndex() === 1) {
          const stFilter = this.selectedStatus();
          if (stFilter === null || stFilter === 'Placed') {
            this.orders.update((list) =>
              list.some((o) => o.id === incoming.id) ? list : [incoming, ...list],
            );
            this.totalCount.update((c) => c + 1);
          }
          this.loadOrders();
        }
      });

    this.storeOrdersRealtime.orderStatusChanged$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((evt) => {
        const cur = this.store();
        if (cur && evt.storeId && evt.storeId !== cur.id) return;

        this.orders.update((list) =>
          list.map((o) =>
            o.id === evt.orderId
              ? { ...o, status: evt.status, estimatedDeliveryAt: evt.estimatedDeliveryAt }
              : o,
          ),
        );
      });

    this.storeRealtime.storeAvailability$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((evt) => {
        const cur = this.store();
        if (cur && evt.storeId === cur.id) {
          this.store.set({
            ...cur,
            status: evt.status,
            isAcceptingOrders: evt.isAcceptingOrders,
            isOpenNow: evt.isOpenNow,
            pausedUntil: evt.pausedUntil,
            defaultPrepMinutes: evt.defaultPrepMinutes,
          });
        }
      });
  }

  protected loadOrders(): void {
    this.loading.set(true);
    this.apiError.set(null);

    this.storePortal
      .getOrders(
        this.pageIndex(),
        this.pageSize,
        null,
        this.selectedStatus(),
        this.appliedSearch() || null,
      )
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => {
          this.orders.set(res.data ?? []);
          this.totalCount.set(res.totalCount ?? 0);
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  protected selectStatus(status: OrderStatus | null): void {
    if (this.selectedStatus() === status) return;
    this.selectedStatus.set(status);
    this.pageIndex.set(1);
    this.loadOrders();
  }

  protected applySearch(): void {
    this.appliedSearch.set(this.searchInput.trim());
    this.pageIndex.set(1);
    this.loadOrders();
  }

  protected clearSearch(): void {
    this.searchInput = '';
    if (this.appliedSearch()) {
      this.appliedSearch.set('');
      this.pageIndex.set(1);
      this.loadOrders();
    }
  }

  protected resetFilters(): void {
    this.searchInput = '';
    this.appliedSearch.set('');
    this.selectedStatus.set(null);
    this.pageIndex.set(1);
    this.loadOrders();
  }

  protected goToPage(page: number): void {
    if (page < 1 || page > this.totalPages()) return;
    this.pageIndex.set(page);
    this.loadOrders();
  }

  protected getPrepMinutes(orderId: string): number {
    return this.prepMinutesMap()[orderId] ?? this.store()?.defaultPrepMinutes ?? 20;
  }

  protected setPrepMinutes(orderId: string, val: number | string): void {
    const parsed = Number(val);
    const clamped = Number.isFinite(parsed) ? Math.max(5, Math.min(180, Math.round(parsed))) : 20;
    this.prepMinutesMap.update((m) => ({ ...m, [orderId]: clamped }));
  }

  protected acceptOrder(ord: OrderSummaryDto): void {
    const prep = this.getPrepMinutes(ord.id);
    this.actingOrderId.set(ord.id);
    this.storePortal
      .acceptOrder(ord.id, prep)
      .pipe(finalize(() => this.actingOrderId.set(null)))
      .subscribe({
        next: () => {
          this.toast.success(
            this.i18n.pick(
              `تم قبول الطلب #${ord.orderNumber} (تحضير ${prep} د).`,
              `Order #${ord.orderNumber} accepted (${prep} min prep).`,
            ),
          );
          this.loadOrders();
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected openRejectPanel(orderId: string): void {
    this.rejectReasonCode = 'ItemsUnavailable';
    this.rejectReasonText = '';
    this.rejectingOrderId.set(orderId);
  }

  protected cancelRejectPanel(): void {
    this.rejectingOrderId.set(null);
  }

  protected confirmRejectOrder(ord: OrderSummaryDto): void {
    this.actingOrderId.set(ord.id);
    this.storePortal
      .rejectOrder(ord.id, {
        reasonCode: this.rejectReasonCode,
        reasonText: this.rejectReasonText.trim() || null,
      })
      .pipe(finalize(() => this.actingOrderId.set(null)))
      .subscribe({
        next: () => {
          this.rejectingOrderId.set(null);
          this.toast.info(
            this.i18n.pick(
              `تم رفض الطلب #${ord.orderNumber}.`,
              `Order #${ord.orderNumber} rejected.`,
            ),
          );
          this.loadOrders();
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected markPreparing(ord: OrderSummaryDto): void {
    this.actingOrderId.set(ord.id);
    this.storePortal
      .markPreparing(ord.id)
      .pipe(finalize(() => this.actingOrderId.set(null)))
      .subscribe({
        next: () => {
          this.toast.success(
            this.i18n.pick(
              `الطلب #${ord.orderNumber} قيد التحضير الآن.`,
              `Order #${ord.orderNumber} marked preparing.`,
            ),
          );
          this.loadOrders();
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected markReady(ord: OrderSummaryDto): void {
    this.actingOrderId.set(ord.id);
    this.storePortal
      .markReady(ord.id)
      .pipe(finalize(() => this.actingOrderId.set(null)))
      .subscribe({
        next: () => {
          this.toast.success(
            this.i18n.pick(
              `الطلب #${ord.orderNumber} جاهز للتسليم.`,
              `Order #${ord.orderNumber} marked ready for pickup.`,
            ),
          );
          this.loadOrders();
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected markOutForSelfDelivery(ord: OrderSummaryDto): void {
    this.actingOrderId.set(ord.id);
    this.storePortal
      .markOutForSelfDelivery(ord.id)
      .pipe(finalize(() => this.actingOrderId.set(null)))
      .subscribe({
        next: () => {
          this.toast.success(
            this.i18n.pick(
              `الطلب #${ord.orderNumber} خرج للتوصيل.`,
              `Order #${ord.orderNumber} marked out for delivery.`,
            ),
          );
          this.loadOrders();
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected completeStoreOrder(ord: OrderSummaryDto): void {
    this.actingOrderId.set(ord.id);
    this.storePortal
      .completeOrder(ord.id)
      .pipe(finalize(() => this.actingOrderId.set(null)))
      .subscribe({
        next: () => {
          this.toast.success(
            this.i18n.pick(
              `تم إتمام تسليم الطلب #${ord.orderNumber} بنجاح!`,
              `Order #${ord.orderNumber} completed!`,
            ),
          );
          this.loadOrders();
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected paymentMethodLabel(method: string): string {
    switch (method) {
      case 'Card':
        return this.i18n.pick('بطاقة بنكية', 'Card');
      case 'Wallet':
        return this.i18n.pick('محفظة إلكترونية', 'Wallet');
      default:
        return this.i18n.pick('نقداً عند الاستلام', 'Cash (COD)');
    }
  }

  protected orderStatusLabel(status: OrderStatus): string {
    const map: Record<OrderStatus, [string, string]> = {
      PendingPayment: ['بانتظار الدفع', 'Pending Payment'],
      Placed: ['طلب جديد', 'Placed'],
      Accepted: ['مقبول', 'Accepted'],
      Preparing: ['قيد التحضير', 'Preparing'],
      ReadyForPickup: ['جاهز للتسليم', 'Ready for Pickup'],
      PickedUp: ['مع الكابتن', 'Picked Up'],
      Delivered: ['تم التوصيل', 'Delivered'],
      Rejected: ['مرفوض', 'Rejected'],
      Cancelled: ['ملغى', 'Cancelled'],
      Failed: ['متعثر', 'Failed'],
    };
    const entry = map[status];
    return entry ? this.i18n.pick(entry[0], entry[1]) : status;
  }

  protected orderBadgeClass(status: OrderStatus): string {
    switch (status) {
      case 'Placed':
        return 'bg-amber-100 text-amber-900 border border-amber-200';
      case 'Accepted':
      case 'Preparing':
        return 'bg-sky-100 text-sky-900 border border-sky-200';
      case 'ReadyForPickup':
      case 'Delivered':
        return 'bg-emerald-100 text-emerald-900 border border-emerald-200';
      case 'PickedUp':
        return 'bg-indigo-100 text-indigo-900 border border-indigo-200';
      case 'Rejected':
      case 'Cancelled':
      case 'Failed':
        return 'bg-rose-100 text-rose-900 border border-rose-200';
      default:
        return 'bg-slate-100 text-slate-700 border border-slate-200';
    }
  }

  protected formatCairoDate(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(this.i18n.isRtl() ? 'ar-EG' : 'en-GB', {
      timeZone: 'Africa/Cairo',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
}
