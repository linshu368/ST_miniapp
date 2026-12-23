import { describe, expect, it } from 'vitest';
import { DEFAULT_CHAT_IMAGE_CONFIG } from '@miniapp/shared';
import {
  assemblePrompt,
  containsBlockedWord,
  keptTagRatio,
  WriterOutputSchema,
} from './assemble.js';
import { gateMessage, writerMessage, type ChatImageScene } from './prompts.js';
import { splitCardSettings } from './scene.js';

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

  it('按整词认：改写后的整段英文也能查出来', () => {
    expect(containsBlockedWord('A portrait of a young girl, smiling')).toBe(true);
    expect(containsBlockedWord('a kidnapped knight in childlike wonder')).toBe(false);
  });

  it('标签总数压在改写模型吃得下的范围内，每一栏都还在', () => {
    const many = (name: string) => Array.from({ length: 12 }, (_, i) => `${name}${i}`);
    const slots = ['appearance', 'outfit', 'expression', 'action', 'scene', 'camera', 'light'];
    const { prompt } = assemblePrompt(
      output(Object.fromEntries(slots.map((slot) => [slot, many(slot)]))),
      DEFAULT_CHAT_IMAGE_CONFIG
    );
    const details = prompt.split(', ').slice(0, -4);
    expect(details.length).toBeLessThanOrEqual(24);
    for (const slot of slots) expect(details).toContain(`${slot}0`);
  });

  it('改写后留下多少标签：下划线写法算留下，丢掉的不算', () => {
    expect(keptTagRatio('close-up, black hair, window, rain', 'close_up, black_hair_low')).toBe(
      0.5
    );
  });
});

describe('自建卡的完整设定', () => {
  const scene = (systemPrompt: string): ChatImageScene => {
    const { background, presets } = splitCardSettings(systemPrompt);
    const empty = { opening: '', notes: '', persona: '', history: [], user: '', customText: null };
    return {
      ...empty,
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
