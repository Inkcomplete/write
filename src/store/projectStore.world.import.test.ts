// Rule the World, Task 8: importWorld adds boards and cards from a document and changes nothing
// that was there.
import { describe, expect, it } from 'vitest';
import { ProjectStore } from './projectStore';
import { buildWorld, cardsOn } from '../world/model';

let n = 0;
async function fresh() {
  const store = new ProjectStore(`world-import-${Date.now()}-${n++}`);
  await store.open();
  const id = (await store.createProject('The Salt Road', 'novel')).id;
  return { store, id };
}

const cards = (titles: string[]) => titles.map((title) => ({ title, body: `${title} text.` }));

describe('importWorld', () => {
  it('importing adds boards and changes no existing file', async () => {
    const { store, id } = await fresh();
    const old = await store.createBoard(id, 'Magic');
    await store.createCard(id, { boardId: old, title: 'Devourers', body: 'Hungry.', x: 80, y: 80 });
    const before = await store.db.files.where('projectId').equals(id).toArray();
    const ids = await store.importWorld(id, [
      { name: 'Places', state: 'idea', cards: cards(['Harbour']) },
      { name: 'People', state: 'idea', cards: cards(['Mara', 'Oren']) },
    ]);
    expect(ids).toHaveLength(2);
    const after = await store.db.files.where('projectId').equals(id).toArray();
    for (const row of before) expect(after.find((r) => r.path === row.path)).toEqual(row);
    const world = buildWorld(await store.worldFiles(id));
    expect(world.boards.map((b) => b.name)).toEqual(['Magic', 'Places', 'People']);
    expect(world.boards.map((b) => b.id).slice(1)).toEqual(ids);
    expect(cardsOn(world, ids[1]!).map((c) => [c.title, c.body])).toEqual([
      ['Mara', 'Mara text.'],
      ['Oren', 'Oren text.'],
    ]);
  });

  it('cards are laid out in a grid in document order', async () => {
    const { store, id } = await fresh();
    const [board] = await store.importWorld(id, [{ name: 'Magic', state: 'idea', cards: cards(['a', 'b', 'c', 'd', 'e']) }]);
    const world = buildWorld(await store.worldFiles(id));
    const placed = [...world.cards.values()].filter((c) => c.boardId === board).map((c) => [c.title, c.x, c.y, c.width]);
    expect(placed.sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([
      ['a', 80, 80, 'm'],
      ['b', 380, 80, 'm'],
      ['c', 680, 80, 'm'],
      ['d', 980, 80, 'm'],
      ['e', 80, 360, 'm'],
    ]);
  });

  it('each board’s cards get the chosen state', async () => {
    const { store, id } = await fresh();
    const [a, b] = await store.importWorld(id, [
      { name: 'Magic', state: 'settled', cards: cards(['Salt', 'Song']) },
      { name: 'Places', state: 'question', cards: cards(['Harbour']) },
    ]);
    const world = buildWorld(await store.worldFiles(id));
    expect(cardsOn(world, a!).map((c) => c.state)).toEqual(['settled', 'settled']);
    expect(cardsOn(world, b!).map((c) => c.state)).toEqual(['question']);
  });

  it('nothing is linked', async () => {
    const { store, id } = await fresh();
    await store.importWorld(id, [{ name: 'Magic', state: 'idea', cards: cards(['Salt', 'Song', 'Sea']) }]);
    expect(buildWorld(await store.worldFiles(id)).lines).toEqual([]);
  });
});
