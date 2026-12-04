import type { TelegramUser } from '../../middleware/auth.js';

/** Email accounts deliberately have no Telegram ID or Telegram profile. */
export interface EmailUser {
  businessUserId: string;
  createdAt: string;
  authSubject: string;
  method: 'email';
  id?: never;
}

export interface WebTelegramUser extends TelegramUser {
  businessUserId: string;
  createdAt: string;
  method: 'telegram';
}

/**
 * Web 游客临时身份：无邮箱的业务用户，只能用声明了 guestChat 的聊天接口（见 middleware/product-auth）。
 * 其余接口在中间件就被拦下或当匿名，业务代码见不到它，因此不会被误判成 Telegram 身份。
 */
export interface GuestUser {
  businessUserId: string;
  createdAt: string;
  method: 'guest';
  id?: never;
}

export type ProductUser = TelegramUser | EmailUser | WebTelegramUser | GuestUser;

export function isEmailUser(user: ProductUser): user is EmailUser {
  return 'method' in user && user.method === 'email';
}

export function isGuestUser(user: ProductUser | undefined): user is GuestUser {
  return Boolean(user && 'method' in user && user.method === 'guest');
}

export function isProductSessionUser(
  user: ProductUser
): user is EmailUser | WebTelegramUser | GuestUser {
  return 'businessUserId' in user;
}

export class ProductAuthError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'ProductAuthError';
  }
}
