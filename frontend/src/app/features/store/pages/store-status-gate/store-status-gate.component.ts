import { Component, OnInit, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { StoreDetailsDto } from '../../../../core/models/api.models';
import { AuthService } from '../../../../core/services/auth.service';
import { DiscoveryService } from '../../../../core/services/discovery.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyPartnerShellComponent } from '../../../../shared/components/partner-shell/nawly-partner-shell.component';

@Component({
  selector: 'nawly-store-status-gate',
  standalone: true,
  imports: [RouterLink, NawlyPartnerShellComponent],
  template: `
    <nawly-partner-shell
      [brandBadge]="i18n.isRtl() ? 'بوابة التجار' : 'Store Portal'"
    >
      <div class="max-w-2xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-14">
        @if (loading()) {
          <div class="nawly-card p-6 sm:p-8 space-y-4">
            <div class="nawly-skeleton h-8 w-44"></div>
            <div class="nawly-skeleton h-6 w-3/4"></div>
            <div class="nawly-skeleton h-24 w-full"></div>
          </div>
        } @else if (apiError(); as err) {
          <div class="nawly-card p-6 sm:p-8">
            <div class="nawly-banner-error mb-5">
              <span class="material-symbols-outlined shrink-0 mt-0.5" aria-hidden="true">error</span>
              <span>{{ err.message }}</span>
            </div>
            <div class="flex flex-wrap gap-3">
              <button type="button" class="nawly-btn-primary" (click)="loadStatus()">
                {{ i18n.dict().retry }}
              </button>
              <a routerLink="/help" class="nawly-btn-outline">
                {{ i18n.dict().navHelp }}
              </a>
            </div>
          </div>
        } @else if (store(); as s) {
          <div class="nawly-card p-6 sm:p-8 space-y-6">
            <div class="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <span class="px-3 py-1 rounded-lg text-xs font-label font-bold bg-slate-100 text-slate-800">
                {{ i18n.isRtl() ? 'حالة حساب المتجر' : 'Store Account Status' }}
              </span>

              @switch (s.status) {
                @case ('Pending') {
                  <span class="px-3.5 py-1 rounded-full text-sm font-label font-bold bg-amber-50 text-amber-900 border border-amber-200">
                    {{ i18n.isRtl() ? 'قيد المراجعة' : 'Pending Review' }}
                  </span>
                }
                @case ('Rejected') {
                  <span class="px-3.5 py-1 rounded-full text-sm font-label font-bold bg-rose-50 text-rose-900 border border-rose-200">
                    {{ i18n.isRtl() ? 'مرفوض' : 'Rejected' }}
                  </span>
                }
                @case ('Suspended') {
                  <span class="px-3.5 py-1 rounded-full text-sm font-label font-bold bg-rose-50 text-rose-900 border border-rose-200">
                    {{ i18n.isRtl() ? 'موقوف مؤقتاً' : 'Suspended' }}
                  </span>
                }
                @case ('Closed') {
                  <span class="px-3.5 py-1 rounded-full text-sm font-label font-bold bg-slate-100 text-slate-700 border border-slate-200">
                    {{ i18n.isRtl() ? 'مغلق' : 'Closed' }}
                  </span>
                }
                @case ('Active') {
                  <span class="px-3.5 py-1 rounded-full text-sm font-label font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                    {{ i18n.isRtl() ? 'نشط ومعتمد' : 'Active & Approved' }}
                  </span>
                }
              }
            </div>

            <div>
              <h1 class="text-2xl sm:text-3xl font-headline font-bold text-slate-900">
                {{ i18n.pick(s.nameAr, s.name) }}
              </h1>

              @switch (s.status) {
                @case ('Pending') {
                  <p class="mt-3 text-base text-slate-600 leading-relaxed">
                    {{
                      i18n.isRtl()
                        ? 'طلب انضمام متجرك قيد المراجعة من فريق إدارة نوى. نقوم عادةً بالرد خلال 24 ساعة عبر الهاتف أو عند تحديث الحالة.'
                        : 'Your store application is currently under review by our NAWA operations team. Reviews are typically completed within 24 hours.'
                    }}
                  </p>
                }
                @case ('Rejected') {
                  <p class="mt-3 text-base text-rose-800 leading-relaxed font-semibold">
                    {{
                      s.rejectionReason ||
                        (i18n.isRtl()
                          ? 'لم تتم الموافقة على الطلب الحالي. تواصل مع الدعم لتوضيح المتطلبات أو إعادة التقديم.'
                          : 'This store application was not approved. Please contact support for details or submit a corrected application.')
                    }}
                  </p>
                }
                @case ('Suspended') {
                  <p class="mt-3 text-base text-rose-800 leading-relaxed font-semibold">
                    {{
                      i18n.isRtl()
                        ? 'تم إيقاف حساب المتجر مؤقتاً. يرجى التواصل مع فريق دعم نوى لمعرفة السبب وإعادة التفعيل.'
                        : 'Your store account is currently suspended. Please reach out to NAWA support to resolve the suspension.'
                    }}
                  </p>
                }
                @case ('Closed') {
                  <p class="mt-3 text-base text-slate-600 leading-relaxed">
                    {{
                      i18n.isRtl()
                        ? 'هذا المتجر مغلق حالياً على المنصة. تواصل مع الإدارة إذا كنت ترغب في إعادة فتحه.'
                        : 'This store account is currently closed. Contact operations if you would like to reopen it.'
                    }}
                  </p>
                }
                @case ('Active') {
                  <div class="mt-3 nawly-banner-success">
                    <span class="material-symbols-outlined shrink-0" aria-hidden="true">check_circle</span>
                    <span>
                      {{
                        i18n.isRtl()
                          ? 'متجرك مفعّل الآن! يمكنك الدخول مباشرة إلى لوحة إدارة الطلبات والمنيو.'
                          : 'Your store is active and ready for orders!'
                      }}
                    </span>
                  </div>
                }
              }
            </div>

            <!-- 3-Step Application Timeline (Brief S-01) -->
            <div class="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5">
              <div class="grid grid-cols-3 gap-2 text-center">
                <div class="space-y-1.5">
                  <div class="w-10 h-10 mx-auto rounded-full bg-emerald-600 text-white flex items-center justify-center">
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">check</span>
                  </div>
                  <p class="text-xs font-label font-bold text-slate-900">
                    {{ i18n.pick('تم التقديم', 'Applied') }}
                  </p>
                </div>

                <div class="space-y-1.5">
                  <div
                    class="w-10 h-10 mx-auto rounded-full flex items-center justify-center text-white"
                    [class.bg-light-primary]="s.status === 'Pending'"
                    [class.bg-emerald-600]="s.status !== 'Pending'"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">
                      {{ s.status === 'Pending' ? 'manage_search' : 'check' }}
                    </span>
                  </div>
                  <p class="text-xs font-label font-bold text-slate-900">
                    {{ i18n.pick('قيد المراجعة', 'Under review') }}
                  </p>
                </div>

                <div class="space-y-1.5">
                  <div
                    class="w-10 h-10 mx-auto rounded-full flex items-center justify-center"
                    [class.bg-slate-200]="s.status === 'Pending'"
                    [class.text-slate-500]="s.status === 'Pending'"
                    [class.bg-emerald-600]="s.status === 'Active'"
                    [class.text-white]="s.status !== 'Pending'"
                    [class.bg-rose-600]="s.status === 'Rejected' || s.status === 'Suspended'"
                    [class.bg-slate-600]="s.status === 'Closed'"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">
                      {{ s.status === 'Active' ? 'verified' : s.status === 'Pending' ? 'hourglass_empty' : 'gpp_bad' }}
                    </span>
                  </div>
                  <p class="text-xs font-label font-bold text-slate-900">
                    {{ i18n.pick('القرار النهائي', 'Decision') }}
                  </p>
                </div>
              </div>
            </div>

            <div class="pt-2 flex flex-wrap items-center gap-3">
              @if (s.status === 'Active') {
                <button type="button" class="nawly-btn-primary" (click)="goToStoreDashboard()">
                  <span class="material-symbols-outlined text-lg" aria-hidden="true">dashboard</span>
                  <span>{{ i18n.isRtl() ? 'الدخول إلى لوحة المتجر' : 'Open Store Dashboard' }}</span>
                </button>
              } @else {
                <button type="button" class="nawly-btn-primary" (click)="loadStatus()">
                  <span class="material-symbols-outlined text-lg" aria-hidden="true">refresh</span>
                  <span>{{ i18n.isRtl() ? 'تحديث الحالة' : 'Refresh status' }}</span>
                </button>
              }

              <a routerLink="/help" class="nawly-btn-outline">
                {{ i18n.dict().navHelp }}
              </a>

              <button type="button" class="nawly-btn-ghost text-error" (click)="signOut()">
                {{ i18n.dict().navSignOut }}
              </button>
            </div>
          </div>
        }
      </div>
    </nawly-partner-shell>
  `,
})
export class StoreStatusGateComponent implements OnInit {
  private readonly discovery = inject(DiscoveryService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly i18n = inject(I18nService);

  protected readonly loading = signal(true);
  protected readonly store = signal<StoreDetailsDto | null>(null);
  protected readonly apiError = signal<ParsedApiError | null>(null);

  ngOnInit(): void {
    this.loadStatus();
  }

  protected loadStatus(): void {
    this.loading.set(true);
    this.apiError.set(null);

    this.discovery.getStorePortalSettings().subscribe({
      next: (details) => {
        this.store.set(details);
        this.loading.set(false);
      },
      error: (err: unknown) => {
        this.apiError.set(parseHttpError(err, this.i18n.locale()));
        this.loading.set(false);
      },
    });
  }

  protected goToStoreDashboard(): void {
    void this.router.navigateByUrl('/store');
  }

  protected signOut(): void {
    this.auth.logout('/staff/signin').subscribe();
  }
}
