import { describe, expect, it } from 'vitest';
import { createManifest, parseManifest, serializeManifest } from './manifest';
import {
  DETAIL_KEYS,
  LANGUAGES,
  cleanDetail,
  detailsOf,
  isIsbn,
  isLanguageTag,
  isbnDigits,
  languageName,
} from './details';

// Step 9, T1 (preflight F1, F14, F15, F36): a novel's details in project.json.
describe('detailsOf', () => {
  const novel = () => createManifest('The Salt Road', 'novel');

  it('a book with no details has none, and its file is written back byte for byte', () => {
    const text = serializeManifest(novel());
    const m = parseManifest(text);
    expect(detailsOf(m)).toEqual({});
    expect(serializeManifest(m)).toBe(text);
    expect(text).not.toContain('details');
  });

  it('the nine keys, in the order the form shows them', () => {
    expect(DETAIL_KEYS).toEqual(['subtitle', 'author', 'language', 'copyright', 'dedication', 'aboutAuthor', 'aboutHeading', 'publisher', 'isbn']);
  });

  it('reads the text under each key', () => {
    const details = {
      subtitle: 'A novel',
      author: 'Mara Quill',
      language: 'en-GB',
      copyright: '© 2026 Mara Quill.\nAll rights reserved.',
      dedication: 'For Ida',
      aboutAuthor: 'Mara lives by the sea.\n\nThis is her first book.',
      aboutHeading: 'About Mara',
      publisher: 'Salt Press',
      isbn: '978-0-306-40615-7',
    };
    expect(detailsOf({ ...novel(), details })).toEqual(details);
  });

  it('round-trips through the file with its other keys, known or not', () => {
    const m = { ...novel(), details: { author: 'Mara Quill', series: 'Salt', volume: 2 } };
    const back = parseManifest(serializeManifest(m));
    expect(back).toEqual(m);
    expect(detailsOf(back)).toEqual({ author: 'Mara Quill' });
  });

  it.each([7, null, 'Mara', ['Mara'], true])('details that are not an object (%j) read as none and stay in the file', (value) => {
    const text = serializeManifest({ ...novel(), details: value });
    const m = parseManifest(text);
    expect(detailsOf(m)).toEqual({});
    expect(serializeManifest(m)).toBe(text);
  });

  it('a value that is not text, an empty one and an inherited one are left out', () => {
    const details = Object.assign(Object.create({ publisher: 'Inherited' }) as Record<string, unknown>, {
      author: 7,
      subtitle: '   ',
      dedication: '',
      isbn: null,
      copyright: ['©'],
      aboutAuthor: 'Kept',
    });
    expect(detailsOf({ details })).toEqual({ aboutAuthor: 'Kept' });
  });

  it('a language that is not a language code is left out; an ISBN is given as typed, valid or not', () => {
    expect(detailsOf({ details: { language: 'English', isbn: '12345' } })).toEqual({ isbn: '12345' });
    expect(detailsOf({ details: { language: 'pt-BR' } })).toEqual({ language: 'pt-BR' });
  });
});

describe('cleanDetail', () => {
  it('trims a one-line value and turns a pasted line break into a space', () => {
    expect(cleanDetail('author', '  Mara Quill ')).toBe('Mara Quill');
    expect(cleanDetail('subtitle', 'A novel\r\nin three parts\t')).toBe('A novel in three parts');
    expect(cleanDetail('publisher', '   ')).toBe('');
  });

  it.each(['copyright', 'dedication', 'aboutAuthor'] as const)('keeps the line breaks inside %s', (key) => {
    expect(cleanDetail(key, '\n First line.\r\n\r\nSecond line. \n')).toBe('First line.\n\nSecond line.');
    expect(cleanDetail(key, ' \n ')).toBe('');
  });
});

describe('isIsbn', () => {
  it.each(['0-306-40615-2', '0306406152', '0 306 40615 2', '080442957X', '0-8044-2957-x', '978-0-306-40615-7', '9780306406157', '979 10 90636 07 1'])(
    'accepts %s',
    (text) => expect(isIsbn(text)).toBe(true),
  );

  it.each(['', '0-306-40615-3', '978-0-306-40615-8', '12345', '03064061521', 'X306406152', '97803064O6157', '978-0-306-40615-X', '９７８０３０６４０６１５７'])(
    'refuses %j',
    (text) => expect(isIsbn(text)).toBe(false),
  );

  it('isbnDigits gives a valid ISBN without hyphens and spaces, and nothing for an invalid one', () => {
    expect(isbnDigits(' 978-0-306-40615-7 ')).toBe('9780306406157');
    expect(isbnDigits('0-8044-2957-x')).toBe('080442957X');
    expect(isbnDigits('978-0-306-40615-8')).toBeUndefined();
  });
});

describe('language', () => {
  it.each(['en', 'en-GB', 'sv', 'nb', 'pt-BR', 'is', 'zh-Hant-TW', 'fil', 'de-1996'])('%s has the shape of a language code', (tag) =>
    expect(isLanguageTag(tag)).toBe(true));

  it.each(['', 'English', 'EN', 'e', 'en_GB', 'en-', '-en', 'en-G', 'en GB', ' en', 'abcd', 'en-abcdefghi'])('%j has not', (tag) =>
    expect(isLanguageTag(tag)).toBe(false));

  it('the list: fourteen languages, in the order of the form', () => {
    expect(LANGUAGES.map((l) => `${l.name} ${l.code}`)).toEqual([
      'English (United Kingdom) en-GB',
      'English (United States) en-US',
      'Swedish sv',
      'Norwegian Bokmål nb',
      'Norwegian Nynorsk nn',
      'Danish da',
      'Finnish fi',
      'German de',
      'French fr',
      'Spanish es',
      'Italian it',
      'Portuguese pt',
      'Dutch nl',
      'Polish pl',
    ]);
    for (const l of LANGUAGES) expect(isLanguageTag(l.code)).toBe(true);
  });

  it('names a code of the list, a regional form of one, and gives any other code as it is', () => {
    expect(languageName('sv')).toBe('Swedish');
    expect(languageName('en-GB')).toBe('English (United Kingdom)');
    expect(languageName('EN-gb')).toBe('English (United Kingdom)');
    expect(languageName('en')).toBe('English');
    expect(languageName('en-AU')).toBe('English (en-AU)');
    expect(languageName('pt-BR')).toBe('Portuguese (pt-BR)');
    expect(languageName('sv-FI')).toBe('Swedish (sv-FI)');
    expect(languageName('is')).toBe('is');
  });
});
