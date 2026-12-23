import vm from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderReturnTelemetryScript } from './payment-return-telemetry-script.js';

function createEnv() {
  const docListeners: Record<string, Array<() => void>> = {};
  const clickListeners: Array<() => void> = [];
  const document = {
    hidden: false,
    visibilityState: 'visible',
    addEventListener: (event: string, fn: () => void) => {
      (docListeners[event] ??= []).push(fn);
    },
    querySelectorAll: () => [
      { addEventListener: (_e: string, fn: () => void) => clickListeners.push(fn) },
    ],
  };
  const window = {
    location: { search: '' },
    performance: { now: () => 420, getEntriesByType: () => [] },
    addEventListener: vi.fn(),
  };
  const sendBeacon = vi.fn((_url: string, _payload: string) => true);
  const context = vm.createContext({
    document,
    window,
    navigator: { sendBeacon },
    Date,
    JSON,
    Math,
    setTimeout,
  });
  const beacons = () =>
    sendBeacon.mock.calls.map((call) => JSON.parse(String(call[1])) as Record<string, unknown>);
  const hide = () => {
    document.hidden = true;
    document.visibilityState = 'hidden';
    (docListeners.visibilitychange ?? []).forEach((fn) => fn());
  };
  return { context, beacons, hide, clickListeners };
}

describe('renderReturnTelemetryScript', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders nothing without a telemetry ticket', () => {
    expect(renderReturnTelemetryScript(undefined)).toBe('');
  });

  it('reports return_load then succeeded once when the page is left', () => {
    const env = createEnv();
    const script = renderReturnTelemetryScript({ token: 'r1_abc.sig', launchMode: 'return_tg' });
    vm.runInContext(script, env.context);
    vi.advanceTimersByTime(500);
    env.hide();
    env.hide();
    vi.advanceTimersByTime(3000);
    expect(env.beacons()).toEqual([
      expect.objectContaining({
        t: 'r1_abc.sig',
        stage: 'return_load',
        outcome: 'succeeded',
        duration_ms: 420,
        launch_mode: 'return_tg',
      }),
      expect.objectContaining({ stage: 'return_launch', outcome: 'succeeded', duration_ms: 500 }),
    ]);
  });

  it('reports stalled after 3s in foreground and manual_tap on button click', () => {
    const env = createEnv();
    vm.runInContext(
      renderReturnTelemetryScript({ token: 'r1_x', launchMode: 'return_android' }),
      env.context
    );
    vi.advanceTimersByTime(3000);
    env.clickListeners.forEach((fn) => fn());
    expect(env.beacons().map((b) => `${String(b.stage)}:${String(b.outcome)}`)).toEqual([
      'return_load:succeeded',
      'return_launch:stalled',
      'return_launch:manual_tap',
    ]);
  });

  it('escapes the embedded ticket so it cannot close the script tag', () => {
    const script = renderReturnTelemetryScript({ token: '</script><b>', launchMode: 'return_web' });
    expect(script).not.toContain('</script>');
  });
});
