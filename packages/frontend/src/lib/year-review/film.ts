import type { YearReviewStats } from '@miniapp/shared';
import { YearReviewCaptionLayer, yearReviewCaptions } from './captions';
import { FilmClip } from './clip';
import { YearReviewCover } from './cover';
import { YearReviewEnding } from './ending';
import { drawLantern } from './lantern';
import type { YearReviewManifest } from './manifest';
import { context2d, FILM_HEIGHT, FILM_WIDTH } from './manifest';
import type { YearReviewMediaStore } from './media-store';
import { YearReviewScore } from './score';

/** 前六段等人点；第 7 段收进一颗星，第 8 段是动画，都不停。 */
const WAITING_SCENES = 6;
const LAST_SCENE = 7;
/** 每段的字在第几秒出来 */
const CAPTION_AT = [3.3, 13.7, 10, 11.95, 10.8, 14.15];
const FONT = 'YR';

export type FilmPhase = 'cover' | 'move' | 'hold' | 'end' | 'rest';

export interface FilmParts {
  /** 整个画面；data-phase 跟着走，样式据此显隐 */
  stage: HTMLElement;
  canvas: HTMLCanvasElement;
  videos: HTMLElement;
  captions: HTMLElement;
  shade: HTMLElement;
  ending: HTMLElement;
}

interface Switching {
  clip: FilmClip;
  from: FilmClip | null;
  fadeMs: number;
  then: () => void;
}

/** 播放器：素材全部到齐、声音也解好，才让人点进去；之后只有点击和时间，没有等待。 */
export class YearReviewFilm {
  private readonly screen: CanvasRenderingContext2D;
  private readonly clips = new Map<string, FilmClip>();
  private readonly media = new Map<string, ArrayBuffer>();
  private manifest: YearReviewManifest | null = null;
  private score: YearReviewScore | null = null;
  private captions: YearReviewCaptionLayer | null = null;
  private cover: YearReviewCover | null = null;
  private ending: YearReviewEnding | null = null;
  private scene = -1;
  private phase: FilmPhase = 'cover';
  private phaseAt = 0;
  private current: FilmClip | null = null;
  private switching: Switching | null = null;
  private fading: { from: FilmClip; at: number; ms: number } | null = null;
  private captioned = false;
  private loaded = false;
  private closed = false;
  private raf = 0;

  constructor(
    private readonly parts: FilmParts,
    private readonly store: YearReviewMediaStore,
    private readonly stats: YearReviewStats,
    private readonly onFinished: () => void
  ) {
    this.screen = context2d(parts.canvas, { alpha: false });
    this.setPhase('cover');
  }

  /** 失败可以再调一次，已经下好的不会重来。 */
  async load(): Promise<void> {
    this.store.setUrgent(true);
    const manifest = await this.store.manifest();
    const [regular, black, poster] = await Promise.all([
      this.store.read(manifest.fonts.regular),
      this.store.read(manifest.fonts.black),
      this.store.read(manifest.poster),
    ]);
    const faces = [new FontFace(FONT, regular, { weight: '500' })];
    faces.push(new FontFace(FONT, black, { weight: '900' }));
    await Promise.all(faces.map((face) => face.load()));
    faces.forEach((face) => document.fonts.add(face));
    const image = await createImageBitmap(new Blob([poster], { type: 'image/jpeg' }));
    if (this.closed) return;
    this.manifest = manifest;
    this.cover ??= new YearReviewCover(image);
    this.captions ??= new YearReviewCaptionLayer(
      this.parts.captions,
      this.parts.shade,
      yearReviewCaptions(this.stats)
    );
    if (!this.raf) this.raf = requestAnimationFrame(this.tick);

    await this.store.all();
    const score = new YearReviewScore(manifest.music);
    await Promise.all([
      ...Object.entries(manifest.clips).map(async ([key, item]) => {
        this.media.set(key, await this.store.read(item));
      }),
      ...(['base', 'upper', 'finale', 'note'] as const).map(async (stem) =>
        score.load(stem, await this.store.read(manifest.audio[stem]))
      ),
    ]);
    if (this.closed) return;
    this.score = score;
    this.clip('m1');
    this.loaded = true;
  }

  /** 人点了一下；必须直接在点击事件里调用（手机要靠它放开声音）。 */
  tap(): boolean {
    const now = performance.now();
    if (this.phase === 'cover') {
      if (!this.loaded || !this.cover?.inviting) return false;
      this.score?.unlock();
      this.cover.leave(now);
      this.move(0, 0);
      return false;
    }
    if (this.switching) return false;
    this.score?.resume();
    const since = now - this.phaseAt;
    if (this.phase === 'hold') {
      this.score?.note();
      this.parts.stage.dataset.taught = 'true';
      this.move(this.scene + 1, 300);
      return true;
    }
    if (this.phase === 'move' && since > 1200 && this.scene < WAITING_SCENES) {
      this.hold(true);
      return true;
    }
    if (this.phase === 'rest') {
      this.ending?.twinkle(now);
      this.score?.note();
      setTimeout(() => this.score?.note(0.35), 170);
    }
    return false;
  }

  /** 切到后台立刻安静，回来从原处接着走。 */
  setVisible(visible: boolean): void {
    if (this.phase === 'cover') return;
    if (!visible) {
      this.score?.suspend();
      this.current?.pause();
      this.switching?.clip.pause();
      return;
    }
    this.score?.resume();
    this.switching?.clip.resume();
    if (this.phase === 'move' || this.phase === 'hold') this.current?.resume();
  }

  resize(): void {
    this.captions?.fit();
    this.ending?.resize();
  }

  close(): void {
    this.closed = true;
    this.store.setUrgent(false);
    cancelAnimationFrame(this.raf);
    this.score?.close();
    this.clips.forEach((clip) => clip.dispose());
    this.clips.clear();
    this.media.clear();
  }

  private setPhase(phase: FilmPhase): void {
    this.phase = phase;
    this.phaseAt = performance.now();
    this.parts.stage.dataset.phase = phase;
  }

  private clip(key: string): FilmClip | null {
    const existing = this.clips.get(key);
    if (existing) return existing;
    const data = this.media.get(key);
    if (!data) return null;
    const clip: FilmClip = new FilmClip(key, data, this.parts.videos, () => {
      if (clip === this.current) this.sceneEnded();
    });
    this.clips.set(key, clip);
    return clip;
  }

  /** 只留眼前这段和接下来要用的，别的解码器关掉 */
  private keepOnly(...keys: string[]): void {
    for (const [key, clip] of this.clips) {
      if (keys.includes(key) || clip === this.current || clip === this.fading?.from) continue;
      clip.dispose();
      this.clips.delete(key);
    }
  }

  private start(key: string, fadeMs: number, then: () => void): void {
    const clip = this.clip(key);
    if (!clip) return;
    clip.play();
    this.switching = { clip, from: this.current, fadeMs, then };
  }

  private move(scene: number, fadeMs: number): void {
    this.scene = scene;
    this.captioned = false;
    this.captions?.show(null, performance.now());
    this.setPhase('move');
    if (scene < WAITING_SCENES) this.score?.scene(scene);
    this.start(`m${scene + 1}`, fadeMs, () => {
      if (scene >= WAITING_SCENES) this.score?.scene(scene);
      const upcoming = [`h${scene + 1}`, `m${scene + 2}`];
      upcoming.forEach((key) => this.clip(key));
      this.keepOnly(`m${scene + 1}`, ...upcoming);
    });
  }

  private hold(quick: boolean): void {
    if (this.phase !== 'move') return;
    this.setPhase('hold');
    this.start(`h${this.scene + 1}`, quick ? 400 : 0, () => undefined);
    this.caption(quick);
  }

  private caption(quick: boolean): void {
    if (this.captioned || !this.captions?.has(this.scene)) return;
    this.captioned = true;
    this.captions.show(this.scene, performance.now(), quick);
  }

  /** 可能被「快到头了」和视频自己的结束事件各叫一次，只认第一次 */
  private sceneEnded(): void {
    if (this.phase !== 'move' || this.switching) return;
    if (this.scene < WAITING_SCENES) this.hold(false);
    else if (this.scene < LAST_SCENE) this.move(this.scene + 1, 0);
    else this.finish();
  }

  private finish(): void {
    if (this.phase === 'end' || this.phase === 'rest' || !this.manifest) return;
    this.scene = LAST_SCENE + 1;
    this.current?.pause();
    this.score?.scene(this.scene);
    this.setPhase('end');
    this.ending = new YearReviewEnding(
      this.parts.ending,
      this.manifest.wordmark,
      this.phaseAt,
      this.score?.landing() ?? 2.08
    );
  }

  private readonly tick = (now: number): void => {
    this.raf = requestAnimationFrame(this.tick);
    this.clips.forEach((clip) => clip.poll(now));
    this.takeOver(now);
    this.drawPicture(now);
    this.follow();
    this.captions?.tick(now);
    if (this.cover) {
      this.cover.target = this.loaded ? 1 : this.store.progress * 0.94;
      const frame = this.current?.key === 'm1' ? this.current.frame : -1;
      if (!this.cover.draw(this.screen, now, frame)) this.cover = null;
      else if (this.phase === 'cover')
        this.parts.stage.dataset.ready = String(this.cover.inviting && this.loaded);
    }
    if (!this.ending) return;
    this.ending.draw(now);
    if (this.phase === 'end' && now - this.phaseAt > 3600) {
      this.setPhase('rest');
      this.onFinished();
    }
  };

  /** 下一段真的出了画面，才换过去 */
  private takeOver(now: number): void {
    if (!this.switching?.clip.ready) return;
    const { clip, from, fadeMs, then } = this.switching;
    this.fading = fadeMs && from ? { from, at: now, ms: fadeMs } : null;
    if (from && !this.fading) from.pause();
    this.current = clip;
    this.switching = null;
    then();
  }

  private drawPicture(now: number): void {
    if (!this.current) return;
    if (this.fading) {
      const x = Math.min(1, (now - this.fading.at) / this.fading.ms);
      this.paint(this.fading.from, 1);
      this.paint(this.current, x * x * (3 - 2 * x));
      if (x < 1) return;
      this.fading.from.pause();
      this.fading = null;
    } else this.paint(this.current, 1);
  }

  private paint(clip: FilmClip, alpha: number): void {
    if (clip.frame < 0) return;
    this.screen.globalAlpha = alpha;
    this.screen.drawImage(clip.picture, 0, 0, FILM_WIDTH, FILM_HEIGHT);
    this.screen.globalAlpha = 1;
    if (alpha > 0.5)
      drawLantern(this.screen, clip.key, clip.frame, this.manifest?.lantern[clip.key]);
  }

  /** 到点出字；快停稳时就接上下一段，交接处没有空档 */
  private follow(): void {
    const { current, scene } = this;
    if (this.phase !== 'move' || current?.key !== `m${scene + 1}`) return;
    if (current.frame / 24 >= (CAPTION_AT[scene] ?? Infinity)) this.caption(false);
    const total = this.manifest?.frames[scene] ?? Infinity;
    const early = scene < WAITING_SCENES ? 3 : 2;
    if (!this.switching && !this.fading && current.frame >= total - early) this.sceneEnded();
  }
}
