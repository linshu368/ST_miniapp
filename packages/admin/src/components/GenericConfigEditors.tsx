import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Input, Space } from 'antd';
import { configMetadata, configSchemas, type ManagedConfigKey } from '@miniapp/admin-client';

function formatZodError(key: ManagedConfigKey, value: unknown): string | null {
  const parsed = configSchemas[key].safeParse(value);
  if (parsed.success) return null;
  const issue = parsed.error.issues[0];
  if (!issue) return '配置校验未通过';
  const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
  return `${path}${issue.message}`;
}

/** 通用纯文本编辑器：默认用于未单独注册专用界面的 `kind: 'text'` 配置项。 */
export function GenericTextConfigEditor(props: {
  configKey: ManagedConfigKey;
  value: unknown;
  disabled?: boolean;
  onChange: (value: unknown) => void;
}) {
  const text = typeof props.value === 'string' ? props.value : '';
  const maxTextChars = configMetadata[props.configKey].maxTextChars;
  const validationError = useMemo(
    () => formatZodError(props.configKey, text),
    [props.configKey, text]
  );

  return (
    <Space direction="vertical" size="small" className="editor-stack">
      {validationError ? <Alert type="warning" showIcon message={validationError} /> : null}
      <Input.TextArea
        value={text}
        autoSize={{ minRows: 16, maxRows: 40 }}
        maxLength={maxTextChars}
        showCount
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </Space>
  );
}

function serializeJson(value: unknown): string {
  try {
    return JSON.stringify(value ?? null, null, 2);
  } catch {
    return '';
  }
}

/** 通用 JSON 编辑器：默认用于未单独注册专用界面的 `kind: 'json'` 配置项，带实时 JSON + Zod 校验。 */
export function GenericJsonConfigEditor(props: {
  configKey: ManagedConfigKey;
  value: unknown;
  disabled?: boolean;
  onChange: (value: unknown) => void;
}) {
  const canonicalText = useMemo(() => serializeJson(props.value), [props.value]);
  const [draftText, setDraftText] = useState<string>(canonicalText);
  const [errorMessage, setErrorMessage] = useState<string | null>(() =>
    formatZodError(props.configKey, props.value)
  );

  useEffect(() => {
    setDraftText((current) => {
      try {
        if (JSON.stringify(JSON.parse(current), null, 2) === canonicalText) {
          return current;
        }
      } catch {
        // 外部切换配置或撤销草稿时以新 props.value 为准
      }
      return canonicalText;
    });
    setErrorMessage(formatZodError(props.configKey, props.value));
  }, [props.configKey, canonicalText, props.value]);

  const handleTextChange = (nextText: string) => {
    setDraftText(nextText);
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(nextText);
    } catch (err) {
      setErrorMessage(`JSON 语法错误：${err instanceof Error ? err.message : '无法解析'}`);
      return;
    }
    const parsedSchema = configSchemas[props.configKey].safeParse(parsedJson);
    if (!parsedSchema.success) {
      const issue = parsedSchema.error.issues[0];
      const path = issue && issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
      setErrorMessage(`校验未通过：${path}${issue?.message ?? '字段格式有误'}`);
      return;
    }
    setErrorMessage(null);
    props.onChange(parsedSchema.data);
  };

  const handleFormat = () => {
    try {
      const formatted = JSON.stringify(JSON.parse(draftText), null, 2);
      setDraftText(formatted);
    } catch {
      // 语法错误时保留原输入供运营修正
    }
  };

  return (
    <Space direction="vertical" size="small" className="editor-stack">
      {errorMessage ? (
        <Alert type="error" showIcon message={errorMessage} />
      ) : (
        <Alert type="success" showIcon message="JSON 结构与字段校验通过" />
      )}
      <Space>
        <Button size="small" disabled={props.disabled} onClick={handleFormat}>
          格式化 JSON
        </Button>
      </Space>
      <Input.TextArea
        value={draftText}
        autoSize={{ minRows: 14, maxRows: 36 }}
        disabled={props.disabled}
        style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace' }}
        onChange={(event) => handleTextChange(event.target.value)}
      />
    </Space>
  );
}
