// Sharing by email (step 11, plan D17, preflight F9, F30, F31): the browser's share menu where it
// takes a Word file, else a mail link. No request is made on any path.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canShare, emailBody, emailFallbackLink, sendWithShareMenu } from './emailShare';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const bytes = new Uint8Array([80, 75, 3, 4, 0, 255]);
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const wordFileOf = (b: Uint8Array, name: string) => new File([b as BlobPart], name, { type: DOCX });

describe('canShare', () => {
  const file = () => wordFileOf(bytes, 'b.docx');

  it('is true only when the browser says it can share these files', () => {
    const yes = vi.fn(() => true);
    expect(canShare(file(), { canShare: yes, share: vi.fn() })).toBe(true);
    expect(yes).toHaveBeenCalledWith({ files: [expect.any(File)] });
    expect(canShare(file(), { canShare: () => false, share: vi.fn() })).toBe(false);
  });

  it('is false without canShare or share, and when canShare throws', () => {
    expect(canShare(file(), {})).toBe(false);
    expect(canShare(file(), { share: vi.fn() })).toBe(false);
    expect(canShare(file(), { canShare: () => true })).toBe(false);
    expect(
      canShare(file(), {
        canShare: () => {
          throw new TypeError('no');
        },
        share: vi.fn(),
      }),
    ).toBe(false);
  });

  it('in this test browser (no share menu) is false', () => {
    expect(canShare(file())).toBe(false);
  });
});

describe('sendWithShareMenu', () => {
  const file = () => wordFileOf(bytes, 'b.docx');

  it('calls share at once with the file and the title; shared when it resolves', async () => {
    const share = vi.fn(() => Promise.resolve());
    await expect(sendWithShareMenu(file(), 'The Salt Road', { canShare: () => true, share })).resolves.toBe('shared');
    expect(share).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith({ files: [expect.any(File)], title: 'The Salt Road' });
  });

  it('cancelled when the writer closes the menu (AbortError)', async () => {
    const share = vi.fn(() => Promise.reject(new DOMException('closed', 'AbortError')));
    await expect(sendWithShareMenu(file(), 'T', { canShare: () => true, share })).resolves.toBe('cancelled');
  });

  it('refused for anything else (NotAllowedError, a TypeError), and without share', async () => {
    const notAllowed = vi.fn(() => Promise.reject(new DOMException('late', 'NotAllowedError')));
    await expect(sendWithShareMenu(file(), 'T', { canShare: () => true, share: notAllowed })).resolves.toBe('refused');
    const broken = vi.fn(() => Promise.reject(new TypeError('x')));
    await expect(sendWithShareMenu(file(), 'T', { canShare: () => true, share: broken })).resolves.toBe('refused');
    const throwsAtOnce = vi.fn(() => {
      throw new TypeError('x');
    });
    await expect(sendWithShareMenu(file(), 'T', { canShare: () => true, share: throwsAtOnce })).resolves.toBe('refused');
    await expect(sendWithShareMenu(file(), 'T', {})).resolves.toBe('refused');
  });
});

describe('emailFallbackLink (F30: no text of the book in it)', () => {
  it('is a mailto: with the title as subject and the fixed sentence as body, no recipient', () => {
    expect(emailBody('The Salt Road')).toBe('I am sending you “The Salt Road” as a Word document. It is attached to this email.');
    const link = emailFallbackLink('The Salt Road');
    expect(link).toBe(
      'mailto:?subject=The%20Salt%20Road&body=I%20am%20sending%20you%20%E2%80%9CThe%20Salt%20Road%E2%80%9D%20as%20a%20Word%20document.%20It%20is%20attached%20to%20this%20email.',
    );
  });

  it('encodes quotes, ampersands, question marks, hashes, line breaks and non-ASCII titles (RFC 6068)', () => {
    const title = 'Tom & “Jerry”? #1 "Café" 100% Ærø\nnext';
    const link = emailFallbackLink(title);
    expect(link.startsWith('mailto:?subject=')).toBe(true);
    const query = link.slice('mailto:?'.length);
    // Exactly two fields: an & or # inside the title cannot start a new field or a fragment.
    expect(query.split('&')).toHaveLength(2);
    expect(link).not.toContain('#');
    expect(link).not.toContain('"');
    expect(link).not.toMatch(/\s/);
    // Only characters RFC 6068 lets stand in a query.
    expect(query).toMatch(/^[A-Za-z0-9\-._~!$'()*+,;:@%=&]*$/);
    const params = new URLSearchParams(query.replace(/\+/g, '%2B'));
    expect(params.get('subject')).toBe(title);
    expect(params.get('body')).toBe(emailBody(title));
  });
});

describe('no request on any email path', () => {
  it('neither canShare, the share menu nor the mail link calls fetch', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new TypeError('no network in this test')));
    vi.stubGlobal('fetch', fetchSpy);
    const file = wordFileOf(bytes, 'b.docx');
    const nav = { canShare: () => true, share: vi.fn(() => Promise.resolve()) };
    canShare(file, nav);
    await sendWithShareMenu(file, 'T', nav);
    emailFallbackLink('T');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
