import { Prisma } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import type { ChatSession } from '@miniapp/shared';

import { queryRestShapedRows } from '../../lib/db.js';
import { config } from '../../platform/config.js';
import { resolvePublicCreatorCoverUrls } from '../creator/covers.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CHARACTER_STORAGE_BUCKET = 'character-images';
const CREATOR_COVER_PREFIX = 'creator-cover:';

interface SummaryRow {
  id: string;
  name: string | null;
  avatar_url: string | null;
  is_advanced?: boolean;
}

function resolveStaticAvatarUrl(characterId: string, avatarUrl: string | null | undefined): string {
  if (avatarUrl && /^https?:\/\//i.test(avatarUrl)) return avatarUrl;
  if (!config.supabase.url) return '';
  return `${config.supabase.url}/storage/v1/object/public/${CHARACTER_STORAGE_BUCKET}/characters/platform_${characterId}.png`;
}

/**
 * 为会话列表批量内联角色名与头像 URL，消除 /chats 冷启动后的 20× N+1 GET /api/characters/:id 请求。
 * 异常时降级保留原列表不抛错，避免附属摘要阻断用户查看会话。
 */
export async function enrichSessionsWithCharacterSummary(
  sessions: readonly ChatSession[],
  log: FastifyBaseLogger
): Promise<ChatSession[]> {
  if (sessions.length === 0) return [];
  const characterIds = [
    ...new Set(sessions.map((s) => s.character_id).filter((id) => UUID_PATTERN.test(id))),
  ];
  const versionIds = [
    ...new Set(
      sessions
        .map((s) => s.character_version_id)
        .filter((id): id is string => typeof id === 'string' && UUID_PATTERN.test(id))
    ),
  ];
  if (characterIds.length === 0) return [...sessions];

  try {
    const [charRows, versionRows] = await Promise.all([
      queryRestShapedRows<SummaryRow>(
        Prisma.sql`select c.id, c.name, c.avatar_url,
            exists(select 1 from app_core.advanced_card_drafts d where d.character_id = c.id) as is_advanced
          from app_core.characters c where c.id = any(${characterIds}::uuid[])`,
        AbortSignal.timeout(5_000)
      ),
      versionIds.length > 0
        ? queryRestShapedRows<SummaryRow>(
            Prisma.sql`select id, presentation->>'name' as name, presentation->>'avatar_url' as avatar_url from app_core.character_versions where id = any(${versionIds}::uuid[])`,
            AbortSignal.timeout(5_000)
          )
        : Promise.resolve<SummaryRow[]>([]),
    ]);

    const charsById = new Map(charRows.map((row) => [row.id, row]));
    const versionsById = new Map(versionRows.map((row) => [row.id, row]));
    const coverIds: string[] = [];
    for (const row of [...charRows, ...versionRows]) {
      if (row.avatar_url?.startsWith(CREATOR_COVER_PREFIX)) {
        coverIds.push(row.avatar_url.slice(CREATOR_COVER_PREFIX.length));
      }
    }
    const signedCovers =
      coverIds.length > 0
        ? await resolvePublicCreatorCoverUrls(coverIds, log)
        : new Map<string, string>();

    return sessions.map((session) => {
      const version = session.character_version_id
        ? versionsById.get(session.character_version_id)
        : undefined;
      const base = charsById.get(session.character_id);
      const rawName = version?.name ?? base?.name ?? null;
      const rawAvatar = version?.avatar_url ?? base?.avatar_url ?? null;
      const resolvedAvatar = !rawAvatar
        ? base
          ? resolveStaticAvatarUrl(session.character_id, null)
          : null
        : rawAvatar.startsWith(CREATOR_COVER_PREFIX)
          ? (signedCovers.get(rawAvatar.slice(CREATOR_COVER_PREFIX.length)) ?? null)
          : resolveStaticAvatarUrl(session.character_id, rawAvatar);

      return {
        ...session,
        ...(base?.is_advanced ? { card_format: 'advanced' as const } : {}),
        character_name: rawName,
        character_avatar_url: resolvedAvatar || null,
      };
    });
  } catch (err) {
    log.warn(
      { err, event: 'conversations.character_summary.degraded', session_count: sessions.length },
      '批量补充会话角色摘要失败，已降级返回基础列表'
    );
    return [...sessions];
  }
}
