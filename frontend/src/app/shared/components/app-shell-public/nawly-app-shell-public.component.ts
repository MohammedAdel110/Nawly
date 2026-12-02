import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import {
  LucideChevronDown,
  LucideGlobe,
  LucideHandshake,
  LucideHelpCircle,
  LucideHome,
  LucideLayoutDashboard,
  LucideLogOut,
  LucideMapPin,
  LucideMenu,
  LucideSearch,
  LucideShieldCheck,
  LucideShoppingBag,
  LucideStore,
  LucideUser,
  LucideX,
} from '@lucide/angular';
import { I18nService } from '../../../core/i18n/i18n.service';
import { AreaSelectionService } from '../../../core/services/area-selection.service';
import { AuthService } from '../../../core/services/auth.service';
import { CartService } from '../../../core/services/cart.service';
import { CustomerApiService } from '../../../core/services/customer-api.service';

@Component({
  selector: 'nawly-app-shell-public',
  standalone: true,
  imports: [
    RouterLink,
    RouterLinkActive,
    LucideMapPin,
    LucideChevronDown,
    LucideShoppingBag,
    LucideSearch,
    LucideHome,
    LucideStore,
    LucideHelpCircle,
    LucideUser,
    LucideGlobe,
    LucideMenu,
    LucideX,
    LucideHandshake,
    LucideShieldCheck,
    LucideLogOut,
    LucideLayoutDashboard,
  ],
  template: `
    <div class="min-h-screen flex flex-col bg-light-surface text-light-on-surface font-body">
      <a href="#main-content" class="skip-link">
        {{ i18n.dict().skipToContent }}
      </a>

      <!-- Top Audience Switcher Ribbon: Cleanly separates Shoppers from Store Owners & Couriers -->
      <div class="bg-[#0B1526] text-slate-200 border-b border-white/10 text-xs">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 min-h-[38px] py-1.5 flex items-center justify-between gap-3">
          <div class="inline-flex items-center gap-2 font-label font-semibold text-orange-200 min-w-0">
            <span class="relative flex h-2 w-2 shrink-0" aria-hidden="true">
              <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span class="relative inline-flex rounded-full h-2 w-2 bg-emerald-400"></span>
            </span>
            <span class="truncate">
              {{
                i18n.pick(
                  'سوق العملاء — توصيل فوري من محلات ومطاعم قرية نوى (كاش عند الاستلام)',
                  'Customer Marketplace — Fast Nawa Delivery (Cash on Delivery)'
                )
              }}
            </span>
          </div>

          <div class="flex items-center gap-2.5 sm:gap-3 shrink-0">
            @if (auth.isStoreUser() || auth.isCourier() || auth.isAdmin()) {
              <a
                [routerLink]="auth.resolveHomeRoute()"
                class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 font-label font-bold text-amber-300 hover:text-white transition-colors whitespace-nowrap"
              >
                <svg lucideLayoutDashboard [size]="13" [strokeWidth]="2.2" />
                <span>{{ i18n.dict().navMyPortal }}</span>
              </a>
            } @else {
              <span class="hidden lg:inline text-slate-400">
                {{ i18n.pick('أصحاب المحلات وكباتن التوصيل:', 'For Stores & Couriers:') }}
              </span>
              <a
                routerLink="/partners"
                class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/10 hover:bg-light-primary text-white font-label font-bold transition-colors whitespace-nowrap"
              >
                <svg lucideHandshake [size]="13" [strokeWidth]="2.2" class="text-amber-300" />
                <span>{{ i18n.pick('بوابة الشركاء والتوصيل', 'Partners & Delivery') }}</span>
              </a>
              <a
                routerLink="/staff/signin"
                class="hidden sm:inline-flex items-center gap-1 font-label font-semibold text-slate-300 hover:text-white transition-colors whitespace-nowrap"
              >
                <span>{{ i18n.pick('دخول الشركاء', 'Partner Sign in') }}</span>
              </a>
            }
          </div>
        </div>
      </div>

      <!-- Glassmorphic Sticky Customer Header -->
      <header class="nawly-glass border-b border-[#E8E2DA]/90 sticky top-0 z-40 shadow-[0_4px_24px_-10px_rgba(15,29,51,0.08)]">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 h-[78px] flex items-center justify-between gap-2 sm:gap-4">
          <!-- Brand Mark & Tactile Delivery Area Pill -->
          <div class="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              class="md:hidden w-11 h-11 rounded-2xl border border-[#E5DEC9] bg-white hover:bg-[#FAF6F0] text-[#0F1D33] flex items-center justify-center shrink-0 cursor-pointer shadow-2xs"
              [attr.aria-expanded]="mobileMenuOpen()"
              [attr.aria-label]="i18n.pick('فتح القائمة الرئيسية', 'Open navigation menu')"
              (click)="mobileMenuOpen.set(true)"
            >
              <svg lucideMenu [size]="21" [strokeWidth]="2.2" />
            </button>

            <a
              routerLink="/"
              class="flex items-center min-h-[48px] rounded-2xl focus-visible:outline-light-primary shrink-0 transition-transform hover:scale-[1.02]"
            >
              <img
                src="icons/nawa-logo.png"
                [alt]="i18n.isRtl() ? 'نوى NAWA — كل طلباتك لحد عندك' : 'NAWA (نوى) — All your orders to your door'"
                class="h-11 sm:h-12 w-auto object-contain shrink-0 select-none drop-shadow-[0_2px_6px_rgba(15,29,51,0.08)]"
              />
            </a>

            <span class="hidden sm:block h-7 w-px bg-[#E6E0D6] shrink-0" aria-hidden="true"></span>

            @if (brandBadge()) {
              <span
                class="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-2xl bg-light-primary-container border border-orange-200/80 text-light-on-primary-container text-xs font-label font-bold whitespace-nowrap shrink-0"
              >
                <span class="material-symbols-outlined text-base text-light-primary shrink-0" aria-hidden="true">
                  {{ brandIcon() }}
                </span>
                <span>{{ brandBadge() }}</span>
              </span>
            } @else {
              <button
                type="button"
                class="hidden sm:inline-flex items-center gap-2 min-h-[44px] px-3.5 py-1.5 rounded-2xl bg-[#FFF6F0] hover:bg-[#FFECE0] text-[#0F1D33] border border-[#FFD8C2] text-xs font-label font-bold whitespace-nowrap max-w-[235px] lg:max-w-[275px] cursor-pointer transition-all shadow-2xs"
                [attr.aria-label]="i18n.pick('تغيير منطقة التوصيل', 'Change delivery area')"
                (click)="areaSelection.openModal()"
              >
                <span class="w-6 h-6 rounded-full bg-light-primary text-white flex items-center justify-center shrink-0">
                  <svg lucideMapPin [size]="13" [strokeWidth]="2.5" />
                </span>
                <span class="truncate">{{ selectedAreaLabel() }}</span>
                <svg lucideChevronDown [size]="15" [strokeWidth]="2.3" class="text-light-primary shrink-0" />
              </button>
            }
          </div>

          <!-- Segmented Pill Customer Navigation (md: 768px+) -->
          <nav
            class="hidden md:flex items-center gap-1 bg-[#F2EDE6]/90 p-1.5 rounded-2xl border border-[#E6DFD5]"
            aria-label="Customer navigation"
          >
            <a
              routerLink="/"
              routerLinkActive="bg-white text-[#0F1D33] shadow-xs"
              [routerLinkActiveOptions]="{ exact: true }"
              class="inline-flex items-center gap-1.5 text-[13px] font-label font-bold text-[#525E71] hover:text-[#0F1D33] transition-all min-h-[38px] px-3.5 rounded-xl whitespace-nowrap"
            >
              <span>{{ i18n.pick('الرئيسية', 'Home') }}</span>
            </a>

            <a
              routerLink="/stores"
              routerLinkActive="bg-white text-[#0F1D33] shadow-xs"
              class="inline-flex items-center gap-1.5 text-[13px] font-label font-bold text-[#525E71] hover:text-[#0F1D33] transition-all min-h-[38px] px-3.5 rounded-xl whitespace-nowrap"
            >
              <span>{{ i18n.pick('المحلات', 'Stores') }}</span>
            </a>

            <a
              routerLink="/search"
              routerLinkActive="bg-white text-[#0F1D33] shadow-xs"
              class="inline-flex items-center gap-1.5 text-[13px] font-label font-bold text-[#525E71] hover:text-[#0F1D33] transition-all min-h-[38px] px-3.5 rounded-xl whitespace-nowrap"
            >
              <span>{{ i18n.pick('البحث', 'Search') }}</span>
            </a>

            @if (auth.isAuthenticated()) {
              <a
                routerLink="/orders"
                routerLinkActive="bg-white text-[#0F1D33] shadow-xs"
                class="inline-flex items-center gap-1.5 text-[13px] font-label font-bold text-[#525E71] hover:text-[#0F1D33] transition-all min-h-[38px] px-3.5 rounded-xl whitespace-nowrap"
              >
                <span>{{ i18n.pick('طلباتي', 'Orders') }}</span>
              </a>
            }

            <a
              routerLink="/help"
              routerLinkActive="bg-white text-[#0F1D33] shadow-xs"
              class="inline-flex items-center gap-1.5 text-[13px] font-label font-bold text-[#525E71] hover:text-[#0F1D33] transition-all min-h-[38px] px-3.5 rounded-xl whitespace-nowrap"
            >
              <span>{{ i18n.pick('المساعدة', 'Help') }}</span>
            </a>
          </nav>

          <!-- Customer Utility & Auth Cluster -->
          <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <a
              routerLink="/cart"
              routerLinkActive="ring-2 ring-light-primary/40"
              class="relative inline-flex items-center gap-2 h-11 px-3.5 rounded-2xl border text-xs font-label font-bold transition-all"
              [class.bg-light-primary]="cartService.totalCount() > 0"
              [class.text-white]="cartService.totalCount() > 0"
              [class.border-light-primary]="cartService.totalCount() > 0"
              [class.shadow-md]="cartService.totalCount() > 0"
              [class.bg-white]="cartService.totalCount() === 0"
              [class.text-[#0F1D33]]="cartService.totalCount() === 0"
              [class.border-[#E2DBD1]]="cartService.totalCount() === 0"
              [class.hover:bg-[#F7F3EE]]="cartService.totalCount() === 0"
              [attr.aria-label]="i18n.pick('سلة المشتريات', 'Shopping Cart')"
            >
              <svg
                lucideShoppingBag
                [size]="18"
                [strokeWidth]="2.2"
                [class.text-white]="cartService.totalCount() > 0"
                [class.text-light-primary]="cartService.totalCount() === 0"
              />
              <span class="hidden sm:inline">{{ i18n.pick('السلة', 'Cart') }}</span>
              @if (cartService.totalCount() > 0) {
                <span
                  class="inline-flex items-center justify-center min-w-[22px] h-[22px] px-1.5 rounded-full bg-white text-light-primary text-[11px] font-code font-extrabold ltr-num shadow-2xs"
                >
                  {{ cartService.totalCount() }}
                </span>
              }
            </a>

            <button
              type="button"
              class="inline-flex items-center gap-1.5 h-11 px-3 rounded-2xl border border-[#E2DBD1] bg-white hover:bg-[#F7F3EE] text-xs font-label font-bold text-[#0F1D33] transition-colors cursor-pointer"
              [attr.aria-label]="i18n.isRtl() ? 'Switch to English' : 'التبديل إلى العربية'"
              (click)="i18n.toggleLocale()"
            >
              <svg lucideGlobe [size]="15" [strokeWidth]="2.1" class="text-[#525E71]" />
              <span>{{ i18n.isRtl() ? 'EN' : 'عربي' }}</span>
            </button>

            @if (auth.isAuthenticated()) {
              <a
                routerLink="/notifications"
                routerLinkActive="ring-2 ring-light-primary/40"
                class="relative inline-flex items-center justify-center w-11 h-11 rounded-2xl border border-[#E2DBD1] bg-white hover:bg-[#F7F3EE] text-[#0F1D33] transition-colors"
                [attr.aria-label]="i18n.pick('الإشعارات', 'Notifications')"
              >
                <span class="material-symbols-outlined text-[20px] text-[#0F1D33]" aria-hidden="true">notifications</span>
                @if (customerApi.unreadNotificationsCount() > 0) {
                  <span
                    class="absolute -top-1 -end-1 min-w-[19px] h-[19px] px-1 rounded-full bg-light-primary text-white text-[10px] font-code font-extrabold flex items-center justify-center ltr-num shadow-xs"
                  >
                    {{ customerApi.unreadNotificationsCount() > 99 ? '99+' : customerApi.unreadNotificationsCount() }}
                  </span>
                }
              </a>

              <a
                routerLink="/account/profile"
                class="hidden sm:inline-flex items-center gap-2 h-11 ps-2 pe-3.5 rounded-2xl border border-[#E2DBD1] bg-white hover:bg-[#F7F3EE] text-[#0F1D33] text-xs font-label font-bold transition-colors"
              >
                <span
                  class="w-7 h-7 rounded-xl bg-gradient-to-br from-[#FF5A00] to-[#D94000] text-white flex items-center justify-center text-xs font-extrabold shrink-0 shadow-2xs"
                  aria-hidden="true"
                >
                  {{ userInitial() }}
                </span>
                <span class="max-w-[105px] truncate">{{ auth.session()?.fullName || i18n.pick('حسابي', 'Account') }}</span>
              </a>

              <button
                type="button"
                (click)="auth.logout('/').subscribe()"
                class="hidden lg:inline-flex items-center justify-center w-11 h-11 rounded-2xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 transition-colors cursor-pointer"
                [attr.aria-label]="i18n.pick('تسجيل الخروج', 'Sign out')"
              >
                <svg lucideLogOut [size]="17" [strokeWidth]="2.2" />
              </button>
            } @else if (!hideAuthButton()) {
              <a
                routerLink="/signin"
                class="hidden sm:inline-flex items-center gap-1.5 h-11 px-4 rounded-2xl nawly-btn-primary text-xs whitespace-nowrap"
              >
                <svg lucideUser [size]="15" [strokeWidth]="2.4" />
                <span>{{ i18n.pick('دخول العملاء', 'Sign in') }}</span>
              </a>
            }
          </div>
        </div>

        <!-- Mobile Compact Area Chip Bar -->
        @if (!brandBadge()) {
          <div class="sm:hidden border-t border-[#ECE6DD] bg-[#FFF9F5] px-4 py-2 flex items-center justify-between gap-2">
            <button
              type="button"
              class="inline-flex items-center gap-2 text-xs font-label font-bold text-[#0F1D33] min-w-0 cursor-pointer"
              (click)="areaSelection.openModal()"
            >
              <span class="w-5 h-5 rounded-full bg-light-primary text-white flex items-center justify-center shrink-0">
                <svg lucideMapPin [size]="11" [strokeWidth]="2.5" />
              </span>
              <span class="text-[#525E71] shrink-0">{{ i18n.pick('التوصيل إلى:', 'Deliver to:') }}</span>
              <span class="text-light-primary truncate">{{ selectedAreaLabel() }}</span>
              <svg lucideChevronDown [size]="14" [strokeWidth]="2.4" class="text-light-primary shrink-0" />
            </button>
          </div>
        }
      </header>

      <!-- Mobile Customer Slide-Over Drawer (md:hidden) -->
      @if (mobileMenuOpen()) {
        <div
          class="fixed inset-0 z-50 bg-[#0B1526]/60 backdrop-blur-xs md:hidden flex"
          role="dialog"
          aria-modal="true"
          [attr.aria-label]="i18n.pick('القائمة الجانبية', 'Mobile menu')"
          (click)="mobileMenuOpen.set(false)"
        >
          <div
            class="bg-[#FAF8F5] w-80 max-w-[85vw] h-full shadow-2xl flex flex-col overflow-y-auto"
            (click)="$event.stopPropagation()"
          >
            <div class="px-5 py-4 bg-white border-b border-[#E8E2DA] flex items-center justify-between">
              <img
                src="icons/nawa-logo.png"
                [alt]="i18n.isRtl() ? 'نوى NAWA' : 'NAWA'"
                class="h-10 w-auto object-contain"
              />
              <button
                type="button"
                class="w-10 h-10 rounded-xl border border-[#E2DBD1] bg-[#FAF8F5] text-[#0F1D33] flex items-center justify-center cursor-pointer"
                [attr.aria-label]="i18n.dict().close"
                (click)="mobileMenuOpen.set(false)"
              >
                <svg lucideX [size]="19" [strokeWidth]="2.3" />
              </button>
            </div>

            <div class="p-4 space-y-1.5 flex-1 flex flex-col">
              <p class="px-3 pb-1 text-[11px] font-label font-bold text-[#7C8798] uppercase tracking-wider">
                {{ i18n.pick('تسوق وطلبات العملاء', 'Customer Shopping') }}
              </p>

              <a
                routerLink="/"
                (click)="mobileMenuOpen.set(false)"
                class="flex items-center gap-3 px-3.5 py-3 rounded-2xl text-sm font-label font-bold text-[#0F1D33] hover:bg-white min-h-[48px]"
              >
                <svg lucideHome [size]="19" class="text-light-primary" />
                <span>{{ i18n.pick('الرئيسية', 'Home') }}</span>
              </a>
              <a
                routerLink="/stores"
                (click)="mobileMenuOpen.set(false)"
                class="flex items-center gap-3 px-3.5 py-3 rounded-2xl text-sm font-label font-bold text-[#0F1D33] hover:bg-white min-h-[48px]"
              >
                <svg lucideStore [size]="19" class="text-light-primary" />
                <span>{{ i18n.pick('تصفح المحلات', 'Browse Stores') }}</span>
              </a>
              <a
                routerLink="/search"
                (click)="mobileMenuOpen.set(false)"
                class="flex items-center gap-3 px-3.5 py-3 rounded-2xl text-sm font-label font-bold text-[#0F1D33] hover:bg-white min-h-[48px]"
              >
                <svg lucideSearch [size]="19" class="text-light-primary" />
                <span>{{ i18n.pick('البحث عن أصناف ومحلات', 'Search Stores & Dishes') }}</span>
              </a>
              <a
                routerLink="/cart"
                (click)="mobileMenuOpen.set(false)"
                class="flex items-center justify-between gap-3 px-3.5 py-3 rounded-2xl text-sm font-label font-bold text-[#0F1D33] hover:bg-white min-h-[48px]"
              >
                <span class="flex items-center gap-3">
                  <svg lucideShoppingBag [size]="19" class="text-light-primary" />
                  <span>{{ i18n.pick('سلة المشتريات', 'Shopping Cart') }}</span>
                </span>
                @if (cartService.totalCount() > 0) {
                  <span class="px-2.5 py-0.5 rounded-full bg-light-primary text-white text-xs font-code font-bold ltr-num">
                    {{ cartService.totalCount() }}
                  </span>
                }
              </a>

              <div class="my-3 border-t border-[#E8E2DA]"></div>

              @if (auth.isAuthenticated()) {
                <a
                  routerLink="/account/profile"
                  (click)="mobileMenuOpen.set(false)"
                  class="flex items-center gap-3 px-3.5 py-3 rounded-2xl text-sm font-label font-bold text-[#0F1D33] hover:bg-white min-h-[48px]"
                >
                  <svg lucideUser [size]="19" class="text-light-primary" />
                  <span>{{ i18n.pick('حسابي والبيانات', 'My Account') }}</span>
                </a>
                <a
                  routerLink="/account/security"
                  (click)="mobileMenuOpen.set(false)"
                  class="flex items-center gap-3 px-3.5 py-3 rounded-2xl text-sm font-label font-bold text-[#0F1D33] hover:bg-white min-h-[48px]"
                >
                  <svg lucideShieldCheck [size]="19" class="text-light-primary" />
                  <span>{{ i18n.pick('الأمان والجلسات', 'Security & Sessions') }}</span>
                </a>
                <button
                  type="button"
                  (click)="mobileMenuOpen.set(false); auth.logout('/').subscribe()"
                  class="w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl text-sm font-label font-bold text-rose-700 hover:bg-rose-50 min-h-[48px] cursor-pointer"
                >
                  <svg lucideLogOut [size]="19" />
                  <span>{{ i18n.dict().navSignOut }}</span>
                </button>
              } @else {
                <a
                  routerLink="/signin"
                  (click)="mobileMenuOpen.set(false)"
                  class="nawly-btn-primary w-full justify-start px-4"
                >
                  <svg lucideUser [size]="18" />
                  <span>{{ i18n.pick('دخول / إنشاء حساب عميل', 'Customer Sign in / Register') }}</span>
                </a>
              }

              <a
                routerLink="/help"
                (click)="mobileMenuOpen.set(false)"
                class="flex items-center gap-3 px-3.5 py-3 rounded-2xl text-sm font-label font-bold text-[#525E71] hover:bg-white min-h-[48px]"
              >
                <svg lucideHelpCircle [size]="19" />
                <span>{{ i18n.dict().navHelp }}</span>
              </a>

              <!-- Visually Separated Partner & Delivery Switcher at Bottom -->
              <div class="mt-auto pt-4">
                <div class="rounded-3xl nawly-partner-mesh text-white p-4 space-y-2.5 shadow-lg">
                  <p class="text-xs font-label font-bold text-amber-300">
                    {{ i18n.pick('قسم أصحاب المحلات وخدمات التوصيل', 'Store Owners & Delivery Section') }}
                  </p>
                  <p class="text-[11px] text-slate-300 leading-relaxed">
                    {{ i18n.pick('بوابة مستقلة لتسجيل المتاجر، كباتن التوصيل، وإدارة الطلبات.', 'Separate portal for store registration, couriers, and order management.') }}
                  </p>
                  <a
                    routerLink="/partners"
                    (click)="mobileMenuOpen.set(false)"
                    class="w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-xl bg-white text-[#0F1D33] text-xs font-label font-extrabold"
                  >
                    <svg lucideHandshake [size]="16" class="text-light-primary" />
                    <span>{{ i18n.pick('انتقل لقسم الشركاء والتوصيل', 'Open Partners & Delivery') }}</span>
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

      <!-- Editorial Footer Separating Customers vs. Partners -->
      <footer
        class="bg-[#0B1526] text-slate-300 border-t border-white/10 pt-12 px-4 sm:px-6 mt-auto"
        [class.pb-24]="showBottomNav()"
        [class.md:pb-10]="showBottomNav()"
        [class.pb-10]="!showBottomNav()"
      >
        <div class="max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-12 gap-8 pb-10 border-b border-white/10">
          <!-- Brand Story -->
          <div class="md:col-span-5 space-y-4">
            <div class="flex items-center gap-3.5">
              <span class="bg-white rounded-2xl px-3 py-1.5 inline-flex items-center shadow-md">
                <img
                  src="icons/nawa-logo.png"
                  [alt]="i18n.isRtl() ? 'نوى NAWA' : 'NAWA'"
                  class="h-10 w-auto object-contain shrink-0 select-none"
                />
              </span>
              <div>
                <p class="font-headline font-bold text-white text-base">
                  {{ i18n.pick('نوى (NAWA) — كل طلباتك لحد عندك', 'NAWA — All your orders to your door') }}
                </p>
                <p class="text-xs text-amber-300 font-semibold">
                  {{ i18n.pick('قرية نوى، مركز شبين القناطر، القليوبية', 'Nawa Village, Shibin El Qanater, Qalyubia') }}
                </p>
              </div>
            </div>
            <p class="text-xs text-slate-400 leading-relaxed max-w-md">
              {{
                i18n.pick(
                  'منصة الطلبات المحلية الأولى في نوى: نجمع لك أشهر المطاعم، المخابز، السوبرماركت، والصيدليات بأسعار المحل الرسمية مع توصيل سريع والدفع نقداً عند الاستلام.',
                  'Nawa’s flagship hyperlocal marketplace connecting top restaurants, bakeries, groceries, and pharmacies at authentic counter prices with Cash on Delivery.'
                )
              }}
            </p>
            <div class="flex flex-wrap gap-2 pt-1">
              <span class="px-3 py-1 rounded-full bg-white/8 border border-white/10 text-[11px] font-semibold text-emerald-300">
                {{ i18n.pick('✓ دفع نقدي 100% عند الاستلام', '✓ 100% Cash on Delivery') }}
              </span>
              <span class="px-3 py-1 rounded-full bg-white/8 border border-white/10 text-[11px] font-semibold text-orange-300">
                {{ i18n.pick('✓ أسعار المحل الرسمية', '✓ Official Counter Prices') }}
              </span>
            </div>
          </div>

          <!-- Column 1: Regular Customers -->
          <div class="md:col-span-2 space-y-3 text-xs">
            <h3 class="font-headline font-bold text-white text-sm">
              {{ i18n.pick('قسم العملاء', 'For Customers') }}
            </h3>
            <ul class="space-y-2.5 text-slate-400 font-medium">
              <li>
                <a routerLink="/" class="hover:text-orange-300 transition-colors">
                  {{ i18n.pick('الرئيسية', 'Home') }}
                </a>
              </li>
              <li>
                <a routerLink="/stores" class="hover:text-orange-300 transition-colors">
                  {{ i18n.pick('تصفح المحلات', 'Browse Stores') }}
                </a>
              </li>
              <li>
                <a routerLink="/search" class="hover:text-orange-300 transition-colors">
                  {{ i18n.pick('البحث عن وجبات وأصناف', 'Search Dishes & Items') }}
                </a>
              </li>
              <li>
                <a routerLink="/cart" class="hover:text-orange-300 transition-colors">
                  {{ i18n.pick('سلة المشتريات', 'Shopping Cart') }}
                </a>
              </li>
            </ul>
          </div>

          <!-- Column 2: Store Owners & Delivery Services -->
          <div class="md:col-span-3 space-y-3 text-xs">
            <h3 class="font-headline font-bold text-white text-sm">
              {{ i18n.pick('أصحاب المحلات والتوصيل', 'Stores & Delivery') }}
            </h3>
            <ul class="space-y-2.5 text-slate-400 font-medium">
              <li>
                <a routerLink="/partners" class="text-amber-300 font-bold hover:text-amber-200 transition-colors">
                  {{ i18n.pick('بوابة الشركاء والتوصيل ←', 'Partners & Delivery Hub →') }}
                </a>
              </li>
              <li>
                <a routerLink="/join/store" class="hover:text-orange-300 transition-colors">
                  {{ i18n.pick('سجّل متجرك أو مطعمك', 'Register Your Store') }}
                </a>
              </li>
              <li>
                <a routerLink="/join/courier" class="hover:text-orange-300 transition-colors">
                  {{ i18n.pick('انضم ككابتن توصيل', 'Join as Delivery Courier') }}
                </a>
              </li>
              <li>
                <a routerLink="/staff/signin" class="hover:text-orange-300 transition-colors">
                  {{ i18n.pick('دخول لوحة التجار والكباتن', 'Merchant & Courier Sign in') }}
                </a>
              </li>
            </ul>
          </div>

          <!-- Column 3: Support & Legal -->
          <div class="md:col-span-2 space-y-3 text-xs">
            <h3 class="font-headline font-bold text-white text-sm">
              {{ i18n.pick('الدعم والقانونية', 'Support & Legal') }}
            </h3>
            <ul class="space-y-2.5 text-slate-400 font-medium">
              <li>
                <a routerLink="/help" class="hover:text-orange-300 transition-colors">
                  {{ i18n.pick('مركز المساعدة', 'Help Center') }}
                </a>
              </li>
              <li>
                <a routerLink="/terms" class="hover:text-orange-300 transition-colors">
                  {{ i18n.pick('الشروط والأحكام', 'Terms of Service') }}
                </a>
              </li>
              <li>
                <a routerLink="/privacy" class="hover:text-orange-300 transition-colors">
                  {{ i18n.pick('سياسة الخصوصية', 'Privacy Policy') }}
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div class="max-w-7xl mx-auto pt-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            {{ i18n.pick('نوى (NAWA) © 2026 • جميع الحقوق محفوظة', 'NAWA (نوى) © 2026 • All rights reserved') }}
          </span>
          <span>
            {{ i18n.pick('صُنع بعناية لخدمة أهالي قرية نوى، القليوبية', 'Crafted for Nawa Village, Qalyubia') }}
          </span>
        </div>
      </footer>

      <!-- App-Grade Mobile Bottom Navigation Dock (Customer App Only) -->
      @if (showBottomNav()) {
        <nav
          aria-label="Mobile bottom navigation"
          class="md:hidden fixed bottom-0 inset-x-0 z-40 nawly-glass border-t border-[#E6DFD5] grid grid-cols-5 h-16 px-1 shadow-[0_-8px_24px_rgba(15,29,51,0.08)]"
        >
          <a
            routerLink="/"
            routerLinkActive="text-light-primary"
            [routerLinkActiveOptions]="{ exact: true }"
            class="flex flex-col items-center justify-center gap-1 text-[#525E71] text-[11px] font-label font-bold transition-colors"
          >
            <svg lucideHome [size]="20" [strokeWidth]="2.2" />
            <span>{{ i18n.pick('الرئيسية', 'Home') }}</span>
          </a>

          <a
            routerLink="/stores"
            routerLinkActive="text-light-primary"
            class="flex flex-col items-center justify-center gap-1 text-[#525E71] text-[11px] font-label font-bold transition-colors"
          >
            <svg lucideStore [size]="20" [strokeWidth]="2.2" />
            <span>{{ i18n.pick('المحلات', 'Stores') }}</span>
          </a>

          <a
            routerLink="/search"
            routerLinkActive="text-light-primary"
            class="flex flex-col items-center justify-center gap-1 text-[#525E71] text-[11px] font-label font-bold transition-colors"
          >
            <svg lucideSearch [size]="20" [strokeWidth]="2.2" />
            <span>{{ i18n.pick('بحث', 'Search') }}</span>
          </a>

          <a
            routerLink="/cart"
            routerLinkActive="text-light-primary"
            class="relative flex flex-col items-center justify-center gap-1 text-[#525E71] text-[11px] font-label font-bold transition-colors"
          >
            <span class="relative inline-flex">
              <svg lucideShoppingBag [size]="20" [strokeWidth]="2.2" />
              @if (cartService.totalCount() > 0) {
                <span
                  class="absolute -top-1.5 -end-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-light-primary text-white text-[10px] font-code font-bold flex items-center justify-center ltr-num"
                >
                  {{ cartService.totalCount() }}
                </span>
              }
            </span>
            <span>{{ i18n.pick('السلة', 'Cart') }}</span>
          </a>

          <a
            [routerLink]="auth.isAuthenticated() ? '/account/profile' : '/signin'"
            routerLinkActive="text-light-primary"
            class="flex flex-col items-center justify-center gap-1 text-[#525E71] text-[11px] font-label font-bold transition-colors"
          >
            <svg lucideUser [size]="20" [strokeWidth]="2.2" />
            <span>{{ auth.isAuthenticated() ? i18n.pick('حسابي', 'Account') : i18n.pick('دخول', 'Sign in') }}</span>
          </a>
        </nav>
      }
    </div>
  `,
})
export class NawlyAppShellPublicComponent {
  protected readonly i18n = inject(I18nService);
  protected readonly auth = inject(AuthService);
  protected readonly areaSelection = inject(AreaSelectionService);
  protected readonly cartService = inject(CartService);
  protected readonly customerApi = inject(CustomerApiService);

  readonly hideAuthButton = input<boolean>(false);
  readonly showPartnerPortalCta = input<boolean>(false);
  readonly showBottomNav = input<boolean>(true);
  readonly brandIcon = input<string>('location_on');
  readonly brandBadge = input<string>('');
  readonly portalMode = input<'customer' | 'staff'>('customer');

  protected readonly mobileMenuOpen = signal(false);

  protected readonly selectedAreaLabel = computed(() => {
    const sel = this.areaSelection.selectedArea();
    if (!sel) {
      return this.i18n.pick('كل مناطق قرية نوى', 'All Nawa areas');
    }
    return this.i18n.pick(sel.nameAr, sel.name) || this.i18n.pick('قرية نوى، القليوبية', 'Nawa, Qalyubia');
  });

  protected readonly userInitial = computed(() => {
    const name = (this.auth.session()?.fullName ?? '').trim();
    return name ? name[0].toUpperCase() : 'ن';
  });
}
