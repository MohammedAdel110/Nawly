import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  MenuCategoryWithProductsDto,
  ProductDto,
  StoreDetailsDto,
} from '../../../../core/models/api.models';
import { resolveMediaUrl } from '../../../../core/services/discovery.service';
import { StorePortalService } from '../../../../core/services/store-portal.service';
import { StoreRealtimeService } from '../../../../core/services/store-realtime.service';
import { ToastService } from '../../../../core/services/toast.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyStoreShellComponent } from '../../components/store-shell/nawly-store-shell.component';

@Component({
  selector: 'nawly-store-menu-manager',
  standalone: true,
  imports: [FormsModule, RouterLink, NawlyStoreShellComponent],
  template: `
    <nawly-store-shell [store]="store()">
      <div class="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <!-- Header Banner -->
        <section class="nawly-partner-mesh rounded-3xl p-6 sm:p-7 text-white shadow-xl flex flex-col lg:flex-row lg:items-center justify-between gap-5 relative overflow-hidden">
          <div class="nawly-subtle-grid absolute inset-0 opacity-35 pointer-events-none"></div>
          <div class="relative z-10 space-y-2">
            <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-amber-300 text-xs font-label font-bold">
              <span class="material-symbols-outlined text-sm" aria-hidden="true">restaurant_menu</span>
              <span>{{ i18n.pick('كتالوج وأقسام المنيو', 'Menu & Catalog Manager') }}</span>
            </div>
            <h1 class="text-2xl sm:text-3xl font-headline font-bold text-white">
              {{ i18n.pick('إدارة القائمة والمنتجات', 'Menu & Products Manager') }}
            </h1>
            <p class="text-sm text-slate-300 max-w-2xl">
              {{
                i18n.pick(
                  'نظّم أقسام المنيو، أضف منتجاتك وصورها، تحكّم في التوفر الفوري، وأدر مجموعات الخيارات والإضافات.',
                  'Organize menu categories, add products with photos, toggle real-time availability, and configure option groups.'
                )
              }}
            </p>
          </div>

          <div class="relative z-10 flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              (click)="openNewCategoryForm()"
              class="min-h-[48px] px-4 py-2.5 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 text-white text-xs sm:text-sm font-label font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
            >
              <span class="material-symbols-outlined text-lg text-amber-300" aria-hidden="true">create_new_folder</span>
              <span>{{ i18n.pick('قسم جديد', 'New Category') }}</span>
            </button>

            <a
              routerLink="/store/menu/products/new"
              class="nawly-btn-primary text-xs sm:text-sm"
            >
              <span class="material-symbols-outlined text-lg" aria-hidden="true">add_circle</span>
              <span>{{ i18n.pick('إضافة منتج جديد', 'Add Product') }}</span>
            </a>
          </div>
        </section>

        <!-- Category Create / Edit Card -->
        @if (categoryEditorOpen()) {
          <section class="nawly-card p-5 sm:p-6 space-y-4 border-2 border-light-primary/35">
            <div class="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <h2 class="text-base sm:text-lg font-headline font-bold text-slate-900">
                {{
                  editingCategoryId()
                    ? i18n.pick('تعديل قسم المنيو', 'Edit Menu Category')
                    : i18n.pick('إضافة قسم جديد في المنيو', 'Create Menu Category')
                }}
              </h2>
              <button
                type="button"
                (click)="closeCategoryEditor()"
                class="text-xs font-label font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                {{ i18n.dict().cancel }}
              </button>
            </div>

            <form (ngSubmit)="saveCategory()" class="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <div>
                <label for="cat-name-ar" class="nawly-label text-xs">
                  {{ i18n.pick('اسم القسم بالعربية *', 'Category Name (Arabic) *') }}
                </label>
                <input
                  id="cat-name-ar"
                  type="text"
                  name="catNameAr"
                  required
                  [(ngModel)]="catNameAr"
                  [placeholder]="i18n.pick('مثال: المشويات والسندوتشات', 'e.g. مشويات وسندوتشات')"
                  class="nawly-input"
                />
              </div>

              <div>
                <label for="cat-name-en" class="nawly-label text-xs">
                  {{ i18n.pick('اسم القسم بالإنجليزية *', 'Category Name (English) *') }}
                </label>
                <input
                  id="cat-name-en"
                  type="text"
                  name="catNameEn"
                  required
                  [(ngModel)]="catNameEn"
                  [placeholder]="i18n.pick('مثال: Grills & Sandwiches', 'e.g. Grills & Sandwiches')"
                  class="nawly-input"
                />
              </div>

              <div>
                <label for="cat-sort" class="nawly-label text-xs">
                  {{ i18n.pick('ترتيب الظهور', 'Sort Order') }}
                </label>
                <input
                  id="cat-sort"
                  type="number"
                  name="catSortOrder"
                  min="0"
                  max="999"
                  [(ngModel)]="catSortOrder"
                  class="nawly-input ltr-num"
                />
              </div>

              <div class="md:col-span-3 flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  (click)="closeCategoryEditor()"
                  class="nawly-btn-outline min-h-[44px] px-4 py-2 text-xs"
                >
                  {{ i18n.dict().cancel }}
                </button>
                <button
                  type="submit"
                  [disabled]="savingCategory()"
                  class="nawly-btn-primary min-h-[44px] px-5 py-2 text-xs"
                >
                  {{
                    savingCategory()
                      ? i18n.dict().loading
                      : editingCategoryId()
                        ? i18n.pick('حفظ التعديلات', 'Update Category')
                        : i18n.pick('إنشاء القسم', 'Create Category')
                  }}
                </button>
              </div>
            </form>
          </section>
        }

        @if (loading()) {
          <div class="space-y-4">
            <div class="nawly-skeleton h-40 w-full rounded-2xl"></div>
            <div class="nawly-skeleton h-56 w-full rounded-2xl"></div>
          </div>
        } @else if (apiError(); as err) {
          <div class="nawly-card p-6 sm:p-8 max-w-xl mx-auto space-y-4">
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">error</span>
              <p>{{ err.message }}</p>
            </div>
            <button type="button" class="nawly-btn-primary" (click)="loadMenu()">
              {{ i18n.dict().retry }}
            </button>
          </div>
        } @else {
          <!-- Summary Bar -->
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div class="nawly-card p-4 flex items-center justify-between">
              <div>
                <span class="text-xs text-slate-500 block">{{ i18n.pick('أقسام المنيو', 'Categories') }}</span>
                <strong class="text-2xl font-headline font-bold text-slate-900 ltr-num">{{ categories().length }}</strong>
              </div>
              <span class="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center">
                <span class="material-symbols-outlined text-xl" aria-hidden="true">category</span>
              </span>
            </div>

            <div class="nawly-card p-4 flex items-center justify-between">
              <div>
                <span class="text-xs text-slate-500 block">{{ i18n.pick('إجمالي الأصناف', 'Total Products') }}</span>
                <strong class="text-2xl font-headline font-bold text-slate-900 ltr-num">{{ totalProductsCount() }}</strong>
              </div>
              <span class="w-10 h-10 rounded-xl bg-light-primary-container text-light-primary flex items-center justify-center">
                <span class="material-symbols-outlined text-xl" aria-hidden="true">lunch_dining</span>
              </span>
            </div>

            <div class="nawly-card p-4 flex items-center justify-between col-span-2 sm:col-span-1">
              <div>
                <span class="text-xs text-slate-500 block">{{ i18n.pick('متاح حالياً للطلب', 'Currently Available') }}</span>
                <strong class="text-2xl font-headline font-bold text-emerald-700 ltr-num">{{ availableProductsCount() }}</strong>
              </div>
              <span class="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                <span class="material-symbols-outlined text-xl" aria-hidden="true">check_circle</span>
              </span>
            </div>
          </div>

          @if (categories().length === 0) {
            <div class="nawly-card p-10 text-center space-y-4">
              <div class="w-16 h-16 mx-auto rounded-2xl bg-amber-50 text-light-primary flex items-center justify-center">
                <span class="material-symbols-outlined text-3xl" aria-hidden="true">restaurant_menu</span>
              </div>
              <h2 class="text-lg font-headline font-bold text-slate-900">
                {{ i18n.pick('ابدأ بإضافة أول قسم في منيو متجرك', 'Create Your First Menu Category') }}
              </h2>
              <p class="text-sm text-slate-500 max-w-md mx-auto">
                {{
                  i18n.pick(
                    'أنشئ قسماً أولاً (مثل: الوجبات الرئيسية، المشروبات، البقالة) ثم أضف بداخله الأصناف والأسعار.',
                    'Start by creating a menu category (e.g. Mains, Drinks, Dairy) and then add products inside it.'
                  )
                }}
              </p>
              <div>
                <button type="button" class="nawly-btn-primary" (click)="openNewCategoryForm()">
                  <span class="material-symbols-outlined text-lg" aria-hidden="true">add</span>
                  <span>{{ i18n.pick('إنشاء أول قسم الآن', 'Create First Category') }}</span>
                </button>
              </div>
            </div>
          } @else {
            <div class="space-y-6">
              @for (cat of categories(); track cat.id) {
                <section class="nawly-card overflow-hidden">
                  <!-- Category Header -->
                  <div class="bg-slate-50/80 px-5 sm:px-6 py-4 border-b border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div class="space-y-0.5">
                      <div class="flex flex-wrap items-center gap-2">
                        <h2 class="text-base sm:text-lg font-headline font-bold text-slate-900">
                          {{ i18n.pick(cat.nameAr, cat.name) }}
                        </h2>
                        <span class="px-2.5 py-0.5 rounded-full bg-white border border-slate-200 text-slate-600 text-xs font-code font-bold ltr-num">
                          #{{ cat.sortOrder }}
                        </span>
                        <span class="text-xs text-slate-500">
                          (<span class="ltr-num font-bold">{{ cat.products.length }}</span>
                          {{ cat.products.length === 1 ? i18n.pick('صنف', 'item') : i18n.pick('أصناف', 'items') }})
                        </span>
                      </div>
                      <p class="text-xs text-slate-500">
                        {{ cat.nameAr }} • {{ cat.name }}
                      </p>
                    </div>

                    <div class="flex flex-wrap items-center gap-2 shrink-0">
                      <a
                        routerLink="/store/menu/products/new"
                        [queryParams]="{ categoryId: cat.id }"
                        class="min-h-[38px] px-3.5 rounded-xl bg-light-primary hover:bg-[#C83E06] text-white text-xs font-label font-bold inline-flex items-center gap-1.5 transition-colors"
                      >
                        <span class="material-symbols-outlined text-base" aria-hidden="true">add</span>
                        <span>{{ i18n.pick('إضافة صنف', 'Add Item') }}</span>
                      </a>

                      <button
                        type="button"
                        (click)="openEditCategoryForm(cat)"
                        class="min-h-[38px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-label font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <span class="material-symbols-outlined text-base" aria-hidden="true">edit</span>
                        <span>{{ i18n.pick('تعديل القسم', 'Edit') }}</span>
                      </button>

                      @if (confirmDeleteCategoryId() === cat.id) {
                        <button
                          type="button"
                          [disabled]="deletingCategoryId() === cat.id"
                          (click)="deleteCategory(cat)"
                          class="min-h-[38px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-label font-bold cursor-pointer disabled:opacity-55"
                        >
                          {{ i18n.pick('تأكيد الحذف', 'Confirm Delete') }}
                        </button>
                        <button
                          type="button"
                          (click)="confirmDeleteCategoryId.set(null)"
                          class="min-h-[38px] px-2.5 rounded-xl border border-slate-200 bg-white text-slate-600 text-xs font-label font-bold cursor-pointer"
                        >
                          {{ i18n.dict().cancel }}
                        </button>
                      } @else {
                        <button
                          type="button"
                          (click)="confirmDeleteCategoryId.set(cat.id)"
                          class="min-h-[38px] px-3 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-label font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <span class="material-symbols-outlined text-base" aria-hidden="true">delete</span>
                          <span>{{ i18n.pick('حذف', 'Delete') }}</span>
                        </button>
                      }
                    </div>
                  </div>

                  <!-- Products List inside Category -->
                  @if (cat.products.length === 0) {
                    <div class="p-6 text-center text-xs text-slate-500">
                      {{ i18n.pick('لا توجد منتجات في هذا القسم بعد.', 'No products inside this category yet.') }}
                    </div>
                  } @else {
                    <div class="divide-y divide-slate-100">
                      @for (prod of cat.products; track prod.id) {
                        <div class="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                          <div class="flex items-start gap-3.5 min-w-0">
                            @if (productImage(prod); as img) {
                              <img
                                [src]="img"
                                [alt]="i18n.pick(prod.nameAr, prod.name)"
                                class="w-16 h-16 rounded-2xl object-cover border border-slate-200 shrink-0"
                              />
                            } @else {
                              <div class="w-16 h-16 rounded-2xl bg-amber-50 border border-amber-200/70 text-amber-700 flex items-center justify-center shrink-0">
                                <span class="material-symbols-outlined text-2xl" aria-hidden="true">fastfood</span>
                              </div>
                            }

                            <div class="space-y-1 min-w-0">
                              <div class="flex flex-wrap items-center gap-2">
                                <h3 class="font-headline font-bold text-sm sm:text-base text-slate-900">
                                  {{ i18n.pick(prod.nameAr, prod.name) }}
                                </h3>
                                @if (prod.sku) {
                                  <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-code ltr-num">
                                    SKU: {{ prod.sku }}
                                  </span>
                                }
                              </div>

                              @if (i18n.pick(prod.descriptionAr, prod.description); as desc) {
                                <p class="text-xs text-slate-500 line-clamp-2">{{ desc }}</p>
                              }

                              <div class="flex flex-wrap items-center gap-2.5 pt-0.5">
                                <span class="text-sm font-headline font-bold text-light-primary nawly-price">
                                  {{ i18n.formatEgp(prod.price) }}
                                </span>
                                @if (prod.compareAtPrice && prod.compareAtPrice > prod.price) {
                                  <span class="text-xs text-slate-400 line-through nawly-price">
                                    {{ i18n.formatEgp(prod.compareAtPrice) }}
                                  </span>
                                }
                                @if (prod.prepMinutes) {
                                  <span class="text-xs text-slate-500">
                                    • <span class="ltr-num">{{ prod.prepMinutes }}</span> {{ i18n.pick('د', 'm') }}
                                  </span>
                                }
                                @if (prod.stockQuantity !== null && prod.stockQuantity !== undefined) {
                                  <span class="text-xs text-slate-600">
                                    • {{ i18n.pick('المخزون:', 'Stock:') }}
                                    <strong class="ltr-num">{{ prod.stockQuantity }}</strong>
                                  </span>
                                }
                                <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-label font-semibold">
                                  <span class="ltr-num">{{ prod.optionGroups.length }}</span>
                                  {{ i18n.pick('مجموعات خيارات', 'option groups') }}
                                </span>
                              </div>
                            </div>
                          </div>

                          <!-- Product Controls -->
                          <div class="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              [disabled]="togglingProductId() === prod.id"
                              [attr.aria-pressed]="prod.isAvailable"
                              (click)="toggleAvailability(prod)"
                              class="min-h-[40px] px-3.5 py-1.5 rounded-xl border text-xs font-label font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                              [class.bg-emerald-50]="prod.isAvailable"
                              [class.border-emerald-200]="prod.isAvailable"
                              [class.text-emerald-800]="prod.isAvailable"
                              [class.bg-rose-50]="!prod.isAvailable"
                              [class.border-rose-200]="!prod.isAvailable"
                              [class.text-rose-800]="!prod.isAvailable"
                            >
                              <span class="material-symbols-outlined text-base" aria-hidden="true">
                                {{ prod.isAvailable ? 'check_circle' : 'cancel' }}
                              </span>
                              <span>
                                {{ prod.isAvailable ? i18n.pick('متاح', 'Available') : i18n.pick('غير متاح', 'Sold Out') }}
                              </span>
                            </button>

                            <a
                              [routerLink]="['/store/menu/products', prod.id, 'options']"
                              class="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-label font-bold inline-flex items-center gap-1.5 transition-colors"
                            >
                              <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">tune</span>
                              <span>{{ i18n.pick('الخيارات', 'Options') }}</span>
                            </a>

                            <a
                              [routerLink]="['/store/menu/products', prod.id]"
                              class="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-label font-bold inline-flex items-center gap-1.5 transition-colors"
                            >
                              <span class="material-symbols-outlined text-base" aria-hidden="true">edit</span>
                              <span>{{ i18n.pick('تعديل', 'Edit') }}</span>
                            </a>

                            @if (confirmDeleteProductId() === prod.id) {
                              <button
                                type="button"
                                [disabled]="deletingProductId() === prod.id"
                                (click)="deleteProduct(cat.id, prod)"
                                class="min-h-[40px] px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-label font-bold cursor-pointer disabled:opacity-55"
                              >
                                {{ i18n.pick('تأكيد حذف الصنف', 'Confirm') }}
                              </button>
                              <button
                                type="button"
                                (click)="confirmDeleteProductId.set(null)"
                                class="min-h-[40px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-600 text-xs font-label font-bold cursor-pointer"
                              >
                                {{ i18n.dict().cancel }}
                              </button>
                            } @else {
                              <button
                                type="button"
                                (click)="confirmDeleteProductId.set(prod.id)"
                                class="min-h-[40px] px-2.5 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-label font-bold inline-flex items-center cursor-pointer transition-colors"
                                [attr.aria-label]="i18n.pick('حذف المنتج', 'Delete product')"
                              >
                                <span class="material-symbols-outlined text-base" aria-hidden="true">delete</span>
                              </button>
                            }
                          </div>
                        </div>
                      }
                    </div>
                  }
                </section>
              }
            </div>
          }
        }
      </div>
    </nawly-store-shell>
  `,
})
export class StoreMenuManagerComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly storePortal = inject(StorePortalService);
  private readonly storeRealtime = inject(StoreRealtimeService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly store = signal<StoreDetailsDto | null>(null);
  protected readonly categories = signal<MenuCategoryWithProductsDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly apiError = signal<ParsedApiError | null>(null);

  protected readonly categoryEditorOpen = signal(false);
  protected readonly editingCategoryId = signal<string | null>(null);
  protected readonly savingCategory = signal(false);
  protected catNameAr = '';
  protected catNameEn = '';
  protected catSortOrder = 1;

  protected readonly confirmDeleteCategoryId = signal<string | null>(null);
  protected readonly deletingCategoryId = signal<string | null>(null);

  protected readonly togglingProductId = signal<string | null>(null);
  protected readonly confirmDeleteProductId = signal<string | null>(null);
  protected readonly deletingProductId = signal<string | null>(null);

  protected readonly totalProductsCount = computed(() =>
    this.categories().reduce((sum, c) => sum + c.products.length, 0),
  );

  protected readonly availableProductsCount = computed(() =>
    this.categories().reduce(
      (sum, c) => sum + c.products.filter((p) => p.isAvailable).length,
      0,
    ),
  );

  ngOnInit(): void {
    this.loadMenu();

    this.storeRealtime.productAvailability$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((evt) => {
        const cur = this.store();
        if (cur && evt.storeId !== cur.id) return;
        this.categories.update((cats) =>
          cats.map((c) => ({
            ...c,
            products: c.products.map((p) =>
              p.id === evt.productId ? { ...p, isAvailable: evt.isAvailable } : p,
            ),
          })),
        );
      });
  }

  protected loadMenu(): void {
    this.loading.set(true);
    this.apiError.set(null);

    forkJoin({
      store: this.storePortal.getSettings().pipe(catchError(() => of(null))),
      menu: this.storePortal.getMenu(),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ store, menu }) => {
          if (store) this.store.set(store);
          const sorted = [...(menu.categories ?? [])]
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map((c) => ({
              ...c,
              products: [...(c.products ?? [])].sort((a, b) => a.sortOrder - b.sortOrder),
            }));
          this.categories.set(sorted);
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  protected openNewCategoryForm(): void {
    this.editingCategoryId.set(null);
    this.catNameAr = '';
    this.catNameEn = '';
    this.catSortOrder = this.categories().length + 1;
    this.categoryEditorOpen.set(true);
  }

  protected openEditCategoryForm(cat: MenuCategoryWithProductsDto): void {
    this.editingCategoryId.set(cat.id);
    this.catNameAr = cat.nameAr;
    this.catNameEn = cat.name;
    this.catSortOrder = cat.sortOrder;
    this.categoryEditorOpen.set(true);
  }

  protected closeCategoryEditor(): void {
    this.categoryEditorOpen.set(false);
    this.editingCategoryId.set(null);
  }

  protected saveCategory(): void {
    const nameAr = this.catNameAr.trim();
    const name = this.catNameEn.trim() || nameAr;
    if (!nameAr && !name) {
      this.toast.warning(
        this.i18n.pick('يرجى إدخال اسم القسم.', 'Please enter a category name.'),
      );
      return;
    }

    const dto = {
      name: name || nameAr,
      nameAr: nameAr || name,
      sortOrder: Number.isFinite(Number(this.catSortOrder)) ? Math.round(Number(this.catSortOrder)) : 0,
    };

    const editingId = this.editingCategoryId();
    this.savingCategory.set(true);

    const req$ = editingId
      ? this.storePortal.updateMenuCategory(editingId, dto)
      : this.storePortal.createMenuCategory(dto);

    req$.pipe(finalize(() => this.savingCategory.set(false))).subscribe({
      next: () => {
        this.toast.success(
          editingId
            ? this.i18n.pick('تم تحديث قسم المنيو.', 'Category updated.')
            : this.i18n.pick('تم إنشاء قسم المنيو بنجاح.', 'Category created.'),
        );
        this.closeCategoryEditor();
        this.loadMenu();
      },
      error: (err: unknown) => {
        this.toast.error(parseHttpError(err, this.i18n.locale()).message);
      },
    });
  }

  protected deleteCategory(cat: MenuCategoryWithProductsDto): void {
    this.deletingCategoryId.set(cat.id);
    this.storePortal
      .deleteMenuCategory(cat.id)
      .pipe(finalize(() => this.deletingCategoryId.set(null)))
      .subscribe({
        next: () => {
          this.confirmDeleteCategoryId.set(null);
          this.categories.update((list) => list.filter((c) => c.id !== cat.id));
          this.toast.info(this.i18n.pick('تم حذف قسم المنيو.', 'Menu category deleted.'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected toggleAvailability(prod: ProductDto): void {
    const nextAvailable = !prod.isAvailable;
    this.togglingProductId.set(prod.id);
    this.storePortal
      .toggleProductAvailability(prod.id, nextAvailable, !nextAvailable)
      .pipe(finalize(() => this.togglingProductId.set(null)))
      .subscribe({
        next: (updated) => {
          this.categories.update((cats) =>
            cats.map((c) => ({
              ...c,
              products: c.products.map((p) => (p.id === prod.id ? updated : p)),
            })),
          );
          this.toast.success(
            updated.isAvailable
              ? this.i18n.pick('المنتج متاح الآن للطلب.', 'Product is now available.')
              : this.i18n.pick('تم إيقاف توفر المنتج مؤقتاً.', 'Product marked sold out.'),
          );
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected deleteProduct(categoryId: string, prod: ProductDto): void {
    this.deletingProductId.set(prod.id);
    this.storePortal
      .deleteProduct(prod.id)
      .pipe(finalize(() => this.deletingProductId.set(null)))
      .subscribe({
        next: () => {
          this.confirmDeleteProductId.set(null);
          this.categories.update((cats) =>
            cats.map((c) =>
              c.id === categoryId
                ? { ...c, products: c.products.filter((p) => p.id !== prod.id) }
                : c,
            ),
          );
          this.toast.info(this.i18n.pick('تم حذف المنتج من المنيو.', 'Product deleted.'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected productImage(prod: ProductDto): string | null {
    return resolveMediaUrl(prod.imageRef);
  }
}
