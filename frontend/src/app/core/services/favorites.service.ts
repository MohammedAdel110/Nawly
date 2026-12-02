import { HttpClient } from '@angular/common/http';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, catchError, finalize, of, tap } from 'rxjs';
import { I18nService } from '../i18n/i18n.service';
import { StoreSummaryDto } from '../models/api.models';
import { parseHttpError } from '../utils/problem-details.util';
import { AuthService } from './auth.service';
import { StoreRealtimeService } from './store-realtime.service';
import { ToastService } from './toast.service';

@Injectable({ providedIn: 'root' })
export class FavoritesService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18nService);
  private readonly toast = inject(ToastService);
  private readonly storeRealtime = inject(StoreRealtimeService);

  private readonly favoritesSignal = signal<StoreSummaryDto[]>([]);
  private readonly loadingSignal = signal(false);
  private readonly togglingIdsSignal = signal<Set<string>>(new Set());

  readonly favorites = this.favoritesSignal.asReadonly();
  readonly loading = this.loadingSignal.asReadonly();
  readonly togglingIds = this.togglingIdsSignal.asReadonly();
  readonly favoriteIds = computed(() => new Set(this.favoritesSignal().map((s) => s.id)));

  constructor() {
    effect(() => {
      if (this.auth.isAuthenticated()) {
        this.loadFavorites().subscribe({ error: () => {} });
      } else {
        this.favoritesSignal.set([]);
      }
    });

    this.storeRealtime.storeAvailability$.subscribe((evt) => {
      this.favoritesSignal.update((list) => {
        if (!list.some((s) => s.id === evt.storeId)) return list;
        return list.map((s) =>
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
        );
      });
    });
  }

  isFavorite(storeId: string): boolean {
    return this.favoriteIds().has(storeId);
  }

  isToggling(storeId: string): boolean {
    return this.togglingIdsSignal().has(storeId);
  }

  loadFavorites(): Observable<StoreSummaryDto[]> {
    if (!this.auth.isAuthenticated()) {
      this.favoritesSignal.set([]);
      return of([]);
    }

    this.loadingSignal.set(true);
    return this.http.get<StoreSummaryDto[]>('/api/v1/discovery/favorites').pipe(
      tap((list) => this.favoritesSignal.set(list ?? [])),
      catchError(() => of([])),
      finalize(() => this.loadingSignal.set(false)),
    );
  }

  toggleFavorite(store: Partial<StoreSummaryDto> & { id: string }): void {
    if (!this.auth.isAuthenticated()) {
      this.toast.info(
        this.i18n.pick(
          'سجّل الدخول أولاً لحفظ المتاجر في المفضلة.',
          'Sign in first to save stores to your favorites.',
        ),
      );
      void this.router.navigate(['/signin'], {
        queryParams: { returnUrl: this.router.url || '/' },
      });
      return;
    }

    if (this.isToggling(store.id)) {
      return;
    }

    const currentlyFav = this.isFavorite(store.id);
    const previous = this.favoritesSignal();

    this.togglingIdsSignal.update((set) => {
      const next = new Set(set);
      next.add(store.id);
      return next;
    });

    // Optimistic state update
    if (currentlyFav) {
      this.favoritesSignal.update((list) => list.filter((s) => s.id !== store.id));
    } else if (store.name && store.slug) {
      this.favoritesSignal.update((list) => [
        {
          id: store.id,
          slug: store.slug!,
          name: store.name!,
          nameAr: store.nameAr ?? store.name!,
          categoryName: store.categoryName ?? '',
          categoryNameAr: store.categoryNameAr ?? store.categoryName ?? '',
          logoRef: store.logoRef ?? null,
          deliveryFee: store.deliveryFee ?? 0,
          minOrderAmount: store.minOrderAmount ?? 0,
          estimatedMinutes: store.estimatedMinutes ?? 25,
          ratingAvg: store.ratingAvg ?? 0,
          ratingCount: store.ratingCount ?? store.reviewCount ?? 0,
          isOpenNow: store.isOpenNow ?? true,
          deliveryMode: store.deliveryMode ?? 'PlatformCourier',
        },
        ...list,
      ]);
    }

    const request$: Observable<unknown> = currentlyFav
      ? this.http.delete(`/api/v1/discovery/favorites/${encodeURIComponent(store.id)}`)
      : this.http.post(`/api/v1/discovery/favorites/${encodeURIComponent(store.id)}`, {});

    request$
      .pipe(
        finalize(() => {
          this.togglingIdsSignal.update((set) => {
            const next = new Set(set);
            next.delete(store.id);
            return next;
          });
        }),
      )
      .subscribe({
        next: () => {
          if (!currentlyFav && !(store.name && store.slug)) {
            this.loadFavorites().subscribe({ error: () => {} });
          }
          this.toast.success(
            currentlyFav
              ? this.i18n.pick('تمت الإزالة من المفضلة.', 'Removed from favorites.')
              : this.i18n.pick('تمت الإضافة إلى المفضلة.', 'Added to favorites.'),
          );
        },
        error: (err: unknown) => {
          this.favoritesSignal.set(previous);
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }
}
