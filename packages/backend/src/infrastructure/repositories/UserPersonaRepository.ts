// 主角人设库与"按角色卡的补充设定 / 人设选择"。存储见 migration 20261118_character_persona.sql。
// 人设库只经数据库函数写（上限、默认唯一在事务里保证）；按卡偏好由后端直接 upsert，
// 复合外键保证只能选自己的人设，删除人设后自动回到"跟随默认"。

import type { CharacterPersonaChoice, SavePersonaRequest, UserPersona } from '@miniapp/shared';
import { Prisma } from '@prisma/client';
import { callDbFunction, queryRestShapedRows, toDbFunctionError } from '../../lib/db.js';
import { getDomainDb } from '../../lib/supabase.js';

const TIMEOUT_MS = 5_000;

/** 业务可预期的失败，路由据此映射 HTTP 状态；其余错误一律按 500 处理。 */
export class PersonaRepositoryError extends Error {
  constructor(
    readonly code: 'PERSONA_LIMIT' | 'PERSONA_NOT_FOUND' | 'PERSONA_SCOPED' | 'CHARACTER_NOT_FOUND',
    options?: ErrorOptions
  ) {
    super(code, options);
  }
}

/** 注入 prompt 的两段设定；空串表示这一段不出现。 */
export interface CharacterPromptSettingsRow {
  notes: string;
  personaDescription: string;
  /** 玩家关掉了这张卡的作者回复要求。 */
  replyGuideOff: boolean;
}

export interface CharacterMySettingsRow {
  notes: string;
  persona: CharacterPersonaChoice;
  /** 作者没写（或卡不可用）为 null。 */
  replyGuide: { author: string; off: boolean } | null;
}

interface PersonaDbRow {
  id: string;
  name: string;
  description: string;
  is_default: boolean;
  /** 只属于某张续章（接手时分享者带来的），不在人设库里 */
  scoped_character_id?: string | null;
}

interface PreferenceDbRow {
  character_notes: string;
  persona_id: string | null;
  persona_disabled: boolean;
  reply_guide_off: boolean;
}

function toPersona(row: PersonaDbRow): UserPersona {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    is_default: row.is_default,
    ...(row.scoped_character_id ? { scoped: true } : {}),
  };
}

function toChoice(row: PreferenceDbRow | null): CharacterPersonaChoice {
  if (row?.persona_disabled) return { mode: 'none', persona_id: null };
  if (row?.persona_id) return { mode: 'persona', persona_id: row.persona_id };
  return { mode: 'default', persona_id: null };
}

export class UserPersonaRepository {
  private get db() {
    return getDomainDb('app_core');
  }

  /** 人设库 + 只属于这张卡的那个（接手续章时带来的，标 scoped）。不传卡只列人设库。 */
  async listPersonas(userId: string, characterId?: string): Promise<UserPersona[]> {
    const rows = await queryRestShapedRows<PersonaDbRow>(
      Prisma.sql`select id, name, description, is_default, scoped_character_id
        from app_core.user_personas
        where user_id = ${userId}::uuid
          and (scoped_character_id is null or scoped_character_id = ${characterId ?? null}::uuid)
        order by created_at, id`,
      AbortSignal.timeout(TIMEOUT_MS)
    ).catch((error: unknown) => {
      throw new Error(`查询主角人设失败：${(error as Error).message}`, { cause: error });
    });
    return rows.map(toPersona);
  }

  /** 「存进人设库」：只属于某张续章的人设移进人设库（数到上限 50 就拒绝）。已在库里的原样返回。 */
  async promotePersona(userId: string, personaId: string): Promise<UserPersona> {
    let rows: PersonaDbRow[];
    try {
      rows = await queryRestShapedRows<PersonaDbRow>(
        Prisma.sql`select * from app_core.promote_user_persona(
          p_user_id => ${userId}::uuid,
          p_persona_id => ${personaId}::uuid
        )`,
        AbortSignal.timeout(TIMEOUT_MS)
      );
    } catch (cause) {
      const error = toDbFunctionError(cause);
      if (error.message === 'persona_limit')
        throw new PersonaRepositoryError('PERSONA_LIMIT', { cause });
      if (error.message === 'persona_not_found')
        throw new PersonaRepositoryError('PERSONA_NOT_FOUND', { cause });
      throw new Error(`存进人设库失败（${error.code ?? 'unknown'}）`, { cause });
    }
    if (!rows[0]?.id) throw new Error('存进人设库没有返回结果');
    return toPersona(rows[0]);
  }

  /** personaId 为空 = 新建。 */
  async savePersona(
    userId: string,
    personaId: string | null,
    input: SavePersonaRequest
  ): Promise<UserPersona> {
    const { data, error } = await this.db
      .rpc('save_user_persona', {
        p_user_id: userId,
        p_persona_id: personaId,
        p_name: input.name,
        p_description: input.description,
        p_is_default: input.is_default,
      })
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) {
      if (error.message.includes('persona_limit'))
        throw new PersonaRepositoryError('PERSONA_LIMIT', { cause: error });
      if (error.message.includes('persona_not_found'))
        throw new PersonaRepositoryError('PERSONA_NOT_FOUND', { cause: error });
      if (error.message.includes('persona_scoped'))
        throw new PersonaRepositoryError('PERSONA_SCOPED', { cause: error });
      throw new Error(`保存主角人设失败：${error.message}`, { cause: error });
    }
    return toPersona(data as PersonaDbRow);
  }

  async deletePersona(userId: string, personaId: string): Promise<boolean> {
    const { data, error } = await this.db
      .rpc('delete_user_persona', { p_user_id: userId, p_persona_id: personaId })
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) throw new Error(`删除主角人设失败：${error.message}`, { cause: error });
    return data === true;
  }

  async readMySettings(userId: string, characterId: string): Promise<CharacterMySettingsRow> {
    const [rows, author] = await Promise.all([
      queryRestShapedRows<PreferenceDbRow>(
        Prisma.sql`select character_notes, persona_id, persona_disabled, reply_guide_off
          from app_core.user_character_preferences
          where user_id = ${userId}::uuid and character_id = ${characterId}::uuid`,
        AbortSignal.timeout(TIMEOUT_MS)
      ).catch((error: unknown) => {
        throw new Error(`查询角色设定失败：${(error as Error).message}`, { cause: error });
      }),
      this.readAuthorReplyGuide(userId, characterId),
    ]);
    const row = rows[0] ?? null;
    return {
      notes: row?.character_notes ?? '',
      persona: toChoice(row),
      replyGuide: author ? { author, off: row?.reply_guide_off === true } : null,
    };
  }

  /**
   * 作者写的回复要求：与生成链路同一个读函数（含权限，作者本人读到草稿），只取这一个字段。
   * 卡不可用（P0404）当作没写，工具箱不出这张卡片。
   */
  private async readAuthorReplyGuide(userId: string, characterId: string): Promise<string | null> {
    const { data, error } = await callDbFunction<string>(
      Prisma.sql`app_core.read_character_runtime(
        p_character_id => ${characterId}::uuid,
        p_user_id => ${userId}::uuid,
        p_opening_only => false
      )->>'reply_guide'`,
      AbortSignal.timeout(TIMEOUT_MS)
    );
    if (error?.code === 'P0404') return null;
    if (error) throw new Error(`读取作者回复要求失败：${error.message}`, { cause: error.cause });
    return data?.trim() || null;
  }

  /**
   * 只写传入的部分：upsert 冲突时 PostgREST 只更新请求里带的列，
   * 所以改补充设定不会动人设选择，反之亦然。
   */
  async writeMySettings(
    userId: string,
    characterId: string,
    patch: { notes?: string; persona?: CharacterPersonaChoice; reply_guide_off?: boolean }
  ): Promise<void> {
    const row: Record<string, unknown> = {
      user_id: userId,
      character_id: characterId,
      updated_at: new Date().toISOString(),
    };
    if (patch.notes !== undefined) row.character_notes = patch.notes;
    if (patch.persona !== undefined) {
      row.persona_id = patch.persona.persona_id;
      row.persona_disabled = patch.persona.mode === 'none';
    }
    if (patch.reply_guide_off !== undefined) row.reply_guide_off = patch.reply_guide_off;
    const { error } = await this.db
      .from('user_character_preferences')
      .upsert(row, { onConflict: 'user_id,character_id' })
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) {
      // 23503：外键不成立。复合外键保证人设属于本人，所以这里只会是人设或角色卡不存在。
      if (error.code === '23503') {
        throw new PersonaRepositoryError(
          error.message.includes('persona') ? 'PERSONA_NOT_FOUND' : 'CHARACTER_NOT_FOUND',
          { cause: error }
        );
      }
      throw new Error(`保存角色设定失败：${error.message}`, { cause: error });
    }
  }

  /** 生成链路读取：一次返回补充设定与生效人设描述，没填的段是空串。 */
  async readPromptSettings(
    userId: string,
    characterId: string
  ): Promise<CharacterPromptSettingsRow> {
    // 每轮对话准备阶段都要读：走直连，不受 Cloudflare 链路劣化影响（见 lib/db.ts）。
    const [row] = await queryRestShapedRows<{
      character_notes: string | null;
      persona_description: string | null;
      /** 迁移 20261221_card_reply_guide 之前的函数没有这一列。 */
      reply_guide_off?: boolean | null;
    }>(
      Prisma.sql`select * from app_core.get_character_prompt_settings(
        ${userId}::uuid, ${characterId}::uuid)`,
      AbortSignal.timeout(TIMEOUT_MS)
    ).catch((error: unknown) => {
      throw new Error(`读取角色设定失败：${(error as Error).message}`, { cause: error });
    });
    return {
      notes: row?.character_notes ?? '',
      personaDescription: row?.persona_description ?? '',
      replyGuideOff: row?.reply_guide_off === true,
    };
  }
}
