import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  OrderStatus,
  OrderSummaryDto,
  PaymentMethod,
} from '../../../../core/models/api.models';
import { CustomerApiService } from '../../../../core/services/customer-api.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';

type OrdersTab = 'active' | 'past';

const ACTIVE_STATUSES: readonly OrderStatus[] = [
  'PendingPayment',
  'Placed',
  'Accepted',
  'Preparing',
  'ReadyForPickup',
  'PickedUp',
];

const PAST_STATUSES: readonly OrderStatus[] = [
  'Delivered',
  'Cancelled',
  'Rejected',
  'Failed',
];

@Component({
  selector: 'nawly-customer-orders',
  standalone: true,
  imports: [CommonModule, RouterLink, NawlyAppShellPublicComponent],
  template: `
    <nawly-app-shell-public [brandBadge]="i18n.pick('طلباتي', 'My Orders')">
      <div class="mx-auto max-w-5xl w-full px-4 py-8 sm:px-6 lg:px-8 space-y-6">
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
            {{ i18n.pick('سجل طلباتي', 'My Orders') }}
          </span>
        </nav>

        <!-- Hero Header -->
        <header class="nawly-mesh-hero rounded-3xl p-6 sm:p-8 text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-5">
          <div class="space-y-1.5">
            <span class="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-label font-bold text-orange-200">
              <span class="material-symbols-outlined text-base" aria-hidden="true">receipt_long</span>
              <span>{{ i18n.pick('متابعة حية وسجل الفواتير', 'Live Tracking & Order History') }}</span>
            </span>
            <h1 class="text-2xl sm:text-3xl font-headline font-bold">
              {{ i18n.pick('طلباتي الحالية والسابقة', 'My Orders') }}
            </h1>
            <p class="text-sm text-slate-300 max-w-2xl">
              {{
                i18n.pick(
                  'تابع تجهيز وتوصيل طلباتك الحالية لحظة بلحظة، أو استعرض فواتيرك السابقة وقيم تجربتك.',
                  'Track your active orders in real time, retry pending payments, or rate delivered orders.'
                )
              }}
            </p>
          </div>

          <a routerLink="/stores" class="nawly-btn-primary shrink-0">
            <span class="material-symbols-outlined text-lg" aria-hidden="true">storefront</span>
            <span>{{ i18n.pick('اطلب من متاجر نوى', 'Order from Stores') }}</span>
          </a>
        </header>

        <!-- Active vs Past Tabs -->
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="inline-flex rounded-2xl border border-slate-200 bg-white p-1 shadow-2xs gap-1" role="tablist">
            <button
              type="button"
              role="tab"
              [attr.aria-selected]="activeTab() === 'active'"
              (click)="activeTab.set('active')"
              class="min-h-[44px] rounded-xl px-4 py-2 text-xs sm:text-sm font-label font-bold transition-all cursor-pointer inline-flex items-center gap-2"
              [class.bg-light-primary]="activeTab() === 'active'"
              [class.text-white]="activeTab() === 'active'"
              [class.text-slate-600]="activeTab() !== 'active'"
            >
              <span class="material-symbols-outlined text-lg" aria-hidden="true">two_wheeler</span>
              <span>{{ i18n.pick('الطلبات الجارية', 'Active Orders') }}</span>
              <span
                class="rounded-full px-2 py-0.5 text-[11px] font-code font-bold ltr-num"
                [class.bg-white/25]="activeTab() === 'active'"
                [class.text-white]="activeTab() === 'active'"
                [class.bg-light-primary-container]="activeTab() !== 'active'"
                [class.text-light-primary]="activeTab() !== 'active'"
              >
                {{ activeOrders().length }}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              [attr.aria-selected]="activeTab() === 'past'"
              (click)="activeTab.set('past')"
              class="min-h-[44px] rounded-xl px-4 py-2 text-xs sm:text-sm font-label font-bold transition-all cursor-pointer inline-flex items-center gap-2"
              [class.bg-light-primary]="activeTab() === 'past'"
              [class.text-white]="activeTab() === 'past'"
              [class.text-slate-600]="activeTab() !== 'past'"
            >
              <span class="material-symbols-outlined text-lg" aria-hidden="true">history</span>
              <span>{{ i18n.pick('الطلبات السابقة', 'Past Orders') }}</span>
              <span
                class="rounded-full px-2 py-0.5 text-[11px] font-code font-bold ltr-num"
                [class.bg-white/25]="activeTab() === 'past'"
                [class.text-white]="activeTab() === 'past'"
                [class.bg-slate-100]="activeTab() !== 'past'"
                [class.text-slate-700]="activeTab() !== 'past'"
              >
                {{ pastOrders().length }}
              </span>
            </button>
          </div>

          <button
            type="button"
            [disabled]="loading()"
            (click)="loadOrders()"
            class="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-label font-bold text-slate-700 cursor-pointer disabled:opacity-50"
          >
            <span class="material-symbols-outlined text-base" aria-hidden="true">refresh</span>
            <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
          </button>
        </div>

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

        @if (loading()) {
          <div class="space-y-4">
            <div class="nawly-skeleton h-36 w-full rounded-3xl"></div>
            <div class="nawly-skeleton h-36 w-full rounded-3xl"></div>
          </div>
        } @else if (displayedOrders().length === 0) {
          <section class="max-w-xl mx-auto nawly-card p-8 sm:p-12 text-center space-y-5">
            <div class="w-18 h-18 mx-auto rounded-full bg-light-primary-container text-light-primary flex items-center justify-center">
              <span class="material-symbols-outlined text-4xl" aria-hidden="true">
                {{ activeTab() === 'active' ? 'shopping_bag' : 'inventory_2' }}
              </span>
            </div>
            <div class="space-y-2">
              <h2 class="text-xl font-headline font-bold text-slate-900">
                {{
                  activeTab() === 'active'
                    ? i18n.pick('لا توجد طلبات جارية حالياً', 'No active orders right now')
                    : i18n.pick('لا توجد طلبات سابقة في هذه الصفحة', 'No past orders found')
                }}
              </h2>
              <p class="text-sm text-slate-600 leading-relaxed">
                {{
                  i18n.pick(
                    'استكشف محلات ومطاعم قرية نوى واطلب كل احتياجاتك لتصلك سريعاً لحد باب البيت.',
                    'Browse local Nawa shops, bakeries, and restaurants to place a new order.'
                  )
                }}
              </p>
            </div>
            <div class="flex flex-wrap items-center justify-center gap-3">
              @if (activeTab() === 'active' && pastOrders().length > 0) {
                <button type="button" (click)="activeTab.set('past')" class="nawly-btn-outline">
                  {{ i18n.pick('عرض الطلبات السابقة', 'View Past Orders') }}
                </button>
              }
              <a routerLink="/stores" class="nawly-btn-primary">
                <span class="material-symbols-outlined text-lg" aria-hidden="true">storefront</span>
                <span>{{ i18n.pick('تصفح المتاجر', 'Browse Stores') }}</span>
              </a>
            </div>
          </section>
        } @else {
          <ul class="space-y-4">
            @for (order of displayedOrders(); track order.id) {
              <li class="nawly-card p-5 sm:p-6 flex flex-col gap-4">
                <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div class="space-y-1.5 min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="font-code font-extrabold text-sm text-light-primary ltr-num">
                        #{{ order.orderNumber }}
                      </span>

                      <span
                        class="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-label font-bold"
                        [class]="statusBadgeClass(order.status)"
                      >
                        {{ statusLabel(order.status) }}
                      </span>

                      <span class="rounded-lg bg-slate-100 px-2.5 py-0.5 text-xs font-label font-semibold text-slate-700">
                        {{
                          order.fulfilmentType === 'Pickup'
                            ? i18n.pick('استلام من المحل', 'Pickup')
                            : i18n.pick('توصيل للمنزل', 'Delivery')
                        }}
                      </span>
                    </div>

                    <h2 class="text-lg sm:text-xl font-headline font-bold text-slate-900 truncate">
                      {{ i18n.pick(order.storeNameAr, order.storeName) }}
                    </h2>

                    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                      <span class="ltr-num" dir="ltr">{{ formatCairoTime(order.placedAt) }}</span>
                      <span>·</span>
                      <span>
                        <span class="font-code font-bold text-slate-700 ltr-num">{{ order.itemCount }}</span>
                        {{ i18n.pick('أصناف', 'items') }}
                      </span>
                      <span>·</span>
                      <span>{{ paymentMethodLabel(order.paymentMethod) }}</span>
                    </div>
                  </div>

                  <div class="sm:text-end shrink-0">
                    <p class="text-xs text-slate-500">{{ i18n.pick('الإجمالي', 'Total') }}</p>
                    <p class="text-xl font-headline font-extrabold text-slate-900 nawly-price">
                      {{ i18n.formatEgp(order.total) }}
                    </p>
                  </div>
                </div>

                <!-- Card Footer CTAs -->
                <div class="flex flex-wrap items-center justify-end gap-2.5 pt-3.5 border-t border-slate-100">
                  @if (order.status === 'PendingPayment') {
                    <a
                      [routerLink]="['/orders', order.id, 'payment']"
                      class="nawly-btn-primary text-xs sm:text-sm py-2 px-4 min-h-[42px]"
                    >
                      <span class="material-symbols-outlined text-base" aria-hidden="true">credit_card</span>
                      <span>{{ i18n.pick('إتمام الدفع الآن', 'Pay Now') }}</span>
                    </a>
                  }

                  @if (order.status === 'Delivered') {
                    <a
                      [routerLink]="['/orders', order.id, 'review']"
                      class="nawly-btn-outline text-xs sm:text-sm py-2 px-4 min-h-[42px]"
                    >
                      <span class="material-symbols-outlined text-base text-amber-500" aria-hidden="true">star</span>
                      <span>{{ i18n.pick('تقييم الطلب', 'Rate Order') }}</span>
                    </a>
                  }

                  <a
                    [routerLink]="['/orders', order.id]"
                    [class]="isOrderActive(order.status) && order.status !== 'PendingPayment' ? 'nawly-btn-primary text-xs sm:text-sm py-2 px-4 min-h-[42px]' : 'nawly-btn-outline text-xs sm:text-sm py-2 px-4 min-h-[42px]'"
                  >
                    <span class="material-symbols-outlined text-base" aria-hidden="true">
                      {{ isOrderActive(order.status) ? 'my_location' : 'visibility' }}
                    </span>
                    <span>
                      {{
                        isOrderActive(order.status)
                          ? i18n.pick('تتبع الطلب مباشرة', 'Track Live')
                          : i18n.pick('تفاصيل الفاتورة', 'Order Details')
                      }}
                    </span>
                  </a>
                </div>
              </li>
            }
          </ul>

          <!-- Pagination -->
          @if (totalPages() > 1) {
            <div class="flex items-center justify-between pt-4">
              <button
                type="button"
                [disabled]="pageIndex() <= 1 || loading()"
                (click)="changePage(pageIndex() - 1)"
                class="nawly-btn-outline text-xs py-2 px-4"
              >
                {{ i18n.dict().back }}
              </button>
              <span class="text-xs font-code font-bold text-slate-600 ltr-num">
                {{ pageIndex() }} / {{ totalPages() }}
              </span>
              <button
                type="button"
                [disabled]="pageIndex() >= totalPages() || loading()"
                (click)="changePage(pageIndex() + 1)"
                class="nawly-btn-outline text-xs py-2 px-4"
              >
                {{ i18n.dict().next }}
              </button>
            </div>
          }
        }
      </div>
    </nawly-app-shell-public>
  `,
})
export class CustomerOrdersComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly customerApi = inject(CustomerApiService);

  protected readonly allOrders = signal<OrderSummaryDto[]>([]);
  protected readonly activeTab = signal<OrdersTab>('active');
  protected readonly loading = signal(false);
  protected readonly pageIndex = signal(1);
  protected readonly pageSize = 25;
  protected readonly totalCount = signal(0);
  protected readonly errorBanner = signal<string | null>(null);

  protected readonly activeOrders = computed(() =>
    this.allOrders().filter((o) => ACTIVE_STATUSES.includes(o.status)),
  );

  protected readonly pastOrders = computed(() =>
    this.allOrders().filter((o) => PAST_STATUSES.includes(o.status)),
  );

  protected readonly displayedOrders = computed(() =>
    this.activeTab() === 'active' ? this.activeOrders() : this.pastOrders(),
  );

  protected totalPages(): number {
    return Math.max(1, Math.ceil(this.totalCount() / this.pageSize));
  }

  ngOnInit(): void {
    this.loadOrders(true);
  }

  protected changePage(nextPage: number): void {
    this.pageIndex.set(nextPage);
    this.loadOrders(false);
  }

  protected loadOrders(autoSwitchTabIfNoActive = false): void {
    this.loading.set(true);
    this.errorBanner.set(null);

    this.customerApi
      .getMyOrders({
        pageIndex: this.pageIndex(),
        pageSize: this.pageSize,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => {
          const rows = res.data ?? [];
          this.allOrders.set(rows);
          this.totalCount.set(res.totalCount ?? 0);

          if (
            autoSwitchTabIfNoActive &&
            rows.length > 0 &&
            !rows.some((o) => ACTIVE_STATUSES.includes(o.status))
          ) {
            this.activeTab.set('past');
          }
        },
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected isOrderActive(status: OrderStatus): boolean {
    return ACTIVE_STATUSES.includes(status);
  }

  protected statusLabel(status: OrderStatus): string {
    switch (status) {
      case 'PendingPayment':
        return this.i18n.pick('بانتظار الدفع', 'Pending Payment');
      case 'Placed':
        return this.i18n.pick('تم إرسال الطلب', 'Order Placed');
      case 'Accepted':
        return this.i18n.pick('قبل المتجر الطلب', 'Accepted');
      case 'Preparing':
        return this.i18n.pick('جاري التجهيز', 'Preparing');
      case 'ReadyForPickup':
        return this.i18n.pick('جاهز للاستلام', 'Ready');
      case 'PickedUp':
        return this.i18n.pick('في الطريق إليك', 'Out for Delivery');
      case 'Delivered':
        return this.i18n.pick('تم التوصيل', 'Delivered');
      case 'Rejected':
        return this.i18n.pick('اعتذر المتجر', 'Rejected');
      case 'Cancelled':
        return this.i18n.pick('ملغي', 'Cancelled');
      case 'Failed':
        return this.i18n.pick('تعذّر التوصيل', 'Failed');
    }
  }

  protected statusBadgeClass(status: OrderStatus): string {
    switch (status) {
      case 'PendingPayment':
        return 'bg-amber-50 border-amber-200 text-amber-800';
      case 'Placed':
      case 'Accepted':
        return 'bg-sky-50 border-sky-200 text-sky-800';
      case 'Preparing':
      case 'ReadyForPickup':
        return 'bg-orange-50 border-orange-200 text-light-primary';
      case 'PickedUp':
        return 'bg-indigo-50 border-indigo-200 text-indigo-800';
      case 'Delivered':
        return 'bg-emerald-50 border-emerald-200 text-emerald-800';
      case 'Rejected':
      case 'Cancelled':
      case 'Failed':
        return 'bg-rose-50 border-rose-200 text-rose-800';
    }
  }

  protected paymentMethodLabel(method: PaymentMethod): string {
    switch (method) {
      case 'Cash':
        return this.i18n.pick('كاش عند الاستلام', 'Cash on Delivery');
      case 'Card':
        return this.i18n.pick('بطاقة بنكية', 'Card');
      case 'Wallet':
        return this.i18n.pick('محفظة إلكترونية', 'Mobile Wallet');
    }
  }

  protected formatCairoTime(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(this.i18n.isRtl() ? 'ar-EG' : 'en-GB', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
}
