// Stream 主清单（m3u8）进程内缓存：按视频 uid 缓存，内容与签名 token 无关
// （2026-11-09 用生产签名配置验证过：同一视频两个不同 token 取到的主清单逐字节相同）。
//
// 影像广场视频播放地址响应里内联主清单，省掉起播时的一次网络往返（原为短剧播放实现，12-11 随短剧下线迁到这里）。
// 未命中时不等待：本次直接不带内联清单，同时用当次刚签出的 play_url 在后台拉取并写入缓存，供后续请求命中。
// 2026-11-11 生产数据：同步等待 300ms 的旧做法里 71% 的未命中撞超时，既拿不到清单又让请求
// 多等 300ms，且超时中止后不写缓存，冷视频一直热不起来（命中率仅 13%）。

import { clientFetch } from '../../platform/observability/fetch.js';

const fetch = clientFetch('video_plaza.manifest', 'cloudflare');

export interface SanitizedLogger {
  warn(payload: Record<string, unknown>, message: string): void;
}

/** 缓存容量上限 */
const MAX_ENTRIES = 64;

/** 缓存过期时间。内容与 token 无关且极少变化；10 分钟在稀疏流量下会频繁过期，命中率上不去 */
const TTL_MS = 6 * 60 * 60 * 1000;

/** 后台拉取超时。不在 /play 关键路径上，可以放宽；超时真正中止请求（AbortSignal） */
const FETCH_TIMEOUT_MS = 3000;

/** 真实主清单约 1.3KB；留足安全余量，防止源站返回异常大的内容撑爆缓存 */
const MAX_MANIFEST_BYTES = 16 * 1024;

export interface ManifestObservation {
  cache?: 'hit' | 'miss' | 'inflight';
}

interface CacheEntry {
  content: string;
  cachedAtMs: number;
}

/** 底层拉取调用，测试时替换 */
export type ManifestFetchFn = (url: string) => Promise<string>;

async function fetchManifest(url: string): Promise<string> {
  // AbortSignal 真正中止请求，不是只是不等它；外层 withTimeout 兜底，
  // 保证注入别的 fetchManifestFn（测试用）时同样受这个超时约束。
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error('manifest_fetch_failed');
  return res.text();
}

/** Release the timer after completion so a resolved call does not retain an idle timeout. */
async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          const timeout = new Error('manifest_timeout');
          timeout.name = 'TimeoutError';
          reject(timeout);
        }, ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export class StreamManifestCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<string | undefined>>();

  constructor(private readonly fetchManifestFn: ManifestFetchFn = fetchManifest) {}

  /**
   * 只返回已缓存的主清单；未命中（含后台拉取进行中）立即返回 undefined，不等网络。
   * 拉取失败只记日志，不抛异常，播放地址响应只是少一个可选字段。
   */
  async getManifest(
    uid: string,
    playUrl: string,
    log?: SanitizedLogger,
    observation?: ManifestObservation
  ): Promise<string | undefined> {
    const now = Date.now();
    const cached = this.entries.get(uid);
    if (cached && cached.cachedAtMs + TTL_MS > now) {
      if (observation) observation.cache = 'hit';
      return cached.content;
    }
    if (cached) this.entries.delete(uid);

    // 同一个 uid 同时只有一个后台拉取，避免并发请求打爆 Stream 源站
    if (this.inFlight.has(uid)) {
      if (observation) observation.cache = 'inflight';
      return undefined;
    }
    if (observation) observation.cache = 'miss';

    this.startFetch(uid, playUrl, log);
    return undefined;
  }

  private startFetch(
    uid: string,
    playUrl: string,
    log?: SanitizedLogger
  ): Promise<string | undefined> {
    const task = this.fetchAndCache(uid, playUrl, log).finally(() => this.inFlight.delete(uid));
    this.inFlight.set(uid, task);
    return task;
  }

  private async fetchAndCache(
    uid: string,
    playUrl: string,
    log?: SanitizedLogger
  ): Promise<string | undefined> {
    try {
      const content = await withTimeout(this.fetchManifestFn(playUrl), FETCH_TIMEOUT_MS);
      // 容量保护是缓存自己的职责，不依赖拉取函数实现是否也做了这个校验。
      if (content.length > MAX_MANIFEST_BYTES) throw new Error('manifest_too_large');
      this.evictIfNeeded();
      this.entries.set(uid, { content, cachedAtMs: Date.now() });
      return content;
    } catch (err) {
      // 只记错误类别，不记 URL/Token
      log?.warn(
        {
          event: 'video_plaza.manifest.failed',
          error_code: 'VIDEO_PLAZA_MANIFEST_FAILED',
          reason:
            err instanceof Error && err.name === 'TimeoutError'
              ? 'manifest_timeout'
              : err instanceof Error && err.message === 'manifest_too_large'
                ? 'manifest_too_large'
                : 'manifest_fetch_failed',
        },
        'inline manifest fetch failed'
      );
      return undefined;
    }
  }

  /** 先清过期项，仍然超限就按插入顺序淘汰最旧的 */
  private evictIfNeeded(): void {
    if (this.entries.size < MAX_ENTRIES) return;
    const now = Date.now();
    for (const [k, v] of this.entries) {
      if (v.cachedAtMs + TTL_MS <= now) this.entries.delete(k);
    }
    while (this.entries.size >= MAX_ENTRIES) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }
}
