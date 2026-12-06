<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router';
import { Globe } from 'lucide-vue-next';
import { adminProfile, load, openLoginModal, refreshAuth } from './store';
import { api } from './api';
import { displayLevelName, locale, t, toggleLocale } from './lib/i18n';
import LoginDialog from './components/LoginDialog.vue';
import Toaster from './components/ui/Toaster.vue';
import DemoRibbon from './components/ui/DemoRibbon.vue';

void load();
void refreshAuth().catch(() => undefined);
const isDemoMode = import.meta.env.VITE_DEMO_MODE === 'true';
const router = useRouter();
const route = useRoute();
const userMenu = ref<HTMLDetailsElement | null>(null);
const avatarInitial = computed(() => Array.from(adminProfile.value?.name.trim() ?? '')[0] ?? 'U');
async function logout(): Promise<void> { await api.logout(); await refreshAuth(); await router.push('/'); }
function closeUserMenu(): void { if (userMenu.value) userMenu.value.open = false; }
function handleOutsidePointer(event: PointerEvent): void {
  const menu = userMenu.value;
  if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) closeUserMenu();
}
watch(() => route.fullPath, closeUserMenu);
onMounted(() => document.addEventListener('pointerdown', handleOutsidePointer));
onBeforeUnmount(() => document.removeEventListener('pointerdown', handleOutsidePointer));
</script>

<template>
  <header>
    <RouterLink to="/" class="brand" :aria-label="t('nav.backHome')"><strong>SKILLHUB</strong></RouterLink>
    <small>{{ t('app.tagline') }}</small>
    <nav>
      <RouterLink class="navbtn" active-class="active" to="/">{{ t('nav.catalog') }}</RouterLink>
      <RouterLink v-if="adminProfile?.role === 'admin'" class="navbtn" active-class="active" to="/admin">{{ t('nav.admin') }}</RouterLink>
      <RouterLink v-else-if="adminProfile?.role === 'member' && adminProfile.canSubmit" class="navbtn" :class="{ active: route.path === '/my-skills' || route.path === '/submit' }" to="/my-skills">{{ t('nav.mySkills') }}</RouterLink>
      <button
        type="button"
        class="navbtn lang-switch-btn"
        :aria-label="t('nav.switchLang')"
        :title="t('nav.switchLang')"
        @click="toggleLocale"
      >
        <Globe :size="14" aria-hidden="true" />
        <span>{{ locale === 'zh-CN' ? 'EN' : '中文' }}</span>
      </button>
      <button v-if="!adminProfile" class="navbtn" type="button" @click="openLoginModal()">{{ t('nav.login') }}</button>
      <details v-if="adminProfile" ref="userMenu" class="user-menu" @keydown.esc="closeUserMenu">
        <summary class="user-avatar" :aria-label="t('nav.accountMenu', { name: adminProfile.name })" :title="t('nav.accountMenu', { name: adminProfile.name })">{{ avatarInitial }}</summary>
        <div class="user-menu-popover">
          <div class="user-menu-profile">
            <strong>{{ adminProfile.name }}</strong>
            <span>{{ adminProfile.role === 'admin' ? t('nav.roleAdmin') : `L${adminProfile.accessLevel} ${displayLevelName(adminProfile.accessLevel, adminProfile.accessLevelName)}` }}</span>
          </div>
          <RouterLink to="/my-skills" class="user-menu-item" @click="closeUserMenu">{{ t('nav.mySkills') }}</RouterLink>
          <RouterLink to="/settings" class="user-menu-item" @click="closeUserMenu">{{ t('nav.settings') }}</RouterLink>
          <button class="user-menu-item logout-item" @click="closeUserMenu(); logout()">{{ t('nav.logout') }}</button>
        </div>
      </details>
    </nav>
  </header>
  <DemoRibbon v-if="isDemoMode" />
  <main><RouterView /></main>
  <LoginDialog />
  <Toaster />
</template>
