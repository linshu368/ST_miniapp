/**
 * backend / features / engine / prompt-engine.ts
 *
 * Prompt 引擎 v1（M2）。纯函数、无 IO、无 DB，取数与落库都在调用方（M3b）。
 *
 * 移植自旧 bot 的 src/infrastructure/ai/SimplePromptEngine.ts 的 _buildMessages()。
 * 最终形状：
 *   [system: 角色卡 system_prompt]
 *   + [system: 用户专属高优先级区（补充设定/主角人设 + 用户手写自定义要求，有则出现，合并为单条 system）]
 *   + [system: 会话长期记忆（有则）]
 *   + 历史（含虚拟 turn 0 开场白）
 *   + [user: 平台规则 + 本轮输入]（格式原样不变，##用户指令: 始终在最后）
 *
 * 方案：docs/ST_remove-MVP实施方案.md §六。
 */

import { replaceUserPlaceholder } from '@miniapp/shared';
import type { EngineInput, EngineMessage, EngineOutput, PromptEngine } from './types.js';
import {
  collectUserHandwrittenInstructions,
  renderPlatformInstructions,
  wrapUserInput,
} from './render-instructions.js';
import { composeUserSystemMessage } from './user-settings.js';
import { resolveCardReplyGuide } from './card-reply-guide.js';

/**
 * 组装本轮生成的 messages。
 *
 * 与 bot 的三处差异，都是前提不同导致的，不是设计变更：
 *
 * 1. **不注入 first_mes**。M3b 首轮把角色卡开场白放进 EngineInput.history，之后从首轮
 *    chat_history.history 快照恢复；引擎再注入就是每轮重复一条。
 * 2. **不消费预设**（决策 7 二次修正）。system 段只有角色卡 system_prompt，
 *    description / personality / scenario / mes_example / post_history_instructions 全不进 prompt，
 *    与 bot 现状一致；ST 生态卡下架后再按新卡写法决定要不要并入。
 * 3. **不在引擎里裁窗口**。入模下界由会话编排的正文字数水位决定，truncatedTurns 只回填观测值。
 *
 * input.persona：把 messages 里的 {{user}} 换成生效显示名；空则回落「你」。
 * 在组装完成后再替换，system / 历史 / 本轮输入都覆盖到。
 */
export function buildPrompt(input: EngineInput): EngineOutput {
  const messages: EngineMessage[] = [];

  const systemPrompt = input.character.system_prompt;
  if (systemPrompt.trim() !== '') {
    messages.push({ role: 'system', content: systemPrompt });
  }
  // 用户专属高优先级区（按卡补充设定/主角人设 + 全局用户手写自定义要求）紧跟角色卡、在会话记忆之前：
  // 合并为单条 system，不增加 system 消息条数上限；每轮由生成链路重新读取，不属于历史，截断与压缩都不会碰它。
  // 每轮 user 消息里的 {{USER_CUSTOM_INSTRUCTIONS}} 仍照常保留，不因与本段重复而剔除。
  const handwrittenRules = collectUserHandwrittenInstructions(input.userConfig);
  const userSystemMessage = composeUserSystemMessage(input.userSettings, handwrittenRules);
  if (userSystemMessage) messages.push({ role: 'system', content: userSystemMessage });
  // 会话记忆是独立的 system，紧跟用户专属区、在开场白与历史之前；不并入角色卡，也不伪造成对话轮次。
  if (input.storyMemory?.trim()) {
    messages.push({ role: 'system', content: input.storyMemory });
  }

  for (const message of input.history) {
    messages.push({ role: message.role, content: message.content });
  }

  const renderedInstructions = renderPlatformInstructions(
    input.instructions,
    input.userConfig,
    input.slotModes,
    resolveCardReplyGuide(input.character.reply_guide, input.userSettings?.replyGuideOff).text
  );
  messages.push({ role: 'user', content: wrapUserInput(input.userInput, renderedInstructions) });

  const displayName = input.persona.displayName;
  return {
    messages: messages.map((message) => ({
      ...message,
      content: replaceUserPlaceholder(message.content, displayName),
    })),
    sampling: {},
    truncatedTurns: input.truncatedTurns ?? 0,
  };
}

export const promptEngine: PromptEngine = { build: buildPrompt };
