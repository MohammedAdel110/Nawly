import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { LedgerAccountType, LedgerEntryDto } from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';
import { formatDateTime } from '../../utils/admin-format.util';

@Component({
  selector: 'nawly-admin-ledger',
  standalone: true,
  imports: [FormsModule, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="مستكشف القيود المالية والدفتر المحاسبي"
      titleEn="Financial Ledger Explorer"
      subtitleAr="استعراض حركات الدائن والمدين للمنصة والمتاجر والمناديب والعملاء."
      subtitleEn="Inspect immutable double-entry ledger records across platform, store, courier, and customer accounts."
    >
      <button
        shellActions
        type="button"
        class="nawly-btn-outline"
        [disabled]="loading()"
        (click)="loadLedger()"
      >
        <span class="material-symbols-outlined text-lg" aria-hidden="true">refresh</span>
        <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
      </button>

      <section class="nawly-card p-4 sm:p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div class="md:col-span-4">
          <label for="led-type" class="nawly-label">{{ i18n.pick('نوع الحساب', 'Account Type') }}</label>
          <select id="led-type" name="accountType" [(ngModel)]="accountType" (ngModelChange)="loadLedger()" class="nawly-select">
            <option value="">{{ i18n.pick('كل الحسابات', 'All Accounts') }}</option>
            <option value="Platform">{{ i18n.pick('حساب المنصة', 'Platform') }}</option>
            <option value="Store">{{ i18n.pick('حسابات المتاجر', 'Store') }}</option>
            <option value="Courier">{{ i18n.pick('حسابات المناديب', 'Courier') }}</option>
            <option value="Customer">{{ i18n.pick('حسابات العملاء', 'Customer') }}</option>
          </select>
        </div>
        <div class="md:col-span-6">
          <label for="led-id" class="nawly-label">{{ i18n.pick('معرّف الحساب (اختياري)', 'Account ID (Optional GUID)') }}</label>
          <input id="led-id" name="accountId" type="text" [(ngModel)]="accountId" placeholder="GUID..." class="nawly-input font-code" dir="ltr" />
        </div>
        <div class="md:col-span-2">
          <button type="button" (click)="loadLedger()" class="nawly-btn-primary w-full">
            {{ i18n.pick('تطبيق', 'Filter') }}
          </button>
        </div>
      </section>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div class="nawly-card p-5">
          <span class="text-xs font-label text-slate-500">{{ i18n.pick('مجموع حركات الدائن', 'Credits Total') }}</span>
          <p class="text-2xl font-headline font-extrabold text-emerald-700 nawly-price mt-1">{{ i18n.formatEgp(totalCredits()) }}</p>
        </div>
        <div class="nawly-card p-5">
          <span class="text-xs font-label text-slate-500">{{ i18n.pick('مجموع حركات المدين', 'Debits Total') }}</span>
          <p class="text-2xl font-headline font-extrabold text-rose-700 nawly-price mt-1">{{ i18n.formatEgp(totalDebits()) }}</p>
        </div>
      </div>

      @if (loading()) {
        <div class="nawly-skeleton h-64 w-full rounded-2xl"></div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-banner-error">{{ err }}</div>
      } @else if (entries().length === 0) {
        <div class="nawly-card p-10 text-center text-sm text-slate-500">
          {{ i18n.pick('لا توجد قيود مطابقة.', 'No ledger entries found.') }}
        </div>
      } @else {
        <div class="nawly-card overflow-hidden">
          <div class="overflow-x-auto">
            <table class="w-full text-sm text-start">
              <thead class="bg-slate-50 border-b border-slate-200 text-xs font-label font-bold text-slate-600">
                <tr>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الحساب / النوع', 'Account / Kind') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الوصف', 'Description') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الاتجاه', 'Direction') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('المبلغ', 'Amount') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('التوقيت', 'Created At') }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                @for (entry of entries(); track entry.id) {
                  <tr>
                    <td class="py-3 px-4">
                      <span class="font-headline font-bold text-slate-900">{{ entry.accountType }}</span>
                      <span class="block text-xs text-slate-500">{{ entry.kind }}</span>
                    </td>
                    <td class="py-3 px-4 text-xs text-slate-700">{{ entry.description }}</td>
                    <td class="py-3 px-4">
                      <span
                        class="px-2 py-0.5 rounded-full text-xs font-label font-bold"
                        [class.bg-emerald-50]="entry.direction === 'Credit'"
                        [class.text-emerald-700]="entry.direction === 'Credit'"
                        [class.bg-rose-50]="entry.direction === 'Debit'"
                        [class.text-rose-700]="entry.direction === 'Debit'"
                      >
                        {{ entry.direction }}
                      </span>
                    </td>
                    <td class="py-3 px-4 font-code font-bold nawly-price">{{ i18n.formatEgp(entry.amount) }}</td>
                    <td class="py-3 px-4 text-xs text-slate-500 ltr-num">{{ fmtDate(entry.createdAt) }}</td>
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
export class AdminLedgerComponent implements OnInit {
  private readonly adminApi = inject(AdminApiService);
  protected readonly i18n = inject(I18nService);

  protected accountType: LedgerAccountType | '' = '';
  protected accountId = '';
  protected readonly entries = signal<LedgerEntryDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly errorMsg = signal<string | null>(null);

  protected readonly totalCredits = computed(() =>
    this.entries().filter((e) => e.direction === 'Credit').reduce((s, e) => s + e.amount, 0),
  );
  protected readonly totalDebits = computed(() =>
    this.entries().filter((e) => e.direction === 'Debit').reduce((s, e) => s + e.amount, 0),
  );

  ngOnInit(): void {
    this.loadLedger();
  }

  protected fmtDate(iso: string): string {
    return formatDateTime(iso, this.i18n.locale());
  }

  protected loadLedger(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getLedgerEntries(this.accountType || null, this.accountId || null)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (rows) => this.entries.set(rows ?? []),
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
