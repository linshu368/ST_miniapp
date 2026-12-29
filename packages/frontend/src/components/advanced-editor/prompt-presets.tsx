'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  readPromptPresets,
  withPromptPreset,
  writePromptPresets,
  type PromptPreset,
} from '@/lib/advanced-card/prompt-presets';
import { EditorSheet, SheetRow } from './editor-sheet';
import { chars, DeleteText, Empty, SmallButton, TextField } from './fields';

/** 把写好的人设与规则存成预设，换一张卡也能取出来用。 */
export function PromptPresets({
  value,
  onLoad,
}: {
  value: string;
  onLoad: (content: string) => void;
}) {
  const [open, setOpen] = useState<'save' | 'load' | null>(null);
  const close = () => setOpen(null);
  return (
    <div className="flex gap-2">
      <SmallButton disabled={!value.trim()} onClick={() => setOpen('save')}>
        保存预设
      </SmallButton>
      <SmallButton onClick={() => setOpen('load')}>加载预设</SmallButton>
      {open === 'save' ? <SaveSheet content={value} onClose={close} /> : null}
      {open === 'load' ? (
        <LoadSheet
          current={value}
          onClose={close}
          onLoad={(content) => {
            onLoad(content);
            close();
          }}
        />
      ) : null}
    </div>
  );
}

function SaveSheet({ content, onClose }: { content: string; onClose: () => void }) {
  const [name, setName] = useState('');
  const [failed, setFailed] = useState(false);
  const [presets] = useState(readPromptPresets);
  const trimmed = name.trim();
  const replaces = presets.some((preset) => preset.name === trimmed);
  const save = () => {
    if (writePromptPresets(withPromptPreset(presets, { name: trimmed, content }))) onClose();
    else setFailed(true);
  };
  return (
    <EditorSheet title="保存预设" onClose={onClose}>
      <TextField label="预设名称" maxLength={50} value={name} onChange={setName} />
      {failed ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          这台设备存不下了，先删掉几条再存
        </p>
      ) : null}
      <Button
        type="button"
        className="mt-4 min-h-12 w-full rounded-xl"
        disabled={!trimmed}
        onClick={save}
      >
        {replaces ? '替换同名预设' : '保存'}
      </Button>
    </EditorSheet>
  );
}

function LoadSheet({
  current,
  onLoad,
  onClose,
}: {
  current: string;
  onLoad: (content: string) => void;
  onClose: () => void;
}) {
  const [presets, setPresets] = useState(readPromptPresets);
  const [picked, setPicked] = useState<PromptPreset | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const remove = (name: string) => {
    // 预设可能有上万字，点错就没了，所以要再点一次
    if (removing !== name) return setRemoving(name);
    const next = presets.filter((preset) => preset.name !== name);
    if (!writePromptPresets(next)) return;
    setPresets(next);
    if (picked?.name === name) setPicked(null);
  };
  return (
    <EditorSheet title="加载预设" onClose={onClose}>
      {presets.length ? null : <Empty>暂无保存的预设</Empty>}
      {presets.map((preset) => (
        <div key={preset.name} className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <SheetRow
              selected={picked?.name === preset.name}
              note={chars(preset.content)}
              // 已经写了内容时先选中，再点下面的按钮才替换
              onClick={() => (current.trim() ? setPicked(preset) : onLoad(preset.content))}
            >
              {preset.name}
              <span className="block truncate text-xs text-muted-foreground">
                {preset.content.trim().slice(0, 80)}
              </span>
            </SheetRow>
          </div>
          <DeleteText
            label={removing === preset.name ? '确认删除' : '删除'}
            onClick={() => remove(preset.name)}
          />
        </div>
      ))}
      {picked ? (
        <Button
          type="button"
          className="mt-4 min-h-12 w-full rounded-xl"
          onClick={() => onLoad(picked.content)}
        >
          替换现在的 {chars(current)}
        </Button>
      ) : null}
    </EditorSheet>
  );
}
