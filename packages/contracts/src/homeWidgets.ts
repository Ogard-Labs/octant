import { Schema } from "effect";

/**
 * A Home widget's size on the board: Small is one column by one row, Wide two
 * columns by one row, and Large two columns by two rows.
 *
 * The three sizes are fixed for this wire version. A client refuses a known
 * settings field whose value is out of range, and with it the whole settings
 * answer, so a fourth size written here would leave every client built before
 * it without its settings. A new size needs a new field beside `size`.
 */
export const HomeWidgetSize = Schema.Literals(["small", "wide", "large"]);
export type HomeWidgetSize = typeof HomeWidgetSize.Type;

/**
 * A Home widget. An open vocabulary on purpose, like a start-screen card's
 * id: Octant's widgets have bare ids (`needs-you`), a plugin's name its
 * package and component (`plugin:<packageId>:<componentId>`), and the renderer
 * decides which exist. A client ignores a settings field it does not know but
 * refuses a known one whose value is out of range, so a pattern closed now and
 * widened later for a new form of id would make every client built before
 * then refuse the whole settings answer.
 *
 * What the pattern does bound is fixed for this wire version: at most three
 * `:`-separated segments and 128 characters. Widening either needs a new
 * field, not a looser pattern here.
 */
export const HomeWidgetId = Schema.String.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^[a-z][a-z0-9-]*(?::[0-9A-Za-z-]+){0,2}$/),
);
export type HomeWidgetId = typeof HomeWidgetId.Type;
