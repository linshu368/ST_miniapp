#!/usr/bin/env node
/**
 * A/B 实验的两个小工具，规则见 docs/experiments/README.md。
 *
 *   node scripts/experiments.mjs check [--live]     对照 running.md、代码（--live 再加生产配置），列出该收口的实验
 *   node scripts/experiments.mjs compact [--apply]  经验卡按结束时间往下挪，越久留得越少
 *
 * check 只提醒，始终以 0 退出；compact 只挪动和删减、不改写内容，不带 --apply 只列出。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNNING_FILE =
  process.env.EXPERIMENT_RUNNING ?? path.join(ROOT, 'docs/experiments/running.md');
const CARDS_FILE = process.env.EXPERIMENT_CARDS ?? path.join(ROOT, 'docs/experiments/cards.md');
const CONTRACT = path.join(ROOT, 'packages/shared/src/api/growth-experiments.ts');
const CLOSE_DAYS = 7;
/** cards.md 的三段。months 是结束满几个月进这一段 */
const TIERS = [
  { title: '一个月内', months: 0 },
  { title: '1～4 个月', months: 1 },
  { title: '4 个月以前', months: 4 },
];
/** 进第二段时删掉的次要指标；看得出差别的行一律留着，免得删掉真正有用的发现 */
const MINOR_ROW = /^\| (?:进组后 72 小时聊满 (?:5|10) 轮|进组次日回来|进组第 3 天回来) /;
const NOTABLE = '看得出差别';

/** 北京时间的今天；日期都是 YYYY-MM-DD，直接按字符串比大小 */
const today =
  process.env.EXPERIMENT_TODAY ??
  new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });

function shift(date, { days = 0, months = 0 }) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function readActive(text) {
  return [...text.matchAll(/^\| *`([^`]+)` *\|([^|]*)\|([^|]*)\|([^|]*)\|/gm)].map((m) => ({
    key: m[1],
    status: m[2].trim(),
    start: m[3].trim(),
    end: m[4].trim(),
  }));
}

/** 代码里还挂着的实验：contract 是契约里登记的 key，tagged 是打了 [EXP: key] 注释的 */
function readCodeKeys() {
  const contract = new Set();
  for (const m of readFileSync(CONTRACT, 'utf8').matchAll(/EXP_\w+_KEY\s*=\s*'([^']+)'/g))
    contract.add(m[1]);
  let found = '';
  try {
    // 执行过的迁移不许改，里面的旧标记不算残留
    const scope = ['packages', ':!packages/shared/migrations'];
    found = execFileSync('git', ['grep', '-hoE', '\\[EXP: [^]]+\\]', '--', ...scope], {
      cwd: ROOT,
      encoding: 'utf8',
    });
  } catch (err) {
    if (err.status !== 1) throw err; // 1 = 没有匹配
  }
  const tagged = new Set([...found.matchAll(/\[EXP: ([^\]]+)\]/g)].map((m) => m[1].trim()));
  return { code: new Set([...contract, ...tagged]), tagged };
}

function readLiveConfig() {
  try {
    const out = execFileSync(
      'pnpm',
      ['-s', '-w', 'admin', 'config', 'get', 'growth_experiments', '--json'],
      { cwd: ROOT, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    return JSON.parse(out).data.value;
  } catch {
    console.log('生产配置没读到（可能要先登录运营平台），这次只对照 running.md 和代码。\n');
    return null;
  }
}

function check(live) {
  const active = readActive(readFileSync(RUNNING_FILE, 'utf8'));
  const byKey = new Map(active.map((row) => [row.key, row]));
  const { code, tagged } = readCodeKeys();
  const notes = [];

  for (const { key, status, start, end } of active) {
    if (!['准备中', '进行中', '待收口'].includes(status))
      notes.push(`${key}：状态「${status}」不认识`);
    const validEnd = /^\d{4}-\d{2}-\d{2}$/.test(end);
    if (status !== '准备中' && !validEnd) notes.push(`${key}：没写结束日期`);
    else if (validEnd && today > shift(end, { days: CLOSE_DAYS }))
      notes.push(`${key}：${end} 到期，已超过 ${CLOSE_DAYS} 天没收口 ←←`);
    else if (validEnd && today >= end) notes.push(`${key}：${end} 到期，该收口了`);
    if (status === '准备中' && today > shift(start, { days: CLOSE_DAYS }))
      notes.push(`${key}：准备了超过 ${CLOSE_DAYS} 天还没开，开或删`);
    if (!code.has(key)) notes.push(`${key}：代码里已经没有了，该从 running.md 移到 cards.md`);
    else if (!tagged.has(key)) notes.push(`${key}：代码里没打 [EXP: ${key}] 标记，收口时容易删漏`);
  }
  for (const key of code) if (!byKey.has(key)) notes.push(`${key}：代码里有，running.md 没登记`);

  const config = live ? readLiveConfig() : null;
  for (const [key, rule] of Object.entries(config ?? {})) {
    const status = byKey.get(key)?.status;
    if (!code.has(key)) notes.push(`${key}：代码已删，生产配置里还留着条目`);
    else if (!rule.enabled && status !== '准备中') notes.push(`${key}：生产已关，代码还在`);
    else if (rule.enabled && status === '准备中')
      notes.push(`${key}：生产已开，running.md 还写着准备中`);
    else if (rule.enabled && rule.split_bps >= 10_000 && status !== '待收口')
      notes.push(`${key}：已经 100% 放量，不再是实验，转正或下线`);
  }

  const due = planCards(readFileSync(CARDS_FILE, 'utf8')).moves.length;
  if (due) notes.push(`cards.md 有 ${due} 张卡该往下挪：跑 pnpm exp:compact，随这次发布一起提交`);

  console.log(`现在 ${active.length} 个实验（${today}）`);
  console.log(notes.length ? notes.map((n) => `- ${n}`).join('\n') : '没有需要处理的。');
}

const field = (card, name) => card.match(new RegExp(`^- ${name}：(.+)$`, 'm'))?.[1].trim();

/** 第二段：去掉次要指标和当时另算的数，其余不动 */
function trimCard(card) {
  return card
    .split('\n')
    .filter((line) => !line.startsWith('- 当时记录'))
    .filter((line) => !MINOR_ROW.test(line) || line.includes(NOTABLE))
    .join('\n');
}

/** 第三段：一行，只留做法、条件和结论 */
function toLine(card, closed) {
  const parts = ['实验', '做法', '条件', '结论'].map((name) => field(card, name));
  if (parts.some((part) => !part)) return null;
  return `- ${closed[1]} ${closed[2]}｜${card.match(/^### (.+)$/m)[1]}｜${parts.join('｜')}`;
}

function planCards(text) {
  const [intro, ...sections] = text.split(/\n(?=## (?:一个月内|1～4 个月|4 个月以前)\n)/);
  if (
    sections.length !== TIERS.length ||
    !TIERS.every((t, i) => sections[i].startsWith(`## ${t.title}\n`))
  )
    throw new Error(`cards.md 要依次有这三段：${TIERS.map((t) => t.title).join('、')}`);

  const [recentHead, ...recent] = sections[0].trimEnd().split(/\n(?=### )/);
  const [middleHead, ...middle] = sections[1].trimEnd().split(/\n(?=### )/);
  const [oldHead, ...oldLines] = sections[2].trimEnd().split(/\n(?=- )/);
  const next = { recent: [], middle: [], lines: [] };
  const moves = [];
  for (const [tier, cards] of [recent, middle].entries()) {
    for (const card of cards) {
      const stay = () => next[tier === 0 ? 'recent' : 'middle'].push(card.trimEnd());
      const closed = field(card, '时间')?.match(/～ *(\d{4}-\d{2}-\d{2})，(.+)$/);
      const target = closed
        ? TIERS.findLastIndex((t) => shift(closed[1], { months: t.months }) <= today)
        : tier;
      // 只往下挪；格式不对的原样留着，宁可不压也不丢内容
      const moved = target <= tier ? null : target === 1 ? trimCard(card) : toLine(card, closed);
      if (!moved) {
        stay();
        continue;
      }
      next[target === 1 ? 'middle' : 'lines'].push(moved.trimEnd());
      moves.push(`${card.match(/^### (.+)$/m)[1]} → ${TIERS[target].title}`);
    }
  }
  const section = (head, items, gap) => [head.trimEnd(), ...items].join(gap);
  const result = [
    intro.trimEnd(),
    section(recentHead, next.recent, '\n\n'),
    section(middleHead, next.middle, '\n\n'),
    [oldHead.trimEnd(), [...next.lines, ...oldLines].join('\n')].filter(Boolean).join('\n\n'),
  ].join('\n\n');
  return { moves, result: `${result}\n` };
}

function compact(apply) {
  const { moves, result } = planCards(readFileSync(CARDS_FILE, 'utf8'));
  if (!moves.length) return console.log('没有该往下挪的经验卡');
  console.log(moves.map((move) => `- ${move}`).join('\n'));
  if (apply) writeFileSync(CARDS_FILE, result);
}

const [command, flag] = process.argv.slice(2);
if (command === 'check') check(flag === '--live');
else if (command === 'compact') compact(flag === '--apply');
else {
  console.error('用法：node scripts/experiments.mjs check [--live] | compact [--apply]');
  process.exitCode = 2;
}
