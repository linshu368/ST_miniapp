import type { AdvancedTextRule } from '../api/advanced-cards';
import type { AdvancedRegexRunner, AdvancedRuleStep } from './regex-runner';
import { advancedRuleStep } from './rule-pattern';

/**
 * 文本规则（实测）：
 *   persist 改写存储：最先在原文上执行，之后的显示、发给模型和世界书扫描都用改写后的。
 *   prompt 只改发给模型的，历史消息也改；display 只改显示；display_and_prompt 两者。
 * 系统段（含世界书）只受作用对象选了「两者」的规则影响；前后置词不受任何规则影响。
 * 我们存的始终是原文，改写存储在读的时候做，结果相同，规则改了也不会留下改坏的内容。
 */
export type AdvancedRuleSubject = 'user' | 'ai' | 'system';
export type AdvancedRuleSurface = 'persist' | 'prompt' | 'display';

const LAYERS: Record<AdvancedRuleSurface, ReadonlySet<string>> = {
  persist: new Set(['persist']),
  prompt: new Set(['prompt', 'display_and_prompt']),
  display: new Set(['display', 'display_and_prompt']),
};

/** 映射规则把文字变成事件；对话页只用得上「不显示命中的原文」这一项。 */
function hideStep(rule: AdvancedTextRule): AdvancedRuleStep | null {
  const map = rule.map as { hide_match?: unknown; scope?: unknown } | null | undefined;
  if (typeof map !== 'object' || map?.hide_match !== true) return null;
  return { ...advancedRuleStep(rule), replacement: '', perLine: map.scope !== 'turn' };
}

/** 按执行顺序列出要做的替换。显示时：先隐藏映射命中的原文，再普通写法，最后 js 写法。 */
export function advancedRuleSteps(
  rules: AdvancedTextRule[],
  subject: AdvancedRuleSubject,
  surface: AdvancedRuleSurface
): AdvancedRuleStep[] {
  const active = rules.filter(
    ({ enabled, pattern, target }) =>
      enabled &&
      pattern &&
      (subject === 'system'
        ? target.includes('user') && target.includes('ai')
        : target.includes(subject))
  );
  const hidden =
    surface === 'display' && subject !== 'system'
      ? active.filter(({ kind }) => kind === 'map').map(hideStep)
      : [];
  const replaces = active.filter(({ kind, layer }) => kind !== 'map' && LAYERS[surface].has(layer));
  return [
    ...hidden.filter((step) => step !== null),
    ...replaces.filter(({ dialect }) => dialect !== 'js').map(advancedRuleStep),
    ...replaces.filter(({ dialect }) => dialect === 'js').map(advancedRuleStep),
  ];
}

export const runAdvancedRules = (
  text: string,
  steps: AdvancedRuleStep[],
  regex: AdvancedRegexRunner
): string => steps.reduce((result, step) => regex.replace(step, result), text);
