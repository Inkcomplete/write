/** A manuscript block; `text` is inline Markdown. */
export type Block = { kind: 'h1' | 'h2' | 'break' | 'p'; text: string };
export interface ImportedChapter {
  title: string;
  scenes: { title: string; body: string }[];
}

/**
 * Titles are plain text: drop emphasis stars and backslash escapes from the block's Markdown. A
 * backslash before any ASCII punctuation is an escape, as a Markdown reader and the editor read it
 * (the Markdown export escapes `<`, `[`, `|` and the like in titles too).
 */
export function plainTitle(text: string, fallback: string): string {
  const t = text.replace(/\\([!-/:-@[-`{-~])|\*+/g, (_m, c: string | undefined) => c ?? '').trim();
  return t || fallback;
}

/** h1 starts a chapter, h2 or a break starts a scene; paragraphs before any heading go to "Imported". */
export function splitManuscript(blocks: Block[]): ImportedChapter[] {
  const chapters: ImportedChapter[] = [];
  let chapter: ImportedChapter | null = null;
  let scene: { title: string | null; paras: string[] } | null = null;

  const flush = () => {
    // A titled scene with no text is kept as an outline placeholder.
    if (chapter && scene && (scene.title !== null || scene.paras.length)) {
      chapter.scenes.push({
        title: scene.title ?? `Scene ${chapter.scenes.length + 1}`,
        body: scene.paras.join('\n\n'),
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
      scene.paras.push(block.text);
    }
  }
  flush();
  return chapters;
}
