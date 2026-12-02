import { Component, OnInit, inject, signal } from '@angular/core';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  CourierEarningsDto,
  CourierProfileDto,
  SettlementDto,
} from '../../../../core/models/api.models';
import { CourierPortalService } from '../../../../core/services/courier-portal.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyCourierShellComponent } from '../../components/courier-shell/nawly-courier-shell.component';

@Component({
  selector: 'nawly-courier-earnings',
  standalone: true,
  imports: [NawlyCourierShellComponent],
  template: `
    <nawly-courier-shell [profile]="profile()">
      <div class="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 class="text-2xl sm:text-3xl font-headline font-bold text-slate-900">
              {{ i18n.pick('الأرباح والتحصيل النقدي والتسويات', 'Earnings, Cash & Settlements') }}
            </h1>
            <p class="text-sm text-slate-600 mt-1">
              {{
                i18n.pick(
                  'ملخص أرباح التوصيل خلال آخر 30 يوماً، العهدة النقدية، وسجل التسويات.',
                  '30-day delivery payouts summary, cash on hand, and settlement batches.'
                )
              }}
            </p>
          </div>

          <button type="button" (click)="loadAll()" class="nawly-btn-outline text-xs">
            <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">refresh</span>
            <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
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
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div class="nawly-skeleton h-28 rounded-2xl"></div>
            <div class="nawly-skeleton h-28 rounded-2xl"></div>
            <div class="nawly-skeleton h-28 rounded-2xl"></div>
            <div class="nawly-skeleton h-28 rounded-2xl"></div>
          </div>
          <div class="nawly-skeleton h-64 rounded-2xl"></div>
        } @else if (earnings(); as earn) {
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div class="nawly-card p-5 space-y-1">
              <span class="text-xs font-label font-bold text-slate-500">{{ i18n.pick('الرحلات المكتملة', 'Completed Deliveries') }}</span>
              <p class="text-2xl font-headline font-extrabold text-slate-900 ltr-num">{{ earn.completedDeliveriesCount }}</p>
            </div>
            <div class="nawly-card p-5 space-y-1">
              <span class="text-xs font-label font-bold text-slate-500">{{ i18n.pick('إجمالي الأرباح', 'Total Payouts') }}</span>
              <p class="text-2xl font-headline font-extrabold text-emerald-700 nawly-price">{{ i18n.formatEgp(earn.totalPayouts) }}</p>
            </div>
            <div class="nawly-card p-5 space-y-1">
              <span class="text-xs font-label font-bold text-slate-500">{{ i18n.pick('رصيد بانتظار التسوية', 'Pending Settlement') }}</span>
              <p class="text-2xl font-headline font-extrabold text-light-primary nawly-price">{{ i18n.formatEgp(earn.pendingSettlementAmount) }}</p>
            </div>
            <div class="nawly-card p-5 space-y-1">
              <span class="text-xs font-label font-bold text-slate-500">{{ i18n.pick('عهدة التحصيل النقدي (كاش)', 'COD Cash on Hand') }}</span>
              <p class="text-2xl font-headline font-extrabold text-amber-700 nawly-price">{{ i18n.formatEgp(earn.cashOnHand) }}</p>
            </div>
          </div>

          <section class="nawly-card p-6 space-y-4">
            <h2 class="text-lg font-headline font-bold text-slate-900 pb-3 border-b border-slate-100">
              {{ i18n.pick('سجل التسويات المالية', 'Courier Settlements') }}
            </h2>

            @if (settlements().length === 0) {
              <p class="py-8 text-center text-sm text-slate-500">
                {{ i18n.pick('لا توجد تسويات مصدرة حتى الآن.', 'No courier settlements generated yet.') }}
              </p>
            } @else {
              <div class="overflow-x-auto">
                <table class="w-full text-sm text-start">
                  <thead>
                    <tr class="border-b border-slate-200 text-xs font-label text-slate-500">
                      <th class="py-3 px-2">{{ i18n.pick('الفترة', 'Period') }}</th>
                      <th class="py-3 px-2">{{ i18n.pick('الإجمالي', 'Gross') }}</th>
                      <th class="py-3 px-2">{{ i18n.pick('التسويات', 'Adjustments') }}</th>
                      <th class="py-3 px-2">{{ i18n.pick('الصافي', 'Net') }}</th>
                      <th class="py-3 px-2">{{ i18n.pick('الحالة', 'Status') }}</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-slate-100">
                    @for (stl of settlements(); track stl.id) {
                      <tr>
                        <td class="py-3 px-2 text-xs text-slate-700 ltr-num">
                          {{ formatDate(stl.periodStart) }} – {{ formatDate(stl.periodEnd) }}
                        </td>
                        <td class="py-3 px-2 nawly-price">{{ i18n.formatEgp(stl.grossAmount) }}</td>
                        <td class="py-3 px-2 nawly-price">{{ i18n.formatEgp(stl.adjustmentsAmount) }}</td>
                        <td class="py-3 px-2 font-headline font-bold text-emerald-700 nawly-price">{{ i18n.formatEgp(stl.netAmount) }}</td>
                        <td class="py-3 px-2">
                          <span class="px-2.5 py-0.5 rounded-full text-xs font-label font-bold bg-slate-100 text-slate-800">
                            {{ stl.status }}
                          </span>
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </section>
        }
      </div>
    </nawly-courier-shell>
  `,
})
export class CourierEarningsComponent implements OnInit {
  private readonly courierApi = inject(CourierPortalService);
  protected readonly i18n = inject(I18nService);

  protected readonly profile = signal<CourierProfileDto | null>(null);
  protected readonly earnings = signal<CourierEarningsDto | null>(null);
  protected readonly settlements = signal<SettlementDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly apiError = signal<ParsedApiError | null>(null);

  ngOnInit(): void {
    this.loadAll();
  }

  protected loadAll(): void {
    this.loading.set(true);
    this.apiError.set(null);

    forkJoin({
      profile: this.courierApi.getProfile().pipe(catchError(() => of(null))),
      earnings: this.courierApi.getEarnings(),
      settlements: this.courierApi
        .getSettlements(1, 20)
        .pipe(catchError(() => of({ pageIndex: 1, pageSize: 20, totalCount: 0, data: [] as SettlementDto[] }))),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ profile, earnings, settlements }) => {
          if (profile) this.profile.set(profile);
          this.earnings.set(earnings);
          this.settlements.set(settlements.data ?? []);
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
