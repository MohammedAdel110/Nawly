import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import {
  LucideClipboardList,
  LucideExternalLink,
  LucideGlobe,
  LucideLayoutDashboard,
  LucideLogOut,
  LucideMenu,
  LucideSlidersHorizontal,
  LucideStore,
  LucideUtensilsCrossed,
  LucideX,
} from '@lucide/angular';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { StoreDetailsDto } from '../../../../core/models/api.models';
import { AuthService } from '../../../../core/services/auth.service';

@Component({
  selector: 'nawly-store-shell',
  standalone: true,
  imports: [
    RouterLink,
    RouterLinkActive,
    LucideLayoutDashboard,
    LucideClipboardList,
    LucideUtensilsCrossed,
    LucideSlidersHorizontal,
    LucideExternalLink,
    LucideGlobe,
    LucideLogOut,
    LucideMenu,
    LucideX,
    LucideStore,
  ],
  template: `
    <div class="min-h-screen flex flex-col bg-[#F5F7FA] text-[#0F1D33] font-body">
      <a href="#store-main" class="skip-link">
        {{ i18n.dict().skipToContent }}
      </a>

      <!-- Merchant Command Center Top Header -->
      <header class="bg-[#0C1729] text-white border-b border-white/10 sticky top-0 z-40 shadow-md">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 h-[76px] flex items-center justify-between gap-3">
          <!-- Brand & Active Store Badge -->
          <div class="flex items-center gap-2.5 sm:gap-3 shrink-0 min-w-0">
            <button
              type="button"
              class="lg:hidden w-10 h-10 rounded-xl border border-white/15 bg-white/8 hover:bg-white/15 text-white flex items-center justify-center shrink-0 cursor-pointer"
              [attr.aria-expanded]="mobileMenuOpen()"
              [attr.aria-label]="i18n.pick('فتح قائمة المتجر', 'Open store navigation menu')"
              (click)="mobileMenuOpen.set(true)"
            >
              <svg lucideMenu [size]="20" />
            </button>

            <a
              routerLink="/store"
              class="flex items-center gap-2.5 min-h-[44px] rounded-xl focus-visible:outline-orange-400 shrink-0"
            >
              <span class="bg-white rounded-xl px-2.5 py-1 flex items-center shadow-2xs">
                <img
                  src="icons/nawa-logo.png"
                  [alt]="i18n.pick('نوى NAWA', 'NAWA')"
                  class="h-8 sm:h-9 w-auto object-contain shrink-0 select-none"
                />
              </span>
            </a>

            <span class="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 border border-white/10 text-amber-300 text-xs font-label font-bold whitespace-nowrap shrink-0">
              <svg lucideStore [size]="14" />
              <span>{{ i18n.pick('غرفة عمليات المتجر', 'Merchant Console') }}</span>
            </span>

            @if (store(); as st) {
              <div class="hidden xl:flex items-center gap-2 ps-1 min-w-0">
                <span
                  class="w-2.5 h-2.5 rounded-full shrink-0"
                  [class.bg-emerald-400]="isStoreHealthy(st)"
                  [class.bg-amber-400]="!isStoreHealthy(st)"
                  aria-hidden="true"
                ></span>
                <span class="text-xs font-headline font-bold text-white truncate max-w-[200px]">
                  {{ i18n.pick(st.nameAr, st.name) }}
                </span>
              </div>
            }
          </div>

          <!-- Desktop Segmented Store Navigation -->
          <nav
            class="hidden lg:flex items-center gap-1 bg-white/6 p-1 rounded-2xl border border-white/10 shrink-0"
            aria-label="Store portal navigation"
          >
            <a
              routerLink="/store"
              routerLinkActive="bg-light-primary text-white shadow-sm"
              [routerLinkActiveOptions]="{ exact: true }"
              class="inline-flex items-center gap-1.5 text-[13px] font-label font-bold text-slate-200 hover:text-white min-h-[38px] px-3.5 rounded-xl whitespace-nowrap transition-all"
            >
              <svg lucideLayoutDashboard [size]="15" />
              <span>{{ i18n.pick('لوحة المتجر', 'Dashboard') }}</span>
            </a>

            <a
              routerLink="/store/orders"
              routerLinkActive="bg-light-primary text-white shadow-sm"
              class="inline-flex items-center gap-1.5 text-[13px] font-label font-bold text-slate-200 hover:text-white min-h-[38px] px-3.5 rounded-xl whitespace-nowrap transition-all"
            >
              <svg lucideClipboardList [size]="15" />
              <span>{{ i18n.pick('الطلبات', 'Orders') }}</span>
            </a>

            <a
              routerLink="/store/menu"
              routerLinkActive="bg-light-primary text-white shadow-sm"
              class="inline-flex items-center gap-1.5 text-[13px] font-label font-bold text-slate-200 hover:text-white min-h-[38px] px-3.5 rounded-xl whitespace-nowrap transition-all"
            >
              <svg lucideUtensilsCrossed [size]="15" />
              <span>{{ i18n.pick('المنيو', 'Menu') }}</span>
            </a>

            <a
              routerLink="/store/settings"
              routerLinkActive="bg-light-primary text-white shadow-sm"
              class="inline-flex items-center gap-1.5 text-[13px] font-label font-bold text-slate-200 hover:text-white min-h-[38px] px-3.5 rounded-xl whitespace-nowrap transition-all"
            >
              <svg lucideSlidersHorizontal [size]="15" />
              <span>{{ i18n.pick('الإعدادات', 'Settings') }}</span>
            </a>
          </nav>

          <!-- Controls -->
          <div class="flex items-center gap-2 shrink-0">
            @if (store(); as st) {
              <a
                [routerLink]="['/stores', st.slug]"
                class="hidden md:inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl border border-white/15 bg-white/8 hover:bg-white/15 text-amber-300 text-xs font-label font-bold whitespace-nowrap transition-colors"
              >
                <svg lucideExternalLink [size]="14" />
                <span>{{ i18n.pick('معاينة المتجر', 'View Store') }}</span>
              </a>
            }

            <button
              type="button"
              class="inline-flex items-center gap-1.5 h-10 px-3 rounded-xl border border-white/15 bg-white/8 hover:bg-white/15 text-xs font-label font-bold text-slate-100 transition-colors cursor-pointer whitespace-nowrap"
              [attr.aria-label]="i18n.isRtl() ? 'Switch to English' : 'التبديل إلى العربية'"
              (click)="i18n.toggleLocale()"
            >
              <svg lucideGlobe [size]="14" class="text-slate-300" />
              <span>{{ i18n.isRtl() ? 'EN' : 'عربي' }}</span>
            </button>

            <a
              routerLink="/account/profile"
              class="hidden sm:inline-flex items-center gap-2 h-10 px-3 rounded-xl border border-white/15 bg-white/8 hover:bg-white/15 text-white text-xs font-label font-bold transition-colors"
            >
              <span
                class="w-6 h-6 rounded-lg bg-light-primary text-white flex items-center justify-center text-xs font-bold shrink-0"
                aria-hidden="true"
              >
                {{ ownerInitial() }}
              </span>
              <span class="max-w-[115px] truncate">{{ auth.session()?.fullName || i18n.pick('المالك', 'Owner') }}</span>
            </a>

            <button
              type="button"
              (click)="signOut()"
              class="hidden sm:inline-flex items-center justify-center w-10 h-10 rounded-xl border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 transition-colors cursor-pointer"
              [attr.aria-label]="i18n.pick('خروج', 'Sign out')"
            >
              <svg lucideLogOut [size]="16" />
            </button>
          </div>
        </div>
      </header>

      <!-- Mobile Slide-Over Store Navigation -->
      @if (mobileMenuOpen()) {
        <div
          class="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs lg:hidden flex"
          role="dialog"
          aria-modal="true"
          [attr.aria-label]="i18n.pick('قائمة لوحة المتجر', 'Store portal navigation')"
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
                    [alt]="i18n.pick('نوى NAWA', 'NAWA')"
                    class="h-7 w-auto object-contain"
                  />
                </span>
                <span class="px-2.5 py-1 rounded-lg bg-white/10 text-amber-300 text-xs font-label font-bold">
                  {{ i18n.pick('لوحة المتجر', 'Store Portal') }}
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

            <div class="p-4 space-y-1.5 flex-1">
              <a
                routerLink="/store"
                (click)="mobileMenuOpen.set(false)"
                class="flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-white hover:bg-white/10 min-h-[48px]"
              >
                <svg lucideLayoutDashboard [size]="19" class="text-orange-400" />
                <span>{{ i18n.pick('لوحة متابعة المتجر', 'Dashboard') }}</span>
              </a>
              <a
                routerLink="/store/orders"
                (click)="mobileMenuOpen.set(false)"
                class="flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-white hover:bg-white/10 min-h-[48px]"
              >
                <svg lucideClipboardList [size]="19" class="text-orange-400" />
                <span>{{ i18n.pick('إدارة الطلبات الحية', 'Live Orders') }}</span>
              </a>
              <a
                routerLink="/store/menu"
                (click)="mobileMenuOpen.set(false)"
                class="flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-white hover:bg-white/10 min-h-[48px]"
              >
                <svg lucideUtensilsCrossed [size]="19" class="text-orange-400" />
                <span>{{ i18n.pick('أصناف وأقسام المنيو', 'Menu & Availability') }}</span>
              </a>
              <a
                routerLink="/store/settings"
                (click)="mobileMenuOpen.set(false)"
                class="flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-white hover:bg-white/10 min-h-[48px]"
              >
                <svg lucideSlidersHorizontal [size]="19" class="text-orange-400" />
                <span>{{ i18n.pick('إعدادات وساعات العمل', 'Store Settings') }}</span>
              </a>

              @if (store(); as st) {
                <div class="my-3 border-t border-white/10"></div>
                <a
                  [routerLink]="['/stores', st.slug]"
                  (click)="mobileMenuOpen.set(false)"
                  class="flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-amber-300 hover:bg-white/10 min-h-[48px]"
                >
                  <svg lucideExternalLink [size]="18" />
                  <span>{{ i18n.pick('معاينة صفحة متجري للعملاء', 'View Public Storefront') }}</span>
                </a>
              }

              <div class="my-3 border-t border-white/10"></div>

              <button
                type="button"
                (click)="mobileMenuOpen.set(false); signOut()"
                class="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-rose-300 hover:bg-rose-950/50 min-h-[48px] cursor-pointer"
              >
                <svg lucideLogOut [size]="18" />
                <span>{{ i18n.dict().navSignOut }}</span>
              </button>
            </div>
          </div>
        </div>
      }

      <main id="store-main" class="flex-1 flex flex-col">
        <ng-content />
      </main>

      <footer class="bg-white border-t border-slate-200 py-5 px-6 mt-auto">
        <div class="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <span>
            {{ i18n.pick('بوابة تجار نوى (NAWA Merchant Portal) © 2026', 'NAWA Merchant Portal © 2026') }}
          </span>
          <div class="flex items-center gap-4 font-label font-semibold">
            <a routerLink="/help" class="hover:text-light-primary transition-colors">
              {{ i18n.pick('دعم التجار', 'Merchant Support') }}
            </a>
            <a routerLink="/" class="hover:text-light-primary transition-colors">
              {{ i18n.pick('واجهة سوق العملاء', 'Customer Marketplace') }}
            </a>
          </div>
        </div>
      </footer>
    </div>
  `,
})
export class NawlyStoreShellComponent {
  protected readonly i18n = inject(I18nService);
  protected readonly auth = inject(AuthService);

  readonly store = input<StoreDetailsDto | null>(null);

  protected readonly mobileMenuOpen = signal(false);

  protected readonly ownerInitial = computed(() => {
    const name = (this.auth.session()?.fullName ?? '').trim();
    return name ? name[0].toUpperCase() : 'م';
  });

  protected isStoreHealthy(st: StoreDetailsDto): boolean {
    if (!st.isAcceptingOrders || !st.isOpenNow) return false;
    if (st.pausedUntil) {
      const until = new Date(st.pausedUntil).getTime();
      if (!Number.isNaN(until) && until > Date.now()) return false;
    }
    return true;
  }

  protected signOut(): void {
    this.auth.logout('/staff/signin').subscribe();
  }
}
