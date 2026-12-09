import { describe, expect, it } from 'vitest';
import {
  CreateCustomReplyStyleRequestSchema,
  deriveCustomReplyStyleName,
  UpdateCustomReplyStyleRequestSchema,
} from './custom-reply-styles';

describe('deriveCustomReplyStyleName', () => {
  it.each([
    ['吻我的时候先很轻，慢慢变重', '吻我的时候'],
    ['慢一点，第 4 条', '慢一点'],
    ['嘴上推开你。身体却越贴越近', '嘴上推开你'],
    ['  多写\n喘息  ', '多写 喘息'],
    ['，，叫我主人', '叫我主人'],
    ['。。。', '。。。'],
  ])('%s → %s', (instructions, name) => {
    expect(deriveCustomReplyStyleName(instructions)).toBe(name);
  });
});

describe('custom reply style requests', () => {
  it('trims and enforces lengths by code point', () => {
    expect(CreateCustomReplyStyleRequestSchema.parse({ instructions: '  要求  ' })).toEqual({
      instructions: '要求',
    });
    expect(
      CreateCustomReplyStyleRequestSchema.safeParse({ instructions: '长'.repeat(301) }).success
    ).toBe(false);
    expect(
      CreateCustomReplyStyleRequestSchema.safeParse({ instructions: '要求', name: '六个字名字啊' })
        .success
    ).toBe(false);
  });

  it('requires at least one field on update and rejects unknown fields', () => {
    expect(UpdateCustomReplyStyleRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdateCustomReplyStyleRequestSchema.safeParse({ user_id: 'x' }).success).toBe(false);
    expect(UpdateCustomReplyStyleRequestSchema.safeParse({ enabled: false }).success).toBe(true);
  });
});
