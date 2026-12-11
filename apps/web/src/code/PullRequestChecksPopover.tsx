import "./pull-request-checks-popover.css";
import { useContext, useId, useState, type ReactNode } from "react";
import type {
  PullRequestCheckCounts,
  PullRequestCheckItem,
  PullRequestCheckState,
} from "@octant/contracts";
import { MarkdownLinkActionsContext } from "../markdown/markdownLinkActions";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantPopover } from "../ui/base/OctantPopover";
import { OctantSpinner } from "../ui/base/OctantSpinner";
import { Circle, CircleCheck, CircleDot, CircleSlash, CircleX } from "../ui/icons";
import { safeGithubUrl } from "./ProjectPullRequestSupport";

const CHECK_PRIORITY: Readonly<Record<PullRequestCheckState, number>> = {
  failure: 0,
  pending: 1,
  unknown: 2,
  neutral: 3,
  success: 4,
};

const CHECK_STATE_WORD: Readonly<Record<PullRequestCheckState, string>> = {
  failure: "Failed",
  pending: "Running",
  success: "Passed",
  neutral: "Skipped",
  unknown: "Unknown",
};

const MAX_COLLAPSED_ACTIVE = 8;
const MAX_COLLAPSED_SETTLED = 6;

export interface PullRequestChecksDescription {
  readonly heading: string;
  readonly summary: string;
  readonly pillLabel: string;
  readonly tone: "negative" | "progress" | "positive" | "neutral";
  readonly triggerState: PullRequestCheckState;
  readonly sorted: ReadonlyArray<PullRequestCheckItem>;
  readonly collapsed: ReadonlyArray<PullRequestCheckItem>;
  readonly hiddenCount: number;
  readonly total: number;
  readonly truncated: boolean;
}

export interface PullRequestChecksDescriptionOptions {
  readonly checkCounts?: PullRequestCheckCounts | undefined;
  readonly totalCount?: number | undefined;
  readonly truncated?: boolean | undefined;
}

/**
 * Pure summary & priority ordering for a pull request's check runs:
 * failing checks first, then running checks, then settled ones. When active
 * checks exist alongside completed ones, the collapsed list focuses on the
 * active runs so a reader sees what is blocking or still in flight first.
 */
export function describePullRequestChecks(
  checks: ReadonlyArray<PullRequestCheckItem>,
  options?: number | PullRequestChecksDescriptionOptions,
): PullRequestChecksDescription {
  const opts = typeof options === "number" ? { totalCount: options } : options;
  const sorted = [...checks].sort((left, right) => {
    const byState = CHECK_PRIORITY[left.state] - CHECK_PRIORITY[right.state];
    return byState !== 0 ? byState : left.name.localeCompare(right.name);
  });
  const countedTotal = opts?.checkCounts?.total ?? opts?.totalCount;
  const countedPassed = opts?.checkCounts?.passed;
  const total = Math.max(sorted.length, countedTotal ?? 0);
  const truncated = opts?.truncated === true || (countedTotal ?? 0) > sorted.length;
  let failed = 0;
  let running = 0;
  let passed = 0;
  let skipped = 0;
  for (const check of sorted) {
    if (check.state === "failure") failed += 1;
    else if (check.state === "pending") running += 1;
    else if (check.state === "success") passed += 1;
    else if (check.state === "neutral") skipped += 1;
  }

  // The server priority-sorts the full rollup (failure, pending, unknown,
  // neutral, success) before capping `checkRuns`. When the list is truncated,
  // a state's count is exact unless that state reaches the end of the slice.
  const failedTruncated = truncated && failed === sorted.length;
  const runningTruncated = truncated && failed + running === sorted.length;
  const skippedTruncated = truncated && failed === 0 && running === 0 && skipped === sorted.length;
  const denominator =
    countedTotal !== undefined ? Math.max(failed + running + passed, countedTotal) : sorted.length;

  let heading: string;
  let summary: string;
  let pillLabel: string;
  let tone: PullRequestChecksDescription["tone"];
  let triggerState: PullRequestCheckState;
  if (failed > 0) {
    const failedCount = failedTruncated ? `${String(failed)}+` : String(failed);
    const runningCount = runningTruncated ? `${String(running)}+` : String(running);
    heading = "Some checks were not successful";
    summary =
      running > 0
        ? `${failedCount} failing · ${runningCount} of ${String(denominator)} running`
        : `${failedCount} of ${String(denominator)} failing`;
    pillLabel = `${failedCount} failing`;
    tone = "negative";
    triggerState = "failure";
  } else if (running > 0) {
    const runningCount = runningTruncated ? `${String(running)}+` : String(running);
    heading = "Some checks haven't completed yet";
    summary = `${runningCount} of ${String(denominator)} running`;
    pillLabel = `${runningCount} running`;
    tone = "progress";
    triggerState = "pending";
  } else if (
    sorted.length > 0 &&
    sorted.every((check) => check.state === "success" || check.state === "neutral")
  ) {
    heading = "All checks have passed";
    const effectivePassed = countedPassed !== undefined ? Math.max(passed, countedPassed) : passed;
    if (skipped > 0) {
      const skippedCount = skippedTruncated ? `${String(skipped)}+` : String(skipped);
      if (effectivePassed === 0 && truncated && countedPassed === undefined) {
        summary = `${skippedCount} skipped`;
      } else {
        const passedCount =
          truncated && countedPassed === undefined
            ? `${String(effectivePassed)}+`
            : String(effectivePassed);
        summary = `${passedCount} passed · ${skippedCount} skipped`;
      }
    } else {
      // Every higher-priority state sorts before `success`, so an all-success
      // slice means all `denominator` counted checks passed.
      summary = `${String(truncated ? Math.max(effectivePassed, denominator) : effectivePassed)} of ${String(denominator)} passed`;
    }
    pillLabel = "Checks passed";
    tone = "positive";
    triggerState = "success";
  } else {
    heading = "Checks";
    summary =
      truncated && (countedTotal ?? 0) <= sorted.length
        ? `${String(total)}+ checks`
        : total === 1
          ? "1 check"
          : `${String(total)} checks`;
    pillLabel = summary;
    tone = "neutral";
    triggerState = "neutral";
  }

  const active = sorted.filter((check) => check.state === "failure" || check.state === "pending");
  const collapsed =
    active.length > 0
      ? active.slice(0, MAX_COLLAPSED_ACTIVE)
      : sorted.slice(0, MAX_COLLAPSED_SETTLED);

  return {
    heading,
    summary,
    pillLabel,
    tone,
    triggerState,
    sorted,
    collapsed,
    hiddenCount: Math.max(0, sorted.length - collapsed.length),
    total,
    truncated,
  };
}

export function PullRequestCheckStatusIcon(props: {
  readonly state: PullRequestCheckState;
  readonly size?: 12 | 16;
}) {
  const size = props.size ?? 16;
  if (props.state === "failure") {
    return (
      <CircleX
        aria-hidden="true"
        className="pr-checks-popover__icon"
        data-state="failure"
        size={size}
      />
    );
  }
  if (props.state === "pending") {
    if (size === 12) {
      return (
        <CircleDot
          aria-hidden="true"
          className="pr-checks-popover__icon"
          data-state="pending"
          size={12}
        />
      );
    }
    return (
      <OctantSpinner
        className="pr-checks-popover__icon pr-checks-popover__icon--pending"
        size={16}
      />
    );
  }
  if (props.state === "success") {
    return (
      <CircleCheck
        aria-hidden="true"
        className="pr-checks-popover__icon"
        data-state="success"
        size={size}
      />
    );
  }
  if (size === 12) {
    return (
      <Circle
        aria-hidden="true"
        className="pr-checks-popover__icon"
        data-state="neutral"
        size={12}
      />
    );
  }
  return (
    <CircleSlash
      aria-hidden="true"
      className="pr-checks-popover__icon"
      data-state="neutral"
      size={16}
    />
  );
}

/**
 * External "Details" action for a single check run. Routes through the desktop
 * bridge when available so clicking opens the run in the system browser under
 * renderer navigation guards, and falls back to an external anchor elsewhere.
 */
export function PullRequestCheckDetailsLink(props: {
  readonly check: PullRequestCheckItem;
  readonly onOpenExternal?: ((url: string) => void) | undefined;
}) {
  const linkActions = useContext(MarkdownLinkActionsContext);
  const url =
    props.check.detailsUrl === undefined ? undefined : safeGithubUrl(props.check.detailsUrl);
  if (url === undefined) return null;
  const openExternal = props.onOpenExternal ?? linkActions?.openExternal;
  const label = `Details for ${props.check.name}`;
  if (openExternal !== undefined) {
    return (
      <OctantButton
        aria-label={label}
        className="pr-checks-popover__details"
        onClick={() => openExternal(url)}
        size="sm"
        type="button"
        variant="bare"
      >
        Details
      </OctantButton>
    );
  }
  return (
    <a
      aria-label={label}
      className="pr-checks-popover__details"
      href={url}
      rel="noreferrer"
      target="_blank"
    >
      Details
    </a>
  );
}

export interface PullRequestChecksPopoverProps {
  readonly checks: ReadonlyArray<PullRequestCheckItem>;
  /** Counted checks (`passed`/`total`) from the full rollup when available. */
  readonly checkCounts?: PullRequestCheckCounts | undefined;
  /** Total counted checks when the list may have been bounded above `checks.length`. */
  readonly totalCount?: number | undefined;
  /** True when the host capped `checks` from a larger rollup (including skipped/unknown runs). */
  readonly truncated?: boolean | undefined;
  readonly stale?: boolean | undefined;
  /** Pull request checks URL (`…/pull/N/checks`), offered when more checks exist on GitHub. */
  readonly allChecksUrl?: string | undefined;
  readonly onOpenExternal?: ((url: string) => void) | undefined;
  readonly trigger: ReactNode;
  readonly triggerLabel: string;
  readonly triggerClassName?: string | undefined;
  readonly triggerVariant?: "ghost" | "outline" | undefined;
  readonly triggerDataAttributes?: Readonly<Record<`data-${string}`, string | boolean>> | undefined;
  readonly align?: "start" | "center" | "end" | undefined;
  readonly side?: "top" | "bottom" | "inline-end" | undefined;
}

/**
 * Clickable pull-request checks summary popover: shows the rollup verdict,
 * failing and running checks first with per-check Details links, and a Show
 * all toggle to inspect every check run without leaving the current pane.
 */
export function PullRequestChecksPopover(props: PullRequestChecksPopoverProps) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const headingId = useId();
  const linkActions = useContext(MarkdownLinkActionsContext);
  const info = describePullRequestChecks(props.checks, {
    checkCounts: props.checkCounts,
    totalCount: props.totalCount,
    truncated: props.truncated,
  });
  const visible = expanded ? info.sorted : info.collapsed;
  const externalOpener = props.onOpenExternal ?? linkActions?.openExternal;
  const safeAllUrl =
    props.allChecksUrl === undefined ? undefined : safeGithubUrl(props.allChecksUrl);
  const truncatedOnHost = info.truncated;

  return (
    <OctantPopover
      align={props.align ?? "end"}
      className="pr-checks-popover"
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setExpanded(false);
      }}
      open={open}
      side={props.side ?? "bottom"}
      titledBy={headingId}
      trigger={props.trigger}
      triggerLabel={props.triggerLabel}
      {...(props.triggerClassName === undefined
        ? {}
        : { triggerClassName: props.triggerClassName })}
      {...(props.triggerVariant === undefined ? {} : { triggerVariant: props.triggerVariant })}
      {...(props.triggerDataAttributes === undefined
        ? {}
        : { triggerDataAttributes: props.triggerDataAttributes })}
    >
      <div className="pr-checks-popover__body">
        <header className="pr-checks-popover__head">
          <h3 className="pr-checks-popover__title" id={headingId}>
            {info.heading}
          </h3>
          <p className="pr-checks-popover__summary">
            {info.summary}
            {props.stale === true ? " · Stale" : null}
          </p>
        </header>
        {visible.length === 0 ? (
          <p className="pr-checks-popover__empty">No checks observed.</p>
        ) : (
          <ul className="pr-checks-popover__list" data-expanded={expanded ? "true" : "false"}>
            {visible.map((check, index) => (
              <li className="pr-checks-popover__row" key={`${check.name}-${String(index)}`}>
                <PullRequestCheckStatusIcon size={16} state={check.state} />
                <span className="pr-checks-popover__name" title={check.name}>
                  {check.name}
                </span>
                <span className="pr-checks-popover__state" data-state={check.state}>
                  {CHECK_STATE_WORD[check.state]}
                </span>
                <PullRequestCheckDetailsLink check={check} onOpenExternal={props.onOpenExternal} />
              </li>
            ))}
          </ul>
        )}
        {info.hiddenCount > 0 || (truncatedOnHost && safeAllUrl !== undefined) ? (
          <footer className="pr-checks-popover__footer">
            {info.hiddenCount > 0 ? (
              <OctantButton
                aria-expanded={expanded}
                className="pr-checks-popover__toggle"
                onClick={() => setExpanded((current) => !current)}
                size="sm"
                type="button"
                variant="bare"
              >
                {expanded ? "Show fewer" : "Show all"}
              </OctantButton>
            ) : (
              <span />
            )}
            {truncatedOnHost && safeAllUrl !== undefined ? (
              externalOpener !== undefined ? (
                <OctantButton
                  className="pr-checks-popover__details"
                  onClick={() => externalOpener(safeAllUrl)}
                  size="sm"
                  type="button"
                  variant="bare"
                >
                  View all on GitHub
                </OctantButton>
              ) : (
                <a
                  className="pr-checks-popover__details"
                  href={safeAllUrl}
                  rel="noreferrer"
                  target="_blank"
                >
                  View all on GitHub
                </a>
              )
            ) : null}
          </footer>
        ) : null}
      </div>
    </OctantPopover>
  );
}
