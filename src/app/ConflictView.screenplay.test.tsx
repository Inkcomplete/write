// The conflict screen with a screenplay scene (preflight F4): settling manuscript/<id>.fountain puts
// the chosen text in the open scene, and a save still pending for it refuses the choice.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { useProject } from './useProject';
import { flushPendingSave, scheduleSave } from './autosave';
import { parseSceneFile, serializeSceneFile } from '../project/sceneFile';
import { whenSyncIdle } from '../sync/syncScheduler';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;
let sceneId: string;
const path = (id: string) => `manuscript/${id}.fountain`;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
  sceneId = await addScene(store, pid, null, 'Dock', 'INT. DOCK - NIGHT\n\nMARA\nLate again.\n');
});

afterEach(async () => {
  await whenSyncIdle();
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

async function conflict(body: string): Promise<void> {
  const local = (await store.syncSnapshot(pid)).files.find((f) => f.path === path(sceneId))!;
  const { meta } = parseSceneFile(local.text);
  await store.recordConflict(pid, path(sceneId), serializeSceneFile({ ...meta, updated: '2026-03-02T12:00:00.000Z' }, body), 'rev-1');
}

describe('conflict screen: a screenplay scene', () => {
  it('lists the .fountain scene; keeping the other device’s text puts it in the open scene', async () => {
    await conflict('EXT. PIER - DAY\n');
    openApp(`#/p/${pid}/conflicts`);
    const card = await screen.findByRole('article', { name: 'Dock' });
    expect(within(card).getByText('EXT. PIER - DAY')).toBeVisible();
    // The scene is open in the book's state (as the settle step checks); the screen shows it the chosen text.
    await useProject.getState().openScene(sceneId);
    expect(useProject.getState().scene?.ext).toBe('fountain');
    const shown = vi.spyOn(useProject.getState(), 'showPulledScene');
    await userEvent.click(within(card).getByRole('button', { name: 'Keep other device' }));
    await screen.findByText('Nothing needs your attention.');
    expect(shown).toHaveBeenCalledWith(pid, sceneId, expect.objectContaining({ body: 'EXT. PIER - DAY\n', ext: 'fountain' }));
    expect(useProject.getState().scene).toMatchObject({ body: 'EXT. PIER - DAY\n', ext: 'fountain' });
    expect((await store.readScene(pid, sceneId)).body).toBe('EXT. PIER - DAY\n');
    expect((await store.filePaths(pid)).filter((p) => p.startsWith('manuscript/'))).toEqual([path(sceneId)]);
  });

  it('refuses a choice while a save of the .fountain scene is still pending', async () => {
    await conflict('EXT. PIER - DAY\n');
    const { meta } = await store.readScene(pid, sceneId);
    vi.spyOn(store, 'writeScene').mockRejectedValue(new Error('disk'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    scheduleSave({ kind: 'script', projectId: pid, meta, body: 'Not saved yet.\n' });
    await flushPendingSave();
    openApp(`#/p/${pid}/conflicts`);
    const card = await screen.findByRole('article', { name: 'Dock' });
    await userEvent.click(within(card).getByRole('button', { name: 'Keep other device' }));
    expect(await screen.findByText(/Nothing was changed for “Dock”: its last changes could not be saved on this device yet\./)).toBeVisible();
    expect(await store.listConflicts(pid)).toHaveLength(1);
  });

  it('shows both versions as plain monospace text, without the front matter; “Keep both” adds a second .fountain scene', async () => {
    await conflict('EXT. PIER - DAY\n\nMARA\nGone.\n');
    openApp(`#/p/${pid}/conflicts`);
    const card = await screen.findByRole('article', { name: 'Dock' });
    const texts = [...card.querySelectorAll<HTMLElement>('.conflict-text')];
    expect(texts).toHaveLength(2);
    for (const t of texts) {
      expect(t).toHaveClass('script');
      expect(t.textContent).not.toMatch(/^---|title:|status:|updated:/m);
    }
    expect(texts[0]!.textContent).toContain('INT. DOCK - NIGHT');
    expect(texts[1]!.textContent).toContain('EXT. PIER - DAY');
    await userEvent.click(within(card).getByRole('button', { name: 'Keep both' }));
    await screen.findByText('Nothing needs your attention.');
    const scenes = (await store.filePaths(pid)).filter((p) => p.startsWith('manuscript/'));
    expect(scenes).toHaveLength(2);
    expect(scenes.every((p) => p.endsWith('.fountain'))).toBe(true);
  });
});

describe('conflict screen: a novel scene is unchanged', () => {
  it('shows the versions in the prose face and “Keep both” adds a .md scene', async () => {
    const nstore = await freshStore();
    const npid = (await nstore.createProject('The Salt Road', 'novel')).id;
    const nid = await addScene(nstore, npid, null, 'Low water', 'The river dropped.');
    const local = (await nstore.syncSnapshot(npid)).files.find((f) => f.path === `manuscript/${nid}.md`)!;
    const { meta } = parseSceneFile(local.text);
    await nstore.recordConflict(npid, `manuscript/${nid}.md`, serializeSceneFile({ ...meta, updated: '2026-03-02T12:00:00.000Z' }, 'The river rose.'), 'rev-1');
    openApp(`#/p/${npid}/conflicts`);
    const card = await screen.findByRole('article', { name: 'Low water' });
    for (const t of card.querySelectorAll('.conflict-text')) expect(t).not.toHaveClass('script');
    await userEvent.click(within(card).getByRole('button', { name: 'Keep both' }));
    await screen.findByText('Nothing needs your attention.');
    const scenes = (await nstore.filePaths(npid)).filter((p) => p.startsWith('manuscript/'));
    expect(scenes).toHaveLength(2);
    expect(scenes.every((p) => p.endsWith('.md'))).toBe(true);
  });
});
