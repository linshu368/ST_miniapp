import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { ClientSurfaceSchema, fail, ok } from '@miniapp/shared';
import { resolveClientPolicy } from '../features/client-policy/resolve-policy.js';
import { observation } from '../platform/observability/runtime.js';

/** Public presentation policy never authorizes an operation or contains account data. */
export default async function clientPolicyRoutes(app: FastifyInstance) {
  // @frontend-ready: true
  app.get('/api/client-policy', async (request, reply) => {
    const query = request.query as { surface?: unknown; schema_version?: unknown };
    const surface = ClientSurfaceSchema.safeParse(query.surface ?? 'telegram');
    if (!surface.success || (query.schema_version !== undefined && query.schema_version !== '1'))
      return reply
        .status(400)
        .send(fail('BAD_REQUEST', 'Unsupported client policy schema or surface'));
    const policy = resolveClientPolicy(surface.data);
    const etag = `"${createHash('sha256').update(JSON.stringify(policy)).digest('hex').slice(0, 24)}"`;
    reply.header('ETag', etag);
    // A disabled capability must converge promptly; existing order settlement does not read this cache.
    reply.header('Cache-Control', 'public, max-age=30, must-revalidate');
    observation.emit('client_policy.resolve', 'client_policy.read', {
      outcome: 'succeeded',
      stage: surface.data,
      config_version: 1,
    });
    if (request.headers['if-none-match'] === etag) return reply.status(304).send();
    return ok(policy);
  });
}
