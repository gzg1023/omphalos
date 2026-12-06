<script setup lang="ts">
import { ProgressIndicator, ProgressRoot } from 'reka-ui';
withDefaults(defineProps<{ value: number; max?: number; label?: string; color?: string }>(), { max: 100 });
</script>

<template>
  <ProgressRoot class="ui-progress" :model-value="value" :max="max" :aria-label="label">
    <ProgressIndicator class="ui-progress-indicator" :style="{ width: `${Math.max(0, Math.min(value / max * 100, 100))}%`, ...(color ? { background: color } : {}) }" />
  </ProgressRoot>
</template>
