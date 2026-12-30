'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { AdvancedChatView, AdvancedModelParams } from '@miniapp/shared';
import { Segmented, Toggle } from '@/components/advanced-editor/choice-fields';
import { Button } from '@/components/ui/button';
import type { ChatPageModel } from '@/hooks/use-chat-page';
import { playDoneSound, unlockDoneSound } from '@/lib/advanced-chat/done-sound';
import {
  useSaveAdvancedChatPreferences,
  useSaveAdvancedChatSettings,
} from '@/lib/api/advanced-chat';
import {
  ADVANCED_LOOK_RANGES,
  DEFAULT_ADVANCED_CHAT_PREFS,
  SPEND_ACTIONS,
  useAdvancedChatStore,
  type AdvancedLookKey,
} from '@/stores/advanced-chat-store';
import { BottomSheet, SaveFailed } from './advanced-chat-sheets';
import { MODEL_PARAM_FIELDS, MODEL_PARAM_STEP, ModelParamValue } from './model-param-fields';
import { SavedSlider, Slider } from './saved-slider';
import { SPEND_LABELS } from './spend-confirm';

/** 外观放最前：新玩家先看到能随手调的，三个空白的提示词框放到最后 */
const TABS = ['外观', '模型', '对话'] as const;

/** 高级卡的聊天设置，名称和范围与春水一致，栏目顺序是我们自己排的。 */
export function AdvancedChatSettingsSheet({
  open,
  onClose,
  model: m,
  view,
  onNewConversation,
  onDeleteConversation,
}: {
  open: boolean;
  onClose: () => void;
  model: ChatPageModel;
  view: AdvancedChatView;
  onNewConversation: () => void;
  onDeleteConversation: () => void;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]>('外观');
  const sessionId = m.entry.activeSessionId;
  const leave = (action: () => void) => () => {
    onClose();
    action();
  };
  return (
    <BottomSheet
      open={open}
      title="聊天设置"
      description="外观、模型和这段对话的设定"
      onClose={onClose}
      seeThrough={tab === '外观'}
    >
      <div className="space-y-3">
        <Segmented label="聊天设置" options={TABS} value={tab} onChange={setTab} />
        {tab === '对话' ? (
          <>
            <Card>
              <LinkRow label="新对话" onClick={leave(onNewConversation)} />
              <LinkRow
                label="历史"
                onClick={leave(() => {
                  m.entry.setSessionsLoaded(true);
                  m.entry.setSessionsOpen(true);
                })}
              />
              <LinkRow label="删除对话" danger onClick={leave(onDeleteConversation)} />
            </Card>
            <ChatPrompts sessionId={sessionId} view={view} />
          </>
        ) : null}
        {tab === '模型' ? (
          <>
            <ReplySwitches model={m} />
            <SpendSwitches />
            <ModelParams sessionId={sessionId} view={view} />
          </>
        ) : null}
        {tab === '外观' ? <LookSliders /> : null}
      </div>
    </BottomSheet>
  );
}

function Card({ children, padded }: { children: ReactNode; padded?: boolean }) {
  return (
    <div className={`rounded-2xl border border-border bg-card ${padded ? 'p-4' : 'px-4 py-0.5'}`}>
      {children}
    </div>
  );
}

function LinkRow({
  label,
  danger,
  onClick,
}: {
  label: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-12 w-full items-center justify-between border-b border-border/60 text-left text-[14px] last:border-b-0 ${danger ? 'text-destructive' : ''}`}
    >
      {label}
      <ChevronRight className="size-4 text-muted-foreground/60" aria-hidden />
    </button>
  );
}

function SwitchRow({
  label,
  on,
  onChange,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-3 border-b border-border/60 text-[14px] last:border-b-0">
      <span>{label}</span>
      <Toggle label={label} on={on} onChange={onChange} />
    </div>
  );
}

const PROMPTS = [
  ['system_prompt', '系统提示词', 3],
  ['pre_prompt', '前置提示词', 2],
  ['post_prompt', '后置提示词', 2],
] as const;
const MAX_PROMPT_CHARS = 20_000;

function ChatPrompts({ sessionId, view }: { sessionId: string | null; view: AdvancedChatView }) {
  const { mutate, isError, isPending, isSuccess } = useSaveAdvancedChatSettings(sessionId);
  const { system_prompt, pre_prompt, post_prompt } = view.settings;
  const saved = { system_prompt, pre_prompt, post_prompt };
  const [draft, setDraft] = useState(saved);
  const dirty = PROMPTS.some(([key]) => draft[key] !== saved[key]);
  const flush = useRef(() => {});
  flush.current = () => {
    if (dirty && !isPending) mutate(draft);
  };
  // 没点保存就关掉面板，写好的也不丢
  useEffect(() => () => flush.current(), []);
  return (
    <Card padded>
      <p className="text-[14px] font-semibold">本对话的设定</p>
      {PROMPTS.map(([key, label, rows]) => (
        <label key={key} className="mt-3 block text-[13px] text-muted-foreground">
          {label}
          <textarea
            rows={rows}
            value={draft[key]}
            maxLength={MAX_PROMPT_CHARS}
            onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
            className="chat-scroll-area mt-1.5 w-full resize-y rounded-xl border border-border bg-background px-3 py-2.5 text-[15px] leading-6 text-foreground outline-none focus:border-primary/60"
          />
        </label>
      ))}
      <Button
        type="button"
        variant="outline"
        className="mt-3 min-h-11 w-full rounded-xl"
        disabled={!dirty || isPending}
        onClick={() => mutate(draft)}
      >
        {isPending ? '保存中' : !dirty && isSuccess ? '已保存' : '保存'}
      </Button>
      <SaveFailed show={isError} />
    </Card>
  );
}

function ReplySwitches({ model: m }: { model: ChatPageModel }) {
  const { prefs, update } = useAdvancedChatStore();
  return (
    <Card>
      {m.guestChat ? null : (
        <SwitchRow
          label="显示思考过程"
          on={m.thinking.enabled}
          onChange={(enabled) => {
            m.thinking.changeEnabled(enabled);
            m.thinkingNotice.onThinkingToggled(enabled);
          }}
        />
      )}
      <SwitchRow
        label="模型拒答时提示"
        on={prefs.refusalTip}
        onChange={(refusalTip) => update({ refusalTip })}
      />
      <SwitchRow
        label="回复完成提示音"
        on={prefs.doneSound}
        onChange={(doneSound) => {
          update({ doneSound });
          if (doneSound) void unlockDoneSound().then(playDoneSound);
        }}
      />
      <SwitchRow
        label="显示下一轮星尘预估"
        on={prefs.showCost}
        onChange={(showCost) => update({ showCost })}
      />
    </Card>
  );
}

function SpendSwitches() {
  const { prefs, update } = useAdvancedChatStore();
  return (
    <Card>
      <SwitchRow
        label="消耗前提醒"
        on={prefs.confirmSpend}
        // 重新打开就是想再看到提醒，之前的「7 天内不再提醒」一起作废
        onChange={(confirmSpend) => update({ confirmSpend, snoozedUntil: {} })}
      />
      {prefs.confirmSpend
        ? SPEND_ACTIONS.map((action) => (
            <SwitchRow
              key={action}
              label={`${SPEND_LABELS[action]}前提醒`}
              on={prefs.confirm[action]}
              onChange={(enabled) =>
                update({
                  confirm: { ...prefs.confirm, [action]: enabled },
                  snoozedUntil: { ...prefs.snoozedUntil, [action]: 0 },
                })
              }
            />
          ))
        : null}
    </Card>
  );
}

const SCOPES = ['全局', '当前对话'] as const;
function ModelParams({ sessionId, view }: { sessionId: string | null; view: AdvancedChatView }) {
  const [scope, setScope] = useState<(typeof SCOPES)[number]>('全局');
  const chat = useSaveAdvancedChatSettings(sessionId);
  const player = useSaveAdvancedChatPreferences(sessionId);
  const local = scope === '当前对话';
  const own: AdvancedModelParams = local ? view.settings : view.player_params;
  const save = (local ? chat : player).mutate;
  return (
    <Card padded>
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="text-[14px] font-semibold">模型参数</span>
        <Segmented label="模型参数范围" options={SCOPES} value={scope} onChange={setScope} />
      </div>
      <div className="space-y-2">
        {MODEL_PARAM_FIELDS.map(({ key, label, min, max, fallback }) => {
          const inherited = local
            ? (view.player_params[key] ?? view.card_params[key])
            : view.card_params[key];
          const from = local && view.player_params[key] !== null ? '全局' : '作者';
          return (
            <SavedSlider
              key={`${scope}:${key}`}
              label={label}
              min={min}
              max={max}
              step={MODEL_PARAM_STEP}
              saved={own[key] ?? inherited ?? fallback}
              onSave={(value) => save({ [key]: value })}
              display={(value, dirty) => (
                <ModelParamValue
                  label={label}
                  value={own[key] !== null || dirty ? value : null}
                  inheritedText={
                    inherited === null ? '平台默认' : `${from} ${inherited.toFixed(2)}`
                  }
                  onReset={() => save({ [key]: null })}
                />
              )}
            />
          );
        })}
      </div>
      <SaveFailed show={chat.isError || player.isError} />
    </Card>
  );
}

const LOOKS: ReadonlyArray<[AdvancedLookKey, string]> = [
  ['background', '背景不透明度'],
  ['bubble', '气泡不透明度'],
  ['font', '字体大小'],
  ['line', '行距'],
];

function LookSliders() {
  const { prefs, update } = useAdvancedChatStore();
  const changed = LOOKS.some(([key]) => prefs.look[key] !== DEFAULT_ADVANCED_CHAT_PREFS.look[key]);
  return (
    <Card padded>
      <div className="space-y-2">
        {LOOKS.map(([key, label]) => (
          <Slider
            key={key}
            label={label}
            {...ADVANCED_LOOK_RANGES[key]}
            value={prefs.look[key]}
            display={key === 'line' ? prefs.look[key].toFixed(2) : `${prefs.look[key]}%`}
            onChange={(value) => update({ look: { ...prefs.look, [key]: value } })}
          />
        ))}
      </div>
      {changed ? (
        <button
          type="button"
          onClick={() => update({ look: DEFAULT_ADVANCED_CHAT_PREFS.look })}
          className="mt-1 min-h-10 text-[13px] text-muted-foreground"
        >
          恢复默认
        </button>
      ) : null}
    </Card>
  );
}
