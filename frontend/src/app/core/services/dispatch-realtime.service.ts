import { isPlatformBrowser } from '@angular/common';
import { Injectable, OnDestroy, PLATFORM_ID, effect, inject, signal } from '@angular/core';
import type { HubConnection } from '@microsoft/signalr';
import { Observable, Subject } from 'rxjs';
import { DeliveryOfferDto } from '../models/api.models';
import { AuthService } from './auth.service';

export interface DeliveryOfferClosedEvent {
  offerId: string;
}

export interface DispatchAlertEvent {
  orderId: string;
  reason: string;
}

@Injectable({ providedIn: 'root' })
export class DispatchRealtimeService implements OnDestroy {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly auth = inject(AuthService);

  private readonly offerReceivedSubject = new Subject<DeliveryOfferDto>();
  private readonly offerClosedSubject = new Subject<DeliveryOfferClosedEvent>();
  private readonly dispatchAlertSubject = new Subject<DispatchAlertEvent>();

  private connection: HubConnection | null = null;
  private startPromise: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  readonly connected = signal(false);
  readonly offerReceived$: Observable<DeliveryOfferDto> = this.offerReceivedSubject.asObservable();
  readonly offerClosed$: Observable<DeliveryOfferClosedEvent> =
    this.offerClosedSubject.asObservable();
  readonly dispatchAlert$: Observable<DispatchAlertEvent> =
    this.dispatchAlertSubject.asObservable();

  constructor() {
    effect(() => {
      if (!this.auth.isAuthenticated()) {
        void this.disconnect();
      }
    });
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

  async streamLocation(
    latitude: number,
    longitude: number,
    heading?: number | null,
    speed?: number | null,
  ): Promise<boolean> {
    if (!isPlatformBrowser(this.platformId) || !this.auth.isAuthenticated()) {
      return false;
    }

    await this.ensureConnected();
    if (!this.connection || !this.connected()) {
      return false;
    }

    try {
      await this.connection.invoke('UpdateLocation', {
        latitude,
        longitude,
        heading: heading ?? null,
        speed: speed ?? null,
        recordedAt: new Date().toISOString(),
      });
      return true;
    } catch {
      return false;
    }
  }

  playAlertChime(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const AudioCtx =
        globalThis.AudioContext ||
        (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.setValueAtTime(1174.66, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
      setTimeout(() => void ctx.close(), 500);
    } catch {
      // Ignore browser autoplay restrictions
    }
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
    this.offerReceivedSubject.complete();
    this.offerClosedSubject.complete();
    this.dispatchAlertSubject.complete();
  }

  private async initAndStart(): Promise<void> {
    try {
      const signalR = await import('@microsoft/signalr');
      if (this.destroyed || !this.auth.isAuthenticated()) return;

      if (!this.connection) {
        const hub = new signalR.HubConnectionBuilder()
          .withUrl('/hubs/dispatch', {
            accessTokenFactory: () => this.auth.getFreshAccessToken(),
            withCredentials: true,
          })
          .withAutomaticReconnect([0, 1500, 3000, 5000, 10000, 20000])
          .configureLogging(signalR.LogLevel.Warning)
          .build();

        hub.on('DeliveryOfferReceived', (payload: DeliveryOfferDto) => {
          if (payload?.offerId) {
            this.offerReceivedSubject.next(payload);
          }
        });

        hub.on('DeliveryOfferClosed', (payload: DeliveryOfferClosedEvent) => {
          if (payload?.offerId) {
            this.offerClosedSubject.next(payload);
          }
        });

        hub.on('DispatchAlert', (payload: DispatchAlertEvent) => {
          if (payload?.orderId) {
            this.dispatchAlertSubject.next(payload);
          }
        });

        hub.onreconnecting(() => this.connected.set(false));
        hub.onreconnected(() => this.connected.set(true));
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
