'use client';

import * as Sentry from '@sentry/nextjs';
import {
  AndroidClientUpdateResponseSchema,
  compareSemver,
  type AndroidClientUpdateResponse,
  type AndroidOtaRelease,
  type AndroidShellRelease,
} from '@miniapp/shared';
import { apiClient } from '@/lib/api/client';
import { afterEntryBackground } from '@/lib/entry-phase';
import { detectRuntimeClientSurface, isAndroidNativeHost } from '@/lib/policy/runtime-surface';
import { getCapacitorPlugins, openAndroidExternalUrl } from './capacitor-bridge';

const MANIFEST_TIMEOUT_MS = 8_000;
const SINGLE_SOURCE_DOWNLOAD_TIMEOUT_MS = 15_000;
const OPTIONAL_SHELL_PROMPT_INTERVAL_MS = 24 * 60 * 60 * 1_000;
const OPTIONAL_SHELL_PROMPT_STORAGE_KEY = 'st_android_shell_prompt_at';

export type AndroidUpdatePromptState =
  | { kind: 'none' }
  | { kind: 'shell_required'; release: AndroidShellRelease }
  | { kind: 'shell_optional'; release: AndroidShellRelease }
  | { kind: 'ota_ready_restart'; release: AndroidOtaRelease };

function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('timeout')), timeoutMs);
    work.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        window.clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function shouldShowOptionalShellPrompt(): boolean {
  try {
    const raw = window.localStorage.getItem(OPTIONAL_SHELL_PROMPT_STORAGE_KEY);
    const last = raw ? Number(raw) : 0;
    return !Number.isFinite(last) || Date.now() - last >= OPTIONAL_SHELL_PROMPT_INTERVAL_MS;
  } catch {
    return true;
  }
}

export function markOptionalShellPromptDismissed(): void {
  try {
    window.localStorage.setItem(OPTIONAL_SHELL_PROMPT_STORAGE_KEY, String(Date.now()));
  } catch {
    /* ignore storage errors */
  }
}

function captureOtaIssue(code: string, extra: Record<string, string | number | boolean>): void {
  Sentry.captureMessage(code, {
    level: 'warning',
    tags: { surface: 'android', ota_event: code },
    extra,
  });
}

async function resolveCurrentVersions(): Promise<{ shellVersion: string; bundleVersion: string }> {
  const plugins = getCapacitorPlugins();
  let shellVersion = '1.0.0';
  let bundleVersion = process.env.NEXT_PUBLIC_APP_BUNDLE_VERSION || 'builtin';
  try {
    const appInfo = await plugins.App?.getInfo?.();
    if (appInfo?.version) shellVersion = appInfo.version;
  } catch {
    /* keep default */
  }
  try {
    const current = await plugins.CapacitorUpdater?.current?.();
    if (current?.bundle?.version && current.bundle.version !== 'builtin') {
      bundleVersion = current.bundle.version;
    }
  } catch {
    /* keep build-time bundle version */
  }
  Sentry.setTag('app_shell_version', shellVersion);
  Sentry.setTag('ota_bundle_version', bundleVersion);
  return { shellVersion, bundleVersion };
}

async function applyOtaRelease(
  ota: AndroidOtaRelease,
  onPrompt: (state: AndroidUpdatePromptState) => void
): Promise<void> {
  const updater = getCapacitorPlugins().CapacitorUpdater;
  if (!updater?.download || !updater?.set) return;

  for (let i = 0; i < ota.urls.length; i += 1) {
    const url = ota.urls[i]!;
    try {
      const downloaded = await withTimeout(
        updater.download({ url, version: ota.bundle_version, checksum: ota.sha256 }),
        SINGLE_SOURCE_DOWNLOAD_TIMEOUT_MS
      );
      await updater.set({ id: downloaded.id });
      if (ota.mandatory) {
        onPrompt({ kind: 'ota_ready_restart', release: ota });
      }
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : '';
      const event = message.includes('checksum')
        ? 'android.ota.checksum_mismatch'
        : 'android.ota.download_failed';
      captureOtaIssue(event, {
        bundle_version: ota.bundle_version,
        source_index: i,
        total_sources: ota.urls.length,
      });
    }
  }
}

export async function triggerShellApkDownload(release: AndroidShellRelease): Promise<void> {
  for (const url of release.urls) {
    const opened = await openAndroidExternalUrl(url);
    if (opened) return;
  }
}

export async function reloadForAppliedOta(): Promise<void> {
  const updater = getCapacitorPlugins().CapacitorUpdater;
  if (updater?.reload) {
    await updater.reload();
    return;
  }
  window.location.reload();
}

/**
 * 启动时立即确认当前包健康（防 10s 自动回滚），并在首屏完成后异步检查壳升级与 OTA。
 */
export function startAndroidUpdater(
  onPrompt: (state: AndroidUpdatePromptState) => void
): () => void {
  const surface = detectRuntimeClientSurface();
  const isNative = isAndroidNativeHost();
  if (surface !== 'android' && !isNative) return () => undefined;

  let cancelled = false;
  const plugins = getCapacitorPlugins();

  // 必须第一时间调用 notifyAppReady()，否则 @capgo/capacitor-updater 10s 后回滚旧包。
  if (isNative) {
    void plugins.CapacitorUpdater?.notifyAppReady?.()?.catch(() => undefined);
    void Promise.resolve(
      plugins.CapacitorUpdater?.addListener?.('updateFailed', (event) => {
        captureOtaIssue('android.ota.rollback', {
          bundle_version: typeof event.version === 'string' ? event.version : 'unknown',
        });
      })
    ).catch(() => undefined);
  }

  void afterEntryBackground().then(async () => {
    if (cancelled) return;
    let manifest: AndroidClientUpdateResponse;
    try {
      const raw = await apiClient<unknown>('/api/client-update/android', {
        auth: 'public',
        timeoutMs: MANIFEST_TIMEOUT_MS,
        transportRetry: false,
        queuePriority: 'background',
      });
      const parsed = AndroidClientUpdateResponseSchema.safeParse(raw);
      if (!parsed.success || !parsed.data.enabled) return;
      manifest = parsed.data;
    } catch {
      // 网络失败或后端降级时静默结束，绝不打扰用户或阻塞业务。
      return;
    }
    if (cancelled) return;

    const { shellVersion, bundleVersion } = await resolveCurrentVersions();
    if (cancelled) return;

    if (manifest.shell) {
      const minCmp = compareSemver(shellVersion, manifest.shell.min_supported_version);
      if (minCmp === -1) {
        onPrompt({ kind: 'shell_required', release: manifest.shell });
        return;
      }
      const latestCmp = compareSemver(shellVersion, manifest.shell.latest_version);
      if (latestCmp === -1 && shouldShowOptionalShellPrompt()) {
        onPrompt({ kind: 'shell_optional', release: manifest.shell });
        return;
      }
    }

    if (manifest.ota && isNative) {
      const shellOk = compareSemver(shellVersion, manifest.ota.min_shell_version);
      if (shellOk !== null && shellOk >= 0 && bundleVersion !== manifest.ota.bundle_version) {
        await applyOtaRelease(manifest.ota, onPrompt);
      }
    }
  });

  return () => {
    cancelled = true;
  };
}
