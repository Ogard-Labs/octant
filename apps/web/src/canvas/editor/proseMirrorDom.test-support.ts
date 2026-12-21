/**
 * jsdom lays nothing out, so a range has no boxes. The editor asks for them
 * when it scrolls the caret into view or places its menu; an empty answer
 * lets it go on as it does in a window that has not drawn yet.
 */
export function installProseMirrorDom(): void {
  const empty = {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    toJSON: () => ({}),
  };
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => empty,
  });
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value: () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }),
  });
}
