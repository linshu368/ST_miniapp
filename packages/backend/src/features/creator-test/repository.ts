/**
 * 角色卡试聊的唯一写入口：把编辑页当前内容做成试聊快照，新建或续用这张卡的那一段试聊。
 * 快照与发布用同一套构建（creatorRuntime），但只进 experience.creator_test_sessions，
 * 不改服务端草稿、不动 revision / 审核 / 线上版本。
 */

import { Prisma } from '@prisma/client';
import type { CharacterDraft } from '@miniapp/shared';
import { callDbFunction } from '../../lib/db.js';
import type { ChatSessionRow } from '../../infrastructure/repositories/ChatSessionRepository.js';
import { readCardFormat } from '../advanced-chat/repository.js';
import { creatorRuntime } from '../creator/repository.js';

const RPC_TIMEOUT_MS = 8_000;

export async function openCreatorTestSession(input: {
  ownerId: string;
  characterId: string;
  draft: CharacterDraft;
  restart: boolean;
}): Promise<{ session: ChatSessionRow; created: boolean }> {
  // 试聊按简洁卡的内容做快照；高级卡用「预览作品」开一段普通对话
  if ((await readCardFormat(input.characterId)) === 'advanced')
    throw Object.assign(new Error('advanced card has no creator test'), { code: 'P0404' });
  const runtime = await creatorRuntime(input.draft);
  const presentation = {
    name: input.draft.name,
    description: input.draft.description,
    tags: input.draft.tags,
    first_mes: input.draft.opening,
  };
  const { data, error } = await callDbFunction<ChatSessionRow>(
    Prisma.sql`experience.open_creator_test_session(
      ${input.ownerId}::uuid,
      ${input.characterId}::uuid,
      ${JSON.stringify(runtime)}::jsonb,
      ${JSON.stringify(presentation)}::jsonb,
      ${input.restart}::boolean
    )`,
    AbortSignal.timeout(RPC_TIMEOUT_MS)
  );
  // SQLSTATE 原样带出（P0404 卡不可用 / 55006 正在生成），由路由翻成 HTTP 状态
  if (error) throw error;
  if (!data) throw new Error('open_creator_test_session returned empty row');
  const session = data;
  // 新建的一段 created_at 与 updated_at 同刻；续用时 updated_at 被刷新
  return { session, created: session.created_at === session.updated_at };
}
