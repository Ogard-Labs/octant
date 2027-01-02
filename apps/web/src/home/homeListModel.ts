import type { StatusGlyph, StatusTone } from "@octant/theme/status-presentation";
import type { ReactNode } from "react";
import type { IconComponent } from "../ui/icons";

/**
 * A row as Home's list reads build it, before a section places it:
 * its glyph, its one title, the facts of its quiet line and where it stands.
 */

/**
 * The kind of thing a row is, for a row whose glyph names no state, or a
 * state's glyph from the shared presentation table.
 */
export type HomeListGlyph = "issue" | "thread" | "service" | "ask" | StatusGlyph;

/**
 * Where the row stands, in the shared table's tones: what waits on the
 * person is `held`, work under way is `progress`. Never the only carrier of
 * the state; the row's word says it too.
 */
export type HomeListTone = StatusTone;

/** A pull request's own state, which alone colours a pull request row's glyph. */
export type HomeListPullRequestState = "open" | "draft" | "merged" | "closed";
export type HomeListIssueState = "open" | "closed" | "completed" | "not-planned" | "unknown";
export type HomeListFact =
  | string
  | {
      readonly reference: string;
      readonly state: HomeListIssueState | HomeListPullRequestState;
      /** Joined straight to the number: a repository's name, or the state in words. */
      readonly prefix?: string;
    };

/** The Project a row is drawn with. */
export interface HomeRowProject {
  readonly id: string;
  readonly name: string;
}

/** A thread's Project as a row shows it: none for a thread outside every named Project. */
export function homeRowProject(
  projectId: string | undefined,
  names: ReadonlyMap<string, string>,
): HomeRowProject | undefined {
  const name = projectId === undefined ? undefined : names.get(projectId);
  return projectId === undefined || name === undefined ? undefined : { id: projectId, name };
}

export interface HomeListRow {
  /** Stable across reads, so a row keeps its slot when a read answers again. */
  readonly id: string;
  readonly glyph: HomeListGlyph;
  /** The glyph's own drawing, for an issue whose tracker tells more states apart. */
  readonly Icon?: IconComponent;
  readonly tone: HomeListTone;
  /**
   * A pull request row's own state. Its glyph is coloured by that alone; the
   * checks and the review are said in the row's word.
   */
  readonly pullRequestState?: HomeListPullRequestState;
  /** The glyph's name for a screen reader, such as "Failing" or "Draft". */
  readonly label: string;
  readonly title: string;
  /** The Project a thread row belongs to, whose mark the row draws; its name is also the first fact. */
  readonly project?: HomeRowProject | undefined;
  /** Facts for the one quiet line under the title, in order. */
  readonly meta: ReadonlyArray<HomeListFact>;
  /** What the thread does now, for the row's tooltip and for a screen reader; the line has no room for it. */
  readonly doing?: string;
  /** One word in a chip at the title's edge: where the row stands, such as "Failing" or "Waiting". */
  readonly trailing?: string;
  /** That chip's glyph, which carries its colour. */
  readonly trailingGlyph?: StatusGlyph;
  /** How long the row's work has run, at its end: "6m", spoken as "Working for 6m". */
  readonly since?: { readonly shown: string; readonly spoken: string };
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
export function homeListMetaLine(meta: ReadonlyArray<HomeListFact>): string {
  return meta
    .map((fact) => (typeof fact === "string" ? fact : `${fact.prefix ?? ""}${fact.reference}`))
    .filter(Boolean)
    .join(" · ");
}
