import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  CancelReasonCode,
  OrderDetailsDto,
  OrderStatus,
} from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';
import {
  CANCEL_REASON_CODES,
  ORDER_STATUS_LIST,
  formatDateTime,
  orderStatusMeta,
  paymentStatusMeta,
} from '../../utils/admin-format.util';

@Component({
  selector: 'nawly-admin-order-detail',
  standalone: true,
  imports: [FormsModule, RouterLink, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="تفاصيل الطلب والتدخل الإداري"
      titleEn="Admin Order Detail & Status Override"
      subtitleAr="مراجعة الأصناف، سجل الحالات، بيانات العميل والمتجر، وتعديل حالة الطلب بصلاحية الإدارة."
      subtitleEn="Full order breakdown, audit timeline, customer/store contact details, and administrative status override."
    >
      <a shellActions routerLink="/admin/orders" class="nawly-btn-outline">
        <span class="material-symbols-outlined text-lg" aria-hidden="true">arrow_back</span>
        <span>{{ i18n.pick('العودة لسجل الطلبات', 'Back to Orders') }}</span>
      </a>

      @if (loading()) {
        <div class="space-y-4">
          <div class="nawly-skeleton h-28 w-full rounded-2xl"></div>
          <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div class="nawly-skeleton h-80 lg:col-span-2 rounded-2xl"></div>
            <div class="nawly-skeleton h-80 rounded-2xl"></div>
          </div>
        </div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-card p-6 space-y-4 max-w-xl">
          <div class="nawly-banner-error" role="alert">
            <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
            <span>{{ err }}</span>
          </div>
          <button type="button" class="nawly-btn-primary" (click)="loadOrder()">
            {{ i18n.dict().retry }}
          </button>
        </div>
      } @else if (order(); as o) {
        <!-- Summary Header Card -->
        <section class="nawly-card p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div class="space-y-1.5">
            <div class="flex flex-wrap items-center gap-2.5">
              <span class="text-xl sm:text-2xl font-code font-bold text-[#0F1D33] ltr-num">
                #{{ o.orderNumber }}
              </span>
              <span
                class="inline-flex items-center px-3 py-1 rounded-full text-xs font-label font-bold border"
                [class]="statusBadge(o.status).classes"
              >
                {{ i18n.pick(statusBadge(o.status).ar, statusBadge(o.status).en) }}
              </span>
              <span
                class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-label font-bold border"
                [class]="payBadge(o.paymentStatus).classes"
              >
                {{ o.paymentMethod }} • {{ i18n.pick(payBadge(o.paymentStatus).ar, payBadge(o.paymentStatus).en) }}
              </span>
            </div>
            <p class="text-xs text-slate-500">
              {{ i18n.pick('تاريخ الإنشاء:', 'Placed:') }}
              <span class="ltr-num font-semibold">{{ fmtDate(o.placedAt) }}</span>
              @if (o.deliveryConfirmationCode) {
                <span class="ms-3 px-2 py-0.5 rounded-md bg-orange-50 text-[#E84E0F] font-code font-bold ltr-num">
                  PIN: {{ o.deliveryConfirmationCode }}
                </span>
              }
            </p>
          </div>

          <div class="text-end">
            <p class="text-xs text-slate-500">{{ i18n.pick('إجمالي الطلب', 'Order Total') }}</p>
            <p class="text-2xl sm:text-3xl font-headline font-bold text-[#E84E0F] nawly-price">
              {{ i18n.formatEgp(o.total) }}
            </p>
          </div>
        </section>

        <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <!-- Left 2 cols: Items + History -->
          <div class="lg:col-span-2 space-y-6">
            <!-- Items Breakdown -->
            <section class="nawly-card p-5 sm:p-6 space-y-4">
              <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
                {{ i18n.pick('أصناف الطلب والفاتورة', 'Order Items & Totals') }}
              </h3>

              <div class="divide-y divide-slate-100">
                @for (item of o.items; track item.id) {
                  <div class="py-3 flex items-start justify-between gap-4">
                    <div class="space-y-1">
                      <p class="font-bold text-[#0F1D33]">
                        <span class="ltr-num text-[#E84E0F] me-1">{{ item.quantity }}×</span>
                        {{ i18n.pick(item.productNameAr, item.productName) }}
                      </p>
                      @if (item.options.length > 0) {
                        <div class="flex flex-wrap gap-1.5">
                          @for (opt of item.options; track opt.optionName) {
                            <span class="text-xs px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                              {{ i18n.pick(opt.groupNameAr, opt.groupName) }}: {{ i18n.pick(opt.optionNameAr, opt.optionName) }}
                            </span>
                          }
                        </div>
                      }
                      @if (item.note) {
                        <p class="text-xs text-amber-700 bg-amber-50 px-2.5 py-1 rounded-lg">
                          {{ i18n.pick('ملاحظة:', 'Note:') }} {{ item.note }}
                        </p>
                      }
                    </div>
                    <span class="font-headline font-bold text-[#0F1D33] nawly-price shrink-0">
                      {{ i18n.formatEgp(item.lineTotal) }}
                    </span>
                  </div>
                }
              </div>

              <div class="border-t border-slate-200 pt-4 space-y-1.5 text-sm">
                <div class="flex justify-between text-slate-600">
                  <span>{{ i18n.pick('المجموع الفرعي', 'Subtotal') }}</span>
                  <span class="nawly-price">{{ i18n.formatEgp(o.subtotal) }}</span>
                </div>
                <div class="flex justify-between text-slate-600">
                  <span>{{ i18n.pick('رسوم التوصيل', 'Delivery Fee') }}</span>
                  <span class="nawly-price">{{ i18n.formatEgp(o.deliveryFee) }}</span>
                </div>
                @if (o.serviceFee > 0) {
                  <div class="flex justify-between text-slate-600">
                    <span>{{ i18n.pick('رسوم الخدمة', 'Service Fee') }}</span>
                    <span class="nawly-price">{{ i18n.formatEgp(o.serviceFee) }}</span>
                  </div>
                }
                @if (o.discountAmount > 0) {
                  <div class="flex justify-between text-emerald-700 font-semibold">
                    <span>{{ i18n.pick('الخصم', 'Discount') }}</span>
                    <span class="nawly-price">-{{ i18n.formatEgp(o.discountAmount) }}</span>
                  </div>
                }
                <div class="flex justify-between text-base font-headline font-bold text-[#0F1D33] pt-2 border-t border-slate-100">
                  <span>{{ i18n.pick('الإجمالي النهائي', 'Total') }}</span>
                  <span class="nawly-price">{{ i18n.formatEgp(o.total) }}</span>
                </div>
              </div>
            </section>

            <!-- Status Timeline -->
            <section class="nawly-card p-5 sm:p-6 space-y-4">
              <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
                {{ i18n.pick('سجل تتبع وتغييرات الحالة', 'Order Status Timeline') }}
              </h3>

              @if (o.history.length === 0) {
                <p class="text-sm text-slate-500">{{ i18n.pick('لا توجد تغييرات مسجلة بعد.', 'No transitions recorded yet.') }}</p>
              } @else {
                <ol class="space-y-3">
                  @for (h of o.history; track h.at + h.toStatus) {
                    <li class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div class="space-y-1">
                        <div class="flex flex-wrap items-center gap-2 text-xs font-bold">
                          <span class="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-600">
                            {{ i18n.pick(statusBadge(h.fromStatus).ar, statusBadge(h.fromStatus).en) }}
                          </span>
                          <span class="text-slate-400">→</span>
                          <span class="px-2.5 py-0.5 rounded-md border" [class]="statusBadge(h.toStatus).classes">
                            {{ i18n.pick(statusBadge(h.toStatus).ar, statusBadge(h.toStatus).en) }}
                          </span>
                          <span class="text-slate-500 font-normal">({{ h.actorRole }})</span>
                        </div>
                        @if (h.reasonCode || h.reasonText) {
                          <p class="text-xs text-slate-600">
                            @if (h.reasonCode) {
                              <strong class="me-1">[{{ h.reasonCode }}]</strong>
                            }
                            {{ h.reasonText }}
                          </p>
                        }
                      </div>
                      <span class="text-xs text-slate-500 ltr-num shrink-0">{{ fmtDate(h.at) }}</span>
                    </li>
                  }
                </ol>
              }
            </section>
          </div>

          <!-- Right col: Customer/Store/Courier Info + Admin Status Override -->
          <div class="space-y-6">
            <section class="nawly-card p-5 space-y-4 text-sm">
              <h3 class="text-base font-headline font-bold text-[#0F1D33]">
                {{ i18n.pick('بيانات الأطراف والتوصيل', 'Parties & Delivery Info') }}
              </h3>

              <div class="space-y-1 pb-3 border-b border-slate-100">
                <p class="text-xs text-slate-500">{{ i18n.pick('المتجر', 'Store') }}</p>
                <p class="font-bold text-[#0F1D33]">{{ i18n.pick(o.storeNameAr, o.storeName) }}</p>
              </div>

              <div class="space-y-1 pb-3 border-b border-slate-100">
                <p class="text-xs text-slate-500">{{ i18n.pick('العميل', 'Customer') }}</p>
                <p class="font-bold text-[#0F1D33]">{{ o.customerName }}</p>
                <p class="font-code text-xs text-slate-600 ltr-num">{{ o.customerPhone }}</p>
              </div>

              <div class="space-y-1 pb-3 border-b border-slate-100">
                <p class="text-xs text-slate-500">{{ i18n.pick('عنوان التسليم', 'Delivery Address') }}</p>
                @if (o.areaName || o.addressDescription) {
                  <p class="font-semibold text-[#0F1D33]">
                    {{ o.addressLabel ? o.addressLabel + ' — ' : '' }}{{ o.areaName }}
                  </p>
                  <p class="text-xs text-slate-600">{{ o.addressDescription }}</p>
                  @if (o.deliveryNotes || o.customerNote) {
                    <p class="text-xs text-amber-800 bg-amber-50 p-2 rounded-lg mt-1">
                      {{ o.deliveryNotes || o.customerNote }}
                    </p>
                  }
                } @else {
                  <p class="text-xs text-slate-500">{{ i18n.pick('استلام من الفرع', 'Store Pickup') }}</p>
                }
              </div>

              <div class="space-y-1">
                <p class="text-xs text-slate-500">{{ i18n.pick('المندوب', 'Assigned Courier') }}</p>
                @if (o.courierFirstName) {
                  <p class="font-bold text-[#0F1D33]">{{ o.courierFirstName }}</p>
                  <p class="font-code text-xs text-slate-600 ltr-num">{{ o.courierPhone }}</p>
                } @else {
                  <p class="text-xs text-slate-500">{{ i18n.pick('لم يُعيّن مندوب بعد', 'No courier assigned') }}</p>
                }
              </div>
            </section>

            <!-- Admin Status Override Form -->
            <section class="nawly-card p-5 space-y-4 border-orange-200 bg-orange-50/30">
              <div class="flex items-center gap-2">
                <span class="material-symbols-outlined text-[#E84E0F]" aria-hidden="true">gavel</span>
                <h3 class="text-base font-headline font-bold text-[#0F1D33]">
                  {{ i18n.pick('تدخل إداري لتغيير الحالة', 'Admin Status Override') }}
                </h3>
              </div>

              @if (overrideError(); as oErr) {
                <div class="nawly-banner-error" role="alert">
                  <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
                  <span>{{ oErr }}</span>
                </div>
              }

              <form (ngSubmit)="submitOverride()" class="space-y-3.5">
                <div>
                  <label for="newStatus" class="nawly-label">
                    {{ i18n.pick('الحالة الجديدة', 'New Status') }}
                  </label>
                  <select
                    id="newStatus"
                    name="newStatus"
                    class="nawly-select"
                    [(ngModel)]="newStatus"
                    required
                  >
                    @for (st of statuses; track st) {
                      <option [value]="st">
                        {{ i18n.pick(statusBadge(st).ar, statusBadge(st).en) }}
                      </option>
                    }
                  </select>
                </div>

                <div>
                  <label for="reasonCode" class="nawly-label">
                    {{ i18n.pick('كود السبب', 'Reason Code') }}
                  </label>
                  <select
                    id="reasonCode"
                    name="reasonCode"
                    class="nawly-select"
                    [(ngModel)]="reasonCode"
                  >
                    @for (rc of reasonCodes; track rc.code) {
                      <option [value]="rc.code">{{ i18n.pick(rc.ar, rc.en) }}</option>
                    }
                  </select>
                </div>

                <div>
                  <label for="reasonText" class="nawly-label">
                    {{ i18n.pick('توضيح سبب التدخل الإداري', 'Audit Note / Reason Details') }}
                  </label>
                  <textarea
                    id="reasonText"
                    name="reasonText"
                    class="nawly-textarea"
                    [(ngModel)]="reasonText"
                    required
                    [placeholder]="i18n.pick('اكتب سبب التدخل ليُحفظ في سجل التدقيق...', 'Required audit reason for overriding status...')"
                  ></textarea>
                </div>

                <button
                  type="submit"
                  class="nawly-btn-primary w-full"
                  [disabled]="submittingOverride() || !reasonText.trim()"
                >
                  <span class="material-symbols-outlined text-lg" aria-hidden="true">published_with_changes</span>
                  <span>
                    {{
                      submittingOverride()
                        ? i18n.dict().loading
                        : i18n.pick('تأكيد تحديث الحالة', 'Apply Status Override')
                    }}
                  </span>
                </button>
              </form>
            </section>
          </div>
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminOrderDetailComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly route = inject(ActivatedRoute);
  private readonly adminApi = inject(AdminApiService);
  private readonly toast = inject(ToastService);

  protected readonly statuses = ORDER_STATUS_LIST;
  protected readonly reasonCodes = CANCEL_REASON_CODES;
  protected readonly statusBadge = orderStatusMeta;
  protected readonly payBadge = paymentStatusMeta;

  protected readonly order = signal<OrderDetailsDto | null>(null);
  protected readonly loading = signal(true);
  protected readonly errorMsg = signal<string | null>(null);
  protected readonly submittingOverride = signal(false);
  protected readonly overrideError = signal<string | null>(null);

  protected newStatus: OrderStatus = 'Accepted';
  protected reasonCode: CancelReasonCode = 'AdminIntervention';
  protected reasonText = '';

  private orderId = '';

  ngOnInit(): void {
    this.orderId = this.route.snapshot.paramMap.get('id') ?? '';
    this.loadOrder();
  }

  protected fmtDate(iso: string | null | undefined): string {
    return formatDateTime(iso, this.i18n.locale());
  }

  protected loadOrder(): void {
    if (!this.orderId) return;
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getOrderDetails(this.orderId)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => {
          this.order.set(res);
          this.newStatus = res.status;
        },
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected submitOverride(): void {
    const trimmedReason = this.reasonText.trim();
    if (!this.orderId || !trimmedReason) return;

    this.submittingOverride.set(true);
    this.overrideError.set(null);

    this.adminApi
      .changeOrderStatus(this.orderId, {
        newStatus: this.newStatus,
        reasonCode: this.reasonCode,
        reasonText: trimmedReason,
      })
      .pipe(finalize(() => this.submittingOverride.set(false)))
      .subscribe({
        next: (updated) => {
          this.order.set(updated);
          this.reasonText = '';
          this.toast.success(
            this.i18n.pick('تم تحديث حالة الطلب بنجاح.', 'Order status updated successfully.'),
          );
        },
        error: (err) => this.overrideError.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
