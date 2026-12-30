// @vitest-environment jsdom
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LOBBY_PRIMARY_CATEGORIES } from '@/lib/lobby-categories';

import { LobbyBackToTop, LOBBY_BACK_TO_TOP_THRESHOLD } from './lobby-back-to-top';
import { LobbyCategoryBar } from './lobby-category-bar';

vi.mock('@/lib/telegram', () => ({
  useTelegramBackButton: () => {},
}));

const policy = vi.hoisted(() => ({ continuations: true }));
vi.mock('@/lib/policy/use-feature', () => ({
  useFeature: () => ({ enabled: policy.continuations }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function mount(element: React.ReactElement): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(element);
  });
}

afterEach(() => {
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
  document.body.innerHTML = '';
  policy.continuations = true;
  vi.restoreAllMocks();
});

function findButtonByTextOrLabel(target: string): HTMLButtonElement {
  const buttons = [...document.body.querySelectorAll('button')];
  const hit = buttons.find(
    (btn) => btn.getAttribute('aria-label') === target || btn.textContent?.trim() === target
  );
  if (!hit) throw new Error(`Button not found: ${target}`);
  return hit;
}

describe('LobbyCategoryBar & LobbyBackToTop', () => {
  it('「续章」紧跟在「全部」后面，收起和展开都有；功能关掉时不出现', () => {
    const changes: Array<string | null> = [];
    const bar = <LobbyCategoryBar category={null} onChange={(id) => changes.push(id)} />;
    const labels = () =>
      [...document.body.querySelectorAll('button')].map((button) => button.textContent?.trim());
    mount(bar);
    expect(labels().slice(0, 2)).toEqual(['全部', '续章']);
    act(() => findButtonByTextOrLabel('展开全部分类').click());
    expect(labels().slice(1, 3)).toEqual(['全部', '续章']);
    act(() => findButtonByTextOrLabel('续章').click());
    expect(changes).toEqual(['continuation']);

    policy.continuations = false;
    act(() => root!.render(<LobbyCategoryBar category={null} onChange={() => {}} />));
    expect(labels()).not.toContain('续章');
  });

  it('expands in place to wrap all primary tags without horizontal scroll and pins selected secondary tag', () => {
    const changes: Array<string | null> = [];
    function Harness() {
      const [cat, setCat] = useState<string | null>(null);
      return (
        <LobbyCategoryBar
          category={cat}
          onChange={(next) => {
            changes.push(next);
            setCat(next);
          }}
        />
      );
    }

    mount(<Harness />);
    expect(document.body.querySelector('[aria-label="角色分类"]')).not.toBeNull();
    expect(findButtonByTextOrLabel('全部').getAttribute('aria-pressed')).toBe('true');

    // Expand full panel: horizontal scroll container disappears and all 14 primary tags + secondary tags wrap in place
    act(() => {
      findButtonByTextOrLabel('展开全部分类').click();
    });

    const panel = document.body.querySelector('[aria-label="全部分类面板"]');
    expect(panel).not.toBeNull();
    expect(document.body.querySelector('[aria-label="角色分类"]')).toBeNull();
    expect(panel?.querySelector('.overflow-x-auto')).toBeNull();

    for (const item of LOBBY_PRIMARY_CATEGORIES) {
      expect(findButtonByTextOrLabel(item.label)).toBeDefined();
    }

    // Pick a secondary tag ("黑丝") -> panel collapses and pins "黑丝" chip next to "全部"
    act(() => {
      findButtonByTextOrLabel('黑丝').click();
    });

    expect(document.body.querySelector('[aria-label="全部分类面板"]')).toBeNull();
    expect(changes.at(-1)).toBe('heisi');
    const pinnedBtn = findButtonByTextOrLabel('取消分类 黑丝');
    expect(pinnedBtn.getAttribute('aria-pressed')).toBe('true');

    // Clicking pinned secondary chip clears back to "全部"
    act(() => {
      pinnedBtn.click();
    });
    expect(changes.at(-1)).toBeNull();

    // Tapping a primary chip selects it, tapping it again deselects back to null
    act(() => {
      findButtonByTextOrLabel('调教').click();
    });
    expect(changes.at(-1)).toBe('tiaojiao');
    act(() => {
      findButtonByTextOrLabel('调教').click();
    });
    expect(changes.at(-1)).toBeNull();
  });

  it('shows LobbyBackToTop only after scrolling past threshold and scrolls back to top', () => {
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    Object.defineProperty(window, 'scrollY', { value: 0, writable: true, configurable: true });
    Object.defineProperty(window, 'innerHeight', {
      value: 720,
      writable: true,
      configurable: true,
    });

    mount(<LobbyBackToTop />);
    expect(document.body.querySelector('[aria-label="回到顶部"]')).toBeNull();

    act(() => {
      Object.defineProperty(window, 'scrollY', {
        value: LOBBY_BACK_TO_TOP_THRESHOLD + 80,
        writable: true,
        configurable: true,
      });
      window.dispatchEvent(new Event('scroll'));
    });

    const btn = findButtonByTextOrLabel('回到顶部');
    expect(btn).toBeDefined();

    act(() => {
      btn.click();
    });
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'smooth' });
  });
});
