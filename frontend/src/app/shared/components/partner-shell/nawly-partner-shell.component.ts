import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import {
  LucideArrowRight,
  LucideBike,
  LucideGlobe,
  LucideHandshake,
  LucideHelpCircle,
  LucideLayoutDashboard,
  LucideLogIn,
  LucideLogOut,
  LucideMenu,
  LucideShoppingBag,
  LucideStore,
  LucideX,
} from '@lucide/angular';
import { I18nService } from '../../../core/i18n/i18n.service';
import { AuthService } from '../../../core/services/auth.service';

@Component({
  selector: 'nawly-partner-shell',
  standalone: true,
  imports: [
    RouterLink,
    RouterLinkActive,
    LucideHandshake,
    LucideStore,
    LucideBike,
    LucideHelpCircle,
    LucideGlobe,
    LucideLogIn,
    LucideLogOut,
    LucideLayoutDashboard,
    LucideShoppingBag,
    LucideArrowRight,
    LucideMenu,
    LucideX,
  ],
  template: `
    <div class="min-h-screen flex flex-col bg-[#F5F7FA] text-[#0F1D33] font-body">
      <a href="#main-content" class="skip-link">
        {{ i18n.dict().skipToContent }}
      </a>

      <!-- Top Audience Switcher Bar: Clearly distinguishes Business/Delivery from Customer Shopping -->
      <div class="bg-[#060C17] text-slate-300 border-b border-white/10 text-xs">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 min-h-[38px] py-1.5 flex items-center justify-between gap-2 sm:gap-3">
          <div class="inline-flex items-center gap-2 font-label font-bold text-emerald-300 min-w-0">
            <span class="w-2 h-2 rounded-full bg-emerald-400 shrink-0" aria-hidden="true"></span>
            <span class="truncate sm:hidden">
              {{ i18n.pick('قسم الشركاء والتوصيل', 'Partners & Delivery') }}
            </span>
            <span class="hidden sm:inline truncate">
              {{
                i18n.pick(
                  'منظومة الأعمال — أصحاب المحلات والمطاعم وخدمات التوصيل بنوى',
                  'Business Ecosystem — Store Owners & Delivery Services in Nawa'
                )
              }}
            </span>
          </div>

          <a
            routerLink="/"
            class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/10 hover:bg-white/20 font-label font-bold text-white hover:text-amber-300 transition-colors whitespace-nowrap shrink-0"
          >
            <svg lucideShoppingBag [size]="13" [strokeWidth]="2.2" class="text-orange-400" />
            <span>{{ i18n.pick('تسوق العملاء', 'Customer Shop') }}</span>
            <svg lucideArrowRight [size]="13" [strokeWidth]="2.3" class="rtl:rotate-180" />
          </a>
        </div>
      </div>

      <!-- Dedicated Executive Partner Header -->
      <header class="bg-[#0C1729]/95 backdrop-blur-md text-white border-b border-white/10 sticky top-0 z-40 shadow-lg shadow-slate-950/10">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 h-[76px] flex items-center justify-between gap-2 sm:gap-3">
          <!-- Partner Brand Mark -->
          <div class="flex items-center gap-2 sm:gap-3 shrink-0 min-w-0">
            <button
              type="button"
              class="md:hidden w-10 h-10 rounded-xl border border-white/15 bg-white/8 hover:bg-white/15 text-white flex items-center justify-center shrink-0 cursor-pointer"
              [attr.aria-expanded]="mobileMenuOpen()"
              [attr.aria-label]="i18n.pick('فتح قائمة الشركاء', 'Open partner menu')"
              (click)="mobileMenuOpen.set(true)"
            >
              <svg lucideMenu [size]="20" [strokeWidth]="2.2" />
            </button>

            <a
              routerLink="/partners"
              class="flex items-center gap-2.5 min-h-[44px] rounded-xl focus-visible:outline-orange-400 shrink-0"
            >
              <span class="bg-white rounded-xl px-2.5 py-1 flex items-center justify-center shadow-sm shrink-0">
                <img
                  src="icons/nawa-logo.png"
                  [alt]="i18n.isRtl() ? 'نوى للشركاء' : 'NAWA Partners'"
                  class="h-8 sm:h-9 w-auto object-contain select-none"
                />
              </span>
              <span class="hidden lg:flex flex-col leading-tight">
                <span class="font-headline font-bold text-sm text-white">
                  {{ i18n.pick('نوى للأعمال', 'NAWA Partners') }}
                </span>
                <span class="text-[11px] font-label font-semibold text-amber-300">
                  {{ brandBadge() || i18n.pick('المتاجر وخدمات التوصيل', 'Stores & Delivery') }}
                </span>
              </span>
            </a>
          </div>

          <!-- Partner Segmented Navigation (md: 768px+) -->
          <nav
            class="hidden md:flex items-center gap-1 bg-white/6 p-1 rounded-2xl border border-white/10"
            aria-label="Partner navigation"
          >
            <a
              routerLink="/partners"
              routerLinkActive="bg-white/15 text-amber-300 shadow-2xs"
              [routerLinkActiveOptions]="{ exact: true }"
              class="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl text-[13px] font-label font-bold text-slate-200 hover:text-white transition-all whitespace-nowrap"
            >
              <svg lucideHandshake [size]="15" [strokeWidth]="2.2" class="hidden xl:inline" />
              <span>{{ i18n.pick('بوابة الشركاء', 'Partners Hub') }}</span>
            </a>

            @if (showJoinLinks()) {
              <a
                routerLink="/join/store"
                routerLinkActive="bg-white/15 text-amber-300 shadow-2xs"
                class="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl text-[13px] font-label font-bold text-slate-200 hover:text-white transition-all whitespace-nowrap"
              >
                <svg lucideStore [size]="15" [strokeWidth]="2.2" class="hidden xl:inline" />
                <span>{{ i18n.pick('لأصحاب المحلات', 'For Stores') }}</span>
              </a>

              <a
                routerLink="/join/courier"
                routerLinkActive="bg-white/15 text-amber-300 shadow-2xs"
                class="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl text-[13px] font-label font-bold text-slate-200 hover:text-white transition-all whitespace-nowrap"
              >
                <svg lucideBike [size]="15" [strokeWidth]="2.2" class="hidden xl:inline" />
                <span>{{ i18n.pick('لكباتن التوصيل', 'For Couriers') }}</span>
              </a>
            }

            <a
              routerLink="/help"
              routerLinkActive="bg-white/15 text-amber-300 shadow-2xs"
              class="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl text-[13px] font-label font-bold text-slate-200 hover:text-white transition-all whitespace-nowrap"
            >
              <span>{{ i18n.pick('الدعم', 'Support') }}</span>
            </a>
          </nav>

          <!-- Partner Actions -->
          <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 h-10 sm:h-11 px-2.5 sm:px-3 rounded-xl border border-white/15 bg-white/8 hover:bg-white/14 text-xs font-label font-bold text-slate-100 transition-colors cursor-pointer"
              [attr.aria-label]="i18n.isRtl() ? 'Switch to English' : 'التبديل إلى العربية'"
              (click)="i18n.toggleLocale()"
            >
              <svg lucideGlobe [size]="14" [strokeWidth]="2.1" class="hidden sm:inline text-slate-300" />
              <span>{{ i18n.isRtl() ? 'EN' : 'عربي' }}</span>
            </button>

            @if (auth.isAuthenticated()) {
              @if (auth.resolveHomeRoute() !== '/') {
                <a
                  [routerLink]="auth.resolveHomeRoute()"
                  class="inline-flex items-center gap-1.5 h-10 sm:h-11 px-3.5 rounded-xl nawly-btn-primary text-xs whitespace-nowrap"
                >
                  <svg lucideLayoutDashboard [size]="15" [strokeWidth]="2.2" class="hidden sm:inline" />
                  <span>{{ i18n.dict().navMyPortal }}</span>
                </a>
              }

              <a
                routerLink="/account/profile"
                class="hidden sm:inline-flex items-center gap-2 h-11 px-3 rounded-xl border border-white/15 bg-white/8 hover:bg-white/15 text-slate-100 text-xs font-label font-bold transition-colors"
              >
                <span
                  class="w-7 h-7 rounded-lg bg-gradient-to-br from-[#FF5A00] to-[#D94000] text-white flex items-center justify-center text-xs font-extrabold shrink-0"
                  aria-hidden="true"
                >
                  {{ userInitial() }}
                </span>
                <span class="max-w-[105px] truncate">{{ auth.session()?.fullName || i18n.pick('حسابي', 'Account') }}</span>
              </a>

              <button
                type="button"
                (click)="auth.logout('/partners').subscribe()"
                class="hidden lg:inline-flex items-center justify-center w-11 h-11 rounded-xl border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 transition-colors cursor-pointer"
                [attr.aria-label]="i18n.pick('خروج', 'Sign out')"
              >
                <svg lucideLogOut [size]="16" [strokeWidth]="2.2" />
              </button>
            } @else if (!hideSignInCta()) {
              <a
                routerLink="/staff/signin"
                class="inline-flex items-center gap-1.5 h-10 sm:h-11 px-3.5 sm:px-4 rounded-xl nawly-btn-primary text-xs whitespace-nowrap"
              >
                <svg lucideLogIn [size]="15" [strokeWidth]="2.3" class="hidden sm:inline" />
                <span>{{ i18n.pick('دخول الشركاء', 'Partner Sign in') }}</span>
              </a>
            }
          </div>
        </div>
      </header>

      <!-- Mobile Partner Slide-Over Drawer -->
      @if (mobileMenuOpen()) {
        <div
          class="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs md:hidden flex"
          role="dialog"
          aria-modal="true"
          [attr.aria-label]="i18n.pick('قائمة الشركاء', 'Partner menu')"
          (click)="mobileMenuOpen.set(false)"
        >
          <div
            class="bg-[#0C1729] text-white w-80 max-w-[85vw] h-full shadow-2xl flex flex-col overflow-y-auto"
            (click)="$event.stopPropagation()"
          >
            <div class="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <div class="flex items-center gap-2.5">
                <span class="bg-white rounded-lg px-2 py-1 flex items-center">
                  <img
                    src="icons/nawa-logo.png"
                    [alt]="i18n.isRtl() ? 'نوى للشركاء' : 'NAWA Partners'"
                    class="h-7 w-auto object-contain"
                  />
                </span>
                <span class="font-headline font-bold text-sm text-amber-300">
                  {{ i18n.pick('بوابة الشركاء', 'Partners Portal') }}
                </span>
              </div>
              <button
                type="button"
                class="w-10 h-10 rounded-xl border border-white/15 text-slate-300 flex items-center justify-center cursor-pointer"
                [attr.aria-label]="i18n.dict().close"
                (click)="mobileMenuOpen.set(false)"
              >
                <svg lucideX [size]="19" />
              </button>
            </div>

            <div class="p-4 space-y-1.5 flex-1 flex flex-col">
              <a
                routerLink="/partners"
                (click)="mobileMenuOpen.set(false)"
                class="flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-slate-100 hover:bg-white/10 min-h-[48px]"
              >
                <svg lucideHandshake [size]="19" class="text-amber-400" />
                <span>{{ i18n.pick('نظرة عامة للشركاء', 'Partners Overview') }}</span>
              </a>

              @if (showJoinLinks()) {
                <a
                  routerLink="/join/store"
                  (click)="mobileMenuOpen.set(false)"
                  class="flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-slate-100 hover:bg-white/10 min-h-[48px]"
                >
                  <svg lucideStore [size]="19" class="text-orange-400" />
                  <span>{{ i18n.pick('سجّل محلك أو مطعمك', 'Register Your Store') }}</span>
                </a>
                <a
                  routerLink="/join/courier"
                  (click)="mobileMenuOpen.set(false)"
                  class="flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-slate-100 hover:bg-white/10 min-h-[48px]"
                >
                  <svg lucideBike [size]="19" class="text-emerald-400" />
                  <span>{{ i18n.pick('انضم ككابتن توصيل', 'Join as Delivery Courier') }}</span>
                </a>
              }

              <a
                routerLink="/help"
                (click)="mobileMenuOpen.set(false)"
                class="flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-slate-200 hover:bg-white/10 min-h-[48px]"
              >
                <svg lucideHelpCircle [size]="19" class="text-slate-400" />
                <span>{{ i18n.pick('دعم الشركاء والمناديب', 'Partner Support') }}</span>
              </a>

              <div class="my-3 border-t border-white/10"></div>

              @if (auth.isAuthenticated()) {
                @if (auth.resolveHomeRoute() !== '/') {
                  <a
                    [routerLink]="auth.resolveHomeRoute()"
                    (click)="mobileMenuOpen.set(false)"
                    class="nawly-btn-primary w-full"
                  >
                    <svg lucideLayoutDashboard [size]="18" />
                    <span>{{ i18n.dict().navMyPortal }}</span>
                  </a>
                }
                <button
                  type="button"
                  (click)="mobileMenuOpen.set(false); auth.logout('/partners').subscribe()"
                  class="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-rose-300 hover:bg-rose-950/50 min-h-[48px] cursor-pointer"
                >
                  <svg lucideLogOut [size]="18" />
                  <span>{{ i18n.dict().navSignOut }}</span>
                </button>
              } @else {
                <a
                  routerLink="/staff/signin"
                  (click)="mobileMenuOpen.set(false)"
                  class="nawly-btn-primary w-full"
                >
                  <svg lucideLogIn [size]="18" />
                  <span>{{ i18n.pick('دخول لوحة الشركاء والكباتن', 'Partner & Courier Sign in') }}</span>
                </a>
              }

              <div class="mt-auto pt-4">
                <div class="rounded-2xl bg-white/8 border border-white/15 p-4 space-y-2.5">
                  <p class="text-xs text-slate-300 font-semibold">
                    {{ i18n.pick('هل تبحث عن طلب طعام أو مقاضي لمنزلك؟', 'Want to order food or groceries?') }}
                  </p>
                  <a
                    routerLink="/"
                    (click)="mobileMenuOpen.set(false)"
                    class="w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl bg-white text-[#0F1D33] text-xs font-label font-extrabold"
                  >
                    <svg lucideShoppingBag [size]="15" class="text-light-primary" />
                    <span>{{ i18n.pick('الانتقال إلى قسم العملاء', 'Go to Customer Section') }}</span>
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      }

      <main id="main-content" class="flex-1 flex flex-col">
        <ng-content />
      </main>

      <!-- Dedicated Partner Footer -->
      <footer class="bg-[#08101E] text-slate-300 border-t border-white/10 py-10 px-4 sm:px-6 mt-auto">
        <div class="max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-12 gap-8 pb-8 border-b border-white/10">
          <div class="md:col-span-5 space-y-3">
            <div class="flex items-center gap-3">
              <span class="bg-white rounded-xl px-2.5 py-1 inline-flex items-center">
                <img
                  src="icons/nawa-logo.png"
                  [alt]="i18n.isRtl() ? 'نوى للشركاء' : 'NAWA Partners'"
                  class="h-8 w-auto object-contain select-none"
                />
              </span>
              <div>
                <p class="font-headline font-bold text-white text-sm">
                  {{ i18n.pick('منظومة شركاء نوى والتوصيل', 'NAWA Partner & Delivery Network') }}
                </p>
                <p class="text-xs text-amber-300">
                  {{ i18n.pick('قرية نوى، مركز شبين القناطر، القليوبية', 'Nawa Village, Shibin El Qanater, Qalyubia') }}
                </p>
              </div>
            </div>
            <p class="text-xs text-slate-400 leading-relaxed max-w-md">
              {{
                i18n.pick(
                  'بوابة مخصصة لأصحاب المطاعم والمحلات التجارية وكباتن التوصيل في نوى لإدارة الطلبات والتسويات النقدية بعيداً عن واجهة تسوق العملاء.',
                  'Dedicated portal for Nawa restaurant/store owners and delivery couriers to manage live orders and cash settlements separately from customer shopping.'
                )
              }}
            </p>
          </div>

          <div class="md:col-span-4 grid grid-cols-2 gap-4 text-xs">
            <div class="space-y-2.5">
              <h3 class="font-headline font-bold text-white">
                {{ i18n.pick('أصحاب المحلات', 'Store Owners') }}
              </h3>
              <ul class="space-y-2 text-slate-400">
                <li>
                  <a routerLink="/join/store" class="hover:text-orange-300 transition-colors">
                    {{ i18n.pick('تسجيل متجر جديد', 'Register a Store') }}
                  </a>
                </li>
                <li>
                  <a routerLink="/staff/signin" class="hover:text-orange-300 transition-colors">
                    {{ i18n.pick('دخول لوحة التاجر', 'Merchant Sign in') }}
                  </a>
                </li>
              </ul>
            </div>

            <div class="space-y-2.5">
              <h3 class="font-headline font-bold text-white">
                {{ i18n.pick('خدمات التوصيل', 'Delivery Services') }}
              </h3>
              <ul class="space-y-2 text-slate-400">
                <li>
                  <a routerLink="/join/courier" class="hover:text-orange-300 transition-colors">
                    {{ i18n.pick('التقديم ككابتن توصيل', 'Apply as Courier') }}
                  </a>
                </li>
                <li>
                  <a routerLink="/staff/signin" class="hover:text-orange-300 transition-colors">
                    {{ i18n.pick('دخول بوابة الكباتن', 'Courier Sign in') }}
                  </a>
                </li>
              </ul>
            </div>
          </div>

          <div class="md:col-span-3 space-y-2.5 text-xs">
            <h3 class="font-headline font-bold text-white">
              {{ i18n.pick('روابط سريعة', 'Quick Links') }}
            </h3>
            <ul class="space-y-2 text-slate-400">
              <li>
                <a routerLink="/" class="text-amber-300 hover:text-amber-200 font-bold transition-colors">
                  {{ i18n.pick('الانتقال لسوق العملاء (للطلبات)', 'Switch to Customer Marketplace') }}
                </a>
              </li>
              <li>
                <a routerLink="/help" class="hover:text-orange-300 transition-colors">
                  {{ i18n.pick('مركز المساعدة والدعم', 'Help & Support Center') }}
                </a>
              </li>
              <li>
                <a routerLink="/terms" class="hover:text-orange-300 transition-colors">
                  {{ i18n.pick('الشروط والخصوصية', 'Terms & Privacy') }}
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div class="max-w-7xl mx-auto pt-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            {{ i18n.pick('نوى للشركاء © 2026 • جميع الحقوق محفوظة', 'NAWA Partners © 2026 • All rights reserved') }}
          </span>
          <span>
            {{ i18n.pick('الدفع والتحصيل نقداً عند الاستلام (COD)', '100% Cash-on-Delivery Settlement') }}
          </span>
        </div>
      </footer>
    </div>
  `,
})
export class NawlyPartnerShellComponent {
  protected readonly i18n = inject(I18nService);
  protected readonly auth = inject(AuthService);

  readonly brandBadge = input<string>('');
  readonly hideSignInCta = input<boolean>(false);

  protected readonly mobileMenuOpen = signal(false);

  protected readonly showJoinLinks = computed(
    () => !(this.auth.isStoreUser() || this.auth.isCourier() || this.auth.isAdmin()),
  );

  protected readonly userInitial = computed(() => {
    const name = (this.auth.session()?.fullName ?? '').trim();
    return name ? name[0].toUpperCase() : 'ش';
  });
}
