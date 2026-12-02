<script setup lang="ts">
import { computed, watch } from 'vue';
import { ChevronLeft, ChevronRight } from 'lucide-vue-next';
import { t } from '../../lib/i18n';

const props = withDefaults(defineProps<{
  page: number;
  total: number;
  pageSize: number;
  unit?: string;
  ariaLabel?: string;
  scrollTarget?: HTMLElement | null;
}>(), {
  unit: '',
  ariaLabel: 'Pagination',
  scrollTarget: null,
});

const emit = defineEmits<{
  'update:page': [value: number];
}>();

const totalPages = computed(() => Math.max(1, Math.ceil(props.total / props.pageSize)));
const resolvedUnit = computed(() => props.unit || t('pagination.unitItem'));

watch(totalPages, (max) => {
  if (props.page > max) emit('update:page', max);
});

const items = computed<Array<number | 'ellipsis'>>(() => {
  const total = totalPages.value;
  const current = props.page;
  if (total <= 7) return Array.from({ length: total }, (_, idx) => idx + 1);
  const result: Array<number | 'ellipsis'> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) result.push('ellipsis');
  for (let p = start; p <= end; p += 1) result.push(p);
  if (end < total - 1) result.push('ellipsis');
  result.push(total);
  return result;
});

function goTo(nextPage: number): void {
  const target = Math.min(Math.max(1, nextPage), totalPages.value);
  if (target === props.page) return;
  emit('update:page', target);
  if (props.scrollTarget) {
    const top = Math.max(0, props.scrollTarget.getBoundingClientRect().top + window.scrollY - 84);
    window.scrollTo({ top, behavior: 'smooth' });
  } else {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}
</script>

<template>
  <nav v-if="total > 0" class="catalog-pagination admin-pagination" :aria-label="ariaLabel">
    <span class="catalog-pagination-summary">{{ t('pagination.summary', { total, unit: resolvedUnit, page, totalPages }) }}</span>
    <div class="catalog-pagination-controls">
      <button type="button" class="catalog-page-btn" :disabled="page <= 1" :aria-label="t('pagination.prev')" @click="goTo(page - 1)">
        <span class="ui-icon-frame"><ChevronLeft aria-hidden="true" /></span>
        <span>{{ t('pagination.prev') }}</span>
      </button>
      <template v-for="(item, idx) in items" :key="`${item}-${idx}`">
        <span v-if="item === 'ellipsis'" class="catalog-page-ellipsis" aria-hidden="true">…</span>
        <button
          v-else
          type="button"
          class="catalog-page-num"
          :class="{ active: item === page }"
          :aria-current="item === page ? 'page' : undefined"
          @click="goTo(item)"
        >{{ item }}</button>
      </template>
      <button type="button" class="catalog-page-btn" :disabled="page >= totalPages" :aria-label="t('pagination.next')" @click="goTo(page + 1)">
        <span>{{ t('pagination.next') }}</span>
        <span class="ui-icon-frame"><ChevronRight aria-hidden="true" /></span>
      </button>
    </div>
  </nav>
</template>
