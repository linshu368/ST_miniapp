import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import type { DomainDb } from '../../lib/supabase.js';
import { ConversationRepositoryError } from './conversation-errors.js';
import {
  ConversationHistoryRepository,
  assembleConversationContext,
  toChatMessages,
  toOpeningMessage,
  type ConversationHistoryRow,
} from './ConversationHistoryRepository.js';

// 直连调用（开轮 RPC、上下文读取）不经 db.rpc；从 SQL 里还原函数名与具名参数，断言方式与 REST 时一致。
const direct = vi.hoisted(() => ({
  handler: (_name: string, _args: Record<string, unknown>): unknown => {
    throw new Error('no direct handler installed');
  },
  calls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  queries: [] as Prisma.Sql[],
}));
vi.mock('../../lib/db.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/db.js')>()),
  callDbFunction: async (call: Prisma.Sql) => {
    const name = /\.(\w+)\(/.exec(call.sql)?.[1] ?? '';
    const keys = [...call.sql.matchAll(/(p_\w+) =>/g)].map((match) => match[1] ?? '');
    const args = Object.fromEntries(keys.map((key, index) => [key, call.values[index]]));
    direct.calls.push({ name, args });
    return direct.handler(name, args);
  },
  queryRestShapedRows: async (query: Prisma.Sql) => {
    direct.queries.push(query);
    if (query.sql.includes('list_chat_message_page(')) {
      const name = /\.(\w+)\(/.exec(query.sql)?.[1] ?? '';
      const keys = [...query.sql.matchAll(/(p_\w+) =>/g)].map((match) => match[1] ?? '');
      const args = Object.fromEntries(keys.map((key, index) => [key, query.values[index]]));
      direct.calls.push({ name, args });
      const outcome = direct.handler(name, args) as RpcResult;
      if (outcome.error) throw Object.assign(new Error(outcome.error.message), outcome.error);
      return Array.isArray(outcome.data) ? outcome.data : [];
    }
    return [];
  },
}));

interface RpcResult {
  data: unknown;
  error: { code?: string; message: string } | null;
}

function repository(handler: (name: string, args: Record<string, unknown>) => RpcResult) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  direct.calls = calls;
  direct.handler = handler;
  let tableReads = 0;
  const db = {
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      const request = Promise.resolve(handler(name, args));
      return Object.assign(request, { abortSignal: () => request });
    },
    from() {
      tableReads += 1;
      throw new Error('start must not write chat_history from the application');
    },
  };
  return {
    calls,
    db,
    tableReads: () => tableReads,
    history: new ConversationHistoryRepository(db as unknown as DomainDb),
  };
}

describe('reply like persistence boundary', () => {
  const input = { userId: 'owner', sessionId: 'session', messageId: 'reply', liked: true };

  it('passes ownership and explicit state through one RPC without reading or writing history', async () => {
    const data = { session_id: 'session', message_id: 'reply', liked: true };
    const { history, calls, tableReads } = repository(() => ({ data, error: null }));
    expect(await history.setMessageLike(input)).toEqual(data);
    expect(calls).toEqual([
      {
        name: 'set_chat_message_like',
        args: {
          p_user_id: 'owner',
          p_session_id: 'session',
          p_message_id: 'reply',
          p_liked: true,
        },
      },
    ]);
    expect(tableReads()).toBe(0);
  });

  it('maps a stale or incomplete target to a domain conflict', async () => {
    const { history } = repository(() => ({
      data: null,
      error: { code: 'P0423', message: 'reply no longer current' },
    }));
    await expect(history.setMessageLike(input)).rejects.toMatchObject({
      code: 'reply_like_not_allowed',
    });
  });

  it.each([
    null,
    { session_id: 'other', message_id: 'reply', liked: true },
    { session_id: 'session', message_id: 'new-revision', liked: true },
    { session_id: 'session', message_id: 'reply', liked: false },
  ])('rejects mismatched RPC results instead of updating the wrong reply', async (data) => {
    const { history } = repository(() => ({ data, error: null }));
    await expect(history.setMessageLike(input)).rejects.toThrow('更新回复点赞结果字段不完整');
  });
});

const started = {
  turn_index: 2,
  history_id: '00000000-0000-4000-8000-0000000000b1',
  revision: 1,
  context_window_start_turn: 1,
  postprocess_version: 4,
  choice_rules_mode: 'full',
  user_content: 'stored-user',
};

describe('postprocess turn binding', () => {
  it('calls the current-version send and regeneration RPCs without window args', async () => {
    const send = repository(() => ({ data: started, error: null }));
    const turn = await send.history.startTurn({
      sessionId: 'session',
      userContent: 'raw-user',
      model: 'model-a',
    });
    expect(send.calls.map((call) => call.name)).toEqual([
      'start_chat_history_turn_with_current_postprocess',
    ]);
    expect(send.calls[0]?.args).toMatchObject({
      p_user_content: 'raw-user',
    });
    expect(send.calls[0]?.args).not.toHaveProperty('p_max_context_turns');
    expect(send.calls[0]?.args).not.toHaveProperty('p_retain_context_turns');
    expect(turn).toMatchObject({
      userContent: 'raw-user',
      postprocessVersion: 4,
      slotModes: { choice: 'full' },
    });
    expect(send.tableReads()).toBe(0);

    const regenerate = repository(() => ({ data: started, error: null }));
    const next = await regenerate.history.startRegeneration({
      sessionId: 'session',
      model: 'model-a',
    });
    expect(regenerate.calls[0]).toMatchObject({
      name: 'start_chat_history_regeneration_with_current_postprocess',
      args: { p_model: 'model-a' },
    });
    expect(next.userContent).toBe('stored-user');
    expect(next.postprocessVersion).toBe(4);
    expect(next.slotModes).toEqual({ choice: 'full' });
  });

  it('keeps session_busy on the wrapper and does not start a second write', async () => {
    const busy = repository(() => ({
      data: null,
      error: { code: '55006', message: 'chat session already has a streaming reply' },
    }));
    await expect(
      busy.history.startTurn({
        sessionId: 'session',
        userContent: 'raw-user',
        model: 'model-a',
      })
    ).rejects.toBeInstanceOf(ConversationRepositoryError);
    expect(busy.calls).toHaveLength(1);
  });

  it('fails closed without a legacy fallback when the new RPC is unavailable', async () => {
    const missing = repository(() => ({
      data: null,
      error: {
        code: 'PGRST202',
        message:
          'Could not find start_chat_history_turn_with_current_postprocess in the schema cache',
      },
    }));
    await expect(
      missing.history.startTurn({
        sessionId: 'session',
        userContent: 'raw-user',
        model: 'model-a',
      })
    ).rejects.toThrow(/创建对话轮次失败/);
    expect(missing.calls.map((call) => call.name)).toEqual([
      'start_chat_history_turn_with_current_postprocess',
    ]);
  });

  it('does not retry a mutation when the current version is unavailable', async () => {
    const unavailable = repository(() => ({
      data: null,
      error: { code: 'P0001', message: 'current text postprocess version is unavailable' },
    }));
    await expect(
      unavailable.history.startTurn({
        sessionId: 'session',
        userContent: 'raw-user',
        model: 'model-a',
      })
    ).rejects.toThrow(/current text postprocess version is unavailable/);
    expect(unavailable.calls).toHaveLength(1);
  });

  it('rejects a successful RPC payload that omits the bound version', async () => {
    const malformed = repository(() => ({
      data: { ...started, postprocess_version: null },
      error: null,
    }));
    await expect(
      malformed.history.startTurn({
        sessionId: 'session',
        userContent: 'raw-user',
        model: 'model-a',
      })
    ).rejects.toThrow(/结果字段不完整/);
    expect(malformed.calls).toHaveLength(1);
  });

  it('fails closed when a turn RPC omits or corrupts a persisted slot mode', async () => {
    const malformed = repository(() => ({
      data: { ...started, choice_rules_mode: null },
      error: null,
    }));
    await expect(
      malformed.history.startRegeneration({ sessionId: 'session', model: 'model-a' })
    ).rejects.toThrow(/结果字段不完整/);
    expect(malformed.calls).toHaveLength(1);
  });
});

describe('postprocess history mapping', () => {
  const row: ConversationHistoryRow = {
    id: 'history',
    user_id: 'user',
    model: 'model-a',
    user_input: 'raw-user',
    assistant_reply: 'raw reply {{user}} <p>not a rule</p>',
    character_id: null,
    status: 'success',
    deduction_rate: null,
    created_at: '2026-09-28T00:00:00.000Z',
    llm_finish_reason: 'stop',
    llm_charge_id: null,
    session_id: 'session',
    turn_index: 2,
    revision: 1,
    postprocess_version: 4,
  };

  it('returns three complete turns and preserves the older-page boundary', async () => {
    const { history, calls } = repository(() => ({
      data: [5, 4, 3, 2].map((turn_index) => ({
        ...row,
        id: `turn-${turn_index}`,
        turn_index,
      })),
      error: null,
    }));
    const page = await history.listMessages(row.session_id, '', { userId: 'owner', limit: 6 });
    expect(calls).toEqual([
      {
        name: 'list_chat_message_page',
        args: {
          p_user_id: 'owner',
          p_session_id: row.session_id,
          p_before_turn_index: null,
          p_turn_limit: 3,
        },
      },
    ]);
    expect(page.hasMore).toBe(true);
    expect(page.messages.map(({ turn_index, role }) => [turn_index, role])).toEqual([
      [3, 'user'],
      [3, 'assistant'],
      [4, 'user'],
      [4, 'assistant'],
      [5, 'user'],
      [5, 'assistant'],
    ]);
  });

  it('一次删掉一串以后，删掉的不占名额，前面还在的照样取得到；编号不断开', async () => {
    const all = Array.from({ length: 12 }, (_, index) => ({
      ...row,
      id: `turn-${index + 1}`,
      turn_index: index + 1,
      ...(index >= 2 && index < 11 ? { user_deleted: true, assistant_deleted: true } : {}),
    }));
    const { calls, history } = repository((_name, args) => ({
      data: all
        .filter(({ turn_index }) => turn_index < Number(args.p_before_turn_index ?? 99))
        .reverse()
        .slice(0, Number(args.p_turn_limit) + 1),
      error: null,
    }));
    const read = (limit: number) =>
      history.listMessages(row.session_id, '', { userId: 'owner', limit });
    const page = await read(4);
    expect(page.hasMore).toBe(true);
    expect(page.messages.filter(({ deleted }) => !deleted).map((item) => item.turn_index)).toEqual([
      2, 2, 12, 12,
    ]);
    expect([...new Set(page.messages.map((item) => item.turn_index))]).toHaveLength(11);
    expect(calls.map(({ args }) => args.p_before_turn_index)).toEqual([null, 10]);

    // 没删的不够一页时一直取到头
    const whole = await read(10);
    expect(whole.hasMore).toBe(false);
    expect(whole.messages[0]).toMatchObject({ turn_index: 1 });
  });

  it('deletion tombstones retain round identity but never return removed text', () => {
    const [user, assistant] = toChatMessages({
      ...row,
      user_input: '',
      assistant_reply: null,
      user_deleted: true,
      assistant_deleted: true,
      user_edit_version: 1,
      assistant_edit_version: 2,
      first_token_preview: { kind: 'delta', text: 'old preview' },
    });
    expect(user).toMatchObject({
      content: '',
      deleted: true,
      edit_version: 1,
      turn_index: row.turn_index,
    });
    expect(assistant).toMatchObject({
      content: '',
      deleted: true,
      edit_version: 2,
      turn_index: row.turn_index,
    });
    expect(
      assembleConversationContext({
        windowStartTurn: 1,
        windowRows: [{ ...row, user_input: '', assistant_reply: null }],
      }).messages
    ).toEqual([]);
  });

  it('uses exact projected identity and treats projected null as authoritative', () => {
    const legacy = { ...row, history: [{ request_id: 'legacy' }] };
    expect(
      toChatMessages({ ...legacy, display_request_id: '  RAW-Request  ' })[1]?.request_id
    ).toBe('  RAW-Request  ');
    expect(toChatMessages({ ...legacy, display_request_id: null })[1]).not.toHaveProperty(
      'request_id'
    );
    expect(
      toChatMessages({ ...legacy, display_request_id: 'branch-source', is_inherited: true })[1]
    ).not.toHaveProperty('request_id');
  });

  it('keeps the raw reply as content and puts the stored version only on the assistant message', () => {
    const [user, assistant] = toChatMessages(row);
    expect(user?.content).toBe('raw-user');
    expect(user?.postprocess_version).toBeNull();
    expect(assistant?.content).toBe(row.assistant_reply);
    expect(assistant?.postprocess_version).toBe(4);
    expect(toOpeningMessage('session', '开场白').postprocess_version).toBeNull();
    expect(toOpeningMessage('session', '开场白').turn_index).toBe(0);
  });

  it('does not copy the version or any display rule into the prompt context', () => {
    const context = assembleConversationContext({ windowStartTurn: 1, windowRows: [row] });
    expect(context.messages).toEqual([
      { role: 'user', content: 'raw-user' },
      { role: 'assistant', content: row.assistant_reply },
    ]);
    expect(JSON.stringify(context)).not.toContain('postprocess_version');
  });

  it('marks inherited text while dropping the original generation correlation', () => {
    const inherited = {
      ...row,
      is_inherited: true,
      history: [{ role: 'assistant', content: 'opening', request_id: 'old-request' }],
    };
    const messages = toChatMessages(inherited);
    expect(messages.every((message) => message.inherited === true)).toBe(true);
    expect(messages[1]).not.toHaveProperty('request_id');
    expect(messages[1]).toMatchObject({
      id: row.id,
      session_id: row.session_id,
      content: row.assistant_reply,
      postprocess_version: 4,
    });
  });

  it.each([true, false])(
    'projects liked=%s only onto the assistant without modifying prompt context',
    (liked) => {
      const feedbackRow = { ...row, liked };
      const [user, assistant] = toChatMessages(feedbackRow);
      expect(user).not.toHaveProperty('liked');
      expect(assistant?.liked).toBe(liked);
      expect(
        assembleConversationContext({ windowStartTurn: 1, windowRows: [feedbackRow] })
      ).toEqual(assembleConversationContext({ windowStartTurn: 1, windowRows: [row] }));
    }
  );
});

describe('branch-aware history reads', () => {
  function reader() {
    const calls: Array<{ method: string; args: unknown[] }> = [];
    const query = {
      select: (...args: unknown[]) => record('select', args),
      eq: (...args: unknown[]) => record('eq', args),
      not: (...args: unknown[]) => record('not', args),
      gte: (...args: unknown[]) => record('gte', args),
      lt: (...args: unknown[]) => record('lt', args),
      or: (...args: unknown[]) => record('or', args),
      order: (...args: unknown[]) => record('order', args),
      limit: (...args: unknown[]) => record('limit', args),
      abortSignal: (...args: unknown[]) => record('abortSignal', args),
      maybeSingle: () => Promise.resolve({ data: null, error: null }),
      then: (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve),
    };
    function record(method: string, args: unknown[]) {
      calls.push({ method, args });
      return query;
    }
    const db = {
      from: (table: string) => record('from', [table]),
      rpc: (...args: unknown[]) => record('rpc', args),
    };
    return {
      calls,
      history: new ConversationHistoryRepository(db as unknown as DomainDb),
    };
  }

  it('reads inherited and local rows through the direct PG overlay for paged display only', async () => {
    const { calls, history } = reader();
    direct.calls = [];
    direct.queries = [];
    direct.handler = () => ({ data: [], error: null });
    await history.listMessages('branch', '', { userId: 'owner', beforeTurnIndex: 26 });
    expect(calls).toEqual([]);
    const [query] = direct.queries;
    expect(query?.sql).toContain('from experience.list_chat_message_page(');
    expect(direct.calls).toEqual([
      {
        name: 'list_chat_message_page',
        args: {
          p_user_id: 'owner',
          p_session_id: 'branch',
          p_before_turn_index: 26,
          p_turn_limit: 25,
        },
      },
    ]);
  });

  it('continues to apply the stored A/B window to the branch overlay', async () => {
    const { calls, history } = reader();
    direct.queries = [];
    await history.getContextBeforeTurn('branch', 77, 27);
    expect(calls).toEqual([]);
    const [query] = direct.queries;
    expect(query?.sql).toContain('from experience.session_chat_display');
    expect(query?.sql).not.toContain('liked');
    expect(query?.sql).toMatch(
      /turn_index = 1\s+or \(turn_index >= \?::int and turn_index < \?::int\)/
    );
    expect(query?.values).toEqual(['branch', 27, 77]);
  });

  it('does not make inherited ids writable through the existing media lookup', async () => {
    const { calls, history } = reader();
    await history.findCurrentTurnById('branch', 'history');
    expect(calls).toContainEqual({ method: 'from', args: ['session_chat_display'] });
    expect(calls).toContainEqual({ method: 'eq', args: ['is_inherited', false] });
    expect(calls).toContainEqual({ method: 'eq', args: ['session_id', 'branch'] });
  });
});

describe('body-only message editing', () => {
  it('attaches server-held panels and retains the expected-version guard', async () => {
    const tail = '\n\n[status]原有状态[/status][memory]原有记忆[/memory]';
    const calls: Array<{ name: string; args: unknown[] }> = [];
    const query = {
      select: (...args: unknown[]) => record('select', args),
      eq: (...args: unknown[]) => record('eq', args),
      abortSignal: (...args: unknown[]) => record('abortSignal', args),
      maybeSingle: async () => ({ data: { assistant_reply: '原正文' + tail }, error: null }),
    };
    function record(name: string, args: unknown[]) {
      calls.push({ name, args });
      return query;
    }
    const { db: rpcDb, calls: rpcCalls } = repository((_name, args) => ({
      data: {
        session_id: 'session',
        message_id: 'reply',
        role: 'assistant',
        content: args.p_content,
        deleted: false,
        edit_version: 2,
      },
      error: null,
    }));
    const db = {
      from: (table: string) => record('from', [table]),
      rpc: rpcDb.rpc,
    };
    const history = new ConversationHistoryRepository(db as unknown as DomainDb);
    const result = await history.changeMessage({
      userId: 'owner',
      sessionId: 'session',
      messageId: 'reply',
      body: { action: 'edit', role: 'assistant', expected_version: 1, content: '新正文' },
    });
    expect(result.content).toBe('新正文' + tail);
    expect(calls).toContainEqual({ name: 'eq', args: ['user_id', 'owner'] });
    expect(calls).toContainEqual({ name: 'eq', args: ['session_id', 'session'] });
    // 先确认不是续章开头隐藏的轮次，再改写
    expect(rpcCalls[0]).toMatchObject({
      name: 'is_hidden_continuation_message',
      args: { p_message_id: 'reply' },
    });
    expect(rpcCalls[1]?.args).toMatchObject({ p_content: '新正文' + tail, p_expected_version: 1 });

    const edit = (content: string, wholeReply: boolean) =>
      history.changeMessage({
        userId: 'owner',
        sessionId: 'session',
        messageId: 'reply',
        body: { action: 'edit', role: 'assistant', expected_version: 1, content },
        editsWholeReply: async () => wholeReply,
      });
    const panel = '新正文\n\n<details><summary>近况</summary>新面板</details>';
    // 简洁模式：正文里带面板会和接回的尾部重复，拒绝
    await expect(edit(panel, false)).rejects.toMatchObject({ code: 'message_change_not_allowed' });
    // 高级卡的面板是作者自己写的，整条原文照存，不把旧面板接回去
    expect((await edit('新正文', true)).content).toBe('新正文');
    expect((await edit(panel, true)).content).toBe(panel);
    expect(rpcCalls.at(-1)).toMatchObject({
      name: 'change_chat_message',
      args: { p_action: 'edit' },
    });
    await history.changeMessage({
      userId: 'owner',
      sessionId: 'session',
      messageId: 'reply',
      body: {
        action: 'edit',
        role: 'assistant',
        expected_version: 1,
        content: panel,
        delete_following: true,
      },
      editsWholeReply: async () => true,
    });
    expect(rpcCalls.at(-1)).toEqual({
      name: 'edit_chat_message_and_trim',
      args: {
        p_user_id: 'owner',
        p_session_id: 'session',
        p_message_id: 'reply',
        p_role: 'assistant',
        p_expected_version: 1,
        p_content: panel,
      },
    });
  });
});
