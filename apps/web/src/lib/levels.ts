import type { AccessLevel, AccessLevelRule, SkillMinLevel } from '@omphalos/contracts';
import { displayLevelName, t } from './i18n';

export const DEFAULT_LEVEL_RULES: AccessLevelRule[] = [
  { level: 1, name: '基础', canSubmit: false },
  { level: 2, name: '进阶', canSubmit: true },
  { level: 3, name: '核心', canSubmit: true },
];

export function levelBadgeText(level: AccessLevel, name?: string): string {
  return `L${level} ${displayLevelName(level, name)}`.trim();
}

export function memberLevelOptions(rules: AccessLevelRule[]): Array<{ value: string; label: string }> {
  const list = rules.length ? rules : DEFAULT_LEVEL_RULES;
  return list.map((rule) => {
    const labelName = displayLevelName(rule.level, rule.name);
    const perm = rule.canSubmit ? t('level.canSubmit') : t('level.readOnly');
    return {
      value: String(rule.level),
      label: `L${rule.level} ${labelName} (${perm})`,
    };
  });
}

export function skillMinLevelOptions(rules: AccessLevelRule[]): Array<{ value: string; label: string }> {
  const list = rules.length ? rules : DEFAULT_LEVEL_RULES;
  return [
    { value: '0', label: t('level.publicOption') },
    ...list.map((rule) => {
      const labelName = displayLevelName(rule.level, rule.name);
      return {
        value: String(rule.level),
        label: rule.level === 3
          ? t('level.tierExclusive', { name: labelName })
          : t('level.tierAndAbove', { level: rule.level, name: labelName }),
      };
    }),
  ];
}

export function minLevelShortBadge(minLevel: SkillMinLevel): string {
  if (minLevel === 1) return 'L1+';
  if (minLevel === 2) return 'L2+';
  if (minLevel === 3) return 'L3';
  return '';
}
