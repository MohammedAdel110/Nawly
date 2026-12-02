import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  SupportTicketDto,
  TicketCategory,
  TicketStatus,
} from '../../../../core/models/api.models';
import { CustomerApiService } from '../../../../core/services/customer-api.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';

interface StatusFilterTab {
  value: TicketStatus | null;
  ar: string;
  en: string;
}

const STATUS_TABS: readonly StatusFilterTab[] = [
  { value: null, ar: 'الكل', en: 'All' },
  { value: 'Open', ar: 'مفتوحة', en: 'Open' },
  { value: 'InProgress', ar: 'قيد المراجعة', en: 'In Progress' },
  { value: 'Resolved', ar: 'تم الحل', en: 'Resolved' },
  { value: 'Closed', ar: 'مغلقة', en: 'Closed' },
];

@Component({
  selector: 'nawly-support-tickets',
  standalone: true,
  imports: [CommonModule, RouterLink, NawlyAppShellPublicComponent],
  template: `
    <nawly-app-shell-public [brandBadge]="i18n.pick('تذاكر الدعم الفني', 'Support Tickets')">
      <div class="mx-auto max-w-5xl w-full px-4 py-8 sm:px-6 lg:px-8 space-y-6">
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
            {{ i18n.pick('تذاكر الدعم والمساعدة', 'Support Tickets') }}
          </span>
        </nav>

        <!-- Hero Header -->
        <header class="nawly-mesh-hero rounded-3xl p-6 sm:p-8 text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-5">
          <div class="space-y-1.5">
            <span class="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-label font-bold text-orange-200">
              <span class="material-symbols-outlined text-base" aria-hidden="true">support_agent</span>
              <span>{{ i18n.pick('خدمة عملاء نوى', 'NAWA Customer Care') }}</span>
            </span>
            <h1 class="text-2xl sm:text-3xl font-headline font-bold">
              {{ i18n.pick('تذاكر الدعم الفني', 'My Support Tickets') }}
            </h1>
            <p class="text-sm text-slate-300 max-w-2xl">
              {{
                i18n.pick(
                  'عندك استفسار أو مشكلة في طلب أو دفعة؟ افتح تذكرة دعم وسيتابع فريق خدمة أهالي نوى معك.',
                  'Have an issue with an order, item, or payment? Open a support ticket and our Nawa team will help right away.'
                )
              }}
            </p>
          </div>

          <a routerLink="/support/new" class="nawly-btn-primary shrink-0">
            <span class="material-symbols-outlined text-lg" aria-hidden="true">add_comment</span>
            <span>{{ i18n.pick('فتح تذكرة جديدة', 'New Support Ticket') }}</span>
          </a>
        </header>

        <!-- Status Filter Pills -->
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-2" role="tablist">
            @for (tab of tabs; track tab.en) {
              <button
                type="button"
                role="tab"
                [attr.aria-selected]="selectedStatus() === tab.value"
                (click)="onSelectStatus(tab.value)"
                class="min-h-[40px] rounded-xl border px-3.5 py-1.5 text-xs sm:text-sm font-label font-bold transition-colors cursor-pointer"
                [class.bg-light-primary]="selectedStatus() === tab.value"
                [class.border-light-primary]="selectedStatus() === tab.value"
                [class.text-white]="selectedStatus() === tab.value"
                [class.bg-white]="selectedStatus() !== tab.value"
                [class.border-slate-200]="selectedStatus() !== tab.value"
                [class.text-slate-700]="selectedStatus() !== tab.value"
              >
                {{ i18n.pick(tab.ar, tab.en) }}
              </button>
            }
          </div>

          <a routerLink="/help" class="text-xs font-label font-bold text-light-primary hover:underline">
            {{ i18n.pick('الأسئلة الشائعة ومركز المساعدة', 'FAQs & Help Center') }}
          </a>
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
            <div class="nawly-skeleton h-28 w-full rounded-2xl"></div>
            <div class="nawly-skeleton h-28 w-full rounded-2xl"></div>
          </div>
        } @else if (tickets().length === 0) {
          <section class="max-w-xl mx-auto nawly-card p-8 sm:p-12 text-center space-y-5">
            <div class="w-18 h-18 mx-auto rounded-full bg-light-primary-container text-light-primary flex items-center justify-center">
              <span class="material-symbols-outlined text-4xl" aria-hidden="true">forum</span>
            </div>
            <div class="space-y-2">
              <h2 class="text-xl font-headline font-bold text-slate-900">
                {{ i18n.pick('لا توجد تذاكر دعم حالياً', 'No support tickets found') }}
              </h2>
              <p class="text-sm text-slate-600 leading-relaxed">
                {{
                  i18n.pick(
                    'يمكنك فتح تذكرة جديدة وربطها بأي طلب من طلباتك لمساعدتك بأسرع وقت.',
                    'Create a support ticket anytime and attach a recent order if you need assistance.'
                  )
                }}
              </p>
            </div>
            <a routerLink="/support/new" class="nawly-btn-primary">
              <span class="material-symbols-outlined text-lg" aria-hidden="true">add_comment</span>
              <span>{{ i18n.pick('تحدث مع الدعم الآن', 'Open a Support Ticket') }}</span>
            </a>
          </section>
        } @else {
          <ul class="space-y-3.5">
            @for (ticket of tickets(); track ticket.id) {
              <li>
                <a
                  [routerLink]="['/support', ticket.id]"
                  class="nawly-card nawly-card-interactive p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 block"
                >
                  <div class="space-y-2 min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                      <span
                        class="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-label font-bold"
                        [class]="statusBadgeClass(ticket.status)"
                      >
                        {{ statusLabel(ticket.status) }}
                      </span>

                      <span class="rounded-lg bg-slate-100 px-2.5 py-0.5 text-xs font-label font-semibold text-slate-700">
                        {{ categoryLabel(ticket.category) }}
                      </span>

                      @if (ticket.orderId) {
                        <span class="inline-flex items-center gap-1 rounded-lg bg-orange-50 px-2.5 py-0.5 text-xs font-label font-bold text-light-primary">
                          <span class="material-symbols-outlined text-sm" aria-hidden="true">receipt_long</span>
                          <span>{{ i18n.pick('مرتبط بطلب', 'Linked Order') }}</span>
                        </span>
                      }
                    </div>

                    <h2 class="text-base sm:text-lg font-headline font-bold text-slate-900 truncate">
                      {{ ticket.subject }}
                    </h2>

                    <div class="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                      <span class="ltr-num" dir="ltr">{{ formatCairoDate(ticket.updatedAt || ticket.createdAt) }}</span>
                      @if (ticket.messages.length) {
                        <span>
                          · {{ ticket.messages.length }}
                          {{ i18n.pick('رسائل', 'messages') }}
                        </span>
                      }
                    </div>
                  </div>

                  <div class="flex items-center gap-2 shrink-0 text-xs font-label font-bold text-light-primary">
                    <span>{{ i18n.pick('عرض المحادثة', 'View Thread') }}</span>
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">
                      {{ i18n.isRtl() ? 'chevron_left' : 'chevron_right' }}
                    </span>
                  </div>
                </a>
              </li>
            }
          </ul>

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
export class SupportTicketsComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly customerApi = inject(CustomerApiService);

  protected readonly tabs = STATUS_TABS;
  protected readonly tickets = signal<SupportTicketDto[]>([]);
  protected readonly loading = signal(false);
  protected readonly selectedStatus = signal<TicketStatus | null>(null);
  protected readonly pageIndex = signal(1);
  protected readonly pageSize = 20;
  protected readonly totalCount = signal(0);
  protected readonly errorBanner = signal<string | null>(null);

  protected totalPages(): number {
    return Math.max(1, Math.ceil(this.totalCount() / this.pageSize));
  }

  ngOnInit(): void {
    this.loadTickets();
  }

  protected onSelectStatus(status: TicketStatus | null): void {
    if (this.selectedStatus() === status) return;
    this.selectedStatus.set(status);
    this.pageIndex.set(1);
    this.loadTickets();
  }

  protected changePage(next: number): void {
    this.pageIndex.set(next);
    this.loadTickets();
  }

  protected loadTickets(): void {
    this.loading.set(true);
    this.errorBanner.set(null);

    this.customerApi
      .getMyTickets({
        status: this.selectedStatus(),
        pageIndex: this.pageIndex(),
        pageSize: this.pageSize,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => {
          this.tickets.set(res.data ?? []);
          this.totalCount.set(res.totalCount ?? 0);
        },
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected statusLabel(status: TicketStatus): string {
    switch (status) {
      case 'Open':
        return this.i18n.pick('مفتوحة', 'Open');
      case 'InProgress':
        return this.i18n.pick('قيد المراجعة', 'In Progress');
      case 'Resolved':
        return this.i18n.pick('تم الحل', 'Resolved');
      case 'Closed':
        return this.i18n.pick('مغلقة', 'Closed');
    }
  }

  protected statusBadgeClass(status: TicketStatus): string {
    switch (status) {
      case 'Open':
        return 'bg-amber-50 border-amber-200 text-amber-800';
      case 'InProgress':
        return 'bg-sky-50 border-sky-200 text-sky-800';
      case 'Resolved':
        return 'bg-emerald-50 border-emerald-200 text-emerald-800';
      case 'Closed':
        return 'bg-slate-100 border-slate-200 text-slate-600';
    }
  }

  protected categoryLabel(cat: TicketCategory): string {
    switch (cat) {
      case 'MissingItem':
        return this.i18n.pick('صنف ناقص', 'Missing Item');
      case 'WrongItem':
        return this.i18n.pick('صنف مختلف', 'Wrong Item');
      case 'LateDelivery':
        return this.i18n.pick('تأخير التوصيل', 'Late Delivery');
      case 'QualityIssue':
        return this.i18n.pick('مشكلة في الجودة', 'Quality Issue');
      case 'CourierBehavior':
        return this.i18n.pick('ملاحظة على المندوب', 'Courier Issue');
      case 'PaymentIssue':
        return this.i18n.pick('مشكلة دفع أو حساب مالي', 'Payment Issue');
      case 'AccountIssue':
        return this.i18n.pick('مشكلة في الحساب', 'Account Issue');
      case 'Other':
        return this.i18n.pick('استفسار آخر', 'Other');
    }
  }

  protected formatCairoDate(iso: string): string {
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
