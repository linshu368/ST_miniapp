import { isTextManagedConfig } from '@miniapp/admin-client';
import type { ConfigValueEditorProps } from './config-value-types';
import { CUSTOM_CONFIG_EDITORS } from './configEditorRegistry';
import { GenericJsonConfigEditor, GenericTextConfigEditor } from './GenericConfigEditors';

export function ConfigValueEditor(props: ConfigValueEditorProps) {
  const customEditor = CUSTOM_CONFIG_EDITORS[props.configKey];
  if (customEditor) {
    return customEditor(props);
  }
  if (isTextManagedConfig(props.configKey)) {
    return (
      <GenericTextConfigEditor
        configKey={props.configKey}
        value={props.value}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    );
  }
  return (
    <GenericJsonConfigEditor
      configKey={props.configKey}
      value={props.value}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  );
}
