import type { ProductUser } from '../features/product-auth/types.js';

declare module 'fastify' {
  interface FastifyRequest {
    user?: ProductUser;
  }
}
