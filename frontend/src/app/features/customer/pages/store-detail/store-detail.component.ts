import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  MenuCategoryWithProductsDto,
  ProductDto,
  ReviewDto,
  StoreDetailsDto,
  StoreOpeningHourDto,
} from '../../../../core/models/api.models';
import {
  CartService,
  CartStoreSnapshot,
  DifferentStoreCartError,
} from '../../../../core/services/cart.service';
import { DiscoveryService, resolveMediaUrl } from '../../../../core/services/discovery.service';
import { FavoritesService } from '../../../../core/services/favorites.service';
import { StoreRealtimeService } from '../../../../core/services/store-realtime.service';
import { ToastService } from '../../../../core/services/toast.service';
import { getCategoryVisual } from '../../../../core/utils/category-visual.util';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';
import { NawlyProductSheetComponent } from '../../../../shared/components/product-sheet/nawly-product-sheet.component';

const DAY_ORDER: readonly { key: string; ar: string; en: string }[] = [
  { key: 'Saturday', ar: 'السبت', en: 'Saturday' },
  { key: 'Sunday', ar: 'الأحد', en: 'Sunday' },
  { key: 'Monday', ar: 'الاثنين', en: 'Monday' },
  { key: 'Tuesday', ar: 'الثلاثاء', en: 'Tuesday' },
  { key: 'Wednesday', ar: 'الأربعاء', en: 'Wednesday' },
  { key: 'Thursday', ar: 'الخميس', en: 'Thursday' },
  { key: 'Friday', ar: 'الجمعة', en: 'Friday' },
];

@Component({
  selector: 'nawly-store-detail',
  standalone: true,
  imports: [
    FormsModule,
    RouterLink,
    NawlyAppShellPublicComponent,
    NawlyProductSheetComponent,
  ],
  template: `
    <nawly-app-shell-public>
      @if (loading()) {
        <div class="max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
          <div class="nawly-skeleton h-52 w-full rounded-3xl"></div>
          <div class="nawly-skeleton h-14 w-2/3 rounded-xl"></div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="nawly-skeleton h-32 w-full rounded-2xl"></div>
            <div class="nawly-skeleton h-32 w-full rounded-2xl"></div>
          </div>
        </div>
      } @else if (notFound()) {
        <div class="max-w-xl w-full mx-auto px-4 py-16 text-center space-y-5">
          <div class="w-20 h-20 mx-auto rounded-full bg-light-primary-container text-light-primary flex items-center justify-center">
            <span class="material-symbols-outlined text-4xl" aria-hidden="true">storefront</span>
          </div>
          <h1 class="text-2xl font-headline font-bold text-slate-900">
            {{ i18n.pick('المتجر غير موجود', 'Store not found') }}
          </h1>
          <p class="text-sm text-slate-600">
            {{
              i18n.pick(
                'لم نتمكن من العثور على هذا المتجر. ربما تم تغيير الرابط أو إغلاق المتجر.',
                'We could not find this store. It may have moved or is no longer active.'
              )
            }}
          </p>
          <div class="flex justify-center gap-3">
            <a routerLink="/stores" class="nawly-btn-primary">
              {{ i18n.dict().navBrowseStores }}
            </a>
            <a routerLink="/" class="nawly-btn-outline">
              {{ i18n.pick('الرئيسية', 'Home') }}
            </a>
          </div>
        </div>
      } @else if (apiError(); as err) {
        <div class="max-w-xl w-full mx-auto px-4 py-12">
          <div class="nawly-card p-6 space-y-4">
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">error</span>
              <span>{{ err.message }}</span>
            </div>
            <button type="button" class="nawly-btn-primary" (click)="reloadCurrentStore()">
              {{ i18n.dict().retry }}
            </button>
          </div>
        </div>
      } @else if (store(); as st) {
        <!-- Store Cover Hero Banner (Cinematic Culinary Header) -->
        <section class="relative bg-[#0B1526] text-white overflow-hidden">
          <img
            [src]="coverUrl()"
            [alt]="storeName()"
            class="absolute inset-0 w-full h-full object-cover opacity-50 scale-[1.01]"
          />
          <div class="absolute inset-0 bg-gradient-to-t from-[#09111F] via-[#09111F]/75 to-[#09111F]/35"></div>
          <div class="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 py-7 sm:py-11 space-y-6">
            <!-- Top Bar: Back + Share & Favorite -->
            <div class="flex items-center justify-between gap-3">
              <a
                routerLink="/stores"
                class="min-h-[44px] px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 backdrop-blur-xs text-white text-xs font-label font-bold inline-flex items-center gap-2 transition-colors"
              >
                <span class="material-symbols-outlined text-lg" aria-hidden="true">
                  {{ i18n.isRtl() ? 'arrow_forward' : 'arrow_back' }}
                </span>
                <span>{{ i18n.pick('الرجوع لدليل المحلات', 'Back to stores') }}</span>
              </a>

              <div class="flex items-center gap-2">
                <button
                  type="button"
                  (click)="shareStore()"
                  class="w-11 h-11 rounded-xl bg-white/15 hover:bg-white/25 backdrop-blur-xs text-white flex items-center justify-center cursor-pointer transition-colors"
                  [attr.aria-label]="i18n.pick('مشاركة رابط المتجر', 'Share store link')"
                >
                  <span class="material-symbols-outlined text-xl" aria-hidden="true">share</span>
                </button>

                <button
                  type="button"
                  (click)="toggleFavorite()"
                  class="w-11 h-11 rounded-xl bg-white/15 hover:bg-white/25 backdrop-blur-xs flex items-center justify-center cursor-pointer transition-colors"
                  [class.text-rose-300]="isFav()"
                  [class.text-white]="!isFav()"
                  [attr.aria-pressed]="isFav()"
                  [attr.aria-label]="i18n.pick('إضافة للمفضلة', 'Toggle favorite')"
                >
                  <span
                    class="material-symbols-outlined text-xl"
                    [class.material-symbols-filled]="isFav()"
                    aria-hidden="true"
                  >
                    favorite
                  </span>
                </button>
              </div>
            </div>

            <!-- Store Identity & Metrics -->
            <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div class="flex items-start gap-4 min-w-0">
                @if (logoUrl(); as logo) {
                  <img
                    [src]="logo"
                    [alt]="storeName()"
                    class="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl object-cover bg-white border-2 border-white/30 shadow-md shrink-0"
                  />
                } @else {
                  <div
                    class="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl bg-white shadow-md flex items-center justify-center shrink-0"
                    [class]="visual().textClass"
                    aria-hidden="true"
                  >
                    <span class="material-symbols-outlined text-4xl sm:text-5xl">{{ visual().icon }}</span>
                  </div>
                }

                <div class="min-w-0 space-y-2">
                  <div class="flex flex-wrap items-center gap-2">
                    <span
                      class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-label font-bold transition-colors duration-300"
                      [class.bg-emerald-500]="canOrderNow()"
                      [class.text-white]="canOrderNow()"
                      [class.bg-amber-400]="!canOrderNow() && isActivelyPaused()"
                      [class.text-slate-950]="!canOrderNow() && isActivelyPaused()"
                      [class.bg-slate-800/80]="!canOrderNow() && !isActivelyPaused()"
                      [class.text-slate-100]="!canOrderNow() && !isActivelyPaused()"
                    >
                      <span>{{ statusChipText() }}</span>
                    </span>

                    <span class="px-3 py-1 rounded-full bg-white/15 text-xs font-label font-semibold">
                      {{ i18n.pick(st.categoryNameAr, st.categoryName) }}
                    </span>

                    @if (st.deliveryMode === 'PickupOnly') {
                      <span class="px-3 py-1 rounded-full bg-amber-400 text-slate-950 text-xs font-label font-bold">
                        {{ i18n.pick('استلام من المحل فقط', 'Pickup only') }}
                      </span>
                    }
                  </div>

                  <h1 class="text-2xl sm:text-4xl font-headline font-bold leading-tight">
                    {{ storeName() }}
                  </h1>

                  @if (storeDescription()) {
                    <p class="text-sm sm:text-base text-white/90 max-w-2xl leading-relaxed">
                      {{ storeDescription() }}
                    </p>
                  }
                </div>
              </div>

              <!-- Key Metrics Glass Box (Stitch c_05) -->
              <div class="bg-black/25 backdrop-blur-xs border border-white/15 rounded-2xl p-4 grid grid-cols-3 gap-4 text-center shrink-0">
                <button
                  type="button"
                  (click)="activeTab.set('reviews')"
                  class="px-2 hover:bg-white/10 rounded-xl py-1 transition-colors cursor-pointer"
                >
                  <div class="flex items-center justify-center gap-1 text-base font-headline font-bold text-amber-300">
                    <span class="material-symbols-outlined text-lg" style="font-variation-settings: 'FILL' 1;" aria-hidden="true">
                      star
                    </span>
                    <span class="ltr-num">{{ st.ratingCount > 0 ? st.ratingAvg.toFixed(1) : '—' }}</span>
                  </div>
                  <span class="block text-[11px] text-white/80 mt-0.5">
                    @if (st.ratingCount > 0) {
                      <span class="ltr-num">{{ st.ratingCount }}</span> {{ i18n.pick('تقييم', 'reviews') }}
                    } @else {
                      {{ i18n.pick('متجر جديد', 'New store') }}
                    }
                  </span>
                </button>

                <div class="border-s border-white/15 px-2 py-1">
                  <div class="text-base font-headline font-bold text-white">
                    <span class="ltr-num">{{ totalPrepMinutes() }}</span> {{ i18n.pick('د', 'm') }}
                  </div>
                  <span class="block text-[11px] text-white/80 mt-0.5">
                    {{ i18n.pick('وقت التجهيز', 'Prep time') }}
                  </span>
                </div>

                <div class="border-s border-white/15 px-2 py-1">
                  <div class="text-base font-headline font-bold text-emerald-300 nawly-price">
                    {{ i18n.formatEgp(st.minOrderAmount) }}
                  </div>
                  <span class="block text-[11px] text-white/80 mt-0.5">
                    {{ i18n.pick('الحد الأدنى', 'Min order') }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Closed / Paused Banner (Brief C-05) -->
        @if (!canOrderNow()) {
          <div class="bg-amber-50 border-b border-amber-200 px-4 py-3.5">
            <div class="max-w-7xl mx-auto flex items-center gap-3 text-sm font-label font-bold text-amber-950">
              <span class="material-symbols-outlined text-warning shrink-0" aria-hidden="true">schedule</span>
              <span>{{ closedBannerText() }}</span>
            </div>
          </div>
        }

        <!-- Top Tabs Bar (Menu / Reviews / Info) -->
        <div class="bg-white border-b border-slate-200">
          <div class="max-w-7xl mx-auto px-4 sm:px-6 flex items-center gap-2 overflow-x-auto nawly-no-scrollbar">
            <button
              type="button"
              (click)="activeTab.set('menu')"
              class="min-h-[52px] px-5 border-b-2 text-sm font-label font-bold whitespace-nowrap cursor-pointer transition-colors"
              [class.border-light-primary]="activeTab() === 'menu'"
              [class.text-light-primary]="activeTab() === 'menu'"
              [class.border-transparent]="activeTab() !== 'menu'"
              [class.text-slate-600]="activeTab() !== 'menu'"
            >
              {{ i18n.pick('قائمة الأصناف (المنيو)', 'Menu') }}
            </button>

            <button
              type="button"
              (click)="activeTab.set('reviews')"
              class="min-h-[52px] px-5 border-b-2 text-sm font-label font-bold whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              [class.border-light-primary]="activeTab() === 'reviews'"
              [class.text-light-primary]="activeTab() === 'reviews'"
              [class.border-transparent]="activeTab() !== 'reviews'"
              [class.text-slate-600]="activeTab() !== 'reviews'"
            >
              <span>{{ i18n.pick('التقييمات والمراجعات', 'Reviews') }}</span>
              @if (st.ratingCount > 0) {
                <span class="px-2 py-0.5 rounded-full bg-slate-100 text-xs font-code ltr-num">
                  {{ st.ratingCount }}
                </span>
              }
            </button>

            <button
              type="button"
              (click)="activeTab.set('info')"
              class="min-h-[52px] px-5 border-b-2 text-sm font-label font-bold whitespace-nowrap cursor-pointer transition-colors"
              [class.border-light-primary]="activeTab() === 'info'"
              [class.text-light-primary]="activeTab() === 'info'"
              [class.border-transparent]="activeTab() !== 'info'"
              [class.text-slate-600]="activeTab() !== 'info'"
            >
              {{ i18n.pick('معلومات ومواعيد العمل', 'Store Info & Hours') }}
            </button>
          </div>
        </div>

        <!-- Main Tab Content + Desktop Sticky Mini-Cart -->
        <div
          class="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8"
          [class.pb-28]="cartService.totalCount() > 0"
          [class.lg:pb-8]="true"
        >
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <!-- Primary Tab Panel (8/12) -->
            <div class="lg:col-span-8 space-y-6">
              @if (activeTab() === 'menu') {
                <!-- Sticky Menu Category Tabs + In-Menu Search -->
                <div class="sticky top-20 z-30 bg-light-surface/95 backdrop-blur-xs py-3 space-y-3 border-b border-slate-200/70">
                  <div class="flex items-center gap-2 overflow-x-auto nawly-no-scrollbar">
                    @for (cat of menuCategories(); track cat.id) {
                      <button
                        type="button"
                        (click)="scrollToCategory(cat.id)"
                        class="min-h-[40px] px-4 rounded-full text-xs font-label font-bold whitespace-nowrap border cursor-pointer transition-colors"
                        [class.bg-light-primary]="activeMenuCategoryId() === cat.id"
                        [class.text-white]="activeMenuCategoryId() === cat.id"
                        [class.border-light-primary]="activeMenuCategoryId() === cat.id"
                        [class.bg-white]="activeMenuCategoryId() !== cat.id"
                        [class.text-slate-700]="activeMenuCategoryId() !== cat.id"
                        [class.border-slate-200]="activeMenuCategoryId() !== cat.id"
                      >
                        {{ i18n.pick(cat.nameAr, cat.name) }}
                      </button>
                    }
                  </div>

                  <div class="relative">
                    <span
                      class="pointer-events-none absolute inset-y-0 start-0 flex w-11 items-center justify-center text-slate-400"
                      aria-hidden="true"
                    >
                      <span class="material-symbols-outlined text-xl">search</span>
                    </span>
                    <input
                      type="search"
                      [ngModel]="menuFilter()"
                      (ngModelChange)="menuFilter.set($event)"
                      [placeholder]="i18n.pick('ابحث داخل قائمة المتجر...', 'Search inside store menu...')"
                      class="w-full h-11 ps-11 pe-4 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-light-primary focus:outline-none"
                    />
                  </div>
                </div>

                @if (filteredMenuCategories().length === 0) {
                  <div class="nawly-card p-10 text-center space-y-3">
                    <span class="material-symbols-outlined text-4xl text-slate-300" aria-hidden="true">restaurant_menu</span>
                    <p class="text-sm font-label font-bold text-slate-700">
                      {{ i18n.pick('لا توجد أصناف مطابقة داخل المنيو.', 'No matching items in menu.') }}
                    </p>
                  </div>
                } @else {
                  <div class="space-y-8">
                    @for (cat of filteredMenuCategories(); track cat.id) {
                      <section [id]="'menu-cat-' + cat.id" class="scroll-mt-52 space-y-4">
                        <div class="flex items-center justify-between gap-2">
                          <h2 class="text-xl font-headline font-bold text-slate-900">
                            {{ i18n.pick(cat.nameAr, cat.name) }}
                          </h2>
                          <span class="text-xs font-label font-semibold text-slate-500">
                            <span class="ltr-num">{{ cat.products.length }}</span>
                            {{ cat.products.length === 1 ? i18n.pick('صنف', 'item') : i18n.pick('أصناف', 'items') }}
                          </span>
                        </div>

                        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                          @for (prod of cat.products; track prod.id) {
                            <article
                              class="nawly-card nawly-card-interactive p-4 sm:p-5 flex flex-col justify-between gap-4"
                              [class.opacity-60]="!prod.isAvailable"
                            >
                              <button
                                type="button"
                                (click)="openProductSheet(prod)"
                                class="flex items-start gap-3.5 text-start cursor-pointer min-w-0"
                              >
                                @if (productImage(prod); as pImg) {
                                  <img
                                    [src]="pImg"
                                    [alt]="i18n.pick(prod.nameAr, prod.name)"
                                    loading="lazy"
                                    class="w-20 h-20 rounded-2xl object-cover border border-slate-200 shrink-0"
                                  />
                                } @else {
                                  <div
                                    class="w-20 h-20 rounded-2xl border flex items-center justify-center shrink-0"
                                    [class]="visual().bgClass + ' ' + visual().textClass + ' ' + visual().borderClass"
                                    aria-hidden="true"
                                  >
                                    <span class="material-symbols-outlined text-3xl">{{ visual().icon }}</span>
                                  </div>
                                }

                                <div class="min-w-0 flex-1 space-y-1">
                                  <div class="flex flex-wrap items-center gap-1.5">
                                    <h3 class="font-headline font-bold text-base text-slate-900 leading-snug">
                                      {{ i18n.pick(prod.nameAr, prod.name) }}
                                    </h3>
                                    @if (!prod.isAvailable) {
                                      <span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[11px] font-label font-bold">
                                        {{ i18n.pick('نفد حالياً', 'Sold out') }}
                                      </span>
                                    }
                                  </div>

                                  @if (i18n.pick(prod.descriptionAr, prod.description); as desc) {
                                    <p class="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                                      {{ desc }}
                                    </p>
                                  }

                                  @if (prod.optionGroups.length > 0) {
                                    <span class="inline-block text-[11px] font-label font-semibold text-light-primary">
                                      {{ i18n.pick('خيارات قابلة للتخصيص', 'Customizable options') }}
                                    </span>
                                  }
                                </div>
                              </button>

                              <div class="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                                <div class="flex items-baseline gap-2">
                                  <span class="text-base font-headline font-bold text-slate-900 nawly-price">
                                    {{ i18n.formatEgp(prod.price) }}
                                  </span>
                                  @if (prod.compareAtPrice && prod.compareAtPrice > prod.price) {
                                    <span class="text-xs text-slate-400 line-through nawly-price">
                                      {{ i18n.formatEgp(prod.compareAtPrice) }}
                                    </span>
                                  }
                                </div>

                                <button
                                  type="button"
                                  [disabled]="!canOrderNow() || !prod.isAvailable"
                                  (click)="quickAddOrSheet(prod)"
                                  class="nawly-btn-primary min-h-[42px] px-4 py-2 rounded-xl text-xs"
                                >
                                  <span class="material-symbols-outlined text-base" aria-hidden="true">add</span>
                                  <span>{{ i18n.pick('إضافة للسلة', 'Add') }}</span>
                                </button>
                              </div>
                            </article>
                          }
                        </div>
                      </section>
                    }
                  </div>
                }
              } @else if (activeTab() === 'reviews') {
                <!-- Reviews Tab -->
                <div class="nawly-card p-6 space-y-6">
                  <div class="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
                    <div class="flex items-center gap-4">
                      <div class="text-center">
                        <p class="text-3xl font-headline font-bold text-slate-900 ltr-num">
                          {{ st.ratingCount > 0 ? st.ratingAvg.toFixed(1) : '—' }}
                        </p>
                        <p class="text-xs text-slate-500">
                          <span class="ltr-num">{{ st.ratingCount }}</span> {{ i18n.pick('تقييم', 'reviews') }}
                        </p>
                      </div>
                    </div>

                    <div class="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        (click)="filterReviews(null)"
                        class="min-h-[38px] px-3.5 rounded-full text-xs font-label font-bold border cursor-pointer"
                        [class.bg-light-primary]="ratingFilter() === null"
                        [class.text-white]="ratingFilter() === null"
                        [class.border-light-primary]="ratingFilter() === null"
                        [class.bg-white]="ratingFilter() !== null"
                        [class.text-slate-700]="ratingFilter() !== null"
                        [class.border-slate-200]="ratingFilter() !== null"
                      >
                        {{ i18n.pick('الكل', 'All') }}
                      </button>
                      @for (star of [5, 4, 3, 2, 1]; track star) {
                        <button
                          type="button"
                          (click)="filterReviews(star)"
                          class="min-h-[38px] px-3 rounded-full text-xs font-label font-bold border inline-flex items-center gap-1 cursor-pointer"
                          [class.bg-light-primary]="ratingFilter() === star"
                          [class.text-white]="ratingFilter() === star"
                          [class.border-light-primary]="ratingFilter() === star"
                          [class.bg-white]="ratingFilter() !== star"
                          [class.text-slate-700]="ratingFilter() !== star"
                          [class.border-slate-200]="ratingFilter() !== star"
                        >
                          <span class="ltr-num">{{ star }}</span>
                          <span class="material-symbols-outlined text-sm text-amber-400" style="font-variation-settings: 'FILL' 1;" aria-hidden="true">
                            star
                          </span>
                        </button>
                      }
                    </div>
                  </div>

                  @if (loadingReviews()) {
                    <div class="space-y-3">
                      <div class="nawly-skeleton h-24 w-full"></div>
                      <div class="nawly-skeleton h-24 w-full"></div>
                    </div>
                  } @else if (reviews().length === 0) {
                    <div class="py-8 text-center space-y-2">
                      <span class="material-symbols-outlined text-4xl text-slate-300" aria-hidden="true">rate_review</span>
                      <p class="text-sm font-label font-bold text-slate-700">
                        {{ i18n.pick('لا توجد تقييمات من العملاء بعد.', 'No customer reviews yet.') }}
                      </p>
                      <p class="text-xs text-slate-500">
                        {{ i18n.pick('كن أول من يطلب ويشارك تقييمه لأهالي نوى!', 'Be the first to order and review this store!') }}
                      </p>
                    </div>
                  } @else {
                    <div class="divide-y divide-slate-100">
                      @for (rev of reviews(); track rev.id) {
                        <div class="py-4 space-y-2">
                          <div class="flex flex-wrap items-center justify-between gap-2">
                            <div class="flex items-center gap-2">
                              <span class="font-headline font-bold text-sm text-slate-900">
                                {{ rev.customerFirstName }}
                              </span>
                              <span class="inline-flex items-center gap-0.5 text-amber-500">
                                @for (n of [1, 2, 3, 4, 5]; track n) {
                                  <span
                                    class="material-symbols-outlined text-sm"
                                    [class.material-symbols-filled]="n <= rev.storeRating"
                                    aria-hidden="true"
                                  >
                                    star
                                  </span>
                                }
                              </span>
                            </div>
                            <span class="text-xs text-slate-400 tabular-nums">{{ formatCairoDate(rev.createdAt) }}</span>
                          </div>

                          @if (rev.comment) {
                            <p class="text-sm text-slate-700 leading-relaxed">{{ rev.comment }}</p>
                          }

                          @if (rev.storeReply) {
                            <div class="mt-2 rounded-xl bg-light-primary-container/35 border border-light-primary/20 p-3 text-xs text-slate-800">
                              <span class="font-label font-bold text-light-primary block mb-0.5">
                                {{ i18n.pick('رد المتجر:', 'Store reply:') }}
                              </span>
                              <span>{{ rev.storeReply }}</span>
                            </div>
                          }
                        </div>
                      }
                    </div>

                    @if (reviews().length < totalReviewsCount()) {
                      <div class="pt-3 text-center">
                        <button type="button" class="nawly-btn-outline" (click)="loadMoreReviews()">
                          {{ i18n.pick('عرض المزيد من التقييمات', 'Load more reviews') }}
                        </button>
                      </div>
                    }
                  }
                </div>
              } @else {
                <!-- Store Info & Hours Tab (Brief C-05) -->
                <div class="nawly-card p-6 space-y-6">
                  <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div class="space-y-4">
                      <h2 class="text-lg font-headline font-bold text-slate-900">
                        {{ i18n.pick('تفاصيل التواصل والموقع', 'Contact & Location') }}
                      </h2>

                      <div class="space-y-3 text-sm">
                        <div class="flex items-start gap-3">
                          <span class="material-symbols-outlined text-xl text-light-primary mt-0.5" aria-hidden="true">location_on</span>
                          <div>
                            <p class="font-label font-bold text-slate-900">{{ i18n.pick('العنوان', 'Address') }}</p>
                            <p class="text-slate-600">{{ st.addressText }}</p>
                          </div>
                        </div>

                        <div class="flex items-start gap-3">
                          <span class="material-symbols-outlined text-xl text-light-primary mt-0.5" aria-hidden="true">call</span>
                          <div>
                            <p class="font-label font-bold text-slate-900">{{ i18n.pick('هاتف المتجر', 'Phone') }}</p>
                            <a
                              [href]="'tel:' + st.phone"
                              class="font-code font-bold text-light-primary hover:underline ltr-num"
                              dir="ltr"
                            >
                              {{ st.phone }}
                            </a>
                          </div>
                        </div>

                        <div class="flex items-start gap-3">
                          <span class="material-symbols-outlined text-xl text-light-primary mt-0.5" aria-hidden="true">local_shipping</span>
                          <div>
                            <p class="font-label font-bold text-slate-900">{{ i18n.pick('طريقة التوصيل', 'Delivery Mode') }}</p>
                            <p class="text-slate-600">{{ deliveryModeLabel() }}</p>
                          </div>
                        </div>

                        @if (st.latitude && st.longitude) {
                          <a
                            [href]="'https://www.openstreetmap.org/?mlat=' + st.latitude + '&mlon=' + st.longitude + '#map=17/' + st.latitude + '/' + st.longitude"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-label font-bold text-light-primary transition-colors"
                          >
                            <span class="material-symbols-outlined text-lg" aria-hidden="true">map</span>
                            <span>{{ i18n.pick('عرض موقع المحل على الخريطة (OSM)', 'View store pin on OpenStreetMap') }}</span>
                          </a>
                        }
                      </div>
                    </div>

                    <div class="space-y-4">
                      <h2 class="text-lg font-headline font-bold text-slate-900">
                        {{ i18n.pick('ساعات العمل الأسبوعية (بتوقيت القاهرة)', 'Weekly Opening Hours (Cairo Time)') }}
                      </h2>

                      <ul class="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-slate-50/70 px-4">
                        @for (row of orderedOpeningHours(); track row.dayKey) {
                          <li
                            class="py-2.5 flex items-center justify-between gap-2 text-xs font-label"
                            [class.font-bold]="row.isToday"
                            [class.text-light-primary]="row.isToday"
                          >
                            <span>{{ i18n.pick(row.arDay, row.enDay) }}</span>
                            @if (row.slot) {
                              <span class="tabular-nums text-slate-700">
                                {{ formatTime12h(row.slot.opensAt) }} – {{ formatTime12h(row.slot.closesAt) }}
                              </span>
                            } @else {
                              <span class="text-slate-400">{{ i18n.pick('مغلق', 'Closed') }}</span>
                            }
                          </li>
                        }
                      </ul>
                    </div>
                  </div>
                </div>
              }
            </div>

            <!-- Desktop Sticky Mini-Cart Sidebar (4/12, Stitch c_05) -->
            <aside class="hidden lg:block lg:col-span-4 sticky top-24">
              <div class="nawly-card p-6 space-y-5">
                <div class="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div class="flex items-center gap-2">
                    <span class="material-symbols-outlined text-2xl text-light-primary" aria-hidden="true">shopping_cart</span>
                    <h2 class="text-lg font-headline font-bold text-slate-900">
                      {{ i18n.pick('سلة طلباتك', 'Your Cart') }}
                    </h2>
                  </div>
                  <span class="px-2.5 py-0.5 rounded-full bg-light-primary-container text-light-primary text-xs font-code font-bold ltr-num">
                    {{ cartService.totalCount() }}
                  </span>
                </div>

                @if (cartService.isEmpty()) {
                  <div class="py-6 text-center space-y-2">
                    <span class="material-symbols-outlined text-4xl text-slate-300" aria-hidden="true">shopping_bag</span>
                    <p class="text-sm text-slate-500">
                      {{ i18n.pick('اختر أصنافاً من القائمة لإضافتها إلى سلتك.', 'Pick items from the menu to start your order.') }}
                    </p>
                  </div>
                } @else {
                  @if (cartService.cart()?.storeId !== st.id) {
                    <div class="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-950 font-label">
                      {{
                        i18n.pick(
                          'السلة الحالية من متجر: ' + (cartService.cart()?.storeNameAr || cartService.cart()?.storeName),
                          'Current cart is from: ' + (cartService.cart()?.storeName || '')
                        )
                      }}
                    </div>
                  } @else {
                    <!-- Min Order Progress -->
                    @if (st.minOrderAmount > 0) {
                      @if (cartService.itemsSubtotal() < st.minOrderAmount) {
                        <div class="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs font-label font-semibold text-amber-950">
                          {{ i18n.pick('أضف', 'Add') }}
                          <span class="nawly-price font-bold mx-1">{{ i18n.formatEgp(st.minOrderAmount - cartService.itemsSubtotal()) }}</span>
                          {{ i18n.pick('للوصول للحد الأدنى للطلب', 'more to reach minimum order') }}
                        </div>
                      } @else {
                        <div class="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs font-label font-semibold text-emerald-800 flex items-center gap-1.5">
                          <span class="material-symbols-outlined text-base" aria-hidden="true">check_circle</span>
                          <span>{{ i18n.pick('تم استيفاء الحد الأدنى للطلب', 'Minimum order reached') }}</span>
                        </div>
                      }
                    }
                  }

                  <ul class="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                    @for (item of cartService.cart()?.items ?? []; track item.id) {
                      <li class="py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div class="min-w-0">
                          <p class="font-label font-bold text-slate-900 truncate">
                            <span class="ltr-num text-light-primary">{{ item.quantity }}×</span>
                            {{ i18n.pick(item.productNameAr, item.productName) }}
                          </p>
                          @if (item.selectedOptions.length > 0) {
                            <p class="text-[11px] text-slate-500 truncate">
                              {{ formatOptionSummary(item) }}
                            </p>
                          }
                        </div>
                        <span class="font-label font-bold text-slate-900 nawly-price shrink-0">
                          {{ i18n.formatEgp(item.lineTotal) }}
                        </span>
                      </li>
                    }
                  </ul>

                  <div class="rounded-xl bg-slate-50 p-3.5 flex items-center justify-between text-sm font-headline font-bold text-slate-900">
                    <span>{{ i18n.pick('مجموع الأصناف', 'Items subtotal') }}</span>
                    <span class="nawly-price text-light-primary">{{ i18n.formatEgp(cartService.itemsSubtotal()) }}</span>
                  </div>

                  <a routerLink="/cart" class="nawly-btn-primary w-full">
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">shopping_cart_checkout</span>
                    <span>{{ i18n.pick('عرض السلة والمتابعة', 'View cart & checkout') }}</span>
                  </a>
                }
              </div>
            </aside>
          </div>
        </div>

        <!-- Mobile Sticky Bottom Cart Bar (Brief C-05) -->
        @if (cartService.totalCount() > 0) {
          <div class="lg:hidden fixed bottom-16 inset-x-0 z-30 p-3 bg-gradient-to-t from-light-surface via-light-surface/95 to-transparent">
            <a
              routerLink="/cart"
              class="nawly-btn-primary w-full min-h-[54px] px-5 py-3 rounded-2xl justify-between gap-3"
            >
              <span class="inline-flex items-center gap-2">
                <span class="px-2.5 py-0.5 rounded-lg bg-white/20 font-code text-xs ltr-num">
                  {{ cartService.totalCount() }}
                </span>
                <span>{{ i18n.pick('عرض السلة', 'View cart') }}</span>
              </span>
              <span class="nawly-price font-bold">{{ i18n.formatEgp(cartService.itemsSubtotal()) }}</span>
            </a>
          </div>
        }

        <!-- C-06 Product Sheet -->
        <nawly-product-sheet
          [product]="sheetProduct()"
          [store]="storeSnapshot()"
          (closed)="sheetProduct.set(null)"
          (saved)="sheetProduct.set(null)"
        />
      }
    </nawly-app-shell-public>
  `,
})
export class StoreDetailComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly discovery = inject(DiscoveryService);
  private readonly favorites = inject(FavoritesService);
  private readonly storeRealtime = inject(StoreRealtimeService);
  private readonly toast = inject(ToastService);
  protected readonly cartService = inject(CartService);
  protected readonly i18n = inject(I18nService);

  protected readonly store = signal<StoreDetailsDto | null>(null);
  protected readonly menuCategories = signal<MenuCategoryWithProductsDto[]>([]);
  protected readonly reviews = signal<ReviewDto[]>([]);
  protected readonly totalReviewsCount = signal(0);
  protected readonly ratingFilter = signal<number | null>(null);

  protected readonly loading = signal(true);
  protected readonly loadingReviews = signal(false);
  protected readonly notFound = signal(false);
  protected readonly apiError = signal<ParsedApiError | null>(null);

  protected readonly activeTab = signal<'menu' | 'reviews' | 'info'>('menu');
  protected readonly activeMenuCategoryId = signal<string>('');
  protected readonly menuFilter = signal('');
  protected readonly sheetProduct = signal<ProductDto | null>(null);
  private readonly nowTick = signal<number>(Date.now());

  private reviewsPage = 1;
  private currentSlug = '';
  private pauseExpiryTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly storeName = computed(() => {
    const s = this.store();
    return s ? this.i18n.pick(s.nameAr, s.name) : '';
  });

  protected readonly storeDescription = computed(() => {
    const s = this.store();
    return s ? this.i18n.pick(s.descriptionAr, s.description) : '';
  });

  protected readonly logoUrl = computed(() => resolveMediaUrl(this.store()?.logoRef));
  protected readonly coverUrl = computed(
    () => resolveMediaUrl(this.store()?.coverRef) || this.visual().coverImage,
  );

  protected readonly visual = computed(() => {
    const s = this.store();
    return getCategoryVisual(s ? `${s.categoryName} ${s.categoryNameAr}` : '');
  });

  protected readonly isFav = computed(() => {
    const s = this.store();
    return s ? this.favorites.isFavorite(s.id) : false;
  });

  protected readonly isActivelyPaused = computed(() => {
    const s = this.store();
    if (!s?.pausedUntil) return false;
    return new Date(s.pausedUntil).getTime() > this.nowTick();
  });

  protected readonly canOrderNow = computed(() => {
    const s = this.store();
    return Boolean(s && s.status === 'Active' && s.isOpenNow && s.isAcceptingOrders && !this.isActivelyPaused());
  });

  protected readonly totalPrepMinutes = computed(() => {
    const s = this.store();
    return s ? s.defaultPrepMinutes + (s.busyExtraMinutes || 0) : 20;
  });

  protected readonly storeSnapshot = computed<CartStoreSnapshot | null>(() => {
    const s = this.store();
    if (!s) return null;
    return {
      id: s.id,
      slug: s.slug,
      name: s.name,
      nameAr: s.nameAr,
      minOrderAmount: s.minOrderAmount,
      isOpenNow: s.isOpenNow,
      isAcceptingOrders: s.isAcceptingOrders,
      deliveryMode: s.deliveryMode,
    };
  });

  protected readonly filteredMenuCategories = computed(() => {
    const q = this.menuFilter().trim().toLowerCase();
    const cats = [...this.menuCategories()].sort((a, b) => a.sortOrder - b.sortOrder);
    if (!q) return cats;

    return cats
      .map((c) => ({
        ...c,
        products: c.products.filter((p) =>
          `${p.name} ${p.nameAr} ${p.description ?? ''} ${p.descriptionAr ?? ''}`.toLowerCase().includes(q),
        ),
      }))
      .filter((c) => c.products.length > 0);
  });

  protected readonly orderedOpeningHours = computed(() => {
    const s = this.store();
    const hours = s?.openingHours ?? [];
    const todayName = new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      timeZone: 'Africa/Cairo',
    }).format(new Date());

    return DAY_ORDER.map((d) => ({
      dayKey: d.key,
      arDay: d.ar,
      enDay: d.en,
      isToday: d.key.toLowerCase() === todayName.toLowerCase(),
      slot: hours.find((h) => h.dayOfWeek.toLowerCase() === d.key.toLowerCase()) ?? null,
    }));
  });

  protected readonly statusChipText = computed(() => {
    const s = this.store();
    if (!s) return '';
    if (this.isActivelyPaused()) return this.i18n.pick('متوقف مؤقتاً', 'Paused');
    if (this.canOrderNow()) {
      return s.busyExtraMinutes > 0
        ? this.i18n.pick('مفتوح (مزدحم قليلاً)', 'Open (Busy)')
        : this.i18n.pick('مفتوح الآن', 'Open');
    }
    return this.i18n.pick('مغلق حالياً', 'Closed');
  });

  protected readonly closedBannerText = computed(() => {
    const s = this.store();
    if (!s) return '';
    if (this.isActivelyPaused() && s.pausedUntil) {
      return this.i18n.pick(
        `المتجر متوقف مؤقتاً عن استقبال الطلبات حتى ${this.formatCairoDate(s.pausedUntil)}. يمكنك تصفح المنيو فقط.`,
        `Store orders are paused until ${this.formatCairoDate(s.pausedUntil)}. Menu is view-only.`,
      );
    }
    const today = this.orderedOpeningHours().find((r) => r.isToday);
    if (today?.slot) {
      return this.i18n.pick(
        `المتجر مغلق الآن — يفتح من ${this.formatTime12h(today.slot.opensAt)} حتى ${this.formatTime12h(today.slot.closesAt)}.`,
        `Store is currently closed — hours today: ${this.formatTime12h(today.slot.opensAt)} – ${this.formatTime12h(today.slot.closesAt)}.`,
      );
    }
    return this.i18n.pick(
      'المتجر لا يستقبل طلبات حالياً — يمكنك تصفح الأصناف والأسعار.',
      'Store is not accepting orders right now — menu stays browsable.',
    );
  });

  protected readonly deliveryModeLabel = computed(() => {
    const mode = this.store()?.deliveryMode;
    switch (mode) {
      case 'SelfDelivery':
        return this.i18n.pick('توصيل بواسطة المتجر', 'Delivered by store');
      case 'PickupOnly':
        return this.i18n.pick('استلام من المحل فقط', 'Pickup only');
      default:
        return this.i18n.pick('توصيل عبر كباتن نوى', 'Delivered by NAWA couriers');
    }
  });

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => this.clearPauseExpiryTimer());

    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const slug = params.get('slug') ?? '';
      if (slug && slug !== this.currentSlug) {
        this.currentSlug = slug;
        this.loadStore(slug);
      }
    });

    this.storeRealtime.storeAvailability$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((evt) => {
        const current = this.store();
        if (!current) return;
        if (evt.storeId !== current.id && evt.slug !== current.slug) return;

        const wasOpenForOrders = this.canOrderNow();
        this.nowTick.set(Date.now());
        this.store.set({
          ...current,
          name: evt.summary?.name ?? current.name,
          nameAr: evt.summary?.nameAr ?? current.nameAr,
          status: evt.status,
          isAcceptingOrders: evt.isAcceptingOrders,
          isOpenNow: evt.isOpenNow,
          pausedUntil: evt.pausedUntil,
          defaultPrepMinutes: evt.defaultPrepMinutes,
          busyExtraMinutes: evt.busyExtraMinutes,
          minOrderAmount: evt.minOrderAmount,
          deliveryMode: evt.deliveryMode,
        });
        this.schedulePauseExpiryCheck(evt.pausedUntil);

        const isNowOpenForOrders = this.canOrderNow();
        if (wasOpenForOrders && !isNowOpenForOrders) {
          this.sheetProduct.set(null);
          this.toast.info(
            this.i18n.pick(
              'تم إيقاف استقبال الطلبات في المتجر حالياً.',
              'This store has just paused accepting orders.',
            ),
          );
        } else if (!wasOpenForOrders && isNowOpenForOrders) {
          this.toast.success(
            this.i18n.pick(
              'المتجر متاح الآن لاستقبال طلبك!',
              'This store is now open and accepting orders!',
            ),
          );
        }
      });

    this.storeRealtime.productAvailability$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((evt) => {
        const current = this.store();
        if (!current || evt.storeId !== current.id) return;

        this.menuCategories.update((cats) =>
          cats.map((cat) => ({
            ...cat,
            products: cat.products.map((p) =>
              p.id === evt.productId ? { ...p, isAvailable: evt.isAvailable } : p,
            ),
          })),
        );

        if (!evt.isAvailable && this.sheetProduct()?.id === evt.productId) {
          this.sheetProduct.set(null);
          this.toast.info(
            this.i18n.pick(
              'نفد هذا الصنف للتو من المتجر.',
              'This item just sold out.',
            ),
          );
        }
      });

    this.storeRealtime.reconnected$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (!this.currentSlug) return;
        this.discovery.getStoreBySlug(this.currentSlug).subscribe({
          next: (details) => {
            this.nowTick.set(Date.now());
            this.store.set(details);
            this.schedulePauseExpiryCheck(details.pausedUntil);
          },
          error: () => {},
        });
      });
  }

  @HostListener('window:scroll')
  onWindowScroll(): void {
    if (this.activeTab() !== 'menu') return;
    const cats = this.filteredMenuCategories();
    for (const cat of cats) {
      const el = document.getElementById(`menu-cat-${cat.id}`);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.top <= 240 && rect.bottom > 180) {
        this.activeMenuCategoryId.set(cat.id);
        break;
      }
    }
  }

  protected reloadCurrentStore(): void {
    if (this.currentSlug) {
      this.loadStore(this.currentSlug);
    }
  }

  protected scrollToCategory(categoryId: string): void {
    this.activeMenuCategoryId.set(categoryId);
    const el = document.getElementById(`menu-cat-${categoryId}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  protected productImage(prod: ProductDto): string | null {
    return resolveMediaUrl(prod.imageRef);
  }

  protected openProductSheet(prod: ProductDto): void {
    if (!this.canOrderNow() || !prod.isAvailable) return;
    this.sheetProduct.set(prod);
  }

  protected quickAddOrSheet(prod: ProductDto): void {
    const snap = this.storeSnapshot();
    if (!snap || !this.canOrderNow() || !prod.isAvailable) return;

    if (prod.optionGroups.length > 0) {
      this.sheetProduct.set(prod);
      return;
    }

    this.cartService
      .addItem({
        product: prod,
        store: snap,
        quantity: 1,
        selectedOptions: [],
        note: null,
        replaceCartIfDifferentStore: false,
      })
      .subscribe({
        next: () => {
          this.toast.success(
            this.i18n.pick(
              `تمت إضافة "${prod.nameAr || prod.name}" إلى السلة.`,
              `Added "${prod.name || prod.nameAr}" to cart.`,
            ),
          );
        },
        error: (err: unknown) => {
          if (err instanceof DifferentStoreCartError) {
            this.sheetProduct.set(prod);
            return;
          }
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected toggleFavorite(): void {
    const st = this.store();
    if (!st) return;
    this.favorites.toggleFavorite({
      id: st.id,
      slug: st.slug,
      name: st.name,
      nameAr: st.nameAr,
      categoryName: st.categoryName,
      categoryNameAr: st.categoryNameAr,
      logoRef: st.logoRef,
      deliveryFee: 10,
      minOrderAmount: st.minOrderAmount,
      estimatedMinutes: this.totalPrepMinutes(),
      ratingAvg: st.ratingAvg,
      ratingCount: st.ratingCount,
      isOpenNow: st.isOpenNow,
      deliveryMode: st.deliveryMode,
    });
  }

  protected shareStore(): void {
    const url = globalThis.location?.href ?? '';
    if (!url) return;
    void globalThis.navigator?.clipboard?.writeText(url).then(() => {
      this.toast.success(this.i18n.pick('تم نسخ رابط المتجر.', 'Store link copied.'));
    });
  }

  protected filterReviews(rating: number | null): void {
    this.ratingFilter.set(rating);
    const st = this.store();
    if (st) {
      this.loadReviews(st.id, true);
    }
  }

  protected loadMoreReviews(): void {
    const st = this.store();
    if (st) {
      this.loadReviews(st.id, false);
    }
  }

  protected formatOptionSummary(item: { selectedOptions: { optionName: string; optionNameAr: string }[] }): string {
    return item.selectedOptions
      .map((o) => this.i18n.pick(o.optionNameAr, o.optionName))
      .join(' • ');
  }

  protected formatTime12h(timeStr: string): string {
    const parts = timeStr.split(':');
    const h24 = Number.parseInt(parts[0] ?? '0', 10);
    const mins = parts[1] ?? '00';
    if (!Number.isFinite(h24)) return timeStr;
    const isPm = h24 >= 12;
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    const suffix = this.i18n.isRtl() ? (isPm ? 'م' : 'ص') : isPm ? 'PM' : 'AM';
    return `${h12}:${mins} ${suffix}`;
  }

  protected formatCairoDate(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(this.i18n.isRtl() ? 'ar-EG' : 'en-GB', {
      timeZone: 'Africa/Cairo',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  private loadStore(slug: string): void {
    this.loading.set(true);
    this.notFound.set(false);
    this.apiError.set(null);

    this.discovery.getStoreBySlug(slug).subscribe({
      next: (details) => {
        this.nowTick.set(Date.now());
        this.store.set(details);
        this.schedulePauseExpiryCheck(details.pausedUntil);
        forkJoin({
          menu: this.discovery.getStoreMenu(details.id).pipe(catchError(() => of({ storeId: details.id, categories: [] }))),
          reviews: this.discovery
            .getStoreReviews(details.id, { pageIndex: 1, pageSize: 10 })
            .pipe(catchError(() => of({ pageIndex: 1, pageSize: 10, totalCount: 0, data: [] }))),
        })
          .pipe(finalize(() => this.loading.set(false)))
          .subscribe(({ menu, reviews }) => {
            const sortedCats = [...(menu.categories ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
            this.menuCategories.set(sortedCats);
            this.activeMenuCategoryId.set(sortedCats[0]?.id ?? '');
            this.reviews.set(reviews.data ?? []);
            this.totalReviewsCount.set(reviews.totalCount ?? 0);
            this.reviewsPage = 1;
          });
      },
      error: (err: unknown) => {
        this.loading.set(false);
        const parsed = parseHttpError(err, this.i18n.locale());
        if (parsed.status === 404) {
          this.notFound.set(true);
        } else {
          this.apiError.set(parsed);
        }
      },
    });
  }

  private loadReviews(storeId: string, reset: boolean): void {
    if (reset) {
      this.reviewsPage = 1;
      this.loadingReviews.set(true);
    } else {
      this.reviewsPage += 1;
    }

    this.discovery
      .getStoreReviews(storeId, {
        rating: this.ratingFilter(),
        pageIndex: this.reviewsPage,
        pageSize: 10,
      })
      .pipe(finalize(() => this.loadingReviews.set(false)))
      .subscribe({
        next: (res) => {
          this.reviews.update((prev) => (reset ? res.data : [...prev, ...res.data]));
          this.totalReviewsCount.set(res.totalCount);
        },
        error: () => {},
      });
  }

  private schedulePauseExpiryCheck(pausedUntil: string | null | undefined): void {
    this.clearPauseExpiryTimer();
    if (!pausedUntil) return;
    const msRemaining = new Date(pausedUntil).getTime() - Date.now();
    if (!Number.isFinite(msRemaining) || msRemaining <= 0) return;

    this.pauseExpiryTimer = setTimeout(() => {
      this.pauseExpiryTimer = null;
      this.nowTick.set(Date.now());
      if (this.currentSlug) {
        this.discovery.getStoreBySlug(this.currentSlug).subscribe({
          next: (details) => {
            this.nowTick.set(Date.now());
            this.store.set(details);
          },
          error: () => {},
        });
      }
    }, Math.min(msRemaining + 400, 2_147_483_000));
  }

  private clearPauseExpiryTimer(): void {
    if (this.pauseExpiryTimer) {
      clearTimeout(this.pauseExpiryTimer);
      this.pauseExpiryTimer = null;
    }
  }
}
