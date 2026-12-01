<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue';
import { t } from '../../lib/i18n';

const open = defineModel<boolean>('open', { default: false });
const props = defineProps<{ title: string; description?: string; size?: 'sm' | 'md' | 'lg' | 'xl' }>();
const dialog = ref<HTMLDialogElement | null>(null);
let suppressNextCancel = false;

async function syncDialog(value: boolean): Promise<void> {
  await nextTick();
  if (!dialog.value) return;
  if (value && !dialog.value.open) dialog.value.showModal();
  else if (!value && dialog.value.open) dialog.value.close();
}
function hasOpenOverlay(): boolean {
  return Boolean(dialog.value?.querySelector('.ui-select-content, .ui-multi-select-content'));
}
function onKeydownCapture(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !hasOpenOverlay()) return;
  suppressNextCancel = true;
  window.setTimeout(() => { suppressNextCancel = false; }, 0);
}
function onCancel(event: Event): void {
  if (!suppressNextCancel && !hasOpenOverlay()) return;
  suppressNextCancel = false;
  event.preventDefault();
}
function close(): void { open.value = false; }
function onBackdrop(event: MouseEvent): void { if (event.target === dialog.value) close(); }

watch(open, (value) => { void syncDialog(value); });
onMounted(() => { if (open.value) void syncDialog(true); });
</script>

<template>
  <dialog ref="dialog" class="app-dialog" :class="`dialog-${size ?? 'md'}`" @keydown.capture="onKeydownCapture" @cancel="onCancel" @close="open = false" @click="onBackdrop">
    <section class="dialog-surface">
      <header class="dialog-heading"><div><h2>{{ title }}</h2><p v-if="description">{{ description }}</p></div><button class="dialog-close" type="button" :aria-label="t('common.close')" @click="close">×</button></header>
      <div class="dialog-content"><slot /></div>
      <footer v-if="$slots.footer" class="dialog-footer"><slot name="footer" /></footer>
    </section>
  </dialog>
</template>
