// 对话页生图的读写。存储见 migration 20261222_chat_reply_images.sql、20261223_chat_image_versions.sql：
// 图片行、计费记录和免费次数只经 billing.open / settle / fail_chat_image 写，三者在同一事务里保持一致；
// 图片 id 同时是计费记录 id，重复结算不会重复扣费。所有调用 5 秒超时。

import { Prisma } from '@prisma/client';
import type { MediaBillingMode } from '@miniapp/shared';
import { callDbFunction, queryRestShapedRows } from '../../lib/db.js';

const timeout = () => AbortSignal.timeout(5_000);

/** 最坏约 200 秒：判断 20×2 ＋（写词 20 ＋ 出图 60）×2。超过这个时长只可能是进程重启丢了任务。 */
export const CHAT_IMAGE_STALE_SECONDS = 260;
const MAX_PENDING_PER_USER = 3;

export interface ChatImageRow {
  id: string;
  message_id: string;
  status: 'pending' | 'ready' | 'failed';
  storage_path: string | null;
  width: number | null;
  height: number | null;
  error_code: string | null;
  created_at: string;
  updated_at: string;
  /** 玩家上次在大图页选中它的时间 */
  shown_at: string | null;
}

export interface DrawnImageRow {
  id: string;
  /** 从哪张改来的；旧图没记，当作从前一张改来 */
  base_image_id: string | null;
  custom_text: string | null;
  prompt: string | null;
  rating: string | null;
  seed: number | null;
}

/** 画好的一张图实际怎么收的；id 就是图片 id */
export interface ChatImageCharge {
  id: string;
  billing_mode: string | null;
  charged_credits: string | number;
  free_trial_ordinal: number | null;
}

export type OpenChatImageResult =
  | { status: 'opened'; billingMode: MediaBillingMode }
  | { status: 'already_generating' }
  | { status: 'too_many' }
  | { status: 'bad_base' }
  | { status: 'insufficient'; required: number; available: number };

export type SettleChatImageStatus =
  | 'charged'
  | 'free'
  | 'already_settled'
  | 'not_pending'
  | 'insufficient'
  | 'free_trial_invalid';
const SETTLE_STATUSES = new Set<string>([
  'charged',
  'free',
  'already_settled',
  'not_pending',
  'insufficient',
  'free_trial_invalid',
]);

export interface ChatImageCard {
  name: string;
  description: string;
  personality: string;
  scenario: string;
  personaAndStyle: string;
  /** 玩家自建卡的完整设定写在这一栏，description 只是一句简介 */
  systemPrompt: string;
  firstMes: string;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

export class ChatReplyImageRepository {
  /** 会话归属由调用方先校验。按时间先后返回，最后一行就是最近一次。 */
  async listBySession(sessionId: string): Promise<ChatImageRow[]> {
    const rows = await queryRestShapedRows<ChatImageRow>(
      Prisma.sql`select id, message_id, status, storage_path, width, height, error_code, created_at,
          updated_at, shown_at
        from experience.chat_reply_images where session_id = ${sessionId}::uuid`,
      timeout()
    ).catch((error: unknown) => {
      throw new Error('查询对话图片失败', { cause: error });
    });
    return rows.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  }

  /** 图片 id 就是计费记录 id，单独查一次，不在 SQL 里跨域 JOIN。 */
  async readCharges(imageIds: string[]): Promise<Map<string, ChatImageCharge>> {
    const rows = await queryRestShapedRows<ChatImageCharge>(
      Prisma.sql`select id, billing_mode, charged_credits,
          (quote #>> '{snapshot,free_trial_ordinal}')::int as free_trial_ordinal
        from billing.usage_charges where id = any(${imageIds}::uuid[]) and kind = 'chat_image'`,
      timeout()
    ).catch((error: unknown) => {
      throw new Error('查询画图扣费记录失败', { cause: error });
    });
    return new Map(rows.map((row) => [row.id, row]));
  }

  /**
   * 这条回复是否已经被判为不能画。判断偶尔会摇摆，不能靠反复点点到通过为止；
   * 只因为玩家写的那句要求被拒的，允许换一句再试一次。
   */
  async isRefused(messageId: string): Promise<boolean> {
    const rows = await queryRestShapedRows<{ refused: boolean }>(
      Prisma.sql`select (count(*) >= 2 or coalesce(bool_or(custom_text is null), false)) as refused
        from experience.chat_reply_images
        where message_id = ${messageId}::uuid and error_code = 'chat_image_refused'`,
      timeout()
    );
    return rows[0]?.refused === true;
  }

  /** 这条回复画好过的图，按先后返回。 */
  async readDrawn(messageId: string): Promise<DrawnImageRow[]> {
    return queryRestShapedRows<DrawnImageRow>(
      Prisma.sql`select id, base_image_id, custom_text, prompt_snapshot->>'prompt' as prompt,
          prompt_snapshot->>'rating' as rating, (prompt_snapshot->>'seed')::int as seed
        from experience.chat_reply_images
        where message_id = ${messageId}::uuid and status = 'ready' order by created_at`,
      timeout()
    ).catch((error: unknown) => {
      throw new Error('读取上一张图的画面词失败', { cause: error });
    });
  }

  /** 玩家选了哪张显示在回复下面。图不是这条回复画好的就不改，返回 false。会话归属由调用方先校验。 */
  async choose(input: { sessionId: string; messageId: string; imageId: string }): Promise<boolean> {
    const rows = await queryRestShapedRows<{ id: string }>(
      Prisma.sql`update experience.chat_reply_images set shown_at = now()
        where id = ${input.imageId}::uuid and message_id = ${input.messageId}::uuid
          and session_id = ${input.sessionId}::uuid and status = 'ready' returning id`,
      timeout()
    ).catch((error: unknown) => {
      throw new Error('保存选中的图片失败', { cause: error });
    });
    return rows.length > 0;
  }

  async open(input: {
    imageId: string;
    userId: string;
    sessionId: string;
    messageId: string;
    customText: string | null;
    baseImageId: string | null;
    price: number;
    priceSnapshot: Record<string, string | number | null>;
  }): Promise<OpenChatImageResult> {
    const { data, error } = await callDbFunction<{
      status?: string;
      billing_mode?: string;
      required?: number;
      available?: number;
    }>(
      Prisma.sql`billing.open_chat_image(
        ${input.imageId}::uuid, ${input.userId}::uuid, ${input.sessionId}::uuid,
        ${input.messageId}::uuid, ${input.customText}::text, ${input.price}::numeric,
        ${JSON.stringify(input.priceSnapshot)}::jsonb, ${MAX_PENDING_PER_USER}::int,
        ${CHAT_IMAGE_STALE_SECONDS}::int, ${input.baseImageId}::uuid)`,
      timeout()
    );
    if (error)
      throw new Error(`受理画图失败（${error.code ?? 'unknown'}）`, { cause: error.cause });
    switch (data?.status) {
      case 'opened':
        return {
          status: 'opened',
          billingMode: data.billing_mode === 'free_trial' ? 'free_trial' : 'paid',
        };
      case 'already_generating':
      case 'too_many':
      case 'bad_base':
        return { status: data.status };
      case 'insufficient':
        return {
          status: 'insufficient',
          required: Number(data.required ?? 0),
          available: Number(data.available ?? 0),
        };
      default:
        throw new Error('受理画图失败：返回结果不完整');
    }
  }

  async settle(input: {
    imageId: string;
    userId: string;
    storagePath: string;
    width: number;
    height: number;
    attempts: number;
    promptSnapshot: Record<string, unknown>;
  }): Promise<SettleChatImageStatus> {
    const { data, error } = await callDbFunction<{ status?: string }>(
      Prisma.sql`billing.settle_chat_image(
        ${input.imageId}::uuid, ${input.userId}::uuid, ${input.storagePath}::text,
        ${input.width}::int, ${input.height}::int, ${input.attempts}::int,
        ${JSON.stringify(input.promptSnapshot)}::jsonb)`,
      timeout()
    );
    if (error)
      throw new Error(`画图结算失败（${error.code ?? 'unknown'}）`, { cause: error.cause });
    if (!data?.status || !SETTLE_STATUSES.has(data.status))
      throw new Error('画图结算失败：返回结果不完整');
    return data.status as SettleChatImageStatus;
  }

  /** 返回 false 表示这张已经不在画了（比如结算其实成功了），没有改动任何东西。 */
  async fail(input: {
    imageId: string;
    userId: string;
    errorCode: string;
    attempts: number;
    promptSnapshot: Record<string, unknown> | null;
  }): Promise<boolean> {
    const { data, error } = await callDbFunction<boolean>(
      Prisma.sql`billing.fail_chat_image(
        ${input.imageId}::uuid, ${input.userId}::uuid, ${input.errorCode}::text,
        ${input.attempts}::int,
        ${input.promptSnapshot ? JSON.stringify(input.promptSnapshot) : null}::jsonb)`,
      timeout()
    );
    if (error)
      throw new Error(`标记画图失败时出错（${error.code ?? 'unknown'}）`, { cause: error.cause });
    return data === true;
  }

  /** 会话绑定的角色卡内容，和聊天模型读到的是同一份。 */
  async readCard(input: {
    characterId: string;
    userId: string;
    sessionId: string;
  }): Promise<ChatImageCard> {
    const { data, error } = await callDbFunction<Record<string, unknown>>(
      Prisma.sql`app_core.read_session_character_runtime(
        p_character_id => ${input.characterId}::uuid, p_user_id => ${input.userId}::uuid,
        p_session_id => ${input.sessionId}::uuid, p_opening_only => false)`,
      timeout()
    );
    if (error || !data) throw new Error('读取角色内容失败', { cause: error?.cause });
    return {
      name: text(data.name).trim(),
      description: text(data.description).trim(),
      personality: text(data.personality).trim(),
      scenario: text(data.scenario).trim(),
      personaAndStyle: text(data.character_persona_and_style).trim(),
      systemPrompt: text(data.system_prompt).trim(),
      firstMes: text(data.first_mes).trim(),
    };
  }

  /** 这条回复之前的几轮（玩家现在能看到的版本），按先后返回。 */
  async readTurnsBefore(
    sessionId: string,
    turnIndex: number,
    limit: number
  ): Promise<{ user: string; reply: string }[]> {
    const rows = await queryRestShapedRows<{
      turn_index: number;
      user_input: string | null;
      assistant_reply: string | null;
    }>(
      Prisma.sql`select turn_index, user_input, assistant_reply
        from experience.session_chat_display
        where session_id = ${sessionId}::uuid and turn_index < ${turnIndex}::int
          and not user_deleted and not assistant_deleted
        order by turn_index desc limit ${limit}::int`,
      timeout()
    ).catch((error: unknown) => {
      throw new Error('读取前几轮对话失败', { cause: error });
    });
    return rows
      .sort((a, b) => a.turn_index - b.turn_index)
      .map((row) => ({ user: text(row.user_input), reply: text(row.assistant_reply) }));
  }
}
