'use client';

import { GuideSection } from './section-guide';
import { InfoSection } from './section-info';
import { LookSection } from './section-look';
import { PromptSection } from './section-prompt';
import { SettingsSection } from './section-settings';
import { WorldBookSection } from './section-world-book';
import { StageChecker } from './stage-checker';
import type { Place } from './editor-places';
import type { AdvancedEditorModel } from './use-advanced-editor';
import type { CardAssist, CardAssists } from './use-card-assist';

interface BodyProps {
  editor: AdvancedEditorModel;
  assists: CardAssists;
  place: Place;
  onPlace: (patch: Partial<Place>) => void;
  notify: (text: string) => void;
}

/** 「说一句就改」的状态在更外层，等结果的时候可以去别的栏目看看。 */
export function EditorBody({ assists, ...props }: BodyProps) {
  const { guide, look, inspection } = assists;
  return (
    <>
      <EditorSection {...props} guide={guide} look={look} />
      {inspection ? (
        <StageChecker
          key={inspection.id}
          editor={props.editor}
          css={inspection.css}
          onDone={inspection.done}
        />
      ) : null}
    </>
  );
}

function EditorSection({
  editor,
  guide,
  look,
  place,
  onPlace,
  notify,
}: Omit<BodyProps, 'assists'> & { guide: CardAssist; look: CardAssist }) {
  switch (place.tab) {
    case '基础信息':
      return <InfoSection editor={editor} />;
    case '主提示词':
      return (
        <PromptSection editor={editor} tab={place.prompt} onTab={(prompt) => onPlace({ prompt })} />
      );
    case '引导页 HTML':
      return <GuideSection editor={editor} assist={guide} />;
    case '世界书':
      return <WorldBookSection editor={editor} notify={notify} />;
    case '平台美化':
      return (
        <LookSection
          editor={editor}
          assist={look}
          tab={place.look}
          onTab={(tab) => onPlace({ look: tab })}
        />
      );
    case '设置':
      return <SettingsSection editor={editor} />;
  }
}
