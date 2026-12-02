import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { AuditLogDto } from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';
import { formatDateTime } from '../../utils/admin-format.util';

@Component({
  selector: 'nawly-admin-audit-logs',
  standalone: true,
  imports: [FormsModule, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="سجل التدقيق الأمني والعمليات"
      titleEn="Security Audit Logs"
      subtitleAr="مراقبة تاريخ الإجراءات الإدارية الحساسة والتغييرات على الكيانات."
      subtitleEn="Inspect immutable audit logs of administrative actions and entity changes."
    >
      <button shellActions type="button" class="nawly-btn-outline" [disabled]="loading()" (click)="loadLogs()">
        <span class="material-symbols-outlined text-lg" aria-hidden="true">refresh</span>
        <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
      </button>

      <section class="nawly-card p-4 sm:p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div class="md:col-span-5">
          <label for="audit-entity" class="nawly-label">{{ i18n.pick('الكيان (Entity Type)', 'Entity Type') }}</label>
          <input id="audit-entity" name="entityType" type="text" [(ngModel)]="entityType" placeholder="e.g. Store, AppUser, Order" class="nawly-input font-code" dir="ltr" />
        </div>
        <div class="md:col-span-5">
          <label for="audit-action" class="nawly-label">{{ i18n.pick('الإجراء (Action)', 'Action') }}</label>
          <input id="audit-action" name="action" type="text" [(ngModel)]="action" placeholder="e.g. ApproveStore, SuspendUser" class="nawly-input font-code" dir="ltr" />
        </div>
        <div class="md:col-span-2">
          <button type="button" (click)="applyFilter()" class="nawly-btn-primary w-full">
            {{ i18n.pick('بحث', 'Filter') }}
          </button>
        </div>
      </section>

      @if (loading()) {
        <div class="nawly-skeleton h-72 w-full rounded-2xl"></div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-banner-error">{{ err }}</div>
      } @else if (logs().length === 0) {
        <div class="nawly-card p-10 text-center text-sm text-slate-500">
          {{ i18n.pick('لا توجد سجلات تدقيق مطابقة.', 'No audit logs found.') }}
        </div>
      } @else {
        <div class="nawly-card overflow-hidden">
          <div class="overflow-x-auto">
            <table class="w-full text-sm text-start">
              <thead class="bg-slate-50 border-b border-slate-200 text-xs font-label font-bold text-slate-600">
                <tr>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('التوقيت', 'At') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الإجراء', 'Action') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الكيان', 'Entity') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('القيمة القديمة -> الجديدة', 'Old -> New') }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                @for (log of logs(); track log.id) {
                  <tr>
                    <td class="py-3 px-4 text-xs text-slate-500 ltr-num">{{ fmtDate(log.at) }}</td>
                    <td class="py-3 px-4">
                      <span class="font-code font-bold text-xs text-[#0F1D33]">{{ log.action }}</span>
                      <span class="block text-[11px] text-slate-500">{{ log.role }}</span>
                    </td>
                    <td class="py-3 px-4 text-xs font-code text-slate-700" dir="ltr">
                      {{ log.entityType }} / {{ log.entityId }}
                    </td>
                    <td class="py-3 px-4 text-xs font-code text-slate-600" dir="ltr">
                      {{ log.oldValuesJson || '—' }} → {{ log.newValuesJson || '—' }}
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>

          <div class="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span class="ltr-num">{{ totalCount() }} — {{ pageIndex() }} / {{ totalPages() }}</span>
            <div class="flex gap-2">
              <button type="button" class="nawly-btn-outline !min-h-[36px] !py-1 !px-3 text-xs" [disabled]="pageIndex() <= 1" (click)="goPage(pageIndex() - 1)">
                {{ i18n.dict().back }}
              </button>
              <button type="button" class="nawly-btn-outline !min-h-[36px] !py-1 !px-3 text-xs" [disabled]="pageIndex() >= totalPages()" (click)="goPage(pageIndex() + 1)">
                {{ i18n.dict().next }}
              </button>
            </div>
          </div>
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminAuditLogsComponent implements OnInit {
  private readonly adminApi = inject(AdminApiService);
  protected readonly i18n = inject(I18nService);

  protected entityType = '';
  protected action = '';
  protected readonly pageIndex = signal(1);
  protected readonly pageSize = 25;
  protected readonly totalCount = signal(0);
  protected readonly logs = signal<AuditLogDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly errorMsg = signal<string | null>(null);

  protected readonly totalPages = computed(() => Math.max(1, Math.ceil(this.totalCount() / this.pageSize)));

  ngOnInit(): void {
    this.loadLogs();
  }

  protected fmtDate(iso: string): string {
    return formatDateTime(iso, this.i18n.locale());
  }

  protected applyFilter(): void {
    this.pageIndex.set(1);
    this.loadLogs();
  }

  protected goPage(p: number): void {
    this.pageIndex.set(p);
    this.loadLogs();
  }

  protected loadLogs(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getAuditLogs({
        entityType: this.entityType || null,
        action: this.action || null,
        pageIndex: this.pageIndex(),
        pageSize: this.pageSize,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => {
          this.logs.set(res.data ?? []);
          this.totalCount.set(res.totalCount ?? 0);
        },
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
