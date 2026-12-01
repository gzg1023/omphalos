<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { CheckCircle2, Clock, GitCompare } from 'lucide-vue-next';
import type { PendingVersionReview } from '@omphalos/contracts';
import { api } from './api';
import { refreshPendingReviewCount } from './store';
import { formatDateTime } from './lib/date';
import { displayActorName, displayCollection, t } from './lib/i18n';
import Button from './components/ui/Button.vue';
import PaginationBar from './components/ui/PaginationBar.vue';
import SkillReviewDrawer from './components/SkillReviewDrawer.vue';

const route = useRoute();
const router = useRouter();

const reviews = ref<PendingVersionReview[]>([]);
const tagCatalog = ref<string[]>([]);
const collectionCatalog = ref<string[]>(['通用']);
const loading = ref(true);
const error = ref('');

const PAGE_SIZE = 10;
const page = ref(1);
const paginatedReviews = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE;
  return reviews.value.slice(start, start + PAGE_SIZE);
});

const drawerOpen = ref(false);
const activeKey = ref('');
const activeVersion = ref('');

async function loadQueue(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    const [pending, tags, collections] = await Promise.all([
      api.listPendingReviews(),
      api.listTags(),
      api.listCollections(),
    ]);
    reviews.value = pending;
    tagCatalog.value = tags;
    collectionCatalog.value = collections;
    await refreshPendingReviewCount();
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    loading.value = false;
  }
}

function openReview(skillKey: string, version: string): void {
  activeKey.value = skillKey;
  activeVersion.value = version;
  drawerOpen.value = true;
}

function onDrawerChanged(): void {
  void loadQueue();
}

function onSkillDeleted(): void {
  void loadQueue();
}

onMounted(async () => {
  await loadQueue();
  const qSkill = typeof route.query.skill === 'string' ? route.query.skill : '';
  const qVersion = typeof route.query.version === 'string' ? route.query.version : '';
  if (qSkill) {
    openReview(qSkill, qVersion);
    void router.replace({ path: '/admin/reviews', query: {} });
  }
});
</script>

<template>
  <section class="pending-reviews-page">
    <div class="topline">
      <div>
        <h1>{{ t('reviews.title') }}</h1>
        <p>{{ t('reviews.subtitle') }}</p>
      </div>
    </div>

    <div v-if="error" class="notice error">{{ error }}</div>
    <div v-if="loading && !reviews.length" class="empty">{{ t('reviews.loading') }}</div>

    <div v-else-if="!reviews.length" class="reviews-empty-state">
      <CheckCircle2 :size="28" aria-hidden="true" />
      <strong>{{ t('reviews.emptyTitle') }}</strong>
      <p>{{ t('reviews.emptyDesc') }}</p>
    </div>

    <div v-else class="review-queue-list">
      <article v-for="item in paginatedReviews" :key="item.version.id" class="review-queue-card">
        <div class="review-queue-main">
          <div class="review-queue-top">
            <strong>{{ item.skillName }}</strong>
            <code class="skill-table-key inline">{{ item.skillKey }}</code>
            <span class="review-kind-pill" :class="item.baseVersion ? 'iteration' : 'initial'">
              <GitCompare v-if="item.baseVersion" :size="12" aria-hidden="true" />
              {{ item.baseVersion ? t('reviews.iteration', { from: item.baseVersion, to: item.version.version }) : t('reviews.initial', { version: item.version.version }) }}
            </span>
            <span v-if="item.liveVersion" class="review-live-note">{{ t('reviews.liveNote', { version: item.liveVersion }) }}</span>
          </div>
          <p class="review-queue-changelog">{{ item.version.changelog || t('reviews.noChangelog') }}</p>
          <div class="review-queue-meta">
            <span><Clock :size="13" aria-hidden="true" /> {{ t('reviews.submittedBy', { name: displayActorName(item.version.createdByName), time: formatDateTime(item.version.createdAt) }) }}</span>
            <span>{{ t('reviews.sourceLabel', { value: item.skillSource === 'community' ? t('common.external') : t('common.internal') }) }}</span>
            <span>{{ t('reviews.collectionLabel', { value: displayCollection(item.skillCollection) }) }}</span>
            <div v-if="item.skillTags.length" class="tags">
              <span v-for="tag in item.skillTags" :key="tag" class="tag">{{ tag }}</span>
            </div>
          </div>
        </div>
        <div class="review-queue-actions">
          <Button @click="openReview(item.skillKey, item.version.version)">{{ t('reviews.reviewDetail') }}</Button>
        </div>
      </article>
    </div>

    <PaginationBar v-if="reviews.length" v-model:page="page" :total="reviews.length" :page-size="PAGE_SIZE" :unit="t('pagination.unitPending')" :aria-label="t('reviews.title')" />

    <SkillReviewDrawer
      v-model:open="drawerOpen"
      :skill-key="activeKey"
      :initial-version="activeVersion"
      :tag-catalog="tagCatalog"
      :collection-catalog="collectionCatalog"
      @changed="onDrawerChanged"
      @deleted="onSkillDeleted"
    />
  </section>
</template>
