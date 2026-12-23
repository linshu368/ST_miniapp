/**
 * 对话生图的运营配置：参数、判断、写画面词，缺任何一份都当作没开；「改画面」那份缺了只是退回普通写法。
 * 判断未成年的提示词没有代码兜底：读不到就不画，不能因为配置缺失跳过判断。
 */
import {
  CHAT_IMAGE_CONFIG_KEY,
  CHAT_IMAGE_GATE_PROMPT_KEY,
  CHAT_IMAGE_REDRAW_PROMPT_KEY,
  CHAT_IMAGE_WRITER_PROMPT_KEY,
  ChatImageConfigSchema,
  ChatImagePromptSchema,
  type ChatImageConfig,
} from '@miniapp/shared';
import { config } from '../../platform/config.js';
import { fetchRuntimeConfigEntries } from '../../platform/runtime-config.js';

export interface ChatImageRuntime {
  config: ChatImageConfig;
  gatePrompt: string;
  writerPrompt: string;
  redrawPrompt: string | null;
  /** 记进日志，出问题时知道是哪一版 */
  versions: { config: number; gate: number; writer: number; redraw: number };
}

const KEYS = [
  CHAT_IMAGE_CONFIG_KEY,
  CHAT_IMAGE_GATE_PROMPT_KEY,
  CHAT_IMAGE_WRITER_PROMPT_KEY,
  CHAT_IMAGE_REDRAW_PROMPT_KEY,
] as const;

/** null = 功能关闭（开关没开、提示词没发布、内容不合格或上游没配 key） */
export async function readChatImageRuntime(): Promise<ChatImageRuntime | null> {
  if (!config.deepseek.apiKey || !config.imagePlaza.apiKey) return null;
  const entries = await fetchRuntimeConfigEntries(KEYS);
  const params = entries.get(CHAT_IMAGE_CONFIG_KEY);
  const gate = entries.get(CHAT_IMAGE_GATE_PROMPT_KEY);
  const writer = entries.get(CHAT_IMAGE_WRITER_PROMPT_KEY);
  const redraw = entries.get(CHAT_IMAGE_REDRAW_PROMPT_KEY);
  const parsedConfig = ChatImageConfigSchema.safeParse(params?.value);
  const gatePrompt = ChatImagePromptSchema.safeParse(gate?.textValue);
  const writerPrompt = ChatImagePromptSchema.safeParse(writer?.textValue);
  const redrawPrompt = ChatImagePromptSchema.safeParse(redraw?.textValue);
  if (!parsedConfig.success || !parsedConfig.data.enabled) return null;
  if (!gatePrompt.success || !writerPrompt.success) return null;
  return {
    config: parsedConfig.data,
    gatePrompt: gatePrompt.data,
    writerPrompt: writerPrompt.data,
    redrawPrompt: redrawPrompt.success ? redrawPrompt.data : null,
    versions: {
      config: params?.version ?? 0,
      gate: gate?.version ?? 0,
      writer: writer?.version ?? 0,
      redraw: redraw?.version ?? 0,
    },
  };
}
