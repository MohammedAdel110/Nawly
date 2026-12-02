import { CommonModule } from '@angular/common';
import { Component, OnInit, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { FavoritesService } from '../../../../core/services/favorites.service';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';
import { NawlyStoreCardComponent } from '../../../../shared/components/store-card/nawly-store-card.component';

@Component({
  selector: 'nawly-account-favorites',
  standalone: true,
  imports: [CommonModule, RouterLink, NawlyAppShellPublicComponent, NawlyStoreCardComponent],
  template: `
    <nawly-app-shell-public [brandBadge]="i18n.pick('المتاجر المفضلة', 'Favorite Stores')">
      <div class="mx-auto max-w-6xl w-full px-4 py-8 sm:px-6 lg:px-8 space-y-6">
        <!-- Breadcrumb -->
        <nav aria-label="Breadcrumb" class="flex items-center gap-2 text-xs font-label font-semibold text-slate-500">
          <a routerLink="/" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('الرئيسية', 'Home') }}
          </a>
          <span aria-hidden="true">/</span>
          <a routerLink="/account/profile" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('حسابي', 'My Account') }}
          </a>
          <span aria-hidden="true">/</span>
          <span class="text-slate-900 font-bold">
            {{ i18n.pick('المتاجر المفضلة', 'Favorite Stores') }}
          </span>
        </nav>

        <!-- Hero Header -->
        <header class="nawly-mesh-hero rounded-3xl p-6 sm:p-8 text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-5">
          <div class="space-y-1.5">
            <span class="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-label font-bold text-orange-200">
              <span class="material-symbols-outlined text-base" aria-hidden="true">favorite</span>
              <span>{{ i18n.pick('تحديث فوري لحالة الفتح والإغلاق', 'Live Open / Closed Updates') }}</span>
            </span>
            <h1 class="text-2xl sm:text-3xl font-headline font-bold">
              {{ i18n.pick('محلاتي ومتاجري المفضلة', 'My Favorite Stores') }}
            </h1>
            <p class="text-sm text-slate-300 max-w-2xl">
              {{
                i18n.pick(
                  'اطلب بسرعة من مطاعمك ومخابزك ومحلاتك المفضلة في نوى وتابع حالتها لحظياً.',
                  'Reorder quickly from your favorite Nawa restaurants, bakeries, and shops with real-time status.'
                )
              }}
            </p>
          </div>

          <a routerLink="/stores" class="nawly-btn-primary shrink-0">
            <span class="material-symbols-outlined text-lg" aria-hidden="true">storefront</span>
            <span>{{ i18n.pick('استكشف كل المتاجر', 'Explore All Stores') }}</span>
          </a>
        </header>

        @if (favoritesService.loading() && favoritesService.favorites().length === 0) {
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            <div class="nawly-skeleton h-72 w-full rounded-3xl"></div>
            <div class="nawly-skeleton h-72 w-full rounded-3xl"></div>
            <div class="nawly-skeleton h-72 w-full rounded-3xl"></div>
          </div>
        } @else if (favoritesService.favorites().length === 0) {
          <section class="max-w-xl mx-auto nawly-card p-8 sm:p-12 text-center space-y-5">
            <div class="w-20 h-20 mx-auto rounded-full bg-rose-50 text-rose-500 flex items-center justify-center">
              <span class="material-symbols-outlined text-4xl" aria-hidden="true">favorite</span>
            </div>
            <div class="space-y-2">
              <h2 class="text-xl font-headline font-bold text-slate-900">
                {{ i18n.pick('قائمة المفضلة فارغة حالياً', 'No favorite stores yet') }}
              </h2>
              <p class="text-sm text-slate-600 leading-relaxed">
                {{
                  i18n.pick(
                    'اضغط على أيقونة القلب أعلى أي متجر في دليل محلات نوى لإضافته هنا للوصول السريع في أي وقت.',
                    'Tap the heart icon on any store card across Nawa to save it here for instant access.'
                  )
                }}
              </p>
            </div>
            <div class="flex flex-wrap items-center justify-center gap-3 pt-2">
              <a routerLink="/stores" class="nawly-btn-primary">
                <span class="material-symbols-outlined text-lg" aria-hidden="true">storefront</span>
                <span>{{ i18n.pick('تصفح متاجر قرية نوى', 'Browse Nawa Stores') }}</span>
              </a>
              <a routerLink="/account/profile" class="nawly-btn-outline">
                {{ i18n.pick('العودة لحسابي', 'Back to Account') }}
              </a>
            </div>
          </section>
        } @else {
          <div class="flex items-center justify-between">
            <p class="text-sm font-label font-bold text-slate-600">
              {{ i18n.pick('إجمالي المتاجر المحفوظة:', 'Saved stores:') }}
              <span class="font-code text-light-primary ltr-num mx-1">{{ favoritesService.favorites().length }}</span>
            </p>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            @for (store of favoritesService.favorites(); track store.id) {
              <nawly-store-card [store]="store" />
            }
          </div>
        }
      </div>
    </nawly-app-shell-public>
  `,
})
export class AccountFavoritesComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  protected readonly favoritesService = inject(FavoritesService);

  ngOnInit(): void {
    this.favoritesService.loadFavorites().subscribe({ error: () => {} });
  }
}
