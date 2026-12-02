import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { RoleName } from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';

@Component({
  selector: 'nawly-admin-broadcast',
  standalone: true,
  imports: [FormsModule, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="الإشعارات الجماعية والتنبيهات"
      titleEn="Announcements & Broadcasts"
      subtitleAr="إرسال إشعار فوري داخل التطبيق لجميع المستخدمين أو لفئة محددة في قرية نوى."
      subtitleEn="Dispatch instant in-app notifications to all users or specific roles across NAWA."
    >
      <section class="max-w-3xl nawly-card p-6 sm:p-8 space-y-5">
        @if (errorMsg()) {
          <div class="nawly-banner-error" role="alert">
            <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
            <span>{{ errorMsg() }}</span>
          </div>
        }
        @if (successMsg()) {
          <div class="nawly-banner-success" role="status">
            <span class="material-symbols-outlined shrink-0" aria-hidden="true">check_circle</span>
            <span>{{ successMsg() }}</span>
          </div>
        }

        <form (ngSubmit)="sendBroadcast()" class="space-y-4">
          <div>
            <label for="bc-role" class="nawly-label">{{ i18n.pick('الجمهور المستهدف', 'Target Audience') }}</label>
            <select id="bc-role" name="targetRole" [(ngModel)]="targetRole" class="nawly-select">
              <option value="">{{ i18n.pick('جميع المستخدمين', 'All Users') }}</option>
              <option value="Customer">{{ i18n.pick('العملاء فقط', 'Customers Only') }}</option>
              <option value="StoreOwner">{{ i18n.pick('أصحاب المتاجر فقط', 'Store Owners Only') }}</option>
              <option value="Courier">{{ i18n.pick('كباتن التوصيل فقط', 'Couriers Only') }}</option>
            </select>
          </div>

          <div>
            <label for="bc-title" class="nawly-label">{{ i18n.pick('عنوان الإشعار', 'Notification Title') }}</label>
            <input
              id="bc-title"
              name="title"
              type="text"
              required
              maxlength="150"
              [(ngModel)]="title"
              [placeholder]="i18n.pick('مثال: عروض نهاية الأسبوع في نوى', 'e.g. Weekend offers in Nawa')"
              class="nawly-input"
            />
          </div>

          <div>
            <label for="bc-body" class="nawly-label">{{ i18n.pick('نص الرسالة', 'Notification Body') }}</label>
            <textarea
              id="bc-body"
              name="body"
              rows="4"
              required
              maxlength="1000"
              [(ngModel)]="body"
              [placeholder]="i18n.pick('اكتب تفاصيل الإعلان أو التنبيه...', 'Write announcement message...')"
              class="nawly-textarea"
            ></textarea>
          </div>

          <button type="submit" [disabled]="sending()" class="nawly-btn-primary">
            <span class="material-symbols-outlined text-lg" aria-hidden="true">campaign</span>
            <span>{{ sending() ? i18n.pick('جاري الإرسال...', 'Sending...') : i18n.pick('إرسال الإشعار الجماعي الآن', 'Send Broadcast Now') }}</span>
          </button>
        </form>
      </section>
    </nawly-admin-shell>
  `,
})
export class AdminBroadcastComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected targetRole: RoleName | '' = '';
  protected title = '';
  protected body = '';

  protected readonly sending = signal(false);
  protected readonly errorMsg = signal<string | null>(null);
  protected readonly successMsg = signal<string | null>(null);

  protected sendBroadcast(): void {
    this.errorMsg.set(null);
    this.successMsg.set(null);
    if (!this.title.trim() || !this.body.trim()) return;

    this.sending.set(true);
    this.adminApi
      .broadcastNotification({
        targetRole: this.targetRole || null,
        title: this.title.trim(),
        body: this.body.trim(),
        channels: 'InApp',
      })
      .pipe(finalize(() => this.sending.set(false)))
      .subscribe({
        next: () => {
          this.title = '';
          this.body = '';
          const msg = this.i18n.pick('تم بث الإشعار الجماعي بنجاح.', 'Broadcast notification sent.');
          this.successMsg.set(msg);
          this.toast.success(msg);
        },
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
