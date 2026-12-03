import * as Sentry from '@sentry/nextjs';
import { markPageNavigationStart } from '@/lib/perf/page-tracker';
export { isSentryEnabled } from '@/lib/sentry/initialize';

export const onRouterTransitionStart: typeof Sentry.captureRouterTransitionStart = (...args) => {
  markPageNavigationStart(args[0]);
  Sentry.captureRouterTransitionStart(...args);
};
