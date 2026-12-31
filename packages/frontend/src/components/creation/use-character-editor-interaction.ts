'use client';

import { type CharacterDraft } from '@miniapp/shared';
import { useRef, useState } from 'react';
import {
  type CharacterPolishSession,
  type CharacterPolishTarget,
} from './character-editor-dialogs';
import type { PolishRepeatGuard } from './character-editor-polish';

import { type TextField } from './character-editor-fields';
export function useEditorInteraction(draft: CharacterDraft) {
  const [editing, setEditing] = useState<TextField | null>(null);
  const [fullCover, setFullCover] = useState(false);
  const [previewCoverUrl, setPreviewCoverUrl] = useState<string | null>(null);
  const previewCoverUrlRef = useRef<string | null>(null);
  const [correctionField, setCorrectionField] = useState('');
  const showRequired = Boolean(correctionField);
  const [coverError, setCoverError] = useState('');
  const [notice, setNotice] = useState('');
  const [working, setWorking] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryDraftId, setRecoveryDraftId] = useState<string | null>(null);
  const backupId = useRef<string | null>(null);
  const [importNotice, setImportNotice] = useState({ background: '', preset: '' });
  const [session, setSession] = useState<CharacterPolishSession | null>(null);
  const sessionRef = useRef<CharacterPolishSession | null>(null);
  const [polishOpen, setPolishOpen] = useState(false);
  const [polishFeedback, setPolishFeedback] = useState<
    Partial<Record<CharacterPolishTarget, string>>
  >({});
  const fileInput = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const polishSnapshot = useRef(draft);
  // 只放内存：刷新或重新进入页面后重新计数
  const polishRepeat = useRef<PolishRepeatGuard>({});
  const busyRef = useRef(false);
  const mounted = useRef(true);
  const adoptedCover = useRef<string | null>(null);
  return {
    editing,
    setEditing,
    fullCover,
    setFullCover,
    previewCoverUrl,
    setPreviewCoverUrl,
    previewCoverUrlRef,
    correctionField,
    setCorrectionField,
    showRequired,
    coverError,
    setCoverError,
    notice,
    setNotice,
    working,
    setWorking,
    recoveryOpen,
    setRecoveryOpen,
    recoveryDraftId,
    setRecoveryDraftId,
    backupId,
    importNotice,
    setImportNotice,
    session,
    setSession,
    sessionRef,
    polishOpen,
    setPolishOpen,
    polishFeedback,
    setPolishFeedback,
    fileInput,
    active,
    polishSnapshot,
    polishRepeat,
    busyRef,
    mounted,
    adoptedCover,
  };
}
