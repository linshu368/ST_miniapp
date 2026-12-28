import type { AdvancedTextRule } from '../api/advanced-cards';
import type { AdvancedRegexRunner } from './regex-runner';

/**
 * 文本规则（实测）：只显示的不影响模型；只发给模型的不影响界面，历史消息也改。
 * 系统段（含世界书）只受作用对象选了「两者」的规则影响；前后置词不受任何规则影响。
 */
export type AdvancedRuleSubject = 'user' | 'ai' | 'system';

const LAYERS = {
  prompt: new Set(['prompt', 'display_and_prompt']),
  display: new Set(['display', 'display_and_prompt']),
} as const;

export function applyAdvancedTextRules(
  text: string,
  rules: AdvancedTextRule[],
  options: {
    subject: AdvancedRuleSubject;
    surface: keyof typeof LAYERS;
    regex: AdvancedRegexRunner;
  }
): string {
  const { subject, surface, regex } = options;
  let result = text;
  for (const rule of rules) {
    if (!rule.enabled || !rule.pattern || !LAYERS[surface].has(rule.layer)) continue;
    const applies =
      subject === 'system'
        ? rule.target.includes('user') && rule.target.includes('ai')
        : rule.target.includes(subject);
    if (applies) result = regex.replace(rule.pattern, rule.flags, result, rule.replacement);
  }
  return result;
}
