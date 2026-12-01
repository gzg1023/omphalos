<script setup lang="ts">
import { computed } from 'vue';
import type { ClassValue } from 'clsx';
import { cn } from '@/lib/utils';

const props = withDefaults(defineProps<{
  variant?: 'default' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'link';
  size?: 'default' | 'sm' | 'lg' | 'icon';
  disabled?: boolean;
  type?: 'button' | 'submit' | 'reset';
  as?: string;
  class?: ClassValue;
}>(), { variant: 'default', size: 'default', disabled: false, type: 'button', as: 'button' });
const variantClass = computed(() => ({
  default: 'bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm',
  secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
  outline: 'border border-input bg-background hover:bg-accent hover:text-accent-foreground',
  ghost: 'hover:bg-accent hover:text-accent-foreground',
  destructive: 'bg-destructive text-destructive-foreground hover:bg-destructive/90',
  link: 'text-primary underline-offset-4 hover:underline',
}[props.variant]));
const sizeClass = computed(() => ({ default: 'h-9 px-4 py-2', sm: 'h-8 rounded-md px-3 text-xs', lg: 'h-10 rounded-md px-6', icon: 'size-9' }[props.size]));
</script>

<template>
  <component :is="as" :type="as === 'button' ? type : undefined" :disabled="disabled" :class="cn('ui-button inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50', variantClass, sizeClass, props.class)">
    <slot />
  </component>
</template>
