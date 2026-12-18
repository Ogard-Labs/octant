import { useMinuteTick } from "../polling/useMinuteTick";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { RefreshCw, TriangleAlert } from "../ui/icons";

/**
 * "Showing what was loaded 12 minutes ago": said under a failure whenever the
 * rows below it are from an earlier read, so they are not taken for current.
 */
export function loadedAgoCopy(at: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return "Showing what was loaded a moment ago.";
  if (minutes < 60)
    return `Showing what was loaded ${String(minutes)} minute${minutes === 1 ? "" : "s"} ago.`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24)
    return `Showing what was loaded ${String(hours)} hour${hours === 1 ? "" : "s"} ago.`;
  const days = Math.floor(hours / 24);
  return `Showing what was loaded ${String(days)} day${days === 1 ? "" : "s"} ago.`;
}

/**
 * The one notice an issue list shows when it cannot be read, the same on
 * GitHub and Linear: the warning mark at the start, a heading, the reason and
 * Retry in the outline look every Retry beside a failure wears. Over rows from
 * an earlier read it is two lines across the whole column instead: the heading
 * after the mark with Retry at its end (the reason is its tooltip and is read
 * aloud), then how old the rows are on a line of its own.
 * Laid out as the card, its words stood in the column's narrow middle beside
 * the mark's own column and wrapped to four lines above the rows.
 */
export function IssueListNotice(props: {
  readonly message: string;
  readonly onRetry: () => void;
  readonly busy?: boolean | undefined;
  readonly title?: string | undefined;
  /** When the rows still listed under the notice were read. */
  readonly loadedAt?: number | undefined;
  readonly role?: "alert" | "status";
}) {
  const now = useMinuteTick();
  // A failure is announced at once; a notice over rows that are still listed
  // is a polite status.
  const role = props.role ?? "alert";
  const title = props.title ?? "Issues unavailable";
  const retry = (
    <OctantButton disabled={props.busy} onClick={props.onRetry} type="button" variant="outline">
      <RefreshCw aria-hidden="true" size={16} />
      <span>Retry</span>
    </OctantButton>
  );
  if (props.loadedAt !== undefined) {
    return (
      <div
        aria-label={title}
        className="issue-list-notice issue-list-notice--over-rows"
        role={role}
      >
        <p className="issue-list-notice__reason">
          <TriangleAlert aria-hidden="true" size={16} />
          <span title={props.message}>
            {title}
            <span className="sr-only">. {props.message}</span>
          </span>
          {retry}
        </p>
        <p className="issue-list-notice__age">{loadedAgoCopy(props.loadedAt, now.getTime())}</p>
      </div>
    );
  }
  return (
    <OctantEmpty
      action={retry}
      className="shell-state outline-0 issue-list-notice"
      icon={<TriangleAlert aria-hidden="true" size={16} />}
      message={props.message}
      role={role}
      title={title}
    />
  );
}
