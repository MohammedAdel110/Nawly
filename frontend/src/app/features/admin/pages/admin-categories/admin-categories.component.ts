import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { StoreCategoryDto, UpsertStoreCategoryDto } from '../../../../core/models/api.models';
import { AdminApiService } from '../../../../core/services/admin-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyAdminShellComponent } from '../../components/admin-shell/nawly-admin-shell.component';

@Component({
  selector: 'nawly-admin-categories',
  standalone: true,
  imports: [FormsModule, NawlyAdminShellComponent],
  template: `
    <nawly-admin-shell
      titleAr="تصنيفات المحلات"
      titleEn="Store Categories"
      subtitleAr="إنشاء وتعديل وترتيب تصنيفات المتاجر المعروضة لأهالي نوى في الصفحة الرئيسية."
      subtitleEn="Create, edit, and sort marketplace store categories with bilingual titles and icons."
    >
      <button shellActions type="button" class="nawly-btn-primary" (click)="startCreate()">
        <span class="material-symbols-outlined text-lg" aria-hidden="true">add</span>
        <span>{{ i18n.pick('تصنيف جديد', 'New Category') }}</span>
      </button>

      <!-- Create / Edit Form -->
      @if (formOpen()) {
        <section class="nawly-card p-5 sm:p-6 space-y-4 border-orange-200">
          <div class="flex items-center justify-between">
            <h3 class="text-lg font-headline font-bold text-[#0F1D33]">
              {{
                editingId()
                  ? i18n.pick('تعديل التصنيف', 'Edit Category')
                  : i18n.pick('إضافة تصنيف متاجر جديد', 'Create Store Category')
              }}
            </h3>
            <button type="button" class="nawly-btn-outline !min-h-[38px] !py-1.5 !px-3 !text-xs" (click)="cancelForm()">
              {{ i18n.dict().cancel }}
            </button>
          </div>

          @if (formError(); as fErr) {
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
              <span>{{ fErr }}</span>
            </div>
          }

          <form (ngSubmit)="saveCategory()" class="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div class="md:col-span-4">
              <label for="catNameAr" class="nawly-label">{{ i18n.pick('الاسم بالعربية', 'Arabic Name') }}</label>
              <input
                id="catNameAr"
                name="nameAr"
                type="text"
                class="nawly-input"
                [(ngModel)]="form.nameAr"
                required
                placeholder="مطاعم ومشويات"
              />
            </div>

            <div class="md:col-span-4">
              <label for="catNameEn" class="nawly-label">{{ i18n.pick('الاسم بالإنجليزية', 'English Name') }}</label>
              <input
                id="catNameEn"
                name="name"
                type="text"
                class="nawly-input"
                [(ngModel)]="form.name"
                required
                placeholder="Restaurants & Grills"
              />
            </div>

            <div class="md:col-span-2">
              <label for="catIcon" class="nawly-label">{{ i18n.pick('رمز الأيقونة', 'Icon Name') }}</label>
              <input
                id="catIcon"
                name="iconRef"
                type="text"
                class="nawly-input font-code"
                [(ngModel)]="form.iconRef"
                placeholder="restaurant"
              />
            </div>

            <div class="md:col-span-2">
              <label for="catSort" class="nawly-label">{{ i18n.pick('الترتيب', 'Sort Order') }}</label>
              <input
                id="catSort"
                name="sortOrder"
                type="number"
                class="nawly-input"
                [(ngModel)]="form.sortOrder"
                required
              />
            </div>

            <div class="md:col-span-6 flex items-center gap-2.5 pt-1">
              <input
                id="catActive"
                name="isActive"
                type="checkbox"
                class="w-5 h-5 accent-[#E84E0F] rounded cursor-pointer"
                [(ngModel)]="form.isActive"
              />
              <label for="catActive" class="text-sm font-label font-bold text-[#0F1D33] cursor-pointer">
                {{ i18n.pick('نشط وظاهر للعملاء في السوق', 'Active and visible on marketplace') }}
              </label>
            </div>

            <div class="md:col-span-6 flex justify-end gap-2">
              <button
                type="submit"
                class="nawly-btn-primary"
                [disabled]="saving() || !form.name.trim() || !form.nameAr.trim()"
              >
                <span class="material-symbols-outlined text-lg" aria-hidden="true">save</span>
                <span>{{ saving() ? i18n.dict().loading : i18n.pick('حفظ التصنيف', 'Save Category') }}</span>
              </button>
            </div>
          </form>
        </section>
      }

      @if (loading()) {
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          @for (n of [1, 2, 3, 4, 5, 6]; track n) {
            <div class="nawly-skeleton h-28 w-full rounded-2xl"></div>
          }
        </div>
      } @else if (errorMsg(); as err) {
        <div class="nawly-card p-6 space-y-4">
          <div class="nawly-banner-error" role="alert">
            <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
            <span>{{ err }}</span>
          </div>
          <button type="button" class="nawly-btn-primary" (click)="loadCategories()">
            {{ i18n.dict().retry }}
          </button>
        </div>
      } @else {
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          @for (cat of categories(); track cat.id) {
            <div class="nawly-card p-5 flex items-center justify-between gap-4">
              <div class="flex items-center gap-3.5 min-w-0">
                <span class="w-12 h-12 rounded-2xl bg-orange-50 text-[#E84E0F] flex items-center justify-center shrink-0">
                  <span class="material-symbols-outlined text-2xl" aria-hidden="true">
                    {{ cat.iconRef || 'category' }}
                  </span>
                </span>
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <h4 class="font-headline font-bold text-[#0F1D33] truncate">{{ cat.nameAr }}</h4>
                    <span
                      class="px-2 py-0.5 rounded-full text-[11px] font-bold border"
                      [class.bg-emerald-50]="cat.isActive"
                      [class.text-emerald-800]="cat.isActive"
                      [class.border-emerald-200]="cat.isActive"
                      [class.bg-slate-100]="!cat.isActive"
                      [class.text-slate-600]="!cat.isActive"
                      [class.border-slate-300]="!cat.isActive"
                    >
                      {{ cat.isActive ? i18n.pick('نشط', 'Active') : i18n.pick('مخفي', 'Hidden') }}
                    </span>
                  </div>
                  <p class="text-xs text-slate-500 truncate">{{ cat.name }} • #{{ cat.sortOrder }}</p>
                </div>
              </div>

              <button
                type="button"
                class="nawly-btn-outline !min-h-[38px] !py-1.5 !px-3 !text-xs shrink-0"
                (click)="startEdit(cat)"
              >
                <span class="material-symbols-outlined text-base" aria-hidden="true">edit</span>
                <span>{{ i18n.pick('تعديل', 'Edit') }}</span>
              </button>
            </div>
          }
        </div>
      }
    </nawly-admin-shell>
  `,
})
export class AdminCategoriesComponent implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly adminApi = inject(AdminApiService);
  private readonly toast = inject(ToastService);

  protected readonly categories = signal<StoreCategoryDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly errorMsg = signal<string | null>(null);

  protected readonly formOpen = signal(false);
  protected readonly editingId = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly formError = signal<string | null>(null);

  protected form: UpsertStoreCategoryDto = this.emptyForm();

  ngOnInit(): void {
    this.loadCategories();
  }

  private emptyForm(): UpsertStoreCategoryDto {
    return {
      name: '',
      nameAr: '',
      iconRef: 'storefront',
      sortOrder: this.categories().length + 1,
      isActive: true,
    };
  }

  protected loadCategories(): void {
    this.loading.set(true);
    this.errorMsg.set(null);
    this.adminApi
      .getCategories()
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (list) =>
          this.categories.set([...(list ?? [])].sort((a, b) => a.sortOrder - b.sortOrder)),
        error: (err) => this.errorMsg.set(parseHttpError(err, this.i18n.locale()).message),
      });
  }

  protected startCreate(): void {
    this.editingId.set(null);
    this.form = this.emptyForm();
    this.formError.set(null);
    this.formOpen.set(true);
  }

  protected startEdit(cat: StoreCategoryDto): void {
    this.editingId.set(cat.id);
    this.form = {
      name: cat.name,
      nameAr: cat.nameAr,
      iconRef: cat.iconRef ?? '',
      sortOrder: cat.sortOrder,
      isActive: cat.isActive,
    };
    this.formError.set(null);
    this.formOpen.set(true);
  }

  protected cancelForm(): void {
    this.formOpen.set(false);
    this.editingId.set(null);
  }

  protected saveCategory(): void {
    if (!this.form.name.trim() || !this.form.nameAr.trim()) return;
    this.saving.set(true);
    this.formError.set(null);

    const payload: UpsertStoreCategoryDto = {
      name: this.form.name.trim(),
      nameAr: this.form.nameAr.trim(),
      iconRef: this.form.iconRef?.trim() || null,
      sortOrder: Number(this.form.sortOrder) || 0,
      isActive: this.form.isActive,
    };

    const id = this.editingId();
    const req$ = id
      ? this.adminApi.updateCategory(id, payload)
      : this.adminApi.createCategory(payload);

    req$.pipe(finalize(() => this.saving.set(false))).subscribe({
      next: () => {
        this.formOpen.set(false);
        this.toast.success(
          this.i18n.pick('تم حفظ التصنيف بنجاح.', 'Category saved successfully.'),
        );
        this.loadCategories();
      },
      error: (err) => this.formError.set(parseHttpError(err, this.i18n.locale()).message),
    });
  }
}
