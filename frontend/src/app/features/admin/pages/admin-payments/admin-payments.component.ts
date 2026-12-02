import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { PaymentDto, PaymentStatus } from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';
import { formatDateTime, paymentStatusMeta } from '../../utils/admin-format.util';

const PAYMENT_STATUSES: readonly PaymentStatus[] = [
  'Paid',
  'Captured',
  'Authorized',
  'Pending',
  'Unpaid',
  'Failed',
  'Cancelled',
  'Refunded',
  'PartiallyRefunded',
];

@Component({
  selector: 'nawly-admin-payments',
  standalone: true,
  imports: [FormsModule, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="معاملات الدفع والمبالغ المستردة"
      titleEn="Payment Transactions & Refunds"
      subtitleAr="مراجعة معاملات الدفع الإلكتروني وتنفيذ عمليات الاسترداد الكلي أو الجزئي."
      subtitleEn="Monitor payment transactions and process full or partial refunds."
    >
      <button
        shellActions
        type="button"
        class="nawly-btn-outline"
        [disabled]="loading()"
        (click)="loadPayments()"
      >
        <span class="material-symbols-outlined text-lg" aria-hidden="true">refresh</span>
        <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
      </button>

      <section class="nawly-card p-4 sm:p-5 flex flex-wrap items-end gap-4">
        <div class="w-full sm:w-72">
          <label for="pay-status" class="nawly-label">{{ i18n.pick('تصفية حسب حالة الدفع', 'Filter by Payment Status') }}</label>
          <select
            id="pay-status"
            name="statusFilter"
            [(ngModel)]="statusFilter"
            (ngModelChange)="applyFilter()"
            class="nawly-select"
          >
            <option value="">{{ i18n.pick('كل الحالات', 'All Statuses') }}</option>
            @for (st of statuses; track st) {
              <option [value]="st">{{ i18n.pick(payBadge(st).ar, payBadge(st).en) }}</option>
            }
          </select>
        </div>
      </section>

      @if (refundTarget(); as target) {
        <section class="nawly-card border-2 border-light-primary p-5 sm:p-6 space-y-4">
          <div class="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <h2 class="text-base font-headline font-bold text-[#0F1D33]">
              {{ i18n.pick('تنفيذ استرداد مبلغ للطلب', 'Process Payment Refund') }}
              <span class="font-code text-xs text-slate-500 ms-1" dir="ltr">{{ target.orderId }}</span>
            </h2>
            <button type="button" (click)="refundTarget.set(null)" class="text-xs font-bold text-slate-500 hover:underline cursor-pointer">
              {{ i18n.dict().close }}
            </button>
          </div>

          <form (ngSubmit)="submitRefund()" class="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
            <div>
              <label for="refund-amount" class="nawly-label">{{ i18n.pick('المبلغ المسترد (ج.م)', 'Refund Amount (EGP)') }}</label>
              <input
                id="refund-amount"
                name="refundAmount"
                type="number"
                step="0.5"
                min="0.5"
                [max]="target.remainingRefundable"
                required
                [(ngModel)]="refundAmount"
                class="nawly-input ltr-num"
                dir="ltr"
              />
            </div>

            <div>
              <label for="refund-reason" class="nawly-label">{{ i18n.pick('سبب الاسترداد', 'Reason Code') }}</label>
              <input
                id="refund-reason"
                name="refundReason"
                type="text"
                required
                [(ngModel)]="refundReason"
                class="nawly-input"
              />
            </div>

            <button type="submit" [disabled]="refunding()" class="nawly-btn-primary">
              {{ refunding() ? i18n.dict().loading : i18n.pick('تأكيد الاسترداد', 'Issue Refund') }}
            </button>
          </form>
        </section>
      }

      @if (loading()) {
        <div class="space-y-3">
          @for (n of [1, 2, 3, 4]; track n) {
            <div class="nawly-skeleton h-16 w-full rounded-2xl"></div>
          }
        </div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-card p-6 space-y-4">
          <div class="nawly-banner-error" role="alert">
            <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
            <span>{{ err }}</span>
          </div>
          <button type="button" class="nawly-btn-primary" (click)="loadPayments()">{{ i18n.dict().retry }}</button>
        </div>
      } @else if (payments().length === 0) {
        <div class="nawly-card p-10 text-center text-sm text-slate-500">
          {{ i18n.pick('لا توجد معاملات دفع مسجلة.', 'No payment transactions found.') }}
        </div>
      } @else {
        <div class="nawly-card overflow-hidden">
          <div class="overflow-x-auto">
            <table class="w-full text-sm text-start border-collapse">
              <thead class="bg-slate-50 border-b border-slate-200 text-xs font-label font-bold text-slate-600">
                <tr>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('البوابة / الطريقة', 'Provider / Method') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الحالة', 'Status') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('المبلغ', 'Amount') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('المتاح للاسترداد', 'Remaining') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('التاريخ', 'Initiated At') }}</th>
                  <th class="py-3.5 px-4 text-end">{{ i18n.pick('إجراء', 'Action') }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                @for (p of payments(); track p.id) {
                  <tr class="hover:bg-slate-50/80">
                    <td class="py-3.5 px-4">
                      <span class="font-headline font-bold text-[#0F1D33]">{{ p.provider }}</span>
                      <span class="block text-xs text-slate-500">{{ p.method }}</span>
                    </td>
                    <td class="py-3.5 px-4">
                      <span class="inline-flex px-2.5 py-0.5 rounded-full text-xs font-label font-bold border" [class]="payBadge(p.status).classes">
                        {{ i18n.pick(payBadge(p.status).ar, payBadge(p.status).en) }}
                      </span>
                    </td>
                    <td class="py-3.5 px-4 font-headline font-bold nawly-price">{{ i18n.formatEgp(p.amount) }}</td>
                    <td class="py-3.5 px-4 font-code text-slate-700 nawly-price">{{ i18n.formatEgp(p.remainingRefundable) }}</td>
                    <td class="py-3.5 px-4 text-xs text-slate-500 ltr-num">{{ fmtDate(p.initiatedAt) }}</td>
                    <td class="py-3.5 px-4 text-end">
                      @if (p.remainingRefundable > 0 && (p.status === 'Paid' || p.status === 'Captured' || p.status === 'PartiallyRefunded')) {
                        <button
                          type="button"
                          (click)="openRefund(p)"
                          class="min-h-[36px] px-3 py-1 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-label font-bold cursor-pointer"
                        >
                          {{ i18n.pick('استرداد', 'Refund') }}
                        </button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>

          <div class="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span class="ltr-num">{{ totalCount() }} {{ i18n.pick('معاملة', 'records') }} — {{ pageIndex() }} / {{ totalPages() }}</span>
            <div class="flex gap-2">
              <button type="button" class="nawly-btn-outline !min-h-[36px] !py-1 !px-3 text-xs" [disabled]="pageIndex() <= 1" (click)="goPage(pageIndex() - 1)">
                {{ i18n.dict().back }}
              </button>
              <button type="button" class="nawly-btn-outline !min-h-[36px] !py-1 !px-3 text-xs" [disabled]="pageIndex() >= totalPages()" (click)="goPage(pageIndex() + 1)">
                {{ i18n.dict().next }}
              </button>
            </div>
          </div>
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminPaymentsComponent implements OnInit {
  private readonly adminApi = inject(AdminApiService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly statuses = PAYMENT_STATUSES;
  protected statusFilter: PaymentStatus | '' = '';
  protected readonly pageIndex = signal(1);
  protected readonly pageSize = 20;
  protected readonly totalCount = signal(0);
  protected readonly payments = signal<PaymentDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly refunding = signal(false);
  protected readonly errorMsg = signal<string | null>(null);

  protected readonly refundTarget = signal<PaymentDto | null>(null);
  protected refundAmount = 0;
  protected refundReason = 'CustomerRequest';

  protected readonly totalPages = computed(() => Math.max(1, Math.ceil(this.totalCount() / this.pageSize)));
  protected readonly payBadge = paymentStatusMeta;

  ngOnInit(): void {
    this.loadPayments();
  }

  protected fmtDate(iso: string): string {
    return formatDateTime(iso, this.i18n.locale());
  }

  protected applyFilter(): void {
    this.pageIndex.set(1);
    this.loadPayments();
  }

  protected goPage(p: number): void {
    this.pageIndex.set(p);
    this.loadPayments();
  }

  protected loadPayments(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getPayments({
        status: this.statusFilter || null,
        pageIndex: this.pageIndex(),
        pageSize: this.pageSize,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => {
          this.payments.set(res.data ?? []);
          this.totalCount.set(res.totalCount ?? 0);
        },
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected openRefund(p: PaymentDto): void {
    this.refundTarget.set(p);
    this.refundAmount = p.remainingRefundable;
    this.refundReason = 'CustomerRequest';
  }

  protected submitRefund(): void {
    const target = this.refundTarget();
    if (!target || this.refundAmount <= 0 || !this.refundReason.trim()) return;

    this.refunding.set(true);
    this.adminApi
      .requestRefund(target.id, {
        amount: Number(this.refundAmount),
        reasonCode: this.refundReason.trim(),
      })
      .pipe(finalize(() => this.refunding.set(false)))
      .subscribe({
        next: () => {
          this.toast.success(this.i18n.pick('تم تسجيل طلب الاسترداد بنجاح.', 'Refund processed.'));
          this.refundTarget.set(null);
          this.loadPayments();
        },
        error: (err) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
