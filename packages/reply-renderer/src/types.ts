export interface ReplyChoicePayload {
  text: string;
  ruleId: string;
  start: number;
  end: number;
}

export interface ReplyRendererProps {
  content: string;
  /** 已发布的 compiled artifact。缺失时只走普通 Markdown，不启动 Worker。 */
  artifact?: unknown;
  streaming?: boolean;
  displayName?: string | null;
  theme?: 'light' | 'dark';
  choiceDisabled?: boolean;
  /** 只接收受控选项文本和规则位置，不接收 DOM event。 */
  onChoice?: (choice: ReplyChoicePayload) => void;
  /** Called after a failed postprocess has committed its original-text fallback. No content or IDs. */
  onFallback?: (reason: string) => void;
  /** 稳定消息身份。details 展开状态和 CSS scope 都挂在它上面。 */
  messageKey?: string;
  /** 仅影响首次挂载时指定规则内 details 的初始展开状态。 */
  detailsDefaultOpen?: Readonly<Record<string, boolean>>;
  /** 外层列表已挂载单实例 ReplySharedStyles 时为 true，跳过每气泡重复的基础 <style> 注入。 */
  sharedBaseCss?: boolean;
  className?: string;
}
