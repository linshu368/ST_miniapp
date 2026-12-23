import type { MediaFile, YearReviewManifest } from './manifest';

/**
 * 年终回顾的素材（约 50 MB）：全部到齐才让人看，看的过程里不再下载。
 * 后台下载不许影响正常使用：只在宿主说「现在闲着」时下，切成小段、下一段歇一段；
 * 一旦不闲（进了聊天页、切到后台）立刻中断，已经下好的段留着，下次接着来。
 * 存在本机 Cache Storage；浏览器没有这个能力或存满了，就只放内存。
 */

const CACHE_NAME = 'year-review-2026';
const ATTEMPTS = 6;
const MAX_BACKOFF_MS = 8_000;
/** 这么久一个字节都没来，就当断了重试 */
const STALL_MS = 20_000;
const SEGMENT_BYTES = 512 * 1024;
/** 一段要下这么久，说明用户网慢（约 1 Mbps 以下）：后台每分钟最多下一段 */
const SLOW_SEGMENT_MS = 4_000;
const SLOW_REST_MS = 60_000;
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

interface Segment {
  /** 本机存放用的键：同一个地址加上第几段 */
  key: string;
  url: string;
  start: number;
  bytes: number;
  whole: boolean;
}

function segmentsOf(url: string, bytes: number): Segment[] {
  const count = Math.max(1, Math.ceil(bytes / SEGMENT_BYTES));
  return Array.from({ length: count }, (_, index) => ({
    key: `${url}?part=${index}`,
    url,
    start: index * SEGMENT_BYTES,
    bytes: Math.min(SEGMENT_BYTES, bytes - index * SEGMENT_BYTES),
    whole: count === 1,
  }));
}

async function fetchSegment(
  segment: Segment,
  abort: AbortController,
  onBytes: (received: number) => void
): Promise<Blob> {
  const { url, start, bytes, whole } = segment;
  let stall = setTimeout(() => abort.abort(), STALL_MS);
  try {
    const response = await fetch(url, {
      signal: abort.signal,
      credentials: 'omit',
      // 自己存一份就够了，别在浏览器缓存里再占一份
      cache: 'no-store',
      ...(whole ? {} : { headers: { Range: `bytes=${start}-${start + bytes - 1}` } }),
    });
    if (response.status !== (whole ? 200 : 206) || !response.body)
      throw new Error(`media ${response.status}`);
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
    if (received !== bytes) throw new Error('media truncated');
    return new Blob(chunks);
  } finally {
    clearTimeout(stall);
  }
}

async function fetchManifest(url: string): Promise<Blob> {
  const response = await fetch(url, {
    credentials: 'omit',
    signal: AbortSignal.timeout(STALL_MS),
  });
  if (!response.ok) throw new Error(`manifest ${response.status}`);
  return response.blob();
}

export class YearReviewMediaStore {
  private readonly memory = new Map<string, Blob>();
  private readonly jobs = new Map<string, Promise<void>>();
  private readonly received = new Map<string, number>();
  private readonly waiting: Array<() => void> = [];
  private readonly flights = new Set<AbortController>();
  private parked: Array<() => void> = [];
  private cachePromise: Promise<Cache | null> | null = null;
  private manifestJob: Promise<YearReviewManifest> | null = null;
  private files: MediaFile[] = [];
  private active = 0;
  private calm = false;
  private urgent = false;

  constructor(private readonly manifestUrl: string) {}

  /** 0～1，按字节算 */
  get progress(): number {
    const total = this.files.reduce((sum, item) => sum + item.bytes, 0);
    if (!total) return 0;
    return [...this.received.values()].reduce((sum, bytes) => sum + bytes, 0) / total;
  }

  /** 现在闲不闲，由宿主说了算；不闲就立刻放手，正在下的那一段作废。 */
  setCalm(calm: boolean): void {
    if (this.calm === calm) return;
    this.calm = calm;
    this.settle();
  }

  /** 人点开等着看：不用再让，三路一起下；关掉后要还回来。 */
  setUrgent(urgent: boolean): void {
    if (this.urgent === urgent) return;
    this.urgent = urgent;
    this.settle();
  }

  private settle(): void {
    if (this.calm || this.urgent) {
      this.parked.splice(0).forEach((resume) => resume());
      this.pump();
    } else this.flights.forEach((flight) => flight.abort());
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
    await this.manifest();
    const kept = new Set((await cache.keys()).map((request) => request.url));
    return this.files.every((item) => this.segments(item).every(({ key }) => kept.has(key)));
  }

  /** 全部到齐后完成；有一段反复失败就报错，之后可以再调一次接着下。 */
  async all(): Promise<YearReviewManifest> {
    await this.turn();
    const manifest = await this.manifest();
    await Promise.all(this.files.map((item) => this.ensure(item)));
    void this.dropOld();
    return manifest;
  }

  async read(item: MediaFile): Promise<ArrayBuffer> {
    await this.ensure(item);
    const cache = await this.cache();
    const parts = await Promise.all(
      this.segments(item).map(async (segment) => {
        const kept =
          this.memory.get(segment.key) ?? (await (await cache?.match(segment.key))?.blob());
        if (kept) return kept;
        // 系统把本机存的清掉了（空间不够、无痕模式）：重新下，这次只放内存
        const { blob } = await this.download(segment);
        this.memory.set(segment.key, blob);
        return blob;
      })
    );
    return new Blob(parts, { type: TYPES[item.file.split('.').pop() ?? ''] ?? '' }).arrayBuffer();
  }

  private segments(item: MediaFile): Segment[] {
    return segmentsOf(new URL(item.file, this.manifestUrl).href, item.bytes);
  }

  private cache(): Promise<Cache | null> {
    this.cachePromise ??= canKeepMedia()
      ? caches.open(CACHE_NAME).catch(() => null)
      : Promise.resolve(null);
    return this.cachePromise;
  }

  private async loadManifest(): Promise<YearReviewManifest> {
    const kept = await (await this.cache())?.match(this.manifestUrl);
    const blob = kept ? await kept.blob() : await fetchManifest(this.manifestUrl);
    if (!kept) await this.keep(this.manifestUrl, blob);
    const manifest = JSON.parse(await blob.text()) as YearReviewManifest;
    this.files = listFiles(manifest);
    return manifest;
  }

  private ensure(item: MediaFile): Promise<void> {
    let job = this.jobs.get(item.file);
    if (!job) {
      job = this.fill(item).catch((error: unknown) => {
        this.jobs.delete(item.file);
        throw error;
      });
      this.jobs.set(item.file, job);
    }
    return job;
  }

  private async fill(item: MediaFile): Promise<void> {
    const cache = await this.cache();
    await Promise.all(
      this.segments(item).map((segment) =>
        this.inSlot(async () => {
          const kept = this.memory.has(segment.key) || (await cache?.match(segment.key));
          const got = kept ? null : await this.download(segment);
          if (got) await this.keep(segment.key, got.blob);
          this.received.set(segment.key, segment.bytes);
          if (got) await this.rest(got.took);
        })
      )
    );
  }

  private async keep(key: string, blob: Blob): Promise<void> {
    try {
      const cache = await this.cache();
      if (!cache) throw new Error('no cache');
      await cache.put(key, new Response(blob));
    } catch {
      this.memory.set(key, blob);
    }
  }

  private async download(segment: Segment): Promise<{ blob: Blob; took: number }> {
    for (let attempt = 1; ; ) {
      await this.turn();
      const flight = new AbortController();
      const started = performance.now();
      this.flights.add(flight);
      try {
        const blob = await fetchSegment(segment, flight, (received) =>
          this.received.set(segment.key, received)
        );
        return { blob, took: performance.now() - started };
      } catch (error) {
        this.received.delete(segment.key);
        if (!this.calm && !this.urgent) continue; // 自己让开的，不算失败
        if (attempt >= ATTEMPTS) throw error;
        await wait(Math.min(MAX_BACKOFF_MS, 600 * 2 ** attempt) * (0.7 + Math.random() * 0.6));
        attempt += 1;
      } finally {
        this.flights.delete(flight);
      }
    }
  }

  /** 后台下载最多占一半时间；人在等就不歇。 */
  private async rest(took: number): Promise<void> {
    if (this.urgent) return;
    await Promise.race([
      wait(took > SLOW_SEGMENT_MS ? SLOW_REST_MS : took),
      new Promise<void>((resolve) => this.parked.push(resolve)),
    ]);
  }

  /** 没人等、也不闲的时候停在这里。 */
  private async turn(): Promise<void> {
    while (!this.calm && !this.urgent)
      await new Promise<void>((resolve) => this.parked.push(resolve));
  }

  private get slots(): number {
    return this.urgent ? 3 : 1;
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
    const wanted = new Set([
      this.manifestUrl,
      ...this.files.flatMap((item) => this.segments(item).map(({ key }) => key)),
    ]);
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
