import type { ReactElement } from 'react';
import {
  CHAT_RECOVERY_CONFIG_KEY,
  GROWTH_EXPERIMENTS_CONFIG_KEY,
  NARRATIVE_PERSON_CONFIG_KEY,
  NOVEL_FEED_CONFIG_KEY,
  NOVEL_PAYWALL_CONFIG_KEY,
} from '@miniapp/shared';
import { memoryConfigEditor } from './StoryMemoryEditors';
import { ChatRecoveryConfigEditor } from './ChatRecoveryConfigEditor';
import { GrowthExperimentsConfigEditor } from './GrowthExperimentsConfigEditor';
import { NovelFeedConfigEditor, NovelPaywallConfigEditor } from './NovelConfigEditors';
import { NarrativePersonEditor } from './NarrativePersonEditor';

/** 有专门编辑器的托管配置（长期记忆 / 记忆栏 / 状态栏模型 / 出字后兜底 / A/B 实验 / 小说 / 叙述人称）；其余 key 返回 null。 */
export function dedicatedConfigEditor(props: {
  configKey: string;
  value: unknown;
  disabled?: boolean;
  onChange: (value: unknown) => void;
}): ReactElement | null {
  if (props.configKey === CHAT_RECOVERY_CONFIG_KEY)
    return (
      <ChatRecoveryConfigEditor
        value={props.value}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    );
  if (props.configKey === GROWTH_EXPERIMENTS_CONFIG_KEY)
    return (
      <GrowthExperimentsConfigEditor
        value={props.value}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    );
  if (props.configKey === NOVEL_FEED_CONFIG_KEY)
    return (
      <NovelFeedConfigEditor
        value={props.value}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    );
  if (props.configKey === NOVEL_PAYWALL_CONFIG_KEY)
    return (
      <NovelPaywallConfigEditor
        value={props.value}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    );
  if (props.configKey === NARRATIVE_PERSON_CONFIG_KEY)
    return (
      <NarrativePersonEditor
        value={props.value}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    );
  return memoryConfigEditor(props);
}
