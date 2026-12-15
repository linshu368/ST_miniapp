'use client';

import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import { bindAndroidShellLifecycle } from '@/lib/native/android-shell';
import {
  markOptionalShellPromptDismissed,
  reloadForAppliedOta,
  startAndroidUpdater,
  triggerShellApkDownload,
  type AndroidUpdatePromptState,
} from '@/lib/native/ota-updater';

export function AndroidShellHost() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const [exitHint, setExitHint] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<AndroidUpdatePromptState>({ kind: 'none' });

  useEffect(() => {
    let hintTimer: ReturnType<typeof setTimeout> | undefined;
    const unbindShell = bindAndroidShellLifecycle({
      queryClient,
      navigate: (path) => router.replace(path),
      getPathname: () => window.location.pathname || pathnameRef.current,
      onExitHint: (message) => {
        setExitHint(message);
        if (hintTimer) clearTimeout(hintTimer);
        hintTimer = setTimeout(() => setExitHint(null), 1_800);
      },
    });
    const stopUpdater = startAndroidUpdater(setPrompt);
    return () => {
      if (hintTimer) clearTimeout(hintTimer);
      unbindShell();
      stopUpdater();
    };
  }, [queryClient, router]);

  return (
    <>
      {exitHint ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-24 left-1/2 z-[120] -translate-x-1/2 rounded-full bg-black/80 px-4 py-2 text-xs text-white shadow-lg"
        >
          {exitHint}
        </div>
      ) : null}

      {prompt.kind !== 'none' ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/70 p-6"
        >
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#251f24] p-5 text-[#f5eff3] shadow-2xl">
            <h2 className="text-base font-semibold">
              {prompt.kind === 'shell_required'
                ? '需要升级客户端'
                : prompt.kind === 'shell_optional'
                  ? '发现新版本'
                  : '更新已就绪'}
            </h2>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[#c9bfc6]">
              {prompt.kind === 'ota_ready_restart'
                ? prompt.release.release_notes || '新版本资源已下载完成，点击立即重启生效。'
                : prompt.release.release_notes ||
                  `最新版本 v${prompt.release.latest_version} 已发布，建议立即下载安装。`}
            </p>
            <div className="mt-5 flex items-center justify-end gap-3">
              {prompt.kind === 'shell_optional' ? (
                <button
                  type="button"
                  onClick={() => {
                    markOptionalShellPromptDismissed();
                    setPrompt({ kind: 'none' });
                  }}
                  className="rounded-full border border-white/15 px-4 py-2 text-sm text-[#c9bfc6]"
                >
                  稍后再说
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  if (prompt.kind === 'ota_ready_restart') {
                    void reloadForAppliedOta();
                  } else {
                    void triggerShellApkDownload(prompt.release);
                  }
                }}
                className="rounded-full bg-[#e55a8f] px-5 py-2 text-sm font-medium text-white"
              >
                {prompt.kind === 'ota_ready_restart' ? '立即重启' : '立即下载'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
