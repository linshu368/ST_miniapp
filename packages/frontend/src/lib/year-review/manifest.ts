/** 素材清单：打包脚本生成，和素材放在同一个目录；文件名带内容哈希，可以永久缓存。 */

export interface MediaFile {
  file: string;
  bytes: number;
}

/** 那盏灯在画面里的三个角（0～1），逐帧记录；null 表示这一帧看不到灯。 */
export interface LanternTrack {
  at: number;
  d: ReadonlyArray<readonly number[] | null>;
}

/** 「秘境」两个字的轮廓；star 是留给星的那一点（x、y、大小）。 */
export interface Wordmark {
  k: ReadonlyArray<readonly [path: string, delay: number]>;
  star: readonly [number, number, number];
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface YearReviewManifest {
  /** m1～m8 是走的镜头，h1～h6 是停下来等人点的循环 */
  clips: Readonly<Record<string, MediaFile>>;
  audio: Readonly<Record<'base' | 'upper' | 'finale' | 'note', MediaFile>>;
  fonts: Readonly<Record<'regular' | 'black', MediaFile>>;
  poster: MediaFile;
  /** m1～m8 各有多少帧 */
  frames: readonly number[];
  lantern: Readonly<Record<string, LanternTrack>>;
  wordmark: Wordmark;
  music: {
    loopStart: number;
    loopEnd: number;
    /** 后半首里：动画段从第几秒开始、星在第几秒落进「秘」 */
    rideAt: number;
    landingAt: number;
    /** [时间, 当下和弦里的三个音] */
    chords: ReadonlyArray<readonly [number, readonly number[]]>;
  };
}

export const FILM_WIDTH = 720;
export const FILM_HEIGHT = 1560;
export const FILM_FPS = 24;
export const FILM_FONT = 'YR,"Songti SC",serif';
export const STAR_PATH =
  'M0-10C.9-2.6 2.6-.9 10 0 2.6.9.9 2.6 0 10-.9 2.6-2.6.9-10 0-2.6-.9-.9-2.6 0-10Z';

export function filmCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = FILM_WIDTH;
  canvas.height = FILM_HEIGHT;
  return canvas;
}

export function context2d(
  canvas: HTMLCanvasElement,
  options?: CanvasRenderingContext2DSettings
): CanvasRenderingContext2D {
  const context = canvas.getContext('2d', options);
  if (!context) throw new Error('canvas 2d unavailable');
  return context;
}
