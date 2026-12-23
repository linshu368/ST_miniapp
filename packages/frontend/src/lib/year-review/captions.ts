import type { YearReviewStats } from '@miniapp/shared';

/** 角色名一律不出现，后端也不传。 */
export const FAVORITE = '你最喜欢的角色';

type Headline = string | readonly [before: string, count: number, after: string];
export type Caption = readonly [line: string, headline: Headline];

export const formatCount = (value: number) => value.toLocaleString('en-US');

function monthDay(date: string): string {
  const [, month, day] = date.split('-');
  return `${Number(month)} 月 ${Number(day)} 日`;
}

/** 前六段各一条；后面是动画和收尾，没有字。 */
export function yearReviewCaptions(stats: YearReviewStats): Caption[] {
  const { character_count: characters, memory_count: memories } = stats;
  return [
    [`你是第 ${stats.joined_rank} 位`, '走进秘境的人'],
    ['你们写下的', `约${stats.book}`],
    [
      characters > 1 ? `今年遇见 ${formatCount(characters)} 位，其中就有` : '这一年，你只遇见了',
      FAVORITE,
    ],
    [FAVORITE, ['陪你走了 ', stats.favorite_rounds, ' 轮']],
    memories > 0
      ? [`${formatCount(memories)} 件小事`, '他们都还记得']
      : [`${monthDay(stats.first_chat_date)}种下的`, '已经开花了'],
    ['这一年走过的地方', '都在这里'],
  ];
}

interface Block {
  element: HTMLElement;
  headline: HTMLElement;
  counter: { element: HTMLElement; to: number } | null;
}

function letters(parent: HTMLElement, text: string, from: number): void {
  [...text].forEach((letter, index) => {
    const span = document.createElement('span');
    span.style.setProperty('--i', (index + from).toFixed(1));
    span.textContent = letter === ' ' ? '\u00a0' : letter;
    parent.append(span);
  });
}

function buildBlock([line, headline]: Caption): Block {
  const element = document.createElement('div');
  const first = document.createElement('p');
  const second = document.createElement('h2');
  const from = line.length * 0.5;
  letters(first, line, 0);
  let counter: Block['counter'] = null;
  if (typeof headline === 'string') letters(second, headline, from);
  else {
    const [before, count, after] = headline;
    const holder = document.createElement('span');
    const digits = document.createElement('b');
    const text = formatCount(count);
    const commas = text.split(',').length - 1;
    // 数字滚动时宽度不变，旁边的字不晃
    digits.style.width = `${((text.length - commas) * 0.6 + commas * 0.3 + 0.1).toFixed(2)}em`;
    digits.textContent = text;
    holder.style.setProperty('--i', String(from + 4));
    holder.append(digits);
    letters(second, before, from);
    second.append(holder);
    letters(second, after, from + 5);
    counter = { element: digits, to: count };
  }
  element.append(first, second);
  return { element, headline: second, counter };
}

/** 画面底部那两行字：一次只亮一条，数字从 1 滚上去。 */
export class YearReviewCaptionLayer {
  private readonly blocks: Block[];
  private rolling: { counter: NonNullable<Block['counter']>; at: number; ms: number } | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly shade: HTMLElement,
    captions: readonly Caption[]
  ) {
    this.blocks = captions.map(buildBlock);
    host.replaceChildren(...this.blocks.map((block) => block.element));
    this.fit();
  }

  has(index: number): boolean {
    return index in this.blocks;
  }

  /** 太长的标题等比缩小，保证一行放得下 */
  fit(): void {
    const room = this.host.clientWidth * 0.88;
    for (const { headline } of this.blocks) {
      headline.style.setProperty('--k', '1');
      const width = [...headline.children].reduce(
        (sum, child) => sum + (child as HTMLElement).offsetWidth,
        0
      );
      if (width > 0) headline.style.setProperty('--k', Math.min(1, room / width).toFixed(3));
    }
  }

  /** index 为 null 时全部收起；quick 用于用户等不及点了一下 */
  show(index: number | null, now: number, quick = false): void {
    this.blocks.forEach(({ element }, at) => {
      if (at === index) element.dataset.state = 'in';
      else if (element.dataset.state === 'in') element.dataset.state = 'out';
    });
    const block = index === null ? undefined : this.blocks[index];
    this.shade.dataset.on = String(Boolean(block));
    this.rolling = block?.counter
      ? { counter: block.counter, at: now + (quick ? 0 : 250), ms: quick ? 900 : 2300 }
      : null;
  }

  tick(now: number): void {
    if (!this.rolling) return;
    const { counter, at, ms } = this.rolling;
    const x = Math.min(1, Math.max(0, (now - at) / ms));
    const eased = 1 - (1 - x) ** 3;
    counter.element.textContent = formatCount(Math.max(1, Math.round(counter.to * eased)));
    if (x >= 1) this.rolling = null;
  }
}
