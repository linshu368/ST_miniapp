import { FAVORITE } from './captions';
import { FILM_FONT, FILM_FPS, FILM_HEIGHT, FILM_WIDTH, type LanternTrack } from './manifest';

/** 把字写在画面里那盏灯上：跟着灯逐帧贴，和画面同一帧落笔。 */
export function drawLantern(
  context: CanvasRenderingContext2D,
  clip: string,
  frame: number,
  track: LanternTrack | undefined
): void {
  const index = track ? frame - track.at : -1;
  const corner = track?.d[index];
  if (!corner) return;
  const [ox = 0, oy = 0, rx = 0, ry = 0, dx = 0, dy = 0] = corner;
  const seconds = clip === 'm3' ? index / FILM_FPS : 9;
  const fade = clip === 'm4' ? Math.max(0, Math.min(1, (1.7 - (index - 12) / FILM_FPS) / 0.7)) : 1;
  if (fade <= 0 || seconds < 0.5) return;

  const unit = 600;
  const letters = [...FAVORITE];
  const rows = Math.ceil(letters.length / 2);
  const size = 0.168 * unit;
  context.save();
  context.setTransform(
    ((rx - ox) * FILM_WIDTH * 10) / unit,
    ((ry - oy) * FILM_HEIGHT * 10) / unit,
    (-(dx - ox) * FILM_WIDTH * 10) / unit,
    (-(dy - oy) * FILM_HEIGHT * 10) / unit,
    ox * FILM_WIDTH,
    oy * FILM_HEIGHT
  );
  context.globalCompositeOperation = 'multiply';
  context.fillStyle = '#3b1319';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  letters.forEach((letter, at) => {
    const appear = Math.min(1, Math.max(0, (seconds - 0.55 - at * 0.157) / 0.4));
    if (appear <= 0) return;
    // 竖排两列，从右往左；左列错开半格
    const column = Math.floor(at / rows);
    const row = at % rows;
    const x = (0.5 - column) * size * 1.18;
    const y = (row + column * (rows * 2 - letters.length) - (rows - 1) / 2) * size * 1.03;
    context.save();
    context.translate(x, y + 0.065 * unit);
    context.globalAlpha = fade * 0.92 * appear;
    context.font = `900 ${size * (1 + 0.7 * (1 - appear) ** 3)}px ${FILM_FONT}`;
    context.fillText(letter, 0, 0);
    context.restore();
  });
  context.restore();
}
