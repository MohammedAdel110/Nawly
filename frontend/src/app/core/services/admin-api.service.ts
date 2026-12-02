import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import {
  AdminChangeOrderStatusDto,
  AdminUserDto,
  AreaDto,
  AssignCourierRequestDto,
  AuditLogDto,
  BannerDto,
  BroadcastNotificationDto,
  CouponDto,
  CourierCashSummaryDto,
  CourierProfileDto,
  CourierStatus,
  DeliveryDto,
  DeliveryStatus,
  DeliveryZoneDto,
  GenerateSettlementsRequestDto,
  LedgerAccountType,
  LedgerEntryDto,
  ModerateReviewDto,
  OrderDetailsDto,
  OrderStatus,
  OrderSummaryDto,
  PaginationResponse,
  PaymentDto,
  PaymentStatus,
  PlatformDashboardDto,
  ReconcileCourierCashDto,
  RefundDto,
  RefundRequestDto,
  ReplySupportTicketDto,
  ReviewApplicationDto,
  ReviewDto,
  ReviewStatus,
  SettlementDto,
  SettlementPartyType,
  SettlementStatus,
  StoreCategoryDto,
  StoreDetailsDto,
  StoreStatus,
  StoreSummaryDto,
  SupportTicketDto,
  SystemSettingDto,
  TicketCategory,
  TicketStatus,
  UpsertAreaDto,
  UpsertBannerDto,
  UpsertCouponDto,
  UpsertDeliveryZoneDto,
  UpsertStoreCategoryDto,
  UserStatus,
} from '../models/api.models';

@Injectable({ providedIn: 'root' })
export class AdminApiService {
  private readonly http = inject(HttpClient);

  getDashboard(): Observable<PlatformDashboardDto> {
    return this.http.get<PlatformDashboardDto>('/api/v1/admin/dashboard');
  }

  getUsers(params?: {
    search?: string | null;
    role?: string | null;
    status?: UserStatus | null;
    pageIndex?: number;
    pageSize?: number;
  }): Observable<PaginationResponse<AdminUserDto>> {
    let p = new HttpParams()
      .set('pageIndex', String(params?.pageIndex ?? 1))
      .set('pageSize', String(params?.pageSize ?? 20));
    if (params?.search?.trim()) p = p.set('search', params.search.trim());
    if (params?.role) p = p.set('role', params.role);
    if (params?.status) p = p.set('status', params.status);
    return this.http.get<PaginationResponse<AdminUserDto>>('/api/v1/admin/users', { params: p });
  }

  suspendUser(userId: string, reason: string): Observable<void> {
    return this.http
      .post(`/api/v1/admin/users/${encodeURIComponent(userId)}/suspend`, { reason })
      .pipe(map(() => void 0));
  }

  activateUser(userId: string): Observable<void> {
    return this.http
      .post(`/api/v1/admin/users/${encodeURIComponent(userId)}/activate`, {})
      .pipe(map(() => void 0));
  }

  getStores(params?: {
    search?: string | null;
    status?: StoreStatus | null;
    categoryId?: string | null;
    pageIndex?: number;
    pageSize?: number;
  }): Observable<PaginationResponse<StoreSummaryDto>> {
    let p = new HttpParams()
      .set('pageIndex', String(params?.pageIndex ?? 1))
      .set('pageSize', String(params?.pageSize ?? 20));
    if (params?.search?.trim()) p = p.set('search', params.search.trim());
    if (params?.status) p = p.set('status', params.status);
    if (params?.categoryId) p = p.set('categoryId', params.categoryId);
    return this.http.get<PaginationResponse<StoreSummaryDto>>('/api/v1/admin/stores', { params: p });
  }

  getStoreById(storeId: string): Observable<StoreDetailsDto> {
    return this.http.get<StoreDetailsDto>(`/api/v1/admin/stores/${encodeURIComponent(storeId)}`);
  }

  reviewStore(storeId: string, dto: ReviewApplicationDto): Observable<StoreDetailsDto> {
    return this.http.post<StoreDetailsDto>(
      `/api/v1/admin/stores/${encodeURIComponent(storeId)}/review`,
      dto,
    );
  }

  getCategories(): Observable<StoreCategoryDto[]> {
    return this.http.get<StoreCategoryDto[]>('/api/v1/admin/categories');
  }

  createCategory(dto: UpsertStoreCategoryDto): Observable<StoreCategoryDto> {
    return this.http.post<StoreCategoryDto>('/api/v1/admin/categories', dto);
  }

  updateCategory(categoryId: string, dto: UpsertStoreCategoryDto): Observable<StoreCategoryDto> {
    return this.http.put<StoreCategoryDto>(
      `/api/v1/admin/categories/${encodeURIComponent(categoryId)}`,
      dto,
    );
  }

  getCouriers(params?: {
    search?: string | null;
    status?: CourierStatus | null;
    isOnline?: boolean | null;
    pageIndex?: number;
    pageSize?: number;
  }): Observable<PaginationResponse<CourierProfileDto>> {
    let p = new HttpParams()
      .set('pageIndex', String(params?.pageIndex ?? 1))
      .set('pageSize', String(params?.pageSize ?? 20));
    if (params?.search?.trim()) p = p.set('search', params.search.trim());
    if (params?.status) p = p.set('status', params.status);
    if (params?.isOnline != null) p = p.set('isOnline', String(params.isOnline));
    return this.http.get<PaginationResponse<CourierProfileDto>>('/api/v1/admin/couriers', {
      params: p,
    });
  }

  reviewCourier(courierId: string, dto: ReviewApplicationDto): Observable<CourierProfileDto> {
    return this.http.post<CourierProfileDto>(
      `/api/v1/admin/couriers/${encodeURIComponent(courierId)}/review`,
      dto,
    );
  }

  getDeliveries(params?: {
    search?: string | null;
    status?: DeliveryStatus | null;
    courierId?: string | null;
    pageIndex?: number;
    pageSize?: number;
  }): Observable<PaginationResponse<DeliveryDto>> {
    let p = new HttpParams()
      .set('pageIndex', String(params?.pageIndex ?? 1))
      .set('pageSize', String(params?.pageSize ?? 25));
    if (params?.search?.trim()) p = p.set('search', params.search.trim());
    if (params?.status) p = p.set('status', params.status);
    if (params?.courierId) p = p.set('courierId', params.courierId);
    return this.http.get<PaginationResponse<DeliveryDto>>('/api/v1/admin/deliveries', { params: p });
  }

  assignCourierManually(deliveryId: string, dto: AssignCourierRequestDto): Observable<DeliveryDto> {
    return this.http.post<DeliveryDto>(
      `/api/v1/admin/deliveries/${encodeURIComponent(deliveryId)}/assign`,
      dto,
    );
  }

  getOrders(params?: {
    search?: string | null;
    status?: OrderStatus | null;
    storeId?: string | null;
    pageIndex?: number;
    pageSize?: number;
  }): Observable<PaginationResponse<OrderSummaryDto>> {
    let p = new HttpParams()
      .set('pageIndex', String(params?.pageIndex ?? 1))
      .set('pageSize', String(params?.pageSize ?? 20));
    if (params?.search?.trim()) p = p.set('search', params.search.trim());
    if (params?.status) p = p.set('status', params.status);
    if (params?.storeId) p = p.set('storeId', params.storeId);
    return this.http.get<PaginationResponse<OrderSummaryDto>>('/api/v1/admin/orders', { params: p });
  }

  getOrderDetails(orderId: string): Observable<OrderDetailsDto> {
    return this.http.get<OrderDetailsDto>(`/api/v1/admin/orders/${encodeURIComponent(orderId)}`);
  }

  changeOrderStatus(orderId: string, dto: AdminChangeOrderStatusDto): Observable<OrderDetailsDto> {
    return this.http.post<OrderDetailsDto>(
      `/api/v1/admin/orders/${encodeURIComponent(orderId)}/status`,
      dto,
    );
  }

  getPayments(params?: {
    status?: PaymentStatus | null;
    pageIndex?: number;
    pageSize?: number;
  }): Observable<PaginationResponse<PaymentDto>> {
    let p = new HttpParams()
      .set('pageIndex', String(params?.pageIndex ?? 1))
      .set('pageSize', String(params?.pageSize ?? 20));
    if (params?.status) p = p.set('status', params.status);
    return this.http.get<PaginationResponse<PaymentDto>>('/api/v1/admin/payments', { params: p });
  }

  requestRefund(paymentId: string, dto: RefundRequestDto): Observable<RefundDto> {
    return this.http.post<RefundDto>(
      `/api/v1/admin/payments/${encodeURIComponent(paymentId)}/refund`,
      dto,
    );
  }

  getZones(): Observable<DeliveryZoneDto[]> {
    return this.http.get<DeliveryZoneDto[]>('/api/v1/admin/zones');
  }

  createZone(dto: UpsertDeliveryZoneDto): Observable<DeliveryZoneDto> {
    return this.http.post<DeliveryZoneDto>('/api/v1/admin/zones', dto);
  }

  updateZone(zoneId: string, dto: UpsertDeliveryZoneDto): Observable<DeliveryZoneDto> {
    return this.http.put<DeliveryZoneDto>(`/api/v1/admin/zones/${encodeURIComponent(zoneId)}`, dto);
  }

  getAreas(zoneId?: string | null): Observable<AreaDto[]> {
    let p = new HttpParams();
    if (zoneId) p = p.set('zoneId', zoneId);
    return this.http.get<AreaDto[]>('/api/v1/admin/areas', { params: p });
  }

  createArea(dto: UpsertAreaDto): Observable<AreaDto> {
    return this.http.post<AreaDto>('/api/v1/admin/areas', dto);
  }

  updateArea(areaId: string, dto: UpsertAreaDto): Observable<AreaDto> {
    return this.http.put<AreaDto>(`/api/v1/admin/areas/${encodeURIComponent(areaId)}`, dto);
  }

  getCoupons(pageIndex = 1, pageSize = 25): Observable<PaginationResponse<CouponDto>> {
    const p = new HttpParams()
      .set('pageIndex', String(pageIndex))
      .set('pageSize', String(pageSize));
    return this.http.get<PaginationResponse<CouponDto>>('/api/v1/admin/coupons', { params: p });
  }

  createCoupon(dto: UpsertCouponDto): Observable<CouponDto> {
    return this.http.post<CouponDto>('/api/v1/admin/coupons', dto);
  }

  updateCoupon(couponId: string, dto: UpsertCouponDto): Observable<CouponDto> {
    return this.http.put<CouponDto>(
      `/api/v1/admin/coupons/${encodeURIComponent(couponId)}`,
      dto,
    );
  }

  getBanners(): Observable<BannerDto[]> {
    return this.http.get<BannerDto[]>('/api/v1/admin/banners');
  }

  createBanner(dto: UpsertBannerDto): Observable<BannerDto> {
    return this.http.post<BannerDto>('/api/v1/admin/banners', dto);
  }

  updateBanner(bannerId: string, dto: UpsertBannerDto): Observable<BannerDto> {
    return this.http.put<BannerDto>(
      `/api/v1/admin/banners/${encodeURIComponent(bannerId)}`,
      dto,
    );
  }

  deleteBanner(bannerId: string): Observable<void> {
    return this.http
      .delete(`/api/v1/admin/banners/${encodeURIComponent(bannerId)}`)
      .pipe(map(() => void 0));
  }

  getLedgerEntries(
    accountType?: LedgerAccountType | null,
    accountId?: string | null,
  ): Observable<LedgerEntryDto[]> {
    let p = new HttpParams();
    if (accountType) p = p.set('accountType', accountType);
    if (accountId?.trim()) p = p.set('accountId', accountId.trim());
    return this.http.get<LedgerEntryDto[]>('/api/v1/admin/finance/ledger', { params: p });
  }

  getSettlements(params?: {
    partyType?: SettlementPartyType | null;
    status?: SettlementStatus | null;
    pageIndex?: number;
    pageSize?: number;
  }): Observable<PaginationResponse<SettlementDto>> {
    let p = new HttpParams()
      .set('pageIndex', String(params?.pageIndex ?? 1))
      .set('pageSize', String(params?.pageSize ?? 20));
    if (params?.partyType) p = p.set('partyType', params.partyType);
    if (params?.status) p = p.set('status', params.status);
    return this.http.get<PaginationResponse<SettlementDto>>('/api/v1/admin/finance/settlements', {
      params: p,
    });
  }

  getSettlementById(settlementId: string): Observable<SettlementDto> {
    return this.http.get<SettlementDto>(
      `/api/v1/admin/finance/settlements/${encodeURIComponent(settlementId)}`,
    );
  }

  generateSettlements(dto: GenerateSettlementsRequestDto): Observable<SettlementDto[]> {
    return this.http.post<SettlementDto[]>('/api/v1/admin/finance/settlements/generate', dto);
  }

  approveSettlement(settlementId: string): Observable<SettlementDto> {
    return this.http.post<SettlementDto>(
      `/api/v1/admin/finance/settlements/${encodeURIComponent(settlementId)}/approve`,
      {},
    );
  }

  markSettlementPaid(settlementId: string, paymentReference: string): Observable<SettlementDto> {
    return this.http.post<SettlementDto>(
      `/api/v1/admin/finance/settlements/${encodeURIComponent(settlementId)}/mark-paid`,
      { paymentReference },
    );
  }

  getCourierCashSummaries(): Observable<CourierCashSummaryDto[]> {
    return this.http.get<CourierCashSummaryDto[]>('/api/v1/admin/finance/couriers/cash');
  }

  reconcileCourierCash(dto: ReconcileCourierCashDto): Observable<void> {
    return this.http
      .post('/api/v1/admin/finance/couriers/reconcile', dto)
      .pipe(map(() => void 0));
  }

  getReviews(params?: {
    status?: ReviewStatus | null;
    rating?: number | null;
    pageIndex?: number;
    pageSize?: number;
  }): Observable<PaginationResponse<ReviewDto>> {
    let p = new HttpParams()
      .set('pageIndex', String(params?.pageIndex ?? 1))
      .set('pageSize', String(params?.pageSize ?? 20));
    if (params?.status) p = p.set('status', params.status);
    if (params?.rating) p = p.set('rating', String(params.rating));
    return this.http.get<PaginationResponse<ReviewDto>>('/api/v1/admin/reviews', { params: p });
  }

  moderateReview(reviewId: string, dto: ModerateReviewDto): Observable<ReviewDto> {
    return this.http.post<ReviewDto>(
      `/api/v1/admin/reviews/${encodeURIComponent(reviewId)}/moderate`,
      dto,
    );
  }

  getTickets(params?: {
    status?: TicketStatus | null;
    category?: TicketCategory | null;
    pageIndex?: number;
    pageSize?: number;
  }): Observable<PaginationResponse<SupportTicketDto>> {
    let p = new HttpParams()
      .set('pageIndex', String(params?.pageIndex ?? 1))
      .set('pageSize', String(params?.pageSize ?? 20));
    if (params?.status) p = p.set('status', params.status);
    if (params?.category) p = p.set('category', params.category);
    return this.http.get<PaginationResponse<SupportTicketDto>>('/api/v1/admin/tickets', { params: p });
  }

  getTicketDetails(ticketId: string): Observable<SupportTicketDto> {
    return this.http.get<SupportTicketDto>(`/api/v1/admin/tickets/${encodeURIComponent(ticketId)}`);
  }

  replyToTicket(ticketId: string, dto: ReplySupportTicketDto): Observable<SupportTicketDto> {
    return this.http.post<SupportTicketDto>(
      `/api/v1/admin/tickets/${encodeURIComponent(ticketId)}/messages`,
      dto,
    );
  }

  updateTicketStatus(ticketId: string, status: TicketStatus): Observable<SupportTicketDto> {
    return this.http.post<SupportTicketDto>(
      `/api/v1/admin/tickets/${encodeURIComponent(ticketId)}/status`,
      { status },
    );
  }

  broadcastNotification(dto: BroadcastNotificationDto): Observable<unknown> {
    return this.http.post('/api/v1/admin/notifications/broadcast', dto);
  }

  getSettings(): Observable<SystemSettingDto[]> {
    return this.http.get<SystemSettingDto[]>('/api/v1/admin/settings');
  }

  upsertSetting(dto: SystemSettingDto): Observable<SystemSettingDto> {
    return this.http.put<SystemSettingDto>('/api/v1/admin/settings', dto);
  }

  getAuditLogs(params?: {
    entityType?: string | null;
    action?: string | null;
    pageIndex?: number;
    pageSize?: number;
  }): Observable<PaginationResponse<AuditLogDto>> {
    let p = new HttpParams()
      .set('pageIndex', String(params?.pageIndex ?? 1))
      .set('pageSize', String(params?.pageSize ?? 25));
    if (params?.entityType?.trim()) p = p.set('entityType', params.entityType.trim());
    if (params?.action?.trim()) p = p.set('action', params.action.trim());
    return this.http.get<PaginationResponse<AuditLogDto>>('/api/v1/admin/audit-logs', {
      params: p,
    });
  }
}
