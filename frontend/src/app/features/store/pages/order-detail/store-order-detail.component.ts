import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  CancelReasonCode,
  OrderActorRole,
  OrderDetailsDto,
  OrderStatus,
  StoreDetailsDto,
} from '../../../../core/models/api.models';
import { StorePortalService } from '../../../../core/services/store-portal.service';
import { ToastService } from '../../../../core/services/toast.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyStoreShellComponent } from '../../components/store-shell/nawly-store-shell.component';

const REJECT_REASONS: readonly { code: CancelReasonCode; ar: string; en: string }[] = [
  { code: 'ItemsUnavailable', ar: 'بعض الأصناف غير متاحة حالياً', en: 'Items unavailable' },
  { code: 'StoreTooBusy', ar: 'ضغط عمل شديد بالمتجر', en: 'Store too busy' },
  { code: 'StoreRejected', ar: 'تعذر تنفيذ الطلب', en: 'Cannot fulfill order' },
  { code: 'AddressOutOfRange', ar: 'العنوان خارج نطاق التوصيل', en: 'Address out of range' },
  { code: 'Other', ar: 'سبب آخر', en: 'Other reason' },
];

@Component({
  selector: 'nawly-store-order-detail',
  standalone: true,
  imports: [FormsModule, RouterLink, NawlyStoreShellComponent],
  template: `
    <nawly-store-shell [store]="store()">
      <div class="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <!-- Breadcrumb & Back Navigation -->
        <div class="flex flex-wrap items-center justify-between gap-3">
          <a
            routerLink="/store/orders"
            class="inline-flex items-center gap-1.5 text-xs sm:text-sm font-label font-bold text-slate-600 hover:text-light-primary transition-colors"
          >
            <span class="material-symbols-outlined text-lg rtl:rotate-180" aria-hidden="true">arrow_back</span>
            <span>{{ i18n.pick('العودة إلى طابور الطلبات', 'Back to Order Queue') }}</span>
          </a>

          <button
            type="button"
            (click)="loadOrder()"
            [disabled]="loading()"
            class="nawly-btn-outline min-h-[40px] px-3.5 py-1.5 text-xs"
          >
            <span class="material-symbols-outlined text-base" aria-hidden="true">refresh</span>
            <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
          </button>
        </div>

        @if (loading()) {
          <div class="nawly-skeleton h-36 w-full rounded-3xl"></div>
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div class="lg:col-span-8 space-y-4">
              <div class="nawly-skeleton h-64 w-full rounded-2xl"></div>
              <div class="nawly-skeleton h-48 w-full rounded-2xl"></div>
            </div>
            <div class="lg:col-span-4 space-y-4">
              <div class="nawly-skeleton h-56 w-full rounded-2xl"></div>
              <div class="nawly-skeleton h-56 w-full rounded-2xl"></div>
            </div>
          </div>
        } @else if (apiError(); as err) {
          <div class="nawly-card p-6 sm:p-8 max-w-xl mx-auto space-y-4">
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">error</span>
              <p>{{ err.message }}</p>
            </div>
            <div class="flex flex-wrap gap-3">
              <button type="button" class="nawly-btn-primary" (click)="loadOrder()">
                {{ i18n.dict().retry }}
              </button>
              <a routerLink="/store/orders" class="nawly-btn-outline">
                {{ i18n.pick('طابور الطلبات', 'Orders Queue') }}
              </a>
            </div>
          </div>
        } @else if (order(); as ord) {
          <!-- Order Command Banner -->
          <section class="nawly-partner-mesh rounded-3xl p-6 sm:p-7 text-white shadow-xl space-y-5 relative overflow-hidden">
            <div class="nawly-subtle-grid absolute inset-0 opacity-35 pointer-events-none"></div>

            <div class="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
              <div class="space-y-2">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="px-3 py-1 rounded-full text-xs font-label font-bold" [class]="orderBadgeClass(ord.status)">
                    {{ orderStatusLabel(ord.status) }}
                  </span>
                  <span class="px-3 py-1 rounded-full bg-white/10 border border-white/15 text-slate-200 text-xs font-label font-semibold">
                    {{
                      ord.fulfilmentType === 'Pickup'
                        ? i18n.pick('استلام من المحل', 'Store Pickup')
                        : i18n.pick('توصيل للمنزل', 'Home Delivery')
                    }}
                  </span>
                  <span class="px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 text-xs font-label font-bold">
                    {{ paymentMethodLabel(ord.paymentMethod) }} • {{ paymentStatusLabel(ord.paymentStatus) }}
                  </span>
                </div>

                <h1 class="text-2xl sm:text-3xl font-headline font-bold text-white flex flex-wrap items-center gap-3">
                  <span>{{ i18n.pick('طلب رقم', 'Order') }}</span>
                  <span class="font-code ltr-num text-amber-300">#{{ ord.orderNumber }}</span>
                </h1>

                <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
                  <span>{{ i18n.pick('تاريخ الطلب:', 'Placed:') }} {{ formatCairoDate(ord.placedAt) }}</span>
                  @if (ord.estimatedReadyAt) {
                    <span>• {{ i18n.pick('جاهز بحلول:', 'Est. ready:') }} {{ formatCairoDate(ord.estimatedReadyAt) }}</span>
                  }
                  @if (ord.estimatedDeliveryAt) {
                    <span>• {{ i18n.pick('التوصيل المتوقع:', 'Est. delivery:') }} {{ formatCairoDate(ord.estimatedDeliveryAt) }}</span>
                  }
                </div>
              </div>

              <!-- Action Controls -->
              <div class="flex flex-wrap items-center gap-2.5 shrink-0">
                @if (ord.status === 'Placed') {
                  <div class="inline-flex items-center gap-2 bg-white/10 border border-white/20 rounded-xl px-3 h-12">
                    <label for="detail-prep-mins" class="text-xs font-label font-bold text-amber-200 whitespace-nowrap">
                      {{ i18n.pick('وقت التحضير (د):', 'Prep (min):') }}
                    </label>
                    <input
                      id="detail-prep-mins"
                      type="number"
                      min="5"
                      max="180"
                      [(ngModel)]="prepMinutes"
                      class="w-16 h-8 px-2 rounded-lg bg-white text-center font-code font-bold text-sm text-slate-900 ltr-num focus:outline-none"
                    />
                  </div>

                  <button
                    type="button"
                    [disabled]="acting()"
                    (click)="acceptOrder()"
                    class="min-h-[48px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-label font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-55 shadow-md transition-colors"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">check_circle</span>
                    <span>{{ i18n.pick('قبول الطلب', 'Accept Order') }}</span>
                  </button>

                  <button
                    type="button"
                    [disabled]="acting()"
                    (click)="showRejectForm.set(!showRejectForm())"
                    class="min-h-[48px] px-4 rounded-xl border border-rose-400/40 bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 text-sm font-label font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">cancel</span>
                    <span>{{ i18n.pick('رفض الطلب', 'Reject Order') }}</span>
                  </button>
                } @else if (ord.status === 'Accepted') {
                  <button
                    type="button"
                    [disabled]="acting()"
                    (click)="markPreparing()"
                    class="min-h-[48px] px-5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-sm font-label font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-55 shadow-md transition-colors"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">skillet</span>
                    <span>{{ i18n.pick('بدء التحضير في المطبخ', 'Mark Preparing') }}</span>
                  </button>
                } @else if (ord.status === 'Preparing') {
                  <button
                    type="button"
                    [disabled]="acting()"
                    (click)="markReady()"
                    class="min-h-[48px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-label font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-55 shadow-md transition-colors"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">inventory_2</span>
                    <span>{{ i18n.pick('جاهز لتسليم الكابتن / العميل', 'Mark Ready for Pickup') }}</span>
                  </button>
                } @else if (ord.status === 'ReadyForPickup' && ord.fulfilmentType === 'Pickup') {
                  <button
                    type="button"
                    [disabled]="acting()"
                    (click)="completeOrder()"
                    class="min-h-[48px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-label font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-55 shadow-md transition-colors"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">task_alt</span>
                    <span>{{ i18n.pick('تأكيد استلام العميل للطلب', 'Complete Customer Pickup') }}</span>
                  </button>
                } @else if (ord.status === 'ReadyForPickup' && ord.fulfilmentType === 'Delivery' && store()?.deliveryMode === 'SelfDelivery') {
                  <button
                    type="button"
                    [disabled]="acting()"
                    (click)="markOutForSelfDelivery()"
                    class="min-h-[48px] px-5 rounded-xl bg-indigo-500 hover:bg-indigo-600 text-white text-sm font-label font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-55 shadow-md transition-colors"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">local_shipping</span>
                    <span>{{ i18n.pick('خرج للتوصيل بواسطة المتجر', 'Mark Out for Self-Delivery') }}</span>
                  </button>
                } @else if (ord.status === 'PickedUp' && store()?.deliveryMode === 'SelfDelivery') {
                  <button
                    type="button"
                    [disabled]="acting()"
                    (click)="completeOrder()"
                    class="min-h-[48px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-label font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-55 shadow-md transition-colors"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">task_alt</span>
                    <span>{{ i18n.pick('تأكيد التوصيل للعميل', 'Complete Self-Delivery') }}</span>
                  </button>
                }
              </div>
            </div>

            <!-- Inline Reject Form -->
            @if (showRejectForm() && ord.status === 'Placed') {
              <div class="relative z-10 rounded-2xl bg-white text-slate-900 p-5 space-y-4 shadow-lg">
                <div class="flex items-center justify-between gap-2">
                  <h2 class="text-sm font-headline font-bold text-rose-900">
                    {{ i18n.pick('تحديد سبب رفض الطلب', 'Select Rejection Reason') }}
                  </h2>
                  <button
                    type="button"
                    (click)="showRejectForm.set(false)"
                    class="text-xs font-label font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    {{ i18n.dict().cancel }}
                  </button>
                </div>

                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label for="detail-reject-reason" class="nawly-label text-xs">
                      {{ i18n.pick('سبب الرفض', 'Reason Code') }}
                    </label>
                    <select
                      id="detail-reject-reason"
                      [(ngModel)]="rejectReasonCode"
                      class="nawly-select"
                    >
                      @for (r of rejectReasons; track r.code) {
                        <option [value]="r.code">{{ i18n.pick(r.ar, r.en) }}</option>
                      }
                    </select>
                  </div>

                  <div>
                    <label for="detail-reject-note" class="nawly-label text-xs">
                      {{ i18n.pick('ملاحظة للعميل (اختياري)', 'Customer Note (optional)') }}
                    </label>
                    <input
                      id="detail-reject-note"
                      type="text"
                      [(ngModel)]="rejectReasonText"
                      [placeholder]="i18n.pick('اكتب سبباً واضحاً للعميل...', 'Explain briefly to the customer...')"
                      class="nawly-input"
                    />
                  </div>
                </div>

                <div class="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    (click)="showRejectForm.set(false)"
                    class="nawly-btn-outline min-h-[42px] px-4 py-1.5 text-xs"
                  >
                    {{ i18n.dict().cancel }}
                  </button>
                  <button
                    type="button"
                    [disabled]="acting()"
                    (click)="confirmReject()"
                    class="min-h-[42px] px-5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-label font-bold cursor-pointer disabled:opacity-55"
                  >
                    {{ i18n.pick('تأكيد الرفض', 'Confirm Reject') }}
                  </button>
                </div>
              </div>
            }
          </section>

          @if (ord.cancelReasonCode || ord.cancelReasonText) {
            <div class="nawly-banner-error">
              <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">report</span>
              <div>
                <p class="font-bold">
                  {{ i18n.pick('سبب الإلغاء / الرفض:', 'Cancellation / Rejection Reason:') }}
                  {{ ord.cancelReasonCode }}
                </p>
                @if (ord.cancelReasonText) {
                  <p class="text-xs mt-0.5">{{ ord.cancelReasonText }}</p>
                }
              </div>
            </div>
          }

          <!-- Two-Column Detail Grid -->
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <!-- Left Column: Items, Notes, Price Breakdown & Status Timeline (8/12) -->
            <div class="lg:col-span-8 space-y-6">
              <!-- Order Items Card -->
              <section class="nawly-card p-5 sm:p-6 space-y-4">
                <div class="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div class="flex items-center gap-2">
                    <span class="material-symbols-outlined text-2xl text-light-primary" aria-hidden="true">shopping_basket</span>
                    <h2 class="text-lg font-headline font-bold text-slate-900">
                      {{ i18n.pick('أصناف الطلب والإضافات', 'Order Items & Options') }}
                    </h2>
                  </div>
                  <span class="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-xs font-code font-bold ltr-num">
                    {{ ord.items.length }}
                  </span>
                </div>

                @if (ord.customerNote) {
                  <div class="nawly-banner-warning">
                    <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">sticky_note_2</span>
                    <div>
                      <p class="text-xs font-bold">{{ i18n.pick('ملاحظة العميل على الطلب:', 'Customer Order Note:') }}</p>
                      <p class="text-sm mt-0.5">{{ ord.customerNote }}</p>
                    </div>
                  </div>
                }

                <div class="divide-y divide-slate-100">
                  @for (item of ord.items; track item.id) {
                    <div class="py-4 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
                      <div class="flex items-start gap-3 min-w-0">
                        <span class="w-9 h-9 rounded-xl bg-light-primary-container text-light-primary font-code font-bold text-sm flex items-center justify-center shrink-0 ltr-num">
                          {{ item.quantity }}x
                        </span>
                        <div class="space-y-1 min-w-0">
                          <h3 class="font-headline font-bold text-sm sm:text-base text-slate-900">
                            {{ i18n.pick(item.productNameAr, item.productName) }}
                          </h3>
                          <p class="text-xs text-slate-500">
                            {{ i18n.pick('سعر الوحدة:', 'Unit price:') }}
                            <span class="nawly-price font-semibold">{{ i18n.formatEgp(item.unitPrice) }}</span>
                          </p>

                          @if (item.options.length > 0) {
                            <ul class="flex flex-wrap gap-1.5 pt-1">
                              @for (opt of item.options; track $index) {
                                <li class="px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-label">
                                  <span class="text-slate-500">{{ i18n.pick(opt.groupNameAr, opt.groupName) }}:</span>
                                  <strong class="ms-1">{{ i18n.pick(opt.optionNameAr, opt.optionName) }}</strong>
                                  @if (opt.priceDelta > 0) {
                                    <span class="ms-1 text-light-primary nawly-price">(+{{ i18n.formatEgp(opt.priceDelta) }})</span>
                                  }
                                </li>
                              }
                            </ul>
                          }

                          @if (item.note) {
                            <p class="text-xs text-amber-800 bg-amber-50 border border-amber-200/70 rounded-lg px-2.5 py-1 inline-block mt-1">
                              <strong>{{ i18n.pick('ملاحظة الصنف:', 'Item note:') }}</strong> {{ item.note }}
                            </p>
                          }
                        </div>
                      </div>

                      <span class="font-headline font-bold text-sm sm:text-base text-slate-900 nawly-price shrink-0">
                        {{ i18n.formatEgp(item.lineTotal) }}
                      </span>
                    </div>
                  }
                </div>

                <!-- Price Breakdown -->
                <div class="pt-4 border-t border-slate-200 space-y-2 text-sm">
                  <div class="flex items-center justify-between text-slate-600">
                    <span>{{ i18n.pick('المجموع الفرعي للأصناف', 'Items Subtotal') }}</span>
                    <span class="nawly-price font-semibold text-slate-900">{{ i18n.formatEgp(ord.subtotal) }}</span>
                  </div>

                  <div class="flex items-center justify-between text-slate-600">
                    <span>{{ i18n.pick('رسوم التوصيل', 'Delivery Fee') }}</span>
                    <span class="nawly-price font-semibold text-slate-900">{{ i18n.formatEgp(ord.deliveryFee) }}</span>
                  </div>

                  @if (ord.serviceFee > 0) {
                    <div class="flex items-center justify-between text-slate-600">
                      <span>{{ i18n.pick('رسوم الخدمة', 'Service Fee') }}</span>
                      <span class="nawly-price font-semibold text-slate-900">{{ i18n.formatEgp(ord.serviceFee) }}</span>
                    </div>
                  }

                  @if (ord.taxAmount > 0) {
                    <div class="flex items-center justify-between text-slate-600">
                      <span>{{ i18n.pick('الضريبة', 'Tax') }}</span>
                      <span class="nawly-price font-semibold text-slate-900">{{ i18n.formatEgp(ord.taxAmount) }}</span>
                    </div>
                  }

                  @if (ord.discountAmount > 0) {
                    <div class="flex items-center justify-between text-emerald-700">
                      <span>{{ i18n.pick('الخصم المطبق', 'Discount') }}</span>
                      <span class="nawly-price font-bold">-{{ i18n.formatEgp(ord.discountAmount) }}</span>
                    </div>
                  }

                  @if (ord.cashRounding !== 0) {
                    <div class="flex items-center justify-between text-slate-500 text-xs">
                      <span>{{ i18n.pick('تقريب الكاش', 'Cash Rounding') }}</span>
                      <span class="nawly-price">{{ i18n.formatEgp(ord.cashRounding) }}</span>
                    </div>
                  }

                  <div class="pt-3 border-t border-slate-200 flex items-center justify-between text-base sm:text-lg font-headline font-bold text-slate-900">
                    <span>{{ i18n.pick('الإجمالي المستحق', 'Total Amount') }}</span>
                    <span class="nawly-price text-light-primary">{{ i18n.formatEgp(ord.total) }}</span>
                  </div>
                </div>
              </section>

              <!-- Status History Timeline -->
              <section class="nawly-card p-5 sm:p-6 space-y-4">
                <div class="flex items-center gap-2 pb-3 border-b border-slate-100">
                  <span class="material-symbols-outlined text-2xl text-light-primary" aria-hidden="true">timeline</span>
                  <h2 class="text-lg font-headline font-bold text-slate-900">
                    {{ i18n.pick('السجل الزمني لحالة الطلب', 'Order Status Timeline') }}
                  </h2>
                </div>

                @if (ord.history.length === 0) {
                  <p class="text-xs text-slate-500">
                    {{ i18n.pick('تم استلام الطلب في', 'Order placed at') }} {{ formatCairoDate(ord.placedAt) }}
                  </p>
                } @else {
                  <ol class="space-y-3 relative before:absolute before:inset-y-2 before:start-4 before:w-0.5 before:bg-slate-200">
                    @for (h of ord.history; track $index) {
                      <li class="relative ps-10">
                        <span class="absolute start-2.5 top-1.5 w-3.5 h-3.5 rounded-full bg-light-primary ring-4 ring-white"></span>
                        <div class="p-3 rounded-xl bg-slate-50 border border-slate-200/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div class="space-y-0.5">
                            <div class="flex flex-wrap items-center gap-2">
                              <span class="text-xs font-headline font-bold text-slate-900">
                                {{ orderStatusLabel(h.toStatus) }}
                              </span>
                              <span class="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] font-label text-slate-600">
                                {{ actorRoleLabel(h.actorRole) }}
                              </span>
                            </div>
                            @if (h.reasonText || h.reasonCode) {
                              <p class="text-xs text-rose-700">
                                {{ h.reasonCode }} {{ h.reasonText ? '— ' + h.reasonText : '' }}
                              </p>
                            }
                          </div>
                          <span class="text-xs text-slate-500 tabular-nums shrink-0">
                            {{ formatCairoDate(h.at) }}
                          </span>
                        </div>
                      </li>
                    }
                  </ol>
                }
              </section>
            </div>

            <!-- Right Column: Customer, Delivery Address & Courier Info (4/12) -->
            <aside class="lg:col-span-4 space-y-6">
              <!-- Customer Info -->
              <section class="nawly-card p-5 sm:p-6 space-y-4">
                <div class="flex items-center gap-2 pb-3 border-b border-slate-100">
                  <span class="material-symbols-outlined text-xl text-light-primary" aria-hidden="true">person</span>
                  <h2 class="text-base font-headline font-bold text-slate-900">
                    {{ i18n.pick('بيانات العميل', 'Customer Details') }}
                  </h2>
                </div>

                <div class="space-y-3 text-sm">
                  <div>
                    <span class="text-xs text-slate-500 block">{{ i18n.pick('اسم العميل', 'Customer Name') }}</span>
                    <strong class="font-headline text-slate-900">{{ ord.customerName }}</strong>
                  </div>

                  <div>
                    <span class="text-xs text-slate-500 block">{{ i18n.pick('رقم الهاتف', 'Phone Number') }}</span>
                    <a
                      [href]="'tel:' + ord.customerPhone"
                      class="inline-flex items-center gap-1.5 font-code font-bold text-light-primary hover:underline ltr-num"
                      dir="ltr"
                    >
                      <span class="material-symbols-outlined text-base" aria-hidden="true">call</span>
                      <span>{{ ord.customerPhone }}</span>
                    </a>
                  </div>
                </div>
              </section>

              <!-- Delivery Address -->
              <section class="nawly-card p-5 sm:p-6 space-y-4">
                <div class="flex items-center gap-2 pb-3 border-b border-slate-100">
                  <span class="material-symbols-outlined text-xl text-light-primary" aria-hidden="true">location_on</span>
                  <h2 class="text-base font-headline font-bold text-slate-900">
                    {{
                      ord.fulfilmentType === 'Pickup'
                        ? i18n.pick('استلام مباشر من الفرع', 'In-Store Pickup')
                        : i18n.pick('عنوان التوصيل', 'Delivery Address')
                    }}
                  </h2>
                </div>

                @if (ord.fulfilmentType === 'Pickup') {
                  <p class="text-xs text-slate-600 leading-relaxed">
                    {{ i18n.pick('سيقوم العميل بالحضور إلى مقر المتجر لاستلام الطلب مباشرة.', 'The customer will pick up this order directly at the store.') }}
                  </p>
                } @else {
                  <div class="space-y-2.5 text-sm">
                    @if (ord.areaName || ord.addressLabel) {
                      <div class="flex flex-wrap items-center gap-2">
                        @if (ord.addressLabel) {
                          <span class="px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-800 text-xs font-label font-bold">
                            {{ ord.addressLabel }}
                          </span>
                        }
                        @if (ord.areaName) {
                          <span class="text-xs font-label font-semibold text-light-primary">
                            {{ ord.areaName }}
                          </span>
                        }
                      </div>
                    }

                    @if (ord.addressDescription) {
                      <p class="text-slate-800 leading-relaxed">{{ ord.addressDescription }}</p>
                    }

                    @if (ord.building || ord.floor || ord.apartment) {
                      <div class="flex flex-wrap gap-2 text-xs text-slate-600 pt-1">
                        @if (ord.building) {
                          <span class="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200">
                            {{ i18n.pick('مبنى:', 'Bldg:') }} <strong>{{ ord.building }}</strong>
                          </span>
                        }
                        @if (ord.floor) {
                          <span class="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200">
                            {{ i18n.pick('دور:', 'Floor:') }} <strong>{{ ord.floor }}</strong>
                          </span>
                        }
                        @if (ord.apartment) {
                          <span class="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200">
                            {{ i18n.pick('شقة:', 'Apt:') }} <strong>{{ ord.apartment }}</strong>
                          </span>
                        }
                      </div>
                    }

                    @if (ord.leaveAtDoor) {
                      <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs font-label font-bold">
                        <span class="material-symbols-outlined text-base" aria-hidden="true">door_front</span>
                        <span>{{ i18n.pick('اترك الطلب عند الباب', 'Leave at door requested') }}</span>
                      </div>
                    }

                    @if (ord.deliveryNotes) {
                      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
                        <strong class="block text-slate-900 mb-0.5">{{ i18n.pick('إرشادات التوصيل:', 'Delivery Notes:') }}</strong>
                        {{ ord.deliveryNotes }}
                      </div>
                    }
                  </div>
                }
              </section>

              <!-- Assigned Courier -->
              @if (ord.courierFirstName || ord.courierPhone) {
                <section class="nawly-card p-5 sm:p-6 space-y-3">
                  <div class="flex items-center gap-2 pb-3 border-b border-slate-100">
                    <span class="material-symbols-outlined text-xl text-emerald-600" aria-hidden="true">two_wheeler</span>
                    <h2 class="text-base font-headline font-bold text-slate-900">
                      {{ i18n.pick('كابتن التوصيل المعيّن', 'Assigned Courier') }}
                    </h2>
                  </div>

                  <div class="space-y-2 text-sm">
                    @if (ord.courierFirstName) {
                      <p class="font-headline font-bold text-slate-900">{{ ord.courierFirstName }}</p>
                    }
                    @if (ord.courierPhone) {
                      <a
                        [href]="'tel:' + ord.courierPhone"
                        class="inline-flex items-center gap-1.5 font-code font-bold text-emerald-700 hover:underline ltr-num"
                        dir="ltr"
                      >
                        <span class="material-symbols-outlined text-base" aria-hidden="true">call</span>
                        <span>{{ ord.courierPhone }}</span>
                      </a>
                    }
                  </div>
                </section>
              }
            </aside>
          </div>
        }
      </div>
    </nawly-store-shell>
  `,
})
export class StoreOrderDetailComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly storePortal = inject(StorePortalService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly rejectReasons = REJECT_REASONS;

  protected readonly store = signal<StoreDetailsDto | null>(null);
  protected readonly order = signal<OrderDetailsDto | null>(null);
  protected readonly loading = signal(true);
  protected readonly acting = signal(false);
  protected readonly apiError = signal<ParsedApiError | null>(null);

  protected readonly showRejectForm = signal(false);
  protected prepMinutes = 20;
  protected rejectReasonCode: CancelReasonCode = 'ItemsUnavailable';
  protected rejectReasonText = '';

  private orderId = '';

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.orderId = params.get('id') ?? '';
      if (this.orderId) {
        this.loadOrder();
      }
    });
  }

  protected loadOrder(): void {
    if (!this.orderId) return;
    this.loading.set(true);
    this.apiError.set(null);

    forkJoin({
      store: this.storePortal.getSettings().pipe(catchError(() => of(null))),
      order: this.storePortal.getOrderDetails(this.orderId),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ store, order }) => {
          if (store) {
            this.store.set(store);
            this.prepMinutes = store.defaultPrepMinutes || 20;
          }
          this.order.set(order);
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  protected acceptOrder(): void {
    const ord = this.order();
    if (!ord) return;
    const prep = Math.max(5, Math.min(180, Math.round(Number(this.prepMinutes) || 20)));
    this.acting.set(true);
    this.storePortal
      .acceptOrder(ord.id, prep)
      .pipe(finalize(() => this.acting.set(false)))
      .subscribe({
        next: (updated) => {
          this.order.set(updated);
          this.toast.success(this.i18n.pick('تم قبول الطلب بنجاح.', 'Order accepted.'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected confirmReject(): void {
    const ord = this.order();
    if (!ord) return;
    this.acting.set(true);
    this.storePortal
      .rejectOrder(ord.id, {
        reasonCode: this.rejectReasonCode,
        reasonText: this.rejectReasonText.trim() || null,
      })
      .pipe(finalize(() => this.acting.set(false)))
      .subscribe({
        next: (updated) => {
          this.order.set(updated);
          this.showRejectForm.set(false);
          this.toast.info(this.i18n.pick('تم رفض الطلب.', 'Order rejected.'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected markPreparing(): void {
    const ord = this.order();
    if (!ord) return;
    this.acting.set(true);
    this.storePortal
      .markPreparing(ord.id)
      .pipe(finalize(() => this.acting.set(false)))
      .subscribe({
        next: (updated) => {
          this.order.set(updated);
          this.toast.success(this.i18n.pick('الطلب قيد التحضير الآن.', 'Order marked preparing.'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected markReady(): void {
    const ord = this.order();
    if (!ord) return;
    this.acting.set(true);
    this.storePortal
      .markReady(ord.id)
      .pipe(finalize(() => this.acting.set(false)))
      .subscribe({
        next: (updated) => {
          this.order.set(updated);
          this.toast.success(this.i18n.pick('الطلب جاهز للتسليم.', 'Order marked ready for pickup.'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected markOutForSelfDelivery(): void {
    const ord = this.order();
    if (!ord) return;
    this.acting.set(true);
    this.storePortal
      .markOutForSelfDelivery(ord.id)
      .pipe(finalize(() => this.acting.set(false)))
      .subscribe({
        next: (updated) => {
          this.order.set(updated);
          this.toast.success(this.i18n.pick('الطلب خرج للتوصيل.', 'Order marked out for delivery.'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected completeOrder(): void {
    const ord = this.order();
    if (!ord) return;
    this.acting.set(true);
    this.storePortal
      .completeOrder(ord.id)
      .pipe(finalize(() => this.acting.set(false)))
      .subscribe({
        next: (updated) => {
          this.order.set(updated);
          this.toast.success(this.i18n.pick('تم إتمام تسليم الطلب بنجاح!', 'Order completed!'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected actorRoleLabel(role: OrderActorRole): string {
    const map: Record<OrderActorRole, [string, string]> = {
      Customer: ['العميل', 'Customer'],
      Store: ['المتجر', 'Store'],
      Courier: ['الكابتن', 'Courier'],
      Admin: ['الإدارة', 'Admin'],
      System: ['النظام', 'System'],
    };
    const entry = map[role];
    return entry ? this.i18n.pick(entry[0], entry[1]) : role;
  }

  protected paymentMethodLabel(method: string): string {
    switch (method) {
      case 'Card':
        return this.i18n.pick('بطاقة بنكية', 'Card');
      case 'Wallet':
        return this.i18n.pick('محفظة إلكترونية', 'Wallet');
      default:
        return this.i18n.pick('الدفع نقداً (COD)', 'Cash on Delivery');
    }
  }

  protected paymentStatusLabel(status: string): string {
    switch (status) {
      case 'Paid':
      case 'Captured':
        return this.i18n.pick('مدفوع', 'Paid');
      case 'Refunded':
        return this.i18n.pick('مسترد', 'Refunded');
      default:
        return this.i18n.pick('يُحصّل عند الاستلام', 'Collect on Delivery');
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
        return 'bg-amber-400/25 text-amber-200 border border-amber-300/40';
      case 'Accepted':
      case 'Preparing':
        return 'bg-sky-400/25 text-sky-100 border border-sky-300/40';
      case 'ReadyForPickup':
      case 'Delivered':
        return 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40';
      case 'Rejected':
      case 'Cancelled':
      case 'Failed':
        return 'bg-rose-500/25 text-rose-200 border border-rose-400/40';
      default:
        return 'bg-white/15 text-slate-200 border border-white/20';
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
