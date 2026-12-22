/**
 * 一次出图。没用影像广场的 generateImagePlazaImage：那边不带负面词、步数和 CFG，这几样决定会不会画崩。
 * 单次不重投：请求发出后断了也可能已经计费，要不要再画由上层的两次机会决定。
 */
import { Buffer } from 'node:buffer';
import type { ChatImageConfig } from '@miniapp/shared';
import { config } from '../../platform/config.js';
import { veniceFetch } from '../../platform/venice-http.js';
import { validatePlazaImage, type PlazaMimeType } from '../image-plaza/storage.js';
import type { AssembledPrompt } from './assemble.js';
import { transportDetail } from './errors.js';

/** 被内容策略拦下时常回一张 1–2KB 的纯色图 */
const MIN_IMAGE_BYTES = 4 * 1024;

export type DrawResult =
  | {
      ok: true;
      bytes: Buffer;
      mimeType: PlazaMimeType;
      width: number;
      height: number;
      enhancedPrompt: string | null;
    }
  | { ok: false; detail: string };

const isTrue = (headers: Headers, name: string) => headers.get(name)?.toLowerCase() === 'true';

function decodeHeader(value: string | null): string | null {
  if (!value) return null;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export async function drawImage(input: {
  assembled: AssembledPrompt;
  image: ChatImageConfig['image'];
  seed: number;
  timeoutMs: number;
}): Promise<DrawResult> {
  try {
    const response = await veniceFetch(
      `${config.imagePlaza.baseUrl.replace(/\/$/, '')}/image/generate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.imagePlaza.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...input.image,
          prompt: input.assembled.prompt,
          negative_prompt: input.assembled.negative,
          seed: input.seed,
          safe_mode: false,
          hide_watermark: true,
          format: 'webp',
          variants: 1,
        }),
        signal: AbortSignal.timeout(input.timeoutMs),
      }
    );
    const violation = isTrue(response.headers, 'x-venice-is-content-violation');
    if (!response.ok || violation) {
      await response.body?.cancel();
      const rejected = violation || response.status === 422;
      return { ok: false, detail: rejected ? 'image_rejected' : `image_http_${response.status}` };
    }
    const payload = (await response.json()) as { images?: unknown };
    const encoded = Array.isArray(payload.images) ? (payload.images[0] as unknown) : null;
    if (typeof encoded !== 'string') return { ok: false, detail: 'image_missing' };
    const bytes = Buffer.from(encoded.replace(/^data:image\/\w+;base64,/, ''), 'base64');
    if (bytes.byteLength < MIN_IMAGE_BYTES || isTrue(response.headers, 'x-venice-is-blurred'))
      return { ok: false, detail: 'image_rejected' };
    let checked: ReturnType<typeof validatePlazaImage>;
    try {
      checked = validatePlazaImage(bytes);
    } catch {
      return { ok: false, detail: 'image_invalid' };
    }
    return {
      ok: true,
      bytes,
      ...checked,
      enhancedPrompt: decodeHeader(response.headers.get('x-venice-enhanced-prompt')),
    };
  } catch (error) {
    return { ok: false, detail: transportDetail('image', error) };
  }
}
