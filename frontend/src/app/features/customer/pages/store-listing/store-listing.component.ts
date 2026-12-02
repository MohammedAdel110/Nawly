import { Component, DestroyRef, OnInit, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { StoreCategoryDto, StoreSortOption, StoreSummaryDto } from '../../../../core/models/api.models';
import { AreaSelectionService } from '../../../../core/services/area-selection.service';
import { DiscoveryService } from '../../../../core/services/discovery.service';
import { StoreRealtimeService } from '../../../../core/services/store-realtime.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';
import { NawlyStoreCardComponent } from '../../../../shared/components/store-card/nawly-store-card.component';

const PAGE_SIZE = 20;

@Component({
  selector: 'nawly-store-listing',
  standalone: true,
  imports: [FormsModule, NawlyAppShellPublicComponent, NawlyStoreCardComponent],
  template: `
    <nawly-app-shell-public [brandBadge]="i18n.pick('دليل محلات نوى', 'Nawa Store Directory')">
      <div class="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <!-- Top Directory Mesh Header & Search Bar -->
        <section class="nawly-mesh-hero rounded-3xl p-5 sm:p-8 text-white shadow-xl space-y-5 relative overflow-hidden">
          <div class="nawly-subtle-grid absolute inset-0 opacity-35 pointer-events-none"></div>
          <div class="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <span class="inline-block px-3 py-1 rounded-full bg-white/10 border border-white/15 text-amber-200 text-xs font-label font-bold mb-2">
                {{ i18n.pick('تسوق محلي بأسعار الكاشير', 'Local Counter-Price Directory') }}
              </span>
              <h1 class="text-2xl sm:text-3xl font-headline font-bold text-white">
                {{ i18n.pick('دليل محلات ومطاعم قرية نوى', 'Nawa Village Store Directory') }}
              </h1>
              <p class="text-sm text-slate-300 mt-1">
                {{
                  i18n.pick(
                    'تصفّح جميع المتاجر المفتوحة، صفّ حسب القسم أو منطقة التوصيل، واطلب بنفس سعر المحل.',
                    'Filter all local shops by category, area, or fastest delivery.'
                  )
                }}
              </p>
            </div>

            <button
              type="button"
              (click)="areaSelection.openModal()"
              class="min-h-[48px] px-4 py-2 rounded-2xl border border-white/20 bg-white/12 hover:bg-white/20 backdrop-blur-md text-white text-xs font-label font-bold inline-flex items-center gap-2 cursor-pointer transition-colors shrink-0"
            >
              <span class="material-symbols-outlined text-lg text-orange-400" aria-hidden="true">location_on</span>
              <span>{{ selectedAreaLabel() }}</span>
              <span class="material-symbols-outlined text-base text-slate-300" aria-hidden="true">edit</span>
            </button>
          </div>

          <div class="relative z-10 bg-white rounded-2xl p-2 shadow-lg flex flex-col sm:flex-row gap-2">
            <div class="relative flex-1">
              <span
                class="pointer-events-none absolute inset-y-0 start-0 flex w-12 items-center justify-center text-slate-400"
                aria-hidden="true"
              >
                <span class="material-symbols-outlined text-xl">search</span>
              </span>
              <input
                type="search"
                [ngModel]="searchText()"
                (ngModelChange)="onSearchChange($event)"
                [placeholder]="i18n.pick('ابحث باسم المحل في قرية نوى...', 'Filter stores by name...')"
                class="nawly-search-input w-full h-12 ps-12 pe-10 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] focus:bg-white focus:border-light-primary focus:outline-none text-sm text-[#0F1D33]"
              />
              @if (searchText()) {
                <button
                  type="button"
                  class="absolute inset-y-0 end-0 flex w-11 items-center justify-center text-slate-400 hover:text-slate-700 cursor-pointer"
                  [attr.aria-label]="i18n.pick('مسح البحث', 'Clear search')"
                  (click)="onSearchChange('')"
                >
                  <span class="material-symbols-outlined text-lg" aria-hidden="true">close</span>
                </button>
              }
            </div>

            <div class="sm:w-56">
              <label for="stores-sort" class="sr-only">{{ i18n.pick('ترتيب حسب', 'Sort by') }}</label>
              <select
                id="stores-sort"
                [ngModel]="sortBy()"
                (ngModelChange)="onSortChange($event)"
                class="w-full h-12 px-3.5 rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-sm font-label font-bold text-[#0F1D33] focus:border-light-primary focus:outline-none"
              >
                <option value="rating">{{ i18n.pick('الأعلى تقييماً', 'Top Rated') }}</option>
                <option value="eta">{{ i18n.pick('الأسرع توصيلاً', 'Fastest Delivery') }}</option>
                <option value="delivery_fee">{{ i18n.pick('الأقل رسوم توصيل', 'Lowest Delivery Fee') }}</option>
                <option value="min_order">{{ i18n.pick('الأقل حد أدنى للطلب', 'Lowest Minimum Order') }}</option>
              </select>
            </div>
          </div>
        </section>

        <!-- Mobile Sticky Filter Strip (< lg) -->
        <div class="lg:hidden sticky top-20 z-30 bg-light-surface/95 backdrop-blur-xs py-2 space-y-2.5 border-b border-slate-200/70">
          <div class="flex items-center gap-2 overflow-x-auto nawly-no-scrollbar pb-1">
            <button
              type="button"
              (click)="selectCategory(null)"
              class="min-h-[40px] px-4 rounded-full text-xs font-label font-bold whitespace-nowrap cursor-pointer transition-colors border"
              [class.bg-light-primary]="!selectedCategoryId()"
              [class.text-white]="!selectedCategoryId()"
              [class.border-light-primary]="!selectedCategoryId()"
              [class.bg-white]="!!selectedCategoryId()"
              [class.text-slate-700]="!!selectedCategoryId()"
              [class.border-slate-200]="!!selectedCategoryId()"
            >
              {{ i18n.pick('جميع الأقسام', 'All categories') }}
            </button>

            @for (cat of categories(); track cat.id) {
              <button
                type="button"
                (click)="selectCategory(cat.id)"
                class="min-h-[40px] px-4 rounded-full text-xs font-label font-bold whitespace-nowrap cursor-pointer transition-colors border"
                [class.bg-light-primary]="selectedCategoryId() === cat.id"
                [class.text-white]="selectedCategoryId() === cat.id"
                [class.border-light-primary]="selectedCategoryId() === cat.id"
                [class.bg-white]="selectedCategoryId() !== cat.id"
                [class.text-slate-700]="selectedCategoryId() !== cat.id"
                [class.border-slate-200]="selectedCategoryId() !== cat.id"
              >
                {{ i18n.pick(cat.nameAr, cat.name) }}
              </button>
            }
          </div>

          <div class="flex items-center justify-between gap-2">
            <label class="inline-flex items-center gap-2 text-xs font-label font-bold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                [checked]="openNow()"
                (change)="toggleOpenNow($event)"
                class="w-4 h-4 rounded text-light-primary border-slate-300 focus:ring-light-primary"
              />
              <span>{{ i18n.pick('مفتوح للطلبات الآن فقط', 'Open now only') }}</span>
            </label>

            <span class="text-xs font-label font-bold text-slate-500">
              <span class="ltr-num">{{ totalCount() }}</span> {{ i18n.pick('متجر', 'results') }}
            </span>
          </div>
        </div>

        <!-- Desktop Sidebar + Store Grid -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <!-- Left/Start Sidebar Filters (Desktop) -->
          <aside class="hidden lg:block lg:col-span-3 bg-white rounded-2xl border border-light-outline-variant p-5 shadow-xs sticky top-24 space-y-6">
            <div class="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <h2 class="text-base font-headline font-bold text-slate-900">
                {{ i18n.pick('تصفية المحلات', 'Filter Stores') }}
              </h2>
              @if (hasActiveFilters()) {
                <button
                  type="button"
                  class="text-xs font-label font-bold text-light-primary hover:underline cursor-pointer"
                  (click)="clearAllFilters()"
                >
                  {{ i18n.pick('إعادة تعيين', 'Reset') }}
                </button>
              }
            </div>

            <!-- Categories Radios -->
            <div class="space-y-2">
              <h3 class="text-xs font-label font-bold uppercase tracking-wider text-slate-500">
                {{ i18n.pick('التصنيف الرئيسي', 'Category') }}
              </h3>

              <label
                class="flex items-center gap-2.5 px-3 py-2.5 rounded-xl cursor-pointer transition-colors"
                [class.bg-light-primary-container]="!selectedCategoryId()"
                [class.text-light-on-primary-container]="!selectedCategoryId()"
              >
                <input
                  type="radio"
                  name="desktop-cat"
                  [checked]="!selectedCategoryId()"
                  (change)="selectCategory(null)"
                  class="w-4 h-4 text-light-primary border-slate-300"
                />
                <span class="text-sm font-label font-bold">{{ i18n.pick('جميع الأقسام', 'All categories') }}</span>
              </label>

              @for (cat of categories(); track cat.id) {
                <label
                  class="flex items-center gap-2.5 px-3 py-2.5 rounded-xl cursor-pointer transition-colors"
                  [class.bg-light-primary-container]="selectedCategoryId() === cat.id"
                  [class.text-light-on-primary-container]="selectedCategoryId() === cat.id"
                  [class.hover:bg-slate-50]="selectedCategoryId() !== cat.id"
                >
                  <input
                    type="radio"
                    name="desktop-cat"
                    [checked]="selectedCategoryId() === cat.id"
                    (change)="selectCategory(cat.id)"
                    class="w-4 h-4 text-light-primary border-slate-300"
                  />
                  <span class="text-sm font-label font-semibold">{{ i18n.pick(cat.nameAr, cat.name) }}</span>
                </label>
              }
            </div>

            <!-- Open Now Switch -->
            <div class="pt-4 border-t border-slate-100">
              <label class="flex items-center justify-between gap-3 cursor-pointer min-h-[44px]">
                <span class="text-sm font-label font-bold text-slate-800">
                  {{ i18n.pick('مفتوح للطلبات الآن', 'Open now') }}
                </span>
                <input
                  type="checkbox"
                  [checked]="openNow()"
                  (change)="toggleOpenNow($event)"
                  class="w-5 h-5 rounded text-light-primary border-slate-300 focus:ring-light-primary"
                />
              </label>
            </div>
          </aside>

          <!-- Results Area -->
          <div class="lg:col-span-9 space-y-5">
            <!-- Result Count & Active Filter Chips -->
            <div class="hidden lg:flex flex-wrap items-center justify-between gap-3">
              <p class="text-sm font-label font-bold text-slate-700">
                {{ i18n.pick('عرض', 'Showing') }}
                <span class="ltr-num text-light-primary">{{ stores().length }}</span>
                {{ i18n.pick('من أصل', 'of') }}
                <span class="ltr-num">{{ totalCount() }}</span>
                {{ i18n.pick('متجر في نوى', 'stores in Nawa') }}
              </p>

              @if (hasActiveFilters()) {
                <button
                  type="button"
                  class="text-xs font-label font-bold text-light-primary hover:underline cursor-pointer"
                  (click)="clearAllFilters()"
                >
                  {{ i18n.pick('مسح جميع الفلاتر', 'Clear all filters') }}
                </button>
              }
            </div>

            @if (apiError(); as err) {
              <div class="nawly-card p-6 sm:p-8 space-y-4">
                <div class="nawly-banner-error" role="alert">
                  <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">error</span>
                  <div>
                    <p>{{ err.message }}</p>
                  </div>
                </div>
                <button type="button" class="nawly-btn-primary" (click)="fetchStores(true)">
                  {{ i18n.dict().retry }}
                </button>
              </div>
            } @else if (loading()) {
              <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                @for (n of [1, 2, 3, 4]; track n) {
                  <div class="nawly-skeleton h-48 w-full rounded-2xl"></div>
                }
              </div>
            } @else if (stores().length === 0) {
              <div class="nawly-card p-10 text-center space-y-4">
                <div class="w-16 h-16 mx-auto rounded-full bg-slate-100 text-slate-400 flex items-center justify-center">
                  <span class="material-symbols-outlined text-4xl" aria-hidden="true">search_off</span>
                </div>
                <h2 class="text-lg font-headline font-bold text-slate-900">
                  {{ i18n.pick('لا توجد متاجر مطابقة لخيارات البحث الحالية', 'No stores match your filters') }}
                </h2>
                <p class="text-sm text-slate-600">
                  {{
                    i18n.pick(
                      'جرّب إزالة بعض الفلاتر أو تغيير منطقة التوصيل.',
                      'Try clearing your filters or changing the selected area.'
                    )
                  }}
                </p>
                <div class="flex flex-wrap justify-center gap-3 pt-1">
                  <button type="button" class="nawly-btn-primary" (click)="clearAllFilters()">
                    {{ i18n.pick('مسح الفلاتر', 'Clear filters') }}
                  </button>
                  <button type="button" class="nawly-btn-outline" (click)="areaSelection.openModal()">
                    {{ i18n.pick('تغيير المنطقة', 'Change area') }}
                  </button>
                </div>
              </div>
            } @else {
              <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
                @for (store of stores(); track store.id) {
                  <nawly-store-card [store]="store" />
                }
              </div>

              @if (stores().length < totalCount()) {
                <div class="pt-4 text-center">
                  <button
                    type="button"
                    class="nawly-btn-outline"
                    [disabled]="loadingMore()"
                    (click)="fetchStores(false)"
                  >
                    {{ loadingMore() ? i18n.dict().loading : i18n.pick('تحميل المزيد', 'Load more') }}
                  </button>
                </div>
              }
            }
          </div>
        </div>
      </div>
    </nawly-app-shell-public>
  `,
})
export class StoreListingComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly discovery = inject(DiscoveryService);
  private readonly storeRealtime = inject(StoreRealtimeService);
  protected readonly areaSelection = inject(AreaSelectionService);
  protected readonly i18n = inject(I18nService);

  protected readonly categories = signal<StoreCategoryDto[]>([]);
  protected readonly stores = signal<StoreSummaryDto[]>([]);
  protected readonly totalCount = signal(0);
  protected readonly loading = signal(true);
  protected readonly loadingMore = signal(false);
  protected readonly apiError = signal<ParsedApiError | null>(null);

  protected readonly selectedCategoryId = signal<string | null>(null);
  protected readonly openNow = signal(false);
  protected readonly sortBy = signal<StoreSortOption>('rating');
  protected readonly searchText = signal('');

  private pageIndex = 1;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private initialized = false;

  protected readonly selectedAreaLabel = computed(() => {
    const sel = this.areaSelection.selectedArea();
    if (!sel) return this.i18n.pick('كل مناطق قرية نوى', 'All Nawa areas');
    return this.i18n.pick(sel.nameAr, sel.name) || this.i18n.pick('قرية نوى', 'Nawa Village');
  });

  protected readonly hasActiveFilters = computed(
    () =>
      Boolean(this.selectedCategoryId()) ||
      this.openNow() ||
      Boolean(this.searchText().trim()) ||
      Boolean(this.areaSelection.selectedAreaId()),
  );

  constructor() {
    effect(() => {
      this.areaSelection.selectedAreaId();
      if (this.initialized) {
        this.syncUrlAndFetch();
      }
    });
  }

  ngOnInit(): void {
    this.areaSelection.ensureLoaded();
    const qp = this.route.snapshot.queryParamMap;
    this.selectedCategoryId.set(qp.get('categoryId'));
    this.openNow.set(qp.get('openNow') === 'true');
    this.searchText.set(qp.get('search') ?? '');
    const sortParam = qp.get('sort') as StoreSortOption | null;
    if (sortParam && ['rating', 'delivery_fee', 'min_order', 'eta'].includes(sortParam)) {
      this.sortBy.set(sortParam);
    }
    const urlArea = qp.get('areaId');
    if (urlArea) {
      this.areaSelection.selectAreaById(urlArea);
    }

    this.discovery.getCategories().subscribe({
      next: (cats) =>
        this.categories.set(cats.filter((c) => c.isActive).sort((a, b) => a.sortOrder - b.sortOrder)),
      error: () => {},
    });

    this.initialized = true;
    this.fetchStores(true);

    this.storeRealtime.storeAvailability$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((evt) => {
        if (evt.status !== 'Active') {
          const had = this.stores().some((s) => s.id === evt.storeId);
          if (had) {
            this.stores.update((list) => list.filter((s) => s.id !== evt.storeId));
            this.totalCount.update((c) => Math.max(0, c - 1));
          }
          return;
        }

        if (this.openNow()) {
          const exists = this.stores().some((s) => s.id === evt.storeId);
          if (!evt.isOpenNow && exists) {
            this.stores.update((list) => list.filter((s) => s.id !== evt.storeId));
            this.totalCount.update((c) => Math.max(0, c - 1));
          } else if (evt.isOpenNow && !exists) {
            this.fetchStores(true);
          }
          return;
        }

        this.stores.update((list) =>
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
      });

    this.storeRealtime.reconnected$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.fetchStores(true);
      });
  }

  protected selectCategory(categoryId: string | null): void {
    this.selectedCategoryId.set(categoryId);
    this.syncUrlAndFetch();
  }

  protected toggleOpenNow(event: Event): void {
    this.openNow.set((event.target as HTMLInputElement).checked);
    this.syncUrlAndFetch();
  }

  protected onSortChange(val: StoreSortOption): void {
    this.sortBy.set(val);
    this.syncUrlAndFetch();
  }

  protected onSearchChange(val: string): void {
    this.searchText.set(val);
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
    }
    this.searchTimer = setTimeout(() => this.syncUrlAndFetch(), 300);
  }

  protected clearAllFilters(): void {
    this.selectedCategoryId.set(null);
    this.openNow.set(false);
    this.searchText.set('');
    this.sortBy.set('rating');
    this.areaSelection.clearArea();
    this.syncUrlAndFetch();
  }

  protected fetchStores(reset: boolean): void {
    if (reset) {
      this.pageIndex = 1;
      this.loading.set(true);
    } else {
      this.pageIndex += 1;
      this.loadingMore.set(true);
    }
    this.apiError.set(null);

    this.discovery
      .searchStores({
        areaId: this.areaSelection.selectedAreaId(),
        categoryId: this.selectedCategoryId(),
        openNow: this.openNow(),
        sort: this.sortBy(),
        search: this.searchText().trim() || null,
        pageIndex: this.pageIndex,
        pageSize: PAGE_SIZE,
      })
      .pipe(
        finalize(() => {
          this.loading.set(false);
          this.loadingMore.set(false);
        }),
      )
      .subscribe({
        next: (res) => {
          this.stores.update((prev) => (reset ? res.data : [...prev, ...res.data]));
          this.totalCount.set(res.totalCount);
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  private syncUrlAndFetch(): void {
    const queryParams: Record<string, string | null> = {
      categoryId: this.selectedCategoryId() || null,
      areaId: this.areaSelection.selectedAreaId() || null,
      openNow: this.openNow() ? 'true' : null,
      sort: this.sortBy() !== 'rating' ? this.sortBy() : null,
      search: this.searchText().trim() || null,
    };

    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      replaceUrl: true,
    });

    this.fetchStores(true);
  }
}
