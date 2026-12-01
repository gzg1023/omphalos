<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ArrowLeft, ChevronRight, FileArchive, Folder, FolderOpen, Upload, X } from 'lucide-vue-next';
import { diffLines } from 'diff';
import type { FileDiffEntry, SkillView, VersionDiffResult } from '@omphalos/contracts';
import { adminProfile, refreshPendingReviewCount } from './store';
import { api, toBase64 } from './api';
import { showToast } from './store/toast';
import { buildFileTree, collectDirectoryPaths, fileTypeIcon, flattenVisibleTree, formatFileSize } from './lib/file-tree';
import { locale, t } from './lib/i18n';
import Button from './components/ui/Button.vue';
import Input from './components/ui/Input.vue';
import Label from './components/ui/Label.vue';
import Textarea from './components/ui/Textarea.vue';

interface DirectoryUploadFile { file: File; path: string }
type PackageFile = { path: string; size: number; previewable: boolean };

const props = defineProps<{ skillKey: string; baseVersion: string }>();
const router = useRouter();

const skill = ref<SkillView | null>(null);
const mode = ref<'upload' | 'edit'>('upload');
const uploadKind = ref<'folder' | 'archive'>('folder');

const baseVersion = ref('');
const changelog = ref('');

// Upload mode state
const folderInput = ref<HTMLInputElement | null>(null);
const archiveInput = ref<HTMLInputElement | null>(null);
const directoryFiles = ref<DirectoryUploadFile[]>([]);
const selectedArchive = ref<File | null>(null);
const dragging = ref(false);
const previewDiff = ref<VersionDiffResult | null>(null);
const previewLoading = ref(false);
const previewError = ref('');
const previewSelectedPath = ref('');
const previewOnlyChanged = ref(true);
const previewViewMode = ref<'diff' | 'full'>('diff');
const previewExpanded = ref(new Set<string>());

// Inline edit mode state
const files = ref<PackageFile[]>([]);
const selectedPath = ref('');
const selectedContent = ref('');
const originalContent = ref<Record<string, string>>({});
const drafts = ref<Record<string, string>>({});
const removedPaths = ref<string[]>([]);
const addedFiles = ref<Array<{ file: File; path: string }>>([]);
const resourceInput = ref<HTMLInputElement | null>(null);
const editViewMode = ref<'edit' | 'diff'>('edit');
const editExpanded = ref(new Set<string>());

const loading = ref(true);
const busy = ref(false);
const error = ref('');

const isAdmin = computed(() => adminProfile.value?.role === 'admin');
const canEdit = computed(() => isAdmin.value || skill.value?.ownerRef === adminProfile.value?.id);
const liveVersion = computed(() => skill.value?.approvalStatus === 'approved' ? skill.value.defaultVersion : null);

// Upload preview tree & diff
const previewChangedCount = computed(() => {
  const s = previewDiff.value?.summary;
  return s ? s.added + s.modified + s.removed : 0;
});
const previewDisplayedFiles = computed<FileDiffEntry[]>(() => {
  const all = previewDiff.value?.files ?? [];
  if (!previewOnlyChanged.value) return all;
  const changed = all.filter((f) => f.status !== 'unchanged');
  return changed.length ? changed : all;
});
const previewTreeRoot = computed(() => buildFileTree(previewDisplayedFiles.value.map((f) => ({
  path: f.path,
  size: f.newSize ?? f.oldSize ?? 0,
  previewable: f.previewable,
  badge: f.status,
}))));
const previewVisibleRows = computed(() => flattenVisibleTree(previewTreeRoot.value, previewExpanded.value));
const previewSelectedEntry = computed<FileDiffEntry | null>(() => previewDiff.value?.files.find((f) => f.path === previewSelectedPath.value) ?? null);
const previewDiffLines = computed(() => {
  const entry = previewSelectedEntry.value;
  if (!entry || !entry.previewable || entry.status === 'unchanged') return [];
  return diffLines(entry.oldContent ?? '', entry.newContent ?? '').flatMap((part) => {
    const raw = part.value.endsWith('\n') ? part.value.slice(0, -1) : part.value;
    return raw.split('\n').map((text) => ({ kind: part.added ? 'added' : part.removed ? 'removed' : 'context', text }));
  });
});

// Inline edit tree & diff
const visibleEditFiles = computed(() => files.value.filter((f) => !removedPaths.value.includes(f.path)));
const changedPaths = computed(() => files.value
  .filter((file) => !removedPaths.value.includes(file.path)
    && originalContent.value[file.path] !== undefined
    && (file.path === selectedPath.value ? selectedContent.value : drafts.value[file.path] ?? originalContent.value[file.path]) !== originalContent.value[file.path])
  .map((file) => file.path));
const editChangedCount = computed(() => new Set([...changedPaths.value, ...removedPaths.value, ...addedFiles.value.map((f) => f.path)]).size);
const editTreeRoot = computed(() => buildFileTree(visibleEditFiles.value.map((f) => ({
  path: f.path,
  size: f.size,
  previewable: f.previewable,
  badge: changedPaths.value.includes(f.path) ? 'modified' : undefined,
}))));
const editVisibleRows = computed(() => flattenVisibleTree(editTreeRoot.value, editExpanded.value));
const editDiffRows = computed(() => {
  const from = originalContent.value[selectedPath.value];
  const to = drafts.value[selectedPath.value] ?? selectedContent.value;
  if (from === undefined || from === to) return [];
  return diffLines(from, to).flatMap((part) => {
    const raw = part.value.endsWith('\n') ? part.value.slice(0, -1) : part.value;
    return raw.split('\n').map((text) => ({ kind: part.added ? 'added' : part.removed ? 'removed' : 'context', text }));
  });
});

const hasPendingVersion = computed(() => Boolean(skill.value?.pendingVersion || skill.value?.versions.some((v) => v.approvalStatus === 'pending')));
const hasUploadSelection = computed(() => uploadKind.value === 'folder' ? directoryFiles.value.length > 0 : selectedArchive.value !== null);
const canSubmit = computed(() => {
  if (hasPendingVersion.value || busy.value || loading.value || previewLoading.value) return false;
  if (mode.value === 'upload') return hasUploadSelection.value && !previewError.value;
  return editChangedCount.value > 0;
});

async function loadBaseFiles(): Promise<void> {
  if (!baseVersion.value) return;
  try {
    files.value = await api.listEditablePackageFiles(props.skillKey, baseVersion.value);
    originalContent.value = {}; drafts.value = {}; removedPaths.value = []; addedFiles.value = [];
    editExpanded.value = new Set(collectDirectoryPaths(editTreeRoot.value));
    const first = files.value.find((file) => file.path === 'SKILL.md' && file.previewable) ?? files.value.find((file) => file.previewable);
    selectedPath.value = first?.path ?? '';
    selectedContent.value = first ? (await api.readEditablePackageFile(props.skillKey, baseVersion.value, first.path)).content : '';
    if (first) originalContent.value = { [first.path]: selectedContent.value };
  } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
}

async function runUploadDiffPreview(): Promise<void> {
  previewDiff.value = null;
  previewError.value = '';
  previewSelectedPath.value = '';
  if (!hasUploadSelection.value) return;
  previewLoading.value = true;
  try {
    const result = uploadKind.value === 'folder'
      ? await api.previewVersionDiffDirectory(props.skillKey, directoryFiles.value, baseVersion.value || null)
      : await api.previewVersionDiffArchive(props.skillKey, selectedArchive.value!, baseVersion.value || null);
    previewDiff.value = result;
    const hasChanges = result.summary.added + result.summary.modified + result.summary.removed > 0;
    previewOnlyChanged.value = hasChanges;
    previewViewMode.value = hasChanges ? 'diff' : 'full';
    previewExpanded.value = new Set(collectDirectoryPaths(previewTreeRoot.value));
    const first = previewDisplayedFiles.value.find((f) => f.path === 'SKILL.md') ?? previewDisplayedFiles.value[0];
    previewSelectedPath.value = first?.path ?? '';
  } catch (cause) {
    previewError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    previewLoading.value = false;
  }
}

async function onFolderSelected(): Promise<void> {
  const picked = [...(folderInput.value?.files ?? [])];
  if (!picked.length) return;
  uploadKind.value = 'folder';
  directoryFiles.value = picked.map((file) => ({ file, path: file.webkitRelativePath || file.name }));
  selectedArchive.value = null;
  error.value = '';
  await runUploadDiffPreview();
}

async function onArchiveSelected(): Promise<void> {
  const file = archiveInput.value?.files?.[0] ?? null;
  if (!file) return;
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.zip') && !lower.endsWith('.skill')) {
    previewError.value = locale.value === 'en' ? 'Please choose a .zip or .skill file.' : '请选择 .zip 或 .skill 文件。';
    return;
  }
  uploadKind.value = 'archive';
  selectedArchive.value = file;
  directoryFiles.value = [];
  error.value = '';
  await runUploadDiffPreview();
}

async function readDirectoryEntry(entry: FileSystemEntry, prefix: string): Promise<DirectoryUploadFile[]> {
  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntry;
    const file = await new Promise<File>((resolve, reject) => fileEntry.file(resolve, reject));
    return [{ file, path: prefix ? `${prefix}/${entry.name}` : entry.name }];
  }
  if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntry;
    const reader = dirEntry.createReader();
    const collected: DirectoryUploadFile[] = [];
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    while (true) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) break;
      for (const child of batch) collected.push(...await readDirectoryEntry(child, nextPrefix));
    }
    return collected;
  }
  return [];
}

async function onDropUpload(event: DragEvent): Promise<void> {
  dragging.value = false;
  error.value = '';
  previewError.value = '';
  const items = [...(event.dataTransfer?.items ?? [])];
  const entries = items
    .map((item) => typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null)
    .filter((entry): entry is FileSystemEntry => entry !== null);
  if (entries.length === 1 && entries[0].isDirectory) {
    try {
      const collected = await readDirectoryEntry(entries[0], '');
      if (!collected.length) { previewError.value = locale.value === 'en' ? 'Dropped folder is empty.' : '拖入的文件夹为空。'; return; }
      uploadKind.value = 'folder';
      directoryFiles.value = collected;
      selectedArchive.value = null;
      await runUploadDiffPreview();
      return;
    } catch {
      previewError.value = locale.value === 'en' ? 'Could not read the dropped folder.' : '无法读取拖入的文件夹。';
      return;
    }
  }
  const file = event.dataTransfer?.files?.[0];
  if (file) {
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.zip') && !lower.endsWith('.skill')) {
      previewError.value = locale.value === 'en' ? 'Only folders, .zip, or .skill files are supported.' : '仅支持文件夹、.zip 或 .skill。';
      return;
    }
    uploadKind.value = 'archive';
    selectedArchive.value = file;
    directoryFiles.value = [];
    await runUploadDiffPreview();
  }
}

function clearUploadSelection(): void {
  directoryFiles.value = [];
  selectedArchive.value = null;
  previewDiff.value = null;
  previewError.value = '';
  previewSelectedPath.value = '';
  if (folderInput.value) folderInput.value.value = '';
  if (archiveInput.value) archiveInput.value.value = '';
}

function togglePreviewFolder(dirPath: string): void {
  const next = new Set(previewExpanded.value);
  if (next.has(dirPath)) next.delete(dirPath); else next.add(dirPath);
  previewExpanded.value = next;
}

function toggleEditFolder(dirPath: string): void {
  const next = new Set(editExpanded.value);
  if (next.has(dirPath)) next.delete(dirPath); else next.add(dirPath);
  editExpanded.value = next;
}

function cacheSelected(): void {
  if (selectedPath.value && originalContent.value[selectedPath.value] !== undefined) {
    drafts.value = { ...drafts.value, [selectedPath.value]: selectedContent.value };
  }
}

async function selectEditFile(file: PackageFile): Promise<void> {
  cacheSelected();
  if (!file.previewable) { selectedPath.value = file.path; selectedContent.value = ''; editViewMode.value = 'edit'; return; }
  selectedPath.value = file.path;
  if (originalContent.value[file.path] === undefined) {
    originalContent.value = { ...originalContent.value, [file.path]: (await api.readEditablePackageFile(props.skillKey, baseVersion.value, file.path)).content };
  }
  selectedContent.value = drafts.value[file.path] ?? originalContent.value[file.path] ?? '';
}

function removeEditFile(filePath: string): void {
  if (filePath === 'SKILL.md') return;
  removedPaths.value = removedPaths.value.includes(filePath) ? removedPaths.value : [...removedPaths.value, filePath];
  if (selectedPath.value === filePath) { selectedPath.value = ''; selectedContent.value = ''; }
}

function addResources(): void {
  const picked = [...(resourceInput.value?.files ?? [])];
  if (!picked.length) return;
  const normalized = picked.map((file) => {
    const rel = file.webkitRelativePath || file.name;
    const slash = rel.indexOf('/');
    const clean = slash >= 0 ? rel.slice(slash + 1) : rel;
    return { file, path: clean };
  }).filter((item) => item.path);
  const existing = new Map(addedFiles.value.map((item) => [item.path, item]));
  for (const item of normalized) existing.set(item.path, item);
  addedFiles.value = [...existing.values()];
  if (resourceInput.value) resourceInput.value.value = '';
}

async function editFilePayload(): Promise<Array<{ path: string; contentBase64: string }>> {
  const result = changedPaths.value.map((p) => ({ path: p, contentBase64: toBase64(p === selectedPath.value ? selectedContent.value : drafts.value[p] ?? originalContent.value[p] ?? '') }));
  for (const entry of addedFiles.value) {
    const bytes = new Uint8Array(await entry.file.arrayBuffer());
    let binary = '';
    for (let index = 0; index < bytes.length; index += 8192) binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
    result.push({ path: entry.path, contentBase64: btoa(binary) });
  }
  return result;
}

async function save(): Promise<void> {
  if (!skill.value) return;
  cacheSelected();
  busy.value = true;
  error.value = '';
  try {
    let result: { version: string; approvalStatus: 'pending' | 'approved' };
    if (mode.value === 'upload') {
      if (!hasUploadSelection.value) { error.value = locale.value === 'en' ? 'Please choose a folder or archive.' : '请选择文件夹或压缩包。'; busy.value = false; return; }
      result = uploadKind.value === 'folder'
        ? await api.uploadSkillVersionDirectory(skill.value.key, directoryFiles.value, { baseVersion: baseVersion.value, changelog: changelog.value })
        : await api.uploadSkillVersionArchive(skill.value.key, selectedArchive.value!, { baseVersion: baseVersion.value, changelog: changelog.value });
    } else {
      if (editChangedCount.value === 0) { error.value = locale.value === 'en' ? 'No files have been modified yet.' : '尚未修改任何文件。'; busy.value = false; return; }
      result = await api.createVersion(skill.value.key, {
        baseVersion: baseVersion.value,
        changelog: changelog.value,
        files: await editFilePayload(),
        removeFiles: removedPaths.value,
      });
    }
    await refreshPendingReviewCount();
    if (isAdmin.value) {
      showToast(t('ve.toastAdmin'), { label: t('ve.toastAdminAction'), to: `/admin/reviews?skill=${encodeURIComponent(skill.value.key)}&version=${encodeURIComponent(result.version)}` });
    } else {
      showToast(t('ve.toastMember'));
    }
    await router.push({ path: isAdmin.value ? `/skills/${encodeURIComponent(skill.value.key)}` : '/my-skills' });
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

function goBack(): void { void router.push(`/skills/${encodeURIComponent(props.skillKey)}`); }

onMounted(async () => {
  loading.value = true;
  try {
    const loadedSkill = isAdmin.value ? await api.getAdminSkill(props.skillKey) : await api.getSkill(props.skillKey);
    skill.value = loadedSkill;
    if (!canEdit.value) { error.value = locale.value === 'en' ? 'You do not have permission to publish a new version for this Skill.' : '无权为该 Skill 发布新版本。'; return; }
    baseVersion.value = props.baseVersion || liveVersion.value || skill.value.versions[0]?.version || '';
    await loadBaseFiles();
  } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
  finally { loading.value = false; }
});

watch(baseVersion, async (value, previous) => {
  if (!value || !previous || value === previous) return;
  await loadBaseFiles();
  if (mode.value === 'upload' && hasUploadSelection.value) await runUploadDiffPreview();
});

watch(previewOnlyChanged, () => {
  previewExpanded.value = new Set(collectDirectoryPaths(previewTreeRoot.value));
  if (previewSelectedPath.value && !previewDisplayedFiles.value.some((f) => f.path === previewSelectedPath.value)) {
    previewSelectedPath.value = previewDisplayedFiles.value[0]?.path ?? '';
  }
});
</script>

<template>
  <section class="version-editor-page">
    <div class="version-editor-topbar">
      <button type="button" class="ve-back-btn" @click="goBack">
        <span class="ui-icon-frame"><ArrowLeft aria-hidden="true" /></span>
        <span>{{ t('common.back') }}</span>
      </button>
      <span v-if="skill" class="version-editor-identity">{{ skill.name }}</span>
    </div>

    <div v-if="loading" class="empty version-editor-loading">{{ t('common.loading') }}</div>
    <div v-else-if="error && !skill" class="notice error" role="alert">{{ error }}</div>

    <template v-else-if="skill">
      <div class="ve-title-row">
        <h1>{{ t('ve.title') }}</h1>
        <div class="ve-segmented" role="tablist">
          <button type="button" role="tab" :aria-selected="mode === 'upload'" :class="{ active: mode === 'upload' }" @click="mode = 'upload'; error = ''">
            {{ t('ve.modeUpload') }}
          </button>
          <button type="button" role="tab" :aria-selected="mode === 'edit'" :class="{ active: mode === 'edit' }" @click="mode = 'edit'; error = ''">
            {{ t('ve.modeEdit') }}<span v-if="editChangedCount" class="ve-tab-count">{{ editChangedCount }}</span>
          </button>
        </div>
      </div>

      <div v-if="hasPendingVersion" class="notice error" role="alert">
        {{ t('ve.pendingNotice', { version: skill.pendingVersion || skill.versions.find((v) => v.approvalStatus === 'pending')?.version || '' }) }}
      </div>

      <div class="version-editor-meta">
        <Label>{{ t('ve.changelog') }}<Input v-model="changelog" :placeholder="t('ve.changelogPlaceholder')" maxlength="300" /></Label>
      </div>

      <div v-if="mode === 'upload'" class="version-upload-workspace">
        <input ref="folderInput" class="directory-input-hidden" type="file" webkitdirectory directory multiple :aria-label="t('ve.pickFolder')" @change="onFolderSelected" />
        <input ref="archiveInput" class="directory-input-hidden" type="file" accept=".zip,.skill,application/zip" :aria-label="t('ve.pickArchive')" @change="onArchiveSelected" />

        <div
          v-if="!hasUploadSelection"
          class="ve-dropzone"
          :class="{ dragging }"
          @dragenter.prevent="dragging = true"
          @dragover.prevent="dragging = true"
          @dragleave.self="dragging = false"
          @drop.prevent="onDropUpload"
        >
          <span class="ui-icon-frame ve-drop-icon"><Upload aria-hidden="true" /></span>
          <p class="ve-drop-title">{{ t('ve.dropTitle') }}</p>
          <div class="ve-drop-actions">
            <Button type="button" @click="folderInput?.click()">
              <span class="ui-icon-frame"><FolderOpen aria-hidden="true" /></span>
              <span>{{ t('ve.pickFolder') }}</span>
            </Button>
            <Button type="button" variant="outline" @click="archiveInput?.click()">
              <span class="ui-icon-frame"><FileArchive aria-hidden="true" /></span>
              <span>{{ t('ve.pickArchive') }}</span>
            </Button>
          </div>
        </div>

        <div v-else class="ve-preview-stack">
          <div class="ve-selected-bar">
            <div class="ve-selected-info">
              <strong>{{ uploadKind === 'folder' ? (directoryFiles[0]?.path.split('/')[0] || t('submit.folderBadge')) : selectedArchive?.name }}</strong>
              <span>{{ uploadKind === 'folder' ? t('ve.fileCount', { count: directoryFiles.length }) : formatFileSize(selectedArchive?.size ?? 0) }}</span>
              <span v-if="previewDiff" class="ve-diff-stats">+{{ previewDiff.summary.added }} / ~{{ previewDiff.summary.modified }} / -{{ previewDiff.summary.removed }}</span>
            </div>
            <div class="ve-selected-actions">
              <Button type="button" variant="ghost" size="sm" @click="folderInput?.click()">{{ t('ve.swapFolder') }}</Button>
              <Button type="button" variant="ghost" size="sm" @click="archiveInput?.click()">{{ t('ve.swapFile') }}</Button>
              <Button type="button" variant="ghost" size="sm" :aria-label="t('common.clear')" @click="clearUploadSelection">
                <span class="ui-icon-frame"><X aria-hidden="true" /></span>
              </Button>
            </div>
          </div>

          <div v-if="previewLoading" class="empty version-preview-loading">{{ t('ve.diffLoading') }}</div>
          <div v-else-if="previewError" class="notice error">{{ previewError }}</div>

          <template v-else-if="previewDiff">
            <div class="ve-diff-controls">
              <div class="ve-segmented compact">
                <button type="button" :class="{ active: previewOnlyChanged }" @click="previewOnlyChanged = true">{{ t('ve.onlyChanged', { count: previewChangedCount }) }}</button>
                <button type="button" :class="{ active: !previewOnlyChanged }" @click="previewOnlyChanged = false">{{ t('ve.allFiles', { count: previewDiff.files.length }) }}</button>
              </div>
              <div class="ve-segmented compact">
                <button type="button" :class="{ active: previewViewMode === 'diff' }" @click="previewViewMode = 'diff'">{{ t('ve.viewDiff') }}</button>
                <button type="button" :class="{ active: previewViewMode === 'full' }" @click="previewViewMode = 'full'">{{ t('ve.viewFull') }}</button>
              </div>
            </div>

            <div class="ve-split-workspace">
              <aside class="ve-tree-pane">
                <div class="file-tree">
                  <button
                    v-for="{ node, depth } in previewVisibleRows"
                    :key="node.path"
                    type="button"
                    class="file-tree-row"
                    :class="{ selected: node.type === 'file' && previewSelectedPath === node.path, 'is-directory': node.type === 'directory' }"
                    :style="{ '--tree-depth': depth }"
                    :title="node.path || node.name"
                    @click="node.type === 'directory' ? togglePreviewFolder(node.path) : (previewSelectedPath = node.path)"
                  >
                    <ChevronRight v-if="node.type === 'directory'" class="file-tree-chevron" :class="{ expanded: previewExpanded.has(node.path) }" aria-hidden="true" />
                    <span v-else class="file-tree-chevron-spacer" aria-hidden="true"></span>
                    <component :is="node.type === 'directory' ? (previewExpanded.has(node.path) ? FolderOpen : Folder) : fileTypeIcon(node.name)" class="file-tree-icon" :class="{ 'folder-icon': node.type === 'directory' }" aria-hidden="true" />
                    <span class="file-tree-name">{{ node.name }}</span>
                    <span v-if="node.type === 'file' && node.badge && node.badge !== 'unchanged'" class="tree-diff-mark" :class="node.badge">
                      {{ node.badge === 'added' ? '+' : node.badge === 'removed' ? '-' : 'M' }}
                    </span>
                    <small v-else-if="node.type === 'file'">{{ formatFileSize(node.size) }}</small>
                  </button>
                </div>
              </aside>

              <section class="ve-code-pane">
                <div class="ve-pane-head">
                  <strong>{{ previewSelectedPath || t('detail.selectFile') }}</strong>
                </div>
                <div v-if="previewViewMode === 'diff' && previewSelectedEntry && previewSelectedEntry.status !== 'unchanged' && previewSelectedEntry.previewable" class="drawer-diff-lines">
                  <div v-for="(line, index) in previewDiffLines" :key="index" class="drawer-diff-row" :class="line.kind">
                    <span>{{ line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ' ' }}</span>
                    <code>{{ line.text || ' ' }}</code>
                  </div>
                </div>
                <pre v-else class="drawer-code-pre">{{ previewSelectedEntry ? (previewSelectedEntry.previewable ? (previewSelectedEntry.newContent ?? previewSelectedEntry.oldContent ?? '') : t('ve.noPreview')) : '' }}</pre>
              </section>
            </div>
          </template>
        </div>
      </div>

      <div v-else class="ve-split-workspace ve-edit-workspace">
        <aside class="ve-tree-pane">
          <div class="ve-edit-tree-scroll">
            <div v-for="{ node, depth } in editVisibleRows" :key="node.path" class="ve-edit-row" :class="{ selected: node.type === 'file' && selectedPath === node.path }">
              <button
                type="button"
                class="file-tree-row version-tree-btn"
                :class="{ selected: node.type === 'file' && selectedPath === node.path }"
                :style="{ '--tree-depth': depth }"
                :title="node.path || node.name"
                @click="node.type === 'directory' ? toggleEditFolder(node.path) : selectEditFile(visibleEditFiles.find((f) => f.path === node.path)!)"
              >
                <ChevronRight v-if="node.type === 'directory'" class="file-tree-chevron" :class="{ expanded: editExpanded.has(node.path) }" aria-hidden="true" />
                <span v-else class="file-tree-chevron-spacer" aria-hidden="true"></span>
                <component :is="node.type === 'directory' ? (editExpanded.has(node.path) ? FolderOpen : Folder) : fileTypeIcon(node.name)" class="file-tree-icon" :class="{ 'folder-icon': node.type === 'directory' }" aria-hidden="true" />
                <span class="file-tree-name">{{ node.name }}</span>
                <span v-if="node.type === 'file' && node.badge === 'modified'" class="tree-diff-mark modified">M</span>
              </button>
              <button v-if="node.type === 'file' && node.path !== 'SKILL.md'" type="button" class="ve-row-remove" :aria-label="t('common.remove')" @click="removeEditFile(node.path)">
                <span class="ui-icon-frame"><X aria-hidden="true" /></span>
              </button>
            </div>
            <div v-for="filePath in removedPaths" :key="`removed:${filePath}`" class="version-file-removed"><span>{{ filePath }}</span><Button variant="ghost" size="sm" @click="removedPaths = removedPaths.filter((item) => item !== filePath)">{{ t('ve.restore') }}</Button></div>
            <div v-for="entry in addedFiles" :key="`added:${entry.path}`" class="version-file-added"><span>{{ entry.path }}</span><Button variant="ghost" size="sm" @click="addedFiles = addedFiles.filter((item) => item.path !== entry.path)">{{ t('common.remove') }}</Button></div>
          </div>
          <label class="ve-add-file-trigger">{{ t('ve.addFile') }}<input ref="resourceInput" type="file" multiple @change="addResources" /></label>
        </aside>

        <section class="ve-code-pane">
          <div class="ve-pane-head">
            <strong>{{ selectedPath || t('detail.selectFile') }}</strong>
            <div v-if="selectedPath" class="ve-segmented compact">
              <button type="button" :class="{ active: editViewMode === 'edit' }" @click="editViewMode = 'edit'">{{ t('ve.viewEdit') }}</button>
              <button type="button" :class="{ active: editViewMode === 'diff' }" @click="editViewMode = 'diff'">{{ t('ve.viewDiff') }}</button>
            </div>
          </div>
          <div v-if="selectedPath && files.find((item) => item.path === selectedPath)?.previewable" class="ve-editor-area">
            <Textarea v-if="editViewMode === 'edit'" v-model="selectedContent" class="ve-textarea" :rows="22" :spellcheck="false" />
            <div v-else-if="editDiffRows.length" class="drawer-diff-lines">
              <div v-for="(row, index) in editDiffRows" :key="`${index}:${row.kind}`" class="drawer-diff-row" :class="row.kind">
                <span>{{ row.kind === 'added' ? '+' : row.kind === 'removed' ? '−' : ' ' }}</span>
                <code>{{ row.text || ' ' }}</code>
              </div>
            </div>
            <div v-else class="empty version-no-diff">{{ t('ve.noDiff') }}</div>
          </div>
          <div v-else class="empty version-no-diff">{{ selectedPath ? t('ve.binaryNoEdit') : t('detail.selectFile') }}</div>
        </section>
      </div>

      <p v-if="error" class="notice error version-editor-error" role="alert">{{ error }}</p>

      <footer class="ve-footer">
        <Button variant="outline" :disabled="busy" @click="goBack">{{ t('common.cancel') }}</Button>
        <Button :disabled="!canSubmit" @click="save">{{ busy ? t('ve.submitting') : t('ve.submitBtn') }}</Button>
      </footer>
    </template>
  </section>
</template>
