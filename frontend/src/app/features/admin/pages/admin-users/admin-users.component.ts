import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { AdminUserDto, RoleName, UserStatus } from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';
import { formatDateTime, roleLabel, userStatusMeta } from '../../utils/admin-format.util';

const ALL_ROLES: readonly RoleName[] = [
  'Customer',
  'StoreOwner',
  'StoreStaff',
  'Courier',
  'AdminSuper',
  'AdminOperations',
  'AdminFinance',
  'AdminSupport',
];

const USER_STATUSES: readonly UserStatus[] = [
  'Active',
  'Suspended',
  'PendingVerification',
  'PendingDeletion',
  'Deleted',
];

@Component({
  selector: 'nawly-admin-users',
  standalone: true,
  imports: [FormsModule, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="دليل المستخدمين والصلاحيات"
      titleEn="Customer & Staff Directory"
      subtitleAr="البحث عن العملاء والتجار والمناديب وموظفي الإدارة، وإيقاف أو إعادة تفعيل الحسابات."
      subtitleEn="Search platform accounts by role or status, suspend abusive accounts with audit reasons, or reactivate users."
    >
      <button
        shellActions
        type="button"
        class="nawly-btn-outline"
        [disabled]="loading()"
        (click)="loadUsers()"
      >
        <span class="material-symbols-outlined text-lg" aria-hidden="true">refresh</span>
        <span>{{ i18n.pick('تحديث', 'Refresh') }}</span>
      </button>

      <!-- Filters -->
      <section class="nawly-card p-4 sm:p-5">
        <form (ngSubmit)="applyFilters()" class="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div class="md:col-span-5">
            <label for="userSearch" class="nawly-label">
              {{ i18n.pick('بحث بالاسم أو الهاتف أو البريد', 'Search name, phone, or email') }}
            </label>
            <input
              id="userSearch"
              name="userSearch"
              type="search"
              class="nawly-input"
              [(ngModel)]="searchQuery"
              [placeholder]="i18n.pick('مثال: أحمد أو 010...', 'e.g. Ahmed or 010...')"
            />
          </div>

          <div class="md:col-span-3">
            <label for="roleFilter" class="nawly-label">
              {{ i18n.pick('الدور / الصلاحية', 'Role') }}
            </label>
            <select
              id="roleFilter"
              name="roleFilter"
              class="nawly-select"
              [(ngModel)]="roleFilter"
              (ngModelChange)="applyFilters()"
            >
              <option value="">{{ i18n.pick('جميع الأدوار', 'All Roles') }}</option>
              @for (r of roles; track r) {
                <option [value]="r">{{ fmtRole(r) }}</option>
              }
            </select>
          </div>

          <div class="md:col-span-2">
            <label for="userStatusFilter" class="nawly-label">
              {{ i18n.pick('الحالة', 'Status') }}
            </label>
            <select
              id="userStatusFilter"
              name="userStatusFilter"
              class="nawly-select"
              [(ngModel)]="statusFilter"
              (ngModelChange)="applyFilters()"
            >
              <option value="">{{ i18n.pick('الكل', 'All') }}</option>
              @for (st of statuses; track st) {
                <option [value]="st">{{ i18n.pick(uBadge(st).ar, uBadge(st).en) }}</option>
              }
            </select>
          </div>

          <div class="md:col-span-2">
            <button type="submit" class="nawly-btn-primary w-full">
              <span class="material-symbols-outlined text-lg" aria-hidden="true">search</span>
              <span>{{ i18n.pick('بحث', 'Search') }}</span>
            </button>
          </div>
        </form>
      </section>

      @if (loading()) {
        <div class="space-y-3">
          @for (n of [1, 2, 3, 4, 5]; track n) {
            <div class="nawly-skeleton h-20 w-full rounded-2xl"></div>
          }
        </div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-card p-6 space-y-4">
          <div class="nawly-banner-error" role="alert">
            <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
            <span>{{ err }}</span>
          </div>
          <button type="button" class="nawly-btn-primary" (click)="loadUsers()">
            {{ i18n.dict().retry }}
          </button>
        </div>
      } @else if (users().length === 0) {
        <div class="nawly-card p-10 text-center space-y-2">
          <span class="material-symbols-outlined text-4xl text-slate-400" aria-hidden="true">group</span>
          <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
            {{ i18n.pick('لا يوجد مستخدمون مطابقون', 'No matching users found') }}
          </h3>
        </div>
      } @else {
        <div class="nawly-card overflow-hidden">
          <div class="overflow-x-auto">
            <table class="w-full text-sm text-start border-collapse">
              <thead class="bg-slate-50 border-b border-slate-200 text-xs font-label font-bold text-slate-600">
                <tr>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('المستخدم', 'User') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الأدوار', 'Roles') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('الحالة', 'Status') }}</th>
                  <th class="py-3.5 px-4 text-start">{{ i18n.pick('تاريخ التسجيل / آخر دخول', 'Created / Last Login') }}</th>
                  <th class="py-3.5 px-4 text-end">{{ i18n.pick('إجراء', 'Actions') }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                @for (u of users(); track u.id) {
                  <tr class="hover:bg-slate-50/70 transition-colors">
                    <td class="py-3.5 px-4">
                      <p class="font-bold text-[#0F1D33]">{{ u.fullName }}</p>
                      <p class="text-xs font-code text-slate-600 ltr-num">{{ u.phoneNumber }}</p>
                      @if (u.email) {
                        <p class="text-xs text-slate-500 ltr-num">{{ u.email }}</p>
                      }
                    </td>
                    <td class="py-3.5 px-4">
                      <div class="flex flex-wrap gap-1">
                        @for (r of u.roles; track r) {
                          <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-xs font-semibold">
                            {{ fmtRole(r) }}
                          </span>
                        }
                      </div>
                    </td>
                    <td class="py-3.5 px-4">
                      <span
                        class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-label font-bold border"
                        [class]="uBadge(u.status).classes"
                      >
                        {{ i18n.pick(uBadge(u.status).ar, uBadge(u.status).en) }}
                      </span>
                    </td>
                    <td class="py-3.5 px-4 text-xs text-slate-600 ltr-num">
                      <div>{{ fmtDate(u.createdAt) }}</div>
                      @if (u.lastLoginAt) {
                        <div class="text-slate-400">{{ fmtDate(u.lastLoginAt) }}</div>
                      }
                    </td>
                    <td class="py-3.5 px-4 text-end">
                      @if (u.status === 'Suspended') {
                        <button
                          type="button"
                          class="nawly-btn-primary !min-h-[38px] !py-1.5 !px-3.5 !text-xs"
                          [disabled]="processingUserId() === u.id"
                          (click)="activate(u.id)"
                        >
                          {{ i18n.pick('تفعيل الحساب', 'Activate') }}
                        </button>
                      } @else if (u.status === 'Active') {
                        <button
                          type="button"
                          class="nawly-btn-outline !min-h-[38px] !py-1.5 !px-3.5 !text-xs !text-rose-700 !border-rose-200"
                          [disabled]="processingUserId() === u.id"
                          (click)="openSuspend(u.id)"
                        >
                          {{ i18n.pick('إيقاف مؤقت', 'Suspend') }}
                        </button>
                      }
                    </td>
                  </tr>

                  @if (suspendingUserId() === u.id) {
                    <tr class="bg-rose-50/50">
                      <td colspan="5" class="p-4">
                        <form (ngSubmit)="confirmSuspend(u.id)" class="flex flex-col sm:flex-row gap-3 items-end">
                          <div class="flex-1 w-full">
                            <label [for]="'suspReason-' + u.id" class="nawly-label !text-xs">
                              {{ i18n.pick('سبب إيقاف حساب ' + u.fullName, 'Suspension reason for ' + u.fullName) }}
                            </label>
                            <input
                              [id]="'suspReason-' + u.id"
                              name="suspendReason"
                              type="text"
                              class="nawly-input !min-h-[42px]"
                              [(ngModel)]="suspendReason"
                              required
                              [placeholder]="i18n.pick('اكتب سبب الإيقاف لسجل التدقيق...', 'Required audit reason...')"
                            />
                          </div>
                          <div class="flex gap-2 shrink-0">
                            <button
                              type="submit"
                              class="min-h-[42px] px-4 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer disabled:opacity-55"
                              [disabled]="processingUserId() === u.id || !suspendReason.trim()"
                            >
                              {{ i18n.pick('تأكيد الإيقاف', 'Confirm Suspend') }}
                            </button>
                            <button
                              type="button"
                              class="nawly-btn-outline !min-h-[42px] !py-1.5 !px-3 !text-xs"
                              (click)="suspendingUserId.set(null)"
                            >
                              {{ i18n.dict().cancel }}
                            </button>
                          </div>
                        </form>
                      </td>
                    </tr>
                  }
                }
              </tbody>
            </table>
          </div>

          <div class="px-4 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span>
              {{ i18n.pick('إجمالي المستخدمين:', 'Total users:') }}
              <strong class="ltr-num text-[#0F1D33]">{{ totalCount() }}</strong>
              — {{ i18n.pick('صفحة', 'Page') }} <strong class="ltr-num">{{ pageIndex() }}</strong> / <strong class="ltr-num">{{ totalPages() }}</strong>
            </span>
            <div class="flex gap-2">
              <button
                type="button"
                class="nawly-btn-outline !min-h-[38px] !py-1.5 !px-3 !text-xs"
                [disabled]="pageIndex() <= 1 || loading()"
                (click)="goPage(pageIndex() - 1)"
              >
                {{ i18n.dict().back }}
              </button>
              <button
                type="button"
                class="nawly-btn-outline !min-h-[38px] !py-1.5 !px-3 !text-xs"
                [disabled]="pageIndex() >= totalPages() || loading()"
                (click)="goPage(pageIndex() + 1)"
              >
                {{ i18n.dict().next }}
              </button>
            </div>
          </div>
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminUsersComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly adminApi = inject(AdminApiService);
  private readonly toast = inject(ToastService);

  protected readonly roles = ALL_ROLES;
  protected readonly statuses = USER_STATUSES;
  protected readonly uBadge = userStatusMeta;

  protected searchQuery = '';
  protected roleFilter: RoleName | '' = '';
  protected statusFilter: UserStatus | '' = '';

  protected readonly pageIndex = signal(1);
  protected readonly pageSize = 20;
  protected readonly totalCount = signal(0);
  protected readonly users = signal<AdminUserDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly errorMsg = signal<string | null>(null);

  protected readonly processingUserId = signal<string | null>(null);
  protected readonly suspendingUserId = signal<string | null>(null);
  protected suspendReason = '';

  protected readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.totalCount() / this.pageSize)),
  );

  ngOnInit(): void {
    this.loadUsers();
  }

  protected fmtRole(role: RoleName): string {
    return roleLabel(role, this.i18n.locale());
  }

  protected fmtDate(iso: string | null | undefined): string {
    return formatDateTime(iso, this.i18n.locale());
  }

  protected applyFilters(): void {
    this.pageIndex.set(1);
    this.loadUsers();
  }

  protected goPage(page: number): void {
    this.pageIndex.set(page);
    this.loadUsers();
  }

  protected loadUsers(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getUsers({
        search: this.searchQuery || null,
        role: this.roleFilter || null,
        status: this.statusFilter || null,
        pageIndex: this.pageIndex(),
        pageSize: this.pageSize,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => {
          this.users.set(res.data ?? []);
          this.totalCount.set(res.totalCount ?? 0);
        },
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected openSuspend(userId: string): void {
    this.suspendingUserId.set(userId);
    this.suspendReason = '';
  }

  protected confirmSuspend(userId: string): void {
    if (!this.suspendReason.trim()) return;
    this.processingUserId.set(userId);
    this.adminApi
      .suspendUser(userId, this.suspendReason.trim())
      .pipe(finalize(() => this.processingUserId.set(null)))
      .subscribe({
        next: () => {
          this.suspendingUserId.set(null);
          this.toast.success(
            this.i18n.pick('تم إيقاف الحساب بنجاح.', 'User account suspended.'),
          );
          this.loadUsers();
        },
        error: (err) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected activate(userId: string): void {
    this.processingUserId.set(userId);
    this.adminApi
      .activateUser(userId)
      .pipe(finalize(() => this.processingUserId.set(null)))
      .subscribe({
        next: () => {
          this.toast.success(
            this.i18n.pick('تم تفعيل الحساب بنجاح.', 'User account reactivated.'),
          );
          this.loadUsers();
        },
        error: (err) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
