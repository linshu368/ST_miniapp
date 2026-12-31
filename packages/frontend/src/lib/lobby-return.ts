'use client';

import {
  CharacterSummarySchema,
  isLobbySort,
  LOBBY_ROTATION_HEAD_SIZE,
  type CharacterSummary,
  type LobbySort,
} from '@miniapp/shared';
import { normalizeLobbyCategoryId } from '@miniapp/shared';
import { lobbyViewerScope } from './lobby-recommendation-state';

const SNAPSHOT_VERSION = 2;
const SNAPSHOT_KEY = 'miniapp:lobby-return:v2:';
// A long conversation still returns to the same discovery; a new document is a new browse.
const SNAPSHOT_TTL_MS = 30 * 24 * 60 * 60_000;

let documentToken: string | null = null;
let memorySnapshot: LobbyReturnSnapshot | null = null;

export interface LobbyReturnSnapshot {
  version: 2;
  viewerScope: string;
  documentToken: string;
  createdAt: number;
  favoritesOnly?: boolean;
  sort: LobbySort;
  query: string;
  category?: string | null;
  anchorCharacterId: string;
  neighborCharacterIds: string[];
  loadedCharacterIds: string[];
  anchorViewportTop: number;
  scrollY: number;
  viewportWidth: number;
  recommendationBatchId?: string | null;
  publicHead?: { cards: CharacterSummary[]; checkedAt: number; hasTail?: boolean };
}

export interface LobbyReturnSnapshotInput {
  favoritesOnly?: boolean;
  sort: LobbySort;
  query: string;
  category?: string | null;
  anchorCharacterId: string;
  neighborCharacterIds: string[];
  loadedCharacterIds: string[];
  anchorViewportTop: number;
  scrollY: number;
  viewportWidth: number;
  recommendationBatchId?: string | null;
  publicHead?: { cards: CharacterSummary[]; checkedAt: number; hasTail?: boolean };
}

function getDocumentToken(): string | null {
  if (typeof window === 'undefined') return null;
  if (!documentToken) {
    documentToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
  return documentToken;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function toFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function validateSnapshot(value: unknown): LobbyReturnSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;
  const token = getDocumentToken();
  const createdAt = toFiniteNumber(candidate.createdAt);
  const anchorViewportTop = toFiniteNumber(candidate.anchorViewportTop);
  const scrollY = toFiniteNumber(candidate.scrollY);
  const viewportWidth = toFiniteNumber(candidate.viewportWidth);

  if (
    candidate.version !== SNAPSHOT_VERSION ||
    candidate.viewerScope !== lobbyViewerScope() ||
    !token ||
    candidate.documentToken !== token ||
    !createdAt ||
    Date.now() - createdAt > SNAPSHOT_TTL_MS ||
    !isLobbySort(candidate.sort) ||
    typeof candidate.query !== 'string' ||
    typeof candidate.anchorCharacterId !== 'string' ||
    !isStringArray(candidate.neighborCharacterIds) ||
    !isStringArray(candidate.loadedCharacterIds) ||
    anchorViewportTop === null ||
    scrollY === null ||
    viewportWidth === null
  ) {
    return null;
  }

  // Only the 12 summaries actually displayed in a public fallback are saved for an exact return.
  const head = candidate.publicHead as
    | { cards?: unknown; checkedAt?: unknown; hasTail?: unknown }
    | undefined;
  const checkedAt = toFiniteNumber(head?.checkedAt);
  const publicCards =
    checkedAt &&
    CharacterSummarySchema.array().max(LOBBY_ROTATION_HEAD_SIZE).safeParse(head?.cards);
  return {
    version: SNAPSHOT_VERSION,
    viewerScope: lobbyViewerScope(),
    documentToken: token,
    createdAt,
    publicHead:
      publicCards && publicCards.success && checkedAt
        ? { cards: publicCards.data, checkedAt, hasTail: head?.hasTail === true }
        : undefined,
    favoritesOnly: candidate.favoritesOnly === true,
    sort: candidate.sort,
    query: candidate.query,
    category: normalizeLobbyCategoryId(candidate.category),
    anchorCharacterId: candidate.anchorCharacterId,
    neighborCharacterIds: candidate.neighborCharacterIds,
    loadedCharacterIds: candidate.loadedCharacterIds,
    anchorViewportTop,
    scrollY,
    viewportWidth,
    recommendationBatchId:
      typeof candidate.recommendationBatchId === 'string' ? candidate.recommendationBatchId : null,
  };
}

function readStoredSnapshot(): LobbyReturnSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SNAPSHOT_KEY + lobbyViewerScope());
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    const snapshot = validateSnapshot(parsed);
    if (!snapshot) clearLobbyReturnSnapshot();
    return snapshot;
  } catch {
    clearLobbyReturnSnapshot();
    return null;
  }
}

export function readLobbyReturnSnapshot(): LobbyReturnSnapshot | null {
  const memory = validateSnapshot(memorySnapshot);
  if (memory) return memory;
  if (memorySnapshot) memorySnapshot = null;
  return readStoredSnapshot();
}

export function createLobbyReturnSnapshot(
  input: LobbyReturnSnapshotInput
): LobbyReturnSnapshot | null {
  const token = getDocumentToken();
  if (!token) return null;
  return {
    version: SNAPSHOT_VERSION,
    viewerScope: lobbyViewerScope(),
    documentToken: token,
    createdAt: Date.now(),
    ...input,
  };
}

export function saveLobbyReturnSnapshot(input: LobbyReturnSnapshotInput): void {
  const snapshot = createLobbyReturnSnapshot(input);
  if (!snapshot) return;
  memorySnapshot = snapshot;

  try {
    window.sessionStorage.setItem(SNAPSHOT_KEY + snapshot.viewerScope, JSON.stringify(snapshot));
  } catch {
    // sessionStorage can fail in private modes or quota pressure; memory keeps
    // the current SPA document return path working without blocking navigation.
  }
}

export function clearLobbyReturnSnapshot(): void {
  memorySnapshot = null;
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(SNAPSHOT_KEY + lobbyViewerScope());
  } catch {
    // Storage cleanup is best-effort only.
  }
}

export function returnToLobby(push: (href: string) => void): void {
  push('/characters');
}
