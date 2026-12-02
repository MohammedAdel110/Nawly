import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { PlatformDashboardDto } from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';

@Component({
  selector: 'nawly-admin-dashboard',
  standalone: true,
  imports: [RouterLink, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="نظرة عامة على التشغيل"
      titleEn="Executive Operations Overview"
      subtitleAr="مؤشرات الأداء الفورية لسوق قرية نوى، الطلبات النشطة، وطلبات اعتماد الشركاء."
      subtitleEn="Real-time KPIs across Nawa marketplace orders, couriers, stores, and support queues."
    >
      <button
        shellActions
        type="button"
        class="nawly-btn-outline"
        [disabled]="loading()"
        (click)="loadDashboard()"
      >
        <span class="material-symbols-outlined text-lg" aria-hidden="true">refresh</span>
        <span>{{ i18n.pick('تحديث المؤشرات', 'Refresh KPIs') }}</span>
      </button>

      @if (loading()) {
        <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          @for (n of [1, 2, 3, 4, 5, 6, 7, 8]; track n) {
            <div class="nawly-skeleton h-32 w-full rounded-2xl"></div>
          }
        </div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-card p-6 space-y-4 max-w-xl">
          <div class="nawly-banner-error" role="alert">
            <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">error</span>
            <span>{{ err }}</span>
          </div>
          <button type="button" class="nawly-btn-primary" (click)="loadDashboard()">
            {{ i18n.dict().retry }}
          </button>
        </div>
      } @else if (dashboard(); as d) {
        <!-- Hero Command Strip -->
        <section class="nawly-mesh-hero rounded-3xl p-6 sm:p-7 text-white shadow-xl relative overflow-hidden">
          <div class="nawly-subtle-grid absolute inset-0 opacity-30 pointer-events-none"></div>
          <div class="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div class="space-y-2">
              <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-emerald-200 text-xs font-label font-bold">
                <span class="w-2 h-2 rounded-full bg-emerald-400"></span>
                <span>{{ i18n.pick('النظام متصل وجاهز للتشغيل', 'Platform Live — Nawa Operations') }}</span>
              </div>
              <h3 class="text-xl sm:text-2xl font-headline font-bold">
                {{ i18n.pick('إجمالي مبيعات اليوم (GMV): ', "Today's Gross Merchandise Volume: ") }}
                <span class="text-orange-300 nawly-price">{{ i18n.formatEgp(d.todayGmv) }}</span>
              </h3>
              <p class="text-sm text-slate-300">
                {{
                  i18n.pick(
                    'راقب الطلبات المتأخرة، اعتمد المتاجر والمناديب الجدد، وتدخل فوراً عند الحاجة.',
                    'Monitor delayed orders, review partner applications, and dispatch couriers with one click.'
                  )
                }}
              </p>
            </div>
            <div class="flex flex-wrap gap-2.5 shrink-0">
              <a routerLink="/admin/orders" class="nawly-btn-primary">
                <span class="material-symbols-outlined text-lg" aria-hidden="true">receipt_long</span>
                <span>{{ i18n.pick('سجل الطلبات', 'Orders Console') }}</span>
              </a>
              <a
                routerLink="/admin/dispatch"
                class="inline-flex items-center gap-2 min-h-[48px] px-4 py-2.5 rounded-xl border border-white/20 bg-white/10 hover:bg-white/20 text-white text-sm font-label font-bold transition-colors"
              >
                <span class="material-symbols-outlined text-lg text-amber-300" aria-hidden="true">local_shipping</span>
                <span>{{ i18n.pick('التوزيع الحي', 'Live Dispatch') }}</span>
              </a>
            </div>
          </div>
        </section>

        <!-- 8 KPI Cards -->
        <section class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4" aria-label="Platform KPIs">
          <div class="nawly-card p-5 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-label font-bold text-slate-500">
                {{ i18n.pick('طلبات اليوم', "Today's Orders") }}
              </span>
              <span class="w-10 h-10 rounded-xl bg-orange-50 text-[#E84E0F] flex items-center justify-center">
                <span class="material-symbols-outlined text-xl" aria-hidden="true">shopping_bag</span>
              </span>
            </div>
            <p class="text-3xl font-headline font-bold text-[#0F1D33] ltr-num">
              {{ i18n.formatNumber(d.todayOrdersCount) }}
            </p>
            <p class="text-xs text-slate-500">{{ i18n.pick('إجمالي الطلبات المسجلة اليوم', 'Total orders placed today') }}</p>
          </div>

          <div class="nawly-card p-5 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-label font-bold text-slate-500">
                {{ i18n.pick('إجمالي مبيعات اليوم (GMV)', "Today's GMV") }}
              </span>
              <span class="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                <span class="material-symbols-outlined text-xl" aria-hidden="true">payments</span>
              </span>
            </div>
            <p class="text-3xl font-headline font-bold text-emerald-700 nawly-price">
              {{ i18n.formatEgp(d.todayGmv) }}
            </p>
            <p class="text-xs text-slate-500">{{ i18n.pick('قيمة البضائع والطلبات اليوم', 'Gross order volume today') }}</p>
          </div>

          <div class="nawly-card p-5 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-label font-bold text-slate-500">
                {{ i18n.pick('طلبات نشطة الآن', 'Active Orders') }}
              </span>
              <span class="w-10 h-10 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center">
                <span class="material-symbols-outlined text-xl" aria-hidden="true">pending_actions</span>
              </span>
            </div>
            <p class="text-3xl font-headline font-bold text-sky-800 ltr-num">
              {{ i18n.formatNumber(d.activeOrdersCount) }}
            </p>
            <p class="text-xs text-slate-500">{{ i18n.pick('قيد التجهيز أو التوصيل', 'Currently in progress') }}</p>
          </div>

          <div
            class="nawly-card p-5 space-y-2"
            [class.border-rose-300]="d.delayedOrdersCount > 0"
            [class.bg-rose-50/40]="d.delayedOrdersCount > 0"
          >
            <div class="flex items-center justify-between">
              <span class="text-xs font-label font-bold text-slate-500">
                {{ i18n.pick('طلبات متأخرة', 'Delayed Orders') }}
              </span>
              <span class="w-10 h-10 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center">
                <span class="material-symbols-outlined text-xl" aria-hidden="true">warning</span>
              </span>
            </div>
            <p class="text-3xl font-headline font-bold ltr-num" [class.text-rose-700]="d.delayedOrdersCount > 0">
              {{ i18n.formatNumber(d.delayedOrdersCount) }}
            </p>
            <p class="text-xs text-slate-500">{{ i18n.pick('تجاوزت الوقت المتوقع للتسليم', 'Past SLA delivery target') }}</p>
          </div>

          <div class="nawly-card p-5 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-label font-bold text-slate-500">
                {{ i18n.pick('طلبات انضمام متاجر', 'Pending Store Applications') }}
              </span>
              <span class="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
                <span class="material-symbols-outlined text-xl" aria-hidden="true">storefront</span>
              </span>
            </div>
            <p class="text-3xl font-headline font-bold text-amber-700 ltr-num">
              {{ i18n.formatNumber(d.pendingStoreApplications) }}
            </p>
            <p class="text-xs text-slate-500">{{ i18n.pick('بانتظار مراجعة الإدارة', 'Awaiting onboarding review') }}</p>
          </div>

          <div class="nawly-card p-5 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-label font-bold text-slate-500">
                {{ i18n.pick('طلبات انضمام مناديب', 'Pending Courier Applications') }}
              </span>
              <span class="w-10 h-10 rounded-xl bg-purple-50 text-purple-700 flex items-center justify-center">
                <span class="material-symbols-outlined text-xl" aria-hidden="true">two_wheeler</span>
              </span>
            </div>
            <p class="text-3xl font-headline font-bold text-purple-700 ltr-num">
              {{ i18n.formatNumber(d.pendingCourierApplications) }}
            </p>
            <p class="text-xs text-slate-500">{{ i18n.pick('بانتظار فحص الهوية والاعتماد', 'Awaiting KYC & approval') }}</p>
          </div>

          <div class="nawly-card p-5 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-label font-bold text-slate-500">
                {{ i18n.pick('مناديب متصلون الآن', 'Online Couriers') }}
              </span>
              <span class="w-10 h-10 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center">
                <span class="material-symbols-outlined text-xl" aria-hidden="true">sensors</span>
              </span>
            </div>
            <p class="text-3xl font-headline font-bold text-teal-700 ltr-num">
              {{ i18n.formatNumber(d.onlineCouriersCount) }}
            </p>
            <p class="text-xs text-slate-500">{{ i18n.pick('جاهزون لاستقبال طلبات التوصيل', 'Ready for dispatch waves') }}</p>
          </div>

          <div class="nawly-card p-5 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-label font-bold text-slate-500">
                {{ i18n.pick('تذاكر دعم مفتوحة', 'Open Support Tickets') }}
              </span>
              <span class="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center">
                <span class="material-symbols-outlined text-xl" aria-hidden="true">support_agent</span>
              </span>
            </div>
            <p class="text-3xl font-headline font-bold text-indigo-800 ltr-num">
              {{ i18n.formatNumber(d.openSupportTicketsCount) }}
            </p>
            <p class="text-xs text-slate-500">{{ i18n.pick('تحتاج إلى متابعة فريق الدعم', 'Require support response') }}</p>
          </div>
        </section>

        <!-- Quick Action Cards -->
        <section class="space-y-3">
          <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
            {{ i18n.pick('الوصول السريع للأقسام الحيوية', 'Quick Operations Shortcuts') }}
          </h3>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <a
              routerLink="/admin/stores"
              class="nawly-card nawly-card-interactive p-5 flex flex-col justify-between gap-3"
            >
              <div class="w-11 h-11 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center">
                <span class="material-symbols-outlined text-2xl" aria-hidden="true">storefront</span>
              </div>
              <div>
                <h4 class="font-headline font-bold text-[#0F1D33]">
                  {{ i18n.pick('إدارة المتاجر', 'Stores Directory') }}
                </h4>
                <p class="text-xs text-slate-500 mt-1">
                  {{ i18n.pick('اعتماد المتاجر الجديدة ومراجعة نسب العمولة', 'Approve stores & commission overrides') }}
                </p>
              </div>
            </a>

            <a
              routerLink="/admin/couriers"
              class="nawly-card nawly-card-interactive p-5 flex flex-col justify-between gap-3"
            >
              <div class="w-11 h-11 rounded-2xl bg-purple-50 text-purple-700 flex items-center justify-center">
                <span class="material-symbols-outlined text-2xl" aria-hidden="true">two_wheeler</span>
              </div>
              <div>
                <h4 class="font-headline font-bold text-[#0F1D33]">
                  {{ i18n.pick('إدارة المناديب', 'Couriers Fleet') }}
                </h4>
                <p class="text-xs text-slate-500 mt-1">
                  {{ i18n.pick('مراجعة طلبات المناديب ومتابعة العهدة النقدية', 'Review couriers & monitor COD cash') }}
                </p>
              </div>
            </a>

            <a
              routerLink="/admin/orders"
              class="nawly-card nawly-card-interactive p-5 flex flex-col justify-between gap-3"
            >
              <div class="w-11 h-11 rounded-2xl bg-orange-50 text-[#E84E0F] flex items-center justify-center">
                <span class="material-symbols-outlined text-2xl" aria-hidden="true">receipt_long</span>
              </div>
              <div>
                <h4 class="font-headline font-bold text-[#0F1D33]">
                  {{ i18n.pick('جميع الطلبات', 'Global Orders') }}
                </h4>
                <p class="text-xs text-slate-500 mt-1">
                  {{ i18n.pick('البحث في الطلبات والتدخل لتعديل الحالة', 'Search orders & override status') }}
                </p>
              </div>
            </a>

            <a
              routerLink="/admin/dispatch"
              class="nawly-card nawly-card-interactive p-5 flex flex-col justify-between gap-3"
            >
              <div class="w-11 h-11 rounded-2xl bg-sky-50 text-sky-700 flex items-center justify-center">
                <span class="material-symbols-outlined text-2xl" aria-hidden="true">local_shipping</span>
              </div>
              <div>
                <h4 class="font-headline font-bold text-[#0F1D33]">
                  {{ i18n.pick('التوزيع الحي', 'Live Dispatch') }}
                </h4>
                <p class="text-xs text-slate-500 mt-1">
                  {{ i18n.pick('إسناد المناديب يدوياً ومتابعة الموجات', 'Manual courier assignment & waves') }}
                </p>
              </div>
            </a>

            <a
              routerLink="/admin/support"
              class="nawly-card nawly-card-interactive p-5 flex flex-col justify-between gap-3"
            >
              <div class="w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-700 flex items-center justify-center">
                <span class="material-symbols-outlined text-2xl" aria-hidden="true">support_agent</span>
              </div>
              <div>
                <h4 class="font-headline font-bold text-[#0F1D33]">
                  {{ i18n.pick('الدعم الفني', 'Support Queue') }}
                </h4>
                <p class="text-xs text-slate-500 mt-1">
                  {{ i18n.pick('الرد على تذاكر العملاء والشركاء وحلها', 'Reply & resolve customer tickets') }}
                </p>
              </div>
            </a>
          </div>
        </section>
      }
    </nawly-admin-shell>
  `,
})
export class AdminDashboardComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly adminApi = inject(AdminApiService);

  protected readonly loading = signal(true);
  protected readonly errorMsg = signal<string | null>(null);
  protected readonly dashboard = signal<PlatformDashboardDto | null>(null);

  ngOnInit(): void {
    this.loadDashboard();
  }

  protected loadDashboard(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getDashboard()
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => this.dashboard.set(res),
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
