import { Component, DestroyRef, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  CourierProfileDto,
  DeliveryDto,
  DeliveryOfferDto,
  DeliveryStatus,
} from '../../../../core/models/api.models';
import { CourierPortalService } from '../../../../core/services/courier-portal.service';
import { DispatchRealtimeService } from '../../../../core/services/dispatch-realtime.service';
import { ToastService } from '../../../../core/services/toast.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyCourierShellComponent } from '../../components/courier-shell/nawly-courier-shell.component';

@Component({
  selector: 'nawly-courier-duty-board',
  standalone: true,
  imports: [RouterLink, NawlyCourierShellComponent],
  template: `
    <nawly-courier-shell [profile]="profile()">
      <div class="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        @if (apiError(); as err) {
          <div class="nawly-card p-6 sm:p-8 max-w-xl mx-auto space-y-4">
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
              <span>{{ err.message }}</span>
            </div>
            <div class="flex flex-wrap gap-3">
              <button type="button" class="nawly-btn-primary" (click)="loadAll()">
                {{ i18n.dict().retry }}
              </button>
              <a routerLink="/courier/status" class="nawly-btn-outline">
                {{ i18n.pick('عرض حالة الحساب', 'Check Account Status') }}
              </a>
            </div>
          </div>
        } @else if (loading()) {
          <div class="nawly-skeleton h-40 w-full rounded-3xl"></div>
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div class="nawly-skeleton h-64 rounded-2xl"></div>
            <div class="nawly-skeleton h-64 rounded-2xl"></div>
          </div>
        } @else if (profile(); as cp) {
          <!-- Courier Status & Duty Switch Banner -->
          <section class="nawly-partner-mesh rounded-3xl p-6 sm:p-8 text-white shadow-xl flex flex-col lg:flex-row lg:items-center justify-between gap-6 relative overflow-hidden">
            <div class="nawly-subtle-grid absolute inset-0 opacity-35 pointer-events-none"></div>
            <div class="relative z-10 space-y-2.5">
              <div class="flex flex-wrap items-center gap-2">
                <span
                  class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-label font-bold border"
                  [class.bg-emerald-500/20]="cp.isOnline"
                  [class.text-emerald-200]="cp.isOnline"
                  [class.border-emerald-400/35]="cp.isOnline"
                  [class.bg-white/10]="!cp.isOnline"
                  [class.text-slate-200]="!cp.isOnline"
                  [class.border-white/20]="!cp.isOnline"
                >
                  <span
                    class="w-2 h-2 rounded-full"
                    [class.bg-emerald-400]="cp.isOnline"
                    [class.bg-slate-400]="!cp.isOnline"
                  ></span>
                  <span>
                    {{ cp.isOnline ? i18n.pick('متاح لاستقبال طلبات التوصيل', 'On Duty — Accepting Offers') : i18n.pick('غير متصل حالياً', 'Off Duty') }}
                  </span>
                </span>

                <span class="px-3 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-label font-semibold text-amber-200">
                  {{ i18n.pick('عهدة الكاش:', 'Cash on hand:') }}
                  <strong class="nawly-price ms-1">{{ i18n.formatEgp(cp.cashOnHand) }}</strong>
                </span>
              </div>

              <h1 class="text-2xl sm:text-3xl font-headline font-bold text-white">
                {{ i18n.pick('أهلاً كابتن', 'Welcome Captain') }} {{ cp.fullName }}
              </h1>
              <p class="text-sm text-slate-300">
                {{
                  i18n.pick(
                    'فعّل حالة التواجد وحدّث موقعك الجغرافي لاستقبال عروض التوصيل داخل قرية نوى.',
                    'Switch online and ping your GPS coordinates to receive Nawa delivery waves.'
                  )
                }}
              </p>
            </div>

            <div class="relative z-10 flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                [disabled]="togglingOnline()"
                (click)="toggleOnline(!cp.isOnline)"
                class="min-h-[48px] px-5 py-2.5 rounded-xl text-sm font-label font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-55 transition-colors shadow-md"
                [class.bg-emerald-500]="!cp.isOnline"
                [class.hover:bg-emerald-600]="!cp.isOnline"
                [class.text-white]="!cp.isOnline"
                [class.bg-rose-500/25]="cp.isOnline"
                [class.border]="cp.isOnline"
                [class.border-rose-400/50]="cp.isOnline"
                [class.text-rose-100]="cp.isOnline"
                [class.hover:bg-rose-500/35]="cp.isOnline"
              >
                <span class="material-symbols-outlined text-lg" aria-hidden="true">
                  {{ cp.isOnline ? 'power_settings_new' : 'sensors' }}
                </span>
                <span>
                  {{
                    togglingOnline()
                      ? i18n.dict().loading
                      : cp.isOnline
                        ? i18n.pick('إنهاء الوردية (أوفلاين)', 'Go Offline')
                        : i18n.pick('بدء العمل الآن (أونلاين)', 'Go Online Now')
                  }}
                </span>
              </button>

              <button
                type="button"
                [disabled]="updatingLocation()"
                (click)="pingGpsLocation()"
                class="min-h-[48px] px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs sm:text-sm font-label font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-55 transition-colors"
              >
                <span class="material-symbols-outlined text-lg text-amber-300" aria-hidden="true">my_location</span>
                <span>{{ updatingLocation() ? i18n.dict().loading : i18n.pick('تحديث موقعي', 'Ping GPS') }}</span>
              </button>

              <button
                type="button"
                (click)="loadAll()"
                class="w-12 h-12 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
                [attr.aria-label]="i18n.pick('تحديث', 'Refresh')"
              >
                <span class="material-symbols-outlined" aria-hidden="true">refresh</span>
              </button>
            </div>
          </section>

          @if (gpsWarning(); as gpsMsg) {
            <div class="nawly-banner-warning" role="alert">
              <span class="material-symbols-outlined shrink-0" aria-hidden="true">location_off</span>
              <span>{{ gpsMsg }}</span>
            </div>
          }

          <!-- Active Delivery Card -->
          @if (activeDelivery(); as active) {
            <section class="nawly-card border-2 border-light-primary p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div class="space-y-1.5">
                <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-light-primary-container text-light-primary text-xs font-label font-bold">
                  <span class="material-symbols-outlined text-sm" aria-hidden="true">local_shipping</span>
                  <span>{{ i18n.pick('توصيلة نشطة الآن', 'Active Delivery In Progress') }}</span>
                  <span class="font-code">#{{ active.orderNumber }}</span>
                </div>
                <h2 class="text-xl font-headline font-bold text-slate-900">
                  {{ active.storeNameAr || active.storeName || i18n.pick('طلب جاهز للتوصيل', 'Assigned Delivery') }}
                  @if (active.areaName) {
                    <span class="text-slate-500 font-normal text-sm mx-1">→ {{ active.areaName }}</span>
                  }
                </h2>
                <p class="text-xs text-slate-600">
                  {{ i18n.pick('الحالة الحالية:', 'Status:') }}
                  <strong class="text-slate-900 ms-1">{{ deliveryStatusLabel(active.status) }}</strong>
                  @if (active.codAmount > 0) {
                    <span class="mx-2 text-slate-300">|</span>
                    <span>
                      {{ i18n.pick('تحصيل كاش:', 'COD Collect:') }}
                      <strong class="text-emerald-700 nawly-price ms-1">{{ i18n.formatEgp(active.codAmount) }}</strong>
                    </span>
                  }
                </p>
              </div>

              <a [routerLink]="['/courier/deliveries', active.id]" class="nawly-btn-primary shrink-0">
                <span class="material-symbols-outlined text-lg" aria-hidden="true">route</span>
                <span>{{ i18n.pick('متابعة خطوات التسليم', 'Open Delivery Stepper') }}</span>
              </a>
            </section>
          }

          <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <!-- Pending Delivery Offers (7/12) -->
            <section class="lg:col-span-7 nawly-card p-6 space-y-4">
              <div class="flex items-center justify-between pb-3 border-b border-slate-100">
                <h2 class="text-lg font-headline font-bold text-slate-900 flex items-center gap-2">
                  <span class="material-symbols-outlined text-light-primary" aria-hidden="true">notifications_active</span>
                  <span>{{ i18n.pick('عروض التوصيل المتاحة الآن', 'Incoming Delivery Offers') }}</span>
                </h2>
                <span class="px-2.5 py-0.5 rounded-full bg-light-primary-container text-light-primary text-xs font-code font-bold ltr-num">
                  {{ offers().length }}
                </span>
              </div>

              @if (offers().length === 0) {
                <div class="py-10 text-center space-y-2">
                  <span class="material-symbols-outlined text-4xl text-slate-300" aria-hidden="true">explore</span>
                  <p class="text-sm font-label font-bold text-slate-700">
                    {{ i18n.pick('لا توجد عروض توصيل في انتظارك حالياً.', 'No pending delivery offers right now.') }}
                  </p>
                  <p class="text-xs text-slate-500">
                    {{
                      i18n.pick(
                        'تأكد من تفعيل وضع الأونلاين وتحديث موقعك لتظهر لك أقرب الطلبات فوراً.',
                        'Stay online and ping your location to receive nearby offers.'
                      )
                    }}
                  </p>
                </div>
              } @else {
                <div class="space-y-4">
                  @for (offer of offers(); track offer.offerId) {
                    <article class="rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3 hover:border-light-primary/60 transition-colors">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <span class="font-code text-xs font-bold text-light-primary">#{{ offer.orderNumber }}</span>
                        <span class="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-headline font-bold nawly-price">
                          + {{ i18n.formatEgp(offer.courierPayout) }}
                        </span>
                      </div>

                      <div>
                        <h3 class="font-headline font-bold text-slate-900">
                          {{ i18n.pick(offer.storeNameAr, offer.storeName) }}
                        </h3>
                        <p class="text-xs text-slate-600 mt-0.5">
                          {{ offer.storeAddress }} → {{ offer.areaName }} ({{ offer.deliveryAddressSummary }})
                        </p>
                      </div>

                      <div class="flex flex-wrap items-center gap-4 text-xs text-slate-500">
                        <span class="ltr-num">{{ offer.estimatedDistanceKm.toFixed(1) }} {{ i18n.pick('كم', 'km') }}</span>
                        @if (offer.codAmount > 0) {
                          <span class="nawly-price text-slate-800 font-bold">
                            {{ i18n.pick('كاش:', 'COD:') }} {{ i18n.formatEgp(offer.codAmount) }}
                          </span>
                        }
                      </div>

                      <div class="flex flex-wrap gap-2.5 pt-2">
                        <button
                          type="button"
                          [disabled]="actingOfferId() === offer.offerId"
                          (click)="acceptOffer(offer)"
                          class="nawly-btn-primary text-xs flex-1"
                        >
                          <span class="material-symbols-outlined text-base" aria-hidden="true">check_circle</span>
                          <span>{{ i18n.pick('قبول التوصيل', 'Accept Offer') }}</span>
                        </button>
                        <button
                          type="button"
                          [disabled]="actingOfferId() === offer.offerId"
                          (click)="declineOffer(offer)"
                          class="nawly-btn-outline text-xs"
                        >
                          <span>{{ i18n.pick('تخطي', 'Decline') }}</span>
                        </button>
                      </div>
                    </article>
                  }
                </div>
              }
            </section>

            <!-- Recent Deliveries (5/12) -->
            <section class="lg:col-span-5 nawly-card p-6 space-y-4">
              <div class="flex items-center justify-between pb-3 border-b border-slate-100">
                <h2 class="text-lg font-headline font-bold text-slate-900">
                  {{ i18n.pick('سجل رحلاتي الأخيرة', 'Recent Deliveries') }}
                </h2>
                <a routerLink="/courier/earnings" class="text-xs font-label font-bold text-light-primary hover:underline">
                  {{ i18n.pick('الأرباح', 'Earnings') }}
                </a>
              </div>

              @if (recentDeliveries().length === 0) {
                <p class="py-8 text-center text-sm text-slate-500">
                  {{ i18n.pick('لم تقم بتسليم طلبات بعد.', 'No completed deliveries yet.') }}
                </p>
              } @else {
                <ul class="divide-y divide-slate-100">
                  @for (del of recentDeliveries(); track del.id) {
                    <li class="py-3 flex items-center justify-between gap-3">
                      <div class="min-w-0">
                        <p class="text-sm font-headline font-bold text-slate-900 truncate">
                          #{{ del.orderNumber }} — {{ del.storeNameAr || del.storeName || i18n.pick('توصيلة', 'Delivery') }}
                        </p>
                        <p class="text-xs text-slate-500">{{ deliveryStatusLabel(del.status) }}</p>
                      </div>
                      <a
                        [routerLink]="['/courier/deliveries', del.id]"
                        class="text-xs font-label font-bold text-light-primary hover:underline shrink-0"
                      >
                        {{ i18n.pick('عرض', 'View') }}
                      </a>
                    </li>
                  }
                </ul>
              }
            </section>
          </div>
        }
      </div>
    </nawly-courier-shell>
  `,
})
export class CourierDutyBoardComponent implements OnInit, OnDestroy {
  private readonly destroyRef = inject(DestroyRef);
  private readonly courierApi = inject(CourierPortalService);
  private readonly dispatchRealtime = inject(DispatchRealtimeService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  protected readonly i18n = inject(I18nService);

  protected readonly profile = signal<CourierProfileDto | null>(null);
  protected readonly activeDelivery = signal<DeliveryDto | null>(null);
  protected readonly offers = signal<DeliveryOfferDto[]>([]);
  protected readonly recentDeliveries = signal<DeliveryDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly togglingOnline = signal(false);
  protected readonly updatingLocation = signal(false);
  protected readonly actingOfferId = signal<string | null>(null);
  protected readonly apiError = signal<ParsedApiError | null>(null);
  protected readonly gpsWarning = signal<string | null>(null);

  private geoWatchId: number | null = null;
  private lastStreamedAtMs = 0;

  ngOnInit(): void {
    this.loadAll();
    void this.dispatchRealtime.ensureConnected();

    this.dispatchRealtime.offerReceived$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((incoming) => {
        this.offers.update((list) =>
          list.some((o) => o.offerId === incoming.offerId) ? list : [incoming, ...list],
        );
        this.dispatchRealtime.playAlertChime();
        this.toast.info(
          this.i18n.pick(
            `عرض توصيل جديد #${incoming.orderNumber} (+${this.i18n.formatEgp(incoming.courierPayout)})`,
            `New delivery offer #${incoming.orderNumber} (+${this.i18n.formatEgp(incoming.courierPayout)})`,
          ),
        );
      });

    this.dispatchRealtime.offerClosed$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ offerId }) => {
        this.offers.update((list) => list.filter((o) => o.offerId !== offerId));
      });
  }

  ngOnDestroy(): void {
    this.stopGpsWatch();
  }

  protected loadAll(): void {
    this.loading.set(true);
    this.apiError.set(null);

    forkJoin({
      profile: this.courierApi.getProfile(),
      active: this.courierApi.getActiveDelivery().pipe(catchError(() => of(null))),
      offers: this.courierApi.getPendingOffers().pipe(catchError(() => of([] as DeliveryOfferDto[]))),
      history: this.courierApi
        .getMyDeliveries(1, 8)
        .pipe(catchError(() => of({ pageIndex: 1, pageSize: 8, totalCount: 0, data: [] as DeliveryDto[] }))),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ profile, active, offers, history }) => {
          this.profile.set(profile);
          this.activeDelivery.set(active);
          this.offers.set(offers ?? []);
          this.recentDeliveries.set(history.data ?? []);
          if (profile.isOnline) {
            this.startGpsWatch();
          } else {
            this.stopGpsWatch();
          }
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  protected toggleOnline(goOnline: boolean): void {
    this.togglingOnline.set(true);
    this.courierApi
      .toggleOnline(goOnline)
      .pipe(finalize(() => this.togglingOnline.set(false)))
      .subscribe({
        next: (updated) => {
          this.profile.set(updated);
          this.toast.success(
            updated.isOnline
              ? this.i18n.pick('أنت الآن أونلاين وتستقبل عروض التوصيل.', 'You are now online!')
              : this.i18n.pick('تم إنهاء الوردية وأنت الآن أوفلاين.', 'You are now offline.'),
          );
          if (updated.isOnline) {
            void this.dispatchRealtime.ensureConnected();
            this.startGpsWatch();
            this.pingGpsLocation(true);
          } else {
            this.stopGpsWatch();
          }
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected pingGpsLocation(silent = false): void {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      const msg = this.i18n.pick(
        'متصفحك لا يدعم تحديد الموقع الجغرافي (GPS). يرجى فتح البوابة من هاتف مفعل به الموقع.',
        'Browser geolocation is unavailable on this device. Enable GPS permissions to receive dispatch offers.',
      );
      this.gpsWarning.set(msg);
      if (!silent) this.toast.error(msg);
      return;
    }

    this.updatingLocation.set(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this.gpsWarning.set(null);
        this.pushCoords(pos.coords.latitude, pos.coords.longitude, pos.coords.heading, pos.coords.speed, silent);
      },
      () => {
        this.updatingLocation.set(false);
        const msg = this.i18n.pick(
          'تعذر قراءة موقعك الجغرافي. يرجى السماح بصلاحية الموقع (GPS) لاستقبال عروض التوصيل القريبة.',
          'Location permission denied or GPS signal unavailable. Please enable location access to receive offers.',
        );
        this.gpsWarning.set(msg);
        if (!silent) this.toast.error(msg);
      },
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 10000 },
    );
  }

  private startGpsWatch(): void {
    if (this.geoWatchId !== null || typeof navigator === 'undefined' || !navigator.geolocation) {
      return;
    }

    this.geoWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        this.gpsWarning.set(null);
        const now = Date.now();
        if (now - this.lastStreamedAtMs < 15000) {
          return;
        }
        this.lastStreamedAtMs = now;
        void this.streamOrPostCoords(
          pos.coords.latitude,
          pos.coords.longitude,
          pos.coords.heading,
          pos.coords.speed,
        );
      },
      () => {
        this.gpsWarning.set(
          this.i18n.pick(
            'خدمة الموقع الجغرافي (GPS) متوقفة. فعّل الموقع لاستمرار استقبال الطلبات.',
            'GPS tracking paused or permission denied. Enable location services while on duty.',
          ),
        );
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 10000 },
    );
  }

  private stopGpsWatch(): void {
    if (this.geoWatchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(this.geoWatchId);
      this.geoWatchId = null;
    }
  }

  private async streamOrPostCoords(
    lat: number,
    lng: number,
    heading?: number | null,
    speed?: number | null,
  ): Promise<void> {
    const streamed = await this.dispatchRealtime.streamLocation(lat, lng, heading, speed);
    if (!streamed) {
      this.courierApi.updateLocation(lat, lng).subscribe({ error: () => {} });
    }
  }

  private pushCoords(
    lat: number,
    lng: number,
    heading: number | null,
    speed: number | null,
    silent: boolean,
  ): void {
    this.lastStreamedAtMs = Date.now();
    this.courierApi
      .updateLocation(lat, lng)
      .pipe(finalize(() => this.updatingLocation.set(false)))
      .subscribe({
        next: () => {
          void this.dispatchRealtime.streamLocation(lat, lng, heading, speed);
          if (!silent) {
            this.toast.success(
              this.i18n.pick('تم تحديث إحداثيات موقعك بنجاح.', 'GPS location updated.'),
            );
          }
        },
        error: (err: unknown) => {
          if (!silent) {
            this.toast.error(parseHttpError(err, this.i18n.locale()).message);
          }
        },
      });
  }

  protected acceptOffer(offer: DeliveryOfferDto): void {
    this.actingOfferId.set(offer.offerId);
    this.courierApi
      .acceptOffer(offer.offerId)
      .pipe(finalize(() => this.actingOfferId.set(null)))
      .subscribe({
        next: (delivery) => {
          this.toast.success(
            this.i18n.pick(
              `تم قبول التوصيلة #${delivery.orderNumber}! توجه الآن لاستلام الطلب من المتجر.`,
              `Accepted delivery #${delivery.orderNumber}! Head to the store for pickup.`,
            ),
          );
          void this.router.navigate(['/courier/deliveries', delivery.id]);
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
          this.loadAll();
        },
      });
  }

  protected declineOffer(offer: DeliveryOfferDto): void {
    this.actingOfferId.set(offer.offerId);
    this.courierApi
      .declineOffer(offer.offerId)
      .pipe(finalize(() => this.actingOfferId.set(null)))
      .subscribe({
        next: () => {
          this.offers.update((list) => list.filter((o) => o.offerId !== offer.offerId));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected deliveryStatusLabel(status: DeliveryStatus): string {
    switch (status) {
      case 'Assigned':
        return this.i18n.pick('متجه إلى المتجر', 'Assigned — Go to Store');
      case 'AtStore':
        return this.i18n.pick('وصل للمتجر', 'At Store');
      case 'PickedUp':
        return this.i18n.pick('في الطريق إلى العميل', 'On the way to customer');
      case 'AtCustomer':
        return this.i18n.pick('وصل لموقع العميل', 'Arrived at Customer');
      case 'Delivered':
        return this.i18n.pick('تم التسليم بنجاح', 'Delivered');
      case 'Failed':
        return this.i18n.pick('تعذر التسليم', 'Failed');
      case 'Cancelled':
        return this.i18n.pick('ملغى', 'Cancelled');
      default:
        return status;
    }
  }
}
