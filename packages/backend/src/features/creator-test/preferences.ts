/**
 * 角色卡试聊：每轮把试聊那一份「自定义」叠在作者平时的偏好上，并关掉长期记忆。
 *
 * 试聊的「自定义」只存在作者本机、随请求带来，所以这里按 PATCH generation-config 的同一套规则
 * 逐项校验；不合法的项（下线的长度档、停用的剧情模式…）丢掉按平时，不报错——
 * 一份旧的本地存档不该让试聊发不出去。
 */

import {
  CREATOR_TEST_MAX_ROUNDS,
  enabledDriveModes,
  enabledNarrativePersons,
  type CreatorTestPreferences,
  type StoryMemoryConfig,
  type UserGenerationConfig,
} from '@miniapp/shared';
import {
  toPublicWordCountTiersFromEngine,
  type PlatformInstructionsSnapshot,
} from '../engine/platform-instructions.js';
import {
  normalizeNullableText,
  normalizeStoryName,
} from '../../infrastructure/repositories/user-settings-model.js';

export interface AppliedCreatorTestPreferences {
  config: UserGenerationConfig;
  /** 丢掉的不合法项个数（只记数，不记原文：文风和要求是作者写的文本） */
  dropped: number;
}

export function applyCreatorTestPreferences(
  base: UserGenerationConfig,
  preferences: CreatorTestPreferences | undefined,
  platform: PlatformInstructionsSnapshot
): AppliedCreatorTestPreferences {
  if (!preferences) return { config: base, dropped: 0 };
  const { instructions } = platform;
  const config: UserGenerationConfig = { ...base };
  let dropped = 0;
  const accept = (valid: boolean, apply: () => void) => (valid ? apply() : dropped++);

  const p = preferences;
  if (p.pref_word_count !== undefined) {
    const tiers = toPublicWordCountTiersFromEngine(instructions.wordCountTiers).tiers;
    const id = p.pref_word_count;
    accept(
      tiers.some((tier) => tier.id === id),
      () => (config.pref_word_count = id)
    );
  }
  if (p.pref_show_options !== undefined) config.pref_show_options = p.pref_show_options;
  if (p.pref_show_status !== undefined) config.pref_show_status = p.pref_show_status;
  if (p.pref_show_memory !== undefined) config.pref_show_memory = p.pref_show_memory;
  if (p.pref_reply_styles !== undefined) {
    // 与 PATCH 相同：按项合并，没写到的风格保持平时
    config.pref_reply_styles = { ...base.pref_reply_styles, ...p.pref_reply_styles };
  }
  if (p.pref_drive_mode !== undefined) {
    const id = p.pref_drive_mode;
    const modes = instructions.driveModes;
    accept(
      !!modes && enabledDriveModes(modes).some((mode) => mode.id === id),
      () => (config.pref_drive_mode = id)
    );
  }
  if (p.pref_narrative_person !== undefined) {
    const id = p.pref_narrative_person;
    const persons = instructions.narrativePersons;
    accept(
      id === null || (!!persons && enabledNarrativePersons(persons).some((it) => it.id === id)),
      () => (config.pref_narrative_person = id)
    );
  }
  if (p.pref_story_name !== undefined) {
    const name = safely(() => normalizeStoryName(p.pref_story_name));
    accept(name !== undefined, () => (config.pref_story_name = name ?? null));
  }
  if (p.pref_custom_instructions !== undefined) {
    config.pref_custom_instructions = normalizeNullableText(p.pref_custom_instructions, 2000);
  }
  const switches = p.custom_reply_style_enabled;
  if (switches && base.custom_reply_styles) {
    // 只认作者已有的标签；试聊里不能新加，不认识的 id 忽略
    config.custom_reply_styles = base.custom_reply_styles.map((style) =>
      Object.prototype.hasOwnProperty.call(switches, style.id)
        ? { ...style, enabled: switches[style.id] === true }
        : style
    );
  }
  return { config, dropped };
}

function safely<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/**
 * 试聊不进长期记忆：不注入；一段最多 8 轮，保底轮数抬到 8 轮以上，窗口不会前移，
 * 也就不会为试聊会话排压缩任务。
 */
export function creatorTestStoryMemoryConfig(config: StoryMemoryConfig): StoryMemoryConfig {
  return {
    ...config,
    enabled: false,
    min_keep_turns: Math.max(config.min_keep_turns, CREATOR_TEST_MAX_ROUNDS + 1),
  };
}
