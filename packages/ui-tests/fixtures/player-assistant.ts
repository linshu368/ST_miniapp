import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PLAYER_ASSISTANT_DEFAULT_WELCOME,
  PLAYER_ASSISTANT_HANDOFF_MARKER,
  PLAYER_ASSISTANT_HANDOFF_NOTICE,
  PLAYER_ASSISTANT_MIN_HANDOFF_ROUNDS,
  PlayerAssistantChatRequestSchema,
  PlayerAssistantHandoffRequestSchema,
  countPlayerAssistantCompletedRounds,
  type GetSupportConversationData,
  type PlayerAssistantDocData,
  type PlayerAssistantHandoffData,
  type PlayerAssistantManualTreeData,
  type SendSupportMessageData,
  type SendSupportMessageRequest,
  type SupportMessage,
} from '@miniapp/shared';

const MANUAL_DIR = fileURLToPath(
  new URL('../../backend/src/features/player-assistant/manual', import.meta.url)
);

function isSafePath(rel: string): boolean {
  if (!rel || rel.startsWith('/') || rel.includes('..') || rel.includes('\\')) return false;
  return /^[a-zA-Z0-9._/-]+$/.test(rel);
}

function stripFrontmatter(md: string): string {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/u, '').trim();
}

function buildPreviewReply(question: string, completedBefore: number): string {
  const wantsHuman = /人工|联系客服|找客服|真人|bug|扣费|充值不到账|建议/i.test(question);
  if (wantsHuman && completedBefore + 1 >= PLAYER_ASSISTANT_MIN_HANDOFF_ROUNDS) {
    return `明白，这类问题可以直接交给人工支持跟进。点击下方按钮会自动把我们刚才的排查记录带过去，并跳转到「人工支持」界面留言；如果人工暂时没及时回复，你也可以随时继续在这里问我。\n${PLAYER_ASSISTANT_HANDOFF_MARKER}`;
  }
  if (wantsHuman) {
    return '我可以先帮你快速排查一下具体情况～请详细说说你遇到的是玩法设置、模型回复效果，还是充值/页面异常？绝大多数问题直接就能在这里自助解决。';
  }
  if (/自定义|手写|听话/.test(question)) {
    return '想让角色更听话，推荐直接点输入区「自定义」里的**文风偏好**或新建一条**自己加的回复风格**并点亮——玩家亲手写下的要求享有极高遵循优先级。\n\n想看完整写法示例，可以点开：[手写要求高阶指南](02-chat-experience/handwritten-rules-guide.md)';
  }
  if (/聊崩|复读|ooc/i.test(question)) {
    return '遇到聊崩或复读，最稳的三步急救是：① 先点最新回复右下角「换一个回复」；② 若前两轮已经带偏，长按/编辑最近 10 轮内的那条消息删掉复读片段；③ 想保留原线同时重走，用「分支到新聊天」免费存档。\n\n完整速查见：[聊崩 10 秒急救速查](02-chat-experience/chat-rescue-playbook.md)';
  }
  return '这是本地预览模式的「AI玩法助手」模拟回复。你可以展开上方《秘境玩家游玩手册》直接查看全部 5 大模块与 8 张图文示意图（点击图片支持全屏双指缩放）。\n\n推荐从这里逛起：[秘境玩家游玩手册 · 总览](README.md)';
}

function formatPreviewHandoffTranscript(
  messages: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>
): string {
  const rounds = countPlayerAssistantCompletedRounds(messages);
  const lines = messages.map((m) => {
    const clean = m.content.split(PLAYER_ASSISTANT_HANDOFF_MARKER).join('').trim();
    return `${m.role === 'user' ? '玩家' : 'AI助手'}：${clean}`;
  });
  return [
    '【AI玩法助手 · 转人工支持】',
    '────────────────',
    `与 AI玩法助手对话记录（已完成 ${rounds} 轮）：`,
    ...lines,
  ].join('\n');
}

function writeJson(res: ServerResponse, data: unknown) {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ success: true, data }));
}

/** UI 预览与 Playwright 用例使用的 AI玩法助手 + 人工支持联动路由（读取真实手册图文，支持带记录直跳人工支持）。 */
export function createPlayerAssistantFixture() {
  let supportMessages: SupportMessage[] = [];
  const handledHandoffIds = new Set<string>();

  async function loadManual(): Promise<PlayerAssistantManualTreeData> {
    const raw = JSON.parse(await readFile(path.join(MANUAL_DIR, 'manifest.json'), 'utf8')) as {
      doc_id: string;
      title: string;
      updated_at: string;
      assistant_policy?: {
        name?: string;
        welcome_message?: string;
        escalation_notice?: string;
      };
      entry: { id: string; title: string; path: string };
      modules: PlayerAssistantManualTreeData['modules'];
    };
    return {
      doc_id: raw.doc_id,
      title: raw.title,
      updated_at: raw.updated_at,
      assistant_name: raw.assistant_policy?.name || 'AI玩法助手',
      welcome_message: raw.assistant_policy?.welcome_message || PLAYER_ASSISTANT_DEFAULT_WELCOME,
      escalation_notice:
        raw.assistant_policy?.escalation_notice ||
        '日常玩法与使用疑惑请优先通过 AI玩法助手自助解决；提建议、优化方向或 Bug 解决请前往「我的 → 人工支持」。',
      entry: raw.entry,
      modules: raw.modules,
    };
  }

  function handleSupportRoutes(
    method: string,
    reqPath: string,
    body: unknown,
    res: ServerResponse
  ): boolean {
    if (method === 'GET' && reqPath === '/api/support/conversation') {
      const data: GetSupportConversationData = {
        conversation:
          supportMessages.length > 0
            ? { id: 'preview-support-conv', status: 'open', messages: supportMessages }
            : null,
      };
      writeJson(res, data);
      return true;
    }
    if (method === 'POST' && reqPath === '/api/support/read') {
      writeJson(res, { has_unread: false });
      return true;
    }
    if (method === 'POST' && reqPath === '/api/support/messages') {
      const input = (body ?? {}) as Partial<SendSupportMessageRequest>;
      const existing = input.client_msg_id
        ? supportMessages.find((m) => m.client_msg_id === input.client_msg_id)
        : undefined;
      if (existing) {
        writeJson(res, { message: existing } satisfies SendSupportMessageData);
        return true;
      }
      const message: SupportMessage = {
        id: randomUUID(),
        sender: 'user',
        body: String(input.body ?? ''),
        image_url: null,
        client_msg_id: input.client_msg_id ?? null,
        created_at: new Date().toISOString(),
      };
      supportMessages = [...supportMessages, message];
      writeJson(res, { message } satisfies SendSupportMessageData);
      return true;
    }
    return false;
  }

  return {
    reset() {
      supportMessages = [];
      handledHandoffIds.clear();
    },
    async handleHttp(
      method: string,
      reqPath: string,
      url: URL,
      body: unknown,
      res: ServerResponse
    ): Promise<boolean> {
      if (handleSupportRoutes(method, reqPath, body, res)) return true;

      if (method === 'GET' && reqPath === '/api/player/assistant/manual/asset') {
        const assetPath = url.searchParams.get('path') ?? '';
        if (!isSafePath(assetPath) || !assetPath.endsWith('.svg')) return false;
        try {
          const svg = await readFile(path.join(MANUAL_DIR, assetPath), 'utf8');
          res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8' });
          res.end(svg);
          return true;
        } catch {
          return false;
        }
      }

      if (method === 'POST' && reqPath === '/api/player/assistant/chat') {
        const parsed = PlayerAssistantChatRequestSchema.parse(body);
        const lastQuestion = parsed.messages[parsed.messages.length - 1]?.content ?? '';
        const completedBefore = countPlayerAssistantCompletedRounds(parsed.messages);
        const replyText = buildPreviewReply(lastQuestion, completedBefore);
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' });
        for (let i = 0; i < replyText.length; i += 24) {
          res.write(`${JSON.stringify({ type: 'delta', text: replyText.slice(i, i + 24) })}\n`);
        }
        res.end(`${JSON.stringify({ type: 'done' })}\n`);
        return true;
      }

      if (method === 'GET' && reqPath === '/api/player/assistant/manual') {
        writeJson(res, await loadManual());
        return true;
      }

      if (method === 'GET' && reqPath === '/api/player/assistant/manual/doc') {
        const docPath = url.searchParams.get('path') || 'README.md';
        if (!isSafePath(docPath) || !docPath.endsWith('.md')) return false;
        const markdown = stripFrontmatter(await readFile(path.join(MANUAL_DIR, docPath), 'utf8'));
        const doc: PlayerAssistantDocData = {
          path: docPath,
          title: docPath.split('/').pop()?.replace(/\.md$/, '') || '秘境玩家游玩手册',
          markdown,
          updated_at: '2026-12-14',
        };
        writeJson(res, doc);
        return true;
      }

      if (method === 'POST' && reqPath === '/api/player/assistant/handoff') {
        const parsed = PlayerAssistantHandoffRequestSchema.parse(body);
        if (!handledHandoffIds.has(parsed.handoff_id)) {
          handledHandoffIds.add(parsed.handoff_id);
          supportMessages = [
            ...supportMessages,
            {
              id: randomUUID(),
              sender: 'user',
              body: formatPreviewHandoffTranscript(parsed.messages),
              image_url: null,
              client_msg_id: parsed.handoff_id,
              created_at: new Date().toISOString(),
            },
          ];
        }
        const receipt: PlayerAssistantHandoffData = {
          transferred: true,
          notice: PLAYER_ASSISTANT_HANDOFF_NOTICE,
          support_path: '/profile/support',
        };
        writeJson(res, receipt);
        return true;
      }

      return false;
    },
  };
}
