import type { ReactNode } from "react";

/**
 * Where a new thread runs, leading the row under a start screen's box: the
 * thread kind, the Project, its branch and Environment, then "Create from…".
 * The model and the mode end the same row. "Create from…" follows the branch
 * because it too says what the thread starts from; at the row's far end it
 * stood against the model and read as a setting of the next message.
 */
export function ComposerStartTray(props: {
  readonly kind?: ReactNode;
  /** The Project chooser. Chat keeps its own folder control later in the row, so the slot stays empty there. */
  readonly project?: ReactNode;
  readonly branch?: ReactNode;
  readonly environment?: ReactNode;
  readonly createFrom?: ReactNode;
  /** Controls that stand just before "Create from…", such as the workspace choice. */
  readonly trailing?: ReactNode;
}) {
  const held = props.project === undefined || props.project === null;
  return (
    <div
      className="composer-tray composer-tray--start"
      aria-label="Where the thread runs"
      role="group"
    >
      <div className="composer-tray__leading">
        {props.kind}
        <div
          className="composer-tray__slot"
          data-held={held ? "true" : undefined}
          data-slot="project"
          {...(held ? { "aria-hidden": true } : {})}
        >
          {props.project}
        </div>
        {props.branch}
        {props.environment}
      </div>
      <div className="composer-tray__trailing">
        {props.trailing}
        {props.createFrom}
      </div>
    </div>
  );
}
