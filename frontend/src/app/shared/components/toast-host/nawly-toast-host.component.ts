import { Component, inject } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { ToastItem, ToastService } from '../../../core/services/toast.service';

@Component({
  selector: 'nawly-toast-host',
  standalone: true,
  template: `
    <div
      aria-live="polite"
      aria-atomic="false"
      class="fixed bottom-20 md:bottom-6 inset-x-4 md:inset-x-auto md:end-6 z-[70] flex flex-col gap-2.5 max-w-md w-auto md:w-full pointer-events-none"
    >
      @for (toast of toastService.items(); track toast.id) {
        <div
          role="status"
          class="pointer-events-auto rounded-2xl border shadow-lg px-4 py-3.5 flex items-center justify-between gap-3 transition-all"
          [class.bg-emerald-950]="toast.variant === 'success'"
          [class.border-emerald-700]="toast.variant === 'success'"
          [class.text-white]="toast.variant === 'success' || toast.variant === 'info'"
          [class.bg-slate-900]="toast.variant === 'info'"
          [class.border-slate-700]="toast.variant === 'info'"
          [class.bg-amber-50]="toast.variant === 'warning'"
          [class.border-amber-300]="toast.variant === 'warning'"
          [class.text-amber-950]="toast.variant === 'warning'"
          [class.bg-rose-50]="toast.variant === 'error'"
          [class.border-rose-300]="toast.variant === 'error'"
          [class.text-rose-950]="toast.variant === 'error'"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="material-symbols-outlined text-xl shrink-0" aria-hidden="true">
              {{ iconFor(toast) }}
            </span>
            <p class="text-sm font-label font-semibold leading-snug break-words">
              {{ toast.message }}
            </p>
          </div>

          <div class="flex items-center gap-1.5 shrink-0">
            @if (toast.action; as act) {
              <button
                type="button"
                class="min-h-[36px] px-3 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-label font-bold underline cursor-pointer"
                (click)="runAction(toast)"
              >
                {{ act.label }}
              </button>
            }
            <button
              type="button"
              class="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center opacity-75 hover:opacity-100 cursor-pointer"
              [attr.aria-label]="i18n.dict().close"
              (click)="toastService.dismiss(toast.id)"
            >
              <span class="material-symbols-outlined text-lg" aria-hidden="true">close</span>
            </button>
          </div>
        </div>
      }
    </div>
  `,
})
export class NawlyToastHostComponent {
  protected readonly toastService = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected iconFor(toast: ToastItem): string {
    switch (toast.variant) {
      case 'success':
        return 'check_circle';
      case 'warning':
        return 'warning';
      case 'error':
        return 'error';
      default:
        return 'info';
    }
  }

  protected runAction(toast: ToastItem): void {
    toast.action?.onAction();
    this.toastService.dismiss(toast.id);
  }
}
