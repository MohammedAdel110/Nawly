import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { NotificationDto, NotificationType } from '../../../../core/models/api.models';
import { CustomerApiService } from '../../../../core/services/customer-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';

@Component({
  selector: 'nawly-notifications-center',
  standalone: true,
  imports: [CommonModule, RouterLink, NawlyAppShellPublicComponent],
  template: `
    <nawly-app-shell-public [brandBadge]="i18n.pick('مركز الإشعارات', 'Notifications')">
      <div class="mx-auto max-w-4xl w-full px-4 py-8 sm:px-6 lg:px-8 space-y-6">
        <!-- Breadcrumb -->
        <nav aria-label="Breadcrumb" class="flex items-center gap-2 text-xs font-label font-semibold text-slate-500">
          <a routerLink="/" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('الرئيسية', 'Home') }}
          </a>
          <span aria-hidden="true">/</span>
          <a routerLink="/account/profile" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('حسابي', 'My Account') }}
          </a>
          <span aria-hidden="true">/</span>
          <span class="text-slate-900 font-bold">
            {{ i18n.pick('مركز الإشعارات', 'Notifications Center') }}
          </span>
        </nav>

        <!-- Hero Header -->
        <header class="nawly-mesh-hero rounded-3xl p-6 sm:p-8 text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-5">
          <div class="space-y-1.5">
            <div class="flex items-center gap-2">
              <span class="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-label font-bold text-orange-200">
                <span class="material-symbols-outlined text-base" aria-hidden="true">notifications_active</span>
                <span>{{ i18n.pick('تنبيهات الطلبات والحساب', 'Order & Account Alerts') }}</span>
              </span>
              @if (customerApi.unreadNotificationsCount() > 0) {
                <span class="rounded-full bg-light-primary px-2.5 py-0.5 text-xs font-code font-bold text-white ltr-num">
                  {{ customerApi.unreadNotificationsCount() }}
                </span>
              }
            </div>
            <h1 class="text-2xl sm:text-3xl font-headline font-bold">
              {{ i18n.pick('مركز الإشعارات', 'Notifications Center') }}
            </h1>
            <p class="text-sm text-slate-300">
              {{
                i18n.pick(
                  'تابع تحديثات طلباتك، ردود الدعم الفني، وتنبيهات التوصيل بتوقيت القاهرة.',
                  'Track order updates, courier alerts, and support replies in real time.'
                )
              }}
            </p>
          </div>

          @if (customerApi.unreadNotificationsCount() > 0) {
            <button
              type="button"
              [disabled]="markingAll()"
              (click)="onMarkAllAsRead()"
              class="nawly-btn-outline bg-white/95 shrink-0"
            >
              <span class="material-symbols-outlined text-lg text-light-primary" aria-hidden="true">done_all</span>
              <span>
                {{
                  markingAll()
                    ? i18n.pick('جاري التحديد...', 'Marking...')
                    : i18n.pick('تحديد الكل كمقروء', 'Mark all as read')
                }}
              </span>
            </button>
          }
        </header>

        <!-- Filter Tabs -->
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="inline-flex rounded-2xl border border-slate-200 bg-white p-1 shadow-2xs gap-1" role="tablist">
            <button
              type="button"
              role="tab"
              [attr.aria-selected]="!unreadOnly()"
              (click)="setFilter(false)"
              class="min-h-[42px] rounded-xl px-4 py-2 text-xs sm:text-sm font-label font-bold transition-all cursor-pointer"
              [class.bg-light-primary]="!unreadOnly()"
              [class.text-white]="!unreadOnly()"
              [class.text-slate-600]="unreadOnly()"
            >
              {{ i18n.pick('جميع الإشعارات', 'All Notifications') }}
            </button>

            <button
              type="button"
              role="tab"
              [attr.aria-selected]="unreadOnly()"
              (click)="setFilter(true)"
              class="min-h-[42px] rounded-xl px-4 py-2 text-xs sm:text-sm font-label font-bold transition-all cursor-pointer inline-flex items-center gap-2"
              [class.bg-light-primary]="unreadOnly()"
              [class.text-white]="unreadOnly()"
              [class.text-slate-600]="!unreadOnly()"
            >
              <span>{{ i18n.pick('غير المقروءة فقط', 'Unread Only') }}</span>
              @if (customerApi.unreadNotificationsCount() > 0) {
                <span
                  class="rounded-full px-2 py-0.5 text-[11px] font-code font-bold ltr-num"
                  [class.bg-white/25]="unreadOnly()"
                  [class.text-white]="unreadOnly()"
                  [class.bg-light-primary-container]="!unreadOnly()"
                  [class.text-light-primary]="!unreadOnly()"
                >
                  {{ customerApi.unreadNotificationsCount() }}
                </span>
              }
            </button>
          </div>

          <button
            type="button"
            [disabled]="loading()"
            (click)="loadNotifications()"
            class="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-label font-bold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            <span class="material-symbols-outlined text-base" aria-hidden="true">refresh</span>
            <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
          </button>
        </div>

        @if (errorBanner()) {
          <div role="alert" class="nawly-banner-error justify-between">
            <div class="flex items-center gap-2">
              <span class="material-symbols-outlined text-lg shrink-0" aria-hidden="true">error</span>
              <span>{{ errorBanner() }}</span>
            </div>
            <button type="button" (click)="errorBanner.set(null)" class="text-xs font-bold hover:underline cursor-pointer">
              {{ i18n.dict().close }}
            </button>
          </div>
        }

        @if (loading()) {
          <div class="space-y-3">
            <div class="nawly-skeleton h-24 w-full rounded-2xl"></div>
            <div class="nawly-skeleton h-24 w-full rounded-2xl"></div>
            <div class="nawly-skeleton h-24 w-full rounded-2xl"></div>
          </div>
        } @else if (notifications().length === 0) {
          <section class="nawly-card p-10 text-center space-y-4">
            <div class="w-16 h-16 mx-auto rounded-full bg-light-primary-container text-light-primary flex items-center justify-center">
              <span class="material-symbols-outlined text-3xl" aria-hidden="true">notifications_off</span>
            </div>
            <h2 class="text-lg font-headline font-bold text-slate-900">
              {{
                unreadOnly()
                  ? i18n.pick('لا توجد إشعارات غير مقروءة', 'You are all caught up!')
                  : i18n.pick('لا توجد إشعارات حتى الآن', 'No notifications yet')
              }}
            </h2>
            <p class="text-sm text-slate-600 max-w-md mx-auto">
              {{
                i18n.pick(
                  'ستظهر هنا جميع تنبيهات حالة طلباتك وتحديثات التوصيل فور حدوثها.',
                  'Order confirmations, courier dispatches, and support messages will appear here.'
                )
              }}
            </p>
          </section>
        } @else {
          <ul class="space-y-3">
            @for (item of notifications(); track item.id) {
              <li>
                <div
                  role="button"
                  tabindex="0"
                  (click)="onOpenNotification(item)"
                  (keydown.enter)="onOpenNotification(item)"
                  class="nawly-card nawly-card-interactive p-4 sm:p-5 flex items-start gap-4 cursor-pointer"
                  [class.border-light-primary/40]="!item.isRead"
                  [class.bg-orange-50/35]="!item.isRead"
                >
                  <div
                    class="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0"
                    [class]="iconContainerClass(item.type, item.isRead)"
                  >
                    <span class="material-symbols-outlined text-2xl" aria-hidden="true">
                      {{ iconForType(item.type) }}
                    </span>
                  </div>

                  <div class="flex-1 min-w-0 space-y-1">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div class="flex items-center gap-2 min-w-0">
                        @if (!item.isRead) {
                          <span class="w-2.5 h-2.5 rounded-full bg-light-primary shrink-0" aria-hidden="true"></span>
                        }
                        <h2 class="text-sm sm:text-base font-headline font-bold text-slate-900 truncate">
                          {{ item.title }}
                        </h2>
                      </div>
                      <time class="text-xs font-code text-slate-500 ltr-num shrink-0" dir="ltr">
                        {{ formatCairoTime(item.createdAt) }}
                      </time>
                    </div>

                    <p class="text-sm text-slate-600 leading-relaxed">
                      {{ item.body }}
                    </p>

                    @if (extractActionLink(item); as linkInfo) {
                      <div class="pt-1.5 flex items-center gap-1 text-xs font-label font-bold text-light-primary">
                        <span>{{ linkInfo.label }}</span>
                        <span class="material-symbols-outlined text-sm" aria-hidden="true">
                          {{ i18n.isRtl() ? 'arrow_back' : 'arrow_forward' }}
                        </span>
                      </div>
                    }
                  </div>
                </div>
              </li>
            }
          </ul>

          <!-- Pagination -->
          @if (totalPages() > 1) {
            <div class="flex items-center justify-between pt-4">
              <button
                type="button"
                [disabled]="pageIndex() <= 1 || loading()"
                (click)="changePage(pageIndex() - 1)"
                class="nawly-btn-outline text-xs py-2 px-4"
              >
                {{ i18n.dict().back }}
              </button>
              <span class="text-xs font-code font-bold text-slate-600 ltr-num">
                {{ pageIndex() }} / {{ totalPages() }}
              </span>
              <button
                type="button"
                [disabled]="pageIndex() >= totalPages() || loading()"
                (click)="changePage(pageIndex() + 1)"
                class="nawly-btn-outline text-xs py-2 px-4"
              >
                {{ i18n.dict().next }}
              </button>
            </div>
          }
        }
      </div>
    </nawly-app-shell-public>
  `,
})
export class NotificationsCenterComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  protected readonly customerApi = inject(CustomerApiService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  protected readonly notifications = signal<NotificationDto[]>([]);
  protected readonly loading = signal(false);
  protected readonly markingAll = signal(false);
  protected readonly unreadOnly = signal(false);
  protected readonly pageIndex = signal(1);
  protected readonly pageSize = 20;
  protected readonly totalCount = signal(0);
  protected readonly errorBanner = signal<string | null>(null);

  protected totalPages(): number {
    return Math.max(1, Math.ceil(this.totalCount() / this.pageSize));
  }

  ngOnInit(): void {
    this.customerApi.refreshUnreadNotificationsCount().subscribe({ error: () => {} });
    this.loadNotifications();
  }

  protected setFilter(onlyUnread: boolean): void {
    if (this.unreadOnly() === onlyUnread) return;
    this.unreadOnly.set(onlyUnread);
    this.pageIndex.set(1);
    this.loadNotifications();
  }

  protected changePage(nextPage: number): void {
    this.pageIndex.set(nextPage);
    this.loadNotifications();
  }

  protected loadNotifications(): void {
    this.loading.set(true);
    this.errorBanner.set(null);

    this.customerApi
      .getNotifications({
        unreadOnly: this.unreadOnly(),
        pageIndex: this.pageIndex(),
        pageSize: this.pageSize,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => {
          this.notifications.set(res.data ?? []);
          this.totalCount.set(res.totalCount ?? 0);
        },
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected onMarkAllAsRead(): void {
    this.markingAll.set(true);
    this.customerApi
      .markAllNotificationsAsRead()
      .pipe(finalize(() => this.markingAll.set(false)))
      .subscribe({
        next: () => {
          if (this.unreadOnly()) {
            this.notifications.set([]);
            this.totalCount.set(0);
          } else {
            this.notifications.update((list) =>
              list.map((n) => ({ ...n, isRead: true, readAt: n.readAt ?? new Date().toISOString() })),
            );
          }
          this.toast.success(
            this.i18n.pick('تم تحديد جميع الإشعارات كمقروءة.', 'All notifications marked as read.'),
          );
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected onOpenNotification(item: NotificationDto): void {
    const link = this.extractActionLink(item);
    if (!item.isRead) {
      this.customerApi.markNotificationAsRead(item.id).subscribe({
        next: () => {
          if (this.unreadOnly()) {
            this.notifications.update((list) => list.filter((n) => n.id !== item.id));
          } else {
            this.notifications.update((list) =>
              list.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)),
            );
          }
        },
        error: () => {},
      });
    }

    if (link) {
      void this.router.navigate(link.commands);
    }
  }

  protected extractActionLink(
    item: NotificationDto,
  ): { commands: string[]; label: string } | null {
    if (!item.dataJson) return null;
    try {
      const parsed = JSON.parse(item.dataJson) as Record<string, unknown>;
      const orderId =
        (typeof parsed['orderId'] === 'string' && parsed['orderId']) ||
        (typeof parsed['OrderId'] === 'string' && parsed['OrderId']) ||
        null;
      if (orderId) {
        return {
          commands: ['/orders', orderId],
          label: this.i18n.pick('عرض تفاصيل الطلب', 'View Order Details'),
        };
      }
      const ticketId =
        (typeof parsed['ticketId'] === 'string' && parsed['ticketId']) ||
        (typeof parsed['TicketId'] === 'string' && parsed['TicketId']) ||
        null;
      if (ticketId) {
        return {
          commands: ['/support', ticketId],
          label: this.i18n.pick('فتح محادثة الدعم', 'Open Support Thread'),
        };
      }
    } catch {
      return null;
    }
    return null;
  }

  protected iconForType(type: NotificationType): string {
    switch (type) {
      case 'OrderPlaced':
        return 'receipt_long';
      case 'OrderAccepted':
        return 'task_alt';
      case 'OrderPreparing':
        return 'soup_kitchen';
      case 'OrderReady':
        return 'inventory_2';
      case 'OrderPickedUp':
        return 'two_wheeler';
      case 'OrderDelivered':
        return 'celebration';
      case 'OrderRejected':
      case 'OrderCancelled':
        return 'cancel';
      case 'SupportReply':
        return 'support_agent';
      case 'AccountApproval':
        return 'verified_user';
      default:
        return 'notifications';
    }
  }

  protected iconContainerClass(type: NotificationType, isRead: boolean): string {
    if (type === 'OrderRejected' || type === 'OrderCancelled') {
      return 'bg-rose-50 text-rose-600';
    }
    if (type === 'OrderDelivered') {
      return 'bg-emerald-50 text-emerald-700';
    }
    if (type === 'SupportReply') {
      return 'bg-sky-50 text-sky-700';
    }
    return isRead
      ? 'bg-slate-100 text-slate-600'
      : 'bg-light-primary-container text-light-primary';
  }

  protected formatCairoTime(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(this.i18n.isRtl() ? 'ar-EG' : 'en-GB', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
}
