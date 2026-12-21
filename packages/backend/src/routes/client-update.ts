import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ANDROID_CLIENT_UPDATE_CONFIG_KEY,
  AndroidClientUpdateConfigSchema,
  DEFAULT_ANDROID_CLIENT_UPDATE_CONFIG,
  PublishAndroidOtaRequestSchema,
  fail,
  ok,
  type AndroidClientUpdateResponse,
} from '@miniapp/shared';
import { publishAndroidOtaRelease } from '../features/client-update/publish-android-ota.js';
import { registerAndroidDownloadProxy } from './android-download-proxy.js';
import { requestLogger } from '../lib/logger.js';
import { observation } from '../platform/observability/runtime.js';
import { fetchRuntimeConfigEntry, getAndroidOtaPublishSecret } from '../platform/runtime-config.js';

function fallbackResponse(): AndroidClientUpdateResponse {
  return {
    schema_version: 1,
    ...DEFAULT_ANDROID_CLIENT_UPDATE_CONFIG,
  };
}

function extractBearerOrHeaderSecret(request: FastifyRequest): string | null {
  const auth = request.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const custom = request.headers['x-android-ota-secret'];
  if (typeof custom === 'string' && custom.trim()) return custom.trim();
  return null;
}

/** 对 SHA-256 摘要做恒定时间比对，避免长度与时序侧信道泄露共享密钥。 */
function isValidSharedSecret(provided: string, expected: string): boolean {
  const left = createHash('sha256').update(provided, 'utf8').digest();
  const right = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(left, right);
}

function registerGetAndroidUpdate(app: FastifyInstance) {
  // @frontend-ready: true
  app.get('/api/client-update/android', async (request, reply) => {
    const log = requestLogger(request.log, 'client_update');
    let payload: AndroidClientUpdateResponse = fallbackResponse();
    let configVersion = 0;
    let outcome: 'succeeded' | 'degraded' = 'succeeded';

    try {
      const entry = await fetchRuntimeConfigEntry(ANDROID_CLIENT_UPDATE_CONFIG_KEY);
      if (entry) {
        configVersion = entry.version;
        const parsed = AndroidClientUpdateConfigSchema.safeParse(entry.value);
        if (parsed.success) {
          payload = { schema_version: 1, ...parsed.data };
        } else {
          // 运营配置结构异常时安全降级为关闭更新，绝不把错误传播成 500 阻断客户端启动。
          outcome = 'degraded';
          log.sys.warn(
            {
              event: 'client_update.read',
              stage: 'android',
              outcome,
              configVersion,
              err: parsed.error,
            },
            'Android 更新配置解析失败，已安全降级'
          );
        }
      }
    } catch (error) {
      outcome = 'degraded';
      log.sys.warn(
        { event: 'client_update.read', stage: 'android', outcome, err: error },
        '读取 Android 更新配置失败，已安全降级'
      );
    }

    const etag = `"${createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 24)}"`;
    reply.header('ETag', etag);
    reply.header('Cache-Control', 'public, max-age=60, must-revalidate');

    observation.emit('client_update.read', 'client_update.android', {
      outcome,
      stage: 'android',
      config_version: configVersion,
      resource: `${payload.ota ? 'ota' : 'none'}:${payload.shell ? 'shell' : 'none'}`,
    });
    log.biz.info(
      {
        event: 'client_update.read',
        stage: 'android',
        outcome,
        configVersion,
        hasOta: Boolean(payload.ota),
        hasShell: Boolean(payload.shell),
      },
      '下发 Android 更新清单'
    );

    if (request.headers['if-none-match'] === etag) return reply.status(304).send();
    return ok(payload);
  });
}

function registerPublishAndroidOta(app: FastifyInstance) {
  // @frontend-ready: false — GitHub Actions 合并 main 后自动同步 Android OTA 清单专用内部端点，需共享密钥鉴权。
  app.post('/api/internal/client-update/android/ota', async (request, reply) => {
    const log = requestLogger(request.log, 'client_update');
    const expectedSecret = getAndroidOtaPublishSecret();
    if (!expectedSecret) {
      observation.emit('client_update.ota_publish', 'client_update.android_ota_publish', {
        outcome: 'rejected',
        stage: 'android',
        public_error_code: 'OTA_PUBLISH_NOT_CONFIGURED',
      });
      return reply
        .status(503)
        .send(fail('SERVICE_UNAVAILABLE', 'Android OTA auto-publish is not configured'));
    }

    const provided = extractBearerOrHeaderSecret(request);
    if (!provided || !isValidSharedSecret(provided, expectedSecret)) {
      observation.emit('client_update.ota_publish', 'client_update.android_ota_publish', {
        outcome: 'rejected',
        stage: 'android',
        public_error_code: 'UNAUTHORIZED',
      });
      return reply.status(401).send(fail('UNAUTHORIZED', 'Invalid OTA publish credential'));
    }

    const parsed = PublishAndroidOtaRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send(fail('BAD_REQUEST', 'Invalid Android OTA release payload'));
    }

    try {
      const result = await publishAndroidOtaRelease(parsed.data);
      observation.emit('client_update.ota_publish', 'client_update.android_ota_publish', {
        outcome: result.skipped ? 'skipped' : 'succeeded',
        stage: 'android',
        config_version: result.version,
        resource: result.bundle_version,
      });
      log.biz.info(
        {
          event: 'client_update.ota_publish',
          stage: 'android',
          outcome: result.skipped ? 'skipped' : 'succeeded',
          bundleVersion: result.bundle_version,
          configVersion: result.version,
          enabled: result.enabled,
          skipped: result.skipped,
        },
        result.skipped ? 'Android OTA 清单已是最新，幂等跳过' : '已自动发布新版 Android OTA 清单'
      );
      return reply.send(ok(result));
    } catch (error) {
      observation.emit('client_update.ota_publish', 'client_update.android_ota_publish', {
        outcome: 'failed',
        stage: 'android',
        err: error,
      });
      log.sys.error(
        {
          event: 'client_update.ota_publish',
          stage: 'android',
          outcome: 'failed',
          bundleVersion: parsed.data.ota.bundle_version,
          err: error,
        },
        '自动发布 Android OTA 清单失败'
      );
      return reply.status(500).send(fail('INTERNAL_ERROR', 'Failed to publish Android OTA'));
    }
  });
}

/** Public Android OTA / shell update manifest + R2 download proxy + CI-authenticated OTA publish endpoint. */
export default async function clientUpdateRoutes(app: FastifyInstance) {
  registerGetAndroidUpdate(app);
  registerAndroidDownloadProxy(app);
  registerPublishAndroidOta(app);
}
