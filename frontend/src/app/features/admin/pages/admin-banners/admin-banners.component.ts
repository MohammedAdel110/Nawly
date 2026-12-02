import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { BannerDto, BannerTargetType, UpsertBannerDto } from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';
import {
  formatDateShort,
  fromDatetimeLocalValue,
  toDatetimeLocalValue,
} from '../../utils/admin-format.util';

@Component({
  selector: 'nawly-admin-banners',
  standalone: true,
  imports: [FormsModule, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="إدارة البانرات الرئيسية"
      titleEn="Home Promotional Banners"
      subtitleAr="إدارة الشرائح الإعلانية والعروض الترويجية في واجهة سوق نوى."
      subtitleEn="Create, schedule, reorder, and delete promotional banners displayed on the marketplace home page."
    >
      <button shellActions type="button" class="nawly-btn-primary" (click)="openCreate()">
        <span class="material-symbols-outlined text-lg" aria-hidden="true">add_photo_alternate</span>
        <span>{{ i18n.pick('بانر جديد', 'New Banner') }}</span>
      </button>

      @if (formOpen()) {
        <section class="nawly-card p-5 sm:p-6 space-y-4 border-orange-200">
          <div class="flex items-center justify-between">
            <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
              {{
                editingId()
                  ? i18n.pick('تعديل البانر', 'Edit Banner')
                  : i18n.pick('إضافة بانر ترويجي جديد', 'Create Home Banner')
              }}
            </h3>
            <button type="button" class="nawly-btn-outline !min-h-[38px] !py-1.5 !px-3 !text-xs" (click)="formOpen.set(false)">
              {{ i18n.dict().cancel }}
            </button>
          </div>

          @if (formError(); as fErr) {
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
              <span>{{ fErr }}</span>
            </div>
          }

          <form (ngSubmit)="saveBanner()" class="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div class="md:col-span-6">
              <label for="bTitleAr" class="nawly-label">{{ i18n.pick('العنوان بالعربية', 'Arabic Title') }}</label>
              <input id="bTitleAr" name="titleAr" type="text" class="nawly-input" [(ngModel)]="titleAr" required />
            </div>
            <div class="md:col-span-6">
              <label for="bTitleEn" class="nawly-label">{{ i18n.pick('العنوان بالإنجليزية', 'English Title') }}</label>
              <input id="bTitleEn" name="title" type="text" class="nawly-input" [(ngModel)]="title" required />
            </div>

            <div class="md:col-span-6">
              <label for="bImg" class="nawly-label">{{ i18n.pick('رابط الصورة (URL / مسار)', 'Image URL / Ref') }}</label>
              <input
                id="bImg"
                name="imageRef"
                type="text"
                class="nawly-input font-code ltr-num"
                [(ngModel)]="imageRef"
                required
                placeholder="https://... or /uploads/..."
              />
            </div>

            <div class="md:col-span-3">
              <label for="bTargetType" class="nawly-label">{{ i18n.pick('نوع الوجهة', 'Target Type') }}</label>
              <select id="bTargetType" name="targetType" class="nawly-select" [(ngModel)]="targetType">
                <option value="None">{{ i18n.pick('بدون رابط', 'None') }}</option>
                <option value="Store">{{ i18n.pick('متجر', 'Store') }}</option>
                <option value="Category">{{ i18n.pick('تصنيف', 'Category') }}</option>
                <option value="Coupon">{{ i18n.pick('كوبون', 'Coupon') }}</option>
                <option value="ExternalUrl">{{ i18n.pick('رابط خارجي', 'External URL') }}</option>
              </select>
            </div>

            <div class="md:col-span-3">
              <label for="bSort" class="nawly-label">{{ i18n.pick('ترتيب الظهور', 'Sort Order') }}</label>
              <input id="bSort" name="sortOrder" type="number" class="nawly-input" [(ngModel)]="sortOrder" required />
            </div>

            @if (targetType === 'ExternalUrl') {
              <div class="md:col-span-12">
                <label for="bTargetUrl" class="nawly-label">{{ i18n.pick('الرابط الخارجي', 'Target URL') }}</label>
                <input id="bTargetUrl" name="targetUrl" type="url" class="nawly-input ltr-num" [(ngModel)]="targetUrl" />
              </div>
            } @else if (targetType !== 'None') {
              <div class="md:col-span-12">
                <label for="bTargetId" class="nawly-label">{{ i18n.pick('معرّف الوجهة (ID)', 'Target ID') }}</label>
                <input id="bTargetId" name="targetId" type="text" class="nawly-input font-code ltr-num" [(ngModel)]="targetId" />
              </div>
            }

            <div class="md:col-span-4">
              <label for="bStarts" class="nawly-label">{{ i18n.pick('بداية العرض', 'Starts At') }}</label>
              <input id="bStarts" name="startsAt" type="datetime-local" class="nawly-input ltr-num" [(ngModel)]="startsAtLocal" required />
            </div>

            <div class="md:col-span-4">
              <label for="bEnds" class="nawly-label">{{ i18n.pick('نهاية العرض', 'Ends At') }}</label>
              <input id="bEnds" name="endsAt" type="datetime-local" class="nawly-input ltr-num" [(ngModel)]="endsAtLocal" required />
            </div>

            <div class="md:col-span-4 flex items-center justify-between gap-3">
              <label class="inline-flex items-center gap-2 cursor-pointer">
                <input name="isActive" type="checkbox" class="w-5 h-5 accent-[#E84E0F]" [(ngModel)]="isActive" />
                <span class="text-sm font-bold text-[#0F1D33]">{{ i18n.pick('نشط', 'Active') }}</span>
              </label>

              <button
                type="submit"
                class="nawly-btn-primary"
                [disabled]="saving() || !title.trim() || !titleAr.trim() || !imageRef.trim()"
              >
                {{ saving() ? i18n.dict().loading : i18n.pick('حفظ البانر', 'Save Banner') }}
              </button>
            </div>
          </form>
        </section>
      }

      @if (loading()) {
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          @for (n of [1, 2, 3, 4]; track n) {
            <div class="nawly-skeleton h-40 w-full rounded-2xl"></div>
          }
        </div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-card p-6 space-y-4">
          <div class="nawly-banner-error" role="alert">
            <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
            <span>{{ err }}</span>
          </div>
          <button type="button" class="nawly-btn-primary" (click)="loadBanners()">
            {{ i18n.dict().retry }}
          </button>
        </div>
      } @else if (banners().length === 0) {
        <div class="nawly-card p-10 text-center space-y-2">
          <span class="material-symbols-outlined text-4xl text-slate-400" aria-hidden="true">view_carousel</span>
          <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
            {{ i18n.pick('لا توجد بانرات مضافة بعد', 'No promotional banners configured') }}
          </h3>
        </div>
      } @else {
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          @for (bn of banners(); track bn.id) {
            <div class="nawly-card p-5 flex flex-col justify-between gap-4">
              <div class="space-y-2">
                <div class="flex items-start justify-between gap-3">
                  <div>
                    <h4 class="font-headline font-bold text-[#0F1D33]">{{ bn.titleAr }}</h4>
                    <p class="text-xs text-slate-500">{{ bn.title }} • #{{ bn.sortOrder }}</p>
                  </div>
                  <span
                    class="px-2.5 py-0.5 rounded-full text-xs font-bold border shrink-0"
                    [class.bg-emerald-50]="bn.isActive"
                    [class.text-emerald-800]="bn.isActive"
                    [class.border-emerald-200]="bn.isActive"
                    [class.bg-slate-100]="!bn.isActive"
                    [class.text-slate-600]="!bn.isActive"
                  >
                    {{ bn.isActive ? i18n.pick('ظاهر', 'Active') : i18n.pick('مخفي', 'Hidden') }}
                  </span>
                </div>

                <p class="text-xs font-code text-slate-500 truncate ltr-num">{{ bn.imageRef }}</p>
                <p class="text-xs text-slate-500 ltr-num">
                  {{ fmtDate(bn.startsAt) }} → {{ fmtDate(bn.endsAt) }} • {{ bn.targetType }}
                </p>
              </div>

              <div class="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  class="nawly-btn-outline !min-h-[36px] !py-1 !px-3 !text-xs"
                  (click)="openEdit(bn)"
                >
                  {{ i18n.pick('تعديل', 'Edit') }}
                </button>
                <button
                  type="button"
                  class="nawly-btn-outline !min-h-[36px] !py-1 !px-3 !text-xs !text-rose-700 !border-rose-200"
                  [disabled]="deletingId() === bn.id"
                  (click)="removeBanner(bn.id)"
                >
                  {{ i18n.pick('حذف', 'Delete') }}
                </button>
              </div>
            </div>
          }
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminBannersComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly adminApi = inject(AdminApiService);
  private readonly toast = inject(ToastService);

  protected readonly banners = signal<BannerDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly errorMsg = signal<string | null>(null);

  protected readonly formOpen = signal(false);
  protected readonly editingId = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly deletingId = signal<string | null>(null);
  protected readonly formError = signal<string | null>(null);

  protected title = '';
  protected titleAr = '';
  protected imageRef = '';
  protected targetType: BannerTargetType = 'None';
  protected targetId = '';
  protected targetUrl = '';
  protected startsAtLocal = '';
  protected endsAtLocal = '';
  protected sortOrder = 1;
  protected isActive = true;

  ngOnInit(): void {
    this.loadBanners();
  }

  protected fmtDate(iso: string | null | undefined): string {
    return formatDateShort(iso, this.i18n.locale());
  }

  protected loadBanners(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getBanners()
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (list) => this.banners.set([...(list ?? [])].sort((a, b) => a.sortOrder - b.sortOrder)),
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected openCreate(): void {
    this.editingId.set(null);
    this.title = '';
    this.titleAr = '';
    this.imageRef = '';
    this.targetType = 'None';
    this.targetId = '';
    this.targetUrl = '';
    const now = new Date();
    const nextMonth = new Date(now.getTime() + 30 * 86400_000);
    this.startsAtLocal = toDatetimeLocalValue(now.toISOString());
    this.endsAtLocal = toDatetimeLocalValue(nextMonth.toISOString());
    this.sortOrder = this.banners().length + 1;
    this.isActive = true;
    this.formError.set(null);
    this.formOpen.set(true);
  }

  protected openEdit(bn: BannerDto): void {
    this.editingId.set(bn.id);
    this.title = bn.title;
    this.titleAr = bn.titleAr;
    this.imageRef = bn.imageRef;
    this.targetType = bn.targetType;
    this.targetId = bn.targetId ?? '';
    this.targetUrl = bn.targetUrl ?? '';
    this.startsAtLocal = toDatetimeLocalValue(bn.startsAt);
    this.endsAtLocal = toDatetimeLocalValue(bn.endsAt);
    this.sortOrder = bn.sortOrder;
    this.isActive = bn.isActive;
    this.formError.set(null);
    this.formOpen.set(true);
  }

  protected saveBanner(): void {
    if (!this.title.trim() || !this.titleAr.trim() || !this.imageRef.trim()) return;
    this.saving.set(true);
    this.formError.set(null);

    const dto: UpsertBannerDto = {
      title: this.title.trim(),
      titleAr: this.titleAr.trim(),
      imageRef: this.imageRef.trim(),
      targetType: this.targetType,
      targetId:
        this.targetType !== 'None' && this.targetType !== 'ExternalUrl' && this.targetId.trim()
          ? this.targetId.trim()
          : null,
      targetUrl: this.targetType === 'ExternalUrl' && this.targetUrl.trim() ? this.targetUrl.trim() : null,
      startsAt: fromDatetimeLocalValue(this.startsAtLocal),
      endsAt: fromDatetimeLocalValue(this.endsAtLocal),
      sortOrder: Number(this.sortOrder) || 0,
      isActive: this.isActive,
    };

    const id = this.editingId();
    const req$ = id ? this.adminApi.updateBanner(id, dto) : this.adminApi.createBanner(dto);

    req$.pipe(finalize(() => this.saving.set(false))).subscribe({
      next: () => {
        this.formOpen.set(false);
        this.toast.success(this.i18n.pick('تم حفظ البانر بنجاح.', 'Banner saved successfully.'));
        this.loadBanners();
      },
      error: (err) => this.formError.set(parseHttpError(err, this.i18n.locale()).message),
    });
  }

  protected removeBanner(bannerId: string): void {
    this.deletingId.set(bannerId);
    this.adminApi
      .deleteBanner(bannerId)
      .pipe(finalize(() => this.deletingId.set(null)))
      .subscribe({
        next: () => {
          this.banners.update((list) => list.filter((b) => b.id !== bannerId));
          this.toast.success(this.i18n.pick('تم حذف البانر.', 'Banner deleted.'));
        },
        error: (err) => this.toast.error(parseHttpError(err, this.i18n.locale()).message),
      });
  }
}
