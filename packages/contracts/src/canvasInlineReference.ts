// How a Canvas document's prose names a Canvas, a thread or a Project file
// inline: a Markdown link to `octant:canvas/<canvasId>`,
// `octant:thread/<threadId>` or `octant:file/<path>`. Kept apart from the
// Canvas schema so the reader that draws Markdown can recognise the link
// without loading the schema. The Canvas schema loads with the Canvas client
// and does not re-export this module, so the rule loads only with its readers.

/** An inline reference's link: what it names, and that thing's id. */
export const CANVAS_INLINE_REFERENCE_HREF =
  /^octant:(canvas|thread)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/u;

/**
 * A Project file's link: its path inside the Canvas's own Project, written
 * relative to the Project's folder, one segment after another, each segment
 * percent-encoded so the address holds no space, bracket or quote. Only the
 * form is checked here; what the path may name is the policy's, and whether a
 * reader may open it is the host's.
 */
export const CANVAS_FILE_REFERENCE_HREF =
  /^octant:file\/((?:[A-Za-z0-9._~-]|%[0-9A-F]{2})+(?:\/(?:[A-Za-z0-9._~-]|%[0-9A-F]{2})+)*)$/u;

/** The longest Project-relative path a file reference names, decoded. */
export const CANVAS_FILE_REFERENCE_MAX_PATH = 1_024;
