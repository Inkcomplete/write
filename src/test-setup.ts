import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';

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
