import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { CourierProfileDto } from '../../../../core/models/api.models';
import { AuthService } from '../../../../core/services/auth.service';

@Component({
  selector: 'nawly-courier-shell',
  standalone: true,
  imports: [RouterLink, RouterLinkActive],
  template: `
    <div class="min-h-screen flex flex-col bg-[#F5F7FA] text-[#0F1D33] font-body">
      <a href="#courier-main" class="skip-link">
        {{ i18n.dict().skipToContent }}
      </a>

      <!-- Courier Partner Top Header -->
      <header class="bg-[#0C1729] text-white border-b border-white/10 sticky top-0 z-40 shadow-md">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 h-[76px] flex items-center justify-between gap-3">
          <div class="flex items-center gap-2.5 sm:gap-3 shrink-0 min-w-0">
            <button
              type="button"
              class="lg:hidden w-10 h-10 rounded-xl border border-white/15 bg-white/8 hover:bg-white/15 text-white flex items-center justify-center shrink-0 cursor-pointer"
              [attr.aria-expanded]="mobileMenuOpen()"
              [attr.aria-label]="i18n.pick('فتح القائمة', 'Open courier menu')"
              (click)="mobileMenuOpen.set(true)"
            >
              <span class="material-symbols-outlined text-xl" aria-hidden="true">menu</span>
            </button>

            <a routerLink="/courier" class="flex items-center gap-2.5 min-h-[44px] rounded-xl shrink-0">
              <span class="bg-white rounded-xl px-2.5 py-1 flex items-center shadow-2xs">
                <img
                  src="icons/nawa-logo.png"
                  [alt]="i18n.pick('نوى NAWA', 'NAWA')"
                  class="h-8 sm:h-9 w-auto object-contain shrink-0 select-none"
                />
              </span>
            </a>

            <span class="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 border border-white/10 text-amber-300 text-xs font-label font-bold whitespace-nowrap shrink-0">
              <span class="material-symbols-outlined text-base" aria-hidden="true">two_wheeler</span>
              <span>{{ i18n.pick('بوابة كابتن التوصيل', 'Courier Console') }}</span>
            </span>

            @if (profile(); as cp) {
              <div class="hidden xl:flex items-center gap-2 ps-1 min-w-0">
                <span
                  class="w-2.5 h-2.5 rounded-full shrink-0"
                  [class.bg-emerald-400]="cp.isOnline"
                  [class.bg-slate-400]="!cp.isOnline"
                  aria-hidden="true"
                ></span>
                <span class="text-xs font-headline font-bold text-white truncate max-w-[180px]">
                  {{ cp.isOnline ? i18n.pick('متصل ومستعد للطلبات', 'Online') : i18n.pick('غير متصل', 'Offline') }}
                </span>
              </div>
            }
          </div>

          <nav
            class="hidden lg:flex items-center gap-1 bg-white/6 p-1 rounded-2xl border border-white/10 shrink-0"
            aria-label="Courier navigation"
          >
            <a
              routerLink="/courier"
              routerLinkActive="bg-light-primary text-white shadow-sm"
              [routerLinkActiveOptions]="{ exact: true }"
              class="inline-flex items-center gap-1.5 text-[13px] font-label font-bold text-slate-200 hover:text-white min-h-[38px] px-3.5 rounded-xl whitespace-nowrap transition-all"
            >
              <span class="material-symbols-outlined text-base" aria-hidden="true">delivery_dining</span>
              <span>{{ i18n.pick('لوحة التوصيل', 'Duty Board') }}</span>
            </a>

            <a
              routerLink="/courier/earnings"
              routerLinkActive="bg-light-primary text-white shadow-sm"
              class="inline-flex items-center gap-1.5 text-[13px] font-label font-bold text-slate-200 hover:text-white min-h-[38px] px-3.5 rounded-xl whitespace-nowrap transition-all"
            >
              <span class="material-symbols-outlined text-base" aria-hidden="true">payments</span>
              <span>{{ i18n.pick('الأرباح والتسويات', 'Earnings') }}</span>
            </a>

            <a
              routerLink="/courier/profile"
              routerLinkActive="bg-light-primary text-white shadow-sm"
              class="inline-flex items-center gap-1.5 text-[13px] font-label font-bold text-slate-200 hover:text-white min-h-[38px] px-3.5 rounded-xl whitespace-nowrap transition-all"
            >
              <span class="material-symbols-outlined text-base" aria-hidden="true">badge</span>
              <span>{{ i18n.pick('ملف المندوب', 'Profile') }}</span>
            </a>
          </nav>

          <div class="flex items-center gap-2 shrink-0">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 h-10 px-3 rounded-xl border border-white/15 bg-white/8 hover:bg-white/15 text-xs font-label font-bold text-slate-100 transition-colors cursor-pointer whitespace-nowrap"
              (click)="i18n.toggleLocale()"
            >
              <span class="material-symbols-outlined text-base text-slate-300" aria-hidden="true">language</span>
              <span>{{ i18n.isRtl() ? 'EN' : 'عربي' }}</span>
            </button>

            <a
              routerLink="/account/profile"
              class="hidden sm:inline-flex items-center gap-2 h-10 px-3 rounded-xl border border-white/15 bg-white/8 hover:bg-white/15 text-white text-xs font-label font-bold transition-colors"
            >
              <span class="w-6 h-6 rounded-lg bg-light-primary text-white flex items-center justify-center text-xs font-bold shrink-0">
                {{ courierInitial() }}
              </span>
              <span class="max-w-[115px] truncate">{{ auth.session()?.fullName || i18n.pick('الكابتن', 'Courier') }}</span>
            </a>

            <button
              type="button"
              (click)="signOut()"
              class="hidden sm:inline-flex items-center justify-center w-10 h-10 rounded-xl border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 transition-colors cursor-pointer"
              [attr.aria-label]="i18n.pick('خروج', 'Sign out')"
            >
              <span class="material-symbols-outlined text-lg" aria-hidden="true">logout</span>
            </button>
          </div>
        </div>
      </header>

      <!-- Mobile Navigation Drawer -->
      @if (mobileMenuOpen()) {
        <div
          class="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs lg:hidden flex"
          role="dialog"
          aria-modal="true"
          (click)="mobileMenuOpen.set(false)"
        >
          <div
            class="bg-[#0C1729] text-white w-80 max-w-[85vw] h-full shadow-2xl flex flex-col overflow-y-auto"
            (click)="$event.stopPropagation()"
          >
            <div class="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <span class="font-headline font-bold text-amber-300 text-sm">
                {{ i18n.pick('بوابة كابتن التوصيل', 'Courier Portal') }}
              </span>
              <button
                type="button"
                class="w-10 h-10 rounded-xl border border-white/15 text-slate-300 flex items-center justify-center cursor-pointer"
                (click)="mobileMenuOpen.set(false)"
              >
                <span class="material-symbols-outlined text-xl" aria-hidden="true">close</span>
              </button>
            </div>
            <div class="p-4 space-y-1.5 flex-1">
              <a routerLink="/courier" (click)="mobileMenuOpen.set(false)" class="flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-white hover:bg-white/10">
                <span class="material-symbols-outlined text-orange-400" aria-hidden="true">delivery_dining</span>
                <span>{{ i18n.pick('لوحة التوصيل', 'Duty Board') }}</span>
              </a>
              <a routerLink="/courier/earnings" (click)="mobileMenuOpen.set(false)" class="flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-white hover:bg-white/10">
                <span class="material-symbols-outlined text-orange-400" aria-hidden="true">payments</span>
                <span>{{ i18n.pick('الأرباح والتسويات', 'Earnings') }}</span>
              </a>
              <a routerLink="/courier/profile" (click)="mobileMenuOpen.set(false)" class="flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-white hover:bg-white/10">
                <span class="material-symbols-outlined text-orange-400" aria-hidden="true">badge</span>
                <span>{{ i18n.pick('ملف المندوب والمركبة', 'Courier Profile') }}</span>
              </a>
              <a routerLink="/account/profile" (click)="mobileMenuOpen.set(false)" class="flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-white hover:bg-white/10">
                <span class="material-symbols-outlined text-orange-400" aria-hidden="true">person</span>
                <span>{{ i18n.pick('حسابي الشخصي', 'My Account') }}</span>
              </a>
              <div class="my-3 border-t border-white/10"></div>
              <button
                type="button"
                (click)="mobileMenuOpen.set(false); signOut()"
                class="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-rose-300 hover:bg-rose-950/50 cursor-pointer"
              >
                <span class="material-symbols-outlined text-lg" aria-hidden="true">logout</span>
                <span>{{ i18n.dict().navSignOut }}</span>
              </button>
            </div>
          </div>
        </div>
      }

      <main id="courier-main" class="flex-1 flex flex-col">
        <ng-content />
      </main>

      <footer class="bg-white border-t border-slate-200 py-5 px-6 mt-auto">
        <div class="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <span>{{ i18n.pick('بوابة كباتن التوصيل في قرية نوى © 2026', 'NAWA Village Couriers © 2026') }}</span>
          <div class="flex items-center gap-4 font-label font-semibold">
            <a routerLink="/help" class="hover:text-light-primary transition-colors">{{ i18n.dict().navHelp }}</a>
            <a routerLink="/" class="hover:text-light-primary transition-colors">{{ i18n.pick('السوق الرئيسي', 'Marketplace') }}</a>
          </div>
        </div>
      </footer>
    </div>
  `,
})
export class NawlyCourierShellComponent {
  protected readonly i18n = inject(I18nService);
  protected readonly auth = inject(AuthService);

  readonly profile = input<CourierProfileDto | null>(null);
  protected readonly mobileMenuOpen = signal(false);

  protected readonly courierInitial = computed(() => {
    const name = (this.auth.session()?.fullName ?? '').trim();
    return name ? name[0].toUpperCase() : 'ك';
  });

  protected signOut(): void {
    this.auth.logout('/staff/signin').subscribe();
  }
}
