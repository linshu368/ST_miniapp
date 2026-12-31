import type { LoginReason } from '@/lib/auth/login-sheet';

/**
 * Web 游客的请求守卫（体验层，安全边界在后端：写接口一律要登录）。
 * - 公开读：照常发；
 * - 其他读、后台静默写：不发，静默失败（页面按空/失败处理，不弹框）；
 * - 其他写（用户点了什么）：不发，弹登录。
 */
const ID = '[0-9a-f-]{36}';
const PUBLIC_READS = [
  /^\/api\/client-policy$/,
  /^\/api\/client-update\/android$/,
  /^\/api\/payment\/plans$/,
  /^\/api\/characters$/,
  /^\/api\/characters\/social$/,
  new RegExp(`^/api/characters/${ID}(/social|/comments)?$`),
  new RegExp(`^/api/creators/${ID}/characters$`),
  new RegExp(`^/api/character-wishes(/${ID})?$`),
  /^\/api\/novels\/feed$/,
  new RegExp(`^/api/novels/${ID}(/chapters/\\d+)?$`),
  /^\/api\/image-plaza\/(config|feed|feed\/tag-counts)$/,
  new RegExp(`^/api/image-plaza/works/${ID}$`),
  new RegExp(`^/api/image-plaza/video-artifacts/${ID}/playback$`),
];
/** 页面自己发的后台写：游客没有账号，丢掉即可，不能因此弹登录。 */
const SILENT_WRITES = [
  /^\/api\/characters\/(recommendation|latest-seen)$/,
  new RegExp(`^/api/novels/${ID}/progress$`),
  /^\/api\/image-plaza\/playback-observations$/,
  /^\/api\/telemetry\//,
  /^\/api\/growth\//,
  /^\/api\/usage-time/,
  /^\/api\/invite\//,
];
const WRITE_REASONS: Array<[RegExp, LoginReason]> = [
  [/\/favorites?(\/|$)/, 'favorite'],
  [/\/like$/, 'like'],
  [/\/comments$/, 'comment'],
  [/\/unlock$/, 'unlock'],
  [/^\/api\/payment\//, 'pay'],
  [/^\/api\/(image-plaza|creator)\//, 'create'],
  [/^\/api\/(v1\/)?(chat|conversations)/, 'chat'],
];

/**
 * 选了「先以游客身份聊聊」之后放行的聊天接口（和后端 config.guestChat 一一对应）。
 * 点赞、分支、改消息、改名、删除、模型与设置等仍走下面的规则弹注册。
 */
const GUEST_CHAT_READS = [
  /^\/api\/v1\/conversations$/,
  /^\/api\/v1\/conversations\/groups$/,
  new RegExp(`^/api/v1/conversations/${ID}$`),
  // 大世界卡的对话页靠它才画得出来，少了就一直停在加载页
  new RegExp(`^/api/v1/conversations/${ID}/advanced-view$`),
  /^\/api\/v1\/generation-config$/,
];
const GUEST_CHAT_WRITES = [
  /^\/api\/v1\/conversations$/,
  new RegExp(`^/api/v1/conversations/${ID}/(messages|regenerate|cancel|first-token)$`),
];

export type GuestDecision =
  | { kind: 'allow' }
  | { kind: 'silent' }
  | { kind: 'login'; reason: LoginReason };

export function guestDecision(path: string, method: string, guestChat = false): GuestDecision {
  const pathname = path.split('?')[0]!;
  if (pathname.startsWith('/api/auth/')) return { kind: 'allow' };
  const read = method === 'GET' || method === 'HEAD';
  if (
    guestChat &&
    (read ? GUEST_CHAT_READS : GUEST_CHAT_WRITES).some((rule) => rule.test(pathname))
  )
    return { kind: 'allow' };
  if (read)
    return PUBLIC_READS.some((rule) => rule.test(pathname))
      ? { kind: 'allow' }
      : { kind: 'silent' };
  if (SILENT_WRITES.some((rule) => rule.test(pathname))) return { kind: 'silent' };
  const reason = WRITE_REASONS.find(([rule]) => rule.test(pathname))?.[1] ?? 'feature';
  // 已在以游客身份聊：剩下的聊天写（分支、改消息、改名…）是要账号的功能，不再给游客入口。
  return { kind: 'login', reason: guestChat && reason === 'chat' ? 'feature' : reason };
}
