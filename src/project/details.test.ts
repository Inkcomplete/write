import { describe, expect, it } from 'vitest';
import { createManifest, parseManifest, serializeManifest } from './manifest';
import {
  DETAIL_KEYS,
  LANGUAGES,
  cleanDetail,
  detailsOf,
  isIsbn,
  isLanguageTag,
  bookLanguage,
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

  it.each(['4006381333931', '', '0-306-40615-3', '978-0-306-40615-8', '12345', '03064061521', 'X306406152', '97803064O6157', '978-0-306-40615-X', '９７８０３０６４０６１５７'])(
    'refuses %j',
    (text) => expect(isIsbn(text)).toBe(false),
  );

  it('isbnDigits gives a valid ISBN without hyphens and spaces, and nothing for an invalid one', () => {
    expect(isbnDigits(' 978-0-306-40615-7 ')).toBe('9780306406157');
    expect(isbnDigits('0-8044-2957-x')).toBe('080442957X');
    expect(isbnDigits('978-0-306-40615-8')).toBeUndefined();
    // Thirteen digits with a right check digit that do not start 978 or 979 are a product barcode, not an ISBN (T1 review m3).
    expect(isbnDigits('4006381333931')).toBeUndefined();
    expect(isbnDigits('979-10-90636-07-1')).toBe('9791090636071');
  });
});

describe('language', () => {
  it.each(['en', 'en-GB', 'sv', 'nb', 'pt-BR', 'is', 'zh-Hant-TW', 'fil', 'de-1996'])('%s has the shape of a language code', (tag) =>
    expect(isLanguageTag(tag)).toBe(true));

  it.each(['', 'English', 'e', 'en_GB', 'en-', '-en', 'en-G', 'en GB', ' en', 'abcd', 'en-abcdefghi'])('%j has not', (tag) =>
    expect(isLanguageTag(tag)).toBe(false));

  // Checked more tightly (T1 review m4): the shape alone let these through, and an e-book
  // validator calls each of them a language that is not well-formed.
  it.each(['en-12', 'en-ab-cd-ef', 'en-GB-x', 'en--GB', 'en-1', 'de-19', 'en-GB-GB', 'x-klingon'])('%j is not well-formed', (tag) =>
    expect(isLanguageTag(tag)).toBe(false));

  it('bookLanguage gives a code in its usual case, whatever case it was typed in, and null for what is no code', () => {
    expect(bookLanguage('EN')).toBe('en');
    expect(bookLanguage('en-gb')).toBe('en-GB');
    expect(bookLanguage('PT-br')).toBe('pt-BR');
    expect(bookLanguage('zh-hant-tw')).toBe('zh-Hant-TW');
    expect(bookLanguage('DE-ch-1901')).toBe('de-CH-1901');
    expect(bookLanguage('es-419')).toBe('es-419');
    expect(bookLanguage('sv')).toBe('sv');
    for (const bad of ['English', 'en-12', '', 'en_GB']) expect(bookLanguage(bad), bad).toBeNull();
    expect(isLanguageTag('EN')).toBe(true);
  });

  it('detailsOf reads a language in its usual case; one that is not well-formed is left out', () => {
    expect(detailsOf({ details: { language: 'en-gb' } })).toEqual({ language: 'en-GB' });
    expect(detailsOf({ details: { language: 'en-12' } })).toEqual({});
  });

  it('names a language outside the list by its English name, with the code for a regional form (final review m12)', () => {
    expect(languageName('ja')).toBe('Japanese');
    expect(languageName('is')).toBe('Icelandic');
    expect(languageName('ja-JP')).toBe('Japanese (ja-JP)');
    expect(languageName('el')).toBe('Greek');
    // A code no list knows stays as it is.
    expect(languageName('qqq')).toBe('qqq');
    expect(languageName('not a code')).toBe('not a code');
  });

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
  });
});
