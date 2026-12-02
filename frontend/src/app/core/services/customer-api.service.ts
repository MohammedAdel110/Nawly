import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, effect, inject, signal } from '@angular/core';
import { Observable, catchError, map, of, tap } from 'rxjs';
import {
  AddressDto,
  CancelOrderDto,
  CartQuoteRequestDto,
  CartQuoteResponseDto,
  CouponValidationDto,
  CreateAddressDto,
  CreateReviewDto,
  CreateSupportTicketDto,
  InitiatePaymentResponseDto,
  NotificationDto,
  OrderDetailsDto,
  OrderStatus,
  OrderSummaryDto,
  PaginationResponse,
  PaymentDto,
  PlaceOrderRequestDto,
  ReplySupportTicketDto,
  ReviewDto,
  SupportTicketDto,
  TicketStatus,
  UpdateAddressDto,
  ValidateCouponRequestDto,
} from '../models/api.models';
import { AuthService } from './auth.service';

@Injectable({ providedIn: 'root' })
export class CustomerApiService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  private readonly unreadCountSignal = signal<number>(0);
  readonly unreadNotificationsCount = this.unreadCountSignal.asReadonly();

  constructor() {
    effect(() => {
      if (this.auth.isAuthenticated()) {
        this.refreshUnreadNotificationsCount().subscribe({ error: () => {} });
      } else {
        this.unreadCountSignal.set(0);
      }
    });
  }

  // ==========================================
  // 1. Saved Addresses (/api/v1/addresses)
  // ==========================================
  getAddresses(): Observable<AddressDto[]> {
    return this.http.get<AddressDto[]>('/api/v1/addresses');
  }

  createAddress(dto: CreateAddressDto): Observable<AddressDto> {
    return this.http.post<AddressDto>('/api/v1/addresses', dto);
  }

  updateAddress(addressId: string, dto: UpdateAddressDto): Observable<AddressDto> {
    return this.http.put<AddressDto>(`/api/v1/addresses/${encodeURIComponent(addressId)}`, dto);
  }

  deleteAddress(addressId: string): Observable<void> {
    return this.http
      .delete(`/api/v1/addresses/${encodeURIComponent(addressId)}`)
      .pipe(map(() => void 0));
  }

  setDefaultAddress(addressId: string): Observable<void> {
    return this.http
      .post(`/api/v1/addresses/${encodeURIComponent(addressId)}/default`, {})
      .pipe(map(() => void 0));
  }

  // ==========================================
  // 2. Cart Quote & Coupon Validation (/api/v1/cart)
  // ==========================================
  quoteCart(dto: CartQuoteRequestDto): Observable<CartQuoteResponseDto> {
    return this.http.post<CartQuoteResponseDto>('/api/v1/cart/quote', dto);
  }

  validateCoupon(dto: ValidateCouponRequestDto): Observable<CouponValidationDto> {
    return this.http.post<CouponValidationDto>('/api/v1/cart/coupon/validate', dto);
  }

  // ==========================================
  // 3. Orders & Reviews (/api/v1/orders)
  // ==========================================
  placeOrder(dto: PlaceOrderRequestDto, idempotencyKey?: string): Observable<OrderDetailsDto> {
    const key = idempotencyKey || dto.idempotencyKey || crypto.randomUUID();
    const headers = new HttpHeaders({ 'Idempotency-Key': key });
    return this.http.post<OrderDetailsDto>('/api/v1/orders', { ...dto, idempotencyKey: key }, { headers });
  }

  getMyOrders(params?: {
    status?: OrderStatus | null;
    pageIndex?: number;
    pageSize?: number;
  }): Observable<PaginationResponse<OrderSummaryDto>> {
    let httpParams = new HttpParams()
      .set('pageIndex', String(params?.pageIndex ?? 1))
      .set('pageSize', String(params?.pageSize ?? 20));
    if (params?.status) {
      httpParams = httpParams.set('status', params.status);
    }
    return this.http.get<PaginationResponse<OrderSummaryDto>>('/api/v1/orders', { params: httpParams });
  }

  getOrderDetails(orderId: string): Observable<OrderDetailsDto> {
    return this.http.get<OrderDetailsDto>(`/api/v1/orders/${encodeURIComponent(orderId)}`);
  }

  cancelOrder(orderId: string, dto: CancelOrderDto): Observable<OrderDetailsDto> {
    return this.http.post<OrderDetailsDto>(
      `/api/v1/orders/${encodeURIComponent(orderId)}/cancel`,
      dto,
    );
  }

  submitReview(orderId: string, dto: CreateReviewDto): Observable<ReviewDto> {
    return this.http.post<ReviewDto>(
      `/api/v1/orders/${encodeURIComponent(orderId)}/review`,
      dto,
    );
  }

  // ==========================================
  // 4. Online Payments (/api/v1/payments)
  // ==========================================
  getPaymentByOrder(orderId: string): Observable<PaymentDto> {
    return this.http.get<PaymentDto>(`/api/v1/payments/orders/${encodeURIComponent(orderId)}`);
  }

  initiatePayment(orderId: string, idempotencyKey?: string): Observable<InitiatePaymentResponseDto> {
    const key = idempotencyKey || crypto.randomUUID();
    const headers = new HttpHeaders({ 'Idempotency-Key': key });
    return this.http.post<InitiatePaymentResponseDto>(
      `/api/v1/payments/orders/${encodeURIComponent(orderId)}/initiate`,
      {},
      { headers },
    );
  }

  // ==========================================
  // 5. Notifications (/api/v1/notifications)
  // ==========================================
  getNotifications(params?: {
    unreadOnly?: boolean;
    pageIndex?: number;
    pageSize?: number;
  }): Observable<PaginationResponse<NotificationDto>> {
    let httpParams = new HttpParams()
      .set('pageIndex', String(params?.pageIndex ?? 1))
      .set('pageSize', String(params?.pageSize ?? 25));
    if (params?.unreadOnly) {
      httpParams = httpParams.set('unreadOnly', 'true');
    }
    return this.http.get<PaginationResponse<NotificationDto>>('/api/v1/notifications', {
      params: httpParams,
    });
  }

  refreshUnreadNotificationsCount(): Observable<number> {
    if (!this.auth.isAuthenticated()) {
      this.unreadCountSignal.set(0);
      return of(0);
    }
    return this.http.get<number | { count: number }>('/api/v1/notifications/unread-count').pipe(
      map((res) => (typeof res === 'number' ? res : Number(res?.count ?? 0))),
      tap((count) => this.unreadCountSignal.set(Math.max(0, count))),
      catchError(() => of(this.unreadCountSignal())),
    );
  }

  markNotificationAsRead(notificationId: string): Observable<void> {
    return this.http
      .post(`/api/v1/notifications/${encodeURIComponent(notificationId)}/read`, {})
      .pipe(
        tap(() => this.unreadCountSignal.update((c) => Math.max(0, c - 1))),
        map(() => void 0),
      );
  }

  markAllNotificationsAsRead(): Observable<void> {
    return this.http.post('/api/v1/notifications/read-all', {}).pipe(
      tap(() => this.unreadCountSignal.set(0)),
      map(() => void 0),
    );
  }

  // ==========================================
  // 6. Support Tickets (/api/v1/profile/tickets)
  // ==========================================
  getMyTickets(params?: {
    status?: TicketStatus | null;
    pageIndex?: number;
    pageSize?: number;
  }): Observable<PaginationResponse<SupportTicketDto>> {
    let httpParams = new HttpParams()
      .set('pageIndex', String(params?.pageIndex ?? 1))
      .set('pageSize', String(params?.pageSize ?? 20));
    if (params?.status) {
      httpParams = httpParams.set('status', params.status);
    }
    return this.http.get<PaginationResponse<SupportTicketDto>>('/api/v1/profile/tickets', {
      params: httpParams,
    });
  }

  createTicket(dto: CreateSupportTicketDto): Observable<SupportTicketDto> {
    return this.http.post<SupportTicketDto>('/api/v1/profile/tickets', dto);
  }

  getTicketDetails(ticketId: string): Observable<SupportTicketDto> {
    return this.http.get<SupportTicketDto>(
      `/api/v1/profile/tickets/${encodeURIComponent(ticketId)}`,
    );
  }

  replyToTicket(ticketId: string, dto: ReplySupportTicketDto): Observable<SupportTicketDto> {
    return this.http.post<SupportTicketDto>(
      `/api/v1/profile/tickets/${encodeURIComponent(ticketId)}/messages`,
      dto,
    );
  }

  closeTicket(ticketId: string): Observable<SupportTicketDto> {
    return this.http.post<SupportTicketDto>(
      `/api/v1/profile/tickets/${encodeURIComponent(ticketId)}/close`,
      {},
    );
  }
}
