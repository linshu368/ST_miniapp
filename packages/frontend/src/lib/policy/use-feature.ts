'use client';

import type { FeatureDecision, FeatureId } from '@miniapp/shared';
import { useEffectivePolicy } from './use-effective-policy';

export interface EffectiveFeature extends FeatureDecision {
  enabled: boolean;
  visible: boolean;
  isLoading: boolean;
}

export function useFeature(id: FeatureId): EffectiveFeature {
  const { policy, isPending } = useEffectivePolicy();
  const decision = policy.features[id];
  return {
    ...decision,
    enabled: decision.state === 'enabled',
    visible: decision.state !== 'hidden',
    isLoading: isPending,
  };
}
