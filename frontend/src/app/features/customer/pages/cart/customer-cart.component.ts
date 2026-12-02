import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { CartItemDto, ProductDto } from '../../../../core/models/api.models';
import { AuthService } from '../../../../core/services/auth.service';
import { CartService, CartStoreSnapshot } from '../../../../core/services/cart.service';
import { DiscoveryService, resolveMediaUrl } from '../../../../core/services/discovery.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';
import { NawlyProductSheetComponent } from '../../../../shared/components/product-sheet/nawly-product-sheet.component';

@Component({
  selector: 'nawly-customer-cart',
  standalone: true,
  imports: [RouterLink, NawlyAppShellPublicComponent, NawlyProductSheetComponent],
  template: `
    <nawly-app-shell-public [brandBadge]="i18n.pick('سلة المشتريات', 'Shopping Cart')">
      <div class="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-6">
        <!-- Breadcrumb -->
        <nav aria-label="Breadcrumb" class="flex items-center gap-2 text-xs font-label font-semibold text-slate-500">
          <a routerLink="/" class="hover:text-light-primary transition-colors">{{ i18n.pick('الرئيسية', 'Home') }}</a>
          <span aria-hidden="true">/</span>
          <span class="text-slate-900 font-bold">{{ i18n.pick('سلة المشتريات', 'Shopping Cart') }}</span>
        </nav>

        @if (cartService.loading()) {
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div class="lg:col-span-8 space-y-3">
              <div class="nawly-skeleton h-28 w-full rounded-2xl"></div>
              <div class="nawly-skeleton h-28 w-full rounded-2xl"></div>
            </div>
            <div class="lg:col-span-4 nawly-skeleton h-64 w-full rounded-2xl"></div>
          </div>
        } @else if (cartService.isEmpty()) {
          <!-- Friendly Empty Cart State (Brief C-07) -->
          <section class="max-w-xl mx-auto nawly-card p-8 sm:p-12 text-center space-y-5">
            <div class="w-20 h-20 mx-auto rounded-full bg-light-primary-container text-light-primary flex items-center justify-center">
              <span class="material-symbols-outlined text-4xl" aria-hidden="true">shopping_cart</span>
            </div>
            <h1 class="text-2xl font-headline font-bold text-slate-900">
              {{ i18n.pick('سلتك فارغة حالياً', 'Your cart is empty') }}
            </h1>
            <p class="text-sm text-slate-600 leading-relaxed">
              {{
                i18n.pick(
                  'تصفح مطاعم ومخابز وسوبرماركت قرية نوى وأضف الأصناف التي تحتاجها لتصلك لحد باب البيت كاش.',
                  'Explore Nawa restaurants, bakeries, groceries, and pharmacies to fill your cart.'
                )
              }}
            </p>
            <div class="flex flex-wrap items-center justify-center gap-3 pt-2">
              <a routerLink="/stores" class="nawly-btn-primary">
                <span class="material-symbols-outlined text-lg" aria-hidden="true">storefront</span>
                <span>{{ i18n.pick('تصفح متاجر نوى', 'Browse Nawa Stores') }}</span>
              </a>
              <a routerLink="/" class="nawly-btn-outline">
                {{ i18n.pick('العودة للرئيسية', 'Back Home') }}
              </a>
            </div>
          </section>
        } @else if (cartService.cart(); as activeCart) {
          <!-- Store Closed Warning Banner -->
          @if (storeClosed()) {
            <div class="nawly-banner-warning" role="alert">
              <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">schedule</span>
              <span>
                {{
                  i18n.pick(
                    'هذا المتجر مغلق حالياً أو متوقف عن استقبال الطلبات. يمكنك تعديل السلة أو الانتظار حتى يفتح المتجر.',
                    'This store is currently closed or paused. You can review your items or wait until it reopens.'
                  )
                }}
              </span>
            </div>
          }

          <!-- Unavailable Items Alert -->
          @if (cartService.hasUnavailableItems()) {
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">error</span>
              <span>
                {{
                  i18n.pick(
                    'يوجد صنف أو أكثر غير متاح حالياً في السلة. يرجى إزالته قبل متابعة إتمام الطلب.',
                    'One or more items in your cart are currently unavailable. Remove them before checkout.'
                  )
                }}
              </span>
            </div>
          }

          <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <!-- Cart Items Panel (8/12, Stitch c_07) -->
            <section class="lg:col-span-8 nawly-card p-5 sm:p-6 space-y-5">
              <!-- Store Header & Clear Cart -->
              <div class="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <div class="flex items-center gap-3 min-w-0">
                  <div class="w-12 h-12 rounded-2xl bg-light-primary-container text-light-primary flex items-center justify-center shrink-0">
                    <span class="material-symbols-outlined text-2xl" aria-hidden="true">storefront</span>
                  </div>
                  <div class="min-w-0">
                    <span class="inline-block text-[11px] font-label font-bold text-light-primary">
                      {{ i18n.pick('متجر محلي في نوى', 'Local Nawa Store') }}
                    </span>
                    <h1 class="text-lg sm:text-xl font-headline font-bold text-slate-900 truncate">
                      @if (storeSlug()) {
                        <a [routerLink]="['/stores', storeSlug()]" class="hover:text-light-primary hover:underline">
                          {{ i18n.pick(activeCart.storeNameAr, activeCart.storeName) }}
                        </a>
                      } @else {
                        {{ i18n.pick(activeCart.storeNameAr, activeCart.storeName) }}
                      }
                    </h1>
                  </div>
                </div>

                @if (!confirmClear()) {
                  <button
                    type="button"
                    (click)="confirmClear.set(true)"
                    [disabled]="cartService.mutating()"
                    class="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-label font-bold text-rose-700 hover:bg-rose-50 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <span class="material-symbols-outlined text-base" aria-hidden="true">delete_sweep</span>
                    <span>{{ i18n.pick('إفراغ السلة', 'Clear cart') }}</span>
                  </button>
                } @else {
                  <div class="flex items-center gap-2 bg-rose-50 border border-rose-200 rounded-xl px-3 py-1.5">
                    <span class="text-xs font-label font-bold text-rose-900">
                      {{ i18n.pick('متأكد؟', 'Clear all?') }}
                    </span>
                    <button
                      type="button"
                      (click)="onConfirmClearCart()"
                      class="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer"
                    >
                      {{ i18n.pick('نعم', 'Yes') }}
                    </button>
                    <button
                      type="button"
                      (click)="confirmClear.set(false)"
                      class="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                    >
                      {{ i18n.dict().cancel }}
                    </button>
                  </div>
                }
              </div>

              <!-- Cart Line Items -->
              <ul class="divide-y divide-slate-100">
                @for (item of activeCart.items; track item.id) {
                  <li class="py-4 first:pt-0 last:pb-0 space-y-3">
                    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div class="flex items-start gap-3.5 min-w-0">
                        @if (itemImage(item); as img) {
                          <img
                            [src]="img"
                            [alt]="i18n.pick(item.productNameAr, item.productName)"
                            class="w-16 h-16 rounded-2xl object-cover border border-slate-200 shrink-0"
                          />
                        } @else {
                          <div class="w-16 h-16 rounded-2xl bg-amber-50 border border-amber-200/70 text-amber-700 flex items-center justify-center shrink-0">
                            <span class="material-symbols-outlined text-2xl" aria-hidden="true">fastfood</span>
                          </div>
                        }

                        <div class="min-w-0 space-y-1">
                          <div class="flex flex-wrap items-center gap-2">
                            <h2 class="font-headline font-bold text-base text-slate-900">
                              {{ i18n.pick(item.productNameAr, item.productName) }}
                            </h2>
                            @if (!item.isAvailable) {
                              <span class="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[11px] font-label font-bold">
                                {{ i18n.pick('غير متاح الآن', 'Unavailable') }}
                              </span>
                            }
                          </div>

                          @if (item.selectedOptions.length > 0) {
                            <div class="flex flex-wrap gap-1.5">
                              @for (opt of item.selectedOptions; track opt.productOptionId) {
                                <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-label">
                                  {{ i18n.pick(opt.groupNameAr, opt.groupName) }}:
                                  {{ i18n.pick(opt.optionNameAr, opt.optionName) }}
                                  @if (opt.priceDelta > 0) {
                                    <span class="nawly-price text-light-primary">(+{{ i18n.formatEgp(opt.priceDelta) }})</span>
                                  }
                                </span>
                              }
                            </div>
                          }

                          @if (item.note) {
                            <p class="text-xs text-slate-500 italic">
                              "{{ item.note }}"
                            </p>
                          }

                          <div class="flex flex-wrap items-center gap-3 pt-1">
                            <span class="text-xs text-slate-500">
                              {{ i18n.pick('سعر الوحدة:', 'Unit:') }}
                              <span class="nawly-price font-semibold text-slate-700">{{ i18n.formatEgp(item.baseUnitPrice) }}</span>
                            </span>

                            @if (item.isAvailable) {
                              <button
                                type="button"
                                (click)="editLineItem(item)"
                                [disabled]="loadingEditItem()"
                                class="text-xs font-label font-bold text-light-primary hover:underline cursor-pointer"
                              >
                                {{ i18n.pick('تعديل الخيارات / الملاحظة', 'Edit options / note') }}
                              </button>
                            }
                          </div>
                        </div>
                      </div>

                      <!-- Quantity Stepper, Line Total & Remove -->
                      <div class="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                        <div class="inline-flex items-center rounded-xl border border-slate-300 bg-slate-50 h-11">
                          <button
                            type="button"
                            class="w-11 h-11 flex items-center justify-center text-slate-700 hover:bg-slate-200/70 rounded-s-xl cursor-pointer disabled:opacity-40"
                            [disabled]="cartService.mutating()"
                            [attr.aria-label]="item.quantity === 1 ? i18n.pick('إزالة الصنف', 'Remove item') : i18n.pick('إنقاص الكمية', 'Decrease')"
                            (click)="stepQuantity(item, -1)"
                          >
                            <span class="material-symbols-outlined text-lg" aria-hidden="true">remove</span>
                          </button>

                          <span class="w-9 text-center font-code font-bold text-sm text-slate-900 ltr-num">
                            {{ item.quantity }}
                          </span>

                          <button
                            type="button"
                            class="w-11 h-11 flex items-center justify-center text-slate-700 hover:bg-slate-200/70 rounded-e-xl cursor-pointer disabled:opacity-40"
                            [disabled]="item.quantity >= 99 || cartService.mutating()"
                            [attr.aria-label]="i18n.pick('زيادة الكمية', 'Increase')"
                            (click)="stepQuantity(item, 1)"
                          >
                            <span class="material-symbols-outlined text-lg" aria-hidden="true">add</span>
                          </button>
                        </div>

                        <div class="text-end min-w-[85px]">
                          <p class="text-base font-headline font-bold text-slate-900 nawly-price">
                            {{ i18n.formatEgp(item.lineTotal) }}
                          </p>
                        </div>

                        <button
                          type="button"
                          [disabled]="cartService.mutating()"
                          [attr.aria-label]="i18n.pick('حذف الصنف', 'Remove item')"
                          (click)="removeLineItem(item)"
                          class="w-11 h-11 rounded-xl border border-slate-200 hover:border-rose-200 hover:bg-rose-50 text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <span class="material-symbols-outlined text-lg" aria-hidden="true">delete</span>
                        </button>
                      </div>
                    </div>
                  </li>
                }
              </ul>

              <!-- Footer Add More & Minimum Order Progress Bar (Brief C-07) -->
              <div class="pt-4 border-t border-slate-100 space-y-4">
                @if (minOrderAmount() > 0) {
                  <div class="space-y-2">
                    <div class="flex items-center justify-between text-xs font-label font-bold">
                      @if (belowMinOrder()) {
                        <span class="text-amber-800">
                          {{ i18n.pick('أضف', 'Add') }}
                          <span class="nawly-price mx-1">{{ i18n.formatEgp(minOrderRemaining()) }}</span>
                          {{ i18n.pick('إضافية للوصول للحد الأدنى', 'more to reach minimum order') }}
                        </span>
                      } @else {
                        <span class="text-emerald-700 flex items-center gap-1">
                          <span class="material-symbols-outlined text-base" aria-hidden="true">check_circle</span>
                          <span>{{ i18n.pick('تم استيفاء الحد الأدنى للطلب', 'Minimum order reached') }}</span>
                        </span>
                      }
                      <span class="text-slate-500 nawly-price">
                        {{ i18n.formatEgp(minOrderAmount()) }}
                      </span>
                    </div>

                    <div class="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        class="h-full rounded-full transition-all duration-300"
                        [class.bg-amber-500]="belowMinOrder()"
                        [class.bg-emerald-600]="!belowMinOrder()"
                        [style.width.%]="minOrderProgressPercent()"
                      ></div>
                    </div>
                  </div>
                }

                @if (storeSlug()) {
                  <a
                    [routerLink]="['/stores', storeSlug()]"
                    class="inline-flex items-center gap-1.5 text-sm font-label font-bold text-light-primary hover:underline min-h-[44px]"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">add_circle</span>
                    <span>{{ i18n.pick('إضافة أصناف أخرى من نفس المتجر', 'Add more items from this store') }}</span>
                  </a>
                }
              </div>
            </section>

            <!-- Summary Sidebar (4/12, Items Subtotal Only per Brief C-07) -->
            <aside class="lg:col-span-4 nawly-card p-6 space-y-5 lg:sticky lg:top-24">
              <div class="flex items-center justify-between gap-2 border-b border-slate-100 pb-4">
                <h2 class="text-lg font-headline font-bold text-slate-900">
                  {{ i18n.pick('ملخص السلة', 'Cart Summary') }}
                </h2>
                <span class="px-2.5 py-0.5 rounded-full bg-light-primary-container text-light-primary text-xs font-label font-bold">
                  <span class="ltr-num">{{ cartService.totalCount() }}</span>
                  {{ i18n.pick('أصناف', 'items') }}
                </span>
              </div>

              <div class="space-y-3 text-sm">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-slate-600">{{ i18n.pick('إجمالي الأصناف', 'Items subtotal') }}</span>
                  <span class="text-xl font-headline font-bold text-light-primary nawly-price">
                    {{ i18n.formatEgp(activeCart.itemsSubtotal) }}
                  </span>
                </div>

                <p class="text-xs text-slate-500 leading-relaxed">
                  {{
                    i18n.pick(
                      'تُحسب رسوم التوصيل والخصومات وإجمالي الدفع بدقة في الخطوة التالية بناءً على عنوانك.',
                      'Exact delivery fees, coupons, and final total are calculated at checkout based on your address.'
                    )
                  }}
                </p>
              </div>

              <!-- Cash on Delivery Note -->
              <div class="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 flex items-start gap-2.5 text-xs text-amber-950">
                <span class="material-symbols-outlined text-lg text-amber-700 shrink-0 mt-0.5" aria-hidden="true">payments</span>
                <span>
                  {{
                    i18n.pick(
                      'الدفع عند الاستلام متاح نقداً للكابتن عند باب المنزل بالجنيه المصري.',
                      'Cash on Delivery in EGP is available directly with your village courier.'
                    )
                  }}
                </span>
              </div>

              @if (!auth.isAuthenticated()) {
                <div class="space-y-2.5">
                  <a
                    routerLink="/signin"
                    [queryParams]="{ returnUrl: '/checkout' }"
                    class="nawly-btn-primary w-full text-center"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">login</span>
                    <span>{{ i18n.pick('سجّل دخولك لمتابعة الطلب', 'Sign in to Checkout') }}</span>
                  </a>
                  <p class="text-center text-xs text-slate-500">
                    {{
                      i18n.pick(
                        'ستُحفظ وتُدمج جميع أصناف سلتك تلقائياً بعد تأكيد رقم الموبايل.',
                        'Your guest cart items merge automatically right after SMS sign-in.'
                      )
                    }}
                  </p>
                </div>
              } @else if (cannotCheckoutReason(); as reason) {
                <div class="space-y-2">
                  <button type="button" disabled class="nawly-btn-primary w-full">
                    {{ i18n.pick('متابعة إتمام الطلب', 'Continue to Checkout') }}
                  </button>
                  <p class="text-xs font-label font-semibold text-rose-700 text-center">
                    {{ reason }}
                  </p>
                </div>
              } @else {
                <a routerLink="/checkout" class="nawly-btn-primary w-full">
                  <span>{{ i18n.pick('متابعة إتمام الطلب', 'Continue to Checkout') }}</span>
                  <span class="material-symbols-outlined text-lg" aria-hidden="true">
                    {{ i18n.isRtl() ? 'arrow_back' : 'arrow_forward' }}
                  </span>
                </a>
              }
            </aside>
          </div>
        }
      </div>

      <!-- C-06 Product Sheet (for editing cart line items) -->
      <nawly-product-sheet
        [product]="editingProduct()"
        [store]="editingStoreSnapshot()"
        [editingItem]="editingCartItem()"
        (closed)="closeEditSheet()"
        (saved)="closeEditSheet()"
      />
    </nawly-app-shell-public>
  `,
})
export class CustomerCartComponent {
  private readonly discovery = inject(DiscoveryService);
  private readonly toast = inject(ToastService);
  protected readonly auth = inject(AuthService);
  protected readonly cartService = inject(CartService);
  protected readonly i18n = inject(I18nService);

  protected readonly confirmClear = signal(false);
  protected readonly loadingEditItem = signal(false);
  protected readonly editingProduct = signal<ProductDto | null>(null);
  protected readonly editingCartItem = signal<CartItemDto | null>(null);

  protected readonly storeSlug = computed(() => this.cartService.storeMeta()?.slug ?? '');
  protected readonly minOrderAmount = computed(() => this.cartService.storeMeta()?.minOrderAmount ?? 0);
  protected readonly storeClosed = computed(() => {
    const meta = this.cartService.storeMeta();
    return Boolean(meta && (!meta.isOpenNow || !meta.isAcceptingOrders));
  });

  protected readonly belowMinOrder = computed(() => {
    const min = this.minOrderAmount();
    return min > 0 && this.cartService.itemsSubtotal() < min;
  });

  protected readonly minOrderRemaining = computed(() =>
    Math.max(0, Math.round((this.minOrderAmount() - this.cartService.itemsSubtotal()) * 100) / 100),
  );

  protected readonly minOrderProgressPercent = computed(() => {
    const min = this.minOrderAmount();
    if (min <= 0) return 100;
    return Math.min(100, Math.round((this.cartService.itemsSubtotal() / min) * 100));
  });

  protected readonly cannotCheckoutReason = computed(() => {
    if (this.cartService.hasUnavailableItems()) {
      return this.i18n.pick('احذف الأصناف غير المتاحة أولاً.', 'Remove unavailable items first.');
    }
    if (this.storeClosed()) {
      return this.i18n.pick('المتجر مغلق حالياً.', 'Store is currently closed.');
    }
    if (this.belowMinOrder()) {
      return this.i18n.pick('السلة أقل من الحد الأدنى للطلب.', 'Cart is below the store minimum order.');
    }
    return null;
  });

  protected readonly editingStoreSnapshot = computed<CartStoreSnapshot | null>(() => {
    const meta = this.cartService.storeMeta();
    const cart = this.cartService.cart();
    if (meta) return meta;
    if (!cart) return null;
    return {
      id: cart.storeId,
      slug: '',
      name: cart.storeName,
      nameAr: cart.storeNameAr,
      minOrderAmount: 0,
      isOpenNow: true,
      isAcceptingOrders: true,
      deliveryMode: 'PlatformCourier',
    };
  });

  protected itemImage(item: CartItemDto): string | null {
    return resolveMediaUrl(item.imageRef);
  }

  protected stepQuantity(item: CartItemDto, delta: number): void {
    this.cartService.updateItemQuantity(item, item.quantity + delta).subscribe({
      error: (err: unknown) => {
        this.toast.error(parseHttpError(err, this.i18n.locale()).message);
      },
    });
  }

  protected removeLineItem(item: CartItemDto): void {
    this.cartService.removeItem(item.id).subscribe({
      next: () => {
        this.toast.info(this.i18n.pick('تمت إزالة الصنف من السلة.', 'Item removed from cart.'));
      },
      error: (err: unknown) => {
        this.toast.error(parseHttpError(err, this.i18n.locale()).message);
      },
    });
  }

  protected onConfirmClearCart(): void {
    this.confirmClear.set(false);
    this.cartService.clearCart().subscribe({
      next: () => {
        this.toast.info(this.i18n.pick('تم إفراغ السلة.', 'Cart cleared.'));
      },
      error: (err: unknown) => {
        this.toast.error(parseHttpError(err, this.i18n.locale()).message);
      },
    });
  }

  protected editLineItem(item: CartItemDto): void {
    const cart = this.cartService.cart();
    if (!cart || this.loadingEditItem()) return;

    this.loadingEditItem.set(true);
    this.discovery.getStoreMenu(cart.storeId).subscribe({
      next: (menu) => {
        this.loadingEditItem.set(false);
        const allProducts = menu.categories.flatMap((c) => c.products);
        const found = allProducts.find((p) => p.id === item.productId);
        if (!found) {
          this.toast.warning(
            this.i18n.pick('لم يعد هذا الصنف متاحاً في المنيو.', 'This product is no longer on the menu.'),
          );
          return;
        }
        this.editingCartItem.set(item);
        this.editingProduct.set(found);
      },
      error: (err: unknown) => {
        this.loadingEditItem.set(false);
        this.toast.error(parseHttpError(err, this.i18n.locale()).message);
      },
    });
  }

  protected closeEditSheet(): void {
    this.editingProduct.set(null);
    this.editingCartItem.set(null);
  }
}
