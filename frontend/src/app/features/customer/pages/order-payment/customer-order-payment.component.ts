import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  InitiatePaymentResponseDto,
  OrderDetailsDto,
  PaymentDto,
  PaymentStatus,
} from '../../../../core/models/api.models';
import { CustomerApiService } from '../../../../core/services/customer-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';

@Component({
  selector: 'nawly-customer-order-payment',
  standalone: true,
  imports: [CommonModule, RouterLink, NawlyAppShellPublicComponent],
  template: `
    <nawly-app-shell-public [brandBadge]="i18n.pick('الدفع الإلكتروني', 'Online Payment')">
      <div class="mx-auto max-w-3xl w-full px-4 py-8 sm:px-6 lg:px-8 space-y-6">
        <!-- Breadcrumb -->
        <nav aria-label="Breadcrumb" class="flex items-center gap-2 text-xs font-label font-semibold text-slate-500">
          <a routerLink="/" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('الرئيسية', 'Home') }}
          </a>
          <span aria-hidden="true">/</span>
          <a routerLink="/orders" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('طلباتي', 'My Orders') }}
          </a>
          @if (orderId) {
            <span aria-hidden="true">/</span>
            <a [routerLink]="['/orders', orderId]" class="hover:text-light-primary transition-colors ltr-num">
              {{ order() ? '#' + order()!.orderNumber : orderId.slice(0, 8) }}
            </a>
          }
          <span aria-hidden="true">/</span>
          <span class="text-slate-900 font-bold">
            {{ i18n.pick('الدفع الإلكتروني', 'Payment') }}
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
          <div class="nawly-skeleton h-80 w-full rounded-3xl"></div>
        } @else if (order(); as ord) {
          <section class="nawly-card p-6 sm:p-8 space-y-6">
            <!-- Header -->
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-5">
              <div class="flex items-center gap-3.5">
                <div class="w-14 h-14 rounded-2xl bg-light-primary-container text-light-primary flex items-center justify-center shrink-0">
                  <span class="material-symbols-outlined text-3xl" aria-hidden="true">lock</span>
                </div>
                <div>
                  <span class="text-xs font-code font-bold text-light-primary ltr-num">#{{ ord.orderNumber }}</span>
                  <h1 class="text-xl sm:text-2xl font-headline font-bold text-slate-900">
                    {{ i18n.pick('الدفع الإلكتروني الآمن', 'Secure Online Payment') }}
                  </h1>
                  <p class="text-xs sm:text-sm text-slate-600">
                    {{ i18n.pick(ord.storeNameAr, ord.storeName) }}
                  </p>
                </div>
              </div>

              <div class="sm:text-end">
                <span class="text-xs text-slate-500 block">{{ i18n.pick('المبلغ المستحق', 'Amount Due') }}</span>
                <span class="text-2xl font-headline font-extrabold text-light-primary nawly-price">
                  {{ i18n.formatEgp(ord.total) }}
                </span>
              </div>
            </div>

            <!-- Current Payment Status Card -->
            @if (payment(); as pay) {
              <div class="rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:p-5 space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="text-sm font-headline font-bold text-slate-900">
                    {{ i18n.pick('حالة معاملة الدفع الحالية', 'Current Payment Record') }}
                  </span>
                  <span
                    class="rounded-full border px-3 py-0.5 text-xs font-label font-bold"
                    [class]="paymentBadgeClass(pay.status)"
                  >
                    {{ paymentStatusLabel(pay.status) }}
                  </span>
                </div>

                <dl class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <dt class="text-slate-500">{{ i18n.pick('مزود الدفع', 'Provider') }}</dt>
                    <dd class="font-code font-bold text-slate-900 mt-0.5">{{ pay.provider }} ({{ pay.method }})</dd>
                  </div>
                  <div>
                    <dt class="text-slate-500">{{ i18n.pick('تاريخ البدء', 'Initiated At') }}</dt>
                    <dd class="font-code font-bold text-slate-900 mt-0.5 ltr-num" dir="ltr">
                      {{ formatCairoTime(pay.initiatedAt) }}
                    </dd>
                  </div>
                  @if (pay.providerTransactionId) {
                    <div class="sm:col-span-2">
                      <dt class="text-slate-500">{{ i18n.pick('رقم العملية المرجعي', 'Transaction Reference') }}</dt>
                      <dd class="font-code font-semibold text-slate-800 mt-0.5 ltr-num" dir="ltr">
                        {{ pay.providerTransactionId }}
                      </dd>
                    </div>
                  }
                  @if (pay.failureCode) {
                    <div class="sm:col-span-2 text-rose-700 font-semibold">
                      {{ i18n.pick('رمز عدم الاكتمال:', 'Failure Code:') }} {{ pay.failureCode }}
                    </div>
                  }
                </dl>
              </div>
            } @else {
              <div class="rounded-2xl border border-amber-200 bg-amber-50/75 p-4 text-sm text-amber-950 flex items-start gap-3">
                <span class="material-symbols-outlined text-xl text-amber-700 shrink-0 mt-0.5" aria-hidden="true">info</span>
                <span>
                  {{
                    i18n.pick(
                      'لم يتم بدء جلسة الدفع الإلكتروني لهذا الطلب بعد. اضغط على زر بدء الدفع بالأسفل لإنشاء رابط الدفع الآمن.',
                      'No online payment session has been initiated for this order yet. Click below to generate your secure payment link.'
                    )
                  }}
                </span>
              </div>
            }

            <!-- Initiated Session Result -->
            @if (initiatedSession(); as session) {
              <div class="rounded-2xl border-2 border-emerald-300 bg-emerald-50/80 p-5 space-y-4">
                <div class="flex items-start gap-3">
                  <span class="material-symbols-outlined text-2xl text-emerald-700 shrink-0" aria-hidden="true">verified</span>
                  <div class="space-y-1">
                    <h2 class="text-base font-headline font-bold text-emerald-950">
                      {{ i18n.pick('تم تجهيز بوابة الدفع بنجاح', 'Payment Session Ready') }}
                    </h2>
                    <p class="text-xs text-emerald-900">
                      {{ i18n.pick('مزود الخدمة:', 'Provider:') }}
                      <strong class="font-code">{{ session.provider }}</strong>
                      · {{ i18n.pick('ينتهي الرابط:', 'Expires:') }}
                      <span class="font-code ltr-num" dir="ltr">{{ formatCairoTime(session.expiresAt) }}</span>
                    </p>
                  </div>
                </div>

                @if (session.redirectUrl) {
                  <a
                    [href]="session.redirectUrl"
                    class="nawly-btn-primary w-full text-center"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">open_in_new</span>
                    <span>{{ i18n.pick('الانتقال لبوابة الدفع لإتمام العملية', 'Proceed to Payment Gateway') }}</span>
                  </a>
                }
              </div>
            }

            <!-- Actions -->
            <div class="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100">
              <a [routerLink]="['/orders', ord.id]" class="nawly-btn-outline">
                <span class="material-symbols-outlined text-lg" aria-hidden="true">
                  {{ i18n.isRtl() ? 'arrow_forward' : 'arrow_back' }}
                </span>
                <span>{{ i18n.pick('العودة لتفاصيل الطلب', 'Back to Order Details') }}</span>
              </a>

              <div class="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  [disabled]="loading()"
                  (click)="loadOrderAndPayment()"
                  class="nawly-btn-outline text-xs sm:text-sm"
                >
                  <span class="material-symbols-outlined text-base" aria-hidden="true">sync</span>
                  <span>{{ i18n.pick('تحديث الحالة', 'Check Status') }}</span>
                </button>

                @if (canInitiateOrRetry(ord)) {
                  <button
                    type="button"
                    [disabled]="initiating()"
                    (click)="onInitiatePayment()"
                    class="nawly-btn-primary"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">credit_card</span>
                    <span>
                      {{
                        initiating()
                          ? i18n.pick('جاري تجهيز الدفع...', 'Initiating...')
                          : payment()
                            ? i18n.pick('إعادة محاولة الدفع الإلكتروني', 'Retry Online Payment')
                            : i18n.pick('بدء الدفع الإلكتروني الآن', 'Start Online Payment')
                      }}
                    </span>
                  </button>
                }
              </div>
            </div>
          </section>
        }
      </div>
    </nawly-app-shell-public>
  `,
})
export class CustomerOrderPaymentComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly customerApi = inject(CustomerApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(ToastService);

  protected readonly order = signal<OrderDetailsDto | null>(null);
  protected readonly payment = signal<PaymentDto | null>(null);
  protected readonly initiatedSession = signal<InitiatePaymentResponseDto | null>(null);
  protected readonly loading = signal(false);
  protected readonly initiating = signal(false);
  protected readonly errorBanner = signal<string | null>(null);

  protected orderId = '';

  ngOnInit(): void {
    this.orderId = this.route.snapshot.paramMap.get('id') ?? '';
    if (this.orderId) {
      this.loadOrderAndPayment();
    }
  }

  protected loadOrderAndPayment(): void {
    if (!this.orderId) return;
    this.loading.set(true);
    this.errorBanner.set(null);

    this.customerApi
      .getOrderDetails(this.orderId)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (ord) => {
          this.order.set(ord);
        },
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });

    this.customerApi.getPaymentByOrder(this.orderId).subscribe({
      next: (pay) => {
        this.payment.set(pay);
      },
      error: (err: unknown) => {
        // 404 is expected if online payment has not been initiated yet
        if (err instanceof HttpErrorResponse && err.status === 404) {
          this.payment.set(null);
          return;
        }
        this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
      },
    });
  }

  protected canInitiateOrRetry(ord: OrderDetailsDto): boolean {
    if (ord.paymentMethod === 'Cash') return false;
    const payStatus = this.payment()?.status ?? ord.paymentStatus;
    if (payStatus === 'Paid' || payStatus === 'Captured') return false;
    if (ord.status === 'Cancelled' || ord.status === 'Rejected') return false;
    return true;
  }

  protected onInitiatePayment(): void {
    if (!this.orderId || this.initiating()) return;
    this.initiating.set(true);
    this.errorBanner.set(null);

    this.customerApi
      .initiatePayment(this.orderId)
      .pipe(finalize(() => this.initiating.set(false)))
      .subscribe({
        next: (res) => {
          this.initiatedSession.set(res);
          this.toast.success(
            this.i18n.pick('تم إنشاء جلسة الدفع الإلكتروني بنجاح.', 'Payment session initiated.'),
          );
          // Refresh payment record in background
          this.customerApi.getPaymentByOrder(this.orderId).subscribe({
            next: (pay) => this.payment.set(pay),
            error: () => {},
          });
        },
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected paymentStatusLabel(status: PaymentStatus): string {
    switch (status) {
      case 'Paid':
      case 'Captured':
        return this.i18n.pick('تم السداد بنجاح', 'Paid');
      case 'Pending':
      case 'Authorized':
        return this.i18n.pick('بانتظار إتمام الدفع', 'Pending');
      case 'Failed':
        return this.i18n.pick('فشلت المحاولة', 'Failed');
      case 'Cancelled':
        return this.i18n.pick('ملغاة', 'Cancelled');
      case 'Refunded':
      case 'PartiallyRefunded':
        return this.i18n.pick('تم الاسترداد', 'Refunded');
      default:
        return this.i18n.pick('غير مدفوع بعد', 'Unpaid');
    }
  }

  protected paymentBadgeClass(status: PaymentStatus): string {
    if (status === 'Paid' || status === 'Captured') {
      return 'bg-emerald-50 border-emerald-200 text-emerald-800';
    }
    if (status === 'Failed' || status === 'Cancelled') {
      return 'bg-rose-50 border-rose-200 text-rose-800';
    }
    return 'bg-amber-50 border-amber-200 text-amber-800';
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
