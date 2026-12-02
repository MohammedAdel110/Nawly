import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { OrderDetailsDto } from '../../../../core/models/api.models';
import { CustomerApiService } from '../../../../core/services/customer-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';

const STARS = [1, 2, 3, 4, 5] as const;

@Component({
  selector: 'nawly-customer-order-review',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, NawlyAppShellPublicComponent],
  template: `
    <nawly-app-shell-public [brandBadge]="i18n.pick('تقييم الطلب', 'Rate Order')">
      <div class="mx-auto max-w-2xl w-full px-4 py-8 sm:px-6 lg:px-8 space-y-6">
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
            {{ i18n.pick('تقييم التجربة', 'Review') }}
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
            <div class="text-center space-y-2 border-b border-slate-100 pb-6">
              <div class="w-16 h-16 mx-auto rounded-2xl bg-amber-50 text-amber-500 flex items-center justify-center">
                <span class="material-symbols-outlined material-symbols-filled text-4xl" aria-hidden="true">star</span>
              </div>
              <span class="text-xs font-code font-bold text-light-primary ltr-num">#{{ ord.orderNumber }}</span>
              <h1 class="text-2xl font-headline font-bold text-slate-900">
                {{ i18n.pick('كيف كانت تجربتك مع', 'How was your order from') }}
                {{ i18n.pick(ord.storeNameAr, ord.storeName) }}؟
              </h1>
              <p class="text-sm text-slate-600">
                {{
                  i18n.pick(
                    'رأيك الصادق يساعد أهالي قرية نوى ويشجع المحلات المميزة على تقديم الأفضل دائماً.',
                    'Your honest review helps neighbors in Nawa and rewards great local merchants.'
                  )
                }}
              </p>
            </div>

            <form (ngSubmit)="onSubmit()" class="space-y-6">
              <!-- Store Rating (Required 1-5) -->
              <div class="rounded-2xl border border-slate-200 bg-[#FAF8F5] p-5 text-center space-y-3">
                <p class="text-sm font-headline font-bold text-slate-900">
                  {{ i18n.pick('تقييم المتجر وجودة الأصناف', 'Store & Item Quality Rating') }}
                </p>

                <div class="flex items-center justify-center gap-2" role="radiogroup" [attr.aria-label]="i18n.pick('تقييم المتجر', 'Store rating')">
                  @for (star of stars; track star) {
                    <button
                      type="button"
                      (click)="storeRating.set(star)"
                      class="w-12 h-12 rounded-2xl border transition-all flex items-center justify-center cursor-pointer"
                      [class.bg-amber-400]="storeRating() >= star"
                      [class.border-amber-400]="storeRating() >= star"
                      [class.text-white]="storeRating() >= star"
                      [class.shadow-sm]="storeRating() >= star"
                      [class.bg-white]="storeRating() < star"
                      [class.border-slate-200]="storeRating() < star"
                      [class.text-slate-300]="storeRating() < star"
                      [attr.aria-label]="star + ' stars'"
                    >
                      <span class="material-symbols-outlined material-symbols-filled text-2xl" aria-hidden="true">star</span>
                    </button>
                  }
                </div>

                <p class="text-xs font-label font-bold text-light-primary">
                  {{ ratingText(storeRating()) }}
                </p>
              </div>

              <!-- Optional Courier Rating (when Delivery) -->
              @if (ord.fulfilmentType === 'Delivery') {
                <div class="rounded-2xl border border-slate-200 bg-white p-5 text-center space-y-3">
                  <div class="flex items-center justify-between">
                    <span class="w-12"></span>
                    <p class="text-sm font-headline font-bold text-slate-900">
                      {{ i18n.pick('تقييم كابتن التوصيل (اختياري)', 'Courier Delivery Rating (Optional)') }}
                      @if (ord.courierFirstName) {
                        <span class="text-light-primary"> · {{ ord.courierFirstName }}</span>
                      }
                    </p>
                    @if (courierRating() !== null) {
                      <button
                        type="button"
                        (click)="courierRating.set(null)"
                        class="text-xs font-label font-bold text-slate-400 hover:text-slate-700 cursor-pointer w-12"
                      >
                        {{ i18n.pick('مسح', 'Clear') }}
                      </button>
                    } @else {
                      <span class="w-12"></span>
                    }
                  </div>

                  <div class="flex items-center justify-center gap-2" role="radiogroup" [attr.aria-label]="i18n.pick('تقييم المندوب', 'Courier rating')">
                    @for (star of stars; track star) {
                      <button
                        type="button"
                        (click)="courierRating.set(star)"
                        class="w-11 h-11 rounded-xl border transition-all flex items-center justify-center cursor-pointer"
                        [class.bg-emerald-500]="(courierRating() ?? 0) >= star"
                        [class.border-emerald-500]="(courierRating() ?? 0) >= star"
                        [class.text-white]="(courierRating() ?? 0) >= star"
                        [class.bg-slate-50]="(courierRating() ?? 0) < star"
                        [class.border-slate-200]="(courierRating() ?? 0) < star"
                        [class.text-slate-300]="(courierRating() ?? 0) < star"
                        [attr.aria-label]="star + ' stars'"
                      >
                        <span class="material-symbols-outlined material-symbols-filled text-xl" aria-hidden="true">star</span>
                      </button>
                    }
                  </div>

                  @if (courierRating(); as cRate) {
                    <p class="text-xs font-label font-bold text-emerald-700">
                      {{ ratingText(cRate) }}
                    </p>
                  }
                </div>
              }

              <!-- Comment -->
              <div>
                <label for="review-comment" class="nawly-label">
                  {{ i18n.pick('تعليقك على الطلب (اختياري)', 'Your Review Comment (Optional)') }}
                </label>
                <textarea
                  id="review-comment"
                  name="comment"
                  rows="4"
                  maxlength="1000"
                  [(ngModel)]="comment"
                  [placeholder]="
                    i18n.pick(
                      'اكتب رأيك في الطعم، التغليف، أو سرعة التوصيل...',
                      'Share what you liked about the quality, packaging, or delivery speed...'
                    )
                  "
                  class="nawly-textarea"
                ></textarea>
              </div>

              <div class="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100">
                <a [routerLink]="['/orders', ord.id]" class="nawly-btn-outline">
                  {{ i18n.dict().cancel }}
                </a>

                <button
                  type="submit"
                  [disabled]="submitting() || storeRating() < 1"
                  class="nawly-btn-primary"
                >
                  <span class="material-symbols-outlined text-lg" aria-hidden="true">send</span>
                  <span>
                    {{
                      submitting()
                        ? i18n.pick('جاري إرسال التقييم...', 'Submitting...')
                        : i18n.pick('إرسال التقييم', 'Submit Review')
                    }}
                  </span>
                </button>
              </div>
            </form>
          </section>
        }
      </div>
    </nawly-app-shell-public>
  `,
})
export class CustomerOrderReviewComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly customerApi = inject(CustomerApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  protected readonly stars = STARS;
  protected readonly order = signal<OrderDetailsDto | null>(null);
  protected readonly loading = signal(false);
  protected readonly submitting = signal(false);
  protected readonly errorBanner = signal<string | null>(null);

  protected readonly storeRating = signal<number>(5);
  protected readonly courierRating = signal<number | null>(null);
  protected comment = '';
  protected orderId = '';

  ngOnInit(): void {
    this.orderId = this.route.snapshot.paramMap.get('id') ?? '';
    if (!this.orderId) return;

    this.loading.set(true);
    this.customerApi
      .getOrderDetails(this.orderId)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (ord) => {
          this.order.set(ord);
          if (ord.fulfilmentType === 'Delivery') {
            this.courierRating.set(5);
          }
        },
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected onSubmit(): void {
    const rating = this.storeRating();
    if (!this.orderId || rating < 1 || rating > 5 || this.submitting()) return;

    this.submitting.set(true);
    this.errorBanner.set(null);

    const ord = this.order();
    const courierVal = ord?.fulfilmentType === 'Delivery' ? this.courierRating() : null;

    this.customerApi
      .submitReview(this.orderId, {
        storeRating: rating,
        courierRating: courierVal,
        comment: this.comment.trim() || null,
      })
      .pipe(finalize(() => this.submitting.set(false)))
      .subscribe({
        next: () => {
          this.toast.success(
            this.i18n.pick('شكراً لك! تم تسجيل تقييمك بنجاح.', 'Thank you! Your review has been submitted.'),
          );
          void this.router.navigate(['/orders', this.orderId]);
        },
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected ratingText(stars: number): string {
    switch (stars) {
      case 5:
        return this.i18n.pick('ممتاز جداً (5/5)', 'Excellent (5/5)');
      case 4:
        return this.i18n.pick('جيد جداً (4/5)', 'Very Good (4/5)');
      case 3:
        return this.i18n.pick('مقبول (3/5)', 'Average (3/5)');
      case 2:
        return this.i18n.pick('يحتاج تحسين (2/5)', 'Below Average (2/5)');
      case 1:
        return this.i18n.pick('سيئ (1/5)', 'Poor (1/5)');
      default:
        return '';
    }
  }
}
