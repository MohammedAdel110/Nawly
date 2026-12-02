import {
  AfterViewInit,
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subject, catchError, debounceTime, distinctUntilChanged, finalize, forkJoin, map, of, switchMap } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  ProductDto,
  StoreCategoryDto,
  StoreDetailsDto,
  StoreSummaryDto,
} from '../../../../core/models/api.models';
import { AreaSelectionService } from '../../../../core/services/area-selection.service';
import {
  CartService,
  CartStoreSnapshot,
  DifferentStoreCartError,
} from '../../../../core/services/cart.service';
import { DiscoveryService, resolveMediaUrl } from '../../../../core/services/discovery.service';
import { StoreRealtimeService } from '../../../../core/services/store-realtime.service';
import { ToastService } from '../../../../core/services/toast.service';
import { getCategoryVisual } from '../../../../core/utils/category-visual.util';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';
import { NawlyProductSheetComponent } from '../../../../shared/components/product-sheet/nawly-product-sheet.component';
import { NawlyStoreCardComponent } from '../../../../shared/components/store-card/nawly-store-card.component';

const RECENT_SEARCHES_KEY = 'nawly.recent.searches.v1';

@Component({
  selector: 'nawly-customer-search',
  standalone: true,
  imports: [
    FormsModule,
    RouterLink,
    NawlyAppShellPublicComponent,
    NawlyStoreCardComponent,
    NawlyProductSheetComponent,
  ],
  template: `
    <nawly-app-shell-public [brandBadge]="i18n.pick('البحث في نوى', 'Search NAWA')">
      <div class="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <!-- Search Input Header -->
        <section class="nawly-mesh-hero rounded-3xl p-5 sm:p-7 text-white shadow-xl space-y-3.5 relative overflow-hidden">
          <div class="nawly-subtle-grid absolute inset-0 opacity-35 pointer-events-none"></div>
          <div class="relative z-10">
            <span
              class="pointer-events-none absolute inset-y-0 start-0 flex w-13 items-center justify-center text-light-primary"
              aria-hidden="true"
            >
              <span class="material-symbols-outlined text-2xl">search</span>
            </span>
            <input
              #searchInput
              id="global-search-input"
              type="search"
              [ngModel]="rawQuery()"
              (ngModelChange)="onQueryInput($event)"
              [placeholder]="
                i18n.pick(
                  'ابحث عن طبق (كشري، كفتة، فطير...) أو اسم محل في قرية نوى...',
                  'Search for a dish (koshary, kofta...) or store in Nawa...'
                )
              "
              class="nawly-search-input w-full h-14 ps-13 pe-12 rounded-2xl border-2 border-white/30 bg-white focus:border-orange-400 focus:outline-none text-base font-body text-[#0F1D33] shadow-lg transition-colors"
            />
            @if (rawQuery()) {
              <button
                type="button"
                class="absolute inset-y-0 end-0 flex w-12 items-center justify-center text-slate-400 hover:text-slate-700 cursor-pointer"
                [attr.aria-label]="i18n.pick('مسح نص البحث', 'Clear search text')"
                (click)="clearQuery()"
              >
                <span class="material-symbols-outlined text-xl" aria-hidden="true">close</span>
              </button>
            }
          </div>

          <div class="relative z-10 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
            <span>
              {{
                trimmedQuery().length < 2
                  ? i18n.pick('اكتب حرفين على الأقل لبدء البحث الفوري في المنيوهات والمحلات.', 'Type at least 2 characters for instant dish & store search.')
                  : i18n.pick(
                      'نتائج البحث عن: "' + trimmedQuery() + '"',
                      'Search results for: "' + trimmedQuery() + '"'
                    )
              }}
            </span>

            @if (trimmedQuery().length >= 2 && !loading()) {
              <span class="font-label font-bold text-amber-300">
                <span class="ltr-num">{{ products().length }}</span>
                {{ i18n.pick('صنف', 'dishes') }} •
                <span class="ltr-num">{{ stores().length }}</span>
                {{ i18n.pick('متجر', 'stores') }}
              </span>
            }
          </div>
        </section>

        @if (trimmedQuery().length < 2) {
          <!-- Recent Searches & Popular Categories -->
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
            @if (recentSearches().length > 0) {
              <section class="lg:col-span-5 nawly-card p-6 space-y-4">
                <div class="flex items-center justify-between gap-2">
                  <h2 class="text-base font-headline font-bold text-slate-900 flex items-center gap-2">
                    <span class="material-symbols-outlined text-lg text-light-primary" aria-hidden="true">history</span>
                    <span>{{ i18n.pick('عمليات البحث الأخيرة', 'Recent Searches') }}</span>
                  </h2>
                  <button
                    type="button"
                    class="text-xs font-label font-bold text-slate-500 hover:text-error cursor-pointer"
                    (click)="clearRecentSearches()"
                  >
                    {{ i18n.pick('مسح السجل', 'Clear') }}
                  </button>
                </div>

                <div class="flex flex-wrap gap-2">
                  @for (term of recentSearches(); track term) {
                    <button
                      type="button"
                      class="min-h-[40px] px-4 py-1.5 rounded-full border border-slate-200 bg-slate-50 hover:bg-light-primary-container hover:border-light-primary text-sm font-label font-semibold text-slate-800 cursor-pointer transition-colors"
                      (click)="applySearchTerm(term)"
                    >
                      {{ term }}
                    </button>
                  }
                </div>
              </section>
            }

            <section
              class="nawly-card p-6 space-y-4"
              [class.lg:col-span-7]="recentSearches().length > 0"
              [class.lg:col-span-12]="recentSearches().length === 0"
            >
              <h2 class="text-base font-headline font-bold text-slate-900">
                {{ i18n.pick('تصفح الأقسام الشائعة في نوى', 'Popular Categories in Nawa') }}
              </h2>
              <div class="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
                @for (cat of categories(); track cat.id) {
                  <a
                    [routerLink]="['/stores']"
                    [queryParams]="{ categoryId: cat.id }"
                    class="group relative h-28 rounded-2xl overflow-hidden border border-[#E6DFD5] shadow-2xs hover:shadow-md transition-all"
                  >
                    <img
                      [src]="categoryVisual(cat).coverImage"
                      [alt]="i18n.pick(cat.nameAr, cat.name)"
                      loading="lazy"
                      class="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    <div class="absolute inset-0 bg-gradient-to-t from-[#09111F]/85 via-[#09111F]/35 to-transparent"></div>
                    <div class="relative z-10 h-full p-3.5 flex items-end gap-2.5">
                      <span
                        class="w-8 h-8 rounded-xl bg-white/95 flex items-center justify-center shrink-0"
                        [class]="categoryVisual(cat).textClass"
                        aria-hidden="true"
                      >
                        <span class="material-symbols-outlined text-lg">{{ categoryVisual(cat).icon }}</span>
                      </span>
                      <span class="text-sm font-headline font-bold text-white leading-snug">
                        {{ i18n.pick(cat.nameAr, cat.name) }}
                      </span>
                    </div>
                  </a>
                }
              </div>
            </section>
          </div>
        } @else {
          <!-- Results Tabs -->
          <div class="flex items-center gap-2 border-b border-slate-200 pb-3">
            <button
              type="button"
              (click)="activeTab.set('products')"
              class="min-h-[44px] px-5 py-2 rounded-xl text-sm font-label font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
              [class.bg-light-primary]="activeTab() === 'products'"
              [class.text-white]="activeTab() === 'products'"
              [class.bg-white]="activeTab() !== 'products'"
              [class.border]="activeTab() !== 'products'"
              [class.border-slate-200]="activeTab() !== 'products'"
              [class.text-slate-700]="activeTab() !== 'products'"
            >
              <span class="material-symbols-outlined text-lg" aria-hidden="true">lunch_dining</span>
              <span>{{ i18n.pick('الأطباق والمنتجات', 'Dishes & Products') }}</span>
              <span class="px-2 py-0.5 rounded-full text-xs font-code ltr-num bg-black/10">
                {{ products().length }}
              </span>
            </button>

            <button
              type="button"
              (click)="activeTab.set('stores')"
              class="min-h-[44px] px-5 py-2 rounded-xl text-sm font-label font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
              [class.bg-light-primary]="activeTab() === 'stores'"
              [class.text-white]="activeTab() === 'stores'"
              [class.bg-white]="activeTab() !== 'stores'"
              [class.border]="activeTab() !== 'stores'"
              [class.border-slate-200]="activeTab() !== 'stores'"
              [class.text-slate-700]="activeTab() !== 'stores'"
            >
              <span class="material-symbols-outlined text-lg" aria-hidden="true">storefront</span>
              <span>{{ i18n.pick('المحلات والمتاجر', 'Stores') }}</span>
              <span class="px-2 py-0.5 rounded-full text-xs font-code ltr-num bg-black/10">
                {{ stores().length }}
              </span>
            </button>
          </div>

          @if (apiError(); as err) {
            <div class="nawly-card p-6 space-y-4">
              <div class="nawly-banner-error" role="alert">
                <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">error</span>
                <span>{{ err.message }}</span>
              </div>
              <button type="button" class="nawly-btn-primary" (click)="runSearch(trimmedQuery())">
                {{ i18n.dict().retry }}
              </button>
            </div>
          } @else if (loading()) {
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              @for (n of [1, 2, 3, 4]; track n) {
                <div class="nawly-skeleton h-32 w-full rounded-2xl"></div>
              }
            </div>
          } @else if (activeTab() === 'products') {
            @if (products().length === 0) {
              <div class="nawly-card p-10 text-center space-y-4">
                <span class="material-symbols-outlined text-5xl text-slate-300" aria-hidden="true">search_off</span>
                <h2 class="text-lg font-headline font-bold text-slate-900">
                  {{ i18n.pick('لم نجد منتجات مطابقة لبحثك', 'No matching products found') }}
                </h2>
                <p class="text-sm text-slate-600">
                  {{
                    stores().length > 0
                      ? i18n.pick('لكن وجدنا متاجر مطابقة — تصفح تبويب المحلات.', 'We found matching stores — check the Stores tab.')
                      : i18n.pick('جرّب كلمات بحث أبسط أو تصفح أقسام نوى.', 'Try a shorter search term or browse Nawa categories.')
                  }}
                </p>
                <div class="flex flex-wrap justify-center gap-3">
                  @if (stores().length > 0) {
                    <button type="button" class="nawly-btn-primary" (click)="activeTab.set('stores')">
                      {{ i18n.pick('عرض المحلات المطابقة', 'View matching stores') }}
                    </button>
                  }
                  <a routerLink="/stores" class="nawly-btn-outline">
                    {{ i18n.dict().navBrowseStores }}
                  </a>
                </div>
              </div>
            } @else {
              <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <!-- Products Results List (Stitch c_04) -->
                <div class="space-y-3" [class.lg:col-span-8]="topMatchingStore()" [class.lg:col-span-12]="!topMatchingStore()">
                  @for (prod of products(); track prod.id) {
                    <div class="nawly-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:border-light-primary/60 transition-colors">
                      <button
                        type="button"
                        (click)="openProductSheet(prod)"
                        class="flex items-start gap-4 min-w-0 flex-1 text-start cursor-pointer"
                      >
                        @if (productImage(prod); as img) {
                          <img
                            [src]="img"
                            [alt]="i18n.pick(prod.nameAr, prod.name)"
                            loading="lazy"
                            class="w-20 h-20 rounded-2xl object-cover border border-slate-200 shrink-0"
                          />
                        } @else {
                          <div class="w-20 h-20 rounded-2xl bg-amber-50 border border-amber-200/80 text-amber-700 flex items-center justify-center shrink-0">
                            <span class="material-symbols-outlined text-3xl" aria-hidden="true">lunch_dining</span>
                          </div>
                        }

                        <div class="min-w-0 space-y-1">
                          @if (storeFor(prod.storeId); as st) {
                            <a
                              [routerLink]="['/stores', st.slug]"
                              (click)="$event.stopPropagation()"
                              class="inline-flex items-center gap-1 text-xs font-label font-bold text-light-primary hover:underline"
                            >
                              <span class="material-symbols-outlined text-sm" aria-hidden="true">storefront</span>
                              <span>{{ i18n.pick(st.nameAr, st.name) }}</span>
                            </a>
                          }

                          <h3 class="font-headline font-bold text-base sm:text-lg text-slate-900">
                            {{ i18n.pick(prod.nameAr, prod.name) }}
                          </h3>

                          @if (i18n.pick(prod.descriptionAr, prod.description); as desc) {
                            <p class="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                              {{ desc }}
                            </p>
                          }

                          <div class="flex items-baseline gap-2 pt-1">
                            <span class="text-base font-headline font-bold text-light-primary nawly-price">
                              {{ i18n.formatEgp(prod.price) }}
                            </span>
                            @if (prod.compareAtPrice && prod.compareAtPrice > prod.price) {
                              <span class="text-xs text-slate-400 line-through nawly-price">
                                {{ i18n.formatEgp(prod.compareAtPrice) }}
                              </span>
                            }
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        (click)="onQuickAddOrOpen(prod)"
                        class="nawly-btn-primary text-sm shrink-0"
                      >
                        <span class="material-symbols-outlined text-lg" aria-hidden="true">add_shopping_cart</span>
                        <span>{{ i18n.pick('إضافة للطلب', 'Add') }}</span>
                      </button>
                    </div>
                  }
                </div>

                <!-- Featured Store Match Sidebar (Stitch c_04) -->
                @if (topMatchingStore(); as st) {
                  <aside class="lg:col-span-4 nawly-card p-5 space-y-4 lg:sticky lg:top-24">
                    <p class="text-xs font-label font-bold text-slate-500">
                      {{ i18n.pick('المتجر المتخصص في طلبك:', 'Matching Store:') }}
                    </p>
                    <div class="flex items-center gap-3">
                      <div class="w-12 h-12 rounded-2xl bg-light-primary-container text-light-primary flex items-center justify-center shrink-0">
                        <span class="material-symbols-outlined text-2xl" aria-hidden="true">storefront</span>
                      </div>
                      <div class="min-w-0">
                        <h3 class="font-headline font-bold text-base text-slate-900 truncate">
                          {{ i18n.pick(st.nameAr, st.name) }}
                        </h3>
                        <p class="text-xs text-slate-500">{{ i18n.pick(st.categoryNameAr, st.categoryName) }}</p>
                      </div>
                    </div>

                    <div class="rounded-xl bg-slate-50 p-3.5 space-y-2 text-xs font-label">
                      <div class="flex justify-between gap-2">
                        <span class="text-slate-500">{{ i18n.pick('الحالة:', 'Status:') }}</span>
                        <span class="font-bold" [class.text-emerald-700]="st.isOpenNow" [class.text-slate-600]="!st.isOpenNow">
                          {{ st.isOpenNow ? i18n.pick('مفتوح للطلبات', 'Open') : i18n.pick('مغلق', 'Closed') }}
                        </span>
                      </div>
                      <div class="flex justify-between gap-2">
                        <span class="text-slate-500">{{ i18n.pick('وقت التجهيز:', 'Prep time:') }}</span>
                        <span class="font-bold text-slate-900"><span class="ltr-num">{{ st.defaultPrepMinutes }}</span> {{ i18n.pick('دقيقة', 'min') }}</span>
                      </div>
                      <div class="flex justify-between gap-2">
                        <span class="text-slate-500">{{ i18n.pick('الحد الأدنى:', 'Min order:') }}</span>
                        <span class="font-bold text-slate-900 nawly-price">{{ i18n.formatEgp(st.minOrderAmount) }}</span>
                      </div>
                    </div>

                    <a [routerLink]="['/stores', st.slug]" class="nawly-btn-primary w-full text-sm">
                      <span>{{ i18n.pick('تصفح منيو المتجر بالكامل', 'Browse full store menu') }}</span>
                      <span class="material-symbols-outlined text-lg" aria-hidden="true">
                        {{ i18n.isRtl() ? 'arrow_back' : 'arrow_forward' }}
                      </span>
                    </a>
                  </aside>
                }
              </div>
            }
          } @else {
            @if (stores().length === 0) {
              <div class="nawly-card p-10 text-center space-y-4">
                <span class="material-symbols-outlined text-5xl text-slate-300" aria-hidden="true">storefront</span>
                <h2 class="text-lg font-headline font-bold text-slate-900">
                  {{ i18n.pick('لا توجد متاجر مطابقة لبحثك', 'No matching stores found') }}
                </h2>
                <a routerLink="/stores" class="nawly-btn-primary">
                  {{ i18n.pick('استعراض جميع المحلات', 'Browse all stores') }}
                </a>
              </div>
            } @else {
              <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                @for (store of stores(); track store.id) {
                  <nawly-store-card [store]="store" />
                }
              </div>
            }
          }
        }
      </div>

      <!-- C-06 Product Sheet -->
      <nawly-product-sheet
        [product]="sheetProduct()"
        [store]="sheetStoreSnapshot()"
        (closed)="sheetProduct.set(null)"
        (saved)="sheetProduct.set(null)"
      />
    </nawly-app-shell-public>
  `,
})
export class CustomerSearchComponent implements OnInit, AfterViewInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly discovery = inject(DiscoveryService);
  private readonly storeRealtime = inject(StoreRealtimeService);
  private readonly areaSelection = inject(AreaSelectionService);
  private readonly cartService = inject(CartService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  private readonly searchInputEl = viewChild<ElementRef<HTMLInputElement>>('searchInput');

  protected readonly rawQuery = signal('');
  protected readonly activeTab = signal<'products' | 'stores'>('products');
  protected readonly categories = signal<StoreCategoryDto[]>([]);
  protected readonly recentSearches = signal<string[]>(this.readRecentSearches());
  protected readonly products = signal<ProductDto[]>([]);
  protected readonly stores = signal<StoreSummaryDto[]>([]);
  protected readonly storeLookup = signal<Record<string, StoreDetailsDto>>({});
  protected readonly loading = signal(false);
  protected readonly apiError = signal<ParsedApiError | null>(null);

  protected readonly sheetProduct = signal<ProductDto | null>(null);
  protected readonly sheetStoreSnapshot = signal<CartStoreSnapshot | null>(null);

  private readonly querySubject = new Subject<string>();

  protected readonly trimmedQuery = computed(() => this.rawQuery().trim());

  protected readonly topMatchingStore = computed(() => {
    const firstProd = this.products()[0];
    if (!firstProd) return null;
    return this.storeLookup()[firstProd.storeId] ?? null;
  });

  ngOnInit(): void {
    this.discovery.getCategories().subscribe({
      next: (list) => this.categories.set(list.filter((c) => c.isActive)),
      error: () => {},
    });

    this.querySubject
      .pipe(
        debounceTime(300),
        distinctUntilChanged(),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((term) => {
        const trimmed = term.trim();
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { q: trimmed || null },
          replaceUrl: true,
        });

        if (trimmed.length >= 2) {
          this.saveRecentSearch(trimmed);
          this.runSearch(trimmed);
        } else {
          this.products.set([]);
          this.stores.set([]);
          this.apiError.set(null);
        }
      });

    const initialQ = this.route.snapshot.queryParamMap.get('q') ?? '';
    if (initialQ) {
      this.rawQuery.set(initialQ);
      if (initialQ.trim().length >= 2) {
        this.runSearch(initialQ.trim());
      }
    }

    this.storeRealtime.storeAvailability$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((evt) => {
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

        const existingDetails = this.storeLookup()[evt.storeId];
        if (existingDetails) {
          this.storeLookup.update((curr) => ({
            ...curr,
            [evt.storeId]: {
              ...existingDetails,
              status: evt.status,
              isAcceptingOrders: evt.isAcceptingOrders,
              isOpenNow: evt.isOpenNow,
              pausedUntil: evt.pausedUntil,
              defaultPrepMinutes: evt.defaultPrepMinutes,
              busyExtraMinutes: evt.busyExtraMinutes,
              minOrderAmount: evt.minOrderAmount,
              deliveryMode: evt.deliveryMode,
            },
          }));
        }
      });

    this.storeRealtime.productAvailability$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((evt) => {
        if (!evt.isAvailable) {
          this.products.update((list) => list.filter((p) => p.id !== evt.productId));
        }
      });
  }

  ngAfterViewInit(): void {
    setTimeout(() => this.searchInputEl()?.nativeElement?.focus(), 60);
  }

  protected onQueryInput(val: string): void {
    this.rawQuery.set(val);
    this.querySubject.next(val);
  }

  protected clearQuery(): void {
    this.rawQuery.set('');
    this.querySubject.next('');
    this.searchInputEl()?.nativeElement?.focus();
  }

  protected applySearchTerm(term: string): void {
    this.rawQuery.set(term);
    this.querySubject.next(term);
  }

  protected clearRecentSearches(): void {
    this.recentSearches.set([]);
    try {
      globalThis.localStorage?.removeItem(RECENT_SEARCHES_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  protected categoryVisual(cat: StoreCategoryDto) {
    return getCategoryVisual(`${cat.name} ${cat.nameAr}`, cat.iconRef);
  }

  protected productImage(prod: ProductDto): string | null {
    return resolveMediaUrl(prod.imageRef);
  }

  protected storeFor(storeId: string): StoreDetailsDto | null {
    return this.storeLookup()[storeId] ?? null;
  }

  protected runSearch(q: string): void {
    this.loading.set(true);
    this.apiError.set(null);

    forkJoin({
      productsRes: this.discovery.searchProducts({ search: q, availableOnly: true, pageSize: 24 }),
      storesRes: this.discovery.searchStores({
        search: q,
        areaId: this.areaSelection.selectedAreaId(),
        pageSize: 24,
      }),
    })
      .pipe(
        switchMap(({ productsRes, storesRes }) => {
          const prods = productsRes.data ?? [];
          const missingIds = [...new Set(prods.map((p) => p.storeId))].filter(
            (id) => !this.storeLookup()[id],
          );
          if (missingIds.length === 0) {
            return of({ productsRes, storesRes, resolvedStores: [] as (StoreDetailsDto | null)[] });
          }
          return forkJoin(
            missingIds.map((id) => this.discovery.getStoreById(id).pipe(catchError(() => of(null)))),
          ).pipe(map((resolvedStores) => ({ productsRes, storesRes, resolvedStores })));
        }),
        finalize(() => this.loading.set(false)),
      )
      .subscribe({
        next: ({ productsRes, storesRes, resolvedStores }) => {
          const prods = productsRes.data ?? [];
          const matchedStores = storesRes.data ?? [];

          if (resolvedStores.length > 0) {
            const nextMap = { ...this.storeLookup() };
            for (const st of resolvedStores) {
              if (st) nextMap[st.id] = st;
            }
            this.storeLookup.set(nextMap);
          }

          this.products.set(prods);
          this.stores.set(matchedStores);

          if (prods.length === 0 && matchedStores.length > 0) {
            this.activeTab.set('stores');
          } else if (prods.length > 0) {
            this.activeTab.set('products');
          }
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  protected onQuickAddOrOpen(prod: ProductDto): void {
    this.resolveStoreSnapshot(prod.storeId, (snap) => {
      if (prod.optionGroups.length > 0) {
        this.sheetStoreSnapshot.set(snap);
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
              this.sheetStoreSnapshot.set(snap);
              this.sheetProduct.set(prod);
              return;
            }
            this.toast.error(parseHttpError(err, this.i18n.locale()).message);
          },
        });
    });
  }

  protected openProductSheet(prod: ProductDto): void {
    this.resolveStoreSnapshot(prod.storeId, (snap) => {
      this.sheetStoreSnapshot.set(snap);
      this.sheetProduct.set(prod);
    });
  }

  private resolveStoreSnapshot(storeId: string, onReady: (snap: CartStoreSnapshot) => void): void {
    const existing = this.storeLookup()[storeId];
    if (existing) {
      onReady(this.toSnapshot(existing));
      return;
    }

    this.discovery.getStoreById(storeId).subscribe({
      next: (details) => {
        this.storeLookup.update((curr) => ({ ...curr, [storeId]: details }));
        onReady(this.toSnapshot(details));
      },
      error: () => {
        onReady({
          id: storeId,
          slug: '',
          name: 'Store',
          nameAr: 'متجر في نوى',
          minOrderAmount: 0,
          isOpenNow: true,
          isAcceptingOrders: true,
          deliveryMode: 'PlatformCourier',
        });
      },
    });
  }

  private toSnapshot(details: StoreDetailsDto): CartStoreSnapshot {
    return {
      id: details.id,
      slug: details.slug,
      name: details.name,
      nameAr: details.nameAr,
      minOrderAmount: details.minOrderAmount,
      isOpenNow: details.isOpenNow,
      isAcceptingOrders: details.isAcceptingOrders,
      deliveryMode: details.deliveryMode,
    };
  }

  private saveRecentSearch(term: string): void {
    const updated = [term, ...this.recentSearches().filter((t) => t !== term)].slice(0, 6);
    this.recentSearches.set(updated);
    try {
      globalThis.localStorage?.setItem(RECENT_SEARCHES_KEY, JSON.stringify(updated));
    } catch {
      // Ignore storage errors
    }
  }

  private readRecentSearches(): string[] {
    try {
      const raw = globalThis.localStorage?.getItem(RECENT_SEARCHES_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string').slice(0, 6) : [];
    } catch {
      return [];
    }
  }
}
