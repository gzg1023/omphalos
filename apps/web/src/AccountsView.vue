<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { KeyRound, Layers, Plus, RefreshCw, SlidersHorizontal, Trash2, Users } from 'lucide-vue-next';
import type { AccessLevel, AccessLevelRule } from '@omphalos/contracts';
import { api, type AccountSummary } from './api';
import Button from './components/ui/Button.vue';
import Card from './components/ui/Card.vue';
import Checkbox from './components/ui/Checkbox.vue';
import Input from './components/ui/Input.vue';
import Label from './components/ui/Label.vue';
import Badge from './components/ui/Badge.vue';
import Dialog from './components/ui/Dialog.vue';
import PaginationBar from './components/ui/PaginationBar.vue';
import Select from './components/ui/Select.vue';
import { showToast } from './store/toast';
import { formatDateTime } from './lib/date';
import { DEFAULT_LEVEL_RULES, levelBadgeText, memberLevelOptions } from './lib/levels';
import { locale, t } from './lib/i18n';

const accounts = ref<AccountSummary[]>([]);
const levelRules = ref<AccessLevelRule[]>(DEFAULT_LEVEL_RULES.map((item) => ({ ...item })));
const ruleDrafts = ref<AccessLevelRule[]>([]);

const username = ref('');
const name = ref('');
const password = ref('');
const createLevel = ref('1');
const busy = ref(false);
const actionBusy = ref(false);
const error = ref('');

const createOpen = ref(false);
const levelOpen = ref(false);
const rulesOpen = ref(false);
const resetOpen = ref(false);
const resetTokenOpen = ref(false);
const removeOpen = ref(false);
const selectedAccount = ref<AccountSummary | null>(null);
const editLevel = ref('1');
const resetPassword = ref('');

const levelOptions = computed(() => memberLevelOptions(levelRules.value));

const PAGE_SIZE = 15;
const page = ref(1);
const paginatedAccounts = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE;
  return accounts.value.slice(start, start + PAGE_SIZE);
});

async function reload(): Promise<void> {
  const [list, rules] = await Promise.all([api.listAccounts(), api.listLevelRules()]);
  accounts.value = list;
  levelRules.value = rules;
}
onMounted(async () => {
  try { await reload(); } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
});

function toAccessLevel(value: string): AccessLevel {
  return value === '3' ? 3 : value === '2' ? 2 : 1;
}

function openCreate(): void {
  username.value = '';
  name.value = '';
  password.value = '';
  createLevel.value = '1';
  error.value = '';
  createOpen.value = true;
}
async function createAccount(): Promise<void> {
  busy.value = true;
  error.value = '';
  try {
    const created = await api.createAccount({
      username: username.value.trim(),
      name: name.value.trim(),
      password: password.value,
      accessLevel: toAccessLevel(createLevel.value),
    });
    accounts.value = [created, ...accounts.value];
    createOpen.value = false;
    showToast(locale.value === 'en' ? `Account ${created.username} created.` : `已创建账号 ${created.username}。`);
  } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
  finally { busy.value = false; }
}

function openLevelDialog(account: AccountSummary): void {
  selectedAccount.value = account;
  editLevel.value = String(account.accessLevel);
  error.value = '';
  levelOpen.value = true;
}
async function saveMemberLevel(): Promise<void> {
  if (!selectedAccount.value) return;
  actionBusy.value = true;
  error.value = '';
  try {
    const updated = await api.updateAccountLevel(selectedAccount.value.id, toAccessLevel(editLevel.value));
    accounts.value = accounts.value.map((item) => item.id === updated.id ? updated : item);
    showToast(locale.value === 'en'
      ? `Updated ${updated.name} to ${levelBadgeText(updated.accessLevel, updated.accessLevelName)}.`
      : `已将 ${updated.name} 调整为 ${levelBadgeText(updated.accessLevel, updated.accessLevelName)}。`);
    levelOpen.value = false;
  } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
  finally { actionBusy.value = false; }
}

function openRulesDialog(): void {
  ruleDrafts.value = levelRules.value.map((rule) => ({ ...rule }));
  error.value = '';
  rulesOpen.value = true;
}
async function saveLevelRules(): Promise<void> {
  actionBusy.value = true;
  error.value = '';
  try {
    const updated = await api.updateLevelRules(ruleDrafts.value);
    levelRules.value = updated;
    accounts.value = await api.listAccounts();
    showToast(locale.value === 'en' ? 'Level rules updated and applied immediately.' : '等级规则已更新，对所有对应等级成员即时生效。');
    rulesOpen.value = false;
  } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
  finally { actionBusy.value = false; }
}

function openReset(account: AccountSummary): void {
  selectedAccount.value = account;
  resetPassword.value = '';
  error.value = '';
  resetOpen.value = true;
}
async function resetMemberPassword(): Promise<void> {
  if (!selectedAccount.value) return;
  actionBusy.value = true;
  error.value = '';
  try {
    await api.resetAccountPassword(selectedAccount.value.id, resetPassword.value);
    showToast(locale.value === 'en'
      ? `Password reset for ${selectedAccount.value.username}. They will need to sign in again.`
      : `已重置 ${selectedAccount.value.username} 的密码。该账号需要重新登录。`);
    resetOpen.value = false;
    resetPassword.value = '';
  } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
  finally { actionBusy.value = false; }
}

function openResetToken(account: AccountSummary): void {
  selectedAccount.value = account;
  error.value = '';
  resetTokenOpen.value = true;
}
async function confirmResetMemberToken(): Promise<void> {
  if (!selectedAccount.value) return;
  actionBusy.value = true;
  error.value = '';
  try {
    await api.resetAccountToken(selectedAccount.value.id);
    showToast(locale.value === 'en'
      ? `Personal Token reset for ${selectedAccount.value.username}. Previous token invalidated.`
      : `已重置 ${selectedAccount.value.username} 的个人 Token，旧 Token 已失效。`);
    resetTokenOpen.value = false;
  } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
  finally { actionBusy.value = false; }
}

function openRemove(account: AccountSummary): void {
  selectedAccount.value = account;
  error.value = '';
  removeOpen.value = true;
}
async function removeMember(): Promise<void> {
  if (!selectedAccount.value) return;
  actionBusy.value = true;
  error.value = '';
  try {
    await api.removeAccount(selectedAccount.value.id);
    accounts.value = accounts.value.filter((account) => account.id !== selectedAccount.value?.id);
    showToast(locale.value === 'en'
      ? `Account ${selectedAccount.value.username} removed.`
      : `账号 ${selectedAccount.value.username} 已移除。`);
    removeOpen.value = false;
    selectedAccount.value = null;
  } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
  finally { actionBusy.value = false; }
}
</script>

<template>
  <section class="space-y-6">
    <div class="flex flex-wrap items-end justify-between gap-4 border-b pb-5">
      <div><h1 class="text-2xl font-semibold tracking-tight">{{ t('accounts.title') }}</h1></div>
      <div class="flex items-center gap-3">
        <Badge variant="secondary"><Users class="size-3.5" /> {{ t('accounts.count', { count: accounts.length }) }}</Badge>
        <Button variant="outline" @click="openRulesDialog"><SlidersHorizontal class="size-4" />{{ t('accounts.levelRules') }}</Button>
        <Button @click="openCreate"><Plus class="size-4" />{{ t('accounts.create') }}</Button>
      </div>
    </div>

    <div v-if="error && !createOpen && !levelOpen && !rulesOpen && !resetOpen && !resetTokenOpen && !removeOpen" class="notice error" role="alert">{{ error }}</div>

    <Card class="overflow-hidden">
      <div v-if="accounts.length" class="overflow-x-auto">
        <table class="accounts-table">
          <thead>
            <tr>
              <th>{{ t('accounts.colName') }}</th>
              <th>{{ t('accounts.colUsername') }}</th>
              <th>{{ t('accounts.colLevel') }}</th>
              <th>{{ t('accounts.colCreatedAt') }}</th>
              <th class="account-actions-heading">{{ t('accounts.colActions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="account in paginatedAccounts" :key="account.id">
              <td class="font-medium text-foreground">{{ account.name }}</td>
              <td><code>{{ account.username }}</code></td>
              <td>
                <span class="level-pill" :class="`level-${account.accessLevel}`">
                  {{ levelBadgeText(account.accessLevel, account.accessLevelName) }}
                </span>
              </td>
              <td class="text-muted-foreground">{{ formatDateTime(account.createdAt, false) }}</td>
              <td>
                <div class="account-actions">
                  <Button variant="outline" size="sm" @click="openLevelDialog(account)"><Layers class="size-3.5" />{{ t('accounts.adjustLevel') }}</Button>
                  <Button variant="outline" size="sm" @click="openReset(account)"><KeyRound class="size-3.5" />{{ t('accounts.resetPassword') }}</Button>
                  <Button variant="outline" size="sm" @click="openResetToken(account)"><RefreshCw class="size-3.5" />{{ t('accounts.resetToken') }}</Button>
                  <Button variant="ghost" size="sm" class="remove-account-button" @click="openRemove(account)"><Trash2 class="size-3.5" />{{ t('common.remove') }}</Button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="flex min-h-52 flex-col items-center justify-center gap-2 px-6 text-center">
        <span class="grid size-10 place-items-center rounded-full bg-secondary text-muted-foreground"><Users class="size-5" /></span>
        <p class="font-medium">{{ t('accounts.emptyTitle') }}</p>
        <Button variant="outline" size="sm" class="mt-2" @click="openCreate"><Plus class="size-4" />{{ t('accounts.createFirst') }}</Button>
      </div>
    </Card>

    <PaginationBar v-if="accounts.length" v-model:page="page" :total="accounts.length" :page-size="PAGE_SIZE" :unit="t('pagination.unitAccount')" :aria-label="t('accounts.title')" />

    <Dialog v-model:open="createOpen" :title="t('accounts.createTitle')" size="md">
      <form id="create-account-form" class="space-y-4" @submit.prevent="createAccount">
        <div class="space-y-2"><Label for="account-name">{{ t('accounts.colName') }}</Label><Input id="account-name" v-model="name" :placeholder="t('accounts.namePlaceholder')" maxlength="80" required /></div>
        <div class="space-y-2"><Label for="account-username">{{ t('accounts.colUsername') }}</Label><Input id="account-username" v-model="username" :placeholder="t('accounts.usernamePlaceholder')" minlength="3" maxlength="40" autocomplete="off" required /></div>
        <div class="space-y-2"><Label for="account-password">{{ t('accounts.initialPassword') }}</Label><Input id="account-password" v-model="password" type="password" :placeholder="t('accounts.passwordPlaceholder')" minlength="12" maxlength="256" autocomplete="new-password" required /></div>
        <div class="space-y-2">
          <Label>{{ t('accounts.colLevel') }}</Label>
          <Select v-model="createLevel" :options="levelOptions" />
        </div>
        <div v-if="error && createOpen" class="notice error" role="alert">{{ error }}</div>
      </form>
      <template #footer>
        <Button variant="outline" @click="createOpen = false">{{ t('common.cancel') }}</Button>
        <Button type="submit" form="create-account-form" :disabled="busy"><Plus class="size-4" />{{ busy ? t('accounts.creating') : t('accounts.create') }}</Button>
      </template>
    </Dialog>

    <Dialog v-model:open="levelOpen" :title="selectedAccount ? t('accounts.levelDialogTitle', { name: selectedAccount.name }) : t('accounts.adjustLevel')" size="sm">
      <div class="space-y-4">
        <div class="space-y-2">
          <Label>{{ t('accounts.colLevel') }}</Label>
          <Select v-model="editLevel" :options="levelOptions" />
        </div>
        <div v-if="error && levelOpen" class="notice error" role="alert">{{ error }}</div>
      </div>
      <template #footer>
        <Button variant="outline" :disabled="actionBusy" @click="levelOpen = false">{{ t('common.cancel') }}</Button>
        <Button :disabled="actionBusy" @click="saveMemberLevel">{{ actionBusy ? t('common.saving') : t('common.save') }}</Button>
      </template>
    </Dialog>

    <Dialog v-model:open="rulesOpen" :title="t('accounts.levelRules')" size="md">
      <div class="level-rules-list">
        <div v-for="rule in ruleDrafts" :key="rule.level" class="level-rule-row">
          <span class="level-pill" :class="`level-${rule.level}`">L{{ rule.level }}</span>
          <Input v-model="rule.name" :aria-label="`L${rule.level}`" maxlength="20" />
          <Checkbox v-model="rule.canSubmit" :aria-label="`L${rule.level} ${t('accounts.allowSubmit')}`">{{ t('accounts.allowSubmit') }}</Checkbox>
        </div>
        <div v-if="error && rulesOpen" class="notice error" role="alert">{{ error }}</div>
      </div>
      <template #footer>
        <Button variant="outline" :disabled="actionBusy" @click="rulesOpen = false">{{ t('common.cancel') }}</Button>
        <Button :disabled="actionBusy" @click="saveLevelRules">{{ actionBusy ? t('common.saving') : t('accounts.saveRules') }}</Button>
      </template>
    </Dialog>

    <Dialog v-model:open="resetOpen" :title="t('accounts.resetPwdTitle')" :description="selectedAccount ? t('accounts.resetPwdDesc', { name: selectedAccount.name, username: selectedAccount.username }) : ''" size="sm">
      <form id="reset-password-form" class="space-y-4" @submit.prevent="resetMemberPassword">
        <div class="space-y-2"><Label for="reset-password">{{ t('accounts.newPassword') }}</Label><Input id="reset-password" v-model="resetPassword" type="password" :placeholder="t('accounts.passwordPlaceholder')" minlength="12" maxlength="256" autocomplete="new-password" required /></div>
        <div v-if="error && resetOpen" class="notice error" role="alert">{{ error }}</div>
      </form>
      <template #footer><Button variant="outline" @click="resetOpen = false">{{ t('common.cancel') }}</Button><Button type="submit" form="reset-password-form" :disabled="actionBusy"><KeyRound class="size-4" />{{ actionBusy ? t('accounts.resetting') : t('accounts.confirmReset') }}</Button></template>
    </Dialog>

    <Dialog v-model:open="resetTokenOpen" :title="t('accounts.resetTokenTitle')" :description="selectedAccount ? t('accounts.resetTokenDesc', { name: selectedAccount.name, username: selectedAccount.username }) : ''" size="sm">
      <div v-if="error && resetTokenOpen" class="notice error" role="alert">{{ error }}</div>
      <template #footer><Button variant="outline" :disabled="actionBusy" @click="resetTokenOpen = false">{{ t('common.cancel') }}</Button><Button variant="destructive" :disabled="actionBusy" @click="confirmResetMemberToken"><RefreshCw class="size-4" />{{ actionBusy ? t('accounts.resetting') : t('accounts.confirmReset') }}</Button></template>
    </Dialog>

    <Dialog v-model:open="removeOpen" :title="t('accounts.removeTitle')" :description="selectedAccount ? t('accounts.removeDesc', { name: selectedAccount.name, username: selectedAccount.username }) : ''" size="sm">
      <div v-if="error && removeOpen" class="notice error" role="alert">{{ error }}</div>
      <template #footer><Button variant="outline" @click="removeOpen = false">{{ t('common.cancel') }}</Button><Button variant="destructive" :disabled="actionBusy" @click="removeMember"><Trash2 class="size-4" />{{ actionBusy ? t('accounts.removing') : t('accounts.confirmRemove') }}</Button></template>
    </Dialog>
  </section>
</template>
