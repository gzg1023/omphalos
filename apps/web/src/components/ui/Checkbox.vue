<script setup lang="ts">
import { Check } from 'lucide-vue-next';
import { CheckboxIndicator, CheckboxRoot } from 'reka-ui';
import { cn } from '@/lib/utils';
import type { ClassValue } from 'clsx';

const model = defineModel<boolean>({ default: false });
const props = defineProps<{ class?: ClassValue; disabled?: boolean; ariaLabel?: string }>();
</script>

<template>
  <CheckboxRoot v-model="model" :disabled="disabled" :aria-label="ariaLabel" :class="cn('ui-checkbox', props.class)">
    <span class="ui-checkbox-box" aria-hidden="true"><CheckboxIndicator><Check :size="14" /></CheckboxIndicator></span>
    <slot />
  </CheckboxRoot>
</template>
