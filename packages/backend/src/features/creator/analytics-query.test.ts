import { describe, expect, it } from 'vitest';
import { CreatorAnalyticsQuerySchema } from '@miniapp/shared';
import { buildCreatorAnalyticsQuery } from './analytics-query.js';

const OWNER = '75000000-0000-4000-8000-000000000001';
const CARD = '75000000-0000-4000-8000-000000000011';
const FIXED_NOW = new Date('2026-12-21T06:00:00Z');

function sqlOf(input: Record<string, unknown>) {
  return buildCreatorAnalyticsQuery(OWNER, CreatorAnalyticsQuerySchema.parse(input), FIXED_NOW);
}

describe('buildCreatorAnalyticsQuery CTE pruning and window pushdown', () => {
  it('section=characters only scans owned characters without touching hot tables', () => {
    const q = sqlOf({ section: 'characters', period: '7d' });
    expect(q.text).toContain('WITH owned AS MATERIALIZED');
    expect(q.text).not.toContain('experience.chat_history');
    expect(q.text).not.toContain('billing.character_creator_rewards');
    expect(q.text).not.toContain('features.character_comments');
    expect(q.text).not.toContain('features.character_likes');
    expect(q.text).not.toContain('features.character_favorites');
    expect(q.text).toContain('AS allowed');
  });

  it('section=feedback only scans owned/scoped/comments', () => {
    const q = sqlOf({ section: 'feedback', period: '30d', character_id: CARD });
    expect(q.text).toContain('features.character_comments');
    expect(q.text).not.toContain('experience.chat_history');
    expect(q.text).not.toContain('billing.character_creator_rewards');
    expect(q.text).toContain('AS allowed');
  });

  it('section=rewards only scans owned/rewards and pushes time window to both branches', () => {
    const q = sqlOf({ section: 'rewards', period: '7d' });
    expect(q.text).toContain('billing.character_creator_rewards');
    expect(q.text).not.toContain('experience.chat_history');
    expect(q.text).not.toContain('features.character_comments');
    expect(q.text).toMatch(/r\.created_at>=.*::timestamptz AND r\.created_at</);
    expect(q.text).toMatch(/r\.reversed_at>=.*::timestamptz AND r\.reversed_at</);
    expect(q.text).toContain('AS allowed');
  });

  it('section=works prunes feedback/likes/favorites while pushing chat_history lower bound', () => {
    const q = sqlOf({ section: 'works', period: '7d' });
    expect(q.text).toContain('experience.chat_history');
    expect(q.text).toContain('billing.character_creator_rewards');
    expect(q.text).toContain('work_stats');
    expect(q.text).not.toContain('features.character_comments');
    expect(q.text).not.toContain('features.character_likes');
    expect(q.text).not.toContain('features.character_favorites');
    expect(q.text).toContain('NOT EXISTS');
    expect(q.text).toMatch(/h\.created_at>=.*::timestamptz/);
    expect(q.text).toMatch(/p\.character_id=h\.character_id AND p\.user_id=h\.user_id/);
  });

  it('section=overview period=30d pushes bounds to turns and rewards and computes todayEarned from period_rewards', () => {
    const q = sqlOf({ section: 'overview', period: '30d' });
    expect(q.text).toContain('experience.chat_history');
    expect(q.text).toContain('billing.character_creator_rewards');
    expect(q.text).toContain('features.character_comments');
    expect(q.text).toContain('features.character_likes');
    expect(q.text).toContain('features.character_favorites');
    expect(q.text).toContain('NOT EXISTS');
    expect(q.text).toMatch(/todayEarned.*FROM period_rewards/s);
    expect(q.text).toContain('AS allowed');
  });

  it('period=all omits lower-bound filters, NOT EXISTS seek, and redundant period_turns materialization', () => {
    const q = sqlOf({ section: 'overview', period: 'all' });
    expect(q.text).not.toContain('NOT EXISTS');
    expect(q.text).not.toContain('period_turns AS MATERIALIZED');
    expect(q.text).toContain('sum(rounds) FROM player_card');
    expect(q.text).not.toMatch(/h\.created_at>=/);
    expect(q.text).not.toMatch(/r\.created_at>=/);
    expect(q.text).not.toMatch(/r\.reversed_at>=/);
    expect(q.text).toContain('AS allowed');
  });
});
