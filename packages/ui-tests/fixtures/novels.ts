import {
  NOVEL_FEED_PAGE_SIZE,
  NOVEL_LIKED_PAGE_SIZE,
  NOVEL_TAGS,
  type GetLikedNovelsData,
  type GetNovelChapterData,
  type GetNovelDetailData,
  type GetNovelFeedData,
  type NovelAccess,
  type NovelChapterTrial,
  type NovelPaywall,
  type NovelProgress,
  type NovelSummary,
  type SetNovelLikeData,
  type UnlockNovelData,
} from '@miniapp/shared';

/**
 * 小说的本地虚构数据：40 部、书名 / 简介 / 正文全部是占位文字，与真实书库无关。
 * 所有场景都提供 /api/novels*（底栏「小说」常驻）；novels 场景带一条阅读进度和两本已喜欢，
 * novels-error 场景让列表接口失败。
 * 付费书（喜欢数 ≥ 999，即前 24 部）：novels 场景按会员看（全本）；novels-paywall 场景按非会员看（试读 + 星尘解锁）。
 */
export const NOVEL_SCENARIOS = {
  novels: {
    label: '小说',
    description:
      '继续阅读、热门榜横滑、标签筛选、详情、喜欢即收藏、两种阅读方式、目录跳章（会员视角）',
  },
  'novels-paywall': {
    label: '小说付费墙',
    description: '非会员：付费书详情「免费试读」、读到试读末尾弹解锁、星尘解锁后接着读',
  },
  'novels-error': { label: '小说列表失败', description: '列表加载失败与重试入口' },
} as const;

export const NOVEL_NOT_FOUND = Symbol('novel-not-found');
export const NOVEL_LOCKED = Symbol('novel-locked');

const PAYWALL = { min_likes: 999, trial_chars: 1500, unlock_credits: 180 } as const;

const TITLES = [
  '雨夜客栈',
  '魔域护法',
  '长夜无灯',
  '她的第七封信',
  '白塔之下',
  '惊蛰',
  '反派的女仆',
  '月落江南',
  '废墟图书馆',
  '不夜城',
  '听雪楼',
  '女上司的辞职信',
  '山海未眠',
  '旧梦回廊',
  '南风知我意',
  '霜降',
  '烟雨客栈',
  '银河尽头的旅店',
  '重回雨季',
  '精灵王的契约',
  '督军府旧事',
  '无限副本',
  '青灯照骨',
  '孤城来客',
  '逆光而行',
  '沉舟记',
  '星河旅人',
  '镜中城',
  '潮汐之间',
  '北境来信',
  '夜航船',
  '白衣客',
  '烛影',
  '南山',
  '听潮',
  '青梧',
  '晚来天欲雪',
  '风过长街',
  '海雾',
  '最后一班电车',
];
// 取自标签库（与打标 prompt 一致），按书库里可能的常见程度排：越靠前越常见，抽到的概率越高
const TAGS = [
  '现代',
  '纯爱',
  '校园',
  '人妻',
  'NTR',
  '强制',
  '御姐',
  '姐姐',
  '老师',
  '女上司',
  '调教',
  '古风',
  '修仙',
  '穿越',
  '黑丝',
  '熟女',
].filter((tag) => NOVEL_TAGS.has(tag));
const PARAGRAPHS = [
  '雨是从傍晚开始下的。码头上的灯一盏一盏亮起来，照着积水里摇晃的影子，像一群迟迟不肯散去的旧人。',
  '她把伞收起来，靠在门边，抖落的水珠在木地板上洇开一小片深色。柜台后的人抬了抬眼，没有说话，只把一盏热茶推到她面前。',
  '“你来晚了三年。”他终于开口，声音很低，像是怕惊动了屋檐下躲雨的燕子。',
  '她没有接话。窗外的汽笛声远远传来，一艘船正缓缓离港，船尾拖着一道白色的水痕，很快就被夜色吞没了。',
  '桌上那封信已经泛黄，边角卷起，火漆印还是完整的。她认得那个印记，也认得信封上那一行歪歪扭扭的字。',
  '那年冬天很冷，港口结了薄冰。所有人都说，那艘船不会再回来了，只有她每天傍晚都到码头上站一会儿。',
  '茶凉了。他起身去换，背影比记忆里瘦了许多。她忽然想起很多年前，他也是这样站在灶台前，笨手笨脚地替她煮一碗面。',
  '雨更大了。屋檐下的燕子缩成一团，偶尔扑一下翅膀。她把信收进怀里，站起身来，说：“那就去那个地址看看。”',
];

interface NovelSeed {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  stars: number;
  chapterCount: number;
}

const pick = (i: number, n: number) => (i * 7919 + 13) % n;
/** 偏向前面的下标：平方让常见标签出现得更多 */
const skewed = (i: number) => Math.floor(TAGS.length * (pick(i, 997) / 997) ** 2);
const SEEDS: NovelSeed[] = TITLES.map((title, i) => ({
  id: `00000000-0000-4000-9000-${String(i + 1).padStart(12, '0')}`,
  title,
  summary: (PARAGRAPHS[i % PARAGRAPHS.length]! + PARAGRAPHS[(i + 3) % PARAGRAPHS.length]!).slice(
    0,
    100
  ),
  tags: [...new Set([0, 1, 2, 3, 4, 5].map((k) => TAGS[skewed(i * 6 + k)]!))],
  stars: i < 24 ? 999 : 200 + pick(i, 700),
  // 「山海未眠」是长篇（几百章）：详情目录用剧集式数字格子 + 分段
  chapterCount: title === '山海未眠' ? 186 : 1 + (i % 12),
}));

function chapterParagraphs(no: number): string[] {
  return Array.from({ length: 30 }, (_, k) => PARAGRAPHS[(no * 3 + k) % PARAGRAPHS.length]!);
}

/** 与后端一致的整段试读（示意数据每段都短，只需整段截取） */
function trialOf(paragraphs: string[], chapterCount: number) {
  const out: string[] = [];
  let chars = 0;
  for (const p of paragraphs) {
    if (chars + p.length > PAYWALL.trial_chars) break;
    out.push(p);
    chars += p.length;
  }
  const chapterChars = paragraphs.reduce((sum, p) => sum + p.length, 0);
  const trial: NovelChapterTrial = {
    chars,
    chapter_chars: chapterChars,
    remaining_chars: chapterChars * chapterCount - chars,
  };
  return { paragraphs: out, trial };
}

export function createNovelFixture() {
  let liked = new Set<string>();
  let platformLikes = new Map<string, number>();
  let progress = new Map<string, NovelProgress & { at: number }>();
  let member = true;
  let unlocked = new Set<string>();

  const summary = (seed: NovelSeed): NovelSummary => ({
    id: seed.id,
    title: seed.title,
    summary: seed.summary,
    tags: seed.tags,
    like_count: seed.stars + (platformLikes.get(seed.id) ?? 0),
    liked: liked.has(seed.id),
  });
  const find = (id: string) => SEEDS.find((seed) => seed.id === id);
  const paywallOf = (seed: NovelSeed): NovelPaywall | null => {
    if (summary(seed).like_count < PAYWALL.min_likes) return null;
    const access: NovelAccess = member ? 'vip' : unlocked.has(seed.id) ? 'unlocked' : 'trial';
    return {
      access,
      trial_chars: PAYWALL.trial_chars,
      unlock_credits: PAYWALL.unlock_credits,
      vip_expired: false,
    };
  };
  const tagCounts = () => {
    const counts = new Map<string, number>();
    for (const seed of SEEDS)
      for (const tag of seed.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).map(([tag]) => tag);
  };

  function feed(url: URL): GetNovelFeedData {
    const tag = url.searchParams.get('tag');
    const q = url.searchParams.get('q');
    // 免费畅读不放付费书；搜索搜全库
    const freeOnly = !q && url.searchParams.get('zone') === 'free';
    const offset = Number(url.searchParams.get('cursor') ?? 0);
    const ordered = [...SEEDS].sort(
      (a, b) => pick(SEEDS.indexOf(a), 97) - pick(SEEDS.indexOf(b), 97)
    );
    const filtered = ordered.filter(
      (s) =>
        (!freeOnly || summary(s).like_count < PAYWALL.min_likes) &&
        (!tag || s.tags.includes(tag)) &&
        (!q || s.title.includes(q) || s.tags.some((t) => t.includes(q)))
    );
    const first = offset === 0 && !tag && !q;
    const latest = [...progress.entries()].sort((a, b) => b[1].at - a[1].at)[0];
    const latestSeed = latest ? find(latest[0]) : undefined;
    return {
      top_tags: first ? tagCounts().slice(0, 9) : null,
      continue_reading:
        first && latest && latestSeed
          ? {
              novel: summary(latestSeed),
              chapter_count: latestSeed.chapterCount,
              progress: { chapter_no: latest[1].chapter_no, position: latest[1].position },
            }
          : null,
      items: filtered.slice(offset, offset + NOVEL_FEED_PAGE_SIZE).map(summary),
      next_cursor:
        offset + NOVEL_FEED_PAGE_SIZE < filtered.length
          ? String(offset + NOVEL_FEED_PAGE_SIZE)
          : null,
    };
  }

  function likedList(url: URL): GetLikedNovelsData {
    const offset = Number(url.searchParams.get('cursor') ?? 0);
    const ids = [...liked].reverse();
    return {
      items: ids.slice(offset, offset + NOVEL_LIKED_PAGE_SIZE).flatMap((id) => {
        const seed = find(id);
        if (!seed) return [];
        const p = progress.get(id);
        return [
          {
            ...summary(seed),
            progress: p ? { chapter_no: p.chapter_no, position: p.position } : null,
          },
        ];
      }),
      next_cursor:
        offset + NOVEL_LIKED_PAGE_SIZE < ids.length ? String(offset + NOVEL_LIKED_PAGE_SIZE) : null,
    };
  }

  function byId(
    method: string,
    rest: string[],
    body: unknown
  ): unknown | typeof NOVEL_NOT_FOUND | typeof NOVEL_LOCKED | undefined {
    const [id, action, no] = rest;
    const seed = id ? find(id) : undefined;
    if (!seed) return NOVEL_NOT_FOUND;
    if (!action && method === 'GET') {
      const p = progress.get(seed.id);
      return {
        novel: {
          ...summary(seed),
          chapter_count: seed.chapterCount,
          progress: p ? { chapter_no: p.chapter_no, position: p.position } : null,
          paywall: paywallOf(seed),
        },
      } satisfies GetNovelDetailData;
    }
    if (action === 'chapters' && method === 'GET') {
      const n = Number(no);
      if (!Number.isInteger(n) || n < 1 || n > seed.chapterCount) return NOVEL_NOT_FOUND;
      const trialOnly = paywallOf(seed)?.access === 'trial';
      if (trialOnly && n > 1) return NOVEL_LOCKED;
      const full = chapterParagraphs(n);
      const { paragraphs, trial } = trialOnly
        ? trialOf(full, seed.chapterCount)
        : { paragraphs: full, trial: null };
      return {
        chapter: {
          novel_id: seed.id,
          chapter_no: n,
          chapter_count: seed.chapterCount,
          title: `第 ${n} 章`,
          paragraphs,
          trial,
        },
      } satisfies GetNovelChapterData;
    }
    if (action === 'unlock' && method === 'POST') {
      const paywall = paywallOf(seed);
      if (!paywall) return { outcome: 'free', charged_credits: 0 } satisfies UnlockNovelData;
      if (paywall.access !== 'trial')
        return {
          outcome: paywall.access === 'vip' ? 'vip' : 'already_unlocked',
          charged_credits: 0,
        } satisfies UnlockNovelData;
      unlocked.add(seed.id);
      return {
        outcome: 'charged',
        charged_credits: PAYWALL.unlock_credits,
      } satisfies UnlockNovelData;
    }
    if (action === 'like' && method === 'PUT') {
      const want = (body as { liked?: unknown })?.liked === true;
      if (want !== liked.has(seed.id)) {
        if (want) liked.add(seed.id);
        else liked.delete(seed.id);
        platformLikes.set(
          seed.id,
          Math.max(0, (platformLikes.get(seed.id) ?? 0) + (want ? 1 : -1))
        );
      }
      return { liked: want, like_count: summary(seed).like_count } satisfies SetNovelLikeData;
    }
    if (action === 'progress' && method === 'PUT') {
      const value = body as { chapter_no?: number; position?: number };
      progress.set(seed.id, {
        chapter_no: Math.min(seed.chapterCount, Math.max(1, Number(value?.chapter_no) || 1)),
        position: Math.min(1, Math.max(0, Number(value?.position) || 0)),
        at: Date.now(),
      });
      return { saved: true };
    }
    return undefined;
  }

  return {
    reset(scenario: string) {
      liked = new Set();
      platformLikes = new Map();
      progress = new Map();
      member = scenario !== 'novels-paywall';
      unlocked = new Set();
      if (scenario === 'novels') {
        liked = new Set([SEEDS[1]!.id, SEEDS[4]!.id]);
        progress.set(SEEDS[2]!.id, { chapter_no: 2, position: 0.4, at: Date.now() });
      }
    },
    handle(
      method: string,
      path: string,
      url: URL,
      body: unknown
    ): unknown | typeof NOVEL_NOT_FOUND | typeof NOVEL_LOCKED | undefined {
      if (path === '/api/novels/feed' && method === 'GET') return feed(url);
      if (path === '/api/novels/liked' && method === 'GET') return likedList(url);
      const match = path.match(
        /^\/api\/novels\/([^/]+)(?:\/(chapters|like|progress|unlock)(?:\/(\d+))?)?$/
      );
      if (!match) return undefined;
      return byId(
        method,
        match.slice(1).filter((part): part is string => part !== undefined),
        body
      );
    },
  };
}
