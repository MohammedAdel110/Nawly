import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  MenuCategoryWithProductsDto,
  StoreDetailsDto,
  UpsertProductDto,
} from '../../../../core/models/api.models';
import { resolveMediaUrl } from '../../../../core/services/discovery.service';
import { StorePortalService } from '../../../../core/services/store-portal.service';
import { ToastService } from '../../../../core/services/toast.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyStoreShellComponent } from '../../components/store-shell/nawly-store-shell.component';

@Component({
  selector: 'nawly-store-product-editor',
  standalone: true,
  imports: [FormsModule, RouterLink, NawlyStoreShellComponent],
  template: `
    <nawly-store-shell [store]="store()">
      <div class="max-w-4xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <!-- Top Navigation -->
        <div class="flex flex-wrap items-center justify-between gap-3">
          <a
            routerLink="/store/menu"
            class="inline-flex items-center gap-1.5 text-xs sm:text-sm font-label font-bold text-slate-600 hover:text-light-primary transition-colors"
          >
            <span class="material-symbols-outlined text-lg rtl:rotate-180" aria-hidden="true">arrow_back</span>
            <span>{{ i18n.pick('العودة إلى إدارة المنيو', 'Back to Menu Manager') }}</span>
          </a>

          @if (productId(); as pid) {
            <a
              [routerLink]="['/store/menu/products', pid, 'options']"
              class="nawly-btn-outline min-h-[40px] px-3.5 py-1.5 text-xs"
            >
              <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">tune</span>
              <span>{{ i18n.pick('إدارة مجموعات الخيارات والإضافات', 'Manage Option Groups') }}</span>
            </a>
          }
        </div>

        <!-- Header -->
        <section class="nawly-partner-mesh rounded-3xl p-6 sm:p-7 text-white shadow-xl relative overflow-hidden">
          <div class="nawly-subtle-grid absolute inset-0 opacity-35 pointer-events-none"></div>
          <div class="relative z-10 space-y-2">
            <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-amber-300 text-xs font-label font-bold">
              <span class="material-symbols-outlined text-sm" aria-hidden="true">lunch_dining</span>
              <span>{{ productId() ? i18n.pick('تحديث بيانات الصنف', 'Edit Catalog Item') : i18n.pick('صنف جديد بالمنيو', 'New Catalog Item') }}</span>
            </div>
            <h1 class="text-2xl sm:text-3xl font-headline font-bold text-white">
              {{
                productId()
                  ? i18n.pick('تعديل المنتج', 'Edit Product')
                  : i18n.pick('إضافة منتج جديد', 'Create New Product')
              }}
            </h1>
            <p class="text-sm text-slate-300">
              {{
                i18n.pick(
                  'أدخل الاسم العربي والإنجليزي، السعر بالجنيه المصري، صورة المنتج، وحالة التوفر.',
                  'Fill out Arabic and English product names, EGP pricing, product image, and stock details.'
                )
              }}
            </p>
          </div>
        </section>

        @if (loading()) {
          <div class="nawly-card p-6 sm:p-8 space-y-4">
            <div class="nawly-skeleton h-12 w-full"></div>
            <div class="nawly-skeleton h-12 w-full"></div>
            <div class="nawly-skeleton h-40 w-full"></div>
          </div>
        } @else if (apiError(); as err) {
          <div class="nawly-card p-6 sm:p-8 space-y-4">
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">error</span>
              <p>{{ err.message }}</p>
            </div>
            <button type="button" class="nawly-btn-primary" (click)="loadInitialData()">
              {{ i18n.dict().retry }}
            </button>
          </div>
        } @else if (categories().length === 0) {
          <div class="nawly-card p-8 text-center space-y-4">
            <p class="text-sm font-headline font-bold text-slate-800">
              {{ i18n.pick('يجب إنشاء قسم واحد على الأقل في المنيو قبل إضافة المنتجات.', 'Please create at least one menu category before adding products.') }}
            </p>
            <a routerLink="/store/menu" class="nawly-btn-primary">
              {{ i18n.pick('الذهاب لإنشاء قسم في المنيو', 'Go to Menu Categories') }}
            </a>
          </div>
        } @else {
          @if (formError(); as ferr) {
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">error</span>
              <p>{{ ferr }}</p>
            </div>
          }

          <form (ngSubmit)="saveProduct()" class="space-y-6">
            <!-- Section 1: Category & Names -->
            <section class="nawly-card p-5 sm:p-6 space-y-5">
              <h2 class="text-base font-headline font-bold text-slate-900 pb-3 border-b border-slate-100">
                {{ i18n.pick('البيانات الأساسية للصنف', 'Basic Product Information') }}
              </h2>

              <div class="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div class="md:col-span-2">
                  <label for="prod-cat" class="nawly-label">
                    {{ i18n.pick('قسم المنيو *', 'Menu Category *') }}
                  </label>
                  <select
                    id="prod-cat"
                    name="menuCategoryId"
                    required
                    [(ngModel)]="menuCategoryId"
                    class="nawly-select"
                  >
                    @for (cat of categories(); track cat.id) {
                      <option [value]="cat.id">{{ i18n.pick(cat.nameAr, cat.name) }}</option>
                    }
                  </select>
                </div>

                <div>
                  <label for="prod-name-ar" class="nawly-label">
                    {{ i18n.pick('اسم المنتج بالعربية *', 'Product Name (Arabic) *') }}
                  </label>
                  <input
                    id="prod-name-ar"
                    type="text"
                    name="nameAr"
                    required
                    [(ngModel)]="nameAr"
                    [placeholder]="i18n.pick('مثال: وجبة نصف فرخة مشوية على الفحم', 'e.g. نصف فرخة مشوية')"
                    class="nawly-input"
                  />
                </div>

                <div>
                  <label for="prod-name-en" class="nawly-label">
                    {{ i18n.pick('اسم المنتج بالإنجليزية *', 'Product Name (English) *') }}
                  </label>
                  <input
                    id="prod-name-en"
                    type="text"
                    name="name"
                    required
                    [(ngModel)]="name"
                    [placeholder]="i18n.pick('مثال: Charcoal Grilled Half Chicken', 'e.g. Charcoal Grilled Half Chicken')"
                    class="nawly-input"
                  />
                </div>

                <div>
                  <label for="prod-desc-ar" class="nawly-label">
                    {{ i18n.pick('الوصف بالعربية (اختياري)', 'Description (Arabic)') }}
                  </label>
                  <textarea
                    id="prod-desc-ar"
                    name="descriptionAr"
                    rows="3"
                    [(ngModel)]="descriptionAr"
                    [placeholder]="i18n.pick('المكونات أو الحجم أو ما يُقدّم مع الوجبة...', 'Ingredients, portion size...')"
                    class="nawly-textarea"
                  ></textarea>
                </div>

                <div>
                  <label for="prod-desc-en" class="nawly-label">
                    {{ i18n.pick('الوصف بالإنجليزية (اختياري)', 'Description (English)') }}
                  </label>
                  <textarea
                    id="prod-desc-en"
                    name="description"
                    rows="3"
                    [(ngModel)]="description"
                    [placeholder]="i18n.pick('Served with rice, tahini, and fresh bread...', 'Served with rice, tahini, and fresh bread...')"
                    class="nawly-textarea"
                  ></textarea>
                </div>
              </div>
            </section>

            <!-- Section 2: Media Upload -->
            <section class="nawly-card p-5 sm:p-6 space-y-4">
              <h2 class="text-base font-headline font-bold text-slate-900 pb-3 border-b border-slate-100">
                {{ i18n.pick('صورة المنتج', 'Product Photo') }}
              </h2>

              <div class="flex flex-col sm:flex-row items-start sm:items-center gap-5">
                @if (previewImageUrl(); as img) {
                  <img
                    [src]="img"
                    [alt]="nameAr || name || 'Product'"
                    class="w-28 h-28 rounded-2xl object-cover border border-slate-200 shrink-0 shadow-xs"
                  />
                } @else {
                  <div class="w-28 h-28 rounded-2xl bg-slate-100 border border-dashed border-slate-300 text-slate-400 flex flex-col items-center justify-center shrink-0">
                    <span class="material-symbols-outlined text-3xl" aria-hidden="true">add_a_photo</span>
                  </div>
                }

                <div class="space-y-2.5 flex-1">
                  <input
                    #productFileInput
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    class="sr-only"
                    (change)="onImageSelected($event)"
                  />

                  <div class="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      [disabled]="uploadingImage()"
                      (click)="productFileInput.click()"
                      class="nawly-btn-outline min-h-[44px] px-4 py-2 text-xs"
                    >
                      <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">upload_file</span>
                      <span>
                        {{
                          uploadingImage()
                            ? i18n.pick('جاري رفع الصورة...', 'Uploading...')
                            : i18n.pick('رفع صورة للصنف', 'Upload Product Image')
                        }}
                      </span>
                    </button>

                    @if (imageRef()) {
                      <button
                        type="button"
                        (click)="clearImage()"
                        class="min-h-[44px] px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-label font-bold cursor-pointer"
                      >
                        {{ i18n.pick('إزالة الصورة', 'Remove') }}
                      </button>
                    }
                  </div>

                  <p class="text-xs text-slate-500">
                    {{ i18n.pick('يدعم صيغ JPG وPNG وWEBP بحد أقصى 5 ميجابايت.', 'Supports JPG, PNG, and WEBP up to 5 MB.') }}
                  </p>
                </div>
              </div>
            </section>

            <!-- Section 3: Pricing, Prep & Inventory -->
            <section class="nawly-card p-5 sm:p-6 space-y-5">
              <h2 class="text-base font-headline font-bold text-slate-900 pb-3 border-b border-slate-100">
                {{ i18n.pick('التسعير والمخزون والتحضير', 'Pricing, Prep Time & Inventory') }}
              </h2>

              <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-5">
                <div>
                  <label for="prod-price" class="nawly-label">
                    {{ i18n.pick('السعر الأساسي (ج.م) *', 'Price (EGP) *') }}
                  </label>
                  <input
                    id="prod-price"
                    type="number"
                    name="price"
                    required
                    min="0"
                    step="0.5"
                    [(ngModel)]="price"
                    class="nawly-input ltr-num font-code font-bold"
                  />
                </div>

                <div>
                  <label for="prod-compare-price" class="nawly-label">
                    {{ i18n.pick('السعر قبل الخصم (اختياري)', 'Compare-at Price (EGP)') }}
                  </label>
                  <input
                    id="prod-compare-price"
                    type="number"
                    name="compareAtPrice"
                    min="0"
                    step="0.5"
                    [(ngModel)]="compareAtPrice"
                    class="nawly-input ltr-num font-code"
                  />
                </div>

                <div>
                  <label for="prod-prep" class="nawly-label">
                    {{ i18n.pick('وقت التحضير (دقيقة)', 'Prep Minutes') }}
                  </label>
                  <input
                    id="prod-prep"
                    type="number"
                    name="prepMinutes"
                    min="0"
                    max="240"
                    [(ngModel)]="prepMinutes"
                    class="nawly-input ltr-num font-code"
                  />
                </div>

                <div>
                  <label for="prod-stock" class="nawly-label">
                    {{ i18n.pick('الكمية المتاحة بالمخزون (اختياري)', 'Stock Quantity (optional)') }}
                  </label>
                  <input
                    id="prod-stock"
                    type="number"
                    name="stockQuantity"
                    min="0"
                    [(ngModel)]="stockQuantity"
                    [placeholder]="i18n.pick('اتركه فارغاً لغير المحدود', 'Blank = unlimited')"
                    class="nawly-input ltr-num font-code"
                  />
                </div>

                <div>
                  <label for="prod-sku" class="nawly-label">
                    {{ i18n.pick('كود الصنف (SKU)', 'SKU') }}
                  </label>
                  <input
                    id="prod-sku"
                    type="text"
                    name="sku"
                    [(ngModel)]="sku"
                    class="nawly-input ltr-num font-code"
                  />
                </div>

                <div>
                  <label for="prod-barcode" class="nawly-label">
                    {{ i18n.pick('الباركود (Barcode)', 'Barcode') }}
                  </label>
                  <input
                    id="prod-barcode"
                    type="text"
                    name="barcode"
                    [(ngModel)]="barcode"
                    class="nawly-input ltr-num font-code"
                  />
                </div>

                <div>
                  <label for="prod-sort" class="nawly-label">
                    {{ i18n.pick('ترتيب الظهور', 'Sort Order') }}
                  </label>
                  <input
                    id="prod-sort"
                    type="number"
                    name="sortOrder"
                    min="0"
                    max="999"
                    [(ngModel)]="sortOrder"
                    class="nawly-input ltr-num font-code"
                  />
                </div>

                <div class="sm:col-span-2 flex items-end">
                  <label class="w-full flex items-center justify-between gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 cursor-pointer">
                    <div>
                      <span class="text-sm font-headline font-bold text-slate-900 block">
                        {{ i18n.pick('متاح للطلب الآن في المتجر', 'Available for Customer Orders') }}
                      </span>
                      <span class="text-xs text-slate-500">
                        {{ i18n.pick('يمكنك إيقاف التوفر مؤقتاً عند نفاد الصنف', 'Disable temporarily if item is out of stock') }}
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      name="isAvailable"
                      [(ngModel)]="isAvailable"
                      class="w-5 h-5 rounded text-light-primary focus:ring-light-primary shrink-0"
                    />
                  </label>
                </div>
              </div>
            </section>

            <!-- Actions -->
            <div class="flex flex-wrap items-center justify-end gap-3">
              <a routerLink="/store/menu" class="nawly-btn-outline">
                {{ i18n.dict().cancel }}
              </a>
              <button
                type="submit"
                [disabled]="saving() || uploadingImage()"
                class="nawly-btn-primary"
              >
                <span class="material-symbols-outlined text-lg" aria-hidden="true">save</span>
                <span>
                  {{
                    saving()
                      ? i18n.dict().loading
                      : productId()
                        ? i18n.pick('حفظ تعديلات المنتج', 'Save Changes')
                        : i18n.pick('إنشاء المنتج الآن', 'Create Product')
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
export class StoreProductEditorComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly storePortal = inject(StorePortalService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly store = signal<StoreDetailsDto | null>(null);
  protected readonly categories = signal<MenuCategoryWithProductsDto[]>([]);
  protected readonly productId = signal<string | null>(null);

  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly uploadingImage = signal(false);
  protected readonly apiError = signal<ParsedApiError | null>(null);
  protected readonly formError = signal<string | null>(null);

  protected menuCategoryId = '';
  protected nameAr = '';
  protected name = '';
  protected descriptionAr = '';
  protected description = '';
  protected readonly imageRef = signal<string | null>(null);
  protected readonly localPreview = signal<string | null>(null);
  protected price: number | null = 0;
  protected compareAtPrice: number | null = null;
  protected prepMinutes: number | null = null;
  protected stockQuantity: number | null = null;
  protected sku = '';
  protected barcode = '';
  protected sortOrder = 1;
  protected isAvailable = true;

  protected readonly previewImageUrl = computed(
    () => this.localPreview() ?? resolveMediaUrl(this.imageRef()),
  );

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const id = params.get('id');
      this.productId.set(id);
      this.loadInitialData();
    });
  }

  protected loadInitialData(): void {
    this.loading.set(true);
    this.apiError.set(null);

    const id = this.productId();
    const preselectedCategoryId = this.route.snapshot.queryParamMap.get('categoryId');

    forkJoin({
      store: this.storePortal.getSettings().pipe(catchError(() => of(null))),
      menu: this.storePortal.getMenu(),
      product: id ? this.storePortal.getProductById(id) : of(null),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ store, menu, product }) => {
          if (store) this.store.set(store);
          const sortedCats = [...(menu.categories ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
          this.categories.set(sortedCats);

          if (product) {
            this.menuCategoryId = product.menuCategoryId;
            this.nameAr = product.nameAr;
            this.name = product.name;
            this.descriptionAr = product.descriptionAr ?? '';
            this.description = product.description ?? '';
            this.imageRef.set(product.imageRef);
            this.price = product.price;
            this.compareAtPrice = product.compareAtPrice;
            this.prepMinutes = product.prepMinutes;
            this.stockQuantity = product.stockQuantity;
            this.sku = product.sku ?? '';
            this.barcode = product.barcode ?? '';
            this.sortOrder = product.sortOrder;
            this.isAvailable = product.isAvailable;
          } else {
            const matchingCat = sortedCats.find((c) => c.id === preselectedCategoryId);
            this.menuCategoryId = matchingCat?.id ?? sortedCats[0]?.id ?? '';
            this.sortOrder = (matchingCat?.products.length ?? 0) + 1;
          }
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  protected onImageSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    this.uploadingImage.set(true);
    this.storePortal
      .uploadMedia(file)
      .pipe(finalize(() => this.uploadingImage.set(false)))
      .subscribe({
        next: (uploaded) => {
          const ref = uploaded.publicUrl || uploaded.storageKey;
          this.imageRef.set(ref);
          this.localPreview.set(URL.createObjectURL(file));
          this.toast.success(
            this.i18n.pick('تم رفع صورة المنتج بنجاح.', 'Product photo uploaded.'),
          );
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected clearImage(): void {
    this.imageRef.set(null);
    this.localPreview.set(null);
  }

  protected saveProduct(): void {
    this.formError.set(null);
    const trimmedAr = this.nameAr.trim();
    const trimmedEn = this.name.trim() || trimmedAr;

    if (!this.menuCategoryId) {
      this.formError.set(this.i18n.pick('يرجى اختيار قسم المنيو.', 'Please select a menu category.'));
      return;
    }
    if (!trimmedAr && !trimmedEn) {
      this.formError.set(this.i18n.pick('يرجى إدخال اسم المنتج.', 'Product name is required.'));
      return;
    }

    const numericPrice = Number(this.price);
    if (!Number.isFinite(numericPrice) || numericPrice < 0) {
      this.formError.set(
        this.i18n.pick('يرجى إدخال سعر صحيح للمنتج.', 'Please enter a valid price.'),
      );
      return;
    }

    const dto: UpsertProductDto = {
      menuCategoryId: this.menuCategoryId,
      name: trimmedEn || trimmedAr,
      nameAr: trimmedAr || trimmedEn,
      description: this.description.trim() || null,
      descriptionAr: this.descriptionAr.trim() || null,
      imageRef: this.imageRef(),
      price: numericPrice,
      compareAtPrice:
        this.compareAtPrice !== null && this.compareAtPrice !== undefined && String(this.compareAtPrice) !== ''
          ? Number(this.compareAtPrice)
          : null,
      isAvailable: this.isAvailable,
      stockQuantity:
        this.stockQuantity !== null && this.stockQuantity !== undefined && String(this.stockQuantity) !== ''
          ? Math.max(0, Math.round(Number(this.stockQuantity)))
          : null,
      sku: this.sku.trim() || null,
      barcode: this.barcode.trim() || null,
      prepMinutes:
        this.prepMinutes !== null && this.prepMinutes !== undefined && String(this.prepMinutes) !== ''
          ? Math.max(0, Math.round(Number(this.prepMinutes)))
          : null,
      sortOrder: Number.isFinite(Number(this.sortOrder)) ? Math.round(Number(this.sortOrder)) : 0,
    };

    const id = this.productId();
    this.saving.set(true);

    const req$ = id
      ? this.storePortal.updateProduct(id, dto)
      : this.storePortal.createProduct(dto);

    req$.pipe(finalize(() => this.saving.set(false))).subscribe({
      next: () => {
        this.toast.success(
          id
            ? this.i18n.pick('تم حفظ تعديلات المنتج بنجاح.', 'Product updated.')
            : this.i18n.pick('تم إنشاء المنتج بنجاح.', 'Product created.'),
        );
        void this.router.navigateByUrl('/store/menu');
      },
      error: (err: unknown) => {
        const parsed = parseHttpError(err, this.i18n.locale());
        this.formError.set(parsed.message);
      },
    });
  }
}
