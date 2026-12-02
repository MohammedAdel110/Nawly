import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { SystemSettingDto } from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';

@Component({
  selector: 'nawly-admin-settings',
  standalone: true,
  imports: [FormsModule, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="إعدادات النظام العامة"
      titleEn="System & Feature Settings"
      subtitleAr="إدارة مفاتيح وقيم الإعدادات التشغيلية العامة للمنصة."
      subtitleEn="Inspect and update platform-level configuration keys."
    >
      <button shellActions type="button" class="nawly-btn-outline" [disabled]="loading()" (click)="loadSettings()">
        <span class="material-symbols-outlined text-lg" aria-hidden="true">refresh</span>
        <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
      </button>

      <!-- Upsert Setting Form -->
      <section class="nawly-card p-5 sm:p-6 space-y-4">
        <h2 class="text-base font-headline font-bold text-[#0F1D33]">
          {{ i18n.pick('إضافة أو تحديث إعداد', 'Add or Update Setting') }}
        </h2>

        <form (ngSubmit)="saveSetting()" class="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div class="md:col-span-3">
            <label for="set-key" class="nawly-label">{{ i18n.pick('المفتاح (Key)', 'Key') }}</label>
            <input id="set-key" name="newKey" type="text" required [(ngModel)]="newKey" class="nawly-input font-code" dir="ltr" />
          </div>
          <div class="md:col-span-3">
            <label for="set-val" class="nawly-label">{{ i18n.pick('القيمة', 'Value') }}</label>
            <input id="set-val" name="newValue" type="text" required [(ngModel)]="newValue" class="nawly-input font-code" dir="ltr" />
          </div>
          <div class="md:col-span-2">
            <label for="set-type" class="nawly-label">{{ i18n.pick('النوع', 'Type') }}</label>
            <select id="set-type" name="newType" [(ngModel)]="newType" class="nawly-select">
              <option value="string">string</option>
              <option value="number">number</option>
              <option value="boolean">boolean</option>
              <option value="json">json</option>
            </select>
          </div>
          <div class="md:col-span-2">
            <label for="set-desc" class="nawly-label">{{ i18n.pick('الوصف', 'Description') }}</label>
            <input id="set-desc" name="newDesc" type="text" [(ngModel)]="newDesc" class="nawly-input" />
          </div>
          <div class="md:col-span-2">
            <button type="submit" [disabled]="savingKey() !== null" class="nawly-btn-primary w-full">
              {{ i18n.pick('حفظ', 'Save') }}
            </button>
          </div>
        </form>
      </section>

      @if (loading()) {
        <div class="nawly-skeleton h-64 w-full rounded-2xl"></div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-banner-error">{{ err }}</div>
      } @else if (settings().length === 0) {
        <div class="nawly-card p-10 text-center text-sm text-slate-500">
          {{ i18n.pick('لا توجد إعدادات مخزنة حالياً.', 'No system settings configured yet.') }}
        </div>
      } @else {
        <div class="nawly-card divide-y divide-slate-100">
          @for (item of settings(); track item.key) {
            <div class="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div class="space-y-1 min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <strong class="font-code text-sm text-[#0F1D33]" dir="ltr">{{ item.key }}</strong>
                  <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-code">{{ item.type }}</span>
                </div>
                @if (item.description) {
                  <p class="text-xs text-slate-500">{{ item.description }}</p>
                }
              </div>

              <div class="flex items-center gap-2 shrink-0">
                <input
                  type="text"
                  [ngModel]="item.value"
                  (ngModelChange)="item.value = $event"
                  class="nawly-input w-48 py-2 text-xs font-code"
                  dir="ltr"
                />
                <button
                  type="button"
                  [disabled]="savingKey() === item.key"
                  (click)="updateRow(item)"
                  class="nawly-btn-primary !min-h-[38px] !py-1.5 !px-3.5 text-xs"
                >
                  {{ savingKey() === item.key ? i18n.dict().loading : i18n.pick('حفظ', 'Save') }}
                </button>
              </div>
            </div>
          }
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminSettingsComponent implements OnInit {
  private readonly adminApi = inject(AdminApiService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly settings = signal<SystemSettingDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly savingKey = signal<string | null>(null);
  protected readonly errorMsg = signal<string | null>(null);

  protected newKey = '';
  protected newValue = '';
  protected newType = 'string';
  protected newDesc = '';

  ngOnInit(): void {
    this.loadSettings();
  }

  protected loadSettings(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getSettings()
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (rows) => this.settings.set(rows ?? []),
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected saveSetting(): void {
    if (!this.newKey.trim()) return;
    const dto: SystemSettingDto = {
      key: this.newKey.trim(),
      value: this.newValue,
      type: this.newType,
      description: this.newDesc.trim() || null,
    };
    this.upsert(dto, () => {
      this.newKey = '';
      this.newValue = '';
      this.newDesc = '';
      this.loadSettings();
    });
  }

  protected updateRow(item: SystemSettingDto): void {
    this.upsert(item);
  }

  private upsert(dto: SystemSettingDto, after?: () => void): void {
    this.savingKey.set(dto.key);
    this.adminApi
      .upsertSetting(dto)
      .pipe(finalize(() => this.savingKey.set(null)))
      .subscribe({
        next: () => {
          this.toast.success(this.i18n.pick('تم حفظ الإعداد بنجاح.', 'Setting saved.'));
          after?.();
        },
        error: (err) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
