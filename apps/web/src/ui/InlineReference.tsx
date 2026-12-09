import type { ReactNode } from "react";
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
 * A reference's glyph and label. A pull request's state colours the glyph
 * through `pullRequestState`; the label stays in the ink.
 */
export function InlineReferenceFace(props: {
  readonly glyph: ReactNode;
  readonly label: ReactNode;
  readonly pullRequestState?: string;
  /** Words after the label in the meta ink, such as an issue's state. */
  readonly meta?: ReactNode;
}) {
  return (
    <>
      <span
        aria-hidden="true"
        className="inline-reference__glyph"
        data-pr-state={props.pullRequestState}
      >
        {props.glyph}
      </span>
      <span className="inline-reference__label">{props.label}</span>
      {props.meta === undefined ? null : (
        <span aria-hidden="true" className="inline-reference__meta">
          {props.meta}
        </span>
      )}
    </>
  );
}
