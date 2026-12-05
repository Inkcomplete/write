import type { ProjectStore } from '../store/projectStore';
import { countWords } from '../project/wordCount';
import type { ImportedChapter } from './splitManuscript';

/**
 * Appends the chapters to the end of the binder. All-or-nothing from the writer's view:
 * if any write fails, everything this call created is moved to the trash before rethrowing.
 */
export async function importChapters(
  store: ProjectStore,
  projectId: string,
  chapters: ImportedChapter[],
): Promise<{ chapters: number; scenes: number; words: number }> {
  const created: string[] = [];
  let scenes = 0;
  let words = 0;
  try {
    for (const chapter of chapters) {
      const folderId = await store.createFolder(projectId, null, chapter.title, 'chapter');
      created.push(folderId);
      for (const s of chapter.scenes) {
        const meta = await store.createScene(projectId, folderId, s.title);
        await store.writeScene(projectId, meta, s.body);
        scenes++;
        words += countWords(s.body);
      }
    }
  } catch (err) {
    for (const id of created) {
      try {
        await store.trash(projectId, id);
      } catch {
        // Best effort: keep the original error.
      }
    }
    throw err;
  }
  return { chapters: chapters.length, scenes, words };
}
