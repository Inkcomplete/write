// A "note page" is called a "sketchpad" everywhere the writer can read it (owner, sideworld-menu
// second task). Code identifiers (`notePage`, `'note-page'`), comments and the stored format keep the
// old name; this reads every string and every piece of JSX text in the app's source and fails on the
// old words.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(process.cwd(), 'src');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'testing' ? [] : sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts') ? [path] : [];
  });
}

/**
 * The source with its comments taken out and everything else kept: strings, templates, regular
 * expressions and JSX text stay. An identifier holds no space, so “note page” left in the result is
 * in something the app can show.
 */
export function withoutComments(code: string): string {
  let out = '';
  let i = 0;
  // Whether a `/` here starts a regular expression (after an operator or an opening bracket) rather than dividing.
  const regexCanStart = () => /(^|[=(,:[!&|?{};+\-*%<>~^]|\breturn|\btypeof)\s*$/.test(out.slice(-40));
  const copyQuoted = (q: string) => {
    out += code[i++];
    while (i < code.length && code[i] !== q && code[i] !== '\n') {
      if (code[i] === '\\') out += code[i++];
      out += code[i++];
    }
    if (i < code.length) out += code[i++];
  };
  const copyTemplate = () => {
    out += code[i++];
    while (i < code.length && code[i] !== '`') {
      if (code[i] === '\\') out += code[i++];
      else if (code[i] === '$' && code[i + 1] === '{') {
        out += '${';
        i += 2;
        let depth = 1;
        while (i < code.length && depth > 0) {
          if (code[i] === '`') copyTemplate();
          else if (code[i] === "'" || code[i] === '"') copyQuoted(code[i]!);
          else {
            if (code[i] === '{') depth++;
            if (code[i] === '}') depth--;
            out += code[i++];
          }
        }
        continue;
      }
      out += code[i++];
    }
    if (i < code.length) out += code[i++];
  };
  while (i < code.length) {
    const c = code[i]!;
    const next = code[i + 1];
    if (c === '/' && next === '/') {
      while (i < code.length && code[i] !== '\n') i++;
    } else if (c === '/' && next === '*') {
      const close = code.indexOf('*/', i + 2);
      i = close < 0 ? code.length : close + 2;
      out += ' ';
    } else if (c === '/' && regexCanStart()) {
      copyQuoted('/');
    } else if (c === "'" || c === '"') {
      copyQuoted(c);
    } else if (c === '`') {
      copyTemplate();
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** The old words, also when a sentence builds them (`note ${n === 1 ? 'page' : 'pages'}`). */
const OLD = /\bnote[  ]+pages?\b|\bnote \$\{[^}`]*\bpages?\b/i;

describe('the on-screen word for a note page', () => {
  it('the reader keeps strings, templates, regular expressions and JSX text, and drops comments', () => {
    const code = [
      "// a note page in a comment",
      "/* note pages */ const a = 'a note page'; // after",
      'const b = `x ${f({ y: "note page" })} note ${n === 1 ? \'page\' : \'pages\'}`; const c = `Apply note ${n}`; const r = /\\/\\//g; const u = "https://x";',
      '<p>Note page {/* note page */}</p>',
    ].join('\n');
    const left = withoutComments(code);
    expect(left.match(new RegExp(OLD.source, 'gi'))).toEqual(['note page', 'note page', "note ${n === 1 ? 'page' : 'pages", 'Note page']);
    expect(left).toContain('https://x');
  });

  it('no string in the app still says “note page”', () => {
    const found: string[] = [];
    for (const path of sources(root)) {
      withoutComments(readFileSync(path, 'utf8'))
        .split('\n')
        .forEach((line, n) => {
          if (OLD.test(line)) found.push(`${relative(root, path)}:${n + 1}: ${line.trim()}`);
        });
    }
    expect(found).toEqual([]);
  });
});
