import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toDbFunctionError } from './db.js';
import { registerErrorFallback } from './error-fallback.js';

const logs: string[] = [];
const app = Fastify({ logger: { stream: { write: (line: string) => void logs.push(line) } } });
beforeAll(async () => {
  registerErrorFallback(app);
  app.get('/db', async () => {
    throw toDbFunctionError({
      code: 'P2010',
      meta: { code: '22P02', message: 'ERROR: invalid input syntax for type uuid: "x"' },
    });
  });
  app.get('/busy', async () => {
    throw Object.assign(new Error('upstream key pool empty'), { statusCode: 503 });
  });
  app.get('/gone', async () => {
    throw Object.assign(new Error('续章不存在'), { status: 404 });
  });
  app.post('/json', async () => 'ok');
  await app.ready();
});
afterAll(() => app.close());

describe('路由没接住的错误', () => {
  it('数据库原文只进日志，不发给用户端', async () => {
    const response = await app.inject('/db');
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: '服务暂时出错，请稍后再试' },
    });
    expect(logs.some((line) => line.includes('invalid input syntax'))).toBe(true);
  });

  it('自带 5xx 状态的保留状态，不带原话', async () => {
    const response = await app.inject('/busy');
    expect(response.statusCode).toBe(503);
    expect(response.body).not.toContain('key pool');
  });

  it('用 status 标的 4xx 也照旧', async () => {
    const response = await app.inject('/gone');
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ message: '续章不存在' });
  });

  it('请求本身的问题照旧回 4xx', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/json',
      headers: { 'content-type': 'application/json' },
      payload: '{',
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'Bad Request' });
  });
});
