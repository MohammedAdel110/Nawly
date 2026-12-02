import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { ProfileDto, SessionDto } from '../../../../core/models/api.models';
import { AuthService } from '../../../../core/services/auth.service';
import { ToastService } from '../../../../core/services/toast.service';
import { formatLocalEgyptianPhone, normalizeEgyptianMobile } from '../../../../core/utils/phone.util';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';
import { NawlyOtpInputComponent } from '../../../../shared/components/otp-input/nawly-otp-input.component';

interface ParsedAgentLabel {
  deviceLabel: string;
  browserLabel: string;
  isMobile: boolean;
}

@Component({
  selector: 'nawly-account-security',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    NawlyAppShellPublicComponent,
    NawlyOtpInputComponent,
  ],
  template: `
    <nawly-app-shell-public [brandBadge]="i18n.pick('الأمان والخصوصية', 'Security & Privacy')">
      <div class="mx-auto max-w-6xl w-full px-4 py-8 sm:px-6 lg:px-8">
        <!-- Breadcrumb -->
        <nav aria-label="Breadcrumb" class="mb-6 flex items-center gap-2 text-xs font-label font-semibold text-slate-500">
          <a routerLink="/" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('الرئيسية', 'Home') }}
          </a>
          <span aria-hidden="true">/</span>
          <a routerLink="/account/profile" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('حسابي', 'My Account') }}
          </a>
          <span aria-hidden="true">/</span>
          <span class="text-slate-900 font-bold">
            {{ i18n.pick('الأمان والجلسات النشطة', 'Security & Active Sessions') }}
          </span>
        </nav>

        @if (!auth.isAuthenticated()) {
          <!-- Clean Sign-in Gate -->
          <section class="max-w-xl mx-auto bg-white rounded-3xl border border-light-outline-variant shadow-md p-8 sm:p-10 text-center space-y-6">
            <div class="w-16 h-16 mx-auto rounded-2xl bg-light-primary-container text-light-primary flex items-center justify-center">
              <span class="material-symbols-outlined text-4xl" aria-hidden="true">verified_user</span>
            </div>

            <div class="space-y-2">
              <h1 class="text-2xl font-headline font-bold text-slate-900">
                {{ i18n.pick('سجّل دخولك لعرض وإدارة جلساتك النشطة', 'Sign in to inspect and manage your active sessions') }}
              </h1>
              <p class="text-sm text-slate-600 leading-relaxed">
                {{
                  i18n.pick(
                    'تتطلب إدارة الجلسات النشطة، تجديد رمز الدخول، وتصدير بياناتك الشخصية مصادقة صالحة لحسابك.',
                    'Viewing active devices, rotating tokens, and managing Law 151/2020 privacy exports require an active session.'
                  )
                }}
              </p>
            </div>

            <div class="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <a
                routerLink="/signin"
                [queryParams]="{ returnUrl: '/account/security' }"
                class="w-full sm:w-auto nawly-btn-primary"
              >
                <span class="material-symbols-outlined text-lg" aria-hidden="true">sms</span>
                <span>{{ i18n.pick('دخول العملاء برقم الموبايل', 'Customer Mobile Sign In') }}</span>
              </a>
              <a
                routerLink="/staff/signin"
                [queryParams]="{ returnUrl: '/account/security' }"
                class="w-full sm:w-auto nawly-btn-outline"
              >
                <span class="material-symbols-outlined text-lg text-light-primary" aria-hidden="true">badge</span>
                <span>{{ i18n.pick('دخول الشركاء والمندوبين', 'Partner & Staff Sign In') }}</span>
              </a>
            </div>
          </section>
        } @else {
          <!-- Page Header -->
          <header class="mb-8 flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p class="text-xs font-label font-bold uppercase tracking-wider text-light-primary">
                {{ i18n.pick('حماية الحساب والتحكم بالوصول', 'Account Protection & Access Control') }}
              </p>
              <h1 class="mt-1.5 text-2xl font-headline font-bold tracking-tight text-slate-900 sm:text-3xl">
                {{ i18n.pick('الأمان وإدارة الجلسات', 'Security & Active Sessions') }}
              </h1>
              <p class="mt-1.5 max-w-2xl text-sm text-slate-600">
                {{
                  i18n.pick(
                    'راقب الأجهزة المتصلة بحسابك، جدد رمز الدخول أو أنهِ الجلسات المفتوحة، وتحكم ببياناتك الشخصية.',
                    'Monitor signed-in devices, refresh your session token, revoke active sessions, and manage your personal data.'
                  )
                }}
              </p>
            </div>

            <a routerLink="/account/profile" class="nawly-btn-outline shrink-0">
              <span class="material-symbols-outlined text-lg text-light-primary" aria-hidden="true">person</span>
              <span>{{ i18n.pick('البيانات الشخصية', 'Profile Settings') }}</span>
            </a>
          </header>

          @if (statusBanner()) {
            <div role="status" class="nawly-banner-success mb-6 justify-between">
              <div class="flex items-center gap-2">
                <span class="material-symbols-outlined text-lg shrink-0" aria-hidden="true">check_circle</span>
                <span>{{ statusBanner() }}</span>
              </div>
              <button type="button" (click)="statusBanner.set(null)" class="text-xs font-bold hover:underline cursor-pointer">
                {{ i18n.dict().close }}
              </button>
            </div>
          }

          @if (errorBanner()) {
            <div role="alert" class="nawly-banner-error mb-6 justify-between">
              <div class="flex items-center gap-2">
                <span class="material-symbols-outlined text-lg shrink-0" aria-hidden="true">error</span>
                <span>{{ errorBanner() }}</span>
              </div>
              <button type="button" (click)="errorBanner.set(null)" class="text-xs font-bold hover:underline cursor-pointer">
                {{ i18n.dict().close }}
              </button>
            </div>
          }

          <div class="grid grid-cols-1 gap-6 lg:grid-cols-3 items-start">
            <!-- Left / Main Column (2/3) -->
            <div class="space-y-6 lg:col-span-2">
              <!-- Current Token & Session Lifecycle -->
              <section class="nawly-card p-6">
                <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <h2 class="text-lg font-headline font-bold text-slate-900">
                      {{ i18n.pick('الجلسة الحالية ورمز الدخول', 'Current Session & Token Lifecycle') }}
                    </h2>
                    <p class="mt-1 text-sm text-slate-600">
                      {{
                        i18n.pick(
                          'تحقق من حالة الجلسة الحالية، حدّث رمز الوصول الآمن، أو سجّل الخروج من هذا المتصفح.',
                          'Inspect your active browser session, rotate the access token, or sign out of this device.'
                        )
                      }}
                    </p>
                  </div>
                  <span class="inline-flex w-fit items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-label font-bold text-emerald-800 shrink-0">
                    <span class="h-2 w-2 rounded-full bg-emerald-600"></span>
                    <span>{{ i18n.pick('جلسة نشطة', 'Session Active') }}</span>
                  </span>
                </div>

                <dl class="mt-5 grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3">
                  <div>
                    <dt class="text-xs font-label font-medium text-slate-500">{{ i18n.pick('صاحب الحساب', 'Account Holder') }}</dt>
                    <dd class="mt-1 text-sm font-headline font-bold text-slate-900">
                      {{ auth.session()?.fullName || profile()?.fullName || i18n.pick('مستخدم نوى', 'NAWA User') }}
                    </dd>
                  </div>
                  <div>
                    <dt class="text-xs font-label font-medium text-slate-500">{{ i18n.pick('الأدوار والصلاحيات', 'Assigned Roles') }}</dt>
                    <dd class="mt-1 text-sm font-label font-bold text-slate-900">
                      {{ formattedRoles() }}
                    </dd>
                  </div>
                  <div>
                    <dt class="text-xs font-label font-medium text-slate-500">{{ i18n.pick('انتهاء رمز الوصول', 'Access Token Expires') }}</dt>
                    <dd class="mt-1 text-sm font-code font-bold text-slate-900 ltr-num" dir="ltr">
                      {{ formatTimestamp(auth.session()?.accessTokenExpiresAt) }}
                    </dd>
                  </div>
                </dl>

                <div class="mt-5 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    [disabled]="refreshingToken()"
                    (click)="onRefreshToken()"
                    class="nawly-btn-primary"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">refresh</span>
                    <span>
                      {{
                        refreshingToken()
                          ? i18n.pick('جاري تجديد الرمز...', 'Refreshing Token...')
                          : i18n.pick('تجديد رمز الجلسة الآن', 'Refresh Session Token')
                      }}
                    </span>
                  </button>

                  <button
                    type="button"
                    [disabled]="signingOut()"
                    (click)="onSignOutCurrent()"
                    class="nawly-btn-outline"
                  >
                    <span class="material-symbols-outlined text-lg text-slate-600" aria-hidden="true">logout</span>
                    <span>
                      {{
                        signingOut()
                          ? i18n.pick('جاري تسجيل الخروج...', 'Signing Out...')
                          : i18n.pick('تسجيل الخروج من هذا الجهاز', 'Sign Out This Device')
                      }}
                    </span>
                  </button>
                </div>
              </section>

              <!-- Active Sessions List -->
              <section class="nawly-card p-6">
                <div class="flex flex-col gap-4 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
                  <div class="flex items-center gap-3">
                    <h2 class="text-lg font-headline font-bold text-slate-900">
                      {{ i18n.pick('الأجهزة والجلسات النشطة', 'Active Devices & Sessions') }}
                    </h2>
                    <span class="rounded-full bg-light-primary-container px-2.5 py-0.5 text-xs font-code font-bold text-light-on-primary-container ltr-num">
                      {{ sessions().length }}
                    </span>
                  </div>

                  <div class="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      [disabled]="loadingSessions()"
                      (click)="loadSessions()"
                      class="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-label font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      <span class="material-symbols-outlined text-base" aria-hidden="true">sync</span>
                      <span>{{ loadingSessions() ? i18n.pick('جاري التحديث...', 'Loading...') : i18n.pick('تحديث القائمة', 'Reload') }}</span>
                    </button>

                    @if (!confirmLogoutAll()) {
                      <button
                        type="button"
                        [disabled]="signingOutAll()"
                        (click)="confirmLogoutAll.set(true)"
                        class="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-label font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        <span class="material-symbols-outlined text-base" aria-hidden="true">devices</span>
                        <span>{{ i18n.pick('تسجيل الخروج من جميع الأجهزة', 'Sign Out All Devices') }}</span>
                      </button>
                    }
                  </div>
                </div>

                @if (confirmLogoutAll()) {
                  <div class="mt-4 flex flex-col gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <p class="text-sm font-medium text-rose-900">
                      {{
                        i18n.pick(
                          'سيتم إنهاء جميع الجلسات المفتوحة على كل الأجهزة فوراً بما فيها هذا الجهاز. هل تريد المتابعة؟',
                          'This will immediately revoke every active session across all devices, including this browser. Continue?'
                        )
                      }}
                    </p>
                    <div class="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        (click)="confirmLogoutAll.set(false)"
                        class="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-label font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        {{ i18n.dict().cancel }}
                      </button>
                      <button
                        type="button"
                        [disabled]="signingOutAll()"
                        (click)="onLogoutAllDevices()"
                        class="min-h-[40px] rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-label font-bold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                      >
                        {{ signingOutAll() ? i18n.pick('جاري الإنهاء...', 'Revoking All...') : i18n.pick('تأكيد الخروج الشامل', 'Confirm Sign Out All') }}
                      </button>
                    </div>
                  </div>
                }

                <div class="mt-4">
                  @if (loadingSessions()) {
                    <div class="space-y-3 py-4">
                      <div class="nawly-skeleton h-20 w-full"></div>
                      <div class="nawly-skeleton h-20 w-full"></div>
                    </div>
                  } @else if (sessions().length === 0) {
                    <p class="py-8 text-center text-sm text-slate-500">
                      {{ i18n.pick('لا توجد جلسات نشطة مسجلة حالياً.', 'No active sessions found.') }}
                    </p>
                  } @else {
                    <ul class="divide-y divide-slate-100">
                      @for (sessionItem of sessions(); track sessionItem.id) {
                        <li class="flex flex-col gap-4 py-4 sm:flex-row sm:items-center sm:justify-between">
                          <div class="flex items-start gap-3.5 min-w-0">
                            <div class="w-11 h-11 rounded-xl bg-slate-100 text-light-primary flex items-center justify-center shrink-0" aria-hidden="true">
                              <span class="material-symbols-outlined text-2xl">
                                {{ isMobileSession(sessionItem) ? 'smartphone' : 'computer' }}
                              </span>
                            </div>

                            <div class="min-w-0 space-y-1">
                              <div class="flex flex-wrap items-center gap-2">
                                <h3 class="text-sm font-headline font-bold text-slate-900">
                                  {{ formatDeviceTitle(sessionItem) }}
                                </h3>
                                @if (sessionItem.isCurrent) {
                                  <span class="rounded-full border border-orange-200 bg-light-primary-container px-2.5 py-0.5 text-[11px] font-label font-bold text-light-primary">
                                    {{ i18n.pick('هذا الجهاز', 'This device') }}
                                  </span>
                                }
                              </div>

                              <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                                @if (sessionItem.createdByIp) {
                                  <span dir="ltr" class="font-code">IP: {{ sessionItem.createdByIp }}</span>
                                }
                                <span>
                                  {{ i18n.pick('بدأ الدخول:', 'Signed in:') }}
                                  <span dir="ltr" class="ltr-num">{{ formatTimestamp(sessionItem.createdAt) }}</span>
                                </span>
                                <span>
                                  {{ i18n.pick('ينتهي:', 'Expires:') }}
                                  <span dir="ltr" class="ltr-num">{{ formatTimestamp(sessionItem.expiresAt) }}</span>
                                </span>
                              </div>
                            </div>
                          </div>

                          <div class="shrink-0">
                            <button
                              type="button"
                              [disabled]="revokingId() === sessionItem.id"
                              (click)="onRevokeSession(sessionItem)"
                              class="min-h-[44px] inline-flex items-center rounded-xl border px-4 py-2 text-xs font-label font-bold transition-colors disabled:opacity-50 cursor-pointer"
                              [class.border-slate-300]="sessionItem.isCurrent"
                              [class.bg-white]="true"
                              [class.text-slate-700]="sessionItem.isCurrent"
                              [class.hover:bg-slate-50]="sessionItem.isCurrent"
                              [class.border-rose-200]="!sessionItem.isCurrent"
                              [class.text-rose-700]="!sessionItem.isCurrent"
                              [class.hover:bg-rose-50]="!sessionItem.isCurrent"
                            >
                              {{
                                revokingId() === sessionItem.id
                                  ? i18n.pick('جاري الإنهاء...', 'Revoking...')
                                  : i18n.pick('تسجيل الخروج', 'Revoke Session')
                              }}
                            </button>
                          </div>
                        </li>
                      }
                    </ul>
                  }
                </div>
              </section>
            </div>

            <!-- Right Column (1/3): Step-up Verification & Data Privacy -->
            <div class="space-y-6">
              <!-- Step-Up SMS OTP for Sensitive Operations -->
              <section class="nawly-card p-6">
                <div class="flex items-center gap-2.5 mb-2">
                  <span class="material-symbols-outlined text-xl text-light-primary" aria-hidden="true">sms</span>
                  <h2 class="text-base font-headline font-bold text-slate-900">
                    {{ i18n.pick('التحقق الإضافي للإجراءات الحساسة', 'Sensitive Action Verification') }}
                  </h2>
                </div>
                <p class="text-xs leading-relaxed text-slate-600">
                  {{
                    i18n.pick(
                      'احصل على كود تحقق نصي لتأكيد هويتك قبل حذف الحساب أو تنفيذ إجراءات أمنية متقدمة.',
                      'Request and verify a one-time SMS code before performing sensitive security actions.'
                    )
                  }}
                </p>

                <div class="mt-4 space-y-4">
                  <div>
                    <label for="stepup-phone" class="nawly-label text-xs">
                      {{ i18n.pick('رقم الموبايل المسجل', 'Registered Mobile Number') }}
                    </label>
                    <input
                      id="stepup-phone"
                      type="tel"
                      dir="ltr"
                      [(ngModel)]="stepUpPhone"
                      [disabled]="!!profile()?.phoneNumber"
                      placeholder="01012345678"
                      class="nawly-input font-code font-bold bg-slate-50 disabled:text-slate-600"
                    />
                  </div>

                  @if (stepUpOtpSent()) {
                    <nawly-otp-input
                      [ngModel]="stepUpCode"
                      (ngModelChange)="stepUpCode = $event"
                      [showResend]="false"
                      [label]="i18n.pick('كود التحقق (6 أرقام)', '6-digit verification code')"
                    />
                  }

                  @if (stepUpMessage()) {
                    <p
                      class="text-xs font-label font-semibold"
                      [class.text-emerald-700]="stepUpVerified()"
                      [class.text-slate-600]="!stepUpVerified()"
                    >
                      {{ stepUpMessage() }}
                    </p>
                  }

                  <div class="flex flex-wrap gap-2">
                    <button
                      type="button"
                      [disabled]="stepUpBusy()"
                      (click)="onRequestSensitiveOtp()"
                      class="min-h-[44px] flex-1 inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-label font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                    >
                      {{
                        stepUpOtpSent()
                          ? i18n.pick('إعادة إرسال الكود', 'Resend Code')
                          : i18n.pick('إرسال كود التحقق', 'Send Verification Code')
                      }}
                    </button>

                    @if (stepUpOtpSent()) {
                      <button
                        type="button"
                        [disabled]="stepUpBusy() || stepUpCode.trim().length < 6"
                        (click)="onVerifySensitiveOtp()"
                        class="min-h-[44px] flex-1 inline-flex items-center justify-center rounded-xl bg-light-primary px-3.5 py-2 text-xs font-label font-bold text-white hover:bg-[#C83E06] disabled:opacity-50 cursor-pointer"
                      >
                        {{ i18n.pick('تأكيد الكود', 'Verify Code') }}
                      </button>
                    }
                  </div>
                </div>
              </section>

              <!-- Data Privacy & Account Deletion -->
              <section class="nawly-card p-6">
                <div class="flex items-center gap-2.5 mb-2">
                  <span class="material-symbols-outlined text-xl text-light-primary" aria-hidden="true">policy</span>
                  <h2 class="text-base font-headline font-bold text-slate-900">
                    {{ i18n.pick('الخصوصية وحماية البيانات', 'Privacy & Data Rights') }}
                  </h2>
                </div>
                <p class="text-xs leading-relaxed text-slate-600">
                  {{
                    i18n.pick(
                      'وفقاً لقانون حماية البيانات الشخصية المصري (151 لسنة 2020)، يمكنك تنزيل نسخة من بياناتك أو طلب حذف الحساب.',
                      'Under Egypt Personal Data Protection Law 151/2020, you can export your personal data or request permanent account deletion.'
                    )
                  }}
                </p>

                <div class="mt-4 space-y-4">
                  <button
                    type="button"
                    [disabled]="exportingData()"
                    (click)="onExportData()"
                    class="nawly-btn-outline w-full text-sm"
                  >
                    <span class="material-symbols-outlined text-lg text-light-primary" aria-hidden="true">download</span>
                    <span>
                      {{
                        exportingData()
                          ? i18n.pick('جاري تجهيز الملف...', 'Preparing Export...')
                          : i18n.pick('تحميل نسخة من بياناتي (JSON)', 'Download My Data (JSON)')
                      }}
                    </span>
                  </button>

                  <div class="rounded-2xl border border-rose-200 bg-rose-50/60 p-4 space-y-3">
                    <div class="flex items-center gap-2 text-rose-900">
                      <span class="material-symbols-outlined text-xl" aria-hidden="true">delete_forever</span>
                      <h3 class="text-sm font-headline font-bold">
                        {{ i18n.pick('حذف الحساب نهائياً', 'Delete My Account') }}
                      </h3>
                    </div>
                    <p class="text-xs leading-relaxed text-rose-900/85">
                      {{
                        i18n.pick(
                          'سيتم إزالة بياناتك الشخصية وإلغاء جميع الجلسات، مع الاحتفاظ بسجلات الفواتير والمدفوعات بشكل مجهول الهوية لأغراض التدقيق المالي.',
                          'Personal details and active sessions are removed permanently, while statutory financial ledger records remain anonymised.'
                        )
                      }}
                    </p>

                    @if (!confirmDeleteAccount()) {
                      <button
                        type="button"
                        (click)="confirmDeleteAccount.set(true)"
                        class="min-h-[44px] inline-flex w-full items-center justify-center rounded-xl border border-rose-300 bg-white px-4 py-2 text-xs font-label font-bold text-rose-700 hover:bg-rose-50 cursor-pointer"
                      >
                        {{ i18n.pick('طلب حذف الحساب', 'Request Account Deletion') }}
                      </button>
                    } @else {
                      <div class="space-y-2.5 border-t border-rose-200 pt-3">
                        <p class="text-xs font-label font-bold text-rose-900">
                          {{ i18n.pick('اكتب "حذف" أو "DELETE" لتأكيد إغلاق الحساب:', 'Type "DELETE" to confirm account removal:') }}
                        </p>
                        <input
                          type="text"
                          [(ngModel)]="deleteConfirmText"
                          placeholder="DELETE"
                          class="nawly-input border-rose-300 text-sm"
                        />
                        <div class="flex gap-2">
                          <button
                            type="button"
                            (click)="confirmDeleteAccount.set(false); deleteConfirmText = ''"
                            class="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-label font-bold text-slate-700 cursor-pointer"
                          >
                            {{ i18n.dict().cancel }}
                          </button>
                          <button
                            type="button"
                            [disabled]="deletingAccount() || !canConfirmDelete()"
                            (click)="onDeleteAccount()"
                            class="min-h-[44px] flex-1 rounded-xl bg-rose-600 px-3 py-2 text-xs font-label font-bold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                          >
                            {{ deletingAccount() ? i18n.pick('جاري التنفيذ...', 'Deleting...') : i18n.pick('تأكيد الحذف', 'Confirm Delete') }}
                          </button>
                        </div>
                      </div>
                    }
                  </div>
                </div>
              </section>

              <!-- Change Password Card -->
              <section class="nawly-card p-6">
                <div class="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <h2 class="text-lg font-headline font-bold text-slate-900">
                      {{ i18n.pick('تغيير كلمة المرور', 'Change Password') }}
                    </h2>
                    <p class="mt-1 text-sm text-slate-600">
                      {{
                        i18n.pick(
                          'حدّث كلمة مرور حسابك بكلمة مرور قوية لا تقل عن 8 أحرف.',
                          'Update your account password with a strong passphrase of at least 8 characters.'
                        )
                      }}
                    </p>
                  </div>
                  <span class="w-10 h-10 rounded-xl bg-light-primary-container text-light-primary flex items-center justify-center shrink-0" aria-hidden="true">
                    <span class="material-symbols-outlined text-xl">key</span>
                  </span>
                </div>

                @if (passwordError()) {
                  <div role="alert" class="nawly-banner-error mt-4">
                    <span class="material-symbols-outlined text-lg shrink-0" aria-hidden="true">error</span>
                    <span>{{ passwordError() }}</span>
                  </div>
                }

                <form (ngSubmit)="onChangePassword()" class="mt-5 space-y-4">
                  <div>
                    <label for="sec-current-password" class="nawly-label">
                      {{ i18n.pick('كلمة المرور الحالية', 'Current Password') }}
                    </label>
                    <input
                      id="sec-current-password"
                      name="currentPassword"
                      type="password"
                      autocomplete="current-password"
                      [(ngModel)]="currentPassword"
                      [placeholder]="i18n.pick('أدخل كلمة المرور الحالية', 'Enter current password')"
                      class="nawly-input"
                    />
                  </div>

                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label for="sec-new-password" class="nawly-label">
                        {{ i18n.pick('كلمة المرور الجديدة', 'New Password') }}
                      </label>
                      <input
                        id="sec-new-password"
                        name="newPassword"
                        type="password"
                        autocomplete="new-password"
                        [(ngModel)]="newPassword"
                        [placeholder]="i18n.pick('8 أحرف على الأقل', 'At least 8 characters')"
                        class="nawly-input"
                      />
                    </div>

                    <div>
                      <label for="sec-confirm-password" class="nawly-label">
                        {{ i18n.pick('تأكيد كلمة المرور الجديدة', 'Confirm New Password') }}
                      </label>
                      <input
                        id="sec-confirm-password"
                        name="confirmNewPassword"
                        type="password"
                        autocomplete="new-password"
                        [(ngModel)]="confirmNewPassword"
                        [placeholder]="i18n.pick('أعد كتابة كلمة المرور الجديدة', 'Re-enter new password')"
                        class="nawly-input"
                      />
                    </div>
                  </div>

                  <div class="flex justify-end pt-1">
                    <button
                      type="submit"
                      [disabled]="changingPassword()"
                      class="nawly-btn-primary"
                    >
                      <span class="material-symbols-outlined text-lg" aria-hidden="true">lock_reset</span>
                      <span>
                        {{
                          changingPassword()
                            ? i18n.pick('جاري حفظ كلمة المرور...', 'Updating Password...')
                            : i18n.pick('تحديث كلمة المرور', 'Update Password')
                        }}
                      </span>
                    </button>
                  </div>
                </form>
              </section>
            </div>
          </div>
        }
      </div>
    </nawly-app-shell-public>
  `,
})
export class AccountSecurityComponent implements OnInit {
  protected readonly auth = inject(AuthService);
  protected readonly i18n = inject(I18nService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  protected readonly profile = signal<ProfileDto | null>(null);
  protected readonly sessions = signal<SessionDto[]>([]);
  protected readonly loadingSessions = signal(false);
  protected readonly refreshingToken = signal(false);
  protected readonly signingOut = signal(false);
  protected readonly signingOutAll = signal(false);
  protected readonly confirmLogoutAll = signal(false);
  protected readonly revokingId = signal<string | null>(null);
  protected readonly exportingData = signal(false);
  protected readonly confirmDeleteAccount = signal(false);
  protected readonly deletingAccount = signal(false);
  protected readonly changingPassword = signal(false);
  protected readonly passwordError = signal<string | null>(null);

  protected readonly statusBanner = signal<string | null>(null);
  protected readonly errorBanner = signal<string | null>(null);

  protected currentPassword = '';
  protected newPassword = '';
  protected confirmNewPassword = '';

  protected stepUpPhone = '';
  protected stepUpCode = '';
  protected readonly stepUpOtpSent = signal(false);
  protected readonly stepUpVerified = signal(false);
  protected readonly stepUpBusy = signal(false);
  protected readonly stepUpMessage = signal<string | null>(null);

  protected deleteConfirmText = '';

  protected readonly formattedRoles = computed(() => {
    const roles = this.auth.roles();
    if (!roles.length) {
      return this.i18n.pick('غير محدد', 'None');
    }
    return roles.join(' • ');
  });

  ngOnInit(): void {
    if (!this.auth.isAuthenticated()) {
      return;
    }

    this.loadProfile();
    this.loadSessions();
  }

  protected loadProfile(): void {
    this.auth.getProfile().subscribe({
      next: (data) => {
        this.profile.set(data);
        if (!this.stepUpPhone) {
          this.stepUpPhone = formatLocalEgyptianPhone(data.phoneNumber);
        }
      },
      error: () => {},
    });
  }

  protected loadSessions(): void {
    this.loadingSessions.set(true);
    this.errorBanner.set(null);

    this.auth
      .getSessions()
      .pipe(finalize(() => this.loadingSessions.set(false)))
      .subscribe({
        next: (rows) => {
          const sorted = [...rows].sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));
          this.sessions.set(sorted);
        },
        error: (err) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected onRefreshToken(): void {
    this.refreshingToken.set(true);
    this.statusBanner.set(null);
    this.errorBanner.set(null);

    this.auth
      .refreshAccessToken()
      .pipe(finalize(() => this.refreshingToken.set(false)))
      .subscribe({
        next: (tokens) => {
          const msg = this.i18n.pick(
            `تم تجديد رمز الجلسة بنجاح. الصلاحية الجديدة حتى ${this.formatTimestamp(tokens.accessTokenExpiresAt)}`,
            `Session token rotated cleanly. Valid until ${this.formatTimestamp(tokens.accessTokenExpiresAt)}`,
          );
          this.statusBanner.set(msg);
          this.toast.success(msg);
        },
        error: (err) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected onSignOutCurrent(): void {
    this.signingOut.set(true);
    this.auth
      .logout('/signin')
      .pipe(finalize(() => this.signingOut.set(false)))
      .subscribe();
  }

  protected onLogoutAllDevices(): void {
    this.signingOutAll.set(true);
    this.confirmLogoutAll.set(false);
    this.auth
      .logoutAll('/signin')
      .pipe(finalize(() => this.signingOutAll.set(false)))
      .subscribe();
  }

  protected onRevokeSession(sessionItem: SessionDto): void {
    this.revokingId.set(sessionItem.id);
    this.errorBanner.set(null);
    this.statusBanner.set(null);

    this.auth
      .revokeSession(sessionItem.id)
      .pipe(finalize(() => this.revokingId.set(null)))
      .subscribe({
        next: () => {
          if (sessionItem.isCurrent) {
            this.auth.clearSession();
            void this.router.navigateByUrl('/signin');
            return;
          }
          this.sessions.update((list) => list.filter((s) => s.id !== sessionItem.id));
          const msg = this.i18n.pick('تم إنهاء الجلسة المحددة بنجاح.', 'Selected device session has been revoked.');
          this.statusBanner.set(msg);
          this.toast.success(msg);
        },
        error: (err) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected onRequestSensitiveOtp(): void {
    const normalized = normalizeEgyptianMobile(this.stepUpPhone);
    if (!normalized) {
      this.stepUpMessage.set(
        this.i18n.pick('أدخل رقم موبايل مصري صحيح (010/011/012/015).', 'Enter a valid Egyptian mobile number.'),
      );
      return;
    }

    this.stepUpBusy.set(true);
    this.stepUpVerified.set(false);
    this.stepUpMessage.set(null);

    this.auth
      .requestOtp({ phoneNumber: normalized, purpose: 'SensitiveAction' })
      .pipe(finalize(() => this.stepUpBusy.set(false)))
      .subscribe({
        next: () => {
          this.stepUpOtpSent.set(true);
          this.stepUpMessage.set(
            this.i18n.pick('تم إرسال كود التحقق المكون من 6 أرقام.', 'A 6-digit verification code has been sent.'),
          );
        },
        error: (err) => {
          this.stepUpMessage.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected onVerifySensitiveOtp(): void {
    const normalized = normalizeEgyptianMobile(this.stepUpPhone);
    if (!normalized || this.stepUpCode.trim().length < 6) {
      return;
    }

    this.stepUpBusy.set(true);
    this.stepUpMessage.set(null);

    this.auth
      .verifyOtp({
        phoneNumber: normalized,
        code: this.stepUpCode.trim(),
        purpose: 'SensitiveAction',
        deviceName: this.detectBrowserDeviceName(),
      })
      .pipe(finalize(() => this.stepUpBusy.set(false)))
      .subscribe({
        next: () => {
          this.stepUpVerified.set(true);
          this.stepUpMessage.set(
            this.i18n.pick('تم التحقق من هويتك لإتمام الإجراءات الحساسة.', 'Identity verified for sensitive operations.'),
          );
        },
        error: (err) => {
          this.stepUpMessage.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected onExportData(): void {
    this.exportingData.set(true);
    this.errorBanner.set(null);

    this.auth
      .exportUserData()
      .pipe(finalize(() => this.exportingData.set(false)))
      .subscribe({
        next: (exportPayload) => {
          const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = 'nawa-account-data.json';
          link.click();
          URL.revokeObjectURL(url);
          const msg = this.i18n.pick('تم تنزيل نسخة من بياناتك بنجاح.', 'Your personal data export has been downloaded.');
          this.statusBanner.set(msg);
          this.toast.success(msg);
        },
        error: (err) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected canConfirmDelete(): boolean {
    const clean = this.deleteConfirmText.trim().toUpperCase();
    return clean === 'DELETE' || this.deleteConfirmText.trim() === 'حذف';
  }

  protected onDeleteAccount(): void {
    if (!this.canConfirmDelete()) {
      return;
    }

    this.deletingAccount.set(true);
    this.errorBanner.set(null);

    this.auth
      .requestAccountDeletion()
      .pipe(finalize(() => this.deletingAccount.set(false)))
      .subscribe({
        next: () => {
          this.auth.clearSession();
          this.toast.info(
            this.i18n.pick(
              'تم تسجيل طلب حذف الحساب وإغلاق جميع الجلسات.',
              'Account deletion requested and all sessions signed out.',
            ),
          );
          void this.router.navigateByUrl('/');
        },
      error: (err) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected onChangePassword(): void {
    this.passwordError.set(null);
    this.statusBanner.set(null);

    if (!this.currentPassword) {
      this.passwordError.set(
        this.i18n.pick('يرجى إدخال كلمة المرور الحالية.', 'Please enter your current password.'),
      );
      return;
    }

    if (this.newPassword.trim().length < 8) {
      this.passwordError.set(
        this.i18n.pick(
          'يجب أن تتكون كلمة المرور الجديدة من 8 أحرف على الأقل.',
          'New password must be at least 8 characters long.',
        ),
      );
      return;
    }

    if (this.newPassword !== this.confirmNewPassword) {
      this.passwordError.set(
        this.i18n.pick(
          'كلمة المرور الجديدة وتأكيدها غير متطابقين.',
          'New password and confirmation do not match.',
        ),
      );
      return;
    }

    this.changingPassword.set(true);
    this.auth
      .changePassword(this.currentPassword, this.newPassword)
      .pipe(finalize(() => this.changingPassword.set(false)))
      .subscribe({
        next: () => {
          this.currentPassword = '';
          this.newPassword = '';
          this.confirmNewPassword = '';
          const msg = this.i18n.pick(
            'تم تحديث كلمة المرور بنجاح.',
            'Your password has been updated successfully.',
          );
          this.statusBanner.set(msg);
          this.toast.success(msg);
        },
        error: (err) => {
          this.passwordError.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected isMobileSession(sessionItem: SessionDto): boolean {
    return this.parseUserAgent(sessionItem.userAgent).isMobile;
  }

  protected formatDeviceTitle(sessionItem: SessionDto): string {
    if (sessionItem.deviceName?.trim()) {
      return sessionItem.deviceName.trim();
    }
    const parsed = this.parseUserAgent(sessionItem.userAgent);
    return `${parsed.deviceLabel} · ${parsed.browserLabel}`;
  }

  protected formatTimestamp(value: string | null | undefined): string {
    if (!value) return '—';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return value;
    return parsed.toLocaleString(this.i18n.isRtl() ? 'ar-EG' : 'en-GB', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  private parseUserAgent(ua: string | null): ParsedAgentLabel {
    const source = (ua ?? '').toLowerCase();
    let deviceLabel = this.i18n.pick('جهاز غير معروف', 'Unknown Device');
    let isMobile = false;
    if (source.includes('android')) {
      deviceLabel = 'Android';
      isMobile = true;
    } else if (source.includes('iphone') || source.includes('ipad')) {
      deviceLabel = 'iOS';
      isMobile = true;
    } else if (source.includes('windows')) deviceLabel = 'Windows';
    else if (source.includes('mac os') || source.includes('macintosh')) deviceLabel = 'macOS';
    else if (source.includes('linux')) deviceLabel = 'Linux';

    let browserLabel = this.i18n.pick('متصفح ويب', 'Web Browser');
    if (source.includes('edg/')) browserLabel = 'Microsoft Edge';
    else if (source.includes('opr/') || source.includes('opera')) browserLabel = 'Opera';
    else if (source.includes('chrome/')) browserLabel = 'Google Chrome';
    else if (source.includes('firefox/')) browserLabel = 'Firefox';
    else if (source.includes('safari/')) browserLabel = 'Safari';

    return { deviceLabel, browserLabel, isMobile };
  }

  private detectBrowserDeviceName(): string {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const parsed = this.parseUserAgent(ua);
    return `${parsed.deviceLabel} (${parsed.browserLabel})`;
  }
}
