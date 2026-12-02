/**
 * 小说用户状态与正文读写（Prisma，postgres 角色；表上 RLS 只防 API 直连）。
 *
 * - 喜欢 = 收藏：显式布尔目标，INSERT … ON CONFLICT DO NOTHING / DELETE，重试无副作用；
 *   返回是否真的改变，供目录快照修正计数。
 * - 进度：(user, novel) 主键 upsert，最后写入为准。
 * - 每个查询 5s 上限：超时按失败处理，不重试（调用方返回 503）。
 */
import { prisma } from '../../lib/db.js';
import { withDeadline } from './catalog.js';

const QUERY_MS = 5_000;

export interface ProgressRow {
  novel_id: string;
  chapter_no: number;
  position: number;
  updated_at: Date;
}

export interface UserNovelState {
  liked: Set<string>;
  progress: Map<string, ProgressRow>;
}

export class NovelRepository {
  /** 列表要用：本人喜欢过和读过的全部小说（用于爱心状态与推荐降权） */
  async userState(userId: string): Promise<UserNovelState> {
    const [likes, progress] = await withDeadline(
      Promise.all([
        prisma.$queryRaw<Array<{ novel_id: string }>>`
          SELECT novel_id::text AS novel_id FROM features.novel_likes WHERE user_id = ${userId}::uuid`,
        prisma.$queryRaw<ProgressRow[]>`
          SELECT novel_id::text AS novel_id, chapter_no, position::float8 AS position, updated_at
            FROM features.novel_reading_progress WHERE user_id = ${userId}::uuid`,
      ]),
      QUERY_MS,
      'novel user state'
    );
    return {
      liked: new Set(likes.map((row) => row.novel_id)),
      progress: new Map(progress.map((row) => [row.novel_id, row])),
    };
  }

  async novelState(userId: string, novelId: string) {
    const [liked, progress] = await withDeadline(
      Promise.all([
        prisma.$queryRaw<Array<{ one: number }>>`
          SELECT 1 AS one FROM features.novel_likes
           WHERE novel_id = ${novelId}::uuid AND user_id = ${userId}::uuid`,
        prisma.$queryRaw<ProgressRow[]>`
          SELECT novel_id::text AS novel_id, chapter_no, position::float8 AS position, updated_at
            FROM features.novel_reading_progress
           WHERE user_id = ${userId}::uuid AND novel_id = ${novelId}::uuid`,
      ]),
      QUERY_MS,
      'novel state'
    );
    return { liked: liked.length > 0, progress: progress[0] ?? null };
  }

  async chapterBody(novelId: string, chapterNo: number): Promise<string | null> {
    const rows = await withDeadline(
      prisma.$queryRaw<Array<{ body: string }>>`
        SELECT body FROM app_core.novel_chapters
         WHERE novel_id = ${novelId}::uuid AND chapter_no = ${chapterNo}`,
      QUERY_MS,
      'novel chapter'
    );
    return rows[0]?.body ?? null;
  }

  /** 返回这次是否真的改变了状态（重复请求为 false） */
  async setLike(userId: string, novelId: string, liked: boolean): Promise<boolean> {
    const changed = await withDeadline(
      liked
        ? prisma.$executeRaw`
            INSERT INTO features.novel_likes (novel_id, user_id)
            VALUES (${novelId}::uuid, ${userId}::uuid) ON CONFLICT DO NOTHING`
        : prisma.$executeRaw`
            DELETE FROM features.novel_likes
             WHERE novel_id = ${novelId}::uuid AND user_id = ${userId}::uuid`,
      QUERY_MS,
      'novel like'
    );
    return changed > 0;
  }

  async setProgress(userId: string, novelId: string, chapterNo: number, position: number) {
    await withDeadline(
      prisma.$executeRaw`
        INSERT INTO features.novel_reading_progress (user_id, novel_id, chapter_no, position, updated_at)
        VALUES (${userId}::uuid, ${novelId}::uuid, ${chapterNo}, ${position}, now())
        ON CONFLICT (user_id, novel_id) DO UPDATE
          SET chapter_no = EXCLUDED.chapter_no, position = EXCLUDED.position, updated_at = now()`,
      QUERY_MS,
      'novel progress'
    );
  }

  /** 收藏 › 小说：按喜欢时间倒序取一页（多取一条判断是否还有下一页） */
  async likedPage(userId: string, offset: number, limit: number): Promise<string[]> {
    const rows = await withDeadline(
      prisma.$queryRaw<Array<{ novel_id: string }>>`
        SELECT novel_id::text AS novel_id FROM features.novel_likes
         WHERE user_id = ${userId}::uuid
         ORDER BY created_at DESC, novel_id
         OFFSET ${offset} LIMIT ${limit + 1}`,
      QUERY_MS,
      'novel liked page'
    );
    return rows.map((row) => row.novel_id);
  }
}
