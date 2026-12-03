import {
  AUTH_METHODS,
  OBSERVABLE_SURFACES,
  type AuthMethod,
  type ObservableSurface,
} from '@miniapp/shared';

/** Internal log metadata, never an API DTO or an authorization decision. */
export interface BusinessFields {
  business_module?: string;
  client_surface?: ObservableSurface;
  auth_method?: AuthMethod;
  user_id?: string;
  telegram_user_id?: string;
  session_id?: string;
  character_id?: string;
  creation_id?: string;
  drama_id?: string;
  novel_id?: string;
  video_id?: string;
  image_conversation_id?: string;
  attempt_id?: string;
  work_id?: string;
  artifact_id?: string;
  message_id?: string;
  audio_id?: string;
  image_id?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODULES = new Set([
  'chat',
  'character',
  'creator',
  'drama',
  'novel',
  'image',
  'voice',
  'payment',
  'growth',
  'community',
  'support',
  'wallet',
  'vip',
  'free_zone',
]);
const ID_ALIASES = {
  user_id: 'userId',
  session_id: 'sessionId',
  character_id: 'characterId',
  creation_id: 'creationId',
  drama_id: 'dramaId',
  novel_id: 'novelId',
  video_id: 'videoId',
  image_conversation_id: 'conversationId',
  attempt_id: 'attemptId',
  work_id: 'workId',
  artifact_id: 'artifactId',
  message_id: 'messageId',
  audio_id: 'audioId',
  image_id: 'imageId',
} as const;

const SURFACES = new Set<string>(OBSERVABLE_SURFACES);
const AUTH_METHOD_SET = new Set<string>(AUTH_METHODS);

export function safeBusinessFields(record: object): BusinessFields {
  const source = record as Record<string, unknown>;
  const result: BusinessFields = {};
  for (const [key, alias] of Object.entries(ID_ALIASES)) {
    const value = source[key] ?? source[alias];
    if (typeof value === 'string' && UUID.test(value))
      result[key as keyof typeof ID_ALIASES] = value.toLowerCase();
  }
  if (typeof source.business_module === 'string' && MODULES.has(source.business_module))
    result.business_module = source.business_module;
  if (typeof source.client_surface === 'string' && SURFACES.has(source.client_surface))
    result.client_surface = source.client_surface as ObservableSurface;
  if (typeof source.auth_method === 'string' && AUTH_METHOD_SET.has(source.auth_method))
    result.auth_method = source.auth_method as AuthMethod;
  // Only the canonical field is accepted; legacy numeric userId is not an internal user UUID.
  if (
    typeof source.telegram_user_id === 'string' &&
    /^[1-9][0-9]{0,15}$/.test(source.telegram_user_id) &&
    Number.isSafeInteger(Number(source.telegram_user_id))
  )
    result.telegram_user_id = source.telegram_user_id;
  return result;
}

/** Business identifiers are authorized for Railway stdout, not other telemetry exports. */
export function withoutBusinessIds<T extends Record<string, unknown>>(record: T): T {
  const result = { ...record };
  for (const [key, alias] of Object.entries(ID_ALIASES)) {
    delete result[key];
    delete result[alias];
  }
  delete result.telegram_user_id;
  delete result.telegramUserId;
  return result;
}
