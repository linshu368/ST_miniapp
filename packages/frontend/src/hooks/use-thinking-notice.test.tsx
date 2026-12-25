// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { THINKING_ALWAYS_ON_NOTICE, useThinkingNotice } from './use-thinking-notice';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let current: ReturnType<typeof useThinkingNotice>;
function Probe({ turnedOff }: { turnedOff: boolean }) {
  current = useThinkingNotice('m', turnedOff);
  return null;
}
const show = (turnedOff: boolean) => act(() => root.render(createElement(Probe, { turnedOff })));

beforeEach(() => {
  root = createRoot(document.createElement('div'));
});
afterEach(() => act(() => root.unmount()));

describe('useThinkingNotice', () => {
  it('用户自己关了、模型照样思考：提示', () => {
    show(true);
    act(() => current.onThinkingIgnored('m'));
    expect(current.notice).toBe(THINKING_ALWAYS_ON_NOTICE);
  });

  it('没碰过开关：收到思考不提示；之后自己点关才提示', () => {
    show(false);
    act(() => current.onThinkingIgnored('m'));
    expect(current.notice).toBeNull();
    act(() => current.onThinkingToggled(true));
    expect(current.notice).toBeNull();
    act(() => current.onThinkingToggled(false));
    expect(current.notice).toBe(THINKING_ALWAYS_ON_NOTICE);
  });
});
