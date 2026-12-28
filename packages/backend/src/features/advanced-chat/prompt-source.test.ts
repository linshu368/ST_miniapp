import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_STORY_MEMORY_CONFIG,
  emptyAdvancedCardContent,
  type AdvancedPromptSnapshot,
  type CardFormat,
} from '@miniapp/shared';
import type { ChatSessionRow } from '../../infrastructure/repositories/ChatSessionRepository.js';
import type { RequestLogger } from '../../lib/logger.js';
import type { ConversationStreamSink } from '../conversations/sse.js';

const mocks = vi.hoisted(() => ({
  format: vi.fn(),
  content: vi.fn(),
  startTurn: vi.fn(),
  context: vi.fn(),
  finalize: vi.fn(),
  execute: vi.fn(),
  buildPrompt: vi.fn(),
  requireCard: vi.fn(),
  status: vi.fn(),
  memory: vi.fn(),
  snapshots: vi.fn(),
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
vi.mock('../story-memory/turn.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../story-memory/turn.js')>()),
  readStoryMemoryForTurn: async () => ({
    content: '会话记忆',
    coveredEndTurn: 0,
    outcome: 'hit',
    readMs: 0,
  }),
}));

import { runConversationTurn } from '../conversations/generate.js';

const biz = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
function snapshot(over: Partial<AdvancedPromptSnapshot> = {}): AdvancedPromptSnapshot {
  return { ...emptyAdvancedCardContent().prompt, title: '雾港', system_prompt: '设定', ...over };
}
async function turn(format: CardFormat) {
  mocks.format.mockResolvedValue(format);
  const events: unknown[] = [];
  const outcome = await runConversationTurn({
    session: {
      id: 'session',
      user_id: 'user',
      character_id: 'character',
      character_version_id: 'version',
    } as ChatSessionRow,
    mode: { kind: 'send', content: '本轮' },
    sink: {
      opened: true,
      clientGone: false,
      open: vi.fn(),
      close: vi.fn(),
      send: (event: unknown) => events.push(event),
    } as unknown as ConversationStreamSink,
    log: { biz, sys: biz } as unknown as RequestLogger,
  });
  return { outcome, messages: mocks.execute.mock.calls[0]?.[0].messages as unknown };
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
  mocks.content.mockResolvedValue({ prompt: snapshot(), historyRounds: 2 });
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
});

describe('高级卡的一轮对话', () => {
  it('只发作者写的内容和最近几轮，不带平台规则、记忆和玩家人设', async () => {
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
    expect(mocks.context).toHaveBeenCalledWith('session', 6, 4);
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
    mocks.content.mockResolvedValue({ prompt: snapshot({ text_rules }), historyRounds: 0 });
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
});
