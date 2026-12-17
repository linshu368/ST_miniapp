import { describe, expect, it } from 'vitest';
import { CLIENT_SURFACES, parseClientSurface } from './client-policy';
import {
  AndroidClientUpdateConfigSchema,
  AndroidClientUpdateResponseSchema,
  PublishAndroidOtaRequestSchema,
  compareSemver,
} from './client-update';

const VALID_SHA256 = 'a'.repeat(64);

describe('client-policy android surface', () => {
  it('includes android in CLIENT_SURFACES and parseClientSurface', () => {
    expect(CLIENT_SURFACES).toContain('android');
    expect(parseClientSurface('android')).toBe('android');
    expect(parseClientSurface(' ANDROID ')).toBe('android');
  });
});

describe('AndroidClientUpdateConfigSchema', () => {
  it('accepts valid OTA and shell payloads', () => {
    const parsed = AndroidClientUpdateConfigSchema.parse({
      enabled: true,
      ota: {
        bundle_version: '2026.12.09.1',
        min_shell_version: '1.0.0',
        sha256: VALID_SHA256,
        size_bytes: 1_500_000,
        urls: ['https://dl.themijing.com/android/ota/prod/2026.12.09.1.zip'],
      },
      shell: {
        latest_version: '1.1.0',
        min_supported_version: '1.0.0',
        sha256: VALID_SHA256,
        size_bytes: 7_500_000,
        urls: ['https://dl.themijing.com/android/apk/prod/mijing-1.1.0.apk'],
      },
    });
    expect(parsed.ota?.mandatory).toBe(false);
    expect(parsed.shell?.release_notes).toBe('');
    expect(
      AndroidClientUpdateResponseSchema.parse({ schema_version: 1, ...parsed }).schema_version
    ).toBe(1);
  });

  it('rejects non-https urls, credentials in url, invalid sha256, and oversized payloads', () => {
    const baseOta = {
      bundle_version: '2026.12.09.1',
      min_shell_version: '1.0.0',
      sha256: VALID_SHA256,
      size_bytes: 1024,
      urls: ['https://dl.themijing.com/android/ota/prod/2026.12.09.1.zip'],
    };

    expect(
      AndroidClientUpdateConfigSchema.safeParse({
        enabled: true,
        ota: { ...baseOta, urls: ['http://dl.themijing.com/a.zip'] },
        shell: null,
      }).success
    ).toBe(false);

    expect(
      AndroidClientUpdateConfigSchema.safeParse({
        enabled: true,
        ota: { ...baseOta, urls: ['https://user:pass@dl.themijing.com/a.zip'] },
        shell: null,
      }).success
    ).toBe(false);

    expect(
      AndroidClientUpdateConfigSchema.safeParse({
        enabled: true,
        ota: { ...baseOta, sha256: 'A'.repeat(64) },
        shell: null,
      }).success
    ).toBe(false);

    expect(
      AndroidClientUpdateConfigSchema.safeParse({
        enabled: true,
        ota: { ...baseOta, size_bytes: 60 * 1024 * 1024 },
        shell: null,
      }).success
    ).toBe(false);
  });
});

describe('compareSemver', () => {
  it('compares major.minor.patch deterministically and returns null on invalid input', () => {
    expect(compareSemver('1.0.0', '1.0.0')).toBe(0);
    expect(compareSemver('1.0.0', '1.0.1')).toBe(-1);
    expect(compareSemver('1.2.0', '1.1.9')).toBe(1);
    expect(compareSemver('2.0.0-beta.1', '1.9.9')).toBe(1);
    expect(compareSemver('bad', '1.0.0')).toBeNull();
  });
});

describe('PublishAndroidOtaRequestSchema', () => {
  it('defaults preserve_disabled to true and validates ota payload', () => {
    const parsed = PublishAndroidOtaRequestSchema.parse({
      ota: {
        bundle_version: '2026.12.10.1',
        min_shell_version: '1.0.0',
        sha256: VALID_SHA256,
        size_bytes: 1_200_000,
        urls: ['https://dl.themijing.com/android/ota/prod/2026.12.10.1.zip'],
      },
    });
    expect(parsed.preserve_disabled).toBe(true);
    expect(parsed.ota.mandatory).toBe(false);
  });
});
