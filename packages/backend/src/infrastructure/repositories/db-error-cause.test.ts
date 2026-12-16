import { describe, expect, it } from 'vitest';
import { throwConversationRpcError, ConversationRepositoryError } from './conversation-errors.js';
import { toFolderError, ChatFolderRepositoryError } from './ChatFolderRepository.js';
import { safeError } from '../../platform/observability/events.js';
import { toDbFunctionError } from '../../lib/db.js';
import { walletBalanceReason, WalletInsufficientBalanceError } from './wallet-errors.js';

describe('database error conversion diagnostics', () => {
  it.each(['PGRST202', '42P01', 'ECONNRESET'])(
    'retains %s in the safe cause without private messages',
    (code) => {
      const original = { code, message: 'private fixture body', details: 'private fixture detail' };
      let caught: unknown;
      try {
        throwConversationRpcError(original, 'compatible message');
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).cause).toBe(original);
      expect((caught as Error).message).toBe('compatible message：private fixture body');
      expect(safeError(caught).cause?.code).toBe(code);
      expect(JSON.stringify(safeError(caught))).not.toContain('private fixture');
    }
  );

  it('keeps mapped public codes and original causes separate', () => {
    const original = { code: 'P0002', message: 'private fixture' };
    let caught: unknown;
    try {
      throwConversationRpcError(original, 'fixture');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConversationRepositoryError);
    expect(caught).toMatchObject({ code: 'session_not_found', cause: original });
    expect(safeError(caught).cause?.code).toBe('P0002');
  });

  it.each([
    ['23503', 'folder_not_found'],
    ['23505', 'folder_name_taken'],
    ['PGRST202', 'folders_unavailable'],
  ])('retains folder mapping %s and its database cause', (code, publicCode) => {
    const original = { code, message: 'private fixture' };
    const error = toFolderError(original, 'fixture');
    expect(error).toBeInstanceOf(ChatFolderRepositoryError);
    expect(error).toMatchObject({ code: publicCode, cause: original });
    expect(safeError(error).cause?.code).toBe(code);
    expect(JSON.stringify(safeError(error))).not.toContain('private fixture');
  });

  it('keeps unknown database errors diagnosable without forwarding arbitrary codes', () => {
    const original = { code: 'private-code', message: 'private fixture' };
    const error = toFolderError(original, 'compatible fallback');
    expect(error.message).toBe('compatible fallback：private fixture');
    expect(error.cause).toBe(original);
    expect(JSON.stringify(safeError(error))).not.toContain('private');
  });
});

// 直连调用的报错要能被原来按 PostgREST 写的判定认出；样本取自生产库实测的 Prisma 报错形状（2026-12-07）。
describe('direct database function errors', () => {
  const prismaRawError = (code: string, message: string) =>
    Object.assign(new Error('Raw query failed'), {
      name: 'PrismaClientKnownRequestError',
      code: 'P2010',
      meta: { code, message },
    });

  it('maps a busy session to the same public code as REST', () => {
    const error = toDbFunctionError(prismaRawError('55006', 'ERROR: session busy'));
    expect(error).toMatchObject({ code: '55006', message: 'session busy' });
    expect(() => throwConversationRpcError(error, 'fixture')).toThrow(
      expect.objectContaining({ code: 'session_busy' })
    );
  });

  it('strips the Prisma prefix so wallet refusals still match exactly', () => {
    const error = toDbFunctionError(prismaRawError('P0001', 'ERROR: MAIN_CREDITS_INSUFFICIENT'));
    expect(walletBalanceReason(error)).toBe('MAIN_CREDITS_INSUFFICIENT');
  });

  // billing.reserve_chat_charge 的真实形状：Prisma 把 DETAIL / HINT 拼在 message 后面
  it.each(['', '\nHINT: fixture hint'])(
    'recognises a wallet refusal that carries a DETAIL line%s',
    (hint) => {
      const error = toDbFunctionError(
        prismaRawError(
          'P0001',
          `ERROR: MAIN_CREDITS_INSUFFICIENT\nDETAIL: {"credits_required" : 55, "credits_available" : 5}${hint}`
        )
      );
      const reason = walletBalanceReason(error);
      expect(reason).toBe('MAIN_CREDITS_INSUFFICIENT');
      expect(new WalletInsufficientBalanceError(reason!, error).balance).toEqual({
        creditsRequired: 55,
        creditsAvailable: 5,
      });
    }
  );

  it('keeps P0404 for the unavailable character check', () => {
    expect(toDbFunctionError(prismaRawError('P0404', 'ERROR: session unavailable')).code).toBe(
      'P0404'
    );
  });

  it.each([
    new DOMException('The operation was aborted due to timeout', 'TimeoutError'),
    Object.assign(new Error('pool timeout'), { code: 'P2024' }),
  ])('falls back to an unmapped error for timeouts and pool failures', (cause) => {
    const error = toDbFunctionError(cause);
    expect(error.code).toBeNull();
    expect(error.cause).toBe(cause);
    expect(() => throwConversationRpcError(error, '创建对话轮次失败')).toThrow(
      /^创建对话轮次失败：/
    );
  });
});
