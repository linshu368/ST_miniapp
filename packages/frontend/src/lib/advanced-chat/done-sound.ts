let context: AudioContext | null = null;

/** 手机只允许在点击时打开声音：发送、开关提示音时先调一次，回复写完才响得出来。 */
export async function unlockDoneSound(): Promise<void> {
  try {
    context ??= new AudioContext();
    await context.resume();
  } catch {
    // 设备不支持就没有提示音
  }
}

/** 两个很轻的音，约 0.3 秒 */
export function playDoneSound(): void {
  if (context?.state !== 'running') return;
  const start = context.currentTime;
  for (const [index, frequency] of [660, 880].entries()) {
    const at = start + index * 0.12;
    const tone = context.createOscillator();
    const volume = context.createGain();
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0, at);
    volume.gain.linearRampToValueAtTime(0.12, at + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.2);
    tone.connect(volume).connect(context.destination);
    tone.start(at);
    tone.stop(at + 0.22);
  }
}
