import { describe, expect, it } from 'vitest';

import {
  classifyCoverUrlKind,
  isExpiredSignedAvatarUrl,
  LEGACY_SIGNED_AVATAR_MAX_AGE_MS,
  supabasePublicImageSrcSet,
  supabasePublicImageUrl,
  THUMB_SIGNED_AVATAR_MAX_AGE_MS,
} from './supabase-image';

describe('Supabase public image transformations', () => {
  it('rewrites a public object URL to a bounded render variant', () => {
    expect(
      supabasePublicImageUrl('https://example.supabase.co/storage/v1/object/public/covers/a.jpg', {
        width: 360,
        height: 480,
        quality: 68,
      })
    ).toBe(
      'https://example.supabase.co/storage/v1/render/image/public/covers/a.jpg?width=360&height=480&resize=cover&quality=68'
    );
  });

  it('keeps external images untouched instead of proxying them', () => {
    const source = 'https://images.example.com/a.jpg';
    expect(supabasePublicImageUrl(source, { width: 360, height: 480 })).toBe(source);
    expect(supabasePublicImageSrcSet(source, [240, 360], { width: 3, height: 4 })).toBeUndefined();
  });

  it('uses a finite responsive set with the requested aspect ratio', () => {
    const result = supabasePublicImageSrcSet(
      'https://example.supabase.co/storage/v1/object/public/covers/a.jpg',
      [240, 360],
      { width: 3, height: 4 }
    );
    expect(result).toContain('width=240&height=320');
    expect(result).toContain('width=360&height=480');
  });

  it('distinguishes legacy 60m signed URLs from 24h signed thumbnail URLs on expiry', () => {
    const legacy =
      'https://example.supabase.co/storage/v1/object/sign/character-covers/a.jpg?token=t';
    const thumb =
      'https://example.supabase.co/storage/v1/render/image/sign/character-covers/a.jpg?token=t';
    const pub = 'https://example.supabase.co/storage/v1/object/public/character-assets/a.png';

    expect(isExpiredSignedAvatarUrl(legacy, LEGACY_SIGNED_AVATAR_MAX_AGE_MS)).toBe(false);
    expect(isExpiredSignedAvatarUrl(legacy, LEGACY_SIGNED_AVATAR_MAX_AGE_MS + 1)).toBe(true);
    expect(isExpiredSignedAvatarUrl(thumb, LEGACY_SIGNED_AVATAR_MAX_AGE_MS + 60_000)).toBe(false);
    expect(isExpiredSignedAvatarUrl(thumb, THUMB_SIGNED_AVATAR_MAX_AGE_MS + 1)).toBe(true);
    expect(isExpiredSignedAvatarUrl(pub, THUMB_SIGNED_AVATAR_MAX_AGE_MS + 1)).toBe(false);

    expect(classifyCoverUrlKind(pub)).toBe('public');
    expect(classifyCoverUrlKind(legacy)).toBe('signed');
    expect(classifyCoverUrlKind(thumb)).toBe('signed');
    expect(classifyCoverUrlKind('https://cdn.example.com/a.jpg')).toBe('other');
    expect(classifyCoverUrlKind('')).toBe('none');
  });
});
