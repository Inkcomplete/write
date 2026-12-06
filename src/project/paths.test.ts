import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BOOK_FOLDERS,
  biblePath,
  hasBookExtension,
  isBiblePath,
  isBookFileName,
  isManuscriptPath,
  isTrashPath,
  parsePath,
  pathWithId,
  sceneExt,
  scenePath,
  scenePaths,
  splitBookPath,
  trashPathFor,
  trashPaths,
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
    ['a template or string ending .md', /\.md['"`]/],
    ['a template or string ending .fountain', /\.fountain['"`]/],
    ['a regex holding \\.md', /\\\.md/],
    ['a regex holding \\.fountain', /\\\.fountain/],
    ['a regex holding a choice of book extensions', /\\\.\((md|fountain)/],
    ['an endsWith on an extension', /endsWith\(\s*['"`]\.(md|fountain)/],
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
