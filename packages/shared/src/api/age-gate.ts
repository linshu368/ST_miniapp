import { z } from 'zod';

/**
 * 年龄确认（18+）与《用户协议》《隐私政策》同意。
 * 版本号跟着协议走：协议有重要修改时 +1，旧版本的确认不再算数，会重新弹。
 */
export const AGE_GATE_VERSION = 1;

/** 当前账号还要不要弹。上线前注册的老用户不弹（服务端按注册时间判断）。 */
export const AgeGateStatusSchema = z.object({ required: z.boolean() });
export type AgeGateStatus = z.infer<typeof AgeGateStatusSchema>;

export const ConfirmAgeGateRequestSchema = z.object({ version: z.literal(AGE_GATE_VERSION) });
export type ConfirmAgeGateRequest = z.infer<typeof ConfirmAgeGateRequestSchema>;

export const ConfirmAgeGateDataSchema = z.object({ recorded: z.boolean() });
export type ConfirmAgeGateData = z.infer<typeof ConfirmAgeGateDataSchema>;
