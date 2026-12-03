'use client';

import type { ReactNode } from 'react';
import type { FeatureId } from '@miniapp/shared';
import { useFeature } from './use-feature';

/** 声明式功能按钮/模块门控：仅在目标 Feature 为 enabled 时渲染子节点。 */
export function FeatureGate({
  id,
  fallback = null,
  children,
}: {
  id: FeatureId;
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const { enabled } = useFeature(id);
  return enabled ? <>{children}</> : <>{fallback}</>;
}
