import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import {
  Observable,
  catchError,
  concatMap,
  finalize,
  from,
  last,
  map,
  of,
  switchMap,
  tap,
  throwError,
} from 'rxjs';
import {
  CartDto,
  CartItemDto,
  CartItemOptionDto,
  DeliveryMode,
  ProductDto,
  ProductOptionDto,
  ProductOptionGroupDto,
  UpsertCartItemDto,
} from '../models/api.models';
import { AuthService } from './auth.service';
import { DiscoveryService } from './discovery.service';
import { StoreRealtimeService } from './store-realtime.service';

const GUEST_CART_STORAGE_KEY = 'nawly.guest.cart.v1';

export interface CartStoreSnapshot {
  id: string;
  slug: string;
  name: string;
  nameAr: string;
  minOrderAmount: number;
  isOpenNow: boolean;
  isAcceptingOrders: boolean;
  deliveryMode: DeliveryMode;
}

export class DifferentStoreCartError extends Error {
  constructor(
    public readonly currentStoreName: string,
    public readonly currentStoreNameAr: string,
  ) {
    super('Cart contains items from another store.');
    this.name = 'DifferentStoreCartError';
  }
}

interface StoredGuestCart {
  cart: CartDto;
  storeMeta: CartStoreSnapshot | null;
}

@Injectable({ providedIn: 'root' })
export class CartService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly discovery = inject(DiscoveryService);
  private readonly storeRealtime = inject(StoreRealtimeService);

  private readonly cartSignal = signal<CartDto | null>(null);
  private readonly storeMetaSignal = signal<CartStoreSnapshot | null>(null);
  private readonly loadingSignal = signal(false);
  private readonly mutatingSignal = signal(false);

  readonly cart = this.cartSignal.asReadonly();
  readonly storeMeta = this.storeMetaSignal.asReadonly();
  readonly loading = this.loadingSignal.asReadonly();
  readonly mutating = this.mutatingSignal.asReadonly();

  readonly totalCount = computed(() =>
    (this.cartSignal()?.items ?? []).reduce((sum, item) => sum + item.quantity, 0),
  );
  readonly itemsSubtotal = computed(() => this.cartSignal()?.itemsSubtotal ?? 0);
  readonly hasUnavailableItems = computed(() =>
    (this.cartSignal()?.items ?? []).some((item) => !item.isAvailable),
  );
  readonly isEmpty = computed(() => (this.cartSignal()?.items.length ?? 0) === 0);

  constructor() {
    effect(() => {
      const authed = this.auth.isAuthenticated();
      if (authed) {
        this.loadServerCart().subscribe({ error: () => {} });
      } else {
        this.loadGuestCartFromStorage();
      }
    });

    effect(() => {
      const activeCart = this.cartSignal();
      const meta = this.storeMetaSignal();
      if (activeCart && activeCart.items.length > 0 && meta?.id !== activeCart.storeId) {
        this.refreshStoreMeta(activeCart.storeId);
      }
    });

    this.storeRealtime.storeAvailability$.subscribe((evt) => {
      const activeStoreId = this.storeMetaSignal()?.id ?? this.cartSignal()?.storeId;
      if (activeStoreId !== evt.storeId) return;

      this.storeMetaSignal.update((meta) => {
        const next: CartStoreSnapshot = {
          id: evt.storeId,
          slug: evt.slug || meta?.slug || '',
          name: evt.summary?.name ?? meta?.name ?? '',
          nameAr: evt.summary?.nameAr ?? meta?.nameAr ?? '',
          minOrderAmount: evt.minOrderAmount,
          isOpenNow: evt.isOpenNow,
          isAcceptingOrders: evt.isAcceptingOrders,
          deliveryMode: evt.deliveryMode,
        };
        return next;
      });
    });

    this.storeRealtime.productAvailability$.subscribe((evt) => {
      const activeCart = this.cartSignal();
      if (!activeCart || activeCart.storeId !== evt.storeId) return;
      if (!activeCart.items.some((item) => item.productId === evt.productId)) return;

      this.cartSignal.update((curr) =>
        curr
          ? {
              ...curr,
              items: curr.items.map((item) =>
                item.productId === evt.productId ? { ...item, isAvailable: evt.isAvailable } : item,
              ),
            }
          : curr,
      );
    });
  }

  refreshCart(): Observable<CartDto | null> {
    if (this.auth.isAuthenticated()) {
      return this.loadServerCart();
    }
    this.loadGuestCartFromStorage();
    return of(this.cartSignal());
  }

  addItem(params: {
    product: ProductDto;
    store: CartStoreSnapshot;
    quantity: number;
    selectedOptions: Array<{ group: ProductOptionGroupDto; option: ProductOptionDto }>;
    note: string | null;
    replaceCartIfDifferentStore?: boolean;
  }): Observable<CartDto> {
    const cleanNote = params.note?.trim() ? params.note.trim() : null;
    const optionIds = params.selectedOptions.map((s) => s.option.id);
    const replace = Boolean(params.replaceCartIfDifferentStore);

    if (!this.auth.isAuthenticated()) {
      return this.addGuestItem(params.product, params.store, params.quantity, params.selectedOptions, cleanNote, replace);
    }

    this.mutatingSignal.set(true);
    const payload: UpsertCartItemDto = {
      productId: params.product.id,
      quantity: params.quantity,
      note: cleanNote,
      selectedOptionIds: optionIds,
      replaceCartIfDifferentStore: replace,
    };

    return this.http.post<CartDto>('/api/v1/cart/items', payload).pipe(
      tap((updatedCart) => {
        this.cartSignal.set(updatedCart);
        this.storeMetaSignal.set(params.store);
      }),
      catchError((err: unknown) => {
        if (err instanceof HttpErrorResponse && err.status === 409) {
          const existing = this.cartSignal();
          return throwError(
            () =>
              new DifferentStoreCartError(
                existing?.storeName ?? '',
                existing?.storeNameAr ?? '',
              ),
          );
        }
        return throwError(() => err);
      }),
      finalize(() => this.mutatingSignal.set(false)),
    );
  }

  updateItemQuantity(item: CartItemDto, newQuantity: number): Observable<CartDto | null> {
    const clamped = Math.min(99, Math.floor(newQuantity));
    if (clamped <= 0) {
      return this.removeItem(item.id);
    }
    if (clamped === item.quantity) {
      return of(this.cartSignal());
    }

    if (!this.auth.isAuthenticated()) {
      return this.updateGuestItemQuantity(item.id, clamped);
    }

    this.mutatingSignal.set(true);
    const optionIds = item.selectedOptions.map((o) => o.productOptionId);
    const cleanNote = item.note?.trim() ? item.note.trim() : null;

    if (clamped > item.quantity) {
      const delta = clamped - item.quantity;
      return this.http
        .post<CartDto>('/api/v1/cart/items', {
          productId: item.productId,
          quantity: delta,
          note: cleanNote,
          selectedOptionIds: optionIds,
          replaceCartIfDifferentStore: false,
        } satisfies UpsertCartItemDto)
        .pipe(
          tap((updated) => this.cartSignal.set(updated)),
          finalize(() => this.mutatingSignal.set(false)),
        );
    }

    // Backend POST /cart/items is additive on matching lines and rejects quantity < 1,
    // so decreasing quantity removes the line and re-adds the target quantity cleanly.
    return this.http
      .delete<CartDto>(`/api/v1/cart/items/${encodeURIComponent(item.id)}`)
      .pipe(
        switchMap(() =>
          this.http.post<CartDto>('/api/v1/cart/items', {
            productId: item.productId,
            quantity: clamped,
            note: cleanNote,
            selectedOptionIds: optionIds,
            replaceCartIfDifferentStore: false,
          } satisfies UpsertCartItemDto),
        ),
        tap((updated) => this.cartSignal.set(updated)),
        finalize(() => this.mutatingSignal.set(false)),
      );
  }

  replaceCartItem(params: {
    oldItemId: string;
    product: ProductDto;
    store: CartStoreSnapshot;
    quantity: number;
    selectedOptions: Array<{ group: ProductOptionGroupDto; option: ProductOptionDto }>;
    note: string | null;
  }): Observable<CartDto> {
    const cleanNote = params.note?.trim() ? params.note.trim() : null;
    const optionIds = params.selectedOptions.map((s) => s.option.id);

    if (!this.auth.isAuthenticated()) {
      return this.replaceGuestItem(
        params.oldItemId,
        params.product,
        params.store,
        params.quantity,
        params.selectedOptions,
        cleanNote,
      );
    }

    this.mutatingSignal.set(true);
    return this.http
      .delete<CartDto>(`/api/v1/cart/items/${encodeURIComponent(params.oldItemId)}`)
      .pipe(
        switchMap(() =>
          this.http.post<CartDto>('/api/v1/cart/items', {
            productId: params.product.id,
            quantity: params.quantity,
            note: cleanNote,
            selectedOptionIds: optionIds,
            replaceCartIfDifferentStore: false,
          } satisfies UpsertCartItemDto),
        ),
        tap((updated) => {
          this.cartSignal.set(updated);
          this.storeMetaSignal.set(params.store);
        }),
        finalize(() => this.mutatingSignal.set(false)),
      );
  }

  removeItem(cartItemId: string): Observable<CartDto | null> {
    if (!this.auth.isAuthenticated()) {
      return this.removeGuestItem(cartItemId);
    }

    this.mutatingSignal.set(true);
    return this.http
      .delete<CartDto>(`/api/v1/cart/items/${encodeURIComponent(cartItemId)}`)
      .pipe(
        tap((updated) => {
          if (!updated || updated.items.length === 0) {
            this.cartSignal.set(null);
            this.storeMetaSignal.set(null);
          } else {
            this.cartSignal.set(updated);
          }
        }),
        finalize(() => this.mutatingSignal.set(false)),
      );
  }

  clearCart(): Observable<void> {
    if (!this.auth.isAuthenticated()) {
      this.clearGuestCartStorage();
      this.cartSignal.set(null);
      this.storeMetaSignal.set(null);
      return of(void 0);
    }

    this.mutatingSignal.set(true);
    return this.http.delete<void>('/api/v1/cart').pipe(
      tap(() => {
        this.cartSignal.set(null);
        this.storeMetaSignal.set(null);
      }),
      finalize(() => this.mutatingSignal.set(false)),
    );
  }

  mergeGuestCartIfNeeded(): Observable<CartDto | null> {
    if (!this.auth.isAuthenticated()) {
      return of(null);
    }

    const stored = this.readGuestCartFromStorage();
    if (!stored?.cart?.items?.length) {
      return this.loadServerCart();
    }

    const items = stored.cart.items;
    this.mutatingSignal.set(true);
    return from(items.map((item, idx) => ({ item, replace: idx === 0 }))).pipe(
      concatMap(({ item, replace }) =>
        this.http.post<CartDto>('/api/v1/cart/items', {
          productId: item.productId,
          quantity: item.quantity,
          note: item.note?.trim() || null,
          selectedOptionIds: item.selectedOptions.map((o) => o.productOptionId),
          replaceCartIfDifferentStore: replace,
        } satisfies UpsertCartItemDto),
      ),
      last(),
      tap((mergedCart) => {
        this.clearGuestCartStorage();
        this.cartSignal.set(mergedCart);
        if (stored.storeMeta) {
          this.storeMetaSignal.set(stored.storeMeta);
        }
      }),
      catchError(() => {
        this.clearGuestCartStorage();
        return this.loadServerCart();
      }),
      finalize(() => this.mutatingSignal.set(false)),
    );
  }

  private loadServerCart(): Observable<CartDto | null> {
    this.loadingSignal.set(true);
    return this.http.get<CartDto | null>('/api/v1/cart').pipe(
      tap((cart) => {
        if (!cart || cart.items.length === 0) {
          this.cartSignal.set(null);
        } else {
          this.cartSignal.set(cart);
        }
      }),
      catchError(() => {
        this.cartSignal.set(null);
        return of(null);
      }),
      finalize(() => this.loadingSignal.set(false)),
    );
  }

  private refreshStoreMeta(storeId: string): void {
    this.discovery.getStoreById(storeId).subscribe({
      next: (details) => {
        this.storeMetaSignal.set({
          id: details.id,
          slug: details.slug,
          name: details.name,
          nameAr: details.nameAr,
          minOrderAmount: details.minOrderAmount,
          isOpenNow: details.isOpenNow,
          isAcceptingOrders: details.isAcceptingOrders,
          deliveryMode: details.deliveryMode,
        });
      },
      error: () => {},
    });
  }

  private addGuestItem(
    product: ProductDto,
    store: CartStoreSnapshot,
    quantity: number,
    selectedOptions: Array<{ group: ProductOptionGroupDto; option: ProductOptionDto }>,
    note: string | null,
    replaceCartIfDifferentStore: boolean,
  ): Observable<CartDto> {
    const existing = this.cartSignal();

    if (
      existing &&
      existing.items.length > 0 &&
      existing.storeId !== store.id &&
      !replaceCartIfDifferentStore
    ) {
      return throwError(
        () => new DifferentStoreCartError(existing.storeName, existing.storeNameAr),
      );
    }

    const baseCart: CartDto =
      !existing || existing.storeId !== store.id
        ? {
            id: 'guest-cart',
            storeId: store.id,
            storeName: store.name,
            storeNameAr: store.nameAr,
            itemsSubtotal: 0,
            items: [],
          }
        : { ...existing, items: [...existing.items] };

    const sortedOptionIds = selectedOptions
      .map((s) => s.option.id)
      .slice()
      .sort()
      .join(',');

    const matchingIdx = baseCart.items.findIndex((i) => {
      const existingOpts = i.selectedOptions
        .map((o) => o.productOptionId)
        .slice()
        .sort()
        .join(',');
      return (
        i.productId === product.id &&
        (i.note ?? null) === (note ?? null) &&
        existingOpts === sortedOptionIds
      );
    });

    const mappedOptions: CartItemOptionDto[] = selectedOptions.map(({ group, option }) => ({
      productOptionId: option.id,
      groupName: group.name,
      groupNameAr: group.nameAr,
      optionName: option.name,
      optionNameAr: option.nameAr,
      priceDelta: option.priceDelta,
    }));

    if (matchingIdx >= 0) {
      const current = baseCart.items[matchingIdx];
      const nextQty = Math.min(99, current.quantity + quantity);
      const unitWithOpts = this.computeUnitWithOptions(current.baseUnitPrice, current.selectedOptions);
      baseCart.items[matchingIdx] = {
        ...current,
        quantity: nextQty,
        lineTotal: this.roundMoney(unitWithOpts * nextQty),
      };
    } else {
      const unitWithOpts = this.computeUnitWithOptions(product.price, mappedOptions);
      const nextQty = Math.min(99, Math.max(1, quantity));
      const newItem: CartItemDto = {
        id: this.generateLocalId(),
        productId: product.id,
        productName: product.name,
        productNameAr: product.nameAr,
        imageRef: product.imageRef,
        baseUnitPrice: product.price,
        quantity: nextQty,
        lineTotal: this.roundMoney(unitWithOpts * nextQty),
        note,
        isAvailable: product.isAvailable,
        selectedOptions: mappedOptions,
      };
      baseCart.items.push(newItem);
    }

    const finalCart = this.recomputeGuestTotals(baseCart);
    this.saveGuestCart(finalCart, store);
    return of(finalCart);
  }

  private updateGuestItemQuantity(cartItemId: string, newQuantity: number): Observable<CartDto | null> {
    const existing = this.cartSignal();
    if (!existing) return of(null);

    const nextItems = existing.items.map((item) => {
      if (item.id !== cartItemId) return item;
      const unitWithOpts = this.computeUnitWithOptions(item.baseUnitPrice, item.selectedOptions);
      return {
        ...item,
        quantity: newQuantity,
        lineTotal: this.roundMoney(unitWithOpts * newQuantity),
      };
    });

    const updated = this.recomputeGuestTotals({ ...existing, items: nextItems });
    this.saveGuestCart(updated, this.storeMetaSignal());
    return of(updated);
  }

  private replaceGuestItem(
    oldItemId: string,
    product: ProductDto,
    store: CartStoreSnapshot,
    quantity: number,
    selectedOptions: Array<{ group: ProductOptionGroupDto; option: ProductOptionDto }>,
    note: string | null,
  ): Observable<CartDto> {
    return this.removeGuestItem(oldItemId).pipe(
      switchMap(() =>
        this.addGuestItem(product, store, quantity, selectedOptions, note, false),
      ),
    );
  }

  private removeGuestItem(cartItemId: string): Observable<CartDto | null> {
    const existing = this.cartSignal();
    if (!existing) return of(null);

    const remaining = existing.items.filter((i) => i.id !== cartItemId);
    if (remaining.length === 0) {
      this.clearGuestCartStorage();
      this.cartSignal.set(null);
      this.storeMetaSignal.set(null);
      return of(null);
    }

    const updated = this.recomputeGuestTotals({ ...existing, items: remaining });
    this.saveGuestCart(updated, this.storeMetaSignal());
    return of(updated);
  }

  private computeUnitWithOptions(basePrice: number, options: CartItemOptionDto[]): number {
    return basePrice + options.reduce((s, o) => s + o.priceDelta, 0);
  }

  private recomputeGuestTotals(cart: CartDto): CartDto {
    const subtotal = this.roundMoney(
      cart.items.reduce((sum, item) => sum + item.lineTotal, 0),
    );
    return { ...cart, itemsSubtotal: subtotal };
  }

  private roundMoney(val: number): number {
    return Math.round(val * 100) / 100;
  }

  private saveGuestCart(cart: CartDto, storeMeta: CartStoreSnapshot | null): void {
    this.cartSignal.set(cart);
    this.storeMetaSignal.set(storeMeta);
    try {
      const payload: StoredGuestCart = { cart, storeMeta };
      globalThis.localStorage?.setItem(GUEST_CART_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }

  private loadGuestCartFromStorage(): void {
    const stored = this.readGuestCartFromStorage();
    if (!stored?.cart?.items?.length) {
      this.cartSignal.set(null);
      this.storeMetaSignal.set(null);
      return;
    }
    this.cartSignal.set(stored.cart);
    this.storeMetaSignal.set(stored.storeMeta ?? null);
  }

  private readGuestCartFromStorage(): StoredGuestCart | null {
    try {
      const raw = globalThis.localStorage?.getItem(GUEST_CART_STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as StoredGuestCart;
    } catch {
      return null;
    }
  }

  private clearGuestCartStorage(): void {
    try {
      globalThis.localStorage?.removeItem(GUEST_CART_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  private generateLocalId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `guest-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
}
