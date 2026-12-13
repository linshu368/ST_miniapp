import { createInlinePlaylistLoader } from '@/lib/hls-inline-manifest-loader';

export interface MediaPlayback {
  format?: 'hls' | 'mp4';
  play_url: string | null;
  inline_manifest?: string;
}
export interface HlsMediaSourceOptions {
  /** 续播秒数：写入 hls.js 的 startPosition，第一片直接请求目标分片。 */
  startPosition?: number;
  /** 苹果设备默认走原生 HLS；支持 ManagedMediaSource 的新系统可强制用 hls.js 保留完整码率阶梯。 */
  forceHlsOnApple?: boolean;
}
function isAppleWebKit() {
  return typeof navigator !== 'undefined' && /iPad|iPhone|iPod|Macintosh/.test(navigator.userAgent);
}

/** 把 HLS（或 mp4）挂到 video 上：苹果原生能播就走原生，否则按需加载 hls.js。返回释放函数。 */
export function loadHlsMediaSource(
  video: HTMLVideoElement,
  playback: MediaPlayback,
  ready: () => void,
  failed: () => void,
  options?: HlsMediaSourceOptions
) {
  const source = playback.play_url!;
  let disposed = false;
  let destroy: (() => void) | undefined;
  const native = Boolean(video.canPlayType('application/vnd.apple.mpegurl'));
  const useNative =
    playback.format !== 'hls' || (native && isAppleWebKit() && !options?.forceHlsOnApple);
  if (useNative) {
    video.src = source;
    ready();
  } else {
    void import('hls.js')
      .then(({ default: Hls }) => {
        if (disposed) return;
        if (!Hls.isSupported()) {
          // 没有 MSE 时才退回原生播放器（如部分旧 WebView）。
          if (native) {
            video.src = source;
            ready();
          } else failed();
          return;
        }
        // 内联主清单跳过这一次请求，子清单和分片仍走网络。
        const pLoader = playback.inline_manifest
          ? createInlinePlaylistLoader(source, playback.inline_manifest)
          : undefined;
        const hls = new Hls({
          manifestLoadingTimeOut: 10000,
          fragLoadingTimeOut: 15000,
          // 从最低档起播并跳过带宽探测分片；ABR 随后自动升档。手机全屏播放器宽度已不会触发尺寸封顶。
          startLevel: 0,
          // -1 是 hls.js 的自动默认值；传入续播秒数让第一片直接请求目标分片，不再先拉 sn0 探测带宽。
          startPosition: options?.startPosition ?? -1,
          ...(pLoader ? { pLoader } : {}),
        });
        destroy = () => hls.destroy();
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (data.fatal && !disposed) failed();
        });
        hls.on(Hls.Events.MEDIA_ATTACHED, () => {
          if (disposed) return;
          hls.loadSource(source);
          ready();
        });
        hls.attachMedia(video);
      })
      .catch(() => {
        if (!disposed) failed();
      });
  }
  return () => {
    disposed = true;
    destroy?.();
  };
}
