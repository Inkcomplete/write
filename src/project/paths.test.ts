import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BOOK_FOLDERS,
  NOTE_FOLDER,
  PICTURE_FOLDER,
  SYNCED_FOLDERS,
  TRASH_FOLDER,
  biblePath,
  manuscriptPath,
  hasBookExtension,
  isBiblePath,
  isBookFileName,
  isManuscriptPath,
  isNotePath,
  isTrashPath,
  noteIdOf,
  notePath,
  parsePath,
  pathWithId,
  pictureExtOf,
  picturePath,
  pictureTrashPath,
  isPicturePath,
  sceneExt,
  syncedFileKind,
  isStatsPath,
  STATS_FOLDER,
  SHARE_FOLDER,
  sharePath,
  shareIdOf,
  isSharePath,
  scenePath,
  scenePaths,
  splitBookPath,
  trashPathFor,
  trashPaths,
  WORLD_FOLDER,
  cardTextPath,
  cardPlacingPath,
  boardFilePath,
  cardIdOf,
  placingIdOf,
  boardIdOf,
  isCardTextPath,
  isWorldRecordPath,
  inWorldFolder,
  PLOT_FOLDER,
  columnPath,
  storylinePath,
  happeningPath,
  plotRecordOf,
  isPlotRecordPath,
  inPlotFolder,
} from './paths';

describe('paths', () => {
  it('scenePath: a novel scene is Markdown, a screenplay scene is Fountain', () => {
    expect(scenePath('novel', 'abc')).toBe('manuscript/abc.md');
    expect(scenePath('screenplay', 'abc')).toBe('manuscript/abc.fountain');
    expect(sceneExt('novel')).toBe('md');
    expect(sceneExt('screenplay')).toBe('fountain');
  });

  it('trashPathFor keeps the extension', () => {
    expect(trashPathFor('manuscript/x.fountain')).toBe('trash/x.fountain');
    expect(trashPathFor('manuscript/x.md')).toBe('trash/x.md');
    expect(trashPathFor('bible/x.md')).toBe('trash/x.md');
    expect(trashPathFor('trash/x.fountain')).toBe('trash/x.fountain');
    expect(() => trashPathFor('project.json')).toThrow();
  });

  it('biblePath', () => expect(biblePath('e1')).toBe('bible/e1.md'));

  it('manuscriptPath keeps the extension it is given; TRASH_FOLDER is the trash folder', () => {
    expect(manuscriptPath('abc', 'md')).toBe('manuscript/abc.md');
    expect(manuscriptPath('abc', 'fountain')).toBe('manuscript/abc.fountain');
    expect(TRASH_FOLDER).toBe('trash');
  });

  it('parsePath reads the three folders and both extensions', () => {
    expect(parsePath('manuscript/abc.md')).toEqual({ area: 'manuscript', id: 'abc', ext: 'md' });
    expect(parsePath('manuscript/abc.fountain')).toEqual({ area: 'manuscript', id: 'abc', ext: 'fountain' });
    expect(parsePath('trash/abc.fountain')).toEqual({ area: 'trash', id: 'abc', ext: 'fountain' });
    expect(parsePath('bible/abc.md')).toEqual({ area: 'bible', id: 'abc', ext: 'md' });
    expect(parsePath('manuscript/a.b.md')).toEqual({ area: 'manuscript', id: 'a.b', ext: 'md' });
  });

  it('parsePath: junk paths are null', () => {
    for (const junk of [
      '',
      'project.json',
      'settings.json',
      'manuscript/',
      'manuscript/.md',
      'manuscript/abc.txt',
      'manuscript/abc.md.bak',
      'manuscript/abc.MD',
      'manuscript/sub/abc.md',
      '/manuscript/abc.md',
      'notes/abc.md',
      'trash/abc',
      'bible/abc.fountain', // story bible entries are always Markdown
      'manuscriptx/abc.md',
    ]) {
      expect(parsePath(junk), junk).toBeNull();
    }
  });

  it('splitBookPath also takes a Fountain file in bible/ (kept as it is by a zip import)', () => {
    expect(splitBookPath('bible/abc.fountain')).toEqual({ area: 'bible', id: 'abc', ext: 'fountain' });
    expect(splitBookPath('notes/abc.md')).toBeNull();
  });

  it('scenePaths and trashPaths list both extensions, Markdown first', () => {
    expect(scenePaths('x')).toEqual(['manuscript/x.md', 'manuscript/x.fountain']);
    expect(trashPaths('x')).toEqual(['trash/x.md', 'trash/x.fountain']);
  });

  it('pathWithId keeps the folder and the extension', () => {
    expect(pathWithId('manuscript/x.fountain', 'y')).toBe('manuscript/y.fountain');
    expect(pathWithId('trash/x.md', 'y')).toBe('trash/y.md');
  });

  it('isBookFileName: .md or .fountain, not a hidden, backup or lock file', () => {
    expect(isBookFileName('abc.md')).toBe(true);
    expect(isBookFileName('abc.fountain')).toBe(true);
    for (const name of ['.abc.md', '~abc.md', '#abc.fountain#', '#abc.fountain', 'abc.txt', 'abc.md~', 'project.json', 'abc.fountain.swp'])
      expect(isBookFileName(name), name).toBe(false);
  });

  it('notePath, isNotePath and noteIdOf', () => {
    expect(NOTE_FOLDER).toBe('notes');
    expect(notePath('abc')).toBe('notes/abc.md');
    expect(isNotePath('notes/abc.md')).toBe(true);
    expect(noteIdOf('notes/abc.md')).toBe('abc');
    expect(noteIdOf(notePath('k3v9q2m8x1ab'))).toBe('k3v9q2m8x1ab');
    for (const junk of [
      '',
      'notes/',
      'notes/.md',
      'notes/x.txt',
      'notes/x.fountain',
      'notes/x.MD',
      'notes/x.md~',
      'notes/a/b.md',
      'notes/.~x.md',
      'notes/.x.md',
      'notes/~x.md',
      'notes/#x.md',
      '/notes/x.md',
      'notesx/x.md',
      'manuscript/x.md',
      'trash/x.md',
      'x.md',
      'project.json',
    ]) {
      expect(isNotePath(junk), junk).toBe(false);
      expect(noteIdOf(junk), junk).toBeNull();
    }
  });

  it('constraint 4: no notes/ path is a scene, entry or trash file', () => {
    for (const path of ['notes/x.md', notePath('k3v9q2m8x1ab'), 'notes/x.fountain', 'notes/a/b.md']) {
      expect(parsePath(path), path).toBeNull();
      expect(splitBookPath(path), path).toBeNull();
      expect(() => trashPathFor(path), path).toThrow();
      expect(() => pathWithId(path, 'y'), path).toThrow();
    }
  });

  it('SYNCED_FOLDERS is the book folders, notes, images, stats, shares, world and plot; BOOK_FOLDERS is unchanged', () => {
    expect(SYNCED_FOLDERS).toEqual(['manuscript', 'bible', 'trash', 'notes', 'images', 'stats', 'shares', 'world', 'plot']);
    expect(SYNCED_FOLDERS.at(-1)).toBe('plot');
    expect(BOOK_FOLDERS).toEqual(['manuscript', 'bible', 'trash']);
  });

  it('F7: picturePath, pictureTrashPath, isPicturePath and pictureExtOf', () => {
    expect(PICTURE_FOLDER).toBe('images');
    expect(picturePath('k3v9q2m8x1ab', 'jpg')).toBe('images/k3v9q2m8x1ab.jpg');
    expect(picturePath('k3v9q2m8x1ab', 'png')).toBe('images/k3v9q2m8x1ab.png');
    expect(pictureTrashPath('k3v9q2m8x1ab', 'jpg')).toBe('trash/k3v9q2m8x1ab.jpg');
    // The binding grammar (constraints.md, F7): an id of exactly 12 characters a-z or 0-9, then .jpg or .png.
    for (const path of ['images/k3v9q2m8x1ab.jpg', 'images/000000000000.png', 'trash/k3v9q2m8x1ab.png', 'trash/zzzzzzzzzzzz.jpg']) {
      expect(isPicturePath(path), path).toBe(true);
    }
    expect(pictureExtOf('images/k3v9q2m8x1ab.jpg')).toBe('jpg');
    expect(pictureExtOf('trash/k3v9q2m8x1ab.png')).toBe('png');
    for (const junk of [
      '',
      'images/a.png',
      'trash/a.b.jpg',
      'images/IMG_2041.jpg',
      'images/Cover.jpg',
      'images/a b.jpg',
      'trash/holiday.png',
      'images/ABCDEFGHIJKL.jpg',
      'images/k3v9q2m8x1aB.jpg',
      'images/abcdefghijk.jpg',
      'images/abcdefghijklm.jpg',
      'images/k3v9q2m8x1é.jpg',
      'images/k3v9q2m8x1a-.png',
      'images/k3v9q2m8x1ab.JPG',
      'images/k3v9q2m8x1ab.jpg.jpg',
      'images/',
      'images/.jpg',
      'images/.a.jpg',
      'images/~a.jpg',
      'images/#a.png',
      'images/a.jpeg',
      'images/a.JPG',
      'images/a.webp',
      'images/a.svg',
      'images/a.gif',
      'images/a.jpg~',
      'images/a/b.jpg',
      'images/a.md',
      '/images/a.jpg',
      'imagesx/a.jpg',
      'manuscript/a.jpg',
      'bible/a.png',
      'notes/a.jpg',
      'a.jpg',
      'project.json',
    ]) {
      expect(isPicturePath(junk), junk).toBe(false);
      expect(pictureExtOf(junk), junk).toBeNull();
    }
  });

  it('F7: no picture path is a scene, entry, note or trash text file', () => {
    for (const path of ['images/k3v9q2m8x1ab.jpg', 'trash/k3v9q2m8x1ab.png']) {
      expect(parsePath(path), path).toBeNull();
      expect(splitBookPath(path), path).toBeNull();
      expect(isNotePath(path), path).toBe(false);
      expect(hasBookExtension(path), path).toBe(false);
      expect(() => trashPathFor(path), path).toThrow();
    }
  });

  it('F7: syncedFileKind tells a provider what a path is, for a given folder list', () => {
    const text = ['project.json', 'manuscript/a.md', 'manuscript/a.fountain', 'bible/a.md', 'trash/a.md', 'trash/a.fountain', 'notes/a.md'];
    for (const path of text) expect(syncedFileKind(path), path).toBe('text');
    for (const path of ['images/k3v9q2m8x1ab.jpg', 'images/k3v9q2m8x1ab.png', 'trash/k3v9q2m8x1ab.jpg', 'trash/k3v9q2m8x1ab.png']) expect(syncedFileKind(path), path).toBe('picture');
    // Nothing else: text in images/, pictures elsewhere, names off the id grammar, unknown folders and names, deeper paths.
    for (const path of ['images/a.jpg', 'images/IMG_2041.jpg', 'trash/a.png', 'images/a.md', 'images/a.fountain', 'manuscript/a.jpg', 'notes/a.png', 'bible/a.jpg', 'images/a.webp', 'images/.DS_Store', 'images/a/b.jpg', 'drafts/a.md', 'a.md', 'a.jpg', '']) {
      expect(syncedFileKind(path), path).toBeNull();
    }
    // An older build's folder list (no images/): no picture anywhere, not even in trash/.
    const old = ['manuscript', 'bible', 'trash', 'notes'];
    for (const path of ['images/k3v9q2m8x1ab.jpg', 'trash/k3v9q2m8x1ab.jpg', 'trash/k3v9q2m8x1ab.png']) expect(syncedFileKind(path, old), path).toBeNull();
    for (const path of text) expect(syncedFileKind(path, old), path).toBe('text');
    expect(syncedFileKind('notes/a.md', ['manuscript', 'bible', 'trash'])).toBeNull();
  });

  it('F10: a word record is stats/<12 a-z0-9>.json and nothing else under stats/; it is text to a provider that lists stats/', () => {
    const record = 'stats/k3j4h5g6f7d8.json';
    expect(STATS_FOLDER).toBe('stats');
    expect(isStatsPath(record)).toBe(true);
    expect(syncedFileKind(record)).toBe('text');
    const strays = [
      'stats/notes.txt', 'stats/.DS_Store', 'stats/k3j4h5g6f7d8.json~', 'stats/a/b.json', 'stats/k3j4h5g6f7d8/x.json', 'stats/K3J4H5G6F7D8.json',
      'stats/k3j4h5g6f7d.json', 'stats/k3j4h5g6f7d8x.json', 'stats/k3j4h5g6f7d8.md', 'stats/k3j4h5g6f7d8.fountain', 'stats/a.md', 'stats/.json',
      'manuscript/k3j4h5g6f7d8.json', 'trash/k3j4h5g6f7d8.json', 'k3j4h5g6f7d8.json', 'stats', 'stats/',
    ];
    for (const path of strays) {
      expect(isStatsPath(path), path).toBe(false);
      expect(syncedFileKind(path), path).toBeNull();
    }
    // Never a scene, an entry, a trash file, a note or a picture.
    expect(parsePath(record)).toBeNull();
    expect(splitBookPath(record)).toBeNull();
    expect(isNotePath(record)).toBe(false);
    expect(isPicturePath(record)).toBe(false);
    expect(hasBookExtension(record)).toBe(false);
    expect(isManuscriptPath(record) || isBiblePath(record) || isTrashPath(record)).toBe(false);
    // A build before this step has no stats/ in its list: it sees no record, and everything else as before.
    const old = ['manuscript', 'bible', 'trash', 'notes', 'images'];
    expect(syncedFileKind(record, old)).toBeNull();
    for (const path of ['project.json', 'manuscript/a.md', 'notes/a.md', 'trash/a.fountain']) expect(syncedFileKind(path, old), path).toBe('text');
    expect(syncedFileKind('images/k3v9q2m8x1ab.jpg', old)).toBe('picture');
  });

  it('step 11 F12: a share record is shares/<12 a-z0-9>.md and nothing else under shares/; it is text to a provider that lists shares/', () => {
    const record = 'shares/k3j4h5g6f7d8.md';
    expect(SHARE_FOLDER).toBe('shares');
    expect(sharePath('k3j4h5g6f7d8')).toBe(record);
    expect(shareIdOf(record)).toBe('k3j4h5g6f7d8');
    expect(isSharePath(record)).toBe(true);
    expect(syncedFileKind(record)).toBe('text');
    const strays = [
      'shares/notes.txt', 'shares/.DS_Store', 'shares/k3j4h5g6f7d8.md~', 'shares/a/b.md', 'shares/k3j4h5g6f7d8/x.md', 'shares/K3J4H5G6F7D8.md',
      'shares/k3j4h5g6f7d.md', 'shares/k3j4h5g6f7d8x.md', 'shares/k3j4h5g6f7d8.fountain', 'shares/k3j4h5g6f7d8.json', 'shares/a.md', 'shares/.md',
      'shares/k3j4h5g6f7d8.jpg', 'shares', 'shares/', 'share/k3j4h5g6f7d8.md', 'xshares/k3j4h5g6f7d8.md', 'k3j4h5g6f7d8.md', '',
    ];
    for (const path of strays) {
      expect(isSharePath(path), path).toBe(false);
      expect(shareIdOf(path), path).toBeNull();
      expect(syncedFileKind(path), path).toBeNull();
    }
    // The same name in another folder is that folder's file, not a share record.
    for (const path of ['manuscript/k3j4h5g6f7d8.md', 'notes/k3j4h5g6f7d8.md', 'trash/k3j4h5g6f7d8.md']) expect(isSharePath(path), path).toBe(false);
    // Never a scene, an entry, a trash file, a note, a picture or a word record.
    expect(parsePath(record)).toBeNull();
    expect(splitBookPath(record)).toBeNull();
    expect(isNotePath(record)).toBe(false);
    expect(noteIdOf(record)).toBeNull();
    expect(isPicturePath(record)).toBe(false);
    expect(isStatsPath(record)).toBe(false);
    expect(isManuscriptPath(record) || isBiblePath(record) || isTrashPath(record)).toBe(false);
    expect(() => trashPathFor(record)).toThrow();
    // A build before this step has no shares/ in its list: it sees no record, and everything else as before.
    const old = ['manuscript', 'bible', 'trash', 'notes', 'images', 'stats'];
    expect(syncedFileKind(record, old)).toBeNull();
    for (const path of ['project.json', 'manuscript/a.md', 'notes/a.md', 'trash/a.fountain', 'stats/k3j4h5g6f7d8.json']) expect(syncedFileKind(path, old), path).toBe('text');
    expect(syncedFileKind('images/k3v9q2m8x1ab.jpg', old)).toBe('picture');
  });

  it('world paths: card text, placing and board files, each read back only by its own reader', () => {
    const id = 'k3j4h5g6f7d8';
    expect(WORLD_FOLDER).toBe('world');
    expect(cardTextPath(id)).toBe('world/k3j4h5g6f7d8.md');
    expect(cardPlacingPath(id)).toBe('world/k3j4h5g6f7d8.place.json');
    expect(boardFilePath(id)).toBe('world/k3j4h5g6f7d8.board.json');
    expect(cardPlacingPath(id).startsWith('world/')).toBe(true);
    expect(boardFilePath(id).startsWith('world/')).toBe(true);
    const readers = [cardIdOf, placingIdOf, boardIdOf];
    const builders = [cardTextPath, cardPlacingPath, boardFilePath];
    builders.forEach((build, i) => {
      readers.forEach((read, j) => expect(read(build(id)), `${build(id)} by reader ${j}`).toBe(i === j ? id : null));
    });
    expect(isCardTextPath(cardTextPath(id))).toBe(true);
    expect(isCardTextPath(cardPlacingPath(id))).toBe(false);
    expect(isWorldRecordPath(cardPlacingPath(id))).toBe(true);
    expect(isWorldRecordPath(boardFilePath(id))).toBe(true);
    expect(isWorldRecordPath(cardTextPath(id))).toBe(false);
    for (const path of [...builders.map((b) => b(id)), 'world/readme.md', 'world/x/y']) expect(inWorldFolder(path), path).toBe(true);
    for (const path of ['manuscript/k3j4h5g6f7d8.md', 'worlds/k3j4h5g6f7d8.md', 'world', '']) expect(inWorldFolder(path), path).toBe(false);
    const strays = [
      'world/readme.md', 'world/K3J4H5G6F7D8.md', 'world/x/k3j4h5g6f7d8.md', 'world/k3j4h5g6f7d8.md~',
      'world/K3J4H5G6F7D8.place.json', 'world/x/k3j4h5g6f7d8.place.json', 'world/k3j4h5g6f7d8.place.json~',
      'world/K3J4H5G6F7D8.board.json', 'world/x/k3j4h5g6f7d8.board.json', 'world/k3j4h5g6f7d8.board.json~',
      'world/k3j4h5g6f7d.md', 'world/k3j4h5g6f7d8.json', 'world/k3j4h5g6f7d8.fountain', 'world/notes.txt',
      'bible/k3j4h5g6f7d8.md', 'manuscript/k3j4h5g6f7d8.place.json', '/world/k3j4h5g6f7d8.md', 'k3j4h5g6f7d8.md', '',
    ];
    for (const path of strays) {
      for (const read of readers) expect(read(path), path).toBeNull();
      expect(isCardTextPath(path), path).toBe(false);
      expect(isWorldRecordPath(path), path).toBe(false);
    }
  });

  it('world paths are never a scene, entry, trash file, note, picture, word record or share record', () => {
    const id = 'k3j4h5g6f7d8';
    for (const path of [cardTextPath(id), cardPlacingPath(id), boardFilePath(id)]) {
      expect(parsePath(path), path).toBeNull();
      expect(splitBookPath(path), path).toBeNull();
      expect(isNotePath(path), path).toBe(false);
      expect(isPicturePath(path), path).toBe(false);
      expect(isStatsPath(path), path).toBe(false);
      expect(isSharePath(path), path).toBe(false);
      expect(isManuscriptPath(path) || isBiblePath(path) || isTrashPath(path), path).toBe(false);
      expect(() => trashPathFor(path), path).toThrow();
    }
  });

  it('world files are text to a provider that lists world/, and nothing to one that does not', () => {
    const id = 'k3j4h5g6f7d8';
    const withWorld = [...SYNCED_FOLDERS, WORLD_FOLDER];
    const today = ['manuscript', 'bible', 'trash', 'notes', 'images', 'stats', 'shares'];
    for (const path of [cardTextPath(id), cardPlacingPath(id), boardFilePath(id)]) {
      expect(syncedFileKind(path, withWorld), path).toBe('text');
      expect(syncedFileKind(path, today), path).toBeNull();
    }
    for (const path of ['world/notes.txt', 'world/readme.md', 'world/K3J4H5G6F7D8.md', 'world/x/k3j4h5g6f7d8.md', 'world/.DS_Store', 'world/k3j4h5g6f7d8.md~']) {
      expect(syncedFileKind(path, withWorld), path).toBeNull();
      expect(syncedFileKind(path, today), path).toBeNull();
    }
    // Everything else as before with world/ in the list.
    for (const path of ['project.json', 'manuscript/a.md', 'notes/a.md', 'stats/k3j4h5g6f7d8.json', 'shares/k3j4h5g6f7d8.md']) expect(syncedFileKind(path, withWorld), path).toBe('text');
  });

  it('plot paths: columns, storylines and happenings, each read back as its own kind', () => {
    const id = 'k3j4h5g6f7d8';
    expect(PLOT_FOLDER).toBe('plot');
    expect(columnPath(id)).toBe('plot/k3j4h5g6f7d8.column.json');
    expect(storylinePath(id)).toBe('plot/k3j4h5g6f7d8.storyline.json');
    expect(happeningPath(id)).toBe('plot/k3j4h5g6f7d8.happening.json');
    expect(plotRecordOf(columnPath(id))).toEqual({ kind: 'column', id });
    expect(plotRecordOf(storylinePath(id))).toEqual({ kind: 'storyline', id });
    expect(plotRecordOf(happeningPath(id))).toEqual({ kind: 'happening', id });
    for (const path of [columnPath(id), storylinePath(id), happeningPath(id)]) {
      expect(isPlotRecordPath(path), path).toBe(true);
      expect(inPlotFolder(path), path).toBe(true);
      expect(parsePath(path), path).toBeNull();
      expect(splitBookPath(path), path).toBeNull();
      expect(isNotePath(path) || isPicturePath(path) || isStatsPath(path) || isSharePath(path), path).toBe(false);
      expect(isCardTextPath(path) || isWorldRecordPath(path) || inWorldFolder(path), path).toBe(false);
      expect(() => trashPathFor(path), path).toThrow();
    }
    const strays = [
      'plot/readme.md', 'plot/K3J4H5G6F7D8.column.json', 'plot/x/k3j4h5g6f7d8.column.json', 'plot/k3j4h5g6f7d8.column.json~',
      'plot/k3j4h5g6f7d.storyline.json', 'plot/k3j4h5g6f7d8.json', 'plot/k3j4h5g6f7d8.cell.json', 'plot/.DS_Store',
      'world/k3j4h5g6f7d8.column.json', '/plot/k3j4h5g6f7d8.happening.json', 'k3j4h5g6f7d8.happening.json', '',
    ];
    for (const path of strays) {
      expect(plotRecordOf(path), path).toBeNull();
      expect(isPlotRecordPath(path), path).toBe(false);
    }
    for (const path of ['plot/readme.md', 'plot/x/y']) expect(inPlotFolder(path), path).toBe(true);
    for (const path of ['plots/a', 'plot', 'world/a', '']) expect(inPlotFolder(path), path).toBe(false);
  });

  it('plot files are text to a provider that lists plot/, and nothing to one that does not (a build before the storyline board)', () => {
    const id = 'k3j4h5g6f7d8';
    const before = ['manuscript', 'bible', 'trash', 'notes', 'images', 'stats', 'shares', 'world'];
    for (const path of [columnPath(id), storylinePath(id), happeningPath(id)]) {
      expect(syncedFileKind(path), path).toBe('text');
      expect(syncedFileKind(path, before), path).toBeNull();
    }
    for (const path of ['plot/readme.md', 'plot/notes.txt', 'plot/K3J4H5G6F7D8.column.json', 'plot/.DS_Store', 'plot/k3j4h5g6f7d8.md']) {
      expect(syncedFileKind(path), path).toBeNull();
      expect(syncedFileKind(path, before), path).toBeNull();
    }
    for (const path of ['project.json', 'manuscript/a.md', 'world/k3j4h5g6f7d8.place.json', 'shares/k3j4h5g6f7d8.md']) expect(syncedFileKind(path), path).toBe('text');
  });

  it('folder tests', () => {
    expect(BOOK_FOLDERS).toEqual(['manuscript', 'bible', 'trash']);
    expect(isManuscriptPath('manuscript/x.fountain')).toBe(true);
    expect(isTrashPath('trash/x.md')).toBe(true);
    expect(isBiblePath('bible/x.md')).toBe(true);
    expect(isTrashPath('manuscript/x.md')).toBe(false);
    expect(hasBookExtension('manuscript/x.fountain')).toBe(true);
    expect(hasBookExtension('notes/later.md')).toBe(true);
    expect(hasBookExtension('project.json')).toBe(false);
  });
});

/**
 * Constraint 5 (preflight F27): every place that builds a scene, story bible or trash path goes
 * through paths.ts. This scans the code (comments removed) of every non-test file under src/.
 */
describe('one module builds book paths', () => {
  const root = join(process.cwd(), 'src');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        if (name !== 'testing') walk(full);
      } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !/\.d\.ts$/.test(name)) files.push(full);
    }
  };
  walk(root);
  const allowed = new Set(['project/paths.ts', 'storage/providerContract.ts']);

  /** The code without comments (a string or regex holding // is kept). */
  const code = (text: string) =>
    text
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .map((line) => line.replace(/(^|[^:'"`\\])\/\/.*$/, '$1'))
      .join('\n');

  const forbidden: [string, RegExp][] = [
    ['a manuscript/ literal', /['"`]manuscript\//],
    ['a trash/ literal', /['"`]trash\//],
    ['a bible/ literal', /['"`]bible\//],
    ['a notes/ literal', /['"`]notes\//],
    ['a shares/ literal', /['"`]shares\//],
    ['a template or string ending .md', /\.md['"`]/],
    ['a template or string ending .fountain', /\.fountain['"`]/],
    ['a regex holding \\.md', /\\\.md/],
    ['a regex holding \\.fountain', /\\\.fountain/],
    ['a regex holding a choice of book extensions', /\\\.\((md|fountain)/],
    ['an endsWith on an extension', /endsWith\(\s*['"`]\.(md|fountain)/],
    ['an images/ literal', /['"`]images\//],
    ['a template or string ending .jpg or .png', /\.(jpg|png)['"`]/],
    ['a regex holding \\.jpg or \\.png', /\\\.\(?(jpg|png)/],
    ['a world/ literal', /['"`]world\//],
    ['a world record ending', /\.(place|board)\.json/],
    ['a regex holding world\\/', /world\\\//],
    ['a regex holding a record ending', /(place|board)\\\.json/],
    ['a plot/ literal', /['"`]plot\//],
    ['a plot record ending', /\.(column|storyline|happening)\.json/],
    ['a regex holding plot\\/', /plot\\\//],
  ];

  it('scans a sensible number of files', () => expect(files.length).toBeGreaterThan(50));

  for (const [what, re] of forbidden) {
    it(`no file but paths.ts has ${what}`, () => {
      const hits = files
        .filter((f) => !allowed.has(relative(root, f).split('\\').join('/')))
        .flatMap((f) =>
          code(readFileSync(f, 'utf8'))
            .split('\n')
            .map((line, i) => ({ line, i }))
            .filter(({ line }) => re.test(line))
            .map(({ line, i }) => `${relative(root, f)}:${i + 1}: ${line.trim()}`),
        );
      expect(hits).toEqual([]);
    });
  }
});
