import * as Sentry from '@sentry/node';
import type { FastifyRequest } from 'fastify';
import { sanitizeTelemetry, type AuthMethod, type ObservableSurface } from '@miniapp/shared';
import { currentContext } from './context.js';
import { resolveRequestClientSurface } from './http-business.js';
import { safeLogAttributes } from './safe-log.js';
import { safeName } from './events.js';

const capturedErrors = new WeakSet<Error>();

type LogLevel = 'debug' | 'info' | 'warn' | 'error';
type LogValue = string | number | boolean | null | undefined;
type LogAttributes = Record<string, LogValue>;

export type RequestTelemetryContext = {
  requestId: string;
  clientSurface: ObservableSurface;
};

export interface BackendUserSentryContext {
  userId: string;
  authMethod: AuthMethod;
  telegramUserId?: string;
  clientSurface?: ObservableSurface;
  characterId?: string;
}

export function getRequestTelemetryContext(request: FastifyRequest): RequestTelemetryContext {
  return {
    requestId: request.id,
    clientSurface: resolveRequestClientSurface(request),
  };
}

export function bindRequestSentryContext(request: FastifyRequest): void {
  const context = getRequestTelemetryContext(request);
  const scope = Sentry.getIsolationScope();
  scope.setTag('service', 'backend');
  scope.setTag('request_id', context.requestId);
  scope.setTag('surface', context.clientSurface);
  scope.setTag('client_surface', context.clientSurface);
  scope.setContext('request_correlation', {
    requestId: context.requestId,
    clientSurface: context.clientSurface,
  });
}

export function bindBackendUserContext(input: BackendUserSentryContext): void;
export function bindBackendUserContext(
  telegramUserId: string,
  miniappUserId?: string,
  characterId?: string
): void;
export function bindBackendUserContext(
  inputOrTelegramId: BackendUserSentryContext | string,
  miniappUserId?: string,
  characterId?: string
): void {
  const scope = Sentry.getIsolationScope();
  if (typeof inputOrTelegramId === 'string') {
    scope.setUser({ id: miniappUserId ?? inputOrTelegramId });
    scope.setTag('telegram_user_id', inputOrTelegramId);
    scope.setTag('auth_method', 'telegram_init_data');
    if (miniappUserId) scope.setTag('miniapp_user_id', miniappUserId);
    if (characterId) scope.setTag('character_id', characterId);
    return;
  }
  scope.setUser({ id: inputOrTelegramId.userId });
  scope.setTag('auth_method', inputOrTelegramId.authMethod);
  scope.setTag('miniapp_user_id', inputOrTelegramId.userId);
  if (inputOrTelegramId.telegramUserId)
    scope.setTag('telegram_user_id', inputOrTelegramId.telegramUserId);
  if (inputOrTelegramId.clientSurface) {
    scope.setTag('surface', inputOrTelegramId.clientSurface);
    scope.setTag('client_surface', inputOrTelegramId.clientSurface);
  }
  if (inputOrTelegramId.characterId) scope.setTag('character_id', inputOrTelegramId.characterId);
}

export function sendBackendSentryLog(
  level: LogLevel,
  eventName: string,
  attributes: LogAttributes = {}
): void {
  const safeAttributes = safeLogAttributes({
    service: 'backend',
    event_name: eventName,
    ...attributes,
  });
  try {
    Sentry.logger[level](safeName(eventName), safeAttributes);
  } catch {
    /* Optional SDK output must not fail the request. */
  }
}

export function captureBackendException(
  error: unknown,
  request: FastifyRequest,
  stage: string,
  attributes: LogAttributes = {}
): void {
  if (error instanceof Error && capturedErrors.has(error)) return;
  try {
    Sentry.withScope((scope) => {
      const context = getRequestTelemetryContext(request);
      const business = currentContext()?.business;
      const surface = business?.client_surface ?? context.clientSurface;
      scope.setTag('service', 'backend');
      scope.setTag('stage', stage);
      scope.setTag('request_id', context.requestId);
      scope.setTag('surface', surface);
      scope.setTag('client_surface', surface);
      if (business?.auth_method) scope.setTag('auth_method', business.auth_method);
      for (const [name, value] of Object.entries(attributes)) {
        if (value !== undefined && value !== null) scope.setTag(name, String(value));
      }
      scope.setContext('request', sanitizeTelemetry({ ...context, stage, ...attributes }));
      Sentry.captureException(
        error instanceof Error ? error : new Error('Non-error failure', { cause: error })
      );
    });
    if (error instanceof Error) capturedErrors.add(error);
  } catch {
    /* Observation cannot replace the original failure. */
  }
}
