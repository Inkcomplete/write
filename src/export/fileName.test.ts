import { describe, expect, it } from 'vitest';
import { exportFileName } from './fileName';
import { fdxFileName, fountainFileName, pdfFileName, zipFileName } from '../app/ImportExport';

describe('exportFileName', () => {
  it('is the title plus the extension', () => {
    expect(exportFileName('The Salt Road', 'docx')).toBe('The Salt Road.docx');
    expect(exportFileName('The Salt Road', 'md')).toBe('The Salt Road.md');
  });

  it('adds " - <chapter>" for one chapter', () => {
    expect(exportFileName('The Salt Road', 'docx', 'The Crossing')).toBe('The Salt Road - The Crossing.docx');
  });

  it('replaces characters Windows, macOS or Linux refuse, and control characters', () => {
    expect(exportFileName('A/B: "C"?', 'md')).toBe('A-B- -C--.md');
    expect(exportFileName('a\\b*c<d>e|f\u0000g\u001fh\u007fi', 'md')).toBe('a-b-c-d-e-f-g-h-i.md');
    expect(exportFileName('One', 'docx', 'Part 1/2')).toBe('One - Part 1-2.docx');
  });

  it('drops the dots and spaces Windows strips from the end, and leading dots (hidden files)', () => {
    expect(exportFileName('The End. ', 'md')).toBe('The End.md');
    expect(exportFileName('...dots', 'md')).toBe('dots.md');
    expect(exportFileName(' . ', 'md')).toBe('book.md');
  });

  it('falls back to "book" for an empty name', () => {
    expect(exportFileName('', 'docx')).toBe('book.docx');
    expect(exportFileName('  ', 'zip')).toBe('book.zip');
  });

  it('never gives a name Windows reserves for a device', () => {
    for (const name of ['CON', 'prn', 'Aux', 'NUL', 'COM1', 'lpt9', 'con.txt'])
      expect(exportFileName(name, 'md')).toBe(`${name}_.md`);
    expect(exportFileName('Console', 'md')).toBe('Console.md');
  });

  it('keeps long names short enough for every file system, without splitting a character', () => {
    const name = exportFileName('😀'.repeat(200), 'docx');
    expect(name.endsWith('.docx')).toBe(true);
    expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(255);
    expect(name).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(exportFileName('a'.repeat(300), 'md')).toBe(`${'a'.repeat(200)}.md`);
  });

  it('keeps letters from every script', () => {
    expect(exportFileName('Сказка — 物語', 'md')).toBe('Сказка — 物語.md');
  });

  it('the four existing helpers give the names they always gave', () => {
    expect(zipFileName('A/B: "C"?')).toBe('A-B- -C--.zip');
    expect(pdfFileName('  ')).toBe('book.pdf');
    expect(fdxFileName('Harbour Lights')).toBe('Harbour Lights.fdx');
    expect(fountainFileName('A/B: Harbour')).toBe('A-B- Harbour.fountain');
  });
});
