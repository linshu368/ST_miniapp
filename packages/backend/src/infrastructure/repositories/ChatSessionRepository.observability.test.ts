import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { currentContext, newContext, withContext } from '../../platform/observability/context.js';

const db = vi.hoisted(() => ({ queryRestShapedRows: vi.fn() }));
vi.mock('../../lib/db.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/db.js')>()),
  queryRestShapedRows: db.queryRestShapedRows,
}));
vi.mock('../../lib/supabase.js', () => ({ getDomainDb: () => ({}) }));
import { ChatSessionRepository } from './ChatSessionRepository.js';

const userId = '11111111-1111-4111-8111-111111111111';
const sessionId = '22222222-2222-4222-8222-222222222222';
const characterId = '33333333-3333-4333-8333-333333333333';

beforeEach(() => {
  vi.resetAllMocks();
});

describe('verified session log correlation', () => {
  it('binds an existing owned session and character without another query', async () => {
    const session = { id: sessionId, user_id: userId, character_id: characterId };
    db.queryRestShapedRows.mockResolvedValue([session]);
    await withContext(newContext(), async () => {
      expect(await new ChatSessionRepository().requireSession(sessionId, userId)).toBe(session);
      expect(currentContext()?.business).toEqual({
        session_id: sessionId,
        character_id: characterId,
      });
    });
    expect(db.queryRestShapedRows).toHaveBeenCalledOnce();
    const query = db.queryRestShapedRows.mock.calls[0]?.[0] as Prisma.Sql;
    expect(query.sql).toContain('deleted_at is null');
    expect(query.values).toEqual([sessionId, userId]);
  });

  it.each([null, new Error('private-db-details')])(
    'does not invent a character on missing/failed reads: %j',
    async (error) => {
      if (error) db.queryRestShapedRows.mockRejectedValue(error);
      else db.queryRestShapedRows.mockResolvedValue([]);
      await withContext(newContext(), async () => {
        await expect(
          new ChatSessionRepository().requireSession(sessionId, userId)
        ).rejects.toThrow();
        expect(currentContext()?.business).toEqual({});
      });
    }
  );
});
