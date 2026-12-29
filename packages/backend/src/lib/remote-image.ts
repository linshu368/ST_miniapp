/** 下载用户给的外链图片：只走 https、只连公网、逐跳复查，防止被拿来探测内网。 */
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import { observedFetch } from '../platform/observability/fetch.js';

const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 8_000;

export interface RemoteImage {
  buffer: Buffer;
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  extension: 'jpg' | 'png' | 'webp';
}
export type RemoteImageFailure =
  | 'url_invalid'
  | 'not_https'
  | 'has_credentials'
  | 'private_host'
  | 'too_many_redirects'
  | 'http_error'
  | 'too_large'
  | 'unsupported_type';

export class RemoteImageError extends Error {
  constructor(
    readonly failure: RemoteImageFailure,
    readonly status?: number
  ) {
    super(`remote_image_${failure}`);
    this.name = 'RemoteImageError';
  }
}

// BlockList 会把 ::ffff:7f00:1 这类 IPv4 映射地址还原后再比，字符串前缀判断会漏掉它。
const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['224.0.0.0', 3],
] as const)
  blocked.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [
  ['::', 127], // 未指定地址与本机
  ['64:ff9b::', 96], // NAT64、6to4 能把内网 IPv4 包在里面
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  blocked.addSubnet(network, prefix, 'ipv6');

export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  return family === 0 || blocked.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

function parseUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new RemoteImageError('url_invalid');
  }
  if (url.protocol !== 'https:') throw new RemoteImageError('not_https');
  if (url.username || url.password) throw new RemoteImageError('has_credentials');
  return url;
}

/** 返回检查过的地址；连接必须用它，不能再解析一次——两次解析之间域名可能被改指到内网。 */
async function publicAddress(url: URL): Promise<{ address: string; family: number }> {
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const family = isIP(hostname);
  const addresses = family
    ? [{ address: hostname, family }]
    : await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => isBlockedAddress(address)))
    throw new RemoteImageError('private_host');
  return addresses[0]!;
}

async function readLimited(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<Buffer> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new RemoteImageError('too_large');
    }
    chunks.push(value);
  }
}

export async function downloadRemoteImage(
  rawUrl: string,
  options: { operation: string; maxBytes: number }
): Promise<RemoteImage> {
  let current = parseUrl(rawUrl);
  for (let redirects = 0; ; redirects += 1) {
    const pinned = await publicAddress(current);
    const dispatcher = new Agent({
      connect: {
        lookup: (_hostname, lookupOptions, callback) =>
          lookupOptions.all
            ? callback(null, [pinned])
            : callback(null, pinned.address, pinned.family),
      },
    });
    try {
      const init: RequestInit & { dispatcher: Agent } = {
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { accept: 'image/jpeg,image/png,image/webp' },
        dispatcher,
      };
      const response = await observedFetch(
        options.operation,
        current,
        init,
        { provider: 'http' },
        undiciFetch as unknown as typeof globalThis.fetch
      );
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location || redirects === MAX_REDIRECTS)
          throw new RemoteImageError('too_many_redirects');
        current = parseUrl(new URL(location, current).toString());
        continue;
      }
      if (!response.ok || !response.body) throw new RemoteImageError('http_error', response.status);
      if (Number(response.headers.get('content-length') ?? 0) > options.maxBytes)
        throw new RemoteImageError('too_large');
      const image = detectImage(await readLimited(response.body, options.maxBytes));
      if (!image) throw new RemoteImageError('unsupported_type');
      return image;
    } finally {
      // 不等它关完：没读的响应体要靠销毁连接来丢弃
      void dispatcher.destroy().catch(() => undefined);
    }
  }
}

/** 只认文件头，不信扩展名和响应头。 */
export function detectImage(buffer: Buffer): RemoteImage | null {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(png))
    return { buffer, contentType: 'image/png', extension: 'png' };
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)
    return { buffer, contentType: 'image/jpeg', extension: 'jpg' };
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  )
    return { buffer, contentType: 'image/webp', extension: 'webp' };
  return null;
}
