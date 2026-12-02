/**
 * backend / features / engine / narrative-person.ts
 *
 * 叙述人称（第一 / 第三人称）的读取与渲染。运营配置 narrative_person_config 提供各项规则与末尾提醒，
 * 主体模板用 {{PERSON_RULES}}、{{PERSON_REMINDER}} 标出位置，用户偏好 pref_narrative_person 选项。
 * 没选 = 两个占位都清空，与上线前的提示词完全一致。
 */

import {
  NARRATIVE_PERSON_CONFIG_KEY,
  NarrativePersonConfigSchema,
  resolveNarrativePerson,
  type NarrativePersonConfig,
} from '@miniapp/shared';
import { observation } from '../../platform/observability/runtime.js';
import type { RuntimeConfigEntry } from '../../platform/runtime-config.js';

export const PERSON_RULES_PLACEHOLDER = '{{PERSON_RULES}}';
export const PERSON_REMINDER_PLACEHOLDER = '{{PERSON_REMINDER}}';

export function readNarrativePersons(entries: Map<string, RuntimeConfigEntry>): {
  config: NarrativePersonConfig | null;
  degraded: boolean;
} {
  const entry = entries.get(NARRATIVE_PERSON_CONFIG_KEY);
  if (!entry) return { config: null, degraded: false };

  const parsed = NarrativePersonConfigSchema.safeParse(entry.value);
  if (parsed.success) return { config: parsed.data, degraded: false };

  // Validation issues can contain operator rule text; log only the config identity/version.
  observation.emit(
    'engine.narrative_person_degraded',
    'engine.config',
    {
      outcome: 'degraded',
      outcome_known: false,
      resource: NARRATIVE_PERSON_CONFIG_KEY,
      config_version: entry.version,
    },
    'warn'
  );
  return { config: null, degraded: true };
}

/**
 * 有启用的人称、模板里却没有 {{PERSON_RULES}} 时，渲染会把规则追加到末尾兜底；
 * 位置不对效果会打折，所以按版本显式告警。
 */
export function warnIfPersonSlotMissing(
  template: string,
  config: NarrativePersonConfig | null,
  templateVersion: number | undefined
): boolean {
  if (!config || !config.options.some((option) => option.enabled)) return false;
  if (template.includes(PERSON_RULES_PLACEHOLDER)) return false;
  observation.emit(
    'engine.person_slot_missing',
    'engine.config',
    {
      outcome: 'degraded',
      outcome_known: false,
      resource: NARRATIVE_PERSON_CONFIG_KEY,
      config_version: templateVersion,
    },
    'warn'
  );
  return true;
}

export interface NarrativePersonSelection {
  personId: string | null;
  rules: string;
  reminder: string;
}

/** 生成时按当前偏好取项；重新生成同样使用当前选择。 */
export function selectNarrativePerson(
  config: NarrativePersonConfig | null,
  preferredId: string | null | undefined
): NarrativePersonSelection {
  const option = resolveNarrativePerson(preferredId, config);
  if (!option) return { personId: null, rules: '', reminder: '' };
  return { personId: option.id, rules: option.rules, reminder: option.reminder };
}

/**
 * 填两个槽位。模板缺 {{PERSON_RULES}} 时规则追加到末尾，保证用户的选择一定生效；
 * 缺 {{PERSON_REMINDER}} 时不放提醒（规则本身已完整）。
 */
export function applyNarrativePerson(
  template: string,
  selection: NarrativePersonSelection
): string {
  const hasRulesSlot = template.includes(PERSON_RULES_PLACEHOLDER);
  const rendered = template
    .replace(/\{\{PERSON_RULES\}\}/g, () => selection.rules)
    .replace(/\{\{PERSON_REMINDER\}\}/g, () => selection.reminder);
  return hasRulesSlot || selection.rules === '' ? rendered : `${rendered}\n\n${selection.rules}`;
}
