<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { FolderOpen } from 'lucide-vue-next';
import type { StorageStatsView } from '@omphalos/contracts';
import { api } from './api';
import { formatFileSize } from './lib/file-tree';
import { t } from './lib/i18n';
import { showToast } from './store/toast';
import Button from './components/ui/Button.vue';
import Checkbox from './components/ui/Checkbox.vue';
import Dialog from './components/ui/Dialog.vue';
import Input from './components/ui/Input.vue';
import Label from './components/ui/Label.vue';

const stats = ref<StorageStatsView | null>(null);
const loading = ref(true);
const error = ref('');
const editing = ref(false);
const picking = ref(false);
const saving = ref(false);
const saveError = ref('');
const nextPath = ref('');
const migrateData = ref(true);
const pendingRestartPath = ref('');

// Secondary confirmation dialog state
const confirmOpen = ref(false);
const confirmPhrase = ref('');
const CONFIRM_KEYWORD = '转移数据';

onMounted(async () => {
  try { stats.value = await api.storageSettings(); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
  finally { loading.value = false; }
});

function startEdit(): void {
  if (!stats.value || stats.value.envOverride) return;
  nextPath.value = stats.value.path;
  migrateData.value = true;
  saveError.value = '';
  editing.value = true;
}

async function openNativePicker(): Promise<void> {
  picking.value = true;
  saveError.value = '';
  try {
    const res = await api.pickStorageDir();
    if (!res.cancelled && res.path) {
      nextPath.value = res.path;
    }
  } catch (cause) {
    saveError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    picking.value = false;
  }
}

function openConfirm(): void {
  saveError.value = '';
  if (!nextPath.value.trim()) return;
  confirmPhrase.value = '';
  confirmOpen.value = true;
}

async function confirmAndSave(): Promise<void> {
  if (confirmPhrase.value.trim() !== CONFIRM_KEYWORD) return;
  saving.value = true;
  saveError.value = '';
  try {
    const res = await api.updateStoragePath(nextPath.value, migrateData.value);
    confirmOpen.value = false;
    editing.value = false;
    pendingRestartPath.value = res.path;
    const msg = res.migrated
      ? t('storage.savedMigrated', { count: res.copiedFiles, path: res.path })
      : t('storage.savedOnly', { path: res.path });
    showToast(msg);
  } catch (cause) {
    confirmOpen.value = false;
    saveError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="storage-settings">
    <h1>{{ t('storage.title') }}</h1>
    <p v-if="loading" role="status">{{ t('common.loading') }}</p>
    <p v-else-if="error" class="notice error" role="alert">{{ error }}</p>
    <template v-else-if="stats">
      <div class="usage-summary-grid">
        <div class="usage-stat-card">
          <span class="usage-stat-label">{{ t('storage.skills') }}</span>
          <strong class="usage-stat-value">{{ stats.skillCount.toLocaleString() }}</strong>
          <span class="usage-stat-sub">{{ t('storage.versionsSub', { count: stats.versionCount }) }}</span>
        </div>
        <div class="usage-stat-card">
          <span class="usage-stat-label">{{ t('storage.files') }}</span>
          <strong class="usage-stat-value">{{ stats.fileCount.toLocaleString() }}</strong>
          <span class="usage-stat-sub">{{ t('storage.filesSub') }}</span>
        </div>
        <div class="usage-stat-card">
          <span class="usage-stat-label">{{ t('storage.markdowns') }}</span>
          <strong class="usage-stat-value">{{ stats.markdownCount.toLocaleString() }}</strong>
          <span class="usage-stat-sub">{{ t('storage.markdownsSub') }}</span>
        </div>
        <div class="usage-stat-card">
          <span class="usage-stat-label">{{ t('storage.totalSize') }}</span>
          <strong class="usage-stat-value">{{ formatFileSize(stats.totalBytes) }}</strong>
          <span class="usage-stat-sub">{{ t('storage.sizeBreakdown', { packages: formatFileSize(stats.packageBytes), db: formatFileSize(stats.databaseBytes) }) }}</span>
        </div>
      </div>

      <div class="storage-dir-card">
        <div class="storage-dir-head">
          <div>
            <div class="storage-dir-label">{{ t('storage.dataDir') }}</div>
            <code class="storage-dir-path">{{ stats.path }}</code>
          </div>
          <Button v-if="!editing" variant="outline" size="sm" :disabled="Boolean(stats.envOverride)" @click="startEdit">{{ t('storage.editPath') }}</Button>
        </div>

        <p v-if="stats.envOverride" class="storage-dir-note">{{ t('storage.envOverrideNote') }}</p>
        <p v-if="pendingRestartPath" class="storage-dir-pending" role="status">{{ t('storage.savedOnly', { path: pendingRestartPath }) }}</p>

        <form v-if="editing" class="storage-dir-form" @submit.prevent="openConfirm">
          <Label>
            {{ t('storage.newPathLabel') }}
            <div class="storage-path-picker-row">
              <Input v-model="nextPath" :placeholder="t('storage.newPathPlaceholder')" required />
              <Button type="button" variant="outline" :disabled="picking" @click="openNativePicker">
                <FolderOpen :size="15" aria-hidden="true" />
                {{ t('storage.pickDir') }}
              </Button>
            </div>
          </Label>
          <Checkbox v-model="migrateData">{{ t('storage.migrateCheck') }}</Checkbox>
          <div v-if="saveError" class="notice error" role="alert">{{ saveError }}</div>
          <div class="storage-dir-actions">
            <Button type="button" variant="outline" size="sm" :disabled="saving" @click="editing = false">{{ t('common.cancel') }}</Button>
            <Button type="submit" size="sm" :disabled="saving || !nextPath.trim()">{{ t('common.confirm') }}</Button>
          </div>
        </form>
      </div>
    </template>

    <Dialog v-model:open="confirmOpen" :title="t('storage.confirmTitle')" :description="t('storage.confirmDesc')" size="sm">
      <form id="confirm-storage-form" class="storage-confirm-body" @submit.prevent="confirmAndSave">
        <div class="storage-confirm-paths">
          <div><span>{{ t('storage.confirmFrom') }}</span><code>{{ stats?.path }}</code></div>
          <div><span>{{ t('storage.confirmTo') }}</span><code>{{ nextPath.trim() }}</code></div>
        </div>
        <Label>
          {{ t('storage.confirmTypeLabel') }}
          <Input v-model="confirmPhrase" :placeholder="t('storage.confirmTypePlaceholder')" autocomplete="off" required />
        </Label>
      </form>
      <template #footer>
        <Button type="button" variant="outline" :disabled="saving" @click="confirmOpen = false">{{ t('common.cancel') }}</Button>
        <Button type="submit" form="confirm-storage-form" :disabled="saving || confirmPhrase.trim() !== CONFIRM_KEYWORD">
          {{ saving ? t('common.saving') : t('storage.confirmSubmit') }}
        </Button>
      </template>
    </Dialog>
  </section>
</template>
