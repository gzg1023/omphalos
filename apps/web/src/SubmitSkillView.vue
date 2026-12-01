<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { ArrowLeft, CheckCircle2, FileArchive, FileCode2, FolderOpen, Sparkles, Upload, X } from 'lucide-vue-next';
import Button from './components/ui/Button.vue';
import Card from './components/ui/Card.vue';
import Input from './components/ui/Input.vue';
import Label from './components/ui/Label.vue';
import MultiSelect from './components/ui/MultiSelect.vue';
import Select from './components/ui/Select.vue';
import { api, splitList } from './api';
import { showErrorToast, showToast } from './store/toast';
import { displayCollection, locale, t } from './lib/i18n';

interface DirectoryUploadFile { file: File; path: string }
interface SkillPreview { name: string; description: string }

const mode = ref<'folder' | 'archive'>('folder');
const folderInput = ref<HTMLInputElement | null>(null);
const archiveInput = ref<HTMLInputElement | null>(null);

const directoryFiles = ref<DirectoryUploadFile[]>([]);
const selectedArchive = ref<File | null>(null);
const preview = ref<SkillPreview | null>(null);

const tagCatalog = ref<string[]>([]);
const collectionCatalog = ref<string[]>(['通用']);
const selectedCollection = ref('通用');
const selectedTags = ref<string[]>([]);
const customTags = ref('');

const dragging = ref(false);
const busy = ref(false);
const error = ref('');

const tagOptions = computed(() => tagCatalog.value.map((tag) => ({ value: tag, label: tag })));
const collectionOptions = computed(() => collectionCatalog.value.map((col) => ({ value: col, label: displayCollection(col) })));

const directoryRoots = computed(() => {
  const paths = directoryFiles.value.map((entry) => entry.path);
  if (!paths.length) return [];
  const outer = paths[0].split('/')[0];
  const relative = paths.map((entryPath) => entryPath.startsWith(`${outer}/`) ? entryPath.slice(outer.length + 1) : entryPath);
  if (relative.includes('SKILL.md')) return [outer];
  const direct = [...new Set(relative.flatMap((entryPath) => {
    const parts = entryPath.split('/');
    return parts.length === 2 && parts[1] === 'SKILL.md' ? [`${outer}/${parts[0]}`] : [];
  }))];
  if (direct.length) return direct;
  const fallback = [...new Set(relative.flatMap((entryPath) => entryPath.endsWith('/SKILL.md') ? [`${outer}/${entryPath.slice(0, -'/SKILL.md'.length)}`] : []))]
    .sort((a, b) => a.length - b.length);
  const outermost: string[] = [];
  for (const candidate of fallback) {
    if (!outermost.some((parent) => candidate.startsWith(`${parent}/`))) outermost.push(candidate);
  }
  return outermost;
});

const displayedDirectoryRoots = computed(() => directoryRoots.value.slice(0, 8).map((root) => ({ key: root, name: root.split('/').at(-1) || root })));
const folderOuterName = computed(() => directoryFiles.value[0]?.path.split('/')[0] ?? '');
const folderTotalBytes = computed(() => directoryFiles.value.reduce((sum, entry) => sum + entry.file.size, 0));
const folderStructureBadges = computed(() => {
  if (directoryRoots.value.length !== 1) return [];
  const rootPrefix = `${directoryRoots.value[0]}/`;
  const names = new Set<string>();
  for (const entry of directoryFiles.value) {
    if (!entry.path.startsWith(rootPrefix)) continue;
    const rel = entry.path.slice(rootPrefix.length);
    const first = rel.split('/')[0];
    if (!first) continue;
    names.add(rel.includes('/') ? `${first}/` : first);
  }
  return [...names].sort((a, b) => (a === 'SKILL.md' ? -1 : b === 'SKILL.md' ? 1 : a.localeCompare(b))).slice(0, 8);
});

const archiveKind = computed<'skill' | 'zip' | null>(() => {
  const name = selectedArchive.value?.name.toLowerCase();
  if (!name) return null;
  if (name.endsWith('.skill')) return 'skill';
  if (name.endsWith('.zip')) return 'zip';
  return null;
});

const combinedTags = computed(() => [...new Set([...selectedTags.value, ...splitList(customTags.value)])]);
const canSubmit = computed(() => !busy.value && (mode.value === 'folder' ? directoryRoots.value.length > 0 : selectedArchive.value !== null));
const submitLabel = computed(() => {
  if (busy.value) return t('submit.submitting');
  if (mode.value === 'folder' && directoryRoots.value.length > 1) return t('submit.submitCount', { count: directoryRoots.value.length });
  return t('submit.submitBtn');
});

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function parseFrontMatter(text: string): SkillPreview | null {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return null;
  const read = (field: string): string => match[1].match(new RegExp(`^${field}:\\s*(.+)$`, 'm'))?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? '';
  const name = read('name');
  const description = read('description');
  return name || description ? { name, description } : null;
}

async function inspectSingleFolderPreview(): Promise<void> {
  preview.value = null;
  if (directoryRoots.value.length !== 1) return;
  const skillPath = `${directoryRoots.value[0]}/SKILL.md`;
  const skillEntry = directoryFiles.value.find((entry) => entry.path === skillPath);
  if (!skillEntry) return;
  try { preview.value = parseFrontMatter(await skillEntry.file.text()); }
  catch { preview.value = null; }
}

async function inspectArchivePreview(file: File): Promise<void> {
  preview.value = null;
  if (!file.name.toLowerCase().endsWith('.skill') || file.size > 256 * 1024) return;
  try {
    const bytes = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
    if (!isZip) preview.value = parseFrontMatter(await file.text());
  } catch { preview.value = null; }
}

function switchMode(next: 'folder' | 'archive'): void {
  mode.value = next;
  error.value = '';
}

function pickFolder(): void { folderInput.value?.click(); }
function pickArchive(): void { archiveInput.value?.click(); }

async function onFolderChange(): Promise<void> {
  const files = [...(folderInput.value?.files ?? [])];
  if (!files.length) return;
  error.value = '';
  directoryFiles.value = files.map((file) => ({ file, path: file.webkitRelativePath || file.name }));
  await inspectSingleFolderPreview();
}

async function onArchiveChange(): Promise<void> {
  const file = archiveInput.value?.files?.[0] ?? null;
  if (!file) return;
  await applyArchiveFile(file);
}

async function applyArchiveFile(file: File): Promise<void> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.zip') && !lower.endsWith('.skill')) {
    error.value = locale.value === 'en'
      ? 'Only .zip archives or .skill files are supported. For folders, drag a folder or switch to "Choose Folder".'
      : '仅支持 .zip 压缩包或 .skill 文件；如需上传目录，请拖入文件夹或切换至“选择文件夹”。';
    return;
  }
  error.value = '';
  mode.value = 'archive';
  selectedArchive.value = file;
  await inspectArchivePreview(file);
}

function clearSelection(): void {
  error.value = '';
  preview.value = null;
  if (mode.value === 'folder') {
    directoryFiles.value = [];
    if (folderInput.value) folderInput.value.value = '';
  } else {
    selectedArchive.value = null;
    if (archiveInput.value) archiveInput.value.value = '';
  }
}

function resetAll(): void {
  error.value = '';
  preview.value = null;
  directoryFiles.value = [];
  selectedArchive.value = null;
  selectedCollection.value = '通用';
  selectedTags.value = [];
  customTags.value = '';
  if (folderInput.value) folderInput.value.value = '';
  if (archiveInput.value) archiveInput.value.value = '';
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

async function onDrop(event: DragEvent): Promise<void> {
  dragging.value = false;
  error.value = '';
  const items = [...(event.dataTransfer?.items ?? [])];
  const entries = items
    .map((item) => typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null)
    .filter((entry): entry is FileSystemEntry => entry !== null);

  if (entries.length === 1 && entries[0].isDirectory) {
    try {
      const files = await readDirectoryEntry(entries[0], '');
      if (!files.length) { error.value = locale.value === 'en' ? 'Dropped folder is empty.' : '拖入的文件夹为空。'; return; }
      mode.value = 'folder';
      directoryFiles.value = files;
      await inspectSingleFolderPreview();
      return;
    } catch {
      error.value = locale.value === 'en'
        ? 'Could not read the dropped folder. Please use "Choose Folder" instead.'
        : '无法读取拖入的文件夹，请改用“选择文件夹”按钮上传。';
      return;
    }
  }
  if (entries.some((entry) => entry.isDirectory)) {
    error.value = locale.value === 'en'
      ? 'Please drop a single top-level folder at a time.'
      : '请一次拖入单个最外层文件夹，不要同时拖入多个独立目录。';
    return;
  }

  const file = event.dataTransfer?.files?.[0];
  if (file) await applyArchiveFile(file);
}

async function submit(): Promise<void> {
  if (mode.value === 'folder') {
    if (!directoryFiles.value.length) { error.value = locale.value === 'en' ? 'Please select or drop a Skill folder first.' : '请先选择或拖入 Skill 文件夹。'; return; }
    if (!directoryRoots.value.length) { error.value = locale.value === 'en' ? 'No SKILL.md found in the selected folder. Please check the directory structure.' : '所选文件夹中未找到 SKILL.md，请确认目录结构。'; return; }
  } else if (!selectedArchive.value) {
    error.value = locale.value === 'en' ? 'Please select or drop a .zip or .skill file first.' : '请先选择或拖入 .zip 或 .skill 文件。';
    return;
  }

  busy.value = true;
  error.value = '';
  try {
    const tags = combinedTags.value;
    const results = mode.value === 'folder'
      ? await api.submitSkillDirectory(directoryFiles.value, tags, selectedCollection.value)
      : [await api.submitSkill(selectedArchive.value!, tags, selectedCollection.value)];

    directoryFiles.value = [];
    selectedArchive.value = null;
    preview.value = null;
    selectedCollection.value = '通用';
    selectedTags.value = [];
    customTags.value = '';
    if (folderInput.value) folderInput.value.value = '';
    if (archiveInput.value) archiveInput.value.value = '';

    if (results.length === 1) {
      const item = results[0];
      showToast(t('submit.toastSingle', { key: item.key, version: item.version }), { label: t('submit.toastAction'), to: '/my-skills' });
    } else {
      showToast(t('submit.toastBatch', { count: results.length }), { label: t('submit.toastAction'), to: '/my-skills' });
    }
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    error.value = message;
    showErrorToast(message);
  } finally {
    busy.value = false;
  }
}

onMounted(() => {
  void api.listPublicTags().then((tags) => { tagCatalog.value = tags; }).catch(() => undefined);
  void api.listPublicCollections().then((cols) => { collectionCatalog.value = cols; }).catch(() => undefined);
});
</script>

<template>
  <section class="submit-page">
    <div class="submit-heading">
      <RouterLink to="/my-skills" class="submit-back-link"><ArrowLeft :size="15" aria-hidden="true" /> {{ t('submit.backToMySkills') }}</RouterLink>
      <h1>{{ t('submit.title') }}</h1>
      <p>{{ t('submit.subtitle') }}</p>
    </div>

    <Card class="submit-card">
      <form @submit.prevent="submit">
        <div class="submit-card-body">
          <div class="submit-mode-header">
            <div class="import-mode-tabs submit-mode-tabs" role="tablist">
              <button type="button" role="tab" :aria-selected="mode === 'folder'" :class="{ active: mode === 'folder' }" @click="switchMode('folder')">
                <FolderOpen :size="15" aria-hidden="true" />
                <span>{{ t('submit.modeFolder') }}</span>
              </button>
              <button type="button" role="tab" :aria-selected="mode === 'archive'" :class="{ active: mode === 'archive' }" @click="switchMode('archive')">
                <FileArchive :size="15" aria-hidden="true" />
                <span>{{ t('submit.modeArchive') }}</span>
              </button>
            </div>
            <span class="submit-drop-tip">{{ t('submit.dropTip') }}</span>
          </div>

          <input ref="folderInput" class="directory-input-hidden" type="file" webkitdirectory directory multiple :aria-label="t('submit.modeFolder')" @change="onFolderChange" />
          <input ref="archiveInput" class="directory-input-hidden" type="file" accept=".zip,.skill,application/zip" :aria-label="t('submit.modeArchive')" @change="onArchiveChange" />

          <div
            class="submit-dropzone"
            :class="{ dragging, populated: (mode === 'folder' && directoryFiles.length > 0) || (mode === 'archive' && selectedArchive !== null) }"
            @dragenter.prevent="dragging = true"
            @dragover.prevent="dragging = true"
            @dragleave.self="dragging = false"
            @drop.prevent="onDrop"
          >
            <template v-if="mode === 'folder'">
              <button v-if="!directoryFiles.length" type="button" class="submit-dropzone-trigger" @click="pickFolder">
                <span class="submit-dropzone-icon"><FolderOpen :size="22" aria-hidden="true" /></span>
                <strong>{{ t('submit.pickFolderTitle') }}</strong>
                <span>{{ t('submit.pickFolderDesc') }}</span>
              </button>

              <div v-else class="submit-selected-summary">
                <div class="submit-selected-top">
                  <div class="submit-selected-meta">
                    <span class="submit-kind-badge folder"><FolderOpen :size="13" aria-hidden="true" /> {{ t('submit.folderBadge') }}</span>
                    <strong>{{ preview?.name || folderOuterName || t('submit.folderBadge') }}</strong>
                    <span class="submit-selected-stats">{{ t('submit.folderStats', { files: directoryFiles.length, size: formatBytes(folderTotalBytes), roots: directoryRoots.length }) }}</span>
                  </div>
                  <div class="submit-selected-actions">
                    <Button type="button" variant="outline" size="sm" @click="pickFolder">{{ t('submit.changeFolder') }}</Button>
                    <Button type="button" variant="ghost" size="sm" :aria-label="t('common.remove')" @click="clearSelection"><X :size="14" /></Button>
                  </div>
                </div>

                <p v-if="preview?.description" class="submit-preview-desc">{{ preview.description }}</p>

                <div v-if="directoryRoots.length > 1" class="import-detected-list submit-pill-list">
                  <span v-for="root in displayedDirectoryRoots" :key="root.key">{{ root.name }}</span>
                  <small v-if="directoryRoots.length > displayedDirectoryRoots.length">{{ t('submit.moreSkills', { count: directoryRoots.length - displayedDirectoryRoots.length }) }}</small>
                </div>
                <div v-else-if="folderStructureBadges.length" class="import-detected-list submit-pill-list">
                  <span v-for="entry in folderStructureBadges" :key="entry">{{ entry }}</span>
                </div>
                <p v-else class="submit-inline-warning">{{ t('submit.noSkillMdWarn') }}</p>
              </div>
            </template>

            <template v-else>
              <button v-if="!selectedArchive" type="button" class="submit-dropzone-trigger" @click="pickArchive">
                <span class="submit-dropzone-icon"><Upload :size="22" aria-hidden="true" /></span>
                <strong>{{ t('submit.pickArchiveTitle') }}</strong>
                <span>{{ t('submit.pickArchiveDesc') }}</span>
              </button>

              <div v-else class="submit-selected-summary">
                <div class="submit-selected-top">
                  <div class="submit-selected-meta">
                    <span class="submit-kind-badge" :class="archiveKind">
                      <Sparkles v-if="archiveKind === 'skill'" :size="13" aria-hidden="true" />
                      <FileCode2 v-else :size="13" aria-hidden="true" />
                      {{ archiveKind === 'skill' ? t('submit.skillBadge') : t('submit.zipBadge') }}
                    </span>
                    <strong>{{ preview?.name || selectedArchive.name }}</strong>
                    <span class="submit-selected-stats">{{ selectedArchive.name }} · {{ formatBytes(selectedArchive.size) }}</span>
                  </div>
                  <div class="submit-selected-actions">
                    <Button type="button" variant="outline" size="sm" @click="pickArchive">{{ t('submit.changeFile') }}</Button>
                    <Button type="button" variant="ghost" size="sm" :aria-label="t('common.remove')" @click="clearSelection"><X :size="14" /></Button>
                  </div>
                </div>
                <p v-if="preview?.description" class="submit-preview-desc">{{ preview.description }}</p>
              </div>
            </template>
          </div>

          <div class="submit-meta-grid">
            <Label>
              {{ t('submit.collection') }}
              <Select v-model="selectedCollection" :options="collectionOptions" />
            </Label>
            <Label v-if="tagOptions.length">
              {{ t('submit.tagsOptional') }}
              <MultiSelect v-model="selectedTags" :options="tagOptions" :placeholder="t('submit.tagsSearchPlaceholder')" />
            </Label>
            <Label :class="tagOptions.length > 0 ? 'submit-meta-wide' : undefined">
              {{ tagOptions.length ? t('submit.customTags') : t('submit.tagsOptional') }}
              <Input v-model="customTags" :placeholder="t('submit.customTagsPlaceholder')" maxlength="120" />
            </Label>
          </div>

          <div v-if="error" class="notice error submit-error" role="alert">{{ error }}</div>

          <ul class="submit-spec-strip">
            <li><CheckCircle2 :size="14" aria-hidden="true" /> {{ t('submit.spec1') }}</li>
            <li><CheckCircle2 :size="14" aria-hidden="true" /> {{ t('submit.spec2') }}</li>
            <li><CheckCircle2 :size="14" aria-hidden="true" /> {{ t('submit.spec3') }}</li>
          </ul>
        </div>

        <footer class="submit-card-footer">
          <Button type="button" variant="outline" :disabled="busy" @click="resetAll">{{ t('common.reset') }}</Button>
          <Button type="submit" :disabled="!canSubmit">{{ submitLabel }}</Button>
        </footer>
      </form>
    </Card>
  </section>
</template>
