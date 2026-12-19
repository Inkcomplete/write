// The demo books of the screenshots (scripts/screenshots/README in shots.ts). This module runs in the
// browser, inside the app served by Vite's dev server: it is imported from the page at
// /write/scripts/screenshots/demo.ts, so it shares the app's own store (src/app/store.ts) and writes
// the books with the same calls the app's screens make. Every name, word and picture here is invented.
// Nothing here is random: the ids come from the page's seeded random numbers (shots.ts), and the
// pictures are drawn on a canvas.
import { getStore } from '../../src/app/store';
import { newId } from '../../src/project/ids';
import { writePictureLine } from '../../src/project/pictures';
import type { BibleType, SceneMeta, SceneStatus } from '../../src/project/types';
import type { CardState, CardWidth } from '../../src/world/types';
import type { NoteEvent, TextAnchor } from '../../src/notes/types';
import { deviceId } from '../../src/goals/device';

export const NOVEL = "The Lighthouse Keeper's Daughter";
export const SCRIPT = 'Harbour Lights';
export const OTHER = 'The Salt Road';

/** What the screenshots need to find again: the books' and items' ids. */
export interface Demo {
  novel: string;
  script: string;
  other: string;
  scenes: Record<string, string>;
  entries: Record<string, string>;
  /** Rule the World in the novel: board and card ids by name. */
  boards: Record<string, string>;
  cards: Record<string, string>;
}

// ---- Pictures ---------------------------------------------------------------------------------------

async function png(width: number, height: number, draw: (g: OffscreenCanvasRenderingContext2D) => void) {
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext('2d')!;
  draw(g);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return { ext: 'png' as const, bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
}

/** A fixed series of numbers for the waves and stars, so the pictures are the same every run. */
function series(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

function tower(g: OffscreenCanvasRenderingContext2D, cx: number, base: number, h: number, w: number) {
  const top = base - h;
  const bands = 7;
  for (let i = 0; i < bands; i++) {
    const y0 = top + (h * i) / bands;
    const y1 = top + (h * (i + 1)) / bands;
    const half0 = w * (0.36 + (0.14 * i) / bands);
    const half1 = w * (0.36 + (0.14 * (i + 1)) / bands);
    g.fillStyle = i % 2 ? '#a8302a' : '#efebe4';
    g.beginPath();
    g.moveTo(cx - half0, y0);
    g.lineTo(cx + half0, y0);
    g.lineTo(cx + half1, y1);
    g.lineTo(cx - half1, y1);
    g.closePath();
    g.fill();
  }
  g.fillStyle = '#3a3f47';
  g.fillRect(cx - w * 0.42, top - h * 0.13, w * 0.84, h * 0.13);
  g.beginPath();
  g.moveTo(cx - w * 0.52, top - h * 0.13);
  g.lineTo(cx, top - h * 0.22);
  g.lineTo(cx + w * 0.52, top - h * 0.13);
  g.closePath();
  g.fill();
}

const lighthouseAtDusk = () =>
  png(1200, 750, (g) => {
    const sky = g.createLinearGradient(0, 0, 0, 510);
    sky.addColorStop(0, '#a9c6d6');
    sky.addColorStop(1, '#d1b6a6');
    g.fillStyle = sky;
    g.fillRect(0, 0, 1200, 510);
    g.fillStyle = '#26475a';
    g.fillRect(0, 510, 1200, 240);
    g.fillStyle = '#3a3a3a';
    g.beginPath();
    g.moveTo(540, 515);
    g.lineTo(660, 465);
    g.lineTo(930, 470);
    g.lineTo(1060, 515);
    g.closePath();
    g.fill();
    tower(g, 790, 472, 360, 110);
    const r = series(7);
    g.strokeStyle = 'rgba(220,230,235,0.35)';
    g.lineWidth = 2;
    for (let i = 0; i < 90; i++) {
      const x = r() * 1180;
      const y = 525 + r() * 215;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + 10 + r() * 18, y);
      g.stroke();
    }
  });

const lighthouseAtNight = (title: string | null) =>
  png(800, 1200, (g) => {
    g.fillStyle = '#1d2a48';
    g.fillRect(0, 0, 800, 1200);
    const r = series(11);
    g.fillStyle = 'rgba(255,255,255,0.7)';
    for (let i = 0; i < 70; i++) g.fillRect(r() * 800, r() * 700, 2, 2);
    g.fillStyle = 'rgba(230,230,190,0.45)';
    g.beginPath();
    g.moveTo(0, 210);
    g.lineTo(520, 300);
    g.lineTo(520, 330);
    g.lineTo(0, 420);
    g.closePath();
    g.fill();
    g.fillStyle = '#16233a';
    g.fillRect(0, 760, 800, 440);
    g.fillStyle = '#2d2d30';
    g.beginPath();
    g.moveTo(330, 770);
    g.lineTo(420, 730);
    g.lineTo(630, 735);
    g.lineTo(700, 770);
    g.closePath();
    g.fill();
    tower(g, 530, 735, 420, 90);
    g.fillStyle = '#f3dc7a';
    g.fillRect(512, 300, 36, 30);
    if (title) {
      g.fillStyle = '#f1ede4';
      g.textAlign = 'center';
      g.font = 'bold 64px Georgia, serif';
      const lines = ['The Lighthouse', "Keeper's", 'Daughter'];
      lines.forEach((line, i) => g.fillText(line, 400, 880 + i * 76));
    }
  });

const harbourMap = () =>
  png(1200, 850, (g) => {
    g.fillStyle = '#e4d7b8';
    g.fillRect(0, 0, 1200, 850);
    g.fillStyle = '#c2ac7c';
    g.strokeStyle = '#8a7650';
    g.lineWidth = 3;
    g.beginPath();
    [
      [180, 260],
      [340, 140],
      [620, 180],
      [900, 300],
      [840, 640],
      [520, 720],
      [150, 620],
    ].forEach(([x, y], i) => (i ? g.lineTo(x!, y!) : g.moveTo(x!, y!)));
    g.closePath();
    g.fill();
    g.stroke();
    g.strokeStyle = '#8b3b28';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(260, 590);
    g.lineTo(430, 520);
    g.lineTo(600, 550);
    g.lineTo(820, 450);
    g.lineTo(1030, 380);
    g.stroke();
    g.fillStyle = '#2d2a26';
    g.font = '28px Georgia, serif';
    for (const [x, y, name] of [
      [260, 590, 'Harrowby'],
      [600, 550, 'The ferry'],
      [1030, 380, 'Skerry Light'],
    ] as const) {
      g.beginPath();
      g.arc(x, y, 9, 0, Math.PI * 2);
      g.fill();
      g.fillText(name, x - 40, y - 22);
    }
  });

// ---- Text ---------------------------------------------------------------------------------------------

const LAMP_ROOM_1 =
  'By the third week of December the lamp had become the only clock Marit trusted. Her father wound its clockwork every four hours, *without fail*, and she had learned to wake a few minutes before the weights touched bottom.';
const LAMP_ROOM_2 = 'Tonight the glass was frozen on the seaward side, furred with salt and ice, and the beam came out of it blunted and strange.';
const LAMP_ROOM_3 = 'She took the scraper from its hook and climbed the last nine steps with the cold coming through her boots.';

export const SUPPLIES = [
  'The boat from Harrowby was two days late. When it came, the ferryman threw the sacks onto the rock without tying up, as if the lighthouse might keep him.',
  "Marit counted the sacks twice. Flour, lamp oil, a crate of tinned milk, and one letter with her father's name on it in a hand she did not know. She put the letter inside her coat and said nothing.",
  'By the time she had carried the oil up to the store room, the boat was only a smudge on the way back to Harrowby.',
];

const SCENES: Array<{
  chapter: number;
  title: string;
  status: SceneStatus;
  synopsis: string;
  pov?: string;
  place?: string;
  labels?: string[];
  done?: boolean;
  body: string;
}> = [
  {
    chapter: 0,
    title: 'The Lamp Room',
    status: 'revised',
    synopsis: 'Midwinter. Marit and her father keep the lamp lit through an ice storm.',
    pov: 'Marit',
    place: 'Skerry Light',
    done: true,
    body: '',
  },
  {
    chapter: 0,
    title: 'Supplies by Boat',
    status: 'first-draft',
    synopsis: 'The Harrowby boat comes two days late.',
    pov: 'Marit',
    place: 'Skerry Light',
    done: true,
    body: SUPPLIES.join('\n\n'),
  },
  {
    chapter: 0,
    title: 'A Light Gone Dark',
    status: 'first-draft',
    synopsis: 'The beam stops turning at four in the morning.',
    pov: 'Marit',
    labels: ['needs-review'],
    body: 'At four in the morning the beam stopped turning. Marit heard the silence of the clockwork before she saw the dark.',
  },
  {
    chapter: 1,
    title: 'Wreckage',
    status: 'outline',
    synopsis: 'Green planks wash up on the shingle.',
    pov: 'Marit',
    body: [
      "Green planks washed up on the shingle, still bright with paint, and a ship's name nobody on the island could read. Marit turned one over with her boot. The paint was the green of the Harrowby boats, but no boat from Harrowby was missing.",
      'Nobody on the island wanted to say the word wreck out loud. So they called it the green wood.',
    ].join('\n\n'),
  },
  {
    chapter: 1,
    title: 'The Stranger',
    status: 'outline',
    synopsis: 'The ledger lists a ship that never came home.',
    pov: 'Anders Voll',
    body: 'The man on the shingle asked what year it was, and then he asked again, as if the first answer had been a joke he did not understand.',
  },
  {
    chapter: 2,
    title: 'Forty Years',
    status: 'to-write',
    synopsis: "Marit reads her grandfather's ledger.",
    pov: 'Marit',
    body: "Forty years of weather were written in her grandfather's tight hand, and not one night without the lamp.",
  },
];

const ENTRIES: Array<{ type: BibleType; title: string; aliases: string[]; body: string }> = [
  {
    type: 'character',
    title: 'Marit',
    aliases: ['Mar', 'The keeper’s girl'],
    body: 'Seventeen. Born on the rock and has never spent a night off it.\n\nKeeps the lamp when her father’s hands are too cold. Counts everything twice: sacks, steps, days until the boat.',
  },
  {
    type: 'character',
    title: 'Anders Voll',
    aliases: ['The stranger'],
    body: 'Washed up after the storm with planks from a ship nobody can name.\n\nPolite, careful, and always **one year behind**. Asks the year twice.',
  },
  {
    type: 'place',
    title: 'Skerry Light',
    aliases: ['The rock', 'The light'],
    body: 'A red and white tower on a bare rock, two hours from Harrowby by boat. Ninety-one steps to the lamp room.\n\nThe lamp turns on clockwork that has to be wound every four hours.',
  },
  {
    type: 'place',
    title: 'Harrowby',
    aliases: [],
    body: 'The harbour town on the mainland. Green boats, one ferry, a post office that keeps letters for the light until the boat goes out.',
  },
  {
    type: 'note',
    title: 'Timeline',
    aliases: [],
    body: 'Winter 1953. The storm in chapter 1 is the same one Anders says he sailed into in 1952.',
  },
  {
    type: 'research',
    title: 'Lighthouse clockwork',
    aliases: [],
    body: 'A falling weight turns the lens. The keeper winds it back up by hand; a full wind lasts about four hours.',
  },
];

const anchor = (text: string, quote: string): TextAnchor => {
  const start = text.indexOf(quote);
  return { quote, prefix: text.slice(Math.max(0, start - 32), start), suffix: text.slice(start + quote.length, start + quote.length + 32), start };
};

// ---- Rule the World ----------------------------------------------------------------------------------

/** The novel's world: boards with their areas and cards (place, width, state, text), then the lines between cards. */
const WORLD: {
  name: string;
  areas: { name: string; rect: { x: number; y: number; w: number; h: number } }[];
  cards: { title: string; x: number; y: number; width?: CardWidth; state?: CardState; body: string }[];
}[] = [
  {
    name: 'Skerry Light',
    areas: [
      { name: 'The tower', rect: { x: 40, y: 40, w: 760, h: 600 } },
      { name: 'The keeper’s rules', rect: { x: 840, y: 40, w: 340, h: 600 } },
    ],
    cards: [
      { title: 'The lens', x: 80, y: 100, state: 'settled', body: 'Eight panels of glass, ground in Birmingham in 1871. It turns once every thirty seconds.' },
      { title: 'The clockwork', x: 460, y: 100, state: 'settled', body: 'A falling weight turns the lens. A full wind lasts about four hours.' },
      { title: 'The lamp oil', x: 80, y: 420, body: 'Paraffin, forty gallons a month. What happens when the boat is late?' },
      { title: 'Why four hours?', x: 460, y: 420, state: 'question', body: 'Is that long enough for the storm night, or does she have to stay awake?' },
      { title: 'Rule 1: The light is never out', x: 880, y: 100, state: 'settled', body: 'From sunset to sunrise, every night, whatever happens in the tower.' },
      { title: 'Rule 2: Nobody lands after dark', x: 880, y: 420, state: 'settled', body: 'The landing is under water at high tide; at night it cannot be seen.' },
    ],
  },
  {
    name: 'Harrowby',
    areas: [{ name: 'The harbour', rect: { x: 40, y: 40, w: 620, h: 300 } }],
    cards: [
      { title: 'The ferry', x: 80, y: 100, state: 'settled', body: 'Twice a week in summer, once a week in winter, never on a Sunday.' },
      { title: 'The ferryman', x: 380, y: 100, state: 'question', body: 'Why will he not tie up at the rock?' },
      { title: 'The harbour office', x: 80, y: 420, body: 'Keeps the tide tables and the post for the light.' },
    ],
  },
  {
    name: 'The Ledger',
    areas: [],
    cards: [
      { title: 'The torn page', x: 80, y: 80, state: 'question', body: 'Who tore out the night of the storm, and when?' },
      { title: 'Anders', x: 380, y: 80, body: 'The assistant keeper in 1984. Left the light the week after the storm.' },
    ],
  },
];

const WORLD_LINES: { from: string; to: string; label: string }[] = [
  { from: 'The clockwork', to: 'The lens', label: 'turns' },
  { from: 'The lamp oil', to: 'The lens', label: 'feeds' },
  { from: 'Why four hours?', to: 'The clockwork', label: 'asks about' },
  { from: 'Rule 1: The light is never out', to: 'The clockwork', label: 'needs' },
  { from: 'The ferry', to: 'The lamp oil', label: 'brings' },
  { from: 'The ferryman', to: 'The ferry', label: 'runs' },
  { from: 'The torn page', to: 'Anders', label: 'hides' },
];

/** Writes the world into a book; resolves the ids of its boards and cards by name. */
async function seedWorld(store: ReturnType<typeof getStore>, projectId: string) {
  const boards: Record<string, string> = {};
  const cards: Record<string, string> = {};
  for (const b of WORLD) {
    const boardId = await store.createBoard(projectId, b.name);
    boards[b.name] = boardId;
    for (const a of b.areas) await store.setArea(projectId, boardId, newId(), { name: a.name, rect: a.rect });
    for (const c of b.cards) cards[c.title] = await store.createCard(projectId, { boardId, ...c });
  }
  for (const l of WORLD_LINES) await store.setLine(projectId, cards[l.from]!, cards[l.to]!, { label: l.label });
  return { boards, cards };
}

// ---- The books --------------------------------------------------------------------------------------

/** Writes the three demo books into this browser's store and returns their ids. Call once, in a fresh browser. */
export async function seed(): Promise<Demo> {
  const store = getStore();
  await store.open();
  const scenes: Record<string, string> = {};
  const entries: Record<string, string> = {};

  // A short novel nobody has started, so the home screen holds more than one book.
  const other = (await store.createProject(OTHER, 'novel')).id;

  // ---- The novel
  const novel = (await store.createProject(NOVEL, 'novel')).id;
  const chapters = [
    await store.createFolder(novel, null, 'The Longest Winter', 'chapter'),
    await store.createFolder(novel, null, 'Salvage', 'chapter'),
    await store.createFolder(novel, null, 'The Ledger', 'chapter'),
  ];
  await store.setLabel(novel, chapters[1]!, 'rework', true);

  const dusk = await store.addPicture(novel, await lighthouseAtDusk(), 'A red and white lighthouse on a bare rock at dusk, the sea in front of it');
  const cover = await store.addPicture(novel, await lighthouseAtNight('title'), "Cover of The Lighthouse Keeper's Daughter: a lighthouse at night, its beam over the sea");
  await store.addPicture(novel, await harbourMap(), 'Map of Harrowby, the ferry and Skerry Light');
  await store.setCover(novel, cover.id);
  const pictureLine = writePictureLine({ id: dusk.id, ext: dusk.ext, description: dusk.description, caption: 'Skerry Light, from the Harrowby boat' });

  for (const s of SCENES) {
    const body = s.title === 'The Lamp Room' ? [LAMP_ROOM_1, pictureLine, LAMP_ROOM_2, LAMP_ROOM_3].join('\n\n') : s.body;
    const meta = await store.createScene(novel, chapters[s.chapter]!, s.title, 'text', body);
    const full: SceneMeta = {
      ...meta,
      status: s.status,
      synopsis: s.synopsis,
      pov: s.pov ?? '',
      place: s.place ?? '',
      ...(s.labels ? { labels: s.labels } : {}),
      ...(s.done ? { done: true } : {}),
    };
    await store.writeScene(novel, full, body);
    scenes[s.title] = meta.id;
  }

  // A sketchpad in the last chapter: in the binder, not in the book.
  const pad = await store.createScene(
    novel,
    chapters[2]!,
    'Ending ideas',
    'note',
    'What if the letter is from Anders, written forty years ago?\n\nOr the ledger has a page torn out for the night of the storm.',
  );
  scenes['Ending ideas'] = pad.id;

  for (const e of ENTRIES) {
    const meta = await store.createBibleEntry(novel, e.type, e.title);
    await store.writeBibleEntry(novel, { ...meta, aliases: e.aliases }, e.body);
    entries[e.title] = meta.id;
  }

  // Plotris · storylines: four columns, Marit and the stranger meeting at the wreck and parting
  // again, and the letter on a storyline of its own.
  const col: Record<string, string> = {};
  for (const name of ['The storm', 'The wreck', 'Forty years on', 'Morning']) col[name] = await store.addPlotColumn(novel, { name });
  const marit = await store.addStoryline(novel, { name: 'Marit', colour: 'teal' });
  const stranger = await store.addStoryline(novel, { name: 'The stranger', colour: 'amber' });
  const letter = await store.addStoryline(novel, { name: 'The letter', colour: 'violet' });
  const happen = (column: string, storylineId: string, title: string, text: string, scene?: string) =>
    store.addHappening(novel, { columnId: col[column]!, storylineId, title, text, ...(scene ? { sceneId: scenes[scene]! } : {}) });
  await happen('The storm', marit, 'Keeps the lamp lit by hand', 'The clockwork freezes; she winds it every hour.', 'The Lamp Room');
  await happen('The storm', marit, 'The light fails at four', 'Dark for eleven minutes.', 'A Light Gone Dark');
  await happen('The storm', stranger, 'A ship off the point', 'No lights, no flag.');
  const met = await happen('The wreck', marit, 'Pulls him from the water', 'He will not say his name.', 'Wreckage');
  await store.setHappeningStorylines(novel, met, [marit, stranger]);
  await happen('Forty years on', marit, 'Reads the ledger', 'One page is torn out.', 'Forty Years');
  await happen('Forty years on', stranger, 'Asks the year', 'And does not believe her.', 'The Stranger');
  await happen('Morning', marit, 'Rows to Harrowby', 'Alone, for the first time.');
  await happen('Morning', stranger, 'Gone from the rock', 'Only wet footprints on the stairs.');
  await happen('The wreck', letter, 'Arrives unopened', 'Her father’s name, in a hand she does not know.', 'Supplies by Boat');
  await happen('Forty years on', letter, 'Opened at last', 'Signed by Anders.');

  // Rule the World.
  const { boards, cards } = await seedWorld(store, novel);

  // Book details and goals.
  await store.setDetail(novel, 'subtitle', 'A novel');
  await store.setDetail(novel, 'author', 'Ada Penhallow');
  await store.setDetail(novel, 'language', 'en-GB');
  await store.setDetail(novel, 'copyright', 'Copyright © 2026 Ada Penhallow. All rights reserved.');
  await store.setDetail(novel, 'dedication', 'For everyone who kept a light on.');
  await store.setGoals(novel, { target: 80000, deadline: '2027-04-01', daily: 500, dailySince: '2026-11-01' });

  // Notes: two on words in Supplies by Boat, one on Marit, and a loose one.
  const at = new Date().toISOString();
  const text = SUPPLIES.join('\n\n');
  const notes: Array<Omit<NoteEvent, 'id' | 'note' | 'kind' | 'source' | 'at'>> = [
    { target: { kind: 'scene', id: scenes['Supplies by Boat']!, anchor: anchor(text, 'two days late') }, on: 'Supplies by Boat', text: 'Was the storm already up? Check the dates against the ledger.' },
    {
      target: { kind: 'scene', id: scenes['Supplies by Boat']!, anchor: anchor(text, 'as if the lighthouse might keep him') },
      on: 'Supplies by Boat',
      text: 'Say why he is afraid of the rock. Or save it for chapter 3?',
    },
    { target: { kind: 'entry', id: entries['Marit']! }, on: 'Marit', text: 'Is she seventeen or eighteen in the last chapter? Check against the Timeline.' },
    { target: null, on: '', text: 'Maybe the ferryman knew her grandfather.' },
  ];
  for (const n of notes) {
    const id = newId();
    await store.addNoteEvent(novel, { id, note: id, kind: 'note', source: 'writer', at, ...n });
  }
  // A loose note in the notes' own trash.
  const binned = newId();
  await store.addNoteEvent(novel, { id: binned, note: binned, kind: 'note', source: 'writer', at, target: null, on: '', text: 'Cut the dream in chapter 2? Nobody dreams on a rock.' });
  const trashed = newId();
  await store.addNoteEvent(novel, { id: trashed, note: binned, kind: 'trash', source: 'writer', at, text: '' });

  // Words written each day, on this device: 14 days before today, and today.
  const device = await deviceId(store);
  const day = (offset: number) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const words = [0, 310, 880, 510, 640, 0, 540, 720, 380, 0, 690, 420, 0, 260];
  await store.addCounted(
    novel,
    device,
    words.map((added, i) => ({ day: day(i - words.length), added, removed: Math.round(added * 0.3) })).concat([{ day: day(0), added: 42, removed: 5 }]),
  );

  // Today's promise: 45 minutes and 300 words, 10 seconds and 10 words of it done.
  const today = day(0);
  await store.wordict.promises.put({
    id: newId(),
    projectId: novel,
    day: today,
    madeAt: at,
    minutes: 45,
    words: 300,
    typedMs: 10_000,
    wordsDone: 10,
    owedMs: 0,
    overtimeMs: 0,
    state: 'open',
    endedAt: null,
    excuse: null,
    standing: false,
  });

  // The trash: a scene, a story bible entry and a picture.
  const burnt = await store.createScene(novel, chapters[2]!, 'Burning the Pages', 'text', 'She fed the ledger to the stove one page at a time, and kept the last one.');
  await store.trash(novel, burnt.id);
  const ferryman = await store.createBibleEntry(novel, 'character', 'The ferryman');
  await store.writeBibleEntry(novel, ferryman, 'Never ties up at the rock. Nobody knows why.');
  await store.trashBibleEntry(novel, ferryman.id);
  const night = await store.addPicture(novel, await lighthouseAtNight(null), 'The lighthouse at night, its beam sweeping out to sea');
  await store.trashPicture(novel, night.id);

  // ---- The screenplay
  const script = (await store.createProject(SCRIPT, 'screenplay')).id;
  const act = await store.createFolder(script, null, 'The Terminal', 'chapter');
  const terminal = await store.createScene(
    script,
    act,
    'INT. FERRY TERMINAL - NIGHT',
    'text',
    [
      'INT. FERRY TERMINAL - NIGHT',
      'Rain on the glass. One lamp burns over an empty ticket window. MARA, thirty, a coat too thin for the weather, studies the timetable.',
      'MARA\n(not looking up)\nThe last ferry left an hour ago.',
      'TOM\nThen why are you still here?',
      'She folds the timetable into her pocket and sits down to wait.',
    ].join('\n\n'),
  );
  scenes['INT. FERRY TERMINAL - NIGHT'] = terminal.id;
  await store.createScene(
    script,
    act,
    'EXT. FERRY SLIP - LATER',
    'text',
    ['EXT. FERRY SLIP - LATER', 'The rain has stopped. A single light moves on the water, too small for a ferry.', 'MARA\nThat is not the ferry.'].join('\n\n'),
  );
  const mara = await store.createBibleEntry(script, 'character', 'Mara');
  await store.writeBibleEntry(script, { ...mara, aliases: ['Mar', 'The ferrywoman'] }, 'Thirty. Missed the last ferry on purpose.');

  return { novel, script, other, scenes, entries, boards, cards };
}
