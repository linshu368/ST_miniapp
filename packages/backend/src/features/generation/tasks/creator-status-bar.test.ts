import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CREATOR_STATUS_BAR_PROMPT_KEY,
  DEFAULT_CREATOR_STATUS_BAR_PROMPT,
  emptyCharacterDraft,
} from '@miniapp/shared';

vi.mock('../upstream.js', () => ({
  resolveProviderUpstream: () => ({ url: 'http://upstream.test', apiKey: 'test-key', headers: {} }),
  forwardToUpstream: vi.fn(),
}));

vi.mock('../../../platform/runtime-config.js', () => ({
  fetchRuntimeConfigEntryStrict: vi.fn().mockResolvedValue(null),
}));

import { forwardToUpstream } from '../upstream.js';
import { fetchRuntimeConfigEntryStrict } from '../../../platform/runtime-config.js';
import { config } from '../../../platform/config.js';
import { safeLogRecord } from '../../../platform/observability/safe-log.js';
import { describeCreatorStatusBarItem, generateCreatorStatusBar } from './creator-status-bar.js';
import {
  STATUS_BAR_AI_FALLBACK_MODEL,
  STATUS_BAR_AI_MODEL,
  maxAttempts,
  routeForAttempt,
} from './creator-status-bar-call.js';
import { statusBarAttemptLogFields, type StatusBarAiTrace } from './creator-status-bar-outcome.js';
import {
  buildDescribePrompt,
  buildEditPrompt,
  buildGeneratePrompt,
} from './creator-status-bar-prompts.js';

const forward = vi.mocked(forwardToUpstream);
const readPromptConfig = vi.mocked(fetchRuntimeConfigEntryStrict);

const VALID = {
  version: 1,
  note: '追踪主角这一路的体力和所在位置。',
  sections: [
    {
      id: 's-1',
      title: '局势',
      repeat: null,
      items: [
        {
          id: 'i-1',
          name: '体力',
          style: 'percent',
          desc: '主角当前的体力。赶路、战斗会让它掉，每轮最多掉10；休息、吃东西会恢复，每轮最多涨15。',
          init: '80%',
        },
        {
          id: 'i-2',
          name: '所在',
          style: 'line',
          desc: '主角此刻所在的具体地点，换了地方就如实改写，写到街道或房间一级。',
          init: '城门口',
        },
      ],
    },
  ],
};

const modelReply = (content: string, finish = 'stop') =>
  new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: finish }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
const upstreamError = (status: number) => new Response('busy', { status });

const draft = { ...emptyCharacterDraft(), name: '测试角色', description: '一个普通的旅人。' };

const originalDraftApiKey = config.deepseek.apiKey;
beforeEach(() => {
  forward.mockReset();
  readPromptConfig.mockReset();
  readPromptConfig.mockResolvedValue(null);
  // Only the OpenRouter transport is mocked here; local .env must not select a real provider.
  Object.assign(config.deepseek, { apiKey: '' });
});
afterEach(() => Object.assign(config.deepseek, { apiKey: originalDraftApiKey }));

describe('generateCreatorStatusBar 重试', () => {
  it.each([
    ['上游报错', () => upstreamError(502)],
    ['输出不完整', () => modelReply('{"version":1', 'length')],
    ['内容过滤', () => modelReply('', 'content_filter')],
  ])('建卡页首发%s，直接换兜底模型', async (_name, failure) => {
    forward
      .mockResolvedValueOnce(failure())
      .mockResolvedValueOnce(modelReply(JSON.stringify(VALID)));
    const { template } = await generateCreatorStatusBar(draft);
    expect(template.sections[0]!.items.map((item) => item.name)).toEqual(['体力', '所在']);
    expect(
      forward.mock.calls.map(([call]) => (JSON.parse(String(call.body)) as { model: string }).model)
    ).toEqual(['x-ai/grok-4.20', 'deepseek/deepseek-v4-flash']);
  });

  it('建卡页首发、兜底都失败就报错；玩家、运营指定模型仍是 3 次', async () => {
    forward.mockImplementation(async () => upstreamError(503));
    for (const [options, times] of [
      [{}, 2],
      [{ audience: 'player' }, 3],
      [{ model: 'x/model' }, 3],
    ] as const) {
      forward.mockClear();
      await expect(generateCreatorStatusBar(draft, undefined, options)).rejects.toMatchObject({
        code: 'unavailable',
      });
      expect(forward).toHaveBeenCalledTimes(times);
    }
  });

  it('不合格时带着问题清单重来', async () => {
    const bad = structuredClone(VALID);
    bad.sections[0]!.items[0]!.desc = '体力';
    forward
      .mockResolvedValueOnce(modelReply(JSON.stringify(bad)))
      .mockResolvedValueOnce(modelReply(JSON.stringify(VALID)));
    await generateCreatorStatusBar(draft);
    expect(forward).toHaveBeenCalledTimes(2);
    const retryBody = JSON.parse(String(forward.mock.calls[1]![0].body)) as {
      messages: Array<{ content: string }>;
    };
    expect(retryBody.messages.at(-1)!.content).toContain('体力');
  });

  it('作者已断开就不再重试', async () => {
    const abort = new AbortController();
    abort.abort();
    forward.mockImplementation(async () => upstreamError(502));
    await expect(generateCreatorStatusBar(draft, abort.signal)).rejects.toMatchObject({
      code: 'unavailable',
    });
    expect(forward).toHaveBeenCalledTimes(1);
  });
});

describe('兜底只剩说明没写好时补写', () => {
  const onlyUp = () => {
    const bad = structuredClone(VALID);
    bad.sections[0]!.items[0]!.desc = '主角当前的体力，休息、吃东西会恢复，每轮最多涨15。';
    return bad;
  };
  const repairReply = (desc: string) => modelReply(JSON.stringify({ descs: { 'i-1': desc } }));
  const models = () =>
    forward.mock.calls.map(([call]) => (JSON.parse(String(call.body)) as { model: string }).model);

  it('用兜底模型只补写那几项，其余原样保留，监控和日志记成 repair', async () => {
    forward
      .mockResolvedValueOnce(modelReply('', 'content_filter'))
      .mockResolvedValueOnce(modelReply(JSON.stringify(onlyUp())))
      .mockResolvedValueOnce(repairReply(VALID.sections[0]!.items[0]!.desc));
    const trace: StatusBarAiTrace = [];
    const { template } = await generateCreatorStatusBar(draft, undefined, { trace });
    expect(template.sections[0]!.items.map((item) => item.desc)).toEqual(
      VALID.sections[0]!.items.map((item) => item.desc)
    );
    expect(models()).toEqual([
      'x-ai/grok-4.20',
      'deepseek/deepseek-v4-flash',
      'deepseek/deepseek-v4-flash',
    ]);
    const repairBody = JSON.parse(String(forward.mock.calls[2]![0].body)) as {
      messages: Array<{ content: string }>;
    };
    expect(repairBody.messages.at(-1)!.content).toContain('["i-1"]');
    expect(repairBody.messages.at(-1)!.content).toContain('「体力」是数值');
    expect(statusBarAttemptLogFields(trace)).toMatchObject({
      attemptCount: 3,
      fallbackReason: 'rules',
      fallbackIssues: ['DESC_NO_DIRECTION'],
      repairModel: 'deepseek/deepseek-v4-flash',
      repairOutcome: 'success',
    });
  });

  it('补写后仍不合格就按原来的不合格报错，日志记下还差哪项', async () => {
    forward
      .mockResolvedValueOnce(modelReply('', 'content_filter'))
      .mockResolvedValueOnce(modelReply(JSON.stringify(onlyUp())))
      .mockResolvedValueOnce(repairReply('主角当前的体力，休息会涨。'));
    const trace: StatusBarAiTrace = [];
    await expect(generateCreatorStatusBar(draft, undefined, { trace })).rejects.toMatchObject({
      code: 'invalid_output',
    });
    expect(statusBarAttemptLogFields(trace)).toMatchObject({
      repairOutcome: 'invalid',
      repairIssues: ['DESC_NO_DIRECTION'],
      repairIssueItems: ['DESC_NO_DIRECTION|percent|体力|主角当前的体力，休息会涨。'],
    });
  });

  it('还有说明以外的问题、或首发还没用完时不补写', async () => {
    const mixed = onlyUp();
    mixed.sections.push({ id: 's-2', title: '空分区', repeat: null, items: [] });
    forward
      .mockResolvedValueOnce(modelReply(JSON.stringify(onlyUp())))
      .mockResolvedValueOnce(modelReply(JSON.stringify(mixed)));
    await expect(generateCreatorStatusBar(draft)).rejects.toMatchObject({
      code: 'invalid_output',
    });
    expect(models()).toEqual(['x-ai/grok-4.20', 'deepseek/deepseek-v4-flash']);
  });
});

describe('generateCreatorStatusBar 取舍说明', () => {
  it('模型给了 remark 就原样带回，没给是空串', async () => {
    forward
      .mockResolvedValueOnce(
        modelReply(JSON.stringify({ ...VALID, remark: '要的项太多，合并了两项' }))
      )
      .mockResolvedValueOnce(modelReply(JSON.stringify(VALID)));
    expect((await generateCreatorStatusBar(draft)).remark).toBe('要的项太多，合并了两项');
    expect((await generateCreatorStatusBar(draft)).remark).toBe('');
  });
});

describe('routeForAttempt 模型路由', () => {
  const saved = config.deepseek.apiKey;
  // 配置在类型上只读，测试里临时改一下密钥
  const setKey = (apiKey: string) => Object.assign(config.deepseek, { apiKey });
  afterEach(() => setKey(saved));

  it('建卡页：第一次首发、第二次兜底，和开场白 / 背景同一对模型，关思考', async () => {
    setKey('test-deepseek-key');
    const primary = { channel: 'openrouter', model: 'x-ai/grok-4.20', thinkingOff: true };
    expect(routeForAttempt(0)).toEqual(primary);
    expect(routeForAttempt(1)).toEqual({
      channel: 'openrouter',
      model: 'deepseek/deepseek-v4-flash',
      thinkingOff: true,
    });

    forward.mockResolvedValueOnce(modelReply(JSON.stringify(VALID)));
    await generateCreatorStatusBar(draft);
    expect(JSON.parse(String(forward.mock.calls[0]![0].body))).toMatchObject({
      model: 'x-ai/grok-4.20',
      stream: false,
      reasoning: { enabled: false, exclude: true },
      response_format: { type: 'json_object' },
    });
  });

  it('玩家工具箱保持原模型：配了 DeepSeek 前两次 v4 pro，没配全走兜底', async () => {
    const fallback = { channel: 'openrouter', model: STATUS_BAR_AI_FALLBACK_MODEL };
    setKey('test-deepseek-key');
    const primary = { channel: 'deepseek', model: STATUS_BAR_AI_MODEL };
    expect([0, 1].map((attempt) => routeForAttempt(attempt, 'player'))).toEqual([primary, primary]);
    expect(routeForAttempt(maxAttempts({ audience: 'player' }) - 1, 'player')).toEqual(fallback);
    setKey('');
    expect(routeForAttempt(0, 'player')).toEqual(fallback);

    forward.mockImplementation(async () => modelReply(JSON.stringify(VALID)));
    await generateCreatorStatusBar(draft, undefined, { audience: 'player' });
    forward.mockResolvedValueOnce(
      modelReply(JSON.stringify({ desc: VALID.sections[0]!.items[0]!.desc }))
    );
    await describeCreatorStatusBarItem(draft, VALID.sections[0]!.items[0] as never, undefined, {
      audience: 'player',
    });
    for (const [call] of forward.mock.calls) {
      const body = JSON.parse(String(call.body)) as Record<string, unknown>;
      expect(body.model).toBe(STATUS_BAR_AI_FALLBACK_MODEL);
      expect(body).not.toHaveProperty('reasoning');
    }
  });

  it('运营指定模型全程按指定的走', () => {
    expect(routeForAttempt(0, 'creator', 'x/model')).toEqual({
      channel: 'openrouter',
      model: 'x/model',
    });
  });
});

describe('监控记录', () => {
  it('逐次记下结局：不合格、兜底成功', async () => {
    const bad = structuredClone(VALID);
    bad.sections[0]!.items[0]!.desc = '体力';
    forward
      .mockResolvedValueOnce(modelReply(JSON.stringify(bad)))
      .mockResolvedValueOnce(modelReply(JSON.stringify(VALID)));
    const trace: StatusBarAiTrace = [];
    await generateCreatorStatusBar(draft, undefined, { trace });
    expect(trace.map(({ model, outcome, reason }) => [model, outcome, reason])).toEqual([
      ['x-ai/grok-4.20', 'invalid', 'rules'],
      ['deepseek/deepseek-v4-flash', 'success', 'none'],
    ]);
    expect(statusBarAttemptLogFields(trace)).toMatchObject({
      attemptCount: 2,
      primaryReason: 'rules',
      primaryIssues: ['DESC_TOO_SHORT'],
      fallbackModel: 'deepseek/deepseek-v4-flash',
    });
  });

  it('没过校验时 Issues 只带编号，IssueItems 带样式、名称和说明开头，都不被日志脱敏丢掉', async () => {
    const emptySection = structuredClone(VALID);
    emptySection.sections.push({ id: 's-2', title: '空的', repeat: null, items: [] });
    const malformed = structuredClone(VALID);
    for (const item of malformed.sections[0]!.items) item.style = '模型乱写的样式';
    forward
      .mockResolvedValueOnce(modelReply(JSON.stringify(malformed)))
      .mockResolvedValueOnce(modelReply(JSON.stringify(emptySection)));
    const trace: StatusBarAiTrace = [];
    await expect(generateCreatorStatusBar(draft, undefined, { trace })).rejects.toThrow();
    const logged = safeLogRecord(statusBarAttemptLogFields(trace));
    expect(logged).toMatchObject({
      primaryReason: 'schema',
      primaryIssues: [expect.stringMatching(/^sections\.items\.style:\w+$/)],
      fallbackReason: 'rules',
      fallbackIssues: ['EMPTY_SECTION'],
      fallbackIssueItems: ['EMPTY_SECTION'],
    });
    expect(JSON.stringify([logged.primaryIssues, logged.fallbackIssues])).not.toMatch(
      /体力|模型乱写/
    );
    const [first] = logged.primaryIssueItems as string[];
    expect(first).toMatch(/^sections\.items\.style:\w+\|模型乱写的样式\|体力\|主角当前的体力/);
    // 说明只留前 40 字
    expect([...first!.split('|')[3]!]).toHaveLength(40);
  });

  it('规则不过时 IssueItems 定位到那一项', async () => {
    const vague = structuredClone(VALID);
    vague.sections[0]!.items[0]!.desc = '主角当前的体力，非常重要的状态';
    forward
      .mockResolvedValueOnce(modelReply(JSON.stringify(vague)))
      .mockResolvedValueOnce(modelReply(JSON.stringify(VALID)));
    const trace: StatusBarAiTrace = [];
    await generateCreatorStatusBar(draft, undefined, { trace });
    expect(statusBarAttemptLogFields(trace)).toMatchObject({
      primaryIssues: ['DESC_NO_DIRECTION'],
      primaryIssueItems: ['DESC_NO_DIRECTION|percent|体力|主角当前的体力，非常重要的状态'],
    });
  });

  it('说明超过 200 字在句末截短，不再整张作废', async () => {
    const long = structuredClone(VALID);
    const sentence =
      '主角当前的体力，赶路、战斗会让它掉，每轮最多掉10；休息、吃东西会恢复，每轮最多涨15。';
    long.sections[0]!.items[0]!.desc = sentence.repeat(6);
    forward.mockResolvedValueOnce(modelReply(JSON.stringify(long)));
    const trace: StatusBarAiTrace = [];
    const { template } = await generateCreatorStatusBar(draft, undefined, { trace });
    const desc = template.sections[0]!.items[0]!.desc;
    expect([...desc].length).toBeLessThanOrEqual(200);
    expect(desc.endsWith('。')).toBe(true);
    expect(trace.map(({ outcome }) => outcome)).toEqual(['success']);
  });

  it('阶段多写、写错几个：去掉不合格的，超过 8 个留前 7 个和最后一个，开局值跟着改序号', async () => {
    const stageItem = (stages: string[], init: string) => ({
      id: 'i-3',
      name: '关系',
      style: 'stage',
      stages,
      desc: '你们关系走到哪一步。剧情里真的更进一步才往前走一格，不会倒退，不能跳级。',
      init,
    });
    const many = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
    const withStages = (stages: string[], init: string) => {
      const template = structuredClone(VALID) as { sections: { items: object[] }[] };
      template.sections[0]!.items.push(stageItem(stages, init));
      return template;
    };
    const cases: [string[], string, string[], string | undefined][] = [
      [many, '二（2/10）', [...many.slice(0, 7), '十'], '二（2/8）'],
      [many, '九（9/10）', [...many.slice(0, 7), '十'], undefined],
      [
        ['陌生', '熟悉（试探）', '熟悉', '熟悉', '恋人'],
        '熟悉',
        ['陌生', '熟悉', '恋人'],
        '熟悉（2/3）',
      ],
    ];
    for (const [stages, init, expectedStages, expectedInit] of cases) {
      forward.mockResolvedValueOnce(modelReply(JSON.stringify(withStages(stages, init))));
      const trace: StatusBarAiTrace = [];
      const { template } = await generateCreatorStatusBar(draft, undefined, { trace });
      const item = template.sections[0]!.items[2]!;
      expect([item.stages, item.init]).toEqual([expectedStages, expectedInit]);
      expect(trace.map(({ outcome }) => outcome)).toEqual(['success']);
    }
    // 合格的不到 2 个仍按原样报错
    forward
      .mockResolvedValueOnce(modelReply(JSON.stringify(withStages(['陌生', '熟悉（试探）'], ''))))
      .mockResolvedValueOnce(modelReply(JSON.stringify(VALID)));
    const trace: StatusBarAiTrace = [];
    await generateCreatorStatusBar(draft, undefined, { trace });
    expect(trace[0]).toMatchObject({ outcome: 'invalid', reason: 'schema' });
  });

  it('项目重名自动改名：先试分区标题加原名，放不下或每人一组的分区加编号', async () => {
    const item = (id: string, name: string) => ({ ...VALID.sections[0]!.items[1]!, id, name });
    const template = {
      ...VALID,
      sections: [
        { id: 's-1', title: '林晚', repeat: null, items: [item('a', '好感度'), item('b', '心情')] },
        { id: 's-2', title: '苏晴', repeat: null, items: [item('c', '好感度'), item('d', '心情')] },
        {
          id: 's-3',
          title: '人物名',
          repeat: { what: '在场的她', max: 2 },
          items: [item('e', '心情'), item('f', '所在位置记录')],
        },
        { id: 's-4', title: '很长的分区标题', repeat: null, items: [item('g', '所在位置记录')] },
      ],
    };
    forward.mockResolvedValueOnce(modelReply(JSON.stringify(template)));
    const trace: StatusBarAiTrace = [];
    const result = await generateCreatorStatusBar(draft, undefined, { trace });
    expect(result.template.sections.map((s) => s.items.map((i) => i.name))).toEqual([
      ['林晚好感度', '林晚心情'],
      ['苏晴好感度', '苏晴心情'],
      ['心情', '所在位置记录'],
      ['所在位置记录2'],
    ]);
    expect(trace.map(({ outcome }) => outcome)).toEqual(['success']);
  });

  it('报错、内容过滤、非 JSON 各归各类；作者离开的那次不记', async () => {
    for (const [reply, verdict] of [
      [upstreamError(502), ['error', 'http_5xx']],
      [modelReply('{"version":1', 'length'), ['interrupted', 'length']],
      [modelReply('', 'content_filter'), ['refused', 'content_filter']],
    ] as const) {
      const trace: StatusBarAiTrace = [];
      forward
        .mockResolvedValueOnce(reply)
        .mockResolvedValueOnce(modelReply('抱歉，我不能写这个。'));
      await expect(generateCreatorStatusBar(draft, undefined, { trace })).rejects.toThrow();
      expect(trace.map(({ outcome, reason }) => [outcome, reason])).toEqual([
        verdict,
        ['invalid', 'not_json'],
      ]);
    }

    const left: StatusBarAiTrace = [];
    forward.mockImplementation(async () => upstreamError(502));
    await expect(
      generateCreatorStatusBar(draft, AbortSignal.abort(), { trace: left })
    ).rejects.toThrow();
    expect(left).toEqual([]);
  });
});

describe('方向写进提示词', () => {
  it('玩家的方向单独成块，并说明玩家说了算', () => {
    const prompt = buildGeneratePrompt(draft, {
      direction: '加一个她的羞耻度',
      audience: 'player',
    });
    expect(prompt).toContain('【玩家的方向】\n加一个她的羞耻度');
    expect(prompt).toContain('绝对决定权');
    expect(prompt.indexOf('【玩家的方向】')).toBeLessThan(prompt.indexOf('【角色资料】'));
  });

  it('建卡页生成时最后提醒多人卡用每人一组的分区，玩家侧不带', () => {
    const hint = '只写一个带 repeat 的分区';
    const prompt = buildGeneratePrompt(draft);
    expect(prompt.indexOf(hint)).toBeGreaterThan(prompt.indexOf('【角色资料】'));
    expect(prompt).toContain('分区最多 4 个');
    expect(buildGeneratePrompt(draft, { audience: 'player' })).not.toContain(hint);
  });

  it('不填方向就只按角色资料生成', () => {
    const prompt = buildGeneratePrompt(draft);
    expect(prompt).not.toContain('的方向】');
    expect(prompt).toContain('根据下面的角色资料');
  });

  it('玩家的主角人设、补充设定有就带上，没有就不出现', () => {
    const withSettings = buildEditPrompt(draft, VALID as never, '加一项', {
      audience: 'player',
      persona: '我叫林远，刚入职的助理',
      notes: '她其实早就认识我',
    });
    expect(withSettings).toContain('玩家的主角人设');
    expect(withSettings).toContain('我叫林远，刚入职的助理');
    expect(withSettings).toContain('她其实早就认识我');
    const without = buildEditPrompt(draft, VALID as never, '加一项', { audience: 'player' });
    expect(without).not.toContain('玩家的主角人设');
    expect(without).not.toContain('玩家的补充设定');
  });

  it('帮写说明带上整套状态栏作参考', () => {
    const item = VALID.sections[0]!.items[0]!;
    const prompt = buildDescribePrompt(draft, item as never, { template: VALID as never });
    expect(prompt).toContain('整套状态栏（只作参考');
    expect(prompt).toContain('所在');
  });

  it('帮写说明时已写的内容当草稿保留', () => {
    const item = { ...VALID.sections[0]!.items[0]!, desc: '每次她脸红就涨' };
    expect(buildDescribePrompt(draft, item as never)).toContain('【这一项的草稿】\n每次她脸红就涨');
  });
});

describe('运营平台托管提示词读取与降级', () => {
  it('命中已发布配置时使用运营版本，且重试期间只读一次配置', async () => {
    readPromptConfig.mockResolvedValue({
      value: null,
      textValue: '  运营自定义状态栏设计师提示词（纯虚构作品）  ',
      version: 3,
    });
    forward
      .mockResolvedValueOnce(upstreamError(502))
      .mockResolvedValueOnce(modelReply(JSON.stringify(VALID)));
    await generateCreatorStatusBar(draft);
    expect(readPromptConfig).toHaveBeenCalledTimes(1);
    expect(readPromptConfig).toHaveBeenCalledWith(
      CREATOR_STATUS_BAR_PROMPT_KEY,
      expect.any(AbortSignal)
    );
    const body = JSON.parse(String(forward.mock.calls[0]![0].body)) as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.messages[0]!.content).toBe('运营自定义状态栏设计师提示词（纯虚构作品）');
  });

  it('未发布、读取报错或配置为空白时自动回退默认提示词', async () => {
    forward.mockImplementation(async () => modelReply(JSON.stringify(VALID)));
    readPromptConfig
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('db_timeout'))
      .mockResolvedValueOnce({ value: null, textValue: '   ', version: 2 });

    for (let i = 0; i < 3; i += 1) {
      await generateCreatorStatusBar(draft);
      const body = JSON.parse(String(forward.mock.calls[i]![0].body)) as {
        messages: Array<{ role: string; content: string }>;
      };
      expect(body.messages[0]!.content).toBe(DEFAULT_CREATOR_STATUS_BAR_PROMPT);
    }
  });
});
