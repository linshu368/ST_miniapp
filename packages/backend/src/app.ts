import type { HealthData } from '@miniapp/shared';
import { ok } from '@miniapp/shared';
import Fastify, {
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyServerOptions,
} from 'fastify';
import {
  startGenerationBackgroundJobs,
  stopGenerationBackgroundJobs,
} from './features/generation/background-jobs.js';
import { startChatHistorySyncJob, stopChatHistorySyncJob } from './features/generation/index.js';
import { loadListedChatModels } from './features/generation/listed-chat-models.js';
import {
  startImagePlazaGenerationJob,
  stopImagePlazaGenerationJob,
} from './features/image-plaza/job.js';
import {
  startVideoPlazaGenerationJob,
  stopVideoPlazaGenerationJob,
} from './features/image-plaza/video-job.js';
import { startStoryMemoryJob, stopStoryMemoryJob } from './features/story-memory/worker.js';
import { shutdownTextPostprocessValidation } from './features/text-postprocess/validate-pool.js';
import { registerCors } from './lib/cors.js';
import adminModelProviderRoutes from './routes/admin-model-providers.js';
import {
  observeListedChatModels,
  startEngineeringTelemetry,
} from './lib/engineering-observability.js';
import {
  startLobbyRankingRefreshJob,
  stopLobbyRankingRefreshJob,
} from './lib/lobby-ranking-refresh-job.js';
// [EXP: 2026-12-10-bot-silence-recall]
import {
  startBotSilenceRecallJob,
  stopBotSilenceRecallJob,
} from './features/growth/bot-silence-recall-job.js';
import { startVipRenewalDmJob, stopVipRenewalDmJob } from './features/vip/renewal-dm-job.js';
import {
  startBioLinkDailyScanJob,
  stopBioLinkDailyScanJob,
} from './features/bio-link/daily-scan-job.js';
import { fastifyLoggerOptions } from './lib/logger.js';
import { registerRequestPerf, startRuntimeMetrics } from './lib/perf-metrics.js';
import { bindRequestSentryContext } from './lib/sentry.js';
import { config } from './platform/config.js';
import { startLogAlerts } from './platform/observability/alert-runtime.js';
import { requestId } from './platform/observability/context.js';
import { registerHttpObservation } from './platform/observability/http.js';
import { observation } from './platform/observability/runtime.js';
import { getProductAuthConfig } from './platform/runtime-config.js';
import adminCliSessionRoutes from './routes/admin-cli-session.js';
import adminFeedbackCampaignRoutes from './routes/admin-feedback-campaigns.js';
import adminFreeZoneRoutes from './routes/admin-free-zone.js';
import adminAdvancedCardRoutes from './routes/admin-advanced-cards.js';
import adminContinuationRoutes from './routes/admin-continuations.js';
import adminStatusBarRoutes from './routes/admin-status-bar.js';
import adminSupabaseProxyRoutes from './routes/admin-supabase-proxy.js';
import alertRoutes from './routes/alerts.js';
import botRoutes from './routes/bot.js';
import characterSocialRoutes from './routes/character-social.js';
import characterReportRoutes from './routes/character-report.js';
import characterReportTakedownRoutes from './routes/character-report-takedown.js';
import characterWishRoutes from './routes/character-wishes.js';
import characterRoutes from './routes/characters.js';
import chatFeedbackRoutes from './routes/chat-feedback.js';
import communityRoutes from './routes/community.js';
import conversationRoutes from './routes/conversations.js';
import customReplyStyleRoutes from './routes/custom-reply-styles.js';
import creatorAnalyticsRoutes from './routes/creator-analytics.js';
import creatorAssistantRoutes from './routes/creator-assistant.js';
import playerAssistantRoutes from './routes/player-assistant.js';
import creatorCharacterRoutes from './routes/creator-characters.js';
import advancedCardRoutes from './routes/advanced-cards.js';
import advancedCardAssistRoutes from './routes/advanced-card-assist.js';
import advancedChatRoutes from './routes/advanced-chat.js';
import cardModRoutes from './routes/card-mods.js';
import creatorToolsRoutes from './routes/creator-tools.js';
import novelRoutes from './routes/novels.js';
import favoriteRoutes from './routes/favorites.js';
import characterPersonaRoutes from './routes/character-persona.js';
import continuationRoutes from './routes/continuations.js';
import creatorContinuationRoutes from './routes/creator-continuations.js';
import prosePresetRoutes from './routes/prose-presets.js';
import statusBarRoutes from './routes/status-bar.js';
import creatorStatusBarRoutes from './routes/creator-status-bar.js';
import growthRoutes from './routes/growth.js';
// [EXP: stage3-2026-12-29-exit-card-relay]
import exitCardRelayRoutes from './routes/exit-card-relay.js';
import growthPromptRoutes from './routes/growth-prompts.js';
import bioLinkRoutes from './routes/bio-link.js';
import imagePlazaRoutes from './routes/image-plaza.js';
import inviteRoutes from './routes/invite.js';
import lobbyDirectoryRoutes from './routes/lobby-directory.js';
import lobbyRecommendationRoutes from './routes/lobby-recommendation.js';
import modelsRoutes from './routes/models.js';
import notificationRoutes from './routes/notifications.js';
import feedbackCampaignRoutes from './routes/feedback-campaigns.js';
import paymentRoutes from './routes/payment.js';
import publicCreatorRoutes from './routes/public-creators.js';
import settingsRoutes from './routes/settings.js';
import ageGateRoutes from './routes/age-gate.js';
import supportRoutes from './routes/support.js';
import usageTimeRoutes from './routes/usage-time.js';
import textPostprocessRoutes from './routes/text-postprocess.js';
import vipRoutes from './routes/vip.js';
import voiceRoutes from './routes/voice.js';
import chatImageRoutes from './routes/chat-image.js';
import walletRoutes from './routes/wallet.js';
import productAuthRoutes from './routes/product-auth.js';
import clientPolicyRoutes from './routes/client-policy.js';
import clientUpdateRoutes from './routes/client-update.js';
import { startProductAuthCleanup } from './features/product-auth/cleanup.js';
import { registerErrorFallback } from './lib/error-fallback.js';

export async function buildApp() {
  const stopLogAlerts = startLogAlerts();
  const stopEngineeringTelemetry = startEngineeringTelemetry(config.engineeringTelemetry);
  observeListedChatModels(loadListedChatModels);
  const app = Fastify({
    // Railway 单跳反代注入 X-Forwarded-For；启用 trustProxy 以便限流区分真实终端而非共享网关 IP。
    trustProxy: true,
    logger: fastifyLoggerOptions() as unknown as FastifyServerOptions['logger'],
    disableRequestLogging: true,
    // Accept only a bounded correlation ID; it never authorizes or deduplicates a request.
    genReqId(req) {
      return requestId(req.headers['x-request-id']);
    },
  });

  registerHttpObservation(app, observation);
  app.addHook('onRequest', async (request) => {
    bindRequestSentryContext(request);
  });
  registerRequestPerf(app);
  await registerCors(app, {
    frontendUrl: config.frontendUrl,
    adminPlatformUrl: config.adminPlatformUrl,
    frontendAllowedOrigins: [...config.frontendAllowedOrigins, ...getProductAuthConfig().origins],
    development:
      config.nodeEnv !== 'production' ||
      (config.database.target === 'test' && config.devAuthBypass),
  });

  registerErrorFallback(app);
  await registerApplicationRoutes(app);

  app.addContentTypeParser(
    ['application/octet-stream', 'multipart/form-data'],
    { parseAs: 'buffer' },
    (_req, body, done) => done(null, body)
  );

  app.get('/health', async () => {
    return ok<HealthData>({
      status: 'ok',
      timestamp: new Date().toISOString(),
    });
  });

  const stopBackgroundJobs = startBackgroundJobs(app.log);

  app.addHook('onClose', async () => {
    await stopBackgroundJobs();
    shutdownTextPostprocessValidation();
    await stopEngineeringTelemetry();
    await stopLogAlerts();
  });

  return app;
}

type StopCallback = () => void | Promise<void>;

interface BackgroundJobDescriptor {
  name: string;
  enabled?: () => boolean;
  enabledLog?: string;
  disabledLog?: string;
  start: (log: FastifyBaseLogger) => void | StopCallback;
  stop?: StopCallback;
}

const BACKGROUND_JOBS: readonly BackgroundJobDescriptor[] = [
  {
    name: 'chat-history-sync',
    enabled: () => config.chatHistorySyncEnabled,
    enabledLog: '[sync-job] Chat history sync job enabled',
    disabledLog: '[sync-job] Chat history sync job disabled by CHAT_HISTORY_SYNC_ENABLED=false',
    start: startChatHistorySyncJob,
    stop: stopChatHistorySyncJob,
  },
  {
    name: 'lobby-ranking-refresh',
    enabled: () => config.lobbyRankingRefreshEnabled,
    disabledLog: '[lobby-ranking] refresh job disabled by LOBBY_RANKING_REFRESH_ENABLED=false',
    start: startLobbyRankingRefreshJob,
    stop: stopLobbyRankingRefreshJob,
  },
  {
    name: 'image-plaza-generation',
    start: startImagePlazaGenerationJob,
    stop: stopImagePlazaGenerationJob,
  },
  {
    name: 'video-plaza-generation',
    start: startVideoPlazaGenerationJob,
    stop: stopVideoPlazaGenerationJob,
  },
  {
    name: 'story-memory',
    start: startStoryMemoryJob,
    stop: stopStoryMemoryJob,
  },
  {
    name: 'generation-background',
    start: startGenerationBackgroundJobs,
    stop: stopGenerationBackgroundJobs,
  },
  {
    name: 'bot-silence-recall', // [EXP: 2026-12-10-bot-silence-recall]
    start: startBotSilenceRecallJob,
    stop: stopBotSilenceRecallJob,
  },
  {
    name: 'vip-renewal-dm',
    start: startVipRenewalDmJob,
    stop: stopVipRenewalDmJob,
  },
  {
    name: 'bio-link-daily-scan',
    start: startBioLinkDailyScanJob,
    stop: stopBioLinkDailyScanJob,
  },
  {
    name: 'runtime-metrics',
    start: () => startRuntimeMetrics(),
  },
  {
    name: 'product-auth-cleanup',
    start: () => startProductAuthCleanup(),
  },
];

function startBackgroundJobs(log: FastifyBaseLogger): () => Promise<void> {
  const stoppers: StopCallback[] = [];
  for (const job of BACKGROUND_JOBS) {
    if (job.enabled && !job.enabled()) {
      if (job.disabledLog) log.info(job.disabledLog);
      continue;
    }
    if (job.enabledLog) log.info(job.enabledLog);
    const returnedStop = job.start(log);
    const stop = typeof returnedStop === 'function' ? returnedStop : job.stop;
    if (stop) stoppers.push(stop);
  }
  return async () => {
    for (const stop of [...stoppers].reverse()) {
      await stop();
    }
  };
}

const APPLICATION_ROUTES: readonly ((app: FastifyInstance) => Promise<void>)[] = [
  productAuthRoutes,
  clientPolicyRoutes,
  clientUpdateRoutes,
  characterRoutes,
  publicCreatorRoutes,
  lobbyDirectoryRoutes,
  lobbyRecommendationRoutes,
  creatorCharacterRoutes,
  advancedCardRoutes,
  advancedCardAssistRoutes,
  advancedChatRoutes,
  cardModRoutes,
  characterWishRoutes,
  creatorAnalyticsRoutes,
  favoriteRoutes,
  characterPersonaRoutes,
  continuationRoutes,
  creatorContinuationRoutes,
  prosePresetRoutes,
  statusBarRoutes,
  creatorStatusBarRoutes,
  characterSocialRoutes,
  characterReportRoutes,
  characterReportTakedownRoutes,
  paymentRoutes,
  walletRoutes,
  vipRoutes,
  settingsRoutes,
  ageGateRoutes,
  modelsRoutes,
  adminModelProviderRoutes,
  conversationRoutes,
  customReplyStyleRoutes,
  chatFeedbackRoutes,
  voiceRoutes,
  chatImageRoutes,
  botRoutes,
  growthRoutes,
  exitCardRelayRoutes, // [EXP: stage3-2026-12-29-exit-card-relay]
  growthPromptRoutes,
  inviteRoutes,
  bioLinkRoutes,
  communityRoutes,
  adminSupabaseProxyRoutes,
  adminFreeZoneRoutes,
  adminAdvancedCardRoutes,
  adminContinuationRoutes,
  adminStatusBarRoutes,
  adminCliSessionRoutes,
  adminFeedbackCampaignRoutes,
  notificationRoutes,
  feedbackCampaignRoutes,
  supportRoutes,
  alertRoutes,
  textPostprocessRoutes,
  imagePlazaRoutes,
  creatorToolsRoutes,
  creatorAssistantRoutes,
  playerAssistantRoutes,
  novelRoutes,
  usageTimeRoutes,
];

async function registerApplicationRoutes(app: FastifyInstance) {
  for (const routePlugin of APPLICATION_ROUTES) {
    await app.register(routePlugin);
  }
}
