import { isPlatformBrowser } from '@angular/common';
import { Injectable, OnDestroy, PLATFORM_ID, inject, signal } from '@angular/core';
import type { HubConnection } from '@microsoft/signalr';
import { Observable, Subject } from 'rxjs';
import {
  ProductAvailabilityChangedDto,
  StoreAvailabilityChangedDto,
} from '../models/api.models';

@Injectable({ providedIn: 'root' })
export class StoreRealtimeService implements OnDestroy {
  private readonly platformId = inject(PLATFORM_ID);

  private readonly storeAvailabilitySubject = new Subject<StoreAvailabilityChangedDto>();
  private readonly productAvailabilitySubject = new Subject<ProductAvailabilityChangedDto>();
  private readonly reconnectedSubject = new Subject<void>();

  private connection: HubConnection | null = null;
  private startPromise: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  readonly connected = signal(false);
  readonly storeAvailability$: Observable<StoreAvailabilityChangedDto> =
    this.storeAvailabilitySubject.asObservable();
  readonly productAvailability$: Observable<ProductAvailabilityChangedDto> =
    this.productAvailabilitySubject.asObservable();
  readonly reconnected$: Observable<void> = this.reconnectedSubject.asObservable();

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      void this.ensureConnected();
    }
  }

  async ensureConnected(): Promise<void> {
    if (!isPlatformBrowser(this.platformId) || this.destroyed) {
      return;
    }

    if (this.connection && this.connected()) {
      return;
    }

    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = this.initializeAndStart().finally(() => {
      this.startPromise = null;
    });

    return this.startPromise;
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.connection) {
      void this.connection.stop();
      this.connection = null;
    }
    this.storeAvailabilitySubject.complete();
    this.productAvailabilitySubject.complete();
    this.reconnectedSubject.complete();
  }

  private async initializeAndStart(): Promise<void> {
    try {
      const signalR = await import('@microsoft/signalr');
      if (this.destroyed) return;

      if (!this.connection) {
        const hub = new signalR.HubConnectionBuilder()
          .withUrl('/hubs/store-catalog', {
            withCredentials: true,
          })
          .withAutomaticReconnect([0, 1500, 3000, 5000, 10000, 20000])
          .configureLogging(signalR.LogLevel.Warning)
          .build();

        hub.on('StoreAvailabilityChanged', (payload: StoreAvailabilityChangedDto) => {
          if (payload?.storeId) {
            this.storeAvailabilitySubject.next(payload);
          }
        });

        hub.on('ProductAvailabilityChanged', (payload: ProductAvailabilityChangedDto) => {
          if (payload?.storeId && payload?.productId) {
            this.productAvailabilitySubject.next(payload);
          }
        });

        hub.onreconnecting(() => {
          this.connected.set(false);
        });

        hub.onreconnected(() => {
          this.connected.set(true);
          this.reconnectedSubject.next();
        });

        hub.onclose(() => {
          this.connected.set(false);
          this.scheduleInitialRetry();
        });

        this.connection = hub;
      }

      if (this.connection.state === signalR.HubConnectionState.Disconnected) {
        await this.connection.start();
        this.connected.set(true);
      }
    } catch {
      this.connected.set(false);
      this.scheduleInitialRetry();
    }
  }

  private scheduleInitialRetry(): void {
    if (this.destroyed || this.retryTimer) {
      return;
    }
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.ensureConnected();
    }, 4000);
  }
}
