import Fastify, { type FastifyRequest } from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserReplyStyleError } from '../infrastructure/repositories/UserReplyStylesRepository.js';

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  softDelete: vi.fn(),
}));
vi.mock('../middleware/product-auth.js', () => ({
  requireProductAuth: async (request: FastifyRequest) => {
    if (request.headers['x-test-auth'] !== 'missing') {
      (request as { user?: unknown }).user = { id: 123, first_name: 'Synthetic' };
    }
  },
}));
vi.mock('../lib/user.js', () => ({ getOrCreateDbUser: mocks.user }));
// 仓库模块只取错误类型，不连库
vi.mock('../lib/db.js', () => ({ queryRestShapedRows: vi.fn() }));
vi.mock('../lib/supabase.js', () => ({ getDomainDb: vi.fn() }));
vi.mock('../infrastructure/repositories/UserReplyStylesRepository.js', async (original) => ({
  ...(await original<
    typeof import('../infrastructure/repositories/UserReplyStylesRepository.js')
  >()),
  UserReplyStylesRepository: class {
    create = mocks.create;
    update = mocks.update;
    softDelete = mocks.softDelete;
  },
}));
import routes from './custom-reply-styles.js';

const id = '10000000-0000-4000-8000-000000000001';
const style = { id, name: '欲拒还迎', instructions: '嘴上推开你', enabled: true };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({ id: 'verified-owner' });
  mocks.create.mockResolvedValue(style);
  mocks.update.mockResolvedValue(style);
  mocks.softDelete.mockResolvedValue(undefined);
});

async function request(
  method: 'POST' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
  authenticated = true
) {
  const app = Fastify();
  await app.register(routes);
  try {
    return await app.inject({
      method,
      url: `/api/v1/custom-reply-styles${path}`,
      payload,
      headers: authenticated ? {} : { 'x-test-auth': 'missing' },
    });
  } finally {
    await app.close();
  }
}

describe('custom reply style routes', () => {
  it('creates for the authenticated owner and derives the name from the instructions', async () => {
    const response = await request('POST', '', {
      instructions: '  吻我的时候先很轻，慢慢变重  ',
      name: '',
    });
    expect(response.statusCode).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(
      'verified-owner',
      '吻我的时候',
      '吻我的时候先很轻，慢慢变重'
    );
  });

  it('keeps a user-provided name', async () => {
    await request('POST', '', { instructions: '嘴上推开你', name: '欲拒还迎' });
    expect(mocks.create).toHaveBeenCalledWith('verified-owner', '欲拒还迎', '嘴上推开你');
  });

  it.each([
    {},
    { instructions: '   ' },
    { instructions: '长'.repeat(301) },
    { instructions: '要求', name: '六个字的名字' },
    { instructions: '要求', user_id: id },
  ])('rejects invalid create bodies before DB work', async (body) => {
    expect((await request('POST', '', body)).statusCode).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('returns 409 when the database reports the limit', async () => {
    mocks.create.mockRejectedValueOnce(new UserReplyStyleError('limit_reached', '最多 5 个'));
    expect((await request('POST', '', { instructions: '第六个' })).statusCode).toBe(409);
  });

  it('returns 500 without leaking database text on unexpected errors', async () => {
    mocks.create.mockRejectedValueOnce(new Error('database operation timeout internal'));
    const response = await request('POST', '', { instructions: '要求' });
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('database operation');
  });

  it('rejects missing authentication', async () => {
    expect((await request('POST', '', { instructions: '要求' }, false)).statusCode).toBe(401);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('toggles only the enabled flag', async () => {
    expect((await request('PATCH', `/${id}`, { enabled: false })).statusCode).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith('verified-owner', id, { is_enabled: false });
  });

  it('re-derives the name from new instructions when the name is cleared', async () => {
    await request('PATCH', `/${id}`, { instructions: '被你碰到会先躲', name: null });
    expect(mocks.update).toHaveBeenCalledWith('verified-owner', id, {
      instructions: '被你碰到会先躲',
      name: '被你碰到会',
    });
  });

  it.each([{}, { name: '' }, { enabled: 'yes' }])(
    'rejects invalid update bodies before DB work',
    async (body) => {
      expect((await request('PATCH', `/${id}`, body)).statusCode).toBe(400);
      expect(mocks.update).not.toHaveBeenCalled();
    }
  );

  it('returns 404 for a style that is missing, deleted or not owned', async () => {
    mocks.update.mockRejectedValueOnce(new UserReplyStyleError('not_found', '这个标签不存在'));
    expect((await request('PATCH', `/${id}`, { enabled: true })).statusCode).toBe(404);
    mocks.softDelete.mockRejectedValueOnce(new UserReplyStyleError('not_found', '这个标签不存在'));
    expect((await request('DELETE', `/${id}`)).statusCode).toBe(404);
    expect((await request('DELETE', '/not-a-uuid')).statusCode).toBe(404);
  });

  it('soft-deletes for the owner', async () => {
    const response = await request('DELETE', `/${id}`);
    expect(response.statusCode).toBe(200);
    expect(mocks.softDelete).toHaveBeenCalledWith('verified-owner', id);
  });
});
