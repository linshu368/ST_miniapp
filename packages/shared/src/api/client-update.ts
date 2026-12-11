import { z } from 'zod';

export const ANDROID_CLIENT_UPDATE_CONFIG_KEY = 'android_client_update_config' as const;

const HttpsUrlSchema = z
  .string()
  .url()
  .refine((value) => {
    try {
      const url = new URL(value);
      // 拒绝非 HTTPS 与携带明文凭据的地址，防止运营商劫持或凭证泄露。
      return url.protocol === 'https:' && !url.username && !url.password;
    } catch {
      return false;
    }
  }, '必须为合法的 HTTPS 地址');

const SemverSchema = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, '版本号格式不合法');
const BundleVersionSchema = z.string().regex(/^[0-9A-Za-z._-]{1,64}$/, '资源版本号格式不合法');
const Sha256Schema = z.string().regex(/^[a-f0-9]{64}$/, '必须为 64 位小写 SHA-256');

export const AndroidOtaReleaseSchema = z
  .object({
    bundle_version: BundleVersionSchema,
    min_shell_version: SemverSchema,
    sha256: Sha256Schema,
    size_bytes: z
      .number()
      .int()
      .positive()
      .max(50 * 1024 * 1024),
    urls: z.array(HttpsUrlSchema).min(1).max(4),
    mandatory: z.boolean().default(false),
    release_notes: z.string().max(500).default(''),
  })
  .strict();

export type AndroidOtaRelease = z.infer<typeof AndroidOtaReleaseSchema>;

export const AndroidShellReleaseSchema = z
  .object({
    latest_version: SemverSchema,
    min_supported_version: SemverSchema,
    sha256: Sha256Schema,
    size_bytes: z
      .number()
      .int()
      .positive()
      .max(150 * 1024 * 1024),
    urls: z.array(HttpsUrlSchema).min(1).max(4),
    release_notes: z.string().max(500).default(''),
  })
  .strict();

export type AndroidShellRelease = z.infer<typeof AndroidShellReleaseSchema>;

export const AndroidClientUpdateConfigSchema = z
  .object({
    enabled: z.boolean(),
    ota: AndroidOtaReleaseSchema.nullable(),
    shell: AndroidShellReleaseSchema.nullable(),
  })
  .strict();

export type AndroidClientUpdateConfig = z.infer<typeof AndroidClientUpdateConfigSchema>;

export const DEFAULT_ANDROID_CLIENT_UPDATE_CONFIG: AndroidClientUpdateConfig = {
  enabled: false,
  ota: null,
  shell: null,
};

export const AndroidClientUpdateResponseSchema = z
  .object({
    schema_version: z.literal(1),
    enabled: z.boolean(),
    ota: AndroidOtaReleaseSchema.nullable(),
    shell: AndroidShellReleaseSchema.nullable(),
  })
  .strict();

export type AndroidClientUpdateResponse = z.infer<typeof AndroidClientUpdateResponseSchema>;

export const PublishAndroidOtaRequestSchema = z
  .object({
    ota: AndroidOtaReleaseSchema,
    /** 默认保留人工关闭态：若运营已手动把 enabled 置为 false，自动合并 main 不得悄悄重新开启。 */
    preserve_disabled: z.boolean().default(true),
    description: z.string().max(200).optional(),
  })
  .strict();

export type PublishAndroidOtaRequest = z.infer<typeof PublishAndroidOtaRequestSchema>;

export const PublishAndroidOtaResponseSchema = z
  .object({
    version: z.number().int().positive(),
    enabled: z.boolean(),
    bundle_version: BundleVersionSchema,
    skipped: z.boolean(),
  })
  .strict();

export type PublishAndroidOtaResponse = z.infer<typeof PublishAndroidOtaResponseSchema>;

/** 比较两个主次补丁版本号（忽略预发布后缀）；格式非法时返回 null，由调用方按保守分支处理。 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 | null {
  const parse = (raw: string): [number, number, number] | null => {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/.exec(raw.trim());
    if (!match) return null;
    return [Number(match[1]), Number(match[2]), Number(match[3])];
  };
  const left = parse(a);
  const right = parse(b);
  if (!left || !right) return null;
  const [l0, l1, l2] = left;
  const [r0, r1, r2] = right;
  if (l0 !== r0) return l0 < r0 ? -1 : 1;
  if (l1 !== r1) return l1 < r1 ? -1 : 1;
  if (l2 !== r2) return l2 < r2 ? -1 : 1;
  return 0;
}
