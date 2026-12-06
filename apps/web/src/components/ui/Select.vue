<script setup lang="ts">
import { Check, ChevronDown } from 'lucide-vue-next';
import { computed, ref } from 'vue';
import {
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectPortal,
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectViewport,
} from 'reka-ui';
import { cn } from '@/lib/utils';
import type { ClassValue } from 'clsx';

type SelectOption = { value: string; label: string };

const model = defineModel<string>();
const root = ref<HTMLElement | null>(null);
const portalTarget = computed(() => root.value?.closest('dialog') ?? document.body);
const props = withDefaults(defineProps<{
  options: SelectOption[];
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  class?: ClassValue;
}>(), { disabled: false, placeholder: '请选择' });
const selectedLabel = computed(() => props.options.find((option) => option.value === model.value)?.label ?? '');
</script>

<template>
  <div ref="root" class="ui-select-root">
    <SelectRoot v-model="model" :disabled="disabled">
      <SelectTrigger :class="cn('ui-select-trigger', props.class)" :aria-label="ariaLabel">
        <SelectValue :placeholder="placeholder">{{ selectedLabel }}</SelectValue>
        <ChevronDown :size="16" class="ui-select-chevron" aria-hidden="true" />
      </SelectTrigger>
      <SelectPortal :to="portalTarget">
        <SelectContent class="ui-select-content" position="popper" :side-offset="4" :collision-padding="8">
          <SelectViewport class="ui-select-viewport">
            <SelectItem v-for="option in options" :key="option.value" :value="option.value" class="ui-select-item">
              <SelectItemText>{{ option.label }}</SelectItemText>
              <SelectItemIndicator class="ui-select-item-indicator"><Check :size="15" aria-hidden="true" /></SelectItemIndicator>
            </SelectItem>
        </SelectViewport>
      </SelectContent>
      </SelectPortal>
    </SelectRoot>
  </div>
</template>
