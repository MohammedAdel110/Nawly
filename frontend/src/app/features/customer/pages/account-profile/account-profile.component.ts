import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { CanComponentDeactivate } from '../../../../core/guards/auth.guard';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { Language, ProfileDto } from '../../../../core/models/api.models';
import { AuthService } from '../../../../core/services/auth.service';
import { ToastService } from '../../../../core/services/toast.service';
import { formatLocalEgyptianPhone } from '../../../../core/utils/phone.util';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';

interface AccountShortcut {
  route: string;
  icon: string;
  arTitle: string;
  enTitle: string;
  arSub: string;
  enSub: string;
  accent?: boolean;
}

const SHORTCUTS: readonly AccountShortcut[] = [
  {
    route: '/account/addresses',
    icon: 'location_on',
    arTitle: 'العناوين المحفوظة',
    enTitle: 'Saved Addresses',
    arSub: 'مناطق التوصيل داخل قرية نوى',
    enSub: 'Delivery addresses in Nawa',
  },
  {
    route: '/orders',
    icon: 'receipt_long',
    arTitle: 'طلباتي السابقة والحالية',
    enTitle: 'My Orders',
    arSub: 'متابعة التوصيل والفواتير',
    enSub: 'Track active & past orders',
  },
  {
    route: '/account/favorites',
    icon: 'favorite',
    arTitle: 'المتاجر المفضلة',
    enTitle: 'Favorite Stores',
    arSub: 'الوصول السريع لمحلاتك المفضلة',
    enSub: 'Quick access to saved stores',
  },
  {
    route: '/notifications',
    icon: 'notifications',
    arTitle: 'الإشعارات والتنبيهات',
    enTitle: 'Notifications',
    arSub: 'تحديثات الطلبات والعروض',
    enSub: 'Order alerts & push settings',
  },
  {
    route: '/support',
    icon: 'support_agent',
    arTitle: 'مركز الدعم والتذاكر',
    enTitle: 'Support Center',
    arSub: 'استفسارات الطلبات والمساعدة',
    enSub: 'Help desk & support tickets',
  },
  {
    route: '/account/security',
    icon: 'shield_lock',
    arTitle: 'الأمان والجلسات النشطة',
    enTitle: 'Security & Privacy',
    arSub: 'الأجهزة المتصلة وتصدير البيانات',
    enSub: 'Devices, sessions & Law 151/2020 rights',
    accent: true,
  },
];

@Component({
  selector: 'nawly-account-profile',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, NawlyAppShellPublicComponent],
  template: `
    <nawly-app-shell-public [brandBadge]="i18n.pick('حسابي الشخصي', 'My Account')">
      <div class="mx-auto max-w-6xl w-full px-4 py-8 sm:px-6 lg:px-8">
        <!-- Breadcrumb -->
        <nav aria-label="Breadcrumb" class="mb-6 flex items-center gap-2 text-xs font-label font-semibold text-slate-500">
          <a routerLink="/" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('الرئيسية', 'Home') }}
          </a>
          <span aria-hidden="true">/</span>
          <span class="text-slate-900 font-bold">
            {{ i18n.pick('حسابي والبيانات الشخصية', 'My Account & Profile') }}
          </span>
        </nav>

        @if (!auth.isAuthenticated()) {
          <!-- Clean Sign-in Gate (when unauthenticated) -->
          <section class="max-w-xl mx-auto bg-white rounded-3xl border border-light-outline-variant shadow-md p-8 sm:p-10 text-center space-y-6">
            <div class="w-16 h-16 mx-auto rounded-2xl bg-light-primary-container text-light-primary flex items-center justify-center">
              <span class="material-symbols-outlined text-4xl" aria-hidden="true">account_circle</span>
            </div>

            <div class="space-y-2">
              <h1 class="text-2xl font-headline font-bold text-slate-900">
                {{ i18n.pick('سجّل الدخول لعرض وتحديث ملفك الشخصي', 'Sign in to view and edit your profile') }}
              </h1>
              <p class="text-sm text-slate-600 leading-relaxed">
                {{
                  i18n.pick(
                    'يمكنك الدخول برقم الموبايل المصري للعملاء أو بحساب الشركاء والمندوبين للوصول إلى ملفك وطلباتك.',
                    'Sign in with your Egyptian mobile number or partner credentials to manage your profile, addresses, and orders.'
                  )
                }}
              </p>
            </div>

            <div class="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <a
                routerLink="/signin"
                [queryParams]="{ returnUrl: '/account/profile' }"
                class="w-full sm:w-auto nawly-btn-primary"
              >
                <span class="material-symbols-outlined text-lg" aria-hidden="true">sms</span>
                <span>{{ i18n.pick('دخول العملاء', 'Customer Sign In') }}</span>
              </a>

              <a
                routerLink="/staff/signin"
                [queryParams]="{ returnUrl: '/account/profile' }"
                class="w-full sm:w-auto nawly-btn-outline"
              >
                <span class="material-symbols-outlined text-lg text-light-primary" aria-hidden="true">badge</span>
                <span>{{ i18n.pick('بوابة الشركاء', 'Partner Portal') }}</span>
              </a>
            </div>
          </section>
        } @else {
          <!-- Authenticated Profile Summary Header Banner -->
          <header class="mb-8 rounded-2xl border border-light-outline-variant bg-white p-6 shadow-xs flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div class="flex items-center gap-4 min-w-0">
              <div class="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-light-primary text-2xl font-headline font-bold text-white shadow-sm">
                {{ initialLetter() }}
              </div>
              <div class="min-w-0 space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                  <h1 class="truncate text-xl sm:text-2xl font-headline font-bold text-slate-900">
                    {{ fullName || auth.session()?.fullName || i18n.pick('مستخدم نوى', 'NAWA User') }}
                  </h1>
                  @if (profile()?.status) {
                    <span class="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-label font-bold text-emerald-800">
                      {{ profile()?.status }}
                    </span>
                  }
                </div>

                <div class="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span class="font-code font-bold text-light-primary ltr-num">{{ displayPhone() }}</span>
                  @for (role of displayRoles(); track role) {
                    <span class="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-label font-semibold text-slate-700">
                      {{ role }}
                    </span>
                  }
                </div>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2.5 shrink-0">
              <a routerLink="/account/security" class="nawly-btn-outline">
                <span class="material-symbols-outlined text-lg text-light-primary" aria-hidden="true">shield</span>
                <span>{{ i18n.pick('الأمان والجلسات', 'Security & Sessions') }}</span>
              </a>

              <button
                type="button"
                [disabled]="signingOut()"
                (click)="onSignOut()"
                class="min-h-[48px] inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-label font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <span class="material-symbols-outlined text-lg" aria-hidden="true">logout</span>
                <span>
                  {{ signingOut() ? i18n.pick('جاري الخروج...', 'Signing out...') : i18n.pick('تسجيل الخروج', 'Sign Out') }}
                </span>
              </button>
            </div>
          </header>

          @if (statusMessage()) {
            <div role="status" class="nawly-banner-success mb-6 justify-between">
              <div class="flex items-center gap-2">
                <span class="material-symbols-outlined text-lg shrink-0" aria-hidden="true">check_circle</span>
                <span>{{ statusMessage() }}</span>
              </div>
              <button type="button" (click)="statusMessage.set(null)" class="text-xs font-bold hover:underline cursor-pointer">
                {{ i18n.dict().close }}
              </button>
            </div>
          }

          @if (errorMessage()) {
            <div role="alert" class="nawly-banner-error mb-6 justify-between">
              <div class="flex items-center gap-2">
                <span class="material-symbols-outlined text-lg shrink-0" aria-hidden="true">error</span>
                <span>{{ errorMessage() }}</span>
              </div>
              <button type="button" (click)="errorMessage.set(null)" class="text-xs font-bold hover:underline cursor-pointer">
                {{ i18n.dict().close }}
              </button>
            </div>
          }

          <div class="grid grid-cols-1 gap-6 lg:grid-cols-3 items-start">
            <!-- Profile Form (2/3) -->
            <section class="nawly-card p-6 sm:p-8 lg:col-span-2">
              <div class="border-b border-slate-100 pb-4 mb-6">
                <h2 class="text-lg font-headline font-bold text-slate-900">
                  {{ i18n.pick('البيانات الشخصية ورقم الهاتف', 'Personal Details & Preferences') }}
                </h2>
                <p class="mt-1 text-sm text-slate-600">
                  {{
                    i18n.pick(
                      'حدّث اسمك، بريدك الإلكتروني الاختياري، ولغة واجهة نوى المفضلة.',
                      'Update your display name, optional email address, and preferred app language.'
                    )
                  }}
                </p>
              </div>

              @if (loadingProfile()) {
                <div class="space-y-4">
                  <div class="nawly-skeleton h-12 w-full"></div>
                  <div class="nawly-skeleton h-12 w-full"></div>
                  <div class="nawly-skeleton h-12 w-2/3"></div>
                </div>
              } @else {
                <form (ngSubmit)="onSaveProfile()" class="space-y-5">
                  <div class="grid grid-cols-1 gap-5 sm:grid-cols-2">
                    <div>
                      <label for="profile-fullname" class="nawly-label">
                        {{ i18n.pick('الاسم الكامل', 'Full Name') }}
                      </label>
                      <input
                        id="profile-fullname"
                        name="fullName"
                        type="text"
                        required
                        [(ngModel)]="fullName"
                        class="nawly-input"
                      />
                    </div>

                    <div>
                      <label for="profile-email" class="nawly-label">
                        {{ i18n.pick('البريد الإلكتروني (اختياري)', 'Email Address (Optional)') }}
                      </label>
                      <input
                        id="profile-email"
                        name="email"
                        type="email"
                        dir="ltr"
                        [(ngModel)]="email"
                        placeholder="name@example.com"
                        class="nawly-input"
                      />
                    </div>
                  </div>

                  <div>
                    <label for="profile-phone" class="nawly-label">
                      {{ i18n.pick('رقم الموبايل المسجل', 'Registered Mobile Number') }}
                    </label>
                    <input
                      id="profile-phone"
                      type="text"
                      dir="ltr"
                      readonly
                      [value]="displayPhone()"
                      class="nawly-input bg-slate-50 border-slate-200 text-slate-600 font-code font-semibold"
                    />
                    <p class="nawly-hint">
                      {{
                        i18n.pick(
                          'تغيير رقم الموبايل المسجل عبر رمز التحقق النصي سيتاح في تحديث قريب.',
                          'Changing your verified mobile number via SMS OTP will be supported soon.'
                        )
                      }}
                    </p>
                  </div>

                  <div>
                    <span class="nawly-label">
                      {{ i18n.pick('اللغة المفضلة للواجهة والإشعارات', 'Preferred Language') }}
                    </span>
                    <div class="mt-1 inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 gap-1">
                      <button
                        type="button"
                        (click)="selectLanguage('Ar')"
                        class="min-h-[42px] rounded-lg px-5 py-2 text-sm font-label font-bold transition-all cursor-pointer"
                        [class.bg-white]="preferredLanguage === 'Ar'"
                        [class.text-light-primary]="preferredLanguage === 'Ar'"
                        [class.shadow-xs]="preferredLanguage === 'Ar'"
                        [class.text-slate-600]="preferredLanguage !== 'Ar'"
                      >
                        العربية
                      </button>
                      <button
                        type="button"
                        (click)="selectLanguage('En')"
                        class="min-h-[42px] rounded-lg px-5 py-2 text-sm font-label font-bold transition-all cursor-pointer"
                        [class.bg-white]="preferredLanguage === 'En'"
                        [class.text-light-primary]="preferredLanguage === 'En'"
                        [class.shadow-xs]="preferredLanguage === 'En'"
                        [class.text-slate-600]="preferredLanguage !== 'En'"
                      >
                        English
                      </button>
                    </div>
                  </div>

                  <div class="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-5">
                    <button
                      type="submit"
                      [disabled]="savingProfile() || !fullName.trim()"
                      class="nawly-btn-primary"
                    >
                      <span class="material-symbols-outlined text-lg" aria-hidden="true">save</span>
                      <span>
                        {{ savingProfile() ? i18n.pick('جاري الحفظ...', 'Saving...') : i18n.pick('حفظ التعديلات', 'Save Changes') }}
                      </span>
                    </button>
                  </div>
                </form>
              }
            </section>

            <!-- Account Hub Shortcuts & Partner Banner (1/3) -->
            <aside class="space-y-5">
              <div class="nawly-card p-5">
                <h2 class="text-base font-headline font-bold text-slate-900 mb-3">
                  {{ i18n.pick('أقسام الحساب السريعة', 'Account Hub') }}
                </h2>
                <nav class="space-y-2" aria-label="Account sections">
                  @for (item of shortcuts; track item.route) {
                    <a
                      [routerLink]="item.route"
                      class="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 transition-colors min-h-[56px]"
                      [class.border-light-primary/30]="item.accent"
                      [class.bg-light-primary-container/35]="item.accent"
                      [class.hover:bg-light-primary-container/60]="item.accent"
                      [class.border-slate-200]="!item.accent"
                      [class.hover:bg-slate-50]="!item.accent"
                    >
                      <div class="flex items-center gap-3 min-w-0">
                        <span
                          class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                          [class.bg-light-primary]="item.accent"
                          [class.text-white]="item.accent"
                          [class.bg-slate-100]="!item.accent"
                          [class.text-light-primary]="!item.accent"
                          aria-hidden="true"
                        >
                          <span class="material-symbols-outlined text-xl">{{ item.icon }}</span>
                        </span>
                        <div class="min-w-0">
                          <p class="text-sm font-label font-bold text-slate-900 truncate">
                            {{ i18n.pick(item.arTitle, item.enTitle) }}
                          </p>
                          <p class="text-xs text-slate-500 truncate">
                            {{ i18n.pick(item.arSub, item.enSub) }}
                          </p>
                        </div>
                      </div>
                      <span class="material-symbols-outlined text-lg text-slate-400 shrink-0" aria-hidden="true">
                        {{ i18n.isRtl() ? 'chevron_left' : 'chevron_right' }}
                      </span>
                    </a>
                  }
                </nav>
              </div>
            </aside>
          </div>
        }
      </div>
    </nawly-app-shell-public>
  `,
})
export class AccountProfileComponent implements OnInit, CanComponentDeactivate {
  protected readonly auth = inject(AuthService);
  protected readonly i18n = inject(I18nService);
  private readonly toast = inject(ToastService);

  protected readonly shortcuts = SHORTCUTS;
  protected readonly profile = signal<ProfileDto | null>(null);
  protected readonly loadingProfile = signal(false);
  protected readonly savingProfile = signal(false);
  protected readonly signingOut = signal(false);
  protected readonly statusMessage = signal<string | null>(null);
  protected readonly errorMessage = signal<string | null>(null);

  protected fullName = '';
  protected email = '';
  protected preferredLanguage: Language = 'Ar';

  private savedSnapshot = { fullName: '', email: '', preferredLanguage: 'Ar' as Language };

  protected readonly initialLetter = computed(() => {
    const raw = (this.fullName || this.auth.session()?.fullName || 'ن').trim();
    return raw ? raw[0].toUpperCase() : 'ن';
  });

  protected readonly displayRoles = computed(() => {
    const roles = this.profile()?.roles ?? this.auth.roles();
    return roles.length ? roles : [];
  });

  protected readonly displayPhone = computed(() => {
    const phone = this.profile()?.phoneNumber;
    return phone ? formatLocalEgyptianPhone(phone) : '—';
  });

  ngOnInit(): void {
    const session = this.auth.session();
    if (session) {
      this.fullName = session.fullName;
      this.preferredLanguage = session.preferredLanguage ?? 'Ar';
      this.savedSnapshot = {
        fullName: this.fullName,
        email: '',
        preferredLanguage: this.preferredLanguage,
      };
    }

    if (!this.auth.isAuthenticated()) {
      return;
    }

    this.loadingProfile.set(true);
    this.auth
      .getProfile()
      .pipe(finalize(() => this.loadingProfile.set(false)))
      .subscribe({
        next: (data) => {
          this.profile.set(data);
          this.fullName = data.fullName;
          this.email = data.email ?? '';
          this.preferredLanguage = data.preferredLanguage;
          this.savedSnapshot = {
            fullName: this.fullName,
            email: this.email,
            preferredLanguage: this.preferredLanguage,
          };
        },
        error: (err) => {
          this.errorMessage.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  canDeactivate(): boolean {
    if (!this.auth.isAuthenticated() || this.savingProfile() || this.signingOut()) {
      return true;
    }
    const dirty =
      this.fullName.trim() !== this.savedSnapshot.fullName.trim() ||
      this.email.trim() !== this.savedSnapshot.email.trim() ||
      this.preferredLanguage !== this.savedSnapshot.preferredLanguage;

    if (!dirty) return true;

    const msg = this.i18n.pick(
      'لديك تعديلات غير محفوظة في ملفك الشخصي. هل تريد المغادرة بدون حفظ؟',
      'You have unsaved changes in your profile. Leave without saving?',
    );
    return globalThis.confirm?.(msg) ?? true;
  }

  protected selectLanguage(lang: Language): void {
    this.preferredLanguage = lang;
    this.i18n.setFromApiLanguage(lang);
  }

  protected onSaveProfile(): void {
    if (!this.fullName.trim()) {
      return;
    }

    this.savingProfile.set(true);
    this.statusMessage.set(null);
    this.errorMessage.set(null);

    this.auth
      .updateProfile({
        fullName: this.fullName.trim(),
        email: this.email.trim() || null,
        preferredLanguage: this.preferredLanguage,
      })
      .pipe(finalize(() => this.savingProfile.set(false)))
      .subscribe({
        next: (updated) => {
          this.profile.set(updated);
          this.fullName = updated.fullName;
          this.email = updated.email ?? '';
          this.preferredLanguage = updated.preferredLanguage;
          this.savedSnapshot = {
            fullName: this.fullName,
            email: this.email,
            preferredLanguage: this.preferredLanguage,
          };
          const msg = this.i18n.pick('تم حفظ بيانات الحساب بنجاح.', 'Profile changes saved successfully.');
          this.statusMessage.set(msg);
          this.toast.success(msg);
        },
        error: (err) => {
          this.errorMessage.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected onSignOut(): void {
    this.signingOut.set(true);
    this.auth
      .logout('/signin')
      .pipe(finalize(() => this.signingOut.set(false)))
      .subscribe();
  }
}
