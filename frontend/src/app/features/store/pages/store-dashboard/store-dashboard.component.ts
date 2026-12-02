import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  DeliveryMode,
  MenuCategoryWithProductsDto,
  OrderStatus,
  OrderSummaryDto,
  ProductDto,
  StoreDashboardDto,
  StoreDetailsDto,
  StoreStatus,
} from '../../../../core/models/api.models';
import { resolveMediaUrl } from '../../../../core/services/discovery.service';
import { StoreOrdersRealtimeService } from '../../../../core/services/store-orders-realtime.service';
import { StorePortalService } from '../../../../core/services/store-portal.service';
import { StoreRealtimeService } from '../../../../core/services/store-realtime.service';
import { ToastService } from '../../../../core/services/toast.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyStoreShellComponent } from '../../components/store-shell/nawly-store-shell.component';

@Component({
  selector: 'nawly-store-dashboard',
  standalone: true,
  imports: [RouterLink, NawlyStoreShellComponent],
  template: `
    <nawly-store-shell [store]="settings()">
      <div class="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        @if (loading()) {
          <div class="nawly-skeleton h-32 w-full rounded-3xl"></div>
          <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div class="nawly-skeleton h-28 w-full rounded-2xl"></div>
            <div class="nawly-skeleton h-28 w-full rounded-2xl"></div>
            <div class="nawly-skeleton h-28 w-full rounded-2xl"></div>
            <div class="nawly-skeleton h-28 w-full rounded-2xl"></div>
          </div>
          <div class="nawly-skeleton h-80 w-full rounded-2xl"></div>
        } @else if (apiError(); as err) {
          <div class="nawly-card p-6 sm:p-8 max-w-xl mx-auto space-y-4">
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">error</span>
              <div>
                <p>{{ err.message }}</p>
              </div>
            </div>
            <div class="flex flex-wrap gap-3">
              <button type="button" class="nawly-btn-primary" (click)="loadAll()">
                {{ i18n.dict().retry }}
              </button>
              <a routerLink="/store/status" class="nawly-btn-outline">
                {{ i18n.pick('عرض حالة الحساب', 'Check Store Status') }}
              </a>
            </div>
          </div>
        } @else if (settings(); as st) {
          <!-- Operations Command Banner & Quick Pause/Resume Controls (S-02) -->
          <section class="nawly-partner-mesh rounded-3xl p-6 sm:p-8 text-white shadow-xl flex flex-col lg:flex-row lg:items-center justify-between gap-6 relative overflow-hidden">
            <div class="nawly-subtle-grid absolute inset-0 opacity-35 pointer-events-none"></div>
            <div class="relative z-10 space-y-2.5 min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span
                  class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-label font-bold border"
                  [class.bg-emerald-500/20]="!isPaused() && st.isAcceptingOrders && st.isOpenNow"
                  [class.text-emerald-200]="!isPaused() && st.isAcceptingOrders && st.isOpenNow"
                  [class.border-emerald-400/35]="!isPaused() && st.isAcceptingOrders && st.isOpenNow"
                  [class.bg-amber-400/20]="isPaused() || !st.isAcceptingOrders || !st.isOpenNow"
                  [class.text-amber-200]="isPaused() || !st.isAcceptingOrders || !st.isOpenNow"
                  [class.border-amber-300/35]="isPaused() || !st.isAcceptingOrders || !st.isOpenNow"
                >
                  <span
                    class="w-2 h-2 rounded-full"
                    [class.bg-emerald-400]="!isPaused() && st.isAcceptingOrders && st.isOpenNow"
                    [class.bg-amber-400]="isPaused() || !st.isAcceptingOrders || !st.isOpenNow"
                  ></span>
                  <span>{{ operationalStatusText() }}</span>
                </span>

                <span class="px-3 py-1 rounded-full bg-white/10 border border-white/15 text-slate-200 text-xs font-label font-semibold">
                  {{ i18n.pick(st.categoryNameAr, st.categoryName) }}
                </span>

                <span class="px-3 py-1 rounded-full bg-orange-500/20 border border-orange-400/30 text-orange-200 text-xs font-label font-bold">
                  {{ i18n.pick('التجهيز:', 'Prep:') }}
                  <span class="ltr-num">{{ st.defaultPrepMinutes }}</span>
                  {{ i18n.pick('دقيقة', 'min') }}
                </span>
              </div>

              <h1 class="text-2xl sm:text-3xl font-headline font-bold text-white leading-tight">
                {{ i18n.pick(st.nameAr, st.name) }}
              </h1>
              <p class="text-sm text-slate-300">
                {{
                  i18n.pick(
                    'متابعة فورية لطلبات أهالي نوى، حالة استقبال المتجر، وتوفر أصناف المنيو.',
                    'Live overview of Nawa village orders, store availability, and menu items.'
                  )
                }}
              </p>
            </div>

            <!-- Pause / Resume Action Group -->
            <div class="relative z-10 flex flex-wrap items-center gap-2.5 shrink-0">
              @if (isPaused()) {
                <button
                  type="button"
                  [disabled]="togglingPause()"
                  (click)="resumeStore()"
                  class="min-h-[48px] px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-label font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-55 transition-colors shadow-md"
                >
                  <span class="material-symbols-outlined text-lg" aria-hidden="true">play_arrow</span>
                  <span>{{ i18n.pick('استئناف استقبال الطلبات', 'Resume Orders') }}</span>
                </button>
              } @else {
                <button
                  type="button"
                  [disabled]="togglingPause()"
                  (click)="pauseStore(30, false)"
                  class="min-h-[48px] px-4 py-2.5 rounded-xl border border-amber-300/40 bg-amber-400/15 hover:bg-amber-400/25 text-amber-200 text-xs sm:text-sm font-label font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                >
                  <span class="material-symbols-outlined text-lg text-amber-300" aria-hidden="true">pause_circle</span>
                  <span>{{ i18n.pick('إيقاف مؤقت 30 دقيقة', 'Pause 30 min') }}</span>
                </button>

                <button
                  type="button"
                  [disabled]="togglingPause()"
                  (click)="pauseStore(null, true)"
                  class="min-h-[48px] px-4 py-2.5 rounded-xl border border-rose-400/35 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 text-xs sm:text-sm font-label font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                >
                  <span class="material-symbols-outlined text-lg" aria-hidden="true">bedtime</span>
                  <span>{{ i18n.pick('إغلاق حتى الغد', 'Pause until tomorrow') }}</span>
                </button>
              }

              <button
                type="button"
                (click)="loadAll()"
                class="w-12 h-12 rounded-xl border border-white/20 bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
                [attr.aria-label]="i18n.pick('تحديث بيانات اللوحة', 'Refresh dashboard')"
              >
                <span class="material-symbols-outlined text-xl" aria-hidden="true">refresh</span>
              </button>
            </div>
          </section>

          <!-- 4 KPI Metric Cards (S-02) -->
          @if (dashboard(); as dash) {
            <section class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4" aria-label="Store metrics">
              <div class="nawly-card p-5 space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-label font-bold text-slate-500">
                    {{ i18n.pick('طلبات اليوم', "Today's Orders") }}
                  </span>
                  <span class="w-9 h-9 rounded-xl bg-light-primary-container text-light-primary flex items-center justify-center">
                    <span class="material-symbols-outlined text-xl" aria-hidden="true">shopping_bag</span>
                  </span>
                </div>
                <p class="text-3xl font-headline font-bold text-slate-900 ltr-num">
                  {{ dash.todayOrdersCount }}
                </p>
                <p class="text-xs text-slate-500">
                  {{ i18n.pick('إجمالي الطلبات المستلمة اليوم', 'Total orders placed today') }}
                </p>
              </div>

              <div class="nawly-card p-5 space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-label font-bold text-slate-500">
                    {{ i18n.pick('مبيعات اليوم', "Today's Revenue") }}
                  </span>
                  <span class="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                    <span class="material-symbols-outlined text-xl" aria-hidden="true">payments</span>
                  </span>
                </div>
                <p class="text-3xl font-headline font-bold text-emerald-800 nawly-price">
                  {{ i18n.formatEgp(dash.todayRevenue) }}
                </p>
                <p class="text-xs text-slate-500">
                  {{ i18n.pick('بعد استبعاد الملغى والمرفوض', 'Excluding cancelled & rejected') }}
                </p>
              </div>

              <div
                class="nawly-card p-5 space-y-2"
                [class.border-amber-300]="dash.pendingOrdersCount > 0"
                [class.bg-amber-50/40]="dash.pendingOrdersCount > 0"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-label font-bold text-slate-500">
                    {{ i18n.pick('بانتظار القبول', 'Pending Approval') }}
                  </span>
                  <span class="w-9 h-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center">
                    <span class="material-symbols-outlined text-xl" aria-hidden="true">notifications_active</span>
                  </span>
                </div>
                <p class="text-3xl font-headline font-bold text-amber-900 ltr-num">
                  {{ dash.pendingOrdersCount }}
                </p>
                <p class="text-xs text-slate-600">
                  {{
                    dash.pendingOrdersCount > 0
                      ? i18n.pick('يرجى مراجعة الطلبات الجديدة فوراً', 'Action required on incoming orders')
                      : i18n.pick('لا توجد طلبات معلقة الآن', 'All caught up')
                  }}
                </p>
              </div>

              <div class="nawly-card p-5 space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-label font-bold text-slate-500">
                    {{ i18n.pick('طلبات قيد التشغيل', 'Active Orders') }}
                  </span>
                  <span class="w-9 h-9 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center">
                    <span class="material-symbols-outlined text-xl" aria-hidden="true">skillet</span>
                  </span>
                </div>
                <p class="text-3xl font-headline font-bold text-slate-900 ltr-num">
                  {{ dash.activeOrdersCount }}
                </p>
                <p class="text-xs text-slate-500">
                  {{ i18n.pick('متوسط زمن التحضير:', 'Prep time:') }}
                  <span class="ltr-num font-bold">{{ dash.defaultPrepMinutes }}</span>
                  {{ i18n.pick('د', 'm') }}
                </p>
              </div>
            </section>
          }

          <!-- Main Two-Column Operations Grid -->
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <!-- Incoming Orders & Live Menu Availability (8/12) -->
            <div class="lg:col-span-8 space-y-6">
              <!-- Orders Section -->
              <section class="nawly-card p-5 sm:p-6 space-y-4">
                <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div class="flex items-center gap-2">
                    <span class="material-symbols-outlined text-2xl text-light-primary" aria-hidden="true">receipt_long</span>
                    <h2 class="text-lg font-headline font-bold text-slate-900">
                      {{ i18n.pick('الطلبات الواردة والنشطة', 'Incoming & Active Orders') }}
                    </h2>
                  </div>

                  <span class="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-xs font-code font-bold ltr-num">
                    {{ totalOrdersCount() }}
                  </span>
                </div>

                @if (orders().length === 0) {
                  <div class="py-10 text-center space-y-3">
                    <div class="w-14 h-14 mx-auto rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center">
                      <span class="material-symbols-outlined text-3xl" aria-hidden="true">inbox</span>
                    </div>
                    <p class="text-sm font-label font-bold text-slate-700">
                      {{ i18n.pick('لا توجد طلبات مسجلة لهذا المتجر حتى الآن.', 'No orders recorded for this store yet.') }}
                    </p>
                    <p class="text-xs text-slate-500 max-w-md mx-auto">
                      {{
                        i18n.pick(
                          'عند قيام أي عميل في قرية نوى بالطلب من متجرك، سيظهر هنا فوراً مع أزرار القبول والتحضير.',
                          'When customers in Nawa order from your store, incoming tickets appear here for acceptance and kitchen prep.'
                        )
                      }}
                    </p>
                    <div class="pt-1">
                      <a [routerLink]="['/stores', st.slug]" class="nawly-btn-outline text-xs">
                        <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">storefront</span>
                        <span>{{ i18n.pick('معاينة صفحة المتجر والمنيو للعملاء', 'Preview public storefront & menu') }}</span>
                      </a>
                    </div>
                  </div>
                } @else {
                  <div class="divide-y divide-slate-100">
                    @for (ord of orders(); track ord.id) {
                      <div class="py-4 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div class="space-y-1 min-w-0">
                          <div class="flex flex-wrap items-center gap-2">
                            <span class="font-code font-bold text-sm text-slate-900 ltr-num">
                              #{{ ord.orderNumber }}
                            </span>
                            <span
                              class="px-2.5 py-0.5 rounded-full text-[11px] font-label font-bold"
                              [class]="orderBadgeClass(ord.status)"
                            >
                              {{ orderStatusLabel(ord.status) }}
                            </span>
                            <span class="text-xs text-slate-400 tabular-nums">
                              {{ formatCairoDate(ord.placedAt) }}
                            </span>
                          </div>

                          <p class="text-xs text-slate-600">
                            <span class="ltr-num font-bold text-slate-800">{{ ord.itemCount }}</span>
                            {{ ord.itemCount === 1 ? i18n.pick('صنف', 'item') : i18n.pick('أصناف', 'items') }}
                            •
                            <span class="nawly-price font-bold text-light-primary">{{ i18n.formatEgp(ord.total) }}</span>
                            •
                            <span>{{ ord.fulfilmentType === 'Pickup' ? i18n.pick('استلام من المحل', 'Pickup') : i18n.pick('توصيل', 'Delivery') }}</span>
                          </p>
                        </div>

                        <div class="flex flex-wrap items-center gap-2 shrink-0">
                          @if (ord.status === 'Placed') {
                            <button
                              type="button"
                              [disabled]="actingOrderId() === ord.id"
                              (click)="acceptOrder(ord)"
                              class="min-h-[42px] px-4 rounded-xl bg-light-primary hover:bg-[#C83E06] text-white text-xs font-label font-bold cursor-pointer disabled:opacity-55"
                            >
                              {{ i18n.pick('قبول الطلب', 'Accept Order') }}
                            </button>
                          } @else if (ord.status === 'Accepted') {
                            <button
                              type="button"
                              [disabled]="actingOrderId() === ord.id"
                              (click)="markPreparing(ord)"
                              class="min-h-[42px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-label font-bold cursor-pointer disabled:opacity-55"
                            >
                              {{ i18n.pick('بدء التحضير', 'Start Preparing') }}
                            </button>
                          } @else if (ord.status === 'Preparing') {
                            <button
                              type="button"
                              [disabled]="actingOrderId() === ord.id"
                              (click)="markReady(ord)"
                              class="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-label font-bold cursor-pointer disabled:opacity-55"
                            >
                              {{ i18n.pick('جاهز للتسليم', 'Ready for Pickup') }}
                            </button>
                          }
                        </div>
                      </div>
                    }
                  </div>
                }
              </section>

              <!-- Menu Quick Availability Manager -->
              <section class="nawly-card p-5 sm:p-6 space-y-5">
                <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div class="flex items-center gap-2">
                    <span class="material-symbols-outlined text-2xl text-light-primary" aria-hidden="true">restaurant_menu</span>
                    <h2 class="text-lg font-headline font-bold text-slate-900">
                      {{ i18n.pick('إدارة توفر أصناف المنيو', 'Menu Availability Control') }}
                    </h2>
                  </div>

                  <span class="text-xs font-label font-semibold text-slate-500">
                    <span class="ltr-num">{{ totalProductsCount() }}</span>
                    {{ i18n.pick('صنف مسجل', 'products') }}
                  </span>
                </div>

                @if (menuCategories().length === 0) {
                  <p class="text-sm text-slate-500 py-4 text-center">
                    {{ i18n.pick('لا توجد أقسام أو منتجات مضافة للمنيو حتى الآن.', 'No menu categories or dishes added yet.') }}
                  </p>
                } @else {
                  <div class="space-y-6">
                    @for (cat of menuCategories(); track cat.id) {
                      <div class="space-y-3">
                        <h3 class="text-sm font-headline font-bold text-slate-800 flex items-center justify-between">
                          <span>{{ i18n.pick(cat.nameAr, cat.name) }}</span>
                          <span class="text-xs font-normal text-slate-500">
                            <span class="ltr-num">{{ cat.products.length }}</span>
                            {{ cat.products.length === 1 ? i18n.pick('صنف', 'item') : i18n.pick('أصناف', 'items') }}
                          </span>
                        </h3>

                        <div class="divide-y divide-slate-100 rounded-2xl border border-slate-200 overflow-hidden bg-white">
                          @for (prod of cat.products; track prod.id) {
                            <div class="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div class="flex items-start gap-3 min-w-0">
                                @if (productImage(prod); as img) {
                                  <img
                                    [src]="img"
                                    [alt]="i18n.pick(prod.nameAr, prod.name)"
                                    class="w-14 h-14 rounded-xl object-cover border border-slate-200 shrink-0"
                                  />
                                } @else {
                                  <div class="w-14 h-14 rounded-xl bg-amber-50 border border-amber-200/70 text-amber-700 flex items-center justify-center shrink-0">
                                    <span class="material-symbols-outlined text-2xl" aria-hidden="true">fastfood</span>
                                  </div>
                                }

                                <div class="min-w-0 space-y-0.5">
                                  <h4 class="font-headline font-bold text-sm sm:text-base text-slate-900">
                                    {{ i18n.pick(prod.nameAr, prod.name) }}
                                  </h4>
                                  @if (i18n.pick(prod.descriptionAr, prod.description); as desc) {
                                    <p class="text-xs text-slate-500 line-clamp-1">{{ desc }}</p>
                                  }
                                  <div class="flex flex-wrap items-center gap-2 pt-0.5">
                                    <span class="text-sm font-headline font-bold text-light-primary nawly-price">
                                      {{ i18n.formatEgp(prod.price) }}
                                    </span>
                                    @if (prod.optionGroups.length > 0) {
                                      <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-label">
                                        <span class="ltr-num">{{ prod.optionGroups.length }}</span>
                                        {{ i18n.pick('مجموعة خيارات', 'option groups') }}
                                      </span>
                                    }
                                  </div>
                                </div>
                              </div>

                              <button
                                type="button"
                                [disabled]="togglingProductId() === prod.id"
                                [attr.aria-pressed]="prod.isAvailable"
                                (click)="toggleAvailability(prod)"
                                class="min-h-[44px] px-4 py-2 rounded-xl border text-xs font-label font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
                                [class.bg-emerald-50]="prod.isAvailable"
                                [class.border-emerald-200]="prod.isAvailable"
                                [class.text-emerald-800]="prod.isAvailable"
                                [class.hover:bg-emerald-100]="prod.isAvailable"
                                [class.bg-rose-50]="!prod.isAvailable"
                                [class.border-rose-200]="!prod.isAvailable"
                                [class.text-rose-800]="!prod.isAvailable"
                                [class.hover:bg-rose-100]="!prod.isAvailable"
                              >
                                <span class="material-symbols-outlined text-base" aria-hidden="true">
                                  {{ prod.isAvailable ? 'check_circle' : 'cancel' }}
                                </span>
                                <span>
                                  {{
                                    prod.isAvailable
                                      ? i18n.pick('متاح للطلب', 'Available')
                                      : i18n.pick('نفد مؤقتاً', 'Sold Out')
                                  }}
                                </span>
                              </button>
                            </div>
                          }
                        </div>
                      </div>
                    }
                  </div>
                }
              </section>
            </div>

            <!-- Store Identity & Portal Quick Shortcuts (4/12) -->
            <aside class="lg:col-span-4 space-y-5">
              <div class="nawly-card p-6 space-y-5">
                <h2 class="text-base font-headline font-bold text-slate-900 pb-3 border-b border-slate-100">
                  {{ i18n.pick('بيانات المتجر المسجلة', 'Registered Store Info') }}
                </h2>

                <dl class="space-y-3 text-xs">
                  <div class="flex items-start justify-between gap-2">
                    <dt class="text-slate-500 shrink-0">{{ i18n.pick('الحالة الإدارية:', 'Account status:') }}</dt>
                    <dd class="font-label font-bold text-emerald-700">{{ storeStatusLabel(st.status) }}</dd>
                  </div>
                  <div class="flex items-start justify-between gap-2">
                    <dt class="text-slate-500 shrink-0">{{ i18n.pick('طريقة التوصيل:', 'Delivery mode:') }}</dt>
                    <dd class="font-label font-bold text-slate-900 text-end">{{ deliveryModeLabel(st.deliveryMode) }}</dd>
                  </div>
                  <div class="flex items-start justify-between gap-2">
                    <dt class="text-slate-500 shrink-0">{{ i18n.pick('الحد الأدنى للطلب:', 'Min order:') }}</dt>
                    <dd class="font-label font-bold text-slate-900 nawly-price">{{ i18n.formatEgp(st.minOrderAmount) }}</dd>
                  </div>
                  <div class="flex items-start justify-between gap-2">
                    <dt class="text-slate-500 shrink-0">{{ i18n.pick('الهاتف:', 'Phone:') }}</dt>
                    <dd class="font-code font-bold text-slate-900 ltr-num" dir="ltr">{{ st.phone }}</dd>
                  </div>
                  <div class="pt-1 border-t border-slate-100">
                    <dt class="text-slate-500 mb-1">{{ i18n.pick('العنوان:', 'Address:') }}</dt>
                    <dd class="text-slate-700 leading-relaxed">{{ st.addressText }}</dd>
                  </div>
                </dl>

                <div class="space-y-2 pt-2">
                  <a [routerLink]="['/stores', st.slug]" class="nawly-btn-primary w-full text-sm">
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">storefront</span>
                    <span>{{ i18n.pick('عرض صفحة المتجر للعملاء', 'View Public Storefront') }}</span>
                  </a>

                  <a routerLink="/store/status" class="nawly-btn-outline w-full text-sm">
                    <span class="material-symbols-outlined text-lg text-light-primary" aria-hidden="true">verified</span>
                    <span>{{ i18n.pick('حالة اعتماد المتجر', 'Approval & Status Gate') }}</span>
                  </a>
                </div>
              </div>
            </aside>
          </div>
        }
      </div>
    </nawly-store-shell>
  `,
})
export class StoreDashboardComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly storePortal = inject(StorePortalService);
  private readonly storeRealtime = inject(StoreRealtimeService);
  private readonly storeOrdersRealtime = inject(StoreOrdersRealtimeService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly loading = signal(true);
  protected readonly apiError = signal<ParsedApiError | null>(null);
  protected readonly dashboard = signal<StoreDashboardDto | null>(null);
  protected readonly settings = signal<StoreDetailsDto | null>(null);
  protected readonly orders = signal<OrderSummaryDto[]>([]);
  protected readonly totalOrdersCount = signal(0);
  protected readonly menuCategories = signal<MenuCategoryWithProductsDto[]>([]);

  protected readonly togglingPause = signal(false);
  protected readonly actingOrderId = signal<string | null>(null);
  protected readonly togglingProductId = signal<string | null>(null);

  protected readonly totalProductsCount = computed(() =>
    this.menuCategories().reduce((sum, cat) => sum + cat.products.length, 0),
  );

  protected readonly isPaused = computed(() => {
    const p = this.settings()?.pausedUntil ?? this.dashboard()?.pausedUntil;
    if (!p) return false;
    return new Date(p).getTime() > Date.now();
  });

  protected readonly operationalStatusText = computed(() => {
    const st = this.settings();
    if (!st) return '';
    if (this.isPaused()) {
      return this.i18n.pick('متوقف مؤقتاً عن استقبال الطلبات', 'Temporarily paused');
    }
    if (!st.isAcceptingOrders) {
      return this.i18n.pick('الطلبات متوقفة من الإعدادات', 'Orders disabled in settings');
    }
    if (!st.isOpenNow) {
      return this.i18n.pick('خارج ساعات العمل الرسمية الآن', 'Outside opening hours');
    }
    return this.i18n.pick('مفتوح ويستقبل طلبات أهالي نوى', 'Open & accepting orders');
  });

  ngOnInit(): void {
    this.loadAll();

    this.storeRealtime.storeAvailability$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((evt) => {
        const current = this.settings();
        if (!current || evt.storeId !== current.id) return;

        this.settings.set({
          ...current,
          status: evt.status,
          isAcceptingOrders: evt.isAcceptingOrders,
          isOpenNow: evt.isOpenNow,
          pausedUntil: evt.pausedUntil,
          defaultPrepMinutes: evt.defaultPrepMinutes,
          busyExtraMinutes: evt.busyExtraMinutes,
          minOrderAmount: evt.minOrderAmount,
          deliveryMode: evt.deliveryMode,
        });

        this.dashboard.update((dash) =>
          dash
            ? {
                ...dash,
                defaultPrepMinutes: evt.defaultPrepMinutes,
                isAcceptingOrders: evt.isAcceptingOrders,
                pausedUntil: evt.pausedUntil,
              }
            : dash,
        );
      });

    this.storeRealtime.productAvailability$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((evt) => {
        const current = this.settings();
        if (!current || evt.storeId !== current.id) return;

        this.menuCategories.update((cats) =>
          cats.map((cat) => ({
            ...cat,
            products: cat.products.map((p) =>
              p.id === evt.productId ? { ...p, isAvailable: evt.isAvailable } : p,
            ),
          })),
        );
      });

    void this.storeOrdersRealtime.watchStore();

    this.storeOrdersRealtime.newOrderReceived$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((incoming) => {
        const current = this.settings();
        if (current && incoming.storeId && incoming.storeId !== current.id) return;

        let inserted = false;
        this.orders.update((list) => {
          if (list.some((o) => o.id === incoming.id)) return list;
          inserted = true;
          return [incoming, ...list].slice(0, 10);
        });
        if (inserted) {
          this.totalOrdersCount.update((c) => c + 1);
          this.toast.info(
            this.i18n.pick(
              `طلب جديد وارد #${incoming.orderNumber}`,
              `New order received #${incoming.orderNumber}`,
            ),
          );
        }
        this.refreshOrdersAndDash();
      });

    this.storeOrdersRealtime.orderStatusChanged$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((evt) => {
        const current = this.settings();
        if (current && evt.storeId && evt.storeId !== current.id) return;

        this.orders.update((list) =>
          list.map((o) =>
            o.id === evt.orderId
              ? { ...o, status: evt.status, estimatedDeliveryAt: evt.estimatedDeliveryAt }
              : o,
          ),
        );
        this.refreshOrdersAndDash();
      });
  }

  protected loadAll(): void {
    this.loading.set(true);
    this.apiError.set(null);

    forkJoin({
      settings: this.storePortal.getSettings(),
      dashboard: this.storePortal.getDashboard(),
      orders: this.storePortal.getOrders(1, 10).pipe(
        catchError(() => of({ pageIndex: 1, pageSize: 10, totalCount: 0, data: [] })),
      ),
      menu: this.storePortal.getMenu().pipe(
        catchError(() => of({ storeId: '', categories: [] })),
      ),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ settings, dashboard, orders, menu }) => {
          this.settings.set(settings);
          this.dashboard.set(dashboard);
          this.orders.set(orders.data ?? []);
          this.totalOrdersCount.set(orders.totalCount ?? 0);
          const sortedCats = [...(menu.categories ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
          this.menuCategories.set(sortedCats);
          void this.storeOrdersRealtime.watchStore(settings.id);
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  protected pauseStore(durationMinutes: number | null, untilTomorrow: boolean): void {
    this.togglingPause.set(true);
    this.storePortal
      .pauseStore({ durationMinutes, untilTomorrow })
      .pipe(finalize(() => this.togglingPause.set(false)))
      .subscribe({
        next: () => {
          this.toast.info(
            untilTomorrow
              ? this.i18n.pick('تم إيقاف استقبال الطلبات حتى الغد.', 'Store paused until tomorrow.')
              : this.i18n.pick('تم إيقاف استقبال الطلبات لمدة 30 دقيقة.', 'Store paused for 30 minutes.'),
          );
          this.refreshOperationalState();
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected resumeStore(): void {
    this.togglingPause.set(true);
    this.storePortal
      .resumeStore()
      .pipe(finalize(() => this.togglingPause.set(false)))
      .subscribe({
        next: () => {
          this.toast.success(
            this.i18n.pick('تم استئناف استقبال الطلبات بنجاح.', 'Store resumed and accepting orders.'),
          );
          this.refreshOperationalState();
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected acceptOrder(ord: OrderSummaryDto): void {
    const prep = this.settings()?.defaultPrepMinutes ?? 20;
    this.actingOrderId.set(ord.id);
    this.storePortal
      .acceptOrder(ord.id, prep)
      .pipe(finalize(() => this.actingOrderId.set(null)))
      .subscribe({
        next: () => {
          this.toast.success(this.i18n.pick('تم قبول الطلب.', 'Order accepted.'));
          this.refreshOrdersAndDash();
        },
        error: (err: unknown) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected markPreparing(ord: OrderSummaryDto): void {
    this.actingOrderId.set(ord.id);
    this.storePortal
      .markPreparing(ord.id)
      .pipe(finalize(() => this.actingOrderId.set(null)))
      .subscribe({
        next: () => {
          this.toast.success(this.i18n.pick('الطلب قيد التحضير الآن.', 'Order marked preparing.'));
          this.refreshOrdersAndDash();
        },
        error: (err: unknown) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected markReady(ord: OrderSummaryDto): void {
    this.actingOrderId.set(ord.id);
    this.storePortal
      .markReady(ord.id)
      .pipe(finalize(() => this.actingOrderId.set(null)))
      .subscribe({
        next: () => {
          this.toast.success(this.i18n.pick('الطلب جاهز للتسليم.', 'Order marked ready.'));
          this.refreshOrdersAndDash();
        },
        error: (err: unknown) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected toggleAvailability(prod: ProductDto): void {
    const nextAvailable = !prod.isAvailable;
    this.togglingProductId.set(prod.id);
    this.storePortal
      .toggleProductAvailability(prod.id, nextAvailable, !nextAvailable)
      .pipe(finalize(() => this.togglingProductId.set(null)))
      .subscribe({
        next: (updated) => {
          this.menuCategories.update((cats) =>
            cats.map((c) => ({
              ...c,
              products: c.products.map((p) => (p.id === prod.id ? updated : p)),
            })),
          );
          this.toast.success(
            updated.isAvailable
              ? this.i18n.pick(`"${prod.nameAr || prod.name}" متاح للطلب الآن.`, `"${prod.name || prod.nameAr}" is now available.`)
              : this.i18n.pick(`تم إيقاف "${prod.nameAr || prod.name}" مؤقتاً.`, `"${prod.name || prod.nameAr}" marked sold out.`),
          );
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected productImage(prod: ProductDto): string | null {
    return resolveMediaUrl(prod.imageRef);
  }

  protected storeStatusLabel(status: StoreStatus): string {
    const labels: Record<StoreStatus, [string, string]> = {
      Active: ['نشط ومعتمد', 'Active'],
      Pending: ['قيد المراجعة', 'Pending'],
      Suspended: ['موقوف', 'Suspended'],
      Rejected: ['مرفوض', 'Rejected'],
      Closed: ['مغلق', 'Closed'],
    };
    const entry = labels[status];
    return entry ? this.i18n.pick(entry[0], entry[1]) : status;
  }

  protected deliveryModeLabel(mode: DeliveryMode): string {
    switch (mode) {
      case 'SelfDelivery':
        return this.i18n.pick('توصيل خاص بالمتجر', 'Store Self-Delivery');
      case 'PickupOnly':
        return this.i18n.pick('استلام من المحل فقط', 'Pickup Only');
      default:
        return this.i18n.pick('كباتن شبكة نوى', 'NAWA Courier Fleet');
    }
  }

  protected orderStatusLabel(status: OrderStatus): string {
    const map: Record<OrderStatus, [string, string]> = {
      PendingPayment: ['بانتظار الدفع', 'Pending Payment'],
      Placed: ['طلب جديد', 'New Order'],
      Accepted: ['مقبول', 'Accepted'],
      Preparing: ['قيد التحضير', 'Preparing'],
      ReadyForPickup: ['جاهز للتسليم', 'Ready'],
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
        return 'bg-amber-100 text-amber-900';
      case 'Accepted':
      case 'Preparing':
        return 'bg-sky-100 text-sky-900';
      case 'ReadyForPickup':
      case 'Delivered':
        return 'bg-emerald-100 text-emerald-900';
      case 'Rejected':
      case 'Cancelled':
      case 'Failed':
        return 'bg-rose-100 text-rose-900';
      default:
        return 'bg-slate-100 text-slate-700';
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

  private refreshOperationalState(): void {
    forkJoin({
      settings: this.storePortal.getSettings(),
      dashboard: this.storePortal.getDashboard(),
    }).subscribe({
      next: ({ settings, dashboard }) => {
        this.settings.set(settings);
        this.dashboard.set(dashboard);
      },
      error: () => {},
    });
  }

  private refreshOrdersAndDash(): void {
    forkJoin({
      dashboard: this.storePortal.getDashboard(),
      orders: this.storePortal.getOrders(1, 10),
    }).subscribe({
      next: ({ dashboard, orders }) => {
        this.dashboard.set(dashboard);
        this.orders.set(orders.data ?? []);
        this.totalOrdersCount.set(orders.totalCount ?? 0);
      },
      error: () => {},
    });
  }
}
