import { isPlatformBrowser } from '@angular/common';
import { Injectable, OnDestroy, PLATFORM_ID, effect, inject, signal } from '@angular/core';
import type { HubConnection } from '@microsoft/signalr';
import { Observable, Subject } from 'rxjs';
import { OrderStatus } from '../models/api.models';
import { AuthService } from './auth.service';

export interface OrderStatusRealtimeEvent {
  orderId: string;
  storeId: string;
  status: OrderStatus;
  estimatedDeliveryAt: string | null;
}

export interface CourierAssignedRealtimeEvent {
  orderId: string;
  courierId: string;
  courierFirstName: string;
  maskedPhone: string;
}

export interface CourierLocationRealtimeEvent {
  orderId: string;
  latitude: number;
  longitude: number;
  recordedAt: string;
}

@Injectable({ providedIn: 'root' })
export class OrderRealtimeService implements OnDestroy {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly auth = inject(AuthService);

  private readonly statusSubject = new Subject<OrderStatusRealtimeEvent>();
  private readonly courierAssignedSubject = new Subject<CourierAssignedRealtimeEvent>();
  private readonly courierLocationSubject = new Subject<CourierLocationRealtimeEvent>();

  private connection: HubConnection | null = null;
  private startPromise: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private joinedOrderIds = new Set<string>();
  private destroyed = false;

  readonly connected = signal(false);
  readonly orderStatusChanged$: Observable<OrderStatusRealtimeEvent> =
    this.statusSubject.asObservable();
  readonly courierAssigned$: Observable<CourierAssignedRealtimeEvent> =
    this.courierAssignedSubject.asObservable();
  readonly courierLocation$: Observable<CourierLocationRealtimeEvent> =
    this.courierLocationSubject.asObservable();

  constructor() {
    effect(() => {
      if (!this.auth.isAuthenticated()) {
        this.joinedOrderIds.clear();
        void this.disconnect();
      }
    });
  }

  async watchOrder(orderId: string): Promise<void> {
    if (!orderId || !isPlatformBrowser(this.platformId) || !this.auth.isAuthenticated()) {
      return;
    }
    this.joinedOrderIds.add(orderId);
    await this.ensureConnected();
    try {
      await this.connection?.invoke('JoinOrderGroup', orderId);
    } catch {
      // Ignore group subscription race if order group join is retried on reconnect
    }
  }

  async unwatchOrder(orderId: string): Promise<void> {
    this.joinedOrderIds.delete(orderId);
    try {
      await this.connection?.invoke('LeaveOrderGroup', orderId);
    } catch {
      // Ignore if already disconnected
    }
  }

  async ensureConnected(): Promise<void> {
    if (!isPlatformBrowser(this.platformId) || this.destroyed || !this.auth.isAuthenticated()) {
      return;
    }

    if (this.connection && this.connected()) {
      return;
    }

    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = this.initAndStart().finally(() => {
      this.startPromise = null;
    });

    return this.startPromise;
  }

  async disconnect(): Promise<void> {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.connected.set(false);
    if (this.connection) {
      const conn = this.connection;
      this.connection = null;
      try {
        await conn.stop();
      } catch {
        // Ignore stop errors
      }
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    void this.disconnect();
    this.statusSubject.complete();
    this.courierAssignedSubject.complete();
    this.courierLocationSubject.complete();
  }

  private async initAndStart(): Promise<void> {
    try {
      const signalR = await import('@microsoft/signalr');
      if (this.destroyed || !this.auth.isAuthenticated()) return;

      if (!this.connection) {
        const hub = new signalR.HubConnectionBuilder()
          .withUrl('/hubs/order-tracking', {
            accessTokenFactory: () => this.auth.getFreshAccessToken(),
            withCredentials: true,
          })
          .withAutomaticReconnect([0, 1500, 3000, 5000, 10000])
          .configureLogging(signalR.LogLevel.Warning)
          .build();

        hub.on('OrderStatusChanged', (payload: OrderStatusRealtimeEvent) => {
          if (payload?.orderId) this.statusSubject.next(payload);
        });

        hub.on('CourierAssigned', (payload: CourierAssignedRealtimeEvent) => {
          if (payload?.orderId) this.courierAssignedSubject.next(payload);
        });

        hub.on('CourierLocationUpdated', (payload: CourierLocationRealtimeEvent) => {
          if (payload?.orderId) this.courierLocationSubject.next(payload);
        });

        hub.onreconnecting(() => this.connected.set(false));

        hub.onreconnected(async () => {
          this.connected.set(true);
          for (const id of this.joinedOrderIds) {
            try {
              await hub.invoke('JoinOrderGroup', id);
            } catch {
              // Ignore
            }
          }
        });

        hub.onclose(() => {
          this.connected.set(false);
          this.scheduleRetry();
        });
        this.connection = hub;
      }

      if (this.connection.state === signalR.HubConnectionState.Disconnected) {
        await this.connection.start();
        this.connected.set(true);
      }
    } catch {
      this.connected.set(false);
      this.scheduleRetry();
    }
  }

  private scheduleRetry(): void {
    if (this.destroyed || this.retryTimer || !this.auth.isAuthenticated() || this.joinedOrderIds.size === 0) {
      return;
    }
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.ensureConnected();
    }, 5000);
  }
}
