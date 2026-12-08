import { afterEach, beforeEach, expect } from 'vitest';
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';
import { keepGuardCovers, takeUnkept } from './testing/keepGuard';

// findBy and waitFor give up after 1 s by default, too soon on a loaded machine.
configure({ asyncUtilTimeout: 5000 });

// jsdom has no layout. ProseMirror (TipTap) asks for rectangles when it scrolls
// the selection into view or maps coordinates, so give it empty ones.
const emptyRect = (): DOMRect => ({
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  toJSON: () => ({}),
});
const emptyRects = (): DOMRectList =>
  Object.assign([], { item: () => null }) as unknown as DOMRectList;

Range.prototype.getBoundingClientRect = emptyRect;
Range.prototype.getClientRects = emptyRects;
Element.prototype.scrollIntoView = () => {};
document.elementFromPoint = () => null;

// jsdom's Blob (and File) lack text() and arrayBuffer(); the app reads uploads with them.
function readBlob<T>(read: (r: FileReader) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as T);
    r.onerror = () => reject(r.error);
    read(r);
  });
}
if (!Blob.prototype.text) Blob.prototype.text = function (this: Blob) { return readBlob<string>((r) => r.readAsText(this)); };
if (!Blob.prototype.arrayBuffer) {
  Blob.prototype.arrayBuffer = function (this: Blob) { return readBlob<ArrayBuffer>((r) => r.readAsArrayBuffer(this)); };
}

// The unsaved-text journal lives in localStorage; start every test without one.
beforeEach(() => localStorage.clear());

// The OneDrive and Google Drive sign-ins are kept for the tab in sessionStorage (microsoftAuth.ts,
// googleAuth.ts); start every test without one, as a new tab does.
beforeEach(() => {
  sessionStorage.removeItem('inkcomplete.onedrive.signin');
  sessionStorage.removeItem('inkcomplete.gdrive.signin');
});

// Keep before you replace (step 8, constraint 1): in the suites that write through the store, a
// test fails when a body was replaced, or a file deleted, that no earlier version held.
beforeEach(() => void takeUnkept());
afterEach(() => {
  const unkept = takeUnkept();
  if (keepGuardCovers(expect.getState().testPath ?? '')) expect(unkept, 'text replaced or deleted with no version kept first').toEqual([]);
});
