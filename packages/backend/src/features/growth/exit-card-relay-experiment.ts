/**
 * [EXP: stage3-2026-12-29-exit-card-relay] 阶段 3 首卡退出轻换卡接力实验。
 *
 * 设计要点：
 * - 预检（prepareExitCardRelay）在首卡满 3 轮时静默调用，使用 persist=false 预览分组，不提前污染入组；
 * - 仅当用户为 Telegram 原生身份、尚未触发过本标记、历史仅聊过当前这 1 张卡时返回 eligible=true；
 * - 真正点击返回离开（3–25 轮）时由 recordExitCardRelayEvent(action='triggered') 对称落入
 *   analytics.experiment_assignments（Control 与 Treatment 同一时刻入组）并写入一次性 user_marks。
 */
import type { FastifyBaseLogger } from 'fastify';
import { Prisma } from '@prisma/client';
import {
  DEFAULT_EXIT_CARD_RELAY_CHARACTER_IDS,
  EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY,
  ExitCardRelayExperimentParamsSchema,
  type ExitCardRelayEventAction,
  type ExitCardRelayExperimentParams,
  type ExitRelayCardSummary,
  type PrepareExitCardRelayData,
  type RecordExitCardRelayEventData,
} from '@miniapp/shared';
import { prisma } from '../../lib/db.js';
import {
  USER_MARK_KEYS,
  UserMarksRepository,
} from '../../infrastructure/repositories/UserMarksRepository.js';
import { resolveExperiment, type ResolvedExperiment } from '../../platform/experiments.js';
import { resolvePublicCharacterAvatarUrls } from '../../routes/characters.js';

const DEFAULT_MIN_TURNS = 3;
const DEFAULT_MAX_TURNS = 25;
const DEFAULT_DISPLAY_COUNT = 3;
const QUERY_TIMEOUT_MS = 2_500;

interface RawRelayCardRow {
  id: string;
  name: string;
  avatar_url: string;
  tags: unknown;
}

export type ExitCardRelayResolver = (
  userId: string,
  experimentKey: string,
  paramsSchema: typeof ExitCardRelayExperimentParamsSchema,
  options?: { persist?: boolean }
) => Promise<ResolvedExperiment<ExitCardRelayExperimentParams> | null>;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function queryPlayedCharacterIds(userId: string): Promise<string[]> {
  const rows = await withTimeout(
    prisma.$queryRaw<Array<{ character_id: string }>>`
      SELECT DISTINCT h.character_id::text AS character_id
      FROM experience.chat_history h
      WHERE h.user_id = ${userId}::uuid
        AND h.status = 'success'
        AND h.character_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM experience.chat_sessions ts
          WHERE ts.id = h.session_id AND ts.creator_test
        )
        AND NOT EXISTS (
          SELECT 1 FROM experience.continuation_seed_sessions seed
          WHERE seed.session_id = h.session_id
        )
      LIMIT 2
    `,
    QUERY_TIMEOUT_MS,
    'exit-card-relay played characters'
  );
  return rows.map((row) => row.character_id);
}

function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
    .slice(0, 2);
}

async function loadRelayCards(
  poolIds: readonly string[],
  currentCharacterId: string,
  displayCount: number,
  log: FastifyBaseLogger
): Promise<ExitRelayCardSummary[]> {
  const filteredIds = poolIds.filter((id) => id !== currentCharacterId);
  if (filteredIds.length === 0) return [];

  const rows = await withTimeout(
    prisma.$queryRaw<RawRelayCardRow[]>(
      Prisma.sql`
        SELECT
          c.id::text AS id,
          c.name,
          coalesce(c.avatar_url, '') AS avatar_url,
          c.tags
        FROM app_core.characters c
        JOIN app_core.character_listings cl
          ON cl.character_id = c.id
         AND cl.enabled = true
         AND cl.archived_at IS NULL
        WHERE c.id::text IN (${Prisma.join(filteredIds)})
      `
    ),
    QUERY_TIMEOUT_MS,
    'exit-card-relay candidate cards'
  );

  const byId = new Map(rows.map((row) => [row.id, row]));
  const ordered = filteredIds
    .map((id) => byId.get(id))
    .filter((row): row is RawRelayCardRow => Boolean(row))
    .slice(0, displayCount);
  if (ordered.length === 0) return [];

  const resolvedAvatars = await resolvePublicCharacterAvatarUrls(ordered, log);
  return ordered.map((row) => ({
    id: row.id,
    name: row.name.trim(),
    avatar_url: resolvedAvatars.get(row.id) ?? row.avatar_url,
    tags: normalizeTags(row.tags),
  }));
}

function ineligibleResult(
  minTurns = DEFAULT_MIN_TURNS,
  maxTurns = DEFAULT_MAX_TURNS
): PrepareExitCardRelayData {
  return {
    eligible: false,
    variant: null,
    min_turns: minTurns,
    max_turns: maxTurns,
    cards: [],
  };
}

export interface ExitCardRelayDeps {
  resolver?: ExitCardRelayResolver;
  hasTriggeredMark?: (userId: string) => Promise<boolean>;
  touchTriggeredMark?: (userId: string) => Promise<void>;
  getPlayedCharacterIds?: (userId: string) => Promise<string[]>;
  getRelayCards?: typeof loadRelayCards;
}

const defaultMarksRepo = new UserMarksRepository();

export async function prepareExitCardRelay(
  input: {
    userId: string;
    currentCharacterId: string;
    isTelegramNative: boolean;
    log: FastifyBaseLogger;
  },
  deps: ExitCardRelayDeps = {}
): Promise<PrepareExitCardRelayData> {
  if (!input.isTelegramNative || !input.userId) return ineligibleResult();

  const resolver = deps.resolver ?? resolveExperiment;
  const preview = await resolver(
    input.userId,
    EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY,
    ExitCardRelayExperimentParamsSchema,
    { persist: false }
  );
  if (!preview) return ineligibleResult();

  const minTurns = preview.params.min_turns ?? DEFAULT_MIN_TURNS;
  const maxTurns = Math.max(minTurns, preview.params.max_turns ?? DEFAULT_MAX_TURNS);

  const hasTriggered =
    deps.hasTriggeredMark ??
    (async (uid: string) => {
      const mark = await defaultMarksRepo.readOne(uid, USER_MARK_KEYS.exitCardRelayTriggered);
      return (mark?.count ?? 0) > 0;
    });
  if (await hasTriggered(input.userId)) return ineligibleResult(minTurns, maxTurns);

  const played = await (deps.getPlayedCharacterIds ?? queryPlayedCharacterIds)(input.userId);
  if (played.length !== 1 || played[0] !== input.currentCharacterId) {
    return ineligibleResult(minTurns, maxTurns);
  }

  if (preview.variant !== 'treatment' || preview.params.enabled !== true) {
    return {
      eligible: true,
      variant: 'control',
      min_turns: minTurns,
      max_turns: maxTurns,
      cards: [],
    };
  }

  const pool =
    preview.params.character_ids && preview.params.character_ids.length > 0
      ? preview.params.character_ids
      : DEFAULT_EXIT_CARD_RELAY_CHARACTER_IDS;
  const displayCount = preview.params.display_count ?? DEFAULT_DISPLAY_COUNT;
  const cards = await (deps.getRelayCards ?? loadRelayCards)(
    pool,
    input.currentCharacterId,
    displayCount,
    input.log
  );
  if (cards.length === 0) return ineligibleResult(minTurns, maxTurns);

  return {
    eligible: true,
    variant: 'treatment',
    min_turns: minTurns,
    max_turns: maxTurns,
    cards,
  };
}

export async function recordExitCardRelayEvent(
  input: {
    userId: string;
    isTelegramNative: boolean;
    action: ExitCardRelayEventAction;
  },
  deps: ExitCardRelayDeps = {}
): Promise<RecordExitCardRelayEventData> {
  if (!input.isTelegramNative || !input.userId) {
    return { recorded: false, variant: null };
  }

  const resolver = deps.resolver ?? resolveExperiment;
  if (input.action === 'triggered') {
    const resolved = await resolver(
      input.userId,
      EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY,
      ExitCardRelayExperimentParamsSchema,
      { persist: true }
    );
    if (!resolved) return { recorded: false, variant: null };

    const touchMark =
      deps.touchTriggeredMark ??
      ((uid: string) => defaultMarksRepo.touch(uid, USER_MARK_KEYS.exitCardRelayTriggered));
    await touchMark(input.userId);
    return { recorded: true, variant: resolved.variant };
  }

  const preview = await resolver(
    input.userId,
    EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY,
    ExitCardRelayExperimentParamsSchema,
    { persist: false }
  );
  return { recorded: true, variant: preview?.variant ?? null };
}
