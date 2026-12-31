import type { ReactElement } from 'react';
import { Alert, Input, InputNumber, Space, Switch, Typography } from 'antd';
import {
  BIO_LINK_CONFIG_KEY,
  CARD_MOD_CONFIG_KEY,
  CHAT_IMAGE_CONFIG_KEY,
  CHAT_RECOVERY_CONFIG_KEY,
  CREATOR_ASSISTANT_PROMPT_KEY,
  CREATOR_ASSISTANT_PROMPT_MAX_CHARS,
  CREATOR_REVIEW_PROMPT_KEY,
  DRIVE_MODE_OPTIONS_KEY,
  FREE_ZONE_CONFIG_KEY,
  GROWTH_EXPERIMENTS_CONFIG_KEY,
  IMAGE_PLAZA_DEFAULT_TAG_GROUP_ID,
  IMAGE_PLAZA_DEFAULT_TAG_GROUP_LABEL,
  ImagePlazaModelCatalogSchema,
  ImagePlazaShareTipConfigSchema,
  ImagePlazaTagConfigSchema,
  LLM_RELAY_PROVIDER_CONFIG_KEY,
  MEMORY_BAR_PROMPT_KEY,
  ModelCatalogSchema,
  NARRATIVE_PERSON_CONFIG_KEY,
  NOVEL_FEED_CONFIG_KEY,
  NOVEL_PAYWALL_CONFIG_KEY,
  STATUS_MEMORY_MODEL_CONFIG_KEY,
  STORY_MEMORY_CONFIG_KEY,
  STORY_MEMORY_PROMPT_KEY,
  VideoPlazaModelCatalogSchema,
  type InstructionSlotRules,
  type ModelCatalog,
  type OpenRouterModelDirectory,
} from '@miniapp/shared';
import {
  configMetadata,
  EditableImagePlazaTagConfigSchema,
  EditableModelCatalogSchema,
  EditableReplyStyleOptionsConfigSchema,
  normalizeVideoPlazaCatalogOptions,
  type ManagedConfigKey,
} from '@miniapp/admin-client';
import { BioLinkConfigEditor } from './BioLinkConfigEditor';
import { CardModConfigEditor } from './CardModConfigEditor';
import { ChatImageConfigEditor } from './ChatImageConfigEditor';
import { ChatRecoveryConfigEditor } from './ChatRecoveryConfigEditor';
import {
  asBioLinkConfig,
  asInviteCenterConfig,
  asInviteRewardRules,
  asWordCountTiersConfig,
} from './config-value-helpers';
import type { ConfigValueEditorProps } from './config-value-types';
import { CreatorReviewPromptEditor } from './CreatorReviewPromptEditor';
import { DriveModeOptionsEditor } from './DriveModeOptionsEditor';
import { FallbackConfigEditor } from './FallbackConfigEditor';
import { FreeZoneConfigEditor } from './FreeZoneConfigEditor';
import { GrowthExperimentsConfigEditor } from './GrowthExperimentsConfigEditor';
import {
  ImagePlazaModelCatalogEditor,
  ImagePlazaShareTipEditor,
  ImagePlazaTagsEditor,
  VideoPlazaModelCatalogEditor,
} from './ImagePlazaConfigEditors';
import { InviteCenterConfigEditor } from './InviteCenterConfigEditor';
import { InviteRewardRulesEditor } from './InviteRewardRulesEditor';
import { LlmPricingConfigEditor } from './LlmPricingConfigEditor';
import { LobbyRankingParamsEditor } from './LobbyRankingParamsEditor';
import { ModelCatalogEditor } from './ModelCatalogEditor';
import { NarrativePersonEditor } from './NarrativePersonEditor';
import { NovelFeedConfigEditor, NovelPaywallConfigEditor } from './NovelConfigEditors';
import { PaymentPlansConfigEditor } from './PaymentPlansConfigEditor';
import { PlatformInstructionSlotRulesEditor } from './PlatformInstructionSlotRulesEditor';
import { ProviderRoutingConfigEditor } from './ProviderRoutingConfigEditor';
import { RelayProviderConfigEditor } from './RelayProviderConfigEditor';
import { ReplyStyleOptionsEditor } from './ReplyStyleOptionsEditor';
import {
  MemoryBarPromptEditor,
  StatusMemoryModelConfigEditor,
  StoryMemoryConfigEditor,
  StoryMemoryPromptEditor,
} from './StoryMemoryEditors';
import { SystemInstructionsEditor } from './SystemInstructionsEditor';
import { WordCountTiersEditor } from './WordCountTiersEditor';

function renderModelCatalogEditor(props: ConfigValueEditorProps): ReactElement {
  const parsedCatalog = ModelCatalogSchema.safeParse(props.value);
  const editableCatalog = EditableModelCatalogSchema.safeParse(props.value);
  const modelCatalog = editableCatalog.success
    ? (editableCatalog.data as ModelCatalog)
    : (structuredClone(configMetadata.llm_model_catalog.defaultValue) as ModelCatalog);
  return (
    <Space direction="vertical" className="editor-stack">
      {!editableCatalog.success ? (
        <Alert type="warning" showIcon message="模型目录结构无效或尚未初始化，已载入安全默认值。" />
      ) : !parsedCatalog.success ? (
        <Alert
          type="info"
          showIcon
          message="当前模型目录尚未填写完整；内容会保留在页面，补全必填项后自动保存草稿。"
        />
      ) : null}
      {props.modelCatalogSection === 'fallback' ? (
        <FallbackConfigEditor
          value={modelCatalog}
          onChange={props.onChange}
          disabled={props.disabled}
          directory={props.providerDirectories.openrouter}
          loading={props.syncLoading.openrouter}
          error={props.syncError.openrouter}
          onRefresh={() => props.onRefreshProvider('openrouter')}
        />
      ) : (
        <ModelCatalogEditor
          value={modelCatalog}
          onChange={props.onChange}
          disabled={props.disabled}
          providerDirectories={props.providerDirectories}
          publishedModelIds={props.publishedModelIds}
          syncLoading={props.syncLoading}
          syncError={props.syncError}
          onRefreshProvider={props.onRefreshProvider}
        />
      )}
    </Space>
  );
}

function renderProviderRoutingEditor(props: ConfigValueEditorProps): ReactElement {
  const openRouterDirectory: OpenRouterModelDirectory | null = props.providerDirectories.openrouter
    ? {
        models: props.providerDirectories.openrouter.models.flatMap((model) =>
          model.prompt_usd_per_token === null || model.completion_usd_per_token === null
            ? []
            : [
                {
                  id: model.id,
                  canonical_slug: null,
                  name: model.name,
                  description: model.description,
                  context_length: model.context_length,
                  prompt_usd_per_token: model.prompt_usd_per_token,
                  completion_usd_per_token: model.completion_usd_per_token,
                  expiration_date: null,
                },
              ]
        ),
        fetched_at: props.providerDirectories.openrouter.fetched_at,
        stale: props.providerDirectories.openrouter.stale,
      }
    : null;
  return (
    <ProviderRoutingConfigEditor
      value={props.value}
      disabled={props.disabled}
      onChange={props.onChange}
      openRouterDirectory={openRouterDirectory}
      surplusDirectory={props.providerDirectories.surplus ?? null}
    />
  );
}

function renderCreditsNumberEditor(props: ConfigValueEditorProps): ReactElement {
  return (
    <InputNumber
      min={0}
      precision={0}
      value={typeof props.value === 'number' ? props.value : 0}
      disabled={props.disabled}
      onChange={(value) => props.onChange(value ?? 0)}
    />
  );
}

/**
 * 专用可视化编辑器注册表。
 * 只有需要专门交互界面的 key 才在这里登记；未登记的 key 自动使用 `GenericTextConfigEditor` 或 `GenericJsonConfigEditor`。
 */
export const CUSTOM_CONFIG_EDITORS: Partial<
  Record<ManagedConfigKey, (props: ConfigValueEditorProps) => ReactElement>
> = {
  llm_model_catalog: renderModelCatalogEditor,
  [CHAT_RECOVERY_CONFIG_KEY]: (props) => (
    <ChatRecoveryConfigEditor
      value={props.value}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  ),
  llm_provider_routing_config: renderProviderRoutingEditor,
  [LLM_RELAY_PROVIDER_CONFIG_KEY]: (props) => (
    <RelayProviderConfigEditor
      value={props.value}
      onChange={props.onChange}
      disabled={props.disabled}
    />
  ),
  llm_pricing_config: (props) => (
    <LlmPricingConfigEditor
      value={props.value}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  ),
  [FREE_ZONE_CONFIG_KEY]: (props) => <FreeZoneConfigEditor {...props} />,

  choice_rules: (props) => {
    const fallback = configMetadata.choice_rules.defaultValue as InstructionSlotRules;
    const parsed =
      props.value && typeof props.value === 'object' && !Array.isArray(props.value)
        ? (props.value as Partial<InstructionSlotRules>)
        : {};
    return (
      <PlatformInstructionSlotRulesEditor
        value={{
          on_first_two_turns: parsed.on_first_two_turns ?? fallback.on_first_two_turns,
          on_later_turns: parsed.on_later_turns ?? fallback.on_later_turns,
          off: parsed.off ?? fallback.off,
        }}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    );
  },
  system_instructions: (props) => (
    <SystemInstructionsEditor
      value={typeof props.value === 'string' ? props.value : ''}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  ),
  reply_style_options: (props) => {
    const editable = EditableReplyStyleOptionsConfigSchema.safeParse(props.value);
    if (!editable.success) {
      return (
        <Alert type="error" showIcon message="回复风格配置格式有误，请撤销编辑或回滚到有效版本。" />
      );
    }
    return (
      <ReplyStyleOptionsEditor
        value={editable.data}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    );
  },
  [DRIVE_MODE_OPTIONS_KEY]: (props) => <DriveModeOptionsEditor {...props} />,
  [NARRATIVE_PERSON_CONFIG_KEY]: (props) => (
    <NarrativePersonEditor
      value={props.value}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  ),
  pref_word_count_tiers: (props) => (
    <WordCountTiersEditor
      value={asWordCountTiersConfig(props.value)}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  ),
  [STORY_MEMORY_CONFIG_KEY]: (props) => (
    <StoryMemoryConfigEditor
      value={props.value}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  ),
  [STORY_MEMORY_PROMPT_KEY]: (props) => (
    <StoryMemoryPromptEditor
      value={typeof props.value === 'string' ? props.value : ''}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  ),
  [MEMORY_BAR_PROMPT_KEY]: (props) => (
    <MemoryBarPromptEditor
      value={typeof props.value === 'string' ? props.value : ''}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  ),
  [STATUS_MEMORY_MODEL_CONFIG_KEY]: (props) => (
    <StatusMemoryModelConfigEditor
      value={props.value}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  ),

  [CREATOR_REVIEW_PROMPT_KEY]: (props) => (
    <CreatorReviewPromptEditor
      value={typeof props.value === 'string' ? props.value : ''}
      disabled={props.disabled}
      onChange={props.onChange}
      onTest={props.onTestCreatorReview}
    />
  ),
  [CARD_MOD_CONFIG_KEY]: (props) => (
    <CardModConfigEditor value={props.value} disabled={props.disabled} onChange={props.onChange} />
  ),
  [CREATOR_ASSISTANT_PROMPT_KEY]: (props) => (
    <Space direction="vertical" size="small" className="editor-stack">
      <Input.TextArea
        value={typeof props.value === 'string' ? props.value : ''}
        autoSize={{ minRows: 18, maxRows: 42 }}
        maxLength={CREATOR_ASSISTANT_PROMPT_MAX_CHARS}
        showCount
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.value)}
      />
      <Typography.Text type="secondary">
        支持使用 <code>{'{{KNOWLEDGE_BASE}}'}</code>（全量创作手册知识库）和{' '}
        <code>{'{{PAGE_CONTEXT}}'}</code>
        （当前页面只读草稿与报错）两个槽位；如果省略，系统会在末尾自动追加，不会丢手册或草稿。发布后下一次提问立即生效。
      </Typography.Text>
    </Space>
  ),
  lobby_ranking_params: (props) => (
    <LobbyRankingParamsEditor
      value={props.value}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  ),
  [NOVEL_FEED_CONFIG_KEY]: (props) => (
    <NovelFeedConfigEditor
      value={props.value}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  ),
  [NOVEL_PAYWALL_CONFIG_KEY]: (props) => (
    <NovelPaywallConfigEditor
      value={props.value}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  ),

  miniapp_payment_plans: (props) => <PaymentPlansConfigEditor {...props} />,

  miniapp_new_user_signup_bonus_credits: renderCreditsNumberEditor,
  miniapp_checkin_new_user_credits: renderCreditsNumberEditor,
  miniapp_checkin_veteran_credits: renderCreditsNumberEditor,
  [GROWTH_EXPERIMENTS_CONFIG_KEY]: (props) => (
    <GrowthExperimentsConfigEditor
      value={props.value}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  ),
  miniapp_invite_reward_rules: (props) => (
    <InviteRewardRulesEditor
      value={asInviteRewardRules(props.value)}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  ),
  miniapp_invite_center_config: (props) => (
    <InviteCenterConfigEditor
      value={asInviteCenterConfig(props.value)}
      disabled={props.disabled}
      onChange={props.onChange}
      onUploadPoster={props.onUploadInvitePoster}
    />
  ),
  miniapp_invite_entry_enabled: (props) => {
    const enabled = props.value === true;
    return (
      <Space align="center" size="middle">
        <Switch
          checked={enabled}
          disabled={props.disabled}
          onChange={(next) => props.onChange(next)}
        />
        <div>
          <Typography.Text strong>{enabled ? '入口已开启' : '入口已关闭'}</Typography.Text>
          <br />
          <Typography.Text type="secondary">
            关闭时 C 端「我的」页卡片、充值页快捷入口与星尘不足弹窗按钮全部隐藏。发布后生效。
          </Typography.Text>
        </div>
      </Space>
    );
  },
  [BIO_LINK_CONFIG_KEY]: (props) => (
    <BioLinkConfigEditor
      value={asBioLinkConfig(props.value)}
      disabled={props.disabled}
      onChange={props.onChange}
      onUploadImage={props.onUploadInvitePoster}
    />
  ),

  [CHAT_IMAGE_CONFIG_KEY]: (props) => (
    <ChatImageConfigEditor
      value={props.value}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  ),

  image_plaza_model_catalog: (props) => {
    const parsed = ImagePlazaModelCatalogSchema.safeParse(props.value);
    const fallback = ImagePlazaModelCatalogSchema.parse(
      configMetadata.image_plaza_model_catalog.defaultValue
    );
    return (
      <ImagePlazaModelCatalogEditor
        value={parsed.success ? parsed.data : fallback}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    );
  },
  image_plaza_video_model_catalog: (props) => {
    const parsed = VideoPlazaModelCatalogSchema.safeParse(props.value);
    const fallback = VideoPlazaModelCatalogSchema.parse(
      configMetadata.image_plaza_video_model_catalog.defaultValue
    );
    const value = normalizeVideoPlazaCatalogOptions(parsed.success ? parsed.data : fallback);
    return (
      <VideoPlazaModelCatalogEditor
        value={value}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    );
  },
  image_plaza_share_tip: (props) => {
    const parsed = ImagePlazaShareTipConfigSchema.safeParse(props.value);
    const fallback = ImagePlazaShareTipConfigSchema.parse(
      configMetadata.image_plaza_share_tip.defaultValue
    );
    return (
      <ImagePlazaShareTipEditor
        value={parsed.success ? parsed.data : fallback}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    );
  },
  image_plaza_tags: (props) => {
    const parsed = EditableImagePlazaTagConfigSchema.safeParse(props.value);
    const fallback = ImagePlazaTagConfigSchema.parse(configMetadata.image_plaza_tags.defaultValue);
    const value = parsed.success
      ? parsed.data.map((tag) => ({
          ...tag,
          group_id: tag.group_id ?? IMAGE_PLAZA_DEFAULT_TAG_GROUP_ID,
          group_label: tag.group_label ?? IMAGE_PLAZA_DEFAULT_TAG_GROUP_LABEL,
          group_sort_order: tag.group_sort_order ?? 0,
          group_layout: tag.group_layout ?? ('chips' as const),
        }))
      : fallback;
    return (
      <ImagePlazaTagsEditor value={value} disabled={props.disabled} onChange={props.onChange} />
    );
  },
};
