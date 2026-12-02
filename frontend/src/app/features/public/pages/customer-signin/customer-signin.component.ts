import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  LucideBadgeCheck,
  LucideCheckCircle2,
  LucideKeyRound,
  LucideLogIn,
  LucideShieldCheck,
  LucideSmartphone,
  LucideUser,
  LucideUserPlus,
} from '@lucide/angular';
import confetti from 'canvas-confetti';
import { catchError, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { AuthTokenDto, OtpPurpose } from '../../../../core/models/api.models';
import { AuthService } from '../../../../core/services/auth.service';
import { CartService } from '../../../../core/services/cart.service';
import { formatLocalEgyptianPhone, normalizeEgyptianMobile } from '../../../../core/utils/phone.util';
import { ParsedApiError, getFieldError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';
import { NawlyOtpInputComponent } from '../../../../shared/components/otp-input/nawly-otp-input.component';
import { NawlyPasswordInputComponent } from '../../../../shared/components/password-input/nawly-password-input.component';
import {
  NawlyPhoneInputComponent,
  egyptianMobileValidator,
} from '../../../../shared/components/phone-input/nawly-phone-input.component';

const MAX_OTP_ATTEMPTS = 5;

type CustomerAuthMode = 'login' | 'register' | 'reset' | 'otp-login';

function strongCustomerPasswordValidator(control: AbstractControl): ValidationErrors | null {
  const val = String(control.value ?? '');
  if (!val) return null;
  if (val.length < 8) return { minlength: true };
  if (!/[a-z]/.test(val) || !/[0-9]/.test(val)) return { weakPassword: true };
  return null;
}

function matchControls(pwdKey: string, confirmKey: string) {
  return (group: AbstractControl): ValidationErrors | null => {
    const pwd = group.get(pwdKey)?.value as string | undefined;
    const confirm = group.get(confirmKey)?.value as string | undefined;
    if (!confirm) return null;
    return pwd === confirm ? null : { passwordMismatch: true };
  };
}

@Component({
  selector: 'nawly-customer-signin',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    ReactiveFormsModule,
    RouterLink,
    NawlyAppShellPublicComponent,
    NawlyPhoneInputComponent,
    NawlyPasswordInputComponent,
    NawlyOtpInputComponent,
    LucideLogIn,
    LucideUserPlus,
    LucideKeyRound,
    LucideShieldCheck,
    LucideBadgeCheck,
    LucideCheckCircle2,
    LucideSmartphone,
    LucideUser,
  ],
  template: `
    @if (modalMode()) {
      <ng-container *ngTemplateOutlet="cardContent" />
    } @else {
      <nawly-app-shell-public [hideAuthButton]="true" [showBottomNav]="false">
        <div class="flex-1 flex items-center justify-center p-4 sm:p-6 bg-light-surface">
          <div class="max-w-7xl w-full mx-auto py-4 sm:py-8 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
            <!-- Mobile Compact Welcome Header -->
            <div class="lg:hidden text-center space-y-2">
              <div
                class="inline-flex items-center gap-2 bg-emerald-50 border border-emerald-200 text-success px-3.5 py-1 rounded-full text-xs font-label font-bold"
              >
                <span class="w-2 h-2 rounded-full bg-success animate-pulse"></span>
                <span>
                  {{ i18n.pick('توصيل قرية نوى والعزب المجاورة', 'Nawa Village & Hamlets Delivery') }}
                </span>
              </div>
              <h1 class="text-2xl font-headline font-bold text-[#0F1D33]">
                {{ i18n.pick('نوى — كل طلباتك لحد عندك', 'NAWA — Orders to your door') }}
              </h1>
            </div>

            <!-- Start Column: Brand Value & Security Showcase -->
            <section class="lg:col-span-6 space-y-7 order-last lg:order-first">
              <div
                class="inline-flex items-center gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-1.5 rounded-full text-xs font-label font-bold"
              >
                <svg lucideShieldCheck [size]="16" class="text-emerald-600" />
                <span>
                  {{
                    i18n.pick(
                      'حساب موثّق لمرة واحدة — ودخول فوري بدون تعقيد',
                      'Verify once on sign-up — sign in instantly anytime'
                    )
                  }}
                </span>
              </div>

              <h1 class="text-3xl sm:text-4xl font-headline font-bold text-[#0F1D33] leading-[1.26]">
                {{
                  i18n.pick(
                    'كل طلبات بيتك من محلات نوى،',
                    'Everything your home needs from Nawa stores,'
                  )
                }}
                <span class="text-light-primary block mt-1">
                  {{ i18n.pick('واصلة لباب بيتك كاش!', 'delivered to your door, cash on delivery!') }}
                </span>
              </h1>

              <p class="text-base text-[#525E71] leading-relaxed max-w-xl">
                {{
                  i18n.pick(
                    'سجّل دخولك فوراً برقم موبايلك وكلمة المرور بدون الحاجة لطلب كود في كل مرة. وعند إنشاء حساب جديد يتم تأكيد ملكية رقمك لمرة واحدة فقط لحماية حسابك.',
                    'Sign in instantly with your mobile number and password—no repeated SMS codes needed. Phone ownership is verified once during registration to protect every user.'
                  )
                }}
              </p>

              <!-- 2 Security & Convenience Highlights -->
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div class="nawly-card p-4 border-s-4 border-s-light-primary">
                  <h2 class="text-sm font-headline font-bold text-[#0F1D33] flex items-center gap-2">
                    <svg lucideLogIn [size]="17" class="text-light-primary" />
                    <span>{{ i18n.pick('دخول فوري بكلمة المرور', 'Instant Password Sign-In') }}</span>
                  </h2>
                  <p class="text-xs text-[#525E71] mt-1 leading-relaxed">
                    {{ i18n.pick('ابقَ متصلاً على جهازك دون انتظار رسائل التحقق المتكررة.', 'Stay signed in on your device without waiting for repeated OTPs.') }}
                  </p>
                </div>

                <div class="nawly-card p-4 border-s-4 border-s-emerald-600">
                  <h2 class="text-sm font-headline font-bold text-[#0F1D33] flex items-center gap-2">
                    <svg lucideBadgeCheck [size]="17" class="text-emerald-600" />
                    <span>{{ i18n.pick('حماية ملكية الأرقام', 'Verified Phone Ownership') }}</span>
                  </h2>
                  <p class="text-xs text-[#525E71] mt-1 leading-relaxed">
                    {{ i18n.pick('لا يمكن لأي شخص إنشاء حساب أو الدخول برقم غير مسجل أو لا يملكه.', 'Unregistered or unverified phone numbers can never be used to impersonate others.') }}
                  </p>
                </div>
              </div>

              <!-- Visual Culinary Card + Local Testimonial -->
              <div class="nawly-card overflow-hidden">
                <div class="relative h-48 overflow-hidden">
                  <img
                    src="images/hero-nawa-feast.jpg"
                    [alt]="i18n.pick('توصيل طلبات قرية نوى', 'Nawa delivery showcase')"
                    class="w-full h-full object-cover"
                  />
                  <div class="absolute inset-0 bg-gradient-to-t from-[#0B1526]/85 via-transparent to-transparent"></div>
                  <span class="absolute bottom-3 start-4 text-xs font-label font-bold text-amber-200">
                    {{ i18n.pick('⭐ أشهر مطاعم ومخابز وسوبرماركت قرية نوى', '⭐ Top local Nawa restaurants & stores') }}
                  </span>
                </div>
                <div class="p-5 flex items-center gap-4">
                  <div
                    class="w-11 h-11 rounded-2xl bg-light-primary-container text-light-primary font-headline font-bold flex items-center justify-center text-base shrink-0"
                    aria-hidden="true"
                  >
                    {{ i18n.isRtl() ? 'ع' : 'E' }}
                  </div>
                  <div class="text-xs">
                    <p class="text-[#0F1D33] font-medium italic leading-relaxed">
                      {{
                        i18n.pick(
                          '"وفرتوا علينا مشاوير السوق وشارع داير الناحية.. الطلب بيوصل سخن وسريع وأمناء جداً في التعامل."',
                          '"Saved us daily trips down El-Souq street — orders arrive hot, fast, and with trusted neighbours."'
                        )
                      }}
                    </p>
                    <p class="text-[#7C8798] font-semibold mt-1">
                      {{
                        i18n.pick(
                          'الحاج عصام عبد الرحمن — حارة الجامع القبلي، نوى',
                          'El-Hag Essam Abdelrahman — El-Gamea El-Qebly, Nawa'
                        )
                      }}
                    </p>
                  </div>
                </div>
              </div>
            </section>

            <!-- End Column: Interactive Auth Card -->
            <section class="lg:col-span-6 order-first lg:order-last">
              <div class="max-w-lg mx-auto lg:ms-auto lg:me-0">
                <ng-container *ngTemplateOutlet="cardContent" />
              </div>
            </section>
          </div>
        </div>
      </nawly-app-shell-public>
    }

    <ng-template #cardContent>
      <div class="nawly-card overflow-hidden shadow-2xl shadow-slate-950/8">
        <!-- Segmented Mode Switcher: Sign In vs. Create Account -->
        @if (mode() === 'login' || mode() === 'register') {
          <div class="bg-[#F3EFEA] p-2 border-b border-[#E6DFD5] grid grid-cols-2 gap-1.5">
            <button
              type="button"
              (click)="switchMode('login')"
              class="min-h-[46px] rounded-xl text-sm font-label font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
              [class.bg-white]="mode() === 'login'"
              [class.text-[#0F1D33]]="mode() === 'login'"
              [class.shadow-sm]="mode() === 'login'"
              [class.text-[#525E71]]="mode() !== 'login'"
              [class.hover:text-[#0F1D33]]="mode() !== 'login'"
            >
              <svg lucideLogIn [size]="17" [class.text-light-primary]="mode() === 'login'" />
              <span>{{ i18n.pick('تسجيل الدخول', 'Sign In') }}</span>
            </button>

            <button
              type="button"
              (click)="switchMode('register')"
              class="min-h-[46px] rounded-xl text-sm font-label font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
              [class.bg-white]="mode() === 'register'"
              [class.text-[#0F1D33]]="mode() === 'register'"
              [class.shadow-sm]="mode() === 'register'"
              [class.text-[#525E71]]="mode() !== 'register'"
              [class.hover:text-[#0F1D33]]="mode() !== 'register'"
            >
              <svg lucideUserPlus [size]="17" [class.text-light-primary]="mode() === 'register'" />
              <span>{{ i18n.pick('حساب جديد', 'Create Account') }}</span>
            </button>
          </div>
        } @else {
          <!-- Sub-mode Header (Password Reset or Registered OTP Login) -->
          <div class="bg-[#F3EFEA] px-6 py-4 border-b border-[#E6DFD5] flex items-center justify-between gap-2">
            <span class="inline-flex items-center gap-2 text-sm font-label font-bold text-[#0F1D33]">
              <svg lucideKeyRound [size]="17" class="text-light-primary" />
              <span>
                {{
                  mode() === 'reset'
                    ? i18n.pick('استعادة / تعيين كلمة المرور', 'Reset or Set Password')
                    : i18n.pick('دخول سريع برمز SMS (للمسجلين)', 'One-Time SMS Sign-In')
                }}
              </span>
            </span>

            <button
              type="button"
              (click)="switchMode('login')"
              class="text-xs font-label font-bold text-light-primary hover:underline inline-flex items-center gap-1 cursor-pointer min-h-[36px]"
            >
              <span>{{ i18n.pick('العودة للدخول بكلمة المرور', 'Back to password sign-in') }}</span>
            </button>
          </div>
        }

        <div class="p-6 sm:p-8 space-y-6">
          <!-- Rate Limit Alert -->
          @if (rateLimitSecondsLeft() > 0) {
            <div class="nawly-banner-warning" role="alert">
              <span class="material-symbols-outlined text-warning shrink-0 mt-0.5" aria-hidden="true">timer</span>
              <div>
                <p class="font-bold">
                  {{ i18n.pick('يرجى الانتظار قبل إعادة المحاولة', 'Too many attempts — please wait') }}
                </p>
                <p class="text-sm mt-0.5">
                  {{ i18n.pick('يمكنك المحاولة بعد:', 'You can try again in:') }}
                  <span class="font-code font-extrabold ltr-num">{{ rateLimitSecondsLeft() }}s</span>
                </p>
              </div>
            </div>
          } @else if (bannerMessage(); as msg) {
            <div class="nawly-banner-error flex-col items-stretch gap-3" role="alert">
              <div class="flex items-start gap-2.5">
                <span class="material-symbols-outlined text-error shrink-0 mt-0.5" aria-hidden="true">error</span>
                <div class="min-w-0 flex-1">
                  <p>{{ msg }}</p>
                </div>
              </div>

              <!-- Contextual Smart Action Button inside Error Banner -->
              @if (suggestRegisterAction()) {
                <button
                  type="button"
                  (click)="jumpToRegisterWithCurrentPhone()"
                  class="self-start min-h-[40px] px-4 py-1.5 rounded-xl bg-white border border-rose-200 text-xs font-label font-bold text-[#0F1D33] hover:border-light-primary hover:text-light-primary transition-colors cursor-pointer inline-flex items-center gap-1.5"
                >
                  <svg lucideUserPlus [size]="15" class="text-light-primary" />
                  <span>{{ i18n.pick('إنشاء حساب جديد بهذا الرقم الآن', 'Create a new account with this number') }}</span>
                </button>
              } @else if (suggestPasswordSetupAction()) {
                <button
                  type="button"
                  (click)="jumpToResetWithCurrentPhone()"
                  class="self-start min-h-[40px] px-4 py-1.5 rounded-xl bg-white border border-rose-200 text-xs font-label font-bold text-[#0F1D33] hover:border-light-primary hover:text-light-primary transition-colors cursor-pointer inline-flex items-center gap-1.5"
                >
                  <svg lucideKeyRound [size]="15" class="text-light-primary" />
                  <span>{{ i18n.pick('تعيين كلمة مرور لحسابي الآن', 'Set a password for my account now') }}</span>
                </button>
              } @else if (suggestLoginAction()) {
                <button
                  type="button"
                  (click)="jumpToLoginWithCurrentPhone()"
                  class="self-start min-h-[40px] px-4 py-1.5 rounded-xl bg-white border border-rose-200 text-xs font-label font-bold text-[#0F1D33] hover:border-light-primary hover:text-light-primary transition-colors cursor-pointer inline-flex items-center gap-1.5"
                >
                  <svg lucideLogIn [size]="15" class="text-light-primary" />
                  <span>{{ i18n.pick('الانتقال لتسجيل الدخول بكلمة المرور', 'Sign in with password instead') }}</span>
                </button>
              }
            </div>
          }

          <!-- ========================================== -->
          <!-- MODE 1: INSTANT PASSWORD SIGN-IN (DEFAULT) -->
          <!-- ========================================== -->
          @if (mode() === 'login') {
            <form [formGroup]="loginForm" (ngSubmit)="submitPasswordLogin()" novalidate class="space-y-5">
              <div>
                <h2 class="text-xl sm:text-2xl font-headline font-bold text-[#0F1D33]">
                  {{ i18n.pick('مرحباً بعودتك في نوى', 'Welcome back to NAWA') }}
                </h2>
                <p class="text-xs sm:text-sm text-[#525E71] mt-1">
                  {{
                    i18n.pick(
                      'ادخل فوراً برقم موبايلك المسجل وكلمة المرور بدون انتظار أكواد.',
                      'Sign in right away with your registered mobile number and password.'
                    )
                  }}
                </p>
              </div>

              <nawly-phone-input
                formControlName="phoneNumber"
                [label]="i18n.pick('رقم الموبايل المسجل', 'Registered Mobile Number')"
                [externalError]="phoneFieldError()"
              />

              <nawly-password-input
                formControlName="password"
                autocomplete="current-password"
                [validateMinLength]="false"
                [showHint]="false"
                [label]="i18n.pick('كلمة المرور', 'Password')"
              >
                <button
                  slot="headerAction"
                  type="button"
                  (click)="jumpToResetWithCurrentPhone()"
                  class="text-xs font-label font-bold text-light-primary hover:underline cursor-pointer"
                >
                  {{ i18n.pick('نسيت أو لم تعيّن كلمة مرور؟', 'Forgot / Set password?') }}
                </button>
              </nawly-password-input>

              <label class="flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  formControlName="rememberMe"
                  class="w-4 h-4 rounded border-slate-300 text-light-primary focus:ring-light-primary"
                />
                <span class="text-xs sm:text-sm font-label font-semibold text-[#525E71]">
                  {{ i18n.pick('تذكرني على هذا الجهاز (البقاء متصلاً)', 'Keep me signed in on this device') }}
                </span>
              </label>

              <button
                type="submit"
                class="nawly-btn-primary w-full h-14 text-base"
                [disabled]="busy() || rateLimitSecondsLeft() > 0"
              >
                @if (busy()) {
                  <span class="inline-block w-5 h-5 border-2 border-white/40 border-t-white rounded-full animate-spin"></span>
                } @else {
                  <svg lucideLogIn [size]="19" />
                }
                <span>{{ i18n.pick('تسجيل الدخول الآن', 'Sign In Now') }}</span>
              </button>

              <div class="pt-2 border-t border-[#EFEAE2] flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  (click)="switchMode('otp-login')"
                  class="font-label font-bold text-[#525E71] hover:text-light-primary inline-flex items-center gap-1.5 cursor-pointer min-h-[36px]"
                >
                  <svg lucideSmartphone [size]="15" class="text-light-primary" />
                  <span>{{ i18n.pick('دخول برمز SMS لحساب مسجل', 'Use one-time SMS code instead') }}</span>
                </button>

                <button
                  type="button"
                  (click)="switchMode('register')"
                  class="font-label font-bold text-light-primary hover:underline cursor-pointer min-h-[36px]"
                >
                  {{ i18n.pick('ليس لديك حساب؟ سجّل الآن', 'New here? Create account') }}
                </button>
              </div>
            </form>
          }

          <!-- ======================================================= -->
          <!-- MODE 2: VERIFIED NEW CUSTOMER REGISTRATION (2 STEPS)    -->
          <!-- ======================================================= -->
          @if (mode() === 'register') {
            @if (!otpStepActive()) {
              <form [formGroup]="registerForm" (ngSubmit)="requestRegisterOtp()" novalidate class="space-y-5">
                <div>
                  <h2 class="text-xl sm:text-2xl font-headline font-bold text-[#0F1D33]">
                    {{ i18n.pick('إنشاء حساب عميل جديد', 'Create Your Customer Account') }}
                  </h2>
                  <p class="text-xs sm:text-sm text-[#525E71] mt-1">
                    {{
                      i18n.pick(
                        'سنرسل كود تأكيد لمرة واحدة للتحقق من ملكيتك للرقم، ثم تسجّل دخولك بكلمة المرور دائماً.',
                        'We verify your mobile ownership once via SMS, then you sign in anytime with your password.'
                      )
                    }}
                  </p>
                </div>

                <div>
                  <label for="reg-fullname" class="nawly-label">
                    {{ i18n.pick('الاسم الكامل', 'Full Name') }}
                    <span class="text-error ms-1" aria-hidden="true">*</span>
                  </label>
                  <div class="relative">
                    <span class="pointer-events-none absolute inset-y-0 start-0 flex w-12 items-center justify-center text-[#7C8798]">
                      <svg lucideUser [size]="18" />
                    </span>
                    <input
                      id="reg-fullname"
                      type="text"
                      maxlength="150"
                      autocomplete="name"
                      formControlName="fullName"
                      [placeholder]="i18n.pick('مثال: أحمد محمد علي', 'e.g. Ahmed Mohamed Ali')"
                      class="nawly-input ps-12"
                      [class.nawly-input-error]="registerSubmitted() && registerForm.controls.fullName.invalid"
                    />
                  </div>
                  @if (registerSubmitted() && registerForm.controls.fullName.invalid) {
                    <p class="mt-1.5 text-xs font-semibold text-error">
                      {{ i18n.pick('يرجى إدخال اسمك الكامل (حرفين على الأقل).', 'Please enter your full name (at least 2 characters).') }}
                    </p>
                  }
                </div>

                <nawly-phone-input
                  formControlName="phoneNumber"
                  [label]="i18n.pick('رقم الموبايل الشخصي (لتأكيد الملكية)', 'Your Mobile Number (Ownership Verified)')"
                  [externalError]="phoneFieldError()"
                />

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <nawly-password-input
                    formControlName="password"
                    autocomplete="new-password"
                    [label]="i18n.pick('كلمة المرور', 'Password')"
                    [hint]="i18n.pick('8 خانات على الأقل (حروف إنجليزية صغيرة + أرقام)', '8+ chars with lowercase letters & digits')"
                    [externalError]="registerPasswordError()"
                  />

                  <nawly-password-input
                    formControlName="confirmPassword"
                    autocomplete="new-password"
                    [showHint]="false"
                    [label]="i18n.pick('تأكيد كلمة المرور', 'Confirm Password')"
                    [externalError]="registerConfirmError()"
                  />
                </div>

                <div
                  class="rounded-2xl p-3.5 bg-[#FAF8F5] border transition-colors"
                  [class.border-error]="registerSubmitted() && registerForm.controls.acceptTerms.invalid"
                  [class.border-[#E6DFD5]]="!(registerSubmitted() && registerForm.controls.acceptTerms.invalid)"
                >
                  <label class="flex items-start gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      formControlName="acceptTerms"
                      class="mt-1 w-4 h-4 rounded border-slate-300 text-light-primary focus:ring-light-primary shrink-0"
                    />
                    <span class="text-xs text-[#525E71] leading-relaxed">
                      {{ i18n.pick('أقر بأنني مالك هذا الرقم وأوافق على', 'I confirm I own this mobile number and accept the') }}
                      <a routerLink="/terms" class="text-light-primary font-bold underline mx-1">{{ i18n.pick('الشروط والأحكام', 'Terms') }}</a>
                      {{ i18n.pick('و', 'and') }}
                      <a routerLink="/privacy" class="text-light-primary font-bold underline ms-1">{{ i18n.pick('سياسة الخصوصية', 'Privacy Policy') }}</a>.
                    </span>
                  </label>
                </div>

                <button
                  type="submit"
                  class="nawly-btn-primary w-full h-14 text-base"
                  [disabled]="busy() || rateLimitSecondsLeft() > 0"
                >
                  @if (busy()) {
                    <span class="inline-block w-5 h-5 border-2 border-white/40 border-t-white rounded-full animate-spin"></span>
                  } @else {
                    <svg lucideShieldCheck [size]="19" />
                  }
                  <span>{{ i18n.pick('إرسال رمز تأكيد ملكية الرقم', 'Send Ownership Verification Code') }}</span>
                </button>
              </form>
            } @else {
              <!-- Step 2 of Registration: Confirm Ownership OTP -->
              <form [formGroup]="otpForm" (ngSubmit)="completeVerifiedRegistration()" novalidate class="space-y-6">
                <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 space-y-1">
                  <p class="text-xs font-label font-bold text-emerald-800">
                    {{ i18n.pick('خطوة أخيرة لتأكيد ملكية الرقم', 'Final Step — Verify Phone Ownership') }}
                  </p>
                  <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950">
                    <span>
                      {{ i18n.pick('تم إرسال رمز من 6 أرقام إلى:', 'Sent 6-digit code to:') }}
                      <strong class="font-code font-bold ltr-num ms-1">{{ formattedPhone() }}</strong>
                    </span>
                    <button
                      type="button"
                      (click)="otpStepActive.set(false); apiError.set(null)"
                      class="font-label font-bold text-light-primary hover:underline cursor-pointer"
                    >
                      {{ i18n.pick('تعديل البيانات', 'Edit details') }}
                    </button>
                  </div>
                </div>

                <nawly-otp-input
                  formControlName="code"
                  [label]="i18n.pick('أدخل رمز تأكيد الملكية (6 أرقام)', 'Enter 6-digit ownership code')"
                  [errorText]="otpErrorText()"
                  [cooldownSeconds]="cooldownSeconds()"
                  [cooldownTrigger]="cooldownTrigger()"
                  [resendBusy]="resending()"
                  (completed)="onOtpAutoComplete('register')"
                  (resendRequested)="resendActiveOtp('Register')"
                />

                <button
                  type="submit"
                  class="nawly-btn-primary w-full h-14 text-base"
                  [disabled]="busy() || otpForm.invalid || rateLimitSecondsLeft() > 0"
                >
                  @if (busy()) {
                    <span class="inline-block w-5 h-5 border-2 border-white/40 border-t-white rounded-full animate-spin"></span>
                  } @else {
                    <svg lucideCheckCircle2 [size]="19" />
                  }
                  <span>{{ i18n.pick('تأكيد الملكية وإنشاء الحساب', 'Verify & Create Account') }}</span>
                </button>
              </form>
            }
          }

          <!-- ======================================================= -->
          <!-- MODE 3: PASSWORD RESET / FIRST-TIME PASSWORD SETUP      -->
          <!-- ======================================================= -->
          @if (mode() === 'reset') {
            @if (!otpStepActive()) {
              <form [formGroup]="resetRequestForm" (ngSubmit)="requestPasswordResetOtp()" novalidate class="space-y-5">
                <p class="text-xs sm:text-sm text-[#525E71] leading-relaxed">
                  {{
                    i18n.pick(
                      'أدخل رقم موبايلك المسجل في نوى لإرسال رمز تحقق وتعيين كلمة مرور جديدة لحسابك.',
                      'Enter your registered NAWA mobile number to receive a verification code and set a new password.'
                    )
                  }}
                </p>

                <nawly-phone-input
                  formControlName="phoneNumber"
                  [label]="i18n.pick('رقم الموبايل المسجل', 'Registered Mobile Number')"
                  [externalError]="phoneFieldError()"
                />

                <button
                  type="submit"
                  class="nawly-btn-primary w-full h-14 text-base"
                  [disabled]="busy() || rateLimitSecondsLeft() > 0"
                >
                  @if (busy()) {
                    <span class="inline-block w-5 h-5 border-2 border-white/40 border-t-white rounded-full animate-spin"></span>
                  }
                  <span>{{ i18n.pick('إرسال رمز استعادة كلمة المرور', 'Send Reset Code') }}</span>
                </button>
              </form>
            } @else {
              <form [formGroup]="resetConfirmForm" (ngSubmit)="completePasswordReset()" novalidate class="space-y-5">
                <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-[#525E71]">
                  <span>
                    {{ i18n.pick('أدخل الرمز المرسل إلى:', 'Code sent to:') }}
                    <strong class="font-code text-[#0F1D33] font-bold ltr-num ms-1">{{ formattedPhone() }}</strong>
                  </span>
                  <button
                    type="button"
                    (click)="otpStepActive.set(false); apiError.set(null)"
                    class="font-label font-bold text-light-primary hover:underline cursor-pointer"
                  >
                    {{ i18n.pick('تغيير الرقم', 'Change number') }}
                  </button>
                </div>

                <nawly-otp-input
                  formControlName="code"
                  [label]="i18n.pick('رمز التحقق (6 أرقام)', '6-digit verification code')"
                  [errorText]="otpErrorText()"
                  [cooldownSeconds]="cooldownSeconds()"
                  [cooldownTrigger]="cooldownTrigger()"
                  [resendBusy]="resending()"
                  (resendRequested)="resendActiveOtp('PasswordReset')"
                />

                <nawly-password-input
                  formControlName="newPassword"
                  autocomplete="new-password"
                  [label]="i18n.pick('كلمة المرور الجديدة', 'New Password')"
                  [hint]="i18n.pick('8 خانات على الأقل (حروف إنجليزية صغيرة + أرقام)', '8+ chars with lowercase letters & digits')"
                  [externalError]="resetPasswordError()"
                />

                <nawly-password-input
                  formControlName="confirmPassword"
                  autocomplete="new-password"
                  [showHint]="false"
                  [label]="i18n.pick('تأكيد كلمة المرور الجديدة', 'Confirm New Password')"
                  [externalError]="resetConfirmError()"
                />

                <button
                  type="submit"
                  class="nawly-btn-primary w-full h-14 text-base"
                  [disabled]="busy() || rateLimitSecondsLeft() > 0"
                >
                  @if (busy()) {
                    <span class="inline-block w-5 h-5 border-2 border-white/40 border-t-white rounded-full animate-spin"></span>
                  } @else {
                    <svg lucideCheckCircle2 [size]="19" />
                  }
                  <span>{{ i18n.pick('حفظ كلمة المرور والدخول', 'Save Password & Sign In') }}</span>
                </button>
              </form>
            }
          }

          <!-- ======================================================= -->
          <!-- MODE 4: REGISTERED ACCOUNT ONE-TIME SMS LOGIN           -->
          <!-- ======================================================= -->
          @if (mode() === 'otp-login') {
            @if (!otpStepActive()) {
              <form [formGroup]="otpLoginPhoneForm" (ngSubmit)="requestRegisteredLoginOtp()" novalidate class="space-y-5">
                <p class="text-xs sm:text-sm text-[#525E71] leading-relaxed">
                  {{
                    i18n.pick(
                      'متاح فقط للأرقام المسجلة مسبقاً في نوى. إذا لم يكن لديك حساب، انتقل لتبويب (حساب جديد).',
                      'Available strictly for already-registered NAWA numbers. New users must register first.'
                    )
                  }}
                </p>

                <nawly-phone-input
                  formControlName="phoneNumber"
                  [label]="i18n.pick('رقم الموبايل المسجل', 'Registered Mobile Number')"
                  [externalError]="phoneFieldError()"
                />

                <button
                  type="submit"
                  class="nawly-btn-primary w-full h-14 text-base"
                  [disabled]="busy() || rateLimitSecondsLeft() > 0"
                >
                  @if (busy()) {
                    <span class="inline-block w-5 h-5 border-2 border-white/40 border-t-white rounded-full animate-spin"></span>
                  }
                  <span>{{ i18n.pick('إرسال رمز الدخول', 'Send Sign-In Code') }}</span>
                </button>
              </form>
            } @else {
              <form [formGroup]="otpForm" (ngSubmit)="submitRegisteredLoginOtp()" novalidate class="space-y-6">
                <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-[#525E71]">
                  <span>
                    {{ i18n.pick('تم إرسال الرمز إلى:', 'Sent code to:') }}
                    <strong class="font-code text-[#0F1D33] font-bold ltr-num ms-1">{{ formattedPhone() }}</strong>
                  </span>
                  <button
                    type="button"
                    (click)="otpStepActive.set(false); apiError.set(null)"
                    class="font-label font-bold text-light-primary hover:underline cursor-pointer"
                  >
                    {{ i18n.pick('تعديل الرقم', 'Edit number') }}
                  </button>
                </div>

                <nawly-otp-input
                  formControlName="code"
                  [label]="i18n.pick('رمز الدخول (6 أرقام)', '6-digit sign-in code')"
                  [errorText]="otpErrorText()"
                  [cooldownSeconds]="cooldownSeconds()"
                  [cooldownTrigger]="cooldownTrigger()"
                  [resendBusy]="resending()"
                  (completed)="onOtpAutoComplete('otp-login')"
                  (resendRequested)="resendActiveOtp('Login')"
                />

                <button
                  type="submit"
                  class="nawly-btn-primary w-full h-14 text-base"
                  [disabled]="busy() || otpForm.invalid || rateLimitSecondsLeft() > 0"
                >
                  @if (busy()) {
                    <span class="inline-block w-5 h-5 border-2 border-white/40 border-t-white rounded-full animate-spin"></span>
                  }
                  <span>{{ i18n.pick('تأكيد الدخول', 'Verify & Sign In') }}</span>
                </button>
              </form>
            }
          }

          <!-- Quiet Partner Section Link -->
          <div class="pt-4 border-t border-[#EFEAE2] text-center space-y-2">
            <p class="text-xs text-[#525E71]">
              {{ i18n.pick('صاحب متجر أو كابتن توصيل؟', 'Store owner or delivery courier?') }}
              <a
                routerLink="/partners"
                class="font-label font-bold text-[#0F1D33] hover:text-light-primary underline underline-offset-4 ms-1 transition-colors"
              >
                {{ i18n.pick('انتقل إلى قسم الشركاء والتوصيل', 'Visit the Partners & Delivery section') }}
              </a>
            </p>
          </div>
        </div>
      </div>
    </ng-template>
  `,
})
export class CustomerSigninComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly cartService = inject(CartService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly i18n = inject(I18nService);

  readonly modalMode = input<boolean>(false);
  readonly authenticated = output<AuthTokenDto>();

  protected readonly mode = signal<CustomerAuthMode>('login');
  protected readonly otpStepActive = signal(false);
  protected readonly busy = signal(false);
  protected readonly resending = signal(false);
  protected readonly registerSubmitted = signal(false);
  protected readonly resetSubmitted = signal(false);
  protected readonly apiError = signal<ParsedApiError | null>(null);
  protected readonly normalizedPhone = signal<string>('');
  protected readonly cooldownSeconds = signal<number>(60);
  protected readonly cooldownTrigger = signal<number>(0);
  protected readonly attemptsUsed = signal<number>(0);
  protected readonly rateLimitSecondsLeft = signal<number>(0);

  private returnUrl: string | null = null;
  private rateLimitTimer: ReturnType<typeof setInterval> | null = null;

  protected readonly loginForm = this.fb.nonNullable.group({
    phoneNumber: ['', [Validators.required, egyptianMobileValidator]],
    password: ['', [Validators.required, Validators.minLength(6)]],
    rememberMe: [true],
  });

  protected readonly registerForm = this.fb.nonNullable.group(
    {
      fullName: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(150)]],
      phoneNumber: ['', [Validators.required, egyptianMobileValidator]],
      password: ['', [Validators.required, strongCustomerPasswordValidator]],
      confirmPassword: ['', [Validators.required]],
      acceptTerms: [false, [Validators.requiredTrue]],
    },
    { validators: [matchControls('password', 'confirmPassword')] },
  );

  protected readonly resetRequestForm = this.fb.nonNullable.group({
    phoneNumber: ['', [Validators.required, egyptianMobileValidator]],
  });

  protected readonly resetConfirmForm = this.fb.nonNullable.group(
    {
      code: ['', [Validators.required, Validators.pattern(/^\d{6}$/)]],
      newPassword: ['', [Validators.required, strongCustomerPasswordValidator]],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: [matchControls('newPassword', 'confirmPassword')] },
  );

  protected readonly otpLoginPhoneForm = this.fb.nonNullable.group({
    phoneNumber: ['', [Validators.required, egyptianMobileValidator]],
  });

  protected readonly otpForm = this.fb.nonNullable.group({
    code: ['', [Validators.required, Validators.pattern(/^\d{6}$/)]],
  });

  protected readonly formattedPhone = computed(() =>
    formatLocalEgyptianPhone(this.normalizedPhone()),
  );

  protected readonly phoneFieldError = computed(() =>
    getFieldError(this.apiError(), 'phoneNumber', 'PhoneNumber', 'identifier', 'Identifier'),
  );

  protected readonly registerPasswordError = computed(() => {
    const serverErr = getFieldError(this.apiError(), 'password', 'Password');
    if (serverErr) return serverErr;
    const ctrl = this.registerForm.controls.password;
    if (!this.registerSubmitted() && !ctrl.touched) return null;
    if (ctrl.hasError('required')) return this.i18n.pick('يرجى إدخال كلمة المرور.', 'Password is required.');
    if (ctrl.hasError('minlength') || ctrl.hasError('weakPassword')) {
      return this.i18n.pick(
        'يجب أن تتكون كلمة المرور من 8 خانات على الأقل وتحتوي على حرف إنجليزي صغير ورقم.',
        'Password must be at least 8 characters with a lowercase letter and a digit.',
      );
    }
    return null;
  });

  protected readonly registerConfirmError = computed(() => {
    const ctrl = this.registerForm.controls.confirmPassword;
    if (!this.registerSubmitted() && !ctrl.touched) return null;
    if (ctrl.hasError('required')) return this.i18n.pick('يرجى تأكيد كلمة المرور.', 'Please confirm your password.');
    if (this.registerForm.hasError('passwordMismatch')) {
      return this.i18n.pick('كلمتا المرور غير متطابقتين.', 'Passwords do not match.');
    }
    return null;
  });

  protected readonly resetPasswordError = computed(() => {
    const serverErr = getFieldError(this.apiError(), 'newPassword', 'NewPassword');
    if (serverErr) return serverErr;
    const ctrl = this.resetConfirmForm.controls.newPassword;
    if (!this.resetSubmitted() && !ctrl.touched) return null;
    if (ctrl.invalid) {
      return this.i18n.pick(
        'يجب أن تتكون كلمة المرور من 8 خانات على الأقل وتحتوي على حرف إنجليزي صغير ورقم.',
        'Password must be at least 8 characters with a lowercase letter and a digit.',
      );
    }
    return null;
  });

  protected readonly resetConfirmError = computed(() => {
    const ctrl = this.resetConfirmForm.controls.confirmPassword;
    if (!this.resetSubmitted() && !ctrl.touched) return null;
    if (this.resetConfirmForm.hasError('passwordMismatch')) {
      return this.i18n.pick('كلمتا المرور غير متطابقتين.', 'Passwords do not match.');
    }
    return null;
  });

  protected readonly otpErrorText = computed(() => {
    const err = this.apiError();
    const fieldMsg = getFieldError(err, 'code', 'Code', 'otpCode', 'OtpCode');
    if (fieldMsg) return fieldMsg;
    if (err && this.otpStepActive() && (err.status === 401 || err.status === 400)) {
      return this.localizeAuthMessage(err);
    }
    return null;
  });

  protected readonly suggestRegisterAction = computed(() => {
    const err = this.apiError();
    if (!err) return false;
    return err.status === 404 || err.message.toLowerCase().includes('no account is registered');
  });

  protected readonly suggestPasswordSetupAction = computed(() => {
    const err = this.apiError();
    if (!err) return false;
    return (
      err.message.toLowerCase().includes('no password has been set') ||
      err.message.includes('لم يتم تعيين كلمة مرور')
    );
  });

  protected readonly suggestLoginAction = computed(() => {
    const err = this.apiError();
    if (!err) return false;
    return err.status === 409 || err.message.toLowerCase().includes('already exists');
  });

  protected readonly bannerMessage = computed(() => {
    const err = this.apiError();
    if (!err) return null;
    if (this.otpStepActive() && (err.status === 401 || err.status === 400) && !err.isSuspended) {
      return null;
    }
    return this.localizeAuthMessage(err);
  });

  ngOnInit(): void {
    const rawReturn = this.route.snapshot.queryParamMap.get('returnUrl');
    this.returnUrl = this.sanitizeReturnUrl(rawReturn);

    const routeMode = this.route.snapshot.data['initialMode'] as string | undefined;
    const queryMode = this.route.snapshot.queryParamMap.get('mode');
    if (routeMode === 'register' || queryMode === 'register') {
      this.mode.set('register');
    } else if (queryMode === 'reset') {
      this.mode.set('reset');
    }

    this.destroyRef.onDestroy(() => this.clearRateLimitTimer());
  }

  protected switchMode(target: CustomerAuthMode): void {
    this.mode.set(target);
    this.otpStepActive.set(false);
    this.apiError.set(null);
    this.registerSubmitted.set(false);
    this.resetSubmitted.set(false);
  }

  protected jumpToRegisterWithCurrentPhone(): void {
    const phone = this.extractCurrentTypedPhone();
    this.switchMode('register');
    if (phone) {
      this.registerForm.controls.phoneNumber.setValue(phone);
    }
  }

  protected jumpToResetWithCurrentPhone(): void {
    const phone = this.extractCurrentTypedPhone();
    this.switchMode('reset');
    if (phone) {
      this.resetRequestForm.controls.phoneNumber.setValue(phone);
    }
  }

  protected jumpToLoginWithCurrentPhone(): void {
    const phone = this.extractCurrentTypedPhone();
    this.switchMode('login');
    if (phone) {
      this.loginForm.controls.phoneNumber.setValue(phone);
    }
  }

  protected submitPasswordLogin(): void {
    this.loginForm.markAllAsTouched();
    this.apiError.set(null);
    if (this.loginForm.invalid) return;

    const raw = this.loginForm.getRawValue();
    const canonicalPhone = normalizeEgyptianMobile(raw.phoneNumber);
    if (!canonicalPhone) return;

    this.busy.set(true);
    this.auth
      .loginWithPassword(
        {
          identifier: canonicalPhone,
          password: raw.password,
          deviceName: this.detectDeviceName(),
        },
        raw.rememberMe,
      )
      .subscribe({
        next: (res) => this.handleLoginSuccess(res, formatLocalEgyptianPhone(canonicalPhone)),
        error: (err: unknown) => {
          this.busy.set(false);
          this.handleApiError(err);
        },
      });
  }

  protected requestRegisterOtp(): void {
    this.registerSubmitted.set(true);
    this.registerForm.markAllAsTouched();
    this.apiError.set(null);
    if (this.registerForm.invalid) return;

    const canonicalPhone = normalizeEgyptianMobile(this.registerForm.controls.phoneNumber.value);
    if (!canonicalPhone) return;

    this.sendOtpChallenge(canonicalPhone, 'Register');
  }

  protected completeVerifiedRegistration(): void {
    this.apiError.set(null);
    if (this.otpForm.invalid || !this.normalizedPhone()) return;

    const raw = this.registerForm.getRawValue();
    this.busy.set(true);
    this.auth
      .registerCustomer({
        fullName: raw.fullName.trim(),
        phoneNumber: this.normalizedPhone(),
        password: raw.password,
        otpCode: this.otpForm.controls.code.value,
        deviceName: this.detectDeviceName(),
      })
      .subscribe({
        next: (res) => {
          void confetti({
            particleCount: 65,
            spread: 62,
            origin: { y: 0.65 },
            colors: ['#FF5A00', '#10B981', '#FFB347', '#0F1D33'],
          });
          this.handleLoginSuccess(res, this.formattedPhone());
        },
        error: (err: unknown) => {
          this.busy.set(false);
          this.handleOtpVerificationError(err);
        },
      });
  }

  protected requestPasswordResetOtp(): void {
    this.resetRequestForm.markAllAsTouched();
    this.apiError.set(null);
    if (this.resetRequestForm.invalid) return;

    const canonicalPhone = normalizeEgyptianMobile(this.resetRequestForm.controls.phoneNumber.value);
    if (!canonicalPhone) return;

    this.resetConfirmForm.reset({ code: '', newPassword: '', confirmPassword: '' });
    this.sendOtpChallenge(canonicalPhone, 'PasswordReset');
  }

  protected completePasswordReset(): void {
    this.resetSubmitted.set(true);
    this.resetConfirmForm.markAllAsTouched();
    this.apiError.set(null);
    if (this.resetConfirmForm.invalid || !this.normalizedPhone()) return;

    const raw = this.resetConfirmForm.getRawValue();
    this.busy.set(true);
    this.auth
      .resetPasswordWithOtp({
        phoneNumber: this.normalizedPhone(),
        otpCode: raw.code,
        newPassword: raw.newPassword,
        deviceName: this.detectDeviceName(),
      })
      .subscribe({
        next: (res) => this.handleLoginSuccess(res, this.formattedPhone()),
        error: (err: unknown) => {
          this.busy.set(false);
          this.handleOtpVerificationError(err);
        },
      });
  }

  protected requestRegisteredLoginOtp(): void {
    this.otpLoginPhoneForm.markAllAsTouched();
    this.apiError.set(null);
    if (this.otpLoginPhoneForm.invalid) return;

    const canonicalPhone = normalizeEgyptianMobile(this.otpLoginPhoneForm.controls.phoneNumber.value);
    if (!canonicalPhone) return;

    this.sendOtpChallenge(canonicalPhone, 'Login');
  }

  protected submitRegisteredLoginOtp(): void {
    this.apiError.set(null);
    if (this.otpForm.invalid || !this.normalizedPhone()) return;

    this.busy.set(true);
    this.auth
      .verifyOtp({
        phoneNumber: this.normalizedPhone(),
        code: this.otpForm.controls.code.value,
        purpose: 'Login',
        deviceName: this.detectDeviceName(),
      })
      .subscribe({
        next: (res) => this.handleLoginSuccess(res, this.formattedPhone()),
        error: (err: unknown) => {
          this.busy.set(false);
          this.handleOtpVerificationError(err);
        },
      });
  }

  protected onOtpAutoComplete(flow: 'register' | 'otp-login'): void {
    if (this.otpForm.invalid || this.busy()) return;
    if (flow === 'register') {
      this.completeVerifiedRegistration();
    } else {
      this.submitRegisteredLoginOtp();
    }
  }

  protected resendActiveOtp(purpose: OtpPurpose): void {
    if (!this.normalizedPhone() || this.resending()) return;
    this.apiError.set(null);
    this.resending.set(true);

    this.auth
      .requestOtp({
        phoneNumber: this.normalizedPhone(),
        purpose,
      })
      .subscribe({
        next: (challenge) => {
          this.resending.set(false);
          this.attemptsUsed.set(0);
          this.otpForm.reset({ code: '' });
          this.resetConfirmForm.controls.code.setValue('');
          this.cooldownSeconds.set(challenge.cooldownSeconds || 60);
          this.cooldownTrigger.update((n) => n + 1);
        },
        error: (err: unknown) => {
          this.resending.set(false);
          this.handleApiError(err);
        },
      });
  }

  private sendOtpChallenge(canonicalPhone: string, purpose: OtpPurpose): void {
    this.busy.set(true);
    this.auth
      .requestOtp({
        phoneNumber: canonicalPhone,
        purpose,
      })
      .subscribe({
        next: (challenge) => {
          this.busy.set(false);
          this.normalizedPhone.set(canonicalPhone);
          this.attemptsUsed.set(0);
          this.cooldownSeconds.set(challenge.cooldownSeconds || 60);
          this.cooldownTrigger.update((n) => n + 1);
          this.otpForm.reset({ code: '' });
          this.otpStepActive.set(true);
        },
        error: (err: unknown) => {
          this.busy.set(false);
          this.handleApiError(err);
        },
      });
  }

  private handleLoginSuccess(
    res: { requiresMfa: boolean; mfaChallengeToken?: string | null; tokens?: AuthTokenDto | null },
    displayTarget: string,
  ): void {
    if (res.requiresMfa && res.mfaChallengeToken) {
      this.busy.set(false);
      this.auth.setPendingMfa({
        challengeToken: res.mfaChallengeToken,
        source: 'customer',
        displayTarget,
        returnUrl: this.returnUrl,
      });
      void this.router.navigate(['/staff/signin'], { queryParams: { mfa: '1' } });
      return;
    }

    if (res.tokens) {
      const tokens = res.tokens;
      this.cartService
        .mergeGuestCartIfNeeded()
        .pipe(catchError(() => of(null)))
        .subscribe(() => {
          this.busy.set(false);
          if (this.modalMode()) {
            this.authenticated.emit(tokens);
            return;
          }
          const target = this.returnUrl || this.auth.resolveHomeRoute(tokens.roles);
          void this.router.navigateByUrl(target);
        });
    } else {
      this.busy.set(false);
    }
  }

  private handleOtpVerificationError(err: unknown): void {
    const parsed = this.handleApiError(err);
    if (parsed.status === 400 || parsed.status === 401) {
      if (parsed.remainingAttempts !== null) {
        this.attemptsUsed.set(MAX_OTP_ATTEMPTS - parsed.remainingAttempts);
      } else {
        this.attemptsUsed.update((n) => Math.min(MAX_OTP_ATTEMPTS, n + 1));
      }
    }
  }

  private localizeAuthMessage(err: ParsedApiError): string {
    const low = err.message.toLowerCase();
    if (err.status === 404 || low.includes('no account is registered')) {
      return this.i18n.pick(
        'لا يوجد حساب مسجل بهذا الرقم في نوى. يرجى إنشاء حساب جديد أولاً وتأكيد ملكية الرقم.',
        'No account is registered with this mobile number. Please create a new account first.',
      );
    }
    if (err.status === 409 || low.includes('already exists')) {
      return this.i18n.pick(
        'هذا الرقم مسجل بالفعل لدينا. يمكنك تسجيل الدخول مباشرة بكلمة المرور.',
        'An account with this mobile number already exists. Please sign in with your password.',
      );
    }
    if (low.includes('no password has been set')) {
      return this.i18n.pick(
        'لم يتم تعيين كلمة مرور لهذا الحساب بعد. اضغط بالأسفل لتعيين كلمة مرورك لمرة واحدة.',
        'No password has been set for this account yet. Click below to set your password once.',
      );
    }
    if (err.status === 401 && this.mode() === 'login') {
      return this.i18n.pick(
        'رقم الموبايل أو كلمة المرور غير صحيحة.',
        'Incorrect mobile number or password.',
      );
    }
    if (low.includes('incorrect verification code')) {
      return this.i18n.pick(
        'رمز التحقق غير صحيح. يرجى التأكد من الأرقام الستة.',
        'Incorrect 6-digit verification code.',
      );
    }
    return err.message;
  }

  private extractCurrentTypedPhone(): string {
    if (this.mode() === 'login') return this.loginForm.controls.phoneNumber.value;
    if (this.mode() === 'register') return this.registerForm.controls.phoneNumber.value;
    if (this.mode() === 'reset') return this.resetRequestForm.controls.phoneNumber.value;
    return this.otpLoginPhoneForm.controls.phoneNumber.value;
  }

  private handleApiError(err: unknown): ParsedApiError {
    const parsed = parseHttpError(err, this.i18n.locale());
    this.apiError.set(parsed);

    if (parsed.status === 429) {
      this.startRateLimitCountdown(parsed.retryAfterSeconds ?? 60);
    }

    return parsed;
  }

  private startRateLimitCountdown(seconds: number): void {
    this.clearRateLimitTimer();
    this.rateLimitSecondsLeft.set(Math.max(1, seconds));
    this.rateLimitTimer = setInterval(() => {
      const next = this.rateLimitSecondsLeft() - 1;
      if (next <= 0) {
        this.rateLimitSecondsLeft.set(0);
        this.clearRateLimitTimer();
      } else {
        this.rateLimitSecondsLeft.set(next);
      }
    }, 1000);
  }

  private clearRateLimitTimer(): void {
    if (this.rateLimitTimer !== null) {
      clearInterval(this.rateLimitTimer);
      this.rateLimitTimer = null;
    }
  }

  private sanitizeReturnUrl(raw: string | null): string | null {
    if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
      return null;
    }
    return raw;
  }

  private detectDeviceName(): string {
    return typeof navigator !== 'undefined' && navigator.userAgent.includes('Mobile')
      ? 'NAWA Mobile Web'
      : 'NAWA Web';
  }
}
