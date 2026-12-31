const SITE = '秘境';

/** 浏览器标签和历史记录里的页面名；名字跟底栏、页头一致。键是 routes.ts 里的路由路径。 */
const PAGE_NAMES: Record<string, string> = {
  '/characters': '发现',
  '/chats': '对话',
  '/chat/[characterId]': '聊天',
  '/chat/[characterId]/voice/[messageId]': '聊天',
  '/novels': '小说',
  '/novels/[id]/read': '阅读',
  '/dramas': '剧场',
  '/dramas/[id]': '剧场',
  '/watch': '剧场',
  '/create': '影像',
  '/create/studio/[conversationId]': '生成',
  '/create/work/[workId]': '作品',
  '/creation': '创作',
  '/creation/characters/new': '创建角色',
  '/creation/characters/[id]/edit': '编辑角色',
  '/creation/advanced/import': '导入',
  '/creation/advanced/[id]': '大世界卡',
  '/creation/mods': 'MOD',
  '/creation/mods/[id]': 'MOD',
  '/creation/data': '创作数据',
  '/creators/[id]': '作者主页',
  '/wishes': '心愿墙',
  '/wishes/[id]': '心愿详情',
  '/wishes/[id]/allocate': '分悬赏',
  '/profile': '我的',
  '/profile/invite': '邀请中心',
  '/profile/messages': '消息中心',
  '/profile/messages/[id]': '消息中心',
  '/profile/orders': '我的订单',
  '/profile/recharge': '充值',
  '/profile/recharge/[orderId]': '充值',
  '/profile/spending': '星尘明细',
  '/profile/support': '人工支持',
  '/vip': 'VIP 会员',
  '/auth/login': '登录',
  '/auth/register': '注册',
  '/auth/forgot': '找回密码',
  '/auth/reset': '重设密码',
  '/auth/verify-email': '验证邮箱',
  '/legal/terms': '用户协议',
  '/legal/privacy': '隐私政策',
};

export function webDocumentTitle(routePath: string | undefined): string {
  const name = routePath ? PAGE_NAMES[routePath] : undefined;
  return name ? `${name} · ${SITE}` : SITE;
}
