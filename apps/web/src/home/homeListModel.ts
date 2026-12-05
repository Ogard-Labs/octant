import type { ReactNode } from "react";

/**
 * A row as Home's list reads build it, before a tile places it in a slot:
 * its glyph, its one title, the facts of its quiet line and where it stands.
 */

export type HomeListGlyph =
  | "pull-request"
  | "pull-request-draft"
  | "issue"
  | "thread"
  | "running"
  | "service"
  | "ask";

/** The glyph's colour: the semantic ink, never the only carrier of the state. */
export type HomeListTone = "neutral" | "positive" | "warning" | "negative" | "running";

export interface HomeListRow {
  /** Stable across reads, so a row keeps its slot when a read answers again. */
  readonly id: string;
  readonly glyph: HomeListGlyph;
  readonly tone: HomeListTone;
  /** The glyph's name for a screen reader, such as "Failing" or "Draft". */
  readonly label: string;
  readonly title: string;
  /** Facts for the one quiet line under the title, in order. */
  readonly meta: ReadonlyArray<string>;
  /** One word in a chip at the title's edge: where the row stands, such as "Failing" or "Waiting". */
  readonly trailing?: string;
  /** The row's moment, kept for the line's tooltip; the age is already in `meta`. */
  readonly at?: string;
  /** Absent for a row the host cannot open from here. */
  readonly onOpen?: () => void;
  /**
   * A row that answers where it stands (an approval with its buttons) draws
   * itself; the list only places it.
   */
  readonly custom?: ReactNode;
}

/** The facts line: present facts joined by a middle dot. */
export function homeListMetaLine(meta: ReadonlyArray<string>): string {
  return meta.filter((fact) => fact !== "").join(" · ");
}
