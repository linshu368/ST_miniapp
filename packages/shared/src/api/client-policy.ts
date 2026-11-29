import { z } from 'zod';

export const ClientSurfaceSchema = z.enum(['telegram', 'web']);
export const ClientPolicySchema = z
  .object({
    schema_version: z.literal(1),
    revision: z.string().max(64),
    surface: ClientSurfaceSchema,
    authentication: z.object({ email: z.boolean(), telegram: z.boolean() }).strict(),
    web_checkout: z.boolean(),
    telegram_identity_required: z.tuple([
      z.literal('community'),
      z.literal('invite'),
      z.literal('bot'),
    ]),
  })
  .strict();
export type ClientPolicy = z.infer<typeof ClientPolicySchema>;
