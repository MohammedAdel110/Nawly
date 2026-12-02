import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { StoreDetailsDto, StoreOpeningHourDto } from '../../../../core/models/api.models';
import { StorePortalService } from '../../../../core/services/store-portal.service';
import { ToastService } from '../../../../core/services/toast.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyStoreShellComponent } from '../../components/store-shell/nawly-store-shell.component';

interface EditableDayHour {
  dayOfWeek: string;
  ar: string;
  en: string;
  isOpen: boolean;
  opensAt: string;
  closesAt: string;
  crossesMidnight: boolean;
}

const WEEK_DAYS: readonly { key: string; ar: string; en: string }[] = [
  { key: 'Saturday', ar: 'السبت', en: 'Saturday' },
  { key: 'Sunday', ar: 'الأحد', en: 'Sunday' },
  { key: 'Monday', ar: 'الاثنين', en: 'Monday' },
  { key: 'Tuesday', ar: 'الثلاثاء', en: 'Tuesday' },
  { key: 'Wednesday', ar: 'الأربعاء', en: 'Wednesday' },
  { key: 'Thursday', ar: 'الخميس', en: 'Thursday' },
  { key: 'Friday', ar: 'الجمعة', en: 'Friday' },
];

@Component({
  selector: 'nawly-store-opening-hours',
  standalone: true,
  imports: [FormsModule, RouterLink, NawlyStoreShellComponent],
  template: `
    <nawly-store-shell [store]="store()">
      <div class="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <a
              routerLink="/store/settings"
              class="inline-flex items-center gap-1.5 text-xs font-label font-bold text-slate-500 hover:text-light-primary mb-2"
            >
              <span class="material-symbols-outlined text-base" aria-hidden="true">
                {{ i18n.isRtl() ? 'arrow_forward' : 'arrow_back' }}
              </span>
              <span>{{ i18n.pick('العودة إلى إعدادات المتجر', 'Back to Store Settings') }}</span>
            </a>
            <h1 class="text-2xl sm:text-3xl font-headline font-bold text-slate-900">
              {{ i18n.pick('مواعيد عمل المتجر الأسبوعية', 'Weekly Operating Hours') }}
            </h1>
            <p class="text-sm text-slate-600 mt-1">
              {{
                i18n.pick(
                  'تُحسب ساعات الفتح والإغلاق بتوقيت القاهرة وتُحدّث حالة المتجر أمام العملاء فوراً.',
                  'Hours are evaluated in Cairo local time and broadcast live to customer storefronts.'
                )
              }}
            </p>
          </div>

          <button
            type="button"
            (click)="applyFirstOpenDayToAll()"
            [disabled]="loading() || saving()"
            class="nawly-btn-outline text-xs sm:text-sm"
          >
            <span class="material-symbols-outlined text-lg text-light-primary" aria-hidden="true">content_copy</span>
            <span>{{ i18n.pick('تطبيق أوقات أول يوم على الكل', 'Copy first day to all') }}</span>
          </button>
        </div>

        @if (apiError(); as err) {
          <div class="nawly-card p-6 space-y-4">
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
              <span>{{ err.message }}</span>
            </div>
            <button type="button" class="nawly-btn-primary" (click)="loadHours()">
              {{ i18n.dict().retry }}
            </button>
          </div>
        } @else if (loading()) {
          <div class="nawly-card p-6 space-y-3">
            @for (n of [1, 2, 3, 4, 5, 6, 7]; track n) {
              <div class="nawly-skeleton h-14 w-full rounded-xl"></div>
            }
          </div>
        } @else {
          <form (ngSubmit)="saveHours()" class="nawly-card p-5 sm:p-7 space-y-4">
            @if (formError()) {
              <div class="nawly-banner-error" role="alert">
                <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
                <span>{{ formError() }}</span>
              </div>
            }

            <div class="divide-y divide-slate-100">
              @for (row of days(); track row.dayOfWeek; let idx = $index) {
                <div class="py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <label class="flex items-center gap-3 min-w-[160px] cursor-pointer">
                    <input
                      type="checkbox"
                      [name]="'open-' + row.dayOfWeek"
                      [(ngModel)]="row.isOpen"
                      class="w-5 h-5 rounded text-light-primary border-slate-300 focus:ring-light-primary"
                    />
                    <span class="font-headline font-bold text-slate-900">
                      {{ i18n.pick(row.ar, row.en) }}
                    </span>
                    <span
                      class="px-2 py-0.5 rounded-full text-[11px] font-label font-bold"
                      [class.bg-emerald-50]="row.isOpen"
                      [class.text-emerald-700]="row.isOpen"
                      [class.bg-slate-100]="!row.isOpen"
                      [class.text-slate-500]="!row.isOpen"
                    >
                      {{ row.isOpen ? i18n.pick('مفتوح', 'Open') : i18n.pick('إجازة', 'Closed') }}
                    </span>
                  </label>

                  @if (row.isOpen) {
                    <div class="flex flex-wrap items-center gap-3">
                      <div class="flex items-center gap-2">
                        <label [for]="'from-' + idx" class="text-xs font-label font-bold text-slate-600">
                          {{ i18n.pick('من:', 'From:') }}
                        </label>
                        <input
                          [id]="'from-' + idx"
                          type="time"
                          [name]="'opensAt-' + row.dayOfWeek"
                          [(ngModel)]="row.opensAt"
                          required
                          class="nawly-input w-36 py-2 text-sm ltr-num"
                          dir="ltr"
                        />
                      </div>

                      <div class="flex items-center gap-2">
                        <label [for]="'to-' + idx" class="text-xs font-label font-bold text-slate-600">
                          {{ i18n.pick('إلى:', 'To:') }}
                        </label>
                        <input
                          [id]="'to-' + idx"
                          type="time"
                          [name]="'closesAt-' + row.dayOfWeek"
                          [(ngModel)]="row.closesAt"
                          required
                          class="nawly-input w-36 py-2 text-sm ltr-num"
                          dir="ltr"
                        />
                      </div>

                      <label class="inline-flex items-center gap-2 text-xs font-label font-semibold text-slate-700 cursor-pointer px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200">
                        <input
                          type="checkbox"
                          [name]="'midnight-' + row.dayOfWeek"
                          [(ngModel)]="row.crossesMidnight"
                          class="w-4 h-4 rounded text-light-primary border-slate-300"
                        />
                        <span>{{ i18n.pick('يمتد بعد منتصف الليل', 'Crosses midnight') }}</span>
                      </label>
                    </div>
                  } @else {
                    <p class="text-xs text-slate-400 font-label">
                      {{ i18n.pick('المتجر مغلق طوال هذا اليوم', 'Store closed all day') }}
                    </p>
                  }
                </div>
              }
            </div>

            <div class="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-end gap-3">
              <a routerLink="/store/settings" class="nawly-btn-outline">
                {{ i18n.dict().cancel }}
              </a>
              <button type="submit" [disabled]="saving()" class="nawly-btn-primary">
                <span class="material-symbols-outlined text-lg" aria-hidden="true">save</span>
                <span>
                  {{
                    saving()
                      ? i18n.pick('جاري الحفظ...', 'Saving Hours...')
                      : i18n.pick('حفظ مواعيد العمل', 'Save Opening Hours')
                  }}
                </span>
              </button>
            </div>
          </form>
        }
      </div>
    </nawly-store-shell>
  `,
})
export class StoreOpeningHoursComponent implements OnInit {
  private readonly storePortal = inject(StorePortalService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly store = signal<StoreDetailsDto | null>(null);
  protected readonly days = signal<EditableDayHour[]>([]);
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly apiError = signal<ParsedApiError | null>(null);
  protected readonly formError = signal<string | null>(null);

  ngOnInit(): void {
    this.loadHours();
  }

  protected loadHours(): void {
    this.loading.set(true);
    this.apiError.set(null);

    forkJoin({
      settings: this.storePortal.getSettings().pipe(catchError(() => of(null))),
      hours: this.storePortal.getOpeningHours(),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ settings, hours }) => {
          if (settings) this.store.set(settings);
          const source = hours?.length ? hours : settings?.openingHours ?? [];
          this.days.set(this.buildWeekRows(source));
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  protected applyFirstOpenDayToAll(): void {
    const list = this.days();
    const template = list.find((d) => d.isOpen) ?? list[0];
    if (!template) return;

    this.days.set(
      list.map((d) => ({
        ...d,
        isOpen: true,
        opensAt: template.opensAt,
        closesAt: template.closesAt,
        crossesMidnight: template.crossesMidnight,
      })),
    );
    this.toast.info(
      this.i18n.pick(
        'تم نسخ التوقيت على كافة أيام الأسبوع. اضغط حفظ لتثبيت المواعيد.',
        'Applied schedule to all days. Click Save to persist.',
      ),
    );
  }

  protected saveHours(): void {
    this.formError.set(null);
    const activeRows = this.days().filter((d) => d.isOpen);

    for (const row of activeRows) {
      if (!row.opensAt || !row.closesAt) {
        this.formError.set(
          this.i18n.pick(
            `يرجى تحديد وقت الفتح والإغلاق ليوم ${row.ar}.`,
            `Please specify open and close times for ${row.en}.`,
          ),
        );
        return;
      }
      if (!row.crossesMidnight && row.closesAt <= row.opensAt) {
        row.crossesMidnight = true;
      }
    }

    const payload: StoreOpeningHourDto[] = activeRows.map((r) => ({
      dayOfWeek: r.dayOfWeek,
      opensAt: this.toTimeOnlyString(r.opensAt),
      closesAt: this.toTimeOnlyString(r.closesAt),
      crossesMidnight: r.crossesMidnight,
    }));

    this.saving.set(true);
    this.storePortal
      .updateOpeningHours(payload)
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          this.toast.success(
            this.i18n.pick('تم حفظ مواعيد العمل وبث الحالة للعملاء.', 'Opening hours updated successfully.'),
          );
        },
        error: (err: unknown) => {
          this.formError.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  private buildWeekRows(hours: readonly StoreOpeningHourDto[]): EditableDayHour[] {
    return WEEK_DAYS.map((d) => {
      const existing = hours.find((h) => h.dayOfWeek.toLowerCase() === d.key.toLowerCase());
      return {
        dayOfWeek: d.key,
        ar: d.ar,
        en: d.en,
        isOpen: Boolean(existing),
        opensAt: existing ? existing.opensAt.slice(0, 5) : '09:00',
        closesAt: existing ? existing.closesAt.slice(0, 5) : '23:00',
        crossesMidnight: existing?.crossesMidnight ?? false,
      };
    });
  }

  private toTimeOnlyString(hhmm: string): string {
    const clean = hhmm.trim();
    return clean.length === 5 ? `${clean}:00` : clean;
  }
}
