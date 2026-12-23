import { FILM_HEIGHT, FILM_WIDTH, type Wordmark } from './manifest';

const SVG = 'http://www.w3.org/2000/svg';
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
};

interface Layout {
  height: number;
  width: number;
  /** 画布相对屏幕的放大倍数 */
  cover: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  star: number;
}

/** 收尾：天光收干净，星独自落下来，成了「秘」字的那一点。屏幕上只剩「秘境」。 */
export class YearReviewEnding {
  private readonly part: (name: string) => SVGElement;
  private readonly backdrop: HTMLElement;
  private layout: Layout;
  private twinkleAt: number | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly mark: Wordmark,
    private readonly startedAt: number,
    /** 第几秒落定，由音乐决定 */
    private readonly landing: number
  ) {
    const find = <T extends Element>(name: string): T => {
      const element = host.querySelector<T>(`[data-end="${name}"]`);
      if (!element) throw new Error(`year review ending: missing ${name}`);
      return element;
    };
    this.part = (name) => find<SVGElement>(name);
    this.backdrop = find<HTMLElement>('backdrop');
    this.part('word').replaceChildren(
      ...mark.k.map(([path, delay]) => {
        const stroke = document.createElementNS(SVG, 'path');
        stroke.setAttribute('d', path);
        stroke.style.setProperty('--s', String(delay));
        return stroke;
      })
    );
    this.layout = this.measure();
    host.dataset.state = 'on';
  }

  resize(): void {
    this.layout = this.measure();
  }

  /** 字写完以后再点，星闪一下 */
  twinkle(now: number): void {
    this.twinkleAt = now;
  }

  draw(now: number): void {
    const { layout, landing } = this;
    const t = (now - this.startedAt) / 1000;
    const after = t - landing;
    const fall = clamp((t - 1.12) / (landing - 1.12));
    const x = layout.fromX + (layout.toX - layout.fromX) * smooth(fall);
    const y = layout.fromY + (layout.toY - layout.fromY) * fall ** 2.4;
    const since = this.twinkleAt === null ? null : (now - this.twinkleAt) / 1000;
    this.backdrop.style.opacity = String(smooth(t / 1.6));

    const shrink = smooth(t / 1.05);
    const falling = layout.cover * 7.4 * (1 - shrink) + layout.star * 1.25 * shrink;
    let size =
      after < 0
        ? falling * (1 - 0.2 * fall)
        : layout.star *
          (1 + 0.9 * Math.exp(-after * 5) * Math.cos(after * 9)) *
          (1 + 0.045 * Math.sin(after * 1.5) * clamp(after - 2));
    let turn = 0;
    let glow = after < 0 ? 1 : 0.1 + 0.9 * Math.exp(-after * 1.1);
    if (since !== null) {
      size *= 1 + 0.9 * Math.exp(-since * 3.2) * clamp(since * 14);
      turn = 90 * (1 - Math.exp(-since * 4.2));
      glow += 0.6 * Math.exp(-since * 2);
    }
    const star = this.part('star');
    star.setAttribute('transform', `translate(${x} ${y}) rotate(${turn}) scale(${size})`);
    star.style.opacity = String(clamp(t / 0.25));
    this.part('glow').style.opacity = String(glow);
    this.drawTrail(x, y, fall, after);
    this.drawRipples(after);
    if (after > 0.12) this.host.dataset.state = 'word';
  }

  private drawTrail(x: number, y: number, fall: number, after: number): void {
    const { height, star } = this.layout;
    const full = height * 0.16;
    const length = fall < 1 ? full * fall * fall : Math.max(0, full * (1 - after * 4));
    const width = Math.max(1, star * 1.1);
    const trail = this.part('trail');
    trail.setAttribute('x', String(x - width / 2));
    trail.setAttribute('y', String(y - length));
    trail.setAttribute('width', String(width));
    trail.setAttribute('height', String(length));
    trail.setAttribute('opacity', String(fall > 0 ? 0.75 * fall : 0));
  }

  private drawRipples(after: number): void {
    const { width, toX, toY } = this.layout;
    for (const [name, delay] of [
      ['ripple-1', 0],
      ['ripple-2', 0.16],
    ] as const) {
      const spread = clamp((after - delay) / 1.5);
      const ripple = this.part(name);
      ripple.setAttribute('cx', String(toX));
      ripple.setAttribute('cy', String(toY));
      ripple.setAttribute('r', String(width * 0.42 * (1 - (1 - spread) ** 3)));
      ripple.setAttribute('stroke-width', String(1.6 * (1 - spread) + 0.2));
      ripple.setAttribute('opacity', String(after > delay ? (1 - spread) ** 1.6 : 0));
    }
  }

  private measure(): Layout {
    const { host, mark } = this;
    const width = host.clientWidth;
    const height = host.clientHeight;
    const cover = Math.max(width / FILM_WIDTH, height / FILM_HEIGHT);
    const unit = (Math.min(width, height * 0.5) * 0.36) / mark.w;
    const left = width / 2 - (mark.w * unit) / 2 - mark.x * unit;
    const base = height * 0.47 + (mark.h * unit) / 2 + mark.y * unit;
    this.part('word').setAttribute(
      'transform',
      `translate(${left} ${base}) scale(${unit} ${-unit})`
    );
    return {
      width,
      height,
      cover,
      fromX: width / 2,
      fromY: height / 2 - 0.27 * FILM_HEIGHT * cover,
      toX: left + mark.star[0] * unit,
      toY: base - mark.star[1] * unit,
      star: (mark.star[2] * unit) / 10,
    };
  }
}
