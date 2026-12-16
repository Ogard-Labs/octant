import type { ReactNode } from "react";
import type { ForgeState } from "./forgeState";
import "./inline-reference.css";

/** A hyperlink in reading text: a reply, a description, a comment, a document. */
export const READING_LINK_CLASS = "reading-link";

/**
 * A pull request, an issue or a thread named in reading text. Each kind keeps
 * its own card and click; this class and `InlineReferenceFace` are how all of
 * them are drawn, so the kinds cannot drift into boxes of their own again.
 */
export const INLINE_REFERENCE_CLASS = "inline-reference";

/**
 * A forge reference keeps its lifecycle colour across the glyph, identifier
 * and state word. A thread reference still supplies its own Project mark.
 */
export function InlineReferenceFace(props: {
  readonly glyph: ReactNode;
  readonly label: ReactNode;
  readonly forgeState?: ForgeState;
  /** Words after the label, such as an issue's state. */
  readonly meta?: ReactNode;
}) {
  return (
    <>
      <span
        aria-hidden="true"
        className="inline-reference__glyph"
        data-forge-state={props.forgeState}
      >
        {props.glyph}
      </span>
      <span className="inline-reference__label" data-forge-state={props.forgeState}>
        {props.label}
      </span>
      {props.meta === undefined ? null : (
        <span
          aria-hidden="true"
          className="inline-reference__meta"
          data-forge-state={props.forgeState}
        >
          {props.meta}
        </span>
      )}
    </>
  );
}
