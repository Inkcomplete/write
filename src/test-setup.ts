import { beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';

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
