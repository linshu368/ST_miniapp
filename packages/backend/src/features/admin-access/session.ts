import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../../platform/config.js';
import { getSupabaseClient } from '../../lib/supabase.js';
import { observation } from '../../platform/observability/runtime.js';

export type AdminRole = 'owner' | 'operator' | 'viewer';
export type AdminAccess = 'read' | 'write';

export interface AdminActor {
  userId: string;
  role: AdminRole;
  canAccessTest: boolean;
  canAccessProd: boolean;
}

export class AdminSessionError extends Error {
  constructor(
    readonly statusCode: 401 | 403 | 503,
    message: string
  ) {
    super(message);
    this.name = 'AdminSessionError';
  }
}

function canAccessCurrentEnvironment(
  actor: Pick<AdminActor, 'canAccessTest' | 'canAccessProd'>
): boolean {
  return config.database.target === 'production' ? actor.canAccessProd : actor.canAccessTest;
}

function roleAllows(role: string, access: AdminAccess): role is AdminRole {
  if (access === 'read') return role === 'owner' || role === 'operator' || role === 'viewer';
  return role === 'owner' || role === 'operator';
}

/**
 * 当前部署环境上的 admin Bearer session。
 * 写操作只允许 owner/operator；读操作额外允许 viewer。环境权限不跨 TEST/Production。
 */
export async function requireAdminActor(
  authorization: string | undefined,
  access: AdminAccess
): Promise<AdminActor> {
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) {
    throw new AdminSessionError(401, 'Admin session is required');
  }

  const supabase = getSupabaseClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser(token).catch((err: unknown) => {
    throw dependencyError(err);
  });
  if (userError && ![400, 401, 403].includes(userError.status ?? 0))
    throw dependencyError(userError);
  if (userError || !user) {
    throw new AdminSessionError(401, 'Admin session is invalid');
  }

  return loadAdminActor(user.id, access);
}

/** 按 auth 用户 id 读运营身份，并校验角色与当前部署环境的访问权限。 */
export async function loadAdminActor(userId: string, access: AdminAccess): Promise<AdminActor> {
  const supabase = getSupabaseClient();
  const { data: adminUser, error: adminError } = await supabase
    .schema('admin')
    .from('admin_users')
    .select('role,can_access_test,can_access_prod')
    .eq('user_id', userId)
    .maybeSingle();
  const role = adminUser?.role;
  if (adminError) throw dependencyError(adminError);
  if (
    !adminUser ||
    typeof role !== 'string' ||
    !roleAllows(role, access) ||
    !canAccessCurrentEnvironment({
      canAccessTest: adminUser.can_access_test === true,
      canAccessProd: adminUser.can_access_prod === true,
    })
  ) {
    throw new AdminSessionError(
      403,
      access === 'write' ? 'Operator access is required' : 'Admin read access is required'
    );
  }

  return {
    userId,
    role,
    canAccessTest: adminUser.can_access_test === true,
    canAccessProd: adminUser.can_access_prod === true,
  };
}

export async function authorizeAdminOperator(
  request: FastifyRequest,
  reply: FastifyReply,
  access: AdminAccess = 'write'
): Promise<boolean> {
  return (await authorizeAdminActor(request, reply, access)) !== null;
}

/** 同上，但把运营身份还给调用方（需要记操作人的写操作用）；拒绝时已回复，返回 null。 */
export async function authorizeAdminActor(
  request: FastifyRequest,
  reply: FastifyReply,
  access: AdminAccess = 'write'
): Promise<AdminActor | null> {
  try {
    return await requireAdminActor(request.headers.authorization, access);
  } catch (error) {
    if (error instanceof AdminSessionError) {
      await reply.status(error.statusCode).send({
        message: error.message,
        code:
          error.statusCode === 503
            ? 'AUTH_DEPENDENCY_UNAVAILABLE'
            : error.statusCode === 401
              ? 'UNAUTHORIZED'
              : 'FORBIDDEN',
      });
      return null;
    }
    throw error;
  }
}

function dependencyError(err: unknown): AdminSessionError {
  observation.emit('auth.dependency_failed', 'auth.admin', {
    outcome: 'failed',
    error_code: 'AUTH_DEPENDENCY_UNAVAILABLE',
    err,
  });
  return new AdminSessionError(503, 'Admin authentication service is temporarily unavailable');
}
