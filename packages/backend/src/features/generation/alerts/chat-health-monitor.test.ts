import { describe, expect, it, vi } from 'vitest';
import type { AlertEvaluation, ModelCatalog } from '@miniapp/shared';
import { AlertPublisher } from '../../alerting/publisher.js';
import type { AlertPersistence } from '../../alerting/repository.js';
import type { SafeAlertCard } from '../../alerting/safe-card.js';
import { isNewer, transitionFor, type IncidentRow } from '../../alerting/semantics.js';
import type { ListedFreeModel } from '../../free-zone/zone-view.js';
import {
  ChatHealthMonitor,
  isProductionDeployment,
  loadTurnCounts,
  type ChatHealthDeps,
} from './chat-health-monitor.js';
import {
  buildCard,
  buildCostTargets,
  evaluateCost,
  evaluateStability,
  type ChatCostRow,
  type ChatHealthProblem,
  type ChatTurnCount,
} from './chat-health-rules.js';

const turns = (input: Partial<ChatTurnCount> & { calls: number }): ChatTurnCount => ({
  lane: 'chat',
  platform: 'surplus',
  model: 'deepseek-v4.1-flash-1017',
  outcome: 'success',
  primaryOutcome: 'success',
  reason: 'none',
  ...input,
});
const titles = (counts: ChatTurnCount[]) => evaluateStability(counts).map(({ title }) => title);
const linesOf = (counts: ChatTurnCount[], title: string) =>
  evaluateStability(counts).find((problem) => problem.title === title)?.lines;

describe('evaluateStability', () => {
  it('leaves minor refusals out of both sides of the primary failure rate', () => {
    // 100 次：60 成功、20 未成年拒答、20 超时。剔除后 20/80 = 25%，不剔除是 40%
    const counts = [
      turns({ calls: 60 }),
      turns({ calls: 20, primaryOutcome: 'refused', reason: 'minor' }),
      turns({ calls: 20, primaryOutcome: 'timeout' }),
    ];
    expect(titles(counts)).toEqual([]);
    // 内容过滤也是拒答，但不剔除：40/100
    const filtered = counts.map((row) =>
      row.reason === 'minor' ? { ...row, reason: 'content_filter' } : row
    );
    expect(linesOf(filtered, '付费模型失败率异常')).toEqual([
      'Surplus deepseek-v4.1-flash-1017：40.0%（100 次）',
    ]);
  });

  it('judges user success on the whole lane, not per model', () => {
    // 一个模型成功率只有 80%，但付费大盘 960/1000 = 96%，不算退化
    const counts = [
      turns({ model: 'deepseek/deepseek-v4-flash', platform: 'openrouter', calls: 800 }),
      turns({ calls: 160 }),
      turns({ calls: 40, outcome: 'timeout', primaryOutcome: 'timeout' }),
    ];
    expect(titles(counts)).toEqual([]);
    expect(
      linesOf([...counts, turns({ calls: 20, outcome: 'error' })], '付费用户成功率退化')
    ).toEqual(['94.1%（1020 次）']);
  });

  it('judges the two lanes separately', () => {
    const counts = [
      turns({ calls: 90 }),
      turns({ calls: 10, outcome: 'timeout', primaryOutcome: 'timeout' }),
      turns({ lane: 'free_zone', calls: 60 }),
      turns({ lane: 'free_zone', calls: 40, primaryOutcome: 'timeout' }),
    ];
    expect(titles(counts)).toEqual(['付费用户成功率退化', '畅聊模型失败率异常']);
  });

  it('does not fire on the threshold itself or on fewer than 30 calls', () => {
    const atThreshold = [
      turns({ calls: 70 }),
      turns({ calls: 25, primaryOutcome: 'error' }),
      turns({ calls: 5, primaryOutcome: 'error', outcome: 'error' }),
    ];
    expect(titles(atThreshold)).toEqual([]);
    expect(titles([turns({ calls: 29, outcome: 'error', primaryOutcome: 'error' })])).toEqual([]);
  });

  it('skips flash-lite primary failures in the paid lane but not in the free zone', () => {
    const lite = { model: 'gemini-3.1-flash-lite', calls: 50, primaryOutcome: 'error' };
    expect(titles([turns(lite), turns({ ...lite, lane: 'free_zone' })])).toEqual([
      '畅聊模型失败率异常',
    ]);
  });

  it('skips free-zone preview only for primary failures and keeps the cost-only exclusions', () => {
    const preview = [
      turns({
        lane: 'free_zone',
        model: 'gemini-3-flash-preview',
        calls: 50,
        outcome: 'error',
        primaryOutcome: 'error',
      }),
    ];
    // 大盘照旧含它，才和看板一致
    expect(titles(preview)).toEqual(['畅聊用户成功率退化']);
    const costOnly = [
      turns({ model: 'gemini-helium', calls: 50, primaryOutcome: 'error' }),
      turns({ model: 'glm-5.3', calls: 50, primaryOutcome: 'error' }),
      turns({
        platform: 'openrouter',
        model: 'deepseek/deepseek-v4-pro-0813',
        calls: 50,
        primaryOutcome: 'error',
      }),
      turns({ model: 'gemini-3-flash-preview', calls: 50, primaryOutcome: 'error' }),
    ];
    expect(linesOf(costOnly, '付费模型失败率异常')).toHaveLength(4);
  });
});

describe('buildCard', () => {
  const failure: ChatHealthProblem = {
    title: '付费模型失败率异常',
    intro: '首发失败率（剔除未成年）超过 30%',
    lines: ['模型甲：53.0%（132 次）'],
  };
  const cost: ChatHealthProblem = {
    title: '模型成本异常升高',
    intro: '每千次调用成本超过警戒线',
    lines: ['付费 模型乙：$15.75（警戒线 $15，46 次）'],
  };

  it('writes one card for one or several problems and nothing when all is well', () => {
    expect(buildCard([])).toBeNull();
    expect(buildCard([], ['成本'])).toBeNull();
    expect(buildCard([failure])).toEqual({
      title: '付费模型失败率异常',
      summary: '近 24 小时首发失败率（剔除未成年）超过 30%：\n模型甲：53.0%（132 次）',
    });
    expect(buildCard([failure, cost], ['成本'])).toEqual({
      title: '付费模型失败率异常、模型成本异常升高',
      summary: [
        '近 24 小时有 2 项异常：',
        '【付费模型失败率异常】首发失败率（剔除未成年）超过 30%\n模型甲：53.0%（132 次）',
        '【模型成本异常升高】每千次调用成本超过警戒线\n付费 模型乙：$15.75（警戒线 $15，46 次）',
        '本次未查到数据：成本',
      ].join('\n\n'),
    });
  });

  it('fits every problem into the 500-character limit, keeping the worst model of each', () => {
    const long = (problem: ChatHealthProblem) => ({
      ...problem,
      lines: Array.from(
        { length: 10 },
        (_, i) => `OpenRouter vendor/a-long-model-name-${i}：90.0%`
      ),
    });
    const problems = [failure, { ...failure, title: '畅聊模型失败率异常' }, cost].map(long);
    const { summary } = buildCard(problems)!;
    expect(summary.length).toBeLessThanOrEqual(500);
    expect(summary.match(/【/g)).toHaveLength(3);
    expect(summary.match(/model-name-0：/g)).toHaveLength(3);
    expect(summary).toMatch(/另有 \d+ 个模型/);
  });
});

describe('evaluateCost', () => {
  const model = (provider: string, id: string, enabled = true) => ({
    enabled,
    provider,
    provider_model_id: id,
  });
  const catalog = {
    tiers: [
      {
        tier: 'light',
        models: [
          model('surplus', 'gemini-3-flash-preview'),
          model('surplus', 'gemini-3.1-flash-lite'),
          model('surplus', 'glm-5.3'),
          model('surplus', 'retired', false),
        ],
      },
      { tier: 'standard', models: [model('openrouter', 'google/gemini-3-flash-preview')] },
      { tier: 'premium', models: [model('openrouter', 'google/gemini-4-hydrogen')] },
    ],
  } as unknown as ModelCatalog;
  const free = [
    {
      source: 'surplus',
      candidate: { id: 'free-gemini-3-1-flash-lite', surplus_model: 'gemini-3.1-flash-lite' },
    },
  ] as unknown as ListedFreeModel[];
  const row = (
    lane: ChatCostRow['lane'],
    platform: string,
    modelId: string,
    costPerThousandUsd: number,
    calls = 100
  ): ChatCostRow => ({ lane, platform, modelId, costPerThousandUsd, calls });
  const evaluate = (rows: ChatCostRow[]) => evaluateCost(rows, buildCostTargets(catalog, free));

  it('applies the tier limit, the flash-preview override and the free-zone limit', () => {
    expect(
      evaluate([
        row('chat', 'surplus', 'gemini-3-flash-preview', 4),
        row('chat', 'surplus', 'gemini-3.1-flash-lite', 5),
        row('chat', 'openrouter', 'google/gemini-3-flash-preview', 15),
        row('chat', 'openrouter', 'google/gemini-4-hydrogen', 27),
        row('free_zone', 'surplus', 'free-gemini-3-1-flash-lite', 0.7),
      ])
    ).toEqual([]);
    const [problem] = evaluate([
      row('chat', 'surplus', 'gemini-3-flash-preview', 4.2),
      row('chat', 'surplus', 'gemini-3.1-flash-lite', 5.5),
      row('chat', 'openrouter', 'google/gemini-3-flash-preview', 15.75),
      row('chat', 'openrouter', 'google/gemini-4-hydrogen', 27.5),
      row('free_zone', 'surplus', 'free-gemini-3-1-flash-lite', 0.9),
    ]);
    // 按超出倍数排，畅聊候选 id 换成上游模型 id
    expect(problem?.lines).toEqual([
      '畅聊 Surplus gemini-3.1-flash-lite：$0.90（警戒线 $0.7，100 次）',
      '付费 Surplus gemini-3.1-flash-lite：$5.50（警戒线 $5，100 次）',
      '付费 Surplus gemini-3-flash-preview：$4.20（警戒线 $4，100 次）',
      '付费 OpenRouter google/gemini-3-flash-preview：$15.75（警戒线 $15，100 次）',
      '付费 OpenRouter google/gemini-4-hydrogen：$27.50（警戒线 $27，100 次）',
    ]);
  });

  it('ignores excluded, unlisted, experiment and low-volume models', () => {
    expect(
      evaluate([
        row('chat', 'surplus', 'glm-5.3', 50),
        row('chat', 'surplus', 'retired', 50),
        row('free_zone', 'openrouter', 'exp-premium-first5', 9.2),
        row('free_zone', 'openrouter', 'exp-premium-first20', 9.5),
        row('chat', 'openrouter', 'google/gemini-4-hydrogen', 70, 29),
      ])
    ).toEqual([]);
  });
});

/** 用真实的状态机（semantics.ts）记一份内存事故表，只替掉 SQL。 */
function memoryPersistence() {
  const rows = new Map<string, IncidentRow>();
  const sent: SafeAlertCard[] = [];
  const persistence: AlertPersistence = {
    async persist({ evaluation, cards, notify }) {
      const row = rows.get(evaluation.fingerprint);
      if (!row && evaluation.state === 'healthy') return { kind: 'duplicate' };
      if (row && !isNewer(row, evaluation)) return { kind: 'duplicate' };
      const transition = row ? transitionFor(row, evaluation) : 'firing';
      rows.set(evaluation.fingerprint, toRow(evaluation));
      if (transition && notify !== false) sent.push(cards[transition]);
      return { kind: 'accepted' };
    },
  };
  return { persistence, sent };
}
function toRow(evaluation: AlertEvaluation): IncidentRow {
  return {
    id: 1n,
    state: evaluation.state === 'healthy' ? 'recovered' : 'open',
    severity: evaluation.severity,
    last_window_ended_at: new Date(evaluation.window_ended_at),
    last_observed_at: new Date(evaluation.observed_at),
    latest_evaluation_id: evaluation.evaluation_id,
  };
}

describe('ChatHealthMonitor', () => {
  const log = {
    biz: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    sys: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  } as never;
  const costBad: ChatHealthProblem[] = [
    { title: '模型成本异常升高', intro: '每千次调用成本超过警戒线', lines: ['某模型：$9.00'] },
  ];
  const failing = [turns({ calls: 50 }), turns({ calls: 50, primaryOutcome: 'timeout' })];
  const setup = (overrides: Partial<ChatHealthDeps> = {}) => {
    const { persistence, sent } = memoryPersistence();
    const deps = {
      loadTurnCounts: vi.fn(async () => ({ kind: 'ok' as const, data: failing })),
      loadCostProblems: vi.fn(async () => [] as ChatHealthProblem[]),
      ...overrides,
    };
    const create = (enabled = true) =>
      new ChatHealthMonitor(new AlertPublisher(persistence, log), log, deps, enabled);
    return { sent, deps, create };
  };
  const at = (time: string) => new Date(`2026-12-31T${time}:00.000Z`);

  it('checks once per 4-hour checkpoint and sends again while the anomaly lasts', async () => {
    const { sent, deps, create } = setup();
    const monitor = create();
    await monitor.runOnce(at('04:05'));
    await monitor.runOnce(at('04:06'));
    await monitor.runOnce(at('08:04'));
    expect(deps.loadTurnCounts).toHaveBeenCalledTimes(1);
    expect(deps.loadTurnCounts).toHaveBeenCalledWith(at('04:00'));
    expect(sent.map((card) => [card.title, card.transition])).toEqual([
      ['P1 付费模型失败率异常', 'firing'],
    ]);
    await monitor.runOnce(at('08:05'));
    expect(sent.map((card) => card.transition)).toEqual(['firing', 'firing']);
  });

  it('merges every problem of one check into a single card', async () => {
    const { sent, create } = setup({ loadCostProblems: async () => costBad });
    await create().runOnce(at('04:05'));
    expect(sent.map((card) => card.title)).toEqual(['P1 付费模型失败率异常、模型成本异常升高']);
  });

  it('stays silent when nothing is wrong, including right after an anomaly', async () => {
    const loadCostProblems = vi.fn().mockResolvedValueOnce(costBad).mockResolvedValue([]);
    const { sent, create } = setup({
      loadTurnCounts: async () => ({ kind: 'ok', data: [turns({ calls: 100 })] }),
      loadCostProblems,
    });
    const monitor = create();
    await monitor.runOnce(at('04:05'));
    await monitor.runOnce(at('08:05'));
    expect(sent.map((card) => card.title)).toEqual(['P1 模型成本异常升高']);
  });

  it('does not resend a checkpoint after a process restart', async () => {
    const { sent, create } = setup();
    await create().runOnce(at('04:05'));
    await create().runOnce(at('06:30'));
    expect(sent).toHaveLength(1);
  });

  it('waits for a failed query so the retry still produces one merged card', async () => {
    const loadTurnCounts = vi
      .fn()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValue({ kind: 'ok', data: failing });
    const loadCostProblems = vi.fn(async () => costBad);
    const { sent, create } = setup({ loadTurnCounts, loadCostProblems });
    const monitor = create();
    await expect(monitor.runOnce(at('04:05'))).resolves.toBe('partial');
    expect(sent).toHaveLength(0);
    await expect(monitor.runOnce(at('04:06'))).resolves.toBe('success');
    expect(sent.map((card) => card.title)).toEqual(['P1 付费模型失败率异常、模型成本异常升高']);
    expect(loadCostProblems).toHaveBeenCalledTimes(1);
  });

  it('sends what it has after 30 minutes and says which data is missing', async () => {
    const loadTurnCounts = vi.fn().mockRejectedValue(new Error('timeout'));
    const { sent, create } = setup({ loadTurnCounts, loadCostProblems: async () => costBad });
    const monitor = create();
    await monitor.runOnce(at('04:05'));
    await monitor.runOnce(at('04:34'));
    expect(sent).toHaveLength(0);
    await expect(monitor.runOnce(at('04:35'))).resolves.toBe('partial');
    await monitor.runOnce(at('04:36'));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.summary).toContain('本次未查到数据：用户成功率、首发失败率');
    expect(loadTurnCounts).toHaveBeenCalledTimes(3);
  });

  it('keeps cost alerts working at once without Grafana credentials', async () => {
    const { sent, create } = setup({
      loadTurnCounts: async () => ({ kind: 'skipped', reason: 'missing_grafana_credentials' }),
      loadCostProblems: async () => costBad,
    });
    await expect(create().runOnce(at('04:05'))).resolves.toBe('success');
    expect(sent.map((card) => card.title)).toEqual(['P1 模型成本异常升高']);
  });

  it.each([
    [{ NODE_ENV: 'production', RAILWAY_ENVIRONMENT_NAME: 'production' }, true],
    [{ NODE_ENV: 'production', RAILWAY_ENVIRONMENT_NAME: 'pr-1939' }, false],
    [{ NODE_ENV: 'production', RAILWAY_ENVIRONMENT_NAME: 'observability-test' }, false],
    [{ NODE_ENV: 'development', RAILWAY_ENVIRONMENT_NAME: 'development' }, false],
    [{ NODE_ENV: 'production' }, false],
  ])('treats %o as production: %s', (env, expected) => {
    expect(isProductionDeployment(env)).toBe(expected);
  });

  it('does nothing outside production', async () => {
    const { deps, create } = setup();
    await create(false).runOnce(at('04:05'));
    expect(deps.loadTurnCounts).not.toHaveBeenCalled();
  });
});

describe('loadTurnCounts', () => {
  const options = { url: 'https://grafana.example/prom', token: 'test-token' };
  const reply = (body: unknown, status = 200) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it('maps the label sets and evaluates at the checkpoint', async () => {
    const metric = {
      lane: 'chat',
      platform: 'surplus',
      model: 'deepseek-v4.1-flash-1017',
      outcome: 'success',
      primary_outcome: 'timeout',
      reason: 'none',
    };
    const fetchImpl = reply({ data: { result: [{ metric, value: [0, '12'] }] } });
    const loaded = await loadTurnCounts(new Date(1_000_000), { ...options, fetchImpl });
    expect(loaded).toEqual({
      kind: 'ok',
      data: [turns({ calls: 12, primaryOutcome: 'timeout' })],
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://grafana.example/prom/api/v1/query');
    expect((init.body as URLSearchParams).get('time')).toBe('1000');
  });

  it('fails instead of reporting healthy on an empty result or an HTTP error', async () => {
    const empty = reply({ data: { result: [] } });
    await expect(loadTurnCounts(new Date(), { ...options, fetchImpl: empty })).rejects.toThrow();
    const denied = reply({}, 403);
    await expect(loadTurnCounts(new Date(), { ...options, fetchImpl: denied })).rejects.toThrow(
      '403'
    );
  });
});
