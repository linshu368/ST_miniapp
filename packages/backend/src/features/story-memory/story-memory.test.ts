import {
  DEFAULT_STORY_MEMORY_CONFIG,
  DEFAULT_STORY_MEMORY_PROMPT,
  extractStoryMemorySections,
  StoryMemoryConfigSchema,
  StoryMemoryPromptSchema,
} from '@miniapp/shared';
import { describe, expect, it, vi } from 'vitest';
import { chunkTurns } from './compress-job.js';
import {
  countChars,
  renderPromptTemplate,
  renderStoryMemoryBlock,
  renderTurnsForCompression,
  stripTurnLabels,
  turnBodyChars,
} from './text.js';
import { validateStoryMemory } from './validate.js';
import { awaitStoryMemory, STORY_MEMORY_MAX_EXTRA_WAIT_MS } from './turn.js';
import { decideContextWindow, hardCapChars, planContextWindow } from './window-plan.js';

const limits = {
  high_watermark_chars: 1000,
  low_watermark_chars: 600,
  min_keep_turns: 11,
  min_removable_turns: 3,
};

function turns(count: number, chars: number, from = 1) {
  return Array.from({ length: count }, (_, index) => ({ turnIndex: from + index, chars }));
}

describe('planContextWindow', () => {
  it('does not move while the window stays under the high watermark', () => {
    const plan = planContextWindow({
      turns: turns(20, 40),
      currentInputChars: 10,
      currentStart: 1,
      limits,
    });
    expect(plan).toMatchObject({ startTurn: 1, advanced: false, floorBinding: false });
  });

  it('drops whole turns from the front until it is at or below the low watermark', () => {
    // 30 turns × 40 = 1200 + 20 input = 1220 > 1000; must reach ≤ 600 → drop 16 turns.
    const plan = planContextWindow({
      turns: turns(30, 40, 5),
      currentInputChars: 20,
      currentStart: 5,
      limits,
    });
    expect(plan.advanced).toBe(true);
    expect(plan.removedTurns).toBe(16);
    expect(plan.startTurn).toBe(21);
    expect(plan.totalChars - plan.removedChars).toBeLessThanOrEqual(600);
    expect(plan.floorBinding).toBe(false);
  });

  it('never removes the most recent min_keep_turns turns and reports floor binding', () => {
    // 14 huge turns: only 3 removable, and they cannot bring the total under L.
    const plan = planContextWindow({
      turns: turns(14, 200),
      currentInputChars: 0,
      currentStart: 1,
      limits,
    });
    expect(plan.removedTurns).toBe(3);
    expect(plan.startTurn).toBe(4);
    expect(plan.floorBinding).toBe(true);
  });

  it('does not truncate when fewer than min_removable_turns turns are removable', () => {
    const plan = planContextWindow({
      turns: turns(13, 200),
      currentInputChars: 0,
      currentStart: 1,
      limits,
    });
    expect(plan).toMatchObject({ startTurn: 1, advanced: false, floorBinding: true });
  });
});

describe('decideContextWindow (compress first, then truncate)', () => {
  // 29 × 40 + 20 = 1180: over U (1000), under the hard cap (1200) → desired start 20, target 19.
  const windowTurns = turns(29, 40, 5);
  const plan = planContextWindow({
    turns: windowTurns,
    currentInputChars: 20,
    currentStart: 5,
    limits,
  });
  const base = { plan, turns: windowTurns, currentStart: 5, memoryEnabled: true, limits };

  it('waits without moving the window until memory covers the removed turns', () => {
    expect(decideContextWindow({ ...base, coverage: 4 })).toEqual({
      action: 'wait',
      startTurn: 5,
      targetEnd: 19,
    });
  });

  it('advances window and memory together once coverage lands, as far as it covers', () => {
    expect(decideContextWindow({ ...base, coverage: 19 })).toMatchObject({
      action: 'advance',
      startTurn: 20,
    });
    expect(decideContextWindow({ ...base, coverage: 30 })).toMatchObject({ startTurn: 20 });
  });

  it('keeps the prefix still when memory only covers a turn or two of the planned cut', () => {
    // 线上实例：记忆只多覆盖一轮，旧规则先移一轮、记忆落地后再移一次，缓存连续失效两轮
    expect(decideContextWindow({ ...base, coverage: 5 })).toEqual({
      action: 'wait',
      startTurn: 5,
      targetEnd: 19,
    });
  });

  it('cuts once when the plan has moved on since the request, without asking for a top-up', () => {
    // 请求时终点是 18，等待期间计划后移到 19：直接裁到 18，剩下一轮留到下次
    expect(decideContextWindow({ ...base, coverage: 18 })).toEqual({
      action: 'advance',
      startTurn: 19,
      targetEnd: 18,
    });
  });

  it('measures coverage by characters, not by number of turns', () => {
    // 覆盖 10/15 轮，但字数只占一小部分
    const uneven = turns(30, 40, 5).map((turn) => ({
      ...turn,
      chars: turn.turnIndex <= 14 ? 1 : 55,
    }));
    const plan = planContextWindow({
      turns: uneven,
      currentInputChars: 0,
      currentStart: 5,
      limits,
    });
    expect(plan.removedTurns).toBeLessThan(20);
    expect(decideContextWindow({ ...base, plan, turns: uneven, coverage: 14 })).toMatchObject({
      action: 'wait',
      startTurn: 5,
    });
  });

  it('changes the prefix exactly once per cut when memory lands before the next turn', () => {
    const all = turns(300, 40);
    let start = 1;
    let coverage = 1; // 历史遗留：上一周期多补压了一轮
    let requested = 0;
    let cuts = 0;
    let changes = 0;
    for (let current = 2; current <= 300; current += 1) {
      const landed = requested > coverage;
      coverage = Math.max(coverage, requested);
      const window = all.filter((t) => t.turnIndex >= start && t.turnIndex < current);
      const decision = decideContextWindow({
        plan: planContextWindow({
          turns: window,
          currentInputChars: 20,
          currentStart: start,
          limits,
        }),
        turns: window,
        currentStart: start,
        coverage,
        memoryEnabled: true,
        limits,
      });
      expect(decision.action).not.toBe('forced');
      const cut = decision.startTurn > start;
      if (cut) cuts += 1;
      if (cut || landed) changes += 1;
      start = decision.startTurn;
      // 与 advance_story_memory_window 一致：目标只升不降，升高才会产生新任务
      requested = Math.max(requested, decision.targetEnd ?? 0);
    }
    expect(cuts).toBeGreaterThan(10);
    expect(changes).toBe(cuts);
  });

  it('forces truncation past the hard cap, and truncates directly when memory is off', () => {
    expect(hardCapChars(limits)).toBe(1200);
    const bigTurns = turns(40, 40, 5);
    const big = planContextWindow({
      turns: bigTurns,
      currentInputChars: 0,
      currentStart: 5,
      limits,
    });
    for (const coverage of [null, 5]) {
      expect(decideContextWindow({ ...base, plan: big, turns: bigTurns, coverage })).toMatchObject({
        action: 'forced',
        startTurn: big.startTurn,
      });
    }
    expect(decideContextWindow({ ...base, coverage: null })).toMatchObject({ action: 'wait' });
    expect(decideContextWindow({ ...base, memoryEnabled: false, coverage: 0 })).toMatchObject({
      action: 'advance',
      startTurn: 20,
    });
  });
});

describe('awaitStoryMemory', () => {
  it('never waits longer than the extra-wait cap for a slow read', async () => {
    vi.useFakeTimers();
    try {
      const pending = awaitStoryMemory(new Promise(() => undefined));
      vi.advanceTimersByTime(STORY_MEMORY_MAX_EXTRA_WAIT_MS);
      await expect(pending).resolves.toMatchObject({
        content: null,
        coveredEndTurn: null,
        outcome: 'late',
      });
    } finally {
      vi.useRealTimers();
    }
    expect(STORY_MEMORY_MAX_EXTRA_WAIT_MS).toBeLessThanOrEqual(100);
  });
});

describe('text helpers', () => {
  it('counts body characters only, without whitespace or rich reply panels', () => {
    expect(countChars('你好 world\n')).toBe(7);
    const reply = '正文内容。\n\n[choices][choice]甲[/choice][/choices]\n[status]面板[/status]';
    expect(turnBodyChars({ turnIndex: 1, userInput: '走', assistantReply: reply })).toBe(6);
  });

  it('strips turn labels in all supported shapes', () => {
    expect(stripTurnLabels('甲出场 (T3)。乙离开（T5-T9）。丙 (T2、T4)')).toBe('甲出场。乙离开。丙');
    expect(renderStoryMemoryBlock('甲 (T1)')).toMatch(/^前情提要：.*\n\n甲$/);
  });

  it('renders turns with body only and substitutes placeholders once', () => {
    const rendered = renderTurnsForCompression(
      [{ turnIndex: 7, userInput: '{{user}}推门', assistantReply: '门开了。\n[status]x[/status]' }],
      '林'
    );
    expect(rendered).toBe('[T7]\n【林的输入】\n林推门\n【故事正文】\n门开了。');
    expect(renderPromptTemplate('A{{x}}B{{y}}', { x: '{{y}}', y: '!' })).toBe('A{{y}}B!');
  });

  it('chunks on turn boundaries', () => {
    const story = [1, 2, 3].map((turnIndex) => ({
      turnIndex,
      userInput: '',
      assistantReply: '字'.repeat(40),
    }));
    expect(chunkTurns(story, 100).map((chunk) => chunk.map((t) => t.turnIndex))).toEqual([
      [1, 2],
      [3],
    ]);
  });
});

describe('validateStoryMemory', () => {
  const sections = extractStoryMemorySections(DEFAULT_STORY_MEMORY_PROMPT);
  const full = sections.map((section) => `${section}\n- 内容`).join('\n\n');

  it('extracts the seven output sections from the default prompt', () => {
    expect(sections).toHaveLength(7);
    expect(StoryMemoryPromptSchema.safeParse(DEFAULT_STORY_MEMORY_PROMPT).success).toBe(true);
  });

  it('accepts a complete archive and strips a code fence', () => {
    const result = validateStoryMemory({
      output: '```markdown\n' + full + '\n```',
      sections,
      maxChars: 5000,
      oldMemory: null,
    });
    expect(result).toEqual({ ok: true, content: full });
  });

  it('rejects missing sections, thinking, over-length and abnormal shrink', () => {
    const base = { sections, maxChars: 5000, oldMemory: null };
    expect(validateStoryMemory({ ...base, output: sections[0]! })).toEqual({
      ok: false,
      reason: 'missing_section',
    });
    expect(validateStoryMemory({ ...base, output: '<think>x</think>' + full })).toEqual({
      ok: false,
      reason: 'thinking',
    });
    expect(validateStoryMemory({ ...base, maxChars: 20, output: full })).toEqual({
      ok: false,
      reason: 'too_long',
    });
    // 多出来的旧内容放在剧情板块（第一个板块「故事主线」），不是守护板块
    const oldMemory = full.replace(sections[0]!, `${sections[0]!}\n${'旧'.repeat(1500)}`);
    expect(validateStoryMemory({ ...base, oldMemory, output: full })).toEqual({
      ok: false,
      reason: 'shrink',
    });
    // Near the cap the model must compress early plot; shrinking is expected there.
    expect(validateStoryMemory({ ...base, maxChars: 1700, oldMemory, output: full }).ok).toBe(true);
    // 守护板块（偏好 / 要求）即使接近上限也不许删减超过 10%
    const guarded = sections.find((section) => /偏好|要求/.test(section))!;
    const guardedOld = full.replace(guarded, `${guarded}\n${'旧'.repeat(1500)}`);
    expect(
      validateStoryMemory({ ...base, maxChars: 1700, oldMemory: guardedOld, output: full })
    ).toEqual({ ok: false, reason: 'guarded_shrink' });
  });
});

describe('story memory config schema', () => {
  it('accepts defaults and rejects unsafe watermarks', () => {
    expect(StoryMemoryConfigSchema.safeParse(DEFAULT_STORY_MEMORY_CONFIG).success).toBe(true);
    expect(
      StoryMemoryConfigSchema.safeParse({
        ...DEFAULT_STORY_MEMORY_CONFIG,
        low_watermark_chars: DEFAULT_STORY_MEMORY_CONFIG.high_watermark_chars,
      }).success
    ).toBe(false);
    expect(
      StoryMemoryConfigSchema.safeParse({ ...DEFAULT_STORY_MEMORY_CONFIG, min_keep_turns: 10 })
        .success
    ).toBe(false);
  });
});

describe('story memory config on Surplus', () => {
  // 生产 11-27 存的 v3：OpenRouter 形状。新契约要照样读出来，否则会整份回落到默认值（上限 5000）。
  const productionV3 = {
    enabled: true,
    model_id: 'deepseek/deepseek-v4.1-flash-1017',
    chunk_chars: 20000,
    temperature: 0.3,
    min_keep_turns: 12,
    memory_max_chars: 8000,
    low_watermark_chars: 40000,
    min_removable_turns: 6,
    preferred_providers: ['Together', 'crusoe'],
    high_watermark_chars: 60000,
    recent_context_turns: 8,
  };

  it('upgrades the legacy OpenRouter shape and keeps every other stored parameter', () => {
    const parsed = StoryMemoryConfigSchema.parse(productionV3);
    expect(parsed).toEqual({
      enabled: true,
      chunk_chars: 20000,
      temperature: 0.3,
      min_keep_turns: 12,
      memory_max_chars: 8000,
      low_watermark_chars: 40000,
      min_removable_turns: 6,
      high_watermark_chars: 60000,
      recent_context_turns: 8,
      model_id: 'deepseek-v4.1-flash-1017',
      preferred_provider: 'mistral',
      pin_provider: true,
      reasoning_effort: 'none',
      route_objective: 'latency',
      price_tolerance_pct: 1000,
      first_output_timeout_ms: 15000,
    });
  });

  it('reads the stored v5 shape (no pin / effort keys) with backward-compatible defaults', () => {
    const v5 = {
      ...StoryMemoryConfigSchema.parse(productionV3),
      memory_max_chars: 12000,
      preferred_provider: 'mistral',
    } as Record<string, unknown>;
    delete v5.pin_provider;
    delete v5.reasoning_effort;
    const parsed = StoryMemoryConfigSchema.parse(v5);
    expect(parsed).toMatchObject({
      memory_max_chars: 12000,
      preferred_provider: 'mistral',
      pin_provider: false,
      reasoning_effort: null,
    });
  });

  it('accepts the new shape as stored and rejects an OpenRouter model id in it', () => {
    const next = StoryMemoryConfigSchema.parse(productionV3);
    expect(StoryMemoryConfigSchema.parse(next)).toEqual(next);
    expect(StoryMemoryConfigSchema.parse(DEFAULT_STORY_MEMORY_CONFIG)).toEqual(
      DEFAULT_STORY_MEMORY_CONFIG
    );
    expect(
      StoryMemoryConfigSchema.safeParse({ ...next, model_id: 'deepseek/deepseek-v4.1-flash-1017' })
        .success
    ).toBe(false);
    expect(
      StoryMemoryConfigSchema.safeParse({ ...next, first_output_timeout_ms: 500 }).success
    ).toBe(false);
  });
});
