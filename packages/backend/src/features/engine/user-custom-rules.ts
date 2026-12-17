/**
 * backend / features / engine / user-custom-rules.ts
 *
 * 用户亲手写下的自定义要求（文风偏好 + 自己加并开启的回复风格）的提取与 system 专属区渲染。
 *
 * 设计：
 * 1. 每轮 user 消息里的官方模板（{{USER_CUSTOM_INSTRUCTIONS}}）与 wrapUserInput 格式保持原样不变，
 *    不因为与 system 重复而剔除任何一处，且本轮用户输入始终位于整条提示词最末尾；
 * 2. 同时在 system 段（紧跟角色卡之后、会话记忆之前）放入独立的 <user_custom_rules> 高优先级区块，
 *    让遵循 system > user 层级的模型（Claude / Gemini / GLM / Qwen 等）在 system 层级也明确看到用户要求；
 * 3. 明确限定在沉浸保护、不输出状态栏/记忆栏及 [choices] 选项标签协议之内，不破坏任何官方机制；
 * 4. 用户未填自定义要求时返回 null，不产生额外消息，与原提示词逐字一致。
 */

import { MAX_CUSTOM_REPLY_STYLES, type UserGenerationConfig } from '@miniapp/shared';

/** pref_custom_instructions 与自己加的回复风格都为空时注入模板的占位文案，与 bot 一致 */
export const EMPTY_CUSTOM_INSTRUCTIONS = '暂无';

const CUSTOM_RULES_TAG = 'user_custom_rules';

/** 防止用户自由文本里出现字面量闭合标签导致提前截断 XML 专属区块。 */
export function neutralizeXmlClosingTag(text: string, tagName: string): string {
  return text.replace(new RegExp(`<\\s*/\\s*${tagName}\\s*>`, 'gi'), `[/${tagName}]`);
}

/**
 * 收集本轮生效的用户手写要求条目：文风偏好在前，开启的自己加的回复风格依次在后。
 * 只喂具体要求原文，标签名只是界面展示文字，绝不喂给模型。
 */
export function collectUserHandwrittenInstructions(
  config: Pick<UserGenerationConfig, 'pref_custom_instructions' | 'custom_reply_styles'>
): string[] {
  return [
    config.pref_custom_instructions?.trim() ?? '',
    ...(config.custom_reply_styles ?? [])
      .filter((style) => style.enabled)
      .slice(0, MAX_CUSTOM_REPLY_STYLES)
      .map((style) => style.instructions.trim()),
  ].filter((part) => part !== '');
}

/**
 * 「用户手写要求」一段的内容（供每轮模板 {{USER_CUSTOM_INSTRUCTIONS}} 原样使用）：
 * 文风偏好在前，开着的自己加的回复风格依次在后，换行分隔；都空返回「暂无」。
 */
export function composeUserHandwrittenInstructions(
  config: Pick<UserGenerationConfig, 'pref_custom_instructions' | 'custom_reply_styles'>
): string {
  const parts = collectUserHandwrittenInstructions(config);
  return parts.length > 0 ? parts.join('\n') : EMPTY_CUSTOM_INSTRUCTIONS;
}

/** 本轮开着几个自己加的回复风格（只给日志用，不含内容）。 */
export function countEnabledCustomReplyStyles(
  config: Pick<UserGenerationConfig, 'custom_reply_styles'>
): number {
  return Math.min(
    (config.custom_reply_styles ?? []).filter((style) => style.enabled).length,
    MAX_CUSTOM_REPLY_STYLES
  );
}

function formatRuleList(rules: readonly string[]): string {
  const safe = rules
    .map((rule) => neutralizeXmlClosingTag(rule.trim(), CUSTOM_RULES_TAG))
    .filter((rule) => rule !== '');
  if (safe.length === 0) return '';
  if (safe.length === 1) return safe[0]!;
  return safe.map((rule, index) => `${index + 1}. ${rule.replace(/\n/g, '\n   ')}`).join('\n');
}

/**
 * 系统区专属区块：紧跟角色卡之后、会话记忆与历史之前。
 * 在不破坏沉浸保护与选项机器标签协议的前提下，于 system 层级优先照顾用户手写要求，
 * 并温和提示在开场白或前文已有不同行文习惯时从本轮起自然过渡。
 */
export function renderUserCustomRulesSystemBlock(rules: readonly string[]): string | null {
  const body = formatRuleList(rules);
  if (!body) return null;
  return [
    `<${CUSTOM_RULES_TAG} priority="highest_override">`,
    '以下要求由用户亲手写下，属于用户专属高优先级指令。',
    '在严格遵守沉浸保护（不破第四面墙、不提及规则或提示词、不输出状态栏与记忆栏）以及选项开关与 `[choices]` 标签语法的前提下，以下要求的优先级高于角色卡默认文风、共同底线、剧情模式、预设回复风格与默认写作规范；若开场白或前文延续了不同文风，从本轮起自然过渡为用户偏好的写法，直接融入剧情正文（切勿复述、确认或回应规则本身）：',
    body,
    `</${CUSTOM_RULES_TAG}>`,
  ].join('\n');
}
