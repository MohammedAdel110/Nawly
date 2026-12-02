import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  OrderSummaryDto,
  TicketCategory,
} from '../../../../core/models/api.models';
import { CustomerApiService } from '../../../../core/services/customer-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';

interface CategoryOption {
  value: TicketCategory;
  ar: string;
  en: string;
}

const CATEGORY_OPTIONS: readonly CategoryOption[] = [
  { value: 'MissingItem', ar: 'صنف ناقص من الطلب', en: 'Missing Item from Order' },
  { value: 'WrongItem', ar: 'وصول صنف مختلف أو خاطئ', en: 'Wrong Item Received' },
  { value: 'LateDelivery', ar: 'تأخير في تجهيز أو توصيل الطلب', en: 'Late Preparation / Delivery' },
  { value: 'QualityIssue', ar: 'مشكلة في جودة أو تغليف الطلب', en: 'Product Quality / Packaging Issue' },
  { value: 'CourierBehavior', ar: 'ملاحظة على كابتن التوصيل', en: 'Courier Feedback / Issue' },
  { value: 'PaymentIssue', ar: 'مشكلة في الدفع أو المبلغ', en: 'Payment or Billing Issue' },
  { value: 'AccountIssue', ar: 'استفسار أو مشكلة في الحساب', en: 'Account Issue' },
  { value: 'Other', ar: 'استفسار عام آخر', en: 'Other General Inquiry' },
];

@Component({
  selector: 'nawly-support-new-ticket',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, NawlyAppShellPublicComponent],
  template: `
    <nawly-app-shell-public [brandBadge]="i18n.pick('تذكرة دعم جديدة', 'New Support Ticket')">
      <div class="mx-auto max-w-3xl w-full px-4 py-8 sm:px-6 lg:px-8 space-y-6">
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
          <span class="text-slate-900 font-bold">
            {{ i18n.pick('فتح تذكرة جديدة', 'New Ticket') }}
          </span>
        </nav>

        <section class="nawly-card p-6 sm:p-8 space-y-6">
          <div class="flex items-start gap-4 border-b border-slate-100 pb-5">
            <div class="w-12 h-12 rounded-2xl bg-light-primary-container text-light-primary flex items-center justify-center shrink-0">
              <span class="material-symbols-outlined text-2xl" aria-hidden="true">support_agent</span>
            </div>
            <div>
              <h1 class="text-xl sm:text-2xl font-headline font-bold text-slate-900">
                {{ i18n.pick('فتح تذكرة دعم فني جديدة', 'Open a New Support Ticket') }}
              </h1>
              <p class="mt-1 text-sm text-slate-600">
                {{
                  i18n.pick(
                    'وضّح تفاصيل مشكلتك أو استفسارك، وسيرد عليك فريق دعم نوى في أقرب وقت.',
                    'Describe your issue clearly so our Nawa support specialists can assist you promptly.'
                  )
                }}
              </p>
            </div>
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

          <form (ngSubmit)="onSubmit()" class="space-y-5">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <label for="ticket-category" class="nawly-label">
                  {{ i18n.pick('نوع المشكلة / التصنيف', 'Issue Category') }}
                </label>
                <select
                  id="ticket-category"
                  name="category"
                  required
                  [(ngModel)]="category"
                  class="nawly-select"
                >
                  @for (opt of categories; track opt.value) {
                    <option [value]="opt.value">
                      {{ i18n.pick(opt.ar, opt.en) }}
                    </option>
                  }
                </select>
              </div>

              <div>
                <label for="ticket-order" class="nawly-label">
                  {{ i18n.pick('الطلب المرتبط (اختياري)', 'Related Order (Optional)') }}
                </label>
                <select
                  id="ticket-order"
                  name="orderId"
                  [(ngModel)]="orderId"
                  class="nawly-select"
                >
                  <option value="">
                    {{ i18n.pick('— بدون طلب محدد —', '— Not linked to a specific order —') }}
                  </option>
                  @if (prefilledOrderMissingFromRecent()) {
                    <option [value]="orderId">
                      {{ i18n.pick('الطلب المحدد', 'Selected Order') }} ({{ orderId.slice(0, 8) }})
                    </option>
                  }
                  @for (order of recentOrders(); track order.id) {
                    <option [value]="order.id">
                      #{{ order.orderNumber }} — {{ i18n.pick(order.storeNameAr, order.storeName) }} ({{ i18n.formatEgp(order.total) }})
                    </option>
                  }
                </select>
              </div>
            </div>

            <div>
              <label for="ticket-subject" class="nawly-label">
                {{ i18n.pick('عنوان التذكرة المختصر', 'Subject') }}
              </label>
              <input
                id="ticket-subject"
                name="subject"
                type="text"
                required
                maxlength="160"
                [(ngModel)]="subject"
                [placeholder]="i18n.pick('مثال: تأخر وصول الطلب أو نقص صنف من الفاتورة', 'e.g. Missing item from my order')"
                class="nawly-input"
              />
            </div>

            <div>
              <label for="ticket-message" class="nawly-label">
                {{ i18n.pick('تفاصيل المشكلة أو الاستفسار', 'Message Details') }}
              </label>
              <textarea
                id="ticket-message"
                name="initialMessage"
                rows="5"
                required
                maxlength="2000"
                [(ngModel)]="initialMessage"
                [placeholder]="
                  i18n.pick(
                    'اكتب تفاصيل المشكلة بوضوح لمساعدتنا في حلها بسرعة...',
                    'Write all relevant details so we can resolve your request quickly...'
                  )
                "
                class="nawly-textarea"
              ></textarea>
            </div>

            <div class="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-5">
              <a routerLink="/support" class="nawly-btn-outline">
                {{ i18n.dict().cancel }}
              </a>

              <button
                type="submit"
                [disabled]="submitting() || !canSubmit()"
                class="nawly-btn-primary"
              >
                <span class="material-symbols-outlined text-lg" aria-hidden="true">send</span>
                <span>
                  {{
                    submitting()
                      ? i18n.pick('جاري إرسال التذكرة...', 'Submitting...')
                      : i18n.pick('إرسال تذكرة الدعم', 'Submit Support Ticket')
                  }}
                </span>
              </button>
            </div>
          </form>
        </section>
      </div>
    </nawly-app-shell-public>
  `,
})
export class SupportNewTicketComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly customerApi = inject(CustomerApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  protected readonly categories = CATEGORY_OPTIONS;
  protected readonly recentOrders = signal<OrderSummaryDto[]>([]);
  protected readonly submitting = signal(false);
  protected readonly errorBanner = signal<string | null>(null);

  protected category: TicketCategory = 'MissingItem';
  protected orderId = '';
  protected subject = '';
  protected initialMessage = '';

  ngOnInit(): void {
    const queryOrderId = this.route.snapshot.queryParamMap.get('orderId');
    if (queryOrderId) {
      this.orderId = queryOrderId;
    }

    this.customerApi.getMyOrders({ pageSize: 15 }).subscribe({
      next: (res) => this.recentOrders.set(res.data ?? []),
      error: () => {},
    });
  }

  protected prefilledOrderMissingFromRecent(): boolean {
    if (!this.orderId) return false;
    return !this.recentOrders().some((o) => o.id === this.orderId);
  }

  protected canSubmit(): boolean {
    return Boolean(
      this.category &&
        this.subject.trim().length >= 3 &&
        this.initialMessage.trim().length >= 5,
    );
  }

  protected onSubmit(): void {
    if (!this.canSubmit() || this.submitting()) return;

    this.submitting.set(true);
    this.errorBanner.set(null);

    this.customerApi
      .createTicket({
        category: this.category,
        orderId: this.orderId.trim() || null,
        subject: this.subject.trim(),
        initialMessage: this.initialMessage.trim(),
      })
      .pipe(finalize(() => this.submitting.set(false)))
      .subscribe({
        next: (created) => {
          this.toast.success(
            this.i18n.pick('تم إرسال تذكرة الدعم بنجاح.', 'Support ticket created successfully.'),
          );
          void this.router.navigate(['/support', created.id]);
        },
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }
}
