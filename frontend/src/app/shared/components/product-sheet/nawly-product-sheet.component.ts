import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import {
  CartItemDto,
  ProductDto,
  ProductOptionDto,
  ProductOptionGroupDto,
} from '../../../core/models/api.models';
import {
  CartService,
  CartStoreSnapshot,
  DifferentStoreCartError,
} from '../../../core/services/cart.service';
import { resolveMediaUrl } from '../../../core/services/discovery.service';
import { ToastService } from '../../../core/services/toast.service';
import { parseHttpError } from '../../../core/utils/problem-details.util';

@Component({
  selector: 'nawly-product-sheet',
  standalone: true,
  template: `
    @if (product(); as prod) {
      <div
        class="fixed inset-0 z-[65] bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-sheet-title"
        (click)="onBackdropClick()"
      >
        <div
          class="bg-white w-full sm:max-w-xl rounded-t-3xl sm:rounded-3xl border border-light-outline-variant shadow-2xl max-h-[92dvh] flex flex-col overflow-hidden"
          (click)="$event.stopPropagation()"
        >
          <!-- Header -->
          <div class="px-6 py-4 border-b border-slate-100 flex items-start justify-between gap-4 bg-white">
            <div class="flex items-start gap-3.5 min-w-0">
              @if (imageUrl(); as img) {
                <img
                  [src]="img"
                  [alt]="productName()"
                  class="w-16 h-16 rounded-2xl object-cover border border-slate-200 shrink-0"
                />
              } @else {
                <div
                  class="w-16 h-16 rounded-2xl bg-light-primary-container border border-light-primary/20 text-light-primary flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <span class="material-symbols-outlined text-3xl">restaurant_menu</span>
                </div>
              }

              <div class="min-w-0 space-y-0.5">
                @if (store(); as st) {
                  <p class="text-xs font-label font-bold text-light-primary truncate">
                    {{ i18n.pick(st.nameAr, st.name) }}
                  </p>
                }
                <h2 id="product-sheet-title" class="text-lg sm:text-xl font-headline font-bold text-slate-900 leading-snug">
                  {{ productName() }}
                </h2>
              </div>
            </div>

            <button
              type="button"
              class="w-11 h-11 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-500 flex items-center justify-center shrink-0 cursor-pointer"
              [attr.aria-label]="i18n.dict().close"
              (click)="closed.emit()"
            >
              <span class="material-symbols-outlined text-xl" aria-hidden="true">close</span>
            </button>
          </div>

          <!-- Body -->
          <div class="p-6 space-y-6 overflow-y-auto flex-1">
            @if (confirmReplaceStore(); as conflict) {
              <!-- Different Store Confirmation Banner -->
              <div class="rounded-2xl border-2 border-amber-300 bg-amber-50 p-5 space-y-4" role="alert">
                <div class="flex items-start gap-3">
                  <span class="material-symbols-outlined text-amber-700 text-2xl shrink-0" aria-hidden="true">
                    shopping_cart_checkout
                  </span>
                  <div class="space-y-1">
                    <h3 class="text-base font-headline font-bold text-amber-950">
                      {{ i18n.pick('هل تريد بدء سلة جديدة؟', 'Start a new cart?') }}
                    </h3>
                    <p class="text-sm text-amber-900 leading-relaxed">
                      @if (i18n.isRtl()) {
                        تحتوي سلتك الحالية على أصناف من
                        <strong>{{ conflict.ar || conflict.en }}</strong>.
                        إضافة هذا الصنف سيستبدل السلة الحالية بمتجر
                        <strong>{{ store()?.nameAr || store()?.name }}</strong>.
                      } @else {
                        Your cart already has items from
                        <strong>{{ conflict.en || conflict.ar }}</strong>.
                        Replacing it will start a new cart from
                        <strong>{{ store()?.name || store()?.nameAr }}</strong>.
                      }
                    </p>
                  </div>
                </div>

                <div class="flex flex-wrap items-center justify-end gap-2.5">
                  <button
                    type="button"
                    class="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-label font-bold cursor-pointer"
                    (click)="confirmReplaceStore.set(null)"
                  >
                    {{ i18n.dict().cancel }}
                  </button>
                  <button
                    type="button"
                    class="nawly-btn-primary min-h-[44px] px-5 py-2 rounded-xl text-sm"
                    [disabled]="submitting()"
                    (click)="submit(true)"
                  >
                    {{ i18n.pick('استبدال السلة والإضافة', 'Replace cart & add') }}
                  </button>
                </div>
              </div>
            }

            @if (errorMessage(); as errMsg) {
              <div class="nawly-banner-error" role="alert">
                <span class="material-symbols-outlined text-error shrink-0 mt-0.5" aria-hidden="true">error</span>
                <span>{{ errMsg }}</span>
              </div>
            }

            <!-- Description & Base Price -->
            <div class="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 flex flex-wrap items-center justify-between gap-4">
              @if (productDescription()) {
                <p class="text-sm text-slate-600 leading-relaxed flex-1 min-w-[200px]">
                  {{ productDescription() }}
                </p>
              }
              <div class="text-end ms-auto">
                <span class="block text-[11px] font-label text-slate-500">
                  {{ i18n.pick('السعر الأساسي', 'Base price') }}
                </span>
                <div class="flex items-baseline gap-2">
                  <span class="text-xl font-headline font-bold text-light-primary nawly-price">
                    {{ i18n.formatEgp(prod.price) }}
                  </span>
                  @if (prod.compareAtPrice && prod.compareAtPrice > prod.price) {
                    <span class="text-sm text-slate-400 line-through nawly-price">
                      {{ i18n.formatEgp(prod.compareAtPrice) }}
                    </span>
                  }
                </div>
              </div>
            </div>

            <!-- Option Groups -->
            @for (group of sortedGroups(); track group.id) {
              <section class="space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 class="text-base font-headline font-bold text-slate-900">
                      {{ i18n.pick(group.nameAr, group.name) }}
                      @if (group.isRequired) {
                        <span class="text-error ms-1" aria-hidden="true">*</span>
                      }
                    </h3>
                    <p class="text-xs font-label text-slate-500">
                      {{ groupRuleText(group) }}
                    </p>
                  </div>

                  <span
                    class="px-2.5 py-0.5 rounded-full text-xs font-label font-bold border"
                    [class.bg-amber-50]="group.isRequired && !isGroupValid(group)"
                    [class.text-amber-900]="group.isRequired && !isGroupValid(group)"
                    [class.border-amber-200]="group.isRequired && !isGroupValid(group)"
                    [class.bg-emerald-50]="group.isRequired && isGroupValid(group)"
                    [class.text-emerald-800]="group.isRequired && isGroupValid(group)"
                    [class.border-emerald-200]="group.isRequired && isGroupValid(group)"
                    [class.bg-slate-100]="!group.isRequired"
                    [class.text-slate-600]="!group.isRequired"
                    [class.border-slate-200]="!group.isRequired"
                  >
                    {{
                      group.isRequired
                        ? i18n.dict().requiredBadge
                        : i18n.dict().optionalBadge
                    }}
                  </span>
                </div>

                <div class="space-y-2">
                  @for (opt of sortedOptions(group); track opt.id) {
                    <label
                      class="flex items-center justify-between gap-3 p-3.5 rounded-xl border-2 transition-all min-h-[52px]"
                      [class.opacity-50]="!opt.isAvailable"
                      [class.cursor-not-allowed]="!opt.isAvailable"
                      [class.cursor-pointer]="opt.isAvailable"
                      [class.border-light-primary]="isOptionSelected(group.id, opt.id)"
                      [class.bg-light-primary-container/25]="isOptionSelected(group.id, opt.id)"
                      [class.border-slate-200]="!isOptionSelected(group.id, opt.id)"
                      [class.bg-white]="!isOptionSelected(group.id, opt.id)"
                    >
                      <div class="flex items-center gap-3 min-w-0">
                        @if (group.maxSelect === 1) {
                          <input
                            type="radio"
                            [name]="'group-' + group.id"
                            [checked]="isOptionSelected(group.id, opt.id)"
                            [disabled]="!opt.isAvailable"
                            (change)="selectSingleOption(group, opt)"
                            class="w-5 h-5 text-light-primary border-slate-300 focus:ring-light-primary shrink-0"
                          />
                        } @else {
                          <input
                            type="checkbox"
                            [checked]="isOptionSelected(group.id, opt.id)"
                            [disabled]="!opt.isAvailable || (!isOptionSelected(group.id, opt.id) && isGroupAtMax(group))"
                            (change)="toggleMultiOption(group, opt)"
                            class="w-5 h-5 rounded text-light-primary border-slate-300 focus:ring-light-primary shrink-0"
                          />
                        }

                        <div class="min-w-0">
                          <span class="text-sm font-label font-bold text-slate-900">
                            {{ i18n.pick(opt.nameAr, opt.name) }}
                          </span>
                          @if (!opt.isAvailable) {
                            <span class="ms-2 text-xs font-label font-semibold text-error">
                              ({{ i18n.pick('غير متاح', 'Unavailable') }})
                            </span>
                          }
                        </div>
                      </div>

                      <span class="text-xs font-label font-bold shrink-0">
                        @if (opt.priceDelta > 0) {
                          <span class="text-light-primary nawly-price">+{{ i18n.formatEgp(opt.priceDelta) }}</span>
                        } @else {
                          <span class="text-slate-500">{{ i18n.pick('مجاناً', 'Included') }}</span>
                        }
                      </span>
                    </label>
                  }
                </div>
              </section>
            }

            <!-- Item Note -->
            <div>
              <label for="product-sheet-note" class="block text-sm font-label font-bold text-slate-800 mb-2">
                {{ i18n.pick('ملاحظات خاصة على الصنف (اختياري)', 'Special item instructions (optional)') }}
              </label>
              <textarea
                id="product-sheet-note"
                rows="2"
                maxlength="250"
                [value]="note()"
                (input)="onNoteInput($event)"
                [placeholder]="i18n.pick('مثال: بدون شطة، صلصة زيادة...', 'e.g. No spicy sauce, extra dressing...')"
                class="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary/20"
              ></textarea>
            </div>
          </div>

          <!-- Sticky Action Footer -->
          <div class="px-6 py-4 border-t border-slate-100 bg-white flex items-center gap-3">
            <!-- Quantity Stepper (1..99) -->
            <div class="inline-flex items-center rounded-xl border border-slate-300 bg-slate-50 h-12 shrink-0">
              <button
                type="button"
                class="w-11 h-12 flex items-center justify-center text-slate-700 hover:bg-slate-200/70 rounded-s-xl font-bold text-lg cursor-pointer disabled:opacity-40"
                [disabled]="quantity() <= 1 || submitting()"
                [attr.aria-label]="i18n.pick('إنقاص الكمية', 'Decrease quantity')"
                (click)="stepQuantity(-1)"
              >
                <span class="material-symbols-outlined text-xl" aria-hidden="true">remove</span>
              </button>

              <span class="w-10 text-center font-code font-bold text-base text-slate-900 ltr-num">
                {{ quantity() }}
              </span>

              <button
                type="button"
                class="w-11 h-12 flex items-center justify-center text-slate-700 hover:bg-slate-200/70 rounded-e-xl font-bold text-lg cursor-pointer disabled:opacity-40"
                [disabled]="quantity() >= 99 || submitting()"
                [attr.aria-label]="i18n.pick('زيادة الكمية', 'Increase quantity')"
                (click)="stepQuantity(1)"
              >
                <span class="material-symbols-outlined text-xl" aria-hidden="true">add</span>
              </button>
            </div>

            <!-- Primary Submit CTA -->
            <button
              type="button"
              class="nawly-btn-primary flex-1 h-12 px-5 rounded-xl text-sm sm:text-base justify-between gap-2"
              [disabled]="!canSubmit() || submitting() || !prod.isAvailable"
              (click)="submit(false)"
            >
              <span class="inline-flex items-center gap-2">
                @if (submitting()) {
                  <span class="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin"></span>
                } @else {
                  <span class="material-symbols-outlined text-xl" aria-hidden="true">add_shopping_cart</span>
                }
                <span>
                  @if (!prod.isAvailable) {
                    {{ i18n.pick('غير متاح حالياً', 'Currently sold out') }}
                  } @else if (editingItem()) {
                    {{ i18n.pick('تحديث الصنف في السلة', 'Update cart item') }}
                  } @else {
                    {{ i18n.pick('إضافة إلى السلة', 'Add to cart') }}
                  }
                </span>
              </span>

              <span class="nawly-price font-bold bg-white/15 px-2.5 py-0.5 rounded-lg">
                {{ i18n.formatEgp(liveTotal()) }}
              </span>
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class NawlyProductSheetComponent {
  private readonly cartService = inject(CartService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  readonly product = input<ProductDto | null>(null);
  readonly store = input<CartStoreSnapshot | null>(null);
  readonly editingItem = input<CartItemDto | null>(null);

  readonly closed = output<void>();
  readonly saved = output<void>();

  protected readonly selections = signal<Record<string, string[]>>({});
  protected readonly quantity = signal(1);
  protected readonly note = signal('');
  protected readonly submitting = signal(false);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly confirmReplaceStore = signal<{ en: string; ar: string } | null>(null);

  protected readonly productName = computed(() => {
    const p = this.product();
    return p ? this.i18n.pick(p.nameAr, p.name) : '';
  });

  protected readonly productDescription = computed(() => {
    const p = this.product();
    return p ? this.i18n.pick(p.descriptionAr, p.description) : '';
  });

  protected readonly imageUrl = computed(() => resolveMediaUrl(this.product()?.imageRef));

  protected readonly sortedGroups = computed(() => {
    const groups = this.product()?.optionGroups ?? [];
    return [...groups].sort((a, b) => a.sortOrder - b.sortOrder);
  });

  protected readonly selectedPairs = computed(() => {
    const map = this.selections();
    const pairs: Array<{ group: ProductOptionGroupDto; option: ProductOptionDto }> = [];
    for (const group of this.sortedGroups()) {
      const chosenIds = map[group.id] ?? [];
      for (const opt of group.options) {
        if (chosenIds.includes(opt.id)) {
          pairs.push({ group, option: opt });
        }
      }
    }
    return pairs;
  });

  protected readonly liveTotal = computed(() => {
    const prod = this.product();
    if (!prod) return 0;
    const extras = this.selectedPairs().reduce((s, p) => s + p.option.priceDelta, 0);
    return (prod.price + extras) * this.quantity();
  });

  protected readonly canSubmit = computed(() => {
    const prod = this.product();
    if (!prod || !prod.isAvailable) return false;
    return this.sortedGroups().every((g) => this.isGroupValid(g));
  });

  constructor() {
    effect(() => {
      const prod = this.product();
      const edit = this.editingItem();
      this.errorMessage.set(null);
      this.confirmReplaceStore.set(null);
      this.submitting.set(false);

      if (!prod) return;

      if (edit && edit.productId === prod.id) {
        this.quantity.set(Math.min(99, Math.max(1, edit.quantity)));
        this.note.set(edit.note ?? '');
        const editOptIds = new Set(edit.selectedOptions.map((o) => o.productOptionId));
        const initMap: Record<string, string[]> = {};
        for (const group of prod.optionGroups) {
          initMap[group.id] = group.options
            .filter((o) => o.isAvailable && editOptIds.has(o.id))
            .map((o) => o.id);
        }
        this.selections.set(initMap);
      } else {
        this.quantity.set(1);
        this.note.set('');
        const initMap: Record<string, string[]> = {};
        for (const group of prod.optionGroups) {
          if (group.isRequired && group.maxSelect === 1 && group.minSelect >= 1) {
            const firstAvailable = [...group.options]
              .sort((a, b) => a.sortOrder - b.sortOrder)
              .find((o) => o.isAvailable);
            initMap[group.id] = firstAvailable ? [firstAvailable.id] : [];
          } else {
            initMap[group.id] = [];
          }
        }
        this.selections.set(initMap);
      }
    });
  }

  protected sortedOptions(group: ProductOptionGroupDto): ProductOptionDto[] {
    return [...group.options].sort((a, b) => a.sortOrder - b.sortOrder);
  }

  protected groupRuleText(group: ProductOptionGroupDto): string {
    const min = group.minSelect;
    const max = group.maxSelect;
    if (group.isRequired && min === 1 && max === 1) {
      return this.i18n.pick('اختر ١ (إلزامي)', 'Choose 1 (required)');
    }
    if (min > 0 && max > min) {
      return this.i18n.pick(`اختر من ${min} إلى ${max}`, `Choose ${min} to ${max}`);
    }
    if (max > 1) {
      return this.i18n.pick(`اختر حتى ${max} خيارات`, `Choose up to ${max}`);
    }
    return this.i18n.pick('اختيار إضافي', 'Optional selection');
  }

  protected isOptionSelected(groupId: string, optionId: string): boolean {
    return (this.selections()[groupId] ?? []).includes(optionId);
  }

  protected isGroupAtMax(group: ProductOptionGroupDto): boolean {
    if (group.maxSelect <= 0) return false;
    return (this.selections()[group.id] ?? []).length >= group.maxSelect;
  }

  protected isGroupValid(group: ProductOptionGroupDto): boolean {
    const count = (this.selections()[group.id] ?? []).length;
    const minRequired = group.isRequired ? Math.max(1, group.minSelect) : group.minSelect;
    const maxAllowed = group.maxSelect > 0 ? group.maxSelect : Number.MAX_SAFE_INTEGER;
    return count >= minRequired && count <= maxAllowed;
  }

  protected selectSingleOption(group: ProductOptionGroupDto, opt: ProductOptionDto): void {
    if (!opt.isAvailable) return;
    this.selections.update((prev) => ({
      ...prev,
      [group.id]: [opt.id],
    }));
  }

  protected toggleMultiOption(group: ProductOptionGroupDto, opt: ProductOptionDto): void {
    if (!opt.isAvailable) return;
    this.selections.update((prev) => {
      const current = prev[group.id] ?? [];
      if (current.includes(opt.id)) {
        return { ...prev, [group.id]: current.filter((id) => id !== opt.id) };
      }
      if (group.maxSelect > 0 && current.length >= group.maxSelect) {
        return prev;
      }
      return { ...prev, [group.id]: [...current, opt.id] };
    });
  }

  protected stepQuantity(delta: number): void {
    this.quantity.update((q) => Math.min(99, Math.max(1, q + delta)));
  }

  protected onNoteInput(event: Event): void {
    this.note.set((event.target as HTMLTextAreaElement).value);
  }

  protected onBackdropClick(): void {
    if (!this.submitting()) {
      this.closed.emit();
    }
  }

  protected submit(replaceCartIfDifferentStore: boolean): void {
    const prod = this.product();
    const st = this.store();
    if (!prod || !st || !this.canSubmit() || this.submitting()) {
      return;
    }

    this.errorMessage.set(null);
    this.submitting.set(true);

    const edit = this.editingItem();
    const request$ = edit
      ? this.cartService.replaceCartItem({
          oldItemId: edit.id,
          product: prod,
          store: st,
          quantity: this.quantity(),
          selectedOptions: this.selectedPairs(),
          note: this.note(),
        })
      : this.cartService.addItem({
          product: prod,
          store: st,
          quantity: this.quantity(),
          selectedOptions: this.selectedPairs(),
          note: this.note(),
          replaceCartIfDifferentStore,
        });

    request$.subscribe({
      next: () => {
        this.submitting.set(false);
        this.confirmReplaceStore.set(null);
        this.toast.success(
          edit
            ? this.i18n.pick('تم تحديث الصنف في السلة.', 'Cart item updated.')
            : this.i18n.pick('تمت إضافة الصنف إلى السلة.', 'Added to cart.'),
        );
        this.saved.emit();
      },
      error: (err: unknown) => {
        this.submitting.set(false);
        if (err instanceof DifferentStoreCartError) {
          this.confirmReplaceStore.set({
            en: err.currentStoreName,
            ar: err.currentStoreNameAr,
          });
          return;
        }
        this.errorMessage.set(parseHttpError(err, this.i18n.locale()).message);
      },
    });
  }
}
