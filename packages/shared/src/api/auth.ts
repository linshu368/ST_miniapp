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
export const EmailVerificationSchema = z
  .object({
    email: ProductEmailSchema,
    token: z.string().regex(/^\d{6,10}$/),
  })
  .strict();
export const EmailRecoverySchema = EmailVerificationSchema.extend({
  password: ProductPasswordSchema,
}).strict();
export const EmailRegistrationSchema = EmailRecoverySchema;
export const EmailCodeRequestSchema = EmailAddressSchema.extend({
  /** signin：已有账号发登录码、新邮箱建号发注册码，两种情况对前端表现一致。 */
  purpose: z.enum(['register', 'recovery', 'signin']),
}).strict();
/** 邮箱 + 验证码直接登录（新邮箱即注册）。 */
export const EmailSigninSchema = EmailVerificationSchema;
/** 已登录的邮箱账号在 App 内设置/修改密码。 */
export const EmailPasswordSetSchema = z.object({ password: ProductPasswordSchema }).strict();
export const EMAIL_CODE_COOLDOWN_SECONDS = 60;
export interface EmailCodeAccepted {
  accepted: true;
  retryAfterSeconds: number;
}

export interface ProductSession {
  userId: string;
  method: 'email' | 'telegram';
  displayName: string;
  expiresAt: string | null;
}

export interface ProductAuthCapabilities {
  email: boolean;
  telegram: boolean;
}

export type EmailCredentials = z.infer<typeof EmailCredentialsSchema>;
export type EmailVerification = z.infer<typeof EmailVerificationSchema>;
export type EmailRecovery = z.infer<typeof EmailRecoverySchema>;
export type EmailRegistration = z.infer<typeof EmailRegistrationSchema>;
export type EmailCodeRequest = z.infer<typeof EmailCodeRequestSchema>;
export type EmailSignin = z.infer<typeof EmailSigninSchema>;
export type EmailPasswordSet = z.infer<typeof EmailPasswordSetSchema>;

export interface AuthConfirmation {
  confirmed: true;
}
export const TelegramLoginStartSchema = z
  .object({ returnTo: z.string().max(2_048).optional() })
  .strict();
export interface TelegramLoginStartData {
  authorizationUrl: string;
}
