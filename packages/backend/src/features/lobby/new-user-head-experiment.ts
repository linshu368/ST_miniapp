/**
 * 新用户首屏角色卡组合持久 A/B 实验轨（track = "new_user_head_cards"）。
 *
 * 设计要点：
 * - 零代码切轮次：自动发现 app_core.runtime_config['growth_experiments'] 中当前 enabled=true
 *   且带 track='new_user_head_cards' 的日期实验 key（如 2026-12-07-head-cards），每 5–7 天换新轮只需发布配置；
 * - 组合级灵活调参：control（擂主）与 treatment（挑战者）均支持 pinned_character_ids / slot_overrides / exclude_character_ids；
 * - 严格 fail-open 与可见性兜底：无启用实验时 0 RPC，配置中若有下架/私密卡自动跳过并由原保护排序无缝补齐。
 */
import {
  GROWTH_EXPERIMENTS_CONFIG_KEY,
  NEW_USER_HEAD_CARDS_TRACK,
  NewUserHeadCardsExperimentParamsSchema,
  type NewUserHeadCardsExperimentParams,
} from '@miniapp/shared';
import type { FastifyBaseLogger } from 'fastify';
import { resolveExperiment, type ResolvedExperiment } from '../../platform/experiments.js';
import { fetchRuntimeConfigEntry, type RuntimeConfigEntry } from '../../platform/runtime-config.js';
import type { RecommendationCandidate } from './recommendation-ranking.js';

const ACTIVE_KEY_CACHE_TTL_MS = 30_000;

let activeKeyCache: { expires: number; key: string | null } | null = null;
let activeKeyInflight: Promise<string | null> | null = null;

export function clearNewUserHeadExperimentCache(): void {
  activeKeyCache = null;
  activeKeyInflight = null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasHeadCardsTrackMarker(paramsBranch: unknown): boolean {
  return isRecord(paramsBranch) && paramsBranch.track === NEW_USER_HEAD_CARDS_TRACK;
}

function isActiveHeadCardsRule(rule: unknown): boolean {
  if (!isRecord(rule) || rule.enabled !== true || !isRecord(rule.params)) return false;
  return (
    hasHeadCardsTrackMarker(rule.params.control) || hasHeadCardsTrackMarker(rule.params.treatment)
  );
}

/**
 * 从 growth_experiments 配置中发现当前唯一生效的首屏卡组合实验 key。
 * 若误操作同时开启多条，按 key 降序（最新日期优先）确定性取一条并记 warn 日志。
 */
export function findActiveHeadCardsExperimentKey(
  configValue: unknown,
  log?: FastifyBaseLogger
): string | null {
  if (!isRecord(configValue)) return null;
  const activeKeys = Object.entries(configValue)
    .filter(([, rule]) => isActiveHeadCardsRule(rule))
    .map(([key]) => key)
    .sort((a, b) => b.localeCompare(a));

  if (activeKeys.length === 0) return null;
  const selectedKey = activeKeys[0]!;
  if (activeKeys.length > 1) {
    log?.warn(
      {
        kind: 'sys',
        event: 'lobby_head_experiment.multiple_active',
        activeKeys,
        selectedKey,
      },
      '检测到多条启用的新用户首屏卡实验，已按最新 key 选取单条生效'
    );
  }
  return selectedKey;
}

export interface NewUserHeadExperimentDeps {
  fetchConfig?: (key: string) => Promise<RuntimeConfigEntry | null>;
  resolver?: (
    userId: string,
    experimentKey: string,
    paramsSchema: typeof NewUserHeadCardsExperimentParamsSchema,
    options?: { persist?: boolean }
  ) => Promise<ResolvedExperiment<NewUserHeadCardsExperimentParams> | null>;
}

async function loadActiveHeadCardsExperimentKey(
  log: FastifyBaseLogger,
  fetchConfig: (key: string) => Promise<RuntimeConfigEntry | null>
): Promise<string | null> {
  if (activeKeyCache && activeKeyCache.expires > Date.now()) return activeKeyCache.key;
  if (activeKeyInflight) return activeKeyInflight;
  activeKeyInflight = (async () => {
    const entry = await fetchConfig(GROWTH_EXPERIMENTS_CONFIG_KEY);
    const key = findActiveHeadCardsExperimentKey(entry?.value, log);
    activeKeyCache = { expires: Date.now() + ACTIVE_KEY_CACHE_TTL_MS, key };
    return key;
  })()
    .catch(() => null)
    .finally(() => {
      activeKeyInflight = null;
    });
  return activeKeyInflight;
}

export async function resolveNewUserHeadCardsExperiment(
  userId: string,
  log: FastifyBaseLogger,
  deps?: NewUserHeadExperimentDeps
): Promise<ResolvedExperiment<NewUserHeadCardsExperimentParams> | null> {
  const fetchConfig = deps?.fetchConfig ?? fetchRuntimeConfigEntry;
  const resolver = deps?.resolver ?? resolveExperiment;

  const activeKey = deps?.fetchConfig
    ? findActiveHeadCardsExperimentKey(
        (await fetchConfig(GROWTH_EXPERIMENTS_CONFIG_KEY).catch(() => null))?.value,
        log
      )
    : await loadActiveHeadCardsExperimentKey(log, fetchConfig);

  if (!activeKey) return null;
  try {
    return await resolver(userId, activeKey, NewUserHeadCardsExperimentParamsSchema, {
      persist: true,
    });
  } catch {
    return null;
  }
}

function collectVisibleUnique(ids: readonly string[] | undefined, visible: Set<string>): string[] {
  if (!ids?.length) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!visible.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function applySlotOverrides(
  ordered: string[],
  overrides: Record<string, string> | undefined,
  visible: Set<string>
): string[] {
  if (!overrides) return ordered;
  const entries = Object.entries(overrides)
    .map(([slotKey, id]) => ({ slot: Number.parseInt(slotKey, 10), id }))
    .filter((item) => Number.isInteger(item.slot) && item.slot >= 1 && item.slot <= 12)
    .sort((a, b) => a.slot - b.slot);

  const list = [...ordered];
  for (const { slot, id } of entries) {
    if (!visible.has(id)) continue;
    const existingIdx = list.indexOf(id);
    if (existingIdx !== -1) list.splice(existingIdx, 1);
    const targetIdx = Math.min(slot - 1, list.length);
    list.splice(targetIdx, 0, id);
  }
  return list;
}

/**
 * 将实验组合参数应用到新用户固定头部顺序上：
 * 1. 先从基线顺序中把 exclude_character_ids 移到列表末尾（不丢目录，只移出首屏）；
 * 2. 将 pinned_character_ids 置于最前；
 * 3. 按 1-based 升序应用 slot_overrides 精确落位；
 * 4. 全部过滤不可见卡并严格去重。
 */
export function applyNewUserHeadSlate(
  candidates: readonly RecommendationCandidate[],
  fallbackOrder: readonly string[],
  params: NewUserHeadCardsExperimentParams | undefined
): string[] {
  const visible = new Set(candidates.map((c) => c.id));
  const base = collectVisibleUnique([...fallbackOrder, ...candidates.map((c) => c.id)], visible);
  if (!params) return base;

  const excludedSet = new Set(collectVisibleUnique(params.exclude_character_ids, visible));
  const pinned = collectVisibleUnique(params.pinned_character_ids, visible);
  const pinnedSet = new Set(pinned);

  const primaryPool = base.filter((id) => !excludedSet.has(id) && !pinnedSet.has(id));
  const excludedTail = base.filter((id) => excludedSet.has(id) && !pinnedSet.has(id));

  const withPins = [...pinned, ...primaryPool];
  const withSlots = applySlotOverrides(withPins, params.slot_overrides, visible);
  const placedSet = new Set(withSlots);
  const remainingTail = excludedTail.filter((id) => !placedSet.has(id));
  return [...withSlots, ...remainingTail];
}
