import type { ReactNode, Ref } from "react";
import "../styles/tool-parts.css";

/**
 * A side panel tool's one bar: what is true now in the strong ink, one quiet
 * fact after it, and the tool's own actions at the end. Tasks, Tests, Run and
 * debug and Vitals all start this way, so a person reads one panel.
 */
export function ToolHead(props: {
  readonly title: ReactNode;
  readonly note?: ReactNode;
  /** `held` for a tool that waits on the person, as a paused program does. */
  readonly noteTone?: "held";
  /** What stands before the words, such as how far a list has come. */
  readonly lead?: ReactNode;
  readonly actions?: ReactNode;
  /** The words announce themselves as they change. */
  readonly live?: boolean;
  /** Takes focus when the control the head replaced had it. */
  readonly titleRef?: Ref<HTMLParagraphElement>;
}) {
  return (
    <header className="tool-head">
      {props.lead}
      <div className="tool-head__words" {...(props.live === true ? { role: "status" } : {})}>
        <p className="tool-head__title" ref={props.titleRef} tabIndex={-1}>
          {props.title}
        </p>
        {props.note === undefined ? null : (
          <p className="tool-head__note" data-tone={props.noteTone}>
            {props.note}
          </p>
        )}
      </div>
      {props.actions === undefined ? null : (
        <div className="tool-head__actions">{props.actions}</div>
      )}
    </header>
  );
}

/** One named part of a side panel tool, with how many it holds after its name. */
export function ToolPart(props: {
  readonly label: string;
  readonly count?: number;
  readonly actions?: ReactNode;
  readonly className?: string;
  /** Names the part's heading, for a list inside that is labelled by it. */
  readonly headingId?: string;
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly children?: ReactNode;
}) {
  return (
    <section
      aria-label={props.label}
      className={props.className === undefined ? "tool-part" : `tool-part ${props.className}`}
    >
      <div className="tool-part__head">
        <h3 className="tool-part__name" id={props.headingId} ref={props.headingRef} tabIndex={-1}>
          {props.label}
        </h3>
        {props.count === undefined ? null : <span className="tool-part__count">{props.count}</span>}
        {props.actions === undefined ? null : (
          <div className="tool-part__actions">{props.actions}</div>
        )}
      </div>
      {props.children}
    </section>
  );
}
