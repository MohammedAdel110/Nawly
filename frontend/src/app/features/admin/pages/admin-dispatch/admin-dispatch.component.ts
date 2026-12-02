import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize, forkJoin } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  CourierProfileDto,
  DeliveryDto,
  DeliveryStatus,
} from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import {
  DispatchAlertEvent,
  DispatchRealtimeService,
} from '../../../../core/services/dispatch-realtime.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';
import { deliveryStatusMeta, formatDateTime } from '../../utils/admin-format.util';

const DELIVERY_STATUSES: readonly DeliveryStatus[] = [
  'Unassigned',
  'Offered',
  'Assigned',
  'AtStore',
  'PickedUp',
  'AtCustomer',
  'Delivered',
  'Failed',
  'Cancelled',
];

@Component({
  selector: 'nawly-admin-dispatch',
  standalone: true,
  imports: [FormsModule, RouterLink, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="مراقبة التوصيل والموجات الحية"
      titleEn="Live Dispatch & Wave Monitor"
      subtitleAr="متابعة مهام التوصيل الجارية وإسناد المناديب المعتمدين يدوياً عند الحاجة."
      subtitleEn="Monitor active deliveries across Nawa and manually assign or reassign approved couriers."
    >
      <button
        shellActions
        type="button"
        class="nawly-btn-outline"
        [disabled]="loading()"
        (click)="loadAll()"
      >
        <span class="material-symbols-outlined text-lg" aria-hidden="true">refresh</span>
        <span>{{ i18n.pick('تحديث التوزيع', 'Refresh Dispatch') }}</span>
      </button>

      <!-- Live Escalation Alerts -->
      @if (liveAlerts().length > 0) {
        <section class="space-y-2" role="region" aria-live="polite">
          @for (alert of liveAlerts(); track alert.orderId) {
            <div class="nawly-banner-error flex items-center justify-between gap-3">
              <div class="flex items-center gap-2 min-w-0">
                <span class="material-symbols-outlined shrink-0" aria-hidden="true">warning</span>
                <span class="text-xs sm:text-sm font-semibold">{{ alert.reason }}</span>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <a [routerLink]="['/admin/orders', alert.orderId]" class="text-xs font-label font-bold underline">
                  {{ i18n.pick('فتح الطلب', 'Open Order') }}
                </a>
                <button type="button" class="text-xs opacity-75 hover:opacity-100 cursor-pointer" (click)="dismissAlert(alert.orderId)">✕</button>
              </div>
            </div>
          }
        </section>
      }

      <!-- Filters -->
      <section class="nawly-card p-4 sm:p-5">
        <form (ngSubmit)="applyFilters()" class="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div class="md:col-span-6">
            <label for="dispatchSearch" class="nawly-label">
              {{ i18n.pick('بحث برقم الطلب أو اسم المندوب', 'Search order # or courier') }}
            </label>
            <input
              id="dispatchSearch"
              name="dispatchSearch"
              type="search"
              class="nawly-input"
              [(ngModel)]="searchQuery"
              [placeholder]="i18n.pick('مثال: NW-1002...', 'e.g. NW-1002...')"
            />
          </div>
          <div class="md:col-span-4">
            <label for="deliveryStatus" class="nawly-label">
              {{ i18n.pick('حالة التوصيل', 'Delivery Status') }}
            </label>
            <select
              id="deliveryStatus"
              name="deliveryStatus"
              class="nawly-select"
              [(ngModel)]="statusFilter"
              (ngModelChange)="applyFilters()"
            >
              <option value="">{{ i18n.pick('كل حالات التوصيل', 'All Delivery Statuses') }}</option>
              @for (st of statuses; track st) {
                <option [value]="st">{{ i18n.pick(delivBadge(st).ar, delivBadge(st).en) }}</option>
              }
            </select>
          </div>
          <div class="md:col-span-2">
            <button type="submit" class="nawly-btn-primary w-full">
              <span class="material-symbols-outlined text-lg" aria-hidden="true">filter_alt</span>
              <span>{{ i18n.pick('تصفية', 'Filter') }}</span>
            </button>
          </div>
        </form>
      </section>

      @if (loading()) {
        <div class="space-y-3">
          @for (n of [1, 2, 3, 4]; track n) {
            <div class="nawly-skeleton h-28 w-full rounded-2xl"></div>
          }
        </div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-card p-6 space-y-4">
          <div class="nawly-banner-error" role="alert">
            <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
            <span>{{ err }}</span>
          </div>
          <button type="button" class="nawly-btn-primary" (click)="loadAll()">
            {{ i18n.dict().retry }}
          </button>
        </div>
      } @else if (deliveries().length === 0) {
        <div class="nawly-card p-10 text-center space-y-2">
          <span class="material-symbols-outlined text-4xl text-slate-400" aria-hidden="true">local_shipping</span>
          <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
            {{ i18n.pick('لا توجد مهام توصيل حالياً', 'No deliveries match current filter') }}
          </h3>
        </div>
      } @else {
        <div class="grid grid-cols-1 gap-4">
          @for (del of deliveries(); track del.id) {
            <div class="nawly-card p-5 space-y-4">
              <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div class="space-y-1.5">
                  <div class="flex flex-wrap items-center gap-2.5">
                    <a
                      [routerLink]="['/admin/orders', del.orderId]"
                      class="text-lg font-code font-bold text-[#0F1D33] hover:text-[#E84E0F] underline decoration-dotted ltr-num"
                    >
                      #{{ del.orderNumber }}
                    </a>
                    <span
                      class="inline-flex items-center px-3 py-1 rounded-full text-xs font-label font-bold border"
                      [class]="delivBadge(del.status).classes"
                    >
                      {{ i18n.pick(delivBadge(del.status).ar, delivBadge(del.status).en) }}
                    </span>
                    <span class="text-xs text-slate-500 ltr-num">
                      {{ del.distanceKm }} km •
                      {{ i18n.pick('أجر المندوب:', 'Payout:') }} {{ i18n.formatEgp(del.courierPayout) }}
                    </span>
                    @if (del.codAmount > 0) {
                      <span class="px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-xs font-bold nawly-price">
                        COD: {{ i18n.formatEgp(del.codAmount) }}
                      </span>
                    }
                  </div>

                  <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                    @if (del.storeName || del.storeNameAr) {
                      <span>
                        <strong>{{ i18n.pick('المتجر:', 'Store:') }}</strong>
                        {{ i18n.pick(del.storeNameAr, del.storeName) }}
                      </span>
                    }
                    @if (del.areaName || del.deliveryAddress) {
                      <span>
                        <strong>{{ i18n.pick('الوجهة:', 'Drop-off:') }}</strong>
                        {{ del.areaName }} {{ del.deliveryAddress ? '— ' + del.deliveryAddress : '' }}
                      </span>
                    }
                    <span>
                      <strong>{{ i18n.pick('المندوب الحالي:', 'Courier:') }}</strong>
                      {{ del.courierName || i18n.pick('غير معيّن', 'Unassigned') }}
                      @if (del.courierPhone) {
                        <span class="font-code ltr-num">({{ del.courierPhone }})</span>
                      }
                    </span>
                    @if (del.assignedAt) {
                      <span class="ltr-num text-slate-500">{{ fmtDate(del.assignedAt) }}</span>
                    }
                  </div>
                </div>

                @if (del.status !== 'Delivered' && del.status !== 'Cancelled') {
                  <div class="shrink-0">
                    <button
                      type="button"
                      class="nawly-btn-dark !min-h-[42px] !py-2 !px-4 !text-xs"
                      (click)="openAssignPanel(del)"
                    >
                      <span class="material-symbols-outlined text-base" aria-hidden="true">person_pin_circle</span>
                      <span>
                        {{
                          del.courierId
                            ? i18n.pick('إعادة تعيين مندوب', 'Reassign Courier')
                            : i18n.pick('إسناد لمندوب يدوياً', 'Assign Courier Manually')
                        }}
                      </span>
                    </button>
                  </div>
                }
              </div>

              <!-- Inline Manual Assignment Form -->
              @if (activeDeliveryId() === del.id) {
                <form
                  (ngSubmit)="submitAssignment(del.id)"
                  class="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3"
                >
                  @if (assignError(); as aErr) {
                    <div class="nawly-banner-error" role="alert">
                      <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
                      <span>{{ aErr }}</span>
                    </div>
                  }
                  <div class="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                    <div class="md:col-span-5">
                      <label [for]="'courierSelect-' + del.id" class="nawly-label">
                        {{ i18n.pick('اختر المندوب المعتمد', 'Select Approved Courier') }}
                      </label>
                      <select
                        [id]="'courierSelect-' + del.id"
                        name="selectedCourierId"
                        class="nawly-select"
                        [(ngModel)]="selectedCourierId"
                        required
                      >
                        <option value="">{{ i18n.pick('-- اختر مندوباً --', '-- Choose courier --') }}</option>
                        @for (c of couriers(); track c.id) {
                          <option [value]="c.id">
                            {{ c.fullName }} ({{ c.isOnline ? i18n.pick('متصل', 'Online') : i18n.pick('غير متصل', 'Offline') }} • {{ c.vehicleType }})
                          </option>
                        }
                      </select>
                    </div>
                    <div class="md:col-span-5">
                      <label [for]="'assignReason-' + del.id" class="nawly-label">
                        {{ i18n.pick('سبب التعيين اليدوي', 'Assignment Reason') }}
                      </label>
                      <input
                        [id]="'assignReason-' + del.id"
                        name="assignReason"
                        type="text"
                        class="nawly-input"
                        [(ngModel)]="assignReason"
                        required
                        [placeholder]="i18n.pick('مثال: تسريع توصيل طلب متأخر...', 'e.g. Urgent SLA dispatch override...')"
                      />
                    </div>
                    <div class="md:col-span-2 flex gap-2">
                      <button
                        type="submit"
                        class="nawly-btn-primary flex-1 !px-3"
                        [disabled]="assigning() || !selectedCourierId || !assignReason.trim()"
                      >
                        {{ assigning() ? i18n.dict().loading : i18n.pick('تأكيد', 'Assign') }}
                      </button>
                      <button
                        type="button"
                        class="nawly-btn-outline !px-3"
                        (click)="activeDeliveryId.set(null)"
                      >
                        {{ i18n.dict().cancel }}
                      </button>
                    </div>
                  </div>
                </form>
              }
            </div>
          }
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminDispatchComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  protected readonly i18n = inject(I18nService);
  private readonly adminApi = inject(AdminApiService);
  private readonly dispatchRealtime = inject(DispatchRealtimeService);
  private readonly toast = inject(ToastService);

  protected readonly statuses = DELIVERY_STATUSES;
  protected readonly delivBadge = deliveryStatusMeta;

  protected searchQuery = '';
  protected statusFilter: DeliveryStatus | '' = '';

  protected readonly deliveries = signal<DeliveryDto[]>([]);
  protected readonly couriers = signal<CourierProfileDto[]>([]);
  protected readonly liveAlerts = signal<DispatchAlertEvent[]>([]);
  protected readonly loading = signal(true);
  protected readonly errorMsg = signal<string | null>(null);

  protected readonly activeDeliveryId = signal<string | null>(null);
  protected selectedCourierId = '';
  protected assignReason = '';
  protected readonly assigning = signal(false);
  protected readonly assignError = signal<string | null>(null);

  ngOnInit(): void {
    this.loadAll();
    void this.dispatchRealtime.ensureConnected();

    this.dispatchRealtime.dispatchAlert$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((alert) => {
        this.liveAlerts.update((prev) => [
          alert,
          ...prev.filter((a) => a.orderId !== alert.orderId),
        ].slice(0, 5));
        this.dispatchRealtime.playAlertChime();
        this.loadDeliveriesOnly();
      });
  }

  protected dismissAlert(orderId: string): void {
    this.liveAlerts.update((prev) => prev.filter((a) => a.orderId !== orderId));
  }

  protected fmtDate(iso: string | null | undefined): string {
    return formatDateTime(iso, this.i18n.locale());
  }

  protected applyFilters(): void {
    this.loadDeliveriesOnly();
  }

  protected loadAll(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    forkJoin({
      deliveries: this.adminApi.getDeliveries({
        search: this.searchQuery || null,
        status: this.statusFilter || null,
        pageIndex: 1,
        pageSize: 40,
      }),
      couriers: this.adminApi.getCouriers({ status: 'Approved', pageSize: 50 }),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ deliveries, couriers }) => {
          this.deliveries.set(deliveries.data ?? []);
          this.couriers.set(couriers.data ?? []);
        },
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  private loadDeliveriesOnly(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getDeliveries({
        search: this.searchQuery || null,
        status: this.statusFilter || null,
        pageIndex: 1,
        pageSize: 40,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => this.deliveries.set(res.data ?? []),
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected openAssignPanel(del: DeliveryDto): void {
    this.activeDeliveryId.set(del.id);
    this.selectedCourierId = del.courierId ?? '';
    this.assignReason = '';
    this.assignError.set(null);
  }

  protected submitAssignment(deliveryId: string): void {
    if (!this.selectedCourierId || !this.assignReason.trim()) return;
    this.assigning.set(true);
    this.assignError.set(null);
    this.adminApi
      .assignCourierManually(deliveryId, {
        courierId: this.selectedCourierId,
        reason: this.assignReason.trim(),
      })
      .pipe(finalize(() => this.assigning.set(false)))
      .subscribe({
        next: (updated) => {
          this.deliveries.update((list) =>
            list.map((d) => (d.id === updated.id ? updated : d)),
          );
          this.activeDeliveryId.set(null);
          this.toast.success(
            this.i18n.pick('تم إسناد المندوب بنجاح.', 'Courier assigned successfully.'),
          );
        },
        error: (err) => this.assignError.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
