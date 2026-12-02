import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Subscription, finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  CancelReasonCode,
  OrderActorRole,
  OrderDetailsDto,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '../../../../core/models/api.models';
import { CustomerApiService } from '../../../../core/services/customer-api.service';
import { OrderRealtimeService } from '../../../../core/services/order-realtime.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';

interface StepDefinition {
  status: OrderStatus;
  icon: string;
  ar: string;
  en: string;
}

const DELIVERY_STEPS: readonly StepDefinition[] = [
  { status: 'Placed', icon: 'receipt_long', ar: 'تم الإرسال', en: 'Placed' },
  { status: 'Accepted', icon: 'task_alt', ar: 'قُبل الطلب', en: 'Accepted' },
  { status: 'Preparing', icon: 'soup_kitchen', ar: 'قيد التجهيز', en: 'Preparing' },
  { status: 'ReadyForPickup', icon: 'inventory_2', ar: 'جاهز بالمحل', en: 'Ready' },
  { status: 'PickedUp', icon: 'two_wheeler', ar: 'مع الكابتن', en: 'On the Way' },
  { status: 'Delivered', icon: 'home_pin', ar: 'تم التوصيل', en: 'Delivered' },
];

const PICKUP_STEPS: readonly StepDefinition[] = [
  { status: 'Placed', icon: 'receipt_long', ar: 'تم الإرسال', en: 'Placed' },
  { status: 'Accepted', icon: 'task_alt', ar: 'قُبل الطلب', en: 'Accepted' },
  { status: 'Preparing', icon: 'soup_kitchen', ar: 'قيد التجهيز', en: 'Preparing' },
  { status: 'ReadyForPickup', icon: 'storefront', ar: 'جاهز للاستلام', en: 'Ready at Store' },
  { status: 'Delivered', icon: 'check_circle', ar: 'تم الاستلام', en: 'Picked Up' },
];

interface CancelOption {
  code: CancelReasonCode;
  ar: string;
  en: string;
}

const CUSTOMER_CANCEL_REASONS: readonly CancelOption[] = [
  { code: 'CustomerChangedMind', ar: 'غيرت رأيي أو أرغب بتعديل الطلب', en: 'Changed my mind / want to modify items' },
  { code: 'DuplicateOrder', ar: 'طلب مكرر بالخطأ', en: 'Duplicate order by mistake' },
  { code: 'Other', ar: 'سبب آخر', en: 'Other reason' },
];

@Component({
  selector: 'nawly-customer-order-detail',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, NawlyAppShellPublicComponent],
  template: `
    <nawly-app-shell-public [brandBadge]="i18n.pick('تفاصيل وتتبّع الطلب', 'Order Tracking')">
      <div class="mx-auto max-w-6xl w-full px-4 py-8 sm:px-6 lg:px-8 space-y-6">
        <!-- Breadcrumb -->
        <nav aria-label="Breadcrumb" class="flex items-center gap-2 text-xs font-label font-semibold text-slate-500">
          <a routerLink="/" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('الرئيسية', 'Home') }}
          </a>
          <span aria-hidden="true">/</span>
          <a routerLink="/orders" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('طلباتي', 'My Orders') }}
          </a>
          <span aria-hidden="true">/</span>
          <span class="text-slate-900 font-bold ltr-num">
            {{ order() ? '#' + order()!.orderNumber : i18n.pick('تفاصيل الطلب', 'Order Details') }}
          </span>
        </nav>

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
          <div class="space-y-5">
            <div class="nawly-skeleton h-48 w-full rounded-3xl"></div>
            <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div class="lg:col-span-8 nawly-skeleton h-80 w-full rounded-3xl"></div>
              <div class="lg:col-span-4 nawly-skeleton h-80 w-full rounded-3xl"></div>
            </div>
          </div>
        } @else if (order(); as ord) {
          <!-- Top Hero Banner -->
          <header class="nawly-mesh-hero rounded-3xl p-6 sm:p-8 text-white space-y-5">
            <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div class="space-y-1.5">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="rounded-full bg-white/15 px-3 py-1 text-xs font-code font-bold text-orange-200 ltr-num">
                    #{{ ord.orderNumber }}
                  </span>
                  <span
                    class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-label font-bold"
                    [class]="heroStatusClass(ord.status)"
                  >
                    {{ statusLabel(ord.status) }}
                  </span>
                  @if (realtime.connected() && isLiveStatus(ord.status)) {
                    <span class="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/30 px-2.5 py-0.5 text-[11px] font-label font-bold text-emerald-200">
                      <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping"></span>
                      <span>{{ i18n.pick('تتبع مباشر متصل', 'Live Updates') }}</span>
                    </span>
                  }
                </div>

                <h1 class="text-2xl sm:text-3xl font-headline font-bold">
                  {{ i18n.pick(ord.storeNameAr, ord.storeName) }}
                </h1>

                <p class="text-xs sm:text-sm text-slate-300">
                  {{ i18n.pick('وقت الطلب:', 'Placed:') }}
                  <span class="font-code ltr-num mx-1" dir="ltr">{{ formatCairoTime(ord.placedAt) }}</span>
                  @if (ord.estimatedDeliveryAt && isLiveStatus(ord.status)) {
                    <span class="text-orange-200 font-semibold">
                      · {{ i18n.pick('الوصول المتوقع:', 'Estimated arrival:') }}
                      <span class="font-code ltr-num" dir="ltr">{{ formatCairoTime(ord.estimatedDeliveryAt) }}</span>
                    </span>
                  }
                </p>
              </div>

              <!-- Quick Top Actions -->
              <div class="flex flex-wrap items-center gap-2.5 shrink-0">
                @if (ord.status === 'PendingPayment') {
                  <a
                    [routerLink]="['/orders', ord.id, 'payment']"
                    class="nawly-btn-primary text-xs sm:text-sm"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">credit_card</span>
                    <span>{{ i18n.pick('إتمام الدفع الآن', 'Complete Payment') }}</span>
                  </a>
                }

                @if (ord.status === 'Delivered') {
                  <a
                    [routerLink]="['/orders', ord.id, 'review']"
                    class="nawly-btn-primary text-xs sm:text-sm"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">star</span>
                    <span>{{ i18n.pick('تقييم المتجر والتوصيل', 'Rate Order') }}</span>
                  </a>
                }

                @if (canCancel(ord.status)) {
                  <button
                    type="button"
                    (click)="cancelModalOpen.set(true)"
                    class="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-rose-300/40 bg-rose-500/20 hover:bg-rose-500/30 px-4 py-2 text-xs sm:text-sm font-label font-bold text-rose-100 cursor-pointer"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">cancel</span>
                    <span>{{ i18n.pick('إلغاء الطلب', 'Cancel Order') }}</span>
                  </button>
                }

                <a
                  routerLink="/support/new"
                  [queryParams]="{ orderId: ord.id }"
                  class="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 px-4 py-2 text-xs sm:text-sm font-label font-bold text-white"
                >
                  <span class="material-symbols-outlined text-lg" aria-hidden="true">support_agent</span>
                  <span>{{ i18n.pick('طلب مساعدة', 'Need Help?') }}</span>
                </a>
              </div>
            </div>

            <!-- Visual Progress Stepper (when not Cancelled/Rejected/Failed/PendingPayment) -->
            @if (!isTerminalFailure(ord.status) && ord.status !== 'PendingPayment') {
              <div class="pt-4 border-t border-white/15">
                <ol class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
                  @for (step of progressSteps(); track step.status; let idx = $index) {
                    <li
                      class="rounded-2xl p-3 border flex items-center gap-2.5 transition-all"
                      [class.bg-light-primary]="idx === currentStepIndex()"
                      [class.border-orange-300]="idx === currentStepIndex()"
                      [class.text-white]="idx === currentStepIndex()"
                      [class.bg-emerald-500/25]="idx < currentStepIndex()"
                      [class.border-emerald-400/40]="idx < currentStepIndex()"
                      [class.text-emerald-100]="idx < currentStepIndex()"
                      [class.bg-white/5]="idx > currentStepIndex()"
                      [class.border-white/10]="idx > currentStepIndex()"
                      [class.text-slate-400]="idx > currentStepIndex()"
                    >
                      <span class="material-symbols-outlined text-xl shrink-0" aria-hidden="true">
                        {{ idx < currentStepIndex() ? 'check_circle' : step.icon }}
                      </span>
                      <span class="text-xs font-label font-bold truncate">
                        {{ i18n.pick(step.ar, step.en) }}
                      </span>
                    </li>
                  }
                </ol>
              </div>
            }

            <!-- Terminal Cancellation / Rejection Banner -->
            @if (isTerminalFailure(ord.status)) {
              <div class="rounded-2xl bg-rose-950/60 border border-rose-400/40 p-4 flex items-start gap-3 text-rose-100">
                <span class="material-symbols-outlined text-2xl text-rose-300 shrink-0" aria-hidden="true">info</span>
                <div class="space-y-1 text-sm">
                  <p class="font-headline font-bold">{{ statusLabel(ord.status) }}</p>
                  @if (ord.cancelReasonText || ord.cancelReasonCode) {
                    <p class="text-xs text-rose-200">
                      {{ i18n.pick('السبب:', 'Reason:') }}
                      {{ ord.cancelReasonText || ord.cancelReasonCode }}
                    </p>
                  }
                </div>
              </div>
            }
          </header>

          <!-- Delivery PIN Confirmation Box (Highlighted when courier is on the way or PIN assigned) -->
          @if (ord.deliveryConfirmationCode && ord.fulfilmentType === 'Delivery' && isLiveStatus(ord.status)) {
            <section
              class="rounded-3xl border-2 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              [class.border-light-primary]="ord.status === 'PickedUp'"
              [class.bg-light-primary-container]="ord.status === 'PickedUp'"
              [class.border-amber-300]="ord.status !== 'PickedUp'"
              [class.bg-amber-50]="ord.status !== 'PickedUp'"
            >
              <div class="flex items-start gap-3.5">
                <div class="w-12 h-12 rounded-2xl bg-light-primary text-white flex items-center justify-center shrink-0">
                  <span class="material-symbols-outlined text-2xl" aria-hidden="true">pin</span>
                </div>
                <div class="space-y-1">
                  <h2 class="text-base sm:text-lg font-headline font-bold text-slate-900">
                    {{ i18n.pick('كود تأكيد استلام الطلب (PIN)', 'Delivery Confirmation PIN') }}
                  </h2>
                  <p class="text-xs sm:text-sm text-slate-700">
                    {{
                      i18n.pick(
                        'سلّم هذا الرمز لكابتن التوصيل عند استلام طلبك على الباب لتأكيد التسليم بأمان.',
                        'Share this PIN with your courier only when receiving your order at the door.'
                      )
                    }}
                  </p>
                </div>
              </div>

              <div class="rounded-2xl bg-[#0F1D33] text-white px-6 py-3 text-center shrink-0 shadow-sm">
                <span class="block text-[10px] uppercase font-label font-bold text-orange-300">
                  {{ i18n.pick('رمز الاستلام', 'Delivery PIN') }}
                </span>
                <span class="text-2xl sm:text-3xl font-code font-extrabold tracking-widest ltr-num" dir="ltr">
                  {{ ord.deliveryConfirmationCode }}
                </span>
              </div>
            </section>
          }

          <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <!-- Left Column (8/12): Items + Status Timeline -->
            <div class="lg:col-span-8 space-y-6">
              <!-- Courier Card (when assigned) -->
              @if (ord.courierFirstName) {
                <section class="nawly-card p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
                  <div class="flex items-center gap-3.5">
                    <div class="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                      <span class="material-symbols-outlined text-2xl" aria-hidden="true">sports_motorsports</span>
                    </div>
                    <div>
                      <span class="text-xs font-label font-bold text-emerald-700">
                        {{ i18n.pick('كابتن التوصيل المعيّن لطلبك', 'Assigned Delivery Courier') }}
                      </span>
                      <h2 class="text-lg font-headline font-bold text-slate-900">
                        {{ ord.courierFirstName }}
                      </h2>
                    </div>
                  </div>

                  @if (ord.courierPhone) {
                    <a
                      [href]="'tel:' + ord.courierPhone"
                      class="nawly-btn-outline text-xs sm:text-sm py-2.5 px-4"
                    >
                      <span class="material-symbols-outlined text-lg text-light-primary" aria-hidden="true">call</span>
                      <span class="font-code font-bold ltr-num" dir="ltr">{{ ord.courierPhone }}</span>
                    </a>
                  }
                </section>
              }

              <!-- Ordered Items Card -->
              <section class="nawly-card p-5 sm:p-6 space-y-4">
                <div class="flex items-center justify-between border-b border-slate-100 pb-4">
                  <h2 class="text-lg font-headline font-bold text-slate-900">
                    {{ i18n.pick('أصناف الطلب', 'Ordered Items') }}
                  </h2>
                  <span class="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-code font-bold text-slate-700 ltr-num">
                    {{ ord.items.length }}
                  </span>
                </div>

                <ul class="divide-y divide-slate-100">
                  @for (item of ord.items; track item.id) {
                    <li class="py-3.5 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
                      <div class="space-y-1 min-w-0">
                        <div class="flex items-center gap-2">
                          <span class="inline-flex items-center justify-center min-w-[28px] h-7 rounded-lg bg-light-primary-container text-light-primary font-code font-bold text-xs ltr-num px-1.5">
                            {{ item.quantity }}×
                          </span>
                          <h3 class="text-sm sm:text-base font-headline font-bold text-slate-900">
                            {{ i18n.pick(item.productNameAr, item.productName) }}
                          </h3>
                        </div>

                        @if (item.options && item.options.length > 0) {
                          <div class="flex flex-wrap gap-1.5 ps-9">
                            @for (opt of item.options; track opt.optionName + opt.groupName) {
                              <span class="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-label text-slate-700">
                                {{ i18n.pick(opt.groupNameAr, opt.groupName) }}:
                                {{ i18n.pick(opt.optionNameAr, opt.optionName) }}
                                @if (opt.priceDelta > 0) {
                                  <span class="nawly-price text-light-primary">(+{{ i18n.formatEgp(opt.priceDelta) }})</span>
                                }
                              </span>
                            }
                          </div>
                        }

                        @if (item.note) {
                          <p class="ps-9 text-xs text-slate-500 italic">"{{ item.note }}"</p>
                        }
                      </div>

                      <div class="text-end shrink-0">
                        <p class="text-sm font-headline font-bold text-slate-900 nawly-price">
                          {{ i18n.formatEgp(item.lineTotal) }}
                        </p>
                        <p class="text-[11px] text-slate-500 nawly-price">
                          {{ i18n.formatEgp(item.unitPrice) }} / {{ i18n.pick('وحدة', 'unit') }}
                        </p>
                      </div>
                    </li>
                  }
                </ul>

                @if (ord.customerNote) {
                  <div class="rounded-xl bg-amber-50/75 border border-amber-200 p-3.5 text-xs text-amber-950">
                    <span class="font-bold">{{ i18n.pick('ملاحظة العميل:', 'Customer Note:') }}</span>
                    {{ ord.customerNote }}
                  </div>
                }
              </section>

              <!-- Order Status History Timeline -->
              @if (ord.history && ord.history.length > 0) {
                <section class="nawly-card p-5 sm:p-6 space-y-4">
                  <h2 class="text-lg font-headline font-bold text-slate-900 border-b border-slate-100 pb-3">
                    {{ i18n.pick('السجل الزمني لحالات الطلب', 'Status History Timeline') }}
                  </h2>

                  <ol class="relative border-s-2 border-slate-200 ms-3 space-y-4">
                    @for (entry of ord.history; track entry.at + entry.toStatus) {
                      <li class="ms-5">
                        <span class="absolute -start-[9px] mt-1.5 w-4 h-4 rounded-full bg-light-primary border-2 border-white"></span>
                        <div class="flex flex-wrap items-center justify-between gap-2">
                          <span class="text-sm font-headline font-bold text-slate-900">
                            {{ statusLabel(entry.toStatus) }}
                          </span>
                          <time class="text-xs font-code text-slate-500 ltr-num" dir="ltr">
                            {{ formatCairoTime(entry.at) }}
                          </time>
                        </div>
                        <p class="text-xs text-slate-500 mt-0.5">
                          {{ actorLabel(entry.actorRole) }}
                          @if (entry.reasonText) {
                            — {{ entry.reasonText }}
                          }
                        </p>
                      </li>
                    }
                  </ol>
                </section>
              }
            </div>

            <!-- Right Column (4/12): Price Summary + Delivery Address -->
            <aside class="lg:col-span-4 space-y-6">
              <!-- Financial Breakdown -->
              <section class="nawly-card p-5 sm:p-6 space-y-4">
                <div class="flex items-center justify-between border-b border-slate-100 pb-3">
                  <h2 class="text-base font-headline font-bold text-slate-900">
                    {{ i18n.pick('ملخص الفاتورة والدفع', 'Payment Summary') }}
                  </h2>
                  <span class="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-label font-bold text-slate-700">
                    {{ paymentStatusLabel(ord.paymentStatus) }}
                  </span>
                </div>

                <dl class="space-y-2.5 text-sm">
                  <div class="flex items-center justify-between text-slate-600">
                    <dt>{{ i18n.pick('طريقة الدفع', 'Method') }}</dt>
                    <dd class="font-bold text-slate-900">{{ paymentMethodLabel(ord.paymentMethod) }}</dd>
                  </div>

                  <div class="flex items-center justify-between text-slate-600">
                    <dt>{{ i18n.pick('إجمالي الأصناف', 'Subtotal') }}</dt>
                    <dd class="font-semibold text-slate-900 nawly-price">{{ i18n.formatEgp(ord.subtotal) }}</dd>
                  </div>

                  <div class="flex items-center justify-between text-slate-600">
                    <dt>{{ i18n.pick('رسوم التوصيل', 'Delivery Fee') }}</dt>
                    <dd class="font-semibold text-slate-900 nawly-price">{{ i18n.formatEgp(ord.deliveryFee) }}</dd>
                  </div>

                  @if (ord.serviceFee > 0) {
                    <div class="flex items-center justify-between text-slate-600">
                      <dt>{{ i18n.pick('رسوم الخدمة', 'Service Fee') }}</dt>
                      <dd class="font-semibold text-slate-900 nawly-price">{{ i18n.formatEgp(ord.serviceFee) }}</dd>
                    </div>
                  }

                  @if (ord.taxAmount > 0) {
                    <div class="flex items-center justify-between text-slate-600">
                      <dt>{{ i18n.pick('الضريبة', 'Tax') }}</dt>
                      <dd class="font-semibold text-slate-900 nawly-price">{{ i18n.formatEgp(ord.taxAmount) }}</dd>
                    </div>
                  }

                  @if (ord.discountAmount > 0) {
                    <div class="flex items-center justify-between text-emerald-700 font-bold">
                      <dt>{{ i18n.pick('الخصم', 'Discount') }}</dt>
                      <dd class="nawly-price">- {{ i18n.formatEgp(ord.discountAmount) }}</dd>
                    </div>
                  }

                  @if (ord.cashRounding !== 0) {
                    <div class="flex items-center justify-between text-slate-500 text-xs">
                      <dt>{{ i18n.pick('تقريب نقدي', 'Cash Rounding') }}</dt>
                      <dd class="nawly-price">{{ i18n.formatEgp(ord.cashRounding) }}</dd>
                    </div>
                  }

                  <div class="flex items-center justify-between border-t border-slate-200 pt-3 text-base">
                    <dt class="font-headline font-bold text-slate-900">{{ i18n.pick('الإجمالي', 'Total') }}</dt>
                    <dd class="text-xl font-headline font-extrabold text-light-primary nawly-price">
                      {{ i18n.formatEgp(ord.total) }}
                    </dd>
                  </div>
                </dl>
              </section>

              <!-- Fulfilment / Delivery Address Card -->
              <section class="nawly-card p-5 sm:p-6 space-y-3">
                <div class="flex items-center gap-2 border-b border-slate-100 pb-3">
                  <span class="material-symbols-outlined text-xl text-light-primary" aria-hidden="true">
                    {{ ord.fulfilmentType === 'Pickup' ? 'storefront' : 'location_on' }}
                  </span>
                  <h2 class="text-base font-headline font-bold text-slate-900">
                    {{
                      ord.fulfilmentType === 'Pickup'
                        ? i18n.pick('استلام ذاتي من المتجر', 'Store Self-Pickup')
                        : i18n.pick('بيانات وعنوان التوصيل', 'Delivery Details')
                    }}
                  </h2>
                </div>

                @if (ord.fulfilmentType === 'Pickup') {
                  <p class="text-sm text-slate-700">
                    {{
                      i18n.pick(
                        'يتم استلام الطلب مباشرة من فرع المتجر عند تحول الحالة إلى جاهز للاستلام.',
                        'Collect your order directly from the store counter once marked Ready.'
                      )
                    }}
                  </p>
                } @else {
                  <div class="space-y-2 text-sm">
                    @if (ord.addressLabel || ord.areaName) {
                      <p class="font-headline font-bold text-slate-900">
                        {{ ord.addressLabel }}
                        @if (ord.areaName) {
                          <span class="text-xs font-label font-bold text-light-primary mx-1">({{ ord.areaName }})</span>
                        }
                      </p>
                    }
                    @if (ord.addressDescription) {
                      <p class="text-slate-700 leading-relaxed">{{ ord.addressDescription }}</p>
                    }
                    @if (ord.building || ord.floor || ord.apartment) {
                      <p class="text-xs text-slate-500">
                        @if (ord.building) { {{ ord.building }} }
                        @if (ord.floor) { · {{ i18n.pick('دور', 'Fl') }} {{ ord.floor }} }
                        @if (ord.apartment) { · {{ i18n.pick('شقة', 'Apt') }} {{ ord.apartment }} }
                      </p>
                    }
                    @if (ord.leaveAtDoor) {
                      <p class="inline-flex items-center gap-1 rounded-lg bg-orange-50 px-2.5 py-1 text-xs font-label font-bold text-light-primary">
                        <span class="material-symbols-outlined text-sm" aria-hidden="true">door_front</span>
                        <span>{{ i18n.pick('ترك الطلب عند الباب', 'Leave at door requested') }}</span>
                      </p>
                    }
                    @if (ord.deliveryNotes) {
                      <p class="text-xs text-slate-500">{{ ord.deliveryNotes }}</p>
                    }
                  </div>
                }

                <div class="pt-2 border-t border-slate-100 text-xs text-slate-600 flex items-center justify-between">
                  <span>{{ ord.customerName }}</span>
                  <span class="font-code font-bold ltr-num" dir="ltr">{{ ord.customerPhone }}</span>
                </div>
              </section>
            </aside>
          </div>
        }
      </div>

      <!-- Cancel Order Modal -->
      @if (cancelModalOpen()) {
        <div
          class="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div class="nawly-card max-w-md w-full p-6 space-y-5">
            <div class="flex items-center justify-between">
              <h2 class="text-lg font-headline font-bold text-slate-900">
                {{ i18n.pick('تأكيد إلغاء الطلب', 'Cancel This Order') }}
              </h2>
              <button
                type="button"
                (click)="cancelModalOpen.set(false)"
                class="w-9 h-9 rounded-xl border border-slate-200 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <span class="material-symbols-outlined text-lg" aria-hidden="true">close</span>
              </button>
            </div>

            <div class="space-y-3">
              <label for="cancel-reason" class="nawly-label text-xs">
                {{ i18n.pick('سبب الإلغاء', 'Cancellation Reason') }}
              </label>
              <select
                id="cancel-reason"
                [(ngModel)]="cancelReasonCode"
                class="nawly-select"
              >
                @for (r of cancelReasons; track r.code) {
                  <option [value]="r.code">{{ i18n.pick(r.ar, r.en) }}</option>
                }
              </select>

              <label for="cancel-note" class="nawly-label text-xs">
                {{ i18n.pick('ملاحظة إضافية (اختياري)', 'Additional Note (Optional)') }}
              </label>
              <textarea
                id="cancel-note"
                rows="2"
                [(ngModel)]="cancelReasonText"
                class="nawly-textarea"
              ></textarea>
            </div>

            <div class="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                (click)="cancelModalOpen.set(false)"
                [disabled]="cancelling()"
                class="nawly-btn-outline text-xs sm:text-sm"
              >
                {{ i18n.pick('تراجع', 'Keep Order') }}
              </button>
              <button
                type="button"
                [disabled]="cancelling()"
                (click)="onConfirmCancel()"
                class="min-h-[48px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 px-5 py-2.5 text-xs sm:text-sm font-label font-bold text-white cursor-pointer disabled:opacity-50"
              >
                {{
                  cancelling()
                    ? i18n.pick('جاري الإلغاء...', 'Cancelling...')
                    : i18n.pick('تأكيد إلغاء الطلب', 'Confirm Cancel')
                }}
              </button>
            </div>
          </div>
        </div>
      }
    </nawly-app-shell-public>
  `,
})
export class CustomerOrderDetailComponent implements OnInit, OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly realtime = inject(OrderRealtimeService);
  private readonly customerApi = inject(CustomerApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(ToastService);

  protected readonly order = signal<OrderDetailsDto | null>(null);
  protected readonly loading = signal(false);
  protected readonly errorBanner = signal<string | null>(null);

  protected readonly cancelModalOpen = signal(false);
  protected readonly cancelling = signal(false);
  protected cancelReasonCode: CancelReasonCode = 'CustomerChangedMind';
  protected cancelReasonText = '';
  protected readonly cancelReasons = CUSTOMER_CANCEL_REASONS;

  private orderId = '';
  private subs = new Subscription();

  protected readonly progressSteps = computed(() =>
    this.order()?.fulfilmentType === 'Pickup' ? PICKUP_STEPS : DELIVERY_STEPS,
  );

  protected readonly currentStepIndex = computed(() => {
    const status = this.order()?.status;
    if (!status) return 0;
    const steps = this.progressSteps();
    const idx = steps.findIndex((s) => s.status === status);
    return idx >= 0 ? idx : 0;
  });

  ngOnInit(): void {
    this.subs.add(
      this.route.paramMap.subscribe((params) => {
        const nextId = params.get('id') ?? '';
        if (this.orderId && this.orderId !== nextId) {
          void this.realtime.unwatchOrder(this.orderId);
        }
        this.orderId = nextId;
        if (this.orderId) {
          this.loadOrder();
          void this.realtime.watchOrder(this.orderId);
        }
      }),
    );

    this.subs.add(
      this.realtime.orderStatusChanged$.subscribe((evt) => {
        if (evt.orderId !== this.orderId) return;
        this.order.update((curr) =>
          curr
            ? {
                ...curr,
                status: evt.status,
                estimatedDeliveryAt: evt.estimatedDeliveryAt ?? curr.estimatedDeliveryAt,
              }
            : curr,
        );
        this.toast.info(
          this.i18n.pick(
            `تحديث حالة الطلب: ${this.statusLabel(evt.status)}`,
            `Order status updated: ${this.statusLabel(evt.status)}`,
          ),
        );
        // Refresh full details quietly to sync timeline & delivery PIN
        this.customerApi.getOrderDetails(this.orderId).subscribe({
          next: (fresh) => this.order.set(fresh),
          error: () => {},
        });
      }),
    );

    this.subs.add(
      this.realtime.courierAssigned$.subscribe((evt) => {
        if (evt.orderId !== this.orderId) return;
        this.order.update((curr) =>
          curr
            ? {
                ...curr,
                courierFirstName: evt.courierFirstName,
                courierPhone: evt.maskedPhone,
              }
            : curr,
        );
        this.toast.info(
          this.i18n.pick(
            `تم تعيين الكابتن ${evt.courierFirstName} لتوصيل طلبك.`,
            `Courier ${evt.courierFirstName} has been assigned to your order.`,
          ),
        );
      }),
    );
  }

  ngOnDestroy(): void {
    if (this.orderId) {
      void this.realtime.unwatchOrder(this.orderId);
    }
    this.subs.unsubscribe();
  }

  protected loadOrder(): void {
    if (!this.orderId) return;
    this.loading.set(true);
    this.errorBanner.set(null);

    this.customerApi
      .getOrderDetails(this.orderId)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (data) => this.order.set(data),
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected canCancel(status: OrderStatus): boolean {
    return status === 'Placed' || status === 'PendingPayment';
  }

  protected isLiveStatus(status: OrderStatus): boolean {
    return (
      status === 'Placed' ||
      status === 'Accepted' ||
      status === 'Preparing' ||
      status === 'ReadyForPickup' ||
      status === 'PickedUp'
    );
  }

  protected isTerminalFailure(status: OrderStatus): boolean {
    return status === 'Cancelled' || status === 'Rejected' || status === 'Failed';
  }

  protected onConfirmCancel(): void {
    if (!this.orderId || this.cancelling()) return;
    this.cancelling.set(true);

    this.customerApi
      .cancelOrder(this.orderId, {
        reasonCode: this.cancelReasonCode,
        reasonText: this.cancelReasonText.trim() || null,
      })
      .pipe(finalize(() => this.cancelling.set(false)))
      .subscribe({
        next: (updated) => {
          this.order.set(updated);
          this.cancelModalOpen.set(false);
          this.toast.info(this.i18n.pick('تم إلغاء الطلب بنجاح.', 'Order has been cancelled.'));
        },
        error: (err: unknown) => {
          this.cancelModalOpen.set(false);
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected statusLabel(status: OrderStatus): string {
    switch (status) {
      case 'PendingPayment':
        return this.i18n.pick('بانتظار إتمام الدفع الإلكتروني', 'Pending Payment');
      case 'Placed':
        return this.i18n.pick('تم إرسال الطلب للمتجر', 'Order Placed');
      case 'Accepted':
        return this.i18n.pick('قبل المتجر الطلب', 'Store Accepted');
      case 'Preparing':
        return this.i18n.pick('جاري تجهيز طلبك', 'Preparing Order');
      case 'ReadyForPickup':
        return this.i18n.pick('الطلب جاهز بالمتجر', 'Ready for Pickup');
      case 'PickedUp':
        return this.i18n.pick('الكابتن في الطريق إليك', 'Out for Delivery');
      case 'Delivered':
        return this.i18n.pick('تم التسليم بنجاح', 'Delivered');
      case 'Rejected':
        return this.i18n.pick('اعتذر المتجر عن قبول الطلب', 'Rejected by Store');
      case 'Cancelled':
        return this.i18n.pick('تم إلغاء الطلب', 'Order Cancelled');
      case 'Failed':
        return this.i18n.pick('تعذّر إتمام التوصيل', 'Delivery Failed');
    }
  }

  protected heroStatusClass(status: OrderStatus): string {
    if (status === 'Delivered') return 'bg-emerald-500 text-white';
    if (this.isTerminalFailure(status)) return 'bg-rose-500 text-white';
    if (status === 'PendingPayment') return 'bg-amber-400 text-[#0F1D33]';
    return 'bg-light-primary text-white';
  }

  protected paymentMethodLabel(method: PaymentMethod): string {
    switch (method) {
      case 'Cash':
        return this.i18n.pick('كاش عند الاستلام', 'Cash on Delivery');
      case 'Card':
        return this.i18n.pick('بطاقة بنكية', 'Bank Card');
      case 'Wallet':
        return this.i18n.pick('محفظة إلكترونية', 'Mobile Wallet');
    }
  }

  protected paymentStatusLabel(status: PaymentStatus): string {
    switch (status) {
      case 'Paid':
      case 'Captured':
        return this.i18n.pick('مدفوع', 'Paid');
      case 'Pending':
      case 'Authorized':
        return this.i18n.pick('قيد المعالجة', 'Pending');
      case 'Failed':
        return this.i18n.pick('فشل الدفع', 'Failed');
      case 'Refunded':
      case 'PartiallyRefunded':
        return this.i18n.pick('مسترد', 'Refunded');
      default:
        return this.i18n.pick('الدفع عند الاستلام', 'Unpaid / COD');
    }
  }

  protected actorLabel(role: OrderActorRole): string {
    switch (role) {
      case 'Customer':
        return this.i18n.pick('بواسطة العميل', 'By Customer');
      case 'Store':
        return this.i18n.pick('بواسطة المتجر', 'By Store');
      case 'Courier':
        return this.i18n.pick('بواسطة كابتن التوصيل', 'By Courier');
      case 'Admin':
        return this.i18n.pick('بواسطة إدارة نوى', 'By NAWA Operations');
      case 'System':
        return this.i18n.pick('تلقائياً من النظام', 'System');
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
