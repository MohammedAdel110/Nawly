import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { OrderStatus, OrderSummaryDto } from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';
import {
  ORDER_STATUS_LIST,
  formatDateTime,
  orderStatusMeta,
  paymentStatusMeta,
} from '../../utils/admin-format.util';

@Component({
  selector: 'nawly-admin-orders',
  standalone: true,
  imports: [FormsModule, RouterLink, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="سجل جميع الطلبات"
      titleEn="Global Orders Console"
      subtitleAr="البحث في جميع طلبات المنصة، التصفية حسب الحالة، والانتقال للتفاصيل أو التدخل الإداري."
      subtitleEn="Search and filter marketplace orders across all stores and inspect or override status."
    >
      <button
        shellActions
        type="button"
        class="nawly-btn-outline"
        [disabled]="loading()"
        (click)="loadOrders()"
      >
        <span class="material-symbols-outlined text-lg" aria-hidden="true">refresh</span>
        <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
      </button>

      <!-- Filters Bar -->
      <section class="nawly-card p-4 sm:p-5 space-y-4">
        <form (ngSubmit)="applyFilters()" class="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div class="md:col-span-6">
            <label for="orderSearch" class="nawly-label">
              {{ i18n.pick('بحث برقم الطلب أو اسم المتجر أو العميل', 'Search by order #, store, or customer') }}
            </label>
            <input
              id="orderSearch"
              name="orderSearch"
              type="search"
              class="nawly-input"
              [(ngModel)]="searchQuery"
              [placeholder]="i18n.pick('مثال: NW-1001 أو اسم المحل...', 'e.g. NW-1001 or store name...')"
            />
          </div>

          <div class="md:col-span-4">
            <label for="statusFilter" class="nawly-label">
              {{ i18n.pick('حالة الطلب', 'Order Status') }}
            </label>
            <select
              id="statusFilter"
              name="statusFilter"
              class="nawly-select"
              [(ngModel)]="statusFilter"
              (ngModelChange)="applyFilters()"
            >
              <option value="">{{ i18n.pick('كل الحالات', 'All Statuses') }}</option>
              @for (st of statuses; track st) {
                <option [value]="st">
                  {{ i18n.pick(statusBadge(st).ar, statusBadge(st).en) }}
                </option>
              }
            </select>
          </div>

          <div class="md:col-span-2 flex gap-2">
            <button type="submit" class="nawly-btn-primary w-full">
              <span class="material-symbols-outlined text-lg" aria-hidden="true">search</span>
              <span>{{ i18n.pick('بحث', 'Search') }}</span>
            </button>
          </div>
        </form>
      </section>

      @if (loading()) {
        <div class="space-y-3">
          @for (n of [1, 2, 3, 4, 5]; track n) {
            <div class="nawly-skeleton h-20 w-full rounded-2xl"></div>
          }
        </div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-card p-6 space-y-4">
          <div class="nawly-banner-error" role="alert">
            <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
            <span>{{ err }}</span>
          </div>
          <button type="button" class="nawly-btn-primary" (click)="loadOrders()">
            {{ i18n.dict().retry }}
          </button>
        </div>
      } @else if (orders().length === 0) {
        <div class="nawly-card p-10 text-center space-y-2">
          <span class="material-symbols-outlined text-4xl text-slate-400" aria-hidden="true">inbox</span>
          <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
            {{ i18n.pick('لا توجد طلبات مطابقة', 'No matching orders found') }}
          </h3>
          <p class="text-sm text-slate-500">
            {{ i18n.pick('جرّب تغيير معايير البحث أو إزالة فلتر الحالة.', 'Try adjusting your search query or status filter.') }}
          </p>
        </div>
      } @else {
        <div class="nawly-card overflow-hidden">
          <div class="overflow-x-auto">
            <table class="w-full text-sm text-start border-collapse">
              <thead class="bg-slate-50 border-b border-slate-200 text-xs font-label font-bold text-slate-600">
                <tr>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('رقم الطلب', 'Order #') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('المتجر', 'Store') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الحالة', 'Status') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الدفع والاستلام', 'Payment / Type') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الإجمالي', 'Total') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('التوقيت', 'Placed At') }}</th>
                  <th class="py-3.5 px-4 text-end">{{ i18n.pick('إجراء', 'Action') }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                @for (order of orders(); track order.id) {
                  <tr class="hover:bg-slate-50/80 transition-colors">
                    <td class="py-3.5 px-4 font-code font-bold text-[#0F1D33] ltr-num">
                      <a [routerLink]="['/admin/orders', order.id]" class="hover:text-[#E84E0F] underline decoration-dotted">
                        {{ order.orderNumber }}
                      </a>
                      <div class="text-[11px] font-body font-normal text-slate-500">
                        {{ order.itemCount }} {{ i18n.pick('أصناف', 'items') }}
                      </div>
                    </td>
                    <td class="py-3.5 px-4 font-semibold text-[#0F1D33]">
                      {{ i18n.pick(order.storeNameAr, order.storeName) }}
                    </td>
                    <td class="py-3.5 px-4">
                      <span
                        class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-label font-bold border"
                        [class]="statusBadge(order.status).classes"
                      >
                        {{ i18n.pick(statusBadge(order.status).ar, statusBadge(order.status).en) }}
                      </span>
                    </td>
                    <td class="py-3.5 px-4">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-xs font-semibold">
                          {{ order.paymentMethod }}
                        </span>
                        <span
                          class="px-2 py-0.5 rounded-md text-xs font-semibold border"
                          [class]="payBadge(order.paymentStatus).classes"
                        >
                          {{ i18n.pick(payBadge(order.paymentStatus).ar, payBadge(order.paymentStatus).en) }}
                        </span>
                        <span class="text-xs text-slate-500">
                          • {{ order.fulfilmentType === 'Pickup' ? i18n.pick('استلام', 'Pickup') : i18n.pick('توصيل', 'Delivery') }}
                        </span>
                      </div>
                    </td>
                    <td class="py-3.5 px-4 font-headline font-bold text-[#0F1D33] nawly-price">
                      {{ i18n.formatEgp(order.total) }}
                    </td>
                    <td class="py-3.5 px-4 text-xs text-slate-600 ltr-num">
                      {{ fmtDate(order.placedAt) }}
                    </td>
                    <td class="py-3.5 px-4 text-end">
                      <a
                        [routerLink]="['/admin/orders', order.id]"
                        class="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#0F1D33] hover:bg-[#1A2F50] text-white text-xs font-label font-bold transition-colors"
                      >
                        <span>{{ i18n.pick('التفاصيل', 'Inspect') }}</span>
                        <span class="material-symbols-outlined text-sm" aria-hidden="true">open_in_new</span>
                      </a>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>

          <!-- Pagination -->
          <div class="px-4 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <span>
              {{ i18n.pick('إجمالي النتائج:', 'Total orders:') }}
              <strong class="ltr-num text-[#0F1D33]">{{ totalCount() }}</strong>
              — {{ i18n.pick('صفحة', 'Page') }}
              <strong class="ltr-num">{{ pageIndex() }}</strong> / <strong class="ltr-num">{{ totalPages() }}</strong>
            </span>
            <div class="flex items-center gap-2">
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
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminOrdersComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly adminApi = inject(AdminApiService);

  protected readonly statuses = ORDER_STATUS_LIST;
  protected searchQuery = '';
  protected statusFilter: OrderStatus | '' = '';

  protected readonly pageIndex = signal(1);
  protected readonly pageSize = 20;
  protected readonly totalCount = signal(0);
  protected readonly orders = signal<OrderSummaryDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly errorMsg = signal<string | null>(null);

  protected readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.totalCount() / this.pageSize)),
  );

  protected readonly statusBadge = orderStatusMeta;
  protected readonly payBadge = paymentStatusMeta;

  ngOnInit(): void {
    this.loadOrders();
  }

  protected fmtDate(iso: string | null | undefined): string {
    return formatDateTime(iso, this.i18n.locale());
  }

  protected applyFilters(): void {
    this.pageIndex.set(1);
    this.loadOrders();
  }

  protected goPage(page: number): void {
    this.pageIndex.set(page);
    this.loadOrders();
  }

  protected loadOrders(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getOrders({
        search: this.searchQuery || null,
        status: this.statusFilter || null,
        pageIndex: this.pageIndex(),
        pageSize: this.pageSize,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => {
          this.orders.set(res.data ?? []);
          this.totalCount.set(res.totalCount ?? 0);
        },
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
