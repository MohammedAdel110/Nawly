import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { SettlementDto, StoreDetailsDto } from '../../../../core/models/api.models';
import { StorePortalService } from '../../../../core/services/store-portal.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyStoreShellComponent } from '../../components/store-shell/nawly-store-shell.component';

@Component({
  selector: 'nawly-store-settlement-detail',
  standalone: true,
  imports: [RouterLink, NawlyStoreShellComponent],
  template: `
    <nawly-store-shell [store]="store()">
      <div class="max-w-4xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <a
          routerLink="/store/finance"
          class="inline-flex items-center gap-1.5 text-xs font-label font-bold text-slate-500 hover:text-light-primary"
        >
          <span class="material-symbols-outlined text-base" aria-hidden="true">
            {{ i18n.isRtl() ? 'arrow_forward' : 'arrow_back' }}
          </span>
          <span>{{ i18n.pick('العودة للمالية والتسويات', 'Back to Store Finance') }}</span>
        </a>

        @if (apiError(); as err) {
          <div class="nawly-card p-6 space-y-4">
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
              <span>{{ err.message }}</span>
            </div>
            <button type="button" class="nawly-btn-primary" (click)="loadDetail()">
              {{ i18n.dict().retry }}
            </button>
          </div>
        } @else if (loading()) {
          <div class="nawly-skeleton h-64 w-full rounded-2xl"></div>
        } @else if (settlement(); as stl) {
          <section class="nawly-card p-6 sm:p-8 space-y-6">
            <div class="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <h1 class="text-xl sm:text-2xl font-headline font-bold text-slate-900">
                  {{ i18n.pick('تفاصيل التسوية المالية', 'Settlement Details') }}
                </h1>
                <p class="text-xs text-slate-500 ltr-num mt-1">
                  {{ formatDate(stl.periodStart) }} — {{ formatDate(stl.periodEnd) }}
                </p>
              </div>
              <span class="px-3.5 py-1 rounded-full text-xs font-label font-bold bg-slate-100 text-slate-800">
                {{ stl.status }}
              </span>
            </div>

            <div class="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                <span class="block text-xs text-slate-500">{{ i18n.pick('الإجمالي', 'Gross') }}</span>
                <strong class="block text-lg font-headline text-slate-900 nawly-price mt-1">{{ i18n.formatEgp(stl.grossAmount) }}</strong>
              </div>
              <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                <span class="block text-xs text-slate-500">{{ i18n.pick('العمولة', 'Commission') }}</span>
                <strong class="block text-lg font-headline text-rose-700 nawly-price mt-1">{{ i18n.formatEgp(stl.commissionAmount) }}</strong>
              </div>
              <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                <span class="block text-xs text-slate-500">{{ i18n.pick('تسويات إضافية', 'Adjustments') }}</span>
                <strong class="block text-lg font-headline text-slate-900 nawly-price mt-1">{{ i18n.formatEgp(stl.adjustmentsAmount) }}</strong>
              </div>
              <div class="p-4 rounded-2xl bg-emerald-50 border border-emerald-200">
                <span class="block text-xs text-emerald-700">{{ i18n.pick('الصافي المستحق', 'Net Payout') }}</span>
                <strong class="block text-lg font-headline text-emerald-900 nawly-price mt-1">{{ i18n.formatEgp(stl.netAmount) }}</strong>
              </div>
            </div>

            @if (stl.paymentReference || stl.paidAt) {
              <div class="p-4 rounded-2xl border border-slate-200 bg-slate-50 text-xs flex flex-wrap gap-6">
                @if (stl.paymentReference) {
                  <span>
                    {{ i18n.pick('مرجع الصرف:', 'Payment Reference:') }}
                    <strong class="font-code text-slate-900 ms-1">{{ stl.paymentReference }}</strong>
                  </span>
                }
                @if (stl.paidAt) {
                  <span>
                    {{ i18n.pick('تاريخ الصرف:', 'Paid At:') }}
                    <strong class="text-slate-900 ms-1 ltr-num">{{ formatDate(stl.paidAt) }}</strong>
                  </span>
                }
              </div>
            }

            <div class="space-y-3">
              <h2 class="text-base font-headline font-bold text-slate-900">
                {{ i18n.pick('بنود التسوية', 'Settlement Lines') }}
                <span class="text-xs text-slate-500 ms-1 ltr-num">({{ stl.lines.length }})</span>
              </h2>
              @if (stl.lines.length === 0) {
                <p class="text-sm text-slate-500">{{ i18n.pick('لا توجد بنود تفصيلية.', 'No line items.') }}</p>
              } @else {
                <ul class="divide-y divide-slate-100">
                  @for (line of stl.lines; track line.id) {
                    <li class="py-3 flex items-center justify-between text-sm">
                      <span class="font-code text-xs text-slate-600" dir="ltr">
                        {{ line.orderId ? 'Order ' + line.orderId : 'Ledger ' + line.ledgerEntryId }}
                      </span>
                      <span class="font-code font-bold text-slate-900 nawly-price">
                        {{ i18n.formatEgp(line.amount) }}
                      </span>
                    </li>
                  }
                </ul>
              }
            </div>
          </section>
        }
      </div>
    </nawly-store-shell>
  `,
})
export class StoreSettlementDetailComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly storePortal = inject(StorePortalService);
  protected readonly i18n = inject(I18nService);

  protected readonly store = signal<StoreDetailsDto | null>(null);
  protected readonly settlement = signal<SettlementDto | null>(null);
  protected readonly loading = signal(true);
  protected readonly apiError = signal<ParsedApiError | null>(null);

  private settlementId = '';

  ngOnInit(): void {
    this.settlementId = this.route.snapshot.paramMap.get('id') ?? '';
    this.loadDetail();
  }

  protected loadDetail(): void {
    if (!this.settlementId) return;
    this.loading.set(true);
    this.apiError.set(null);

    forkJoin({
      settings: this.storePortal.getSettings().pipe(catchError(() => of(null))),
      settlement: this.storePortal.getSettlementById(this.settlementId),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ settings, settlement }) => {
          if (settings) this.store.set(settings);
          this.settlement.set(settlement);
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  protected formatDate(iso: string): string {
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
