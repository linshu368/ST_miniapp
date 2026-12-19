'use client';

import { createContext, useContext } from 'react';
import type { ReplyChoicePayload } from './types';

export interface ReplyInteractiveState {
  interactive: boolean;
  onChoice?: (choice: ReplyChoicePayload) => void;
}

export const ReplyInteractiveContext = createContext<ReplyInteractiveState | null>(null);

export function useReplyInteractive(
  fallbackInteractive: boolean,
  fallbackOnChoice?: (choice: ReplyChoicePayload) => void
): ReplyInteractiveState {
  const ctx = useContext(ReplyInteractiveContext);
  if (ctx) return ctx;
  return { interactive: fallbackInteractive, onChoice: fallbackOnChoice };
}
