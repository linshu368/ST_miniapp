import { z } from 'zod';

export const ProductEmailSchema = z.string().trim().toLowerCase().email().max(254);
export const EmailCredentialsSchema = z
  .object({
    email: ProductEmailSchema,
    password: z.string().min(10).max(128),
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
  password: EmailCredentialsSchema.shape.password,
}).strict();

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

export interface AuthConfirmation {
  confirmed: true;
}
export const TelegramLoginStartSchema = z
  .object({ returnTo: z.string().max(2_048).optional() })
  .strict();
export interface TelegramLoginStartData {
  authorizationUrl: string;
}
