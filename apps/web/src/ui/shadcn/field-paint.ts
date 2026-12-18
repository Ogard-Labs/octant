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
 * it. The placeholder is a hint: 4.5:1 to about 5:1 on its wash, at rest and
 * in focus. The faint ink measured 1.9:1 (dark) and 2.4:1 (light), and a
 * light float's meta ink (the text secondary, 7:1) read as a typed value
 * ("Untitled Project"), so in light a field keeps the page's muted ink
 * (`--oct-field-hint` in components.css, resolved on the root) in a dialog too.
 */
export const fieldHint = "placeholder:text-(--oct-field-hint,var(--octant-text-muted))";

/*
 * Every field, text area, search field and chooser shows its placeholder in
 * this one hint ink, framed or not: a search field once took the secondary ink
 * and a field a feature frames itself the faint one, so one empty field read
 * as typed and the next all but vanished (review, 2026-12-18).
 */
export const fieldPaint = `oct-field rounded-lg border ${fieldHint}`;
