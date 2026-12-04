import type { FastifyRequest } from 'fastify';
import { getOrCreateDbUser } from './user.js';

/**
 * Web 游客读公开内容时代表"看的人"。`app_core.users.id` 由 gen_random_uuid() 生成，永远不会是全零，
 * 所以需要用户参数的读 RPC（点赞状态、"我的"心愿等）对它一律得到"没有"，可见性仍只到公开内容。
 * 只能用在 GET 读路径：写接口一律 requireProductAuth，绝不能拿它写库。
 */
export const ANONYMOUS_VIEWER_ID = '00000000-0000-0000-0000-000000000000';

/** 已登录返回业务用户 ID；游客（optionalProductAuth 放行、没有 user）返回匿名观察者。 */
export async function readerId(request: FastifyRequest): Promise<string> {
  return request.user ? (await getOrCreateDbUser(request.user)).id : ANONYMOUS_VIEWER_ID;
}
