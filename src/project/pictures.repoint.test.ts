// Replace picture… (2026-12-13): the picture lines of a text pointed at another picture file, and
// nothing else of the text changed, byte for byte.
import { describe, expect, it } from 'vitest';
import { parsePictureLine, repointPictureLine, repointPictures, writePictureLine } from './pictures';

const OLD = { id: 'oldpicture01', ext: 'png' as const };
const NEW = { id: 'newpicture02', ext: 'jpg' as const };
const OTHER = { id: 'otherpictur3', ext: 'png' as const };

describe('repointPictures', () => {
  it('changes only the path of each line alone in its paragraph that names the picture; every other byte stays', () => {
    const line = writePictureLine({ description: 'A heron', ...OLD });
    const other = writePictureLine({ description: 'x', ...OTHER });
    const around = (l: string) => `First *words*.\r\n\r\n${l}\r\n\r\nMiddle \\_words\\_.\n\n${l}\n\nInline ${line} stays.\n\n${other}\n`;
    const { text: out, count } = repointPictures(around(line), OLD, NEW);
    expect(count).toBe(2);
    expect(out).toBe(around(writePictureLine({ description: 'A heron', ...NEW })));
    // The picture inside a sentence is literal text and stays; the other picture stays.
    expect(out).toContain(`Inline ${line} stays.`);
    expect(out).toContain('images/otherpictur3.png');
  });

  it('keeps descriptions and captions as they are written, brackets, quotes and escapes included', () => {
    const tricky = '![A \\*bold\\* ](images/x) "map" \\\\ [1]](images/oldpicture01.png "Caption ](images/ with \\_under\\_ and \\"quotes")';
    expect(parsePictureLine(tricky)).toMatchObject({ id: OLD.id, ext: 'png' });
    const { text, count } = repointPictures(`Before.\n\n${tricky}\n\nAfter.`, OLD, NEW);
    expect(count).toBe(1);
    expect(text).toBe(`Before.\n\n${tricky.replace('](images/oldpicture01.png', '](images/newpicture02.jpg')}\n\nAfter.`);
    const read = parsePictureLine(text.split('\n')[2]!)!;
    const was = parsePictureLine(tricky)!;
    expect(read).toEqual({ ...was, id: NEW.id, ext: NEW.ext });
  });

  it('a line naming the same id with the other extension is another picture and stays', () => {
    const other = writePictureLine({ description: 'd', id: OLD.id, ext: 'jpg' });
    expect(repointPictures(other, OLD, NEW)).toEqual({ text: other, count: 0 });
  });

  it('a text without the picture comes back the same string', () => {
    const text = 'Nothing here.\n\n![x](images/otherpictur3.png)';
    expect(repointPictures(text, OLD, NEW)).toEqual({ text, count: 0 });
  });

  it('repointPictureLine: one line, or null when it is not a line of that picture', () => {
    const line = writePictureLine({ description: 'd', caption: 'c', ...OLD });
    expect(repointPictureLine(line, OLD, NEW)).toBe(writePictureLine({ description: 'd', caption: 'c', ...NEW }));
    expect(repointPictureLine(line, OTHER, NEW)).toBeNull();
    expect(repointPictureLine('words', OLD, NEW)).toBeNull();
  });
});
