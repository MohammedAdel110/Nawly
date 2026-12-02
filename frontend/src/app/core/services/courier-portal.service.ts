import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import {
  ConfirmDeliveryCodeDto,
  CourierEarningsDto,
  CourierProfileDto,
  DeliveryDto,
  DeliveryOfferDto,
  DeliveryStatus,
  FailDeliveryDto,
  PaginationResponse,
  SettlementDto,
  UpdateCourierProfileDto,
  UploadedFileDto,
} from '../models/api.models';

@Injectable({ providedIn: 'root' })
export class CourierPortalService {
  private readonly http = inject(HttpClient);

  getProfile(): Observable<CourierProfileDto> {
    return this.http.get<CourierProfileDto>('/api/v1/courier/profile');
  }

  updateProfile(dto: UpdateCourierProfileDto): Observable<CourierProfileDto> {
    return this.http.put<CourierProfileDto>('/api/v1/courier/profile', dto);
  }

  toggleOnline(isOnline: boolean): Observable<CourierProfileDto> {
    return this.http.post<CourierProfileDto>('/api/v1/courier/online', { isOnline });
  }

  updateLocation(latitude: number, longitude: number): Observable<void> {
    return this.http
      .post('/api/v1/courier/location', { latitude, longitude })
      .pipe(map(() => void 0));
  }

  getEarnings(from?: string | null, to?: string | null): Observable<CourierEarningsDto> {
    let params = new HttpParams();
    if (from) params = params.set('from', from);
    if (to) params = params.set('to', to);
    return this.http.get<CourierEarningsDto>('/api/v1/courier/earnings', { params });
  }

  getSettlements(pageIndex = 1, pageSize = 20): Observable<PaginationResponse<SettlementDto>> {
    const params = new HttpParams()
      .set('pageIndex', String(pageIndex))
      .set('pageSize', String(pageSize));
    return this.http.get<PaginationResponse<SettlementDto>>('/api/v1/courier/settlements', { params });
  }

  getPendingOffers(): Observable<DeliveryOfferDto[]> {
    return this.http.get<DeliveryOfferDto[]>('/api/v1/courier/offers');
  }

  acceptOffer(offerId: string): Observable<DeliveryDto> {
    return this.http.post<DeliveryDto>(
      `/api/v1/courier/offers/${encodeURIComponent(offerId)}/accept`,
      {},
    );
  }

  declineOffer(offerId: string): Observable<void> {
    return this.http
      .post(`/api/v1/courier/offers/${encodeURIComponent(offerId)}/decline`, {})
      .pipe(map(() => void 0));
  }

  getActiveDelivery(): Observable<DeliveryDto | null> {
    return this.http.get<DeliveryDto | null>('/api/v1/courier/deliveries/active');
  }

  getMyDeliveries(
    pageIndex = 1,
    pageSize = 20,
    status?: DeliveryStatus | null,
  ): Observable<PaginationResponse<DeliveryDto>> {
    let params = new HttpParams()
      .set('pageIndex', String(pageIndex))
      .set('pageSize', String(pageSize));
    if (status) params = params.set('status', status);
    return this.http.get<PaginationResponse<DeliveryDto>>('/api/v1/courier/deliveries', { params });
  }

  getDeliveryById(deliveryId: string): Observable<DeliveryDto> {
    return this.http.get<DeliveryDto>(
      `/api/v1/courier/deliveries/${encodeURIComponent(deliveryId)}`,
    );
  }

  markArrivedAtStore(deliveryId: string): Observable<DeliveryDto> {
    return this.http.post<DeliveryDto>(
      `/api/v1/courier/deliveries/${encodeURIComponent(deliveryId)}/arrived-store`,
      {},
    );
  }

  markPickedUp(deliveryId: string): Observable<DeliveryDto> {
    return this.http.post<DeliveryDto>(
      `/api/v1/courier/deliveries/${encodeURIComponent(deliveryId)}/picked-up`,
      {},
    );
  }

  markArrivedAtCustomer(deliveryId: string): Observable<DeliveryDto> {
    return this.http.post<DeliveryDto>(
      `/api/v1/courier/deliveries/${encodeURIComponent(deliveryId)}/arrived-customer`,
      {},
    );
  }

  markDelivered(deliveryId: string, dto: ConfirmDeliveryCodeDto): Observable<DeliveryDto> {
    return this.http.post<DeliveryDto>(
      `/api/v1/courier/deliveries/${encodeURIComponent(deliveryId)}/delivered`,
      dto,
    );
  }

  markFailed(deliveryId: string, dto: FailDeliveryDto): Observable<DeliveryDto> {
    return this.http.post<DeliveryDto>(
      `/api/v1/courier/deliveries/${encodeURIComponent(deliveryId)}/failed`,
      dto,
    );
  }

  uploadMedia(
    file: File,
    kind: 'delivery-proof' | 'profile-photo' = 'delivery-proof',
  ): Observable<UploadedFileDto> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('kind', kind);
    return this.http.post<UploadedFileDto>('/api/v1/courier/media/upload', formData);
  }
}
