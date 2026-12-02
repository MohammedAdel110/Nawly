import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApplyCourierDto, CourierProfileDto, UploadedFileDto } from '../models/api.models';

@Injectable({ providedIn: 'root' })
export class CourierApplicationService {
  private readonly http = inject(HttpClient);

  /** Applicant documents always go to the server's private, encrypted KYC store. */
  uploadApplicationMedia(file: File): Observable<UploadedFileDto> {
    const formData = new FormData();
    formData.append('file', file, file.name);
    return this.http.post<UploadedFileDto>('/api/v1/courier/apply/upload', formData);
  }

  applyCourier(dto: ApplyCourierDto): Observable<CourierProfileDto> {
    return this.http.post<CourierProfileDto>('/api/v1/courier/apply', dto);
  }

  getMyCourierProfile(): Observable<CourierProfileDto> {
    return this.http.get<CourierProfileDto>('/api/v1/courier/profile');
  }
}
