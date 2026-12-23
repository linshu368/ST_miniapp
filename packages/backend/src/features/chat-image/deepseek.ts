/**
 * 判断和写画面词共用的 DeepSeek 调用：关思考、要 JSON。
 * 和语音写稿一样走 OpenRouter（config.deepseek），不走聊天生成那条链路：不碰聊天历史和聊天计费，成本由平台承担。
 */
import { config } from '../../platform/config.js';
import { clientFetch } from '../../platform/observability/fetch.js';
import { transportDetail } from './errors.js';

const fetch = clientFetch('chat_image.text', 'openrouter');
const MAX_TOKENS = 2_000;
/** 运营平台里填的可以是官方短名，OpenRouter 要带前缀 */
const openRouterModel = (model: string) => (model.includes('/') ? model : `deepseek/${model}`);

export type DeepSeekJsonResult = { ok: true; value: unknown } | { ok: false; detail: string };

export async function callDeepSeekJson(input: {
  model: string;
  temperature: number;
  system: string;
  user: string;
  timeoutMs: number;
}): Promise<DeepSeekJsonResult> {
  try {
    const response = await fetch(config.deepseek.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.deepseek.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: openRouterModel(input.model),
        messages: [
          { role: 'system', content: input.system },
          { role: 'user', content: input.user },
        ],
        temperature: input.temperature,
        max_tokens: MAX_TOKENS,
        reasoning: { enabled: false },
        response_format: { type: 'json_object' },
        // 只派给认得关思考和 JSON 输出的供应商；默认先挑便宜的，偶尔会等十几秒，改成挑首字快的
        provider: { require_parameters: true, sort: 'latency' },
      }),
      signal: AbortSignal.timeout(input.timeoutMs),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { ok: false, detail: `text_http_${response.status}` };
    }
    const body = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    const content = (body.choices?.[0]?.message?.content ?? '')
      .trim()
      .replace(/^```(?:json)?\s*|\s*```$/g, '');
    try {
      return { ok: true, value: JSON.parse(content) as unknown };
    } catch {
      return { ok: false, detail: 'text_bad_json' };
    }
  } catch (error) {
    return { ok: false, detail: transportDetail('text', error) };
  }
}
