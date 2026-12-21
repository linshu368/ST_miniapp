import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CREATOR_ASSISTANT_MANUAL_BUNDLE_KEY,
  PLAYER_ASSISTANT_MANUAL_BUNDLE_KEY,
} from '@miniapp/shared';

const rpc = vi.hoisted(() => ({
  getManagedConfigs: vi.fn(),
  getDrafts: vi.fn(),
  saveDraft: vi.fn(),
  publishDraft: vi.fn(),
  getReleases: vi.fn(),
  rollbackRelease: vi.fn(),
}));

vi.mock('@miniapp/admin-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@miniapp/admin-client')>()),
  ...rpc,
}));

import { Ctx } from './command';
import {
  creatorManualCommands,
  diffManualBundles,
  packPlayerManualDirectory,
  playerManualCommands,
} from './commands/player-manual';
import { CliError } from './errors';

const REAL_MANUAL_DIR = resolve(__dirname, '../../backend/src/features/player-assistant/manual');
const REAL_CREATOR_MANUAL_DIR = resolve(
  __dirname,
  '../../backend/src/features/creator-assistant/manual'
);

let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'player-manual-cli-test-'));
  vi.resetAllMocks();
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

function ctx(yes = false): Ctx {
  const context = new Ctx({ json: true, yes });
  vi.spyOn(context, 'auth').mockResolvedValue({
    client: {} as never,
    config: { apiUrl: 'https://api.example.invalid', anonKey: 'anon' },
    accessToken: 'token',
    userId: 'user-1',
  });
  return context;
}

function cmd(name: string) {
  const spec = [...playerManualCommands, ...creatorManualCommands].find((c) => c.name === name);
  if (!spec) throw new Error(`missing ${name}`);
  return spec;
}

describe('player-manual CLI commands', () => {
  it('packs and validates the real builtin player manual directory', () => {
    const bundle = packPlayerManualDirectory(REAL_MANUAL_DIR);
    expect(bundle.schema_version).toBe(1);
    expect(bundle.files['manifest.json']).toContain('秘境玩家游玩手册');
    expect(bundle.files['assistant-system-prompt.md']).toContain('AI玩法助手');
    expect(Object.keys(bundle.files).length).toBeGreaterThanOrEqual(30);
  });

  it('rejects a directory with missing manifest references', () => {
    writeFileSync(
      join(tmpDir, 'manifest.json'),
      JSON.stringify({
        doc_id: 'player-manual',
        title: 'Test',
        updated_at: '2026-12-21',
        entry: { id: 'e', title: 'E', path: 'README.md' },
        assets: [],
        modules: [{ id: 'm', title: 'M', path: 'missing.md', children: [] }],
      })
    );
    writeFileSync(join(tmpDir, 'README.md'), '# hi');
    writeFileSync(join(tmpDir, 'assistant-system-prompt.md'), '```text\nhi\n```');
    expect(() => packPlayerManualDirectory(tmpDir)).toThrow(CliError);
  });

  it('computes file-level diffs between bundles', () => {
    const a = packPlayerManualDirectory(REAL_MANUAL_DIR);
    const b = {
      ...a,
      files: {
        ...a.files,
        'README.md': `${a.files['README.md']}\n补充一行`,
      },
    };
    const changes = diffManualBundles(a, b);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.path).toBe('README.md');
    expect(changes[0]?.status).toBe('modified');
  });

  it('requires --yes confirmation before publishing and publishes with --yes', async () => {
    rpc.getManagedConfigs.mockResolvedValue([]);
    rpc.getDrafts.mockResolvedValue([]);
    rpc.saveDraft.mockResolvedValue({ id: 'draft-1', base_version: 0 });
    rpc.publishDraft.mockResolvedValue({ id: 'rel-1', runtime_version: 1 });

    await expect(
      cmd('player-manual publish').run(ctx(false), {
        positionals: {},
        options: { dir: REAL_MANUAL_DIR },
      })
    ).rejects.toMatchObject({ code: 'confirmation_required' });
    expect(rpc.saveDraft).not.toHaveBeenCalled();

    const result = await cmd('player-manual publish').run(ctx(true), {
      positionals: {},
      options: { dir: REAL_MANUAL_DIR, description: '首次热发布' },
    });
    expect(rpc.saveDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        key: PLAYER_ASSISTANT_MANUAL_BUNDLE_KEY,
        description: '首次热发布',
      })
    );
    expect(rpc.publishDraft).toHaveBeenCalledWith(expect.anything(), 'draft-1');
    expect(result.data).toMatchObject({ published: true, runtime_version: 1 });
  });

  it('packs and publishes the real builtin creator manual directory via creator-manual publish', async () => {
    const bundle = packPlayerManualDirectory(REAL_CREATOR_MANUAL_DIR);
    expect(bundle.files['manifest.json']).toContain('写卡助手');
    expect(Object.keys(bundle.files).length).toBeGreaterThanOrEqual(40);

    rpc.getManagedConfigs.mockResolvedValue([]);
    rpc.getDrafts.mockResolvedValue([]);
    rpc.saveDraft.mockResolvedValue({ id: 'draft-c1', base_version: 0 });
    rpc.publishDraft.mockResolvedValue({ id: 'rel-c1', runtime_version: 1 });

    const result = await cmd('creator-manual publish').run(ctx(true), {
      positionals: {},
      options: { dir: REAL_CREATOR_MANUAL_DIR, description: '首次热发布写卡手册' },
    });
    expect(rpc.saveDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        key: CREATOR_ASSISTANT_MANUAL_BUNDLE_KEY,
        description: '首次热发布写卡手册',
      })
    );
    expect(result.data).toMatchObject({ published: true, runtime_version: 1 });
  });
});
