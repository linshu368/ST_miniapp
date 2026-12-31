/**
 * 发布前的内容检查共用的模型调用：DeepSeek V4.1 Flash 通道，非流式、不思考、只回一行 JSON。
 * 平台承担文本成本，不走用户计费。错误只带安全错误码（prefix 开头），不附带内容和供应商响应体。
 */
import {
  surplusRouteBody,
  surplusRouteHeaders,
  type SurplusRoute,
} from '../providers/surplus-route.js';

export const MODERATION_MODEL = 'deepseek-v4.1-flash-1017';
const TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 32_768;
const MAX_OUTPUT_TOKENS = 160;

async function moderationRoute(): Promise<SurplusRoute> {
  const route: SurplusRoute = {
    providerOrder: ['deepseek'],
    objective: 'latency',
    tolerancePct: 20,
  };
  try {
    const { fetchFreeZoneConfig } = await import('../../free-zone/config.js');
    const { blocked_providers: blocked } = (await fetchFreeZoneConfig()).screening;
    return { ...route, ...(blocked.length ? { blocked: [...blocked] } : {}) };
  } catch {
    return route;
  }
}

/** 返回模型回的那个 JSON 对象；没回对就抛 `<prefix>_...`。 */
export async function askModerationModel(input: {
  prefix: string;
  system: string;
  content: unknown;
}): Promise<Record<string, unknown>> {
  const failed = (code: string) => new Error(`${input.prefix}_${code}`);
  const { forwardToUpstream, resolveProviderUpstream } = await import('../upstream.js');
  const upstream = resolveProviderUpstream('surplus', MODERATION_MODEL);
  if (!upstream.apiKey) throw failed('unconfigured');

  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const route = await moderationRoute();
  let response: Response;
  try {
    response = await forwardToUpstream({
      ...upstream,
      method: 'POST',
      signal,
      headers: surplusRouteHeaders(route),
      body: JSON.stringify({
        model: MODERATION_MODEL,
        stream: false,
        temperature: 0,
        max_tokens: MAX_OUTPUT_TOKENS,
        reasoning: { effort: 'none' },
        ...surplusRouteBody(route),
        messages: [
          { role: 'system', content: input.system },
          { role: 'user', content: JSON.stringify(input.content) },
        ],
      }),
    });
  } catch {
    throw failed(signal.aborted ? 'timeout' : 'transport');
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw failed(`http_${response.status}`);
  }
  if (!response.body) throw failed('empty_response');
  return parseModerationAnswer(messageText(await readJson(response, failed), failed), failed);
}

type Failed = (code: string) => Error;

async function readJson(response: Response, failed: Failed): Promise<unknown> {
  const reader = response.body!.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw failed('response_too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw failed('bad_response');
  }
}

function messageText(body: unknown, failed: Failed): string {
  const first: unknown = isRecord(body) && Array.isArray(body.choices) ? body.choices[0] : null;
  const message = isRecord(first) ? first.message : null;
  if (!isRecord(message) || typeof message.content !== 'string') throw failed('bad_response');
  return message.content;
}

/** 有的供应商会在 JSON 外面包代码块或多说两句，只取大括号那一段。 */
export function parseModerationAnswer(raw: string, failed: Failed): Record<string, unknown> {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  let parsed: unknown;
  try {
    parsed = JSON.parse(start >= 0 && end > start ? raw.slice(start, end + 1) : raw) as unknown;
  } catch {
    throw failed('invalid_verdict');
  }
  if (!isRecord(parsed)) throw failed('invalid_verdict');
  return parsed;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
