import { Component, OnInit, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { CourierProfileDto } from '../../../../core/models/api.models';
import { AuthService } from '../../../../core/services/auth.service';
import { CourierApplicationService } from '../../../../core/services/courier-application.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyPartnerShellComponent } from '../../../../shared/components/partner-shell/nawly-partner-shell.component';

@Component({
  selector: 'nawly-courier-status-gate',
  standalone: true,
  imports: [RouterLink, NawlyPartnerShellComponent],
  template: `
    <nawly-partner-shell
      [brandBadge]="i18n.isRtl() ? 'بوابة الكباتن' : 'Courier Portal'"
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
        } @else if (courier(); as c) {
          <div class="nawly-card p-6 sm:p-8 space-y-6">
            <div class="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <span class="px-3 py-1 rounded-lg text-xs font-label font-bold bg-slate-100 text-slate-800">
                {{ i18n.isRtl() ? 'حالة حساب الكابتن' : 'Courier Account Status' }}
              </span>

              @switch (c.status) {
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
                    {{ i18n.isRtl() ? 'موقوف' : 'Suspended' }}
                  </span>
                }
                @case ('Approved') {
                  <span class="px-3.5 py-1 rounded-full text-sm font-label font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                    {{ i18n.isRtl() ? 'معتمد ومفعّل' : 'Approved & Active' }}
                  </span>
                }
              }
            </div>

            <div>
              <h1 class="text-2xl sm:text-3xl font-headline font-bold text-slate-900">
                {{ c.fullName }}
              </h1>

              @switch (c.status) {
                @case ('Pending') {
                  <p class="mt-3 text-base text-slate-600 leading-relaxed">
                    {{
                      i18n.isRtl()
                        ? 'طلب انضمامك كمندوب في نوى قيد المراجعة الآن. سنتواصل معك عبر هاتفك المسجل فور اعتماد الحساب. حفاظاً على خصوصيتك، لا يتم عرض صور المستندات المرفوعة هنا.'
                        : 'Your NAWA courier application is under review. Our team will reach out to your registered mobile number once verification is complete. For your privacy, ID images are never redisplayed here.'
                    }}
                  </p>
                }
                @case ('Rejected') {
                  <p class="mt-3 text-base text-rose-800 font-semibold leading-relaxed">
                    {{
                      c.rejectionReason ||
                        (i18n.isRtl()
                          ? 'لم يتم قبول الطلب. يمكنك التواصل مع الدعم لمعرفة التفاصيل.'
                          : 'Your application was not approved. Please contact support for more details.')
                    }}
                  </p>
                }
                @case ('Suspended') {
                  <p class="mt-3 text-base text-rose-800 font-semibold leading-relaxed">
                    {{
                      i18n.isRtl()
                        ? 'حساب المندوب موقوف مؤقتاً. تواصل مع إدارة التشغيل لحل المشكلة وإعادة التفعيل.'
                        : 'Your courier account is suspended. Please contact operations support to review and restore access.'
                    }}
                  </p>
                }
                @case ('Approved') {
                  <div class="mt-3 nawly-banner-success">
                    <span class="material-symbols-outlined shrink-0" aria-hidden="true">check_circle</span>
                    <span>
                      {{
                        i18n.isRtl()
                          ? 'تم اعتماد حسابك! يمكنك الآن استقبال طلبات التوصيل في نوى.'
                          : 'You are approved! Open the courier duty board to go online.'
                      }}
                    </span>
                  </div>
                }
              }
            </div>

            <!-- 3-Step Verification Timeline -->
            <div class="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5">
              <div class="grid grid-cols-3 gap-2 text-center">
                <div class="space-y-1.5">
                  <div class="w-10 h-10 mx-auto rounded-full bg-emerald-600 text-white flex items-center justify-center">
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">check</span>
                  </div>
                  <p class="text-xs font-label font-bold text-slate-900">
                    {{ i18n.pick('تم استلام الأوراق', 'Documents sent') }}
                  </p>
                </div>

                <div class="space-y-1.5">
                  <div
                    class="w-10 h-10 mx-auto rounded-full flex items-center justify-center text-white"
                    [class.bg-light-primary]="c.status === 'Pending'"
                    [class.bg-emerald-600]="c.status !== 'Pending'"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">
                      {{ c.status === 'Pending' ? 'badge' : 'check' }}
                    </span>
                  </div>
                  <p class="text-xs font-label font-bold text-slate-900">
                    {{ i18n.pick('مراجعة الهوية', 'ID Verification') }}
                  </p>
                </div>

                <div class="space-y-1.5">
                  <div
                    class="w-10 h-10 mx-auto rounded-full flex items-center justify-center"
                    [class.bg-slate-200]="c.status === 'Pending'"
                    [class.text-slate-500]="c.status === 'Pending'"
                    [class.bg-emerald-600]="c.status === 'Approved'"
                    [class.text-white]="c.status !== 'Pending'"
                    [class.bg-rose-600]="c.status === 'Rejected' || c.status === 'Suspended'"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">
                      {{ c.status === 'Approved' ? 'verified' : c.status === 'Pending' ? 'hourglass_empty' : 'gpp_bad' }}
                    </span>
                  </div>
                  <p class="text-xs font-label font-bold text-slate-900">
                    {{ i18n.pick('التفعيل', 'Activation') }}
                  </p>
                </div>
              </div>
            </div>

            <div class="pt-2 flex flex-wrap items-center gap-3">
              @if (c.status === 'Approved') {
                <button type="button" class="nawly-btn-primary" (click)="goToCourierHome()">
                  <span class="material-symbols-outlined text-lg" aria-hidden="true">two_wheeler</span>
                  <span>{{ i18n.isRtl() ? 'الدخول إلى لوحة المندوب' : 'Open Courier Board' }}</span>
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
export class CourierStatusGateComponent implements OnInit {
  private readonly courierApp = inject(CourierApplicationService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly i18n = inject(I18nService);

  protected readonly loading = signal(true);
  protected readonly courier = signal<CourierProfileDto | null>(null);
  protected readonly apiError = signal<ParsedApiError | null>(null);

  ngOnInit(): void {
    this.loadStatus();
  }

  protected loadStatus(): void {
    this.loading.set(true);
    this.apiError.set(null);

    this.courierApp.getMyCourierProfile().subscribe({
      next: (profile) => {
        this.courier.set(profile);
        this.loading.set(false);
      },
      error: (err: unknown) => {
        this.apiError.set(parseHttpError(err, this.i18n.locale()));
        this.loading.set(false);
      },
    });
  }

  protected goToCourierHome(): void {
    void this.router.navigateByUrl('/courier');
  }

  protected signOut(): void {
    this.auth.logout('/staff/signin').subscribe();
  }
}
