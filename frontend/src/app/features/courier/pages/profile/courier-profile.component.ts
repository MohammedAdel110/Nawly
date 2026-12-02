import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { CourierProfileDto, VehicleType } from '../../../../core/models/api.models';
import { CourierPortalService } from '../../../../core/services/courier-portal.service';
import { resolveMediaUrl } from '../../../../core/services/discovery.service';
import { ToastService } from '../../../../core/services/toast.service';
import { ParsedApiError, parseHttpError } from '../../../../core/utils/problem-details.util';
import { NawlyCourierShellComponent } from '../../components/courier-shell/nawly-courier-shell.component';

@Component({
  selector: 'nawly-courier-profile',
  standalone: true,
  imports: [FormsModule, RouterLink, NawlyCourierShellComponent],
  template: `
    <nawly-courier-shell [profile]="profile()">
      <div class="max-w-4xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 class="text-2xl sm:text-3xl font-headline font-bold text-slate-900">
              {{ i18n.pick('ملف المندوب والمركبة', 'Courier Profile & Vehicle') }}
            </h1>
            <p class="text-sm text-slate-600 mt-1">
              {{
                i18n.pick(
                  'مراجعة تقييماتك وحد الطلبات المتزامنة وتحديث نوع المركبة.',
                  'View ratings, concurrent delivery limit, and update your vehicle type.'
                )
              }}
            </p>
          </div>
          <a routerLink="/account/profile" class="nawly-btn-outline text-xs">
            {{ i18n.pick('تعديل الاسم وكلمة المرور', 'Account Settings') }}
          </a>
        </div>

        @if (apiError(); as err) {
          <div class="nawly-card p-6 space-y-4">
            <div class="nawly-banner-error" role="alert">
              <span class="material-symbols-outlined shrink-0" aria-hidden="true">error</span>
              <span>{{ err.message }}</span>
            </div>
            <button type="button" class="nawly-btn-primary" (click)="loadProfile()">
              {{ i18n.dict().retry }}
            </button>
          </div>
        } @else if (loading()) {
          <div class="nawly-skeleton h-72 w-full rounded-3xl"></div>
        } @else if (profile(); as cp) {
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <section class="lg:col-span-5 nawly-card p-6 space-y-5">
              <div class="flex items-center gap-4">
                @if (photoPreview(); as url) {
                  <img [src]="url" [alt]="cp.fullName" class="w-16 h-16 rounded-2xl object-cover border border-slate-200" />
                } @else {
                  <div class="w-16 h-16 rounded-2xl bg-light-primary-container text-light-primary flex items-center justify-center">
                    <span class="material-symbols-outlined text-3xl" aria-hidden="true">two_wheeler</span>
                  </div>
                }
                <div class="min-w-0">
                  <h2 class="text-lg font-headline font-bold text-slate-900 truncate">{{ cp.fullName }}</h2>
                  <p class="text-xs font-code text-slate-500 ltr-num" dir="ltr">{{ cp.phoneNumber }}</p>
                </div>
              </div>

              <dl class="space-y-2.5 text-xs pt-2 border-t border-slate-100">
                <div class="flex items-center justify-between">
                  <dt class="text-slate-500">{{ i18n.pick('تقييم العملاء:', 'Rating:') }}</dt>
                  <dd class="font-headline font-bold text-amber-700 ltr-num">
                    {{ cp.ratingCount > 0 ? cp.ratingAvg.toFixed(1) + ' (' + cp.ratingCount + ')' : '—' }}
                  </dd>
                </div>
                <div class="flex items-center justify-between">
                  <dt class="text-slate-500">{{ i18n.pick('الحد الأقصى للطلبات المتزامنة:', 'Max concurrent deliveries:') }}</dt>
                  <dd class="font-code font-bold text-slate-900 ltr-num">{{ cp.maxConcurrentDeliveries }}</dd>
                </div>
                <div class="flex items-center justify-between">
                  <dt class="text-slate-500">{{ i18n.pick('الحالة الإدارية:', 'Account Status:') }}</dt>
                  <dd class="font-label font-bold text-emerald-700">{{ cp.status }}</dd>
                </div>
              </dl>
            </section>

            <section class="lg:col-span-7 nawly-card p-6 space-y-5">
              <h2 class="text-lg font-headline font-bold text-slate-900 pb-3 border-b border-slate-100">
                {{ i18n.pick('تحديث بيانات المركبة والصورة الشخصية', 'Update Vehicle & Photo') }}
              </h2>

              <form (ngSubmit)="saveProfile()" class="space-y-4">
                <div>
                  <label for="courier-vehicle" class="nawly-label">{{ i18n.pick('نوع المركبة', 'Vehicle Type') }}</label>
                  <select id="courier-vehicle" name="vehicleType" [(ngModel)]="vehicleType" class="nawly-select">
                    <option value="Motorcycle">{{ i18n.pick('موتوسيكل', 'Motorcycle') }}</option>
                    <option value="Scooter">{{ i18n.pick('اسكوتر', 'Scooter') }}</option>
                    <option value="Bicycle">{{ i18n.pick('دراجة هوائية', 'Bicycle') }}</option>
                    <option value="Car">{{ i18n.pick('سيارة', 'Car') }}</option>
                    <option value="OnFoot">{{ i18n.pick('توصيل على الأقدام', 'On Foot') }}</option>
                  </select>
                </div>

                <div>
                  <label class="nawly-btn-outline text-xs cursor-pointer">
                    <span class="material-symbols-outlined text-base text-light-primary" aria-hidden="true">upload</span>
                    <span>
                      {{
                        uploadingPhoto()
                          ? i18n.pick('جاري الرفع...', 'Uploading...')
                          : i18n.pick('رفع صورة شخصية جديدة', 'Upload New Profile Photo')
                      }}
                    </span>
                    <input type="file" accept="image/*" class="sr-only" (change)="onUploadPhoto($event)" />
                  </label>
                </div>

                <button type="submit" [disabled]="saving()" class="nawly-btn-primary">
                  <span class="material-symbols-outlined text-lg" aria-hidden="true">save</span>
                  <span>{{ saving() ? i18n.dict().loading : i18n.pick('حفظ التعديلات', 'Save Changes') }}</span>
                </button>
              </form>
            </section>
          </div>
        }
      </div>
    </nawly-courier-shell>
  `,
})
export class CourierProfileComponent implements OnInit {
  private readonly courierApi = inject(CourierPortalService);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly profile = signal<CourierProfileDto | null>(null);
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly uploadingPhoto = signal(false);
  protected readonly apiError = signal<ParsedApiError | null>(null);

  protected vehicleType: VehicleType = 'Motorcycle';
  protected photoRef: string | null = null;

  ngOnInit(): void {
    this.loadProfile();
  }

  protected loadProfile(): void {
    this.loading.set(true);
    this.apiError.set(null);

    this.courierApi
      .getProfile()
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (cp) => {
          this.profile.set(cp);
          this.vehicleType = cp.vehicleType;
          this.photoRef = cp.photoRef;
        },
        error: (err: unknown) => {
          this.apiError.set(parseHttpError(err, this.i18n.locale()));
        },
      });
  }

  protected photoPreview(): string | null {
    return resolveMediaUrl(this.photoRef);
  }

  protected onUploadPhoto(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    this.uploadingPhoto.set(true);
    this.courierApi
      .uploadMedia(file, 'profile-photo')
      .pipe(
        finalize(() => {
          this.uploadingPhoto.set(false);
          input.value = '';
        }),
      )
      .subscribe({
        next: (res) => {
          this.photoRef = res.publicUrl || res.storageKey;
          this.toast.success(this.i18n.pick('تم رفع الصورة. اضغط حفظ لتطبيقها.', 'Photo uploaded. Click Save to apply.'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }

  protected saveProfile(): void {
    this.saving.set(true);
    this.courierApi
      .updateProfile({ vehicleType: this.vehicleType, photoRef: this.photoRef })
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: (updated) => {
          this.profile.set(updated);
          this.toast.success(this.i18n.pick('تم حفظ ملف المندوب.', 'Courier profile updated.'));
        },
        error: (err: unknown) => {
          this.toast.error(parseHttpError(err, this.i18n.locale()).message);
        },
      });
  }
}
