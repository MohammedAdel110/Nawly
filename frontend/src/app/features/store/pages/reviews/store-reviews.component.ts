import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { ReviewDto, StoreDetailsDto } from '../../../../core/models/api.models';
import { StorePortalService } from '../../../../core/services/store-portal.service';
import { ToastService } from '../../../../core/services/toast.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyStoreShellComponent } from '../../components/store-shell/nawly-store-shell.component';

@Component({
  selector: 'nawly-store-reviews',
  standalone: true,
  imports: [FormsModule, RouterLink, NawlyStoreShellComponent],
  template: `
    <nawly-store-shell [store]="store()">
      <div class="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <a
              routerLink="/store"
              class="inline-flex items-center gap-1.5 text-xs font-label font-bold text-slate-500 hover:text-light-primary mb-2"
            >
              <span class="material-symbols-outlined text-base" aria-hidden="true">
                {{ i18n.isRtl() ? 'arrow_forward' : 'arrow_back' }}
              </span>
              <span>{{ i18n.pick('العودة للوحة المتجر', 'Back to Dashboard') }}</span>
            </a>
            <h1 class="text-2xl sm:text-3xl font-headline font-bold text-slate-900">
              {{ i18n.pick('تقييمات وآراء عملاء نوى', 'Customer Reviews & Replies') }}
            </h1>
          </div>

          <!-- Rating Filter -->
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              (click)="selectRating(null)"
              class="min-h-[40px] px-3.5 py-1.5 rounded-xl border text-xs font-label font-bold cursor-pointer transition-colors"
              [class.bg-slate-900]="ratingFilter() === null"
              [class.text-white]="ratingFilter() === null"
              [class.border-slate-900]="ratingFilter() === null"
              [class.bg-white]="ratingFilter() !== null"
              [class.text-slate-700]="ratingFilter() !== null"
              [class.border-slate-200]="ratingFilter() !== null"
            >
              {{ i18n.pick('الكل', 'All') }}
            </button>
            @for (star of [5, 4, 3, 2, 1]; track star) {
              <button
                type="button"
                (click)="selectRating(star)"
                class="min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-label font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                [class.bg-slate-900]="ratingFilter() === star"
                [class.text-white]="ratingFilter() === star"
                [class.border-slate-900]="ratingFilter() === star"
                [class.bg-white]="ratingFilter() !== star"
                [class.text-slate-700]="ratingFilter() !== star"
                [class.border-slate-200]="ratingFilter() !== star"
              >
                <span class="ltr-num">{{ star }}</span>
                <span class="material-symbols-outlined text-sm text-amber-400" aria-hidden="true">star</span>
              </button>
            }
          </div>
        </div>

        @if (apiError(); as err) {
          <div class="nawly-card p-6 space-y-4">
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
              <span>{{ err.message }}</span>
            </div>
            <button type="button" class="nawly-btn-primary" (click)="loadReviews()">
              {{ i18n.dict().retry }}
            </button>
          </div>
        } @else if (loading()) {
          <div class="space-y-4">
            @for (n of [1, 2, 3]; track n) {
              <div class="nawly-skeleton h-36 w-full rounded-2xl"></div>
            }
          </div>
        } @else if (reviews().length === 0) {
          <div class="nawly-card p-10 text-center space-y-3">
            <span class="material-symbols-outlined text-5xl text-slate-300" aria-hidden="true">rate_review</span>
            <h2 class="text-lg font-headline font-bold text-slate-900">
              {{ i18n.pick('لا توجد تقييمات مطابقة حالياً', 'No reviews found') }}
            </h2>
          </div>
        } @else {
          <div class="space-y-4">
            @for (rev of reviews(); track rev.id) {
              <article class="nawly-card p-5 sm:p-6 space-y-4">
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 class="font-headline font-bold text-base text-slate-900">{{ rev.customerFirstName }}</h2>
                    <p class="text-xs text-slate-500 mt-0.5">{{ formatDate(rev.createdAt) }}</p>
                  </div>
                  <div class="flex items-center gap-1 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-headline font-bold ltr-num">
                    <span class="material-symbols-outlined text-base text-amber-500" style="font-variation-settings: 'FILL' 1;" aria-hidden="true">star</span>
                    <span>{{ rev.storeRating }} / 5</span>
                  </div>
                </div>

                @if (rev.comment) {
                  <p class="text-sm text-slate-700 leading-relaxed">{{ rev.comment }}</p>
                }

                @if (rev.storeReply) {
                  <div class="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-1">
                    <p class="text-xs font-label font-bold text-light-primary">
                      {{ i18n.pick('رد المتجر:', 'Store Reply:') }}
                    </p>
                    <p class="text-sm text-slate-800">{{ rev.storeReply }}</p>
                  </div>
                } @else {
                  <div class="pt-2 border-t border-slate-100 flex flex-col sm:flex-row gap-2.5">
                    <input
                      type="text"
                      [ngModel]="replyDrafts()[rev.id] || ''"
                      (ngModelChange)="setDraft(rev.id, $event)"
                      [placeholder]="i18n.pick('اكتب رداً ودياً على تقييم العميل...', 'Write a polite reply to the customer...')"
                      class="nawly-input flex-1 text-sm"
                    />
                    <button
                      type="button"
                      [disabled]="replyingId() === rev.id || !(replyDrafts()[rev.id] || '').trim()"
                      (click)="submitReply(rev)"
                      class="nawly-btn-primary text-xs shrink-0"
                    >
                      {{ replyingId() === rev.id ? i18n.dict().loading : i18n.pick('إرسال الرد', 'Send Reply') }}
                    </button>
                  </div>
                }
              </article>
            }
          </div>
        }
      </div>
    </nawly-store-shell>
  `,
})
export class StoreReviewsComponent implements OnInit {
  private readonly storePortal = inject(StorePortalService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly store = signal<StoreDetailsDto | null>(null);
  protected readonly reviews = signal<ReviewDto[]>([]);
  protected readonly ratingFilter = signal<number | null>(null);
  protected readonly loading = signal(true);
  protected readonly replyingId = signal<string | null>(null);
  protected readonly apiError = signal<ParsedApiError | null>(null);
  protected readonly replyDrafts = signal<Record<string, string>>({});

  ngOnInit(): void {
    this.storePortal
      .getSettings()
      .pipe(catchError(() => of(null)))
      .subscribe((st) => {
        if (st) this.store.set(st);
      });
    this.loadReviews();
  }

  protected selectRating(rating: number | null): void {
    this.ratingFilter.set(rating);
    this.loadReviews();
  }

  protected loadReviews(): void {
    this.loading.set(true);
    this.apiError.set(null);

    forkJoin({
      reviews: this.storePortal.getReviews(1, 30, this.ratingFilter()),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ reviews }) => {
          this.reviews.set(reviews.data ?? []);
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  protected setDraft(reviewId: string, val: string): void {
    this.replyDrafts.update((m) => ({ ...m, [reviewId]: val }));
  }

  protected submitReply(rev: ReviewDto): void {
    const text = (this.replyDrafts()[rev.id] ?? '').trim();
    if (!text) return;

    this.replyingId.set(rev.id);
    this.storePortal
      .replyToReview(rev.id, text)
      .pipe(finalize(() => this.replyingId.set(null)))
      .subscribe({
        next: (updated) => {
          this.reviews.update((list) => list.map((r) => (r.id === rev.id ? updated : r)));
          this.toast.success(this.i18n.pick('تم نشر رد المتجر بنجاح.', 'Store reply posted.'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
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
