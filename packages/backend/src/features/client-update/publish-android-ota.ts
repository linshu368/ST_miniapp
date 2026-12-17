import type { Prisma } from '@prisma/client';
import {
  ANDROID_CLIENT_UPDATE_CONFIG_KEY,
  AndroidClientUpdateConfigSchema,
  type AndroidClientUpdateConfig,
  type PublishAndroidOtaRequest,
  type PublishAndroidOtaResponse,
} from '@miniapp/shared';
import { prisma } from '../../lib/db.js';
import { clearRuntimeConfigInflightReads } from '../../platform/runtime-config.js';

/**
 * 原子更新 app_core.runtime_config 中的 android_client_update_config.ota：
 * - 保留既有 shell 壳升级配置不变；
 * - preserve_disabled=true 时尊重运营手工停更（enabled=false），仅首次建行时自动开启；
 * - 同一 bundle_version + sha256 重复回调幂等跳过，不空涨版本号。
 */
export async function publishAndroidOtaRelease(
  input: PublishAndroidOtaRequest
): Promise<PublishAndroidOtaResponse> {
  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.miniappRuntimeConfig.findUnique({
      where: { key: ANDROID_CLIENT_UPDATE_CONFIG_KEY },
      select: { value: true, version: true },
    });

    const parsedExisting = existing
      ? AndroidClientUpdateConfigSchema.safeParse(existing.value)
      : null;
    const prevConfig: AndroidClientUpdateConfig | null = parsedExisting?.success
      ? parsedExisting.data
      : null;

    const currentVersion =
      typeof existing?.version === 'number' && existing.version > 0 ? existing.version : 0;

    if (
      prevConfig?.ota &&
      prevConfig.ota.bundle_version === input.ota.bundle_version &&
      prevConfig.ota.sha256 === input.ota.sha256 &&
      prevConfig.ota.mandatory === input.ota.mandatory &&
      prevConfig.ota.min_shell_version === input.ota.min_shell_version
    ) {
      return {
        version: Math.max(currentVersion, 1),
        enabled: prevConfig.enabled,
        bundle_version: prevConfig.ota.bundle_version,
        skipped: true,
      };
    }

    const nextEnabled = prevConfig ? (input.preserve_disabled ? prevConfig.enabled : true) : true;

    const nextConfig: AndroidClientUpdateConfig = {
      enabled: nextEnabled,
      ota: input.ota,
      shell: prevConfig?.shell ?? null,
    };

    const nextVersion = currentVersion + 1;
    const description =
      input.description?.trim() || `CI 自动同步 Android OTA (${input.ota.bundle_version})`;

    await tx.miniappRuntimeConfig.upsert({
      where: { key: ANDROID_CLIENT_UPDATE_CONFIG_KEY },
      create: {
        key: ANDROID_CLIENT_UPDATE_CONFIG_KEY,
        value: nextConfig as unknown as Prisma.InputJsonValue,
        description,
        version: nextVersion,
        updated_at: new Date(),
      },
      update: {
        value: nextConfig as unknown as Prisma.InputJsonValue,
        description,
        version: nextVersion,
        updated_at: new Date(),
      },
    });

    return {
      version: nextVersion,
      enabled: nextEnabled,
      bundle_version: input.ota.bundle_version,
      skipped: false,
    };
  });

  clearRuntimeConfigInflightReads();
  return result;
}
