<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { RefreshCw, Search } from 'lucide-vue-next';
import type { UsageEventKind, UsageStatsResponse } from '@omphalos/contracts';
import { api } from './api';
import { formatDateTime } from './lib/date';
import { formatFileSize } from './lib/file-tree';
import { displayActorName, locale, t } from './lib/i18n';
import Button from './components/ui/Button.vue';
import Input from './components/ui/Input.vue';
import PaginationBar from './components/ui/PaginationBar.vue';
import Select from './components/ui/Select.vue';

const PAGE_SIZE = 20;

const data = ref<UsageStatsResponse | null>(null);
const loading = ref(true);
const error = ref('');
const page = ref(1);
const kindFilter = ref<'all' | UsageEventKind>('all');
const skillQuery = ref('');
const eventsSection = ref<HTMLElement | null>(null);

const kindOptions = computed(() => [
  { value: 'all', label: t('usage.filterKindAll') },
  { value: 'mcp_search', label: t('usage.kindSearch') },
  { value: 'mcp_get_skill', label: t('usage.kindGetSkill') },
  { value: 'mcp_read_file', label: t('usage.kindReadFile') },
  { value: 'download', label: t('usage.kindDownload') },
]);

function kindLabel(kind: UsageEventKind): string {
  if (kind === 'mcp_search') return t('usage.kindSearch');
  if (kind === 'mcp_get_skill') return t('usage.kindGetSkill');
  if (kind === 'mcp_read_file') return t('usage.kindReadFile');
  return t('usage.kindDownload');
}

function formatSearchDetail(detail: string | null): string {
  if (!detail) return '—';
  const qMatch = detail.match(/(?:^|, )q=([^,]+)/);
  const totalMatch = detail.match(/(?:^|, )total=(\d+)/);
  if (!qMatch && !totalMatch) return detail;
  if (locale.value === 'en') {
    const parts: string[] = [];
    if (qMatch) parts.push(`"${qMatch[1]}"`);
    if (totalMatch) parts.push(`${totalMatch[1]} results`);
    return parts.join(' · ');
  }
  const parts: string[] = [];
  if (qMatch) parts.push(`关键词「${qMatch[1]}」`);
  if (totalMatch) parts.push(`命中 ${totalMatch[1]} 条`);
  return parts.join(' · ');
}

async function loadUsage(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    data.value = await api.getAdminUsage({
      limit: PAGE_SIZE,
      offset: (page.value - 1) * PAGE_SIZE,
      kind: kindFilter.value === 'all' ? undefined : kindFilter.value,
      skillKey: skillQuery.value.trim() || undefined,
    });
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    loading.value = false;
  }
}

watch([kindFilter, skillQuery], () => {
  page.value = 1;
  void loadUsage();
});

watch(page, () => {
  void loadUsage();
});

onMounted(() => {
  void loadUsage();
});
</script>

<template>
  <section class="usage-page">
    <div class="topline">
      <div>
        <h1>{{ t('usage.title') }}</h1>
        <p>{{ t('usage.subtitle') }}</p>
      </div>
      <div class="toolbar">
        <Button variant="outline" :disabled="loading" @click="loadUsage">
          <RefreshCw :size="15" aria-hidden="true" />
          {{ t('usage.refresh') }}
        </Button>
      </div>
    </div>

    <div v-if="error" class="notice error" role="alert">{{ error }}</div>

    <template v-if="data">
      <div class="usage-summary-grid">
        <div class="usage-stat-card">
          <span class="usage-stat-label">{{ t('usage.totalCalls') }}</span>
          <strong class="usage-stat-value">{{ data.summary.totalCalls.toLocaleString() }}</strong>
          <span class="usage-stat-sub">{{ t('usage.calls24h') }} {{ data.summary.calls24h.toLocaleString() }} · {{ t('usage.calls7d') }} {{ data.summary.calls7d.toLocaleString() }}</span>
        </div>
        <div class="usage-stat-card">
          <span class="usage-stat-label">{{ t('usage.avgDuration') }}</span>
          <strong class="usage-stat-value">{{ data.summary.avgDurationMs }} <small>ms</small></strong>
          <span class="usage-stat-sub">P95 {{ data.summary.p95DurationMs }} ms · {{ t('usage.errorCalls') }} {{ data.summary.errorCalls }}</span>
        </div>
        <div class="usage-stat-card">
          <span class="usage-stat-label">{{ t('usage.lastCalled') }}</span>
          <strong class="usage-stat-value usage-stat-time">{{ data.summary.lastCalledAt ? formatDateTime(data.summary.lastCalledAt) : '—' }}</strong>
          <span class="usage-stat-sub">{{ t('usage.kindSearch') }} {{ data.summary.byKind.mcp_search }} · {{ t('usage.kindGetSkill') }} {{ data.summary.byKind.mcp_get_skill }}</span>
        </div>
        <div class="usage-stat-card">
          <span class="usage-stat-label">{{ t('usage.kindReadFile') }} / {{ t('usage.kindDownload') }}</span>
          <strong class="usage-stat-value">{{ (data.summary.byKind.mcp_read_file + data.summary.byKind.download).toLocaleString() }}</strong>
          <span class="usage-stat-sub">{{ t('usage.kindReadFile') }} {{ data.summary.byKind.mcp_read_file }} · {{ t('usage.kindDownload') }} {{ data.summary.byKind.download }}</span>
        </div>
      </div>

      <div v-if="data.summary.topSkills.length || data.summary.topAccounts.length" class="usage-ranks-grid">
        <div class="usage-rank-panel">
          <h2>{{ t('usage.topSkills') }}</h2>
          <ul class="usage-rank-list">
            <li v-for="item in data.summary.topSkills" :key="item.skillKey">
              <code>{{ item.skillKey }}</code>
              <span><strong>{{ item.calls }}</strong> · {{ formatDateTime(item.lastCalledAt) }}</span>
            </li>
          </ul>
        </div>
        <div class="usage-rank-panel">
          <h2>{{ t('usage.topAccounts') }}</h2>
          <ul class="usage-rank-list">
            <li v-for="item in data.summary.topAccounts" :key="item.accountId || item.accountName">
              <strong class="usage-rank-name">{{ item.accountId ? displayActorName(item.accountName) : t('usage.anonymous') }}</strong>
              <span><strong>{{ item.calls }}</strong> · {{ formatDateTime(item.lastCalledAt) }}</span>
            </li>
          </ul>
        </div>
      </div>

      <section ref="eventsSection" class="usage-events-section">
        <div class="usage-events-header">
          <div class="usage-events-title">
            <h2>{{ t('usage.recentEvents') }}</h2>
            <span class="usage-events-count">{{ data.totalEvents }}</span>
          </div>
          <div class="usage-events-filters">
            <div class="usage-kind-select">
              <Select v-model="kindFilter" :options="kindOptions" />
            </div>
            <div class="skill-search-wrap usage-skill-search">
              <Search :size="16" aria-hidden="true" />
              <Input v-model="skillQuery" :placeholder="t('usage.searchSkillPlaceholder')" />
            </div>
          </div>
        </div>

        <div v-if="!data.events.length" class="empty">{{ t('usage.empty') }}</div>
        <div v-else class="usage-table-wrap">
          <table class="accounts-table usage-table">
            <thead>
              <tr>
                <th>{{ t('usage.colTime') }}</th>
                <th>{{ t('usage.colCaller') }}</th>
                <th>{{ t('usage.colAction') }}</th>
                <th>{{ t('usage.colTarget') }}</th>
                <th>{{ t('usage.colDuration') }}</th>
                <th>{{ t('usage.colStatus') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="event in data.events" :key="event.id">
                <td class="mono">{{ formatDateTime(event.createdAt) }}</td>
                <td>
                  <span>{{ event.accountId ? displayActorName(event.accountName) : t('usage.anonymous') }}</span>
                  <code v-if="event.username" class="usage-username">{{ event.username }}</code>
                  <span v-if="event.clientName" class="usage-client-pill">{{ event.clientName }}</span>
                </td>
                <td>{{ kindLabel(event.kind) }}</td>
                <td>
                  <template v-if="event.skillKey">
                    <code>{{ event.skillKey }}</code>
                    <span v-if="event.version" class="usage-ver">v{{ event.version }}</span>
                  </template>
                  <span v-else class="hint">{{ formatSearchDetail(event.detail) }}</span>
                </td>
                <td class="mono">
                  {{ event.durationMs }} ms<span v-if="event.payloadBytes > 0" class="usage-ver">· {{ formatFileSize(event.payloadBytes) }}</span>
                </td>
                <td>
                  <span class="approval-chip" :class="event.status === 'ok' ? 'approved' : 'rejected'">
                    {{ event.status === 'ok' ? t('usage.statusOk') : t('usage.statusError') }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <PaginationBar
          v-if="data.totalEvents > 0"
          v-model:page="page"
          :total="data.totalEvents"
          :page-size="PAGE_SIZE"
          :unit="t('usage.unitEvent')"
          :aria-label="t('usage.title')"
          :scroll-target="eventsSection"
        />
      </section>
    </template>
    <div v-else-if="loading" class="empty">{{ t('common.loading') }}</div>
  </section>
</template>
