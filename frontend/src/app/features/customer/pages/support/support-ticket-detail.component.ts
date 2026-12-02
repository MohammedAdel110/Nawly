import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  SupportMessageDto,
  SupportTicketDto,
  TicketCategory,
  TicketStatus,
} from '../../../../core/models/api.models';
import { AuthService } from '../../../../core/services/auth.service';
import { CustomerApiService } from '../../../../core/services/customer-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';

@Component({
  selector: 'nawly-support-ticket-detail',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, NawlyAppShellPublicComponent],
  template: `
    <nawly-app-shell-public [brandBadge]="i18n.pick('محادثة الدعم الفني', 'Support Thread')">
      <div class="mx-auto max-w-4xl w-full px-4 py-8 sm:px-6 lg:px-8 space-y-6">
        <!-- Breadcrumb -->
        <nav aria-label="Breadcrumb" class="flex items-center gap-2 text-xs font-label font-semibold text-slate-500">
          <a routerLink="/" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('الرئيسية', 'Home') }}
          </a>
          <span aria-hidden="true">/</span>
          <a routerLink="/support" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('تذاكر الدعم', 'Support Tickets') }}
          </a>
          <span aria-hidden="true">/</span>
          <span class="text-slate-900 font-bold truncate">
            {{ ticket()?.subject || i18n.pick('تفاصيل التذكرة', 'Ticket Details') }}
          </span>
        </nav>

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
          <div class="space-y-4">
            <div class="nawly-skeleton h-32 w-full rounded-3xl"></div>
            <div class="nawly-skeleton h-64 w-full rounded-3xl"></div>
          </div>
        } @else if (ticket(); as activeTicket) {
          <!-- Ticket Header Card -->
          <header class="nawly-card p-6 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div class="space-y-2.5 min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span
                  class="inline-flex items-center gap-1 rounded-full border px-3 py-0.5 text-xs font-label font-bold"
                  [class]="statusBadgeClass(activeTicket.status)"
                >
                  {{ statusLabel(activeTicket.status) }}
                </span>

                <span class="rounded-lg bg-slate-100 px-2.5 py-0.5 text-xs font-label font-semibold text-slate-700">
                  {{ categoryLabel(activeTicket.category) }}
                </span>

                @if (activeTicket.orderId) {
                  <a
                    [routerLink]="['/orders', activeTicket.orderId]"
                    class="inline-flex items-center gap-1 rounded-lg bg-light-primary-container px-2.5 py-0.5 text-xs font-label font-bold text-light-primary hover:underline"
                  >
                    <span class="material-symbols-outlined text-sm" aria-hidden="true">receipt_long</span>
                    <span>{{ i18n.pick('عرض الطلب المرتبط', 'View Linked Order') }}</span>
                  </a>
                }
              </div>

              <h1 class="text-xl sm:text-2xl font-headline font-bold text-slate-900">
                {{ activeTicket.subject }}
              </h1>

              <p class="text-xs text-slate-500">
                {{ i18n.pick('تم الفتح بتاريخ:', 'Created:') }}
                <span class="font-code ltr-num mx-1" dir="ltr">{{ formatCairoTime(activeTicket.createdAt) }}</span>
              </p>
            </div>

            @if (activeTicket.status !== 'Closed') {
              <div class="shrink-0">
                @if (!confirmClose()) {
                  <button
                    type="button"
                    [disabled]="closing()"
                    (click)="confirmClose.set(true)"
                    class="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2 text-xs font-label font-bold text-slate-700 cursor-pointer"
                  >
                    <span class="material-symbols-outlined text-base" aria-hidden="true">check_circle</span>
                    <span>{{ i18n.pick('إغلاق التذكرة', 'Close Ticket') }}</span>
                  </button>
                } @else {
                  <div class="flex items-center gap-2 rounded-xl bg-slate-100 border border-slate-200 px-3 py-1.5">
                    <span class="text-xs font-label font-bold text-slate-700">
                      {{ i18n.pick('تأكيد الإغلاق؟', 'Close ticket?') }}
                    </span>
                    <button
                      type="button"
                      [disabled]="closing()"
                      (click)="onCloseTicket()"
                      class="px-2.5 py-1 rounded-lg bg-[#0F1D33] text-white text-xs font-label font-bold cursor-pointer"
                    >
                      {{ i18n.pick('نعم', 'Yes') }}
                    </button>
                    <button
                      type="button"
                      (click)="confirmClose.set(false)"
                      class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-label font-bold cursor-pointer"
                    >
                      {{ i18n.dict().cancel }}
                    </button>
                  </div>
                }
              </div>
            }
          </header>

          <!-- Conversation Messages Timeline -->
          <section class="nawly-card p-5 sm:p-6 space-y-4">
            <div class="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 class="text-base font-headline font-bold text-slate-900">
                {{ i18n.pick('سجل المحادثة والردود', 'Conversation Thread') }}
              </h2>
              <button
                type="button"
                (click)="loadTicket()"
                class="inline-flex items-center gap-1 text-xs font-label font-bold text-light-primary hover:underline cursor-pointer"
              >
                <span class="material-symbols-outlined text-base" aria-hidden="true">refresh</span>
                <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
              </button>
            </div>

            @if (!activeTicket.messages || activeTicket.messages.length === 0) {
              <p class="py-6 text-center text-sm text-slate-500">
                {{ i18n.pick('لا توجد رسائل في هذه التذكرة بعد.', 'No messages in this thread yet.') }}
              </p>
            } @else {
              <div class="space-y-4">
                @for (msg of activeTicket.messages; track msg.id) {
                  <div
                    class="flex flex-col max-w-2xl rounded-2xl p-4 border space-y-2"
                    [class.ms-auto]="isOwnMessage(msg)"
                    [class.bg-light-primary-container/55]="isOwnMessage(msg)"
                    [class.border-orange-200]="isOwnMessage(msg)"
                    [class.me-auto]="!isOwnMessage(msg)"
                    [class.bg-slate-50]="!isOwnMessage(msg)"
                    [class.border-slate-200]="!isOwnMessage(msg)"
                  >
                    <div class="flex items-center justify-between gap-4 text-xs">
                      <span class="font-label font-bold text-slate-900 inline-flex items-center gap-1.5">
                        <span
                          class="material-symbols-outlined text-base"
                          [class.text-light-primary]="isOwnMessage(msg)"
                          [class.text-emerald-700]="!isOwnMessage(msg)"
                          aria-hidden="true"
                        >
                          {{ isOwnMessage(msg) ? 'person' : 'support_agent' }}
                        </span>
                        <span>{{ msg.senderName }}</span>
                      </span>

                      <time class="font-code text-slate-500 ltr-num" dir="ltr">
                        {{ formatCairoTime(msg.createdAt) }}
                      </time>
                    </div>

                    <p class="text-sm text-slate-800 whitespace-pre-line leading-relaxed">
                      {{ msg.body }}
                    </p>
                  </div>
                }
              </div>
            }

            <!-- Reply Form -->
            @if (activeTicket.status === 'Closed') {
              <div class="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-center text-sm text-slate-600">
                {{
                  i18n.pick(
                    'هذه التذكرة مغلقة. إذا كنت بحاجة لمساعدة جديدة يمكنك فتح تذكرة دعم جديدة.',
                    'This ticket is closed. Open a new support ticket if you need further assistance.'
                  )
                }}
              </div>
            } @else {
              <form (ngSubmit)="onSendReply()" class="pt-4 border-t border-slate-100 space-y-3">
                <label for="reply-body" class="nawly-label">
                  {{ i18n.pick('إرسال رد جديد', 'Write a Reply') }}
                </label>
                <textarea
                  id="reply-body"
                  name="replyBody"
                  rows="3"
                  required
                  maxlength="2000"
                  [(ngModel)]="replyBody"
                  [placeholder]="i18n.pick('اكتب رسالتك لفريق الدعم هنا...', 'Type your reply to our support team...')"
                  class="nawly-textarea"
                ></textarea>

                <div class="flex justify-end">
                  <button
                    type="submit"
                    [disabled]="replying() || !replyBody.trim()"
                    class="nawly-btn-primary"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">send</span>
                    <span>
                      {{
                        replying()
                          ? i18n.pick('جاري الإرسال...', 'Sending...')
                          : i18n.pick('إرسال الرد', 'Send Reply')
                      }}
                    </span>
                  </button>
                </div>
              </form>
            }
          </section>
        }
      </div>
    </nawly-app-shell-public>
  `,
})
export class SupportTicketDetailComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly auth = inject(AuthService);
  private readonly customerApi = inject(CustomerApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(ToastService);

  protected readonly ticket = signal<SupportTicketDto | null>(null);
  protected readonly loading = signal(false);
  protected readonly replying = signal(false);
  protected readonly closing = signal(false);
  protected readonly confirmClose = signal(false);
  protected readonly errorBanner = signal<string | null>(null);

  protected replyBody = '';
  private ticketId = '';

  ngOnInit(): void {
    this.ticketId = this.route.snapshot.paramMap.get('id') ?? '';
    if (this.ticketId) {
      this.loadTicket();
    }
  }

  protected loadTicket(): void {
    if (!this.ticketId) return;
    this.loading.set(true);
    this.errorBanner.set(null);

    this.customerApi
      .getTicketDetails(this.ticketId)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (data) => this.ticket.set(data),
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected onSendReply(): void {
    const clean = this.replyBody.trim();
    if (!clean || !this.ticketId || this.replying()) return;

    this.replying.set(true);
    this.errorBanner.set(null);

    this.customerApi
      .replyToTicket(this.ticketId, { body: clean })
      .pipe(finalize(() => this.replying.set(false)))
      .subscribe({
        next: (updated) => {
          this.ticket.set(updated);
          this.replyBody = '';
          this.toast.success(this.i18n.pick('تم إرسال ردك بنجاح.', 'Reply sent.'));
        },
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected onCloseTicket(): void {
    if (!this.ticketId || this.closing()) return;
    this.closing.set(true);
    this.confirmClose.set(false);

    this.customerApi
      .closeTicket(this.ticketId)
      .pipe(finalize(() => this.closing.set(false)))
      .subscribe({
        next: (updated) => {
          this.ticket.set(updated);
          this.toast.info(this.i18n.pick('تم إغلاق تذكرة الدعم.', 'Support ticket closed.'));
        },
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected isOwnMessage(msg: SupportMessageDto): boolean {
    const myId = this.auth.session()?.userId;
    return Boolean(myId && msg.senderUserId === myId);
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
        return this.i18n.pick('مشكلة دفع', 'Payment Issue');
      case 'AccountIssue':
        return this.i18n.pick('مشكلة في الحساب', 'Account Issue');
      case 'Other':
        return this.i18n.pick('استفسار آخر', 'Other');
    }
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
