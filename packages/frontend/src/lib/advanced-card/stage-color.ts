/** 算出屏幕上实际看到的颜色，判断字看不看得清 */
export type Rgba = [number, number, number, number];

export function parseColor(text: string): Rgba | null {
  const srgb = /^color\(srgb ([\d.e+-]+) ([\d.e+-]+) ([\d.e+-]+)(?: \/ ([\d.e+-]+))?\)$/.exec(text);
  if (srgb)
    return [
      Number(srgb[1]) * 255,
      Number(srgb[2]) * 255,
      Number(srgb[3]) * 255,
      Number(srgb[4] ?? 1),
    ];
  const rgb = /^rgba?\(([\d.]+),? ([\d.]+),? ([\d.]+)(?:(?:,| \/) ([\d.]+))?\)$/.exec(text);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4] ?? 1)] : null;
}

/** 写在样式里的小图（data:）都是淡淡的纹理，按没有算；网上的图片可能是一整张照片，算不出来 */
const TEXTURE = /url\("data:(?:\\.|[^"\\])*"\)/g;

/** 渐变取各个颜色的平均；带图片的算不出来 */
function imageColor(source: string): Rgba | 'unknown' | null {
  const image = source.replace(TEXTURE, 'none');
  if (/^(?:none[,\s]*)+$/.test(image)) return null;
  if (/url\(|image-set\(/.test(image)) return 'unknown';
  const colors = (image.match(/rgba?\([^)]*\)|color\(srgb[^)]*\)/g) ?? []).flatMap((part) =>
    [parseColor(part)].filter((color) => color !== null)
  );
  if (!colors.length) return 'unknown';
  const mean = (at: 0 | 1 | 2 | 3) =>
    colors.reduce((sum, color) => sum + color[at], 0) / colors.length;
  return [mean(0), mean(1), mean(2), mean(3)];
}

export const over = (top: Rgba, bottom: Rgba): Rgba => {
  const rest = (1 - top[3]) * bottom[3];
  const alpha = top[3] + rest;
  if (!alpha) return [0, 0, 0, 0];
  const mix = (at: 0 | 1 | 2) => (top[at] * top[3] + bottom[at] * rest) / alpha;
  return [mix(0), mix(1), mix(2), alpha];
};

/** 字背后实际看到的颜色，和铺出这个颜色的元素；中间隔着图片就算不出来，返回 null */
export function backgroundOf(element: Element): { color: Rgba; owner: Element } | null {
  let seen: Rgba = [0, 0, 0, 0];
  let owner = document.documentElement as Element;
  for (let node: Element | null = element; node && seen[3] < 0.98; node = node.parentElement) {
    // 作品的背景图单独一层，垫在内容下面
    if (node.querySelector(':scope > [data-stage-image]')) return null;
    const style = getComputedStyle(node);
    const image = imageColor(style.backgroundImage);
    const before = seen[3];
    if (image === 'unknown') return null;
    if (image) seen = over(seen, image);
    seen = over(seen, parseColor(style.backgroundColor) ?? [0, 0, 0, 0]);
    if (before < 0.5 && seen[3] >= 0.5) owner = node;
  }
  return { color: over(seen, [255, 255, 255, 1]), owner };
}

function luminance([r, g, b]: Rgba): number {
  const part = (value: number) => {
    const share = value / 255;
    return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b);
}

export function contrast(a: Rgba, b: Rgba): number {
  const [low = 0, high = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

const LIGHT_INK = 'rgb(235 230 224)';
const DARK_INK = 'rgb(50 36 27)';

/**
 * 很多卡只写整页底色、不写字色，因为原平台只有一种明暗；我们有白天和夜间，字色会和它的底色撞上，标题就看不见。
 * 撞上了才换成看得清的那种，看得清的一律不动。背景是照片的算不出来，也不动。
 */
export function applyReadableInk(stage: Element): void {
  const page = stage.querySelector<HTMLElement>('.bd-immersive');
  if (!page) return;
  page.style.color = '';
  const ink = parseColor(getComputedStyle(page).color);
  const back = backgroundOf(page)?.color;
  if (!ink || !back || contrast(ink, back) >= 3) return;
  page.style.color = luminance(back) < 0.18 ? LIGHT_INK : DARK_INK;
}
