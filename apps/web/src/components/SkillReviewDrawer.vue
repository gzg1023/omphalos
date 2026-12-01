<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { diffLines } from 'diff';
import { Check, ChevronRight, Download, Folder, FolderOpen, GitCompare, Trash2, X } from 'lucide-vue-next';
import type { AccessLevelRule, FileDiffEntry, SkillMinLevel, SkillSource, SkillView, VersionDiffResult, VersionView } from '@omphalos/contracts';
import { api } from '../api';
import { refreshPendingReviewCount } from '../store';
import { showErrorToast, showToast } from '../store/toast';
import { buildFileTree, fileTypeIcon, flattenVisibleTree, formatFileSize, isImageFile } from '../lib/file-tree';
import { formatDateTime } from '../lib/date';
import { DEFAULT_LEVEL_RULES, skillMinLevelOptions } from '../lib/levels';
import { renderMarkdown, stripFrontMatter } from '../lib/markdown';
import { displayActorName, displayCollection, locale, t } from '../lib/i18n';
import Button from './ui/Button.vue';
import Dialog from './ui/Dialog.vue';
import Label from './ui/Label.vue';
import MultiSelect from './ui/MultiSelect.vue';
import Select from './ui/Select.vue';
import Textarea from './ui/Textarea.vue';

const open = defineModel<boolean>('open', { default: false });
const props = defineProps<{
  skillKey: string;
  initialVersion?: string;
  tagCatalog: string[];
  collectionCatalog?: string[];
  levelRules?: AccessLevelRule[];
}>();
const emit = defineEmits<{ changed: []; deleted: [key: string] }>();

const dialog = ref<HTMLDialogElement | null>(null);
let suppressNextCancel = false;

const skill = ref<SkillView | null>(null);
const loading = ref(false);
const busy = ref(false);
const error = ref('');

const innerTab = ref<'review' | 'history' | 'settings'>('review');
const selectedVersion = ref('');
const diffResult = ref<VersionDiffResult | null>(null);
const diffLoading = ref(false);
const onlyChanged = ref(true);
const contentView = ref<'diff' | 'full'>('diff');
const previewMode = ref<'preview' | 'source'>('preview');
const selectedFilePath = ref('');
const fullFileContent = ref('');
const fileLoading = ref(false);
const expandedFolders = ref(new Set<string>());
let fileReqSeq = 0;

const editDescription = ref('');
const editSource = ref<SkillSource>('enterprise');
const editCollection = ref('通用');
const editTags = ref<string[]>([]);
const editMinLevel = ref('0');
const localLevelRules = ref<AccessLevelRule[]>(DEFAULT_LEVEL_RULES.map((item) => ({ ...item })));
const approveOpen = ref(false);
const approveBumpKind = ref<'patch' | 'minor' | 'major'>('patch');
const rejectOpen = ref(false);
const rejectReason = ref('');
const deleteConfirmOpen = ref(false);

const sourceOptions = computed(() => [{ value: 'enterprise', label: t('common.internal') }, { value: 'community', label: t('common.external') }]);
const minLevelOptions = computed(() => skillMinLevelOptions(props.levelRules?.length ? props.levelRules : localLevelRules.value));
const collectionOptions = computed(() => {
  const set = new Set<string>(['通用', ...(props.collectionCatalog ?? []), ...(skill.value?.collection ? [skill.value.collection] : [])]);
  const others = [...set].filter((c) => c !== '通用').sort((a, b) => a.localeCompare(b, 'zh-CN'));
  return ['通用', ...others].map((col) => ({ value: col, label: displayCollection(col) }));
});
const tagOptions = computed(() => [...new Set([...props.tagCatalog, ...(skill.value?.tags ?? [])])]
  .sort((a, b) => a.localeCompare(b, 'zh-CN'))
  .map((tag) => ({ value: tag, label: tag })));

const currentVersionObj = computed<VersionView | null>(() => skill.value?.versions.find((v) => v.version === selectedVersion.value) ?? null);
const pendingVersionObj = computed<VersionView | null>(() => skill.value?.versions.find((v) => v.approvalStatus === 'pending') ?? null);
const liveVersionObj = computed<VersionView | null>(() => {
  if (!skill.value || skill.value.approvalStatus !== 'approved') return null;
  return skill.value.versions.find((v) => v.approvalStatus === 'approved') ?? null;
});
const hasDiffBase = computed(() => Boolean(diffResult.value?.fromVersion));

function parseSemver(value?: string | null): [number, number, number] | null {
  if (!value) return null;
  const match = value.trim().match(/^(\d+)\.(\d+)(?:\.(\d+))?(?:[-+][0-9A-Za-z.-]+)?$/);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)] : null;
}

const approveVersionOptions = computed<Array<{ kind: 'patch' | 'minor' | 'major'; label: string; version: string }>>(() => {
  if (!skill.value || !liveVersionObj.value || !currentVersionObj.value) return [];
  const base = parseSemver(liveVersionObj.value.version);
  if (!base) return [];
  const occupied = new Set(
    skill.value.versions
      .filter((v) => v.id !== currentVersionObj.value?.id)
      .map((v) => v.version),
  );
  const nextFree = (maj: number, min: number, pat: number, step: 'patch' | 'minor' | 'major'): string => {
    let a = maj; let b = min; let c = pat;
    while (occupied.has(`${a}.${b}.${c}`)) {
      if (step === 'patch') c += 1;
      else if (step === 'minor') b += 1;
      else a += 1;
    }
    return `${a}.${b}.${c}`;
  };
  return [
    { kind: 'patch', label: t('drawer.bumpPatch'), version: nextFree(base[0], base[1], base[2] + 1, 'patch') },
    { kind: 'minor', label: t('drawer.bumpMinor'), version: nextFree(base[0], base[1] + 1, 0, 'minor') },
    { kind: 'major', label: t('drawer.bumpMajor'), version: nextFree(base[0] + 1, 0, 0, 'major') },
  ];
});

const selectedApproveVersion = computed(() => {
  if (approveVersionOptions.value.length) {
    return approveVersionOptions.value.find((o) => o.kind === approveBumpKind.value)?.version ?? approveVersionOptions.value[0]!.version;
  }
  return currentVersionObj.value?.version ?? '1.0.0';
});

const headerStatus = computed(() => {
  if (!skill.value) return null;
  if (currentVersionObj.value?.approvalStatus === 'pending') {
    return { cls: 'pending', label: t('drawer.headerPending', { version: currentVersionObj.value.version }) };
  }
  if (pendingVersionObj.value) {
    return { cls: 'pending', label: t('drawer.headerPending', { version: pendingVersionObj.value.version }) };
  }
  if (skill.value.approvalStatus === 'approved') {
    return { cls: 'approved', label: liveVersionObj.value ? t('drawer.headerApproved', { version: liveVersionObj.value.version }) : t('adminSkills.statusApproved') };
  }
  return { cls: 'rejected', label: t('drawer.headerUnpublished') };
});

const displayedDiffFiles = computed<FileDiffEntry[]>(() => {
  const all = diffResult.value?.files ?? [];
  if (!hasDiffBase.value || !onlyChanged.value) return all;
  const changed = all.filter((f) => f.status !== 'unchanged');
  return changed.length ? changed : all;
});

const treeRoot = computed(() => buildFileTree(displayedDiffFiles.value.map((file) => ({
  path: file.path,
  size: file.newSize ?? file.oldSize ?? 0,
  previewable: file.previewable,
  badge: hasDiffBase.value ? file.status : undefined,
}))));

const visibleRows = computed(() => flattenVisibleTree(treeRoot.value, expandedFolders.value));
const selectedEntry = computed<FileDiffEntry | null>(() => diffResult.value?.files.find((f) => f.path === selectedFilePath.value) ?? null);
const isShowingDiff = computed(() => Boolean(
  contentView.value === 'diff'
  && hasDiffBase.value
  && selectedEntry.value
  && selectedEntry.value.status !== 'unchanged'
  && selectedEntry.value.previewable,
));
const isSelectedMarkdown = computed(() => Boolean(selectedFilePath.value && /\.(md|mdx|markdown)$/i.test(selectedFilePath.value) && selectedEntry.value?.previewable));
const isSelectedImage = computed(() => Boolean(selectedFilePath.value && isImageFile(selectedFilePath.value) && selectedEntry.value?.status !== 'removed'));
const isSelectedSvg = computed(() => Boolean(selectedFilePath.value && /\.svg$/i.test(selectedFilePath.value)));
const canTogglePreview = computed(() => !isShowingDiff.value && (isSelectedMarkdown.value || (isSelectedImage.value && isSelectedSvg.value)));
const selectedImageUrl = computed(() => (isSelectedImage.value && selectedVersion.value && selectedFilePath.value)
  ? api.adminPackageRawUrl(props.skillKey, selectedVersion.value, selectedFilePath.value)
  : '');
const renderedMarkdownHtml = computed(() => {
  if (!isSelectedMarkdown.value || !fullFileContent.value) return '';
  const body = stripFrontMatter(fullFileContent.value).body || fullFileContent.value;
  return renderMarkdown(body);
});

const diffLinesView = computed(() => {
  const entry = selectedEntry.value;
  if (!entry || !entry.previewable) return [];
  if (entry.status === 'unchanged') return [];
  const fromText = entry.oldContent ?? '';
  const toText = entry.newContent ?? '';
  return diffLines(fromText, toText).flatMap((part) => {
    const raw = part.value.endsWith('\n') ? part.value.slice(0, -1) : part.value;
    return raw.split('\n').map((text) => ({
      kind: part.added ? 'added' : part.removed ? 'removed' : 'context',
      text,
    }));
  });
});

const metadataDirty = computed(() => {
  if (!skill.value) return false;
  if (editDescription.value.trim() !== (skill.value.description ?? '').trim()) return true;
  if (editSource.value !== skill.value.source) return true;
  if (editCollection.value !== (skill.value.collection || '通用')) return true;
  if (Number(editMinLevel.value) !== (skill.value.minLevel ?? 0)) return true;
  if (editTags.value.length !== skill.value.tags.length) return true;
  return editTags.value.some((t) => !skill.value?.tags.includes(t));
});

async function syncDialog(value: boolean): Promise<void> {
  await nextTick();
  if (!dialog.value) return;
  if (value && !dialog.value.open) dialog.value.showModal();
  else if (!value && dialog.value.open) dialog.value.close();
}

function hasOpenOverlay(): boolean {
  return Boolean(dialog.value?.querySelector('.ui-select-content, .ui-multi-select-content'));
}
function onKeydownCapture(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !hasOpenOverlay()) return;
  suppressNextCancel = true;
  window.setTimeout(() => { suppressNextCancel = false; }, 0);
}
function onCancel(event: Event): void {
  if (!suppressNextCancel && !hasOpenOverlay()) return;
  suppressNextCancel = false;
  event.preventDefault();
}

async function loadSkill(): Promise<void> {
  if (!props.skillKey) return;
  loading.value = true;
  error.value = '';
  approveOpen.value = false;
  rejectOpen.value = false;
  rejectReason.value = '';
  deleteConfirmOpen.value = false;
  try {
    const [data, rules] = await Promise.all([
      api.getAdminSkill(props.skillKey),
      props.levelRules?.length ? Promise.resolve(props.levelRules) : api.listLevelRules().catch(() => DEFAULT_LEVEL_RULES),
    ]);
    localLevelRules.value = rules;
    skill.value = data;
    editDescription.value = data.description ?? '';
    editSource.value = data.source;
    editCollection.value = data.collection || '通用';
    editTags.value = [...data.tags];
    editMinLevel.value = String(data.minLevel ?? 0);
    const targetVersion = (props.initialVersion && data.versions.some((v) => v.version === props.initialVersion))
      ? props.initialVersion
      : (data.pendingVersion ?? data.defaultVersion ?? data.versions[0]?.version ?? '');
    selectedVersion.value = targetVersion;
    innerTab.value = 'review';
    if (targetVersion) await loadVersionDiff(targetVersion);
    else { diffResult.value = null; selectedFilePath.value = ''; fullFileContent.value = ''; }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    loading.value = false;
  }
}

async function loadVersionDiff(version: string): Promise<void> {
  if (!props.skillKey || !version) return;
  diffLoading.value = true;
  error.value = '';
  try {
    const result = await api.diffVersions(props.skillKey, version);
    diffResult.value = result;
    const hasBase = Boolean(result.fromVersion);
    const hasChanges = result.summary.added + result.summary.modified + result.summary.removed > 0;
    onlyChanged.value = hasBase;
    contentView.value = hasBase && hasChanges ? 'diff' : 'full';
    const initialFile = displayedDiffFiles.value.find((f) => f.path === 'SKILL.md')
      ?? displayedDiffFiles.value[0]
      ?? result.files[0];
    expandedFolders.value = new Set(initialFile ? ancestorsOf(initialFile.path) : []);
    if (initialFile) await selectFile(initialFile.path);
    else { selectedFilePath.value = ''; fullFileContent.value = ''; }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    diffLoading.value = false;
  }
}

async function selectFile(filePath: string): Promise<void> {
  const seq = ++fileReqSeq;
  selectedFilePath.value = filePath;
  previewMode.value = 'preview';
  const entry = diffResult.value?.files.find((f) => f.path === filePath);
  if (!entry) { fullFileContent.value = ''; return; }
  if (!entry.previewable) {
    fullFileContent.value = locale.value === 'en' ? 'Binary file or exceeds 256 KB; online preview is not supported.' : '该文件为二进制或超出 256 KB，不支持在线预览。';
    return;
  }
  if (entry.status === 'removed') {
    fullFileContent.value = entry.oldContent ?? '';
    return;
  }
  if (entry.newContent !== undefined) {
    fullFileContent.value = entry.newContent;
    return;
  }
  fileLoading.value = true;
  try {
    const res = await api.readAdminPackageFile(props.skillKey, selectedVersion.value, filePath);
    if (seq !== fileReqSeq) return;
    fullFileContent.value = res.content;
  } catch (e) {
    if (seq !== fileReqSeq) return;
    fullFileContent.value = e instanceof Error ? e.message : String(e);
  } finally {
    if (seq === fileReqSeq) fileLoading.value = false;
  }
}

function toggleFolder(dirPath: string): void {
  const next = new Set(expandedFolders.value);
  if (next.has(dirPath)) next.delete(dirPath); else next.add(dirPath);
  expandedFolders.value = next;
}

function ancestorsOf(filePath: string): string[] {
  const parts = filePath.split('/');
  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join('/'));
}

function inspectVersionFromHistory(version: string): void {
  selectedVersion.value = version;
  innerTab.value = 'review';
  void loadVersionDiff(version);
}

async function saveMetadata(): Promise<void> {
  if (!skill.value) return;
  busy.value = true;
  try {
    await api.updateSkill(skill.value.key, {
      description: editDescription.value.trim(),
      collection: editCollection.value,
      tags: editTags.value,
      source: editSource.value,
      minLevel: Number(editMinLevel.value) as SkillMinLevel,
    });
    showToast(t('drawer.savedMetaToast'));
    const updated = await api.getAdminSkill(skill.value.key);
    skill.value = updated;
    editDescription.value = updated.description ?? '';
    editSource.value = updated.source;
    editCollection.value = updated.collection || '通用';
    editTags.value = [...updated.tags];
    editMinLevel.value = String(updated.minLevel ?? 0);
    emit('changed');
  } catch (e) { showErrorToast(e instanceof Error ? e.message : String(e)); }
  finally { busy.value = false; }
}

function openRejectDialog(): void {
  rejectReason.value = '';
  rejectOpen.value = true;
}

async function approveVersion(version: string): Promise<void> {
  if (!skill.value) return;
  busy.value = true;
  const targetVersion = selectedApproveVersion.value;
  try {
    skill.value = await api.approveVersion(skill.value.key, version, undefined, targetVersion);
    approveOpen.value = false;
    approveBumpKind.value = 'patch';
    rejectOpen.value = false;
    rejectReason.value = '';
    showToast(t('drawer.approvedToast', { version: targetVersion }));
    await refreshPendingReviewCount();
    emit('changed');
    open.value = false;
  } catch (e) { showErrorToast(e instanceof Error ? e.message : String(e)); }
  finally { busy.value = false; }
}

async function confirmReject(version: string): Promise<void> {
  if (!skill.value) return;
  if (!rejectReason.value.trim()) { showErrorToast(t('drawer.rejectReasonPlaceholder')); return; }
  busy.value = true;
  try {
    skill.value = await api.rejectVersion(skill.value.key, version, rejectReason.value.trim());
    rejectOpen.value = false;
    rejectReason.value = '';
    showToast(t('drawer.rejectedToast', { version }));
    await refreshPendingReviewCount();
    emit('changed');
    open.value = false;
  } catch (e) { showErrorToast(e instanceof Error ? e.message : String(e)); }
  finally { busy.value = false; }
}

async function confirmDeleteSkill(): Promise<void> {
  if (!skill.value) return;
  const key = skill.value.key;
  const name = skill.value.name;
  busy.value = true;
  try {
    await api.deleteSkill(key);
    showToast(t('drawer.deletedToast', { name }));
    await refreshPendingReviewCount();
    open.value = false;
    emit('deleted', key);
  } catch (e) { showErrorToast(e instanceof Error ? e.message : String(e)); }
  finally { busy.value = false; }
}

function statusBadgeLabel(v: VersionView): string {
  if (v.approvalStatus === 'pending') return t('detail.statusPending');
  if (v.approvalStatus === 'rejected') return t('detail.statusRejected');
  if (skill.value?.approvalStatus === 'approved' && v.version === liveVersionObj.value?.version) return t('detail.badgeCurrent');
  return t('mySkills.statusApproved');
}

function statusBadgeClass(v: VersionView): string {
  if (v.approvalStatus === 'pending') return 'pending';
  if (v.approvalStatus === 'rejected') return 'rejected';
  if (skill.value?.approvalStatus === 'approved' && v.version === liveVersionObj.value?.version) return 'approved';
  return 'history';
}

watch(open, (value) => {
  if (!value) {
    approveOpen.value = false;
    rejectOpen.value = false;
  }
  void syncDialog(value);
  if (value && props.skillKey) void loadSkill();
});

watch(() => [props.skillKey, props.initialVersion], () => {
  if (open.value && props.skillKey) void loadSkill();
});

watch(selectedVersion, (next, prev) => {
  if (open.value && next && prev && next !== prev) void loadVersionDiff(next);
});
</script>

<template>
  <dialog ref="dialog" class="review-drawer-dialog" @keydown.capture="onKeydownCapture" @cancel="onCancel" @close="open = false">
    <section class="review-drawer-surface">
      <header class="review-fs-header">
        <div class="review-fs-identity">
          <h2 :title="skill?.name || t('drawer.title')">{{ skill?.name || t('drawer.title') }}</h2>
          <code v-if="skill">{{ skill.key }}</code>
          <span v-if="headerStatus" class="approval-chip" :class="headerStatus.cls">{{ headerStatus.label }}</span>
        </div>

        <nav v-if="skill" class="review-fs-tabs" role="tablist">
          <button type="button" role="tab" :aria-selected="innerTab === 'review'" :class="{ active: innerTab === 'review' }" @click="innerTab = 'review'">{{ t('drawer.tabFiles') }}</button>
          <button type="button" role="tab" :aria-selected="innerTab === 'history'" :class="{ active: innerTab === 'history' }" @click="innerTab = 'history'">
            {{ t('drawer.tabHistory') }}<span class="review-fs-tab-count">{{ skill.versions.length }}</span>
          </button>
          <button type="button" role="tab" :aria-selected="innerTab === 'settings'" :class="{ active: innerTab === 'settings' }" @click="innerTab = 'settings'">
            {{ t('drawer.tabSettings') }}<span v-if="metadataDirty" class="review-fs-dirty-dot" />
          </button>
        </nav>

        <div class="review-fs-actions">
          <template v-if="currentVersionObj?.approvalStatus === 'pending'">
            <Button variant="outline" size="sm" :disabled="busy" @click="openRejectDialog">{{ t('drawer.reject') }}</Button>
            <Button size="sm" :disabled="busy" @click="approveOpen = true">
              <Check :size="14" /> {{ t('drawer.approve') }}
            </Button>
          </template>
          <button class="review-fs-close" type="button" :aria-label="t('common.close')" @click="open = false">
            <X :size="18" />
          </button>
        </div>
      </header>

      <div v-if="innerTab === 'review' && currentVersionObj?.approvalStatus === 'rejected'" class="review-fs-rejected-strip">
        <strong>{{ t('detail.rejectedBannerTitle', { version: currentVersionObj.version }) }}</strong>
        <span>{{ currentVersionObj.reviewNote || t('detail.noReasonProvided') }} · {{ displayActorName(currentVersionObj.reviewedBy) }} · {{ formatDateTime(currentVersionObj.reviewedAt) }}</span>
      </div>

      <div v-if="loading && !skill" class="review-fs-empty">{{ t('common.loading') }}</div>
      <div v-else-if="error && !skill" class="review-fs-scroll"><div class="review-fs-center"><div class="notice error">{{ error }}</div></div></div>

      <template v-else-if="skill">
        <div v-if="error" class="review-fs-error-strip"><div class="notice error">{{ error }}</div></div>

        <div v-if="innerTab === 'review'" class="review-fs-workspace">
          <div v-if="!skill.versions.length" class="review-fs-empty">{{ t('drawer.noVersions') }}</div>
          <template v-else>
            <div class="review-fs-toolbar">
              <div class="review-fs-toolbar-left">
                <span v-if="currentVersionObj" class="review-fs-version-meta">
                  {{ displayActorName(currentVersionObj.createdByName) }} · {{ formatDateTime(currentVersionObj.createdAt) }}
                </span>
                <span
                  v-if="currentVersionObj?.changelog"
                  class="review-fs-changelog"
                  :title="currentVersionObj.changelog"
                >· {{ currentVersionObj.changelog }}</span>
              </div>

              <div class="review-fs-toolbar-right">
                <div v-if="diffResult && hasDiffBase" class="drawer-diff-summary">
                  <span class="diff-base-label"><GitCompare :size="13" /> v{{ diffResult.fromVersion }} → v{{ diffResult.toVersion }}</span>
                  <span class="diff-pill added">+{{ diffResult.summary.added }}</span>
                  <span class="diff-pill modified">~{{ diffResult.summary.modified }}</span>
                  <span class="diff-pill removed">-{{ diffResult.summary.removed }}</span>
                </div>
                <span v-else-if="diffResult" class="review-fs-file-count">{{ t('ve.fileCount', { count: diffResult.files.length }) }}</span>

                <div v-if="hasDiffBase" class="drawer-diff-toggles">
                  <button type="button" :class="{ active: contentView === 'diff' }" @click="contentView = 'diff'">{{ t('ve.viewDiff') }}</button>
                  <button type="button" :class="{ active: contentView === 'full' }" @click="contentView = 'full'">{{ t('ve.viewFull') }}</button>
                </div>
              </div>
            </div>

            <div v-if="diffLoading" class="review-fs-empty">{{ t('common.loading') }}</div>
            <div v-else class="review-fs-split">
              <aside class="review-fs-tree">
                <div class="file-tree">
                  <button
                    v-for="{ node, depth } in visibleRows"
                    :key="node.path"
                    type="button"
                    class="file-tree-row"
                    :class="{ selected: node.type === 'file' && selectedFilePath === node.path, 'is-directory': node.type === 'directory' }"
                    :style="{ '--tree-depth': depth }"
                    :title="node.path || node.name"
                    @click="node.type === 'directory' ? toggleFolder(node.path) : selectFile(node.path)"
                  >
                    <ChevronRight v-if="node.type === 'directory'" class="file-tree-chevron" :class="{ expanded: expandedFolders.has(node.path) }" aria-hidden="true" />
                    <span v-else class="file-tree-chevron-spacer" aria-hidden="true"></span>
                    <component :is="node.type === 'directory' ? (expandedFolders.has(node.path) ? FolderOpen : Folder) : fileTypeIcon(node.name)" class="file-tree-icon" :class="{ 'folder-icon': node.type === 'directory' }" aria-hidden="true" />
                    <span class="file-tree-name">{{ node.name }}</span>
                    <span v-if="node.type === 'file' && node.badge && node.badge !== 'unchanged'" class="tree-diff-mark" :class="node.badge">
                      {{ node.badge === 'added' ? '+' : node.badge === 'removed' ? '-' : 'M' }}
                    </span>
                    <small v-else-if="node.type === 'file'">{{ formatFileSize(node.size) }}</small>
                  </button>
                </div>
              </aside>

              <section class="review-fs-reader">
                <div class="review-fs-filebar">
                  <strong>{{ selectedFilePath || t('detail.selectFile') }}</strong>
                  <div class="preview-head-meta">
                    <span v-if="fileLoading" class="preview-loading-tag">{{ t('detail.reading') }}</span>
                    <span v-if="selectedEntry && hasDiffBase && selectedEntry.status !== 'unchanged'" class="diff-pill" :class="selectedEntry.status">
                      {{ selectedEntry.status === 'added' ? (locale === 'en' ? 'Added' : '新增') : selectedEntry.status === 'removed' ? (locale === 'en' ? 'Removed' : '已删除') : (locale === 'en' ? 'Modified' : '已修改') }}
                    </span>
                    <div v-if="canTogglePreview" class="file-view-toggle" role="group">
                      <button type="button" :class="{ active: previewMode === 'preview' }" @click="previewMode = 'preview'">{{ t('detail.preview') }}</button>
                      <button type="button" :class="{ active: previewMode === 'source' }" @click="previewMode = 'source'">{{ t('detail.code') }}</button>
                    </div>
                  </div>
                </div>

                <div class="review-fs-viewport">
                  <div v-if="isShowingDiff" class="review-fs-diff">
                    <div v-for="(line, index) in diffLinesView" :key="index" class="drawer-diff-row" :class="line.kind">
                      <span>{{ line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ' ' }}</span>
                      <code>{{ line.text || ' ' }}</code>
                    </div>
                  </div>
                  <div v-else-if="isSelectedImage && (!isSelectedSvg || previewMode === 'preview')" class="review-fs-image">
                    <img :key="selectedImageUrl" :src="selectedImageUrl" :alt="selectedFilePath" />
                  </div>
                  <div v-else-if="isSelectedMarkdown && previewMode === 'preview'" class="review-fs-md-wrap">
                    <article class="skill-markdown-body" :class="{ 'is-loading': fileLoading }" v-html="renderedMarkdownHtml" />
                  </div>
                  <pre v-else class="review-fs-pre" :class="{ 'is-loading': fileLoading }">{{ fullFileContent || (fileLoading ? t('common.loading') : t('detail.selectFile')) }}</pre>
                </div>
              </section>
            </div>
          </template>
        </div>

        <div v-else-if="innerTab === 'history'" class="review-fs-scroll">
          <div class="review-fs-center">
            <div v-if="!skill.versions.length" class="review-fs-empty">{{ t('mySkills.noVersionRecord') }}</div>
            <div v-else class="review-fs-history-list">
              <div v-for="version in skill.versions" :key="version.id" class="review-fs-history-row">
                <div class="review-fs-history-main">
                  <div class="drawer-history-id">
                    <strong>v{{ version.version }}</strong>
                    <span class="version-status-pill" :class="statusBadgeClass(version)">{{ statusBadgeLabel(version) }}</span>
                    <span class="drawer-history-meta">{{ displayActorName(version.createdByName) }} · {{ formatDateTime(version.createdAt) }}</span>
                  </div>
                  <p v-if="version.changelog" class="drawer-history-changelog">{{ version.changelog }}</p>
                  <p v-if="version.approvalStatus === 'rejected' && version.reviewNote" class="drawer-history-reject-note">{{ t('detail.rejectReason', { reason: version.reviewNote }) }}</p>
                </div>
                <div class="drawer-history-actions">
                  <Button variant="outline" size="sm" @click="inspectVersionFromHistory(version.version)">{{ t('detail.viewFiles') }}</Button>
                  <a v-if="version.approvalStatus === 'approved' && skill.approvalStatus === 'approved'" :href="api.downloadUrl(skill.key, version.version)" class="drawer-download-link"><Download :size="13" /> {{ t('common.download') }}</a>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div v-else class="review-fs-scroll">
          <div class="review-fs-settings">
            <section class="review-fs-section">
              <h3>{{ t('drawer.sectionDesc') }}</h3>
              <Textarea v-model="editDescription" :rows="4" maxlength="2000" :placeholder="t('drawer.descPlaceholder')" />
            </section>

            <section class="review-fs-section">
              <h3>{{ t('drawer.sectionMeta') }}</h3>
              <div class="review-fs-form-grid">
                <Label>{{ t('adminSkills.fieldSource') }}<Select v-model="editSource" :options="sourceOptions" /></Label>
                <Label>{{ t('adminSkills.fieldCollection') }}<Select v-model="editCollection" :options="collectionOptions" /></Label>
                <Label class="review-fs-full">{{ t('adminSkills.colTags') }}<MultiSelect v-model="editTags" :options="tagOptions" :placeholder="t('submit.tagsSearchPlaceholder')" /></Label>
                <Label>{{ t('adminSkills.fieldVisibility') }}<Select v-model="editMinLevel" :options="minLevelOptions" /></Label>
              </div>
              <div class="review-fs-section-footer">
                <Button :disabled="busy || !metadataDirty" @click="saveMetadata">{{ busy ? t('common.saving') : t('drawer.saveMeta') }}</Button>
              </div>
            </section>

            <section class="review-fs-section">
              <div class="review-fs-ops">
                <Button variant="ghost" size="sm" class="drawer-delete-trigger" :disabled="busy" @click="deleteConfirmOpen = !deleteConfirmOpen">
                  <Trash2 :size="14" /> {{ t('drawer.deleteSkill') }}
                </Button>
              </div>

              <div v-if="deleteConfirmOpen" class="review-fs-delete-inline" role="alert">
                <span>{{ t('drawer.deleteConfirm', { name: skill.name, key: skill.key, count: skill.versions.length }) }}</span>
                <div>
                  <Button variant="outline" size="sm" :disabled="busy" @click="deleteConfirmOpen = false">{{ t('common.cancel') }}</Button>
                  <Button variant="destructive" size="sm" :disabled="busy" @click="confirmDeleteSkill">{{ busy ? t('common.deleting') : t('drawer.confirmDelete') }}</Button>
                </div>
              </div>
            </section>
          </div>
        </div>
      </template>
      <Dialog v-model:open="approveOpen" :title="t('drawer.approveTitle')" size="sm">
        <div v-if="skill && currentVersionObj" class="review-fs-confirm-copy">
          <p v-if="approveVersionOptions.length && liveVersionObj">
            {{ t('drawer.approveCopyIterate', { name: skill.name, next: selectedApproveVersion, live: liveVersionObj.version }) }}
          </p>
          <p v-else>{{ t('drawer.approveCopyInitial', { name: skill.name, version: selectedApproveVersion }) }}</p>
          <div v-if="approveVersionOptions.length" class="approve-version-picker" role="group">
            <button
              v-for="opt in approveVersionOptions"
              :key="opt.kind"
              type="button"
              class="ve-semver-pill"
              :class="{ active: approveBumpKind === opt.kind }"
              @click="approveBumpKind = opt.kind"
            >
              <span>{{ opt.label }}</span>
              <code>v{{ opt.version }}</code>
            </button>
          </div>
          <p v-if="metadataDirty" class="review-fs-confirm-note">{{ t('drawer.dirtyNote') }}</p>
        </div>
        <template #footer>
          <Button variant="outline" :disabled="busy" @click="approveOpen = false">{{ t('common.cancel') }}</Button>
          <Button v-if="currentVersionObj" :disabled="busy" @click="approveVersion(currentVersionObj.version)">
            <Check :size="14" /> {{ busy ? t('drawer.processing') : t('drawer.approveSubmit', { version: selectedApproveVersion }) }}
          </Button>
        </template>
      </Dialog>

      <Dialog v-model:open="rejectOpen" :title="currentVersionObj ? t('drawer.rejectTitle', { version: currentVersionObj.version }) : t('drawer.reject')" size="sm">
        <form id="review-reject-form" class="space-y-3" @submit.prevent="currentVersionObj && confirmReject(currentVersionObj.version)">
          <Label for="review-reject-reason">{{ t('drawer.rejectReasonLabel') }}</Label>
          <Textarea id="review-reject-reason" v-model="rejectReason" :rows="4" maxlength="400" :placeholder="t('drawer.rejectReasonPlaceholder')" required />
        </form>
        <template #footer>
          <Button variant="outline" :disabled="busy" @click="rejectOpen = false">{{ t('common.cancel') }}</Button>
          <Button type="submit" form="review-reject-form" variant="destructive" :disabled="busy || !rejectReason.trim()">
            {{ busy ? t('ve.submitting') : t('drawer.confirmReject') }}
          </Button>
        </template>
      </Dialog>
    </section>
  </dialog>
</template>
