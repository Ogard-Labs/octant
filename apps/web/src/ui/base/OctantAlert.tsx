import { CircleAlert, Info, StateFailed, StateFinished } from "../icons";
import type { ReactNode } from "react";
import { cn } from "../shadcn/utils";
import { OctantButton } from "./OctantButton";

export interface OctantAlertProps {
  readonly children: ReactNode;
  readonly title?: string;
  readonly action?: ReactNode;
  /**
   * Draws the standard Retry button. Give it where asking again is the remedy
   * and no button beside the notice does that already; the words then name what
   * failed and leave "try again" to the button.
   */
  readonly onRetry?: (() => void) | undefined;
  /** The retry, or what it would run into, is already under way. */
  readonly retryDisabled?: boolean;
  /**
   * What the notice means: `danger` when something the person asked for or was
   * using failed, `warning` when something needs their attention first,
   * `success` when it worked, `neutral` for a fact.
   */
  readonly tone?: "neutral" | "accent" | "success" | "warning" | "danger";
  /** "note" for a remark on what stands beside it, which nothing has to announce. */
  readonly role?: "alert" | "status" | "note";
  /**
   * Both are a line: the tone's mark, the words and an action, with no fill, no
   * outline and no card. "card" stands among a page's own parts, "row" at a
   * panel's inset, in the quieter ink.
   */
  readonly layout?: "card" | "row";
  readonly className?: string;
  readonly id?: string;
  /** Names the alert for assistive technology when its words alone do not. */
  readonly label?: string;
  readonly testId?: string;
}

/**
 * The mark a tone is told by: finished and failed wear the dots their state
 * wears in every list. Its shape says the tone as much as its ink does, so the
 * colour is never the only signal.
 */
export function OctantToneIcon(props: {
  readonly tone: NonNullable<OctantAlertProps["tone"]>;
  readonly className?: string;
}) {
  const Icon =
    props.tone === "success"
      ? StateFinished
      : props.tone === "danger"
        ? StateFailed
        : props.tone === "warning"
          ? CircleAlert
          : Info;
  return (
    <Icon
      aria-hidden="true"
      size={16}
      {...(props.className === undefined ? {} : { className: props.className })}
    />
  );
}

export function OctantAlert({
  children,
  title,
  action,
  onRetry,
  retryDisabled,
  tone = "neutral",
  role = tone === "warning" || tone === "danger" ? "alert" : "status",
  layout = "card",
  className,
  id,
  label,
  testId,
}: OctantAlertProps) {
  return (
    <div
      className={cn("callout", layout === "row" ? "callout--row" : "octant-card", className)}
      data-tone={tone}
      {...(id === undefined ? {} : { id })}
      {...(label === undefined ? {} : { "aria-label": label })}
      {...(testId === undefined ? {} : { "data-testid": testId })}
      role={role}
    >
      <OctantToneIcon tone={tone} />
      <div className="callout__body">
        {title === undefined ? null : <p className="callout-title">{title}</p>}
        {children}
      </div>
      {action === undefined && onRetry === undefined ? null : (
        <div className="callout__actions">
          {onRetry === undefined ? null : (
            <OctantButton
              disabled={retryDisabled === true}
              onClick={() => onRetry()}
              size="sm"
              type="button"
              variant="secondary"
            >
              Retry
            </OctantButton>
          )}
          {action}
        </div>
      )}
    </div>
  );
}
