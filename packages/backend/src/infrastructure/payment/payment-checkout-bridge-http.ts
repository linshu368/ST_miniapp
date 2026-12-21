import { isAllowedAlipayAction } from './payment-checkout-bridge-parser.js';

const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const MAX_HTML_BYTES = 65_536;

export type AlipayRedirectReason =
  | 'timeout'
  | 'non_3xx'
  | 'missing_location'
  | 'disallowed_host'
  | 'network';

export type AlipayRedirectResult =
  | { ok: true; url: string; durationMs: number }
  | { ok: false; reason: AlipayRedirectReason; status?: number; durationMs: number };

export async function resolveAlipayWapRedirect(
  fetcher: typeof fetch,
  action: string,
  fields: Record<string, string>,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<AlipayRedirectResult> {
  const startedAt = Date.now();
  const signal = AbortSignal.any([
    AbortSignal.timeout(timeoutMs),
    ...(parentSignal ? [parentSignal] : []),
  ]);
  try {
    signal.throwIfAborted();
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(fields)) {
      if (key === 'sign' || key === 'sign_type') continue;
      params.set(key, value);
    }
    if (fields.sign) params.set('sign', fields.sign);
    if (fields.sign_type) params.set('sign_type', fields.sign_type);

    const response = await fetcher(action, {
      method: 'POST',
      redirect: 'manual',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'User-Agent': MOBILE_UA,
      },
      body: params.toString(),
      signal,
    });
    await response.body?.cancel();
    const durationMs = Date.now() - startedAt;
    if (response.status < 300 || response.status >= 400) {
      return { ok: false, reason: 'non_3xx', status: response.status, durationMs };
    }
    const location = response.headers.get('location')?.trim();
    if (!location)
      return { ok: false, reason: 'missing_location', status: response.status, durationMs };
    if (!isAllowedAlipayAction(location)) {
      return { ok: false, reason: 'disallowed_host', status: response.status, durationMs };
    }
    return { ok: true, url: location, durationMs };
  } catch {
    return {
      ok: false,
      reason: signal.aborted ? 'timeout' : 'network',
      durationMs: Date.now() - startedAt,
    };
  }
}

export async function fetchBoundedHtml(
  fetcher: typeof fetch,
  url: string,
  extraHeaders: Record<string, string>,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<
  { ok: true; body: string; durationMs: number } | { ok: false; reason: string; durationMs: number }
> {
  const startedAt = Date.now();
  const signal = AbortSignal.any([
    AbortSignal.timeout(timeoutMs),
    ...(parentSignal ? [parentSignal] : []),
  ]);
  try {
    signal.throwIfAborted();
    const response = await fetcher(url, {
      method: 'GET',
      redirect: 'error',
      cache: 'no-store',
      headers: {
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        'User-Agent': MOBILE_UA,
        ...extraHeaders,
      },
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { ok: false, reason: `http_${response.status}`, durationMs: Date.now() - startedAt };
    }
    const body = await readBoundedText(response, signal);
    return { ok: true, body, durationMs: Date.now() - startedAt };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    if (signal.aborted) return { ok: false, reason: 'timeout', durationMs };
    if (err instanceof RangeError) return { ok: false, reason: 'oversized', durationMs };
    return { ok: false, reason: 'network', durationMs };
  }
}

async function readBoundedText(response: Response, signal: AbortSignal): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_HTML_BYTES) throw new RangeError('oversized bridge response');
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    signal.removeEventListener('abort', cancel);
    void reader.cancel().catch(() => undefined);
  }
}
