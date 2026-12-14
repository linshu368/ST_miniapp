import type { EngineUserSettings } from './types.js';
import { neutralizeXmlClosingTag, renderUserCustomRulesSystemBlock } from './user-custom-rules.js';

const USER_SETTINGS_TAG = 'user_character_settings';
const USER_SETTINGS_INTRO =
  '以下设定由用户亲自为本角色补充，与角色卡一起生效；当与角色卡中的默认描述、关系或假设冲突时，以用户设定为准：';
const NOTES_HEADER = '【用户补充设定】';
const PERSONA_HEADER = '【主角人设】\n以下是用户扮演的主角（{{user}}）的人设。';

/**
 * 把用户设定渲染成独立的 XML 区块；两段都空返回 null，调用方据此不加消息，
 * 让没有设置过的用户 prompt 与改动前完全一致。
 */
export function renderUserSettings(settings: EngineUserSettings): string | null {
  const sections: string[] = [];
  const notes = neutralizeXmlClosingTag(settings.notes.trim(), USER_SETTINGS_TAG);
  if (notes) sections.push(`${NOTES_HEADER}\n${notes}`);
  const persona = neutralizeXmlClosingTag(settings.personaDescription.trim(), USER_SETTINGS_TAG);
  if (persona) sections.push(`${PERSONA_HEADER}\n${persona}`);
  if (sections.length === 0) return null;
  return [
    `<${USER_SETTINGS_TAG} priority="override_card_when_conflicting">`,
    USER_SETTINGS_INTRO,
    '',
    sections.join('\n\n'),
    `</${USER_SETTINGS_TAG}>`,
  ].join('\n');
}

/**
 * 合并用户专属高优先级 system 消息：按卡补充设定/主角人设在前，全局用户手写要求在后。
 * 共用紧跟角色卡之后、会话记忆之前的同一条 system 消息，不增加 system 消息条数上限，
 * 同时保持角色卡首条 system 原样不变，不破坏角色卡 prompt 缓存断点。
 */
export function composeUserSystemMessage(
  settings: EngineUserSettings | undefined,
  handwrittenRules: readonly string[]
): string | null {
  const blocks = [
    settings ? renderUserSettings(settings) : null,
    renderUserCustomRulesSystemBlock(handwrittenRules),
  ].filter((block): block is string => block !== null);
  return blocks.length > 0 ? blocks.join('\n\n') : null;
}
