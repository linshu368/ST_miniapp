import { describe, expect, it, vi } from 'vitest';
import type { DomainDb } from '../../lib/supabase.js';
import { ConversationHistoryReads } from './conversation-history-reads.js';

const db = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock('../../lib/db.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/db.js')>()),
  queryRestShapedRows: async () => db.rows,
}));

describe('同一轮写过的各版回复', () => {
  it('从早到晚排，没写出字的不算，内容相同的只留一条，旧版改过的两份都在', async () => {
    db.rows = [
      { revision: 3, reply: '第三版', edited: null },
      { revision: 1, reply: '第一版', edited: '第一版，玩家改过' },
      { revision: 2, reply: ' ', edited: null },
      { revision: 0, reply: null, edited: null },
      { revision: 4, reply: '第一版', edited: null },
    ];
    const reads = new ConversationHistoryReads({} as DomainDb);
    await expect(
      reads.listReplyVersions({ userId: 'u', sessionId: 's', messageId: 'm' })
    ).resolves.toEqual(['第一版', '第一版，玩家改过', '第三版']);
  });
});
