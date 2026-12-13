/** 单个模型首字时限的校验：付费档模型和畅聊板块模型共用。 */
export function firstTokenWindowIssues(
  model: { first_token_timeout_ms: number; first_token_deadline_ms?: number },
  catalog: { first_token_deadline_ms: number; fallback_timeout_ms: number }
): Array<{ field: 'first_token_timeout_ms' | 'first_token_deadline_ms'; message: string }> {
  const issues: ReturnType<typeof firstTokenWindowIssues> = [];
  const own = model.first_token_deadline_ms;
  if (model.first_token_timeout_ms >= (own ?? catalog.first_token_deadline_ms))
    issues.push({ field: 'first_token_timeout_ms', message: '启动兜底阈值必须短于总等待上限' });
  // 没单独配时由目录自己的「兜底预留短于总上限」校验兜住，这里不重复报
  if (own !== undefined && own <= catalog.fallback_timeout_ms)
    issues.push({ field: 'first_token_deadline_ms', message: '总等待上限必须长于兜底预留时间' });
  return issues;
}
