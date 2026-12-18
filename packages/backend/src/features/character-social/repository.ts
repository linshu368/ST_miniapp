import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type {
  CharacterComment,
  CharacterSocial,
  GetCharacterCommentsData,
  GetCharacterSocialsData,
  ReportCharacterComment,
} from '@miniapp/shared';
import { queryRestShapedRows, toDbFunctionError } from '../../lib/db.js';
import { canUseCharacter } from '../creator/access.js';
import { getDomainDb } from '../../lib/supabase.js';

const TIMEOUT_MS = 5000;
const PAGE_SIZE = 20;
const COLUMNS = 'id,user_id,body,created_at';
interface CommentRow {
  id: string;
  user_id: string;
  body: string;
  created_at: string;
  /** 心愿悬赏分配时许愿人写的评价；只有评论列表读它，其余入口按 false。 */
  is_wish_owner_review?: boolean;
}
export interface CharacterCommentCursor {
  at: string;
  id: string;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function decodeCharacterCommentCursor(value: string): CharacterCommentCursor | null {
  if (value.length > 200 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || !('at' in parsed) || !('id' in parsed))
      return null;
    const { at, id } = parsed;
    if (
      typeof at !== 'string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(at) ||
      !Number.isFinite(Date.parse(at)) ||
      typeof id !== 'string' ||
      !UUID.test(id)
    )
      return null;
    return { at, id };
  } catch {
    return null;
  }
}

export function toCharacterComment(row: CommentRow, viewerId: string): CharacterComment {
  return {
    id: row.id,
    author: `同好 ${createHash('sha256').update(`character-comment:${row.user_id}`).digest('hex').slice(0, 8)}`,
    is_mine: row.user_id === viewerId,
    is_wish_owner_review: row.is_wish_owner_review === true,
    body: row.body,
    created_at: row.created_at,
  };
}

/** Public character interactions; favorites keep their existing authoritative relationship. */
export class CharacterSocialRepository {
  private get db() {
    return getDomainDb('features');
  }

  async exists(id: string, userId: string) {
    return canUseCharacter(userId, id);
  }

  async socials(ids: string[], userId: string): Promise<GetCharacterSocialsData['socials']> {
    try {
      // features.get_character_socials 为 RETURNS TABLE，走直连 Postgres 消除高频列表社交互动的 Cloudflare RTT。
      return await queryRestShapedRows<GetCharacterSocialsData['socials'][number]>(
        Prisma.sql`
          select * from features.get_character_socials(
            p_character_ids => ${ids}::uuid[],
            p_user_id => ${userId}::uuid
          )
        `,
        AbortSignal.timeout(TIMEOUT_MS)
      );
    } catch (cause) {
      throw toDbFunctionError(cause);
    }
  }

  async social(id: string, userId: string): Promise<CharacterSocial> {
    const rows = await this.socials([id], userId);
    const row = rows[0];
    if (!row) throw Object.assign(new Error('Character unavailable'), { code: 'P0404' });
    return {
      liked: row.liked,
      like_count: row.like_count,
      favorite_count: row.favorite_count,
      comment_count: row.comment_count,
    };
  }

  async setLike(id: string, userId: string, liked: boolean): Promise<CharacterSocial> {
    let rows: CharacterSocial[];
    try {
      rows = await queryRestShapedRows<CharacterSocial>(
        Prisma.sql`
          select * from features.set_character_like(
            p_character_id => ${id}::uuid,
            p_user_id => ${userId}::uuid,
            p_liked => ${liked}::boolean
          )
        `,
        AbortSignal.timeout(TIMEOUT_MS)
      );
    } catch (cause) {
      throw toDbFunctionError(cause);
    }
    const row = rows[0];
    if (!row) throw Object.assign(new Error('Character unavailable'), { code: 'P0404' });
    return {
      liked: row.liked,
      like_count: row.like_count,
      favorite_count: row.favorite_count,
      comment_count: row.comment_count,
    };
  }

  async comments(
    id: string,
    userId: string,
    cursor: CharacterCommentCursor | null
  ): Promise<GetCharacterCommentsData> {
    const cursorFilter = cursor
      ? Prisma.sql`and (created_at < ${cursor.at}::timestamptz or (created_at = ${cursor.at}::timestamptz and id < ${cursor.id}::uuid))`
      : Prisma.empty;
    let rows: CommentRow[];
    try {
      rows = await queryRestShapedRows<CommentRow>(
        Prisma.sql`
          select ${Prisma.raw(COLUMNS)},
            exists (
              select 1 from features.character_wish_responses r
              where r.review_comment_id = c.id
            ) as is_wish_owner_review
          from features.character_comments c
          where character_id = ${id}::uuid
            and deleted_at is null
            ${cursorFilter}
          order by created_at desc, id desc
          limit ${PAGE_SIZE + 1}
        `,
        AbortSignal.timeout(TIMEOUT_MS)
      );
    } catch (cause) {
      throw toDbFunctionError(cause);
    }
    const visible = rows.slice(0, PAGE_SIZE);
    const last = visible.at(-1);
    return {
      comments: visible.map((row) => toCharacterComment(row, userId)),
      next_cursor:
        rows.length > PAGE_SIZE && last
          ? Buffer.from(JSON.stringify({ at: last.created_at, id: last.id })).toString('base64url')
          : null,
    };
  }

  async createComment(
    characterId: string,
    userId: string,
    id: string,
    body: string
  ): Promise<CharacterComment> {
    const result = await this.db
      .rpc('create_character_comment', {
        p_id: id,
        p_character_id: characterId,
        p_user_id: userId,
        p_body: body,
      })
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS))
      .single();
    if (result.error) throw result.error;
    return toCharacterComment(result.data as CommentRow, userId);
  }

  async deleteComment(characterId: string, userId: string, id: string) {
    const result = await this.db
      .rpc('delete_character_comment', { p_id: id, p_character_id: characterId, p_user_id: userId })
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (result.error) throw result.error;
  }

  async reportComment(
    characterId: string,
    userId: string,
    id: string,
    reason: ReportCharacterComment['reason']
  ) {
    const result = await this.db
      .rpc('report_character_comment', {
        p_id: id,
        p_character_id: characterId,
        p_user_id: userId,
        p_reason: reason,
      })
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (result.error) throw result.error;
  }
}
