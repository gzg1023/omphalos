<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Check, Copy, Eye, EyeOff, KeyRound, LoaderCircle, RefreshCw, Save } from 'lucide-vue-next';
import type { PersonalTokenView } from '@omphalos/contracts';
import { api } from './api';
import { adminProfile, refreshAuth } from './store';
import Button from './components/ui/Button.vue';
import Card from './components/ui/Card.vue';
import Dialog from './components/ui/Dialog.vue';
import Input from './components/ui/Input.vue';
import Label from './components/ui/Label.vue';
import { showToast } from './store/toast';
import { formatDateTime } from './lib/date';
import { displayLevelName, t } from './lib/i18n';
import { buildConnectSnippet, buildMcpPrompt, connectModeHint, maskToken, type AgentConnectMode } from './lib/mcp-connect';

const currentPassword = ref('');
const newPassword = ref('');
const name = ref('');
const profileError = ref('');
const profileBusy = ref(false);

const tokenInfo = ref<PersonalTokenView | null>(null);
const tokenLoading = ref(true);
const tokenError = ref('');
const tokenVisible = ref(false);
const tokenCopied = ref(false);
const snippetCopied = ref(false);
const rotateOpen = ref(false);
const rotateBusy = ref(false);
const connectMode = ref<Exclude<AgentConnectMode, 'prompt'>>('claude');

const mcpBusy = ref(false);
const mcpStatus = ref<{ ok: boolean; text: string } | null>(null);
const mcpEndpoint = computed(() => `${window.location.origin}/mcp`);

const roleLabel = computed(() => {
  if (!adminProfile.value) return '';
  return adminProfile.value.role === 'admin'
    ? t('nav.roleAdmin')
    : `L${adminProfile.value.accessLevel} ${displayLevelName(adminProfile.value.accessLevel, adminProfile.value.accessLevelName)}`;
});

const displayedToken = computed(() => {
  if (!tokenInfo.value) return '';
  return tokenVisible.value ? tokenInfo.value.token : maskToken(tokenInfo.value.token);
});

const activeSnippet = computed(() => {
  if (!tokenInfo.value) return '';
  return buildMcpPrompt(mcpEndpoint.value, tokenInfo.value.token);
});

const displayedSnippet = computed(() => {
  if (!tokenInfo.value) return '';
  const shownToken = tokenVisible.value ? tokenInfo.value.token : maskToken(tokenInfo.value.token);
  return buildMcpPrompt(mcpEndpoint.value, shownToken);
});

const manualSnippet = computed(() => {
  if (!tokenInfo.value) return '';
  const shownToken = tokenVisible.value ? tokenInfo.value.token : maskToken(tokenInfo.value.token);
  return buildConnectSnippet(connectMode.value, mcpEndpoint.value, shownToken);
});

const modeHint = computed(() => connectModeHint(connectMode.value));

async function loadToken(): Promise<void> {
  tokenLoading.value = true;
  tokenError.value = '';
  try {
    tokenInfo.value = await api.myToken();
  } catch (cause) {
    tokenError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    tokenLoading.value = false;
  }
}

onMounted(() => {
  name.value = adminProfile.value?.name ?? '';
  void loadToken();
});

async function saveProfile(): Promise<void> {
  profileBusy.value = true;
  profileError.value = '';
  try {
    await api.updateProfile(currentPassword.value, name.value, newPassword.value || undefined);
    currentPassword.value = '';
    newPassword.value = '';
    await refreshAuth();
    showToast(t('settings.profileSaved'));
  } catch (cause) {
    profileError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    profileBusy.value = false;
  }
}

async function copyToken(): Promise<void> {
  if (!tokenInfo.value) return;
  try {
    await navigator.clipboard.writeText(tokenInfo.value.token);
    tokenCopied.value = true;
    setTimeout(() => { tokenCopied.value = false; }, 2000);
  } catch {
    showToast(t('common.clipboardDenied'));
  }
}

async function copySnippet(): Promise<void> {
  if (!activeSnippet.value) return;
  try {
    await navigator.clipboard.writeText(activeSnippet.value);
    snippetCopied.value = true;
    setTimeout(() => { snippetCopied.value = false; }, 2000);
  } catch {
    showToast(t('common.clipboardDenied'));
  }
}

async function confirmRotateToken(): Promise<void> {
  rotateBusy.value = true;
  tokenError.value = '';
  try {
    tokenInfo.value = await api.rotateMyToken();
    tokenVisible.value = true;
    rotateOpen.value = false;
    mcpStatus.value = null;
    showToast(t('settings.rotatedToast'));
  } catch (cause) {
    tokenError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    rotateBusy.value = false;
  }
}

async function testMcp(): Promise<void> {
  if (!tokenInfo.value) return;
  mcpBusy.value = true;
  mcpStatus.value = null;
  if (import.meta.env.VITE_DEMO_MODE === 'true') {
    mcpStatus.value = { ok: true, text: t('settings.testOk', { server: 'skillhub-demo 0.2.0' }) };
    mcpBusy.value = false;
    return;
  }
  try {
    const response = await fetch(mcpEndpoint.value, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${tokenInfo.value.token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'skillhub-connection-check',
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'skillhub-settings-check', version: '1.0.0' },
        },
      }),
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}${body ? `: ${body.slice(0, 180)}` : ''}`);
    const payloadText = body.split('\n').find((line) => line.startsWith('data: '))?.slice(6) ?? body;
    const payload = JSON.parse(payloadText) as { error?: { message?: string }; result?: { serverInfo?: { name?: string; version?: string } } };
    if (payload.error) throw new Error(payload.error.message ?? 'MCP initialize failed.');
    const server = payload.result?.serverInfo;
    mcpStatus.value = {
      ok: true,
      text: server?.name
        ? t('settings.testOk', { server: `${server.name}${server.version ? ` ${server.version}` : ''}` })
        : t('settings.testOkFallback'),
    };
    void loadToken();
  } catch (cause) {
    mcpStatus.value = { ok: false, text: cause instanceof Error ? cause.message : String(cause) };
  } finally {
    mcpBusy.value = false;
  }
}
</script>

<template>
  <section class="settings-page">
    <div class="settings-header">
      <h1>{{ t('settings.title') }}</h1>
    </div>

    <div class="settings-grid">
      <Card class="settings-card">
        <div class="settings-card-head">
          <div class="settings-card-title">
            <KeyRound :size="18" aria-hidden="true" />
            <h2>{{ t('settings.tokenCardTitle') }}</h2>
          </div>
          <span class="settings-role-chip">{{ roleLabel }}</span>
        </div>

        <div v-if="tokenError" class="notice error" role="alert">{{ tokenError }}</div>
        <div v-else-if="tokenLoading && !tokenInfo" class="settings-empty">{{ t('mcp.loadingToken') }}</div>
        <template v-else-if="tokenInfo">
          <div class="token-value-row">
            <code class="token-code">{{ displayedToken }}</code>
            <div class="token-row-actions">
              <Button variant="ghost" size="sm" :aria-label="tokenVisible ? t('mcp.hide') : t('mcp.reveal')" @click="tokenVisible = !tokenVisible">
                <EyeOff v-if="tokenVisible" :size="15" />
                <Eye v-else :size="15" />
              </Button>
              <Button size="sm" @click="copyToken">
                <Check v-if="tokenCopied" :size="14" aria-hidden="true" />
                <Copy v-else :size="14" aria-hidden="true" />
                {{ tokenCopied ? t('common.copied') : t('settings.copyToken') }}
              </Button>
            </div>
          </div>

          <div class="token-meta-row">
            <span>{{ t('settings.lastUsed', { value: tokenInfo.lastUsedAt ? formatDateTime(tokenInfo.lastUsedAt) : t('settings.neverUsed') }) }}</span>
            <button type="button" class="token-rotate-link" @click="rotateOpen = true">
              <RefreshCw :size="13" aria-hidden="true" /> {{ t('settings.regenerate') }}
            </button>
          </div>

          <div class="mcp-connect-section">
            <p class="mcp-mode-hint">{{ t('mcp.hintPrompt') }}</p>
            <pre class="mcp-prompt-box">{{ displayedSnippet }}</pre>
            <div class="mcp-connect-actions">
              <Button @click="copySnippet">
                <Check v-if="snippetCopied" :size="14" aria-hidden="true" />
                <Copy v-else :size="14" aria-hidden="true" />
                {{ snippetCopied ? t('common.copied') : t('settings.copyConfig') }}
              </Button>
              <Button variant="outline" :disabled="mcpBusy" @click="testMcp">
                <LoaderCircle v-if="mcpBusy" :size="14" class="animate-spin" aria-hidden="true" />
                {{ mcpBusy ? t('settings.testing') : t('settings.testConnect') }}
              </Button>
            </div>
            <p v-if="mcpStatus" class="mcp-test-result" :class="mcpStatus.ok ? 'ok' : 'fail'" role="status">{{ mcpStatus.text }}</p>
            <details class="mcp-manual-details">
              <summary>{{ t('mcp.manualSetup') }}</summary>
              <div class="mcp-manual-body">
                <div class="mcp-mode-tabs" role="tablist" aria-label="Manual config">
                  <button type="button" role="tab" :class="{ active: connectMode === 'claude' }" :aria-selected="connectMode === 'claude'" @click="connectMode = 'claude'">{{ t('mcp.tabClaude') }}</button>
                  <button type="button" role="tab" :class="{ active: connectMode === 'codex' }" :aria-selected="connectMode === 'codex'" @click="connectMode = 'codex'">{{ t('mcp.tabCodex') }}</button>
                  <button type="button" role="tab" :class="{ active: connectMode === 'workbuddy' }" :aria-selected="connectMode === 'workbuddy'" @click="connectMode = 'workbuddy'">{{ t('mcp.tabWorkBuddy') }}</button>
                </div>
                <p class="mcp-mode-hint">{{ modeHint }}</p>
                <pre class="mcp-prompt-box">{{ manualSnippet }}</pre>
              </div>
            </details>
          </div>
        </template>
      </Card>

      <Card class="settings-card">
        <div class="settings-card-head">
          <h2>{{ t('settings.profileTitle') }}</h2>
          <code class="settings-username">{{ adminProfile?.username }}</code>
        </div>
        <div v-if="profileError" class="notice error" role="alert">{{ profileError }}</div>
        <form class="space-y-4" @submit.prevent="saveProfile">
          <div class="space-y-2"><Label for="profile-name">{{ t('settings.displayName') }}</Label><Input id="profile-name" v-model="name" maxlength="80" autocomplete="name" required /></div>
          <div class="space-y-2"><Label for="current-password">{{ t('settings.currentPassword') }}</Label><Input id="current-password" v-model="currentPassword" type="password" autocomplete="current-password" required /></div>
          <div class="space-y-2"><Label for="new-password">{{ t('settings.newPassword') }}</Label><Input id="new-password" v-model="newPassword" type="password" minlength="12" maxlength="256" autocomplete="new-password" :placeholder="t('settings.newPasswordPlaceholder')" /></div>
          <Button type="submit" :disabled="profileBusy"><Save class="size-4" />{{ profileBusy ? t('common.saving') : t('settings.saveProfile') }}</Button>
        </form>
      </Card>
    </div>

    <Dialog v-model:open="rotateOpen" :title="t('settings.rotateTitle')" :description="t('settings.rotateDesc')" size="sm">
      <template #footer>
        <Button variant="outline" :disabled="rotateBusy" @click="rotateOpen = false">{{ t('common.cancel') }}</Button>
        <Button variant="destructive" :disabled="rotateBusy" @click="confirmRotateToken">
          {{ rotateBusy ? t('settings.rotating') : t('settings.confirmRotate') }}
        </Button>
      </template>
    </Dialog>
  </section>
</template>
