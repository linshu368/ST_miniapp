import { describe, expect, it } from 'vitest';
import { EditableModelCatalogSchema } from './configSchemas.js';

describe('EditableModelCatalogSchema 只有 CLI 能写的字段', () => {
  it('后台或 CLI 读写目录时保留 key_slot 和默认关思考，不被 zod 剥掉', () => {
    const parsed = EditableModelCatalogSchema.parse({
      default_model_id: 'm1',
      tiers: [
        {
          tier: 'light',
          label: 'L',
          color: '#ffffff',
          cost_hint: 'c',
          sort_order: 0,
          models: [
            {
              id: 'm1',
              provider: 'apipaths',
              provider_model_id: 'gemini-3.7-flash',
              openrouter_model_id: 'gemini-3.7-flash',
              display_name: 'G',
              tagline: 't',
              key_slot: 'secondary',
              thinking_default_off: true,
              enabled: true,
              sort_order: 0,
            },
          ],
        },
      ],
      free_zone_models: [
        {
          id: 'free-apipaths-gemini-3-7-flash',
          provider: 'apipaths',
          provider_model_id: 'gemini-3.7-flash',
          display_name: 'G',
          family: 'gemini',
          key_slot: 'secondary',
        },
        {
          id: 'free-apipaths-gemini-3-1-flash-lite',
          provider: 'apipaths',
          provider_model_id: 'gemini-3.1-flash-lite',
          display_name: 'L',
          family: 'gemini',
          key_slot_buckets: ['default', 'secondary'],
        },
      ],
    });
    expect(parsed.tiers[0]?.models[0]?.key_slot).toBe('secondary');
    expect(parsed.tiers[0]?.models[0]?.thinking_default_off).toBe(true);
    expect(parsed.free_zone_models[0]?.key_slot).toBe('secondary');
    expect(parsed.free_zone_models[1]?.key_slot_buckets).toEqual(['default', 'secondary']);
  });
});
