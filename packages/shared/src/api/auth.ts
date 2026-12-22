import { z } from 'zod';

export const ProductEmailSchema = z.string().trim().toLowerCase().email().max(254);
/** 设置密码的规则（用户 2026-12-04 定）：至少 6 位、同时有字母和数字，别的不限制。 */
export const PRODUCT_PASSWORD_MIN = 6;
export const ProductPasswordSchema = z
  .string()
  .min(PRODUCT_PASSWORD_MIN)
  .max(128)
  .regex(/[A-Za-z]/)
  .regex(/\d/);
/** 登录只校验长度：旧密码可能不符合现在的设置规则，照样能登录。 */
export const EmailCredentialsSchema = z
  .object({
    email: ProductEmailSchema,
    password: z.string().min(PRODUCT_PASSWORD_MIN).max(128),
  })
  .strict();
export const EmailAddressSchema = z.object({ email: ProductEmailSchema }).strict();
/**
 * 发登录验证码。新老用户同一个入口：已有账号发登录码、新邮箱建号发注册码，前端看不出区别。
 * 2026-12-04 起旧的「填密码注册 / 找回密码」流程已删除，只剩这一种用途。
 */
export const EmailCodeRequestSchema = EmailAddressSchema.extend({
  purpose: z.literal('signin'),
}).strict();
/** 邮箱 + 验证码直接登录（新邮箱即注册）。 */
export const EmailSigninSchema = z
  .object({
    email: ProductEmailSchema,
    token: z.string().regex(/^\d{6,10}$/),
  })
  .strict();
/** 已登录的邮箱账号在 App 内设置/修改密码。 */
export const EmailPasswordSetSchema = z.object({ password: ProductPasswordSchema }).strict();
export const EMAIL_CODE_COOLDOWN_SECONDS = 60;
export interface EmailCodeAccepted {
  accepted: true;
  retryAfterSeconds: number;
}

/**
 * Web 游客先聊（2026-12-04 用户定）：所有角色合计 5 轮；重新生成不算轮，但总生成最多 10 次；
 * 全站每天（北京时间）最多新建 600 个游客身份。只看不聊的游客不建身份。
 */
export const GUEST_CHAT_TURN_LIMIT = 5;
export const GUEST_CHAT_GENERATION_LIMIT = 10;
export const GUEST_DAILY_CAP = 600;

export interface GuestChatUsage {
  /** 已聊轮数（所有角色合计） */
  used: number;
  limit: number;
  /** 总生成次数（含重新生成）是否已用完；用完时即使轮数没满也不能再发 */
  exhausted: boolean;
}

export interface ProductSession {
  userId: string;
  /** guest = Web 游客临时身份，只能用聊天接口；界面仍按游客展示。 */
  method: 'email' | 'telegram' | 'guest';
  displayName: string;
  expiresAt: string | null;
  /** Telegram 会话对应的 TG 数字 ID（字符串）；供 Mini App 核对 Cookie 是否与当前 initData 同号。 */
  telegramUserId?: string;
  /** 只有游客会话有 */
  guestChat?: GuestChatUsage;
}

export interface ProductAuthCapabilities {
  email: boolean;
  telegram: boolean;
}

export type EmailCredentials = z.infer<typeof EmailCredentialsSchema>;
export type EmailCodeRequest = z.infer<typeof EmailCodeRequestSchema>;
export type EmailSignin = z.infer<typeof EmailSigninSchema>;
export type EmailPasswordSet = z.infer<typeof EmailPasswordSetSchema>;

export interface AuthConfirmation {
  confirmed: true;
}
export const TelegramLoginModeSchema = z.enum(['redirect', 'handoff']);
export type TelegramLoginMode = z.infer<typeof TelegramLoginModeSchema>;
export const TelegramLoginStartSchema = z
  .object({
    returnTo: z.string().max(2_048).optional(),
    mode: TelegramLoginModeSchema.optional(),
  })
  .strict();
export interface TelegramLoginStartData {
  authorizationUrl: string;
  /** 仅 mode='handoff'（Android App）返回：切回 App 后向 /api/auth/telegram/exchange 换取会话。 */
  handoffId?: string;
}
export const TelegramHandoffExchangeSchema = z
  .object({
    handoffId: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  })
  .strict();
export type TelegramHandoffExchangeRequest = z.infer<typeof TelegramHandoffExchangeSchema>;
export type TelegramHandoffExchangeData =
  | { status: 'pending' }
  | { status: 'completed'; session: ProductSession; returnTo: string };
