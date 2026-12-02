import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { RoleName } from '../../../../core/models/api.models';
import { AuthService } from '../../../../core/services/auth.service';
import { roleLabel } from '../../utils/admin-format.util';

interface AdminNavItem {
  path: string;
  exact?: boolean;
  icon: string;
  labelAr: string;
  labelEn: string;
  roles: readonly RoleName[];
}

interface AdminNavGroup {
  titleAr: string;
  titleEn: string;
  items: readonly AdminNavItem[];
}

const ADMIN_NAV_GROUPS: readonly AdminNavGroup[] = [
  {
    titleAr: 'العمليات المباشرة',
    titleEn: 'Live Operations',
    items: [
      {
        path: '/admin',
        exact: true,
        icon: 'space_dashboard',
        labelAr: 'نظرة عامة',
        labelEn: 'Overview',
        roles: ['AdminSuper', 'AdminOperations', 'AdminFinance', 'AdminSupport'],
      },
      {
        path: '/admin/orders',
        icon: 'receipt_long',
        labelAr: 'الطلبات',
        labelEn: 'Orders',
        roles: ['AdminSuper', 'AdminOperations', 'AdminSupport'],
      },
      {
        path: '/admin/dispatch',
        icon: 'local_shipping',
        labelAr: 'التوزيع الحي',
        labelEn: 'Live Dispatch',
        roles: ['AdminSuper', 'AdminOperations'],
      },
    ],
  },
  {
    titleAr: 'الشركاء والمستخدمون',
    titleEn: 'Directory & Onboarding',
    items: [
      {
        path: '/admin/stores',
        icon: 'storefront',
        labelAr: 'المتاجر',
        labelEn: 'Stores',
        roles: ['AdminSuper', 'AdminOperations'],
      },
      {
        path: '/admin/couriers',
        icon: 'two_wheeler',
        labelAr: 'المناديب',
        labelEn: 'Couriers',
        roles: ['AdminSuper', 'AdminOperations'],
      },
      {
        path: '/admin/users',
        icon: 'group',
        labelAr: 'المستخدمون',
        labelEn: 'Users',
        roles: ['AdminSuper', 'AdminOperations', 'AdminSupport'],
      },
    ],
  },
  {
    titleAr: 'الكتالوج والتسويق',
    titleEn: 'Catalog & Growth',
    items: [
      {
        path: '/admin/categories',
        icon: 'category',
        labelAr: 'التصنيفات',
        labelEn: 'Categories',
        roles: ['AdminSuper', 'AdminOperations'],
      },
      {
        path: '/admin/zones',
        icon: 'map',
        labelAr: 'النطاقات والمناطق',
        labelEn: 'Zones & Areas',
        roles: ['AdminSuper', 'AdminOperations'],
      },
      {
        path: '/admin/coupons',
        icon: 'confirmation_number',
        labelAr: 'الكوبونات',
        labelEn: 'Coupons',
        roles: ['AdminSuper', 'AdminOperations'],
      },
      {
        path: '/admin/banners',
        icon: 'view_carousel',
        labelAr: 'البانرات',
        labelEn: 'Banners',
        roles: ['AdminSuper', 'AdminOperations'],
      },
    ],
  },
  {
    titleAr: 'المالية والتسويات',
    titleEn: 'Finance & Ledger',
    items: [
      {
        path: '/admin/payments',
        icon: 'payments',
        labelAr: 'المدفوعات والاسترداد',
        labelEn: 'Payments',
        roles: ['AdminSuper', 'AdminFinance'],
      },
      {
        path: '/admin/finance/settlements',
        icon: 'account_balance',
        labelAr: 'التسويات',
        labelEn: 'Settlements',
        roles: ['AdminSuper', 'AdminFinance'],
      },
      {
        path: '/admin/finance/courier-cash',
        icon: 'point_of_sale',
        labelAr: 'نقدية المناديب',
        labelEn: 'Courier Cash',
        roles: ['AdminSuper', 'AdminFinance'],
      },
      {
        path: '/admin/finance/ledger',
        icon: 'menu_book',
        labelAr: 'دفتر القيود',
        labelEn: 'Ledger',
        roles: ['AdminSuper', 'AdminFinance'],
      },
    ],
  },
  {
    titleAr: 'الجودة والدعم والنظام',
    titleEn: 'Trust, Support & System',
    items: [
      {
        path: '/admin/reviews',
        icon: 'reviews',
        labelAr: 'التقييمات',
        labelEn: 'Reviews',
        roles: ['AdminSuper', 'AdminOperations', 'AdminSupport'],
      },
      {
        path: '/admin/support',
        icon: 'support_agent',
        labelAr: 'تذاكر الدعم',
        labelEn: 'Support',
        roles: ['AdminSuper', 'AdminOperations', 'AdminSupport'],
      },
      {
        path: '/admin/broadcast',
        icon: 'campaign',
        labelAr: 'الإشعارات الجماعية',
        labelEn: 'Broadcast',
        roles: ['AdminSuper', 'AdminOperations'],
      },
      {
        path: '/admin/settings',
        icon: 'tune',
        labelAr: 'إعدادات النظام',
        labelEn: 'Settings',
        roles: ['AdminSuper'],
      },
      {
        path: '/admin/audit',
        icon: 'policy',
        labelAr: 'سجل التدقيق',
        labelEn: 'Audit Logs',
        roles: ['AdminSuper'],
      },
    ],
  },
];

@Component({
  selector: 'nawly-admin-shell',
  standalone: true,
  imports: [RouterLink, RouterLinkActive],
  template: `
    <div class="min-h-screen flex flex-col bg-[#F5F7FA] text-[#0F1D33] font-body">
      <a href="#admin-main" class="skip-link">
        {{ i18n.dict().skipToContent }}
      </a>

      <!-- Midnight Navy + Flame Tangelo Top Header -->
      <header class="bg-[#0B1526] text-white border-b border-white/10 sticky top-0 z-40 shadow-md">
        <div class="max-w-[1600px] mx-auto px-4 sm:px-6 h-[72px] flex items-center justify-between gap-3">
          <div class="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              class="lg:hidden w-11 h-11 rounded-xl border border-white/15 bg-white/8 hover:bg-white/15 text-white flex items-center justify-center shrink-0 cursor-pointer"
              [attr.aria-expanded]="mobileDrawerOpen()"
              [attr.aria-label]="i18n.pick('فتح قائمة الإدارة', 'Open admin navigation')"
              (click)="mobileDrawerOpen.set(true)"
            >
              <span class="material-symbols-outlined text-xl" aria-hidden="true">menu</span>
            </button>

            <a
              routerLink="/admin"
              class="flex items-center gap-2.5 min-h-[44px] rounded-xl focus-visible:outline-orange-400 shrink-0"
            >
              <span class="bg-white rounded-xl px-2.5 py-1 flex items-center shadow-2xs">
                <img
                  src="icons/nawa-logo.png"
                  [alt]="i18n.pick('نوى NAWA', 'NAWA')"
                  class="h-8 w-auto object-contain shrink-0 select-none"
                />
              </span>
            </a>

            <span class="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#E84E0F]/20 border border-[#E84E0F]/40 text-orange-200 text-xs font-label font-bold whitespace-nowrap">
              <span class="material-symbols-outlined text-sm text-[#FF6B2B]" aria-hidden="true">shield_person</span>
              <span>{{ i18n.pick('غرفة الإدارة والعمليات', 'Operations Console') }}</span>
            </span>

            @if (titleAr() || titleEn()) {
              <span class="hidden xl:inline-block text-white/30 select-none">/</span>
              <h1 class="hidden xl:block text-sm font-headline font-bold text-slate-100 truncate max-w-[320px]">
                {{ i18n.pick(titleAr(), titleEn()) }}
              </h1>
            }
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <a
              routerLink="/"
              class="hidden md:inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl border border-white/15 bg-white/8 hover:bg-white/15 text-amber-300 text-xs font-label font-bold whitespace-nowrap transition-colors"
            >
              <span class="material-symbols-outlined text-base" aria-hidden="true">open_in_new</span>
              <span>{{ i18n.pick('سوق نوى', 'Marketplace') }}</span>
            </a>

            <button
              type="button"
              class="inline-flex items-center gap-1.5 h-10 px-3 rounded-xl border border-white/15 bg-white/8 hover:bg-white/15 text-xs font-label font-bold text-slate-100 transition-colors cursor-pointer whitespace-nowrap"
              [attr.aria-label]="i18n.isRtl() ? 'Switch to English' : 'التبديل إلى العربية'"
              (click)="i18n.toggleLocale()"
            >
              <span class="material-symbols-outlined text-base text-slate-300" aria-hidden="true">language</span>
              <span>{{ i18n.isRtl() ? 'EN' : 'عربي' }}</span>
            </button>

            <div
              class="hidden sm:inline-flex items-center gap-2 h-10 px-3 rounded-xl border border-white/15 bg-white/6 text-white text-xs font-label font-bold"
            >
              <span
                class="w-6 h-6 rounded-lg bg-[#E84E0F] text-white flex items-center justify-center text-xs font-bold shrink-0"
                aria-hidden="true"
              >
                {{ userInitial() }}
              </span>
              <div class="leading-tight max-w-[140px]">
                <p class="truncate text-xs font-bold">{{ auth.session()?.fullName || i18n.pick('المشرف', 'Admin') }}</p>
                <p class="truncate text-[10px] text-orange-300 font-medium">{{ primaryRoleLabel() }}</p>
              </div>
            </div>

            <button
              type="button"
              (click)="signOut()"
              class="inline-flex items-center justify-center w-10 h-10 rounded-xl border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 transition-colors cursor-pointer"
              [attr.aria-label]="i18n.pick('تسجيل الخروج', 'Sign out')"
            >
              <span class="material-symbols-outlined text-lg" aria-hidden="true">logout</span>
            </button>
          </div>
        </div>
      </header>

      <!-- Main Layout: Sidebar + Content -->
      <div class="flex-1 flex max-w-[1600px] w-full mx-auto">
        <!-- Desktop Sidebar -->
        <aside
          class="hidden lg:flex lg:flex-col w-64 xl:w-72 shrink-0 bg-[#0F1D33] text-slate-200 border-e border-slate-800/80 min-h-[calc(100vh-72px)] sticky top-[72px] self-start max-h-[calc(100vh-72px)] overflow-y-auto"
          [attr.aria-label]="i18n.pick('قائمة لوحة الإدارة', 'Admin console navigation')"
        >
          <nav class="p-4 space-y-5 flex-1">
            @for (group of visibleGroups(); track group.titleEn) {
              <div class="space-y-1">
                <p class="px-3 pb-1 text-[11px] font-label font-bold text-slate-400 uppercase">
                  {{ i18n.pick(group.titleAr, group.titleEn) }}
                </p>
                @for (item of group.items; track item.path) {
                  <a
                    [routerLink]="item.path"
                    routerLinkActive="bg-[#E84E0F] text-white shadow-md"
                    [routerLinkActiveOptions]="{ exact: !!item.exact }"
                    class="flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[13.5px] font-label font-bold text-slate-200 hover:bg-white/10 hover:text-white transition-colors min-h-[42px]"
                  >
                    <span class="material-symbols-outlined text-[19px] shrink-0" aria-hidden="true">
                      {{ item.icon }}
                    </span>
                    <span class="truncate">{{ i18n.pick(item.labelAr, item.labelEn) }}</span>
                  </a>
                }
              </div>
            }
          </nav>

          <div class="p-4 border-t border-white/10 text-[11px] text-slate-400 flex items-center justify-between">
            <span>{{ i18n.pick('قرية نوى — القليوبية', 'Nawa, Qalyubia') }}</span>
            <span class="ltr-num font-code text-orange-300">v1.0</span>
          </div>
        </aside>

        <!-- Mobile Slide-Over Navigation Drawer -->
        @if (mobileDrawerOpen()) {
          <div
            class="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs lg:hidden flex"
            role="dialog"
            aria-modal="true"
            [attr.aria-label]="i18n.pick('قائمة لوحة الإدارة', 'Admin navigation')"
            (click)="mobileDrawerOpen.set(false)"
          >
            <div
              class="bg-[#0F1D33] text-white w-80 max-w-[86vw] h-full shadow-2xl flex flex-col overflow-y-auto"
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
                  <span class="px-2.5 py-1 rounded-lg bg-[#E84E0F]/20 text-orange-300 text-xs font-label font-bold">
                    {{ i18n.pick('الإدارة', 'Admin') }}
                  </span>
                </div>
                <button
                  type="button"
                  class="w-10 h-10 rounded-xl border border-white/15 text-slate-300 flex items-center justify-center cursor-pointer"
                  [attr.aria-label]="i18n.dict().close"
                  (click)="mobileDrawerOpen.set(false)"
                >
                  <span class="material-symbols-outlined text-xl" aria-hidden="true">close</span>
                </button>
              </div>

              <div class="p-4 space-y-4 flex-1">
                @for (group of visibleGroups(); track group.titleEn) {
                  <div class="space-y-1">
                    <p class="px-3 pb-1 text-[11px] font-label font-bold text-slate-400">
                      {{ i18n.pick(group.titleAr, group.titleEn) }}
                    </p>
                    @for (item of group.items; track item.path) {
                      <a
                        [routerLink]="item.path"
                        routerLinkActive="bg-[#E84E0F] text-white"
                        [routerLinkActiveOptions]="{ exact: !!item.exact }"
                        (click)="mobileDrawerOpen.set(false)"
                        class="flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-slate-100 hover:bg-white/10 min-h-[46px]"
                      >
                        <span class="material-symbols-outlined text-lg" aria-hidden="true">{{ item.icon }}</span>
                        <span>{{ i18n.pick(item.labelAr, item.labelEn) }}</span>
                      </a>
                    }
                  </div>
                }

                <div class="border-t border-white/10 pt-3 space-y-1.5">
                  <a
                    routerLink="/"
                    (click)="mobileDrawerOpen.set(false)"
                    class="flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-amber-300 hover:bg-white/10 min-h-[46px]"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">open_in_new</span>
                    <span>{{ i18n.pick('تصفح سوق نوى', 'Customer Marketplace') }}</span>
                  </a>
                  <button
                    type="button"
                    (click)="mobileDrawerOpen.set(false); signOut()"
                    class="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-label font-bold text-rose-300 hover:bg-rose-950/50 min-h-[46px] cursor-pointer"
                  >
                    <span class="material-symbols-outlined text-lg" aria-hidden="true">logout</span>
                    <span>{{ i18n.dict().navSignOut }}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        }

        <!-- Page Main Content -->
        <main id="admin-main" class="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 space-y-6">
          @if (titleAr() || titleEn()) {
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-1">
              <div class="space-y-1 min-w-0">
                <h2 class="text-2xl sm:text-3xl font-headline font-bold text-[#0F1D33] leading-tight">
                  {{ i18n.pick(titleAr(), titleEn()) }}
                </h2>
                @if (subtitleAr() || subtitleEn()) {
                  <p class="text-sm text-slate-600">
                    {{ i18n.pick(subtitleAr(), subtitleEn()) }}
                  </p>
                }
              </div>
              <div class="flex flex-wrap items-center gap-2.5 shrink-0">
                <ng-content select="[shellActions]" />
              </div>
            </div>
          }

          <ng-content />
        </main>
      </div>
    </div>
  `,
})
export class NawlyAdminShellComponent {
  protected readonly i18n = inject(I18nService);
  protected readonly auth = inject(AuthService);

  readonly titleAr = input<string>('');
  readonly titleEn = input<string>('');
  readonly subtitleAr = input<string>('');
  readonly subtitleEn = input<string>('');

  protected readonly mobileDrawerOpen = signal(false);

  protected readonly visibleGroups = computed(() => {
    const userRoles = this.auth.roles();
    return ADMIN_NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        userRoles.length === 0 ? true : item.roles.some((r) => userRoles.includes(r)),
      ),
    })).filter((group) => group.items.length > 0);
  });

  protected readonly userInitial = computed(() => {
    const name = (this.auth.session()?.fullName ?? '').trim();
    return name ? name[0].toUpperCase() : 'إ';
  });

  protected readonly primaryRoleLabel = computed(() => {
    const roles = this.auth.roles();
    const adminRole =
      roles.find((r) => r.startsWith('Admin')) ?? roles[0] ?? ('AdminSuper' as RoleName);
    return roleLabel(adminRole, this.i18n.locale());
  });

  protected signOut(): void {
    this.auth.logout('/staff/signin').subscribe();
  }
}
