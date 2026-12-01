<script setup lang="ts">
import { onMounted } from 'vue';
import { RouterLink, RouterView } from 'vue-router';
import { pendingReviewCount, refreshPendingReviewCount } from './store';
import { t } from './lib/i18n';

onMounted(() => { void refreshPendingReviewCount(); });
</script>

<template>
  <section class="management-view">
    <div class="management-tabs" :aria-label="t('nav.admin')">
      <RouterLink to="/admin/reviews" active-class="active">
        <span>{{ t('admin.tabPending') }}</span>
        <span v-if="pendingReviewCount > 0" class="tab-count-badge">{{ pendingReviewCount }}</span>
      </RouterLink>
      <RouterLink to="/admin" exact-active-class="active">{{ t('admin.tabSkills') }}</RouterLink>
      <RouterLink to="/admin/accounts" active-class="active">{{ t('admin.tabAccounts') }}</RouterLink>
      <RouterLink to="/admin/usage" active-class="active">{{ t('admin.tabUsage') }}</RouterLink>
      <RouterLink to="/admin/storage" active-class="active">{{ t('admin.tabStorage') }}</RouterLink>
    </div>
    <RouterView />
  </section>
</template>
