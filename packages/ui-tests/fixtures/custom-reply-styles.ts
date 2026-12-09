import { randomUUID } from 'node:crypto';
import {
  CreateCustomReplyStyleRequestSchema,
  deriveCustomReplyStyleName,
  MAX_CUSTOM_REPLY_STYLES,
  UpdateCustomReplyStyleRequestSchema,
  type UserGenerationConfig,
} from '@miniapp/shared';

type Result = { status: number; data?: unknown; code?: string; message?: string } | null;

const STYLE_PATH = /^\/api\/v1\/custom-reply-styles(?:\/([^/]+))?$/;

/**
 * 与 Backend 同口径的内存实现：最多 5 个、名字不填取具体要求开头、删除后不再下发。
 * 数据直接放在预览的 generation-config 里，和线上一样随偏好一起下发。
 */
export function handleCustomReplyStyles(
  method: string,
  path: string,
  body: unknown,
  config: UserGenerationConfig
): Result {
  const match = STYLE_PATH.exec(path);
  if (!match) return null;
  const id = match[1];
  const styles = (config.custom_reply_styles ??= []);

  if (!id && method === 'POST') {
    const parsed = CreateCustomReplyStyleRequestSchema.safeParse(body);
    if (!parsed.success) return { status: 400, code: 'BAD_REQUEST', message: '字段无效' };
    if (styles.length >= MAX_CUSTOM_REPLY_STYLES) {
      return { status: 409, code: 'CONFLICT', message: `最多 ${MAX_CUSTOM_REPLY_STYLES} 个` };
    }
    const { instructions } = parsed.data;
    const style = {
      id: randomUUID(),
      name: parsed.data.name || deriveCustomReplyStyleName(instructions),
      instructions,
      enabled: true,
    };
    styles.push(style);
    return { status: 201, data: { style } };
  }

  const index = id ? styles.findIndex((style) => style.id === id) : -1;
  if (!id || index < 0) return { status: 404, code: 'NOT_FOUND', message: '这个标签不存在' };

  if (method === 'PATCH') {
    const parsed = UpdateCustomReplyStyleRequestSchema.safeParse(body);
    if (!parsed.success) return { status: 400, code: 'BAD_REQUEST', message: '字段无效' };
    const current = styles[index]!;
    const { instructions, name, enabled } = parsed.data;
    const next = {
      ...current,
      ...(instructions !== undefined ? { instructions } : {}),
      ...(enabled !== undefined ? { enabled } : {}),
      ...(name !== undefined
        ? { name: name || deriveCustomReplyStyleName(instructions ?? current.instructions) }
        : {}),
    };
    styles[index] = next;
    return { status: 200, data: { style: next } };
  }
  if (method === 'DELETE') {
    styles.splice(index, 1);
    return { status: 200, data: { id } };
  }
  return { status: 405, code: 'method_not_allowed', message: '方法不支持' };
}
