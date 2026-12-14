import {
  PLAYER_ASSISTANT_STAGE_GAP_MS,
  buildPlayerAssistantContextWindow,
  type PlayerAssistantChatRequest,
  type PlayerAssistantPageContext,
  type PlayerAssistantPageKind,
} from '@miniapp/shared';
import type { PlayerAssistantUiMessage } from '@/stores/player-assistant-store';
import { stripPlayerHandoffMarker } from './player-assistant-handoff';

export const QUICK_PROMPTS_BY_PAGE: Record<
  PlayerAssistantPageKind,
  { label: string; text: string }[]
> = {
  chat: [
    {
      label: '怎么让模型更听话',
      text: '怎么写自定义指令、补充设定和我的人设，角色才会更听话、不跑偏？',
    },
    {
      label: '聊崩/复读怎么救',
      text: '角色聊崩了、OOC 或者开始复读，有什么最稳的急救办法？',
    },
    {
      label: '引擎档位怎么选',
      text: '畅聊、轻量、标准、旗舰几个引擎档位有什么区别？该怎么选？',
    },
    {
      label: '记忆栏与状态栏',
      text: '状态栏、记忆栏和长期记忆分别是干嘛的？怎么配合用最稳？',
    },
  ],
  chats: [
    {
      label: '会话分组与置顶',
      text: '对话太多怎么用文件夹分组和置顶管理？删文件夹会删聊天记录吗？',
    },
    {
      label: '分支存档怎么用',
      text: '想同一段剧情走不同结局，怎么用分支功能多线存档？',
    },
    {
      label: '聊几百轮会忘吗',
      text: '同一个角色聊很久会忘事吗？长期记忆和记忆栏怎么配合保鲜？',
    },
    {
      label: '聊崩了怎么急救',
      text: '角色聊着聊着 OOC 或复读了，怎么快速把剧情救回来？',
    },
  ],
  lobby: [
    {
      label: '新手怎么快速上手',
      text: '刚来秘境，怎么快速挑到喜欢的角色，并把对话聊出沉浸感？',
    },
    {
      label: '免费畅聊怎么用',
      text: '免费畅聊福利怎么领、什么时候能用，额度用完后会怎样？',
    },
    {
      label: '星尘与 VIP 区别',
      text: '星尘和 VIP 分别有什么用？平时怎么领免费星尘？',
    },
    {
      label: '许愿池与图文区',
      text: '大厅里的许愿池、秘境文库和图文广场都是干嘛的？',
    },
  ],
  profile: [
    {
      label: 'VIP 权益有哪些',
      text: 'VIP 有哪些具体权益？免费畅聊和星尘折扣怎么生效？',
    },
    {
      label: '怎么领免费星尘',
      text: '平时有哪些方式可以领免费星尘或畅聊福利？',
    },
    {
      label: '对话效果怎么调',
      text: '想让角色回复更合胃口，自定义、人设和补充设定怎么配合？',
    },
    {
      label: '免费畅聊规则',
      text: '免费畅聊怎么获得、什么时候开放，额度用完会自动切付费吗？',
    },
  ],
  support: [
    {
      label: '怎么让模型更听话',
      text: '怎么写自定义指令、补充设定和我的人设，角色才会更听话、不跑偏？',
    },
    {
      label: '聊崩/复读怎么救',
      text: '角色聊崩了、OOC 或者开始复读，有什么最稳的急救办法？',
    },
    {
      label: '免费畅聊怎么用',
      text: '免费畅聊怎么获得、什么时候开放，额度用完会自动切付费吗？',
    },
    {
      label: '星尘与 VIP 权益',
      text: '星尘和 VIP 分别有什么用？平时怎么领免费星尘？',
    },
  ],
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatClockLabel(ts: number, nowMs: number): string {
  const d = new Date(ts);
  const now = new Date(nowMs);
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  if (ts >= startOfToday) return `今天 ${time}`;
  if (ts >= startOfYesterday) return `昨天 ${time}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${time}`;
}

/** 当相邻问答间隔超过 30 分钟（或首条已是早期历史）时生成时间阶段分割标签。 */
export function formatStageDividerLabel(
  prevCreatedAt: number | null,
  createdAt: number,
  nowMs: number = Date.now()
): string | null {
  if (prevCreatedAt === null) {
    if (nowMs - createdAt > PLAYER_ASSISTANT_STAGE_GAP_MS) {
      return `${formatClockLabel(createdAt, nowMs)} · 历史提问`;
    }
    return null;
  }
  if (createdAt - prevCreatedAt <= PLAYER_ASSISTANT_STAGE_GAP_MS) {
    return null;
  }
  const clock = formatClockLabel(createdAt, nowMs);
  return nowMs - createdAt <= PLAYER_ASSISTANT_STAGE_GAP_MS ? `${clock} · 当前对话` : clock;
}

/** 按时间阶段构建发给后端的请求负载：主 messages 完整保留当前阶段，早期阶段退为轻量参考摘要。 */
export function preparePlayerAssistantChatPayload(
  messages: readonly PlayerAssistantUiMessage[],
  pageContext: PlayerAssistantPageContext | undefined,
  nowMs: number = Date.now()
): PlayerAssistantChatRequest {
  const cleaned = messages
    .map((m) => ({
      id: m.id,
      role: m.role,
      content: stripPlayerHandoffMarker(m.content).trim(),
      createdAt: m.createdAt,
    }))
    .filter((m) => m.content.length > 0);

  const win = buildPlayerAssistantContextWindow(cleaned, nowMs);
  return {
    messages: win.messages,
    ...(pageContext ? { pageContext } : {}),
    ...(win.earlierHistory.length > 0 ? { earlierHistory: win.earlierHistory } : {}),
    ...(win.stageDurationMinutes >= 1 ? { stageDurationMinutes: win.stageDurationMinutes } : {}),
  };
}
