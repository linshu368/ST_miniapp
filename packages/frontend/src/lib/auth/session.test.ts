import { afterEach, describe, expect, it } from 'vitest';
import { accountScope, safeAuthReturn, useProductAuth } from './session';

afterEach(() => useProductAuth.getState().setSession(null));
describe('Web identity and return paths', () => {
  it.each([
    'https://example.invalid',
    '//example.invalid/profile',
    '/\\example.invalid',
    '/auth/login',
    '/api/auth/session',
    '/profile\nattack',
  ])('rejects %j', (path) => {
    expect(safeAuthReturn(path)).toBe('/characters');
  });
  it('retains a registered owned order path across login', () => {
    expect(safeAuthReturn('/profile/recharge/example?payment=returned')).toBe(
      '/profile/recharge/example?payment=returned'
    );
  });
  it('separates two email accounts and does not reuse unidentified browser storage', () => {
    useProductAuth
      .getState()
      .setSession({ userId: 'first', method: 'email', displayName: '你', expiresAt: null });
    expect(accountScope()).toBe('email:first');
    useProductAuth
      .getState()
      .setSession({ userId: 'second', method: 'email', displayName: '你', expiresAt: null });
    expect(accountScope()).toBe('email:second');
    useProductAuth.getState().setSession(null);
    expect(accountScope()).toBe('anonymous');
  });
});
