import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router';
import CatalogView from './CatalogView.vue';
import AdminView from './AdminView.vue';
import PendingReviewsView from './PendingReviewsView.vue';
import SkillDetailView from './SkillDetailView.vue';
import AccessView from './AccessView.vue';
import AccountsView from './AccountsView.vue';
import ManagementView from './ManagementView.vue';
import StorageView from './StorageView.vue';
import UsageView from './UsageView.vue';
import MySkillsView from './MySkillsView.vue';
import SubmitSkillView from './SubmitSkillView.vue';
import VersionEditorView from './VersionEditorView.vue';
import { adminProfile, catalogScrollY, openLoginModal, refreshAuth } from './store';

export const router = createRouter({
  history: import.meta.env.VITE_DEMO_MODE === 'true' ? createWebHashHistory() : createWebHistory(),
  scrollBehavior(to, _from, savedPosition) {
    if (to.name === 'home') {
      if (savedPosition) return savedPosition;
      return catalogScrollY.value > 0 ? { top: catalogScrollY.value } : { top: 0 };
    }
    return { top: 0 };
  },
  routes: [
    { path: '/', name: 'home', component: CatalogView },
    { path: '/admin', component: ManagementView, children: [
      { path: '', name: 'admin', component: AdminView },
      { path: 'reviews', name: 'admin-reviews', component: PendingReviewsView },
      { path: 'accounts', name: 'admin-accounts', component: AccountsView },
      { path: 'usage', name: 'admin-usage', component: UsageView },
      { path: 'storage', name: 'admin-storage', component: StorageView },
      { path: 'version-policy', redirect: '/admin/reviews' },
    ] },
    { path: '/my-skills', name: 'my-skills', component: MySkillsView },
    { path: '/settings', name: 'settings', component: AccessView },
    { path: '/admin/access', redirect: '/settings' },
    { path: '/submit', name: 'submit-skill', component: SubmitSkillView },
    { path: '/skills/:key', name: 'skill-detail', component: SkillDetailView, props: (route) => ({ skillKey: String(route.params.key) }) },
    { path: '/skills/:key/versions/new', name: 'skill-version-new', component: VersionEditorView, props: (route) => ({ skillKey: String(route.params.key), baseVersion: String(route.query.base ?? '') }) },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});

router.beforeEach(async (to, from) => {
  const needsAuth = to.path.startsWith('/admin') || to.path === '/my-skills' || to.path === '/settings' || to.path === '/submit' || to.name === 'skill-version-new';
  if (!needsAuth) return true;
  try { await refreshAuth(); } catch {
    openLoginModal(to.fullPath);
    return from.matched.length ? false : { path: '/' };
  }
  if (!adminProfile.value) {
    openLoginModal(to.fullPath);
    return from.matched.length ? false : { path: '/' };
  }
  if (to.path.startsWith('/admin')) return adminProfile.value.role === 'admin' ? true : { path: '/' };
  return true;
});
