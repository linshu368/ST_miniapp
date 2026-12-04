import {
  CreateImagePlazaConversationRequestSchema,
  ImagePlazaQuoteRequestSchema,
  SetImagePlazaLikeRequestSchema,
  ShareImagePlazaWorkRequestSchema,
  SubmitImagePlazaAttemptRequestSchema,
  UploadImagePlazaReferenceRequestSchema,
  fail,
  ok,
  type CreateImagePlazaConversationData,
  type GetImagePlazaConversationData,
  type GetImagePlazaConversationsData,
  type GetImagePlazaWorkData,
  type ImagePlazaQuoteData,
  type SetImagePlazaLikeData,
  type ShareImagePlazaWorkData,
  type SubmitImagePlazaAttemptData,
  type UploadImagePlazaReferenceData,
} from '@miniapp/shared';
import type { FastifyInstance } from 'fastify';
import { Buffer } from 'node:buffer';
import { ImagePlazaRepository } from '../features/image-plaza/repository.js';
import { classifyImagePlazaTags, waitForImagePlazaTags } from '../features/image-plaza/tagging.js';
import { VideoPlazaRepository } from '../features/image-plaza/video-repository.js';
import { optionalProductAuth, requireProductAuth } from '../middleware/product-auth.js';
import { readerId } from '../lib/viewer.js';
import { routeError } from './image-plaza-errors.js';

import { registerImagePlazaConfigRoute, registerImagePlazaFeedRoute } from './image-plaza-feed.js';
import {
  UUID_PATTERN,
  requireEnabled,
  requireGenerationProvider,
  userContext,
} from './image-plaza-helpers.js';
import {
  registerVideoPlazaAttemptRoutes,
  registerVideoPlazaQuoteRoutes,
  registerVideoPlazaShareRoutes,
} from './video-plaza.js';

export default async function imagePlazaRoutes(app: FastifyInstance) {
  const repository = new ImagePlazaRepository();
  let videoRepository: VideoPlazaRepository | null = null;
  const videos = () => (videoRepository ??= new VideoPlazaRepository());
  registerImagePlazaConfigRoute(app, repository);
  registerImagePlazaFeedRoute(app, repository);
  registerVideoPlazaQuoteRoutes(app, repository, videos);
  registerVideoPlazaAttemptRoutes(app, repository, videos);
  registerVideoPlazaShareRoutes(app, repository, videos);

  // @frontend-ready: true
  registerImageWork(app, repository);

  // @frontend-ready: true
  registerImageLike(app, repository);

  // @frontend-ready: true
  registerImageQuote(app, repository);

  // @frontend-ready: true
  registerImageReference(app, repository);

  // @frontend-ready: true
  registerImageConversations(app, repository);

  // @frontend-ready: true
  registerImageCreateConversation(app, repository);

  // @frontend-ready: true
  registerImageConversation(app, repository);

  // @frontend-ready: true
  registerImageAttempt(app, repository);

  // @frontend-ready: true
  registerImageAttemptStatus(app, repository);

  // @frontend-ready: true
  registerImageShare(app, repository);
}

function registerImageWork(app: FastifyInstance, repository: ImagePlazaRepository) {
  // @frontend-ready: true
  app.get(
    '/api/image-plaza/works/:workId',
    // 已分享的作品游客也能看（Web 游客模式）；点赞、做同款仍要登录。
    { preHandler: [optionalProductAuth] },
    async (request, reply) => {
      const { workId } = request.params as { workId: string };
      if (!UUID_PATTERN.test(workId))
        return reply.status(400).send(fail('BAD_REQUEST', '作品 ID 无效'));
      try {
        const work = await repository.getWork(workId, await readerId(request));
        if (!work) return reply.status(404).send(fail('NOT_FOUND', '作品不存在'));
        return reply.send(ok<GetImagePlazaWorkData>({ work }));
      } catch (err) {
        return routeError(request, reply, err);
      }
    }
  );
}

function registerImageLike(app: FastifyInstance, repository: ImagePlazaRepository) {
  // @frontend-ready: true
  app.put(
    '/api/image-plaza/works/:workId/like',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      const context = await userContext(request, reply);
      if (!context) return;
      const { workId } = request.params as { workId: string };
      const body = SetImagePlazaLikeRequestSchema.safeParse(request.body);
      if (!UUID_PATTERN.test(workId) || !body.success)
        return reply.status(400).send(fail('BAD_REQUEST', '点赞参数无效'));
      try {
        const startedAt = performance.now();
        const result = await repository.setLike(context.id, workId, body.data.liked);
        request.log.info(
          {
            event: 'image_plaza.like.completed',
            liked: result.liked,
            durationMs: Math.round(performance.now() - startedAt),
          },
          'Image plaza like completed'
        );
        return reply.send(
          ok<SetImagePlazaLikeData>({ liked: result.liked, like_count: result.likeCount })
        );
      } catch (err) {
        return routeError(request, reply, err);
      }
    }
  );
}

function registerImageQuote(app: FastifyInstance, repository: ImagePlazaRepository) {
  // @frontend-ready: true
  app.post(
    '/api/image-plaza/quotes',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      const context = await userContext(request, reply);
      if (!context) return;
      const body = ImagePlazaQuoteRequestSchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send(fail('BAD_REQUEST', '报价参数无效'));
      try {
        const runtime = await requireEnabled();
        requireGenerationProvider();
        const model = runtime.catalog.models.find(
          (item) => item.enabled && item.id === body.data.model_id
        );
        if (!model) return reply.status(409).send(fail('MODEL_UNAVAILABLE', '模型已下架'));
        const quote = await repository.createQuote({
          userId: context.id,
          model,
          aspectRatio: body.data.aspect_ratio,
          resolution: body.data.resolution,
          mode: body.data.mode,
          catalogVersion: runtime.catalogVersion,
        });
        return reply.send(
          ok<ImagePlazaQuoteData>({
            quote_id: quote.id,
            model_id: model.id,
            aspect_ratio: body.data.aspect_ratio,
            resolution: body.data.resolution,
            credits: quote.credits,
            expires_at: quote.expiresAt,
          })
        );
      } catch (err) {
        return routeError(request, reply, err);
      }
    }
  );
}

function registerImageReference(app: FastifyInstance, repository: ImagePlazaRepository) {
  // @frontend-ready: true
  app.post(
    '/api/image-plaza/references',
    {
      preHandler: [requireProductAuth],
      bodyLimit: 29_000_000,
    },
    async (request, reply) => {
      const context = await userContext(request, reply);
      if (!context) return;
      const body = UploadImagePlazaReferenceRequestSchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send(fail('BAD_REQUEST', '参考图格式无效'));
      try {
        await requireEnabled();
        const artifact = await repository.uploadReference({
          userId: context.id,
          bytes: Buffer.from(
            body.data.image_base64.replace(/^data:image\/[a-z+]+;base64,/, ''),
            'base64'
          ),
          mimeType: body.data.mime_type,
        });
        return reply.send(ok<UploadImagePlazaReferenceData>({ artifact }));
      } catch (err) {
        return routeError(request, reply, err);
      }
    }
  );
}

function registerImageConversations(app: FastifyInstance, repository: ImagePlazaRepository) {
  // @frontend-ready: true
  app.get(
    '/api/image-plaza/conversations',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      const context = await userContext(request, reply);
      if (!context) return;
      try {
        return reply.send(
          ok<GetImagePlazaConversationsData>({
            conversations: await repository.listConversations(context.id),
          })
        );
      } catch (err) {
        return routeError(request, reply, err);
      }
    }
  );
}

function registerImageCreateConversation(app: FastifyInstance, repository: ImagePlazaRepository) {
  // @frontend-ready: true
  app.post(
    '/api/image-plaza/conversations',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      const context = await userContext(request, reply);
      if (!context) return;
      const body = CreateImagePlazaConversationRequestSchema.safeParse(request.body ?? {});
      if (!body.success) return reply.status(400).send(fail('BAD_REQUEST', '会话参数无效'));
      try {
        await requireEnabled();
        return reply.send(
          ok<CreateImagePlazaConversationData>({
            conversation: await repository.createConversation(context.id, body.data.source_work_id),
          })
        );
      } catch (err) {
        return routeError(request, reply, err);
      }
    }
  );
}

function registerImageConversation(app: FastifyInstance, repository: ImagePlazaRepository) {
  // @frontend-ready: true
  app.get(
    '/api/image-plaza/conversations/:conversationId',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      const context = await userContext(request, reply);
      if (!context) return;
      const { conversationId } = request.params as { conversationId: string };
      if (!UUID_PATTERN.test(conversationId))
        return reply.status(400).send(fail('BAD_REQUEST', '会话 ID 无效'));
      try {
        const conversation = await repository.getConversation(conversationId, context.id);
        if (!conversation) return reply.status(404).send(fail('NOT_FOUND', '会话不存在'));
        const includeVideo = (request.query as { include_video?: unknown }).include_video === '1';
        const compatible = includeVideo
          ? conversation
          : {
              ...conversation,
              snapshot:
                conversation.snapshot && 'input_mode' in conversation.snapshot
                  ? null
                  : conversation.snapshot,
              messages: conversation.messages.filter((message) => message.media_type !== 'video'),
            };
        return reply.send(ok<GetImagePlazaConversationData>({ conversation: compatible }));
      } catch (err) {
        return routeError(request, reply, err);
      }
    }
  );
}

function registerImageAttempt(app: FastifyInstance, repository: ImagePlazaRepository) {
  // @frontend-ready: true
  app.post(
    '/api/image-plaza/conversations/:conversationId/attempts',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      const context = await userContext(request, reply);
      if (!context) return;
      const { conversationId } = request.params as { conversationId: string };
      const body = SubmitImagePlazaAttemptRequestSchema.safeParse(request.body);
      if (!UUID_PATTERN.test(conversationId) || !body.success)
        return reply.status(400).send(fail('BAD_REQUEST', '生成参数无效'));
      try {
        const runtime = await requireEnabled();
        requireGenerationProvider();
        const model = runtime.catalog.models.find(
          (item) => item.enabled && item.id === body.data.model_id
        );
        if (!model) return reply.status(409).send(fail('MODEL_UNAVAILABLE', '模型已下架'));
        if (body.data.mode === 'edit' && !model.supports_edit)
          return reply.status(409).send(fail('MODEL_UNAVAILABLE', '模型不支持编辑'));
        const attempt = await repository.createAttempt({
          userId: context.id,
          conversationId,
          body: body.data,
          model,
        });
        return reply.status(202).send(ok<SubmitImagePlazaAttemptData>({ attempt }));
      } catch (err) {
        return routeError(request, reply, err);
      }
    }
  );
}

function registerImageAttemptStatus(app: FastifyInstance, repository: ImagePlazaRepository) {
  // @frontend-ready: true
  app.get(
    '/api/image-plaza/attempts/:attemptId',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      const context = await userContext(request, reply);
      if (!context) return;
      const { attemptId } = request.params as { attemptId: string };
      if (!UUID_PATTERN.test(attemptId))
        return reply.status(400).send(fail('BAD_REQUEST', '任务 ID 无效'));
      try {
        const attempt = await repository.getAttempt(attemptId, context.id);
        if (!attempt) return reply.status(404).send(fail('NOT_FOUND', '任务不存在'));
        return reply.send(ok<SubmitImagePlazaAttemptData>({ attempt }));
      } catch (err) {
        return routeError(request, reply, err);
      }
    }
  );
}

function registerImageShare(app: FastifyInstance, repository: ImagePlazaRepository) {
  // @frontend-ready: true
  app.post(
    '/api/image-plaza/share',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      const context = await userContext(request, reply);
      if (!context) return;
      const body = ShareImagePlazaWorkRequestSchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send(fail('BAD_REQUEST', '分享参数无效'));
      try {
        const runtime = await requireEnabled();
        const enabledTags = new Set(runtime.tags.filter((tag) => tag.enabled).map((tag) => tag.id));
        if (body.data.tags.some((tag) => !enabledTags.has(tag)))
          return reply.status(400).send(fail('BAD_REQUEST', '作品标签无效'));
        const modelId = await repository.getArtifactModelId(body.data.artifact_id, context.id);
        const modelName =
          runtime.catalog.models.find((model) => model.id === modelId)?.name ?? modelId;
        const taggingStartedAt = Date.now();
        // 分享自动打标恒开启（运营开关已撤）：客户端没传标签才调用模型；显式传入的按启用集合校验后写入。
        const pendingTags =
          body.data.tags.length === 0
            ? repository
                .loadSharePrompt(body.data.artifact_id, context.id)
                .then((prompt) =>
                  classifyImagePlazaTags({ prompt, tags: runtime.tags, log: request.log })
                )
                .catch(() => {
                  request.log.warn(
                    {
                      event: 'image_plaza.tagging.failed',
                      err: new Error('image_plaza_tagging_prompt_unavailable'),
                      durationMs: Date.now() - taggingStartedAt,
                    },
                    'Image plaza tagging prompt unavailable'
                  );
                  return [];
                })
            : null;
        const classifiedTags = pendingTags ? await waitForImagePlazaTags(pendingTags) : null;
        const deferred = pendingTags !== null && classifiedTags === null;
        if (pendingTags) {
          request.log.info(
            {
              event: 'image_plaza.tagging.share_ready',
              artifactId: body.data.artifact_id,
              mode: deferred ? 'async' : 'sync',
              durationMs: Date.now() - taggingStartedAt,
              tagCount: classifiedTags?.length ?? 0,
            },
            'Image plaza share tagging ready'
          );
        }
        const result = await repository.shareArtifact({
          userId: context.id,
          artifactId: body.data.artifact_id,
          title: body.data.title,
          modelName,
          tags: pendingTags ? (classifiedTags ?? []) : body.data.tags,
          rebateRate: runtime.rebateRate,
        });
        // 重复分享保留首次快照；仅新分享允许续接同一次分类结果，不重复触发返利。
        if (deferred && pendingTags && !result.alreadyShared) {
          void pendingTags
            .then(async (tags) => {
              if (tags.length === 0) return;
              const updated = await repository.updateWorkTagsIfEmpty(
                result.workId,
                context.id,
                tags
              );
              request.log.info(
                {
                  event: 'image_plaza.tagging.backfilled',
                  workId: result.workId,
                  updated,
                  tagCount: tags.length,
                  durationMs: Date.now() - taggingStartedAt,
                },
                'Image plaza work tagging backfill completed'
              );
            })
            .catch((err: unknown) => {
              request.log.warn(
                { err, event: 'image_plaza.tagging.backfill_failed', workId: result.workId },
                'Image plaza work tagging backfill failed'
              );
            });
        }
        const work = await repository.getWork(result.workId, context.id);
        if (!work || work.media_type !== 'image')
          throw new Error('image_plaza_shared_work_missing');
        return reply.send(
          ok<ShareImagePlazaWorkData>({
            work,
            already_shared: result.alreadyShared,
            reward_credits: result.rewardCredits,
            has_completed_first_share: true,
          })
        );
      } catch (err) {
        return routeError(request, reply, err);
      }
    }
  );
}
