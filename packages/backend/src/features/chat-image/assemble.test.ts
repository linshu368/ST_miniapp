import { describe, expect, it } from 'vitest';
import { DEFAULT_CHAT_IMAGE_CONFIG } from '@miniapp/shared';
import {
  assembleEdit,
  assemblePrompt,
  EditOutputSchema,
  promptTags,
  WriterOutputSchema,
} from './assemble.js';
import { gateMessage, writerMessage, type ChatImageScene } from './prompts.js';
import { previousImage, splitCardSettings } from './scene.js';

const output = (value: Record<string, unknown>) =>
  WriterOutputSchema.parse({ people: ['1girl'], ...value });

describe('assemblePrompt', () => {
  it('一个人加 solo，视角图加 pov，多人都不加', () => {
    const lead = (value: Record<string, unknown>) =>
      assemblePrompt(output(value), DEFAULT_CHAT_IMAGE_CONFIG).prompt.split(', ');
    expect(lead({})).toContain('solo');
    expect(lead({ pov: true })).toContain('pov');
    expect(lead({ people: ['1girl', '1boy'] })).not.toContain('solo');
    expect(lead({ people: ['2girls'] })).not.toContain('solo');
  });

  it('指向未成年的词删掉，负面词里固定带上，运营清空负面词也还在', () => {
    const result = assemblePrompt(
      output({ appearance: ['long hair', 'Little_Girl', 'child', 'childhood friend'] }),
      { ...DEFAULT_CHAT_IMAGE_CONFIG, negative_prompt: '' }
    );
    expect(result.prompt).toContain('long hair');
    expect(result.prompt).toContain('childhood friend');
    expect(result.prompt).not.toMatch(/little girl|\bchild\b/);
    expect(result.negative).toContain('loli, shota, child, underage');
  });

  it('画面里只有男性时排除女性特征，有女性在场就不加', () => {
    const negative = (people: string[]) =>
      assemblePrompt(output({ people }), DEFAULT_CHAT_IMAGE_CONFIG).negative;
    expect(negative(['1boy'])).toContain('1girl, female');
    expect(negative(['1girl'])).not.toContain('1girl, female');
    expect(negative(['1girl', '1boy'])).not.toContain('1girl, female');
  });

  it('校服只在成人尺度里删，普通画面照常保留', () => {
    const outfit = ['school uniform', 'scarf'];
    const plain = assemblePrompt(output({ outfit, rating: 'general' }), DEFAULT_CHAT_IMAGE_CONFIG);
    const adult = assemblePrompt(output({ outfit, rating: 'nsfw' }), DEFAULT_CHAT_IMAGE_CONFIG);
    expect(plain.prompt).toContain('school uniform');
    expect(plain.negative).toContain('nsfw, explicit');
    expect(adult.prompt).not.toContain('school uniform');
    expect(adult.prompt.split(', ')).toContain('adult');
  });

  it('太长时先砍后面的细节，尺度和质量词一定留着', () => {
    const long = (name: string) =>
      Array.from({ length: 12 }, (_, i) => `${name} ${'x'.repeat(60)}${i}`);
    const { prompt } = assemblePrompt(
      output({ appearance: long('hair'), scene: long('room'), light: long('light') }),
      DEFAULT_CHAT_IMAGE_CONFIG
    );
    expect(prompt.length).toBeLessThanOrEqual(1500);
    expect(prompt.startsWith('1girl, solo')).toBe(true);
    expect(prompt.endsWith('sensitive, masterpiece, best quality, amazing quality')).toBe(true);
  });

  it('特写只留脸和上半身，不然镜头会被拉远', () => {
    const slots = {
      outfit: ['blue jeans', 'white shirt', 'apron', 'scarf'],
      action: ['standing', 'head tilt', 'holding book'],
      scene: ['bakery', 'counter', 'bread'],
    };
    const tagsOf = (camera: string[]) =>
      assemblePrompt(output({ ...slots, camera }), DEFAULT_CHAT_IMAGE_CONFIG).prompt.split(', ');
    const close = tagsOf(['close-up', 'upper body', 'straight-on']);
    expect(close).toEqual(
      expect.arrayContaining(['close-up', 'straight-on', 'white shirt', 'head tilt', 'bakery'])
    );
    for (const tag of ['upper body', 'blue jeans', 'standing', 'holding book', 'counter'])
      expect(close).not.toContain(tag);
    expect(tagsOf(['upper body'])).toEqual(
      expect.arrayContaining(['blue jeans', 'standing', 'counter'])
    );
  });

  it('标签总数有上限，每一栏都还在', () => {
    const many = (name: string) => Array.from({ length: 12 }, (_, i) => `${name}${i}`);
    const slots = ['appearance', 'outfit', 'expression', 'action', 'scene', 'camera', 'light'];
    const { prompt } = assemblePrompt(
      output(Object.fromEntries(slots.map((slot) => [slot, many(slot)]))),
      DEFAULT_CHAT_IMAGE_CONFIG
    );
    const details = prompt.split(', ').slice(0, -4);
    expect(details.length).toBeLessThanOrEqual(35);
    for (const slot of slots) expect(details).toContain(`${slot}0`);
  });
});

describe('改画面：在上一张的画面词上改', () => {
  const first = assemblePrompt(
    output({
      pov: true,
      appearance: ['black hair', 'adult'],
      outfit: ['white shirt', 'blue jeans'],
      action: ['sitting', 'holding bowl'],
      scene: ['kitchen', 'table (wood)'],
      camera: ['cowboy shot'],
      rating: 'general',
    }),
    DEFAULT_CHAT_IMAGE_CONFIG
  );
  const previous = { tags: promptTags(first.prompt, 'general'), rating: 'general' as const };
  const change = (value: Record<string, unknown>, from: typeof previous = previous) =>
    assembleEdit(from, EditOutputSchema.parse(value), DEFAULT_CHAT_IMAGE_CONFIG).prompt.split(', ');

  it('同样的内容再画一张时，提示词一字不差', () => {
    const again = assembleEdit(previous, null, DEFAULT_CHAT_IMAGE_CONFIG);
    expect(new Set(again.prompt.split(', '))).toEqual(new Set(first.prompt.split(', ')));
    expect(again.negative).toBe(first.negative);
  });

  it('只动点名的词：新的排最前，拿掉的不见，没提到的都还在', () => {
    const tags = change({ request: ['beach', 'little girl'], remove: ['Kitchen', 'table_(wood)'] });
    expect(tags.slice(0, 3)).toEqual(['1girl', 'pov', 'beach']);
    expect(tags).toEqual(
      expect.arrayContaining(['black hair', 'adult', 'white shirt', 'blue jeans', 'holding bowl'])
    );
    expect(tags.join()).not.toMatch(/kitchen|table|little girl/);
  });

  it('改很多次以后总数不涨，长相不会被挤掉', () => {
    let from = previous;
    for (let round = 0; round < 8; round += 1) {
      const request = Array.from({ length: 10 }, (_, i) => `thing ${round} ${i}`);
      from = { ...from, tags: promptTags(change({ request }, from).join(', '), 'general') };
    }
    expect(from.tags.length).toBeLessThanOrEqual(40);
    expect(from.tags).toEqual(expect.arrayContaining(['1girl', 'black hair', 'thing 7 0']));
  });

  it('景别只留一个；换特写去掉下半身和姿势，上衣留着', () => {
    const full = change({ request: ['full body', 'cowboy shot'] });
    expect(full).toContain('full body');
    expect(full).not.toContain('cowboy shot');
    const close = change({ request: ['close-up'], remove: ['white shirt'] });
    expect(close).toContain('white shirt');
    for (const tag of ['cowboy shot', 'blue jeans', 'sitting', 'holding bowl'])
      expect(close).not.toContain(tag);
  });

  it('什么都没改的结果不算数', () => {
    expect(EditOutputSchema.safeParse({ request: [], remove: [] }).success).toBe(false);
  });

  it('底稿是挑中的那张；没挑就是最新一张，旧图没记从哪来的按先后接上', () => {
    const row = (id: string, custom_text: string | null, base_image_id: string | null = null) => ({
      id,
      base_image_id,
      custom_text,
      prompt: `${id}, general, best`,
      rating: 'general',
      seed: id.charCodeAt(0),
    });
    const drawn = [row('a', null), row('b', '在海边'), row('c', '撑伞')];
    expect(previousImage(drawn, null)).toEqual({
      tags: ['c'],
      rating: 'general',
      seed: 99,
      edits: ['在海边', '撑伞'],
    });
    // 退回 a 另开一支：海边和伞都不在这张图里
    const branched = [...drawn, row('d', '在雪地里', 'a'), row('e', '笑一下', 'd')];
    expect(previousImage(branched, 'e')?.edits).toEqual(['在雪地里', '笑一下']);
    expect(previousImage(branched, 'a')).toMatchObject({ tags: ['a'], edits: [] });
    expect(previousImage(branched, 'b')?.edits).toEqual(['在海边']);
    expect(previousImage([], null)).toBeNull();
    expect(previousImage(drawn, 'gone')).toBeNull();
  });
});

describe('自建卡的完整设定', () => {
  const scene = (systemPrompt: string): ChatImageScene => {
    const { background, presets } = splitCardSettings(systemPrompt);
    const empty = { opening: '', notes: '', persona: '', history: [], user: '' };
    return {
      ...empty,
      customText: null,
      previous: null,
      characterName: '甲',
      card: `背景：${background}`,
      presets,
      reply: '她笑了笑。',
    };
  };

  it('写在长预设后面的年龄和长相，判断和写画面词都读得到', () => {
    const material = scene(
      `## 预设\n\n${'文风要求。'.repeat(6000)}\n\n## 背景\n\n年龄三十二岁，黑色长发`
    );
    expect(gateMessage(material)).toContain('年龄三十二岁');
    expect(gateMessage(material)).toContain('文风要求');
    expect(writerMessage(material)).toContain('黑色长发');
    expect(writerMessage(material)).not.toContain('文风要求');
  });

  it('没有背景标题的卡整段都算设定', () => {
    expect(splitCardSettings('年龄三十二岁')).toEqual({ background: '年龄三十二岁', presets: '' });
  });
});
