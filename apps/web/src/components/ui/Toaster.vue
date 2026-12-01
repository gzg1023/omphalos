<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { AlertCircle, CheckCircle2 } from 'lucide-vue-next';
import { RouterLink } from 'vue-router';
import { dismissToast, toastMessages } from '../../store/toast';

const viewport = ref<HTMLElement | null>(null);
let hideTimer: number | undefined;

async function syncTopLayer(): Promise<void> {
  await nextTick();
  const el = viewport.value as (HTMLElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
  if (!el?.showPopover || !el?.hidePopover) return;
  if (hideTimer !== undefined) {
    window.clearTimeout(hideTimer);
    hideTimer = undefined;
  }
  if (toastMessages.value.length > 0) {
    try {
      if (el.matches(':popover-open')) el.hidePopover();
      el.showPopover();
    } catch { /* ignore unsupported popover environments */ }
  } else {
    hideTimer = window.setTimeout(() => {
      if (toastMessages.value.length > 0) return;
      try {
        if (el.matches(':popover-open')) el.hidePopover();
      } catch { /* ignore */ }
    }, 220);
  }
}

watch(() => toastMessages.value.map((item) => item.id).join(','), () => {
  void syncTopLayer();
}, { immediate: true });
</script>

<template>
  <Teleport to="body">
    <div ref="viewport" class="toast-viewport" popover="manual" aria-live="polite" aria-relevant="additions">
      <TransitionGroup name="toast" tag="div" class="toast-stack">
        <div v-for="item in toastMessages" :key="item.id" class="toast-item" :class="`toast-${item.tone}`" :role="item.tone === 'error' ? 'alert' : 'status'">
          <AlertCircle v-if="item.tone === 'error'" :size="18" aria-hidden="true" />
          <CheckCircle2 v-else :size="18" aria-hidden="true" />
          <span class="toast-message">{{ item.message }}</span>
          <RouterLink v-if="item.action" class="toast-action" :to="item.action.to">{{ item.action.label }} →</RouterLink>
          <button type="button" class="toast-dismiss" aria-label="关闭提示" @click="dismissToast(item.id)">×</button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>
