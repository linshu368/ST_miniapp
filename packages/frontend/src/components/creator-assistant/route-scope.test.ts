import { describe, expect, it } from 'vitest';
import { resolveCreatorAssistantPage, resolveManualRelativePath } from './route-scope';

describe('creator-assistant route scope & path resolver', () => {
  it('enables assistant only on character card creator routes', () => {
    expect(resolveCreatorAssistantPage('/creation')).toBe('creation_hub');
    expect(resolveCreatorAssistantPage('/creation/characters/new')).toBe('editor_new');
    expect(resolveCreatorAssistantPage('/creation/characters/abc-123/edit')).toBe('editor_edit');
    expect(resolveCreatorAssistantPage('/creation/data')).toBe('analytics');
    expect(resolveCreatorAssistantPage('/chat/abc-123/test')).toBe('test_chat');
    expect(resolveCreatorAssistantPage('/wishes')).toBe('wishes');
    expect(resolveCreatorAssistantPage('/wishes/wish-1')).toBe('wishes');
    expect(
      resolveCreatorAssistantPage(
        '/create/studio/conv-1',
        '/creation/characters/123e4567-e89b-12d3-a456-426614174000/edit'
      )
    ).toBe('cover_studio');
  });

  it('hides assistant on non-creator pages and regular image studio', () => {
    expect(resolveCreatorAssistantPage('/characters')).toBeNull();
    expect(resolveCreatorAssistantPage('/chats')).toBeNull();
    expect(resolveCreatorAssistantPage('/chat/abc-123')).toBeNull();
    expect(resolveCreatorAssistantPage('/creators/author-1')).toBeNull();
    expect(resolveCreatorAssistantPage('/create')).toBeNull();
    expect(resolveCreatorAssistantPage('/create/studio/conv-1')).toBeNull();
    expect(resolveCreatorAssistantPage('/create/studio/conv-1', 'https://evil.test')).toBeNull();
    expect(resolveCreatorAssistantPage('/vip')).toBeNull();
    expect(resolveCreatorAssistantPage('/profile')).toBeNull();
    expect(resolveCreatorAssistantPage('/profile/support')).toBeNull();
    expect(resolveCreatorAssistantPage('/novels')).toBeNull();
  });

  it('resolves relative manual markdown and asset paths cleanly', () => {
    expect(
      resolveManualRelativePath(
        '03-background-and-preset/index.md',
        './preset-and-jailbreak.md#world-causality'
      )
    ).toBe('03-background-and-preset/preset-and-jailbreak.md');
    expect(
      resolveManualRelativePath(
        '03-background-and-preset/index.md',
        '../assets/08-background-preset-engine.svg'
      )
    ).toBe('assets/08-background-preset-engine.svg');
    expect(resolveManualRelativePath('README.md', './01-getting-started/index.md')).toBe(
      '01-getting-started/index.md'
    );
    expect(resolveManualRelativePath('README.md', '../../etc/passwd')).toBeNull();
  });
});
