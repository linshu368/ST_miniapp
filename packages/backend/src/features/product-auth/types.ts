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

export type ProductUser = TelegramUser | EmailUser | WebTelegramUser;

export function isEmailUser(user: ProductUser): user is EmailUser {
  return 'method' in user && user.method === 'email';
}

export function isProductSessionUser(user: ProductUser): user is EmailUser | WebTelegramUser {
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
