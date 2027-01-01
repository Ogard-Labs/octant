import { useId, type ReactNode } from "react";

/**
 * A device pane's state on the stage (setup checks, a device to pick, a
 * desktop that cannot start) as the panel's tool state: its title with any
 * status mark beside it, its body, and its answers, centred on the panel's own
 * ground. Its tab already draws the tool's mark.
 */
export function DeviceCard(props: {
  readonly title: string;
  /** Beside the title: a spinner while busy, an info mark. */
  readonly marks?: ReactNode;
  readonly children?: ReactNode;
  readonly actions?: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="device-card">
      <header className="device-card__head">
        <h2 className="device-card__title" id={headingId}>
          {props.title}
        </h2>
        {props.marks}
      </header>
      {props.children === undefined ? null : (
        <div className="device-card__body">{props.children}</div>
      )}
      {props.actions === undefined ? null : (
        <footer className="device-card__actions">{props.actions}</footer>
      )}
    </section>
  );
}
