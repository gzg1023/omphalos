<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { AlertCircle, ArrowLeft, Check, ChevronRight, Clock, Download, Folder, FolderOpen, ShieldCheck, Sparkles } from 'lucide-vue-next';
import type { SkillEvaluation, SkillView, VersionView } from '@omphalos/contracts';
import { api } from './api';
import Button from './components/ui/Button.vue';
import Progress from './components/ui/Progress.vue';
import RadarChart from './components/ui/RadarChart.vue';
import { adminProfile } from './store';
import { showToast } from './store/toast';
import { buildFileTree, fileTypeIcon, flattenVisibleTree, formatFileSize, isImageFile } from './lib/file-tree';
import { formatDateTime } from './lib/date';
import { renderMarkdown, stripFrontMatter } from './lib/markdown';
import { displayActorName, displayCollection, locale, t } from './lib/i18n';

const props = defineProps<{ skillKey: string }>();
const route = useRoute();
const router = useRouter();
const isScrolled = ref(false);
const skill = ref<SkillView | null>(null);
const tab = ref<'doc' | 'files' | 'history' | 'evaluation'>('doc');
const evaluation = ref<SkillEvaluation | null>(null);
const evaluationBusy = ref(false);
const evaluationError = ref('');
const dimensionLabels = { trust: '可信任度', reliability: '可靠性', adaptability: '适用性', convention: '规范性', effectiveness: '有效性' } as const;
const dimensionColors = { trust: '#0071e3', reliability: '#10b981', adaptability: '#f59e0b', convention: '#8b5cf6', effectiveness: '#ec4899' } as const;
const dimensionKeys = ['trust', 'reliability', 'adaptability', 'convention', 'effectiveness'] as const;
const radarValues = computed(() => dimensionKeys.map((key) => ({ label: dimensionLabels[key], value: evaluation.value?.dimensions[key].score ?? 0 })));
async function loadEvaluation(): Promise<void> {
  const target = preferredVersion.value;
  if (!target) return;
  evaluationBusy.value = true; evaluationError.value = ''; evaluation.value = null;
  try { evaluation.value = await api.getEvaluation(props.skillKey, target); }
  catch (e) { evaluationError.value = e instanceof Error ? e.message : String(e); }
  finally { evaluationBusy.value = false; }
}
async function runEvaluation(): Promise<void> {
  const target = preferredVersion.value;
  if (!target) return;
  evaluationBusy.value = true; evaluationError.value = '';
  try { evaluation.value = await api.evaluateSkill(props.skillKey, target); }
  catch (e) { evaluationError.value = e instanceof Error ? e.message : String(e); }
  finally { evaluationBusy.value = false; }
}
const files = ref<Array<{ path: string; size: number; previewable: boolean }>>([]);
const filesLoaded = ref(false);
const filesLoading = ref(false);
const selectedFile = ref('');
const expandedFolders = ref(new Set<string>());
const fileContent = ref('');
const overviewMarkdown = ref('');
const overviewLoading = ref(false);
const fileLoading = ref(false);
const mdViewMode = ref<'preview' | 'code'>('preview');
const previewPre = ref<HTMLPreElement | null>(null);
const previewMarkdownEl = ref<HTMLDivElement | null>(null);
const summaryExpanded = ref(false);
let fileRequestId = 0;
const busy = ref(false);
const error = ref('');
const copied = ref(false);

const isAdmin = computed(() => adminProfile.value?.role === 'admin');
const isOwner = computed(() => Boolean(adminProfile.value && skill.value?.ownerRef === adminProfile.value.id));
const canCreateVersion = computed(() => isAdmin.value || (isOwner.value && Boolean(adminProfile.value?.canSubmit)));

const liveVersion = computed(() => skill.value?.approvalStatus === 'approved' ? skill.value.defaultVersion : null);
const preferredVersion = computed(() => skill.value?.defaultVersion ?? skill.value?.versions[0]?.version ?? '');
const preferredVersionObj = computed<VersionView | null>(() => skill.value?.versions.find((v) => v.version === preferredVersion.value) ?? null);
const pendingVersionObj = computed<VersionView | null>(() => skill.value?.versions.find((v) => v.approvalStatus === 'pending') ?? null);
const latestRejectedObj = computed<VersionView | null>(() => {
  const first = skill.value?.versions[0];
  return first?.approvalStatus === 'rejected' ? first : null;
});
const active = computed(() => skill.value?.versions.find((item) => item.version === preferredVersion.value) ?? null);
const updatedNotice = computed(() => {
  if (typeof route.query.updated !== 'string') return '';
  if (locale.value === 'en') {
    return `Version ${route.query.updated} created. ${route.query.approval === 'approved' ? 'Published.' : 'Pending review.'}`;
  }
  return `版本 ${route.query.updated} 已创建。${route.query.approval === 'approved' ? '已上线。' : '当前待审批。'}`;
});

const parsedOverviewDoc = computed(() => overviewMarkdown.value.trim() ? stripFrontMatter(overviewMarkdown.value) : null);
const renderedOverviewHtml = computed(() => parsedOverviewDoc.value?.body ? renderMarkdown(parsedOverviewDoc.value.body) : '');
const displayDescription = computed(() => {
  const raw = skill.value?.description?.trim() ?? '';
  if (raw && !/^[|>][+-]?$/.test(raw)) return raw;
  return parsedOverviewDoc.value?.frontMatter.description || '';
});
const conciseSummary = computed(() => {
  const text = displayDescription.value.replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const match = text.match(/^.+?(?:。|[.!?](?=\s|$))/);
  const firstSentence = match ? match[0].trim() : text;
  if (firstSentence.length <= 96) return firstSentence;
  return `${firstSentence.slice(0, 95)}…`;
});
const hasMoreSummary = computed(() => Boolean(displayDescription.value && conciseSummary.value && conciseSummary.value.length < displayDescription.value.replace(/\s+/g, ' ').trim().length));

const fileTree = computed(() => buildFileTree(files.value.map((f) => ({ path: f.path, size: f.size, previewable: f.previewable }))));
const visibleTreeNodes = computed(() => flattenVisibleTree(fileTree.value, expandedFolders.value));
const selectedFileMeta = computed(() => files.value.find((item) => item.path === selectedFile.value) ?? null);
const isSelectedMarkdown = computed(() => Boolean(selectedFileMeta.value?.previewable && /\.(md|markdown|mdx)$/i.test(selectedFile.value)));
const isSelectedImage = computed(() => Boolean(selectedFile.value && isImageFile(selectedFile.value)));
const isSelectedSvg = computed(() => Boolean(selectedFileMeta.value?.previewable && /\.svg$/i.test(selectedFile.value)));
const hasPreviewCodeToggle = computed(() => isSelectedMarkdown.value || isSelectedSvg.value);
const selectedImageUrl = computed(() => (isSelectedImage.value && preferredVersion.value && selectedFile.value)
  ? api.packageRawUrl(props.skillKey, preferredVersion.value, selectedFile.value)
  : '');
const imageLoadError = ref(false);
const renderedSelectedMarkdown = computed(() => {
  if (!isSelectedMarkdown.value || !fileContent.value) return '';
  const parsed = stripFrontMatter(fileContent.value);
  return renderMarkdown(parsed.body || fileContent.value);
});
const mcpEndpoint = computed(() => `${window.location.origin}/mcp`);

async function loadDetail(): Promise<void> {
  busy.value = true;
  error.value = '';
  overviewMarkdown.value = '';
  files.value = [];
  filesLoaded.value = false;
  filesLoading.value = false;
  selectedFile.value = '';
  fileContent.value = '';
  expandedFolders.value = new Set();
  summaryExpanded.value = false;
  try {
    skill.value = await api.getSkill(props.skillKey);
    evaluation.value = null;
    if (tab.value === 'evaluation') void loadEvaluation();
    await loadOverview(preferredVersion.value);
    if (tab.value === 'files') void ensureFilesLoaded();
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}

async function loadOverview(targetVersion: string): Promise<void> {
  if (!targetVersion) { overviewMarkdown.value = ''; return; }
  overviewLoading.value = true;
  try {
    const response = await api.readPackageFile(props.skillKey, targetVersion, 'SKILL.md');
    overviewMarkdown.value = response.content;
  } catch {
    overviewMarkdown.value = '';
  } finally {
    overviewLoading.value = false;
  }
}

async function ensureFilesLoaded(): Promise<void> {
  const targetVersion = preferredVersion.value;
  if (!targetVersion || filesLoaded.value || filesLoading.value) return;
  filesLoading.value = true;
  try {
    files.value = await api.listPackageFiles(props.skillKey, targetVersion);
    filesLoaded.value = true;
    expandedFolders.value = new Set();
    const initial = files.value.find((file) => file.path === 'SKILL.md') ?? files.value[0];
    if (initial) {
      if (initial.path === 'SKILL.md' && overviewMarkdown.value) {
        selectedFile.value = 'SKILL.md';
        fileContent.value = overviewMarkdown.value;
        fileLoading.value = false;
      } else {
        await openFile(initial.path, true);
      }
    } else {
      selectedFile.value = '';
      fileContent.value = '';
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    filesLoading.value = false;
  }
}

watch(isAdmin, (admin) => {
  if (!admin && tab.value === 'evaluation') tab.value = 'doc';
});
watch(tab, (next) => {
  if (next === 'files' && skill.value) void ensureFilesLoaded();
  if (next === 'evaluation' && skill.value) void loadEvaluation();
});

function toggleFolder(dirPath: string): void {
  const next = new Set(expandedFolders.value);
  if (next.has(dirPath)) next.delete(dirPath); else next.add(dirPath);
  expandedFolders.value = next;
}

async function openFile(file: string, force = false): Promise<void> {
  if (!force && selectedFile.value === file && fileContent.value && !fileLoading.value) return;
  const targetVer = preferredVersion.value;
  if (!targetVer) return;
  const requestId = ++fileRequestId;
  selectedFile.value = file;
  imageLoadError.value = false;
  const metadata = files.value.find((item) => item.path === file);
  if (isImageFile(file) && !metadata?.previewable) {
    fileLoading.value = false;
    fileContent.value = '';
    return;
  }
  if (!metadata?.previewable) {
    fileLoading.value = false;
    fileContent.value = t('detail.unsupportedPreview');
    previewPre.value?.scrollTo({ top: 0 });
    previewMarkdownEl.value?.scrollTo({ top: 0 });
    return;
  }
  fileLoading.value = true;
  try {
    const response = await api.readPackageFile(props.skillKey, targetVer, file);
    if (requestId !== fileRequestId) return;
    fileContent.value = response.content;
    previewPre.value?.scrollTo({ top: 0 });
    previewMarkdownEl.value?.scrollTo({ top: 0 });
  } catch (e) {
    if (requestId !== fileRequestId) return;
    fileContent.value = e instanceof Error ? e.message : String(e);
  } finally {
    if (requestId === fileRequestId) fileLoading.value = false;
  }
}

function versionBadgeLabel(v: VersionView): string {
  if (v.approvalStatus === 'pending') return t('detail.badgePending');
  if (v.approvalStatus === 'rejected') return t('detail.badgeRejected');
  if (skill.value?.approvalStatus === 'approved' && v.version === liveVersion.value) return t('detail.badgeCurrent');
  return '';
}

function versionBadgeClass(v: VersionView): string {
  if (v.approvalStatus === 'pending') return 'pending';
  if (v.approvalStatus === 'rejected') return 'rejected';
  if (skill.value?.approvalStatus === 'approved' && v.version === liveVersion.value) return 'approved';
  return 'history';
}

async function copyPrompt(): Promise<void> {
  if (!skill.value) return;
  const prompt = locale.value === 'en'
    ? `Please use the enterprise SkillHub MCP (${mcpEndpoint.value}) to read and apply the Skill "${skill.value.name}" (key: ${skill.value.key}${preferredVersion.value ? `, version: ${preferredVersion.value}` : ''}) to complete the following task:\n\n`
    : `请通过企业 SkillHub MCP（${mcpEndpoint.value}）读取并使用 Skill「${skill.value.name}」（key: ${skill.value.key}${preferredVersion.value ? `，版本: ${preferredVersion.value}` : ''}）完成以下任务：\n\n`;
  try {
    await navigator.clipboard.writeText(prompt);
    copied.value = true;
    setTimeout(() => copied.value = false, 2000);
  } catch { error.value = t('common.clipboardDenied'); }
}

function downloadLabel(count: number): string { return count.toLocaleString(locale.value === 'en' ? 'en-US' : 'zh-CN'); }

function goBack(): void {
  const prev = window.history.state?.back;
  if (typeof prev === 'string' && prev.startsWith('/')) {
    router.back();
  } else {
    void router.push('/');
  }
}

function handleScroll(): void {
  isScrolled.value = window.scrollY > 96;
}

onMounted(() => {
  handleScroll();
  window.addEventListener('scroll', handleScroll, { passive: true });
  void loadDetail();
  if (updatedNotice.value) showToast(updatedNotice.value);
});
onUnmounted(() => {
  window.removeEventListener('scroll', handleScroll);
});
watch(() => props.skillKey, () => { files.value = []; selectedFile.value = ''; fileContent.value = ''; overviewMarkdown.value = ''; tab.value = 'doc'; void loadDetail(); });
</script>

<template>
  <div v-if="busy && !skill" class="empty">{{ t('common.loading') }}</div>
  <div v-else-if="error && !skill" class="notice error">{{ error }}</div>
  <section v-else-if="skill" class="sd-page">
    <div v-if="canCreateVersion && pendingVersionObj" class="detail-status-banner pending" role="status">
      <div class="detail-status-banner-copy">
        <Clock :size="16" aria-hidden="true" />
        <div>
          <strong>{{ t('detail.pendingBannerTitle', { version: pendingVersionObj.version }) }}</strong>
          <span v-if="pendingVersionObj.changelog">{{ pendingVersionObj.changelog }}</span>
        </div>
      </div>
      <div v-if="isAdmin" class="detail-status-banner-actions">
        <RouterLink class="version-create-link primary" :to="`/admin/reviews?skill=${encodeURIComponent(skill.key)}&version=${encodeURIComponent(pendingVersionObj.version)}`">{{ t('detail.goReview') }}</RouterLink>
      </div>
    </div>

    <div v-else-if="canCreateVersion && latestRejectedObj" class="detail-status-banner rejected" role="alert">
      <div class="detail-status-banner-copy">
        <AlertCircle :size="16" aria-hidden="true" />
        <div>
          <strong>{{ t('detail.rejectedBannerTitle', { version: latestRejectedObj.version }) }}</strong>
          <span>{{ latestRejectedObj.reviewNote || t('detail.noReasonProvided') }}</span>
        </div>
      </div>
      <div class="detail-status-banner-actions">
        <RouterLink class="version-create-link" :to="`/skills/${encodeURIComponent(skill.key)}/versions/new?base=${encodeURIComponent(liveVersion ?? '')}`">{{ t('detail.publishNewVersion') }}</RouterLink>
      </div>
    </div>

    <div v-if="error" class="notice error">{{ error }}</div>

    <div class="sd-grid">
      <div class="sd-main">
        <div class="sd-topbar" :class="{ 'is-stuck': isScrolled }">
          <button type="button" class="sd-back-link" @click="goBack">
            <span class="ui-icon-frame"><ArrowLeft aria-hidden="true" /></span>
            <span>{{ t('detail.backToCatalog') }}</span>
          </button>
          <template v-if="isScrolled">
            <span class="sd-sticky-divider" aria-hidden="true" />
            <span class="sd-sticky-title">{{ skill.name }}</span>
          </template>
        </div>

        <div class="sd-header">
          <div class="sd-title-row">
            <h1>{{ skill.name }}</h1>
            <span v-if="skill.approvalStatus !== 'approved'" class="approval-chip pending">{{ t('detail.pendingBadge') }}</span>
          </div>
          <div class="sd-sub-meta">
            <code class="key">{{ skill.key }}</code>
            <span class="sd-meta-item">{{ skill.source === 'community' ? t('common.external') : t('common.internal') }}</span>
            <span class="collection-pill">{{ displayCollection(skill.collection) }}</span>
            <span v-if="preferredVersion" class="sd-meta-item mono">v{{ preferredVersion }}</span>
            <span class="sd-meta-item">{{ t('detail.downloadsCount', { count: downloadLabel(skill.downloadCount) }) }}</span>
            <span v-for="tag in skill.tags" :key="tag" class="tag">{{ tag }}</span>
          </div>
        </div>

        <div class="sd-tabs" role="tablist" :aria-label="skill.name">
          <button type="button" role="tab" class="sd-tab" :class="{ active: tab === 'doc' }" :aria-selected="tab === 'doc'" @click="tab = 'doc'">{{ t('detail.tabDoc') }}</button>
          <button type="button" role="tab" class="sd-tab" :class="{ active: tab === 'files' }" :aria-selected="tab === 'files'" @click="tab = 'files'">
            <span>{{ t('detail.tabFiles') }}</span>
            <span v-if="files.length" class="sd-tab-count">{{ files.length }}</span>
          </button>
          <button type="button" role="tab" class="sd-tab" :class="{ active: tab === 'history' }" :aria-selected="tab === 'history'" @click="tab = 'history'">
            <span>{{ t('detail.tabHistory') }}</span>
            <span v-if="skill.versions.length" class="sd-tab-count">{{ skill.versions.length }}</span>
          </button>
          <button v-if="isAdmin" type="button" role="tab" class="sd-tab" :class="{ active: tab === 'evaluation' }" :aria-selected="tab === 'evaluation'" @click="tab = 'evaluation'">{{ locale === 'en' ? 'Evaluation' : '评测报告' }}</button>
        </div>

        <section v-if="tab === 'doc'" class="sd-doc-section">
          <div v-if="overviewLoading" class="sd-skeleton-doc" :aria-label="t('common.loading')">
            <span class="sd-skel sd-skel-h1" />
            <span class="sd-skel sd-skel-line" />
            <span class="sd-skel sd-skel-line short" />
            <span class="sd-skel sd-skel-h2" />
            <span class="sd-skel sd-skel-line" />
            <span class="sd-skel sd-skel-line" />
            <span class="sd-skel sd-skel-line mid" />
          </div>
          <div v-else-if="renderedOverviewHtml" class="skill-markdown-body sd-markdown-direct" v-html="renderedOverviewHtml" />
          <p v-else class="sd-doc-fallback">{{ displayDescription || t('common.noDescription') }}</p>
        </section>

        <section v-else-if="tab === 'files'" class="sd-files-section">
          <div v-if="!skill.versions.length" class="empty">{{ t('detail.noFiles') }}</div>
          <div v-else-if="filesLoading && !files.length" class="sd-skeleton-files" :aria-label="t('common.loading')">
            <div class="sd-skeleton-tree">
              <span class="sd-skel sd-skel-line mid" />
              <span class="sd-skel sd-skel-line short" />
              <span class="sd-skel sd-skel-line" />
              <span class="sd-skel sd-skel-line mid" />
            </div>
            <div class="sd-skeleton-preview">
              <span class="sd-skel sd-skel-h2" />
              <span class="sd-skel sd-skel-line" />
              <span class="sd-skel sd-skel-line" />
              <span class="sd-skel sd-skel-line short" />
            </div>
          </div>
          <div v-else class="detail-layout sd-files-layout">
            <aside class="detail-sidebar file-tree-panel" :aria-label="t('detail.fileTreeTitle')">
              <div class="file-tree-heading"><span>{{ t('detail.fileTreeTitle') }}</span><span>{{ files.length }}</span></div>
              <div class="file-tree" role="tree" :aria-label="`${skill.name} ${t('detail.tabFiles')}`">
                <button v-for="{ node, depth } in visibleTreeNodes" :key="node.path" class="file-tree-row" :class="{ selected: node.type === 'file' && selectedFile === node.path, 'is-directory': node.type === 'directory' }" role="treeitem" :aria-level="depth + 1" :aria-expanded="node.type === 'directory' ? expandedFolders.has(node.path) : undefined" :aria-selected="node.type === 'file' ? selectedFile === node.path : undefined" :style="{ '--tree-depth': depth }" :title="node.path || node.name" @click="node.type === 'directory' ? toggleFolder(node.path) : openFile(node.path)">
                  <ChevronRight v-if="node.type === 'directory'" class="file-tree-chevron" :class="{ expanded: expandedFolders.has(node.path) }" aria-hidden="true" />
                  <span v-else class="file-tree-chevron-spacer" aria-hidden="true"></span>
                  <component :is="node.type === 'directory' ? (expandedFolders.has(node.path) ? FolderOpen : Folder) : fileTypeIcon(node.name)" class="file-tree-icon" :class="{ 'folder-icon': node.type === 'directory' }" aria-hidden="true" />
                  <span class="file-tree-name">{{ node.name }}</span>
                  <small v-if="node.type === 'file'">{{ formatFileSize(node.size) }}</small>
                </button>
              </div>
            </aside>
            <section class="file-preview">
              <div class="preview-head">
                <strong>{{ selectedFile || t('detail.selectFile') }}</strong>
                <div class="preview-head-meta">
                  <span v-if="fileLoading" class="preview-loading-tag">{{ t('detail.reading') }}</span>
                  <div v-if="hasPreviewCodeToggle" class="file-view-toggle" role="tablist">
                    <button type="button" role="tab" :aria-selected="mdViewMode === 'preview'" :class="{ active: mdViewMode === 'preview' }" @click="mdViewMode = 'preview'">{{ t('detail.preview') }}</button>
                    <button type="button" role="tab" :aria-selected="mdViewMode === 'code'" :class="{ active: mdViewMode === 'code' }" @click="mdViewMode = 'code'">{{ t('detail.code') }}</button>
                  </div>
                  <code v-if="active">v{{ active.version }}</code>
                </div>
              </div>
              <div v-if="fileLoading" class="sd-skeleton-file-body" :aria-label="t('common.loading')">
                <span class="sd-skel sd-skel-line" />
                <span class="sd-skel sd-skel-line" />
                <span class="sd-skel sd-skel-line mid" />
                <span class="sd-skel sd-skel-line short" />
              </div>
              <div
                v-else-if="isSelectedImage && (!isSelectedSvg || mdViewMode === 'preview')"
                class="file-preview-image"
              >
                <div v-if="imageLoadError" class="empty">{{ t('detail.imageError') }}</div>
                <img v-else :key="selectedImageUrl" :src="selectedImageUrl" :alt="selectedFile" @error="imageLoadError = true" />
              </div>
              <div
                v-else-if="isSelectedMarkdown && mdViewMode === 'preview'"
                ref="previewMarkdownEl"
                class="file-preview-markdown skill-markdown-body"
                :class="{ 'is-loading': fileLoading }"
                v-html="renderedSelectedMarkdown"
              />
              <pre v-else ref="previewPre" :class="{ 'is-loading': fileLoading }">{{ fileContent || (fileLoading ? t('common.loading') : '') }}</pre>
            </section>
          </div>
        </section>

        <section v-else-if="tab === 'history'" class="sd-history-panel">
          <div v-if="!skill.versions.length" class="empty">{{ t('detail.noHistory') }}</div>
          <ul v-else class="sd-ver-list">
            <li v-for="version in skill.versions" :key="version.id" class="sd-ver-row">
              <div class="sd-ver-main">
                <div class="sd-ver-head">
                  <strong class="mono">v{{ version.version }}</strong>
                  <span v-if="versionBadgeLabel(version)" class="version-status-pill" :class="versionBadgeClass(version)">{{ versionBadgeLabel(version) }}</span>
                  <span class="sd-ver-meta">{{ displayActorName(version.createdByName) }} · {{ formatDateTime(version.createdAt) }}</span>
                </div>
                <p class="sd-ver-changelog">{{ version.changelog || t('detail.noChangelog') }}</p>
                <p v-if="version.approvalStatus === 'rejected' && version.reviewNote" class="sd-history-reject">{{ t('detail.rejectReason', { reason: version.reviewNote }) }}</p>
              </div>
              <div class="sd-ver-actions">
                <a
                  v-if="skill.approvalStatus === 'approved' && version.approvalStatus === 'approved'"
                  :href="api.downloadUrl(skill.key, version.version)"
                  class="sd-ver-dl-btn"
                >
                  <Download :size="14" aria-hidden="true" />
                  <span>{{ t('common.download') }}</span>
                </a>
                <span v-else class="sd-ver-unavailable">{{ version.approvalStatus === 'rejected' ? t('detail.statusRejected') : t('detail.statusPending') }}</span>
              </div>
            </li>
          </ul>
        </section>
        <section v-else-if="isAdmin" class="evaluation-panel">
          <div v-if="evaluationError" class="notice error" role="alert">{{ evaluationError }}</div>
          <div v-else-if="evaluationBusy" class="evaluation-loading" aria-label="正在分析">
            <span class="sd-skel sd-skel-h2" />
            <span class="sd-skel sd-skel-line" />
            <span class="sd-skel sd-skel-line mid" />
            <span class="sd-skel sd-skel-line short" />
          </div>
          <div v-else-if="!evaluation" class="evaluation-empty-state">
            <span class="evaluation-empty-icon"><ShieldCheck :size="24" aria-hidden="true" /></span>
            <strong>{{ locale === 'en' ? 'No evaluation report yet' : '暂无评测报告' }}</strong>
            <p>{{ locale === 'en' ? 'Static quality and safety analysis has not been run for the current version.' : '当前版本尚未运行静态质量与安全评测。' }}</p>
            <Button v-if="isAdmin && preferredVersion" variant="outline" :disabled="evaluationBusy" @click="runEvaluation">
              <Sparkles :size="15" aria-hidden="true" />
              <span>{{ locale === 'en' ? 'Run AI Analysis' : 'AI 分析' }}</span>
            </Button>
          </div>
          <template v-else>
            <div v-if="isAdmin && preferredVersion" class="evaluation-toolbar">
              <Button variant="outline" size="sm" :disabled="evaluationBusy" @click="runEvaluation">{{ evaluationBusy ? '分析中…' : '重新分析' }}</Button>
            </div>
            <div class="evaluation-overview">
              <RadarChart class="evaluation-radar" :values="radarValues" :max="5" />
              <div><strong class="evaluation-grade">{{ evaluation.grade }}</strong><span class="evaluation-score">{{ evaluation.score.toFixed(2) }} / 5</span><p>{{ evaluation.summary }}</p></div>
            </div>
            <p v-if="evaluation.rubricVersion === 'demo'" class="evaluation-note"><strong>示例数据，仅用于界面预览，未经 AI 分析或安全检查。</strong></p>
            <p v-else-if="evaluation.risk" class="evaluation-risk" role="alert">安全风险：{{ evaluation.riskDetails }}（直接判为 D）</p>
            <p v-else class="evaluation-note">AI 静态分析未发现具体安全风险，不代表安全保证。</p>
            <p class="evaluation-note">版本 v{{ evaluation.version }} · {{ formatDateTime(evaluation.createdAt) }} · {{ evaluation.rubricVersion === 'demo' ? '界面预览数据' : 'AI 静态分析，未实际运行' }}</p>
            <p v-if="evaluation.omittedFiles.length" class="evaluation-note">未分析文件：{{ evaluation.omittedFiles.join('、') }}</p>
            <div v-for="key in dimensionKeys" :key="key" class="evaluation-dimension">
              <div>
                <strong class="evaluation-dimension-title"><span class="evaluation-dot" :style="{ background: dimensionColors[key] }" aria-hidden="true" />{{ dimensionLabels[key] }}</strong>
                <span>{{ evaluation.dimensions[key].score.toFixed(1) }} / 5</span>
              </div>
              <Progress :value="evaluation.dimensions[key].score" :max="5" :label="dimensionLabels[key]" :color="dimensionColors[key]" />
              <p>{{ evaluation.dimensions[key].explanation }}</p>
            </div>
          </template>
        </section>
      </div>

      <aside class="sd-aside" :aria-label="t('detail.basicInfo')">
        <div class="sd-actions">
          <button type="button" class="sd-btn-primary" @click="copyPrompt">
            <Check v-if="copied" :size="16" aria-hidden="true" />
            <Sparkles v-else :size="16" aria-hidden="true" />
            <span>{{ copied ? t('common.copied') : t('detail.copyAgentPrompt') }}</span>
          </button>
          <div class="sd-actions-secondary" :class="{ 'has-two': canCreateVersion }">
            <a v-if="skill.approvalStatus === 'approved' && liveVersion" :href="api.downloadUrl(skill.key, liveVersion)" class="sd-btn-secondary">
              <Download :size="15" aria-hidden="true" />
              <span>{{ t('detail.downloadZip') }}</span>
            </a>
            <button v-else type="button" class="sd-btn-secondary disabled" disabled>{{ t('detail.downloadAfterApproval') }}</button>
            <RouterLink v-if="canCreateVersion && !skill.pendingVersion" class="sd-btn-ghost" :to="`/skills/${encodeURIComponent(skill.key)}/versions/new?base=${encodeURIComponent(liveVersion ?? preferredVersion)}`">{{ t('detail.publishNewVersion') }}</RouterLink>
            <button v-else-if="canCreateVersion" type="button" class="sd-btn-ghost disabled" disabled :title="t('detail.inReviewTip', { version: skill.pendingVersion ?? '' })">{{ t('detail.inReview') }}</button>
          </div>
        </div>

        <div v-if="displayDescription" class="sd-aside-block">
          <h2>{{ t('detail.overview') }}</h2>
          <p class="sd-overview-text">{{ summaryExpanded ? displayDescription : conciseSummary }}</p>
          <button v-if="hasMoreSummary" type="button" class="sd-expand-btn" @click="summaryExpanded = !summaryExpanded">
            {{ summaryExpanded ? t('detail.collapse') : t('detail.expandAll') }}
          </button>
        </div>

        <div class="sd-aside-block">
          <h2>{{ t('detail.basicInfo') }}</h2>
          <dl class="sd-info-list">
            <div><dt>{{ t('detail.maintainer') }}</dt><dd>{{ displayActorName(preferredVersionObj?.createdByName) }}</dd></div>
            <div><dt>{{ t('detail.lastUpdated') }}</dt><dd>{{ formatDateTime(preferredVersionObj?.createdAt || skill.updatedAt) }}</dd></div>
          </dl>
        </div>

        <div class="sd-aside-block">
          <h2>{{ t('detail.updateHistory') }}</h2>
          <div v-if="!skill.versions.length" class="sd-aside-empty">{{ t('detail.noVersion') }}</div>
          <template v-else>
            <ul class="sd-history-list">
              <li v-for="version in skill.versions.slice(0, 3)" :key="version.id" class="sd-history-item">
                <div class="sd-history-head">
                  <div class="sd-history-ver">
                    <strong class="mono">v{{ version.version }}</strong>
                    <span v-if="versionBadgeLabel(version)" class="version-status-pill" :class="versionBadgeClass(version)">{{ versionBadgeLabel(version) }}</span>
                  </div>
                  <span class="sd-history-date">{{ formatDateTime(version.createdAt) }}</span>
                </div>
                <p v-if="version.changelog" class="sd-history-note">{{ version.changelog }}</p>
                <p v-if="version.approvalStatus === 'rejected' && version.reviewNote" class="sd-history-reject">{{ version.reviewNote }}</p>
              </li>
            </ul>
            <button v-if="skill.versions.length > 3" type="button" class="sd-expand-btn" @click="tab = 'history'">
              {{ t('detail.viewAllVersions', { count: skill.versions.length }) }}
            </button>
          </template>
        </div>
      </aside>
    </div>
  </section>
</template>
