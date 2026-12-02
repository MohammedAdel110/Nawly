import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  LedgerEntryDto,
  SettlementDto,
  StoreDetailsDto,
} from '../../../../core/models/api.models';
import { StorePortalService } from '../../../../core/services/store-portal.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyStoreShellComponent } from '../../components/store-shell/nawly-store-shell.component';

@Component({
  selector: 'nawly-store-finance',
  standalone: true,
  imports: [RouterLink, NawlyStoreShellComponent],
  template: `
    <nawly-store-shell [store]="store()">
      <div class="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 class="text-2xl sm:text-3xl font-headline font-bold text-slate-900">
              {{ i18n.pick('المالية وكشف الحساب والتسويات', 'Store Finance & Settlements') }}
            </h1>
            <p class="text-sm text-slate-600 mt-1">
              {{
                i18n.pick(
                  'متابعة صافي مستحقات المتجر، القيود المحاسبية، ودفعات التسوية المعتمدة.',
                  'Track net earnings, accounting ledger entries, and periodic settlements.'
                )
              }}
            </p>
          </div>
          <button type="button" (click)="loadAll()" class="nawly-btn-outline text-xs">
            <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">refresh</span>
            <span>{{ i18n.pick('تحديث الكشف', 'Refresh') }}</span>
          </button>
        </div>

        @if (apiError(); as err) {
          <div class="nawly-card p-6 space-y-4">
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
              <span>{{ err.message }}</span>
            </div>
            <button type="button" class="nawly-btn-primary" (click)="loadAll()">
              {{ i18n.dict().retry }}
            </button>
          </div>
        } @else if (loading()) {
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div class="nawly-skeleton h-28 rounded-2xl"></div>
            <div class="nawly-skeleton h-28 rounded-2xl"></div>
            <div class="nawly-skeleton h-28 rounded-2xl"></div>
          </div>
          <div class="nawly-skeleton h-72 rounded-2xl"></div>
        } @else {
          <!-- Summary KPI Cards -->
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div class="nawly-card p-5 space-y-1">
              <span class="text-xs font-label font-bold text-slate-500">{{ i18n.pick('إجمالي الدائن (الإيرادات)', 'Total Credits') }}</span>
              <p class="text-2xl font-headline font-extrabold text-emerald-700 nawly-price">
                {{ i18n.formatEgp(totalCredits()) }}
              </p>
            </div>
            <div class="nawly-card p-5 space-y-1">
              <span class="text-xs font-label font-bold text-slate-500">{{ i18n.pick('إجمالي المدين (العمولات والخصومات)', 'Total Debits') }}</span>
              <p class="text-2xl font-headline font-extrabold text-rose-700 nawly-price">
                {{ i18n.formatEgp(totalDebits()) }}
              </p>
            </div>
            <div class="nawly-card p-5 space-y-1">
              <span class="text-xs font-label font-bold text-slate-500">{{ i18n.pick('التسويات المالية الصادرة', 'Generated Settlements') }}</span>
              <p class="text-2xl font-headline font-extrabold text-slate-900 ltr-num">
                {{ settlements().length }}
              </p>
            </div>
          </div>

          <!-- Settlements Table -->
          <section class="nawly-card p-6 space-y-4">
            <h2 class="text-lg font-headline font-bold text-slate-900 pb-3 border-b border-slate-100">
              {{ i18n.pick('التسويات المالية', 'Store Settlements') }}
            </h2>

            @if (settlements().length === 0) {
              <p class="py-6 text-center text-sm text-slate-500">
                {{ i18n.pick('لا توجد تسويات مصدرة حتى الآن.', 'No settlements generated yet.') }}
              </p>
            } @else {
              <div class="overflow-x-auto">
                <table class="w-full text-sm text-start">
                  <thead>
                    <tr class="border-b border-slate-200 text-xs font-label text-slate-500">
                      <th class="py-3 px-2">{{ i18n.pick('الفترة', 'Period') }}</th>
                      <th class="py-3 px-2">{{ i18n.pick('الإجمالي', 'Gross') }}</th>
                      <th class="py-3 px-2">{{ i18n.pick('العمولة', 'Commission') }}</th>
                      <th class="py-3 px-2">{{ i18n.pick('الصافي', 'Net') }}</th>
                      <th class="py-3 px-2">{{ i18n.pick('الحالة', 'Status') }}</th>
                      <th class="py-3 px-2"></th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-slate-100">
                    @for (stl of settlements(); track stl.id) {
                      <tr>
                        <td class="py-3 px-2 text-xs text-slate-700 ltr-num">
                          {{ formatShortDate(stl.periodStart) }} – {{ formatShortDate(stl.periodEnd) }}
                        </td>
                        <td class="py-3 px-2 nawly-price">{{ i18n.formatEgp(stl.grossAmount) }}</td>
                        <td class="py-3 px-2 text-rose-700 nawly-price">{{ i18n.formatEgp(stl.commissionAmount) }}</td>
                        <td class="py-3 px-2 font-headline font-bold text-emerald-700 nawly-price">{{ i18n.formatEgp(stl.netAmount) }}</td>
                        <td class="py-3 px-2">
                          <span class="px-2.5 py-0.5 rounded-full text-xs font-label font-bold bg-slate-100 text-slate-800">
                            {{ stl.status }}
                          </span>
                        </td>
                        <td class="py-3 px-2 text-end">
                          <a
                            [routerLink]="['/store/finance/settlements', stl.id]"
                            class="text-xs font-label font-bold text-light-primary hover:underline"
                          >
                            {{ i18n.pick('التفاصيل', 'Details') }}
                          </a>
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </section>

          <!-- Ledger Entries Table -->
          <section class="nawly-card p-6 space-y-4">
            <h2 class="text-lg font-headline font-bold text-slate-900 pb-3 border-b border-slate-100">
              {{ i18n.pick('قيود كشف الحساب', 'Account Ledger Entries') }}
            </h2>

            @if (ledger().length === 0) {
              <p class="py-6 text-center text-sm text-slate-500">
                {{ i18n.pick('لا توجد حركات مسجلة في الدفتر بعد.', 'No ledger transactions recorded yet.') }}
              </p>
            } @else {
              <div class="overflow-x-auto">
                <table class="w-full text-sm text-start">
                  <thead>
                    <tr class="border-b border-slate-200 text-xs font-label text-slate-500">
                      <th class="py-3 px-2">{{ i18n.pick('التاريخ', 'Date') }}</th>
                      <th class="py-3 px-2">{{ i18n.pick('النوع', 'Kind') }}</th>
                      <th class="py-3 px-2">{{ i18n.pick('الوصف', 'Description') }}</th>
                      <th class="py-3 px-2">{{ i18n.pick('الاتجاه', 'Direction') }}</th>
                      <th class="py-3 px-2">{{ i18n.pick('المبلغ', 'Amount') }}</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-slate-100">
                    @for (entry of ledger(); track entry.id) {
                      <tr>
                        <td class="py-3 px-2 text-xs text-slate-500 ltr-num">{{ formatShortDate(entry.createdAt) }}</td>
                        <td class="py-3 px-2 text-xs font-label font-bold text-slate-700">{{ entry.kind }}</td>
                        <td class="py-3 px-2 text-xs text-slate-700">{{ entry.description }}</td>
                        <td class="py-3 px-2">
                          <span
                            class="px-2 py-0.5 rounded-full text-[11px] font-label font-bold"
                            [class.bg-emerald-50]="entry.direction === 'Credit'"
                            [class.text-emerald-700]="entry.direction === 'Credit'"
                            [class.bg-rose-50]="entry.direction === 'Debit'"
                            [class.text-rose-700]="entry.direction === 'Debit'"
                          >
                            {{ entry.direction === 'Credit' ? i18n.pick('دائن (+)', 'Credit') : i18n.pick('مدين (-)', 'Debit') }}
                          </span>
                        </td>
                        <td class="py-3 px-2 font-code font-bold nawly-price">{{ i18n.formatEgp(entry.amount) }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </section>
        }
      </div>
    </nawly-store-shell>
  `,
})
export class StoreFinanceComponent implements OnInit {
  private readonly storePortal = inject(StorePortalService);
  protected readonly i18n = inject(I18nService);

  protected readonly store = signal<StoreDetailsDto | null>(null);
  protected readonly ledger = signal<LedgerEntryDto[]>([]);
  protected readonly settlements = signal<SettlementDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly apiError = signal<ParsedApiError | null>(null);

  protected readonly totalCredits = computed(() =>
    this.ledger()
      .filter((e) => e.direction === 'Credit')
      .reduce((sum, e) => sum + e.amount, 0),
  );

  protected readonly totalDebits = computed(() =>
    this.ledger()
      .filter((e) => e.direction === 'Debit')
      .reduce((sum, e) => sum + e.amount, 0),
  );

  ngOnInit(): void {
    this.loadAll();
  }

  protected loadAll(): void {
    this.loading.set(true);
    this.apiError.set(null);

    forkJoin({
      settings: this.storePortal.getSettings().pipe(catchError(() => of(null))),
      ledger: this.storePortal.getFinanceLedger(),
      settlements: this.storePortal.getSettlements(1, 20),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ settings, ledger, settlements }) => {
          if (settings) this.store.set(settings);
          this.ledger.set(ledger ?? []);
          this.settlements.set(settlements.data ?? []);
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  protected formatShortDate(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(this.i18n.isRtl() ? 'ar-EG' : 'en-GB', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
    });
  }
}
