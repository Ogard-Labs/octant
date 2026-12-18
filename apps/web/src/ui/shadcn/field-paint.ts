/*
 * The paint every text field, text area and select shares: rest, hover and
 * keyboard focus. Defining it here, once, is what keeps a text area from
 * reacting differently from a single-line input; a recipe adds its own height
 * and padding, and a feature never repaints it.
 *
 * At rest, fields sit as quiet recessed native controls (`.oct-field` in
 * components.css: subtle ink wash with a faint hairline rather than a stark
 * hollow wireframe box). Hover steps both fill and edge up cleanly, and
 * keyboard focus takes the crisp input border and control hover fill. The
 * placeholder steps up to the secondary ink there, not the text ink: the faint
 * ink fails 4.5:1 on that fill, and in the text ink an example ("Add a to-do")
 * read as if it had been typed.
 */
export const fieldPaint =
  "oct-field rounded-lg border focus-visible:bg-accent focus-visible:placeholder:text-(--octant-text-secondary)";
