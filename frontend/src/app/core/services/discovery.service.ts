import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, catchError, map, of, shareReplay, tap, throwError } from 'rxjs';
import {
  AddressDto,
  ApplyStoreDto,
  AreaDto,
  BannerDto,
  DeliveryZoneDto,
  OrderSummaryDto,
  PaginationResponse,
  ProductDto,
  ReviewDto,
  StoreCategoryDto,
  StoreDetailsDto,
  StoreMenuDto,
  StoreSortOption,
  StoreSummaryDto,
} from '../models/api.models';

export function resolveMediaUrl(ref: string | null | undefined): string | null {
  const trimmed = ref?.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }
  return null;
}

const FALLBACK_CATEGORIES: StoreCategoryDto[] = [
  {
    id: '33333333-3333-3333-3333-333333330001',
    name: 'Restaurants & Grills',
    nameAr: 'مطاعم ومشويات',
    iconRef: 'restaurant',
    sortOrder: 1,
    isActive: true,
  },
  {
    id: '33333333-3333-3333-3333-333333330002',
    name: 'Grocery & Supermarket',
    nameAr: 'سوبر ماركت وبقالة',
    iconRef: 'grocery',
    sortOrder: 2,
    isActive: true,
  },
  {
    id: '33333333-3333-3333-3333-333333330003',
    name: 'Pharmacy & Wellness',
    nameAr: 'صيدليات وعناية',
    iconRef: 'pharmacy',
    sortOrder: 3,
    isActive: true,
  },
  {
    id: '33333333-3333-3333-3333-333333330004',
    name: 'Bakery & Sweets',
    nameAr: 'مخابز وحلويات',
    iconRef: 'bakery',
    sortOrder: 4,
    isActive: true,
  },
  {
    id: '33333333-3333-3333-3333-333333330005',
    name: 'Fresh Produce & Butcher',
    nameAr: 'خضار وفاكهة وجزارة',
    iconRef: 'produce',
    sortOrder: 5,
    isActive: true,
  },
];

const FALLBACK_ZONES: DeliveryZoneDto[] = [
  {
    id: '11111111-1111-1111-1111-111111110001',
    name: 'Nawa Village Center',
    nameAr: 'نوى - قلب القرية',
    baseFee: 10,
    perKmFee: 2,
    minOrderAmount: 30,
    freeDeliveryThreshold: 250,
    estimatedTravelMinutes: 15,
    isActive: true,
  },
  {
    id: '11111111-1111-1111-1111-111111110002',
    name: 'Nawa Outskirts & Hamlets',
    nameAr: 'نوى - الأطراف والعزب',
    baseFee: 15,
    perKmFee: 3,
    minOrderAmount: 50,
    freeDeliveryThreshold: 350,
    estimatedTravelMinutes: 25,
    isActive: true,
  },
];

const FALLBACK_AREAS: AreaDto[] = [
  {
    id: '22222222-2222-2222-2222-222222220001',
    zoneId: '11111111-1111-1111-1111-111111110001',
    zoneName: 'Nawa Village Center',
    zoneNameAr: 'نوى - قلب القرية',
    name: 'El-Balad Center / Grand Mosque',
    nameAr: 'وسط البلد / المسجد الكبير',
    sortOrder: 1,
    isActive: true,
  },
  {
    id: '22222222-2222-2222-2222-222222220002',
    zoneId: '11111111-1111-1111-1111-111111110001',
    zoneName: 'Nawa Village Center',
    zoneNameAr: 'نوى - قلب القرية',
    name: 'Station Street',
    nameAr: 'شارع المحطة',
    sortOrder: 2,
    isActive: true,
  },
  {
    id: '22222222-2222-2222-2222-222222220006',
    zoneId: '11111111-1111-1111-1111-111111110002',
    zoneName: 'Nawa Outskirts & Hamlets',
    zoneNameAr: 'نوى - الأطراف والعزب',
    name: 'Shibin El-Qanater Road',
    nameAr: 'طريق شبين القناطر',
    sortOrder: 6,
    isActive: true,
  },
];

@Injectable({ providedIn: 'root' })
export class DiscoveryService {
  private readonly http = inject(HttpClient);
  private readonly storeByIdCache = new Map<string, Observable<StoreDetailsDto>>();
  readonly usingOfflineReference = signal(false);

  getBanners(): Observable<BannerDto[]> {
    return this.http.get<BannerDto[]>('/api/v1/discovery/banners').pipe(
      catchError((err: unknown) => {
        if (err instanceof HttpErrorResponse && err.status === 0) {
          return of([]);
        }
        return throwError(() => err);
      }),
    );
  }

  getCategories(): Observable<StoreCategoryDto[]> {
    return this.http.get<StoreCategoryDto[]>('/api/v1/discovery/categories').pipe(
      tap(() => this.usingOfflineReference.set(false)),
      catchError((err: unknown) => {
        if (err instanceof HttpErrorResponse && err.status === 0) {
          this.usingOfflineReference.set(true);
          return of(FALLBACK_CATEGORIES);
        }
        return throwError(() => err);
      }),
    );
  }

  getZones(): Observable<DeliveryZoneDto[]> {
    return this.http.get<DeliveryZoneDto[]>('/api/v1/discovery/zones').pipe(
      tap(() => this.usingOfflineReference.set(false)),
      catchError((err: unknown) => {
        if (err instanceof HttpErrorResponse && err.status === 0) {
          this.usingOfflineReference.set(true);
          return of(FALLBACK_ZONES);
        }
        return throwError(() => err);
      }),
    );
  }

  getAreas(): Observable<AreaDto[]> {
    return this.http.get<AreaDto[]>('/api/v1/discovery/areas').pipe(
      tap(() => this.usingOfflineReference.set(false)),
      catchError((err: unknown) => {
        if (err instanceof HttpErrorResponse && err.status === 0) {
          this.usingOfflineReference.set(true);
          return of(FALLBACK_AREAS);
        }
        return throwError(() => err);
      }),
    );
  }

  searchStores(filters?: {
    categoryId?: string | null;
    areaId?: string | null;
    search?: string | null;
    openNow?: boolean | null;
    sort?: StoreSortOption | null;
    pageIndex?: number;
    pageSize?: number;
  }): Observable<PaginationResponse<StoreSummaryDto>> {
    const pageIndex = filters?.pageIndex ?? 1;
    const pageSize = filters?.pageSize ?? 20;
    let params = new HttpParams()
      .set('pageIndex', String(pageIndex))
      .set('pageSize', String(pageSize));

    if (filters?.categoryId) {
      params = params.set('categoryId', filters.categoryId);
    }
    if (filters?.areaId) {
      params = params.set('areaId', filters.areaId);
    }
    if (filters?.search?.trim()) {
      params = params.set('search', filters.search.trim());
    }
    if (filters?.openNow === true) {
      params = params.set('openNow', 'true');
    }
    if (filters?.sort) {
      params = params.set('sort', filters.sort);
    }

    return this.http
      .get<PaginationResponse<StoreSummaryDto> | StoreSummaryDto[]>('/api/v1/discovery/stores', {
        params,
      })
      .pipe(
        tap(() => this.usingOfflineReference.set(false)),
        map((res) => {
          if (Array.isArray(res)) {
            return {
              pageIndex,
              pageSize,
              totalCount: res.length,
              data: res,
            };
          }
          return res;
        }),
        catchError((err: unknown) => {
          if (err instanceof HttpErrorResponse && err.status === 0) {
            this.usingOfflineReference.set(true);
            return of({ pageIndex, pageSize, totalCount: 0, data: [] });
          }
          return throwError(() => err);
        }),
      );
  }

  getStores(filters?: {
    categoryId?: string | null;
    areaId?: string | null;
    search?: string | null;
    openNow?: boolean | null;
    sort?: StoreSortOption | null;
    pageIndex?: number;
    pageSize?: number;
  }): Observable<StoreSummaryDto[]> {
    return this.searchStores(filters).pipe(map((res) => res.data));
  }

  getStoreBySlug(slug: string): Observable<StoreDetailsDto> {
    return this.http.get<StoreDetailsDto>(
      `/api/v1/discovery/stores/${encodeURIComponent(slug)}`,
    );
  }

  getStoreById(storeId: string): Observable<StoreDetailsDto> {
    const cached = this.storeByIdCache.get(storeId);
    if (cached) {
      return cached;
    }
    const req$ = this.http
      .get<StoreDetailsDto>(`/api/v1/discovery/stores/by-id/${encodeURIComponent(storeId)}`)
      .pipe(
        shareReplay({ bufferSize: 1, refCount: false }),
        catchError((err: unknown) => {
          this.storeByIdCache.delete(storeId);
          return throwError(() => err);
        }),
      );
    this.storeByIdCache.set(storeId, req$);
    return req$;
  }

  getStoreMenu(storeId: string): Observable<StoreMenuDto> {
    return this.http.get<StoreMenuDto>(
      `/api/v1/discovery/stores/${encodeURIComponent(storeId)}/menu`,
    );
  }

  getStoreReviews(
    storeId: string,
    params?: { rating?: number | null; pageIndex?: number; pageSize?: number },
  ): Observable<PaginationResponse<ReviewDto>> {
    let httpParams = new HttpParams()
      .set('pageIndex', String(params?.pageIndex ?? 1))
      .set('pageSize', String(params?.pageSize ?? 10));

    if (params?.rating && params.rating >= 1 && params.rating <= 5) {
      httpParams = httpParams.set('rating', String(params.rating));
    }

    return this.http.get<PaginationResponse<ReviewDto>>(
      `/api/v1/discovery/stores/${encodeURIComponent(storeId)}/reviews`,
      { params: httpParams },
    );
  }

  searchProducts(query: {
    search?: string;
    storeId?: string;
    availableOnly?: boolean;
    pageIndex?: number;
    pageSize?: number;
  }): Observable<PaginationResponse<ProductDto>> {
    let params = new HttpParams()
      .set('pageIndex', String(query.pageIndex ?? 1))
      .set('pageSize', String(query.pageSize ?? 24));

    if (query.search?.trim()) {
      params = params.set('search', query.search.trim());
    }
    if (query.storeId) {
      params = params.set('storeId', query.storeId);
    }
    if (query.availableOnly !== undefined) {
      params = params.set('availableOnly', String(query.availableOnly));
    }

    return this.http.get<PaginationResponse<ProductDto>>('/api/v1/discovery/products', { params });
  }

  getRecentOrders(pageSize = 3): Observable<PaginationResponse<OrderSummaryDto>> {
    const params = new HttpParams().set('pageIndex', '1').set('pageSize', String(pageSize));
    return this.http.get<PaginationResponse<OrderSummaryDto>>('/api/v1/orders', { params });
  }

  getMyAddresses(): Observable<AddressDto[]> {
    return this.http.get<AddressDto[]>('/api/v1/addresses');
  }

  applyStore(dto: ApplyStoreDto): Observable<StoreDetailsDto> {
    return this.http.post<StoreDetailsDto>('/api/v1/discovery/stores/apply', dto);
  }

  getStorePortalSettings(storeId?: string | null): Observable<StoreDetailsDto> {
    let params = new HttpParams();
    if (storeId) {
      params = params.set('storeId', storeId);
    }
    return this.http.get<StoreDetailsDto>('/api/v1/store-portal/settings', { params });
  }
}
