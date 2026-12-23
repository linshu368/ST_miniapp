'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { FileText, Loader2, Pencil, UserRound } from 'lucide-react';
import {
  CHARACTER_NOTES_MAX_LENGTH,
  PERSONA_MAX_COUNT,
  type CharacterPersonaChoice,
  type GetCharacterMySettingsData,
  type UserPersona,
} from '@miniapp/shared';

import { useFillPlayerName } from '@/components/continuations/continuation-text';
import {
  useCharacterMySettingsQuery,
  usePromotePersonaMutation,
  usePutCharacterMySettingsMutation,
} from '@/lib/api/character-persona';
import { useCoalescedKeyedSave } from '@/hooks/use-coalesced-preference-save';
import { useDebouncedPreferenceDraft } from '@/hooks/use-debounced-preference-draft';
import { cn } from '@/lib/utils';
import { ModuleCard, TONES, useFoldState } from './chat-module-card';

export { ChatPersonaEditor } from './chat-persona-editor';

function effectivePersona(data: GetCharacterMySettingsData): UserPersona | null {
  if (data.persona.mode === 'none') return null;
  if (data.persona.mode === 'persona') {
    return data.personas.find((persona) => persona.id === data.persona.persona_id) ?? null;
  }
  return data.personas.find((persona) => persona.is_default) ?? null;
}

function withPlayerName(
  data: GetCharacterMySettingsData,
  fillName: (text: string) => string
): GetCharacterMySettingsData {
  return {
    ...data,
    notes: fillName(data.notes),
    personas: data.personas.map((persona) => ({
      ...persona,
      name: fillName(persona.name),
      description: fillName(persona.description),
    })),
  };
}

function personaSummary(data: GetCharacterMySettingsData): ReactNode {
  if (data.persona.mode === 'none') {
    return '不使用';
  }
  const persona = effectivePersona(data);
  if (!persona) return '未设置';
  return (
    <>
      <span className={TONES.primary.accent}>{persona.name}</span>
      {data.persona.mode === 'default' ? ' · 默认' : null}
    </>
  );
}

function notesSummary(notes: string): ReactNode {
  const lines = notes
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return '未填写';
  // 多数人按「名字：描述」写，取冒号前的短名字当预览；取不到就只显示段数。
  const names = lines
    .map((line) => line.split(/[：:]/)[0]?.trim() ?? '')
    .filter((name) => name.length > 0 && name.length <= 8)
    .slice(0, 3);
  return names.length > 0 ? (
    <span className={TONES.mauve.accent}>{names.join('、')}</span>
  ) : (
    `${lines.length} 段`
  );
}

const CHIP_BASE =
  'rounded-full border px-3 py-1.5 text-[12px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:cursor-wait disabled:opacity-60';
const CHIP_ON = 'border-primary/40 bg-primary/[0.12] font-semibold text-primary';
const CHIP_OFF = 'border-border bg-secondary/35 text-muted-foreground hover:bg-secondary/60';

function PersonaDetail({
  data,
  onEditPersona,
}: {
  data: GetCharacterMySettingsData;
  onEditPersona: (persona: UserPersona | null) => void;
}) {
  const active = effectivePersona(data);
  // 不使用或还没有人设时没有内容可看，上面的选项已经说清楚了。
  if (!active) return null;
  return (
    <>
      <div className="mt-2.5 flex items-start gap-2 rounded-xl bg-secondary/45 px-3 py-2.5">
        <p className="min-w-0 flex-1 text-[12px] leading-[19px] text-muted-foreground">
          <span className="font-semibold text-foreground">{active.name}</span>　{active.description}
        </p>
        <button
          type="button"
          aria-label={`编辑${active.name}`}
          onClick={() => onEditPersona(active)}
          className="-my-1 -mr-1 flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          <Pencil className="size-[15px]" aria-hidden />
        </button>
      </div>
      {active.scoped ? (
        <ScopedPersonaRow persona={active} full={libraryOf(data).length >= PERSONA_MAX_COUNT} />
      ) : null}
    </>
  );
}

/** 人设库只算自己的；续章带来的那个只挂在这张卡上，不占名额。 */
function libraryOf(data: GetCharacterMySettingsData): UserPersona[] {
  return data.personas.filter((persona) => !persona.scoped);
}

/** 续章带来的人设：说明不占人设库，可以存进人设库（满了先删一个）。 */
function ScopedPersonaRow({ persona, full }: { persona: UserPersona; full: boolean }) {
  const promote = usePromotePersonaMutation();
  return (
    <div className="mt-1.5 flex min-h-9 items-center justify-between gap-2 px-1 text-[11px]">
      <span className="text-muted-foreground">
        {promote.isError ? '没存上，再试一次' : '只在这张卡 · 不占人设库'}
      </span>
      <button
        type="button"
        disabled={full || promote.isPending}
        onClick={() => promote.mutate(persona.id)}
        className="min-h-9 px-1 text-primary disabled:text-muted-foreground"
      >
        {full ? '人设库满了' : promote.isPending ? '存入中' : '存进人设库'}
      </button>
    </div>
  );
}

function PersonaPicker({
  data,
  busy,
  failed,
  onChoose,
  onEditPersona,
}: {
  data: GetCharacterMySettingsData;
  busy: boolean;
  failed: boolean;
  onChoose: (choice: CharacterPersonaChoice) => void;
  onEditPersona: (persona: UserPersona | null) => void;
}) {
  const mode = data.persona.mode;
  const library = libraryOf(data);
  const chip = (key: string, on: boolean, label: ReactNode, choice: CharacterPersonaChoice) => (
    <button
      key={key}
      type="button"
      role="radio"
      aria-checked={on}
      aria-busy={busy && on}
      onClick={() => onChoose(choice)}
      className={cn(CHIP_BASE, on ? CHIP_ON : CHIP_OFF)}
    >
      {label}
    </button>
  );
  return (
    <>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="选择人设">
        {chip('default', mode === 'default', '跟随默认', { mode: 'default', persona_id: null })}
        {chip('none', mode === 'none', '不使用', { mode: 'none', persona_id: null })}
        {data.personas.map((persona) =>
          chip(
            persona.id,
            mode === 'persona' && data.persona.persona_id === persona.id,
            persona.scoped ? (
              <>
                {persona.name}
                <span className="ml-1 rounded bg-primary/15 px-1 text-[10px] text-primary">
                  续章
                </span>
              </>
            ) : (
              persona.name
            ),
            { mode: 'persona', persona_id: persona.id }
          )
        )}
        {library.length < PERSONA_MAX_COUNT ? (
          <button
            type="button"
            onClick={() => onEditPersona(null)}
            className={cn(
              CHIP_BASE,
              'border-dashed border-primary/50 text-primary hover:bg-primary/5'
            )}
          >
            ＋ 新建
          </button>
        ) : null}
      </div>
      <PersonaDetail data={data} onEditPersona={onEditPersona} />
      <p className="mt-2 text-center text-[11px] text-muted-foreground">
        人设库 {library.length} / {PERSONA_MAX_COUNT}
      </p>
      {failed ? (
        <p className="mt-2 text-[11px] text-destructive" role="alert">
          没保存上，请再选一次
        </p>
      ) : null}
    </>
  );
}

function NotesField({
  serverNotes,
  saving,
  failed,
  saved,
  onEdit,
  onSave,
}: {
  serverNotes: string;
  saving: boolean;
  failed: boolean;
  saved: boolean;
  onEdit: () => void;
  onSave: (notes: string) => Promise<boolean>;
}) {
  const draft = useDebouncedPreferenceDraft({
    serverValue: serverNotes,
    onSave,
  });

  const isFailed = failed || draft.failed;
  const isSaving = saving || draft.saving;
  const isSaved = (saved || draft.saved) && !draft.dirty;
  const status = isSaving ? '保存中…' : isSaved ? '已保存' : null;

  return (
    <>
      <textarea
        value={draft.value}
        onChange={(event) => {
          onEdit();
          draft.onChange(event.target.value);
        }}
        onBlur={draft.onBlur}
        onCompositionStart={draft.onCompositionStart}
        onCompositionEnd={draft.onCompositionEnd}
        maxLength={CHARACTER_NOTES_MAX_LENGTH}
        placeholder={
          '这张卡里的其他人物或规则，可以写几个人\n林晚：TA 的前任，一喝醉就给你打电话\n苏棠：住对门，总穿着吊带裙来借东西'
        }
        rows={5}
        aria-label="补充设定"
        className="block min-h-[112px] w-full resize-none rounded-xl border border-transparent bg-secondary/60 px-3 py-2 text-[13px] leading-5 text-foreground placeholder:text-muted-foreground focus-visible:border-mauve/60 focus-visible:outline-none"
      />
      <p
        className={cn(
          'mt-1.5 text-right text-[10px]',
          isFailed ? 'text-destructive' : 'text-muted-foreground'
        )}
        role={isFailed ? 'alert' : 'status'}
      >
        {isFailed
          ? '保存失败，请重试'
          : `${status ? `${status} · ` : ''}${draft.value.length} / ${CHARACTER_NOTES_MAX_LENGTH}`}
      </p>
    </>
  );
}

function LoadState({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  if (!failed) {
    return (
      <p
        className="flex items-center gap-1.5 px-1 py-4 text-[12px] text-muted-foreground"
        role="status"
      >
        <Loader2 className="size-3.5 animate-spin" aria-hidden />
        正在读取角色设定
      </p>
    );
  }
  return (
    <div className="flex items-center justify-between gap-2 rounded-2xl border border-dashed border-border px-4 py-4 text-[12px]">
      <span className="text-muted-foreground" role="alert">
        角色设定加载失败
      </span>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-lg px-2 py-1 text-primary hover:bg-primary/10"
      >
        重试
      </button>
    </div>
  );
}

interface ChatCharacterModulesProps {
  characterId: string;
  /** persona 为 null 表示新建。 */
  onEditPersona: (persona: UserPersona | null) => void;
}

/**
 * 工具箱「对话设置」里直接展开的两个模块：我的人设（金）与补充设定（藕粉），各自可折叠。
 * 选人设立即保存；补充设定离开输入框后自动保存。设定从下一轮对话起生效，
 * 由后端每轮重新注入，不会被历史截断或记忆压缩冲掉。
 */
export function ChatCharacterModules({ characterId, onEditPersona }: ChatCharacterModulesProps) {
  const query = useCharacterMySettingsQuery(characterId);
  const put = usePutCharacterMySettingsMutation(characterId);
  // 人设最常用，默认展开；补充设定要打字，默认收起。
  const [personaOpen, togglePersona] = useFoldState('persona', true);
  const [notesOpen, toggleNotes] = useFoldState('notes', false);
  const [failed, setFailed] = useState<'persona' | 'notes' | null>(null);
  const [saved, setSaved] = useState(false);
  const fillName = useFillPlayerName();
  const data = useMemo(
    () => query.data && withPlayerName(query.data, fillName),
    [query.data, fillName]
  );

  const save = async (
    request: Parameters<typeof put.mutateAsync>[0],
    target: 'persona' | 'notes'
  ): Promise<boolean> => {
    setFailed(null);
    try {
      await put.mutateAsync(request);
      setSaved(true);
      return true;
    } catch {
      setFailed(target);
      return false;
    }
  };

  const personaSaver = useCoalescedKeyedSave<'persona', CharacterPersonaChoice>({
    onSave: (_key, choice) => save({ persona: choice }, 'persona'),
  });

  if (!data) return <LoadState failed={query.isError} onRetry={() => void query.refetch()} />;

  return (
    <>
      <ModuleCard
        tone="primary"
        icon={UserRound}
        title="我的人设"
        tag="按卡选择"
        help="告诉 TA 你是谁。人设可以存几个，每张卡各选各的。"
        summary={personaSummary(data)}
        open={personaOpen}
        onToggle={togglePersona}
      >
        <PersonaPicker
          data={data}
          busy={Boolean(personaSaver.pending.persona)}
          failed={failed === 'persona' || Boolean(personaSaver.failed.persona)}
          onChoose={(choice) => {
            setSaved(false);
            personaSaver.save('persona', choice);
          }}
          onEditPersona={onEditPersona}
        />
      </ModuleCard>
      <ModuleCard
        tone="mauve"
        icon={FileText}
        title="补充设定"
        tag="只对这张卡"
        summary={notesSummary(data.notes)}
        open={notesOpen}
        onToggle={toggleNotes}
      >
        <NotesField
          serverNotes={data.notes}
          saving={put.isPending}
          failed={failed === 'notes'}
          saved={saved}
          onEdit={() => setSaved(false)}
          onSave={(notes) => save({ notes }, 'notes')}
        />
      </ModuleCard>
    </>
  );
}
