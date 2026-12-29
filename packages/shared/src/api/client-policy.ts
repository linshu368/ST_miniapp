import { z } from 'zod';

/** 单一端注册源：后续新增端只需扩充此数组，前后端 Record<ClientSurface, ...> 与观测白名单自动同步。 */
export const CLIENT_SURFACES = ['telegram', 'web', 'android'] as const;
export const ClientSurfaceSchema = z.enum(CLIENT_SURFACES);
export type ClientSurface = z.infer<typeof ClientSurfaceSchema>;

/** 跨端观测维度常量：前端 Faro / Sentry 与后端 Pino 日志共用此单一白名单。 */
export const CLIENT_SURFACE_HEADER = 'x-client-surface' as const;
export const OBSERVABLE_SURFACES = [...CLIENT_SURFACES, 'unknown'] as const;
export type ObservableSurface = ClientSurface | 'unknown';

export const AUTH_METHODS = [
  'telegram_init_data',
  'telegram_oidc',
  'email',
  'guest',
  'anonymous',
] as const;
export type AuthMethod = (typeof AUTH_METHODS)[number];

export function parseClientSurface(value: unknown): ClientSurface | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return (CLIENT_SURFACES as readonly string[]).includes(normalized)
    ? (normalized as ClientSurface)
    : null;
}

export const TAB_IDS = ['novels', 'dramas', 'chats', 'characters', 'creation', 'profile'] as const;
export const TabIdSchema = z.enum(TAB_IDS);
export type TabId = z.infer<typeof TabIdSchema>;

export const DEFAULT_NAVIGATION_TABS: readonly TabId[] = [
  'novels',
  'chats',
  'characters',
  'creation',
  'profile',
];

export const ROUTE_IDS = [
  'auth',
  'characters',
  'chats',
  'novels',
  'dramas',
  'creation',
  'profile',
  'profile_invite',
  'profile_recharge',
  'vip',
  'wishes',
] as const;
export const RouteIdSchema = z.enum(ROUTE_IDS);
export type RouteId = z.infer<typeof RouteIdSchema>;

export const FEATURE_IDS = [
  'auth.email',
  'auth.telegram',
  'payment.checkout',
  'profile.account_switch',
  'profile.community',
  'profile.invite',
  'novels.entry',
  'drama.entry',
  /** 续章：聊天页分享入口、卡详情「玩家的续章」、搜索与收藏里的续章。出问题一键关 */
  'chat.continuation_share',
  /** 角色回复下面的画图按钮。开价、提示词等在运营平台 chat_image_config，这里只管各端出不出 */
  'chat.image',
  /** 角色语音：回复下面的按钮、工具箱「语音设置」、自定义语音页，后端受理也看它。关着时以前的语音照常能播 */
  'chat.voice',
  /** 高级创作入口：导入现成角色卡、新建高级卡。只管入口，已有的高级卡照常能改、能聊 */
  'creation.advanced',
] as const;
export const FeatureIdSchema = z.enum(FEATURE_IDS);
export type FeatureId = z.infer<typeof FeatureIdSchema>;

export const FeatureStateSchema = z.enum(['enabled', 'hidden', 'disabled', 'redirect_telegram']);
export type FeatureState = z.infer<typeof FeatureStateSchema>;

export const FeatureDecisionSchema = z
  .object({
    state: FeatureStateSchema,
    reason: z.string().max(120).optional(),
  })
  .strict();
export type FeatureDecision = z.infer<typeof FeatureDecisionSchema>;

export const RouteAccessSchema = z.enum(['allow', 'redirect', 'placeholder']);
export type RouteAccess = z.infer<typeof RouteAccessSchema>;

export const RoutePolicySchema = z
  .object({
    access: RouteAccessSchema,
    redirect_to: z.string().max(128).optional(),
    reason: z.string().max(120).optional(),
  })
  .strict();
export type RoutePolicy = z.infer<typeof RoutePolicySchema>;

export const NavigationPolicySchema = z
  .object({
    tabs: z.array(TabIdSchema).min(1).max(5),
    default_tab: TabIdSchema,
    center_tab: TabIdSchema.nullable(),
  })
  .strict();
export type NavigationPolicy = z.infer<typeof NavigationPolicySchema>;

/**
 * 不加 .strict()：后端多下发一个开关时，旧前端应忽略它，而不是整份策略解析失败
 * （失败后 Web / Android 会拿不到登录方式和支付开关）。新增的开关给 default，兼容还没下发它的后端。
 */
export const ClientPolicyFeaturesSchema = z.object({
  'auth.email': FeatureDecisionSchema,
  'auth.telegram': FeatureDecisionSchema,
  'payment.checkout': FeatureDecisionSchema,
  'profile.account_switch': FeatureDecisionSchema,
  'profile.community': FeatureDecisionSchema,
  'profile.invite': FeatureDecisionSchema,
  'novels.entry': FeatureDecisionSchema,
  'drama.entry': FeatureDecisionSchema,
  'chat.continuation_share': FeatureDecisionSchema.default({ state: 'hidden' }),
  'chat.image': FeatureDecisionSchema.default({ state: 'hidden' }),
  'chat.voice': FeatureDecisionSchema.default({ state: 'hidden' }),
  'creation.advanced': FeatureDecisionSchema.default({ state: 'hidden' }),
});
export type ClientPolicyFeatures = z.infer<typeof ClientPolicyFeaturesSchema>;

export const ClientPolicyRoutesSchema = z.record(RouteIdSchema, RoutePolicySchema);
export type ClientPolicyRoutes = Partial<Record<RouteId, RoutePolicy>>;

export const LegacyClientPolicySchema = z.object({
  schema_version: z.literal(1),
  revision: z.string().max(64),
  surface: ClientSurfaceSchema,
  authentication: z.object({ email: z.boolean(), telegram: z.boolean() }),
  web_checkout: z.boolean(),
  telegram_identity_required: z.tuple([
    z.literal('community'),
    z.literal('invite'),
    z.literal('bot'),
  ]),
});
export type LegacyClientPolicy = z.infer<typeof LegacyClientPolicySchema>;

export const ClientPolicySchema = z.object({
  schema_version: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  revision: z.string().max(64),
  surface: ClientSurfaceSchema,
  authentication: z.object({ email: z.boolean(), telegram: z.boolean() }),
  web_checkout: z.boolean(),
  telegram_identity_required: z.tuple([
    z.literal('community'),
    z.literal('invite'),
    z.literal('bot'),
  ]),
  navigation: NavigationPolicySchema,
  routes: ClientPolicyRoutesSchema,
  features: ClientPolicyFeaturesSchema,
});
export type ClientPolicy = z.infer<typeof ClientPolicySchema>;
