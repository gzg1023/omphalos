import { ref, watch } from 'vue';
import type { AccessLevel } from '@omphalos/contracts';
import { zh, type MessageKey } from './locales/zh';
import { en } from './locales/en';

export type Locale = 'zh-CN' | 'en';

const STORAGE_KEY = 'omphalos_locale';

function readInitialLocale(): Locale {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'zh-CN') return saved;
  } catch { /* ignore storage restrictions */ }
  return 'zh-CN';
}

export const locale = ref<Locale>(readInitialLocale());

const messages: Record<Locale, Record<MessageKey, string>> = {
  'zh-CN': zh,
  en,
};

function syncDocumentLang(next: Locale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = next;
  document.title = messages[next]['app.title'];
}

syncDocumentLang(locale.value);

watch(locale, (next) => {
  try { window.localStorage.setItem(STORAGE_KEY, next); } catch { /* ignore */ }
  syncDocumentLang(next);
});

export function setLocale(next: Locale): void {
  locale.value = next;
}

export function toggleLocale(): void {
  locale.value = locale.value === 'zh-CN' ? 'en' : 'zh-CN';
}

export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const template = messages[locale.value][key] ?? zh[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => (
    params[name] !== undefined ? String(params[name]) : `{${name}}`
  ));
}

export function displayCollection(name?: string | null): string {
  const clean = name?.trim() || '通用';
  if (clean === '通用') return t('common.generalCollection');
  return clean;
}

export function displayLevelName(level: AccessLevel, name?: string | null): string {
  const clean = name?.trim() || '';
  if (locale.value === 'en') {
    if (!clean || clean === '基础') return level === 1 ? t('level.basic') : clean;
    if (clean === '进阶') return level === 2 ? t('level.advanced') : clean;
    if (clean === '核心') return level === 3 ? t('level.core') : clean;
  }
  if (clean) return clean;
  return level === 1 ? t('level.basic') : level === 2 ? t('level.advanced') : t('level.core');
}

export function displayActorName(name?: string | null): string {
  const clean = name?.trim() || '';
  if (!clean || clean === '管理员') return t('common.admin');
  return clean;
}
