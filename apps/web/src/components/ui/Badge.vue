<script setup lang="ts">
import { computed } from 'vue';
import { cn } from '@/lib/utils';
import type { ClassValue } from 'clsx';
const props = withDefaults(defineProps<{ variant?: 'default' | 'secondary' | 'outline' | 'success'; class?: ClassValue }>(), { variant: 'default' });
const styles = computed(() => ({ default: 'border-transparent bg-primary text-primary-foreground', secondary: 'border-transparent bg-secondary text-secondary-foreground', outline: 'text-foreground', success: 'border-transparent bg-emerald-100 text-emerald-800' }[props.variant]));
</script>

<template><span :class="cn('inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors', styles, props.class)"><slot /></span></template>
