import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideArrowLeft,
  LucideArrowRight,
  LucideBike,
  LucideClock,
  LucideHeart,
  LucideShoppingBag,
  LucideStar,
} from '@lucide/angular';
import { I18nService } from '../../../core/i18n/i18n.service';
import { StoreSummaryDto } from '../../../core/models/api.models';
import { resolveMediaUrl } from '../../../core/services/discovery.service';
import { FavoritesService } from '../../../core/services/favorites.service';
import { getCategoryVisual } from '../../../core/utils/category-visual.util';

@Component({
  selector: 'nawly-store-card',
  standalone: true,
  imports: [
    RouterLink,
    LucideClock,
    LucideHeart,
    LucideStar,
    LucideBike,
    LucideShoppingBag,
    LucideArrowLeft,
    LucideArrowRight,
  ],
  template: `
    <article
      class="group relative nawly-card nawly-card-interactive overflow-hidden flex flex-col h-full"
      [class.opacity-80]="!store().isOpenNow"
    >
      <!-- Panoramic 16:9 Culinary / Store Cover Header -->
      <div class="relative h-44 w-full overflow-hidden bg-[#142238]">
        <a
          [routerLink]="['/stores', store().slug]"
          class="block w-full h-full focus-visible:outline-none"
          [attr.aria-label]="storeName()"
        >
          <img
            [src]="bannerImageUrl()"
            [alt]="storeName()"
            loading="lazy"
            class="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
            [class.grayscale-[35%]]="!store().isOpenNow"
          />
          <div
            class="absolute inset-0 bg-gradient-to-t from-[#0B1526]/80 via-[#0B1526]/20 to-black/15 pointer-events-none"
          ></div>
        </a>

        <!-- Top-Start Status Pill -->
        <div class="absolute top-3 start-3 z-10 flex flex-wrap items-center gap-1.5 pointer-events-none">
          <span
            class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-label font-bold backdrop-blur-md shadow-xs border"
            [class.bg-emerald-500/90]="store().isOpenNow"
            [class.text-white]="store().isOpenNow"
            [class.border-emerald-300/40]="store().isOpenNow"
            [class.bg-slate-900/80]="!store().isOpenNow"
            [class.text-slate-200]="!store().isOpenNow"
            [class.border-white/15]="!store().isOpenNow"
          >
            <span
              class="w-1.5 h-1.5 rounded-full"
              [class.bg-white]="store().isOpenNow"
              [class.bg-slate-400]="!store().isOpenNow"
            ></span>
            <span>
              {{
                store().isOpenNow
                  ? i18n.pick('مفتوح الآن', 'Open now')
                  : i18n.pick('مغلق حالياً', 'Closed')
              }}
            </span>
          </span>

          @if (store().deliveryMode === 'PickupOnly') {
            <span
              class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-label font-bold bg-amber-400 text-[#0F1D33] shadow-xs"
            >
              <svg lucideShoppingBag [size]="12" [strokeWidth]="2.4" />
              <span>{{ i18n.pick('استلام فقط', 'Pickup') }}</span>
            </span>
          }
        </div>

        <!-- Top-End Floating Favorite Button -->
        <button
          type="button"
          class="absolute top-3 end-3 z-20 w-10 h-10 rounded-full backdrop-blur-md flex items-center justify-center border transition-all cursor-pointer shadow-sm"
          [class.bg-rose-500]="isFav()"
          [class.border-rose-400]="isFav()"
          [class.text-white]="isFav()"
          [class.bg-white/90]="!isFav()"
          [class.border-white/60]="!isFav()"
          [class.text-[#0F1D33]]="!isFav()"
          [class.hover:bg-white]="!isFav()"
          [class.hover:text-rose-500]="!isFav()"
          [disabled]="favorites.isToggling(store().id)"
          [attr.aria-pressed]="isFav()"
          [attr.aria-label]="
            isFav()
              ? i18n.pick('إزالة من المفضلة', 'Remove from favorites')
              : i18n.pick('إضافة إلى المفضلة', 'Add to favorites')
          "
          (click)="onToggleFavorite($event)"
        >
          <svg
            lucideHeart
            [size]="18"
            [strokeWidth]="2.3"
            [attr.fill]="isFav() ? 'currentColor' : 'none'"
          />
        </button>

        <!-- Bottom-End Floating ETA Capsule -->
        <div
          class="absolute bottom-3 end-3 z-10 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/95 backdrop-blur-xs text-[#0F1D33] text-xs font-label font-extrabold shadow-md pointer-events-none"
        >
          <svg lucideClock [size]="13" [strokeWidth]="2.4" class="text-light-primary" />
          <span class="ltr-num">{{ store().estimatedMinutes }}</span>
          <span>{{ i18n.pick('دقيقة', 'min') }}</span>
        </div>
      </div>

      <!-- Card Body with Overlapping Store Badge -->
      <a
        [routerLink]="['/stores', store().slug]"
        class="flex-1 flex flex-col justify-between px-4 sm:px-5 pb-4 pt-0 focus-visible:outline-none"
      >
        <div>
          <!-- Overlapping Logo + Rating Row -->
          <div class="flex items-end justify-between gap-3 -mt-6 mb-3 relative z-10">
            @if (logoUrl(); as url) {
              <img
                [src]="url"
                [alt]="storeName()"
                loading="lazy"
                class="w-14 h-14 rounded-2xl object-cover bg-white p-0.5 border-2 border-white shadow-md shrink-0"
              />
            } @else {
              <div
                class="w-14 h-14 rounded-2xl border-2 border-white shadow-md flex items-center justify-center shrink-0"
                [class]="visual().bgClass + ' ' + visual().textClass"
                aria-hidden="true"
              >
                <span class="material-symbols-outlined text-2xl">{{ visual().icon }}</span>
              </div>
            }

            <!-- Star Rating Pill -->
            <span
              class="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#FAF6F0] border border-[#EAE2D7] text-xs font-label font-bold text-[#0F1D33]"
            >
              <svg lucideStar [size]="13" [strokeWidth]="2.2" class="text-amber-500" fill="currentColor" />
              @if (totalReviews() > 0) {
                <span class="ltr-num">{{ store().ratingAvg.toFixed(1) }}</span>
                <span class="text-[#7C8798] font-normal ltr-num">({{ totalReviews() }})</span>
              } @else {
                <span class="text-light-primary">{{ i18n.pick('جديد', 'New') }}</span>
              }
            </span>
          </div>

          <h3
            class="font-headline font-bold text-lg text-[#0F1D33] group-hover:text-light-primary transition-colors leading-snug line-clamp-1"
          >
            {{ storeName() }}
          </h3>

          <p class="text-xs font-label font-semibold text-[#525E71] mt-0.5 line-clamp-1">
            {{ categoryLabel() }}
          </p>
        </div>

        <!-- Bottom Pricing & CTA Bar -->
        <div class="mt-4 pt-3.5 border-t border-[#EFEAE2] flex items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5 text-xs font-label font-bold">
            @if (store().deliveryMode !== 'PickupOnly') {
              <span
                class="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-light-primary-container text-light-primary"
              >
                <svg lucideBike [size]="13" [strokeWidth]="2.3" />
                <span class="nawly-price">{{ i18n.formatEgp(store().deliveryFee) }}</span>
              </span>
            }

            <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#F3EFEA] text-[#525E71]">
              <span>{{ i18n.pick('أقل طلب', 'Min') }}</span>
              <span class="nawly-price text-[#0F1D33]">{{ i18n.formatEgp(store().minOrderAmount) }}</span>
            </span>
          </div>

          <span
            class="w-8 h-8 rounded-xl bg-[#F3EFEA] group-hover:bg-light-primary text-[#0F1D33] group-hover:text-white flex items-center justify-center transition-colors shrink-0"
            aria-hidden="true"
          >
            @if (i18n.isRtl()) {
              <svg lucideArrowLeft [size]="16" [strokeWidth]="2.4" />
            } @else {
              <svg lucideArrowRight [size]="16" [strokeWidth]="2.4" />
            }
          </span>
        </div>
      </a>
    </article>
  `,
})
export class NawlyStoreCardComponent {
  protected readonly i18n = inject(I18nService);
  protected readonly favorites = inject(FavoritesService);

  readonly store = input.required<StoreSummaryDto>();

  protected readonly storeName = computed(() =>
    this.i18n.pick(this.store().nameAr, this.store().name),
  );

  protected readonly categoryLabel = computed(() =>
    this.i18n.pick(this.store().categoryNameAr, this.store().categoryName),
  );

  protected readonly logoUrl = computed(() => resolveMediaUrl(this.store().logoRef));

  protected readonly visual = computed(() =>
    getCategoryVisual(`${this.store().categoryName} ${this.store().categoryNameAr}`),
  );

  protected readonly bannerImageUrl = computed(
    () => resolveMediaUrl(this.store().coverRef) || this.visual().coverImage,
  );

  protected readonly totalReviews = computed(
    () => this.store().ratingCount ?? this.store().reviewCount ?? 0,
  );

  protected readonly isFav = computed(() => this.favorites.isFavorite(this.store().id));

  protected onToggleFavorite(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.favorites.toggleFavorite(this.store());
  }
}
