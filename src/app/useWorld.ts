// The open book's world (Rule the World): its boards, cards and lines as buildWorld derives them
// from the files under world/, and the card open in the side panel. A card's text is handled as a
// story bible entry's is (Global Constraint 1): its draft is journalled at the keystroke and
// autosaved (src/app/autosave.ts), sync shows pulled text in it only when nothing typed is waiting
// (src/sync/syncScheduler.ts), and a late save of a card whose text file is gone is refused by the
// store. Every other change runs through `act`: one store change, the world read again, a sync
// asked for.
import { create } from 'zustand';
import type { StoreApi, UseBoundStore } from 'zustand';
import { getStore } from './store';
import { NotFoundError } from '../store/projectStore';
import type { ProjectStore, WriteOptions } from '../store/projectStore';
import { buildWorld, type World } from '../world/model';
import type { CardMeta } from '../world/types';
import { requestSync } from '../sync/syncScheduler';
import { pendingCardSaveFor } from './autosave';

export interface OpenCard {
  meta: CardMeta;
  body: string;
}

export interface WorldState {
  /** The book whose world this is; null when no book is open. */
  projectId: string | null;
  world: World;
  /**
   * Whether `world` is the book's: `loading` until its first read is done (the empty world shown
   * meanwhile is not the book's), `ready` once read, `failed` when that first read failed.
   */
  loaded: 'loading' | 'ready' | 'failed';
  /** The card open in the side panel, and its text as last read (null while it is read). */
  openCardId: string | null;
  card: OpenCard | null;
  /** The card the view tried to open, or had open, and found gone (no text file, or removed by sync); null otherwise. */
  cardMissing: string | null;
  /** Reads the book's world files and builds the world. Never rejects: a failed read keeps what is shown. */
  load(projectId: string): Promise<void>;
  /** Reads a card into `card` (null closes it). A card with unsaved text opens from that text. */
  openCard(id: string | null): Promise<void>;
  /** Shows text pulled by sync for the open card (its editor reloads), if it is still open. */
  showPulledCard(projectId: string, id: string, card: OpenCard): void;
  /** Closes the open card, if it is still open (sync removed its text file, or it went in the trash). */
  closeCard(projectId: string, id: string): void;
  /**
   * Writes a card's title and text into `projectId` (default: the loaded book) and reads the world
   * again. Resolves true when written, false when its text file is gone (NotFoundError); rejects on
   * any other write failure, so autosave keeps the text and tries again.
   */
  saveCard(meta: CardMeta, body: string, projectId?: string, keep?: WriteOptions['keep']): Promise<boolean>;
  /** Runs one store change, reads the world again, asks for a sync. Resolves the change's own result. */
  act<T>(change: (store: ProjectStore, projectId: string) => Promise<T>): Promise<T | null>;
}

const EMPTY: World = buildWorld([]);

const initial = {
  projectId: null,
  world: EMPTY,
  loaded: 'loading' as const,
  openCardId: null,
  card: null,
  cardMissing: null,
};

let loadToken = 0;
/** The latest read of the world, for readyWorld to wait on. */
let latestLoad: Promise<void> = Promise.resolve();
let openToken = 0;

const sameCard = (a: OpenCard | null, b: OpenCard) => !!a && a.body === b.body && JSON.stringify(a.meta) === JSON.stringify(b.meta);

export const useWorld: UseBoundStore<StoreApi<WorldState>> = create<WorldState>()((set, get) => {
  /** `reload`: read again after a change; does nothing when another book opened meanwhile, or none is open. */
  const load = async (projectId: string, reload = false): Promise<void> => {
    if (reload && get().projectId !== projectId) return;
    const token = ++loadToken;
    if (get().projectId !== projectId) {
      openToken++;
      set({ ...initial, projectId });
    }
    const read = (async () => {
      try {
        const files = await getStore().worldFiles(projectId);
        if (token !== loadToken || get().projectId !== projectId) return;
        set({ world: buildWorld(files), loaded: 'ready' });
      } catch (e) {
        console.error(e);
        // A failed read again keeps a world already read; a first one says the world is not known.
        if (token === loadToken && get().projectId === projectId && get().loaded !== 'ready') set({ loaded: 'failed' });
      }
    })();
    latestLoad = read;
    return read;
  };

  const isOpen = (projectId: string, id: string) => get().projectId === projectId && get().openCardId === id;

  return {
    ...initial,
    load: (projectId) => load(projectId),

    async openCard(id) {
      const projectId = get().projectId;
      // No book loaded: there is nothing to open (nor anything to say is missing).
      if (id !== null && !projectId) return;
      const token = ++openToken;
      set({ openCardId: id, card: null, cardMissing: null });
      if (id === null || !projectId) return;
      const unsaved = pendingCardSaveFor(projectId, id);
      if (unsaved) {
        set({ card: unsaved });
        return;
      }
      try {
        const card = await getStore().readCard(projectId, id);
        if (token === openToken) set({ card });
      } catch (e) {
        if (token !== openToken) return;
        if (!(e instanceof NotFoundError)) console.error(e);
        set({ openCardId: null, cardMissing: id });
      }
    },

    showPulledCard(projectId, id, card) {
      if (!isOpen(projectId, id) || sameCard(get().card, card)) return;
      openToken++; // a read still in flight must not put the older text back
      set({ card });
    },

    closeCard(projectId, id) {
      if (!isOpen(projectId, id)) return;
      openToken++;
      set({ openCardId: null, card: null, cardMissing: id });
    },

    async saveCard(meta, body, projectId = get().projectId ?? '', keep) {
      let written = true;
      try {
        await getStore().writeCard(projectId, meta, body, ...(keep ? [{ keep }] : []));
      } catch (e) {
        if (!(e instanceof NotFoundError)) throw e;
        written = false;
      }
      await load(projectId, true);
      return written;
    },

    async act<T>(change: (store: ProjectStore, projectId: string) => Promise<T>): Promise<T | null> {
      const projectId = get().projectId;
      if (!projectId) return null;
      let result: T | null = null;
      try {
        result = await change(getStore(), projectId);
        requestSync('edit');
      } catch (e) {
        console.error(e);
        result = null;
      }
      await load(projectId, true);
      return result;
    },
  };
});

/**
 * The book's world once it has been read, waiting for a read in flight (a first read, or a read
 * again after a change); null when another book is loaded or the world could not be read. What is
 * sent to Claude is read from this, never from the empty world shown while the book's is read, nor
 * from the world as it was before a change still being read.
 */
export async function readyWorld(projectId: string): Promise<World | null> {
  await latestLoad;
  for (let tries = 0; tries < 10; tries++) {
    const s = useWorld.getState();
    if (s.projectId !== projectId || s.loaded === 'failed') return null;
    if (s.loaded === 'ready') return s.world;
    await latestLoad;
  }
  return null;
}

/** Forgets the open book's world (the book is closed). */
export function resetWorld(): void {
  loadToken++;
  openToken++;
  useWorld.setState({ ...initial });
}
