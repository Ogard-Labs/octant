import "../styles/environment.css";
import { Folder } from "../ui/icons";
import { EnvironmentAddMenu, type EnvironmentAddItem } from "./EnvironmentAddMenu";
import { EnvironmentComputerRow } from "./EnvironmentComputerRow";
import { EnvironmentGroup, EnvironmentPart } from "./EnvironmentGroup";
import { EnvironmentLine } from "./EnvironmentLine";
import { EnvironmentUsage, type EnvironmentUsageSource } from "./EnvironmentUsage";
import { focusAfterMenu } from "./focusAfterMenu";
import type { OpenInState } from "./OpenInMenu";
import {
  moveNeedsAttention,
  offersThreadMove,
  ThreadMoveControls,
  type ThreadMoveEnvironment,
} from "./threadMove/ThreadMoveControls";
import { DockModuleBoundary } from "../shell/DockModuleBoundary";
import {
  ENVIRONMENT_DISMISS_EVENT,
  escapeStaysInForm,
  THREAD_MOVE_ASKED_EVENT,
} from "../shell/environmentCardHost";
import { OutsideContentRow } from "../composer/OutsideContentNotice";
import { EnvironmentSuggestedTasks } from "../followUps/FollowUpSuggestionChips";
import type { EnvironmentCompactIdentity, MovedThreadReference } from "@octant/contracts";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { LocalServerGroupCounts } from "./localServerGroups";

export interface ThreadEnvironmentSummaryFacts {
  readonly identity: EnvironmentCompactIdentity;
  readonly branch?: string;
  /** The checkout's folder on disk, for Copy path. */
  readonly path?: string;
  /** The main checkout or a separate worktree, independent of the command directory. */
  readonly checkout?: string;
  readonly changes?: "clean" | "dirty";
  /** What is uncommitted, as the Changes row draws it and as it is spoken. */
  readonly changesRead?: { readonly value: ReactNode; readonly spoken: string };
  /** Commits the branch has that its remote does not. */
  readonly commitsToPush?: number;
  /** Where commands run, when that is not the folder itself. */
  readonly workingLocation?: string;
  readonly runningServerCounts?: LocalServerGroupCounts;
}

export interface ThreadEnvironmentPanelProps {
  readonly summary: ThreadEnvironmentSummaryFacts;
  readonly mode: MovedThreadReference["mode"];
  readonly threadId: string;
  readonly threadTitle: string;
  readonly open: boolean;
  readonly active?: boolean;
  /**
   * The thread this panel describes, as the context meter names its subject
   * (`code-thread:<id>`). With it the usage rows stay the same when a surface
   * without a composer, such as Git, stands in the thread's place.
   */
  readonly contextSubjectKey?: string;
  /** The computer the thread runs on and how it moves to another; absent, no computer row. */
  readonly threadMove?: ThreadMoveEnvironment | undefined;
  /** The checkout in an application on this computer; its buttons end the computer's row. */
  readonly openIn?: OpenInState;
  /**
   * The rare things about the folder, which its row opens to: Move to Project,
   * the working folder, paths, extra folders. Moving to another computer and
   * sharing always stand after them.
   */
  readonly folder?: ReactNode;
  /** The branch, the changes, pull requests and issues, or a Chat's counts. */
  readonly git?: ReactNode;
  /** Servers, agents, the goal and automations: what runs. */
  readonly running?: ReactNode;
  readonly usage?: EnvironmentUsageSource;
  /** What the thread can be given; the Add menu at the panel's foot. */
  readonly add?: ReadonlyArray<EnvironmentAddItem>;
}

/** Commands usually run in the folder itself, and saying so adds nothing to its row. */
const WHOLE_FOLDER: ReadonlySet<string> = new Set([
  ".",
  "Main folder",
  "Project folder",
  "Repository root",
  "Worktree root",
]);

/**
 * How long the panel waits for the next dock host before it renders in place.
 * Rendered in place between two hosts, its content was mounted twice and
 * Share with visitor closed; a quarter of a second is past any swap and short
 * enough that a panel left with no host is not missed.
 */
const NEXT_DOCK_HOST_WAIT_MS = 250;

/**
 * Routes the active pane's authoritative Environment into the floating
 * Environment card, in four parts: the computer; the folder with its branch,
 * changes and pull requests; what runs; and usage. Without a dock host the
 * content renders in place, which is how component tests and non-shell hosts
 * see it; when the host it stood in goes away, it waits a moment for the next
 * host first.
 */
export function ThreadEnvironmentPanel(props: ThreadEnvironmentPanelProps) {
  const [dockHost, setDockHost] = useState<Element | null>(null);
  // The Add menu ends the card, under what scrolls, in the place the card
  // keeps for it.
  const [footHost, setFootHost] = useState<Element | null>(null);
  // Beside a tool the card is one line under the thread's header, which says
  // the same facts in short.
  const [lineHost, setLineHost] = useState<Element | null>(null);
  // Held here, not in the fold: a re-read of the checkout drops its facts for
  // a moment, and the fold must come back as the person left it.
  const [folderOpen, setFolderOpen] = useState(false);
  const active = props.active !== false;
  const shown = active && props.open;
  const { threadMove } = props;

  // A move the person must see to is never left behind a closed fold.
  const attention = moveNeedsAttention(threadMove?.transfer);
  useEffect(() => {
    if (attention) setFolderOpen(true);
  }, [attention]);
  // "Move to another computer…" in the header's menu and the palette lands on
  // the controls themselves, which the folder's row otherwise folds away.
  const moveControls = useRef<HTMLDivElement>(null);
  const folderRow = useRef<HTMLButtonElement>(null);
  const [moveAsked, setMoveAsked] = useState(false);
  const movable = active && threadMove !== undefined;
  useEffect(() => {
    if (!movable) return;
    const ask = () => {
      setFolderOpen(true);
      setMoveAsked(true);
    };
    window.addEventListener(THREAD_MOVE_ASKED_EVENT, ask);
    return () => window.removeEventListener(THREAD_MOVE_ASKED_EVENT, ask);
  }, [movable]);

  // The dock host can mount after the panel opens, and the dock replaces it
  // whenever it re-keys the tool body — the tool tab and the pane's
  // Environment arrive on different renders. Follow whatever host the document
  // currently holds without re-rendering when the same element stays mounted.
  const knownHost = useRef<Element | null>(null);
  const knownFoot = useRef<Element | null>(null);
  const knownLine = useRef<Element | null>(null);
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
      knownFoot.current = null;
      knownLine.current = null;
      setDockHost(null);
      setFootHost(null);
      setLineHost(null);
      setDocked(false);
      return;
    }
    let undock = 0;
    const sync = () => {
      const next = document.querySelector("[data-octant-environment-dock]");
      // Pinning the card takes its foot away and leaves the host in place.
      const foot =
        next?.closest(".floating-environment")?.querySelector("[data-octant-environment-foot]") ??
        null;
      if (knownFoot.current !== foot) {
        knownFoot.current = foot;
        setFootHost(foot);
      }
      const line = document.querySelector("[data-octant-environment-line]");
      if (knownLine.current !== line) {
        knownLine.current = line;
        setLineHost(line);
      }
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

  useEffect(() => {
    if (!moveAsked || !shown) return;
    return focusAfterMenu(
      () => {
        const controls = moveControls.current;
        return (
          controls?.querySelector<HTMLElement>("button:not(:disabled)") ??
          controls ??
          folderRow.current
        );
      },
      () => setMoveAsked(false),
    );
  }, [moveAsked, shown, dockHost]);

  if (!shown) return null;
  const { branch, checkout, identity, path, workingLocation } = props.summary;
  const sentence = [identity.label, ...summaryFacts(props.summary)].join(" · ");
  const note =
    workingLocation === undefined || WHOLE_FOLDER.has(workingLocation)
      ? undefined
      : workingLocation;
  // A Chat Project has no folder to say anything about.
  const value =
    checkout ??
    (props.mode === "chat" || identity.detail === identity.label ? undefined : identity.detail);
  const movesFromHere = threadMove !== undefined && offersThreadMove(threadMove, props.mode);
  const add = <EnvironmentAddMenu items={props.add ?? []} />;
  const content = (
    <section
      aria-label="Environment details"
      className="thread-environment-dock"
      data-environment-status={identity.status}
      onKeyDown={dismissOnEscape}
    >
      {/* The whole summary stays one sentence for assistive technology; the
          parts below read in the order they are used. */}
      <span className="visually-hidden">{sentence}</span>
      <div className="environment-list">
        <EnvironmentPart label="Computer" group="place">
          {threadMove === undefined ? null : (
            <EnvironmentComputerRow
              hostName={threadMove.hostName}
              isThisComputer={threadMove.isThisComputer}
              openIn={props.openIn}
              path={path}
            />
          )}
        </EnvironmentPart>
        <EnvironmentPart label={PLACE_NAME[props.mode]} group="folder">
          <EnvironmentGroup
            ariaLabel={[
              `${props.mode === "chat" ? "Project" : "Folder"} ${identity.label}`,
              ...(value === undefined ? [] : [value]),
              ...(note === undefined ? [] : [note]),
            ].join(", ")}
            body="rows"
            expandable={props.folder !== undefined || movesFromHere}
            headerRef={folderRow}
            hint={path ?? sentence}
            icon={Folder}
            muted={branch !== undefined}
            note={note}
            onOpenChange={setFolderOpen}
            open={folderOpen}
            summary={value}
            title={identity.label}
          >
            {props.folder}
            {!movesFromHere ? null : (
              <ThreadMoveControls
                {...threadMove}
                controlsRef={moveControls}
                thread={{ mode: props.mode, threadId: props.threadId }}
                threadTitle={props.threadTitle}
              />
            )}
          </EnvironmentGroup>
          {props.git}
        </EnvironmentPart>
        <EnvironmentPart label="Running" group="running">
          {props.running}
          <EnvironmentSuggestedTasks />
        </EnvironmentPart>
        <EnvironmentPart label="Usage" group="usage">
          {props.usage === undefined ? null : (
            <EnvironmentUsage contextSubjectKey={props.contextSubjectKey} source={props.usage} />
          )}
          <OutsideContentRow />
        </EnvironmentPart>
        {(props.add ?? []).length === 0 ? null : docked && footHost !== null ? (
          createPortal(add, footHost)
        ) : (
          <div className="environment-part">{add}</div>
        )}
      </div>
    </section>
  );
  const isolated = <DockModuleBoundary>{content}</DockModuleBoundary>;
  return (
    <>
      {docked ? createPortal(isolated, mount) : isolated}
      {lineHost === null
        ? null
        : createPortal(
            <EnvironmentLine
              hostName={threadMove?.hostName}
              moveWaits={attention}
              providerInstanceId={props.usage?.providerInstanceId}
              summary={props.summary}
            />,
            lineHost,
          )}
    </>
  );
}

/**
 * Escape on a row closes the card the row stands in, as it does on the card's
 * own buttons. A menu opened from a row is outside the card and closes itself
 * first, and Escape in a field, or on a button of the form the field stands in,
 * never takes what the person has typed with it.
 */
function dismissOnEscape(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  if (!(event.target instanceof HTMLElement)) return;
  if (escapeStaysInForm(event.target)) return;
  const card = event.target.closest(".floating-environment");
  if (card === null) return;
  event.preventDefault();
  event.stopPropagation();
  card.dispatchEvent(new Event(ENVIRONMENT_DISMISS_EVENT));
}

/** What the second part is called for assistive technology, by what the mode keeps there. */
const PLACE_NAME: Readonly<Record<MovedThreadReference["mode"], string>> = {
  code: "Folder and Git",
  work: "Folder",
  chat: "Project",
};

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
  }
  return facts;
}

function runningServerSummaryLabel(counts: LocalServerGroupCounts): string {
  const currentLabel = `${String(counts.currentCheckout)} ${
    counts.currentCheckout === 1 ? "server" : "servers"
  } in this checkout`;
  const otherLabel = `${String(counts.other)} ${counts.other === 1 ? "server" : "servers"} elsewhere`;
  return `${currentLabel} · ${otherLabel}`;
}
