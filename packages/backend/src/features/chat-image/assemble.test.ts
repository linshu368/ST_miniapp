import { describe, expect, it } from 'vitest';
import { DEFAULT_CHAT_IMAGE_CONFIG } from '@miniapp/shared';
import { assemblePrompt, containsBlockedWord, WriterOutputSchema } from './assemble.js';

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
});
