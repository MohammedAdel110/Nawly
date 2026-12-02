import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Subscription, finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  AddressDto,
  AreaDto,
  CartQuoteResponseDto,
  FulfilmentType,
  PaymentMethod,
} from '../../../../core/models/api.models';
import { AreaSelectionService } from '../../../../core/services/area-selection.service';
import { AuthService } from '../../../../core/services/auth.service';
import { CartService } from '../../../../core/services/cart.service';
import { CustomerApiService } from '../../../../core/services/customer-api.service';
import { DiscoveryService } from '../../../../core/services/discovery.service';
import { ToastService } from '../../../../core/services/toast.service';
import { formatLocalEgyptianPhone, normalizeEgyptianMobile } from '../../../../core/utils/phone.util';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAppShellPublicComponent } from '../../../../shared/components/app-shell-public/nawly-app-shell-public.component';

@Component({
  selector: 'nawly-customer-checkout',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, NawlyAppShellPublicComponent],
  template: `
    <nawly-app-shell-public [brandBadge]="i18n.pick('إتمام الطلب والدفع', 'Checkout')">
      <div class="mx-auto max-w-6xl w-full px-4 py-6 sm:px-6 sm:py-10 space-y-6">
        <!-- Breadcrumb -->
        <nav aria-label="Breadcrumb" class="flex items-center gap-2 text-xs font-label font-semibold text-slate-500">
          <a routerLink="/" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('الرئيسية', 'Home') }}
          </a>
          <span aria-hidden="true">/</span>
          <a routerLink="/cart" class="hover:text-light-primary transition-colors">
            {{ i18n.pick('سلة المشتريات', 'Shopping Cart') }}
          </a>
          <span aria-hidden="true">/</span>
          <span class="text-slate-900 font-bold">
            {{ i18n.pick('إتمام الطلب والدفع', 'Checkout') }}
          </span>
        </nav>

        @if (initializing() || cartService.loading()) {
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div class="lg:col-span-7 space-y-4">
              <div class="nawly-skeleton h-36 w-full rounded-3xl"></div>
              <div class="nawly-skeleton h-56 w-full rounded-3xl"></div>
              <div class="nawly-skeleton h-40 w-full rounded-3xl"></div>
            </div>
            <div class="lg:col-span-5 nawly-skeleton h-96 w-full rounded-3xl"></div>
          </div>
        } @else if (cartService.isEmpty() || !cartService.cart()) {
          <!-- Friendly Empty Cart State -->
          <section class="max-w-xl mx-auto nawly-card p-8 sm:p-12 text-center space-y-5">
            <div class="w-20 h-20 mx-auto rounded-full bg-light-primary-container text-light-primary flex items-center justify-center">
              <span class="material-symbols-outlined text-4xl" aria-hidden="true">shopping_bag</span>
            </div>
            <h1 class="text-2xl font-headline font-bold text-slate-900">
              {{ i18n.pick('لا توجد أصناف في سلتك لإتمام الطلب', 'Your cart is currently empty') }}
            </h1>
            <p class="text-sm text-slate-600 leading-relaxed">
              {{
                i18n.pick(
                  'أضف الأصناف التي ترغب بها من مطاعم ومتاجر قرية نوى أولاً ثم عد لإتمام الطلب.',
                  'Browse local Nawa stores, add items to your cart, and return here to complete your order.'
                )
              }}
            </p>
            <div class="flex flex-wrap items-center justify-center gap-3 pt-2">
              <a routerLink="/stores" class="nawly-btn-primary">
                <span class="material-symbols-outlined text-lg" aria-hidden="true">storefront</span>
                <span>{{ i18n.pick('تصفح متاجر نوى', 'Browse Nawa Stores') }}</span>
              </a>
              <a routerLink="/orders" class="nawly-btn-outline">
                {{ i18n.pick('عرض طلباتي السابقة', 'View My Orders') }}
              </a>
            </div>
          </section>
        } @else if (cartService.cart(); as activeCart) {
          <!-- Checkout Header -->
          <header class="nawly-mesh-hero rounded-3xl p-6 sm:p-7 text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div class="space-y-1">
              <span class="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-0.5 text-xs font-label font-bold text-orange-200">
                <span class="material-symbols-outlined text-sm" aria-hidden="true">storefront</span>
                <span>{{ i18n.pick(activeCart.storeNameAr, activeCart.storeName) }}</span>
              </span>
              <h1 class="text-2xl sm:text-3xl font-headline font-bold">
                {{ i18n.pick('مراجعة وتأكيد الطلب', 'Review & Place Your Order') }}
              </h1>
            </div>
            <a routerLink="/cart" class="nawly-btn-outline bg-white/95 text-xs sm:text-sm shrink-0">
              <span class="material-symbols-outlined text-lg text-light-primary" aria-hidden="true">shopping_cart</span>
              <span>{{ i18n.pick('تعديل السلة', 'Edit Cart') }}</span>
            </a>
          </header>

          @if (errorBanner()) {
            <div role="alert" class="nawly-banner-error justify-between">
              <div class="flex items-center gap-2">
                <span class="material-symbols-outlined text-lg shrink-0" aria-hidden="true">error</span>
                <span>{{ errorBanner() }}</span>
              </div>
              <button type="button" (click)="errorBanner.set(null)" class="text-xs font-bold hover:underline cursor-pointer">
                {{ i18n.dict().close }}
              </button>
            </div>
          }

          <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <!-- Left Column (7/12): Fulfilment, Address, Payment, Notes -->
            <div class="lg:col-span-7 space-y-6">
              <!-- 1. Fulfilment Mode -->
              <section class="nawly-card p-5 sm:p-6 space-y-4">
                <div class="flex items-center gap-2.5">
                  <span class="material-symbols-outlined text-2xl text-light-primary" aria-hidden="true">local_shipping</span>
                  <h2 class="text-lg font-headline font-bold text-slate-900">
                    {{ i18n.pick('طريقة استلام الطلب', 'Fulfilment Method') }}
                  </h2>
                </div>

                @if (isPickupOnlyStore()) {
                  <div class="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-label font-bold text-amber-900 flex items-center gap-2">
                    <span class="material-symbols-outlined text-lg text-amber-700 shrink-0" aria-hidden="true">store</span>
                    <span>
                      {{
                        i18n.pick(
                          'هذا المتجر يدعم الاستلام من المحل فقط حالياً.',
                          'This store currently supports self-pickup from the shop only.'
                        )
                      }}
                    </span>
                  </div>
                }

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    [disabled]="isPickupOnlyStore()"
                    (click)="setFulfilment('Delivery')"
                    class="min-h-[64px] rounded-2xl border-2 p-4 text-start flex items-center gap-3.5 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                    [class.border-light-primary]="fulfilmentType() === 'Delivery'"
                    [class.bg-light-primary-container/50]="fulfilmentType() === 'Delivery'"
                    [class.border-slate-200]="fulfilmentType() !== 'Delivery'"
                    [class.bg-white]="fulfilmentType() !== 'Delivery'"
                  >
                    <span
                      class="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
                      [class.bg-light-primary]="fulfilmentType() === 'Delivery'"
                      [class.text-white]="fulfilmentType() === 'Delivery'"
                      [class.bg-slate-100]="fulfilmentType() !== 'Delivery'"
                      [class.text-slate-600]="fulfilmentType() !== 'Delivery'"
                    >
                      <span class="material-symbols-outlined text-2xl" aria-hidden="true">two_wheeler</span>
                    </span>
                    <div>
                      <p class="text-sm font-headline font-bold text-slate-900">
                        {{ i18n.pick('توصيل لباب البيت', 'Home Delivery') }}
                      </p>
                      <p class="text-xs text-slate-500">
                        {{ i18n.pick('يصلك كابتن نوى لعنوانك', 'Delivered to your Nawa address') }}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    (click)="setFulfilment('Pickup')"
                    class="min-h-[64px] rounded-2xl border-2 p-4 text-start flex items-center gap-3.5 transition-all cursor-pointer"
                    [class.border-light-primary]="fulfilmentType() === 'Pickup'"
                    [class.bg-light-primary-container/50]="fulfilmentType() === 'Pickup'"
                    [class.border-slate-200]="fulfilmentType() !== 'Pickup'"
                    [class.bg-white]="fulfilmentType() !== 'Pickup'"
                  >
                    <span
                      class="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
                      [class.bg-light-primary]="fulfilmentType() === 'Pickup'"
                      [class.text-white]="fulfilmentType() === 'Pickup'"
                      [class.bg-slate-100]="fulfilmentType() !== 'Pickup'"
                      [class.text-slate-600]="fulfilmentType() !== 'Pickup'"
                    >
                      <span class="material-symbols-outlined text-2xl" aria-hidden="true">shopping_bag</span>
                    </span>
                    <div>
                      <p class="text-sm font-headline font-bold text-slate-900">
                        {{ i18n.pick('استلام من المحل', 'Store Pickup') }}
                      </p>
                      <p class="text-xs text-slate-500">
                        {{ i18n.pick('بدون رسوم توصيل', 'Zero delivery fee') }}
                      </p>
                    </div>
                  </button>
                </div>
              </section>

              <!-- 2. Delivery Address Selector + Inline Quick-Add -->
              @if (fulfilmentType() === 'Delivery') {
                <section class="nawly-card p-5 sm:p-6 space-y-4">
                  <div class="flex flex-wrap items-center justify-between gap-3">
                    <div class="flex items-center gap-2.5">
                      <span class="material-symbols-outlined text-2xl text-light-primary" aria-hidden="true">location_on</span>
                      <h2 class="text-lg font-headline font-bold text-slate-900">
                        {{ i18n.pick('عنوان التوصيل في نوى', 'Delivery Address in Nawa') }}
                      </h2>
                    </div>

                    @if (!quickAddOpen()) {
                      <button
                        type="button"
                        (click)="openQuickAddAddress()"
                        class="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-light-primary/35 bg-light-primary-container/50 hover:bg-light-primary-container px-3.5 py-1.5 text-xs font-label font-bold text-light-primary cursor-pointer"
                      >
                        <span class="material-symbols-outlined text-base" aria-hidden="true">add_location_alt</span>
                        <span>{{ i18n.pick('عنوان جديد', 'Add Address') }}</span>
                      </button>
                    }
                  </div>

                  @if (addresses().length > 0 && !quickAddOpen()) {
                    <div class="space-y-2.5">
                      @for (addr of addresses(); track addr.id) {
                        <label
                          class="flex items-start gap-3.5 rounded-2xl border-2 p-4 cursor-pointer transition-all"
                          [class.border-light-primary]="selectedAddressId() === addr.id"
                          [class.bg-light-primary-container/35]="selectedAddressId() === addr.id"
                          [class.border-slate-200]="selectedAddressId() !== addr.id"
                          [class.hover:border-slate-300]="selectedAddressId() !== addr.id"
                        >
                          <input
                            type="radio"
                            name="selectedAddress"
                            [value]="addr.id"
                            [checked]="selectedAddressId() === addr.id"
                            (change)="onSelectAddress(addr.id)"
                            class="mt-1 w-4 h-4 accent-[#E84E0F] shrink-0"
                          />
                          <div class="min-w-0 flex-1 space-y-1">
                            <div class="flex flex-wrap items-center gap-2">
                              <span class="text-sm font-headline font-bold text-slate-900">
                                {{ addr.label }}
                              </span>
                              <span class="rounded-md bg-white border border-slate-200 px-2 py-0.5 text-[11px] font-label font-bold text-light-primary">
                                {{ i18n.pick(addr.areaNameAr, addr.areaName) }}
                              </span>
                              @if (addr.isDefault) {
                                <span class="text-[11px] font-label font-bold text-emerald-700">
                                  ({{ i18n.pick('الافتراضي', 'Default') }})
                                </span>
                              }
                            </div>
                            <p class="text-xs sm:text-sm text-slate-700 leading-relaxed">
                              {{ addr.description }}
                              @if (addr.building) { · {{ addr.building }} }
                              @if (addr.floor) { · {{ i18n.pick('دور', 'Fl') }} {{ addr.floor }} }
                              @if (addr.apartment) { · {{ i18n.pick('شقة', 'Apt') }} {{ addr.apartment }} }
                            </p>
                            <p class="text-xs font-code font-semibold text-slate-500 ltr-num" dir="ltr">
                              {{ formatPhone(addr.contactPhone) }}
                            </p>
                          </div>
                        </label>
                      }
                    </div>
                  }

                  <!-- Inline Quick-Add Address Form -->
                  @if (quickAddOpen()) {
                    <div class="rounded-2xl border-2 border-light-primary/30 bg-[#FAF8F5] p-4 sm:p-5 space-y-4">
                      <div class="flex items-center justify-between gap-2">
                        <h3 class="text-sm font-headline font-bold text-slate-900">
                          {{
                            addresses().length === 0
                              ? i18n.pick('أضف عنوان التوصيل في نوى للمتابعة', 'Add your Nawa delivery address to continue')
                              : i18n.pick('إضافة عنوان توصيل جديد', 'Quick-Add Delivery Address')
                          }}
                        </h3>
                        @if (addresses().length > 0) {
                          <button
                            type="button"
                            (click)="quickAddOpen.set(false)"
                            class="text-xs font-label font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                          >
                            {{ i18n.dict().cancel }}
                          </button>
                        }
                      </div>

                      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label for="qa-label" class="nawly-label text-xs">
                            {{ i18n.pick('اسم العنوان', 'Label') }}
                          </label>
                          <input
                            id="qa-label"
                            type="text"
                            [(ngModel)]="newAddrLabel"
                            [placeholder]="i18n.pick('المنزل / العمل', 'Home / Work')"
                            class="nawly-input"
                          />
                        </div>

                        <div>
                          <label for="qa-area" class="nawly-label text-xs">
                            {{ i18n.pick('المنطقة في نوى', 'Nawa Area') }}
                          </label>
                          <select
                            id="qa-area"
                            [(ngModel)]="newAddrAreaId"
                            class="nawly-select"
                          >
                            <option value="" disabled>
                              {{ i18n.pick('— اختر المنطقة —', '— Choose area —') }}
                            </option>
                            @for (area of areas(); track area.id) {
                              <option [value]="area.id">
                                {{ i18n.pick(area.nameAr, area.name) }}
                              </option>
                            }
                          </select>
                        </div>
                      </div>

                      <div>
                        <label for="qa-desc" class="nawly-label text-xs">
                          {{ i18n.pick('العنوان التفصيلي وأقرب علامة مميزة', 'Street & Landmark') }}
                        </label>
                        <input
                          id="qa-desc"
                          type="text"
                          [(ngModel)]="newAddrDescription"
                          [placeholder]="i18n.pick('مثال: شارع المسجد الكبير بجوار مدرسة نوى', 'e.g. Grand Mosque St, near Nawa School')"
                          class="nawly-input"
                        />
                      </div>

                      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label for="qa-building" class="nawly-label text-xs">
                            {{ i18n.pick('المبنى / الدور / الشقة (اختياري)', 'Building / Floor (Optional)') }}
                          </label>
                          <input
                            id="qa-building"
                            type="text"
                            [(ngModel)]="newAddrBuilding"
                            [placeholder]="i18n.pick('مثال: عمارة 2 - الدور الثالث', 'e.g. Bldg 2, 3rd floor')"
                            class="nawly-input"
                          />
                        </div>

                        <div>
                          <label for="qa-phone" class="nawly-label text-xs">
                            {{ i18n.pick('رقم الموبايل المصري للتواصل', 'Contact Mobile Number') }}
                          </label>
                          <input
                            id="qa-phone"
                            type="tel"
                            dir="ltr"
                            [(ngModel)]="newAddrPhone"
                            placeholder="01012345678"
                            class="nawly-input font-code font-semibold ltr-num"
                          />
                        </div>
                      </div>

                      <div class="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          [disabled]="savingAddress() || !canSaveQuickAddress()"
                          (click)="onSaveQuickAddress()"
                          class="nawly-btn-primary text-xs sm:text-sm py-2.5 px-5"
                        >
                          <span class="material-symbols-outlined text-base" aria-hidden="true">save</span>
                          <span>
                            {{
                              savingAddress()
                                ? i18n.pick('جاري الحفظ...', 'Saving...')
                                : i18n.pick('حفظ واستخدام العنوان', 'Save & Use Address')
                            }}
                          </span>
                        </button>
                      </div>
                    </div>
                  }

                  <!-- Leave at door toggle -->
                  <label class="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      [(ngModel)]="leaveAtDoor"
                      class="w-5 h-5 accent-[#E84E0F] rounded cursor-pointer"
                    />
                    <div>
                      <p class="text-sm font-label font-bold text-slate-900">
                        {{ i18n.pick('اترك الطلب عند باب الشقة', 'Leave order at my door') }}
                      </p>
                      <p class="text-xs text-slate-500">
                        {{ i18n.pick('مفيد عند الدفع الإلكتروني أو عند انشغالك.', 'Courier will place the bag cleanly at your doorstep.') }}
                      </p>
                    </div>
                  </label>
                </section>
              }

              <!-- 3. Payment Method -->
              <section class="nawly-card p-5 sm:p-6 space-y-4">
                <div class="flex items-center gap-2.5">
                  <span class="material-symbols-outlined text-2xl text-light-primary" aria-hidden="true">payments</span>
                  <h2 class="text-lg font-headline font-bold text-slate-900">
                    {{ i18n.pick('طريقة الدفع', 'Payment Method') }}
                  </h2>
                </div>

                <div class="space-y-3">
                  <!-- Cash on Delivery (Primary Village Method) -->
                  <label
                    class="flex items-center justify-between gap-3 rounded-2xl border-2 p-4 cursor-pointer transition-all"
                    [class.border-light-primary]="paymentMethod() === 'Cash'"
                    [class.bg-light-primary-container/40]="paymentMethod() === 'Cash'"
                    [class.border-slate-200]="paymentMethod() !== 'Cash'"
                  >
                    <div class="flex items-center gap-3.5">
                      <input
                        type="radio"
                        name="paymentMethod"
                        value="Cash"
                        [checked]="paymentMethod() === 'Cash'"
                        (change)="setPaymentMethod('Cash')"
                        class="w-4 h-4 accent-[#E84E0F]"
                      />
                      <span class="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                        <span class="material-symbols-outlined text-xl" aria-hidden="true">payments</span>
                      </span>
                      <div>
                        <div class="flex flex-wrap items-center gap-2">
                          <span class="text-sm font-headline font-bold text-slate-900">
                            {{ i18n.pick('الدفع نقداً عند الاستلام (كاش)', 'Cash on Delivery (EGP)') }}
                          </span>
                          <span class="rounded-full bg-emerald-600 text-white px-2.5 py-0.5 text-[10px] font-label font-bold">
                            {{ i18n.pick('الأكثر استخداماً في نوى', 'Most Popular in Nawa') }}
                          </span>
                        </div>
                        <p class="text-xs text-slate-600">
                          {{ i18n.pick('ادفع نقداً بالجنيه المصري للكابتن عند استلام طلبك.', 'Pay in cash directly when you receive your order.') }}
                        </p>
                      </div>
                    </div>
                  </label>

                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <!-- Bank Card -->
                    <label
                      class="flex items-center gap-3 rounded-2xl border-2 p-4 cursor-pointer transition-all"
                      [class.border-light-primary]="paymentMethod() === 'Card'"
                      [class.bg-light-primary-container/40]="paymentMethod() === 'Card'"
                      [class.border-slate-200]="paymentMethod() !== 'Card'"
                    >
                      <input
                        type="radio"
                        name="paymentMethod"
                        value="Card"
                        [checked]="paymentMethod() === 'Card'"
                        (change)="setPaymentMethod('Card')"
                        class="w-4 h-4 accent-[#E84E0F]"
                      />
                      <span class="material-symbols-outlined text-2xl text-slate-700" aria-hidden="true">credit_card</span>
                      <div>
                        <p class="text-sm font-headline font-bold text-slate-900">
                          {{ i18n.pick('بطاقة بنكية / ميزة', 'Debit / Credit Card') }}
                        </p>
                        <p class="text-xs text-slate-500">Visa · Mastercard · Meeza</p>
                      </div>
                    </label>

                    <!-- Mobile Wallet -->
                    <label
                      class="flex items-center gap-3 rounded-2xl border-2 p-4 cursor-pointer transition-all"
                      [class.border-light-primary]="paymentMethod() === 'Wallet'"
                      [class.bg-light-primary-container/40]="paymentMethod() === 'Wallet'"
                      [class.border-slate-200]="paymentMethod() !== 'Wallet'"
                    >
                      <input
                        type="radio"
                        name="paymentMethod"
                        value="Wallet"
                        [checked]="paymentMethod() === 'Wallet'"
                        (change)="setPaymentMethod('Wallet')"
                        class="w-4 h-4 accent-[#E84E0F]"
                      />
                      <span class="material-symbols-outlined text-2xl text-slate-700" aria-hidden="true">account_balance_wallet</span>
                      <div>
                        <p class="text-sm font-headline font-bold text-slate-900">
                          {{ i18n.pick('محفظة إلكترونية', 'Mobile Wallet') }}
                        </p>
                        <p class="text-xs text-slate-500">Vodafone Cash · InstaPay Wallet</p>
                      </div>
                    </label>
                  </div>
                </div>
              </section>

              <!-- 4. Customer Note -->
              <section class="nawly-card p-5 sm:p-6 space-y-3">
                <label for="checkout-note" class="nawly-label flex items-center gap-2">
                  <span class="material-symbols-outlined text-xl text-light-primary" aria-hidden="true">edit_note</span>
                  <span>{{ i18n.pick('ملاحظات للمتجر أو المندوب (اختياري)', 'Order Note for Store / Courier (Optional)') }}</span>
                </label>
                <textarea
                  id="checkout-note"
                  rows="2"
                  maxlength="500"
                  [(ngModel)]="customerNote"
                  [placeholder]="
                    i18n.pick(
                      'مثال: بدون شطة، أو يرجى توفير فكة لـ 200 جنيه...',
                      'e.g. Extra napkins, or please bring change for EGP 200...'
                    )
                  "
                  class="nawly-textarea"
                ></textarea>
              </section>
            </div>

            <!-- Right Column (5/12): Coupon + Live Quote Receipt + Place Order CTA -->
            <aside class="lg:col-span-5 nawly-card p-5 sm:p-6 space-y-5 lg:sticky lg:top-24">
              <div class="flex items-center justify-between border-b border-slate-100 pb-4">
                <h2 class="text-lg font-headline font-bold text-slate-900">
                  {{ i18n.pick('فاتورة الطلب التفصيلية', 'Order Receipt') }}
                </h2>
                <span class="rounded-full bg-light-primary-container px-2.5 py-0.5 text-xs font-label font-bold text-light-primary">
                  <span class="ltr-num">{{ cartService.totalCount() }}</span>
                  {{ i18n.pick('أصناف', 'items') }}
                </span>
              </div>

              <!-- Compact Items Preview -->
              <ul class="max-h-48 overflow-y-auto divide-y divide-slate-100 text-xs space-y-2 pe-1">
                @for (item of activeCart.items; track item.id) {
                  <li class="pt-2 first:pt-0 flex items-start justify-between gap-2">
                    <div class="min-w-0">
                      <span class="font-code font-bold text-light-primary ltr-num">{{ item.quantity }}×</span>
                      <span class="font-label font-bold text-slate-800 mx-1">
                        {{ i18n.pick(item.productNameAr, item.productName) }}
                      </span>
                    </div>
                    <span class="font-code font-semibold text-slate-700 nawly-price shrink-0">
                      {{ i18n.formatEgp(item.lineTotal) }}
                    </span>
                  </li>
                }
              </ul>

              <!-- Coupon Code Input -->
              <div class="pt-3 border-t border-slate-100 space-y-2">
                <label for="coupon-input" class="text-xs font-label font-bold text-slate-700 block">
                  {{ i18n.pick('كود الخصم أو القسيمة', 'Promo / Coupon Code') }}
                </label>
                <div class="flex items-center gap-2">
                  <input
                    id="coupon-input"
                    type="text"
                    dir="ltr"
                    [(ngModel)]="couponInput"
                    [placeholder]="i18n.pick('مثال: NAWA20', 'e.g. NAWA20')"
                    class="nawly-input font-code font-bold uppercase text-sm min-h-[44px]"
                  />
                  @if (appliedCoupon()) {
                    <button
                      type="button"
                      (click)="onClearCoupon()"
                      class="nawly-btn-outline min-h-[44px] px-3.5 text-xs shrink-0"
                    >
                      {{ i18n.pick('إلغاء', 'Remove') }}
                    </button>
                  } @else {
                    <button
                      type="button"
                      [disabled]="!couponInput.trim() || loadingQuote()"
                      (click)="onApplyCoupon()"
                      class="nawly-btn-secondary min-h-[44px] px-4 text-xs shrink-0"
                    >
                      {{ i18n.pick('تطبيق', 'Apply') }}
                    </button>
                  }
                </div>

                @if (quote()?.couponApplied && quote()?.appliedCouponCode) {
                  <p class="text-xs font-label font-bold text-emerald-700 flex items-center gap-1">
                    <span class="material-symbols-outlined text-sm" aria-hidden="true">sell</span>
                    <span>
                      {{ i18n.pick('تم تطبيق الكوبون:', 'Coupon applied:') }}
                      <span class="font-code">{{ quote()?.appliedCouponCode }}</span>
                    </span>
                  </p>
                }
              </div>

              <!-- Live Quote Breakdown -->
              @if (loadingQuote()) {
                <div class="space-y-2.5 py-2">
                  <div class="nawly-skeleton h-5 w-full"></div>
                  <div class="nawly-skeleton h-5 w-4/5"></div>
                  <div class="nawly-skeleton h-10 w-full"></div>
                </div>
              } @else if (quote(); as q) {
                <dl class="space-y-2.5 text-sm border-t border-slate-100 pt-4">
                  <div class="flex items-center justify-between text-slate-600">
                    <dt>{{ i18n.pick('إجمالي الأصناف', 'Subtotal') }}</dt>
                    <dd class="font-semibold text-slate-900 nawly-price">{{ i18n.formatEgp(q.subtotal) }}</dd>
                  </div>

                  <div class="flex items-center justify-between text-slate-600">
                    <dt>{{ i18n.pick('رسوم التوصيل', 'Delivery Fee') }}</dt>
                    <dd class="font-semibold text-slate-900 nawly-price">
                      @if (q.deliveryFee === 0) {
                        <span class="text-emerald-700 font-bold">{{ i18n.pick('مجاناً', 'Free') }}</span>
                      } @else {
                        {{ i18n.formatEgp(q.deliveryFee) }}
                      }
                    </dd>
                  </div>

                  @if (q.serviceFee > 0) {
                    <div class="flex items-center justify-between text-slate-600">
                      <dt>{{ i18n.pick('رسوم الخدمة', 'Service Fee') }}</dt>
                      <dd class="font-semibold text-slate-900 nawly-price">{{ i18n.formatEgp(q.serviceFee) }}</dd>
                    </div>
                  }

                  @if (q.taxAmount > 0) {
                    <div class="flex items-center justify-between text-slate-600">
                      <dt>{{ i18n.pick('الضريبة', 'Tax') }}</dt>
                      <dd class="font-semibold text-slate-900 nawly-price">{{ i18n.formatEgp(q.taxAmount) }}</dd>
                    </div>
                  }

                  @if (q.discountAmount > 0) {
                    <div class="flex items-center justify-between text-emerald-700 font-bold">
                      <dt>{{ i18n.pick('قيمة الخصم', 'Discount') }}</dt>
                      <dd class="nawly-price">- {{ i18n.formatEgp(q.discountAmount) }}</dd>
                    </div>
                  }

                  @if (q.cashRounding !== 0) {
                    <div class="flex items-center justify-between text-slate-500 text-xs">
                      <dt>{{ i18n.pick('تقريب العملة النقدية', 'Cash Rounding') }}</dt>
                      <dd class="nawly-price">{{ i18n.formatEgp(q.cashRounding) }}</dd>
                    </div>
                  }

                  <div class="flex items-center justify-between border-t border-slate-200 pt-3 text-base">
                    <dt class="font-headline font-bold text-slate-900">
                      {{ i18n.pick('الإجمالي المطلوب دفعه', 'Total Amount') }}
                    </dt>
                    <dd class="text-xl font-headline font-extrabold text-light-primary nawly-price">
                      {{ i18n.formatEgp(q.total) }}
                    </dd>
                  </div>
                </dl>

                @if (q.estimatedMinutes > 0) {
                  <div class="rounded-xl bg-[#FAF8F5] border border-slate-200 px-3.5 py-2.5 flex items-center justify-between text-xs">
                    <span class="text-slate-600 inline-flex items-center gap-1.5 font-label font-semibold">
                      <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">schedule</span>
                      <span>{{ i18n.pick('الوقت المتوقع للوصول', 'Estimated Time') }}</span>
                    </span>
                    <span class="font-code font-bold text-slate-900">
                      ~<span class="ltr-num">{{ q.estimatedMinutes }}</span>
                      {{ i18n.pick('دقيقة', 'min') }}
                    </span>
                  </div>
                }

                @if (q.violations && q.violations.length > 0) {
                  <div class="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 space-y-1.5" role="alert">
                    @for (v of q.violations; track v.code + v.message) {
                      <p class="text-xs font-label font-bold text-rose-800 flex items-start gap-1.5">
                        <span class="material-symbols-outlined text-base shrink-0" aria-hidden="true">warning</span>
                        <span>{{ v.message }}</span>
                      </p>
                    }
                  </div>
                }
              }

              @if (quoteError()) {
                <div class="nawly-banner-error text-xs">
                  <span class="material-symbols-outlined text-base shrink-0" aria-hidden="true">error</span>
                  <span>{{ quoteError() }}</span>
                </div>
              }

              <!-- Confirm & Place Order CTA -->
              <button
                type="button"
                [disabled]="!canPlaceOrder()"
                (click)="onPlaceOrder()"
                class="nawly-btn-primary w-full py-3.5 text-base"
              >
                <span class="material-symbols-outlined text-xl" aria-hidden="true">check_circle</span>
                <span>
                  {{
                    placingOrder()
                      ? i18n.pick('جاري تأكيد وإرسال الطلب...', 'Placing your order...')
                      : i18n.pick('تأكيد وإرسال الطلب الآن', 'Confirm & Place Order')
                  }}
                </span>
              </button>

              @if (fulfilmentType() === 'Delivery' && !selectedAddressId()) {
                <p class="text-center text-xs font-label font-semibold text-amber-800">
                  {{ i18n.pick('يرجى اختيار أو حفظ عنوان التوصيل أولاً.', 'Please select or save a delivery address above.') }}
                </p>
              }
            </aside>
          </div>
        }
      </div>
    </nawly-app-shell-public>
  `,
})
export class CustomerCheckoutComponent implements OnInit, OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly cartService = inject(CartService);
  private readonly customerApi = inject(CustomerApiService);
  private readonly discovery = inject(DiscoveryService);
  private readonly areaSelection = inject(AreaSelectionService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  protected readonly initializing = signal(true);
  protected readonly addresses = signal<AddressDto[]>([]);
  protected readonly areas = signal<AreaDto[]>([]);
  protected readonly fulfilmentType = signal<FulfilmentType>('Delivery');
  protected readonly selectedAddressId = signal<string | null>(null);
  protected readonly paymentMethod = signal<PaymentMethod>('Cash');
  protected readonly appliedCoupon = signal<string | null>(null);

  protected readonly quickAddOpen = signal(false);
  protected readonly savingAddress = signal(false);

  protected readonly quote = signal<CartQuoteResponseDto | null>(null);
  protected readonly loadingQuote = signal(false);
  protected readonly quoteError = signal<string | null>(null);
  protected readonly placingOrder = signal(false);
  protected readonly errorBanner = signal<string | null>(null);

  protected couponInput = '';
  protected customerNote = '';
  protected leaveAtDoor = false;

  // Quick-add address fields
  protected newAddrLabel = '';
  protected newAddrAreaId = '';
  protected newAddrDescription = '';
  protected newAddrBuilding = '';
  protected newAddrPhone = '';

  private quoteSub: Subscription | null = null;
  private readonly idempotencyKey = this.generateKey();

  protected readonly isPickupOnlyStore = computed(
    () => this.cartService.storeMeta()?.deliveryMode === 'PickupOnly',
  );

  constructor() {
    effect(() => {
      if (this.isPickupOnlyStore() && this.fulfilmentType() !== 'Pickup') {
        this.fulfilmentType.set('Pickup');
        this.refreshQuote();
      }
    });
  }

  ngOnInit(): void {
    this.newAddrLabel = this.i18n.pick('المنزل', 'Home');

    this.discovery.getAreas().subscribe({
      next: (list) => {
        const active = list.filter((a) => a.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
        this.areas.set(active);
        const preferred = this.areaSelection.selectedAreaId();
        if (!this.newAddrAreaId) {
          this.newAddrAreaId =
            preferred && active.some((a) => a.id === preferred)
              ? preferred
              : (active[0]?.id ?? '');
        }
      },
      error: () => {},
    });

    this.auth.getProfile().subscribe({
      next: (profile) => {
        if (!this.newAddrPhone) {
          this.newAddrPhone = formatLocalEgyptianPhone(profile.phoneNumber).replace(/\s+/g, '');
        }
      },
      error: () => {},
    });

    // Ensure guest cart is merged (or server cart loaded) and addresses fetched
    this.cartService.mergeGuestCartIfNeeded().subscribe({
      next: () => {
        this.loadAddressesAndQuote();
      },
      error: () => {
        this.loadAddressesAndQuote();
      },
    });
  }

  ngOnDestroy(): void {
    this.quoteSub?.unsubscribe();
  }

  private loadAddressesAndQuote(): void {
    this.customerApi
      .getAddresses()
      .pipe(finalize(() => this.initializing.set(false)))
      .subscribe({
        next: (rows) => {
          const sorted = [...(rows ?? [])].sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
          this.addresses.set(sorted);

          if (this.isPickupOnlyStore()) {
            this.fulfilmentType.set('Pickup');
          }

          if (sorted.length > 0) {
            this.selectedAddressId.set(sorted[0].id);
            this.quickAddOpen.set(false);
          } else if (this.fulfilmentType() === 'Delivery') {
            this.quickAddOpen.set(true);
          }

          this.refreshQuote();
        },
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
          this.refreshQuote();
        },
      });
  }

  protected setFulfilment(mode: FulfilmentType): void {
    if (mode === 'Delivery' && this.isPickupOnlyStore()) return;
    if (this.fulfilmentType() === mode) return;
    this.fulfilmentType.set(mode);
    if (mode === 'Delivery' && this.addresses().length === 0) {
      this.quickAddOpen.set(true);
    }
    this.refreshQuote();
  }

  protected onSelectAddress(addressId: string): void {
    if (this.selectedAddressId() === addressId) return;
    this.selectedAddressId.set(addressId);
    this.refreshQuote();
  }

  protected setPaymentMethod(method: PaymentMethod): void {
    if (this.paymentMethod() === method) return;
    this.paymentMethod.set(method);
    this.refreshQuote();
  }

  protected onApplyCoupon(): void {
    const code = this.couponInput.trim();
    if (!code) return;
    this.appliedCoupon.set(code);
    this.refreshQuote();
  }

  protected onClearCoupon(): void {
    this.couponInput = '';
    this.appliedCoupon.set(null);
    this.refreshQuote();
  }

  protected openQuickAddAddress(): void {
    if (!this.newAddrLabel.trim()) {
      this.newAddrLabel = this.i18n.pick('المنزل', 'Home');
    }
    if (!this.newAddrAreaId && this.areas().length > 0) {
      this.newAddrAreaId = this.areas()[0].id;
    }
    this.quickAddOpen.set(true);
  }

  protected canSaveQuickAddress(): boolean {
    return Boolean(
      this.newAddrLabel.trim() &&
        this.newAddrAreaId &&
        this.newAddrDescription.trim() &&
        normalizeEgyptianMobile(this.newAddrPhone),
    );
  }

  protected onSaveQuickAddress(): void {
    const normalizedPhone = normalizeEgyptianMobile(this.newAddrPhone);
    if (!this.canSaveQuickAddress() || !normalizedPhone || this.savingAddress()) {
      return;
    }

    this.savingAddress.set(true);
    this.errorBanner.set(null);

    this.customerApi
      .createAddress({
        label: this.newAddrLabel.trim(),
        areaId: this.newAddrAreaId,
        description: this.newAddrDescription.trim(),
        building: this.newAddrBuilding.trim() || null,
        contactPhone: normalizedPhone,
        isDefault: this.addresses().length === 0,
      })
      .pipe(finalize(() => this.savingAddress.set(false)))
      .subscribe({
        next: (created) => {
          this.addresses.update((prev) => [created, ...prev]);
          this.selectedAddressId.set(created.id);
          this.quickAddOpen.set(false);
          this.newAddrDescription = '';
          this.newAddrBuilding = '';
          this.toast.success(
            this.i18n.pick('تم حفظ عنوان التوصيل واختياره.', 'Delivery address saved and selected.'),
          );
          this.refreshQuote();
        },
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected refreshQuote(): void {
    if (this.cartService.isEmpty()) {
      this.quote.set(null);
      return;
    }

    const fulfilment = this.fulfilmentType();
    const addrId = fulfilment === 'Delivery' ? this.selectedAddressId() : null;

    if (fulfilment === 'Delivery' && !addrId) {
      this.quote.set(null);
      return;
    }

    this.quoteSub?.unsubscribe();
    this.loadingQuote.set(true);
    this.quoteError.set(null);

    this.quoteSub = this.customerApi
      .quoteCart({
        addressId: addrId,
        fulfilmentType: fulfilment,
        paymentMethod: this.paymentMethod(),
        couponCode: this.appliedCoupon(),
      })
      .pipe(finalize(() => this.loadingQuote.set(false)))
      .subscribe({
        next: (res) => {
          this.quote.set(res);
        },
        error: (err: unknown) => {
          this.quoteError.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected canPlaceOrder(): boolean {
    if (this.placingOrder() || this.loadingQuote() || this.cartService.isEmpty()) {
      return false;
    }
    if (this.fulfilmentType() === 'Delivery' && !this.selectedAddressId()) {
      return false;
    }
    const q = this.quote();
    if (q && !q.isValid) {
      return false;
    }
    return true;
  }

  protected onPlaceOrder(): void {
    if (!this.canPlaceOrder()) return;

    this.placingOrder.set(true);
    this.errorBanner.set(null);

    const fulfilment = this.fulfilmentType();
    const q = this.quote();
    const couponToUse = q?.couponApplied ? q.appliedCouponCode : this.appliedCoupon();

    this.customerApi
      .placeOrder(
        {
          addressId: fulfilment === 'Delivery' ? this.selectedAddressId() : null,
          fulfilmentType: fulfilment,
          paymentMethod: this.paymentMethod(),
          couponCode: couponToUse || null,
          customerNote: this.customerNote.trim() || null,
          leaveAtDoor: fulfilment === 'Delivery' ? this.leaveAtDoor : false,
          idempotencyKey: this.idempotencyKey,
        },
        this.idempotencyKey,
      )
      .pipe(finalize(() => this.placingOrder.set(false)))
      .subscribe({
        next: (order) => {
          this.cartService.refreshCart().subscribe({ error: () => {} });
          this.toast.success(
            this.i18n.pick(
              `تم استلام طلبك #${order.orderNumber} بنجاح!`,
              `Order #${order.orderNumber} placed successfully!`,
            ),
          );

          if (order.status === 'PendingPayment') {
            void this.router.navigate(['/orders', order.id, 'payment']);
          } else {
            void this.router.navigate(['/orders', order.id]);
          }
        },
        error: (err: unknown) => {
          this.errorBanner.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected formatPhone(raw: string): string {
    return formatLocalEgyptianPhone(raw);
  }

  private generateKey(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}
