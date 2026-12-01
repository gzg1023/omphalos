<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import type { SkillView, VersionView } from '@omphalos/contracts';
import { ArrowUpRight, CheckCircle2, Clock, Download, GitBranch, History, Plus, Search, XCircle } from 'lucide-vue-next';
import { api } from './api';
import { adminProfile } from './store';
import { formatDateTime } from './lib/date';
import { displayActorName, displayCollection, locale, t } from './lib/i18n';
import Button from './components/ui/Button.vue';
import Dialog from './components/ui/Dialog.vue';
import Input from './components/ui/Input.vue';

type StatusFilter = 'all' | 'approved' | 'pending' | 'rejected';

const router = useRouter();
const items = ref<SkillView[]>([]);
const loading = ref(true);
const error = ref('');
const search = ref('');
const statusFilter = ref<StatusFilter>('all');

const historyOpen = ref(false);
const historySkill = ref<SkillView | null>(null);

const canSubmit = computed(() => Boolean(adminProfile.value && (adminProfile.value.role === 'admin' || adminProfile.value.canSubmit)));

function hasPending(skill: SkillView): boolean {
  return skill.approvalStatus !== 'approved' || Boolean(skill.pendingVersion) || skill.versions.some((v) => v.approvalStatus === 'pending');
}
function hasRejected(skill: SkillView): boolean {
  return skill.versions.some((v) => v.approvalStatus === 'rejected');
}
function latestVersionEntry(skill: SkillView): VersionView | null {
  return skill.versions[0] ?? null;
}
function latestRejectedNotice(skill: SkillView): VersionView | null {
  const top = latestVersionEntry(skill);
  if (top?.approvalStatus === 'rejected') return top;
  return null;
}

const counts = computed(() => ({
  all: items.value.length,
  approved: items.value.filter((s) => s.approvalStatus === 'approved').length,
  pending: items.value.filter((s) => hasPending(s)).length,
  rejected: items.value.filter((s) => hasRejected(s)).length,
}));

const statusTabs = computed<Array<{ key: StatusFilter; label: string; count: number }>>(() => [
  { key: 'all', label: t('mySkills.tabAll'), count: counts.value.all },
  { key: 'approved', label: t('mySkills.tabApproved'), count: counts.value.approved },
  { key: 'pending', label: t('mySkills.tabPending'), count: counts.value.pending },
  { key: 'rejected', label: t('mySkills.tabRejected'), count: counts.value.rejected },
]);

const filteredItems = computed(() => {
  const needle = search.value.trim().toLowerCase();
  return items.value.filter((skill) => {
    if (statusFilter.value === 'approved' && skill.approvalStatus !== 'approved') return false;
    if (statusFilter.value === 'pending' && !hasPending(skill)) return false;
    if (statusFilter.value === 'rejected' && !hasRejected(skill)) return false;
    if (!needle) return true;
    return skill.name.toLowerCase().includes(needle)
      || skill.key.toLowerCase().includes(needle)
      || skill.collection.toLowerCase().includes(needle)
      || skill.tags.some((tag) => tag.toLowerCase().includes(needle));
  });
});

function isAutoApproved(v: VersionView): boolean {
  if (v.approvalStatus !== 'approved') return false;
  if (!v.reviewedBy) return true;
  return v.reviewedBy === v.createdByName && v.reviewedAt === v.createdAt && !v.reviewNote;
}

function versionStatusLabel(v: VersionView): string {
  if (v.approvalStatus === 'pending') return t('detail.statusPending');
  if (v.approvalStatus === 'rejected') return t('detail.statusRejected');
  return isAutoApproved(v) ? t('mySkills.statusAutoApproved') : t('mySkills.statusApproved');
}

function versionStatusClass(v: VersionView): string {
  if (v.approvalStatus === 'pending') return 'pending';
  if (v.approvalStatus === 'rejected') return 'rejected';
  return 'approved';
}

function openHistory(skill: SkillView): void {
  historySkill.value = skill;
  historyOpen.value = true;
}

function goNewVersion(skill: SkillView): void {
  void router.push(`/skills/${encodeURIComponent(skill.key)}/versions/new`);
}

async function loadMySkills(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    items.value = await api.listMySkills();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void loadMySkills();
});
</script>

<template>
  <section class="my-skills-page">
    <div class="my-skills-header">
      <h1>{{ t('mySkills.title') }}</h1>
      <div class="my-skills-header-actions">
        <div class="search-wrap my-skills-search">
          <Search class="search-icon" :size="16" aria-hidden="true" />
          <Input v-model="search" class="search search-input" :placeholder="t('mySkills.searchPlaceholder')" />
        </div>
        <Button v-if="canSubmit" @click="router.push('/submit')">
          <Plus :size="15" aria-hidden="true" /> {{ t('mySkills.submitSkill') }}
        </Button>
      </div>
    </div>

    <div class="my-skills-tabs-row">
      <div class="source-tabs" role="tablist" aria-label="Status">
        <button
          v-for="tab in statusTabs"
          :key="tab.key"
          type="button"
          role="tab"
          class="source-primary-tab"
          :class="{ active: statusFilter === tab.key }"
          :aria-selected="statusFilter === tab.key"
          @click="statusFilter = tab.key"
        >
          <span>{{ tab.label }}</span>
          <span class="source-tab-count">{{ tab.count }}</span>
        </button>
      </div>
    </div>

    <div v-if="error" class="notice error" role="alert">{{ error }}</div>

    <div v-if="loading && !items.length" class="empty">{{ t('mySkills.loading') }}</div>

    <div v-else-if="!items.length" class="my-skills-empty">
      <strong>{{ t('mySkills.emptyTitle') }}</strong>
      <Button v-if="canSubmit" @click="router.push('/submit')">
        <Plus :size="15" aria-hidden="true" /> {{ t('mySkills.submitFirst') }}
      </Button>
    </div>

    <div v-else-if="!filteredItems.length" class="empty">{{ t('mySkills.emptyFiltered') }}</div>

    <div v-else class="my-skills-list">
      <article v-for="skill in filteredItems" :key="skill.key" class="my-skill-row">
        <div class="my-skill-main">
          <div class="my-skill-head">
            <RouterLink :to="`/skills/${encodeURIComponent(skill.key)}`" class="my-skill-title">{{ skill.name }}</RouterLink>
            <code class="key">{{ skill.key }}</code>
            <span v-if="skill.approvalStatus === 'approved' && skill.defaultVersion" class="release stable">{{ t('mySkills.liveVersion', { version: skill.defaultVersion }) }}</span>
            <span v-else class="my-skill-status-pill draft">{{ t('mySkills.unpublished') }}</span>
            <span v-if="skill.pendingVersion" class="approval-chip pending">{{ t('mySkills.versionPending', { version: skill.pendingVersion }) }}</span>
            <span v-if="latestRejectedNotice(skill)" class="my-skill-status-pill rejected">{{ t('mySkills.versionRejected', { version: latestRejectedNotice(skill)!.version }) }}</span>
          </div>

          <div class="my-skill-meta">
            <span>{{ displayCollection(skill.collection) }}</span>
            <span><Download :size="12" aria-hidden="true" /> {{ t('mySkills.usageCount', { count: skill.downloadCount.toLocaleString(locale === 'en' ? 'en-US' : 'zh-CN') }) }}</span>
            <span>{{ t('mySkills.versionCount', { count: skill.versions.length }) }}</span>
            <span>{{ t('mySkills.updatedAt', { time: formatDateTime(skill.updatedAt) }) }}</span>
          </div>

          <div v-if="latestRejectedNotice(skill)" class="my-skill-rejection">
            <XCircle :size="14" aria-hidden="true" />
            <span>
              {{ t('mySkills.rejectedInline', { version: latestRejectedNotice(skill)!.version, reason: latestRejectedNotice(skill)!.reviewNote || t('detail.noReasonProvided') }) }}
              <template v-if="latestRejectedNotice(skill)!.reviewedAt"> · {{ displayActorName(latestRejectedNotice(skill)!.reviewedBy) }} {{ formatDateTime(latestRejectedNotice(skill)!.reviewedAt!) }}</template>
            </span>
          </div>
        </div>

        <div class="my-skill-actions">
          <Button
            v-if="canSubmit"
            size="sm"
            :disabled="hasPending(skill)"
            :title="hasPending(skill) ? t('mySkills.pendingTip') : undefined"
            @click="goNewVersion(skill)"
          >
            <GitBranch :size="14" aria-hidden="true" /> {{ hasPending(skill) ? t('detail.inReview') : t('detail.publishNewVersion') }}
          </Button>
          <Button variant="outline" size="sm" @click="openHistory(skill)">
            <History :size="14" aria-hidden="true" /> {{ t('mySkills.approvalHistory') }}
          </Button>
          <RouterLink :to="`/skills/${encodeURIComponent(skill.key)}`" class="my-skill-detail-link" :aria-label="t('common.detail')">
            {{ t('common.detail') }} <ArrowUpRight :size="14" aria-hidden="true" />
          </RouterLink>
        </div>
      </article>
    </div>

    <Dialog
      v-model:open="historyOpen"
      :title="historySkill ? t('mySkills.historyTitle', { name: historySkill.name }) : t('mySkills.approvalHistory')"
      size="md"
    >
      <div v-if="historySkill" class="approval-timeline">
        <div v-if="!historySkill.versions.length" class="settings-empty">{{ t('mySkills.noVersionRecord') }}</div>
        <div v-for="v in historySkill.versions" :key="v.id" class="approval-timeline-item">
          <div class="approval-timeline-head">
            <div class="approval-timeline-ver">
              <strong>v{{ v.version }}</strong>
              <span class="approval-timeline-badge" :class="versionStatusClass(v)">
                <Clock v-if="v.approvalStatus === 'pending'" :size="12" aria-hidden="true" />
                <XCircle v-else-if="v.approvalStatus === 'rejected'" :size="12" aria-hidden="true" />
                <CheckCircle2 v-else :size="12" aria-hidden="true" />
                {{ versionStatusLabel(v) }}
              </span>
            </div>
            <span class="approval-timeline-time">{{ formatDateTime(v.createdAt) }}</span>
          </div>

          <p v-if="v.changelog" class="approval-timeline-changelog">{{ v.changelog }}</p>

          <p class="approval-timeline-audit" :class="{ rejected: v.approvalStatus === 'rejected' }">
            <template v-if="v.approvalStatus === 'pending'">{{ t('mySkills.auditPending') }}</template>
            <template v-else-if="v.approvalStatus === 'rejected'">
              {{ t('mySkills.auditRejected', { reviewer: displayActorName(v.reviewedBy), time: v.reviewedAt ? formatDateTime(v.reviewedAt) : '—', reason: v.reviewNote || t('detail.noReasonProvided') }) }}
            </template>
            <template v-else-if="isAutoApproved(v)">{{ t('mySkills.auditAuto') }}</template>
            <template v-else-if="v.reviewedBy">
              {{ t('mySkills.auditApproved', { reviewer: displayActorName(v.reviewedBy), time: v.reviewedAt ? formatDateTime(v.reviewedAt) : '—' }) }}<template v-if="v.reviewNote"> · {{ v.reviewNote }}</template>
            </template>
            <template v-else>{{ t('mySkills.auditApprovedFallback') }}</template>
          </p>
        </div>
      </div>
      <template #footer>
        <Button
          v-if="historySkill && canSubmit"
          variant="outline"
          :disabled="hasPending(historySkill)"
          :title="hasPending(historySkill) ? t('mySkills.pendingTip') : undefined"
          @click="historyOpen = false; goNewVersion(historySkill)"
        >
          <GitBranch :size="14" aria-hidden="true" /> {{ hasPending(historySkill) ? t('detail.inReview') : t('detail.publishNewVersion') }}
        </Button>
        <Button @click="historyOpen = false">{{ t('common.close') }}</Button>
      </template>
    </Dialog>
  </section>
</template>
