import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import {
  AddStoreStaffDto,
  LedgerEntryDto,
  MenuCategoryDto,
  OrderDetailsDto,
  OrderStatus,
  OrderSummaryDto,
  PaginationResponse,
  PauseStoreDto,
  ProductDto,
  ProductOptionGroupDto,
  RejectOrderDto,
  ReplyReviewDto,
  ReviewDto,
  SettlementDto,
  SettlementStatus,
  StoreDashboardDto,
  StoreDetailsDto,
  StoreMenuDto,
  StoreOpeningHourDto,
  StoreStaffDto,
  ToggleProductAvailabilityDto,
  UpdateStoreSettingsDto,
  UploadedFileDto,
  UpsertMenuCategoryDto,
  UpsertProductDto,
  UpsertProductOptionGroupDto,
} from '../models/api.models';

@Injectable({ providedIn: 'root' })
export class StorePortalService {
  private readonly http = inject(HttpClient);

  getDashboard(storeId?: string | null): Observable<StoreDashboardDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.get<StoreDashboardDto>('/api/v1/store-portal/dashboard', { params });
  }

  getSettings(storeId?: string | null): Observable<StoreDetailsDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.get<StoreDetailsDto>('/api/v1/store-portal/settings', { params });
  }

  updateSettings(dto: UpdateStoreSettingsDto, storeId?: string | null): Observable<StoreDetailsDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.put<StoreDetailsDto>('/api/v1/store-portal/settings', dto, { params });
  }

  getOpeningHours(storeId?: string | null): Observable<StoreOpeningHourDto[]> {
    const params = this.buildStoreParams(storeId);
    return this.http.get<StoreOpeningHourDto[]>('/api/v1/store-portal/opening-hours', { params });
  }

  updateOpeningHours(hours: StoreOpeningHourDto[], storeId?: string | null): Observable<void> {
    const params = this.buildStoreParams(storeId);
    return this.http
      .put('/api/v1/store-portal/opening-hours', hours, { params })
      .pipe(map(() => void 0));
  }

  pauseStore(dto: PauseStoreDto, storeId?: string | null): Observable<void> {
    const params = this.buildStoreParams(storeId);
    return this.http.post('/api/v1/store-portal/pause', dto, { params }).pipe(map(() => void 0));
  }

  resumeStore(storeId?: string | null): Observable<void> {
    const params = this.buildStoreParams(storeId);
    return this.http.post('/api/v1/store-portal/resume', {}, { params }).pipe(map(() => void 0));
  }

  getOrders(
    pageIndex = 1,
    pageSize = 10,
    storeId?: string | null,
    status?: OrderStatus | null,
    search?: string | null,
  ): Observable<PaginationResponse<OrderSummaryDto>> {
    let params = this.buildStoreParams(storeId)
      .set('pageIndex', String(pageIndex))
      .set('pageSize', String(pageSize));
    if (status) params = params.set('status', status);
    if (search?.trim()) params = params.set('search', search.trim());
    return this.http.get<PaginationResponse<OrderSummaryDto>>('/api/v1/store-portal/orders', { params });
  }

  getOrderDetails(orderId: string, storeId?: string | null): Observable<OrderDetailsDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.get<OrderDetailsDto>(
      `/api/v1/store-portal/orders/${encodeURIComponent(orderId)}`,
      { params },
    );
  }

  acceptOrder(orderId: string, prepMinutes: number, storeId?: string | null): Observable<OrderDetailsDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.post<OrderDetailsDto>(
      `/api/v1/store-portal/orders/${encodeURIComponent(orderId)}/accept`,
      { prepMinutes },
      { params },
    );
  }

  rejectOrder(orderId: string, dto: RejectOrderDto, storeId?: string | null): Observable<OrderDetailsDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.post<OrderDetailsDto>(
      `/api/v1/store-portal/orders/${encodeURIComponent(orderId)}/reject`,
      dto,
      { params },
    );
  }

  markPreparing(orderId: string, storeId?: string | null): Observable<OrderDetailsDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.post<OrderDetailsDto>(
      `/api/v1/store-portal/orders/${encodeURIComponent(orderId)}/preparing`,
      {},
      { params },
    );
  }

  markReady(orderId: string, storeId?: string | null): Observable<OrderDetailsDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.post<OrderDetailsDto>(
      `/api/v1/store-portal/orders/${encodeURIComponent(orderId)}/ready`,
      {},
      { params },
    );
  }

  markOutForSelfDelivery(orderId: string, storeId?: string | null): Observable<OrderDetailsDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.post<OrderDetailsDto>(
      `/api/v1/store-portal/orders/${encodeURIComponent(orderId)}/out-for-delivery`,
      {},
      { params },
    );
  }

  completeOrder(
    orderId: string,
    confirmationCode?: string | null,
    storeId?: string | null,
  ): Observable<OrderDetailsDto> {
    const params = this.buildStoreParams(storeId);
    const body = confirmationCode?.trim() ? { confirmationCode: confirmationCode.trim() } : {};
    return this.http.post<OrderDetailsDto>(
      `/api/v1/store-portal/orders/${encodeURIComponent(orderId)}/complete`,
      body,
      { params },
    );
  }

  getStaff(storeId?: string | null): Observable<StoreStaffDto[]> {
    const params = this.buildStoreParams(storeId);
    return this.http.get<StoreStaffDto[]>('/api/v1/store-portal/staff', { params });
  }

  addStaff(dto: AddStoreStaffDto, storeId?: string | null): Observable<StoreStaffDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.post<StoreStaffDto>('/api/v1/store-portal/staff', dto, { params });
  }

  removeStaff(staffUserId: string, storeId?: string | null): Observable<void> {
    const params = this.buildStoreParams(storeId);
    return this.http
      .delete(`/api/v1/store-portal/staff/${encodeURIComponent(staffUserId)}`, { params })
      .pipe(map(() => void 0));
  }

  getMenu(storeId?: string | null): Observable<StoreMenuDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.get<StoreMenuDto>('/api/v1/store-portal/menu', { params });
  }

  createMenuCategory(dto: UpsertMenuCategoryDto, storeId?: string | null): Observable<MenuCategoryDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.post<MenuCategoryDto>('/api/v1/store-portal/menu/categories', dto, { params });
  }

  updateMenuCategory(
    categoryId: string,
    dto: UpsertMenuCategoryDto,
    storeId?: string | null,
  ): Observable<MenuCategoryDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.put<MenuCategoryDto>(
      `/api/v1/store-portal/menu/categories/${encodeURIComponent(categoryId)}`,
      dto,
      { params },
    );
  }

  deleteMenuCategory(categoryId: string, storeId?: string | null): Observable<void> {
    const params = this.buildStoreParams(storeId);
    return this.http
      .delete(`/api/v1/store-portal/menu/categories/${encodeURIComponent(categoryId)}`, { params })
      .pipe(map(() => void 0));
  }

  getProductById(productId: string, storeId?: string | null): Observable<ProductDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.get<ProductDto>(
      `/api/v1/store-portal/menu/products/${encodeURIComponent(productId)}`,
      { params },
    );
  }

  createProduct(dto: UpsertProductDto, storeId?: string | null): Observable<ProductDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.post<ProductDto>('/api/v1/store-portal/menu/products', dto, { params });
  }

  updateProduct(productId: string, dto: UpsertProductDto, storeId?: string | null): Observable<ProductDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.put<ProductDto>(
      `/api/v1/store-portal/menu/products/${encodeURIComponent(productId)}`,
      dto,
      { params },
    );
  }

  deleteProduct(productId: string, storeId?: string | null): Observable<void> {
    const params = this.buildStoreParams(storeId);
    return this.http
      .delete(`/api/v1/store-portal/menu/products/${encodeURIComponent(productId)}`, { params })
      .pipe(map(() => void 0));
  }

  toggleProductAvailability(
    productId: string,
    isAvailable: boolean,
    soldOutUntilNextOpening = false,
    storeId?: string | null,
  ): Observable<ProductDto> {
    const params = this.buildStoreParams(storeId);
    const body: ToggleProductAvailabilityDto = { isAvailable, soldOutUntilNextOpening };
    return this.http.patch<ProductDto>(
      `/api/v1/store-portal/menu/products/${encodeURIComponent(productId)}/availability`,
      body,
      { params },
    );
  }

  createOptionGroup(
    productId: string,
    dto: UpsertProductOptionGroupDto,
    storeId?: string | null,
  ): Observable<ProductOptionGroupDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.post<ProductOptionGroupDto>(
      `/api/v1/store-portal/menu/products/${encodeURIComponent(productId)}/option-groups`,
      dto,
      { params },
    );
  }

  updateOptionGroup(
    productId: string,
    groupId: string,
    dto: UpsertProductOptionGroupDto,
    storeId?: string | null,
  ): Observable<ProductOptionGroupDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.put<ProductOptionGroupDto>(
      `/api/v1/store-portal/menu/products/${encodeURIComponent(productId)}/option-groups/${encodeURIComponent(groupId)}`,
      dto,
      { params },
    );
  }

  deleteOptionGroup(productId: string, groupId: string, storeId?: string | null): Observable<void> {
    const params = this.buildStoreParams(storeId);
    return this.http
      .delete(
        `/api/v1/store-portal/menu/products/${encodeURIComponent(productId)}/option-groups/${encodeURIComponent(groupId)}`,
        { params },
      )
      .pipe(map(() => void 0));
  }

  getReviews(
    pageIndex = 1,
    pageSize = 20,
    rating?: number | null,
    storeId?: string | null,
  ): Observable<PaginationResponse<ReviewDto>> {
    let params = this.buildStoreParams(storeId)
      .set('pageIndex', String(pageIndex))
      .set('pageSize', String(pageSize));
    if (rating) params = params.set('rating', String(rating));
    return this.http.get<PaginationResponse<ReviewDto>>('/api/v1/store-portal/reviews', { params });
  }

  replyToReview(reviewId: string, reply: string, storeId?: string | null): Observable<ReviewDto> {
    const params = this.buildStoreParams(storeId);
    const body: ReplyReviewDto = { reply };
    return this.http.post<ReviewDto>(
      `/api/v1/store-portal/reviews/${encodeURIComponent(reviewId)}/reply`,
      body,
      { params },
    );
  }

  /** Destination folder is chosen by the server (catalog media); clients cannot pick a path. */
  uploadMedia(file: File, storeId?: string | null): Observable<UploadedFileDto> {
    const params = this.buildStoreParams(storeId);
    const formData = new FormData();
    formData.append('file', file);
    return this.http.post<UploadedFileDto>('/api/v1/store-portal/media/upload', formData, { params });
  }

  getFinanceLedger(storeId?: string | null): Observable<LedgerEntryDto[]> {
    const params = this.buildStoreParams(storeId);
    return this.http.get<LedgerEntryDto[]>('/api/v1/store-portal/finance/ledger', { params });
  }

  getSettlements(
    pageIndex = 1,
    pageSize = 20,
    status?: SettlementStatus | null,
    storeId?: string | null,
  ): Observable<PaginationResponse<SettlementDto>> {
    let params = this.buildStoreParams(storeId)
      .set('pageIndex', String(pageIndex))
      .set('pageSize', String(pageSize));
    if (status) params = params.set('status', status);
    return this.http.get<PaginationResponse<SettlementDto>>('/api/v1/store-portal/finance/settlements', {
      params,
    });
  }

  getSettlementById(settlementId: string, storeId?: string | null): Observable<SettlementDto> {
    const params = this.buildStoreParams(storeId);
    return this.http.get<SettlementDto>(
      `/api/v1/store-portal/finance/settlements/${encodeURIComponent(settlementId)}`,
      { params },
    );
  }

  private buildStoreParams(storeId?: string | null): HttpParams {
    let params = new HttpParams();
    if (storeId) {
      params = params.set('storeId', storeId);
    }
    return params;
  }
}
