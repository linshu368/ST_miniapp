'use client';

import { CreatorPolishRequestSchema } from '@miniapp/shared';
import { feedbackAfterPaint, startAction } from '@/lib/perf/action-tracker';
import {
  type CharacterPolishSession,
  type CharacterPolishTarget,
} from './character-editor-dialogs';
import { POLISH_REPEAT_MESSAGE, registerPolishAttempt } from './character-editor-polish';

import type { EditorState } from './use-character-editor-state';
export function usePolishRetention(model: EditorState) {
  const { local, setSession, sessionRef, setPolishOpen, active } = model;
  /** 只更新弹窗：思考不存本地草稿，单独走这里 */
  function showPolish(next: CharacterPolishSession) {
    sessionRef.current = next;
    setSession(next);
  }
  function keepPolish(next: CharacterPolishSession) {
    showPolish(next);
    const { thinking: _thinking, ...stored } = next;
    local.update((current) => ({
      ...current,
      polishCandidates: { ...current.polishCandidates, [next.target]: stored },
    }));
  }
  const closePolish = () => {
    setPolishOpen(false);
    void local.flush();
  };
  function discardPolish() {
    const current = sessionRef.current;
    if (!current) return;
    local.update((value) => {
      const candidates = { ...value.polishCandidates };
      delete candidates[current.target];
      return { ...value, polishCandidates: candidates };
    });
    sessionRef.current = null;
    setSession(null);
    setPolishOpen(false);
    void local.flush();
  }
  function stopPolish() {
    const current = sessionRef.current;
    if (current?.state !== 'loading') return;
    // Detach first so a late stream event cannot overwrite the retained text.
    const controller = active.current;
    active.current = null;
    controller?.abort();
    if (!current.result.trim()) {
      discardPolish();
      return;
    }
    keepPolish({ ...current, state: 'stopped' });
    void local.flush();
  }
  return { showPolish, keepPolish, closePolish, discardPolish, stopPolish };
}

export function useEditorPolish(model: EditorState) {
  const {
    local,
    draft,
    polishMutation,
    setSession,
    sessionRef,
    setPolishOpen,
    setPolishFeedback,
    active,
    polishSnapshot,
    polishRepeat,
    mounted,
  } = model;
  const retention = usePolishRetention(model);
  const { keepPolish, showPolish } = retention;
  /** 采用 / 恢复润色结果不算手动修改：把"未被手动改过"的基准同步成当前内容，次数保留。 */
  function syncPolishBaseline(target: CharacterPolishTarget, text: string) {
    const entry = polishRepeat.current[target];
    if (entry) polishRepeat.current[target] = { ...entry, known: text };
  }
  /** 在弹窗里手动改润色结果，等同于手动修改内容：次数清零。 */
  function resetPolishRepeat(target: CharacterPolishTarget) {
    delete polishRepeat.current[target];
  }
  async function polish(target: CharacterPolishTarget, retry = false) {
    if (!retry) {
      const candidate =
        active.current && sessionRef.current?.target === target
          ? sessionRef.current
          : local.value.polishCandidates[target];
      if (candidate) {
        sessionRef.current = candidate;
        setSession(candidate);
        setPolishOpen(true);
        polishSnapshot.current = draft;
        return;
      }
    }
    if (active.current && sessionRef.current?.target !== target) return;
    const context = retry ? polishSnapshot.current : draft;
    const parsed = CreatorPolishRequestSchema.safeParse({ target, draft: context });
    if (!parsed.success) {
      setPolishFeedback((current) => ({
        ...current,
        [target]: parsed.error.issues[0]?.message || '先写几句想法，再让 AI 帮你完善。',
      }));
      return;
    }
    const attempt = registerPolishAttempt(polishRepeat.current[target], context[target]);
    if (attempt.blocked) {
      // 重试时润色弹窗盖住了字段下方的提示，要写进弹窗里才看得到
      if (retry && sessionRef.current)
        showPolish({ ...sessionRef.current, error: POLISH_REPEAT_MESSAGE });
      else setPolishFeedback((current) => ({ ...current, [target]: POLISH_REPEAT_MESSAGE }));
      return;
    }
    polishRepeat.current[target] = attempt.entry;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    polishSnapshot.current = context;
    keepPolish({
      target,
      original: context[target],
      result: '',
      state: 'loading',
      error: '',
      thinking: '',
    });
    setPolishOpen(true);
    const action = startAction('creator_ai_polish');
    let firstFeedbackSent = false;
    try {
      await polishMutation.mutateAsync({
        body: parsed.data,
        signal: controller.signal,
        onText: (text) => {
          if (!firstFeedbackSent && text) {
            firstFeedbackSent = true;
            feedbackAfterPaint(action);
          }
          if (mounted.current && active.current === controller && sessionRef.current)
            keepPolish({ ...sessionRef.current, result: text });
        },
        onThinking: (thinking) => {
          if (!firstFeedbackSent && thinking) {
            firstFeedbackSent = true;
            feedbackAfterPaint(action);
          }
          if (mounted.current && active.current === controller && sessionRef.current)
            showPolish({ ...sessionRef.current, thinking });
        },
      });
      if (!firstFeedbackSent) feedbackAfterPaint(action);
      if (mounted.current && active.current === controller && sessionRef.current)
        keepPolish({ ...sessionRef.current, state: 'ready' });
    } catch (error) {
      if (controller.signal.aborted) action.discard();
      else action.fail();
      if (
        mounted.current &&
        active.current === controller &&
        !controller.signal.aborted &&
        sessionRef.current
      )
        keepPolish({
          ...sessionRef.current,
          state: 'error',
          error: error instanceof Error ? error.message : '润色暂时未完成。原稿已保留。',
        });
    } finally {
      if (active.current === controller) active.current = null;
      void local.flush();
    }
  }

  return { ...retention, polish, syncPolishBaseline, resetPolishRepeat };
}
