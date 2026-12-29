// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GetModelCatalogData } from '@miniapp/shared';
import { useModelThinking } from './use-model-thinking';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const catalog = (selected: string) =>
  ({
    selected_model_id: selected,
    catalog: { tiers: [{ models: [{ id: 'slow', thinking_default_off: true }, { id: 'usual' }] }] },
  }) as unknown as GetModelCatalogData;

let root: Root;
let values: Map<string, string>;
let current: ReturnType<typeof useModelThinking>;
const changeShared = vi.fn();

function Probe(props: { scope: string; data?: GetModelCatalogData; shared: boolean }) {
  current = useModelThinking(props.scope, props.data, {
    thinkingEnabled: props.shared,
    changeThinkingEnabled: changeShared,
  });
  return null;
}
const show = (data: GetModelCatalogData | undefined, shared = true, scope = 'u1') =>
  act(() => root.render(createElement(Probe, { scope, data, shared })));
const reopen = () => {
  act(() => root.unmount());
  root = createRoot(document.createElement('div'));
};

beforeEach(() => {
  values = new Map();
  changeShared.mockClear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  });
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

describe('useModelThinking', () => {
  it('默认关思考的模型：全局开着也是关；点开后记住，且不改全局和其他用户', () => {
    values.set('st.chat.thinking.v1:u1', 'on');
    show(catalog('slow'));
    expect(current.enabled).toBe(false);

    act(() => current.changeEnabled(true));
    expect(current.enabled).toBe(true);
    expect(changeShared).not.toHaveBeenCalled();
    expect(values.get('st.chat.thinking.v1:u1')).toBe('on');

    reopen();
    show(catalog('slow'));
    expect(current.enabled).toBe(true);
    show(catalog('slow'), true, 'u2');
    expect(current.enabled).toBe(false);
    show(catalog('slow'));
    act(() => current.changeEnabled(false));
    expect(current.enabled).toBe(false);
  });

  it('畅聊模型标了默认关思考时同样默认关', () => {
    const free = {
      ...catalog('free-lite'),
      free_zone: { models: [{ id: 'free-lite', thinking_default_off: true }] },
    } as unknown as GetModelCatalogData;
    show(free);
    expect(current.enabled).toBe(false);
    act(() => current.changeEnabled(true));
    expect(current.enabled).toBe(true);
    expect(changeShared).not.toHaveBeenCalled();
  });

  it('turnedOff 只认用户自己点关：默认关、没碰过的不算', () => {
    show(catalog('slow'));
    expect(current).toMatchObject({ enabled: false, turnedOff: false });
    act(() => current.changeEnabled(true));
    expect(current.turnedOff).toBe(false);
    act(() => current.changeEnabled(false));
    expect(current.turnedOff).toBe(true);
    reopen();
    show(catalog('slow'));
    expect(current.turnedOff).toBe(true);
    show(catalog('usual'));
    expect(current.turnedOff).toBe(false);
    show(catalog('usual'), false);
    expect(current.turnedOff).toBe(true);
  });

  it('其他模型、目录还没回来时沿用全局开关', () => {
    show(catalog('usual'));
    expect(current.enabled).toBe(true);
    act(() => current.changeEnabled(false));
    expect(changeShared).toHaveBeenCalledWith(false);
    show(undefined, false);
    expect(current.enabled).toBe(false);
  });

  it('存不进本地存储时，本页点的开关仍然生效', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('blocked');
      },
    });
    show(catalog('slow'));
    act(() => current.changeEnabled(true));
    expect(current.enabled).toBe(true);
  });
});
