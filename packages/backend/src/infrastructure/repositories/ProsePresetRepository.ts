// 文风偏好多套（app_core.user_prose_presets）。写只经数据库函数：上限、同时一套生效、
// 生效那套写回 user_preferences.pref_custom_instructions 都在一个事务里（见 migration 20261222_continuations_app_core）。
// 生成链路照旧只读 pref_custom_instructions，不读这张表。

import { Prisma } from '@prisma/client';
import type { ProsePreset } from '@miniapp/shared';
import { callDbFunction, queryRestShapedRows, toDbFunctionError } from '../../lib/db.js';
import { throwDbError } from '../../features/continuations/errors.js';

const TIMEOUT_MS = 5_000;
const DEFAULT_PRESET_NAME = '我的';

interface ProsePresetRow {
  id: string;
  name: string;
  instructions: string;
  is_active: boolean;
  source_continuation_id: string | null;
}

function toPreset(row: Partial<ProsePresetRow>): ProsePreset {
  return {
    id: row.id ?? '',
    name: row.name ?? '',
    instructions: row.instructions ?? '',
    is_active: row.is_active === true,
    source_continuation_id: row.source_continuation_id ?? null,
  };
}

/** 返回整行的写函数（select * from fn(...)），报错按业务错误码翻译。 */
async function writeRows(sql: Prisma.Sql, what: string): Promise<Array<Partial<ProsePresetRow>>> {
  try {
    return await queryRestShapedRows<Partial<ProsePresetRow>>(sql, AbortSignal.timeout(TIMEOUT_MS));
  } catch (cause) {
    throwDbError(toDbFunctionError(cause), what);
  }
}

export class ProsePresetRepository {
  async list(userId: string): Promise<ProsePreset[]> {
    try {
      const rows = await queryRestShapedRows<ProsePresetRow>(
        Prisma.sql`select id, name, instructions, is_active, source_continuation_id
          from app_core.user_prose_presets where user_id = ${userId}::uuid
          order by created_at, id`,
        AbortSignal.timeout(TIMEOUT_MS)
      );
      return rows.map(toPreset);
    } catch (cause) {
      throwDbError(toDbFunctionError(cause), '读取文风偏好');
    }
  }

  /**
   * presetId 为空 = 新建；sourceContinuationId 不为空 = 用上某张续章的文风（同一张只建一套，再点直接切过去）。
   * 第一套自动生效。
   */
  async save(input: {
    userId: string;
    presetId: string | null;
    name: string;
    instructions: string;
    activate?: boolean;
    sourceContinuationId?: string | null;
  }): Promise<ProsePreset> {
    const [row] = await writeRows(
      Prisma.sql`select * from app_core.save_prose_preset(
        p_user_id => ${input.userId}::uuid,
        p_preset_id => ${input.presetId}::uuid,
        p_name => ${input.name}::text,
        p_instructions => ${input.instructions}::text,
        p_activate => ${input.activate ?? false}::boolean,
        p_source_continuation_id => ${input.sourceContinuationId ?? null}::uuid
      )`,
      '保存文风偏好'
    );
    if (!row?.id) throw new Error('保存文风偏好没有返回结果');
    return toPreset(row);
  }

  /** presetId 为空 = 都不用（文风偏好清空）。返回生效那套，没有时为 null。 */
  async activate(userId: string, presetId: string | null): Promise<ProsePreset | null> {
    const [row] = await writeRows(
      Prisma.sql`select * from app_core.activate_prose_preset(
        p_user_id => ${userId}::uuid,
        p_preset_id => ${presetId}::uuid
      )`,
      '切换文风偏好'
    );
    // 都不用时函数返回一行全空
    return row?.id ? toPreset(row) : null;
  }

  async remove(userId: string, presetId: string): Promise<boolean> {
    const { data, error } = await callDbFunction<boolean>(
      Prisma.sql`app_core.delete_prose_preset(
        p_user_id => ${userId}::uuid,
        p_preset_id => ${presetId}::uuid
      )`,
      AbortSignal.timeout(TIMEOUT_MS)
    );
    if (error) throwDbError(error, '删除文风偏好');
    return data === true;
  }

  /**
   * 旧的「改文风偏好」入口（设置接口的 pref_custom_instructions）：改生效那套的原文；
   * 还没有生效的套就新建一套「我的」并用上；清空 = 都不用。
   */
  async saveActiveInstructions(userId: string, instructions: string | null): Promise<void> {
    const text = instructions?.trim() ?? '';
    if (!text) {
      await this.activate(userId, null);
      return;
    }
    const active = (await this.list(userId)).find((preset) => preset.is_active);
    await this.save({
      userId,
      presetId: active?.id ?? null,
      name: active?.name ?? DEFAULT_PRESET_NAME,
      instructions: text,
      activate: true,
    });
  }
}
