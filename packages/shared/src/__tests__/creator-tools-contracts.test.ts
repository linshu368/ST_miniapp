import { describe, expect, it } from 'vitest';
import { parseCreatorCoverReturn, CreatorCoverRequestSchema } from '../api/creator-tools.js';
const id = '70000000-0000-4000-8000-000000000001';
describe('creator cover return boundaries', () => {
  it('allows only the originating editor with its stable draft id', () => {
    expect(parseCreatorCoverReturn(`/creation/characters/new?draft=${id}`)).toBe(
      `/creation/characters/new?draft=${id}`
    );
    expect(parseCreatorCoverReturn(`/creation/characters/${id}/edit`)).toBe(
      `/creation/characters/${id}/edit`
    );
  });
  it('lets the continuation share sheet get a generated cover back in its own chat', () => {
    const back = `/chat/${id}?session=${id}&share=continuation`;
    expect(parseCreatorCoverReturn(back)).toBe(back);
    expect(parseCreatorCoverReturn(`/chat/${id}?session=${id}`)).toBeNull();
    const advanced = `/creation/advanced/${id}`;
    expect(parseCreatorCoverReturn(`${advanced}?slot=background_mobile`)).toBe(
      `${advanced}?slot=background_mobile`
    );
    expect(parseCreatorCoverReturn(`${advanced}?slot=other`)).toBeNull();
    expect(parseCreatorCoverReturn(`${advanced}?slot=cover&next=/`)).toBeNull();
    expect(parseCreatorCoverReturn(`${back}&next=https://evil.invalid`)).toBeNull();
    expect(parseCreatorCoverReturn(`/chat/${id}/test?session=${id}&share=continuation`)).toBeNull();
  });
  it('brings a generated background back to the MOD editor, still knowing which chat it came from', () => {
    const mod = `/creation/mods/${id}`;
    const back = `${mod}?slot=background_desktop&session=${id}&character=${id}&only=1`;
    expect(parseCreatorCoverReturn(back)).toBe(back);
    expect(parseCreatorCoverReturn(`${mod}?slot=background_mobile`)).toBe(
      `${mod}?slot=background_mobile`
    );
    expect(parseCreatorCoverReturn(mod)).toBeNull();
    expect(parseCreatorCoverReturn(`${mod}?slot=cover&session=other`)).toBeNull();
    expect(parseCreatorCoverReturn(`${mod}?slot=cover&only=2`)).toBeNull();
    expect(parseCreatorCoverReturn(`${mod}?slot=cover&next=/`)).toBeNull();
    expect(parseCreatorCoverReturn(`/creation/mods?slot=cover`)).toBeNull();
  });
  it.each([
    'https://evil.invalid/',
    '//evil.invalid',
    '/creation/characters/new',
    `/creation/characters/new?draft=${id}&return=https://evil.invalid`,
    `/creation/characters/${id}/edit?unexpected=1`,
    '/creation/characters/../../profile',
  ])('rejects unexpected return target %s', (value) => {
    expect(parseCreatorCoverReturn(value)).toBeNull();
  });
  it('cannot create a cover from an arbitrary network URL', () => {
    expect(
      CreatorCoverRequestSchema.safeParse({ id, source: 'url', url: 'https://evil.invalid' })
        .success
    ).toBe(false);
    expect(
      CreatorCoverRequestSchema.safeParse({
        id,
        source: 'artifact',
        artifact_id: id,
        url: 'https://evil.invalid',
      }).success
    ).toBe(false);
  });
});

import {
  CharacterDraftSchema,
  CREATOR_PRESET_CATALOG,
  composeCharacterSystemPrompt,
  emptyCharacterDraft,
} from '../api/creator-characters.js';

describe('creator preset contract and fixed assembly', () => {
  it('restores legacy drafts without selection and keeps multiple independent choices', () => {
    const { selectedPresetIds: _ignored, ...legacy } = emptyCharacterDraft();
    expect(CharacterDraftSchema.parse(legacy).selectedPresetIds).toEqual([]);
    expect(
      CharacterDraftSchema.parse({
        ...legacy,
        selectedPresetIds: ['world-causality', 'living-npcs'],
      }).selectedPresetIds
    ).toHaveLength(2);
    expect(
      CharacterDraftSchema.safeParse({
        ...legacy,
        selectedPresetIds: ['world-causality', 'world-causality'],
      }).success
    ).toBe(false);
    expect(
      CharacterDraftSchema.safeParse({ ...legacy, selectedPresetIds: ['../../secret'] }).success
    ).toBe(false);
  });
  it('exports public metadata only, not rule content or server file paths', () => {
    expect(CREATOR_PRESET_CATALOG).toHaveLength(4);
    for (const item of CREATOR_PRESET_CATALOG) {
      expect(Object.keys(item).sort()).toEqual(['effect', 'id', 'title', 'use_cases']);
    }
  });
  it('places resolved selections before custom presets/files and background without rewriting source', () => {
    const draft = {
      ...emptyCharacterDraft(),
      preset: ' custom source ',
      background: 'background source',
      presetFiles: [{ id: 'p', name: 'preset.txt', content: 'preset file' }],
      backgroundFiles: [{ id: 'b', name: 'background.txt', content: 'background file' }],
    };
    const result = composeCharacterSystemPrompt(draft, [
      { title: 'first selection', content: ' rule one\n' },
      { title: 'second selection', content: 'rule two' },
    ]);
    const ordered = [
      ' rule one\n',
      'rule two',
      ' custom source ',
      'preset file',
      '## 背景',
      'background source',
      'background file',
    ];
    for (let index = 1; index < ordered.length; index++)
      expect(result.indexOf(ordered[index]!)).toBeGreaterThan(result.indexOf(ordered[index - 1]!));
  });
});

import {
  CreatorAiReviewResultSchema,
  CreatorReviewTestRequestSchema,
  CreatorReviewTestDataSchema,
  CreatorReviewPromptSchema,
  DEFAULT_CREATOR_REVIEW_PROMPT,
  CREATOR_REVIEW_OUTPUT_JSON_SCHEMA,
  PublishCreatorCharacterSchema,
} from '../api/creator-characters.js';

describe('creator AI review fixed contract', () => {
  it('accepts exactly the two stable result fields and keeps the prompt editable', () => {
    expect(
      CreatorAiReviewResultSchema.parse({ approved: false, reason: '请补充可以互动的角色背景。' })
    ).toEqual({ approved: false, reason: '请补充可以互动的角色背景。' });
    expect(CreatorAiReviewResultSchema.parse({ approved: true, reason: '符合要求' }).approved).toBe(
      true
    );
    expect(CreatorReviewPromptSchema.parse(DEFAULT_CREATOR_REVIEW_PROMPT)).toBe(
      DEFAULT_CREATOR_REVIEW_PROMPT
    );
    expect(CreatorReviewPromptSchema.parse('运营自行定义审核准则')).toBe('运营自行定义审核准则');
    expect(CREATOR_REVIEW_OUTPUT_JSON_SCHEMA.required).toEqual(['approved', 'reason']);
    expect(CREATOR_REVIEW_OUTPUT_JSON_SCHEMA.additionalProperties).toBe(false);
    expect(Object.keys(CREATOR_REVIEW_OUTPUT_JSON_SCHEMA.properties)).toEqual([
      'approved',
      'reason',
    ]);
  });
  it.each([
    {},
    { approved: true },
    { reason: '缺字段' },
    { approved: '是', reason: '类型错误' },
    { approved: false, reason: '' },
    { approved: false, reason: '   ' },
    { approved: true, reason: '通过', extra: '不允许额外字段' },
  ])('rejects malformed model output %j', (value) => {
    expect(CreatorAiReviewResultSchema.safeParse(value).success).toBe(false);
  });
  it('does not let the browser supply its own approval result', () => {
    expect(
      PublishCreatorCharacterSchema.safeParse({
        expected_revision: 1,
        visibility: 'public',
        review: { approved: true, reason: '伪造审核' },
      }).success
    ).toBe(false);
  });
});

import { CREATOR_FICTION_ENVIRONMENT_STATEMENT } from '../api/creator-fiction-context.js';
import {
  CREATOR_POLISH_BACKGROUND_PROMPT_KEY,
  CREATOR_POLISH_OPENING_PROMPT_KEY,
  CREATOR_POLISH_PROMPT_KEYS,
  CREATOR_POLISH_PROMPT_MAX_CHARS,
  CreatorPolishPromptSchema,
  DEFAULT_CREATOR_POLISH_BACKGROUND_PROMPT,
  DEFAULT_CREATOR_POLISH_OPENING_PROMPT,
} from '../api/creator-polish-prompts.js';
import { DEFAULT_CREATOR_STATUS_BAR_PROMPT } from '../status-bar/creator-prompt.js';

describe('creator polish managed prompt contracts', () => {
  it('validates both default polish prompts and keeps target key mapping consistent', () => {
    expect(
      [...CREATOR_FICTION_ENVIRONMENT_STATEMENT.replace(/\s+/g, '')].length
    ).toBeGreaterThanOrEqual(1500);
    expect(DEFAULT_CREATOR_POLISH_BACKGROUND_PROMPT).toContain(
      CREATOR_FICTION_ENVIRONMENT_STATEMENT
    );
    expect(DEFAULT_CREATOR_POLISH_OPENING_PROMPT).toContain(CREATOR_FICTION_ENVIRONMENT_STATEMENT);
    expect(DEFAULT_CREATOR_STATUS_BAR_PROMPT).toContain(CREATOR_FICTION_ENVIRONMENT_STATEMENT);
    expect(CREATOR_POLISH_PROMPT_KEYS).toEqual({
      background: CREATOR_POLISH_BACKGROUND_PROMPT_KEY,
      opening: CREATOR_POLISH_OPENING_PROMPT_KEY,
    });
    expect(CreatorPolishPromptSchema.parse(DEFAULT_CREATOR_POLISH_BACKGROUND_PROMPT)).toBe(
      DEFAULT_CREATOR_POLISH_BACKGROUND_PROMPT
    );
    expect(CreatorPolishPromptSchema.parse(DEFAULT_CREATOR_POLISH_OPENING_PROMPT)).toBe(
      DEFAULT_CREATOR_POLISH_OPENING_PROMPT
    );
    expect(DEFAULT_CREATOR_POLISH_BACKGROUND_PROMPT).toContain('至少2500字');
    expect(DEFAULT_CREATOR_POLISH_OPENING_PROMPT).toContain('400—600字');
    expect(CreatorPolishPromptSchema.safeParse('   ').success).toBe(false);
    expect(
      CreatorPolishPromptSchema.safeParse('润'.repeat(CREATOR_POLISH_PROMPT_MAX_CHARS + 1)).success
    ).toBe(false);
  });
});

describe('creator review Admin dry-run contract', () => {
  const input = {
    prompt: '编辑中的规则',
    material: { name: '', description: '', opening: '', tags: [], systemPrompt: '测试资料' },
  };
  it('supports a single text sample while requiring nonempty test material and policy', () => {
    expect(CreatorReviewTestRequestSchema.parse(input)).toEqual(input);
    expect(CreatorReviewTestRequestSchema.safeParse({ ...input, prompt: '' }).success).toBe(false);
    expect(
      CreatorReviewTestRequestSchema.safeParse({
        ...input,
        material: { ...input.material, systemPrompt: '  ' },
      }).success
    ).toBe(false);
    expect(
      CreatorReviewTestRequestSchema.safeParse({
        ...input,
        result: { approved: true, reason: 'fake' },
      }).success
    ).toBe(false);
  });

  it('keeps the returned dry-run result strictly within the same public review result protocol', () => {
    expect(
      CreatorReviewTestDataSchema.parse({ result: { approved: false, reason: '样本未通过' } })
    ).toEqual({
      result: { approved: false, reason: '样本未通过' },
    });
    expect(
      CreatorReviewTestDataSchema.safeParse({
        result: { approved: true, reason: '通过', score: 100 },
      }).success
    ).toBe(false);
    expect(
      CreatorReviewTestDataSchema.safeParse({
        result: { approved: true, reason: '通过' },
        raw: 'provider body',
      }).success
    ).toBe(false);
  });
});

import {
  CreatorAnalyticsDataSchema,
  CreatorAnalyticsQuerySchema,
} from '../api/creator-analytics.js';
describe('creator analytics boundary', () => {
  it('accepts negative actual adjustments and strips private fields from comments', () => {
    const parsed = CreatorAnalyticsDataSchema.parse({
      section: 'feedback',
      as_of: '2026-11-02T00:00:00Z',
      page: 1,
      page_size: 4,
      total: 1,
      items: [
        {
          id,
          character_id: id,
          name: '角色',
          author: '同好 12345678',
          body: '公开反馈',
          created_at: '2026-11-01T00:00:00Z',
          user_id: 'private-identity',
          initData: 'private-auth',
        },
      ],
    });
    expect(JSON.stringify(parsed)).not.toContain('private-');
    const reward = CreatorAnalyticsDataSchema.parse({
      section: 'rewards',
      as_of: '2026-11-02T00:00:00Z',
      page: 1,
      page_size: 4,
      total: 1,
      items: [
        {
          id: 'reversal',
          character_id: id,
          name: '角色',
          amount: -1.5,
          kind: 'reversal',
          occurred_at: '2026-11-01T00:00:00Z',
          payer_user_id: 'private-payer',
        },
      ],
    });
    expect(JSON.stringify(reward)).not.toContain('private-');
  });
  it('rejects fake success, unbounded pages and client-supplied owners', () => {
    expect(
      CreatorAnalyticsDataSchema.safeParse({ section: 'overview', summary: { earned: 0 } }).success
    ).toBe(false);
    expect(CreatorAnalyticsQuerySchema.safeParse({ owner_user_id: id }).success).toBe(false);
    expect(CreatorAnalyticsQuerySchema.safeParse({ page_size: 100 }).success).toBe(false);
  });
});

import {
  AllocateCharacterWishBountySchema,
  CreateCharacterWishSchema,
  CharacterWishQuerySchema,
  CharacterWishSchema,
} from '../api/character-wishes.js';
import { SetCreatorVisibilitySchema } from '../api/creator-characters.js';
describe('character wish HTTP boundaries', () => {
  it('rejects identity injection, excessive bodies and invalid pagination', () => {
    expect(
      CreateCharacterWishSchema.safeParse({
        id,
        body: '我想玩一个古城探案故事',
        visibility: 'public',
        user_id: id,
      }).success
    ).toBe(false);
    expect(
      CreateCharacterWishSchema.safeParse({ id, body: '字'.repeat(501), visibility: 'public' })
        .success
    ).toBe(false);
    expect(
      CreateCharacterWishSchema.safeParse({ id, body: '  ', visibility: 'public' }).success
    ).toBe(false);
    expect(
      CreateCharacterWishSchema.safeParse({
        id,
        body: '我想玩一个古城探案故事',
        visibility: 'private',
      }).success
    ).toBe(false);
    expect(CharacterWishQuerySchema.safeParse({ page_size: 1000 }).success).toBe(false);
  });
  it('accepts only the bounty tiers and defaults to a free anonymous wish', () => {
    const base = { id, body: '我想玩一个古城探案故事', visibility: 'public' };
    expect(CreateCharacterWishSchema.parse(base)).toMatchObject({
      bounty_credits: 0,
      anonymous: true,
    });
    expect(CreateCharacterWishSchema.safeParse({ ...base, bounty_credits: 1000 }).success).toBe(
      true
    );
    expect(CreateCharacterWishSchema.safeParse({ ...base, bounty_credits: 500 }).success).toBe(
      false
    );
    expect(CharacterWishQuerySchema.parse({ sort: 'bounty', filter: 'bounty' })).toMatchObject({
      sort: 'bounty',
      filter: 'bounty',
    });
  });
  it('validates allocation awards and short single-line reviews', () => {
    const award = { character_id: id, credits: 1000 };
    expect(
      AllocateCharacterWishBountySchema.parse({ request_id: id, awards: [award] }).reviews
    ).toEqual([]);
    expect(
      AllocateCharacterWishBountySchema.safeParse({
        request_id: id,
        awards: [{ character_id: id, credits: 10.5 }],
      }).success
    ).toBe(false);
    for (const text of ['字'.repeat(61), '第一行\n第二行', '   ']) {
      expect(
        AllocateCharacterWishBountySchema.safeParse({
          request_id: id,
          awards: [award],
          reviews: [{ character_id: id, text }],
        }).success
      ).toBe(false);
    }
  });
  it.each([false, true])(
    'strips author identity from consumer DTO (mine=%s) and limits source metadata to publish',
    (isMine) => {
      const result = CharacterWishSchema.parse({
        id,
        body: '故事',
        visibility: 'public',
        created_at: 'now',
        is_mine: isMine,
        supported: false,
        wanted_count: 1,
        response_count: 0,
        user_id: id,
        owner_user_id: id,
        author: null,
        bounty: null,
      });
      expect(result).not.toHaveProperty('user_id');
      expect(result).not.toHaveProperty('owner_user_id');
      expect(result.author).toBeNull();
      expect(CharacterWishSchema.safeParse({ ...result, visibility: 'private' }).success).toBe(
        false
      );
      const input = { expected_revision: 1, visibility: 'public', wish_id: id };
      expect(PublishCreatorCharacterSchema.safeParse(input).success).toBe(true);
      expect(SetCreatorVisibilitySchema.safeParse(input).success).toBe(false);
    }
  );
});
