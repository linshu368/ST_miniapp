'use client';

import { useMemo } from 'react';
import type { CharacterSummary, ChatSession } from '@miniapp/shared';
import { useCharacterQuery, useCachedLobbyCharacters } from '@/lib/api/characters';
import { useEntryEnrichReady } from '@/lib/entry-phase';

export type LobbySummaryLookup =
  | { status: 'pending' }
  | { status: 'ready'; byId: ReadonlyMap<string, CharacterSummary>; canFetchDetails: boolean }
  | { status: 'unavailable' };

/**
 * 只订阅已有公开摘要，不为给历史行补名字而下载整个大厅。
 * 缺失摘要在P0结算后走normal补齐，避免重现N个critical详情请求（ST-MINIAPP-1Y）。
 */
export function useLobbySummaryLookup(): LobbySummaryLookup {
  const characters = useCachedLobbyCharacters()?.characters;
  const canFetchDetails = useEntryEnrichReady();
  return useMemo<LobbySummaryLookup>(() => {
    if (characters)
      return { status: 'ready', byId: new Map(characters.map((c) => [c.id, c])), canFetchDetails };
    return canFetchDetails ? { status: 'unavailable' } : { status: 'pending' };
  }, [characters, canFetchDetails]);
}

export function useSessionCharacter(session: ChatSession, lookup: LobbySummaryLookup) {
  // 新后端已在列表接口内联返回 character_name / character_avatar_url（含已删除角色显式 null），
  // 命中时彻底跳过 GET /api/characters/:id，消除 /chats 冷启动后的 20× N+1 风暴与 4xx。
  const hasInlineSummary = session.character_name !== undefined;
  const inlineSummary = useMemo(
    () =>
      hasInlineSummary && session.character_name
        ? {
            id: session.character_id,
            name: session.character_name,
            avatar_url: session.character_avatar_url ?? '',
          }
        : undefined,
    [hasInlineSummary, session.character_id, session.character_name, session.character_avatar_url]
  );
  const summary =
    inlineSummary ??
    (!hasInlineSummary && lookup.status === 'ready' && !session.character_version_id
      ? lookup.byId.get(session.character_id)
      : undefined);
  // 缓存可立即展示；仅旧后端未返回内联摘要时，才在 enrich 后走 normal 补缺。
  const { data } = useCharacterQuery(session.character_id, {
    enabled:
      !hasInlineSummary &&
      !summary &&
      (lookup.status === 'unavailable' || (lookup.status === 'ready' && lookup.canFetchDetails)),
    sessionId: session.id,
    queuePriority: 'background',
    staleTime: 60_000,
  });
  return summary ?? data?.character;
}
