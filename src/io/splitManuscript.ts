import { LIST_END, LIST_START, listMd, plainTextIfStruckOrUnderlined, type ListLevel } from '../editor/markdown';

/** A manuscript block; `text` and each item's `md` are inline Markdown. */
export type Block =
  | { kind: 'h1' | 'h2' | 'break' | 'p'; text: string }
  | { kind: 'list'; items: { level: ListLevel; ordered: boolean; md: string }[] };
type ListItems = Extract<Block, { kind: 'list' }>['items'];

/**
 * A block as the readers read it, every heading with its level. Import a manuscript keeps two
 * levels (manuscriptBlocks); Rule the World's Import a document keeps them all (importRich.ts).
 */
export type ReadBlock = Exclude<Block, { kind: 'h1' | 'h2' }> | { kind: 'h'; level: 1 | 2 | 3 | 4 | 5 | 6; text: string };

/** Read blocks as Import a manuscript keeps them: `#` a chapter, `##` a scene, a deeper heading's words a paragraph (none when it has none). */
export function manuscriptBlocks(blocks: readonly ReadBlock[]): Block[] {
  return blocks.flatMap((b): Block[] => {
    if (b.kind !== 'h') return [b];
    if (b.level === 1 || b.level === 2) return [{ kind: b.level === 1 ? 'h1' : 'h2', text: b.text }];
    return /\S/.test(b.text) ? [{ kind: 'p', text: b.text }] : [];
  });
}
export interface ImportedChapter {
  title: string;
  scenes: { title: string; body: string }[];
}

/**
 * Titles are plain text: drop emphasis stars and backslash escapes from the block's Markdown. A
 * backslash before any ASCII punctuation is an escape, as a Markdown reader and the editor read it
 * (the Markdown export escapes `<`, `[`, `|` and the like in titles too). A heading with struck or
 * underlined words (a Word heading, `# ~~x~~`) gives its plain text, as the editor reads it.
 */
export function plainTitle(text: string, fallback: string): string {
  const plain = plainTextIfStruckOrUnderlined(text) ?? text.replace(/\\([!-/:-@[-`{-~])|\*+/g, (_m, c: string | undefined) => c ?? '');
  const t = plain.trim();
  return t || fallback;
}

/** h1 starts a chapter, h2 or a break starts a scene; paragraphs before any heading go to "Imported". */
export function splitManuscript(blocks: Block[]): ImportedChapter[] {
  const chapters: ImportedChapter[] = [];
  let chapter: ImportedChapter | null = null;
  let scene: { title: string | null; paras: (string | ListItems)[] } | null = null;

  const flush = () => {
    // A titled scene with no text is kept as an outline placeholder.
    if (chapter && scene && (scene.title !== null || scene.paras.length)) {
      chapter.scenes.push({
        title: scene.title ?? `Scene ${chapter.scenes.length + 1}`,
        body: sceneBody(scene.paras),
      });
    }
    scene = null;
  };

  for (const block of blocks) {
    if (block.kind === 'h1') {
      flush();
      chapter = { title: plainTitle(block.text, 'Untitled'), scenes: [] };
      chapters.push(chapter);
    } else if (block.kind === 'h2') {
      flush();
      scene = { title: plainTitle(block.text, 'Untitled'), paras: [] };
    } else if (block.kind === 'break') {
      flush();
    } else {
      if (!chapter) {
        chapter = { title: 'Imported', scenes: [] };
        chapters.push(chapter);
      }
      scene ??= { title: null, paras: [] };
      scene.paras.push(block.kind === 'list' ? block.items : block.text);
    }
  }
  flush();
  return chapters;
}

/**
 * A scene's paragraphs and lists as its stored body. A list is written in its stored form, with the
 * end marker when the paragraph after it (past any literal end markers) would read as its next item;
 * a paragraph that is the list marker line is escaped, so it never starts a list.
 */
export function sceneBody(paras: readonly (string | ListItems)[]): string {
  return paras
    .map((p, i) => {
      if (typeof p === 'string') return p === LIST_START ? `\\${p}` : p;
      let end = i + 1;
      while (paras[end] === LIST_END) end++;
      const next = paras.slice(i + 1, end + 1);
      return next.every((n) => typeof n === 'string') && next.length ? listMd(p, next.join('\n\n')) : listMd(p);
    })
    .join('\n\n');
}
