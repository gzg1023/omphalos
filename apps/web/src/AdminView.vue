<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { AccessLevelRule, SkillMinLevel, SkillSource, SkillView } from '@omphalos/contracts';
import { api, toBase64 } from './api';
import { loadAdmin, loadError, loading, skills } from './store';
import { DEFAULT_LEVEL_RULES, minLevelShortBadge, skillMinLevelOptions } from './lib/levels';
import Button from './components/ui/Button.vue';
import Input from './components/ui/Input.vue';
import Label from './components/ui/Label.vue';
import Select from './components/ui/Select.vue';
import MultiSelect from './components/ui/MultiSelect.vue';
import Textarea from './components/ui/Textarea.vue';
import Dialog from './components/ui/Dialog.vue';
import PaginationBar from './components/ui/PaginationBar.vue';
import SkillReviewDrawer from './components/SkillReviewDrawer.vue';
import { FileArchive, FolderOpen, Pencil, Search, Trash2, Upload } from 'lucide-vue-next';
import { showErrorToast, showToast } from './store/toast';
import { displayCollection, locale, t } from './lib/i18n';

const selectedKey = ref(''); const selectedVersion = ref(''); const creating = ref(false); const busy = ref(false); const importing = ref(false);
const name = ref(''); const source = ref<SkillSource>('enterprise'); const createCollection = ref('通用'); const createMinLevel = ref('0'); const skillmd = ref('');
const levelRules = ref<AccessLevelRule[]>(DEFAULT_LEVEL_RULES.map((item) => ({ ...item })));
const resources = ref<File[]>([]); const resourceFolderName = ref(''); const resourceInput = ref<HTMLInputElement | null>(null);
const createArchive = ref<File | null>(null); const createZipInput = ref<HTMLInputElement | null>(null); const archiveFileCount = ref(0); const archiveOriginalSkillMd = ref(''); const archiveInspecting = ref(false);
const importInput = ref<HTMLInputElement | null>(null); const directoryInput = ref<HTMLInputElement | null>(null);
const importSource = ref<SkillSource>('community'); const importCollection = ref('通用'); const importTags = ref<string[]>([]); const error = ref('');
const importDialogOpen = ref(false); const importMode = ref<'folder' | 'zip'>('folder'); const selectedDirectoryFiles = ref<File[]>([]); const selectedZipFiles = ref<File[]>([]); const importError = ref('');
const tagCatalog = ref<string[]>([]); const createTags = ref<string[]>([]); const tagDraft = ref(''); const tagToDelete = ref(''); const tagBusy = ref(false); const tagError = ref('');
const collectionCatalog = ref<string[]>(['通用']); const collectionDraft = ref(''); const collectionToDelete = ref(''); const collectionBusy = ref(false); const collectionError = ref('');
const taxonomyOpen = ref(false);
const taxonomyTab = ref<'collection' | 'tag'>('collection');
const renamingItem = ref('');
const renameDraft = ref('');
const drawerOpen = ref(false);
const approvalFilter = ref<'all' | 'pending' | 'approved'>('all');
const collectionFilter = ref('all');
const searchQuery = ref('');
const sourceOptions = computed(() => [{ value: 'enterprise', label: t('common.internal') }, { value: 'community', label: t('common.external') }]);
const minLevelOptions = computed(() => skillMinLevelOptions(levelRules.value));
const tagOptions = computed(() => tagCatalog.value.map((tag) => ({ value: tag, label: tag })));
const collectionOptions = computed(() => collectionCatalog.value.map((col) => ({ value: col, label: displayCollection(col) })));
const collectionFilterOptions = computed(() => [{ value: 'all', label: t('adminSkills.filterCollectionAll') }, ...collectionCatalog.value.map((col) => ({ value: col, label: displayCollection(col) }))]);
const approvalFilterOptions = computed(() => [
  { value: 'all', label: t('adminSkills.filterStatusAll') },
  { value: 'pending', label: t('adminSkills.filterStatusPending') },
  { value: 'approved', label: t('adminSkills.filterStatusApproved') },
]);

const collectionUsageCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const skill of skills.value) {
    const key = (skill.collection || '通用').toLocaleLowerCase('zh-CN');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
});
function collectionBoundCount(col: string): number {
  return collectionUsageCounts.value.get(col.toLocaleLowerCase('zh-CN')) ?? 0;
}

const tagUsageCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const skill of skills.value) {
    for (const tag of skill.tags) {
      const key = tag.toLocaleLowerCase('zh-CN');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
});
function tagBoundCount(tag: string): number {
  return tagUsageCounts.value.get(tag.toLocaleLowerCase('zh-CN')) ?? 0;
}

const filteredSkills = computed(() => {
  const query = searchQuery.value.trim().toLocaleLowerCase('zh-CN');
  return skills.value.filter((skill) => {
    const matchesApproval = approvalFilter.value === 'all'
      || (approvalFilter.value === 'pending' && (skill.approvalStatus === 'pending' || Boolean(skill.pendingVersion)))
      || (approvalFilter.value === 'approved' && skill.approvalStatus === 'approved');
    const matchesCollection = collectionFilter.value === 'all' || (skill.collection || '通用') === collectionFilter.value;
    const searchable = [skill.name, skill.key, skill.description, skill.collection, ...skill.tags].join(' ').toLocaleLowerCase('zh-CN');
    return matchesApproval && matchesCollection && (!query || searchable.includes(query));
  });
});

const PAGE_SIZE = 20;
const page = ref(1);
const paginatedSkills = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE;
  return filteredSkills.value.slice(start, start + PAGE_SIZE);
});
watch([searchQuery, approvalFilter, collectionFilter], () => {
  page.value = 1;
});

const directoryRoots = computed(() => {
  const paths = selectedDirectoryFiles.value.map((file) => file.webkitRelativePath || file.name);
  if (!paths.length) return [];
  const selectedRoot = paths[0].split('/')[0];
  const relativePaths = paths.map((path) => path.startsWith(`${selectedRoot}/`) ? path.slice(selectedRoot.length + 1) : path);
  if (relativePaths.includes('SKILL.md')) return [selectedRoot];
  const directRoots = [...new Set(relativePaths.flatMap((path) => {
    const segments = path.split('/');
    return segments.length === 2 && segments[1] === 'SKILL.md' ? [`${selectedRoot}/${segments[0]}`] : [];
  }))];
  if (directRoots.length) return directRoots;
  const fallbackCandidates = [...new Set(relativePaths.flatMap((path) => path.endsWith('/SKILL.md') ? [`${selectedRoot}/${path.slice(0, -'/SKILL.md'.length)}`] : []))]
    .sort((a, b) => a.length - b.length);
  const outermost: string[] = [];
  for (const candidate of fallbackCandidates) {
    if (!outermost.some((parent) => candidate.startsWith(`${parent}/`))) outermost.push(candidate);
  }
  return outermost;
});

const displayedDirectoryRoots = computed(() => directoryRoots.value.slice(0, 6).map((root) => ({ key: root, name: root.split('/').at(-1) || '所选目录' })));
const displayedZipFiles = computed(() => selectedZipFiles.value.slice(0, 6).map((file) => file.name));

const skillTemplate = (value: string): string => `---\nname: ${value || 'New Skill'}\ndescription: ${value || 'Skill instructions'}\n---\n\n# ${value || 'New Skill'}\n\n`;
watch(name, (value, previous) => { if (creating.value && (!skillmd.value.trim() || skillmd.value === skillTemplate(previous))) skillmd.value = skillTemplate(value); });

function openDrawer(skill: SkillView): void {
  creating.value = false;
  selectedKey.value = skill.key;
  selectedVersion.value = skill.pendingVersion ?? skill.defaultVersion ?? skill.versions[0]?.version ?? '';
  drawerOpen.value = true;
}

function clearCreatePackage(): void {
  resources.value = [];
  resourceFolderName.value = '';
  createArchive.value = null;
  archiveFileCount.value = 0;
  archiveOriginalSkillMd.value = '';
  if (resourceInput.value) resourceInput.value.value = '';
  if (createZipInput.value) createZipInput.value.value = '';
}

function openCreate(): void {
  creating.value = true; drawerOpen.value = false; selectedKey.value = ''; name.value = ''; createTags.value = []; createCollection.value = '通用'; createMinLevel.value = '0'; skillmd.value = ''; clearCreatePackage(); source.value = 'enterprise'; error.value = '';
}

async function refreshTagCatalog(): Promise<void> { tagCatalog.value = await api.listTags(); }
async function refreshCollectionCatalog(): Promise<void> { collectionCatalog.value = await api.listCollections(); }
async function refreshLevelRules(): Promise<void> { levelRules.value = await api.listLevelRules(); }
function openTaxonomy(tab: 'collection' | 'tag' = 'collection'): void {
  taxonomyTab.value = tab;
  renamingItem.value = '';
  renameDraft.value = '';
  collectionToDelete.value = '';
  tagToDelete.value = '';
  collectionError.value = '';
  tagError.value = '';
  taxonomyOpen.value = true;
}
function switchTaxonomyTab(tab: 'collection' | 'tag'): void {
  taxonomyTab.value = tab;
  renamingItem.value = '';
  renameDraft.value = '';
  collectionToDelete.value = '';
  tagToDelete.value = '';
  collectionError.value = '';
  tagError.value = '';
}
function startRename(nameValue: string): void {
  renamingItem.value = nameValue;
  renameDraft.value = nameValue;
  collectionToDelete.value = '';
  tagToDelete.value = '';
  collectionError.value = '';
  tagError.value = '';
}
function cancelRename(): void {
  renamingItem.value = '';
  renameDraft.value = '';
}
function jumpToCollectionSkills(col: string): void {
  approvalFilter.value = 'all';
  collectionFilter.value = col;
  searchQuery.value = '';
  taxonomyOpen.value = false;
}
function jumpToTagSkills(tag: string): void {
  approvalFilter.value = 'all';
  collectionFilter.value = 'all';
  searchQuery.value = tag;
  taxonomyOpen.value = false;
}

async function saveCollection(selectFor?: 'create' | 'import'): Promise<void> {
  if (!collectionDraft.value.trim()) { collectionError.value = locale.value === 'en' ? 'Please enter a collection name.' : '请输入合集名称。'; return; }
  collectionBusy.value = true; collectionError.value = '';
  try {
    const result = await api.createCollection(collectionDraft.value.trim());
    await refreshCollectionCatalog();
    if (selectFor === 'create') createCollection.value = result.name;
    if (selectFor === 'import') importCollection.value = result.name;
    collectionDraft.value = '';
    showToast(locale.value === 'en' ? `Collection "${result.name}" added.` : `合集“${result.name}”已添加。`);
  } catch (e) { showErrorToast(e instanceof Error ? e.message : String(e)); }
  finally { collectionBusy.value = false; }
}
async function submitRenameCollection(oldName: string): Promise<void> {
  const nextName = renameDraft.value.trim();
  if (!nextName) { collectionError.value = locale.value === 'en' ? 'Please enter a new collection name.' : '请输入新的合集名称。'; return; }
  if (nextName === oldName) { cancelRename(); return; }
  collectionBusy.value = true; collectionError.value = '';
  try {
    const result = await api.renameCollection(oldName, nextName);
    await refreshCollectionCatalog();
    if (createCollection.value === oldName) createCollection.value = result.name;
    if (importCollection.value === oldName) importCollection.value = result.name;
    if (collectionFilter.value === oldName) collectionFilter.value = result.name;
    cancelRename();
    showToast(locale.value === 'en' ? `Collection renamed to "${result.name}".` : `合集已重命名为“${result.name}”。`);
    await loadAdmin();
  } catch (e) { showErrorToast(e instanceof Error ? e.message : String(e)); }
  finally { collectionBusy.value = false; }
}
async function removeCollection(col: string): Promise<void> {
  collectionBusy.value = true; collectionError.value = '';
  try {
    await api.deleteCollection(col);
    await refreshCollectionCatalog();
    if (createCollection.value === col) createCollection.value = '通用';
    if (importCollection.value === col) importCollection.value = '通用';
    if (collectionFilter.value === col) collectionFilter.value = 'all';
    collectionToDelete.value = '';
    showToast(locale.value === 'en' ? `Collection "${col}" deleted.` : `合集“${col}”已删除。`);
    await loadAdmin();
  } catch (e) { showErrorToast(e instanceof Error ? e.message : String(e)); }
  finally { collectionBusy.value = false; }
}
async function saveTag(selectForCreate = false): Promise<void> {
  if (!tagDraft.value.trim()) { tagError.value = locale.value === 'en' ? 'Please enter a tag name.' : '请输入标签名称。'; if (selectForCreate) error.value = tagError.value; return; }
  tagBusy.value = true; error.value = ''; tagError.value = '';
  try {
    const result = await api.createTag(tagDraft.value.trim());
    if (!tagCatalog.value.includes(result.name)) tagCatalog.value = [...tagCatalog.value, result.name].sort((a, b) => a.localeCompare(b, 'zh-CN'));
    if (selectForCreate && !createTags.value.includes(result.name)) createTags.value = [...createTags.value, result.name];
    tagDraft.value = ''; showToast(locale.value === 'en' ? `Tag "${result.name}" added.` : `标签“${result.name}”已添加。`);
  } catch (e) { showErrorToast(e instanceof Error ? e.message : String(e)); }
  finally { tagBusy.value = false; }
}
async function submitRenameTag(oldName: string): Promise<void> {
  const nextName = renameDraft.value.trim();
  if (!nextName) { tagError.value = locale.value === 'en' ? 'Please enter a new tag name.' : '请输入新的标签名称。'; return; }
  if (nextName === oldName) { cancelRename(); return; }
  tagBusy.value = true; tagError.value = '';
  try {
    const result = await api.renameTag(oldName, nextName);
    await refreshTagCatalog();
    createTags.value = createTags.value.map((t) => (t === oldName ? result.name : t));
    importTags.value = importTags.value.map((t) => (t === oldName ? result.name : t));
    cancelRename();
    showToast(locale.value === 'en' ? `Tag renamed to "${result.name}".` : `标签已重命名为“${result.name}”。`);
    await loadAdmin();
  } catch (e) { showErrorToast(e instanceof Error ? e.message : String(e)); }
  finally { tagBusy.value = false; }
}
async function removeTag(tag: string): Promise<void> {
  tagBusy.value = true; error.value = ''; tagError.value = '';
  try {
    await api.deleteTag(tag);
    tagCatalog.value = tagCatalog.value.filter((item) => item !== tag);
    createTags.value = createTags.value.filter((item) => item !== tag);
    importTags.value = importTags.value.filter((item) => item !== tag);
    tagToDelete.value = ''; showToast(locale.value === 'en' ? `Tag "${tag}" deleted.` : `标签“${tag}”已删除。`);
    await loadAdmin();
  } catch (e) { showErrorToast(e instanceof Error ? e.message : String(e)); }
  finally { tagBusy.value = false; }
}

function resourcePath(file: File): string {
  const relativePath = file.webkitRelativePath || file.name;
  const firstSlash = relativePath.indexOf('/');
  return firstSlash >= 0 ? relativePath.slice(firstSlash + 1) : relativePath;
}
async function readResourceFolder(): Promise<void> {
  const files = [...(resourceInput.value?.files ?? [])];
  if (!files.length) return;
  createArchive.value = null;
  archiveFileCount.value = 0;
  archiveOriginalSkillMd.value = '';
  if (createZipInput.value) createZipInput.value.value = '';
  resources.value = files;
  resourceFolderName.value = files[0]?.webkitRelativePath.split('/')[0] ?? '';
  error.value = '';
  const skillFiles = files.filter((file) => resourcePath(file).toLowerCase() === 'skill.md');
  if (skillFiles.length === 1) {
    try {
      skillmd.value = await skillFiles[0].text();
      const fileName = skillmd.value.match(/^name:\s*(.+)$/m)?.[1]?.trim().replace(/^['"]|['"]$/g, '');
      if (!name.value.trim() && fileName) name.value = fileName;
      else if (!name.value.trim() && resourceFolderName.value) name.value = resourceFolderName.value;
    } catch (e) { showErrorToast(e instanceof Error ? e.message : String(e)); }
  }
}

async function readCreateArchive(): Promise<void> {
  const file = createZipInput.value?.files?.[0] ?? null;
  if (!file) return;
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.zip') && !lower.endsWith('.skill')) {
    error.value = '请选择 .zip 或 .skill 格式的压缩包。';
    if (createZipInput.value) createZipInput.value.value = '';
    return;
  }
  archiveInspecting.value = true;
  error.value = '';
  try {
    const inspected = await api.inspectPackage(file);
    resources.value = [];
    resourceFolderName.value = '';
    if (resourceInput.value) resourceInput.value.value = '';
    createArchive.value = file;
    archiveFileCount.value = inspected.fileCount;
    archiveOriginalSkillMd.value = inspected.skillMd;
    skillmd.value = inspected.skillMd;
    const stem = file.name.replace(/\.(zip|skill)$/i, '');
    if (!name.value.trim()) name.value = inspected.name || stem;
  } catch (e) {
    createArchive.value = null;
    archiveFileCount.value = 0;
    archiveOriginalSkillMd.value = '';
    if (createZipInput.value) createZipInput.value.value = '';
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    archiveInspecting.value = false;
  }
}

function openImport(): void { importDialogOpen.value = true; importError.value = ''; error.value = ''; importCollection.value = '通用'; importTags.value = []; selectedDirectoryFiles.value = []; selectedZipFiles.value = []; if (directoryInput.value) directoryInput.value.value = ''; if (importInput.value) importInput.value.value = ''; }
function pickDirectory(): void { directoryInput.value?.click(); }
function readDirectoryFiles(): void { selectedDirectoryFiles.value = [...(directoryInput.value?.files ?? [])]; importError.value = ''; }
function readZipFiles(): void { selectedZipFiles.value = [...(importInput.value?.files ?? [])]; importError.value = ''; }
function descriptionFromSkillMd(): string { return skillmd.value.match(/^description:\s*(.+)$/m)?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? ''; }

async function resourceFilesPayload(): Promise<Array<{ path: string; contentBase64: string }>> {
  const payload: Array<{ path: string; contentBase64: string }> = [];
  for (const file of resources.value) {
    const path = resourcePath(file);
    if (path === 'SKILL.md') continue;
    const bytes = new Uint8Array(await file.arrayBuffer()); let binary = '';
    for (let index = 0; index < bytes.length; index += 8192) binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
    payload.push({ path, contentBase64: btoa(binary) });
  }
  return payload;
}
async function filesPayload(): Promise<Array<{ path: string; contentBase64: string }>> {
  return [{ path: 'SKILL.md', contentBase64: toBase64(skillmd.value) }, ...await resourceFilesPayload()];
}

async function create(): Promise<void> {
  busy.value = true; error.value = '';
  let createdKey = '';
  try {
    const skill = await api.createSkill({
      name: name.value,
      description: descriptionFromSkillMd(),
      collection: createCollection.value,
      tags: createTags.value,
      source: source.value,
      minLevel: Number(createMinLevel.value) as SkillMinLevel,
    });
    createdKey = skill.key;
    const result = createArchive.value
      ? await api.uploadSkillVersionArchive(skill.key, createArchive.value, {
          changelog: '创建 Skill',
          skillMdOverride: skillmd.value !== archiveOriginalSkillMd.value ? skillmd.value : undefined,
        })
      : await api.createVersion(skill.key, { files: await filesPayload(), changelog: '创建 Skill' });
    showToast(locale.value === 'en'
      ? `Created ${skill.name} (${skill.key}, v${result.version}). ${result.approvalStatus === 'approved' ? 'Published.' : 'Pending review.'}`
      : `已创建 ${skill.name}，key ${skill.key}，版本 ${result.version}。${result.approvalStatus === 'approved' ? '已直接上线。' : '已进入待审批队列。'}`);
    await loadAdmin(); await refreshCollectionCatalog(); creating.value = false; selectedKey.value = ''; name.value = ''; createCollection.value = '通用'; createTags.value = []; skillmd.value = ''; clearCreatePackage();
  } catch (e) {
    if (createdKey) await api.deleteSkill(createdKey).catch(() => undefined);
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}

async function importBatch(): Promise<void> {
  const files = importMode.value === 'folder' ? selectedDirectoryFiles.value : selectedZipFiles.value;
  if (!files.length) {
    importError.value = importMode.value === 'folder'
      ? (locale.value === 'en' ? 'Please select a root folder.' : '请选择 Skill 总目录。')
      : (locale.value === 'en' ? 'Please select .zip or .skill files.' : '请选择 .zip 或 .skill 文件。');
    return;
  }
  if (importMode.value === 'folder' && directoryRoots.value.length === 0) {
    importError.value = locale.value === 'en' ? 'No Skill folders with SKILL.md found.' : '所选目录中没有找到包含 SKILL.md 的 Skill 文件夹。';
    return;
  }
  importing.value = true; importError.value = ''; error.value = '';
  try {
    const result = importMode.value === 'folder'
      ? await api.importSkillDirectory(files, importTags.value, importSource.value, importCollection.value)
      : await api.importZipBatch(files, importTags.value, importSource.value, importCollection.value);
    const allApproved = result.length > 0 && result.every((item) => item.approvalStatus === 'approved');
    showToast(locale.value === 'en'
      ? `Imported ${result.length} Skill(s); ${allApproved ? 'all published.' : 'entered review queue.'}`
      : `已导入 ${result.length} 个 Skill；${allApproved ? '均已直接上线。' : '已进入待审批队列。'}`);
    importDialogOpen.value = false;
    selectedDirectoryFiles.value = [];
    selectedZipFiles.value = [];
    if (directoryInput.value) directoryInput.value.value = '';
    if (importInput.value) importInput.value.value = '';
    importCollection.value = '通用';
    importTags.value = [];
    await loadAdmin();
    await refreshCollectionCatalog();
  }
  catch (e) { showErrorToast(e instanceof Error ? e.message : String(e)); }
  finally { importing.value = false; }
}

function onDrawerChanged(): void { void loadAdmin(); void refreshTagCatalog(); void refreshCollectionCatalog(); }
function onSkillDeleted(): void { selectedKey.value = ''; void loadAdmin(); }

void loadAdmin();
void refreshTagCatalog().catch((e: unknown) => { showErrorToast(e instanceof Error ? e.message : String(e)); });
void refreshCollectionCatalog().catch((e: unknown) => { showErrorToast(e instanceof Error ? e.message : String(e)); });
void refreshLevelRules().catch(() => undefined);
</script>

<template>
  <section>
    <div class="topline">
      <div>
        <h1>{{ t('adminSkills.title') }}</h1>
        <p>{{ t('adminSkills.subtitle') }}</p>
      </div>
      <div class="toolbar admin-header-actions">
        <Button size="lg" class="admin-import-button" @click="openImport"><Upload :size="16" />{{ t('adminSkills.batchImport') }}</Button>
        <Button variant="outline" @click="openTaxonomy('collection')">{{ t('adminSkills.taxonomyManage') }}</Button>
        <Button @click="openCreate">{{ t('adminSkills.createSkill') }}</Button>
      </div>
    </div>

    <div v-if="loadError" class="notice error">{{ loadError }}</div>

    <section>
      <div class="skill-table-toolbar">
        <div class="skill-list-filters">
          <Label>{{ t('adminSkills.filterStatus') }}<Select v-model="approvalFilter" :options="approvalFilterOptions" /></Label>
          <Label>{{ t('adminSkills.filterCollection') }}<Select v-model="collectionFilter" :options="collectionFilterOptions" /></Label>
          <Label class="skill-search-field">{{ t('common.search') }}<div class="skill-search-wrap"><Search :size="16" aria-hidden="true" /><Input v-model="searchQuery" :placeholder="t('adminSkills.searchPlaceholder')" /></div></Label>
        </div>
        <div class="skill-table-count"><h2>{{ t('adminSkills.libraryTitle') }}</h2><span>{{ t('adminSkills.libraryCount', { shown: filteredSkills.length, total: skills.length }) }}</span></div>
      </div>

      <div v-if="loading && !skills.length" class="empty">{{ t('common.loading') }}</div>
      <div v-else-if="!filteredSkills.length" class="empty skill-table-empty">{{ skills.length ? t('adminSkills.emptyFiltered') : t('adminSkills.emptyAll') }}</div>
      <div v-else class="admin-table-wrap">
        <table class="accounts-table skills-table">
          <thead>
            <tr>
              <th>{{ t('adminSkills.colSkill') }}</th>
              <th>{{ t('adminSkills.colSource') }}</th>
              <th>{{ t('adminSkills.colCollection') }}</th>
              <th>{{ t('adminSkills.colTags') }}</th>
              <th>{{ t('adminSkills.colVersion') }}</th>
              <th>{{ t('adminSkills.colStatus') }}</th>
              <th class="skill-actions-heading">{{ t('adminSkills.colActions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in paginatedSkills" :key="item.key">
              <td><strong>{{ item.name }}</strong><code class="skill-table-key">{{ item.key }}</code></td>
              <td>{{ item.source === 'community' ? t('common.externalShort') : t('common.internalShort') }}</td>
              <td><span class="collection-pill">{{ displayCollection(item.collection) }}</span></td>
              <td><div class="tags"><span v-for="tag in item.tags" :key="tag" class="tag">{{ tag }}</span><span v-if="!item.tags.length" class="hint">—</span></div></td>
              <td>
                <div class="admin-version-cell">
                  <span>{{ item.approvalStatus === 'approved' && item.defaultVersion ? `v${item.defaultVersion}` : (item.defaultVersion ? `v${item.defaultVersion}` : '—') }}</span>
                  <span v-if="item.pendingVersion && (item.approvalStatus === 'approved' || item.pendingVersion !== item.defaultVersion)" class="approval-chip pending mini">{{ t('drawer.headerPending', { version: item.pendingVersion }) }}</span>
                </div>
              </td>
              <td>
                <div class="admin-version-cell">
                  <span class="approval-chip" :class="item.approvalStatus">
                    {{ item.approvalStatus === 'approved' ? t('adminSkills.statusApproved') : (item.pendingVersion ? t('adminSkills.statusPending') : t('adminSkills.statusUnpublished')) }}
                  </span>
                  <span v-if="item.minLevel > 0" class="visibility-pill">{{ minLevelShortBadge(item.minLevel) }}</span>
                </div>
              </td>
              <td>
                <Button :variant="item.pendingVersion ? 'default' : 'outline'" size="sm" @click="openDrawer(item)">
                  {{ item.pendingVersion ? t('adminSkills.actionReview') : t('adminSkills.actionDetail') }}
                </Button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <PaginationBar v-if="filteredSkills.length" v-model:page="page" :total="filteredSkills.length" :page-size="PAGE_SIZE" :unit="t('pagination.unitSkill')" :aria-label="t('adminSkills.title')" />
    </section>

    <Dialog v-model:open="creating" :title="t('adminSkills.createDialogTitle')" :description="t('adminSkills.createDialogDesc')" size="xl">
      <div class="create-skill-fields">
        <Label>{{ t('adminSkills.fieldName') }}<Input v-model="name" :placeholder="t('adminSkills.fieldNamePlaceholder')" /></Label>
        <Label>{{ t('adminSkills.fieldSource') }}<Select v-model="source" :options="sourceOptions" /></Label>
        <Label>{{ t('adminSkills.fieldCollection') }}<Select v-model="createCollection" :options="collectionOptions" /></Label>
        <Label>{{ t('adminSkills.fieldVisibility') }}<Select v-model="createMinLevel" :options="minLevelOptions" /></Label>
        <Label class="create-wide">{{ t('submit.tagsOptional') }}<MultiSelect v-model="createTags" :options="tagOptions" :placeholder="t('submit.tagsSearchPlaceholder')" /></Label>
        <Label class="create-wide">SKILL.md<Textarea v-model="skillmd" :rows="14" :spellcheck="false" :placeholder="t('adminSkills.skillMdPlaceholder')" /><span class="create-skill-description">{{ t('adminSkills.skillMdHint') }}</span></Label>
        <div class="create-wide create-resource">
          <div class="create-resource-actions">
            <button type="button" class="folder-resource-picker" :disabled="archiveInspecting" @click="resourceInput?.click()"><FolderOpen :size="16" /><span>{{ resourceFolderName ? t('submit.changeFolder') : t('ve.pickFolder') }}</span></button>
            <button type="button" class="folder-resource-picker" :disabled="archiveInspecting" @click="createZipInput?.click()"><FileArchive :size="16" /><span>{{ createArchive ? t('submit.changeFile') : t('ve.pickArchive') }}</span></button>
            <Button v-if="resources.length || createArchive" type="button" variant="ghost" size="sm" :disabled="archiveInspecting" @click="clearCreatePackage">{{ t('common.clear') }}</Button>
          </div>
          <input ref="resourceInput" class="directory-input-hidden" type="file" webkitdirectory directory multiple :aria-label="t('ve.pickFolder')" @change="readResourceFolder" />
          <input ref="createZipInput" class="directory-input-hidden" type="file" accept=".zip,.skill,application/zip" :aria-label="t('ve.pickArchive')" @change="readCreateArchive" />
          <p v-if="archiveInspecting || createArchive || resources.length" class="hint">
            <template v-if="archiveInspecting">{{ t('common.loading') }}</template>
            <template v-else-if="createArchive">{{ createArchive.name }} · {{ t('ve.fileCount', { count: archiveFileCount }) }}</template>
            <template v-else-if="resources.length">{{ resourceFolderName || t('submit.folderBadge') }} · {{ t('ve.fileCount', { count: resources.length }) }}</template>
          </p>
        </div>
        <div v-if="error" class="notice error create-wide">{{ error }}</div>
      </div>
      <template #footer><Button variant="outline" :disabled="busy" @click="creating = false">{{ t('common.cancel') }}</Button><Button :disabled="busy || archiveInspecting || !name.trim() || (!skillmd.trim() && !createArchive)" @click="create">{{ busy ? t('adminSkills.creating') : t('adminSkills.createSubmit') }}</Button></template>
    </Dialog>

    <Dialog v-model:open="taxonomyOpen" :title="t('adminSkills.taxonomyTitle')" size="md">
      <div class="taxonomy-tabs" role="tablist">
        <button type="button" role="tab" :aria-selected="taxonomyTab === 'collection'" :class="{ active: taxonomyTab === 'collection' }" @click="switchTaxonomyTab('collection')">
          <span>{{ t('adminSkills.tabCollections') }}</span><span class="taxonomy-tab-count">{{ collectionCatalog.length }}</span>
        </button>
        <button type="button" role="tab" :aria-selected="taxonomyTab === 'tag'" :class="{ active: taxonomyTab === 'tag' }" @click="switchTaxonomyTab('tag')">
          <span>{{ t('adminSkills.tabTags') }}</span><span class="taxonomy-tab-count">{{ tagCatalog.length }}</span>
        </button>
      </div>

      <template v-if="taxonomyTab === 'collection'">
        <form class="tag-manager-add" @submit.prevent="saveCollection()">
          <Input v-model="collectionDraft" :aria-label="t('adminSkills.tabCollections')" :placeholder="t('adminSkills.addCollectionPlaceholder')" maxlength="50" />
          <Button type="submit" :disabled="collectionBusy">{{ t('adminSkills.add') }}</Button>
        </form>
        <div v-if="collectionError" class="notice error tag-manager-error">{{ collectionError }}</div>

        <div class="taxonomy-list">
          <div v-for="col in collectionCatalog" :key="col" class="taxonomy-row" :class="{ 'is-deleting': collectionToDelete === col }">
            <form v-if="renamingItem === col" class="taxonomy-rename-form" @submit.prevent="submitRenameCollection(col)">
              <Input v-model="renameDraft" maxlength="50" @keydown.esc.stop="cancelRename" />
              <Button type="submit" size="sm" :disabled="collectionBusy || !renameDraft.trim()">{{ t('common.save') }}</Button>
              <Button type="button" variant="outline" size="sm" :disabled="collectionBusy" @click="cancelRename">{{ t('common.cancel') }}</Button>
            </form>
            <template v-else>
              <div class="taxonomy-row-name">
                <span>{{ displayCollection(col) }}</span>
                <span v-if="col === '通用'" class="taxonomy-default-badge">{{ locale === 'en' ? 'Default' : '默认' }}</span>
              </div>
              <button
                v-if="collectionBoundCount(col) > 0"
                type="button"
                class="taxonomy-count-link"
                @click="jumpToCollectionSkills(col)"
              >{{ t('adminSkills.boundCount', { count: collectionBoundCount(col) }) }}</button>
              <span v-else class="taxonomy-count-zero">{{ t('adminSkills.boundCount', { count: 0 }) }}</span>
              <div class="taxonomy-row-actions">
                <button
                  v-if="col !== '通用'"
                  type="button"
                  class="taxonomy-icon-btn"
                  :disabled="collectionBusy"
                  :title="locale === 'en' ? 'Rename' : '重命名'"
                  @click="startRename(col)"
                ><Pencil :size="14" aria-hidden="true" /></button>
                <button
                  v-if="col !== '通用' && collectionBoundCount(col) === 0"
                  type="button"
                  class="taxonomy-icon-btn danger"
                  :disabled="collectionBusy"
                  :title="t('common.delete')"
                  @click="collectionToDelete = collectionToDelete === col ? '' : col"
                ><Trash2 :size="14" aria-hidden="true" /></button>
              </div>
            </template>
          </div>
        </div>

        <div v-if="collectionToDelete" class="tag-manager-confirm-bar" role="alert">
          <span>{{ locale === 'en' ? `Delete unused collection "${collectionToDelete}"?` : `确认删除未绑定的合集「${collectionToDelete}」？` }}</span>
          <div class="tag-manager-confirm-actions">
            <Button variant="outline" size="sm" :disabled="collectionBusy" @click="collectionToDelete = ''">{{ t('common.cancel') }}</Button>
            <Button variant="destructive" size="sm" :disabled="collectionBusy" @click="removeCollection(collectionToDelete)">{{ collectionBusy ? t('common.deleting') : t('drawer.confirmDelete') }}</Button>
          </div>
        </div>
      </template>

      <template v-else>
        <form class="tag-manager-add" @submit.prevent="saveTag()">
          <Input v-model="tagDraft" :aria-label="t('adminSkills.tabTags')" :placeholder="t('adminSkills.addTagPlaceholder')" maxlength="40" />
          <Button type="submit" :disabled="tagBusy">{{ t('adminSkills.add') }}</Button>
        </form>
        <div v-if="tagError" class="notice error tag-manager-error">{{ tagError }}</div>

        <div v-if="!tagCatalog.length" class="empty tag-manager-empty">{{ locale === 'en' ? 'No tags yet.' : '还没有标签。' }}</div>
        <div v-else class="taxonomy-list">
          <div v-for="tag in tagCatalog" :key="tag" class="taxonomy-row" :class="{ 'is-deleting': tagToDelete === tag }">
            <form v-if="renamingItem === tag" class="taxonomy-rename-form" @submit.prevent="submitRenameTag(tag)">
              <Input v-model="renameDraft" maxlength="40" @keydown.esc.stop="cancelRename" />
              <Button type="submit" size="sm" :disabled="tagBusy || !renameDraft.trim()">{{ t('common.save') }}</Button>
              <Button type="button" variant="outline" size="sm" :disabled="tagBusy" @click="cancelRename">{{ t('common.cancel') }}</Button>
            </form>
            <template v-else>
              <div class="taxonomy-row-name"><span>{{ tag }}</span></div>
              <button
                v-if="tagBoundCount(tag) > 0"
                type="button"
                class="taxonomy-count-link"
                @click="jumpToTagSkills(tag)"
              >{{ t('adminSkills.boundCount', { count: tagBoundCount(tag) }) }}</button>
              <span v-else class="taxonomy-count-zero">{{ t('adminSkills.boundCount', { count: 0 }) }}</span>
              <div class="taxonomy-row-actions">
                <button
                  type="button"
                  class="taxonomy-icon-btn"
                  :disabled="tagBusy"
                  :title="locale === 'en' ? 'Rename' : '重命名'"
                  @click="startRename(tag)"
                ><Pencil :size="14" aria-hidden="true" /></button>
                <button
                  v-if="tagBoundCount(tag) === 0"
                  type="button"
                  class="taxonomy-icon-btn danger"
                  :disabled="tagBusy"
                  :title="t('common.delete')"
                  @click="tagToDelete = tagToDelete === tag ? '' : tag"
                ><Trash2 :size="14" aria-hidden="true" /></button>
              </div>
            </template>
          </div>
        </div>

        <div v-if="tagToDelete" class="tag-manager-confirm-bar" role="alert">
          <span>{{ locale === 'en' ? `Delete unused tag "${tagToDelete}"?` : `确认删除未绑定的标签「${tagToDelete}」？` }}</span>
          <div class="tag-manager-confirm-actions">
            <Button variant="outline" size="sm" :disabled="tagBusy" @click="tagToDelete = ''">{{ t('common.cancel') }}</Button>
            <Button variant="destructive" size="sm" :disabled="tagBusy" @click="removeTag(tagToDelete)">{{ tagBusy ? t('common.deleting') : t('drawer.confirmDelete') }}</Button>
          </div>
        </div>
      </template>
    </Dialog>

    <Dialog v-model:open="importDialogOpen" :title="t('adminSkills.importTitle')" :description="t('submit.pickFolderDesc')" size="lg">
      <div class="import-mode-tabs" role="tablist">
        <button type="button" role="tab" :aria-selected="importMode === 'folder'" :class="{ active: importMode === 'folder' }" @click="importMode = 'folder'; importError = ''">{{ t('submit.modeFolder') }}</button>
        <button type="button" role="tab" :aria-selected="importMode === 'zip'" :class="{ active: importMode === 'zip' }" @click="importMode = 'zip'; importError = ''">{{ t('submit.modeArchive') }}</button>
      </div>
      <div class="import-dialog-fields">
        <Label>{{ t('adminSkills.fieldSource') }}<Select v-model="importSource" :options="sourceOptions" /></Label>
        <Label>{{ t('adminSkills.fieldCollection') }}<Select v-model="importCollection" :options="collectionOptions" /></Label>
        <Label>{{ t('submit.tagsOptional') }}<MultiSelect v-model="importTags" :options="tagOptions" :placeholder="t('submit.tagsSearchPlaceholder')" /></Label>
      </div>
      <button v-if="importMode === 'folder'" type="button" class="directory-picker" @click="pickDirectory">
        <FolderOpen :size="22" />
        <strong>{{ selectedDirectoryFiles.length ? t('submit.changeFolder') : t('submit.pickFolderTitle') }}</strong>
        <span v-if="selectedDirectoryFiles.length">{{ t('ve.fileCount', { count: selectedDirectoryFiles.length }) }} · {{ t('adminSkills.boundCount', { count: directoryRoots.length }) }}</span>
        <span v-else>{{ t('submit.pickFolderDesc') }}</span>
      </button>
      <input v-if="importMode === 'folder'" ref="directoryInput" class="directory-input-hidden" type="file" webkitdirectory directory multiple :aria-label="t('submit.modeFolder')" @change="readDirectoryFiles" />
      <div v-if="importMode === 'folder' && directoryRoots.length" class="import-detected-list"><span v-for="root in displayedDirectoryRoots" :key="root.key">{{ root.name }}</span><small v-if="directoryRoots.length > displayedDirectoryRoots.length">{{ t('submit.moreSkills', { count: directoryRoots.length - displayedDirectoryRoots.length }) }}</small></div>
      <label v-else-if="importMode === 'zip'" class="zip-picker">{{ t('submit.pickArchiveTitle') }}<input ref="importInput" type="file" accept=".zip,.skill,application/zip" multiple @change="readZipFiles" /></label>
      <div v-if="importMode === 'zip' && selectedZipFiles.length" class="import-detected-list"><span v-for="fileName in displayedZipFiles" :key="fileName">{{ fileName }}</span><small v-if="selectedZipFiles.length > displayedZipFiles.length">{{ t('submit.moreSkills', { count: selectedZipFiles.length - displayedZipFiles.length }) }}</small></div>
      <p class="form-hint import-size-hint">{{ locale === 'en' ? 'Up to 100 Skills, 20,000 files, and 512 MB per batch. Existing keys are rejected without overwriting.' : '单个 Skill 按现有包校验限制；一次最多导入 100 个 Skill、20,000 个文件，总上传不超过 512 MB。目录导入时已存在的 key 会拒绝本次导入，不会覆盖旧版本。' }}</p>
      <div v-if="importError" class="notice error import-dialog-error">{{ importError }}</div>
      <template #footer><Button variant="outline" :disabled="importing" @click="importDialogOpen = false">{{ t('common.cancel') }}</Button><Button :disabled="importing || (importMode === 'folder' ? directoryRoots.length === 0 : selectedZipFiles.length === 0)" @click="importBatch">{{ importing ? t('adminSkills.importing') : t('adminSkills.importSubmit') }}</Button></template>
    </Dialog>

    <SkillReviewDrawer
      v-model:open="drawerOpen"
      :skill-key="selectedKey"
      :initial-version="selectedVersion"
      :tag-catalog="tagCatalog"
      :collection-catalog="collectionCatalog"
      :level-rules="levelRules"
      @changed="onDrawerChanged"
      @deleted="onSkillDeleted"
    />
  </section>
</template>
