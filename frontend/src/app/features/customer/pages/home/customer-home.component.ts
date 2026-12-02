import { Component, DestroyRef, OnInit, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  LucideArrowLeft,
  LucideArrowRight,
  LucideBadgeCheck,
  LucideBanknote,
  LucideChevronDown,
  LucideClock,
  LucideFlame,
  LucideHeart,
  LucideHistory,
  LucideMapPin,
  LucideRefreshCw,
  LucideSearch,
  LucideSparkles,
  LucideStore,
  LucideZap,
} from '@lucide/angular';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  BannerDto,
  OrderSummaryDto,
  StoreCategoryDto,
  StoreSummaryDto,
} from '../../../../core/models/api.models';
import { AreaSelectionService } from '../../../../core/services/area-selection.service';
import { AuthService } from '../../../../core/services/auth.service';
import { DiscoveryService, resolveMediaUrl } from '../../../../core/services/discovery.service';
import { FavoritesService } from '../../../../core/services/favorites.service';
import { StoreRealtimeService } from '../../../../core/services/store-realtime.service';
import { getCategoryVisual } from '../../../../core/utils/category-visual.util';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';
import { NawlyStoreCardComponent } from '../../../../shared/components/store-card/nawly-store-card.component';

interface OrderAgainCard {
  order: OrderSummaryDto;
  slug: string | null;
}

interface QuickCraving {
  ar: string;
  en: string;
  query: string;
}

const QUICK_CRAVINGS: readonly QuickCraving[] = [
  { ar: 'مشويات وكفتة', en: 'Charcoal Grills', query: 'مشويات' },
  { ar: 'كشري وطواجن', en: 'Koshary', query: 'كشري' },
  { ar: 'مخبوزات وفطير', en: 'Fresh Bakery', query: 'مخبز' },
  { ar: 'سوبرماركت ومقاضي', en: 'Groceries', query: 'سوبر' },
  { ar: 'صيدلية وأدوية', en: 'Pharmacy', query: 'صيدلية' },
];

@Component({
  selector: 'nawly-customer-home',
  standalone: true,
  imports: [
    FormsModule,
    RouterLink,
    NawlyAppShellPublicComponent,
    NawlyStoreCardComponent,
    LucideMapPin,
    LucideChevronDown,
    LucideSearch,
    LucideSparkles,
    LucideFlame,
    LucideZap,
    LucideBanknote,
    LucideBadgeCheck,
    LucideClock,
    LucideHeart,
    LucideHistory,
    LucideStore,
    LucideRefreshCw,
    LucideArrowLeft,
    LucideArrowRight,
  ],
  template: `
    <nawly-app-shell-public>
      <div class="w-full">
        <!-- Offline Catalog Notice -->
        @if (discovery.usingOfflineReference()) {
          <div class="bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-center text-xs font-label font-bold text-amber-900">
            {{ i18n.dict().offlineCatalogBanner }}
          </div>
        }

        <!-- Flagship Quick-Commerce Split Hero -->
        <section class="px-4 sm:px-6 pt-5 sm:pt-7 pb-4">
          <div class="max-w-7xl mx-auto nawly-mesh-hero rounded-[2rem] p-6 sm:p-9 lg:p-11 text-white shadow-2xl shadow-slate-950/15 overflow-hidden relative">
            <div class="nawly-subtle-grid absolute inset-0 opacity-40 pointer-events-none"></div>

            <div class="relative z-10 grid grid-cols-1 xl:grid-cols-12 gap-8 xl:gap-10 items-center">
              <!-- Start Column: Headline + Command Search Bar + Quick Cravings -->
              <div class="xl:col-span-7 min-w-0 space-y-5">
                <div class="inline-flex items-center gap-2 bg-white/10 backdrop-blur-md border border-white/15 px-3.5 py-1.5 rounded-full text-xs font-label font-bold text-amber-200 max-w-full">
                  <svg lucideSparkles [size]="14" class="text-orange-400 shrink-0" />
                  <span class="truncate">
                    {{
                      i18n.pick(
                        'توصيل فوري لكل بيت في قرية نوى والعزب المجاورة',
                        'Instant hyperlocal delivery across Nawa Village & hamlets'
                      )
                    }}
                  </span>
                </div>

                <h1 class="text-3xl sm:text-4xl lg:text-[44px] font-headline font-bold leading-[1.24] tracking-tight">
                  {{
                    i18n.pick(
                      'كل طلبات بيتك من محلات نوى،',
                      'Everything you love from Nawa stores,'
                    )
                  }}
                  <span class="block bg-gradient-to-l from-[#FF8A3D] via-[#FFB347] to-[#FFD166] bg-clip-text text-transparent mt-1">
                    {{
                      i18n.pick(
                        'توصلك ساخنة وبسعر المحل الرسمي!',
                        'delivered fast at official counter prices!'
                      )
                    }}
                  </span>
                </h1>

                <p class="text-sm sm:text-base text-slate-300 max-w-2xl leading-relaxed">
                  {{
                    i18n.pick(
                      'المطاعم، المشويات، الأفران، السوبرماركت، والصيدليات في تطبيق واحد — اطلب في ثوانٍ وادفع كاش بالكامل عند الاستلام.',
                      'Top local grills, bakeries, supermarkets, and pharmacies in one place — order in seconds and pay 100% Cash on Delivery.'
                    )
                  }}
                </p>

                <!-- Elevated Command Search Bar -->
                <form
                  (ngSubmit)="submitHeroSearch()"
                  class="bg-white rounded-2xl p-2 shadow-xl shadow-black/20 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 border border-white/40"
                >
                  <button
                    type="button"
                    (click)="areaSelection.openModal()"
                    class="sm:w-56 min-h-[50px] px-3.5 rounded-xl bg-[#FFF6F0] hover:bg-[#FFECE0] border border-[#FFDCC7] text-[#0F1D33] flex items-center justify-between gap-2 text-xs font-label font-bold cursor-pointer transition-colors shrink-0"
                  >
                    <span class="flex items-center gap-2 min-w-0">
                      <span class="w-6 h-6 rounded-full bg-light-primary text-white flex items-center justify-center shrink-0">
                        <svg lucideMapPin [size]="13" [strokeWidth]="2.5" />
                      </span>
                      <span class="truncate">{{ selectedAreaLabel() }}</span>
                    </span>
                    <svg lucideChevronDown [size]="15" class="text-light-primary shrink-0" />
                  </button>

                  <div class="relative flex-1 min-w-0">
                    <span
                      class="pointer-events-none absolute inset-y-0 start-0 flex w-11 items-center justify-center text-[#7C8798]"
                      aria-hidden="true"
                    >
                      <svg lucideSearch [size]="19" [strokeWidth]="2.2" />
                    </span>
                    <input
                      type="search"
                      name="heroSearch"
                      [(ngModel)]="searchInput"
                      [placeholder]="
                        i18n.pick(
                          'ابحث عن كشري، مشويات، فطير، لبن، أو اسم محل...',
                          'Search koshary, grills, bakery, milk, or store...'
                        )
                      "
                      class="nawly-search-input w-full h-12 ps-11 pe-3 bg-transparent text-sm font-medium text-[#0F1D33] placeholder:text-[#7C8798] focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    class="nawly-btn-primary min-h-[50px] px-7 rounded-xl text-sm shrink-0"
                  >
                    <span>{{ i18n.pick('ابحث الآن', 'Search') }}</span>
                  </button>
                </form>

                <!-- 1-Tap Popular Cravings Strip -->
                <div class="flex flex-wrap items-center gap-2 pt-1">
                  <span class="inline-flex items-center gap-1 text-xs font-label font-bold text-slate-300 me-1">
                    <svg lucideFlame [size]="14" class="text-orange-400" />
                    <span>{{ i18n.pick('الأكثر طلباً:', 'Trending:') }}</span>
                  </span>
                  @for (chip of quickCravings; track chip.query) {
                    <button
                      type="button"
                      (click)="quickSearch(chip.query)"
                      class="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-label font-semibold text-white transition-all cursor-pointer"
                    >
                      {{ i18n.pick(chip.ar, chip.en) }}
                    </button>
                  }
                </div>
              </div>

              <!-- End Column: Editorial Culinary Showcase + Floating Live Trust Cards -->
              <div class="xl:col-span-5 min-w-0">
                <!-- Desktop / Wide Showcase Card -->
                <div class="relative rounded-3xl overflow-hidden border border-white/20 shadow-2xl group">
                  <img
                    src="images/hero-nawa-feast.jpg"
                    [alt]="i18n.pick('توصيل أشهى المأكولات والمقاضي في قرية نوى', 'Fresh food and grocery delivery in Nawa')"
                    class="w-full h-60 sm:h-72 xl:h-80 object-cover transition-transform duration-700 group-hover:scale-105"
                  />
                  <div class="absolute inset-0 bg-gradient-to-t from-[#09111F]/90 via-[#09111F]/25 to-transparent"></div>

                  <!-- Bottom Floating Dual Glass Highlights inside Visual Frame -->
                  <div class="absolute inset-x-3.5 bottom-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div class="nawly-glass-dark border border-white/20 rounded-2xl p-3 flex items-center gap-3">
                      <span class="w-10 h-10 rounded-xl bg-orange-500/25 text-orange-300 flex items-center justify-center shrink-0">
                        <svg lucideZap [size]="19" [strokeWidth]="2.3" />
                      </span>
                      <div class="min-w-0">
                        <p class="text-[11px] text-slate-300 font-label">
                          {{ i18n.pick('أجرة التوصيل بالقرية', 'Village Delivery') }}
                        </p>
                        <p class="text-sm font-headline font-bold text-white">
                          {{ i18n.pick('تبدأ من', 'From') }}
                          <span class="nawly-price text-amber-300 ms-1">{{ i18n.formatEgp(10) }}</span>
                        </p>
                      </div>
                    </div>

                    <div class="nawly-glass-dark border border-white/20 rounded-2xl p-3 flex items-center gap-3">
                      <span class="w-10 h-10 rounded-xl bg-emerald-500/25 text-emerald-300 flex items-center justify-center shrink-0">
                        <svg lucideBadgeCheck [size]="19" [strokeWidth]="2.3" />
                      </span>
                      <div class="min-w-0">
                        <p class="text-[11px] text-slate-300 font-label">
                          {{ i18n.pick('ضمان الأسعار', 'Price Promise') }}
                        </p>
                        <p class="text-sm font-headline font-bold text-white truncate">
                          {{ i18n.pick('نفس سعر الكاشير 100%', '100% Counter Price') }}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Main Discovery Container -->
        <div class="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-9 space-y-11">
          <!-- Value Proposition Bento Strip -->
          <section class="grid grid-cols-1 md:grid-cols-3 gap-4" aria-label="Platform highlights">
            <div class="nawly-card p-4 sm:p-5 flex items-center gap-4">
              <div class="w-12 h-12 rounded-2xl bg-orange-50 border border-orange-200/70 text-light-primary flex items-center justify-center shrink-0">
                <svg lucideClock [size]="22" [strokeWidth]="2.2" />
              </div>
              <div class="min-w-0">
                <h2 class="font-headline font-bold text-sm sm:text-base text-[#0F1D33]">
                  {{ i18n.pick('توصيل سريع 20–35 دقيقة', 'Fast 20–35 Min Delivery') }}
                </h2>
                <p class="text-xs text-[#525E71] mt-0.5">
                  {{ i18n.pick('كباتن محليون من أبناء قرية نوى يعرفون كل شارع وحارة', 'Local Nawa riders who know every street & landmark') }}
                </p>
              </div>
            </div>

            <div class="nawly-card p-4 sm:p-5 flex items-center gap-4">
              <div class="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200/70 text-emerald-600 flex items-center justify-center shrink-0">
                <svg lucideBanknote [size]="22" [strokeWidth]="2.2" />
              </div>
              <div class="min-w-0">
                <h2 class="font-headline font-bold text-sm sm:text-base text-[#0F1D33]">
                  {{ i18n.pick('الدفع نقداً عند الاستلام', '100% Cash on Delivery') }}
                </h2>
                <p class="text-xs text-[#525E71] mt-0.5">
                  {{ i18n.pick('استلم طلبك وتأكد منه أولاً ثم ادفع كاش بدون تعقيد', 'Receive your order at your door and pay cash easily') }}
                </p>
              </div>
            </div>

            <div class="nawly-card p-4 sm:p-5 flex items-center gap-4">
              <div class="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200/70 text-amber-600 flex items-center justify-center shrink-0">
                <svg lucideBadgeCheck [size]="22" [strokeWidth]="2.2" />
              </div>
              <div class="min-w-0">
                <h2 class="font-headline font-bold text-sm sm:text-base text-[#0F1D33]">
                  {{ i18n.pick('بدون أي زيادة على المنيو', 'Zero Menu Markups') }}
                </h2>
                <p class="text-xs text-[#525E71] mt-0.5">
                  {{ i18n.pick('تدفع نفس سعر المطعم أو السوبرماركت الرسمي بالضبط', 'Pay the exact in-store price with transparent zone fees') }}
                </p>
              </div>
            </div>
          </section>

          <!-- Promotional Banners Carousel (when active banners exist) -->
          @if (banners().length > 0) {
            <section aria-label="Promotions" class="relative">
              @if (activeBanner(); as banner) {
                <div class="nawly-card overflow-hidden">
                  <div class="relative h-52 sm:h-64 nawly-mesh-hero text-white flex items-center">
                    @if (bannerImageUrl(banner); as imgUrl) {
                      <img
                        [src]="imgUrl"
                        [alt]="i18n.pick(banner.titleAr, banner.title)"
                        class="absolute inset-0 w-full h-full object-cover"
                      />
                      <div class="absolute inset-0 bg-gradient-to-t from-[#0B1526]/85 via-[#0B1526]/40 to-transparent"></div>
                    }
                    <div class="relative z-10 p-6 sm:p-10 max-w-2xl space-y-3">
                      <h2 class="text-xl sm:text-3xl font-headline font-bold">
                        {{ i18n.pick(banner.titleAr, banner.title) }}
                      </h2>
                      @if (banner.targetType !== 'None') {
                        <button
                          type="button"
                          (click)="openBanner(banner)"
                          class="nawly-btn-primary text-sm"
                        >
                          <span>{{ i18n.pick('استكشف العرض', 'Explore offer') }}</span>
                          @if (i18n.isRtl()) {
                            <svg lucideArrowLeft [size]="17" />
                          } @else {
                            <svg lucideArrowRight [size]="17" />
                          }
                        </button>
                      }
                    </div>
                  </div>
                </div>
              }
            </section>
          }

          <!-- Photographic Bento Categories Strip -->
          <section class="space-y-5">
            <div class="flex flex-wrap items-end justify-between gap-3">
              <div>
                <span class="text-xs font-label font-bold text-light-primary">
                  {{ i18n.pick('تسوق حسب القسم', 'Shop by Department') }}
                </span>
                <h2 class="text-2xl sm:text-3xl font-headline font-bold text-[#0F1D33] mt-0.5">
                  {{ i18n.pick('ماذا تريد أن تطلب اليوم؟', 'What would you like to order today?') }}
                </h2>
              </div>
              <a
                routerLink="/stores"
                class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white border border-[#E6DFD5] hover:border-light-primary text-xs font-label font-bold text-[#0F1D33] hover:text-light-primary transition-all shadow-2xs"
              >
                <span>{{ i18n.pick('عرض كل المحلات', 'View all stores') }}</span>
                @if (i18n.isRtl()) {
                  <svg lucideArrowLeft [size]="15" />
                } @else {
                  <svg lucideArrowRight [size]="15" />
                }
              </a>
            </div>

            @if (loadingInitial()) {
              <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                @for (n of [1, 2, 3, 4, 5]; track n) {
                  <div class="nawly-skeleton h-36 w-full rounded-3xl"></div>
                }
              </div>
            } @else {
              <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                @for (cat of categories(); track cat.id) {
                  <a
                    [routerLink]="['/stores']"
                    [queryParams]="{ categoryId: cat.id }"
                    class="group relative h-36 sm:h-40 rounded-3xl overflow-hidden shadow-sm hover:shadow-xl transition-all duration-300 border border-[#E6DFD5]"
                  >
                    <img
                      [src]="categoryVisual(cat).coverImage"
                      [alt]="i18n.pick(cat.nameAr, cat.name)"
                      loading="lazy"
                      class="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-110"
                    />
                    <div class="absolute inset-0 bg-gradient-to-t from-[#09111F]/90 via-[#09111F]/35 to-black/10"></div>

                    <div class="relative z-10 h-full p-4 flex flex-col justify-between">
                      <span
                        class="w-10 h-10 rounded-2xl bg-white/95 backdrop-blur-xs shadow-sm flex items-center justify-center transition-transform group-hover:scale-105"
                        [class]="categoryVisual(cat).textClass"
                        aria-hidden="true"
                      >
                        <span class="material-symbols-outlined text-xl">{{ categoryVisual(cat).icon }}</span>
                      </span>

                      <div class="flex items-end justify-between gap-2">
                        <span class="font-headline font-bold text-sm sm:text-base text-white leading-snug">
                          {{ i18n.pick(cat.nameAr, cat.name) }}
                        </span>
                        <span
                          class="w-7 h-7 rounded-full bg-white/20 group-hover:bg-light-primary text-white flex items-center justify-center transition-colors shrink-0"
                          aria-hidden="true"
                        >
                          @if (i18n.isRtl()) {
                            <svg lucideArrowLeft [size]="13" [strokeWidth]="2.5" />
                          } @else {
                            <svg lucideArrowRight [size]="13" [strokeWidth]="2.5" />
                          }
                        </span>
                      </div>
                    </div>
                  </a>
                }
              </div>
            }
          </section>

          <!-- Signed-in: Favorites Row -->
          @if (auth.isAuthenticated() && favorites.favorites().length > 0) {
            <section class="space-y-4">
              <div class="flex items-center justify-between gap-2">
                <h2 class="text-xl sm:text-2xl font-headline font-bold text-[#0F1D33] flex items-center gap-2">
                  <svg lucideHeart [size]="22" class="text-rose-500" fill="currentColor" />
                  <span>{{ i18n.pick('متاجرك المفضلة', 'Your Favorites') }}</span>
                </h2>
                <a routerLink="/account/favorites" class="text-xs font-label font-bold text-light-primary hover:underline">
                  {{ i18n.pick('عرض الكل', 'See all') }}
                </a>
              </div>

              <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                @for (store of favorites.favorites().slice(0, 3); track store.id) {
                  <nawly-store-card [store]="store" />
                }
              </div>
            </section>
          }

          <!-- Signed-in: Order Again Row -->
          @if (auth.isAuthenticated() && orderAgainCards().length > 0) {
            <section class="space-y-4">
              <div class="flex items-center justify-between gap-2">
                <h2 class="text-xl sm:text-2xl font-headline font-bold text-[#0F1D33] flex items-center gap-2">
                  <svg lucideHistory [size]="22" class="text-light-primary" />
                  <span>{{ i18n.pick('اطلب مرة أخرى بضغطة زر', 'Order Again') }}</span>
                </h2>
                <a routerLink="/orders" class="text-xs font-label font-bold text-light-primary hover:underline">
                  {{ i18n.pick('سجل الطلبات', 'Orders history') }}
                </a>
              </div>

              <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
                @for (item of orderAgainCards(); track item.order.id) {
                  <div class="nawly-card nawly-card-interactive p-5 flex items-center justify-between gap-3">
                    <div class="min-w-0 space-y-1">
                      <p class="text-xs font-code font-bold text-[#7C8798] ltr-num">
                        #{{ item.order.orderNumber }}
                      </p>
                      <h3 class="font-headline font-bold text-base text-[#0F1D33] truncate">
                        {{ i18n.pick(item.order.storeNameAr, item.order.storeName) }}
                      </h3>
                      <p class="text-xs text-[#525E71]">
                        <span class="ltr-num">{{ item.order.itemCount }}</span>
                        {{ i18n.pick('أصناف', 'items') }} •
                        <span class="nawly-price font-bold text-light-primary">{{ i18n.formatEgp(item.order.total) }}</span>
                      </p>
                    </div>

                    <a
                      [routerLink]="item.slug ? ['/stores', item.slug] : ['/stores']"
                      class="min-h-[42px] px-4 py-2 rounded-xl bg-light-primary-container hover:bg-light-primary text-light-primary hover:text-white text-xs font-label font-bold inline-flex items-center gap-1.5 transition-colors shrink-0"
                    >
                      <svg lucideRefreshCw [size]="14" />
                      <span>{{ i18n.pick('اطلب مجدداً', 'Reorder') }}</span>
                    </a>
                  </div>
                }
              </div>
            </section>
          }

          <!-- Error Card -->
          @if (apiError(); as err) {
            <div class="nawly-card p-6 sm:p-8 space-y-4">
              <div class="nawly-banner-error" role="alert">
                <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">error</span>
                <div>
                  <p>{{ err.message }}</p>
                </div>
              </div>
              <button type="button" class="nawly-btn-primary" (click)="reloadStores()">
                <svg lucideRefreshCw [size]="17" />
                <span>{{ i18n.dict().retry }}</span>
              </button>
            </div>
          } @else {
            <!-- Open Now Section -->
            <section class="space-y-5">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div class="inline-flex items-center gap-1.5 text-xs font-label font-bold text-emerald-700 mb-1">
                    <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                    <span>{{ i18n.pick('متاح للتوصيل الفوري', 'Delivering Right Now') }}</span>
                  </div>
                  <h2 class="text-2xl sm:text-3xl font-headline font-bold text-[#0F1D33]">
                    {{ i18n.pick('المحلات المفتوحة الآن في نوى', 'Open Now in Nawa') }}
                  </h2>
                  <p class="text-sm text-[#525E71] mt-0.5">
                    {{
                      areaSelection.selectedArea()
                        ? i18n.pick(
                            'توصل مباشرة إلى ' + areaSelection.selectedArea()!.nameAr,
                            'Delivering straight to ' + areaSelection.selectedArea()!.name
                          )
                        : i18n.pick('اطلب الآن واستلم طلبك ساخناً لحد باب بيتك', 'Order now for fresh doorstep delivery')
                    }}
                  </p>
                </div>

                @if (openStores().length > 0) {
                  <span class="px-3.5 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-label font-extrabold shadow-2xs">
                    <span class="ltr-num">{{ openStores().length }}</span>
                    {{ i18n.pick('متجر متاح الآن', 'stores open') }}
                  </span>
                }
              </div>

              @if (loadingStores()) {
                <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                  @for (n of [1, 2, 3]; track n) {
                    <div class="nawly-skeleton h-72 w-full rounded-3xl"></div>
                  }
                </div>
              } @else if (openStores().length > 0) {
                <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                  @for (store of openStores(); track store.id) {
                    <nawly-store-card [store]="store" />
                  }
                </div>
              } @else if (allStores().length > 0) {
                <div class="nawly-banner-warning">
                  <svg lucideClock [size]="19" class="shrink-0 mt-0.5" />
                  <span>
                    {{
                      i18n.pick(
                        'جميع المحلات في هذه المنطقة مغلقة حالياً — يمكنك تصفحها بالأسفل للاطلاع على المنيو وساعات العمل.',
                        'All stores in this area are currently closed — browse them below to preview menus.'
                      )
                    }}
                  </span>
                </div>
              }
            </section>

            <!-- All Stores Section -->
            <section class="space-y-5">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 class="text-2xl sm:text-3xl font-headline font-bold text-[#0F1D33]">
                    {{ i18n.pick('دليل متاجر ومطاعم قرية نوى', 'All Nawa Village Stores') }}
                  </h2>
                  <p class="text-sm text-[#525E71] mt-0.5">
                    {{ i18n.pick('تصفح كافة المطاعم والمحلات المشتركة في منطقتك', 'Explore every participating local merchant') }}
                  </p>
                </div>
                <span class="px-3.5 py-1.5 rounded-full bg-white border border-[#E6DFD5] text-[#0F1D33] text-xs font-label font-extrabold shadow-2xs">
                  <span class="ltr-num">{{ totalAllStores() }}</span>
                  {{ i18n.pick('متجر', 'stores') }}
                </span>
              </div>

              @if (loadingStores()) {
                <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                  @for (n of [1, 2, 3]; track n) {
                    <div class="nawly-skeleton h-72 w-full rounded-3xl"></div>
                  }
                </div>
              } @else if (allStores().length === 0) {
                <div class="nawly-card p-8 sm:p-12 text-center space-y-4">
                  <div class="w-16 h-16 mx-auto rounded-2xl bg-orange-50 text-light-primary flex items-center justify-center">
                    <svg lucideStore [size]="32" />
                  </div>
                  <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
                    {{ i18n.pick('لا توجد متاجر متاحة في هذه المنطقة حالياً', 'No stores available in this area right now') }}
                  </h3>
                  <p class="text-sm text-[#525E71] max-w-md mx-auto">
                    {{
                      i18n.pick(
                        'جرّب اختيار منطقة أخرى داخل قرية نوى أو تصفح جميع المحلات، أو تواصل معنا عبر واتساب لاقتراح متجر.',
                        'Try picking another area in Nawa, browse all areas, or message us on WhatsApp.'
                      )
                    }}
                  </p>
                  <div class="flex flex-wrap items-center justify-center gap-3 pt-2">
                    <button type="button" class="nawly-btn-primary" (click)="areaSelection.openModal()">
                      {{ i18n.pick('جرّب منطقة أخرى', 'Try another area') }}
                    </button>
                    <a
                      href="https://wa.me/201024567890"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="nawly-btn-outline"
                    >
                      {{ i18n.pick('تواصل عبر واتساب', 'WhatsApp Support') }}
                    </a>
                  </div>
                </div>
              } @else {
                <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                  @for (store of allStores(); track store.id) {
                    <nawly-store-card [store]="store" />
                  }
                </div>

                @if (allStores().length < totalAllStores()) {
                  <div class="pt-4 text-center">
                    <button
                      type="button"
                      class="nawly-btn-outline px-8"
                      [disabled]="loadingMore()"
                      (click)="loadMoreStores()"
                    >
                      {{
                        loadingMore()
                          ? i18n.dict().loading
                          : i18n.pick('عرض المزيد من المحلات', 'Load more stores')
                      }}
                    </button>
                  </div>
                }
              }
            </section>
          }
        </div>
      </div>
    </nawly-app-shell-public>
  `,
})
export class CustomerHomeComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly storeRealtime = inject(StoreRealtimeService);
  protected readonly auth = inject(AuthService);
  protected readonly discovery = inject(DiscoveryService);
  protected readonly areaSelection = inject(AreaSelectionService);
  protected readonly favorites = inject(FavoritesService);
  protected readonly i18n = inject(I18nService);

  protected readonly quickCravings = QUICK_CRAVINGS;
  protected readonly banners = signal<BannerDto[]>([]);
  protected readonly bannerIndex = signal(0);
  protected readonly categories = signal<StoreCategoryDto[]>([]);
  protected readonly openStores = signal<StoreSummaryDto[]>([]);
  protected readonly allStores = signal<StoreSummaryDto[]>([]);
  protected readonly totalAllStores = signal(0);
  protected readonly orderAgainCards = signal<OrderAgainCard[]>([]);

  protected readonly loadingInitial = signal(true);
  protected readonly loadingStores = signal(true);
  protected readonly loadingMore = signal(false);
  protected readonly apiError = signal<ParsedApiError | null>(null);

  protected searchInput = '';
  private currentPage = 1;
  private initialized = false;

  protected readonly activeBanner = computed(() => {
    const list = this.banners();
    if (!list.length) return null;
    return list[this.bannerIndex() % list.length];
  });

  protected readonly selectedAreaLabel = computed(() => {
    const sel = this.areaSelection.selectedArea();
    if (!sel) return this.i18n.pick('كل مناطق قرية نوى', 'All Nawa areas');
    return this.i18n.pick(sel.nameAr, sel.name) || this.i18n.pick('قرية نوى', 'Nawa Village');
  });

  constructor() {
    effect(() => {
      const areaId = this.areaSelection.selectedAreaId();
      if (this.initialized) {
        this.loadStoresForArea(areaId);
      }
    });

    effect(() => {
      if (this.auth.isAuthenticated()) {
        this.loadOrderAgain();
      } else {
        this.orderAgainCards.set([]);
      }
    });
  }

  ngOnInit(): void {
    this.initialized = true;
    this.areaSelection.ensureLoaded();

    forkJoin({
      banners: this.discovery.getBanners().pipe(catchError(() => of([]))),
      categories: this.discovery.getCategories().pipe(catchError(() => of([]))),
    })
      .pipe(finalize(() => this.loadingInitial.set(false)))
      .subscribe({
        next: ({ banners, categories }) => {
          this.banners.set((banners ?? []).filter((b) => b.isActive).sort((a, b) => a.sortOrder - b.sortOrder));
          this.categories.set((categories ?? []).filter((c) => c.isActive).sort((a, b) => a.sortOrder - b.sortOrder));
        },
      });

    this.loadStoresForArea(this.areaSelection.selectedAreaId());

    this.storeRealtime.storeAvailability$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((evt) => {
        if (evt.status !== 'Active') {
          this.openStores.update((list) => list.filter((s) => s.id !== evt.storeId));
          this.allStores.update((list) => list.filter((s) => s.id !== evt.storeId));
          return;
        }

        this.allStores.update((list) =>
          list.map((s) =>
            s.id === evt.storeId
              ? {
                  ...s,
                  name: evt.summary?.name ?? s.name,
                  nameAr: evt.summary?.nameAr ?? s.nameAr,
                  isOpenNow: evt.isOpenNow,
                  minOrderAmount: evt.minOrderAmount,
                  deliveryMode: evt.deliveryMode,
                  estimatedMinutes: evt.summary?.estimatedMinutes ?? s.estimatedMinutes,
                }
              : s,
          ),
        );

        this.openStores.update((list) => {
          const exists = list.some((s) => s.id === evt.storeId);
          if (!evt.isOpenNow) {
            return exists ? list.filter((s) => s.id !== evt.storeId) : list;
          }
          if (exists) {
            return list.map((s) =>
              s.id === evt.storeId
                ? {
                    ...s,
                    name: evt.summary?.name ?? s.name,
                    nameAr: evt.summary?.nameAr ?? s.nameAr,
                    isOpenNow: true,
                    minOrderAmount: evt.minOrderAmount,
                    deliveryMode: evt.deliveryMode,
                    estimatedMinutes: evt.summary?.estimatedMinutes ?? s.estimatedMinutes,
                  }
                : s,
            );
          }
          const fromAll = this.allStores().find((s) => s.id === evt.storeId);
          const candidate = fromAll
            ? { ...fromAll, isOpenNow: true }
            : evt.summary
              ? { ...evt.summary, isOpenNow: true }
              : null;
          return candidate ? [candidate, ...list] : list;
        });
      });

    this.storeRealtime.reconnected$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.loadStoresForArea(this.areaSelection.selectedAreaId());
      });
  }

  protected reloadStores(): void {
    this.loadStoresForArea(this.areaSelection.selectedAreaId());
  }

  protected loadMoreStores(): void {
    if (this.loadingMore()) return;
    this.loadingMore.set(true);
    const nextPage = this.currentPage + 1;

    this.discovery
      .searchStores({
        areaId: this.areaSelection.selectedAreaId(),
        pageIndex: nextPage,
        pageSize: 12,
      })
      .pipe(finalize(() => this.loadingMore.set(false)))
      .subscribe({
        next: (res) => {
          this.currentPage = nextPage;
          this.allStores.update((prev) => [...prev, ...res.data]);
          this.totalAllStores.set(res.totalCount);
        },
        error: () => {},
      });
  }

  protected submitHeroSearch(): void {
    const q = this.searchInput.trim();
    if (q) {
      void this.router.navigate(['/search'], { queryParams: { q } });
    } else {
      void this.router.navigate(['/stores']);
    }
  }

  protected quickSearch(query: string): void {
    void this.router.navigate(['/search'], { queryParams: { q: query } });
  }

  protected categoryVisual(cat: StoreCategoryDto) {
    return getCategoryVisual(`${cat.name} ${cat.nameAr}`, cat.iconRef);
  }

  protected bannerImageUrl(banner: BannerDto): string | null {
    return resolveMediaUrl(banner.imageRef);
  }

  protected stepBanner(delta: number): void {
    const len = this.banners().length;
    if (len <= 1) return;
    this.bannerIndex.update((i) => (i + delta + len) % len);
  }

  protected openBanner(banner: BannerDto): void {
    switch (banner.targetType) {
      case 'Category':
        void this.router.navigate(['/stores'], {
          queryParams: banner.targetId ? { categoryId: banner.targetId } : undefined,
        });
        break;
      case 'Store':
        if (banner.targetId) {
          this.discovery.getStoreById(banner.targetId).subscribe({
            next: (st) => void this.router.navigate(['/stores', st.slug]),
            error: () => void this.router.navigate(['/stores']),
          });
        } else {
          void this.router.navigate(['/stores']);
        }
        break;
      case 'ExternalUrl':
        if (banner.targetUrl && /^https?:\/\//i.test(banner.targetUrl)) {
          globalThis.open(banner.targetUrl, '_blank', 'noopener,noreferrer');
        }
        break;
      default:
        void this.router.navigate(['/stores']);
        break;
    }
  }

  private loadStoresForArea(areaId: string | null): void {
    this.loadingStores.set(true);
    this.apiError.set(null);
    this.currentPage = 1;

    forkJoin({
      openNow: this.discovery.searchStores({ areaId, openNow: true, pageIndex: 1, pageSize: 12 }),
      all: this.discovery.searchStores({ areaId, pageIndex: 1, pageSize: 12 }),
    })
      .pipe(finalize(() => this.loadingStores.set(false)))
      .subscribe({
        next: ({ openNow, all }) => {
          this.openStores.set(openNow.data);
          this.allStores.set(all.data);
          this.totalAllStores.set(all.totalCount);
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  private loadOrderAgain(): void {
    this.discovery.getRecentOrders(3).subscribe({
      next: (res) => {
        const seenStores = new Set<string>();
        const uniqueOrders = (res.data ?? []).filter((o) => {
          if (seenStores.has(o.storeId)) return false;
          seenStores.add(o.storeId);
          return true;
        });

        const cards: OrderAgainCard[] = uniqueOrders.map((order) => ({ order, slug: null }));
        this.orderAgainCards.set(cards);

        for (const entry of cards) {
          this.discovery.getStoreById(entry.order.storeId).subscribe({
            next: (details) => {
              this.orderAgainCards.update((curr) =>
                curr.map((c) =>
                  c.order.id === entry.order.id ? { ...c, slug: details.slug } : c,
                ),
              );
            },
            error: () => {},
          });
        }
      },
      error: () => {},
    });
  }
}
