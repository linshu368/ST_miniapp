import type { YearReviewManifest } from './manifest';

/**
 * 一首曲子一条时间线。前半首（钢琴 + 其余声部）一直走、无限循环，点一下只让声部变厚；
 * 后半首从收星到「秘境」是完整的一条，和画面对着拍子走。
 */
const LAYER_BY_SCENE = [0.3, 0.55, 0.8, 0.95, 0.75, 1];
/** 后半首里：收星、动画段、收尾分别从第几秒开始 */
const FINALE_CUES = [0, 9.83, 64.42];
/** 星落进「秘」的那一拍 */
const LANDING_AT = 66.497;
const DEFAULT_LANDING = 2.08;

type Stem = keyof YearReviewManifest['audio'];

interface Voice {
  source: AudioBufferSourceNode;
  gain: GainNode;
}
interface Playing {
  kind: 'loop' | 'finale';
  from: number;
  startedAt: number;
  voices: Voice[];
}

export class YearReviewScore {
  private readonly buffers = new Map<Stem, AudioBuffer>();
  private context: AudioContext | null = null;
  private output: GainNode | null = null;
  private playing: Playing | null = null;
  private notes = 0;

  constructor(private readonly music: YearReviewManifest['music']) {}

  async load(stem: Stem, data: ArrayBuffer): Promise<void> {
    this.buffers.set(stem, await new OfflineAudioContext(2, 1, 44_100).decodeAudioData(data));
  }

  /** 必须在点击的同步栈里调用，否则手机上没有声音。 */
  unlock(): void {
    if (!this.context) {
      const context = new AudioContext();
      const output = context.createGain();
      const limiter = context.createDynamicsCompressor();
      output.gain.value = 1.15;
      limiter.threshold.value = -4;
      limiter.knee.value = 4;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.004;
      limiter.release.value = 0.18;
      output.connect(limiter).connect(context.destination);
      this.context = context;
      this.output = output;
    }
    this.resume();
  }

  resume(): void {
    if (this.context && this.context.state !== 'running') void this.context.resume();
  }

  suspend(): void {
    void this.context?.suspend();
  }

  close(): void {
    const { context, output } = this;
    this.context = this.output = this.playing = null;
    if (!context || !output) return;
    output.gain.setTargetAtTime(0, context.currentTime, 0.08);
    setTimeout(() => void context.close(), 400);
  }

  scene(index: number): void {
    if (index < 6) {
      const layer = 1.25 * (LAYER_BY_SCENE[index] ?? 1);
      const upper = this.playing?.kind === 'loop' ? this.playing.voices[1] : undefined;
      if (upper) this.ramp(upper, layer, 5);
      else this.play('loop', 0, 0.6, 1.2, layer);
      return;
    }
    const cue = FINALE_CUES[index - 6] ?? 0;
    if (this.playing?.kind === 'finale' && Math.abs(this.position() - cue) <= 0.8) return;
    const fromLoop = index === 6 && this.playing?.kind === 'loop';
    this.play('finale', cue, index === 6 ? 0.05 : 0.4, fromLoop ? 1.7 : 0.5, 1);
  }

  /** 收尾画面开始后，几秒时星该落下，正好踩在音乐那一拍上。 */
  landing(): number {
    if (this.playing?.kind !== 'finale') return DEFAULT_LANDING;
    return Math.min(2.7, Math.max(1.75, LANDING_AT - this.position()));
  }

  /** 点击的一声：取当下和弦里的音，怎么点都在调上。 */
  note(volume = 0.5): void {
    const buffer = this.buffers.get('note');
    if (!this.context || !this.output || !buffer) return;
    let tones: readonly number[] = [81, 86, 88];
    if (this.playing?.kind === 'loop') {
      const now = this.position();
      for (const [at, chord] of this.music.chords) if (at <= now + 0.03) tones = chord;
    }
    const tone = tones[this.notes % tones.length] ?? 81;
    this.notes += 1;
    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    source.buffer = buffer;
    gain.gain.value = volume;
    source.connect(gain).connect(this.output);
    source.start(0, (tone - 74) * 2.4, 2.3);
  }

  private position(): number {
    if (!this.playing || !this.context) return 0;
    const { from, startedAt, kind } = this.playing;
    let at = Math.max(0, this.context.currentTime - startedAt) + from;
    const { loopStart, loopEnd } = this.music;
    if (kind === 'loop' && at >= loopEnd)
      at = loopStart + ((at - loopStart) % (loopEnd - loopStart));
    return at;
  }

  private play(
    kind: Playing['kind'],
    from: number,
    fadeIn: number,
    fadeOut: number,
    layer: number
  ): void {
    const { context, playing: old } = this;
    if (!context) return;
    const startedAt = context.currentTime + 0.05;
    const voice = (stem: Stem, volume: number) =>
      this.voice(stem, { from, startedAt, volume, fadeIn, loop: kind === 'loop' });
    const voices =
      kind === 'loop' ? [voice('base', 1.25), voice('upper', layer)] : [voice('finale', layer)];
    this.playing = { kind, from, startedAt, voices: voices.filter((item) => item !== null) };
    old?.voices.forEach((item) => {
      this.ramp(item, 0, fadeOut);
      item.source.stop(context.currentTime + fadeOut + 0.05);
    });
  }

  private voice(
    stem: Stem,
    at: { from: number; startedAt: number; volume: number; fadeIn: number; loop: boolean }
  ): Voice | null {
    const buffer = this.buffers.get(stem);
    if (!this.context || !this.output || !buffer) return null;
    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    source.buffer = buffer;
    if (at.loop) {
      source.loop = true;
      source.loopStart = this.music.loopStart;
      source.loopEnd = this.music.loopEnd;
    }
    gain.gain.setValueAtTime(0, at.startedAt);
    gain.gain.linearRampToValueAtTime(at.volume, at.startedAt + at.fadeIn);
    source.connect(gain).connect(this.output);
    source.start(at.startedAt, at.from);
    return { source, gain };
  }

  private ramp({ gain }: Voice, to: number, seconds: number): void {
    if (!this.context) return;
    const now = this.context.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(to, now + seconds);
  }
}
