'use client';

import * as Sentry from '@sentry/nextjs';
import type { AuthMethod } from '@miniapp/shared';

import { createLogger } from '@/lib/logger';
import { currentClientSurface } from '@/lib/policy/defaults';

import { sanitizeTelemetry } from './sanitize';

const log = createLogger('sentry');

type LogLevel = 'debug' | 'info' | 'warn' | 'error';
type LogAttribute = string | number | boolean | null | undefined;
export type SentryLogAttributes = Record<string, LogAttribute>;

let replayLoadPromise: Promise<void> | undefined;
let tracingLoadPromise: Promise<void> | undefined;

/** Called at the existing first-screen boundary, so other deferred work keeps its clock. */
export function loadDeferredTracing(): Promise<void> {
  if (!Sentry.getClient()) return Promise.resolve();
  tracingLoadPromise ??= import('./tracing')
    .then(({ installDeferredTracing }) => installDeferredTracing())
    .catch((err: unknown) => {
      Sentry.captureException(err);
    });
  return tracingLoadPromise;
}

export function sendSentryLog(
  level: LogLevel,
  eventName: string,
  attributes: SentryLogAttributes = {}
): void {
  if (!Sentry.getClient()) return;

  const safeAttributes = sanitizeTelemetry({
    event_name: eventName,
    ...attributes,
  });
  Sentry.logger[level](eventName, safeAttributes);
}

export function loadSessionReplay(): Promise<void> {
  if (!Sentry.getClient()) return Promise.resolve();
  if (replayLoadPromise) return replayLoadPromise;

  replayLoadPromise = import('@sentry/nextjs')
    .then((lazySentry) => {
      Sentry.addIntegration(
        lazySentry.replayIntegration({
          maskAllText: false,
          blockAllMedia: false,
          // 录制事件里的 DOM 快照又大又深：只脱敏顶层 URL 类字段，更深的节点原样保留，
          // 否则既拖慢主线程，又会在窄栈的 WebView 里递归爆栈。
          beforeAddRecordingEvent: (event) =>
            sanitizeTelemetry(event, { maxDepth: 4, beyondLimit: 'passthrough' }),
        })
      );
    })
    .catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error);
      log.warn('Session Replay failed to load', { reason });
      sendSentryLog('warn', 'sentry.replay_load_failed', { reason });
    });

  return replayLoadPromise;
}

export function setProductSentryUser(
  input: { userId: string; authMethod: AuthMethod; telegramUserId?: number } | null
): void {
  if (!Sentry.getClient()) return;
  const surface = currentClientSurface();
  Sentry.setTag('surface', surface);
  Sentry.setTag('client_surface', surface);
  if (!input) {
    Sentry.setUser(null);
    Sentry.setTag('auth_method', 'anonymous');
    return;
  }
  Sentry.setUser({ id: input.userId });
  Sentry.setTag('auth_method', input.authMethod);
  if (input.telegramUserId !== undefined) {
    Sentry.setTag('telegram_user_id', String(input.telegramUserId));
  }
}

export function setTelegramUser(telegramUserId: number | undefined): void {
  if (!Sentry.getClient()) return;

  if (telegramUserId === undefined) {
    sendSentryLog('warn', 'sentry.telegram_user_context_failed', {
      reason: 'telegram_user_id_missing',
    });
    return;
  }

  const id = String(telegramUserId);
  Sentry.setUser({ id });
  Sentry.setTag('telegram_user_id', id);
}

export function setCharacterContext(characterId: string): void {
  if (!Sentry.getClient()) return;
  Sentry.setTag('character_id', characterId);
  Sentry.setContext('character', { id: characterId });
}
