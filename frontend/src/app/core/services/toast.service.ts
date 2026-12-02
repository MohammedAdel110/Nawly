import { Injectable, signal } from '@angular/core';

export type ToastVariant = 'success' | 'info' | 'warning' | 'error';

export interface ToastAction {
  label: string;
  onAction: () => void;
}

export interface ToastItem {
  id: number;
  message: string;
  variant: ToastVariant;
  action?: ToastAction;
}

@Injectable({ providedIn: 'root' })
export class ToastService {
  private nextId = 1;
  private readonly itemsSignal = signal<ToastItem[]>([]);
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();

  readonly items = this.itemsSignal.asReadonly();

  show(
    message: string,
    variant: ToastVariant = 'info',
    options?: { durationMs?: number; action?: ToastAction },
  ): number {
    const id = this.nextId++;
    const durationMs = options?.durationMs ?? 5000;

    this.itemsSignal.update((list) => [...list.slice(-2), { id, message, variant, action: options?.action }]);

    if (durationMs > 0) {
      const timer = setTimeout(() => this.dismiss(id), durationMs);
      this.timers.set(id, timer);
    }
    return id;
  }

  success(message: string, action?: ToastAction): number {
    return this.show(message, 'success', { action });
  }

  info(message: string, action?: ToastAction): number {
    return this.show(message, 'info', { action });
  }

  warning(message: string, action?: ToastAction): number {
    return this.show(message, 'warning', { action });
  }

  error(message: string, action?: ToastAction): number {
    return this.show(message, 'error', { durationMs: 6500, action });
  }

  dismiss(id: number): void {
    const timer = this.timers.get(id);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(id);
    }
    this.itemsSignal.update((list) => list.filter((item) => item.id !== id));
  }
}
