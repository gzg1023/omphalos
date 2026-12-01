import { ref } from 'vue';

export type ToastAction = { label: string; to: string };
export type ToastMessage = { id: number; message: string; action?: ToastAction; tone: 'success' | 'error' };

export const toastMessages = ref<ToastMessage[]>([]);
let nextToastId = 0;
const timers = new Map<number, number>();

export function dismissToast(id: number): void {
  const timer = timers.get(id);
  if (timer !== undefined) window.clearTimeout(timer);
  timers.delete(id);
  toastMessages.value = toastMessages.value.filter((item) => item.id !== id);
}

export function showToast(message: string, action?: ToastAction): void {
  const id = ++nextToastId;
  toastMessages.value = [...toastMessages.value, { id, message, action, tone: 'success' }];
  timers.set(id, window.setTimeout(() => dismissToast(id), 3600));
}

export function showErrorToast(message: string): void {
  const id = ++nextToastId;
  toastMessages.value = [...toastMessages.value, { id, message, tone: 'error' }];
  timers.set(id, window.setTimeout(() => dismissToast(id), 3600));
}
