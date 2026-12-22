import { z } from 'zod';

/** 运营 CLI `continuation get / takedown / restore`：看一张续章、下架、恢复。 */
export const AdminContinuationSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  status: z.enum(['public', 'withdrawn', 'taken_down']),
  status_changed_at: z.string(),
  base_character_id: z.string().uuid(),
  base_character_name: z.string(),
  sharer_name: z.string(),
  story_turns: z.number().int(),
  /** 接手过的人数（按授权算） */
  fork_count: z.number().int(),
});
export type AdminContinuation = z.infer<typeof AdminContinuationSchema>;

export const AdminContinuationDataSchema = z.object({ continuation: AdminContinuationSchema });
export type AdminContinuationData = z.infer<typeof AdminContinuationDataSchema>;

export const AdminSetContinuationStatusRequestSchema = z
  .object({ status: z.enum(['public', 'withdrawn', 'taken_down']) })
  .strict();
export type AdminSetContinuationStatusRequest = z.infer<
  typeof AdminSetContinuationStatusRequestSchema
>;
