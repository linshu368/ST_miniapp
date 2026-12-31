import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_STORY_MEMORY_CONFIG,
  emptyAdvancedCardContent,
  emptyAdvancedModelParams,
  emptyCardModPromptLayer,
  type AdvancedChatSettings,
  type AdvancedPromptSnapshot,
  type AdvancedWorldBookEntry,
  type CardFormat,
} from '@miniapp/shared';
import type { ChatSessionRow } from '../../infrastructure/repositories/ChatSessionRepository.js';
import type { RequestLogger } from '../../lib/logger.js';
import type { ConversationStreamSink } from '../conversations/sse.js';

const mocks = vi.hoisted(() => ({
  format: vi.fn(),
  content: vi.fn(),
  startTurn: vi.fn(),
  regenerate: vi.fn(),
  lastReply: vi.fn(),
  keepReply: vi.fn(),
  context: vi.fn(),
  finalize: vi.fn(),
  execute: vi.fn(),
  buildPrompt: vi.fn(),
  requireCard: vi.fn(),
  status: vi.fn(),
  memory: vi.fn(),
  snapshots: vi.fn(),
  storyMemory: vi.fn(),
  advanceWindow: vi.fn(),
}));
vi.mock('./repository.js', () => ({
  readCardFormat: mocks.format,
  readAdvancedTurnContent: mocks.content,
}));
vi.mock('../status-bar/update.js', () => ({ maybeAutoUpdateStatus: mocks.status }));
vi.mock('../memory-bar/update.js', () => ({ maybeAutoCheckMemory: mocks.memory }));
vi.mock('../text-postprocess/repository.js', () => ({
  TextPostprocessRepository: class {
    readSnapshots = mocks.snapshots;
  },
}));
vi.mock('../../infrastructure/repositories/GenerationObservationRepository.js', () => ({
  GenerationObservationRepository: class {
    begin = vi.fn();
    markServer = vi.fn().mockResolvedValue(undefined);
  },
}));
vi.mock('../../infrastructure/repositories/ConversationHistoryRepository.js', () => ({
  ConversationHistoryRepository: class {
    startTurn = mocks.startTurn;
    startRegeneration = mocks.regenerate;
    readLastReply = mocks.lastReply;
    keepReply = mocks.keepReply;
    recoverStaleStreaming = vi.fn();
    getContextBeforeTurn = mocks.context;
    finalizeTurn = mocks.finalize;
    requireTurnById = async () => ({ status: 'streaming', llm_finish_reason: null });
  },
}));
vi.mock('../../infrastructure/repositories/CharacterCardRepository.js', () => ({
  CharacterCardRepository: class {
    requireCard = mocks.requireCard;
  },
}));
vi.mock('../../infrastructure/repositories/UserPersonaRepository.js', () => ({
  UserPersonaRepository: class {
    readPromptSettings = async () => ({ notes: '我的补充设定', personaDescription: '我的人设' });
  },
}));
vi.mock('../../infrastructure/repositories/MiniappUserSettingsRepository.js', () => ({
  MiniappUserSettingsRepository: class {
    getGenerationContext = async () => ({ config: {}, displayName: '昵称' });
  },
}));
vi.mock('../generation/index.js', () => ({
  execute: mocks.execute,
  prepareGeneration: async () => ({}),
  resolveModelForUser: async () => ({ modelId: 'm', openRouterModelId: 'm' }),
}));
vi.mock('../engine/index.js', () => ({
  buildPrompt: mocks.buildPrompt,
  fetchPlatformInstructions: async () => ({ degraded: false, instructions: {} }),
  selectDriveRules: () => ({ modeId: 'drive' }),
  selectNarrativePerson: () => ({ personId: 'you' }),
  countEnabledCustomReplyStyles: () => 0,
}));
vi.mock('../story-memory/config.js', () => ({
  fetchStoryMemoryConfig: async () => DEFAULT_STORY_MEMORY_CONFIG,
}));
vi.mock('../../infrastructure/repositories/StoryMemoryRepository.js', () => ({
  StoryMemoryRepository: class {
    advanceWindow = mocks.advanceWindow;
  },
}));
vi.mock('../story-memory/turn.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../story-memory/turn.js')>()),
  readStoryMemoryForTurn: mocks.storyMemory,
}));

import { runConversationTurn, type ConversationTurnMode } from '../conversations/generate.js';

const biz = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
function snapshot(over: Partial<AdvancedPromptSnapshot> = {}): AdvancedPromptSnapshot {
  return { ...emptyAdvancedCardContent().prompt, title: '雾港', system_prompt: '设定', ...over };
}
function content(
  over: Partial<AdvancedPromptSnapshot> = {},
  chat: Partial<AdvancedChatSettings> = {}
) {
  return {
    prompt: snapshot(over),
    settings: {
      system_prompt: '',
      pre_prompt: '',
      post_prompt: '',
      ...emptyAdvancedModelParams(),
      ...chat,
    },
    worldBook: [] as AdvancedWorldBookEntry[],
    playerParams: emptyAdvancedModelParams(),
    mods: emptyCardModPromptLayer(),
    modCount: 0,
  };
}
const memory = (text: string | null, coveredEndTurn: number | null) => ({
  content: text,
  coveredEndTurn,
  outcome: text ? 'hit' : 'none',
  readMs: 0,
});
const pastTurns = (from: number, to: number, reply = (index: number) => `答${index}`) =>
  Array.from({ length: to - from + 1 }, (_, offset) => ({
    turnIndex: from + offset,
    userInput: `问${from + offset}`,
    assistantReply: reply(from + offset),
    status: 'success',
  }));
async function turn(
  format: CardFormat,
  mode: ConversationTurnMode = { kind: 'send', content: '本轮' }
) {
  mocks.format.mockResolvedValue(format);
  const events: unknown[] = [];
  const outcome = await runConversationTurn({
    session: {
      id: 'session',
      user_id: 'user',
      character_id: 'character',
      character_version_id: 'version',
    } as ChatSessionRow,
    mode,
    sink: {
      opened: true,
      clientGone: false,
      open: vi.fn(),
      close: vi.fn(),
      send: (event: unknown) => events.push(event),
    } as unknown as ConversationStreamSink,
    log: { biz, sys: biz } as unknown as RequestLogger,
  });
  const request = mocks.execute.mock.calls[0]?.[0];
  return { outcome, events, request, messages: request?.messages as unknown };
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  biz.info.mockReset();
  mocks.startTurn.mockResolvedValue({
    turnIndex: 6,
    historyId: 'reply',
    revision: 0,
    userContent: '本轮',
    contextWindowStartTurn: 1,
    postprocessVersion: 1,
    slotModes: { choice: 'full' },
  });
  mocks.content.mockResolvedValue(content());
  mocks.context.mockResolvedValue({
    turns: [4, 5].map((turnIndex) => ({
      turnIndex,
      userInput: `问${turnIndex}`,
      assistantReply: `答${turnIndex}`,
      status: 'success',
    })),
    openingMessage: null,
  });
  mocks.execute.mockResolvedValue({ status: 'success', content: '回复', finishReason: 'stop' });
  mocks.finalize.mockResolvedValue({ status: 'success', assistant_reply: '回复' });
  mocks.requireCard.mockResolvedValue({ first_mes: '', name: '简洁' });
  mocks.buildPrompt.mockReturnValue({
    messages: [{ role: 'user', content: '简洁' }],
    sampling: {},
  });
  mocks.snapshots.mockResolvedValue({ found: [], missing: [] });
  mocks.storyMemory.mockResolvedValue(memory(null, null));
  mocks.advanceWindow.mockResolvedValue(true);
});

describe('高级卡的一轮对话', () => {
  it('只发作者写的内容和历史，不带平台规则和玩家人设', async () => {
    const { outcome, messages } = await turn('advanced');
    expect(outcome).toEqual({ kind: 'streamed', status: 'complete' });
    expect(messages).toEqual([
      { role: 'system', content: '设定' },
      { role: 'user', content: '问4' },
      { role: 'assistant', content: '答4' },
      { role: 'user', content: '问5' },
      { role: 'assistant', content: '答5' },
      { role: 'user', content: '本轮' },
    ]);
    expect(mocks.buildPrompt).not.toHaveBeenCalled();
    expect(mocks.requireCard).not.toHaveBeenCalled();
    expect(mocks.context).toHaveBeenCalledWith('session', 6, 1);
  });

  it('更早的剧情用会话记忆，排在提示词之后、世界书之前；移出去的轮次只给世界书扫描', async () => {
    const [entry] = [
      {
        name: '',
        content: '灯塔设定',
        enabled: true,
        constant: false,
        keys: ['问3'],
        secondaryKeys: [],
        logic: 2,
        useRegex: false,
        triggerExpression: '',
        triggerAreas: [3],
        scanDepth: 8,
        probability: 100,
        insertionOrder: 0,
        insertionPositions: [1],
      },
    ];
    mocks.content.mockResolvedValue(content({ world_book: [entry!] }, { system_prompt: '本系统' }));
    mocks.storyMemory.mockResolvedValue(memory('前三轮的事', 3));
    mocks.startTurn.mockResolvedValue({ ...(await mocks.startTurn()), contextWindowStartTurn: 4 });
    mocks.context.mockResolvedValue({ turns: pastTurns(2, 5), openingMessage: null });
    const { messages } = await turn('advanced');
    const [system, ...rest] = messages as Array<{ content: string }>;
    expect(system!.content).toMatch(/^设定\n本系统\n前情提要：[\s\S]*前三轮的事\n灯塔设定$/);
    expect(rest.map(({ content: text }) => text)).toEqual(['问4', '答4', '问5', '答5', '本轮']);
    expect(mocks.context).toHaveBeenCalledWith('session', 6, expect.any(Number));
    expect(mocks.context.mock.calls[0]![2]).toBeLessThan(4);
  });

  it('这段对话自己的世界书也生效，扫描要的旧消息也按它备', async () => {
    const own = {
      name: '',
      content: '码头设定',
      enabled: true,
      constant: false,
      keys: ['问3'],
      secondaryKeys: [],
      logic: 2,
      useRegex: false,
      triggerExpression: '',
      triggerAreas: [3],
      scanDepth: 4,
      probability: 100,
      insertionOrder: 10,
      insertionPositions: [1],
    };
    mocks.content.mockResolvedValue({ ...content(), worldBook: [own] });
    mocks.startTurn.mockResolvedValue({ ...(await mocks.startTurn()), contextWindowStartTurn: 5 });
    mocks.context.mockResolvedValue({ turns: pastTurns(2, 5), openingMessage: null });
    const { messages } = await turn('advanced');
    expect((messages as Array<{ content: string }>)[0]!.content).toBe('设定\n码头设定');
    expect(mocks.context).toHaveBeenCalledWith('session', 6, 2);
  });

  it('字数按整条回复算，HTML 也算：超了先请求整理、窗口不动，整理好才移出；玩家还能改的 10 轮一直在', async () => {
    const long = () => `<div>${'字'.repeat(4_500)}</div>`;
    mocks.startTurn.mockResolvedValue({ ...(await mocks.startTurn()), turnIndex: 15 });
    mocks.context.mockResolvedValue({ turns: pastTurns(1, 14, long), openingMessage: null });
    const waiting = (await turn('advanced')).messages as unknown[];
    expect(waiting).toHaveLength(1 + 14 * 2 + 1);
    expect(mocks.advanceWindow).toHaveBeenLastCalledWith('session', 1, 1, 3);
    mocks.execute.mockClear();
    mocks.storyMemory.mockResolvedValue(memory('前三轮的事', 3));
    const moved = (await turn('advanced')).messages as Array<{ content: string }>;
    expect(moved).toHaveLength(1 + 11 * 2 + 1);
    expect([moved[0]!.content, moved[1]!.content]).toEqual([
      expect.stringContaining('前三轮的事'),
      '问4',
    ]);
    expect(mocks.advanceWindow).toHaveBeenLastCalledWith('session', 1, 4, 3);
  });

  it('回复完不更新状态栏和记忆栏，简洁卡照常更新', async () => {
    await turn('advanced');
    expect(mocks.status).not.toHaveBeenCalled();
    expect(mocks.memory).not.toHaveBeenCalled();
    expect(mocks.snapshots).not.toHaveBeenCalled();
    mocks.execute.mockClear();
    const simple = await turn('simple');
    expect(simple.messages).toEqual([{ role: 'user', content: '简洁' }]);
    expect(mocks.status).toHaveBeenCalledOnce();
    expect(mocks.memory).toHaveBeenCalledOnce();
  });

  it('会卡死的正则只跳过那一条，这一轮照常回复并留下记录', async () => {
    const bad = {
      id: 'r',
      name: '',
      enabled: true,
      kind: 'replace',
      target: ['user' as const],
      layer: 'prompt',
      pattern: '(.*?,){25}P',
      replacement: 'x',
      dialect: 'js',
      flags: 'g',
      first_only: false,
    };
    const text_rules = [bad, { ...bad, pattern: '本轮', replacement: '改过' }];
    mocks.startTurn.mockResolvedValue({
      ...(await mocks.startTurn()),
      userContent: `本轮${'1,'.repeat(300)}`,
    });
    mocks.content.mockResolvedValue(content({ text_rules }));
    const { outcome, messages } = await turn('advanced');
    expect(outcome).toEqual({ kind: 'streamed', status: 'complete' });
    expect((messages as Array<{ content: string }>).at(-1)!.content).toMatch(/^改过1,/);
    const logged = biz.info.mock.calls.find(
      ([fields]) => fields.event === 'advanced_chat.prompt.assembled'
    );
    expect(logged?.[0]).toMatchObject({ regexTimeout: 1, regexInvalid: 0 });
  });

  it('版本内容缺失时本轮失败，不请求模型', async () => {
    mocks.content.mockRejectedValue(new Error('高级卡缺少会话绑定的版本内容'));
    await expect(turn('advanced')).rejects.toThrow('高级卡缺少会话绑定的版本内容');
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.finalize).toHaveBeenCalledWith(
      expect.objectContaining({ historyId: 'reply', status: 'upstream_error' })
    );
  });

  it('本对话的提示词接在卡的后面，模型参数按本对话、玩家全局、作者的顺序取', async () => {
    const params = emptyAdvancedModelParams();
    mocks.content.mockResolvedValue({
      ...content(
        {
          output_format: '格式',
          pre_prompt: '前',
          post_prompt: '后',
          model_params: { ...params, temperature: 0.1, top_p: 0.1, presence_penalty: 0 },
        },
        { system_prompt: '本系统', pre_prompt: '本前', post_prompt: '本后', temperature: 0 }
      ),
      playerParams: { ...params, temperature: 1, top_p: 0.5 },
    });
    const { messages, request } = await turn('advanced');
    expect((messages as unknown[])[0]).toEqual({ role: 'system', content: '设定\n格式\n本系统' });
    expect((messages as unknown[]).at(-1)).toEqual({
      role: 'user',
      content: '前\n本前\n本轮\n后\n本后',
    });
    expect(request.sampling).toEqual({ temperature: 0, top_p: 0.5, presence_penalty: 0 });
  });

  it('MOD 夹在卡和本对话之间：提示词、世界书、文本规则、模型参数都是', async () => {
    const params = emptyAdvancedModelParams();
    const book: AdvancedWorldBookEntry = {
      name: '',
      content: 'MOD 世界书',
      enabled: true,
      constant: false,
      keys: ['问3'],
      secondaryKeys: [],
      logic: 0,
      useRegex: false,
      triggerExpression: '',
      triggerAreas: [3],
      scanDepth: 4,
      probability: 100,
      insertionOrder: 10,
      insertionPositions: [1],
    };
    mocks.content.mockResolvedValue({
      ...content(
        { post_prompt: '后', model_params: { ...params, temperature: 0.1, presence_penalty: 0 } },
        { system_prompt: '本系统', post_prompt: '本后' }
      ),
      playerParams: { ...params, top_p: 0.5 },
      mods: {
        ...emptyCardModPromptLayer(),
        system_prompt: ['MOD 系统'],
        post_prompt: ['MOD 后'],
        world_book: [book],
        text_rules: [
          {
            id: 'mod',
            name: '',
            enabled: true,
            kind: 'replace',
            target: ['ai'],
            layer: 'prompt',
            pattern: '答',
            replacement: '回',
            dialect: '',
            flags: '',
            first_only: false,
          },
        ],
        model_params: { ...params, temperature: 0.7, top_p: 0.9 },
      },
      modCount: 1,
    });
    mocks.startTurn.mockResolvedValue({ ...(await mocks.startTurn()), contextWindowStartTurn: 5 });
    mocks.context.mockResolvedValue({ turns: pastTurns(2, 5), openingMessage: null });
    const { messages, request } = await turn('advanced');
    const sent = messages as Array<{ content: string }>;
    expect(sent[0]!.content).toBe('设定\nMOD 系统\n本系统\nMOD 世界书');
    expect(sent[2]!.content).toBe('回5');
    expect(sent.at(-1)!.content).toBe('本轮\n后\nMOD 后\n本后');
    // 往回扫的旧消息要按 MOD 世界书的深度备
    expect(mocks.context).toHaveBeenCalledWith('session', 6, 2);
    expect(request.sampling).toEqual({ temperature: 0.7, top_p: 0.5, presence_penalty: 0 });
  });

  it('继续剧情：不带玩家的话，也不发空消息', async () => {
    mocks.startTurn.mockResolvedValue({ ...(await mocks.startTurn()), userContent: '' });
    const { outcome, messages } = await turn('advanced', { kind: 'send', content: '' });
    expect(outcome).toEqual({ kind: 'streamed', status: 'complete' });
    expect(messages).toHaveLength(6);
    expect((messages as Array<{ content: string }>).every(({ content: text }) => text)).toBe(true);
  });

  describe('续写', () => {
    const mode: ConversationTurnMode = { kind: 'regenerate', continueReply: true };
    beforeEach(async () => {
      mocks.lastReply.mockResolvedValue({ turnIndex: 6, reply: '原来的。' });
      mocks.regenerate.mockResolvedValue({ ...(await mocks.startTurn()), revision: 1 });
    });

    it('把已写的回复给模型，存成原文加新内容，并先留住原文', async () => {
      const { messages } = await turn('advanced', mode);
      expect((messages as unknown[]).slice(-3)).toEqual([
        { role: 'user', content: '本轮' },
        { role: 'assistant', content: '原来的。' },
        { role: 'user', content: expect.stringContaining('接着写') },
      ]);
      expect(mocks.regenerate).toHaveBeenCalledWith(expect.objectContaining({ turnIndex: 6 }));
      expect(mocks.keepReply).toHaveBeenCalledWith('reply', '原来的。');
      expect(mocks.finalize).toHaveBeenCalledWith(
        expect.objectContaining({ content: '原来的。回复', status: 'success' })
      );
    });

    it('没写成也不丢原文', async () => {
      mocks.execute.mockRejectedValue(new Error('断了'));
      await expect(turn('advanced', mode)).rejects.toThrow('断了');
      expect(mocks.finalize).toHaveBeenCalledWith(
        expect.objectContaining({ content: '原来的。', status: 'upstream_error' })
      );
    });

    it('最后一条回复是空的不能续写，不开新版本', async () => {
      mocks.lastReply.mockResolvedValue({ turnIndex: 6, reply: '' });
      await expect(turn('advanced', mode)).rejects.toMatchObject({
        code: 'regenerate_not_allowed',
      });
      expect(mocks.regenerate).not.toHaveBeenCalled();
    });
  });

  it('简洁卡不能继续剧情和续写', async () => {
    for (const mode of [
      { kind: 'send', content: '' },
      { kind: 'regenerate', continueReply: true },
    ] as const)
      await expect(turn('simple', mode)).rejects.toMatchObject({ code: 'regenerate_not_allowed' });
    expect(mocks.startTurn).not.toHaveBeenCalled();
    expect(mocks.regenerate).not.toHaveBeenCalled();
  });
});
