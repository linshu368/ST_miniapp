import { describe, expect, it } from 'vitest';

import {
  classifyCoverUrlKind,
  fallbackOriginalPublicImageUrl,
  isExpiredSignedAvatarUrl,
  LEGACY_SIGNED_AVATAR_MAX_AGE_MS,
  supabasePublicImageSrcSet,
  supabasePublicImageUrl,
  THUMB_SIGNED_AVATAR_MAX_AGE_MS,
} from './supabase-image';

describe('Supabase static image URL helpers', () => {
  it('passes public object URLs through without rewriting to /render/image/', () => {
    const source =
      'https://example.supabase.co/storage/v1/object/public/character-assets/thumbs/characters/platform_1.webp';
    expect(
      supabasePublicImageUrl(source, {
        width: 360,
        height: 480,
        quality: 68,
      })
    ).toBe(source);
    expect(supabasePublicImageSrcSet(source, [240, 360], { width: 3, height: 4 })).toBeUndefined();
  });

  it('keeps external images untouched instead of proxying them', () => {
    const source = 'https://images.example.com/a.jpg';
    expect(supabasePublicImageUrl(source, { width: 360, height: 480 })).toBe(source);
    expect(supabasePublicImageSrcSet(source, [240, 360], { width: 3, height: 4 })).toBeUndefined();
  });

  it('falls back from static character-assets webp thumb to original png on 404', () => {
    expect(
      fallbackOriginalPublicImageUrl(
        'https://example.supabase.co/storage/v1/object/public/character-assets/thumbs/characters/platform_1.webp?v=2'
      )
    ).toBe(
      'https://example.supabase.co/storage/v1/object/public/character-assets/characters/platform_1.png?v=2'
    );
    expect(
      fallbackOriginalPublicImageUrl(
        'https://example.supabase.co/storage/v1/object/public/character-assets/characters/platform_1.png'
      )
    ).toBeNull();
  });

  it('distinguishes legacy 60m signed URLs from 24h static/legacy signed thumbnail URLs on expiry', () => {
    const legacy =
      'https://example.supabase.co/storage/v1/object/sign/character-covers/a.jpg?token=t';
    const staticThumb =
      'https://example.supabase.co/storage/v1/object/sign/character-covers/thumbs/u/c/a.webp?token=t';
    const legacyRenderThumb =
      'https://example.supabase.co/storage/v1/render/image/sign/character-covers/a.jpg?token=t';
    const pub = 'https://example.supabase.co/storage/v1/object/public/character-assets/a.png';

    expect(isExpiredSignedAvatarUrl(legacy, LEGACY_SIGNED_AVATAR_MAX_AGE_MS)).toBe(false);
    expect(isExpiredSignedAvatarUrl(legacy, LEGACY_SIGNED_AVATAR_MAX_AGE_MS + 1)).toBe(true);
    expect(isExpiredSignedAvatarUrl(staticThumb, LEGACY_SIGNED_AVATAR_MAX_AGE_MS + 60_000)).toBe(
      false
    );
    expect(isExpiredSignedAvatarUrl(staticThumb, THUMB_SIGNED_AVATAR_MAX_AGE_MS + 1)).toBe(true);
    expect(
      isExpiredSignedAvatarUrl(legacyRenderThumb, LEGACY_SIGNED_AVATAR_MAX_AGE_MS + 60_000)
    ).toBe(false);
    expect(isExpiredSignedAvatarUrl(legacyRenderThumb, THUMB_SIGNED_AVATAR_MAX_AGE_MS + 1)).toBe(
      true
    );
    expect(isExpiredSignedAvatarUrl(pub, THUMB_SIGNED_AVATAR_MAX_AGE_MS + 1)).toBe(false);

    expect(classifyCoverUrlKind(pub)).toBe('public');
    expect(classifyCoverUrlKind(legacy)).toBe('signed');
    expect(classifyCoverUrlKind(staticThumb)).toBe('signed');
    expect(classifyCoverUrlKind('https://cdn.example.com/a.jpg')).toBe('other');
    expect(classifyCoverUrlKind('')).toBe('none');
  });
});
