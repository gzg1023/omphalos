<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from './api';
import { t } from './lib/i18n';

const storagePath = ref('');
const loading = ref(true);
const error = ref('');

onMounted(async () => {
  try { storagePath.value = (await api.storageSettings()).path; }
  catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
  finally { loading.value = false; }
});
</script>

<template>
  <section class="storage-settings">
    <h1>{{ t('storage.title') }}</h1>
    <p v-if="loading" role="status">{{ t('common.loading') }}</p>
    <p v-else-if="error" class="notice error" role="alert">{{ error }}</p>
    <dl v-else>
      <dt>{{ t('storage.dataDir') }}</dt>
      <dd>{{ storagePath }}</dd>
    </dl>
  </section>
</template>
