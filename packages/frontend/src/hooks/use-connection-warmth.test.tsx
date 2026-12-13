// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const apiWarm = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/connection-warmth', () => ({ warmApiConnection: apiWarm }));
import { useApiConnectionWarmth } from './use-connection-warmth';
import { useChatContentPainted } from './use-chat-content-ready';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let visibility: DocumentVisibilityState;

function Probe() {
  useApiConnectionWarmth();
  return null;
}
const warm = apiWarm;

beforeEach(() => {
  vi.useFakeTimers();
  apiWarm.mockClear();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  root = createRoot(document.createElement('div'));
  act(() => root.render(createElement(Probe)));
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('warms on mount and every 45s while the page is visible', () => {
  expect(warm).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(135_000);
  expect(warm).toHaveBeenCalledTimes(4);
});

it('does not warm a hidden page, and re-warms as soon as it becomes visible', () => {
  visibility = 'hidden';
  vi.advanceTimersByTime(90_000);
  expect(warm).toHaveBeenCalledTimes(1);
  visibility = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
  expect(warm).toHaveBeenCalledTimes(2);
});

it('stops the heartbeat after 5 minutes without activity, and resumes on a touch', () => {
  vi.advanceTimersByTime(5 * 60_000);
  const calls = warm.mock.calls.length;
  vi.advanceTimersByTime(90_000);
  expect(warm).toHaveBeenCalledTimes(calls);
  window.dispatchEvent(new Event('pointerdown'));
  expect(warm).toHaveBeenCalledTimes(calls + 1);
});

it('stops warming once the page unmounts', () => {
  act(() => root.unmount());
  root = createRoot(document.createElement('div'));
  vi.advanceTimersByTime(90_000);
  expect(warm).toHaveBeenCalledTimes(1);
});

function ChatProbe({ session, ready }: { session: string; ready: boolean }) {
  useApiConnectionWarmth(useChatContentPainted(session, ready));
  return null;
}
it('waits for the current chat content to paint and closes the gate on rapid session changes', () => {
  const frames = new Map<number, FrameRequestCallback>();
  let next = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++next, callback);
    return next;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const frame = () =>
    act(() => {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback(performance.now()));
    });
  const render = (session: string, ready = true) =>
    act(() => root.render(createElement(ChatProbe, { session, ready })));
  try {
    render('a', false);
    apiWarm.mockClear(); // the generic Probe from beforeEach warmed once on mount
    vi.advanceTimersByTime(45000);
    expect(apiWarm).not.toHaveBeenCalled();
    render('a');
    frame();
    expect(apiWarm).not.toHaveBeenCalled();
    frame();
    expect(apiWarm).toHaveBeenCalledTimes(1);
    render('b');
    render('a');
    expect(frames.size).toBe(1);
    frame();
    expect(apiWarm).toHaveBeenCalledTimes(1);
    frame();
    expect(apiWarm).toHaveBeenCalledTimes(2);
    render('a', false);
    vi.advanceTimersByTime(90000);
    expect(apiWarm).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});
