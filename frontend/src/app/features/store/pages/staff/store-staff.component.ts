import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import {
  AddStoreStaffDto,
  StoreDetailsDto,
  StoreRole,
  StoreStaffDto,
} from '../../../../core/models/api.models';
import { StorePortalService } from '../../../../core/services/store-portal.service';
import { ToastService } from '../../../../core/services/toast.service';
import { normalizeEgyptianMobile } from '../../../../core/utils/phone.util';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyStoreShellComponent } from '../../components/store-shell/nawly-store-shell.component';

@Component({
  selector: 'nawly-store-staff',
  standalone: true,
  imports: [FormsModule, RouterLink, NawlyStoreShellComponent],
  template: `
    <nawly-store-shell [store]="store()">
      <div class="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <a
              routerLink="/store/settings"
              class="inline-flex items-center gap-1.5 text-xs font-label font-bold text-slate-500 hover:text-light-primary mb-2"
            >
              <span class="material-symbols-outlined text-base" aria-hidden="true">
                {{ i18n.isRtl() ? 'arrow_forward' : 'arrow_back' }}
              </span>
              <span>{{ i18n.pick('العودة للإعدادات', 'Back to Settings') }}</span>
            </a>
            <h1 class="text-2xl sm:text-3xl font-headline font-bold text-slate-900">
              {{ i18n.pick('موظفو المتجر والصلاحيات', 'Store Staff & Access') }}
            </h1>
            <p class="text-sm text-slate-600 mt-1">
              {{
                i18n.pick(
                  'أضف مديرين أو مسؤولي استقبال الطلبات لإدارة متجرك على نوى.',
                  'Add store managers or order handlers to help operate your storefront.'
                )
              }}
            </p>
          </div>
        </div>

        @if (apiError(); as err) {
          <div class="nawly-card p-6 space-y-4">
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
              <span>{{ err.message }}</span>
            </div>
            <button type="button" class="nawly-btn-primary" (click)="loadAll()">
              {{ i18n.dict().retry }}
            </button>
          </div>
        } @else if (loading()) {
          <div class="nawly-card p-6 space-y-3">
            <div class="nawly-skeleton h-16 w-full"></div>
            <div class="nawly-skeleton h-16 w-full"></div>
          </div>
        } @else {
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <!-- Staff Directory (7/12) -->
            <section class="lg:col-span-7 nawly-card p-6 space-y-4">
              <div class="flex items-center justify-between pb-3 border-b border-slate-100">
                <h2 class="text-lg font-headline font-bold text-slate-900">
                  {{ i18n.pick('أعضاء الفريق الحاليين', 'Current Team Members') }}
                </h2>
                <span class="px-2.5 py-0.5 rounded-full bg-light-primary-container text-light-primary text-xs font-code font-bold ltr-num">
                  {{ staff().length }}
                </span>
              </div>

              @if (staff().length === 0) {
                <p class="py-8 text-center text-sm text-slate-500">
                  {{ i18n.pick('لا يوجد موظفون مسجلون حالياً.', 'No staff members assigned yet.') }}
                </p>
              } @else {
                <ul class="divide-y divide-slate-100">
                  @for (member of staff(); track member.userId) {
                    <li class="py-4 flex flex-wrap items-center justify-between gap-3">
                      <div class="flex items-center gap-3 min-w-0">
                        <div class="w-11 h-11 rounded-xl bg-slate-100 text-slate-800 font-headline font-bold flex items-center justify-center shrink-0">
                          {{ member.fullName.charAt(0).toUpperCase() || 'م' }}
                        </div>
                        <div class="min-w-0">
                          <div class="flex flex-wrap items-center gap-2">
                            <p class="font-headline font-bold text-slate-900 truncate">{{ member.fullName }}</p>
                            <span
                              class="px-2.5 py-0.5 rounded-full text-[11px] font-label font-bold border"
                              [class.bg-amber-50]="member.storeRole === 'Owner'"
                              [class.text-amber-900]="member.storeRole === 'Owner'"
                              [class.border-amber-200]="member.storeRole === 'Owner'"
                              [class.bg-sky-50]="member.storeRole === 'Manager'"
                              [class.text-sky-800]="member.storeRole === 'Manager'"
                              [class.border-sky-200]="member.storeRole === 'Manager'"
                              [class.bg-slate-100]="member.storeRole === 'OrderHandler'"
                              [class.text-slate-700]="member.storeRole === 'OrderHandler'"
                              [class.border-slate-200]="member.storeRole === 'OrderHandler'"
                            >
                              {{ roleLabel(member.storeRole) }}
                            </span>
                          </div>
                          <p class="text-xs font-code text-slate-500 ltr-num mt-0.5" dir="ltr">
                            {{ member.phoneNumber }}
                          </p>
                        </div>
                      </div>

                      @if (member.storeRole !== 'Owner') {
                        <button
                          type="button"
                          [disabled]="removingId() === member.userId"
                          (click)="removeMember(member)"
                          class="min-h-[40px] px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-label font-bold cursor-pointer disabled:opacity-50"
                        >
                          {{ removingId() === member.userId ? i18n.dict().loading : i18n.pick('إزالة', 'Remove') }}
                        </button>
                      }
                    </li>
                  }
                </ul>
              }
            </section>

            <!-- Add Staff Form (5/12) -->
            <section class="lg:col-span-5 nawly-card p-6 space-y-4">
              <h2 class="text-lg font-headline font-bold text-slate-900 pb-3 border-b border-slate-100">
                {{ i18n.pick('إضافة موظف جديد', 'Add Team Member') }}
              </h2>

              @if (formError()) {
                <div class="nawly-banner-error" role="alert">
                  <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
                  <span>{{ formError() }}</span>
                </div>
              }

              <form (ngSubmit)="addMember()" class="space-y-4">
                <div>
                  <label for="staff-name" class="nawly-label">{{ i18n.pick('الاسم الكامل', 'Full Name') }}</label>
                  <input id="staff-name" name="fullName" type="text" required [(ngModel)]="fullName" class="nawly-input" />
                </div>

                <div>
                  <label for="staff-phone" class="nawly-label">{{ i18n.pick('رقم الموبايل المصري', 'Mobile Number') }}</label>
                  <input id="staff-phone" name="phoneNumber" type="tel" required [(ngModel)]="phoneNumber" placeholder="010XXXXXXXX" class="nawly-input ltr-num" dir="ltr" />
                </div>

                <div>
                  <label for="staff-pass" class="nawly-label">{{ i18n.pick('كلمة مرور مبدئية (للموظف الجديد)', 'Initial Password') }}</label>
                  <input id="staff-pass" name="password" type="password" required [(ngModel)]="password" [placeholder]="i18n.pick('8 أحرف على الأقل', 'At least 8 characters')" class="nawly-input" />
                </div>

                <div>
                  <label for="staff-role" class="nawly-label">{{ i18n.pick('الصلاحية', 'Store Role') }}</label>
                  <select id="staff-role" name="storeRole" [(ngModel)]="storeRole" class="nawly-select">
                    <option value="Manager">{{ i18n.pick('مدير متجر (كامل الصلاحيات عدا الملكية)', 'Store Manager') }}</option>
                    <option value="OrderHandler">{{ i18n.pick('مسؤول طلبات (استقبال وتجهيز فقط)', 'Order Handler') }}</option>
                  </select>
                </div>

                <button type="submit" [disabled]="adding()" class="nawly-btn-primary w-full">
                  <span class="material-symbols-outlined text-lg" aria-hidden="true">person_add</span>
                  <span>{{ adding() ? i18n.pick('جاري الإضافة...', 'Adding...') : i18n.pick('إضافة إلى الفريق', 'Add Staff Member') }}</span>
                </button>
              </form>
            </section>
          </div>
        }
      </div>
    </nawly-store-shell>
  `,
})
export class StoreStaffComponent implements OnInit {
  private readonly storePortal = inject(StorePortalService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly store = signal<StoreDetailsDto | null>(null);
  protected readonly staff = signal<StoreStaffDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly adding = signal(false);
  protected readonly removingId = signal<string | null>(null);
  protected readonly apiError = signal<ParsedApiError | null>(null);
  protected readonly formError = signal<string | null>(null);

  protected fullName = '';
  protected phoneNumber = '';
  protected password = '';
  protected storeRole: StoreRole = 'OrderHandler';

  ngOnInit(): void {
    this.loadAll();
  }

  protected loadAll(): void {
    this.loading.set(true);
    this.apiError.set(null);

    forkJoin({
      settings: this.storePortal.getSettings().pipe(catchError(() => of(null))),
      staff: this.storePortal.getStaff(),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ settings, staff }) => {
          if (settings) this.store.set(settings);
          this.staff.set(staff ?? []);
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  protected roleLabel(role: StoreRole): string {
    switch (role) {
      case 'Owner':
        return this.i18n.pick('المالك', 'Owner');
      case 'Manager':
        return this.i18n.pick('مدير متجر', 'Manager');
      case 'OrderHandler':
        return this.i18n.pick('مسؤول طلبات', 'Order Handler');
    }
  }

  protected addMember(): void {
    this.formError.set(null);
    const normalizedPhone = normalizeEgyptianMobile(this.phoneNumber);
    if (!normalizedPhone) {
      this.formError.set(
        this.i18n.pick('أدخل رقم موبايل مصري صحيح.', 'Enter a valid Egyptian mobile number.'),
      );
      return;
    }
    if (!this.fullName.trim() || this.password.trim().length < 8) {
      this.formError.set(
        this.i18n.pick(
          'أدخل الاسم وكلمة مرور لا تقل عن 8 أحرف.',
          'Enter full name and password of at least 8 characters.',
        ),
      );
      return;
    }

    const dto: AddStoreStaffDto = {
      fullName: this.fullName.trim(),
      phoneNumber: normalizedPhone,
      password: this.password,
      storeRole: this.storeRole,
    };

    this.adding.set(true);
    this.storePortal
      .addStaff(dto)
      .pipe(finalize(() => this.adding.set(false)))
      .subscribe({
        next: (created) => {
          this.staff.update((list) => [...list, created]);
          this.fullName = '';
          this.phoneNumber = '';
          this.password = '';
          this.toast.success(this.i18n.pick('تمت إضافة الموظف بنجاح.', 'Staff member added.'));
        },
        error: (err: unknown) => {
          this.formError.set(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected removeMember(member: StoreStaffDto): void {
    this.removingId.set(member.userId);
    this.storePortal
      .removeStaff(member.userId)
      .pipe(finalize(() => this.removingId.set(null)))
      .subscribe({
        next: () => {
          this.staff.update((list) => list.filter((s) => s.userId !== member.userId));
          this.toast.info(this.i18n.pick('تمت إزالة الموظف من المتجر.', 'Staff member removed.'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }
}
