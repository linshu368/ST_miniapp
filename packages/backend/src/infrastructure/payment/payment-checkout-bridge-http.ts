import { isAllowedAlipayAction } from './payment-checkout-bridge-parser.js';

const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const MAX_HTML_BYTES = 65_536;

export async function resolveAlipayWapRedirect(
  fetcher: typeof fetch,
  action: string,
  fields: Record<string, string>,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<string | null> {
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
    if (response.status < 300 || response.status >= 400) return null;
    const location = response.headers.get('location')?.trim();
    if (!location || !isAllowedAlipayAction(location)) return null;
    return location;
  } catch {
    return null;
  }
}

export async function fetchBoundedHtml(
  fetcher: typeof fetch,
  url: string,
  extraHeaders: Record<string, string>,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<{ ok: true; body: string } | { ok: false; reason: string }> {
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
      return { ok: false, reason: `http_${response.status}` };
    }
    const body = await readBoundedText(response, signal);
    return { ok: true, body };
  } catch (err) {
    if (signal.aborted) return { ok: false, reason: 'timeout' };
    if (err instanceof RangeError) return { ok: false, reason: 'oversized' };
    return { ok: false, reason: 'network' };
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
