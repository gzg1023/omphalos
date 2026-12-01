<script setup lang="ts">
import { ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api';
import { adminProfile, loginModalOpen, loginRedirectTo, refreshAuth, setupRequired } from '../store';
import { t } from '../lib/i18n';
import Button from './ui/Button.vue';
import Dialog from './ui/Dialog.vue';
import Input from './ui/Input.vue';
import Label from './ui/Label.vue';

const router = useRouter();
const username = ref('admin');
const name = ref('Admin');
const password = ref('');
const confirm = ref('');
const busy = ref(false);
const error = ref('');

watch(loginModalOpen, (open) => {
  password.value = '';
  confirm.value = '';
  error.value = '';
  if (open) {
    name.value = t('common.admin');
    void refreshAuth().catch((e) => {
      error.value = e instanceof Error ? e.message : String(e);
    });
  } else {
    loginRedirectTo.value = '';
  }
});

async function submit(): Promise<void> {
  busy.value = true;
  error.value = '';
  try {
    if (setupRequired.value) {
      if (password.value !== confirm.value) throw new Error(t('login.passwordMismatch'));
      await api.setupAdmin(name.value, password.value);
    } else {
      await api.login(username.value, password.value);
    }
    await refreshAuth();
    const requested = loginRedirectTo.value;
    loginModalOpen.value = false;
    if (requested) {
      const canAccess = adminProfile.value?.role === 'admin'
        || requested === '/submit'
        || requested === '/my-skills'
        || requested === '/settings'
        || /^\/skills\/[^/]+\/versions\/new(?:\?|$)/.test(requested);
      await router.push(canAccess ? requested : '/');
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Dialog
    v-model:open="loginModalOpen"
    :title="setupRequired ? t('login.setupTitle') : t('login.title')"
    :description="t('login.desc')"
    size="sm"
  >
    <form id="login-dialog-form" class="space-y-4" @submit.prevent="submit">
      <div v-if="setupRequired" class="space-y-2">
        <Label for="setup-name">{{ t('login.adminName') }}</Label>
        <Input id="setup-name" v-model="name" required maxlength="80" autocomplete="name" />
      </div>
      <div v-else class="space-y-2">
        <Label for="login-username">{{ t('login.username') }}</Label>
        <Input id="login-username" v-model="username" required autocomplete="username" />
      </div>
      <div class="space-y-2">
        <Label for="login-password">{{ t('login.password') }}</Label>
        <Input
          id="login-password"
          v-model="password"
          type="password"
          required
          minlength="12"
          :autocomplete="setupRequired ? 'new-password' : 'current-password'"
        />
      </div>
      <div v-if="setupRequired" class="space-y-2">
        <Label for="login-confirm">{{ t('login.confirmPassword') }}</Label>
        <Input id="login-confirm" v-model="confirm" type="password" required minlength="12" autocomplete="new-password" />
      </div>
      <p v-if="setupRequired" class="hint">{{ t('login.setupHint') }}</p>
      <div v-if="error" class="notice error" role="alert">{{ error }}</div>
    </form>
    <template #footer>
      <Button variant="outline" :disabled="busy" @click="loginModalOpen = false">{{ t('common.cancel') }}</Button>
      <Button type="submit" form="login-dialog-form" :disabled="busy">
        {{ busy ? t('login.submitting') : setupRequired ? t('login.setupSubmit') : t('login.submit') }}
      </Button>
    </template>
  </Dialog>
</template>
