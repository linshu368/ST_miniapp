/**
 * 新用户首聊剧情胶囊：对话页前几轮（无内置选项时）给出 3 条贴合当前场景的一键剧情推进回应。
 * 有界内存缓存，3.5s 超时 fail-open 到预设选项。
 */
import { forwardToUpstream, resolveProviderUpstream } from '../generation/upstream.js';
import { createLogger } from '../../lib/logger.js';

/** 新用户前几轮显示剧情胶囊（2026-12-07 实验对比 3 轮 vs 10 轮后定为 3 轮）。 */
export const STARTER_CHIP_TURNS = 3;
const STARTER_CHIPS_TTL_MS = 30 * 60_000;
const STARTER_CHIPS_MAX_CACHE = 400;
const STARTER_CHIPS_TIMEOUT_MS = 3_500;
const STARTER_CHIPS_MODEL_ID = 'deepseek/deepseek-v4.1-flash-1017';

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

export function clearStarterChipsCache(): void {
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
