/*
 * The paint every text field, text area and select shares: rest, hover and
 * keyboard focus. Defining it here, once, is what keeps a text area from
 * reacting differently from a single-line input; a recipe adds its own height
 * and padding, and a feature never repaints it.
 *
 * At rest, fields sit as quiet recessed native controls (`.oct-field` in
 * components.css: subtle ink wash with a faint hairline rather than a stark
 * hollow wireframe box). Hover steps both fill and edge up cleanly, and focus
 * keeps the wash and takes the crisp input border: a focused first field once
 * took the control fill and read as a heavier grey block than the fields under
 * it. The placeholder steps up to the meta ink there: the faint ink fails
 * 4.5:1 on the wash, and the secondary ink read as if an example ("Add a
 * to-do") had been typed.
 */
export const fieldPaint =
  "oct-field rounded-lg border focus-visible:placeholder:text-(--octant-text-muted)";
