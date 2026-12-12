import { Check, Copy, Folder, GitBranch, TriangleAlert } from "../ui/icons";
import { OctantIconButton } from "../ui/base/OctantButton";
import { copyText } from "../transcript/TurnActionMenu";
import { EnvironmentCard, EnvironmentRow } from "./EnvironmentGroup";
import { EnvironmentContextSection } from "./EnvironmentContextSection";
import { DockModuleBoundary } from "../shell/DockModuleBoundary";
import { OutsideContentRow } from "../composer/OutsideContentNotice";
import { EnvironmentSuggestedTasks } from "../followUps/FollowUpSuggestionChips";
import type { EnvironmentCompactIdentity } from "@octant/contracts";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LocalServerGroupCounts } from "./localServerGroups";

export interface ThreadEnvironmentSummaryFacts {
  readonly identity: EnvironmentCompactIdentity;
  readonly branch?: string;
  /** The checkout's folder on disk, shown under the name. */
  readonly path?: string;
  /** What kind of checkout the branch is on: a worktree, the main checkout or a shared folder. */
  readonly checkout?: string;
  readonly changes?: "clean" | "dirty";
  readonly workingLocation?: string;
  readonly runningServerCount?: number;
  readonly runningServerCounts?: LocalServerGroupCounts;
}

export interface ThreadEnvironmentPanelProps {
  readonly summary: ThreadEnvironmentSummaryFacts;
  readonly mode?: "chat" | "work" | "code";
  readonly open: boolean;
  readonly active?: boolean;
  /**
   * The computer row: where the thread runs, and the one place it moves to
   * another of the person's computers. First row of the opening group.
   */
  readonly computer?: ReactNode;
  /**
   * Open in: the checkout in an application on this computer, under the
   * computer it runs on. Absent outside the desktop app or with none detected.
   */
  readonly openIn?: ReactNode;
  /**
   * The Project row's own action — the move dialog, when another Project
   * could take this thread. Absent, the row states the Project as a fact.
   */
  readonly projectAction?: (() => void) | undefined;
  /** Working folder and extra folders, directly under the Project folder row. */
  readonly whereExtras?: ReactNode;
  /**
   * What the branch row becomes when it has actions of its own (the branch
   * menu's trigger row). Absent, the branch is drawn as a fact row.
   */
  readonly branchRow?: ReactNode;
  /** Group 2 (Code): Changes. */
  readonly changes?: ReactNode;
  /** Group 3 (Code): Pull requests. */
  readonly pullRequests?: ReactNode;
  /** Session activity, including agents, routines and local servers. */
  readonly running?: ReactNode;
  /** Session details after the context meter (Sources, Chat facts, Usage). */
  readonly context?: ReactNode;
  /** Extra body content (kept for direct tests). */
  readonly children?: ReactNode;
}

/**
 * Routes the active pane's authoritative Environment into the floating
 * Environment card, laid out in work order: workspace, changes, pull
 * requests and session. Without a dock host the content renders in
 * place, which is how component tests and non-shell hosts see it.
 */
export function ThreadEnvironmentPanel(props: ThreadEnvironmentPanelProps) {
  const [dockHost, setDockHost] = useState<Element | null>(null);
  const active = props.active !== false;
  const shown = active && props.open;
  const facts = summaryFacts(props.summary);
  const headline = headlineFacts(props.summary);
  const sentence = [props.summary.identity.label, ...facts].join(" · ");

  // The dock host can mount after the panel opens, and the dock replaces it
  // whenever it re-keys the tool body — the tool tab and the pane's
  // Environment arrive on different renders. Follow whatever host the document
  // currently holds without re-rendering when the same element stays mounted.
  const knownHost = useRef<Element | null>(null);
  useEffect(() => {
    if (!shown) {
      knownHost.current = null;
      setDockHost(null);
      return;
    }
    const sync = () => {
      const next = document.querySelector("[data-octant-environment-dock]");
      if (knownHost.current === next) return;
      knownHost.current = next;
      setDockHost(next);
    };
    sync();
    // Skip pure transcript mutations when the dock host is already connected so
    // streamed markdown nodes do not scan document.body on every token.
    const observer = new MutationObserver((records) => {
      if (knownHost.current?.isConnected === true) {
        const outsideTranscript = records.some(
          (record) =>
            !(record.target instanceof Element) ||
            record.target.closest("[data-transcript-window]") === null,
        );
        if (!outsideTranscript) return;
      }
      sync();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [shown]);

  if (!shown) return null;
  const content = (
    <section
      aria-label="Environment details"
      className="thread-environment-dock"
      data-environment-status={props.summary.identity.status}
    >
      {/* The whole summary stays one sentence for assistive technology; the
          four plain groups below read in work order. */}
      <span className="visually-hidden">{sentence}</span>
      <div className="environment-list">
        <EnvironmentCard caption="Workspace" groupId="workspace">
          {props.computer}
          {props.openIn}
          <div className="environment-project">
            <EnvironmentRow
              icon={Folder}
              label={props.summary.identity.label}
              {...(props.projectAction === undefined ? {} : { onClick: props.projectAction })}
              path={headline.place}
              title={
                props.summary.path === undefined
                  ? sentence
                  : [sentence, props.summary.path].join(" · ")
              }
            />
            {props.summary.path ? (
              <CheckoutPathButton key={props.summary.path} path={props.summary.path} />
            ) : null}
          </div>
          {props.whereExtras}
          {headline.branch === undefined
            ? null
            : (props.branchRow ?? (
                <EnvironmentRow
                  detail={props.summary.checkout}
                  icon={GitBranch}
                  label={headline.branch}
                  title={headline.branch}
                />
              ))}
        </EnvironmentCard>
        {props.changes}
        {props.pullRequests}
        <EnvironmentCard caption="Session" groupId="session">
          {props.running}
          <EnvironmentSuggestedTasks />
          {props.children}
          <EnvironmentContextSection />
          {props.context}
          <OutsideContentRow />
        </EnvironmentCard>
      </div>
    </section>
  );
  const isolated = <DockModuleBoundary>{content}</DockModuleBoundary>;
  return dockHost === null ? isolated : createPortal(isolated, dockHost);
}

/** A sibling of the project trigger so copying never opens Move to Project. */
function CheckoutPathButton({ path }: { readonly path: string }) {
  const [copied, setCopied] = useState<boolean>();
  const Icon = copied === undefined ? Copy : copied ? Check : TriangleAlert;
  const message = copied === undefined ? "" : copied ? "Path copied" : "Could not copy path";
  return (
    <OctantIconButton
      label="Copy checkout path"
      onBlur={() => setCopied(undefined)}
      onClick={() => void copyText(path).then(setCopied)}
      title={message || `Copy checkout path · ${path}`}
    >
      <Icon aria-hidden="true" size={16} />
      <span className="sr-only" role="status">
        {message}
      </span>
    </OctantIconButton>
  );
}

/** Where the thread works, under its name: the branch, then the folder. */
function headlineFacts(summary: ThreadEnvironmentSummaryFacts): {
  readonly branch?: string;
  readonly place?: string;
} {
  const folder =
    summary.path !== undefined
      ? homeRelative(summary.path)
      : summary.identity.detail !== summary.identity.label
        ? summary.identity.detail
        : undefined;
  return {
    ...(summary.branch === undefined ? {} : { branch: summary.branch }),
    ...(folder === undefined ? {} : { place: folder }),
  };
}

/**
 * A home-directory path read from its home: the account folder repeats on
 * every row and pushed the part that tells two checkouts apart out of a
 * 320px dock.
 */
function homeRelative(path: string): string {
  return path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
}

function summaryFacts(summary: ThreadEnvironmentSummaryFacts): ReadonlyArray<string> {
  const facts: string[] = [];
  if (summary.branch !== undefined) facts.push(summary.branch);
  // The detail is the folder; when a Project is named after its folder the
  // line read "octant · octant", so the repeat is dropped.
  else if (summary.identity.detail !== summary.identity.label) facts.push(summary.identity.detail);
  if (summary.changes !== undefined) facts.push(summary.changes === "dirty" ? "Dirty" : "Clean");
  // "." is the repository root: saying so adds nothing to the identity line.
  if (summary.workingLocation !== undefined && summary.workingLocation !== ".") {
    facts.push(summary.workingLocation);
  }
  if (summary.runningServerCounts !== undefined) {
    facts.push(runningServerSummaryLabel(summary.runningServerCounts));
  } else if (summary.runningServerCount !== undefined) {
    facts.push(runningServerLabel(summary.runningServerCount));
  }
  return facts;
}

export function runningServerLabel(count: number): string {
  return count === 1 ? "1 server" : `${String(count)} servers`;
}

export function runningServerSummaryLabel(counts: LocalServerGroupCounts): string {
  const currentLabel = `${String(counts.currentCheckout)} ${
    counts.currentCheckout === 1 ? "server" : "servers"
  } in this checkout`;
  const otherLabel = `${String(counts.other)} ${counts.other === 1 ? "server" : "servers"} elsewhere`;
  return `${currentLabel} · ${otherLabel}`;
}
