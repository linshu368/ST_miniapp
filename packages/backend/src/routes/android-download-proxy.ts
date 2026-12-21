import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { fail } from '@miniapp/shared';
import { requestLogger } from '../lib/logger.js';
import { clientFetch } from '../platform/observability/fetch.js';
import { observation } from '../platform/observability/runtime.js';

const DEFAULT_DOWNLOAD_ORIGIN = 'https://dl.themijing.com';
const UPSTREAM_HEADERS_TIMEOUT_MS = 15_000;
const APK_FILENAME_PATTERN = /^mijing-(?:latest|\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.apk$/;
const OTA_FILENAME_PATTERN = /^[0-9A-Za-z._-]{1,64}\.zip$/;
const SAFE_RANGE_PATTERN = /^bytes=\d*-\d*(?:,\s*\d*-\d*)*$/;

const fetchR2 = clientFetch('client_update.download', 'r2');

const PASSTHROUGH_HEADERS = [
  'content-type',
  'content-length',
  'content-disposition',
  'content-range',
  'accept-ranges',
  'etag',
  'last-modified',
  'cache-control',
] as const;

export function resolveAndroidDownloadOrigin(raw = process.env.ANDROID_DOWNLOAD_ORIGIN): string {
  const candidate = raw?.trim();
  if (!candidate) return DEFAULT_DOWNLOAD_ORIGIN;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
      return parsed.origin;
    }
  } catch {
    // 非法覆盖值安全回退默认 R2 自定义域。
  }
  return DEFAULT_DOWNLOAD_ORIGIN;
}

function isAllowedTarget(channel: string, filename: string): channel is 'apk' | 'ota' {
  if (channel === 'apk') return APK_FILENAME_PATTERN.test(filename);
  if (channel === 'ota') return OTA_FILENAME_PATTERN.test(filename);
  return false;
}

function buildUpstreamHeaders(headers: Record<string, string | string[] | undefined>): Headers {
  const out = new Headers();
  const range = headers.range;
  if (typeof range === 'string' && SAFE_RANGE_PATTERN.test(range.trim())) {
    out.set('range', range.trim());
  }
  const ifNoneMatch = headers['if-none-match'];
  if (typeof ifNoneMatch === 'string' && ifNoneMatch.length <= 200) {
    out.set('if-none-match', ifNoneMatch);
  }
  const ifModifiedSince = headers['if-modified-since'];
  if (typeof ifModifiedSince === 'string' && ifModifiedSince.length <= 100) {
    out.set('if-modified-since', ifModifiedSince);
  }
  return out;
}

function applyDownloadHeaders(
  reply: FastifyReply,
  upstreamHeaders: Headers,
  channel: 'apk' | 'ota',
  filename: string
): void {
  for (const name of PASSTHROUGH_HEADERS) {
    const value = upstreamHeaders.get(name);
    if (value) reply.header(name, value);
  }
  if (!upstreamHeaders.get('content-type')) {
    reply.header(
      'content-type',
      channel === 'apk' ? 'application/vnd.android.package-archive' : 'application/zip'
    );
  }
  if (!upstreamHeaders.get('content-disposition')) {
    reply.header('content-disposition', `attachment; filename="${filename}"`);
  }
  if (!upstreamHeaders.get('cache-control')) {
    reply.header(
      'cache-control',
      filename === 'mijing-latest.apk'
        ? 'public, max-age=300'
        : 'public, max-age=31536000, immutable'
    );
  }
  reply.header('x-content-type-options', 'nosniff');
}

/**
 * 国内安卓手机直连 Cloudflare R2（dl.themijing.com）常触发 TLS RST；
 * 由 Railway 后端按严格白名单流式反代 APK/OTA 文件，支持 Range 断点续传与零全量内存缓冲。
 */
export function registerAndroidDownloadProxy(
  app: FastifyInstance,
  options: { fetcher?: typeof fetch; origin?: string } = {}
) {
  const fetcher = options.fetcher ?? fetchR2;

  // @frontend-ready: true — 供 Web / Telegram 首页下载入口与 Android 壳更新器免 VPN 直连拉取 APK / OTA。
  app.route({
    method: ['GET', 'HEAD'],
    url: '/api/client-update/android/download/:channel/:filename',
    handler: async (request, reply) => {
      const startedAt = Date.now();
      const log = requestLogger(request.log, 'client_update');
      const { channel, filename } = request.params as { channel: string; filename: string };
      if (!isAllowedTarget(channel, filename)) {
        return reply.status(400).send(fail('BAD_REQUEST', 'Invalid Android download target'));
      }

      const origin = options.origin ?? resolveAndroidDownloadOrigin();
      const upstreamUrl = `${origin}/android/${channel}/prod/${encodeURIComponent(filename)}`;
      const isHead = request.method === 'HEAD';
      const controller = new AbortController();
      // 仅限制等待上游响应头的超时，拿到响应头后立刻清除，避免弱网下载大包被中途掐断。
      let timedOut = false;
      const headerTimer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, UPSTREAM_HEADERS_TIMEOUT_MS);
      const onClientClose = () => {
        if (!reply.raw.writableEnded) controller.abort();
      };
      request.raw.once('close', onClientClose);
      reply.raw.once('finish', () => request.raw.off('close', onClientClose));

      try {
        const upstream = await fetcher(upstreamUrl, {
          method: isHead ? 'HEAD' : 'GET',
          redirect: 'error',
          headers: buildUpstreamHeaders(request.headers),
          signal: controller.signal,
        });
        clearTimeout(headerTimer);

        if (upstream.status === 404) {
          await upstream.body?.cancel().catch(() => undefined);
          return reply.status(404).send(fail('NOT_FOUND', 'Download artifact not found'));
        }
        if (upstream.status !== 200 && upstream.status !== 206 && upstream.status !== 304) {
          await upstream.body?.cancel().catch(() => undefined);
          log.sys.warn(
            {
              event: 'client_update.download',
              channel,
              filename,
              upstreamStatus: upstream.status,
              durationMs: Date.now() - startedAt,
            },
            'Android 下载反代上游返回异常状态'
          );
          return reply.status(502).send(fail('BAD_GATEWAY', '下载服务暂时不可用，请稍后重试'));
        }

        applyDownloadHeaders(reply, upstream.headers, channel, filename);
        const durationMs = Date.now() - startedAt;
        observation.emit('client_update.download', `client_update.download.${channel}`, {
          outcome: 'succeeded',
          stage: channel,
          duration_ms: durationMs,
        });
        log.biz.info(
          {
            event: 'client_update.download',
            channel,
            filename,
            method: request.method,
            status: upstream.status,
            durationMs,
          },
          'Android 下载反代响应已发出'
        );

        reply.status(upstream.status);
        if (isHead || upstream.status === 304 || !upstream.body) {
          await upstream.body?.cancel().catch(() => undefined);
          return reply.send();
        }
        return reply.send(Readable.fromWeb(upstream.body as unknown as NodeReadableStream));
      } catch (err) {
        clearTimeout(headerTimer);
        request.raw.off('close', onClientClose);
        log.sys.warn(
          {
            event: 'client_update.download_failed',
            channel,
            filename,
            timedOut,
            durationMs: Date.now() - startedAt,
            err,
          },
          'Android 下载反代拉取 R2 失败'
        );
        observation.emit('client_update.download', `client_update.download.${channel}`, {
          outcome: 'failed',
          stage: channel,
          duration_ms: Date.now() - startedAt,
          err,
        });
        return reply
          .status(timedOut ? 504 : 502)
          .send(
            fail(timedOut ? 'GATEWAY_TIMEOUT' : 'BAD_GATEWAY', '下载服务暂时不可用，请稍后重试')
          );
      }
    },
  });
}
