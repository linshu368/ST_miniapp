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
  /^\/api\/characters\/recommendation$/,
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

export type GuestDecision =
  | { kind: 'allow' }
  | { kind: 'silent' }
  | { kind: 'login'; reason: LoginReason };

export function guestDecision(path: string, method: string): GuestDecision {
  const pathname = path.split('?')[0]!;
  if (pathname.startsWith('/api/auth/')) return { kind: 'allow' };
  if (method === 'GET' || method === 'HEAD')
    return PUBLIC_READS.some((rule) => rule.test(pathname))
      ? { kind: 'allow' }
      : { kind: 'silent' };
  if (SILENT_WRITES.some((rule) => rule.test(pathname))) return { kind: 'silent' };
  return {
    kind: 'login',
    reason: WRITE_REASONS.find(([rule]) => rule.test(pathname))?.[1] ?? 'feature',
  };
}
