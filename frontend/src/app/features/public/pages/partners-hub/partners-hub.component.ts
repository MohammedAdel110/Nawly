import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideArrowDown,
  LucideArrowLeft,
  LucideArrowRight,
  LucideBadgeCheck,
  LucideBanknote,
  LucideBike,
  LucideCheckCircle2,
  LucideHeadphones,
  LucideLayoutDashboard,
  LucideLogIn,
  LucideStore,
  LucideZap,
} from '@lucide/angular';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { AuthService } from '../../../../core/services/auth.service';
import { NawlyPartnerShellComponent } from '../../../../shared/components/partner-shell/nawly-partner-shell.component';

@Component({
  selector: 'app-partners-hub',
  standalone: true,
  imports: [
    RouterLink,
    NawlyPartnerShellComponent,
    LucideBadgeCheck,
    LucideBanknote,
    LucideZap,
    LucideHeadphones,
    LucideStore,
    LucideBike,
    LucideCheckCircle2,
    LucideLayoutDashboard,
    LucideLogIn,
    LucideArrowDown,
    LucideArrowLeft,
    LucideArrowRight,
  ],
  template: `
    <nawly-partner-shell>
      <!-- Executive Partner & Delivery Hero -->
      <section class="nawly-partner-mesh text-white py-12 sm:py-16 px-4 sm:px-6 overflow-hidden relative">
        <div class="nawly-subtle-grid absolute inset-0 opacity-35 pointer-events-none"></div>

        <div class="relative z-10 max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div class="lg:col-span-7 min-w-0 space-y-5">
            <div
              class="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-2xl bg-white/10 border border-white/15 text-amber-300 text-xs font-label font-bold max-w-full"
            >
              <svg lucideBadgeCheck [size]="16" class="text-emerald-400 shrink-0" />
              <span class="leading-snug">
                {{
                  i18n.pick(
                    'منصة الأعمال والتوصيل — للتجار وأصحاب المطاعم وكباتن قرية نوى',
                    'Business & Delivery Hub — Nawa Store Owners & Couriers'
                  )
                }}
              </span>
            </div>

            <h1 class="font-headline font-bold text-3xl sm:text-4xl lg:text-[44px] leading-[1.24]">
              {{
                i18n.pick(
                  'كبّر مبيعات محلك أو ابدأ دخلك اليومي',
                  'Scale Your Local Store or Earn Daily'
                )
              }}
              <span class="block bg-gradient-to-l from-[#FF8A3D] via-[#FFB347] to-[#34D399] bg-clip-text text-transparent mt-1">
                {{
                  i18n.pick(
                    'ضمن شبكة توصيل نوى المعتمدة',
                    'Across Nawa’s Trusted Delivery Network'
                  )
                }}
              </span>
            </h1>

            <p class="text-slate-300 text-sm sm:text-base leading-relaxed max-w-2xl">
              {{
                i18n.pick(
                  'فصلنا منظومة الأعمال والتوصيل بالكامل عن تطبيق المتسوقين لتوفير غرفة عمليات احترافية لأصحاب المحلات والمطاعم، وبوابة توصيل مرنة وسريعة لكباتن قرية نوى والعزب المجاورة.',
                  'We separated business and delivery operations from the shopper app—giving local merchants live order tools and couriers flexible village routes with transparent cash settlements.'
                )
              }}
            </p>

            <div class="flex flex-wrap items-center gap-3 pt-1">
              @if (auth.isAuthenticated() && auth.resolveHomeRoute() !== '/') {
                <a
                  [routerLink]="auth.resolveHomeRoute()"
                  class="nawly-btn-primary px-6 text-sm"
                >
                  <svg lucideLayoutDashboard [size]="18" />
                  <span>{{ i18n.pick('الانتقال إلى لوحة التحكم الخاصة بك', 'Open Your Partner Dashboard') }}</span>
                </a>
              } @else {
                <a
                  routerLink="/staff/signin"
                  class="nawly-btn-primary px-6 text-sm"
                >
                  <svg lucideLogIn [size]="18" />
                  <span>{{ i18n.pick('دخول الشركاء المسجلين', 'Existing Partner Sign in') }}</span>
                </a>
                <a
                  href="#partner-tracks"
                  class="inline-flex items-center justify-center gap-2 min-h-[48px] px-5 rounded-xl border border-white/20 bg-white/8 hover:bg-white/14 text-white font-label font-bold text-sm transition-colors"
                >
                  <span>{{ i18n.pick('استكشف مسارات الانضمام', 'Explore Partner Tracks') }}</span>
                  <svg lucideArrowDown [size]="17" />
                </a>
              }
            </div>
          </div>

          <!-- Operational Highlights Bento Grid -->
          <div class="lg:col-span-5 min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div class="rounded-3xl bg-white/8 backdrop-blur-md border border-white/15 p-5 space-y-2.5">
              <div class="w-11 h-11 rounded-2xl bg-emerald-400/20 text-emerald-300 flex items-center justify-center">
                <svg lucideBanknote [size]="21" />
              </div>
              <h2 class="font-headline font-bold text-base text-white">
                {{ i18n.pick('تحصيل كاش واضح 100%', '100% Transparent COD') }}
              </h2>
              <p class="text-xs text-slate-300 leading-relaxed">
                {{
                  i18n.pick(
                    'أسعار المحل الرسمية بدون زيادات خفية، وتسويات نقدية يومية وأسبوعية موثقة.',
                    'Official counter prices with zero hidden markups and documented cash settlements.'
                  )
                }}
              </p>
            </div>

            <div class="rounded-3xl bg-white/8 backdrop-blur-md border border-white/15 p-5 space-y-2.5">
              <div class="w-11 h-11 rounded-2xl bg-orange-400/20 text-orange-300 flex items-center justify-center">
                <svg lucideZap [size]="21" />
              </div>
              <h2 class="font-headline font-bold text-base text-white">
                {{ i18n.pick('تنبيهات لحظية للطلبات', 'Real-Time Order Alerts') }}
              </h2>
              <p class="text-xs text-slate-300 leading-relaxed">
                {{
                  i18n.pick(
                    'لوحة مطبخ حية للمتاجر وتوزيع ذكي لأقرب كابتن متاح داخل نطاق القرية.',
                    'Live kitchen queue for stores and instant dispatch to the nearest active village courier.'
                  )
                }}
              </p>
            </div>

            <div class="rounded-3xl bg-white/8 backdrop-blur-md border border-white/15 p-5 sm:col-span-2 flex items-center gap-4">
              <div class="w-12 h-12 rounded-2xl bg-amber-400/20 text-amber-300 flex items-center justify-center shrink-0">
                <svg lucideHeadphones [size]="22" />
              </div>
              <div class="min-w-0">
                <h2 class="font-headline font-bold text-base text-white">
                  {{ i18n.pick('مراجعة وتفعيل سريع خلال 24 ساعة', 'Fast 24-Hour Local Onboarding') }}
                </h2>
                <p class="text-xs text-slate-300 mt-0.5">
                  {{
                    i18n.pick(
                      'فريق تشغيل محلي في نوى لمساعدتك في رفع المنيو أو تفعيل حساب الكابتن فوراً.',
                      'Local Nawa operations team helps set up your menu or activate your courier account.'
                    )
                  }}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- Two Dedicated Partner Tracks: Store Owners vs. Delivery Couriers -->
      <section id="partner-tracks" class="max-w-7xl mx-auto w-full px-4 sm:px-6 py-12 sm:py-14 space-y-10">
        <div class="text-center max-w-2xl mx-auto space-y-2">
          <span class="text-xs font-label font-bold text-light-primary">
            {{ i18n.pick('مسارات الشراكة في نوى', 'NAWA Partnership Tracks') }}
          </span>
          <h2 class="font-headline font-bold text-2xl sm:text-3xl text-[#0F1D33]">
            {{ i18n.pick('اختر القسم المناسب لنشاطك', 'Choose Your Partner Track') }}
          </h2>
          <p class="text-sm text-[#525E71]">
            {{
              i18n.pick(
                'سواء كنت تدير مطعماً أو محلاً تجارياً، أو تمتلك وسيلة توصيل وترغب في زيادة دخلك داخل قرية نوى.',
                'Whether you run a local store/restaurant or handle delivery rides across Nawa Village.'
              )
            }}
          </p>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-7 items-stretch">
          <!-- Track 1: Store & Restaurant Owners -->
          <article class="nawly-card nawly-card-interactive overflow-hidden flex flex-col justify-between">
            <div>
              <div class="relative h-48 overflow-hidden">
                <img
                  src="images/cat-restaurants.jpg"
                  [alt]="i18n.pick('أصحاب المحلات والمطاعم', 'Store & Restaurant Owners')"
                  loading="lazy"
                  class="w-full h-full object-cover"
                />
                <div class="absolute inset-0 bg-gradient-to-t from-[#09111F]/90 via-[#09111F]/35 to-transparent"></div>
                <div class="absolute bottom-4 inset-x-6 flex items-center justify-between gap-3">
                  <span class="px-3.5 py-1 rounded-full bg-light-primary text-white text-xs font-label font-bold shadow-sm">
                    {{ i18n.pick('أصحاب المحلات والمطاعم', 'Store & Restaurant Owners') }}
                  </span>
                  <span class="w-11 h-11 rounded-2xl bg-white text-light-primary flex items-center justify-center shadow-md">
                    <svg lucideStore [size]="22" />
                  </span>
                </div>
              </div>

              <div class="p-6 sm:p-8 space-y-4">
                <h3 class="font-headline font-bold text-2xl text-[#0F1D33] leading-snug">
                  {{ i18n.pick('سجّل مطعمك، مخبزك، السوبرماركت أو الصيدلية', 'List Your Restaurant, Bakery, Grocery, or Pharmacy') }}
                </h3>
                <p class="text-sm text-[#525E71] leading-relaxed">
                  {{
                    i18n.pick(
                      'استقبل طلبات أهالي قرية نوى والعزب المجاورة مباشرة على لوحة المتجر، تحكّم في حالة الفتح والإغلاق وتوفر الأصناف بضغطة زر.',
                      'Receive orders from Nawa households directly on your store dashboard, and control open/busy status and item availability anytime.'
                    )
                  }}
                </p>

                <ul class="space-y-3 text-sm text-[#0F1D33] pt-1">
                  <li class="flex items-start gap-2.5">
                    <svg lucideCheckCircle2 [size]="18" class="text-light-primary shrink-0 mt-0.5" />
                    <span>{{ i18n.pick('لوحة طلبات حية (جديد، قيد التحضير، جاهز للتسليم للكابتن)', 'Live order board (New, Preparing, Ready for Courier pickup)') }}</span>
                  </li>
                  <li class="flex items-start gap-2.5">
                    <svg lucideCheckCircle2 [size]="18" class="text-light-primary shrink-0 mt-0.5" />
                    <span>{{ i18n.pick('إدارة كاملة للمنيو والأقسام والأسعار والإضافات', 'Full control over menu categories, counter prices, and add-ons') }}</span>
                  </li>
                  <li class="flex items-start gap-2.5">
                    <svg lucideCheckCircle2 [size]="18" class="text-light-primary shrink-0 mt-0.5" />
                    <span>{{ i18n.pick('خيار التوصيل عبر كباتن نوى أو مناديب المحل نفسه', 'Deliver via NAWA couriers or your own store riders') }}</span>
                  </li>
                </ul>
              </div>
            </div>

            <div class="px-6 sm:px-8 pb-6 sm:pb-8 pt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              @if (auth.isStoreUser()) {
                <a routerLink="/store" class="nawly-btn-primary flex-1 text-sm">
                  <svg lucideLayoutDashboard [size]="18" />
                  <span>{{ i18n.pick('افتح لوحة المتجر', 'Open Store Dashboard') }}</span>
                </a>
              } @else {
                <a routerLink="/join/store" class="nawly-btn-primary flex-1 text-sm">
                  <svg lucideStore [size]="18" />
                  <span>{{ i18n.pick('سجّل متجرك الآن', 'Register Your Store') }}</span>
                </a>
                <a routerLink="/staff/signin" class="nawly-btn-outline text-sm">
                  <span>{{ i18n.pick('دخول التجار', 'Merchant Sign in') }}</span>
                </a>
              }
            </div>
          </article>

          <!-- Track 2: Delivery Services & Couriers -->
          <article class="nawly-card nawly-card-interactive overflow-hidden flex flex-col justify-between">
            <div>
              <div class="relative h-48 overflow-hidden">
                <img
                  src="images/hero-nawa-feast.jpg"
                  [alt]="i18n.pick('خدمات التوصيل والكباتن', 'Delivery Services & Couriers')"
                  loading="lazy"
                  class="w-full h-full object-cover"
                />
                <div class="absolute inset-0 bg-gradient-to-t from-[#09111F]/90 via-[#09111F]/35 to-transparent"></div>
                <div class="absolute bottom-4 inset-x-6 flex items-center justify-between gap-3">
                  <span class="px-3.5 py-1 rounded-full bg-emerald-500 text-white text-xs font-label font-bold shadow-sm">
                    {{ i18n.pick('خدمات التوصيل والكباتن', 'Delivery Services & Couriers') }}
                  </span>
                  <span class="w-11 h-11 rounded-2xl bg-white text-emerald-600 flex items-center justify-center shadow-md">
                    <svg lucideBike [size]="22" />
                  </span>
                </div>
              </div>

              <div class="p-6 sm:p-8 space-y-4">
                <h3 class="font-headline font-bold text-2xl text-[#0F1D33] leading-snug">
                  {{ i18n.pick('انضم ككابتن توصيل داخل قرية نوى والعزب المجاورة', 'Deliver Locally Across Nawa Village & Nearby Hamlets') }}
                </h3>
                <p class="text-sm text-[#525E71] leading-relaxed">
                  {{
                    i18n.pick(
                      'اشتغل في الأوقات المناسبة لك بموتوسيكل، عجلة، سكوتر، أو مشياً داخل منطقتك، مع رسوم توصيل واضحة لكل منطقة وتسوية نقدية يومية.',
                      'Work flexible shifts by motorcycle, bicycle, scooter, or on foot within familiar village zones with clear per-trip delivery earnings.'
                    )
                  }}
                </p>

                <ul class="space-y-3 text-sm text-[#0F1D33] pt-1">
                  <li class="flex items-start gap-2.5">
                    <svg lucideCheckCircle2 [size]="18" class="text-emerald-600 shrink-0 mt-0.5" />
                    <span>
                      {{ i18n.pick('رسوم توصيل محددة مسبقاً حسب المنطقة (تبدأ من', 'Clear zone-based delivery fees (starting from') }}
                      <span class="nawly-price font-bold text-[#0F1D33]">{{ i18n.formatEgp(10) }}</span>
                      {{ i18n.pick('للمشوار القصير)', 'for nearby trips)') }}
                    </span>
                  </li>
                  <li class="flex items-start gap-2.5">
                    <svg lucideCheckCircle2 [size]="18" class="text-emerald-600 shrink-0 mt-0.5" />
                    <span>{{ i18n.pick('مسارات قصيرة ومعروفة داخل شوارع نوى بدون مشاوير بعيدة', 'Short, familiar routes inside Nawa streets without long highway commutes') }}</span>
                  </li>
                  <li class="flex items-start gap-2.5">
                    <svg lucideCheckCircle2 [size]="18" class="text-emerald-600 shrink-0 mt-0.5" />
                    <span>{{ i18n.pick('تقديم إلكتروني سريع بالبطاقة الشخصية وتفعيل خلال 24 ساعة', 'Quick online application with National ID and 24-hour review') }}</span>
                  </li>
                </ul>
              </div>
            </div>

            <div class="px-6 sm:px-8 pb-6 sm:pb-8 pt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              @if (auth.isCourier()) {
                <a routerLink="/courier" class="nawly-btn-dark flex-1 text-sm">
                  <svg lucideBike [size]="18" />
                  <span>{{ i18n.pick('افتح بوابة الكابتن', 'Open Courier Portal') }}</span>
                </a>
              } @else {
                <a routerLink="/join/courier" class="nawly-btn-dark flex-1 text-sm">
                  <svg lucideBike [size]="18" />
                  <span>{{ i18n.pick('قدّم ككابتن توصيل', 'Apply as Delivery Courier') }}</span>
                </a>
                <a routerLink="/staff/signin" class="nawly-btn-outline text-sm">
                  <span>{{ i18n.pick('دخول الكباتن', 'Courier Sign in') }}</span>
                </a>
              }
            </div>
          </article>
        </div>

        <!-- 3-Step Onboarding Process -->
        <div class="nawly-card p-6 sm:p-8 space-y-6">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 class="font-headline font-bold text-xl text-[#0F1D33]">
              {{ i18n.pick('كيف تبدأ العمل معنا في 3 خطوات؟', 'How Onboarding Works in 3 Steps') }}
            </h2>
            <a routerLink="/help" class="inline-flex items-center gap-1.5 text-xs font-label font-bold text-light-primary hover:underline">
              <span>{{ i18n.pick('لديك استفسار؟ تواصل مع فريق الشركاء', 'Questions? Contact Partner Support') }}</span>
              @if (i18n.isRtl()) {
                <svg lucideArrowLeft [size]="14" />
              } @else {
                <svg lucideArrowRight [size]="14" />
              }
            </a>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div class="rounded-2xl bg-[#FAF8F5] border border-[#EAE4DC] p-5 space-y-2.5">
              <span class="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-light-primary text-white font-code font-bold text-sm shadow-xs">1</span>
              <h3 class="font-headline font-bold text-base text-[#0F1D33]">
                {{ i18n.pick('أرسل طلب الانضمام إلكترونياً', 'Submit Your Online Application') }}
              </h3>
              <p class="text-xs text-[#525E71] leading-relaxed">
                {{ i18n.pick('املأ بيانات المتجر أو بيانات كابتن التوصيل في أقل من 3 دقائق.', 'Fill out your store details or courier profile in under 3 minutes.') }}
              </p>
            </div>

            <div class="rounded-2xl bg-[#FAF8F5] border border-[#EAE4DC] p-5 space-y-2.5">
              <span class="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#0F1D33] text-white font-code font-bold text-sm shadow-xs">2</span>
              <h3 class="font-headline font-bold text-base text-[#0F1D33]">
                {{ i18n.pick('مراجعة سريعة وتجهيز الحساب', 'Quick Verification & Setup') }}
              </h3>
              <p class="text-xs text-[#525E71] leading-relaxed">
                {{ i18n.pick('يراجع فريق نوى المحلي بياناتك ويفعّل حسابك ومنيو متجرك خلال 24 ساعة.', 'Our local Nawa team verifies your info and activates your portal within 24 hours.') }}
              </p>
            </div>

            <div class="rounded-2xl bg-[#FAF8F5] border border-[#EAE4DC] p-5 space-y-2.5">
              <span class="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-emerald-600 text-white font-code font-bold text-sm shadow-xs">3</span>
              <h3 class="font-headline font-bold text-base text-[#0F1D33]">
                {{ i18n.pick('ابدأ استقبال الطلبات والتحصيل', 'Start Receiving Orders & Earning') }}
              </h3>
              <p class="text-xs text-[#525E71] leading-relaxed">
                {{ i18n.pick('ادخل لبوابة الشركاء لمتابعة الطلبات الحية وأرباحك النقدية أولاً بأول.', 'Sign in to the Partner Portal to manage live orders and daily cash earnings.') }}
              </p>
            </div>
          </div>
        </div>
      </section>
    </nawly-partner-shell>
  `,
})
export class PartnersHubComponent {
  protected readonly i18n = inject(I18nService);
  protected readonly auth = inject(AuthService);
}
