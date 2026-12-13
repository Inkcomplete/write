// How Rule the World was last seen in a book, on this device only (spec: "The view of each board
// (pan, zoom, Board or Outline) is remembered on the device only"): Board or Outline, the open
// board, and each board's pan and zoom. Reading and writing never throw: a full or blocked storage,
// or a value written by hand, reads as the default.

export interface WorldViewMemory {
  mode: 'board' | 'outline';
  boardId: string | null;
  boards: Record<string, { x: number; y: number; zoom: number }>;
}

const KEY = 'inkcomplete.world.view.';

const fresh = (): WorldViewMemory => ({ mode: 'board', boardId: null, boards: {} });

const isView = (v: unknown): v is { x: number; y: number; zoom: number } =>
  typeof v === 'object' &&
  v !== null &&
  ['x', 'y', 'zoom'].every((k) => typeof (v as Record<string, unknown>)[k] === 'number' && Number.isFinite((v as Record<string, number>)[k]));

export function readWorldView(projectId: string): WorldViewMemory {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY + projectId) ?? 'null');
    if (typeof raw !== 'object' || raw === null) return fresh();
    const r = raw as Record<string, unknown>;
    const boards: WorldViewMemory['boards'] = {};
    if (typeof r.boards === 'object' && r.boards !== null) {
      for (const [id, v] of Object.entries(r.boards as Record<string, unknown>)) if (isView(v)) boards[id] = { x: v.x, y: v.y, zoom: v.zoom };
    }
    return {
      mode: r.mode === 'outline' ? 'outline' : 'board',
      boardId: typeof r.boardId === 'string' ? r.boardId : null,
      boards,
    };
  } catch {
    return fresh();
  }
}

/** Merges `change` into what is remembered (a board's view replaces that board's only). */
export function rememberWorldView(projectId: string, change: Partial<WorldViewMemory>): void {
  try {
    const now = readWorldView(projectId);
    const next: WorldViewMemory = { ...now, ...change, boards: { ...now.boards, ...change.boards } };
    localStorage.setItem(KEY + projectId, JSON.stringify(next));
  } catch {
    // Not remembered: the view opens as usual next time.
  }
}

/** Whether the column of board miniatures is shown (Hide boards, Show boards): one choice for every book on this device, never synced. */
const MINIATURES_KEY = 'inkcomplete.world.miniatures';

export function readMiniaturesShown(): boolean {
  try {
    return localStorage.getItem(MINIATURES_KEY) !== 'hidden';
  } catch {
    return true;
  }
}

export function rememberMiniaturesShown(shown: boolean): void {
  try {
    localStorage.setItem(MINIATURES_KEY, shown ? 'shown' : 'hidden');
  } catch {
    // Storage blocked: the choice lasts until the page is left.
  }
}
