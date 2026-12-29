/**
 * [EXP: 2026-12-29-direct-room] 新用户首次打开直接进入高转化角色卡的对话页（跳过广场）。
 *
 * - 触发点与 Control 相同：GET /api/users/onboarding 里、仍是 0 轮的新用户才入组（persist: true），
 *   Control / Treatment 在同一点落库，分流比例不受实验组跳转行为影响；
 * - Treatment 返回 direct_room.character_id，由前端在首次进入广场时跳转一次（见 use-direct-room.ts）；
 * - 落地卡从池里按用户 ID 确定性取一张（便于事后用首会话角色 ID 还原，不另存字段）；
 * - 任何读取失败 / 配置缺失一律返回 null（fail-open：用户照常看到广场）。
 */
import { createHash } from 'node:crypto';
import {
  DirectRoomExperimentParamsSchema,
  EXP_DIRECT_ROOM_20261229_KEY,
  type DirectRoomExperimentParams,
} from '@miniapp/shared';
import { resolveExperiment, type ResolvedExperiment } from '../../platform/experiments.js';

type DirectRoomResolver = (
  userId: string,
  experimentKey: string,
  paramsSchema: typeof DirectRoomExperimentParamsSchema,
  options?: { persist?: boolean }
) => Promise<ResolvedExperiment<DirectRoomExperimentParams> | null>;

export function pickDirectRoomCard(userId: string, characterIds: readonly string[]): string {
  const digest = createHash('sha256')
    .update(`${EXP_DIRECT_ROOM_20261229_KEY}:card:${userId}`)
    .digest();
  return characterIds[digest.readUInt32BE(0) % characterIds.length]!;
}

export async function resolveDirectRoom(
  userId: string,
  rounds: number,
  resolver: DirectRoomResolver = resolveExperiment
): Promise<{ character_id: string } | null> {
  // 只对「还没聊过」的新用户入组；已经聊过的用户首屏路径不该被改
  if (!userId || rounds !== 0) return null;
  try {
    const resolved = await resolver(
      userId,
      EXP_DIRECT_ROOM_20261229_KEY,
      DirectRoomExperimentParamsSchema,
      {
        persist: true,
      }
    );
    if (!resolved || resolved.params.enabled !== true) return null;
    const pool = resolved.params.character_ids;
    if (!pool || pool.length === 0) return null;
    return { character_id: pickDirectRoomCard(userId, pool) };
  } catch {
    return null;
  }
}
