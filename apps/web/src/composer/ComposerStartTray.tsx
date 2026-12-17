import type { ReactNode } from "react";

/**
 * Keep the destination together above the prompt, with optional setup
 * controls at the other end of the strip.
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
        {props.environment}
        {props.branch}
      </div>
      <div className="composer-tray__trailing">
        {props.trailing}
        {props.createFrom}
      </div>
    </div>
  );
}
