import { describe, expect, it } from 'vitest';
import {
  chapterFingerprint,
  openingSummary,
  reflowHardWraps,
  splitChapters,
  trialParagraphs,
  verifyChapters,
} from './chapters.js';

const para = (n: number, ch = '字') => `${ch.repeat(n - 1)}。`;

describe('splitChapters', () => {
  it('keeps short texts as one chapter', () => {
    const text = `${para(300)}\n${para(200)}`;
    const chapters = splitChapters(text);
    expect(chapters).toHaveLength(1);
    expect(verifyChapters(text, chapters)).toBe(true);
  });

  it('splits long texts at paragraph breaks into balanced chapters ≤ max', () => {
    const text = Array.from({ length: 70 }, () => para(500)).join('\n'); // 约 3.5 万字
    const chapters = splitChapters(text, 10_000);
    expect(chapters).toHaveLength(4);
    expect(chapters.every((c) => c.length <= 10_000 && c.length > 6_000)).toBe(true);
    expect(chapters.every((c) => c.endsWith('。'))).toBe(true); // 段落边界
    expect(verifyChapters(text, chapters)).toBe(true);
  });

  it('falls back to sentence ends, then a hard cut, for texts without line breaks', () => {
    const sentences = Array.from({ length: 300 }, () => para(80)).join('');
    const bySentence = splitChapters(sentences, 10_000);
    expect(bySentence.every((c) => c.length <= 10_000 && c.endsWith('。'))).toBe(true);
    expect(verifyChapters(sentences, bySentence)).toBe(true);

    const solid = '字'.repeat(25_000);
    const hard = splitChapters(solid, 10_000);
    expect(hard.every((c) => c.length <= 10_000)).toBe(true);
    expect(verifyChapters(solid, hard)).toBe(true);
  });

  it('keeps chapters balanced without a tiny tail when only sentence ends are available', () => {
    const text = Array.from({ length: 251 }, () => para(80)).join(''); // 20080 字，无换行
    const chapters = splitChapters(text, 10_000);
    expect(chapters).toHaveLength(3);
    expect(Math.min(...chapters.map((c) => c.length))).toBeGreaterThan(6_000);
    expect(verifyChapters(text, chapters)).toBe(true);
  });

  it('does not leave a tiny tail after a huge paragraph near the limit', () => {
    const text = `${para(9_990)}\n${para(30)}`; // 第一段几乎占满一章
    const chapters = splitChapters(text, 10_000);
    expect(chapters).toHaveLength(2);
    expect(Math.min(...chapters.map((c) => c.length))).toBeGreaterThan(2_000);
    expect(verifyChapters(text, chapters)).toBe(true);
  });

  it('never splits a surrogate pair', () => {
    const text = '😀'.repeat(8_000); // 16000 UTF-16 码元，无标点无换行
    const chapters = splitChapters(text, 10_000);
    expect(chapters.every((c) => !/[\ud800-\udbff]$/.test(c))).toBe(true);
    expect(verifyChapters(text, chapters)).toBe(true);
  });

  it('returns nothing for blank input and verify rejects empty or oversized chapters', () => {
    expect(splitChapters(' \n\n ')).toEqual([]);
    expect(verifyChapters('abc', [])).toBe(false);
    expect(verifyChapters('a'.repeat(10), ['a'.repeat(10)], 5)).toBe(false);
  });
});

describe('openingSummary', () => {
  it('skips title and heading lines and takes the first 100 characters', () => {
    const text = `原始书名【标签】\n\n第一章 雨夜\n${'正'.repeat(150)}`;
    const summary = openingSummary(text, ['原始书名', '新书名']);
    expect(summary).toBe('正'.repeat(100));
  });

  it('joins paragraphs with a single space and keeps short texts whole', () => {
    expect(openingSummary('第一段\n\n第二段', [])).toBe('第一段 第二段');
  });
});

describe('chapterFingerprint', () => {
  it('changes when the chapter boundaries change', () => {
    expect(chapterFingerprint(['ab', 'c'])).not.toBe(chapterFingerprint(['a', 'bc']));
    expect(chapterFingerprint(['ab', 'c'])).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('trialParagraphs', () => {
  it('gives whole paragraphs while they fit and never exceeds the limit', () => {
    const paragraphs = [para(600), para(600), para(600)];
    const trial = trialParagraphs(paragraphs, 1500);
    expect(trial.paragraphs).toEqual([para(600), para(600)]);
    expect(trial.chars).toBe(1200);
  });

  it('cuts the next paragraph at a sentence end when too little was given', () => {
    const long = `${'甲'.repeat(299)}。${'乙'.repeat(299)}。${'丙'.repeat(2000)}`;
    const trial = trialParagraphs([para(200), long], 1500);
    expect(trial.paragraphs[1]).toBe(`${'甲'.repeat(299)}。${'乙'.repeat(299)}。`);
    expect(trial.chars).toBe(800);
    expect(trial.chars).toBeLessThanOrEqual(1500);
  });

  it('hard-cuts a single paragraph without sentence ends, keeping surrogate pairs whole', () => {
    const emoji = '😀'; // 2 UTF-16 units
    const text = `${'字'.repeat(9)}${emoji}${'字'.repeat(100)}`;
    const trial = trialParagraphs([text], 10);
    expect(trial.paragraphs).toEqual(['字'.repeat(9)]);
    expect(trial.chars).toBe(9);
  });

  it('returns everything when the chapter is shorter than the limit', () => {
    const trial = trialParagraphs([para(100), para(100)], 1500);
    expect(trial.paragraphs).toHaveLength(2);
    expect(trial.chars).toBe(200);
    expect(trialParagraphs([], 1500)).toEqual({ paragraphs: [], chars: 0 });
  });
});

describe('reflowHardWraps', () => {
  // 来源网站按 33 个汉字（显示宽度 66）定宽折行：段落被切成整行 + 一截尾巴
  const wrapped = (paragraph: string) => paragraph.match(/.{1,33}/gu)!.join('\n');
  const paragraphs = Array.from(
    { length: 12 },
    (_, i) => `${'甲乙丙丁戊'.repeat(14)}${i}号段落到此为止。`
  );

  it('joins lines broken at the source wrap width back into paragraphs', () => {
    const text = paragraphs.map(wrapped).join('\n');
    expect(reflowHardWraps(text)).toBe(paragraphs.join('\n'));
  });

  it('keeps well-formatted text unchanged', () => {
    const text = paragraphs.join('\n');
    expect(reflowHardWraps(text)).toBe(text);
  });

  it('does not join across blank lines or into chapter headings', () => {
    const text = [wrapped(paragraphs[0]!), ...paragraphs.slice(1, 6).map(wrapped)]
      .join('\n')
      .concat(`\n${'字'.repeat(33)}\n第二章 夜雨\n${'字'.repeat(33)}\n\n后文。`);
    const out = reflowHardWraps(text).split('\n');
    expect(out).toContain('第二章 夜雨');
    expect(out).toContain('后文。');
    expect(out).toContain('');
  });

  it('never drops characters and keeps chapter splitting verifiable', () => {
    const text = Array.from({ length: 30 }, () => paragraphs.map(wrapped).join('\n')).join('\n');
    const out = reflowHardWraps(text);
    expect(out.replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
    const chapters = splitChapters(text, 10_000);
    expect(verifyChapters(text, chapters)).toBe(true);
    expect(chapters.every((c) => c.endsWith('。'))).toBe(true); // 切点落在真正的段末
  });
});
