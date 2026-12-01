<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from './api';
import Button from './components/ui/Button.vue';
import Checkbox from './components/ui/Checkbox.vue';
import { showToast } from './store/toast';

const required = ref(true);
const loading = ref(true);
const busy = ref(false);
const error = ref('');

onMounted(async () => {
  try { required.value = (await api.versionApprovalSettings()).minorVersionApprovalRequired; }
  catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
  finally { loading.value = false; }
});

async function save(): Promise<void> {
  busy.value = true; error.value = '';
  try {
    required.value = (await api.updateVersionApprovalSettings(required.value)).minorVersionApprovalRequired;
    showToast(required.value ? '已开启：次版本更新需要审核。' : '已关闭：次版本更新将免审核上线。');
  } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
  finally { busy.value = false; }
}
</script>

<template>
  <section class="version-policy-page">
    <div class="create-heading"><div><p class="eyebrow">VERSION POLICY</p><h1>版本审批</h1></div><p>成员提交的新版本始终需要管理员审批。</p></div>
    <div v-if="loading" class="empty">正在读取设置…</div>
    <form v-else class="version-policy-form" @submit.prevent="save">
      <Checkbox v-model="required" class="policy-option" aria-label="管理员创建的新版本也需要审批">
        <span class="policy-option-copy"><strong>管理员创建的新版本也需要审批</strong><small>关闭后，管理员新建或修改的版本会直接通过；成员提交的版本仍进入待审批。</small></span>
      </Checkbox>
      <p v-if="error" class="notice error" role="alert">{{ error }}</p>
      <div class="create-footer"><Button type="submit" :disabled="busy">{{ busy ? '正在保存…' : '保存设置' }}</Button></div>
    </form>
  </section>
</template>
