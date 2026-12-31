import type { ReactNode } from "react";
import "../styles/artifact-parts.css";

/**
 * What an artifact's panels are built from: a named part, a line that says one
 * thing with what can be done about it at its end, and a field with its name at
 * the leading edge. Share, Export, Page setup and the rest are these three, so
 * their names, their values and their buttons stand on the same edges.
 */
export function ArtifactPart(props: {
  readonly title: string;
  readonly headingId?: string;
  /** What the part is, in one line under its name. */
  readonly note?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <section
      {...(props.headingId === undefined
        ? { "aria-label": props.title }
        : { "aria-labelledby": props.headingId })}
      className="artifact-part"
    >
      <h3 className="artifact-part__title" id={props.headingId}>
        {props.title}
      </h3>
      {props.note === undefined ? null : <p className="artifact-part__note">{props.note}</p>}
      {props.children}
    </section>
  );
}

/** One thing a panel names, a quiet line under it, and its buttons at the end. */
export function ArtifactLine(props: {
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  /** The buttons are words alone, so their words end on the panel's edge. */
  readonly quiet?: boolean;
  readonly children?: ReactNode;
}) {
  return (
    <div className="artifact-line" data-quiet={props.quiet === true ? "true" : undefined}>
      <div className="artifact-line__words">
        <span className="artifact-line__title">{props.title}</span>
        {props.detail === undefined ? null : (
          <span className="artifact-line__detail">{props.detail}</span>
        )}
      </div>
      {props.children === undefined || props.children === null ? null : (
        <div className="artifact-line__actions">{props.children}</div>
      )}
    </div>
  );
}

/** A form's one answer: its name, and the control beside it. */
export function ArtifactField(props: {
  readonly label: ReactNode;
  /** The control the name belongs to. */
  readonly htmlFor?: string;
  /** The name's own id, for a choice of several buttons that is named by it. */
  readonly labelId?: string;
  /** Said under the control: what it takes, or what it does. */
  readonly note?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="artifact-field">
      {props.htmlFor === undefined ? (
        <span className="artifact-field__label" id={props.labelId}>
          {props.label}
        </span>
      ) : (
        <label className="artifact-field__label" htmlFor={props.htmlFor} id={props.labelId}>
          {props.label}
        </label>
      )}
      <div className="artifact-field__control">
        {props.children}
        {props.note === undefined ? null : <p className="artifact-field__note">{props.note}</p>}
      </div>
    </div>
  );
}
