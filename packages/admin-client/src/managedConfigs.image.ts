import {
  CHAT_IMAGE_CONFIG_KEY,
  CHAT_IMAGE_GATE_PROMPT_KEY,
  CHAT_IMAGE_PROMPT_MAX_CHARS,
  CHAT_IMAGE_REDRAW_PROMPT_KEY,
  CHAT_IMAGE_WRITER_PROMPT_KEY,
  ChatImageConfigSchema,
  ChatImagePromptSchema,
  DEFAULT_CHAT_IMAGE_CONFIG,
  DEFAULT_IMAGE_PLAZA_PRICING_FACTORS,
  ImagePlazaModelCatalogSchema,
  ImagePlazaShareTipConfigSchema,
  ImagePlazaTagConfigSchema,
  VideoPlazaModelCatalogSchema,
} from '@miniapp/shared';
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

export const IMAGE_CONFIGS = [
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
  defineManagedConfig({
    key: CHAT_IMAGE_CONFIG_KEY,
    kind: 'json',
    schema: ChatImageConfigSchema,
    label: '生图参数与价格',
    description:
      '对话生图：聊天页回复下面的图片按钮。这里管总开关、每张星尘和出图参数；参数、写画面词、未成年判断都发布后才会出按钮，发布后约半分钟生效。',
    defaultValue: DEFAULT_CHAT_IMAGE_CONFIG,
    menu: { group: 'image', view: 'chat_image' },
  }),
  defineManagedConfig({
    key: CHAT_IMAGE_GATE_PROMPT_KEY,
    kind: 'text',
    maxTextChars: CHAT_IMAGE_PROMPT_MAX_CHARS,
    schema: ChatImagePromptSchema,
    label: '生图未成年判断 prompt',
    description:
      '每次画之前单独判断一轮，判为涉及未成年就直接停，不扣费；没判出结果也不会画。输出格式由系统固定追加在后面，这里不用写。没有发布可用版本时整个对话生图关闭。',
    defaultValue: '',
    menu: { group: 'image', view: 'chat_image' },
  }),
  defineManagedConfig({
    key: CHAT_IMAGE_WRITER_PROMPT_KEY,
    kind: 'text',
    maxTextChars: CHAT_IMAGE_PROMPT_MAX_CHARS,
    schema: ChatImagePromptSchema,
    label: '生图写画面词 prompt',
    description:
      '判断通过后，把回复写成给出图模型的英文标签。输出格式和示例由系统固定追加在后面，画质词也由系统加，这里不用写。没有发布可用版本时整个对话生图关闭。',
    defaultValue: '',
    menu: { group: 'image', view: 'chat_image' },
  }),
  defineManagedConfig({
    key: CHAT_IMAGE_REDRAW_PROMPT_KEY,
    kind: 'text',
    maxTextChars: CHAT_IMAGE_PROMPT_MAX_CHARS,
    schema: ChatImagePromptSchema,
    label: '生图改画面 prompt',
    description:
      '玩家在大图下面写一句话重画时才用：接在写画面词 prompt 后面，在他正在看的那张图的画面词上改，决定加哪些（request）、拿掉哪些（remove），没提到的原样保留。没有发布时仍能重画，但会从那条回复重新写起。',
    defaultValue: '',
    menu: { group: 'image', view: 'chat_image' },
  }),
] as const;
