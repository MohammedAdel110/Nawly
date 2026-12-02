import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { ReviewDto, ReviewStatus } from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';
import { formatDateTime, reviewStatusMeta } from '../../utils/admin-format.util';

@Component({
  selector: 'nawly-admin-reviews',
  standalone: true,
  imports: [FormsModule, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="مراجعة وإدارة تقييمات العملاء"
      titleEn="Customer Review Moderation"
      subtitleAr="إظهار أو إخفاء التقييمات المخالفة ومتابعة جودة الخدمة."
      subtitleEn="Moderate storefront reviews across Visible, Flagged, and Hidden states."
    >
      <button shellActions type="button" class="nawly-btn-outline" [disabled]="loading()" (click)="loadReviews()">
        <span class="material-symbols-outlined text-lg" aria-hidden="true">refresh</span>
        <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
      </button>

      <section class="nawly-card p-4 flex flex-wrap gap-3">
        <select name="statusFilter" [(ngModel)]="statusFilter" (ngModelChange)="loadReviews()" class="nawly-select w-48">
          <option value="">{{ i18n.pick('كل الحالات', 'All Statuses') }}</option>
          <option value="Visible">{{ i18n.pick('ظاهر', 'Visible') }}</option>
          <option value="Flagged">{{ i18n.pick('مُبلّغ عنه', 'Flagged') }}</option>
          <option value="Hidden">{{ i18n.pick('مخفي', 'Hidden') }}</option>
        </select>
      </section>

      @if (loading()) {
        <div class="space-y-3">
          @for (n of [1, 2, 3]; track n) {
            <div class="nawly-skeleton h-28 rounded-2xl"></div>
          }
        </div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-banner-error">{{ err }}</div>
      } @else if (reviews().length === 0) {
        <div class="nawly-card p-10 text-center text-sm text-slate-500">
          {{ i18n.pick('لا توجد تقييمات مطابقة.', 'No matching reviews.') }}
        </div>
      } @else {
        <div class="space-y-4">
          @for (rev of reviews(); track rev.id) {
            <article class="nawly-card p-5 space-y-3">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div class="flex flex-wrap items-center gap-2">
                    <strong class="font-headline text-slate-900">{{ rev.customerFirstName }}</strong>
                    <span class="text-xs text-slate-400">→</span>
                    <strong class="text-sm text-light-primary">{{ rev.storeName }}</strong>
                    <span class="px-2 py-0.5 rounded-full text-xs font-label font-bold border" [class]="revBadge(rev.status).classes">
                      {{ i18n.pick(revBadge(rev.status).ar, revBadge(rev.status).en) }}
                    </span>
                  </div>
                  <p class="text-xs text-slate-500 ltr-num mt-0.5">{{ fmtDate(rev.createdAt) }}</p>
                </div>

                <span class="px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-headline font-bold ltr-num">
                  {{ rev.storeRating }} / 5 ★
                </span>
              </div>

              @if (rev.comment) {
                <p class="text-sm text-slate-700">{{ rev.comment }}</p>
              }

              <div class="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
                @if (rev.status !== 'Visible') {
                  <button
                    type="button"
                    [disabled]="actingId() === rev.id"
                    (click)="moderate(rev, 'Visible')"
                    class="min-h-[36px] px-3 py-1 rounded-xl bg-emerald-600 text-white text-xs font-label font-bold cursor-pointer"
                  >
                    {{ i18n.pick('إظهار للعملاء', 'Approve Visible') }}
                  </button>
                }
                @if (rev.status !== 'Hidden') {
                  <button
                    type="button"
                    [disabled]="actingId() === rev.id"
                    (click)="moderate(rev, 'Hidden')"
                    class="min-h-[36px] px-3 py-1 rounded-xl bg-rose-600 text-white text-xs font-label font-bold cursor-pointer"
                  >
                    {{ i18n.pick('إخفاء التقييم', 'Hide Review') }}
                  </button>
                }
                @if (rev.status !== 'Flagged') {
                  <button
                    type="button"
                    [disabled]="actingId() === rev.id"
                    (click)="moderate(rev, 'Flagged')"
                    class="min-h-[36px] px-3 py-1 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs font-label font-bold cursor-pointer"
                  >
                    {{ i18n.pick('تمييز للمراجعة', 'Flag') }}
                  </button>
                }
              </div>
            </article>
          }
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminReviewsComponent implements OnInit {
  private readonly adminApi = inject(AdminApiService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected statusFilter: ReviewStatus | '' = '';
  protected readonly reviews = signal<ReviewDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly actingId = signal<string | null>(null);
  protected readonly errorMsg = signal<string | null>(null);

  protected readonly revBadge = reviewStatusMeta;

  ngOnInit(): void {
    this.loadReviews();
  }

  protected fmtDate(iso: string): string {
    return formatDateTime(iso, this.i18n.locale());
  }

  protected loadReviews(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getReviews({ status: this.statusFilter || null, pageIndex: 1, pageSize: 30 })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => this.reviews.set(res.data ?? []),
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected moderate(rev: ReviewDto, status: ReviewStatus): void {
    this.actingId.set(rev.id);
    this.adminApi
      .moderateReview(rev.id, { status })
      .pipe(finalize(() => this.actingId.set(null)))
      .subscribe({
        next: (updated) => {
          this.reviews.update((list) => list.map((r) => (r.id === rev.id ? updated : r)));
          this.toast.success(this.i18n.pick('تم تحديث حالة التقييم.', 'Review status updated.'));
        },
        error: (err) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
