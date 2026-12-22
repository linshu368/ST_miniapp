/**
 * 分享者带上的设定：发布时按分享者「现在」的设置组装（不信任客户端传值），只带分享者真正设过的项，
 * 没设过的不带（接手者那项就用自己在底卡上的）。名字替换成 {{user}} 在数据库函数里做。
 * 「TA 还这样玩」：接手者点一项，写进自己的全局设置，返回原来的值供「再点换回」。
 */
import { Prisma } from '@prisma/client';
import {
  ReplyStylePreferencesSchema,
  type AdoptContinuationSettingData,
  type ContinuationPlaySettingKey,
  type ContinuationSettingsView,
  type PublishContinuationRequest,
  type ReplyStylePreferences,
} from '@miniapp/shared';
import { queryRestShapedRows, toDbFunctionError } from '../../lib/db.js';
import { publicAuthorName } from '../creator/public-author.js';
import type { ProductUser } from '../product-auth/types.js';
import type { MiniappUserSettingsRepository } from '../../infrastructure/repositories/MiniappUserSettingsRepository.js';
import type { ProsePresetRepository } from '../../infrastructure/repositories/ProsePresetRepository.js';
import { UserReplyStylesRepository } from '../../infrastructure/repositories/UserReplyStylesRepository.js';
import { ContinuationError, throwDbError } from './errors.js';
import { readPlaySettings } from './repository.js';

const TIMEOUT_MS = 5_000;
const PROSE_PRESET_NAME_MAX = 20;

interface SharerRow {
  character_notes: string | null;
  persona_disabled: boolean | null;
  persona_name: string | null;
  persona_description: string | null;
  status_bar_detail: unknown;
  memory_request: string | null;
  reply_guide_off: boolean | null;
  pref_reply_styles: unknown;
  pref_word_count: string | null;
  pref_drive_mode: string | null;
  pref_narrative_person: string | null;
  pref_custom_instructions: string | null;
  pref_story_name: string | null;
  selected_model_id: string | null;
  display_name: string | null;
  tg_first_name: string | null;
  tg_last_name: string | null;
  tg_username: string | null;
}

export interface SharerSettings {
  /** 分享者现在能带上的全部设定（没设过的项不出现） */
  available: Required<Pick<ContinuationSettingsView, 'card' | 'play'>>;
  /** 要从正文、设定里换成 {{user}} 的名字 */
  names: string[];
  /** 写进续章卡行的昵称 */
  sharerName: string;
  selectedModelId: string | null;
}

/** 生效的人设：明确不用 → null；选了某个 → 那个；跟随默认 → 人设库里的默认（都没有就不出现）。 */
async function readSharerRow(userId: string, characterId: string): Promise<SharerRow> {
  try {
    const [row] = await queryRestShapedRows<SharerRow>(
      Prisma.sql`select p.character_notes, p.persona_disabled,
          coalesce(chosen.name, fallback.name) as persona_name,
          coalesce(chosen.description, fallback.description) as persona_description,
          p.status_bar_detail, p.memory_request, p.reply_guide_off,
          up.pref_reply_styles, up.pref_word_count, up.pref_drive_mode, up.pref_narrative_person,
          up.pref_custom_instructions, up.pref_story_name, up.selected_model_id,
          u.display_name, u.tg_first_name, u.tg_last_name, u.tg_username
        from app_core.users u
        left join app_core.user_preferences up on up.user_id = u.id
        left join app_core.user_character_preferences p on p.user_id = u.id and p.character_id = ${characterId}::uuid
        left join app_core.user_personas chosen on chosen.user_id = u.id and chosen.id = p.persona_id
          and not coalesce(p.persona_disabled, false)
        left join app_core.user_personas fallback on fallback.user_id = u.id and fallback.is_default
          and fallback.scoped_character_id is null and p.persona_id is null and not coalesce(p.persona_disabled, false)
        where u.id = ${userId}::uuid`,
      AbortSignal.timeout(TIMEOUT_MS)
    );
    if (!row) throw new Error('分享者不存在');
    return row;
  } catch (cause) {
    if (cause instanceof Error && cause.message === '分享者不存在') throw cause;
    throwDbError(toDbFunctionError(cause), '读取分享者设置');
  }
}

function nonEmpty(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text ? text : null;
}

function enabledReplyStyles(value: unknown): ReplyStylePreferences | null {
  const parsed = ReplyStylePreferencesSchema.safeParse(value ?? {});
  if (!parsed.success) return null;
  const enabled = Object.fromEntries(Object.entries(parsed.data).filter(([, on]) => on));
  return Object.keys(enabled).length > 0 ? enabled : null;
}

/** 文风偏好 + 开着的自建回复风格原文，合成一段（D3：接手者用上时不占自建标签名额）。 */
function mergedProse(prose: string | null, customStyles: string[]): string | null {
  return nonEmpty([prose, ...customStyles].filter((part) => nonEmpty(part)).join('\n\n'));
}

export async function readSharerSettings(
  userId: string,
  characterId: string
): Promise<SharerSettings> {
  const [row, styles] = await Promise.all([
    readSharerRow(userId, characterId),
    new UserReplyStylesRepository().listActive(userId),
  ]);
  const card: ContinuationSettingsView['card'] = {};
  const play: ContinuationSettingsView['play'] = {};
  const notes = nonEmpty(row.character_notes);
  if (notes) card.character_notes = notes;
  if (row.persona_disabled) card.persona = null;
  else if (row.persona_name && row.persona_description)
    card.persona = { name: row.persona_name, description: row.persona_description };
  if (row.status_bar_detail !== null && row.status_bar_detail !== undefined)
    card.status_bar_detail = row.status_bar_detail;
  const memoryRequest = nonEmpty(row.memory_request);
  if (memoryRequest) card.memory_request = memoryRequest;
  if (row.reply_guide_off) card.reply_guide_off = true;

  const replyStyles = enabledReplyStyles(row.pref_reply_styles);
  if (replyStyles) play.reply_styles = replyStyles;
  if (row.pref_word_count) play.word_count = row.pref_word_count;
  if (row.pref_drive_mode) play.drive_mode = row.pref_drive_mode;
  if (row.pref_narrative_person) play.narrative_person = row.pref_narrative_person;
  const prose = mergedProse(
    row.pref_custom_instructions,
    styles.filter((style) => style.enabled).map((style) => style.instructions)
  );
  if (prose) play.prose = prose;

  const tgFull = [row.tg_first_name, row.tg_last_name].filter(Boolean).join(' ');
  const names = [
    row.pref_story_name,
    row.display_name,
    row.tg_first_name,
    row.tg_last_name,
    tgFull,
    row.tg_username,
  ]
    .flatMap((name) => (nonEmpty(name) ? [name!.trim()] : []))
    // 和 publish_continuation 的过滤一致：单字名（如「你」）不替换，否则预览会把正文里每个「你」都标出来。
    .filter((name) => [...name].length >= 2 && !/["'\\{}]/.test(name));
  return {
    available: { card, play },
    names: [...new Set(names)],
    sharerName: publicAuthorName(row),
    selectedModelId: row.selected_model_id,
  };
}

/** 只保留分享者勾上、而且确实有值的项。 */
export function pickIncluded(
  available: SharerSettings['available'],
  include: PublishContinuationRequest['include']
): { card: Record<string, unknown>; play: Record<string, unknown> } {
  const pick = (source: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(source).filter(
        ([key, value]) => include[key as keyof typeof include] === true && value !== undefined
      )
    );
  return { card: pick(available.card), play: pick(available.play) };
}

/** 续章上存的设定快照 → 展示用（数据库里已是替换过名字的版本）。 */
export function toSettingsView(snapshot: {
  card?: Record<string, unknown>;
  play?: Record<string, unknown>;
}): ContinuationSettingsView {
  return {
    card: (snapshot.card ?? {}) as ContinuationSettingsView['card'],
    play: (snapshot.play ?? {}) as ContinuationSettingsView['play'],
  };
}

interface CurrentPlayRow {
  pref_reply_styles: unknown;
  pref_word_count: string | null;
  pref_drive_mode: string | null;
  pref_narrative_person: string | null;
}

async function readCurrentPlay(userId: string): Promise<CurrentPlayRow> {
  try {
    const [row] = await queryRestShapedRows<CurrentPlayRow>(
      Prisma.sql`select pref_reply_styles, pref_word_count, pref_drive_mode, pref_narrative_person
        from app_core.user_preferences where user_id = ${userId}::uuid`,
      AbortSignal.timeout(TIMEOUT_MS)
    );
    return (
      row ?? {
        pref_reply_styles: {},
        pref_word_count: null,
        pref_drive_mode: null,
        pref_narrative_person: null,
      }
    );
  } catch (cause) {
    throwDbError(toDbFunctionError(cause), '读取当前设置');
  }
}

/** 设置接口对已下线的选项抛「无效的…」：分享者当时的选项现在用不了，按「没带这项」处理。 */
async function patchSettings(
  settings: MiniappUserSettingsRepository,
  userId: string,
  productUser: ProductUser,
  patch: Parameters<MiniappUserSettingsRepository['patch']>[2]
): Promise<void> {
  try {
    await settings.patch(userId, productUser, patch);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('无效的'))
      throw new ContinuationError('CONTINUATION_SETTING_MISSING', '这项设置现在用不了了', {
        cause: error,
      });
    throw error;
  }
}

export async function adoptPlaySetting(input: {
  userId: string;
  productUser: ProductUser;
  characterId: string;
  key: ContinuationPlaySettingKey;
  settings: MiniappUserSettingsRepository;
  presets: ProsePresetRepository;
}): Promise<AdoptContinuationSettingData> {
  const { userId, productUser, characterId, key, settings, presets } = input;
  const source = await readPlaySettings(characterId);
  const value = source?.play[key];
  if (!source || value === undefined || value === null)
    throw new ContinuationError('CONTINUATION_SETTING_MISSING');

  if (key === 'prose') {
    const previous = (await presets.list(userId)).find((preset) => preset.is_active)?.id ?? null;
    await presets.save({
      userId,
      presetId: null,
      name: `${source.sharerName.trim() || 'TA'}的文风`.slice(0, PROSE_PRESET_NAME_MAX),
      instructions: String(value),
      activate: true,
      sourceContinuationId: characterId,
    });
    return { key, previous: { active_preset_id: previous } };
  }

  const current = await readCurrentPlay(userId);
  if (key === 'reply_styles') {
    const parsed = ReplyStylePreferencesSchema.safeParse(value);
    if (!parsed.success) throw new ContinuationError('CONTINUATION_SETTING_MISSING');
    await patchSettings(settings, userId, productUser, { pref_reply_styles: parsed.data });
    // 回给完整的原值：换回时前端把这次打开的几项按原值（没有的按 false）写回。
    const previous = ReplyStylePreferencesSchema.safeParse(current.pref_reply_styles ?? {});
    return { key, previous: previous.success ? previous.data : {} };
  }
  const text = String(value);
  if (key === 'word_count') {
    await patchSettings(settings, userId, productUser, { pref_word_count: text });
    return { key, previous: current.pref_word_count };
  }
  if (key === 'drive_mode') {
    await patchSettings(settings, userId, productUser, { pref_drive_mode: text });
    return { key, previous: current.pref_drive_mode };
  }
  await patchSettings(settings, userId, productUser, { pref_narrative_person: text });
  return { key, previous: current.pref_narrative_person };
}
