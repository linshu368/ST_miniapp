import {
  context2d,
  FILM_FONT,
  FILM_HEIGHT as H,
  FILM_WIDTH as W,
  filmCanvas,
  STAR_PATH,
} from './manifest';

const CX = W / 2;
/** 片中那颗星亮起的地方 */
const CY = H * 0.4376;
const WATERLINE = 947;
const SIDE = 132;
const BASELINE = 594;

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => x * x * (3 - 2 * x);

/** 按真实笔画量宽度（各浏览器 measureText 不一致），让四个数字两端对齐。 */
function digitEdges(digit: string, font: string): [left: number, right: number] {
  const context = context2d(filmCanvas(), { willReadFrequently: true });
  context.font = font;
  context.fillText(digit, 200, BASELINE);
  const { data } = context.getImageData(0, 410, W, 190);
  let left = W;
  let right = 0;
  for (let at = 3; at < data.length; at += 4) {
    if ((data[at] ?? 0) <= 90) continue;
    const x = (at >> 2) % W;
    left = Math.min(left, x);
    right = Math.max(right, x);
  }
  return [200 - left, right - 200];
}

function paintYear(fill: string | CanvasGradient): HTMLCanvasElement {
  const canvas = filmCanvas();
  const context = context2d(canvas);
  const digits = [...'2026'];
  context.fillStyle = fill;
  context.font = `500 232px ${FILM_FONT}`;
  const edges = digits.map((digit) => digitEdges(digit, context.font));
  const ink = edges.reduce((sum, [left, right]) => sum + left + right, 0);
  const gap = (W - SIDE * 2 - ink) / 3;
  let x = SIDE;
  digits.forEach((digit, index) => {
    const [left, right] = edges[index] ?? [0, 0];
    context.fillText(digit, x + left, BASELINE);
    x += left + right + gap;
  });
  return canvas;
}

function paintRow(): HTMLCanvasElement {
  const canvas = filmCanvas();
  const context = context2d(canvas);
  context.font = `500 41px ${FILM_FONT}`;
  context.textBaseline = 'middle';
  context.fillStyle = '#f0d9b0';
  context.textAlign = 'left';
  context.fillText('年', SIDE + 2, CY + 2);
  context.textAlign = 'right';
  context.fillText('终', W - SIDE - 2, CY + 2);
  return canvas;
}

function drawStar(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  alpha: number
): void {
  context.save();
  context.translate(x, y);
  context.globalAlpha = alpha;
  const glow = context.createRadialGradient(0, 0, 0, 0, 0, radius * 4.4);
  glow.addColorStop(0, '#ffd99470');
  glow.addColorStop(0.3, '#ffd99422');
  glow.addColorStop(1, '#ffd99400');
  context.fillStyle = glow;
  context.fillRect(-radius * 5, -radius * 5, radius * 10, radius * 10);
  context.scale(radius / 10, radius / 10);
  context.fillStyle = '#ffe9c4';
  context.fill(new Path2D(STAR_PATH));
  context.restore();
}

/** 片头：空湖上的 2026。加载多少就亮多少；一碰，年份收进中间那颗星，正是片中星亮起的地方。 */
export class YearReviewCover {
  /** 加载进度 0～1，由播放器每帧写入 */
  target = 0;
  private readonly dim = paintYear('#cdb3c4');
  private readonly bright: HTMLCanvasElement;
  private readonly row = paintRow();
  private readonly layer = filmCanvas();
  private readonly mask = filmCanvas();
  private readonly small = document.createElement('canvas');
  private readonly soft = filmCanvas();
  private bornAt: number | null = null;
  private lastAt: number | null = null;
  private lit = 0;
  private litAt: number | null = null;
  private leftAt: number | null = null;

  constructor(private readonly poster: ImageBitmap | HTMLImageElement) {
    const gold = context2d(this.mask).createLinearGradient(0, 428, 0, 600);
    gold.addColorStop(0, '#fff6e0');
    gold.addColorStop(0.5, '#efcd98');
    gold.addColorStop(1, '#c08f58');
    this.bright = paintYear(gold);
    this.small.width = W / 3;
    this.small.height = H / 3;
  }

  /** 全亮了，可以点进去 */
  get inviting(): boolean {
    return this.litAt !== null;
  }

  leave(now: number): void {
    this.leftAt ??= now;
  }

  /** 画一帧；返回 false 表示片头已经演完。firstFrame 是第一段视频当前帧，没开始为 -1。 */
  draw(context: CanvasRenderingContext2D, now: number, firstFrame: number): boolean {
    const left = this.leftAt === null ? 0 : (now - this.leftAt) / 1000;
    if (left > 1.4) return false;
    this.drawBackdrop(context, left, firstFrame);
    this.advance(now);
    this.composeYear(now);
    this.drawYear(context, left);
    this.drawReflection(context, now, left);
    this.drawStars(context, now, left, firstFrame);
    return true;
  }

  private advance(now: number): void {
    const step = Math.min(50, now - (this.lastAt ?? now));
    this.lastAt = now;
    this.bornAt ??= now;
    this.lit += Math.min(step / 1500, (Math.max(0, this.target - this.lit) * step) / 260);
    if (this.target >= 1 && this.lit > 0.995 && this.litAt === null) {
      this.lit = 1;
      this.litAt = now;
    }
  }

  /** 视频的第一帧就是这张底图，淡出时看不出接缝 */
  private drawBackdrop(context: CanvasRenderingContext2D, left: number, frame: number): void {
    const alpha = this.leftAt === null || frame < 0 ? 1 : 1 - left / 0.45;
    if (alpha <= 0) return;
    context.globalAlpha = alpha;
    context.drawImage(this.poster, 0, 0, W, H);
    context.globalAlpha = 1;
  }

  private composeYear(now: number): void {
    const layer = context2d(this.layer);
    const mask = context2d(this.mask);
    const appear = clamp((now - (this.bornAt ?? now)) / 1200);
    const sweep = this.litAt === null ? 0 : clamp((now - this.litAt) / 1100);
    layer.clearRect(0, 400, W, 340);
    layer.globalAlpha = 0.17 * appear;
    layer.drawImage(this.dim, 0, 0);
    layer.globalAlpha = 1;
    mask.globalCompositeOperation = 'copy';
    mask.drawImage(this.bright, 0, 0);
    if (this.lit < 1) {
      const edge = 110 + this.lit * (W - 110);
      const fade = mask.createLinearGradient(edge - 150, 0, edge, 0);
      fade.addColorStop(0, '#000');
      fade.addColorStop(1, '#0000');
      mask.globalCompositeOperation = 'destination-in';
      mask.fillStyle = fade;
      mask.fillRect(0, 0, W, H);
    }
    if (sweep > 0 && sweep < 1) {
      const edge = -160 + sweep * (W + 320);
      const shine = mask.createLinearGradient(edge - 90, 0, edge + 90, 60);
      shine.addColorStop(0, '#fff0');
      shine.addColorStop(0.5, '#ffffffd0');
      shine.addColorStop(1, '#fff0');
      mask.globalCompositeOperation = 'source-atop';
      mask.fillStyle = shine;
      mask.fillRect(0, 0, W, H);
    }
    layer.drawImage(this.mask, 0, 0);
    layer.globalAlpha = smooth(sweep);
    layer.drawImage(this.row, 0, 0);
    layer.globalAlpha = 1;
  }

  /** 点进去之后整组字往星上收，带一点拖影 */
  private drawYear(context: CanvasRenderingContext2D, left: number): void {
    const gone = clamp(left / 0.62);
    if (gone >= 1) return;
    const scale = 1 - gone ** 2.6;
    const alpha = 1 - Math.max(0, gone - 0.7) / 0.3;
    const ghosts = this.leftAt === null ? 1 : 9;
    for (let index = 0; index < ghosts; index += 1) {
      const size = Math.min(1, scale + index * 0.05 * gone);
      context.save();
      context.translate(CX, CY);
      context.scale(size, size);
      context.translate(-CX, -CY);
      context.globalAlpha = alpha * (ghosts === 1 ? 1 : index ? 0.16 : 0.9);
      context.drawImage(this.layer, 0, 0);
      context.restore();
    }
  }

  private drawReflection(context: CanvasRenderingContext2D, now: number, left: number): void {
    const alpha = (1 - clamp(left / 0.4)) * 0.3;
    if (alpha <= 0) return;
    const small = context2d(this.small);
    const soft = context2d(this.soft);
    small.imageSmoothingQuality = soft.imageSmoothingQuality = 'high';
    small.globalCompositeOperation = soft.globalCompositeOperation = 'copy';
    small.drawImage(this.layer, 0, 0, W / 3, H / 3);
    soft.drawImage(this.small, 0, 0, W, H);
    context.save();
    context.globalCompositeOperation = 'screen';
    for (let y = 1128; y < 1420; y += 2) {
      const sway =
        Math.sin(y * 0.07 + now * 0.0016) * (0.6 + (y - WATERLINE) * 0.006) +
        Math.sin(y * 0.027 - now * 0.0011) * 2;
      context.globalAlpha = alpha * (1 - (y - 1128) / 292) ** 0.8;
      context.drawImage(this.soft, 0, 2 * WATERLINE - y - 2, W, 2, sway, y, W, 2);
    }
    context.restore();
  }

  private drawStars(
    context: CanvasRenderingContext2D,
    now: number,
    left: number,
    frame: number
  ): void {
    if (this.litAt === null) return;
    const appear = smooth(clamp((now - this.litAt) / 1100));
    const leaving = this.leftAt !== null;
    // 片中的星在第 16～21 帧接手
    const alpha = leaving ? 1 - clamp((frame - 16) / 5) : appear;
    if (alpha <= 0) return;
    const grow = leaving ? 16 * Math.sin(clamp(left / 0.62) * Math.PI * 0.5) : 0;
    const breath = 1 + 0.1 * Math.sin((now - this.litAt) / 640);
    const radius = (17 + grow) * breath * (leaving ? 1 : 0.4 + 0.6 * appear);
    context.save();
    if (leaving) context.globalCompositeOperation = 'lighten';
    drawStar(context, CX, CY, radius, alpha);
    drawStar(context, CX, 2 * WATERLINE - CY, radius * 0.8, alpha * 0.28);
    context.restore();
  }
}
