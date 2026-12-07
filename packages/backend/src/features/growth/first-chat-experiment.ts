/**
 * [EXP: 2026-12-07-starter-chips] 新用户首聊纯破冰词实验（仅保留 1A，取消 1B 大厅 3 卡横条）：
 *
 * - 1A：对话页前 3 轮（无内置选项时）给出 3 条贴合当前场景的一键剧情推进胶囊（有界内存缓存，3.5s 超时 fail-open）；
 * - 1B 默认关闭（quick_card_count = 0），广场保持原生基线引导。
 */
import {
  EXP_STARTER_CHIPS_20261207_KEY,
  FirstChatExperimentParamsSchema,
  type FirstChatExperimentParams,
  type FirstChatMode,
  type OnboardingStarterCard,
} from '@miniapp/shared';
import { prisma } from '../../lib/db.js';
import { createLogger } from '../../lib/logger.js';
import { config } from '../../platform/config.js';
import { resolveExperiment, type ResolvedExperiment } from '../../platform/experiments.js';
import { resolveCreatorCoverUrl } from '../creator/covers.js';
import { forwardToUpstream, resolveProviderUpstream } from '../generation/upstream.js';

const STARTER_CARDS_TTL_MS = 5 * 60_000;
const STARTER_CHIPS_TTL_MS = 30 * 60_000;
const STARTER_CHIPS_MAX_CACHE = 400;
const STARTER_CHIPS_TIMEOUT_MS = 3_500;
const STARTER_CHIPS_MODEL_ID = 'deepseek/deepseek-v4.1-flash-1017';
const DEFAULT_MAX_STARTER_TURNS = 3;
const DEFAULT_QUICK_CARD_COUNT = 0;
const CHARACTER_STORAGE_BUCKET = process.env.CHARACTER_STORAGE_BUCKET || 'character-assets';

export const FALLBACK_STARTER_CHIPS: readonly string[] = [
  '走近一步，盯着她的眼睛轻声反问',
  '挑眉轻笑，顺着她的话继续试探',
  '打量四周局势，不动声色地回应她',
];

const CHIPS_SYSTEM_PROMPT = `你是中文角色扮演对话引导助手。
根据当前角色名与最新一段角色剧情，为玩家生成 3 条「可直接点击发送」的中文行动或对话回应。
要求：
1. 紧扣当前画面、人物关系与未决张力，不要空泛套话；
2. 3 条风格各异：1 条主动靠近/推进剧情，1 条调侃试探/拉扯张力，1 条克制观察/反客为主；
3. 每条 10–24 个汉字，第一人称自然动作或带「」的短台词，不要加序号或解释；
4. 只输出严格 JSON：{"chips":["...","...","..."]}。`;

export interface FirstChatExperimentAssignment {
  mode: FirstChatMode;
  maxStarterTurns: number;
  quickCardCount: number;
}

type FirstChatResolver = (
  userId: string,
  experimentKey: string,
  paramsSchema: typeof FirstChatExperimentParamsSchema,
  options?: { persist?: boolean }
) => Promise<ResolvedExperiment<FirstChatExperimentParams> | null>;

export async function resolveFirstChatExperiment(
  userId: string | undefined,
  eligible: boolean,
  resolver: FirstChatResolver = resolveExperiment
): Promise<FirstChatExperimentAssignment> {
  if (!eligible || !userId) {
    return {
      mode: 'baseline',
      maxStarterTurns: DEFAULT_MAX_STARTER_TURNS,
      quickCardCount: DEFAULT_QUICK_CARD_COUNT,
    };
  }
  try {
    const resolved = await resolver(
      userId,
      EXP_STARTER_CHIPS_20261207_KEY,
      FirstChatExperimentParamsSchema,
      { persist: true }
    );
    // 1A 破冰词已验证显著正向，默认对所有符合条件的新用户开启（前 3 轮基准）；仅显式配 baseline 时关闭
    const mode: FirstChatMode = resolved?.params.mode === 'baseline' ? 'baseline' : 'icebreaker';
    return {
      mode,
      maxStarterTurns: resolved?.params.max_starter_turns ?? DEFAULT_MAX_STARTER_TURNS,
      quickCardCount: resolved?.params.quick_card_count ?? DEFAULT_QUICK_CARD_COUNT,
    };
  } catch {
    return {
      mode: 'icebreaker',
      maxStarterTurns: DEFAULT_MAX_STARTER_TURNS,
      quickCardCount: DEFAULT_QUICK_CARD_COUNT,
    };
  }
}

/** 从角色简介中提炼干净的一句话钩子（去掉「角色卡简介」标题和多余 Markdown）。 */
export function extractStarterTagline(description: string | null | undefined): string {
  if (!description) return '';
  const lines = description
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/^[*#>\-\s]+|[*]+$/g, '').trim())
    .filter((line) => line.length > 0 && !/^(角色卡简介|简介|背景简介|人物简介)[:：]?$/.test(line));
  const picked = lines[0] ?? '';
  return picked.length > 34 ? `${picked.slice(0, 33)}…` : picked;
}

function resolvePublicAvatarUrl(characterId: string, rawUrl: string | null): string | null {
  const trimmed = rawUrl?.trim();
  if (trimmed && !trimmed.startsWith('creator-cover:')) return trimmed;
  if (!config.supabase.url) return null;
  return `${config.supabase.url}/storage/v1/object/public/${CHARACTER_STORAGE_BUCKET}/characters/platform_${characterId}.png`;
}

type StarterCardRow = {
  id: string;
  name: string;
  avatar_url: string | null;
  description: string | null;
};

let starterCardsCache: { at: number; items: OnboardingStarterCard[] } | null = null;
let starterCardsInflight: Promise<OnboardingStarterCard[]> | null = null;

async function fetchTopStarterCards(limit: number): Promise<OnboardingStarterCard[]> {
  const rows = await prisma.$queryRaw<StarterCardRow[]>`
    SELECT c.id, c.name, c.avatar_url, c.description
    FROM app_core.characters c
    JOIN app_core.character_listings l ON l.character_id = c.id
    LEFT JOIN features.lobby_ranking_scores rs ON rs.character_id = c.id
    WHERE NOT c.is_test
      AND app_core.can_discover_character(c.id)
    ORDER BY rs.score DESC NULLS LAST, l.sort_order ASC, c.created_at DESC
    LIMIT ${limit}
  `;
  const cards = await Promise.all(
    rows.map(async (row) => {
      let avatarUrl: string | null = null;
      if (row.avatar_url?.startsWith('creator-cover:')) {
        avatarUrl =
          (await resolveCreatorCoverUrl(row.avatar_url.slice('creator-cover:'.length))) ?? null;
      } else {
        avatarUrl = resolvePublicAvatarUrl(row.id, row.avatar_url);
      }
      return {
        id: row.id,
        name: row.name.trim(),
        avatar_url: avatarUrl,
        tagline: extractStarterTagline(row.description),
      };
    })
  );
  return cards.filter((card) => card.name.length > 0);
}

export async function loadStarterCards(
  limit = DEFAULT_QUICK_CARD_COUNT
): Promise<OnboardingStarterCard[]> {
  const safeLimit = Math.max(1, Math.min(6, Math.floor(limit)));
  if (starterCardsCache && Date.now() - starterCardsCache.at < STARTER_CARDS_TTL_MS) {
    return starterCardsCache.items.slice(0, safeLimit);
  }
  if (!starterCardsInflight) {
    starterCardsInflight = fetchTopStarterCards(6)
      .then((items) => {
        starterCardsCache = { at: Date.now(), items };
        return items;
      })
      .catch((err) => {
        createLogger('growth').sys.warn(
          { err, event: 'growth.first_chat.starter_cards_failed' },
          '读取首聊推荐角色失败，本次降级为原版引导'
        );
        return starterCardsCache?.items ?? [];
      })
      .finally(() => {
        starterCardsInflight = null;
      });
  }
  const items = await starterCardsInflight;
  return items.slice(0, safeLimit);
}

const starterChipsCache = new Map<string, { at: number; chips: string[] }>();

function cacheKeyOf(characterId: string, messageId: string, turnIndex: number): string {
  return turnIndex === 0 ? `opening:${characterId}` : `msg:${messageId}`;
}

function readCachedChips(key: string): string[] | null {
  const entry = starterChipsCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at >= STARTER_CHIPS_TTL_MS) {
    starterChipsCache.delete(key);
    return null;
  }
  return entry.chips;
}

function writeCachedChips(key: string, chips: string[]): void {
  if (starterChipsCache.size >= STARTER_CHIPS_MAX_CACHE) {
    const oldest = starterChipsCache.keys().next().value;
    if (oldest) starterChipsCache.delete(oldest);
  }
  starterChipsCache.set(key, { at: Date.now(), chips });
}

export function clearFirstChatCaches(): void {
  starterCardsCache = null;
  starterCardsInflight = null;
  starterChipsCache.clear();
}

export function parseStarterChipsPayload(rawContent: string): string[] | null {
  const cleaned = rawContent
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(cleaned) as { chips?: unknown };
    if (!Array.isArray(parsed.chips)) return null;
    const valid = parsed.chips
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.replace(/^\d+[.、)\s]+/, '').trim())
      .filter((item) => item.length >= 4 && item.length <= 48);
    const deduped = [...new Set(valid)].slice(0, 3);
    return deduped.length >= 2 ? deduped : null;
  } catch {
    return null;
  }
}

export interface StarterChipsInput {
  characterId: string;
  messageId: string;
  turnIndex: number;
  characterName: string;
  assistantText: string;
}

export async function generateStarterChips(
  input: StarterChipsInput,
  deps?: {
    callUpstream?: (prompt: string, signal: AbortSignal) => Promise<string | null>;
  }
): Promise<string[]> {
  const key = cacheKeyOf(input.characterId, input.messageId, input.turnIndex);
  const cached = readCachedChips(key);
  if (cached) return cached;

  const snippet = input.assistantText.trim().slice(-900);
  const userPrompt = `角色名：${input.characterName}\n最新剧情：\n${snippet}`;
  const signal = AbortSignal.timeout(STARTER_CHIPS_TIMEOUT_MS);

  const callUpstream =
    deps?.callUpstream ??
    (async (prompt: string, abortSignal: AbortSignal): Promise<string | null> => {
      const upstream = resolveProviderUpstream('openrouter', STARTER_CHIPS_MODEL_ID);
      if (!upstream.apiKey) return null;
      const response = await forwardToUpstream({
        ...upstream,
        method: 'POST',
        signal: abortSignal,
        body: JSON.stringify({
          model: STARTER_CHIPS_MODEL_ID,
          stream: false,
          temperature: 0.7,
          max_tokens: 180,
          messages: [
            { role: 'system', content: CHIPS_SYSTEM_PROMPT },
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return null;
      }
      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: unknown } }>;
      };
      const content = payload.choices?.[0]?.message?.content;
      return typeof content === 'string' ? content : null;
    });

  try {
    const raw = await callUpstream(userPrompt, signal);
    const chips = raw ? parseStarterChipsPayload(raw) : null;
    if (chips) {
      writeCachedChips(key, chips);
      return chips;
    }
    createLogger('growth').sys.warn(
      {
        event: 'growth.first_chat.starter_chips_fallback',
        characterId: input.characterId,
        reason: raw ? 'invalid_json' : 'upstream_empty',
      },
      '首聊剧情胶囊生成结果不可用，已降级为预设选项'
    );
  } catch {
    createLogger('growth').sys.warn(
      {
        event: 'growth.first_chat.starter_chips_fallback',
        characterId: input.characterId,
        reason: 'upstream_error',
      },
      '首聊剧情胶囊生成异常，已降级为预设选项'
    );
  }
  return [...FALLBACK_STARTER_CHIPS];
}
