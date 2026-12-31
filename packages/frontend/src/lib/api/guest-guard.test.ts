import { describe, expect, it } from 'vitest';
import { guestDecision } from './guest-guard';

const ID = '11111111-1111-4111-8111-111111111111';

describe('guest request guard', () => {
  it.each([
    '/api/auth/session',
    '/api/client-policy?surface=web',
    '/api/characters?page=1',
    `/api/characters/${ID}`,
    `/api/characters/${ID}/comments?cursor=x`,
    '/api/characters/social?ids=a,b',
    `/api/creators/${ID}/characters`,
    '/api/character-wishes?sort=hot',
    `/api/novels/${ID}/chapters/3`,
    '/api/novels/feed',
    '/api/image-plaza/feed/tag-counts?media=all',
    `/api/image-plaza/works/${ID}`,
    `/api/image-plaza/video-artifacts/${ID}/playback`,
    '/api/payment/plans',
  ])('lets guests read public %s', (path) => {
    expect(guestDecision(path, 'GET')).toEqual({ kind: 'allow' });
  });

  it.each([
    '/api/characters/latest-badge',
    '/api/v1/conversations?character_id=x',
    '/api/wallet/balance',
    '/api/vip/status',
    `/api/image-plaza/video-artifacts/${ID}/download`,
  ])('drops private reads %s silently instead of asking to log in', (path) => {
    expect(guestDecision(path, 'GET')).toEqual({ kind: 'silent' });
  });

  it.each([
    '/api/characters/recommendation',
    '/api/characters/latest-seen',
    `/api/novels/${ID}/progress`,
    '/api/telemetry/usage-time',
    '/api/growth/prompts/events',
  ])('drops background writes %s silently', (path) => {
    expect(guestDecision(path, 'POST')).toEqual({ kind: 'silent' });
  });

  it.each([
    [`/api/characters/${ID}/like`, 'like'],
    ['/api/favorites', 'favorite'],
    [`/api/characters/${ID}/comments`, 'comment'],
    [`/api/novels/${ID}/unlock`, 'unlock'],
    ['/api/payment/orders', 'pay'],
    ['/api/image-plaza/conversations', 'create'],
    ['/api/v1/conversations', 'chat'],
    ['/api/support/messages', 'feature'],
  ])('asks guests to log in for %s with a matching title', (path, reason) => {
    expect(guestDecision(path, 'POST')).toEqual({ kind: 'login', reason });
  });
});

describe('guest chat after choosing 先以游客身份聊聊', () => {
  it.each([
    ['/api/v1/conversations?character_id=x', 'GET'],
    ['/api/v1/conversations/groups?summary=1', 'GET'],
    [`/api/v1/conversations/${ID}`, 'GET'],
    [`/api/v1/conversations/${ID}/advanced-view`, 'GET'],
    ['/api/v1/generation-config', 'GET'],
    ['/api/v1/conversations', 'POST'],
    [`/api/v1/conversations/${ID}/messages`, 'POST'],
    [`/api/v1/conversations/${ID}/regenerate`, 'POST'],
    [`/api/v1/conversations/${ID}/cancel`, 'POST'],
    [`/api/v1/conversations/${ID}/first-token`, 'POST'],
  ])('lets the chat request %s %s through', (path, method) => {
    expect(guestDecision(path, method, true)).toEqual({ kind: 'allow' });
  });

  it.each([
    [`/api/v1/conversations/${ID}/branch`, 'POST', 'feature'],
    [`/api/v1/conversations/${ID}/messages/${ID}/like`, 'PUT', 'like'],
    [`/api/v1/conversations/${ID}/messages/${ID}`, 'PATCH', 'feature'],
    [`/api/v1/conversations/${ID}`, 'DELETE', 'feature'],
    ['/api/v1/generation-config', 'PATCH', 'feature'],
    ['/api/v1/models/select', 'POST', 'feature'],
  ])('still asks for an account (no guest option) on %s %s', (path, method, reason) => {
    expect(guestDecision(path, method, true)).toEqual({ kind: 'login', reason });
  });

  it('keeps account-only reads silent for guests', () => {
    expect(guestDecision('/api/v1/models/config', 'GET', true)).toEqual({ kind: 'silent' });
    expect(guestDecision('/api/wallet/balance', 'GET', true)).toEqual({ kind: 'silent' });
  });
});
