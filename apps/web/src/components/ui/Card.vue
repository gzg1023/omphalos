<script setup lang="ts">
import { cn } from '@/lib/utils';
import type { ClassValue } from 'clsx';
const props = defineProps<{ class?: ClassValue }>();
</script>

<template><section :class="cn('rounded-xl border bg-card text-card-foreground shadow-sm', props.class)"><slot /></section></template>
