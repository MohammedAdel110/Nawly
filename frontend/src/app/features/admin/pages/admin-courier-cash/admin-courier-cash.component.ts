import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { CourierCashSummaryDto } from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';
import { formatDateTime } from '../../utils/admin-format.util';

@Component({
  selector: 'nawly-admin-courier-cash',
  standalone: true,
  imports: [FormsModule, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="مطابقة تحصيل المناديب النقدي (COD)"
      titleEn="Courier COD Cash Reconciliation"
      subtitleAr="مراجعة العهدة النقدية لدى كباتن التوصيل وتسجيل توريد التحصيل."
      subtitleEn="Monitor courier cash on hand and record verified cash handovers."
    >
      <button
        shellActions
        type="button"
        class="nawly-btn-outline"
        [disabled]="loading()"
        (click)="loadSummaries()"
      >
        <span class="material-symbols-outlined text-lg" aria-hidden="true">refresh</span>
        <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
      </button>

      @if (reconcileTarget(); as target) {
        <section class="nawly-card border-2 border-light-primary p-5 sm:p-6 space-y-4">
          <div class="flex items-center justify-between pb-3 border-b border-slate-100">
            <h2 class="text-base font-headline font-bold text-slate-900">
              {{ i18n.pick('توريد ومطابقة عهدة الكابتن:', 'Reconcile Cash for:') }} {{ target.courierName }}
            </h2>
            <button type="button" (click)="reconcileTarget.set(null)" class="text-xs font-bold text-slate-500 cursor-pointer">
              {{ i18n.dict().close }}
            </button>
          </div>

          <form (ngSubmit)="submitReconcile()" class="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
            <div>
              <label for="rec-amount" class="nawly-label">{{ i18n.pick('المبلغ المستلم (ج.م)', 'Amount Received') }}</label>
              <input id="rec-amount" name="amountReceived" type="number" step="0.5" min="0.5" required [(ngModel)]="amountReceived" class="nawly-input ltr-num" dir="ltr" />
            </div>
            <div>
              <label for="rec-ref" class="nawly-label">{{ i18n.pick('رقم الإيصال', 'Receipt Ref') }}</label>
              <input id="rec-ref" name="receiptReference" type="text" required [(ngModel)]="receiptReference" class="nawly-input" />
            </div>
            <div>
              <label for="rec-note" class="nawly-label">{{ i18n.pick('ملاحظة (اختياري)', 'Note') }}</label>
              <input id="rec-note" name="note" type="text" [(ngModel)]="note" class="nawly-input" />
            </div>
            <button type="submit" [disabled]="reconciling()" class="nawly-btn-primary">
              {{ reconciling() ? i18n.dict().loading : i18n.pick('تأكيد التوريد', 'Reconcile') }}
            </button>
          </form>
        </section>
      }

      @if (loading()) {
        <div class="nawly-skeleton h-64 w-full rounded-2xl"></div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-banner-error">{{ err }}</div>
      } @else if (summaries().length === 0) {
        <div class="nawly-card p-10 text-center text-sm text-slate-500">
          {{ i18n.pick('لا توجد بيانات عهد نقدية حالياً.', 'No courier cash summaries available.') }}
        </div>
      } @else {
        <div class="nawly-card overflow-hidden">
          <div class="overflow-x-auto">
            <table class="w-full text-sm text-start">
              <thead class="bg-slate-50 border-b border-slate-200 text-xs font-label font-bold text-slate-600">
                <tr>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الكابتن', 'Courier') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('العهدة النقدية الحالية', 'Cash on Hand') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('طلبات غير مسواة', 'Unreconciled Orders') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('آخر مطابقة', 'Last Reconciled') }}</th>
                  <th class="py-3.5 px-4 text-end">{{ i18n.pick('إجراء', 'Action') }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                @for (row of summaries(); track row.courierId) {
                  <tr>
                    <td class="py-3.5 px-4 font-headline font-bold text-[#0F1D33]">{{ row.courierName }}</td>
                    <td class="py-3.5 px-4 font-headline font-bold text-amber-700 nawly-price">{{ i18n.formatEgp(row.cashOnHand) }}</td>
                    <td class="py-3.5 px-4 ltr-num">{{ row.unreconciledCashOrdersCount }}</td>
                    <td class="py-3.5 px-4 text-xs text-slate-500 ltr-num">{{ fmtDate(row.lastReconciledAt) }}</td>
                    <td class="py-3.5 px-4 text-end">
                      <button
                        type="button"
                        (click)="openReconcile(row)"
                        class="min-h-[36px] px-3 py-1 rounded-xl bg-[#0F1D33] hover:bg-[#1A2F50] text-white text-xs font-label font-bold cursor-pointer"
                      >
                        {{ i18n.pick('توريد كاش', 'Reconcile') }}
                      </button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminCourierCashComponent implements OnInit {
  private readonly adminApi = inject(AdminApiService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly summaries = signal<CourierCashSummaryDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly reconciling = signal(false);
  protected readonly errorMsg = signal<string | null>(null);
  protected readonly reconcileTarget = signal<CourierCashSummaryDto | null>(null);

  protected amountReceived = 0;
  protected receiptReference = '';
  protected note = '';

  ngOnInit(): void {
    this.loadSummaries();
  }

  protected fmtDate(iso: string | null | undefined): string {
    return formatDateTime(iso, this.i18n.locale());
  }

  protected loadSummaries(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getCourierCashSummaries()
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (rows) => this.summaries.set(rows ?? []),
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected openReconcile(row: CourierCashSummaryDto): void {
    this.reconcileTarget.set(row);
    this.amountReceived = Math.max(0, row.cashOnHand);
    this.receiptReference = '';
    this.note = '';
  }

  protected submitReconcile(): void {
    const target = this.reconcileTarget();
    if (!target || this.amountReceived <= 0 || !this.receiptReference.trim()) return;

    this.reconciling.set(true);
    this.adminApi
      .reconcileCourierCash({
        courierId: target.courierId,
        amountReceived: Number(this.amountReceived),
        receiptReference: this.receiptReference.trim(),
        note: this.note.trim() || null,
      })
      .pipe(finalize(() => this.reconciling.set(false)))
      .subscribe({
        next: () => {
          this.toast.success(this.i18n.pick('تم تسجيل توريد العهدة بنجاح.', 'Courier cash reconciled.'));
          this.reconcileTarget.set(null);
          this.loadSummaries();
        },
        error: (err) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
