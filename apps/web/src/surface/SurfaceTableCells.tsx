import "../styles/surface-table.css";
import type { StatusPresentation } from "@octant/theme/status-presentation";
import type { ReactNode } from "react";
import { absoluteTimeFormatter, relativeTimeLabel } from "../lib/relativeTime";
import { StatusMark } from "../ui/StatusMark";

/**
 * The cells every page table shares, beside its own sheet: what leads a row,
 * its state, its age and an answer that is not there. A table draws these and
 * keeps only the columns that are its own.
 */

function withClass(base: string, className: string | undefined): string {
  return className === undefined ? base : `${base} ${className}`;
}

/**
 * What leads a row: the Project's mark, the provider's logo or the icon of its
 * kind, in one 20px column, so the names under one head start on one edge. It
 * is decoration; the row's words name what it shows.
 */
export function LeadingMark(props: { readonly children?: ReactNode; readonly className?: string }) {
  return (
    <span aria-hidden="true" className={withClass("surface-table__mark", props.className)}>
      {props.children}
    </span>
  );
}

/** A row's state: the shared table's glyph in its tone, and its word in the row's ink. */
export function StateCell(props: {
  readonly state: StatusPresentation;
  /** A quiet second line: what it waits for, or when it happened. */
  readonly note?: ReactNode;
  readonly id?: string;
  readonly className?: string;
}) {
  return (
    <span className={withClass("surface-table__state", props.className)} id={props.id}>
      <span className="surface-table__state-word">
        <StatusMark state={props.state} />
        <span>{props.state.label}</span>
      </span>
      {props.note === undefined ? null : (
        <span className="oct-meta surface-table__meta">{props.note}</span>
      )}
    </span>
  );
}

/** How long ago, with the exact time on hover: "4m ago". */
export function Age(props: { readonly at: string; readonly now: number }) {
  return (
    <time dateTime={props.at} title={absoluteTimeFormatter.format(new Date(props.at))}>
      {relativeTimeLabel(props.at, props.now)}
    </time>
  );
}

/** An {@link Age} as a table's cell. */
export function AgeCell(props: {
  readonly at: string;
  readonly now: number;
  /** What a screen reader hears before the age, where the row names its cells: "Edited". */
  readonly spoken?: string;
  readonly id?: string;
  readonly className?: string;
}) {
  return (
    <span className={withClass("surface-table__figure", props.className)} id={props.id}>
      {props.spoken === undefined ? null : (
        <>
          <span className="sr-only">{props.spoken}</span>{" "}
        </>
      )}
      <Age at={props.at} now={props.now} />
    </span>
  );
}

/** A cell with nothing to report: a dash in the meta ink, and the reason in words for a screen reader. */
export function EmptyCell(props: { readonly spoken: string }) {
  return (
    <>
      <span aria-hidden="true" className="oct-meta">
        —
      </span>
      <span className="sr-only">{props.spoken}</span>
    </>
  );
}
