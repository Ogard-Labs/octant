/** Snapshot offsets across runs. PDF.js can split the same passage into new spans. */
export function takePdfSelection(layer: Element, page: number, targetId: string) {
  const owner = layer.ownerDocument;
  const selection = owner.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
  const range = selection.getRangeAt(0);
  if (!layer.contains(range.commonAncestorContainer)) return;
  const text = range.toString();
  if (!text) return;
  const prefix = owner.createRange();
  prefix.selectNodeContents(layer);
  prefix.setEnd(range.startContainer, range.startOffset);
  const start = prefix.toString().length;
  const backwards =
    selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset;
  // A new selection or even a caret placed while waiting must take precedence.
  selection.removeAllRanges();
  return { page, targetId, start, text, backwards, focus: owner.activeElement };
}

export function restorePdfSelection(layer: Element, saved: ReturnType<typeof takePdfSelection>) {
  const owner = layer.ownerDocument;
  const selection = owner.getSelection();
  if (!saved || !selection || selection.rangeCount || owner.activeElement !== saved.focus) return;
  const end = saved.start + saved.text.length;
  if (layer.textContent?.slice(saved.start, end) !== saved.text) return;
  const nodes = owner.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  let offset = 0;
  let start: { readonly node: Text; readonly offset: number } | undefined;
  for (let node = nodes.nextNode(); node instanceof Text; node = nodes.nextNode()) {
    const next = offset + node.length;
    if (!start && saved.start < next) start = { node, offset: saved.start - offset };
    if (start && end <= next) {
      if (saved.backwards) selection.setBaseAndExtent(node, end - offset, start.node, start.offset);
      else selection.setBaseAndExtent(start.node, start.offset, node, end - offset);
      return;
    }
    offset = next;
  }
}
