import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  SettlementDto,
  SettlementPartyType,
  SettlementStatus,
} from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';
import { formatDateShort, settlementStatusMeta } from '../../utils/admin-format.util';

@Component({
  selector: 'nawly-admin-settlements',
  standalone: true,
  imports: [FormsModule, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="تسويات المتاجر والمناديب"
      titleEn="Store & Courier Settlements"
      subtitleAr="إصدار كشوف التسوية الدورية، اعتمادها مالياً، وتوثيق أرقام إيصالات الصرف."
      subtitleEn="Generate periodic settlements, approve batches, and record payout references."
    >
      <button
        shellActions
        type="button"
        class="nawly-btn-outline"
        [disabled]="loading()"
        (click)="loadSettlements()"
      >
        <span class="material-symbols-outlined text-lg" aria-hidden="true">refresh</span>
        <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
      </button>

      <!-- Generate Settlements Form -->
      <section class="nawly-card p-5 space-y-4">
        <h2 class="text-base font-headline font-bold text-[#0F1D33]">
          {{ i18n.pick('إصدار تسويات فترة جديدة', 'Generate Periodic Settlements') }}
        </h2>

        <form (ngSubmit)="generate()" class="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div>
            <label for="gen-party" class="nawly-label">{{ i18n.pick('الجهة', 'Party Type') }}</label>
            <select id="gen-party" name="genPartyType" [(ngModel)]="genPartyType" class="nawly-select">
              <option value="">{{ i18n.pick('المتاجر والمناديب معاً', 'Both Stores & Couriers') }}</option>
              <option value="Store">{{ i18n.pick('المتاجر فقط', 'Stores Only') }}</option>
              <option value="Courier">{{ i18n.pick('المناديب فقط', 'Couriers Only') }}</option>
            </select>
          </div>
          <div>
            <label for="gen-start" class="nawly-label">{{ i18n.pick('من تاريخ', 'From Date') }}</label>
            <input id="gen-start" name="genStart" type="date" required [(ngModel)]="genStart" class="nawly-input ltr-num" dir="ltr" />
          </div>
          <div>
            <label for="gen-end" class="nawly-label">{{ i18n.pick('إلى تاريخ', 'To Date') }}</label>
            <input id="gen-end" name="genEnd" type="date" required [(ngModel)]="genEnd" class="nawly-input ltr-num" dir="ltr" />
          </div>
          <button type="submit" [disabled]="generating()" class="nawly-btn-primary">
            {{ generating() ? i18n.dict().loading : i18n.pick('إصدار التسويات', 'Generate') }}
          </button>
        </form>
      </section>

      <!-- Mark Paid Modal/Panel -->
      @if (markPaidTarget(); as target) {
        <section class="nawly-card border-2 border-emerald-500 p-5 space-y-3">
          <div class="flex items-center justify-between">
            <h3 class="font-headline font-bold text-slate-900">
              {{ i18n.pick('تسجيل صرف مستحقات:', 'Record Payout For:') }} {{ target.partyName }}
              ({{ i18n.formatEgp(target.netAmount) }})
            </h3>
            <button type="button" (click)="markPaidTarget.set(null)" class="text-xs font-bold text-slate-500 cursor-pointer">
              {{ i18n.dict().close }}
            </button>
          </div>
          <form (ngSubmit)="submitMarkPaid()" class="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              name="paymentReference"
              required
              [(ngModel)]="paymentReference"
              [placeholder]="i18n.pick('رقم الإيصال أو التحويل البنكي / المحفظة...', 'Bank / Wallet transfer or receipt reference...')"
              class="nawly-input flex-1"
            />
            <button type="submit" [disabled]="actingId() === target.id" class="nawly-btn-primary">
              {{ i18n.pick('تأكيد الصرف', 'Confirm Paid') }}
            </button>
          </form>
        </section>
      }

      <!-- Filters -->
      <section class="nawly-card p-4 flex flex-wrap gap-3">
        <select name="filterParty" [(ngModel)]="filterParty" (ngModelChange)="loadSettlements()" class="nawly-select w-48">
          <option value="">{{ i18n.pick('كل الأطراف', 'All Parties') }}</option>
          <option value="Store">{{ i18n.pick('المتاجر', 'Stores') }}</option>
          <option value="Courier">{{ i18n.pick('المناديب', 'Couriers') }}</option>
        </select>

        <select name="filterStatus" [(ngModel)]="filterStatus" (ngModelChange)="loadSettlements()" class="nawly-select w-48">
          <option value="">{{ i18n.pick('كل الحالات', 'All Statuses') }}</option>
          <option value="Draft">{{ i18n.pick('مسودة', 'Draft') }}</option>
          <option value="Approved">{{ i18n.pick('معتمدة', 'Approved') }}</option>
          <option value="Paid">{{ i18n.pick('تم الصرف', 'Paid') }}</option>
        </select>
      </section>

      @if (loading()) {
        <div class="nawly-skeleton h-64 w-full rounded-2xl"></div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-banner-error">{{ err }}</div>
      } @else if (settlements().length === 0) {
        <div class="nawly-card p-10 text-center text-sm text-slate-500">
          {{ i18n.pick('لا توجد تسويات مطابقة حالياً.', 'No settlements found.') }}
        </div>
      } @else {
        <div class="nawly-card overflow-hidden">
          <div class="overflow-x-auto">
            <table class="w-full text-sm text-start">
              <thead class="bg-slate-50 border-b border-slate-200 text-xs font-label font-bold text-slate-600">
                <tr>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الطرف', 'Party') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الفترة', 'Period') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الإجمالي', 'Gross') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الصافي', 'Net') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الحالة', 'Status') }}</th>
                  <th class="py-3.5 px-4 text-end">{{ i18n.pick('إجراء', 'Actions') }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                @for (stl of settlements(); track stl.id) {
                  <tr>
                    <td class="py-3.5 px-4">
                      <strong class="block text-[#0F1D33]">{{ stl.partyName }}</strong>
                      <span class="text-xs text-slate-500">{{ stl.partyType }}</span>
                    </td>
                    <td class="py-3.5 px-4 text-xs text-slate-600 ltr-num">
                      {{ fmtShort(stl.periodStart) }} – {{ fmtShort(stl.periodEnd) }}
                    </td>
                    <td class="py-3.5 px-4 nawly-price">{{ i18n.formatEgp(stl.grossAmount) }}</td>
                    <td class="py-3.5 px-4 font-headline font-bold text-emerald-700 nawly-price">{{ i18n.formatEgp(stl.netAmount) }}</td>
                    <td class="py-3.5 px-4">
                      <span class="px-2.5 py-0.5 rounded-full text-xs font-label font-bold border" [class]="stlBadge(stl.status).classes">
                        {{ i18n.pick(stlBadge(stl.status).ar, stlBadge(stl.status).en) }}
                      </span>
                    </td>
                    <td class="py-3.5 px-4 text-end space-x-2">
                      @if (stl.status === 'Draft') {
                        <button
                          type="button"
                          [disabled]="actingId() === stl.id"
                          (click)="approve(stl)"
                          class="min-h-[36px] px-3 py-1 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-label font-bold cursor-pointer"
                        >
                          {{ i18n.pick('اعتماد', 'Approve') }}
                        </button>
                      } @else if (stl.status === 'Approved') {
                        <button
                          type="button"
                          (click)="openMarkPaid(stl)"
                          class="min-h-[36px] px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-label font-bold cursor-pointer"
                        >
                          {{ i18n.pick('تسجيل الصرف', 'Mark Paid') }}
                        </button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminSettlementsComponent implements OnInit {
  private readonly adminApi = inject(AdminApiService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly settlements = signal<SettlementDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly generating = signal(false);
  protected readonly actingId = signal<string | null>(null);
  protected readonly errorMsg = signal<string | null>(null);

  protected filterParty: SettlementPartyType | '' = '';
  protected filterStatus: SettlementStatus | '' = '';

  protected genPartyType: SettlementPartyType | '' = '';
  protected genStart = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
  protected genEnd = new Date().toISOString().slice(0, 10);

  protected readonly markPaidTarget = signal<SettlementDto | null>(null);
  protected paymentReference = '';

  protected readonly stlBadge = settlementStatusMeta;

  ngOnInit(): void {
    this.loadSettlements();
  }

  protected fmtShort(iso: string): string {
    return formatDateShort(iso, this.i18n.locale());
  }

  protected loadSettlements(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getSettlements({
        partyType: this.filterParty || null,
        status: this.filterStatus || null,
        pageIndex: 1,
        pageSize: 30,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => this.settlements.set(res.data ?? []),
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected generate(): void {
    if (!this.genStart || !this.genEnd) return;
    this.generating.set(true);
    this.adminApi
      .generateSettlements({
        partyType: this.genPartyType || null,
        periodStart: new Date(`${this.genStart}T00:00:00Z`).toISOString(),
        periodEnd: new Date(`${this.genEnd}T23:59:59Z`).toISOString(),
      })
      .pipe(finalize(() => this.generating.set(false)))
      .subscribe({
        next: (created) => {
          this.toast.success(
            this.i18n.pick(`تم إصدار ${created.length} كشف تسوية.`, `Generated ${created.length} settlements.`),
          );
          this.loadSettlements();
        },
        error: (err) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected approve(stl: SettlementDto): void {
    this.actingId.set(stl.id);
    this.adminApi
      .approveSettlement(stl.id)
      .pipe(finalize(() => this.actingId.set(null)))
      .subscribe({
        next: () => {
          this.toast.success(this.i18n.pick('تم اعتماد التسوية.', 'Settlement approved.'));
          this.loadSettlements();
        },
        error: (err) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected openMarkPaid(stl: SettlementDto): void {
    this.markPaidTarget.set(stl);
    this.paymentReference = '';
  }

  protected submitMarkPaid(): void {
    const target = this.markPaidTarget();
    if (!target || !this.paymentReference.trim()) return;
    this.actingId.set(target.id);
    this.adminApi
      .markSettlementPaid(target.id, this.paymentReference.trim())
      .pipe(finalize(() => this.actingId.set(null)))
      .subscribe({
        next: () => {
          this.toast.success(this.i18n.pick('تم تسجيل الصرف بنجاح.', 'Settlement marked paid.'));
          this.markPaidTarget.set(null);
          this.loadSettlements();
        },
        error: (err) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
