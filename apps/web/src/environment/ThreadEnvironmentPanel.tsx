import "../styles/environment-details.css";
import { Check, Copy, Folder, GitBranch, TriangleAlert } from "../ui/icons";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { OctantIconButton } from "../ui/base/OctantButton";
import { copyText } from "../transcript/TurnActionMenu";
import { EnvironmentCard, EnvironmentGroup, EnvironmentRow } from "./EnvironmentGroup";
import { EnvironmentContextSection } from "./EnvironmentContextSection";
import { DockModuleBoundary } from "../shell/DockModuleBoundary";
import { OutsideContentRow } from "../composer/OutsideContentNotice";
import { EnvironmentSuggestedTasks } from "../followUps/FollowUpSuggestionChips";
import type { EnvironmentCompactIdentity } from "@octant/contracts";
import type { ReactNode } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LocalServerGroupCounts } from "./localServerGroups";

export interface ThreadEnvironmentSummaryFacts {
  readonly identity: EnvironmentCompactIdentity;
  readonly branch?: string;
  /** The checkout's folder on disk, available from the Project row. */
  readonly path?: string;
  /** The main checkout or a separate worktree, independent of the command directory. */
  readonly checkout?: string;
  readonly changes?: "clean" | "dirty";
  readonly workingLocation?: string;
  readonly runningServerCount?: number;
  readonly runningServerCounts?: LocalServerGroupCounts;
  /** Pull requests linked to this thread, where the thread reads them. */
  readonly pullRequests?: number;
}

export interface ThreadEnvironmentPanelProps {
  readonly summary: ThreadEnvironmentSummaryFacts;
  readonly mode?: "chat" | "work" | "code";
  readonly open: boolean;
  readonly active?: boolean;
  /**
   * The thread this panel describes, as the context meter names its subject
   * (`code-thread:<id>`). With it the Session rows stay the same when a surface
   * without a composer, such as Git, stands in the thread's place.
   */
  readonly contextSubjectKey?: string;
  /**
   * The computer row: where the thread runs, and the one place it moves to
   * another of the person's computers.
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
  /** Working folder, checkout details and extra folders. */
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
  /** Session activity, including agents and local servers. */
  readonly running?: ReactNode;
  /** Session details after the context meter (Sources, Chat facts, Usage). */
  readonly context?: ReactNode;
  /** Extra body content (kept for direct tests). */
  readonly children?: ReactNode;
}

/**
 * How long the panel waits for the next dock host before it renders in place.
 * Rendered in place between two hosts, its content was mounted twice and
 * Share with visitor closed; a quarter of a second is past any swap and short
 * enough that a panel left with no host is not missed.
 */
const NEXT_DOCK_HOST_WAIT_MS = 250;

/**
 * Routes the active pane's authoritative Environment into the floating
 * Environment card, laid out in work order: workspace, changes, pull
 * requests and session. Without a dock host the content renders in
 * place, which is how component tests and non-shell hosts see it; when the
 * host it stood in goes away, it waits a moment for the next host first.
 */
export function ThreadEnvironmentPanel(props: ThreadEnvironmentPanelProps) {
  const [dockHost, setDockHost] = useState<Element | null>(null);
  // Held here, not in the fold: a re-read of the checkout drops the branch for
  // a moment, and the fold must come back as the person left it.
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const active = props.active !== false;
  const shown = active && props.open;
  const facts = summaryFacts(props.summary);
  const { branch, identity, path } = props.summary;
  const sentence = [props.summary.identity.label, ...facts].join(" · ");

  // The dock host can mount after the panel opens, and the dock replaces it
  // whenever it re-keys the tool body — the tool tab and the pane's
  // Environment arrive on different renders. Follow whatever host the document
  // currently holds without re-rendering when the same element stays mounted.
  const knownHost = useRef<Element | null>(null);
  // While a host is known, the panel renders into one container of its own
  // that moves from host to host. Portalled straight into each host, a
  // narrowed window (which floats the Environment in another host) remounted
  // everything in it, and Share with visitor closed under the person, its new
  // link lost.
  const [mount] = useState(() => document.createElement("div"));
  const [docked, setDocked] = useState(false);
  useLayoutEffect(() => {
    mount.style.display = "contents";
    dockHost?.append(mount);
  }, [dockHost, mount]);
  useEffect(() => () => mount.remove(), [mount]);
  useEffect(() => {
    if (!shown) {
      knownHost.current = null;
      setDockHost(null);
      setDocked(false);
      return;
    }
    let undock = 0;
    const sync = () => {
      const next = document.querySelector("[data-octant-environment-dock]");
      if (knownHost.current === next) return;
      knownHost.current = next;
      setDockHost(next);
      window.clearTimeout(undock);
      if (next !== null) {
        setDocked(true);
        return;
      }
      // A host swapped in two steps leaves none for a moment, and the next one
      // can be several frames away (its module loads on its own), so the
      // content waits for it; with still none it renders in place.
      undock = window.setTimeout(() => {
        if (knownHost.current === null) setDocked(false);
      }, NEXT_DOCK_HOST_WAIT_MS);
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
    return () => {
      observer.disconnect();
      window.clearTimeout(undock);
    };
  }, [shown]);

  if (!shown) return null;
  const workspaceRows = (
    <>
      <div className="environment-project">
        <EnvironmentRow
          icon={Folder}
          label={props.summary.identity.label}
          {...(props.projectAction === undefined ? {} : { onClick: props.projectAction })}
          {...(path === undefined && branch === undefined && identity.detail !== identity.label
            ? // Only a Work thread's folder is a path. Every other detail is a
              // word ("Reconnecting"), so it stands where the values do.
              props.mode === "work" && identity.status === "available"
              ? { path: identity.detail }
              : { detail: identity.detail }
            : {})}
          title={sentence}
        />
        {path ? <EnvironmentPathButton key={path} label="Copy checkout path" path={path} /> : null}
      </div>
      {branch === undefined
        ? null
        : (props.branchRow ?? (
            <EnvironmentRow
              detail={props.summary.checkout}
              icon={GitBranch}
              label={branch}
              title={branch}
            />
          ))}
      {/* The rows people use most lead; moving or sharing the thread's
          computer is rarer, so it closes the group. */}
      {branch === undefined ? props.openIn : null}
      {props.whereExtras}
      {props.computer}
    </>
  );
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
        <EnvironmentSummary summary={props.summary} />
        <div
          aria-label="Workspace"
          className="environment-card"
          data-environment-group="workspace"
          role="group"
        >
          {branch === undefined ? null : (
            // Under the lead, which already names the branch and its state, the
            // checkout's own rows (Project, branch, folders, computer) fold under
            // one row, closed by default: open, the panel was about twenty rows
            // at one weight before Changes. Opened, they stay the card's own
            // rows, so their insets and nested folds are unchanged.
            <EnvironmentGroup
              icon={Folder}
              onOpenChange={setCheckoutOpen}
              open={checkoutOpen}
              summary={props.summary.checkout}
              title="Checkout details"
            >
              {null}
            </EnvironmentGroup>
          )}
          {branch === undefined || checkoutOpen ? workspaceRows : null}
          {/* Open in stays out of the fold: it is the action, not a fact about
              the checkout, and the one row people reach for most. */}
          {branch === undefined ? null : props.openIn}
        </div>
        {props.changes}
        {props.pullRequests}
        <EnvironmentCard caption="Session" groupId="session">
          {props.running}
          <EnvironmentSuggestedTasks />
          {props.children}
          <EnvironmentContextSection
            {...(props.contextSubjectKey === undefined
              ? {}
              : { subjectKey: props.contextSubjectKey })}
          />
          {props.context}
          <OutsideContentRow />
        </EnvironmentCard>
      </div>
    </section>
  );
  const isolated = <DockModuleBoundary>{content}</DockModuleBoundary>;
  return docked ? createPortal(isolated, mount) : isolated;
}

/**
 * What a person opens Environment to learn, ahead of the groups: the branch,
 * then whether the checkout has changes and what pull requests the thread
 * has, at the reading size. Twenty rows at one weight hid "No uncommitted
 * changes" among rows such as "This computer". The sentence above already
 * says it to assistive technology, so this is drawn for the eye alone.
 */
function EnvironmentSummary(props: { readonly summary: ThreadEnvironmentSummaryFacts }) {
  const { branch, changes, pullRequests } = props.summary;
  if (branch === undefined || changes === undefined) return null;
  const state = [
    changes === "dirty" ? "Uncommitted changes" : "No uncommitted changes",
    ...(pullRequests === undefined
      ? []
      : [
          pullRequests === 0
            ? "No pull request"
            : `${String(pullRequests)} ${pullRequests === 1 ? "pull request" : "pull requests"}`,
        ]),
  ].join(" · ");
  return (
    <div aria-hidden="true" className="environment-summary" data-changes={changes}>
      <p className="environment-summary__branch" title={branch}>
        {branch}
      </p>
      <p className="environment-summary__state">{state}</p>
    </div>
  );
}

/** A sibling of the project trigger so copying never opens Move to Project. */
export function EnvironmentPathButton({
  label,
  path,
}: {
  readonly label: string;
  readonly path: string;
}) {
  const [copied, setCopied] = useState<boolean>();
  const Icon = copied === undefined ? Copy : copied ? Check : TriangleAlert;
  const message = copied === undefined ? "" : copied ? "Path copied" : "Could not copy path";
  return (
    <OctantTooltip
      align="end"
      label={
        <span className="environment-path-tooltip">
          {label} · {path}
        </span>
      }
    >
      <OctantIconButton
        label={label}
        onBlur={() => setCopied(undefined)}
        onClick={() => void copyText(path).then(setCopied)}
        title={message}
      >
        <Icon aria-hidden="true" size={16} />
        <span className="sr-only" role="status">
          {message}
        </span>
      </OctantIconButton>
    </OctantTooltip>
  );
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
