import type { FastifyRequest } from 'fastify';
import { CLIENT_SURFACE_HEADER, parseClientSurface, type ObservableSurface } from '@miniapp/shared';
import { safeBusinessFields, type BusinessFields } from './business-context.js';

function inferSurfaceFromOrigin(origin: string | undefined): ObservableSurface | null {
  if (!origin) return null;
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.hostname === 'android.themijing.com' || url.hostname.startsWith('android.')) {
      return 'android';
    }
    const configuredFrontend = process.env.FRONTEND_URL?.trim().replace(/\/+$/, '');
    const configuredWeb = process.env.WEB_ORIGIN?.trim().replace(/\/+$/, '');
    if (
      url.hostname === 'app.themijing.com' ||
      (configuredFrontend && url.origin === configuredFrontend && url.origin !== configuredWeb)
    ) {
      return 'telegram';
    }
    return null;
  } catch {
    return null;
  }
}

/** 优先读白名单 X-Client-Surface 头，缺失或非法时按凭证与 Origin 兜底推断，保证 Simple GET 低基数归类准确。 */
export function resolveRequestClientSurface(request: FastifyRequest): ObservableSurface {
  const header = request.headers[CLIENT_SURFACE_HEADER];
  const explicit = parseClientSurface(Array.isArray(header) ? header[0] : header);
  if (explicit) return explicit;
  if (request.headers['x-init-data']) return 'telegram';
  const originSurface = inferSurfaceFromOrigin(request.headers.origin);
  if (originSurface) return originSurface;
  if (request.headers.cookie?.includes('__Host-st_session=')) return 'web';
  return 'unknown';
}

/** Route templates, never raw URLs/query/body, determine what an :id represents. */
export function httpBusinessFields(request: FastifyRequest): BusinessFields {
  const client_surface = resolveRequestClientSurface(request);
  const route = request.routeOptions.url ?? '';
  const params = (request.params ?? {}) as Record<string, unknown>;
  if (/^\/api\/v1\/conversations(?:\/|$)/.test(route))
    return safeBusinessFields({
      client_surface,
      business_module: /\/(voice)(?:\/|$)/.test(route)
        ? 'voice'
        : /\/(images|image|image-description)(?:\/|$)/.test(route)
          ? 'image'
          : 'chat',
      session_id: route.startsWith('/api/v1/conversations/:id') ? params.id : params.sessionId,
      message_id: params.messageId,
    });
  if (/^\/api\/creator(?:\/|$)/.test(route))
    return safeBusinessFields({
      client_surface,
      business_module: 'creator',
      character_id: route.startsWith('/api/creator/characters/:id') ? params?.id : undefined,
      creation_id: route.startsWith('/api/creator/characters/:id') ? params?.id : undefined,
    });
  if (/^\/api\/characters(?:\/|$)/.test(route))
    return safeBusinessFields({
      client_surface,
      business_module: 'character',
      character_id: route.startsWith('/api/characters/:id') ? params?.id : undefined,
    });
  if (/^\/api\/novels(?:\/|$)/.test(route))
    return safeBusinessFields({
      client_surface,
      business_module: 'novel',
      novel_id: route.startsWith('/api/novels/:id') ? params?.id : undefined,
    });
  if (/^\/api\/image-plaza(?:\/|$)/.test(route))
    return safeBusinessFields({
      client_surface,
      business_module: 'image',
      image_conversation_id: params.conversationId,
      work_id: params.workId,
      attempt_id: params.attemptId,
    });
  const modules = [
    [/^\/api\/(?:v1\/)?voice(?:\/|$)/, 'voice'],
    [/^\/api\/(?:v1\/)?(?:image|images|chat-image)(?:\/|$)/, 'image'],
    [/^\/api\/growth(?:\/|$)/, 'growth'],
    [/^\/api\/community(?:\/|$)/, 'community'],
    [/^\/api\/telegram\/community-webhook$/, 'community'],
    [/^\/api\/support(?:\/|$)/, 'support'],
    [/^\/api\/payment(?:\/|$)/, 'payment'],
    [/^\/api\/wallet(?:\/|$)/, 'wallet'],
    [/^\/api\/vip(?:\/|$)/, 'vip'],
    [/^\/api\/admin\/free-zone(?:\/|$)/, 'free_zone'],
  ] as const;
  const matched = modules.find(([pattern]) => pattern.test(route));
  if (matched) return { client_surface, business_module: matched[1] };
  return { client_surface };
}

/** Select only named IDs for these existing DTOs; never copy a request/response body into logs. */
export function imageBodyBusinessFields(request: FastifyRequest): BusinessFields {
  const route = request.routeOptions.url;
  const body = objectFields(request.body);
  if (route === '/api/image-plaza/share')
    return safeBusinessFields({ artifact_id: body.artifact_id });
  if (route === '/api/image-plaza/conversations' && request.method === 'POST')
    return safeBusinessFields({ work_id: body.source_work_id });
  return {};
}

export function imageResponseBusinessFields(
  request: FastifyRequest,
  payload: unknown
): BusinessFields {
  if (!request.routeOptions.url?.startsWith('/api/image-plaza/')) return {};
  const envelope = objectFields(payload);
  if (envelope.success !== true) return {};
  const data = objectFields(envelope.data);
  const attempt = objectFields(data.attempt);
  return safeBusinessFields({
    image_conversation_id: objectFields(data.conversation).id ?? attempt.conversation_id,
    attempt_id: attempt.id,
    work_id: objectFields(data.work).id,
    artifact_id: objectFields(data.artifact).id,
  });
}

function objectFields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}
