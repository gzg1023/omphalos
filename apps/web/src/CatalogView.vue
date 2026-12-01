<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, RouterLink } from 'vue-router';
import type { PersonalTokenView, SkillSource } from '@omphalos/contracts';
import {
  adminProfile,
  catalogCollection,
  catalogPage,
  catalogScrollY,
  catalogSortBy,
  catalogSource,
  catalogSourcePinned,
  catalogTags,
  catalogViewMode,
  load,
  loadError,
  loading,
  openLoginModal,
  query,
  skills,
} from './store';
import { api } from './api';
import { Check, ChevronLeft, ChevronRight, Copy, Download, Eye, EyeOff, LayoutGrid, List, Search, Sparkles } from 'lucide-vue-next';
import Button from './components/ui/Button.vue';
import Dialog from './components/ui/Dialog.vue';
import Input from './components/ui/Input.vue';
import MultiSelect from './components/ui/MultiSelect.vue';
import Select from './components/ui/Select.vue';
import { showToast } from './store/toast';
import { formatDateTime } from './lib/date';
import { minLevelShortBadge } from './lib/levels';
import { displayCollection, locale, t } from './lib/i18n';
import { buildConnectSnippet, buildMcpPrompt, connectModeHint, maskToken, type AgentConnectMode } from './lib/mcp-connect';

const PAGE_SIZE = 20;

const source = catalogSource;
const sourcePinnedByUser = catalogSourcePinned;
const activeCollection = catalogCollection;
const sortBy = catalogSortBy;
const viewMode = catalogViewMode;
const page = catalogPage;
const connectDialogOpen = ref(false);
const connectMode = ref<Exclude<AgentConnectMode, 'prompt'>>('claude');
const connectToken = ref<PersonalTokenView | null>(null);
const connectTokenLoading = ref(false);
const connectTokenError = ref('');
const connectTokenVisible = ref(false);
const promptCopied = ref(false);

onBeforeRouteLeave(() => {
  catalogScrollY.value = window.scrollY;
});

onMounted(async () => {
  if (catalogScrollY.value <= 0) return;
  await nextTick();
  window.requestAnimationFrame(() => {
    window.scrollTo({ top: catalogScrollY.value, behavior: 'instant' });
  });
});

const sourceCounts = computed(() => ({
  enterprise: skills.value.filter((s) => s.source === 'enterprise').length,
  community: skills.value.filter((s) => s.source === 'community').length,
}));
const sourceOptions = computed<Array<{ key: SkillSource; label: string; count: number }>>(() => [
  { key: 'enterprise', label: t('common.internal'), count: sourceCounts.value.enterprise },
  { key: 'community', label: t('common.external'), count: sourceCounts.value.community },
]);
const sortOptions = computed(() => [
  { value: 'recommended', label: t('catalog.sortRecommended') },
  { value: 'updated', label: t('catalog.sortUpdated') },
  { value: 'downloads', label: t('catalog.sortDownloads') },
]);

watch(skills, (list) => {
  if (sourcePinnedByUser.value || !list.length) return;
  const hasEnterprise = list.some((s) => s.source === 'enterprise');
  const hasCommunity = list.some((s) => s.source === 'community');
  if (!hasEnterprise && hasCommunity) source.value = 'community';
}, { immediate: true });

const sourceSkills = computed(() => skills.value.filter((skill) => skill.source === source.value));
const collectionItems = computed(() => {
  const counts = new Map<string, number>();
  for (const skill of sourceSkills.value) {
    const col = skill.collection?.trim() || '通用';
    counts.set(col, (counts.get(col) ?? 0) + 1);
  }
  const list = [...counts.entries()]
    .sort((a, b) => {
      if (a[0] === '通用') return -1;
      if (b[0] === '通用') return 1;
      return b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN');
    })
    .map(([name, count]) => ({ name, count }));
  return [{ name: '全部', count: sourceSkills.value.length }, ...list];
});

const collectionSelectOptions = computed(() => collectionItems.value.map((item) => ({
  value: item.name,
  label: item.name === '全部' ? t('catalog.allCollections', { count: item.count }) : `${displayCollection(item.name)} (${item.count})`,
})));

const collectionSkills = computed(() => sourceSkills.value.filter((skill) => {
  if (activeCollection.value === '全部') return true;
  return (skill.collection?.trim() || '通用') === activeCollection.value;
}));

const tagSelectOptions = computed(() => {
  const counts = new Map<string, number>();
  for (const skill of collectionSkills.value) {
    for (const tag of skill.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .map(([name, count]) => ({ value: name, label: `${name} (${count})` }));
});
const selectedTags = catalogTags;

watch(activeCollection, () => {
  const valid = new Set(tagSelectOptions.value.map((item) => item.value));
  const next = selectedTags.value.filter((tag) => valid.has(tag));
  if (next.length !== selectedTags.value.length) selectedTags.value = next;
});

const visibleSkills = computed(() => collectionSkills.value.filter((skill) => (
  selectedTags.value.length === 0 || skill.tags.some((tag) => selectedTags.value.includes(tag))
)));

const topDownloadedSkill = computed(() => visibleSkills.value
  .filter((skill) => skill.approvalStatus === 'approved' && skill.downloadCount > 0)
  .sort((a, b) => b.downloadCount - a.downloadCount || a.name.localeCompare(b.name, 'zh-CN'))[0] ?? null);

const orderedSkills = computed(() => {
  const list = [...visibleSkills.value];
  if (sortBy.value === 'updated') {
    return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  if (sortBy.value === 'downloads') {
    return list.sort((a, b) => b.downloadCount - a.downloadCount || a.name.localeCompare(b.name, 'zh-CN'));
  }
  return list.sort((a, b) => {
    if (a.key === topDownloadedSkill.value?.key) return -1;
    if (b.key === topDownloadedSkill.value?.key) return 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
});

const totalPages = computed(() => Math.max(1, Math.ceil(orderedSkills.value.length / PAGE_SIZE)));
const paginatedSkills = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE;
  return orderedSkills.value.slice(start, start + PAGE_SIZE);
});
const paginationItems = computed<Array<number | 'ellipsis'>>(() => {
  const total = totalPages.value;
  const current = page.value;
  if (total <= 7) return Array.from({ length: total }, (_, idx) => idx + 1);
  const items: Array<number | 'ellipsis'> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) items.push('ellipsis');
  for (let p = start; p <= end; p += 1) items.push(p);
  if (end < total - 1) items.push('ellipsis');
  items.push(total);
  return items;
});

watch([source, activeCollection, selectedTags, sortBy, query], () => {
  page.value = 1;
}, { deep: true });
watch(totalPages, (max) => {
  if (page.value > max) page.value = max;
});

function goToPage(nextPage: number): void {
  const target = Math.min(Math.max(1, nextPage), totalPages.value);
  if (target === page.value) return;
  page.value = target;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

const mcpEndpoint = computed(() => `${window.location.origin}/mcp`);
const connectPrompt = computed(() => {
  if (!connectToken.value) return '';
  return buildMcpPrompt(mcpEndpoint.value, connectToken.value.token);
});
const displayedConnectPrompt = computed(() => {
  if (!connectToken.value) return '';
  const shown = connectTokenVisible.value ? connectToken.value.token : maskToken(connectToken.value.token);
  return buildMcpPrompt(mcpEndpoint.value, shown);
});
const manualSnippet = computed(() => {
  if (!connectToken.value) return '';
  const shown = connectTokenVisible.value ? connectToken.value.token : maskToken(connectToken.value.token);
  return buildConnectSnippet(connectMode.value, mcpEndpoint.value, shown);
});
const manualHint = computed(() => connectModeHint(connectMode.value));

async function loadConnectToken(): Promise<void> {
  if (!adminProfile.value) {
    connectToken.value = null;
    connectTokenError.value = '';
    return;
  }
  connectTokenLoading.value = true;
  connectTokenError.value = '';
  try {
    connectToken.value = await api.myToken();
  } catch (cause) {
    connectTokenError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    connectTokenLoading.value = false;
  }
}

watch(connectDialogOpen, (open) => {
  if (open) void loadConnectToken();
});
watch(adminProfile, (profile) => {
  if (!profile) { connectToken.value = null; return; }
  if (connectDialogOpen.value) void loadConnectToken();
});

function promptLoginForToken(): void {
  connectDialogOpen.value = false;
  openLoginModal('/settings');
}

function downloadLabel(count: number): string { return count.toLocaleString(locale.value === 'en' ? 'en-US' : 'zh-CN'); }

function selectSource(value: SkillSource): void {
  sourcePinnedByUser.value = true;
  source.value = value;
  activeCollection.value = '全部';
  selectedTags.value = [];
}

function onSearch(): void {
  void load();
}

async function copyConnectPrompt(): Promise<void> {
  if (!connectPrompt.value) return;
  try {
    await navigator.clipboard.writeText(connectPrompt.value);
    promptCopied.value = true;
    setTimeout(() => promptCopied.value = false, 2000);
  } catch {
    showToast(t('common.clipboardDenied'));
  }
}
</script>

<template>
  <section>
    <div class="topline catalog-topline">
      <div>
        <h1>{{ t('catalog.title') }}</h1>
        <p>{{ t('catalog.subtitle') }}</p>
      </div>
      <div class="catalog-top-actions">
        <Button variant="outline" class="mcp-connect-btn" @click="connectDialogOpen = true">
          <Sparkles :size="15" aria-hidden="true" /> {{ t('catalog.connectAgent') }}
        </Button>
        <div class="search-wrap"><Search class="search-icon" :size="17" aria-hidden="true" /><Input v-model="query" class="search search-input" :placeholder="t('catalog.searchPlaceholder')" @input="onSearch" /></div>
      </div>
    </div>

    <div v-if="loadError" class="notice error">{{ loadError }}</div>

    <div class="catalog-filters">
      <div class="catalog-filter-row">
        <div class="source-tabs" role="tablist" :aria-label="t('adminSkills.colSource')">
          <button
            v-for="item in sourceOptions"
            :key="item.key"
            type="button"
            role="tab"
            class="source-primary-tab"
            :class="{ active: source === item.key }"
            :aria-selected="source === item.key"
            @click="selectSource(item.key)"
          >
            <span>{{ item.label }}</span>
            <span class="source-tab-count">{{ item.count }}</span>
          </button>
        </div>
        <div class="catalog-controls-right">
          <div class="catalog-collection-select">
            <Select v-model="activeCollection" :options="collectionSelectOptions" />
          </div>
          <div v-if="tagSelectOptions.length" class="catalog-tag-select">
            <MultiSelect v-model="selectedTags" :options="tagSelectOptions" :placeholder="t('catalog.allTags')" :search-placeholder="t('catalog.searchTags')" :empty-label="t('catalog.tagLabel')" />
          </div>
          <div class="catalog-sort-select"><Select v-model="sortBy" :options="sortOptions" /></div>
          <div class="catalog-view-toggle" role="group" :aria-label="t('catalog.gridView')">
            <button type="button" :class="{ active: viewMode === 'grid' }" :aria-label="t('catalog.gridView')" :title="t('catalog.gridView')" @click="viewMode = 'grid'"><LayoutGrid :size="15" /></button>
            <button type="button" :class="{ active: viewMode === 'list' }" :aria-label="t('catalog.listView')" :title="t('catalog.listView')" @click="viewMode = 'list'"><List :size="15" /></button>
          </div>
        </div>
      </div>
    </div>

    <div class="layout">
      <div v-if="loading && !skills.length" class="empty">{{ t('catalog.loading') }}</div>
      <div v-else-if="!orderedSkills.length" class="empty">{{ t('catalog.empty') }}</div>

      <div v-else-if="viewMode === 'grid'" class="list skill-grid">
        <RouterLink v-for="s in paginatedSkills" :key="s.key" :to="`/skills/${encodeURIComponent(s.key)}`" class="skill skill-card" :class="{ 'skill-card-popular': s.key === topDownloadedSkill?.key }">
          <div class="skill-main">
            <div class="skill-card-heading">
              <h2>{{ s.name }}</h2>
              <span v-if="s.key === topDownloadedSkill?.key" class="popular-rank"><Download :size="12" aria-hidden="true" /> {{ t('catalog.topDownloaded') }}</span>
            </div>
            <code class="key">{{ s.key }}</code>
            <p class="skill-card-description">{{ s.description }}</p>
            <div class="tags"><span v-for="tItem in s.tags" :key="tItem" class="tag">{{ tItem }}</span></div>
          </div>
          <div class="skill-card-footer">
            <span v-if="s.defaultVersion" class="release stable">v{{ s.defaultVersion }}</span>
            <span v-if="s.minLevel > 0" class="visibility-pill">{{ minLevelShortBadge(s.minLevel) }}</span>
            <span v-if="s.approvalStatus !== 'approved'" class="approval-chip pending">{{ t('catalog.pending') }}</span>
            <span class="catalog-download-count"><Download :size="13" aria-hidden="true" /> {{ downloadLabel(s.downloadCount) }}</span>
          </div>
        </RouterLink>
      </div>

      <div v-else class="skill-list-view">
        <RouterLink v-for="s in paginatedSkills" :key="s.key" :to="`/skills/${encodeURIComponent(s.key)}`" class="skill-list-row">
          <div class="skill-list-main">
            <div class="skill-list-head">
              <h2>{{ s.name }}</h2>
              <code class="key">{{ s.key }}</code>
              <span v-if="s.minLevel > 0" class="visibility-pill">{{ minLevelShortBadge(s.minLevel) }}</span>
              <span v-if="s.key === topDownloadedSkill?.key" class="popular-rank"><Download :size="11" aria-hidden="true" /> {{ t('catalog.topDownloaded') }}</span>
            </div>
            <p class="skill-list-desc">{{ s.description || t('common.noDescription') }}</p>
            <div class="tags"><span v-for="tItem in s.tags" :key="tItem" class="tag">{{ tItem }}</span></div>
          </div>
          <div class="skill-list-meta">
            <span v-if="s.approvalStatus !== 'approved'" class="approval-chip pending">{{ t('catalog.pending') }}</span>
            <span v-if="s.defaultVersion" class="release stable">v{{ s.defaultVersion }}</span>
            <span class="catalog-download-count"><Download :size="13" aria-hidden="true" /> {{ downloadLabel(s.downloadCount) }}</span>
            <span class="skill-list-updated">{{ formatDateTime(s.updatedAt) }}</span>
          </div>
        </RouterLink>
      </div>

      <nav v-if="orderedSkills.length > 0 && totalPages > 1" class="catalog-pagination" aria-label="Pagination">
        <span class="catalog-pagination-summary">{{ t('pagination.summary', { total: orderedSkills.length, unit: t('pagination.unitSkill'), page, totalPages }) }}</span>
        <div class="catalog-pagination-controls">
          <button type="button" class="catalog-page-btn" :disabled="page <= 1" :aria-label="t('pagination.prev')" @click="goToPage(page - 1)">
            <span class="ui-icon-frame"><ChevronLeft aria-hidden="true" /></span>
            <span>{{ t('pagination.prev') }}</span>
          </button>
          <template v-for="(item, idx) in paginationItems" :key="`${item}-${idx}`">
            <span v-if="item === 'ellipsis'" class="catalog-page-ellipsis" aria-hidden="true">…</span>
            <button
              v-else
              type="button"
              class="catalog-page-num"
              :class="{ active: item === page }"
              :aria-current="item === page ? 'page' : undefined"
              @click="goToPage(item)"
            >{{ item }}</button>
          </template>
          <button type="button" class="catalog-page-btn" :disabled="page >= totalPages" :aria-label="t('pagination.next')" @click="goToPage(page + 1)">
            <span>{{ t('pagination.next') }}</span>
            <span class="ui-icon-frame"><ChevronRight aria-hidden="true" /></span>
          </button>
        </div>
      </nav>
    </div>

    <Dialog v-model:open="connectDialogOpen" :title="t('mcp.dialogTitle')" size="lg">
      <div class="mcp-guide-body">
        <div class="mcp-endpoint-row">
          <span>{{ t('mcp.endpointLabel') }}</span>
          <code>{{ mcpEndpoint }}</code>
        </div>
        <div v-if="!adminProfile" class="mcp-login-gate">
          <p>{{ t('mcp.loginGate') }}</p>
        </div>
        <div v-else-if="connectTokenError" class="notice error">{{ connectTokenError }}</div>
        <div v-else-if="connectTokenLoading && !connectToken" class="settings-empty">{{ t('mcp.loadingToken') }}</div>
        <template v-else-if="connectToken">
          <div class="mcp-tabs-bar">
            <p class="mcp-mode-hint">{{ t('mcp.hintPrompt') }}</p>
            <button type="button" class="mcp-reveal-btn" :aria-label="connectTokenVisible ? t('mcp.hide') : t('mcp.reveal')" @click="connectTokenVisible = !connectTokenVisible">
              <EyeOff v-if="connectTokenVisible" :size="14" aria-hidden="true" />
              <Eye v-else :size="14" aria-hidden="true" />
              <span>{{ connectTokenVisible ? t('mcp.hide') : t('mcp.reveal') }}</span>
            </button>
          </div>
          <pre class="mcp-prompt-box">{{ displayedConnectPrompt }}</pre>
          <details class="mcp-manual-details">
            <summary>{{ t('mcp.manualSetup') }}</summary>
            <div class="mcp-manual-body">
              <div class="mcp-mode-tabs" role="tablist" aria-label="Manual config">
                <button type="button" role="tab" :class="{ active: connectMode === 'claude' }" :aria-selected="connectMode === 'claude'" @click="connectMode = 'claude'">{{ t('mcp.tabClaude') }}</button>
                <button type="button" role="tab" :class="{ active: connectMode === 'codex' }" :aria-selected="connectMode === 'codex'" @click="connectMode = 'codex'">{{ t('mcp.tabCodex') }}</button>
                <button type="button" role="tab" :class="{ active: connectMode === 'workbuddy' }" :aria-selected="connectMode === 'workbuddy'" @click="connectMode = 'workbuddy'">{{ t('mcp.tabWorkBuddy') }}</button>
              </div>
              <p class="mcp-mode-hint">{{ manualHint }}</p>
              <pre class="mcp-prompt-box">{{ manualSnippet }}</pre>
            </div>
          </details>
        </template>
      </div>
      <template #footer>
        <template v-if="!adminProfile">
          <Button variant="outline" @click="connectDialogOpen = false">{{ t('common.close') }}</Button>
          <Button @click="promptLoginForToken">{{ t('mcp.loginForToken') }}</Button>
        </template>
        <template v-else>
          <RouterLink to="/settings" class="mcp-manage-link" @click="connectDialogOpen = false">{{ t('mcp.manageToken') }}</RouterLink>
          <Button variant="outline" @click="connectDialogOpen = false">{{ t('common.close') }}</Button>
          <Button :disabled="!connectPrompt" @click="copyConnectPrompt">
            <Check v-if="promptCopied" :size="14" aria-hidden="true" />
            <Copy v-else :size="14" aria-hidden="true" />
            {{ promptCopied ? t('common.copied') : t('mcp.copyOneClick') }}
          </Button>
        </template>
      </template>
    </Dialog>
  </section>
</template>
