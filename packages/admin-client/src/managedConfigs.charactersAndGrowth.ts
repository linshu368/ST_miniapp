import {
  ANDROID_CLIENT_UPDATE_CONFIG_KEY,
  AndroidClientUpdateConfigSchema,
  BIO_LINK_CONFIG_KEY,
  BioLinkConfigSchema,
  CheckinTierCreditsSchema,
  CREATOR_ASSISTANT_MANUAL_BUNDLE_KEY,
  CREATOR_ASSISTANT_PROMPT_KEY,
  CREATOR_ASSISTANT_PROMPT_MAX_CHARS,
  CREATOR_POLISH_BACKGROUND_PROMPT_KEY,
  CREATOR_POLISH_OPENING_PROMPT_KEY,
  CREATOR_POLISH_PROMPT_MAX_CHARS,
  CREATOR_REVIEW_PROMPT_KEY,
  CREATOR_STATUS_BAR_PROMPT_KEY,
  CREATOR_STATUS_BAR_PROMPT_MAX_CHARS,
  CreatorAssistantManualBundleSchema,
  CreatorAssistantPromptSchema,
  CreatorPolishPromptSchema,
  CreatorReviewPromptSchema,
  CreatorStatusBarPromptSchema,
  DEFAULT_ANDROID_CLIENT_UPDATE_CONFIG,
  DEFAULT_CHECKIN_NEW_USER_CREDITS,
  DEFAULT_CHECKIN_VETERAN_CREDITS,
  DEFAULT_CREATOR_ASSISTANT_MANUAL_BUNDLE,
  DEFAULT_CREATOR_ASSISTANT_PROMPT,
  DEFAULT_CREATOR_POLISH_BACKGROUND_PROMPT,
  DEFAULT_CREATOR_POLISH_OPENING_PROMPT,
  DEFAULT_CREATOR_REVIEW_PROMPT,
  DEFAULT_CREATOR_STATUS_BAR_PROMPT,
  DEFAULT_FEATURE_FREE_TRIAL_LIMITS,
  DEFAULT_IMAGE_PLAZA_PRICING_FACTORS,
  DEFAULT_LOBBY_RANKING_PARAMS,
  DEFAULT_NOVEL_FEED_CONFIG,
  DEFAULT_NOVEL_PAYWALL_CONFIG,
  DEFAULT_PLAYER_ASSISTANT_MANUAL_BUNDLE,
  DEFAULT_VIP_CHECKIN_BONUS_CONFIG,
  DEFAULT_VIP_PLANS_CONFIG,
  DEFAULT_VIP_TEXT_DISCOUNT_RATE,
  FeatureFreeTrialLimitsSchema,
  GROWTH_EXPERIMENTS_CONFIG_KEY,
  GrowthExperimentsConfigSchema,
  ImagePlazaModelCatalogSchema,
  ImagePlazaShareTipConfigSchema,
  ImagePlazaTagConfigSchema,
  INITIAL_GROWTH_EXPERIMENTS_CONFIG,
  LobbyRankingParamsSchema,
  NOVEL_FEED_CONFIG_KEY,
  NOVEL_PAYWALL_CONFIG_KEY,
  NovelFeedConfigSchema,
  NovelPaywallConfigSchema,
  PaymentPlansRuntimeConfigSchema,
  PLAYER_ASSISTANT_MANUAL_BUNDLE_KEY,
  PlayerAssistantManualBundleSchema,
  VideoPlazaModelCatalogSchema,
  VipCheckinBonusConfigSchema,
  VipFeatureSwitchSchema,
  VipPlansConfigSchema,
  VipRenewalConfigSchema,
  VIP_RENEWAL_CONFIG_KEY,
  VipTextDiscountRateSchema,
} from '@miniapp/shared';
import {
  DEFAULT_BIO_LINK_CONFIG,
  DEFAULT_INVITE_CENTER_CONFIG,
  DEFAULT_INVITE_REWARD_RULES,
} from './configDefaults';
import {
  InviteCenterConfigSchema,
  InviteEntryEnabledSchema,
  InviteRewardRulesSchema,
  nonnegativeIntegerConfigSchema,
} from './configValidationSchemas';
import { defineManagedConfig } from './managedConfigTypes';
import { createDefaultVideoCatalog, normalizeVideoPlazaCatalogOptions } from './videoPlazaConfig';

const DEFAULT_IMAGE_PLAZA_MODEL_CATALOG = {
  default_model_id: 'seedream-v5-pro',
  pricing_factors: { ...DEFAULT_IMAGE_PLAZA_PRICING_FACTORS },
  models: (
    [
      ['qwen-image-3', 'Qwen Image 3', 60],
      ['qwen-image-3-pro', 'Qwen Image 3 Pro', 80],
      ['seedream-v5-pro', 'Seedream V5 Pro', 90],
      ['krea-2-turbo', 'Krea 2 Turbo', 60],
      ['lustify-v8', 'Lustify v8', 20],
      ['seedream-v5-lite', 'Seedream V5 Lite', 80],
      ['chroma', 'Chroma', 20],
      ['lustify-sdxl', 'Lustify SDXL', 20],
      ['anime-wai', 'Anime (WAI)', 20],
      ['venice-sd35', 'Venice SD35', 20],
    ] as const
  ).map(([id, name, credits], sortOrder) => {
    const supportsRefs = [
      'qwen-image-3',
      'qwen-image-3-pro',
      'seedream-v5-pro',
      'seedream-v5-lite',
    ].includes(id);
    const editMap: Record<string, string> = {
      'qwen-image-3': 'qwen-image-3-edit',
      'qwen-image-3-pro': 'qwen-image-3-pro-edit',
      'seedream-v5-pro': 'seedream-v5-pro-edit',
      'seedream-v5-lite': 'seedream-v5-lite-edit',
    };
    const isFixedRes = [
      'lustify-v8',
      'seedream-v5-lite',
      'chroma',
      'lustify-sdxl',
      'anime-wai',
      'venice-sd35',
    ].includes(id);
    const sizingMode = [
      'qwen-image-3',
      'qwen-image-3-pro',
      'seedream-v5-pro',
      'krea-2-turbo',
    ].includes(id)
      ? 'resolution'
      : id === 'seedream-v5-lite'
        ? 'aspect_ratio'
        : 'pixels';
    return {
      id,
      provider_model_id: id === 'anime-wai' ? 'wai-Illustrious' : id,
      edit_provider_model_id: editMap[id] ?? null,
      sizing_mode: sizingMode,
      name,
      description: '适合多种图片创作场景',
      supports_i2i: supportsRefs,
      supports_edit: supportsRefs,
      aspect_ratios: ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9'],
      resolutions: [{ id: isFixedRes ? 'fixed' : '1K', label: '标准', credits }],
      enabled: true,
      sort_order: sortOrder,
      internal_tags: [],
    };
  }),
};

export const CHARACTERS_MONETIZATION_GROWTH_IMAGE_CONFIGS = [
  // ── 角色与大厅 ──────────────────────────────────────────────────────────
  defineManagedConfig({
    key: CREATOR_REVIEW_PROMPT_KEY,
    kind: 'text',
    maxTextChars: 12000,
    schema: CreatorReviewPromptSchema,
    label: '角色卡审核',
    description:
      '维护公开角色卡的审核标准正文。公开和公开更新使用已发布版本，未发布草稿不影响当前审核。输出结构由系统固定。',
    defaultValue: DEFAULT_CREATOR_REVIEW_PROMPT,
    menu: { group: 'characters', label: '角色卡审核' },
  }),
  defineManagedConfig({
    key: CREATOR_ASSISTANT_PROMPT_KEY,
    kind: 'text',
    maxTextChars: CREATOR_ASSISTANT_PROMPT_MAX_CHARS,
    schema: CreatorAssistantPromptSchema,
    label: '写卡助手 prompt',
    description:
      '维护创作者端「写卡助手」（AI 小秘）的 System Prompt。发布后立即对下一次提问生效；未发布时回退到手册内置默认模板。可用 {{KNOWLEDGE_BASE}} 与 {{PAGE_CONTEXT}} 槽位指定手册知识库和当前编辑页草稿的注入位置，省略时系统会自动追加到末尾。',
    defaultValue: DEFAULT_CREATOR_ASSISTANT_PROMPT,
    menu: { group: 'characters', label: '写卡助手 prompt' },
  }),
  defineManagedConfig({
    key: CREATOR_STATUS_BAR_PROMPT_KEY,
    kind: 'text',
    maxTextChars: CREATOR_STATUS_BAR_PROMPT_MAX_CHARS,
    schema: CreatorStatusBarPromptSchema,
    label: '状态栏 AI prompt',
    description:
      '维护创作者建卡、玩家工具箱及运营批量生成共用的状态栏 AI 设计师 System Prompt（含整栏生成、按方向改、帮写说明、补全说明）。发布后立即对下一次调用生效；未发布或读取异常时回退代码内置默认模板。输出 JSON 协议与结构/语义校验（最多 25 项、整套定义 ≤5000 字）仍由系统固定。',
    defaultValue: DEFAULT_CREATOR_STATUS_BAR_PROMPT,
    menu: { group: 'characters', label: '状态栏 AI prompt' },
  }),
  defineManagedConfig({
    key: CREATOR_POLISH_BACKGROUND_PROMPT_KEY,
    kind: 'text',
    maxTextChars: CREATOR_POLISH_PROMPT_MAX_CHARS,
    schema: CreatorPolishPromptSchema,
    label: '角色卡背景润色 prompt',
    description:
      '维护创作者建卡「背景」AI 润色的完整 System Prompt（首发与兜底共用）。发布后立即对下一次背景润色生效；未发布或读取异常时回退代码内置默认模板。用户草稿、预设与导入文件的拼接结构由系统固定。',
    defaultValue: DEFAULT_CREATOR_POLISH_BACKGROUND_PROMPT,
    menu: { group: 'characters', label: '背景润色 prompt' },
  }),
  defineManagedConfig({
    key: CREATOR_POLISH_OPENING_PROMPT_KEY,
    kind: 'text',
    maxTextChars: CREATOR_POLISH_PROMPT_MAX_CHARS,
    schema: CreatorPolishPromptSchema,
    label: '角色卡开场白润色 prompt',
    description:
      '维护创作者建卡「开场白」AI 润色的完整 System Prompt（首发与兜底共用）。发布后立即对下一次开场白润色生效；未发布或读取异常时回退代码内置默认模板。用户草稿、预设与导入文件的拼接结构由系统固定。',
    defaultValue: DEFAULT_CREATOR_POLISH_OPENING_PROMPT,
    menu: { group: 'characters', label: '开场白润色 prompt' },
  }),
  defineManagedConfig({
    key: 'lobby_ranking_params',
    kind: 'json',
    schema: LobbyRankingParamsSchema,
    label: '推荐轮换与质量评分',
    description:
      '推荐页为全体用户轮换前 12 张优质角色，可设置换批间隔、重复上限和探索数量。轮换参数发布后生效，质量参数在下一次每日评分刷新后生效。',
    defaultValue: DEFAULT_LOBBY_RANKING_PARAMS,
    menu: { group: 'characters' },
  }),
  defineManagedConfig({
    key: NOVEL_FEED_CONFIG_KEY,
    kind: 'json',
    schema: NovelFeedConfigSchema,
    label: '小说推荐',
    description:
      '秘境「小说」书库（免费畅读 / 人气精选）的排序参数：每人每天一次质量加权随机顺序，权重 =（来源星标 + 本站喜欢 × platform_like_weight + base_weight）的 alpha 次方，alpha 越大越偏向好书、新鲜感越弱；读过或已喜欢的权重乘 seen_factor 往后放。免费畅读不含付费书（门槛见「小说付费」）。各后端进程每 10 分钟刷新一次后生效。没配或配错时用默认值（alpha 3、喜欢权重 30、基数 50、读过 0.3）。',
    defaultValue: DEFAULT_NOVEL_FEED_CONFIG,
    menu: { group: 'characters', label: '小说推荐' },
  }),
  defineManagedConfig({
    key: NOVEL_PAYWALL_CONFIG_KEY,
    kind: 'json',
    schema: NovelPaywallConfigSchema,
    label: '小说付费',
    description:
      '收藏量（来源星标 + 本站喜欢）≥ min_likes 的小说，非会员只能试读开头 trial_chars 字，之后开 VIP 或花 unlock_credits 星尘永久解锁这一本。enabled 关掉即全部免费。各后端进程每 10 分钟刷新一次后生效。没配时用默认值（开、999、1500 字、180 星尘）。',
    defaultValue: DEFAULT_NOVEL_PAYWALL_CONFIG,
    menu: { group: 'characters', label: '小说付费' },
  }),

  // ── 充值与会员 ──────────────────────────────────────────────────────────
  defineManagedConfig({
    key: 'miniapp_payment_plans',
    kind: 'json',
    schema: PaymentPlansRuntimeConfigSchema,
    label: '充值套餐',
    description: '星尘商店展示并用于下单校验的正式套餐，以及用户端可见的支付通道和默认通道。',
    defaultValue: [],
    menu: { group: 'monetization' },
  }),
  defineManagedConfig({
    key: 'vip_purchase_enabled',
    kind: 'json',
    schema: VipFeatureSwitchSchema,
    label: 'VIP 购买开关',
    description: '关闭时不能创建新的 VIP 订单。已创建订单仍按自己的商品快照履约。',
    defaultValue: false,
    menu: { group: 'monetization', view: 'vip_strategy' },
  }),
  defineManagedConfig({
    key: 'vip_reminders_enabled',
    kind: 'json',
    schema: VipFeatureSwitchSchema,
    label: 'VIP 到期提醒开关',
    description: '只控制提醒是否写入。提前天数、文案和时区不在这里配置，默认保持关闭。',
    defaultValue: false,
    menu: { group: 'monetization', view: 'vip_strategy' },
  }),
  defineManagedConfig({
    key: 'vip_plans_config',
    kind: 'json',
    schema: VipPlansConfigSchema,
    label: '月卡商品',
    description: '价格使用整数分。发布后只影响新创建的订单。',
    defaultValue: DEFAULT_VIP_PLANS_CONFIG,
    menu: { group: 'monetization', view: 'vip_strategy' },
  }),
  defineManagedConfig({
    key: 'vip_text_discount_rate',
    kind: 'json',
    schema: VipTextDiscountRateSchema,
    label: 'VIP 生成折扣率',
    description:
      '适用于文本、语音和图片付费生成。大于 0 且不超过 1；受理时固化，不重算已受理请求。',
    defaultValue: DEFAULT_VIP_TEXT_DISCOUNT_RATE,
    menu: { group: 'monetization', view: 'vip_strategy' },
  }),
  defineManagedConfig({
    key: 'vip_checkin_bonus_config',
    kind: 'json',
    schema: VipCheckinBonusConfigSchema,
    label: 'VIP 每日签到星尘',
    description:
      '有效 VIP 每日签到星尘绝对额（非加成）。配置里的 bonus_credits 与 main_credits 两项相加发放，新配置只填 main_credits。',
    defaultValue: DEFAULT_VIP_CHECKIN_BONUS_CONFIG,
    menu: { group: 'monetization', view: 'vip_strategy' },
  }),
  defineManagedConfig({
    key: VIP_RENEWAL_CONFIG_KEY,
    kind: 'json',
    schema: VipRenewalConfigSchema,
    label: 'VIP 临期续费',
    description:
      '会员到期前 7 天内续费月卡：按 price_cents（整数分）成交，并送 free_chat_days 天免费畅聊（平时开通送的天数在畅聊配置里）。续费价不低于月卡价时不打折。enabled 关掉即整套关闭：续费价、弹窗、横条、私信和提醒里的优惠文案都停。7 天窗口固定，不在这里配置。',
    defaultValue: { enabled: false, price_cents: 5288, free_chat_days: 6 },
    menu: { group: 'monetization', label: 'VIP 临期续费' },
  }),
  defineManagedConfig({
    key: 'feature_free_trial_limits',
    kind: 'json',
    schema: FeatureFreeTrialLimitsSchema,
    label: '媒体免费次数',
    description: '语音和初级图片分别配置，整数 0 到 20。0 表示关闭该功能的免费体验。',
    defaultValue: DEFAULT_FEATURE_FREE_TRIAL_LIMITS,
    menu: { group: 'monetization', view: 'vip_strategy' },
  }),

  // ── 用户增长 ────────────────────────────────────────────────────────────
  defineManagedConfig({
    key: 'miniapp_new_user_signup_bonus_credits',
    kind: 'json',
    schema: nonnegativeIntegerConfigSchema,
    label: '新用户赠送星尘',
    description: '新用户首次进入时一次性赠送的 bonus 星尘。',
    defaultValue: 398,
    menu: { group: 'growth' },
  }),
  defineManagedConfig({
    key: 'miniapp_checkin_new_user_credits',
    kind: 'json',
    schema: CheckinTierCreditsSchema,
    label: '新用户签到奖励',
    description: '非 VIP 且注册≤14 天的每日签到星尘绝对额。',
    defaultValue: DEFAULT_CHECKIN_NEW_USER_CREDITS,
    menu: { group: 'growth' },
  }),
  defineManagedConfig({
    key: 'miniapp_checkin_veteran_credits',
    kind: 'json',
    schema: CheckinTierCreditsSchema,
    label: '老用户签到奖励',
    description: '非 VIP 且注册>14 天的每日签到星尘绝对额。',
    defaultValue: DEFAULT_CHECKIN_VETERAN_CREDITS,
    menu: { group: 'growth' },
  }),
  defineManagedConfig({
    key: GROWTH_EXPERIMENTS_CONFIG_KEY,
    kind: 'json',
    schema: GrowthExperimentsConfigSchema,
    label: 'A/B 实验分流',
    description:
      '通用增长 A/B 实验配置（按 experiment_key 管理开关、新用户起算时间 eligible_since、万分比 split_bps、白名单 overrides 与分组 params）。关闭 enabled 立即回退默认逻辑；白名单不写 analytics.experiment_assignments、不污染 Grafana 看板。SOP 见 docs/ab-experiments-sop.md。',
    defaultValue: INITIAL_GROWTH_EXPERIMENTS_CONFIG,
    menu: { group: 'growth' },
  }),
  defineManagedConfig({
    key: 'miniapp_invite_reward_rules',
    kind: 'json',
    schema: InviteRewardRulesSchema,
    label: '裂变邀请奖励规则',
    description:
      '拉新送邀请人免费畅聊（简介链接与邀请链接同一套）：新人聊满达标轮数送 free_chat_days 天，新人首次付费送 free_chat_days 天；每个新人每条规则只发一次，接在邀请人现有畅聊之后顺延。关掉某条即停发。',
    defaultValue: DEFAULT_INVITE_REWARD_RULES,
    menu: { group: 'growth', view: 'invite_program' },
  }),
  defineManagedConfig({
    key: 'miniapp_invite_center_config',
    kind: 'json',
    schema: InviteCenterConfigSchema,
    label: '裂变邀请素材',
    description:
      '邀请中心素材：poster_url 为已发布海报图（2160×3840，支持直接上传 PNG/JPG/WEBP，也可贴 URL）；copy_templates 为已发布文案库（C 端刷新按钮轮换来源），{link} 会被替换为用户专属链接。',
    defaultValue: DEFAULT_INVITE_CENTER_CONFIG,
    menu: { group: 'growth', view: 'invite_program' },
  }),
  defineManagedConfig({
    key: 'miniapp_invite_entry_enabled',
    kind: 'json',
    schema: InviteEntryEnabledSchema,
    label: '裂变邀请入口开关',
    description:
      '裂变邀请入口总开关：关闭时 C 端隐藏邀请中心全部入口。生产环境先关后开，代码上线不等于功能上线。',
    defaultValue: false,
    menu: { group: 'growth', view: 'invite_program' },
  }),
  defineManagedConfig({
    key: BIO_LINK_CONFIG_KEY,
    kind: 'json',
    schema: BioLinkConfigSchema,
    label: '简介挂链接',
    description:
      'TG 简介挂上本人邀请链接（只认链接不认文字），每天第一次检测到挂着发 daily_credits 星尘；monthly_credits 只用于话术「每月白给 N 星尘」。intro_text 是一键复制时链接前那句话，整段（话术 + 空格 + 链接）不要超过 70 字。prompt 控制聊天里的弹窗：只弹注册满 min_account_age_days 天的老用户、最多 max_shows 次、间隔 min_interval_hours 小时。tutorial 是截图教程图片 URL（按系统，空则只显示文字步骤）。enabled 关掉全部入口隐藏。',
    defaultValue: DEFAULT_BIO_LINK_CONFIG,
    menu: { group: 'growth', label: '简介挂链接' },
  }),

  // ── 图片 ────────────────────────────────────────────────────────────────
  defineManagedConfig({
    key: 'image_plaza_model_catalog',
    kind: 'json',
    schema: ImagePlazaModelCatalogSchema,
    label: '模型管理',
    description: '管理图片广场模型、能力、画幅和各分辨率上架星尘价；用户端只读取已发布版本。',
    defaultValue: DEFAULT_IMAGE_PLAZA_MODEL_CATALOG,
    menu: { group: 'image', view: 'image_plaza' },
  }),
  defineManagedConfig({
    key: 'image_plaza_video_model_catalog',
    kind: 'json',
    schema: VideoPlazaModelCatalogSchema.transform(normalizeVideoPlazaCatalogOptions),
    label: '视频模型管理',
    description:
      '管理视频模型能力、Provider ID 与时长×清晰度×声音价格矩阵；发布前必须用真实参考价替换占位价格。',
    defaultValue: createDefaultVideoCatalog(),
    menu: { group: 'image', view: 'image_plaza' },
  }),
  defineManagedConfig({
    key: 'image_plaza_share_tip',
    kind: 'json',
    schema: ImagePlazaShareTipConfigSchema,
    label: '弹窗配置',
    description:
      '配置首次分享确认弹窗的中部文案与开关；顶图始终使用用户作品。仅支持 {rate} 与 {model}。',
    defaultValue: {
      enabled: true,
      title: '分享返还 {rate}',
      description: '让更多人看到你的 {model} 作品。',
      reference_note: '如使用参考图，参考图也会同时公开。',
      button_label: '分享至广场',
    },
    menu: { group: 'image', view: 'image_plaza' },
  }),
  defineManagedConfig({
    key: 'image_plaza_tags',
    kind: 'json',
    schema: ImagePlazaTagConfigSchema,
    label: '内容标签',
    description:
      '管理图片/视频共用的广场筛选标签与分组；“全部”为系统固定项，删除标签不会删除历史作品。',
    defaultValue: [
      {
        id: 'portrait',
        label: '人像',
        enabled: true,
        sort_order: 0,
        group_id: 'style',
        group_label: '风格',
        group_sort_order: 0,
        group_layout: 'chips',
      },
      {
        id: 'anime',
        label: '动漫',
        enabled: true,
        sort_order: 1,
        group_id: 'style',
        group_label: '风格',
        group_sort_order: 0,
        group_layout: 'chips',
      },
      {
        id: 'poster',
        label: '海报',
        enabled: true,
        sort_order: 2,
        group_id: 'style',
        group_label: '风格',
        group_sort_order: 0,
        group_layout: 'chips',
      },
    ],
    menu: { group: 'image', view: 'image_plaza' },
  }),

  // ── 客户端发布 ──────────────────────────────────────────────────────────
  defineManagedConfig({
    key: PLAYER_ASSISTANT_MANUAL_BUNDLE_KEY,
    kind: 'json',
    schema: PlayerAssistantManualBundleSchema,
    label: 'AI玩法助手手册包',
    description:
      'AI玩法助手《秘境玩家游玩手册》热发布完整包（manifest.json、Markdown 文档、提示词与 SVG 图解），推荐通过 pnpm admin player-manual diff / publish / rollback 管理。',
    defaultValue: DEFAULT_PLAYER_ASSISTANT_MANUAL_BUNDLE,
    menu: { group: 'dialogue', label: 'AI玩法助手手册' },
  }),
  defineManagedConfig({
    key: CREATOR_ASSISTANT_MANUAL_BUNDLE_KEY,
    kind: 'json',
    schema: CreatorAssistantManualBundleSchema,
    label: '写卡助手手册包',
    description:
      '写卡助手《秘境角色卡创作手册》热发布完整包（manifest.json、Markdown 文档、提示词与 SVG 图解），推荐通过 pnpm admin creator-manual diff / publish / rollback 管理。',
    defaultValue: DEFAULT_CREATOR_ASSISTANT_MANUAL_BUNDLE,
    menu: { group: 'characters', label: '写卡助手手册' },
  }),
  defineManagedConfig({
    key: ANDROID_CLIENT_UPDATE_CONFIG_KEY,
    kind: 'json',
    schema: AndroidClientUpdateConfigSchema,
    label: 'Android 客户端更新',
    description:
      '控制 Android 侧载应用（com.mijing.app）OTA 前端热更新与 APK 壳升级清单，支持多源 HTTPS 下载地址热切与一键回滚。',
    defaultValue: DEFAULT_ANDROID_CLIENT_UPDATE_CONFIG,
    menu: { group: 'client_release', label: 'Android 客户端更新' },
  }),
] as const;
