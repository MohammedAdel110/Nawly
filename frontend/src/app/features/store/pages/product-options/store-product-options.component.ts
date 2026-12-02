import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  ProductDto,
  ProductOptionGroupDto,
  StoreDetailsDto,
  UpsertProductOptionDto,
  UpsertProductOptionGroupDto,
} from '../../../../core/models/api.models';
import { StorePortalService } from '../../../../core/services/store-portal.service';
import { ToastService } from '../../../../core/services/toast.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyStoreShellComponent } from '../../components/store-shell/nawly-store-shell.component';

interface EditableOptionRow {
  uid: number;
  nameAr: string;
  name: string;
  priceDelta: number;
  isAvailable: boolean;
  sortOrder: number;
}

@Component({
  selector: 'nawly-store-product-options',
  standalone: true,
  imports: [FormsModule, RouterLink, NawlyStoreShellComponent],
  template: `
    <nawly-store-shell [store]="store()">
      <div class="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <!-- Breadcrumb -->
        <div class="flex flex-wrap items-center justify-between gap-3">
          <a
            routerLink="/store/menu"
            class="inline-flex items-center gap-1.5 text-xs sm:text-sm font-label font-bold text-slate-600 hover:text-light-primary transition-colors"
          >
            <span class="material-symbols-outlined text-lg rtl:rotate-180" aria-hidden="true">arrow_back</span>
            <span>{{ i18n.pick('العودة إلى المنيو', 'Back to Menu') }}</span>
          </a>

          @if (product(); as prod) {
            <a
              [routerLink]="['/store/menu/products', prod.id]"
              class="nawly-btn-outline min-h-[40px] px-3.5 py-1.5 text-xs"
            >
              <span class="material-symbols-outlined text-base" aria-hidden="true">edit</span>
              <span>{{ i18n.pick('تعديل بيانات المنتج الأساسية', 'Edit Product Details') }}</span>
            </a>
          }
        </div>

        @if (loading()) {
          <div class="nawly-skeleton h-32 w-full rounded-3xl"></div>
          <div class="nawly-skeleton h-56 w-full rounded-2xl"></div>
        } @else if (apiError(); as err) {
          <div class="nawly-card p-6 sm:p-8 space-y-4">
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">error</span>
              <p>{{ err.message }}</p>
            </div>
            <button type="button" class="nawly-btn-primary" (click)="loadProduct()">
              {{ i18n.dict().retry }}
            </button>
          </div>
        } @else if (product(); as prod) {
          <!-- Header Banner -->
          <section class="nawly-partner-mesh rounded-3xl p-6 sm:p-7 text-white shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-5 relative overflow-hidden">
            <div class="nawly-subtle-grid absolute inset-0 opacity-35 pointer-events-none"></div>
            <div class="relative z-10 space-y-2">
              <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-amber-300 text-xs font-label font-bold">
                <span class="material-symbols-outlined text-sm" aria-hidden="true">tune</span>
                <span>{{ i18n.pick('مجموعات الخيارات والإضافات', 'Product Option Groups') }}</span>
              </div>
              <h1 class="text-2xl sm:text-3xl font-headline font-bold text-white">
                {{ i18n.pick(prod.nameAr, prod.name) }}
              </h1>
              <p class="text-sm text-slate-300">
                {{ i18n.pick('السعر الأساسي:', 'Base price:') }}
                <strong class="text-amber-300 nawly-price">{{ i18n.formatEgp(prod.price) }}</strong>
                •
                {{
                  i18n.pick(
                    'أضف مجموعات مثل الحجم أو الإضافات أو المشروب المرفق مع فرق السعر لكل خيار.',
                    'Configure sizes, add-ons, or side choices with optional EGP price deltas.'
                  )
                }}
              </p>
            </div>

            <div class="relative z-10 shrink-0">
              <button
                type="button"
                (click)="openNewGroupEditor()"
                class="nawly-btn-primary text-xs sm:text-sm"
              >
                <span class="material-symbols-outlined text-lg" aria-hidden="true">add_circle</span>
                <span>{{ i18n.pick('مجموعة خيارات جديدة', 'New Option Group') }}</span>
              </button>
            </div>
          </section>

          <!-- Group Editor Form -->
          @if (editorOpen()) {
            <section class="nawly-card p-5 sm:p-6 space-y-5 border-2 border-light-primary/40">
              <div class="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <h2 class="text-base sm:text-lg font-headline font-bold text-slate-900">
                  {{
                    editingGroupId()
                      ? i18n.pick('تعديل مجموعة الخيارات', 'Edit Option Group')
                      : i18n.pick('إضافة مجموعة خيارات جديدة', 'Create Option Group')
                  }}
                </h2>
                <button
                  type="button"
                  (click)="closeEditor()"
                  class="text-xs font-label font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  {{ i18n.dict().cancel }}
                </button>
              </div>

              @if (formError(); as ferr) {
                <div class="nawly-banner-error" role="alert">
                  <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">error</span>
                  <p>{{ ferr }}</p>
                </div>
              }

              <form (ngSubmit)="saveGroup()" class="space-y-5">
                <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                  <div class="sm:col-span-2">
                    <label for="grp-name-ar" class="nawly-label text-xs">
                      {{ i18n.pick('اسم المجموعة بالعربية *', 'Group Name (Arabic) *') }}
                    </label>
                    <input
                      id="grp-name-ar"
                      type="text"
                      name="groupNameAr"
                      required
                      [(ngModel)]="groupNameAr"
                      [placeholder]="i18n.pick('مثال: اختر الحجم / إضافات جبنة', 'e.g. اختر الحجم')"
                      class="nawly-input"
                    />
                  </div>

                  <div class="sm:col-span-2">
                    <label for="grp-name-en" class="nawly-label text-xs">
                      {{ i18n.pick('اسم المجموعة بالإنجليزية *', 'Group Name (English) *') }}
                    </label>
                    <input
                      id="grp-name-en"
                      type="text"
                      name="groupName"
                      required
                      [(ngModel)]="groupName"
                      [placeholder]="i18n.pick('مثال: Choose Size / Extra Toppings', 'e.g. Choose Size')"
                      class="nawly-input"
                    />
                  </div>

                  <div>
                    <label for="grp-min" class="nawly-label text-xs">
                      {{ i18n.pick('الحد الأدنى للاختيار', 'Min Select') }}
                    </label>
                    <input
                      id="grp-min"
                      type="number"
                      name="minSelect"
                      min="0"
                      max="20"
                      [(ngModel)]="minSelect"
                      class="nawly-input ltr-num font-code"
                    />
                  </div>

                  <div>
                    <label for="grp-max" class="nawly-label text-xs">
                      {{ i18n.pick('الحد الأقصى للاختيار', 'Max Select') }}
                    </label>
                    <input
                      id="grp-max"
                      type="number"
                      name="maxSelect"
                      min="1"
                      max="20"
                      [(ngModel)]="maxSelect"
                      class="nawly-input ltr-num font-code"
                    />
                  </div>

                  <div>
                    <label for="grp-sort" class="nawly-label text-xs">
                      {{ i18n.pick('الترتيب', 'Sort Order') }}
                    </label>
                    <input
                      id="grp-sort"
                      type="number"
                      name="groupSortOrder"
                      min="0"
                      max="99"
                      [(ngModel)]="groupSortOrder"
                      class="nawly-input ltr-num font-code"
                    />
                  </div>

                  <div class="flex items-end">
                    <label class="w-full min-h-[50px] px-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 cursor-pointer">
                      <span class="text-xs font-headline font-bold text-slate-800">
                        {{ i18n.pick('اختيار إجباري للعميل', 'Required') }}
                      </span>
                      <input
                        type="checkbox"
                        name="isRequired"
                        [(ngModel)]="isRequired"
                        (ngModelChange)="onRequiredChanged($event)"
                        class="w-5 h-5 rounded text-light-primary focus:ring-light-primary"
                      />
                    </label>
                  </div>
                </div>

                <!-- Option Rows -->
                <div class="space-y-3 pt-2 border-t border-slate-100">
                  <div class="flex items-center justify-between gap-2">
                    <h3 class="text-sm font-headline font-bold text-slate-900">
                      {{ i18n.pick('عناصر الخيارات داخل المجموعة', 'Options in Group') }}
                    </h3>
                    <button
                      type="button"
                      (click)="addOptionRow()"
                      class="min-h-[36px] px-3 rounded-xl bg-light-primary-container text-light-primary text-xs font-label font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span class="material-symbols-outlined text-base" aria-hidden="true">add</span>
                      <span>{{ i18n.pick('إضافة خيار', 'Add Option') }}</span>
                    </button>
                  </div>

                  <div class="space-y-3">
                    @for (row of optionRows(); track row.uid; let idx = $index) {
                      <div class="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                        <div class="sm:col-span-4">
                          <label class="nawly-label text-xs">
                            {{ i18n.pick('الخيار بالعربية *', 'Option (AR) *') }}
                          </label>
                          <input
                            type="text"
                            [name]="'optAr_' + row.uid"
                            required
                            [(ngModel)]="row.nameAr"
                            [placeholder]="i18n.pick('مثال: حجم كبير', 'e.g. كبير')"
                            class="nawly-input"
                          />
                        </div>

                        <div class="sm:col-span-4">
                          <label class="nawly-label text-xs">
                            {{ i18n.pick('الخيار بالإنجليزية *', 'Option (EN) *') }}
                          </label>
                          <input
                            type="text"
                            [name]="'optEn_' + row.uid"
                            required
                            [(ngModel)]="row.name"
                            [placeholder]="i18n.pick('مثال: Large', 'e.g. Large')"
                            class="nawly-input"
                          />
                        </div>

                        <div class="sm:col-span-2">
                          <label class="nawly-label text-xs">
                            {{ i18n.pick('فرق السعر (+ج.م)', 'Price Delta') }}
                          </label>
                          <input
                            type="number"
                            [name]="'optDelta_' + row.uid"
                            step="0.5"
                            [(ngModel)]="row.priceDelta"
                            class="nawly-input ltr-num font-code"
                          />
                        </div>

                        <div class="sm:col-span-2 flex items-center justify-between gap-2 pb-1">
                          <label class="inline-flex items-center gap-1.5 text-xs font-label font-bold text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              [name]="'optAvail_' + row.uid"
                              [(ngModel)]="row.isAvailable"
                              class="w-4 h-4 rounded text-light-primary"
                            />
                            <span>{{ i18n.pick('متاح', 'Active') }}</span>
                          </label>

                          @if (optionRows().length > 1) {
                            <button
                              type="button"
                              (click)="removeOptionRow(idx)"
                              class="w-9 h-9 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 flex items-center justify-center cursor-pointer"
                              [attr.aria-label]="i18n.pick('حذف الخيار', 'Remove option')"
                            >
                              <span class="material-symbols-outlined text-base" aria-hidden="true">delete</span>
                            </button>
                          }
                        </div>
                      </div>
                    }
                  </div>
                </div>

                <div class="flex flex-wrap items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    (click)="closeEditor()"
                    class="nawly-btn-outline min-h-[44px] px-4 py-2 text-xs"
                  >
                    {{ i18n.dict().cancel }}
                  </button>
                  <button
                    type="submit"
                    [disabled]="savingGroup()"
                    class="nawly-btn-primary min-h-[44px] px-5 py-2 text-xs"
                  >
                    {{
                      savingGroup()
                        ? i18n.dict().loading
                        : editingGroupId()
                          ? i18n.pick('حفظ تعديلات المجموعة', 'Update Option Group')
                          : i18n.pick('إنشاء المجموعة', 'Create Option Group')
                    }}
                  </button>
                </div>
              </form>
            </section>
          }

          <!-- Existing Option Groups List -->
          @if (optionGroups().length === 0) {
            <div class="nawly-card p-10 text-center space-y-3">
              <div class="w-14 h-14 mx-auto rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center">
                <span class="material-symbols-outlined text-3xl" aria-hidden="true">tune</span>
              </div>
              <h2 class="text-base font-headline font-bold text-slate-800">
                {{ i18n.pick('لا توجد مجموعات خيارات مضافة لهذا المنتج بعد', 'No option groups configured for this product') }}
              </h2>
              <p class="text-xs text-slate-500 max-w-md mx-auto">
                {{
                  i18n.pick(
                    'يمكن للعميل طلب المنتج مباشرة بسعره الأساسي، أو يمكنك إضافة مجموعات اختيار مثل الأحجام والإضافات.',
                    'Customers can order this product as-is, or you can add customization groups like sizes and toppings.'
                  )
                }}
              </p>
            </div>
          } @else {
            <div class="space-y-4">
              @for (group of optionGroups(); track group.id) {
                <section class="nawly-card p-5 sm:p-6 space-y-4">
                  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                    <div class="space-y-1">
                      <div class="flex flex-wrap items-center gap-2">
                        <h3 class="text-base font-headline font-bold text-slate-900">
                          {{ i18n.pick(group.nameAr, group.name) }}
                        </h3>
                        <span
                          class="px-2.5 py-0.5 rounded-full text-xs font-label font-bold"
                          [class.bg-amber-100]="group.isRequired"
                          [class.text-amber-900]="group.isRequired"
                          [class.bg-slate-100]="!group.isRequired"
                          [class.text-slate-700]="!group.isRequired"
                        >
                          {{ group.isRequired ? i18n.pick('إجباري', 'Required') : i18n.pick('اختياري', 'Optional') }}
                        </span>
                        <span class="text-xs text-slate-500">
                          {{ i18n.pick('الاختيار:', 'Select:') }}
                          <span class="ltr-num font-bold">{{ group.minSelect }} - {{ group.maxSelect }}</span>
                        </span>
                      </div>
                      <p class="text-xs text-slate-500">{{ group.nameAr }} • {{ group.name }}</p>
                    </div>

                    <div class="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        (click)="openEditGroupEditor(group)"
                        class="min-h-[38px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-label font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <span class="material-symbols-outlined text-base" aria-hidden="true">edit</span>
                        <span>{{ i18n.pick('تعديل', 'Edit') }}</span>
                      </button>

                      @if (confirmDeleteGroupId() === group.id) {
                        <button
                          type="button"
                          [disabled]="deletingGroupId() === group.id"
                          (click)="deleteGroup(group)"
                          class="min-h-[38px] px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-label font-bold cursor-pointer disabled:opacity-55"
                        >
                          {{ i18n.pick('تأكيد الحذف', 'Confirm Delete') }}
                        </button>
                        <button
                          type="button"
                          (click)="confirmDeleteGroupId.set(null)"
                          class="min-h-[38px] px-2.5 rounded-xl border border-slate-200 bg-white text-slate-600 text-xs font-label font-bold cursor-pointer"
                        >
                          {{ i18n.dict().cancel }}
                        </button>
                      } @else {
                        <button
                          type="button"
                          (click)="confirmDeleteGroupId.set(group.id)"
                          class="min-h-[38px] px-3 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-label font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span class="material-symbols-outlined text-base" aria-hidden="true">delete</span>
                          <span>{{ i18n.pick('حذف', 'Delete') }}</span>
                        </button>
                      }
                    </div>
                  </div>

                  <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                    @for (opt of group.options; track opt.id) {
                      <div class="p-3 rounded-xl border border-slate-200 bg-slate-50/50 flex items-center justify-between gap-2">
                        <div class="min-w-0">
                          <p class="text-sm font-headline font-bold text-slate-900 truncate">
                            {{ i18n.pick(opt.nameAr, opt.name) }}
                          </p>
                          <span
                            class="text-[11px] font-label font-semibold"
                            [class.text-emerald-700]="opt.isAvailable"
                            [class.text-rose-700]="!opt.isAvailable"
                          >
                            {{ opt.isAvailable ? i18n.pick('متاح', 'Available') : i18n.pick('غير متاح', 'Unavailable') }}
                          </span>
                        </div>
                        <span class="font-code font-bold text-xs text-light-primary nawly-price shrink-0">
                          {{ opt.priceDelta > 0 ? '+' + i18n.formatEgp(opt.priceDelta) : i18n.pick('مجاناً', 'Included') }}
                        </span>
                      </div>
                    }
                  </div>
                </section>
              }
            </div>
          }
        }
      </div>
    </nawly-store-shell>
  `,
})
export class StoreProductOptionsComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly storePortal = inject(StorePortalService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly store = signal<StoreDetailsDto | null>(null);
  protected readonly product = signal<ProductDto | null>(null);
  protected readonly optionGroups = signal<ProductOptionGroupDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly apiError = signal<ParsedApiError | null>(null);

  protected readonly editorOpen = signal(false);
  protected readonly editingGroupId = signal<string | null>(null);
  protected readonly savingGroup = signal(false);
  protected readonly formError = signal<string | null>(null);

  protected groupNameAr = '';
  protected groupName = '';
  protected isRequired = false;
  protected minSelect = 0;
  protected maxSelect = 1;
  protected groupSortOrder = 1;
  protected readonly optionRows = signal<EditableOptionRow[]>([]);

  protected readonly confirmDeleteGroupId = signal<string | null>(null);
  protected readonly deletingGroupId = signal<string | null>(null);

  private productId = '';
  private nextUid = 1;

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.productId = params.get('id') ?? '';
      if (this.productId) {
        this.loadProduct();
      }
    });
  }

  protected loadProduct(): void {
    if (!this.productId) return;
    this.loading.set(true);
    this.apiError.set(null);

    forkJoin({
      store: this.storePortal.getSettings().pipe(catchError(() => of(null))),
      product: this.storePortal.getProductById(this.productId),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ store, product }) => {
          if (store) this.store.set(store);
          this.product.set(product);
          const groups = [...(product.optionGroups ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
          this.optionGroups.set(groups);
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  protected openNewGroupEditor(): void {
    this.editingGroupId.set(null);
    this.formError.set(null);
    this.groupNameAr = '';
    this.groupName = '';
    this.isRequired = false;
    this.minSelect = 0;
    this.maxSelect = 1;
    this.groupSortOrder = this.optionGroups().length + 1;
    this.optionRows.set([this.makeEmptyRow(1)]);
    this.editorOpen.set(true);
  }

  protected openEditGroupEditor(group: ProductOptionGroupDto): void {
    this.editingGroupId.set(group.id);
    this.formError.set(null);
    this.groupNameAr = group.nameAr;
    this.groupName = group.name;
    this.isRequired = group.isRequired;
    this.minSelect = group.minSelect;
    this.maxSelect = group.maxSelect;
    this.groupSortOrder = group.sortOrder;

    const rows =
      group.options.length > 0
        ? group.options.map((o, idx) => ({
            uid: this.nextUid++,
            nameAr: o.nameAr,
            name: o.name,
            priceDelta: o.priceDelta,
            isAvailable: o.isAvailable,
            sortOrder: o.sortOrder || idx + 1,
          }))
        : [this.makeEmptyRow(1)];

    this.optionRows.set(rows);
    this.editorOpen.set(true);
  }

  protected closeEditor(): void {
    this.editorOpen.set(false);
    this.editingGroupId.set(null);
    this.formError.set(null);
  }

  protected onRequiredChanged(required: boolean): void {
    if (required && this.minSelect < 1) {
      this.minSelect = 1;
    } else if (!required && this.minSelect > 0) {
      this.minSelect = 0;
    }
  }

  protected addOptionRow(): void {
    this.optionRows.update((rows) => [...rows, this.makeEmptyRow(rows.length + 1)]);
  }

  protected removeOptionRow(index: number): void {
    this.optionRows.update((rows) => rows.filter((_, i) => i !== index));
  }

  protected saveGroup(): void {
    this.formError.set(null);
    const nameAr = this.groupNameAr.trim();
    const name = this.groupName.trim() || nameAr;

    if (!nameAr && !name) {
      this.formError.set(
        this.i18n.pick('يرجى إدخال اسم مجموعة الخيارات.', 'Option group name is required.'),
      );
      return;
    }

    const validOptions: UpsertProductOptionDto[] = this.optionRows()
      .map((r, idx) => {
        const oAr = r.nameAr.trim();
        const oEn = r.name.trim() || oAr;
        return {
          name: oEn || oAr,
          nameAr: oAr || oEn,
          priceDelta: Number.isFinite(Number(r.priceDelta)) ? Number(r.priceDelta) : 0,
          isAvailable: r.isAvailable,
          sortOrder: idx + 1,
        };
      })
      .filter((o) => o.name || o.nameAr);

    if (validOptions.length === 0) {
      this.formError.set(
        this.i18n.pick('أضف خياراً واحداً على الأقل داخل المجموعة.', 'Add at least one option item.'),
      );
      return;
    }

    const minSel = Math.max(0, Math.round(Number(this.minSelect) || 0));
    const maxSel = Math.max(Math.max(1, minSel), Math.round(Number(this.maxSelect) || 1));

    const dto: UpsertProductOptionGroupDto = {
      name: name || nameAr,
      nameAr: nameAr || name,
      isRequired: this.isRequired,
      minSelect: this.isRequired ? Math.max(1, minSel) : minSel,
      maxSelect: maxSel,
      sortOrder: Number.isFinite(Number(this.groupSortOrder)) ? Math.round(Number(this.groupSortOrder)) : 1,
      options: validOptions,
    };

    const groupId = this.editingGroupId();
    this.savingGroup.set(true);

    const req$ = groupId
      ? this.storePortal.updateOptionGroup(this.productId, groupId, dto)
      : this.storePortal.createOptionGroup(this.productId, dto);

    req$.pipe(finalize(() => this.savingGroup.set(false))).subscribe({
      next: () => {
        this.toast.success(
          groupId
            ? this.i18n.pick('تم تحديث مجموعة الخيارات.', 'Option group updated.')
            : this.i18n.pick('تم إنشاء مجموعة الخيارات بنجاح.', 'Option group created.'),
        );
        this.closeEditor();
        this.loadProduct();
      },
      error: (err: unknown) => {
        this.formError.set(parseHttpError(err, this.i18n.locale()).message);
      },
    });
  }

  protected deleteGroup(group: ProductOptionGroupDto): void {
    this.deletingGroupId.set(group.id);
    this.storePortal
      .deleteOptionGroup(this.productId, group.id)
      .pipe(finalize(() => this.deletingGroupId.set(null)))
      .subscribe({
        next: () => {
          this.confirmDeleteGroupId.set(null);
          this.optionGroups.update((list) => list.filter((g) => g.id !== group.id));
          this.toast.info(this.i18n.pick('تم حذف مجموعة الخيارات.', 'Option group deleted.'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  private makeEmptyRow(sortOrder: number): EditableOptionRow {
    return {
      uid: this.nextUid++,
      nameAr: '',
      name: '',
      priceDelta: 0,
      isAvailable: true,
      sortOrder,
    };
  }
}
