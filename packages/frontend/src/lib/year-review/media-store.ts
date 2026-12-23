import type { MediaFile, YearReviewManifest } from './manifest';

/**
 * 年终回顾的素材（约 50 MB）：全部到齐才让人看，看的过程里不再下载。
 * 存在本机 Cache Storage，下次打开直接用；浏览器没有这个能力或存满了，就只放内存。
 */

const CACHE_NAME = 'year-review-2026';
const ATTEMPTS = 6;
const MAX_BACKOFF_MS = 8_000;
/** 这么久一个字节都没来，就当断了重试 */
const STALL_MS = 20_000;
const TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4a: 'audio/mp4',
  woff2: 'font/woff2',
  jpg: 'image/jpeg',
  json: 'application/json',
};

export const canKeepMedia = () => typeof window !== 'undefined' && 'caches' in window;

/** 活动结束后把占的空间还给用户。 */
export async function dropYearReviewMedia(): Promise<void> {
  if (canKeepMedia()) await caches.delete(CACHE_NAME).catch(() => false);
}

function listFiles(manifest: YearReviewManifest): MediaFile[] {
  const clips = Object.values(manifest.clips).sort((a, b) => a.bytes - b.bytes);
  return [
    manifest.fonts.regular,
    manifest.fonts.black,
    manifest.poster,
    ...Object.values(manifest.audio),
    ...clips,
  ];
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchOnce(
  url: string,
  bytes: number | null,
  onBytes: (received: number) => void
): Promise<Blob> {
  const abort = new AbortController();
  let stall = setTimeout(() => abort.abort(), STALL_MS);
  try {
    const response = await fetch(url, { signal: abort.signal, credentials: 'omit' });
    if (!response.ok || !response.body) throw new Error(`media ${response.status}`);
    const reader = response.body.getReader();
    const chunks: BlobPart[] = [];
    let received = 0;
    for (let step = await reader.read(); !step.done; step = await reader.read()) {
      chunks.push(step.value);
      received += step.value.length;
      onBytes(received);
      clearTimeout(stall);
      stall = setTimeout(() => abort.abort(), STALL_MS);
    }
    if (bytes !== null && received !== bytes) throw new Error('media truncated');
    return new Blob(chunks, { type: TYPES[url.split('.').pop() ?? ''] ?? '' });
  } finally {
    clearTimeout(stall);
  }
}

export class YearReviewMediaStore {
  private readonly memory = new Map<string, Blob>();
  private readonly jobs = new Map<string, Promise<void>>();
  private readonly received = new Map<string, number>();
  private readonly waiting: Array<() => void> = [];
  private cachePromise: Promise<Cache | null> | null = null;
  private manifestJob: Promise<YearReviewManifest> | null = null;
  private files: MediaFile[] = [];
  private active = 0;
  /** 后台只开一路，不和聊天抢带宽；人点开等着看时才多开 */
  private slots = 1;

  constructor(private readonly manifestUrl: string) {}

  /** 0～1，按字节算 */
  get progress(): number {
    const total = this.files.reduce((sum, item) => sum + item.bytes, 0);
    if (!total) return 0;
    return (
      this.files.reduce((sum, item) => sum + (this.received.get(this.url(item)) ?? 0), 0) / total
    );
  }

  hurry(): void {
    this.slots = 3;
    this.pump();
  }

  manifest(): Promise<YearReviewManifest> {
    this.manifestJob ??= this.loadManifest().catch((error: unknown) => {
      this.manifestJob = null;
      throw error;
    });
    return this.manifestJob;
  }

  /** 本机已经全都有了吗；只查不下载。 */
  async complete(): Promise<boolean> {
    const cache = await this.cache();
    if (!cache || !(await cache.match(this.manifestUrl))) return false;
    const manifest = await this.manifest();
    const kept = new Set((await cache.keys()).map((request) => request.url));
    return listFiles(manifest).every((item) => kept.has(this.url(item)));
  }

  /** 全部到齐后完成；有一个文件反复失败就报错，之后可以再调一次接着下。 */
  async all(): Promise<YearReviewManifest> {
    const manifest = await this.manifest();
    await Promise.all(this.files.map((item) => this.ensure(item)));
    void this.dropOld();
    return manifest;
  }

  async read(item: MediaFile): Promise<ArrayBuffer> {
    await this.ensure(item);
    const url = this.url(item);
    let blob = this.memory.get(url) ?? (await (await (await this.cache())?.match(url))?.blob());
    if (!blob) {
      // 系统把本机存的清掉了（空间不够、无痕模式）：重新下，这次只放内存
      blob = await this.download(url, item.bytes);
      this.memory.set(url, blob);
    }
    return blob.arrayBuffer();
  }

  private url(item: MediaFile): string {
    return new URL(item.file, this.manifestUrl).href;
  }

  private cache(): Promise<Cache | null> {
    this.cachePromise ??= canKeepMedia()
      ? caches.open(CACHE_NAME).catch(() => null)
      : Promise.resolve(null);
    return this.cachePromise;
  }

  private async loadManifest(): Promise<YearReviewManifest> {
    const kept = await (await this.cache())?.match(this.manifestUrl);
    const blob = kept ? await kept.blob() : await this.download(this.manifestUrl, null);
    if (!kept) await this.keep(this.manifestUrl, blob);
    const manifest = JSON.parse(await blob.text()) as YearReviewManifest;
    this.files = listFiles(manifest);
    return manifest;
  }

  private ensure(item: MediaFile): Promise<void> {
    const url = this.url(item);
    let job = this.jobs.get(url);
    if (!job) {
      job = this.inSlot(async () => {
        if (!(await (await this.cache())?.match(url)))
          await this.keep(url, await this.download(url, item.bytes));
        this.received.set(url, item.bytes);
      }).catch((error: unknown) => {
        this.jobs.delete(url);
        throw error;
      });
      this.jobs.set(url, job);
    }
    return job;
  }

  private async keep(url: string, blob: Blob): Promise<void> {
    try {
      const cache = await this.cache();
      if (!cache) throw new Error('no cache');
      await cache.put(url, new Response(blob));
    } catch {
      this.memory.set(url, blob);
    }
  }

  private async download(url: string, bytes: number | null): Promise<Blob> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await fetchOnce(url, bytes, (received) => this.received.set(url, received));
      } catch (error) {
        this.received.delete(url);
        if (attempt >= ATTEMPTS) throw error;
        await wait(Math.min(MAX_BACKOFF_MS, 600 * 2 ** attempt) * (0.7 + Math.random() * 0.6));
      }
    }
  }

  private async inSlot(run: () => Promise<void>): Promise<void> {
    if (this.active >= this.slots) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.active += 1;
    try {
      await run();
    } finally {
      this.active -= 1;
      this.pump();
    }
  }

  private pump(): void {
    for (let free = this.slots - this.active; free > 0; free -= 1) this.waiting.shift()?.();
  }

  private async dropOld(): Promise<void> {
    const cache = await this.cache();
    if (!cache) return;
    const wanted = new Set([this.manifestUrl, ...this.files.map((item) => this.url(item))]);
    for (const request of await cache.keys())
      if (!wanted.has(request.url)) await cache.delete(request);
  }
}

let current: { url: string; store: YearReviewMediaStore } | null = null;

/** 后台下载和播放器用同一份，正在下的不会重复下。 */
export function yearReviewMedia(manifestUrl: string): YearReviewMediaStore {
  if (current?.url !== manifestUrl)
    current = { url: manifestUrl, store: new YearReviewMediaStore(manifestUrl) };
  return current.store;
}
