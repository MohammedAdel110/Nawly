import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { SupportTicketDto, TicketCategory, TicketStatus } from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';
import {
  formatDateTime,
  ticketCategoryLabel,
  ticketStatusMeta,
} from '../../utils/admin-format.util';

@Component({
  selector: 'nawly-admin-support',
  standalone: true,
  imports: [FormsModule, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="طابور تذاكر الدعم الفني"
      titleEn="Support Ticket Queue"
      subtitleAr="الرد على تذاكر واستفسارات العملاء والشركاء وتحديث حالات الحل."
      subtitleEn="Respond to customer and partner support threads and manage resolution states."
    >
      <button shellActions type="button" class="nawly-btn-outline" [disabled]="loading()" (click)="loadTickets()">
        <span class="material-symbols-outlined text-lg" aria-hidden="true">refresh</span>
        <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
      </button>

      <section class="nawly-card p-4 flex flex-wrap gap-3">
        <select name="statusFilter" [(ngModel)]="statusFilter" (ngModelChange)="loadTickets()" class="nawly-select w-48">
          <option value="">{{ i18n.pick('كل الحالات', 'All Statuses') }}</option>
          <option value="Open">{{ i18n.pick('مفتوحة', 'Open') }}</option>
          <option value="InProgress">{{ i18n.pick('قيد المعالجة', 'In Progress') }}</option>
          <option value="Resolved">{{ i18n.pick('تم الحل', 'Resolved') }}</option>
          <option value="Closed">{{ i18n.pick('مغلقة', 'Closed') }}</option>
        </select>

        <select name="categoryFilter" [(ngModel)]="categoryFilter" (ngModelChange)="loadTickets()" class="nawly-select w-52">
          <option value="">{{ i18n.pick('كل التصنيفات', 'All Categories') }}</option>
          <option value="MissingItem">{{ catLabel('MissingItem') }}</option>
          <option value="WrongItem">{{ catLabel('WrongItem') }}</option>
          <option value="LateDelivery">{{ catLabel('LateDelivery') }}</option>
          <option value="QualityIssue">{{ catLabel('QualityIssue') }}</option>
          <option value="CourierBehavior">{{ catLabel('CourierBehavior') }}</option>
          <option value="PaymentIssue">{{ catLabel('PaymentIssue') }}</option>
          <option value="AccountIssue">{{ catLabel('AccountIssue') }}</option>
          <option value="Other">{{ catLabel('Other') }}</option>
        </select>
      </section>

      @if (loading()) {
        <div class="nawly-skeleton h-80 w-full rounded-2xl"></div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-banner-error">{{ err }}</div>
      } @else {
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <!-- Ticket Queue List (5/12) -->
          <section class="lg:col-span-5 nawly-card divide-y divide-slate-100 overflow-hidden">
            @if (tickets().length === 0) {
              <p class="p-8 text-center text-sm text-slate-500">
                {{ i18n.pick('لا توجد تذاكر مطابقة.', 'No support tickets found.') }}
              </p>
            } @else {
              @for (t of tickets(); track t.id) {
                <button
                  type="button"
                  (click)="selectTicket(t.id)"
                  class="w-full text-start p-4 hover:bg-slate-50 transition-colors cursor-pointer space-y-1.5"
                  [class.bg-orange-50/70]="selectedTicket()?.id === t.id"
                >
                  <div class="flex items-center justify-between gap-2">
                    <strong class="text-sm font-headline text-[#0F1D33] truncate">{{ t.subject }}</strong>
                    <span class="px-2 py-0.5 rounded-full text-[11px] font-label font-bold border shrink-0" [class]="tStatusBadge(t.status).classes">
                      {{ i18n.pick(tStatusBadge(t.status).ar, tStatusBadge(t.status).en) }}
                    </span>
                  </div>
                  <div class="flex items-center justify-between text-xs text-slate-500">
                    <span>{{ t.userName }} • {{ catLabel(t.category) }}</span>
                    <span class="ltr-num">{{ fmtDate(t.createdAt) }}</span>
                  </div>
                </button>
              }
            }
          </section>

          <!-- Ticket Detail Thread (7/12) -->
          <section class="lg:col-span-7 nawly-card p-6 space-y-5">
            @if (loadingDetail()) {
              <div class="nawly-skeleton h-64 w-full"></div>
            } @else if (selectedTicket(); as active) {
              <div class="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                <div>
                  <h2 class="text-lg font-headline font-bold text-slate-900">{{ active.subject }}</h2>
                  <p class="text-xs text-slate-500 mt-1">
                    {{ active.userName }} • {{ catLabel(active.category) }} • {{ fmtDate(active.createdAt) }}
                  </p>
                </div>

                <select
                  name="detailStatus"
                  [ngModel]="active.status"
                  (ngModelChange)="changeStatus(active, $event)"
                  [disabled]="acting()"
                  class="nawly-select w-40 py-2 text-xs"
                >
                  <option value="Open">{{ i18n.pick('مفتوحة', 'Open') }}</option>
                  <option value="InProgress">{{ i18n.pick('قيد المعالجة', 'In Progress') }}</option>
                  <option value="Resolved">{{ i18n.pick('تم الحل', 'Resolved') }}</option>
                  <option value="Closed">{{ i18n.pick('مغلقة', 'Closed') }}</option>
                </select>
              </div>

              <div class="space-y-3 max-h-[380px] overflow-y-auto pe-1">
                @for (msg of active.messages; track msg.id) {
                  <div
                    class="p-4 rounded-2xl border text-sm space-y-1"
                    [class.bg-slate-50]="msg.senderUserId === active.userId"
                    [class.border-slate-200]="msg.senderUserId === active.userId"
                    [class.bg-orange-50/70]="msg.senderUserId !== active.userId"
                    [class.border-orange-200]="msg.senderUserId !== active.userId"
                  >
                    <div class="flex items-center justify-between text-xs text-slate-500">
                      <strong class="text-slate-900">{{ msg.senderName }}</strong>
                      <span class="ltr-num">{{ fmtDate(msg.createdAt) }}</span>
                    </div>
                    <p class="text-slate-800 whitespace-pre-line">{{ msg.body }}</p>
                  </div>
                }
              </div>

              <form (ngSubmit)="sendReply(active)" class="space-y-3 pt-3 border-t border-slate-100">
                <textarea
                  name="replyBody"
                  rows="3"
                  required
                  [(ngModel)]="replyBody"
                  [placeholder]="i18n.pick('اكتب رد فريق الدعم...', 'Write support response...')"
                  class="nawly-textarea text-sm"
                ></textarea>
                <div class="flex justify-end">
                  <button type="submit" [disabled]="acting() || !replyBody.trim()" class="nawly-btn-primary text-xs">
                    <span class="material-symbols-outlined text-base" aria-hidden="true">send</span>
                    <span>{{ acting() ? i18n.dict().loading : i18n.pick('إرسال الرد', 'Send Reply') }}</span>
                  </button>
                </div>
              </form>
            } @else {
              <div class="py-12 text-center text-sm text-slate-500">
                {{ i18n.pick('اختر تذكرة من القائمة لعرض المحادثة والرد عليها.', 'Select a ticket from the queue to view details and reply.') }}
              </div>
            }
          </section>
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminSupportComponent implements OnInit {
  private readonly adminApi = inject(AdminApiService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected statusFilter: TicketStatus | '' = '';
  protected categoryFilter: TicketCategory | '' = '';
  protected replyBody = '';

  protected readonly tickets = signal<SupportTicketDto[]>([]);
  protected readonly selectedTicket = signal<SupportTicketDto | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadingDetail = signal(false);
  protected readonly acting = signal(false);
  protected readonly errorMsg = signal<string | null>(null);

  protected readonly tStatusBadge = ticketStatusMeta;

  ngOnInit(): void {
    this.loadTickets();
  }

  protected catLabel(cat: TicketCategory): string {
    return ticketCategoryLabel(cat, this.i18n.locale());
  }

  protected fmtDate(iso: string): string {
    return formatDateTime(iso, this.i18n.locale());
  }

  protected loadTickets(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getTickets({
        status: this.statusFilter || null,
        category: this.categoryFilter || null,
        pageIndex: 1,
        pageSize: 30,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => {
          const list = res.data ?? [];
          this.tickets.set(list);
          if (list.length > 0 && !this.selectedTicket()) {
            this.selectTicket(list[0].id);
          }
        },
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected selectTicket(ticketId: string): void {
    this.loadingDetail.set(true);
    this.adminApi
      .getTicketDetails(ticketId)
      .pipe(finalize(() => this.loadingDetail.set(false)))
      .subscribe({
        next: (detail) => this.selectedTicket.set(detail),
        error: (err) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected sendReply(active: SupportTicketDto): void {
    if (!this.replyBody.trim()) return;
    this.acting.set(true);
    this.adminApi
      .replyToTicket(active.id, { body: this.replyBody.trim(), newStatus: 'InProgress' })
      .pipe(finalize(() => this.acting.set(false)))
      .subscribe({
        next: (updated) => {
          this.replyBody = '';
          this.selectedTicket.set(updated);
          this.tickets.update((list) => list.map((t) => (t.id === updated.id ? updated : t)));
          this.toast.success(this.i18n.pick('تم إرسال الرد للعميل.', 'Reply sent.'));
        },
        error: (err) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected changeStatus(active: SupportTicketDto, newStatus: TicketStatus): void {
    this.acting.set(true);
    this.adminApi
      .updateTicketStatus(active.id, newStatus)
      .pipe(finalize(() => this.acting.set(false)))
      .subscribe({
        next: (updated) => {
          this.selectedTicket.set(updated);
          this.tickets.update((list) => list.map((t) => (t.id === updated.id ? updated : t)));
          this.toast.success(this.i18n.pick('تم تحديث حالة التذكرة.', 'Ticket status updated.'));
        },
        error: (err) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
