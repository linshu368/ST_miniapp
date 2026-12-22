import {
  PutCharacterMySettingsRequestSchema,
  PutCharacterStatusBarRequestSchema,
  STATUS_BAR_EXAMPLES,
  type CharacterStatusBarData,
  type GetCharacterMySettingsData,
  type StatusBarTemplate,
} from '@miniapp/shared';

/** 作者写的回复要求（虚构）：故意写到超过 6 行，用来看折叠与展开。 */
const AUTHOR_REPLY_GUIDE = [
  '林晚说话短，一句不超过二十字，很少用感叹号。',
  '先写她的动作和周围的声音，再写对白；对白单独成段。',
  '每轮结尾停在她的一个动作或一句问话上，不替玩家做决定、不写玩家说了什么。',
  '雨夜、旧唱片店、楼道里的灯是这张卡的固定场景，换场景时先交代时间。',
  '她对陌生人客气但有距离，熟了以后会开很冷的玩笑。',
  '不要总结前情，不要在结尾写旁白感想。',
  '涉及回忆时用过去时，一段只写一个回忆片段。',
].join('\n');

/** 工具箱「对话设置」：我的人设、补充设定、回复要求、状态栏。虚构数据，只在内存里改。 */
export function createChatToolsFixture() {
  const initial = (): GetCharacterMySettingsData => ({
    notes: '',
    persona: { mode: 'default', persona_id: null },
    personas: [
      {
        id: '8a000000-0000-4000-8000-000000000001',
        name: '夜班调酒师',
        description: '二十六岁，夜班调酒师，话不多，记性很好。',
        is_default: true,
      },
      {
        id: '8a000000-0000-4000-8000-000000000002',
        name: '旅行摄影师',
        description: '三十岁，到处拍照，习惯先观察再开口。',
        is_default: false,
      },
    ],
    reply_guide: { author: AUTHOR_REPLY_GUIDE, off: false },
  });
  const card: StatusBarTemplate = STATUS_BAR_EXAMPLES[0]!.template;
  let settings = initial();
  let mine: StatusBarTemplate | null = null;
  const statusBar = (): CharacterStatusBarData => ({
    source: mine ? 'player' : 'card',
    template: mine ?? card,
    cardTemplate: card,
  });
  return {
    reset() {
      settings = initial();
      mine = null;
    },
    /** 接手续章：分享者带来的补充设定和人设自动挂上，名字存成 {{user}}（和真实接口一致）。 */
    adoptContinuation() {
      const id = '8a000000-0000-4000-8000-000000000003';
      // 同一张续章只带来一份；next dev 的 Strict Mode 会把创建对话发两次。
      if (settings.personas.some((persona) => persona.id === id)) return;
      settings = {
        ...settings,
        notes: '{{user}}和旅人在车站见过一面。',
        persona: { mode: 'persona', persona_id: id },
        personas: [
          ...settings.personas,
          {
            id,
            name: '{{user}}',
            description: '{{user}}，离家三年的植物学者，随身带着标本册。',
            is_default: false,
            scoped: true,
          },
        ],
      };
    },
    handle(method: string, path: string, body: unknown): unknown | undefined {
      if (/^\/api\/characters\/[^/]+\/my-settings$/.test(path)) {
        if (method === 'PUT') {
          const { reply_guide_off, ...rest } = PutCharacterMySettingsRequestSchema.parse(body);
          settings = { ...settings, ...rest };
          if (reply_guide_off !== undefined && settings.reply_guide)
            settings = {
              ...settings,
              reply_guide: { ...settings.reply_guide, off: reply_guide_off },
            };
        }
        return settings;
      }
      if (/^\/api\/characters\/[^/]+\/status-bar$/.test(path)) {
        if (method === 'PUT') mine = PutCharacterStatusBarRequestSchema.parse(body).template;
        if (method === 'DELETE') mine = null;
        return statusBar();
      }
      return undefined;
    },
  };
}
