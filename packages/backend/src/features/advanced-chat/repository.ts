import { Prisma } from '@prisma/client';
import {
  AdvancedCardContentSchema,
  AdvancedChatSettingsSchema,
  AdvancedChatWorldBookSchema,
  AdvancedModelParamsSchema,
  AdvancedOpeningSchema,
  advancedOpeningText,
  advancedImageAssetId,
  emptyAdvancedModelParams,
  type AdvancedChatSettings,
  type AdvancedChatView,
  type AdvancedModelParams,
  type AdvancedPromptSnapshot,
  type AdvancedWorldBookEntry,
  type CardFormat,
  type PatchAdvancedChatPreferencesRequest,
  type PatchAdvancedChatSettingsRequest,
} from '@miniapp/shared';
import { z } from 'zod';
import {
  ConversationRepositoryError,
  throwConversationRpcError,
} from '../../infrastructure/repositories/conversation-errors.js';
import { callDbFunction, queryRestShapedRows } from '../../lib/db.js';
import { resolveCreatorCoverUrl } from '../creator/covers.js';

const TIMEOUT_MS = 5_000;
const PromptSnapshotSchema = AdvancedCardContentSchema.shape.prompt.extend({ title: z.string() });

/** 有界缓存：总大小满了先丢最早放进去的。 */
class RecentMap<V> {
  private readonly items = new Map<string, { value: V; size: number }>();
  private total = 0;
  constructor(private readonly limit: number) {}
  get(key: string): V | undefined {
    return this.items.get(key)?.value;
  }
  set(key: string, value: V, size = 1): void {
    this.delete(key);
    if (size > this.limit) return;
    for (const oldest of this.items.keys()) {
      if (this.total + size <= this.limit) break;
      this.delete(oldest);
    }
    this.items.set(key, { value, size });
    this.total += size;
  }
  private delete(key: string): void {
    this.total -= this.items.get(key)?.size ?? 0;
    this.items.delete(key);
  }
}

/** 卡类型创建后不变，按卡缓存，简洁卡每个进程只多查一次。 */
const formats = new RecentMap<CardFormat>(10_000);

/** 没有创作记录的是官方卡，一律按简洁卡。 */
export async function readCardFormat(characterId: string): Promise<CardFormat> {
  const cached = formats.get(characterId);
  if (cached) return cached;
  const rows = await queryRestShapedRows<{ card_format: CardFormat }>(
    Prisma.sql`select card_format from app_core.character_creations
      where character_id = ${characterId}::uuid`,
    AbortSignal.timeout(TIMEOUT_MS)
  );
  const format = rows[0]?.card_format ?? 'simple';
  formats.set(characterId, format);
  return format;
}

/**
 * 版本不可变，一次对话里反复用同一份，按版本编号缓存。最大的真卡一份约 120 万字，
 * 每轮重读重解析要多花一两百毫秒，所以按总字数设上限，不按张数。
 */
const prompts = new RecentMap<AdvancedPromptSnapshot>(20_000_000);

const settingsOf = (row: unknown): AdvancedChatSettings =>
  row === null || row === undefined
    ? {
        system_prompt: '',
        pre_prompt: '',
        post_prompt: '',
        ...emptyAdvancedModelParams(),
      }
    : AdvancedChatSettingsSchema.parse(row);
/** 没加过就没有行 */
const worldBookOf = (entries: unknown): AdvancedWorldBookEntry[] =>
  AdvancedChatWorldBookSchema.parse(entries ?? []);
const paramsOf = (row: unknown): AdvancedModelParams =>
  row === null || row === undefined
    ? emptyAdvancedModelParams()
    : AdvancedModelParamsSchema.parse(row);
/** 与两个保存函数返回的形状一致；没有行时是 null */
const SETTINGS_COLUMNS = Prisma.sql`
  to_jsonb(settings) - array['session_id', 'updated_at'] as settings,
  chat_book.entries_detail as world_book,
  to_jsonb(prefs) - array['user_id', 'updated_at'] as player_params`;
const SETTINGS_JOINS = Prisma.sql`
  left join experience.advanced_chat_settings settings on settings.session_id = s.id
  left join experience.advanced_chat_world_books chat_book on chat_book.session_id = s.id
  left join app_core.user_advanced_chat_preferences prefs on prefs.user_id = s.user_id`;

interface SettingsRow {
  settings: unknown;
  world_book: unknown;
  player_params: unknown;
}
interface TurnContentRow extends SettingsRow {
  version_id: string | null;
  usable: boolean;
  prompt: unknown;
  prompt_chars: number | null;
}

/**
 * 本轮要用的卡内容与这段对话的设置。开轮时会话已绑定版本，这里只认那个版本：
 * 版本缺失就让本轮失败，不拿草稿或外壳凑合。
 */
export async function readAdvancedTurnContent(input: {
  sessionId: string;
  userId: string;
  characterId: string;
  /** 会话行里已知的版本；命中缓存就不再传整份正文 */
  knownVersionId?: string | null;
}): Promise<{
  prompt: AdvancedPromptSnapshot;
  settings: AdvancedChatSettings;
  worldBook: AdvancedWorldBookEntry[];
  playerParams: AdvancedModelParams;
}> {
  const known = input.knownVersionId ? prompts.get(input.knownVersionId) : undefined;
  const cachedVersionId = known ? input.knownVersionId! : null;
  const rows = await queryRestShapedRows<TurnContentRow>(
    Prisma.sql`select v.version_id, ${SETTINGS_COLUMNS},
        app_core.can_use_character(s.user_id, s.character_id) as usable,
        case when v.version_id = ${cachedVersionId}::uuid then null else v.prompt_snapshot end as prompt,
        case when v.version_id = ${cachedVersionId}::uuid then null
          else length(v.prompt_snapshot::text) end as prompt_chars
      from experience.chat_sessions s
      left join app_core.advanced_card_versions v on v.version_id = s.character_version_id
      ${SETTINGS_JOINS}
      where s.id = ${input.sessionId}::uuid and s.user_id = ${input.userId}::uuid
        and s.character_id = ${input.characterId}::uuid and s.deleted_at is null`,
    AbortSignal.timeout(TIMEOUT_MS)
  );
  const row = rows[0];
  if (!row?.usable) throw new ConversationRepositoryError('character_not_found', '角色已不可用');
  if (!row.version_id) throw new Error('高级卡缺少会话绑定的版本内容');
  let prompt = row.version_id === cachedVersionId ? known : undefined;
  if (!prompt) {
    prompt = PromptSnapshotSchema.parse(row.prompt);
    prompts.set(row.version_id, prompt, row.prompt_chars ?? Infinity);
  }
  return {
    prompt,
    settings: settingsOf(row.settings),
    worldBook: worldBookOf(row.world_book),
    playerParams: paramsOf(row.player_params),
  };
}

const DisplaySnapshotSchema = AdvancedCardContentSchema.shape.display.extend({ title: z.string() });

/**
 * 这段对话该显示哪一份内容：已绑定版本的用那个版本；还没发过消息时，作者看自己的草稿、别人看已发布的版本。
 * 与首条消息时 experience.bind_creator_character_version 的绑定规则一致。
 */
const SESSION_CONTENT = (sessionId: string, userId: string) => Prisma.sql`
  from experience.chat_sessions s
  join app_core.character_creations cr
    on cr.character_id = s.character_id and cr.card_format = 'advanced'
  left join app_core.character_versions published
    on s.character_version_id is null and cr.owner_user_id <> s.user_id
      and published.character_id = s.character_id and published.audience = 'published'
      and published.source_revision = cr.published_revision
  left join app_core.advanced_card_versions v
    on v.version_id = coalesce(s.character_version_id, published.id)
  left join app_core.advanced_card_drafts d
    on s.character_version_id is null and cr.owner_user_id = s.user_id
      and d.character_id = s.character_id
  ${SETTINGS_JOINS}
  where s.id = ${sessionId}::uuid and s.user_id = ${userId}::uuid and s.deleted_at is null
    and app_core.can_use_character(s.user_id, s.character_id)`;

interface ViewRow extends SettingsRow {
  started: boolean;
  display: unknown;
  text_rules: unknown;
  card_params: unknown;
}

export async function readAdvancedChatView(
  sessionId: string,
  userId: string
): Promise<AdvancedChatView> {
  const rows = await queryRestShapedRows<ViewRow>(
    Prisma.sql`select s.message_count > 0 as started,
        coalesce(v.display_snapshot, (d.content_detail->'display')
          || jsonb_build_object('title', coalesce(d.content_detail->'info'->>'title', ''))) as display,
        coalesce(v.prompt_snapshot, d.content_detail->'prompt')->'text_rules' as text_rules,
        coalesce(v.prompt_snapshot, d.content_detail->'prompt')->'model_params' as card_params,
        ${SETTINGS_COLUMNS}
      ${SESSION_CONTENT(sessionId, userId)}`,
    AbortSignal.timeout(TIMEOUT_MS)
  );
  const row = rows[0];
  if (!row?.display) throw new ConversationRepositoryError('character_not_found', '角色已不可用');
  const display = DisplaySnapshotSchema.parse(row.display);
  const settings = settingsOf(row.settings);
  const rules = PromptSnapshotSchema.shape.text_rules.parse(row.text_rules);
  return {
    title: display.title,
    guide_html: row.started ? '' : display.guide_html,
    openings: display.openings,
    shortcut_commands: display.shortcut_commands,
    custom_css: display.custom_css,
    origin: display.origin ?? null,
    recommended_model: display.recommended_model,
    background_url: await backgroundUrl(display.background_mobile || display.background_desktop),
    display_rules: rules.filter(({ enabled, layer }) => enabled && layer !== 'prompt'),
    settings,
    world_book: worldBookOf(row.world_book),
    player_params: paramsOf(row.player_params),
    card_params: paramsOf(row.card_params),
  };
}

/** 图片签不出来只少一张背景，不挡聊天；还没转存的外链照原样用。 */
async function backgroundUrl(ref: string): Promise<string | null> {
  const id = advancedImageAssetId(ref);
  if (id) return resolveCreatorCoverUrl(id).catch(() => null);
  return ref.startsWith('https://') ? ref : null;
}

/** 点开场白发出的那句话由服务端按序号取，和页面上显示的是同一份内容。 */
export async function readAdvancedOpening(
  sessionId: string,
  userId: string,
  index: number
): Promise<string> {
  const rows = await queryRestShapedRows<{ opening: unknown }>(
    Prisma.sql`select coalesce(v.display_snapshot, d.content_detail->'display')
        ->'openings'->${index}::int as opening
      ${SESSION_CONTENT(sessionId, userId)}`,
    AbortSignal.timeout(TIMEOUT_MS)
  );
  if (!rows.length) throw new ConversationRepositoryError('character_not_found', '角色已不可用');
  const opening = AdvancedOpeningSchema.safeParse(rows[0]!.opening);
  // 作者刚改过草稿，页面上的那条已经不在了
  const content = opening.success ? advancedOpeningText(opening.data) : '';
  if (!content) throw new ConversationRepositoryError('message_change_conflict', '开场白已更新');
  return content;
}

export async function saveAdvancedChatSettings(input: {
  sessionId: string;
  userId: string;
  patch: PatchAdvancedChatSettingsRequest;
}): Promise<AdvancedChatSettings> {
  const { data, error } = await callDbFunction<unknown>(
    Prisma.sql`experience.save_advanced_chat_settings(
      p_user_id => ${input.userId}::uuid,
      p_session_id => ${input.sessionId}::uuid,
      p_patch => ${JSON.stringify(input.patch)}::jsonb
    )`,
    AbortSignal.timeout(TIMEOUT_MS)
  );
  if (error) throwConversationRpcError(error, '保存对话设置失败');
  return AdvancedChatSettingsSchema.parse(data);
}

export async function saveAdvancedChatWorldBook(input: {
  sessionId: string;
  userId: string;
  entries: AdvancedWorldBookEntry[];
}): Promise<AdvancedWorldBookEntry[]> {
  const { data, error } = await callDbFunction<unknown>(
    Prisma.sql`experience.save_advanced_chat_world_book(
      p_user_id => ${input.userId}::uuid,
      p_session_id => ${input.sessionId}::uuid,
      p_entries => ${JSON.stringify(input.entries)}::jsonb
    )`,
    AbortSignal.timeout(TIMEOUT_MS)
  );
  if (error) throwConversationRpcError(error, '保存对话世界书失败');
  return worldBookOf(data);
}

export async function saveAdvancedChatPreferences(
  userId: string,
  patch: PatchAdvancedChatPreferencesRequest
): Promise<AdvancedModelParams> {
  const { data, error } = await callDbFunction<unknown>(
    Prisma.sql`app_core.save_user_advanced_chat_preferences(
      p_user_id => ${userId}::uuid,
      p_patch => ${JSON.stringify(patch)}::jsonb
    )`,
    AbortSignal.timeout(TIMEOUT_MS)
  );
  if (error) throwConversationRpcError(error, '保存模型参数失败');
  return AdvancedModelParamsSchema.parse(data);
}
