import { context2d, FILM_FPS, FILM_HEIGHT, FILM_WIDTH, filmCanvas } from './manifest';

/**
 * 一段视频只负责解码：每出一帧就抄到自己的画布上，由播放器统一画到屏幕，
 * 这样切镜头时上一段的最后一帧还在，不会闪黑。
 */
export class FilmClip {
  readonly picture = filmCanvas();
  /** 已经抄下来的最新一帧；-1 表示还没有画面 */
  frame = -1;
  private readonly video = document.createElement('video');
  private readonly context = context2d(this.picture, { alpha: false });
  private readonly source: string;
  private readonly frameEvents: boolean;
  private copiedAt = 0;
  private warming = false;
  private used = false;

  constructor(
    readonly key: string,
    data: ArrayBuffer,
    host: HTMLElement,
    onEnded: () => void
  ) {
    const { video } = this;
    this.source = URL.createObjectURL(new Blob([data], { type: 'video/mp4' }));
    video.muted = video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.preload = 'auto';
    video.loop = key.startsWith('h');
    video.src = this.source;
    video.onended = onEnded;
    video.oncanplay = () => {
      video.oncanplay = null;
      this.warmUp();
    };
    this.frameEvents = 'requestVideoFrameCallback' in video;
    if (this.frameEvents) {
      const onFrame: VideoFrameRequestCallback = (_now, metadata) => {
        this.copy(metadata.mediaTime);
        video.requestVideoFrameCallback(onFrame);
      };
      video.requestVideoFrameCallback(onFrame);
    }
    host.append(video);
    video.load();
  }

  get ready(): boolean {
    return this.frame >= 0 && this.video.readyState > 1;
  }

  play(): void {
    this.used = true;
    this.warming = false;
    this.frame = -1;
    this.copiedAt = performance.now();
    if (this.video.currentTime > 0.13) this.video.currentTime = 0;
    this.resume();
  }

  resume(): void {
    this.video.play().catch(() => undefined);
  }

  pause(): void {
    this.video.pause();
  }

  /** 有的浏览器在开播头几帧不按帧通知，隔久了就自己去取，避免切镜头时顿一下。 */
  poll(now: number): void {
    if (this.video.readyState < 2) return;
    if (!this.frameEvents) this.copy(this.video.currentTime);
    else if (!this.video.paused && now - this.copiedAt > 46)
      this.copy(Math.max(0, this.video.currentTime - 0.02));
  }

  dispose(): void {
    this.video.onended = this.video.oncanplay = null;
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    this.video.remove();
    URL.revokeObjectURL(this.source);
  }

  /** 先播出第一帧就停住候着，轮到它时立刻能走。 */
  private warmUp(): void {
    if (this.used) return;
    this.warming = true;
    this.video
      .play()
      .then(() => {
        if (this.warming) this.video.pause();
      })
      .catch(() => undefined);
  }

  private copy(seconds: number): void {
    const frame = Math.round(seconds * FILM_FPS);
    if (frame < this.frame && this.frame - frame < 4) return;
    this.context.drawImage(this.video, 0, 0, FILM_WIDTH, FILM_HEIGHT);
    this.frame = frame;
    this.copiedAt = performance.now();
  }
}
