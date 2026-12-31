import { beforeEach, describe, expect, it, vi } from 'vitest';

const telemetry = vi.hoisted(() => ({
  enabled: true,
  measurement: vi.fn(),
  event: vi.fn(),
}));
vi.mock('./grafana', () => ({
  isEngineeringTelemetryEnabled: () => telemetry.enabled,
  recordEngineeringMeasurement: telemetry.measurement,
  recordEngineeringEvent: telemetry.event,
}));

import {
  apiRouteGroup,
  recordApiAttempt,
  recordApiTotal,
  shouldObserveApiTiming,
} from './api-timing';

describe('API engineering timing projection', () => {
  beforeEach(() => {
    telemetry.enabled = true;
    telemetry.measurement.mockClear();
    telemetry.event.mockClear();
  });

  it('exports finite groups, never IDs, query strings or arbitrary URLs', () => {
    expect(apiRouteGroup('/api/image-plaza/works/short-id?token=secret')).toBe(
      'image_plaza_detail'
    );
    expect(apiRouteGroup('/api/v1/conversations/id/messages?secret=yes')).toBe('conversation_turn');
    expect(apiRouteGroup('/api/lobby-characters?sort=latest')).toBe('lobby_characters');
    expect(apiRouteGroup('/api/lobby-characters/cards?ids=x')).toBe('lobby_characters');
    expect(apiRouteGroup('/api/characters/directory?sort=daily')).toBe('lobby_characters');
    expect(apiRouteGroup('/api/v1/conversations/groups?offset=0&summary=1')).toBe(
      'conversation_groups'
    );
    expect(apiRouteGroup('/api/v1/conversations/session-id')).toBe('conversation_detail');
    expect(apiRouteGroup('/api/characters/latest-badge')).toBe('character_activity');
    expect(apiRouteGroup('/api/characters/latest-seen')).toBe('character_activity');
    expect(apiRouteGroup('/api/characters/social')).toBe('character_social');
    expect(apiRouteGroup('/api/characters/card/social')).toBe('character_social');
    expect(apiRouteGroup('/api/characters/recommendation')).toBe('character_recommendation');
    expect(apiRouteGroup('/api/creator/analytics')).toBe('creator');
    expect(apiRouteGroup('/api/creators/author/characters')).toBe('creator_public');
    expect(apiRouteGroup('/api/character-wishes/wish/responses')).toBe('character_wishes');
    expect(apiRouteGroup('/api/favorites/ids')).toBe('favorites');
    expect(apiRouteGroup('/api/unknown/private-user')).toBe('other');
    expect(apiRouteGroup('https://private.example/api/characters')).toBe('other');
  });

  it('does not observe diagnostic uploads or allocate when disabled', () => {
    expect(shouldObserveApiTiming('/api/telemetry/usage-time')).toBe(false);
    expect(shouldObserveApiTiming('/api/characters')).toBe(true);
    telemetry.enabled = false;
    expect(shouldObserveApiTiming('/api/characters')).toBe(false);
  });

  it('measures queue, headers and body from the same attempt, without request identity', () => {
    recordApiAttempt(
      '/api/image-plaza/works/short-id?token=secret',
      'GET',
      {
        requestId: 'never-export-this',
        queuedAt: 100,
        dispatchedAt: 400,
        headersAt: 900,
        endedAt: 2000,
        status: 200,
        upstreamMs: 420,
        outcome: 'ok',
      },
      1
    );
    expect(telemetry.measurement.mock.calls.map(([name, duration]) => [name, duration])).toEqual([
      ['api.queue', 300],
      ['api.headers', 500],
      ['api.body', 1100],
      ['api.upstream', 420],
    ]);
    expect(telemetry.measurement.mock.calls[0]?.[2]).toEqual({
      api_route: 'image_plaza_detail',
      method: 'GET',
      status_class: '2xx',
      outcome: 'ok',
      attempt: 1,
      source_measurement_version: 'api_attempt_v1',
    });
    expect(JSON.stringify(telemetry.measurement.mock.calls)).not.toMatch(
      /short-id|secret|never-export/
    );
  });

  it('queued cancellation is terminal but never fabricated as server/header/body time', () => {
    const timing = { requestId: 'x', queuedAt: 100, endedAt: 500, outcome: 'aborted' as const };
    recordApiAttempt('/api/characters', 'GET', timing, 1);
    expect(telemetry.measurement).not.toHaveBeenCalled();
    vi.spyOn(performance, 'now').mockReturnValue(500);
    recordApiTotal('/api/characters', 'GET', 100, timing, 1);
    expect(telemetry.measurement).toHaveBeenCalledWith(
      'api.total',
      400,
      expect.objectContaining({
        outcome: 'aborted',
        attempts: 1,
        status_class: 'network',
      })
    );
    expect(telemetry.event).toHaveBeenCalledOnce();
    vi.restoreAllMocks();
  });
});
