<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ChevronDown, Check, Search } from 'lucide-vue-next';
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui';
import { locale, t } from '../../lib/i18n';

type MultiSelectOption = { value: string; label: string };
const model = defineModel<string[]>({ default: () => [] });
const props = defineProps<{
  options: MultiSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyLabel?: string;
}>();
const open = ref(false);
const root = ref<HTMLElement | null>(null);
const portalTarget = computed(() => root.value?.closest('dialog') ?? document.body);
const search = ref('');
watch(open, (value) => { if (!value) search.value = ''; });
const resolvedPlaceholder = computed(() => props.placeholder || t('multiSelect.placeholder'));
const resolvedSearchPlaceholder = computed(() => props.searchPlaceholder || t('multiSelect.searchPlaceholder'));
const resolvedEmptyLabel = computed(() => props.emptyLabel || t('catalog.tagLabel'));
const filteredOptions = computed(() => {
  const query = search.value.trim().toLowerCase();
  return props.options.filter((option) => !query || option.label.toLowerCase().includes(query));
});
const selectedLabels = computed(() => props.options.filter((option) => model.value.includes(option.value)).map((option) => option.label));

function toggle(value: string): void {
  model.value = model.value.includes(value) ? model.value.filter((item) => item !== value) : [...model.value, value];
}
</script>

<template>
  <div ref="root" class="ui-multi-select-root">
    <PopoverRoot v-model:open="open">
      <PopoverTrigger as-child>
        <button type="button" class="ui-multi-select-trigger" :aria-expanded="open">
          <span :class="{ 'ui-multi-select-placeholder': !selectedLabels.length }">{{ selectedLabels.length ? selectedLabels.join(locale === 'en' ? ', ' : '、') : resolvedPlaceholder }}</span>
          <ChevronDown :size="16" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverPortal :to="portalTarget">
      <PopoverContent class="ui-multi-select-content" align="start" :side-offset="5" :collision-padding="8">
        <label class="ui-multi-select-search"><Search :size="15" aria-hidden="true" /><input v-model="search" type="search" :placeholder="resolvedSearchPlaceholder" /></label>
        <div v-if="filteredOptions.length" class="ui-multi-select-options" role="group" :aria-label="resolvedEmptyLabel">
          <button v-for="option in filteredOptions" :key="option.value" type="button" class="ui-multi-select-option" :aria-pressed="model.includes(option.value)" @click="toggle(option.value)">
            <span class="ui-multi-select-check" :class="{ selected: model.includes(option.value) }"><Check v-if="model.includes(option.value)" :size="13" aria-hidden="true" /></span>
            <span>{{ option.label }}</span>
          </button>
        </div>
        <p v-else class="ui-multi-select-empty">{{ t('multiSelect.empty', { label: resolvedEmptyLabel }) }}</p>
        <div v-if="model.length" class="ui-multi-select-footer"><span>{{ t('multiSelect.selectedCount', { count: model.length }) }}</span><button type="button" @click="model = []">{{ t('multiSelect.clearAll') }}</button></div>
      </PopoverContent>
      </PopoverPortal>
    </PopoverRoot>
  </div>
</template>
