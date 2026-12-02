import { isPlatformBrowser } from '@angular/common';
import { Injectable, OnDestroy, PLATFORM_ID, effect, inject, signal } from '@angular/core';
import type { HubConnection } from '@microsoft/signalr';
import { Observable, Subject } from 'rxjs';
import { OrderSummaryDto } from '../models/api.models';
import { AuthService } from './auth.service';
import { OrderStatusRealtimeEvent } from './order-realtime.service';

@Injectable({ providedIn: 'root' })
export class StoreOrdersRealtimeService implements OnDestroy {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly auth = inject(AuthService);

  private readonly newOrderSubject = new Subject<OrderSummaryDto>();
  private readonly orderStatusSubject = new Subject<OrderStatusRealtimeEvent>();

  private connection: HubConnection | null = null;
  private startPromise: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private watchedStoreIds = new Set<string>();
  private destroyed = false;

  readonly connected = signal(false);
  readonly newOrderReceived$: Observable<OrderSummaryDto> = this.newOrderSubject.asObservable();
  readonly orderStatusChanged$: Observable<OrderStatusRealtimeEvent> =
    this.orderStatusSubject.asObservable();

  constructor() {
    effect(() => {
      if (!this.auth.isAuthenticated()) {
        this.watchedStoreIds.clear();
        void this.disconnect();
      }
    });
  }

  async watchStore(storeId?: string | null): Promise<void> {
    if (!isPlatformBrowser(this.platformId) || this.destroyed || !this.auth.isAuthenticated()) {
      return;
    }

    if (storeId) {
      this.watchedStoreIds.add(storeId);
    }

    await this.ensureConnected();

    if (storeId && this.connection && this.connected()) {
      try {
        await this.connection.invoke('JoinStoreGroup', storeId);
      } catch {
        // StoreOwner / StoreStaff connections with store_id claim are already added in OnConnectedAsync
      }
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
    this.newOrderSubject.complete();
    this.orderStatusSubject.complete();
  }

  private async initAndStart(): Promise<void> {
    try {
      const signalR = await import('@microsoft/signalr');
      if (this.destroyed || !this.auth.isAuthenticated()) return;

      if (!this.connection) {
        const hub = new signalR.HubConnectionBuilder()
          .withUrl('/hubs/store-orders', {
            accessTokenFactory: () => this.auth.getFreshAccessToken(),
            withCredentials: true,
          })
          .withAutomaticReconnect([0, 1500, 3000, 5000, 10000])
          .configureLogging(signalR.LogLevel.Warning)
          .build();

        hub.on('NewOrderReceived', (payload: OrderSummaryDto) => {
          if (payload?.id) {
            this.newOrderSubject.next(payload);
          }
        });

        hub.on('OrderStatusChanged', (payload: OrderStatusRealtimeEvent) => {
          if (payload?.orderId) {
            this.orderStatusSubject.next(payload);
          }
        });

        hub.onreconnecting(() => this.connected.set(false));

        hub.onreconnected(async () => {
          this.connected.set(true);
          for (const storeId of this.watchedStoreIds) {
            try {
              await hub.invoke('JoinStoreGroup', storeId);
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
    if (this.destroyed || this.retryTimer || !this.auth.isAuthenticated()) {
      return;
    }
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.ensureConnected();
    }, 5000);
  }
}
