import { readFile, readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { EntryNotificationDigestData, YearReviewEntry } from '@miniapp/shared';

/**
 * 2026 年终回顾的虚构数据。默认用仓库里的占位素材（每段 1 秒纯色）；
 * 设 ST_UI_YEAR_REVIEW_DIR=<打包输出目录> 就换成真素材，给人看效果用。
 */
export const YEAR_REVIEW_SCENARIOS = {
  'year-review': {
    label: '年终回顾 · 开放',
    description: '素材到齐后全屏浮现一次；关掉或看完后只在「我的」页留入口',
    path: '/characters',
  },
  'year-review-preload': {
    label: '年终回顾 · 开放前',
    description: '只在后台下载素材，不浮现、「我的」页没有入口',
    path: '/characters',
  },
} as const;

type YearReviewScenario = keyof typeof YEAR_REVIEW_SCENARIOS;
const isYearReview = (scenario: string): scenario is YearReviewScenario =>
  scenario in YEAR_REVIEW_SCENARIOS;

const TYPES: Record<string, string> = {
  webm: 'video/webm',
  mp4: 'video/mp4',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  woff2: 'font/woff2',
  jpg: 'image/jpeg',
  json: 'application/json',
};
const PLACEHOLDER = fileURLToPath(new URL('./assets/year-review', import.meta.url));

async function placeholderManifest() {
  const file = async (name: string) => ({
    file: name,
    bytes: (await stat(`${PLACEHOLDER}/${name}`)).size,
  });
  const keys = [1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => (n < 7 ? [`m${n}`, `h${n}`] : [`m${n}`]));
  const clips = Object.fromEntries(
    await Promise.all(keys.map(async (key) => [key, await file(`${key}.webm`)] as const))
  );
  const tone = await file('tone.wav');
  const square = 'M0 0H900V900H0Z';
  return {
    clips,
    audio: { base: tone, upper: tone, finale: tone, note: tone },
    fonts: { regular: await file('regular.woff2'), black: await file('black.woff2') },
    poster: await file('poster.jpg'),
    frames: Array.from({ length: 8 }, () => 30),
    lantern: {
      h3: { at: 0, d: Array.from({ length: 30 }, () => [0.4, 0.4, 0.45, 0.4, 0.4, 0.38]) },
    },
    wordmark: { k: [[square, 0.1]], star: [652, 782, 185], x: 0, y: 0, w: 2200, h: 900 },
    music: {
      loopStart: 0.1,
      loopEnd: 0.3,
      rideAt: 0.1,
      landingAt: 2.1,
      chords: [[0, [74, 76, 81]]],
    },
  };
}

export function createYearReviewFixture(assetBase: string) {
  const realDir = process.env.ST_UI_YEAR_REVIEW_DIR;
  let manifest = 'manifest.json';
  let shown = false;
  if (realDir)
    void readdir(realDir).then((files) => {
      manifest = files.find((name) => name.startsWith('manifest-')) ?? manifest;
    });

  const entry = (scenario: YearReviewScenario): YearReviewEntry => ({
    manifest_url: `${assetBase}/${manifest}`,
    stats:
      scenario === 'year-review'
        ? {
            joined_rank: 5851,
            first_chat_date: '2026-09-04',
            book: '一部《百年孤独》',
            character_count: 8,
            favorite_rounds: 126,
            memory_count: 49,
          }
        : null,
    auto_show: scenario === 'year-review' && !shown,
  });

  return {
    reset() {
      shown = false;
    },
    handle(method: string, path: string, body: unknown, scenario: string): unknown {
      if (!isYearReview(scenario)) return undefined;
      if (method === 'GET' && path === '/api/notifications/entry-digest')
        return {
          account_created_at: '2026-09-04T00:00:00Z',
          unread: [],
          history: [],
          total_unread: 0,
          year_review: entry(scenario),
        } satisfies EntryNotificationDigestData;
      if (method === 'POST' && path === '/api/year-review/event') {
        if ((body as { action?: string }).action === 'shown') shown = true;
        return { recorded: true };
      }
      return undefined;
    },
    /** 素材文件；不是这里的路径返回 null */
    async asset(name: string): Promise<{ type: string; data: Buffer } | null> {
      if (!/^[\w.-]+$/.test(name)) return null;
      const type = TYPES[name.split('.').pop() ?? ''] ?? 'application/octet-stream';
      if (!realDir && name === 'manifest.json')
        return { type, data: Buffer.from(JSON.stringify(await placeholderManifest())) };
      const data = await readFile(`${realDir ?? PLACEHOLDER}/${name}`).catch(() => null);
      return data && { type, data };
    },
  };
}
