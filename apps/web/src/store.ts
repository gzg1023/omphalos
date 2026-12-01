import { ref } from 'vue';
import type { SkillSource, SkillView } from '@omphalos/contracts';
import { api, type AdminProfile } from './api';

export const skills = ref<SkillView[]>([]);
export const loading = ref(false);
export const loadError = ref('');
export const query = ref('');
export const catalogSource = ref<SkillSource>('enterprise');
export const catalogSourcePinned = ref(false);
export const catalogCollection = ref('全部');
export const catalogTags = ref<string[]>([]);
export const catalogSortBy = ref<'recommended' | 'updated' | 'downloads'>('recommended');
export const catalogViewMode = ref<'grid' | 'list'>('grid');
export const catalogPage = ref(1);
export const catalogScrollY = ref(0);
export const adminProfile = ref<AdminProfile | null>(null);
export const setupRequired = ref(false);
export const loginModalOpen = ref(false);
export const loginRedirectTo = ref('');
export const pendingReviewCount = ref(0);

export function openLoginModal(nextPath = ''): void {
  loginRedirectTo.value = nextPath;
  loginModalOpen.value = true;
}

export async function refreshPendingReviewCount(): Promise<void> {
  if (adminProfile.value?.role !== 'admin') { pendingReviewCount.value = 0; return; }
  try { pendingReviewCount.value = (await api.listPendingReviews()).length; }
  catch { /* ignore badge load error */ }
}

export async function refreshAuth(): Promise<void> {
  const prevId = adminProfile.value?.id ?? null;
  const status = await api.authStatus();
  setupRequired.value = status.setupRequired;
  adminProfile.value = status.profile;
  if (status.profile?.role === 'admin') void refreshPendingReviewCount();
  else pendingReviewCount.value = 0;
  if ((status.profile?.id ?? null) !== prevId) void load();
}

export async function load(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    skills.value = await api.listSkills(query.value);
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : String(error);
  } finally {
    loading.value = false;
  }
}

export async function loadAdmin(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    skills.value = await api.listAdminSkills(query.value);
    void refreshPendingReviewCount();
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : String(error);
  } finally {
    loading.value = false;
  }
}
