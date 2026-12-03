import { createClient } from '@supabase/supabase-js';
import { config } from '../../platform/config.js';
import { clientFetch } from '../../platform/observability/fetch.js';
import { observation } from '../../platform/observability/runtime.js';
import { ProductAuthError } from './types.js';

/** Each operation owns its client: password/OTP flows must never share an Auth session. */
export function emailProvider() {
  const fetch = clientFetch('auth.email.provider', 'supabase');
  return createClient(config.supabase.url, config.supabase.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: (input, init) =>
        fetch(input, {
          ...init,
          signal: init?.signal
            ? AbortSignal.any([init.signal, AbortSignal.timeout(5_000)])
            : AbortSignal.timeout(5_000),
        }),
    },
  });
}

export async function providerCall<T>(stage: string, run: () => Promise<T>): Promise<T> {
  const started = performance.now();
  try {
    const result = await run();
    const rejected =
      result && typeof result === 'object' && 'error' in result && Boolean(result.error);
    observation.emit('auth.email.provider', 'auth.email', {
      outcome: rejected ? 'rejected' : 'succeeded',
      stage,
      duration_ms: Math.round(performance.now() - started),
      ...(rejected ? { error_code: 'AUTH_PROVIDER_REJECTED' } : {}),
    });
    return result;
  } catch {
    // Provider errors may contain credentials or mail addresses; emit only a bounded classification.
    observation.emit('auth.email.provider', 'auth.email', {
      outcome: 'failed',
      stage,
      duration_ms: Math.round(performance.now() - started),
      error_code: 'AUTH_DEPENDENCY_UNAVAILABLE',
    });
    throw new ProductAuthError(
      503,
      'AUTH_DEPENDENCY_UNAVAILABLE',
      '认证服务暂时不可用，请稍后重试'
    );
  }
}
