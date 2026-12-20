// How a Canvas document's prose names a Canvas or a thread inline: a Markdown
// link to `octant:canvas/<canvasId>` or `octant:thread/<threadId>`. Kept apart
// from the Canvas schema so the reader that draws Markdown can recognise the
// link without loading the schema.

/** An inline reference's link: what it names, and that thing's id. */
export const CANVAS_INLINE_REFERENCE_HREF =
  /^octant:(canvas|thread)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/u;
