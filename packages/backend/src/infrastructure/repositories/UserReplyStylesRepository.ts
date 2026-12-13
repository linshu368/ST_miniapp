import { Prisma } from '@prisma/client';
import { MAX_CUSTOM_REPLY_STYLES, type CustomReplyStyle } from '@miniapp/shared';
import { queryRestShapedRows } from '../../lib/db.js';
import { getDomainDb } from '../../lib/supabase.js';

const TABLE = 'user_reply_styles';
const COLUMNS = 'id, name, instructions, is_enabled';
const TIMEOUT_MS = 5_000;

interface UserReplyStyleRow {
  id: string;
  name: string;
  instructions: string;
  is_enabled: boolean;
}

export type UserReplyStyleErrorCode = 'limit_reached' | 'not_found';

export class UserReplyStyleError extends Error {
  constructor(
    readonly code: UserReplyStyleErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'UserReplyStyleError';
  }
}

function toStyle(row: UserReplyStyleRow): CustomReplyStyle {
  return { id: row.id, name: row.name, instructions: row.instructions, enabled: row.is_enabled };
}

/**
 * 用户自己加的回复风格（app_core.user_reply_styles）的唯一写入方。
 * 删除只打 deleted_at：不再显示、不再喂给模型、不占名额，记录留着统计用户想要什么。
 */
export class UserReplyStylesRepository {
  private readonly db = getDomainDb('app_core');

  /**
   * 在用的标签，按创建先后。每轮生成准备阶段也读它，所以走直连（见 lib/db.ts）；
   * signal 由调用方给，和同一轮的偏好读取共用一个截止时间。
   */
  async listActive(
    userId: string,
    signal: AbortSignal = AbortSignal.timeout(TIMEOUT_MS)
  ): Promise<CustomReplyStyle[]> {
    const rows = await queryRestShapedRows<UserReplyStyleRow>(
      Prisma.sql`select ${Prisma.raw(COLUMNS)} from app_core.user_reply_styles
        where user_id = ${userId}::uuid and deleted_at is null
        order by created_at, id
        limit ${MAX_CUSTOM_REPLY_STYLES}`,
      signal
    );
    return rows.map(toStyle);
  }

  /** 上限由数据库函数按人加锁后判断，两个请求同时提交也不会超过 5 个。 */
  async create(userId: string, name: string, instructions: string): Promise<CustomReplyStyle> {
    const { data, error } = await this.db
      .rpc('create_user_reply_style', {
        p_user_id: userId,
        p_name: name,
        p_instructions: instructions,
      })
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error?.code === 'P0409') {
      throw new UserReplyStyleError('limit_reached', `最多 ${MAX_CUSTOM_REPLY_STYLES} 个`);
    }
    if (error) throw new Error(`新建回复风格失败：${error.message}`, { cause: error });
    if (!data) throw new Error('新建回复风格失败：没有返回记录');
    return toStyle(data as UserReplyStyleRow);
  }

  async update(
    userId: string,
    id: string,
    patch: { name?: string; instructions?: string; is_enabled?: boolean }
  ): Promise<CustomReplyStyle> {
    const { data, error } = await this.db
      .from(TABLE)
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('user_id', userId)
      .is('deleted_at', null)
      .select(COLUMNS)
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS))
      .maybeSingle();
    if (error) throw new Error(`修改回复风格失败：${error.message}`, { cause: error });
    if (!data) throw new UserReplyStyleError('not_found', '这个标签不存在');
    return toStyle(data as UserReplyStyleRow);
  }

  async softDelete(userId: string, id: string): Promise<void> {
    const now = new Date().toISOString();
    const { data, error } = await this.db
      .from(TABLE)
      .update({ deleted_at: now, updated_at: now })
      .eq('id', id)
      .eq('user_id', userId)
      .is('deleted_at', null)
      .select('id')
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS))
      .maybeSingle();
    if (error) throw new Error(`删除回复风格失败：${error.message}`, { cause: error });
    if (!data) throw new UserReplyStyleError('not_found', '这个标签不存在');
  }
}
