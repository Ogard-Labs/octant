import { DiffStat } from "../ui/DiffStat";
import { StatusGlyph } from "../ui/StatusGlyph";
import "../styles/code-overview.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { ProviderExecutionPolicy } from "@octant/contracts/providers";
import { defaultPermissionModeFor } from "@octant/domain/guardrail-policy";
import type { CodeBoardCard, CodeBoardView } from "@octant/contracts";
import type { CodeThreadId } from "@octant/contracts/code";
import type { HostIdentity } from "@octant/contracts/host";
import type { CodeNewThreadWorkspace, ProjectId } from "@octant/contracts/projects";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts/providers";
import { resolveCodeNewThreadWorkspace, type PickerGroup } from "@octant/domain";
import type { WorktreeRemoteFacts } from "@octant/domain/code-worktree-source-policy";
import {
  ArrowUpRight,
  GitBranch,
  GitPullRequest,
  ListChecks,
  Pin,
  PinOff,
  RefreshCw,
  ReviewDiff,
  Terminal,
} from "../ui/icons";
import { Fragment, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { threadRowShortAge } from "../projects/threadRowShortAge";
import type { CodeController, CodeThreadNavigationItem } from "./useCodeController";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { ProjectSettingRowSlotContext } from "../projects/ProjectOverviewInspector";
import { threadRowAwaitsWord } from "../projects/threadRowAsk";
import { threadRowState } from "../projects/threadRowState";
import { codeThreadActivity, threadRest } from "../shell/shellModeRouting";
import { ThreadRenameField } from "../projects/ThreadRenameField";
import { CodeComposerAdapter, type CodeComposerSubmitInput } from "./composer/CodeComposerAdapter";
import { useWorktreeRemoteFacts } from "./composer/useWorktreeRemoteFacts";
import { CodeProjectCoordination } from "./CodeProjectCoordination";
import { CodeProjectCoordinatorStarting } from "./CodeProjectCoordinatorStarting";
import { CodeProjectCoordinatorWorkerListing } from "./CodeProjectCoordinatorWorkerListing";
import { CodeProjectPlanner } from "./CodeProjectPlanner";
import type { PlannerProposalReview } from "./plannerProposalCreation";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";

export type CodeOverviewProps =
  | {
      readonly controller: CodeController;
      readonly onOpenReview?: () => void;
      readonly onOpenSurface?: (kind: CodeOverviewSurfaceKind) => void;
      readonly threadId: CodeThreadId;
    }
  | {
      readonly controller: CodeController;
      readonly onOpenThread: (threadId: CodeThreadId) => void;
      readonly projectId: ProjectId;
      readonly projectName?: string;
      readonly projectRoot?: string;
      /** Server-observed credential-free GitHub owner/repository identity. */
      readonly baseRepository?: string;
      readonly hosts?: ReadonlyArray<HostIdentity>;
      readonly providerGroups?: ReadonlyArray<PickerGroup>;
      readonly selectedProviderInstanceId?: ProviderInstanceId;
      readonly selectedModelId?: ProviderModelId;
      readonly onSelectProvider?: (selection: {
        readonly providerInstanceId: ProviderInstanceId;
        readonly modelId: ProviderModelId;
      }) => void;
      readonly onCreateThread?: (
        input: CodeComposerSubmitInput,
        projectId: ProjectId,
        plannerReview?: PlannerProposalReview,
      ) => boolean | void | Promise<boolean | void>;
      /**
       * The Project's remembered habit for how new threads start,
       * exactly as the server projection reports it.
       */
      readonly newThreadWorkspace?: CodeNewThreadWorkspace;
      /**
       * Records a new habit through the journaled Project command. The control
       * re-renders only from the refreshed projection, never from an optimistic
       * local guess the server did not accept.
       */
      readonly onChangeNewThreadWorkspace?: (
        projectId: ProjectId,
        newThreadWorkspace: CodeNewThreadWorkspace,
      ) => Promise<boolean>;
      readonly creating?: boolean;
      readonly errorMessage?: string;
      /** Starts a thread from the Project page when the list is empty. */
      readonly onNewThread?: () => void;
      readonly pendingMessage?: string;
      readonly showQuickStart?: boolean;
    };

export function CodeOverview(props: CodeOverviewProps) {
  if ("projectId" in props) return <ProjectCodeOverview {...props} />;
  const view =
    props.controller.activeView?.thread.id === props.threadId
      ? props.controller.activeView
      : undefined;
  if (props.controller.status === "disconnected") {
    return (
      <OctantEmpty
        action={{ label: "Retry Code", onClick: props.controller.retry }}
        eyebrow="Code workspace"
        message={props.controller.errorMessage ?? "The local Code service is unavailable."}
        role="alert"
        state="disconnected"
        title="Code is disconnected"
      />
    );
  }
  if (view === undefined) {
    const unavailable = props.controller.errorCategory;
    return (
      <OctantEmpty
        {...(unavailable === undefined
          ? {}
          : { action: { label: "Retry Code", onClick: props.controller.retry } })}
        eyebrow="Code workspace"
        {...(props.controller.errorMessage === undefined
          ? {}
          : { message: props.controller.errorMessage })}
        {...(unavailable === undefined ? {} : { role: "alert" as const })}
        state={unavailable === undefined ? "loading" : "warning"}
        title={
          unavailable !== undefined
            ? "Code thread unavailable"
            : props.controller.status === "conflict-reload"
              ? "Reloading Code thread"
              : "Loading Code thread"
        }
      />
    );
  }
  const { checkout, thread } = view;
  return (
    <section aria-label="Code overview" className="project-overview code-overview">
      <header className="project-overview__toolbar code-overview__toolbar">
        <div className="project-overview__identity code-overview__identity">
          <span className="project-overview__type">Code thread</span>
          <h1 className="project-overview__name">{thread.title}</h1>
          <div className="code-overview__meta">
            <span className="code-overview__lifecycle">
              <span aria-hidden="true" className="code-overview__lifecycle-mark" />
              {lifecycleSummary(thread.lifecycle)}
            </span>
            <span>{headLabel(checkout.head)}</span>
          </div>
        </div>
        <span className="code-overview__policy">{policyLabel(thread.executionPolicy)}</span>
      </header>

      {thread.lifecycle === "waiting" || thread.lifecycle === "interrupted" ? (
        <OctantAlert className="project-overview__warning" tone="warning">
          <div className="project-overview__warning-copy">
            <strong>{lifecycleLabel(thread.lifecycle)}</strong>
            <p>
              {thread.lifecycle === "waiting"
                ? "This thread is waiting for you, or for Octant to recover it."
                : "This thread was interrupted and requires an explicit retry."}
            </p>
          </div>
        </OctantAlert>
      ) : null}

      <section
        aria-label="Repository and checkout"
        className="project-overview__context code-overview__context"
      >
        <div className="project-overview__root">
          <span>{checkout.kind === "managed-worktree" ? "Managed worktree" : "Checkout"}</span>
          <strong>{headLabel(checkout.head)}</strong>
        </div>
        <span className="project-overview__availability">
          {checkout.availability === "available"
            ? "Available"
            : checkout.availability === "waiting"
              ? "Waiting"
              : "Unavailable"}
        </span>
      </section>

      <section aria-label="Code status summary" className="code-overview__summary">
        <article className="code-overview__card code-overview__card--delivery">
          <div>
            <span className="code-overview__eyebrow">Delivery</span>
            <h2>
              <GitBranch aria-hidden="true" size={16} />
              {thread.deliveryTarget.branchIntent}
            </h2>
            <p>
              {thread.deliveryTarget.branchIntent} → {thread.deliveryTarget.proposedBaseBranch}
            </p>
          </div>
          <dl className="code-overview__target-details">
            <div>
              <dt>Base</dt>
              <dd>{thread.deliveryTarget.proposedBaseBranch}</dd>
            </div>
            <div>
              <dt>Remote</dt>
              <dd>
                {thread.deliveryTarget.remoteName} · {thread.deliveryTarget.proposedBaseRepository}
              </dd>
            </div>
          </dl>
        </article>

        <div className="code-overview__signals">
          <article className="code-overview__signal">
            <ReviewDiff aria-hidden="true" size={16} />
            <div>
              <span>Changes</span>
              <strong>Review checkout changes</strong>
              <p>Local changes open in Review beside this thread.</p>
            </div>
          </article>
          <article className="code-overview__signal">
            <ListChecks aria-hidden="true" size={16} />
            <div>
              <span>Tests</span>
              <strong>Keep verification close</strong>
              <p>Test summaries load when repository tests run.</p>
            </div>
          </article>
          <article className="code-overview__signal">
            <GitPullRequest aria-hidden="true" size={16} />
            <div>
              <span>Approvals</span>
              <strong>Review before delivery</strong>
              <p>Approval requests appear when the provider asks.</p>
            </div>
          </article>
        </div>
      </section>
      {props.onOpenReview === undefined && props.onOpenSurface === undefined ? null : (
        <nav aria-label="Code workspace surfaces" className="project-overview__actions">
          {props.onOpenReview === undefined ? null : (
            <OctantButton
              className="project-button"
              onClick={props.onOpenReview}
              type="button"
              variant="secondary"
            >
              <ReviewDiff aria-hidden="true" size={16} />
              <span>View changes</span>
              <ArrowUpRight aria-hidden="true" className="code-overview__action-arrow" size={16} />
            </OctantButton>
          )}
          {props.onOpenSurface === undefined ? null : (
            <>
              <OctantButton
                className="project-button"
                onClick={() => props.onOpenSurface!("code-terminal")}
                type="button"
                variant="secondary"
              >
                <Terminal aria-hidden="true" size={16} />
                <span>Open terminal</span>
                <ArrowUpRight
                  aria-hidden="true"
                  className="code-overview__action-arrow"
                  size={16}
                />
              </OctantButton>
              <OctantButton
                className="project-button"
                onClick={() => props.onOpenSurface!("code-git")}
                type="button"
                variant="secondary"
              >
                <GitBranch aria-hidden="true" size={16} />
                <span>Open Git delivery</span>
                <ArrowUpRight
                  aria-hidden="true"
                  className="code-overview__action-arrow"
                  size={16}
                />
              </OctantButton>
              <OctantButton
                className="project-button"
                onClick={() => props.onOpenSurface!("code-pr")}
                type="button"
                variant="secondary"
              >
                <GitPullRequest aria-hidden="true" size={16} />
                <span>Open pull request</span>
                <ArrowUpRight
                  aria-hidden="true"
                  className="code-overview__action-arrow"
                  size={16}
                />
              </OctantButton>
            </>
          )}
        </nav>
      )}
    </section>
  );
}

export type CodeOverviewSurfaceKind = "code-terminal" | "code-test" | "code-git" | "code-pr";

function ProjectCodeOverview(props: Extract<CodeOverviewProps, { readonly projectId: ProjectId }>) {
  const settingRowSlot = useContext(ProjectSettingRowSlotContext);
  const [boardState, setBoardState] = useState<ProjectBoardState>({ kind: "loading" });
  // A Project switch clears the previous Project's board; a controller status or
  // error-message change must not, or an unrelated reconnect blanks a board
  // that is still the truthful answer for this Project.
  const lastBoardProjectId = useRef<string | undefined>(props.projectId);
  const lastBoardClient = useRef(props.controller.client);
  const [reload, setReload] = useState(0);
  const ready = props.controller.status === "ready";
  const { remoteFacts } = useWorktreeRemoteFacts({
    execute: props.controller.execute,
    projectId: props.projectId,
    enabled: ready && props.onCreateThread !== undefined && props.showQuickStart !== false,
  });

  useEffect(() => {
    const projectChanged =
      lastBoardProjectId.current !== props.projectId ||
      lastBoardClient.current !== props.controller.client;
    lastBoardProjectId.current = props.projectId;
    lastBoardClient.current = props.controller.client;
    if (props.controller.status === "disconnected") {
      setBoardState({
        kind: "unavailable",
        message: props.controller.errorMessage ?? "This computer is disconnected.",
      });
      return;
    }
    if (!ready) {
      setBoardState((previous) =>
        !projectChanged && props.controller.status === "loading" && previous.kind === "ready"
          ? previous
          : { kind: "loading" },
      );
      return;
    }
    let active = true;
    setBoardState((previous) =>
      !projectChanged && previous.kind === "ready" ? previous : { kind: "loading" },
    );
    void props.controller.client.queryBoard({ version: 1, projectIds: [props.projectId] }).then(
      (view) => {
        if (active) setBoardState({ kind: "ready", view });
      },
      (error: unknown) => {
        if (!active) return;
        setBoardState({
          kind: "unavailable",
          message:
            error instanceof Error ? error.message : "This Project's overview could not be loaded.",
        });
      },
    );
    return () => {
      active = false;
    };
  }, [
    props.controller.client,
    props.controller.errorMessage,
    props.controller.status,
    props.projectId,
    ready,
    reload,
  ]);

  // The Project conversation is opened from the pane's header and stays out of
  // thread lists. Listed here it was a first row named for the Project itself,
  // with no branch or age, counted among the Project's threads.
  const conversationIds = new Set([
    ...(props.controller.bootstrap?.projectConversationIds ?? []).map(String),
    ...props.controller.navigation
      .filter((thread) => thread.projectConversation === true)
      .map((thread) => String(thread.threadId)),
  ]);
  const cards =
    boardState.kind === "ready"
      ? boardState.view.cards
          .filter(
            (card) =>
              String(card.projectId) === String(props.projectId) &&
              !conversationIds.has(String(card.threadId)),
          )
          .slice(0, MAX_PROJECT_OVERVIEW_CARDS)
      : [];
  const navigationThreads = props.controller.navigation.filter(
    (thread) =>
      String(thread.projectId) === String(props.projectId) &&
      !conversationIds.has(String(thread.threadId)),
  );

  const sessions = (
    <CodeProjectSessions
      boardState={boardState}
      cards={cards}
      navigationThreads={navigationThreads}
      onRenameThread={(threadId, title) =>
        void props.controller.renameThread(threadId as CodeThreadId, title)
      }
      onPinThread={(threadId, pinned) =>
        void props.controller.pinThread(threadId as CodeThreadId, pinned)
      }
      onOpenThread={props.onOpenThread}
      onRetry={() => setReload((current) => current + 1)}
      {...(props.onNewThread === undefined ? {} : { onNewThread: props.onNewThread })}
      {...(props.showQuickStart === undefined ? {} : { showQuickStart: props.showQuickStart })}
    />
  );
  // On the Project page (no quick start) the planner, Starting workers and Show
  // workers are one row among the page's settings, drawn into the place the
  // page offers. Where no page offers one, the row follows the list.
  const onProjectPage = props.showQuickStart === false;
  const coordination = onProjectPage ? <CodeProjectCoordination {...props} /> : null;

  return (
    <section aria-label="Code Project Overview" className="code-project-overview">
      {sessions}
      {!onProjectPage ? (
        <>
          <CodeProjectPlanner {...props} />
          <CodeProjectCoordinatorStarting
            controller={props.controller}
            projectId={props.projectId}
          />
          <CodeProjectCoordinatorWorkerListing
            controller={props.controller}
            projectId={props.projectId}
          />
        </>
      ) : settingRowSlot === undefined ? (
        coordination
      ) : settingRowSlot === null ? null : (
        createPortal(coordination, settingRowSlot)
      )}
      {props.showQuickStart === false ? null : (
        <CodeProjectQuickStart
          controller={props.controller}
          projectId={props.projectId}
          providerGroups={props.providerGroups ?? []}
          {...(props.errorMessage === undefined ? {} : { errorMessage: props.errorMessage })}
          {...(props.hosts === undefined ? {} : { hosts: props.hosts })}
          {...(props.onCreateThread === undefined ? {} : { onCreateThread: props.onCreateThread })}
          {...(props.onChangeNewThreadWorkspace === undefined
            ? {}
            : { onChangeNewThreadWorkspace: props.onChangeNewThreadWorkspace })}
          {...(props.newThreadWorkspace === undefined
            ? {}
            : { newThreadWorkspace: props.newThreadWorkspace })}
          {...(props.onSelectProvider === undefined
            ? {}
            : { onSelectProvider: props.onSelectProvider })}
          {...(props.pendingMessage === undefined ? {} : { pendingMessage: props.pendingMessage })}
          {...(props.projectName === undefined ? {} : { projectName: props.projectName })}
          {...(props.projectRoot === undefined ? {} : { projectRoot: props.projectRoot })}
          {...(props.baseRepository === undefined ? {} : { baseRepository: props.baseRepository })}
          {...(remoteFacts === undefined ? {} : { remoteFacts })}
          {...(props.selectedModelId === undefined
            ? {}
            : { selectedModelId: props.selectedModelId })}
          {...(props.selectedProviderInstanceId === undefined
            ? {}
            : { selectedProviderInstanceId: props.selectedProviderInstanceId })}
          {...(props.creating === undefined ? {} : { creating: props.creating })}
        />
      )}
    </section>
  );
}

const MAX_PROJECT_OVERVIEW_CARDS = 24;

type ProjectBoardState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly view: CodeBoardView }
  | { readonly kind: "unavailable"; readonly message: string };

/**
 * One row per thread. The navigation projection orders the rows and carries
 * rename and pin; a board card whose thread the navigation does not carry
 * still gets a row, so no reported fact is lost.
 */
interface ThreadRowModel {
  readonly threadId: string;
  readonly title: string;
  readonly thread?: CodeThreadNavigationItem | undefined;
  readonly card?: CodeBoardCard | undefined;
}

function CodeProjectSessions(props: {
  readonly boardState: ProjectBoardState;
  readonly cards: ReadonlyArray<CodeBoardCard>;
  readonly navigationThreads: CodeController["navigation"];
  readonly onRenameThread?: (threadId: string, title: string) => void;
  readonly onPinThread?: (threadId: string, pinned: boolean) => void;
  readonly onOpenThread: (threadId: CodeThreadId) => void;
  readonly onRetry: () => void;
  readonly onNewThread?: () => void;
  readonly showQuickStart?: boolean;
}) {
  const cardsByThread = new Map(props.cards.map((card) => [String(card.threadId), card]));
  const navigationIds = new Set(props.navigationThreads.map((thread) => String(thread.threadId)));
  const rows: ReadonlyArray<ThreadRowModel> = [
    ...props.navigationThreads.map((thread) => ({
      threadId: String(thread.threadId),
      title: thread.title,
      thread,
      card: cardsByThread.get(String(thread.threadId)),
    })),
    ...props.cards
      .filter((card) => !navigationIds.has(String(card.threadId)))
      .map((card) => ({ threadId: String(card.threadId), title: card.title, card })),
  ].slice(0, MAX_PROJECT_OVERVIEW_CARDS);
  // Counted from the rows on the page, not every card the board holds: the
  // list is capped, and "24 threads · 25 waiting" is not a sentence.
  let requests = 0;
  let waiting = 0;
  for (const row of rows) {
    const wait = threadState(row)?.wait;
    if (wait === "request") requests++;
    if (wait === "dependency") waiting++;
  }
  const count =
    rows.length === 0
      ? undefined
      : [
          `${rows.length} ${rows.length === 1 ? "thread" : "threads"}`,
          requests > 0 && `Needs you ${requests}`,
          waiting > 0 && `${waiting} waiting`,
        ]
          .filter(Boolean)
          .join(" · ");
  return (
    <section aria-label="Code sessions" className="code-project-overview__sessions">
      <header className="code-project-overview__section-header">
        <h2>Threads</h2>
        {count === undefined ? null : <span className="code-project-overview__count">{count}</span>}
      </header>
      {props.boardState.kind === "loading" ? (
        <p className="code-project-overview__note" role="status">
          Loading threads…
        </p>
      ) : props.boardState.kind === "unavailable" ? (
        <OctantAlert
          action={
            <OctantButton onClick={props.onRetry} type="button" variant="secondary">
              <RefreshCw aria-hidden="true" size={16} /> Retry
            </OctantButton>
          }
          className="code-project-overview__state"
          title="Project overview unavailable"
          tone="warning"
        >
          <p>{props.boardState.message}</p>
        </OctantAlert>
      ) : rows.length === 0 ? (
        <div className="code-project-overview__empty">
          <p className="code-project-overview__note" role="status">
            {props.showQuickStart === false
              ? "No threads yet."
              : "No threads yet. Start one below."}
          </p>
          {props.onNewThread === undefined || props.showQuickStart !== false ? null : (
            <OctantButton onClick={props.onNewThread} size="sm" type="button" variant="secondary">
              New thread
            </OctantButton>
          )}
        </div>
      ) : (
        <ul className="code-project-overview__threads">
          {rows.map((row) => (
            <li key={row.threadId}>
              <CodeProjectThreadRow
                onOpen={() => props.onOpenThread(row.threadId as CodeThreadId)}
                {...(props.onRenameThread === undefined
                  ? {}
                  : { onRename: (title: string) => props.onRenameThread?.(row.threadId, title) })}
                {...(row.thread === undefined || props.onPinThread === undefined
                  ? {}
                  : {
                      onPin: () => props.onPinThread?.(row.threadId, row.thread?.pinned !== true),
                    })}
                row={row}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CodeProjectThreadRow(props: {
  readonly row: ThreadRowModel;
  readonly onOpen: () => void;
  readonly onRename?: (title: string) => void;
  readonly onPin?: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const { row } = props;
  const pinned = row.thread?.pinned === true;
  const age = threadAge(row.card, row.thread);
  const detail = [...detailThreadFacts(row.card, row.thread)];
  // A finished turn the person has not read says Finished in the status, as
  // the sidebar's row does; a tag saying New activity beside it said it twice.
  const tags = [
    ...((row.thread?.followUp ?? row.card?.followUp) === true ? ["Follow-up"] : []),
    ...(pinned ? ["Pinned"] : []),
  ];
  return (
    <article className="code-project-thread">
      {renaming && props.onRename !== undefined ? (
        <ThreadRenameField
          label="Rename Code thread"
          onCancel={() => setRenaming(false)}
          onRename={(title) => {
            setRenaming(false);
            props.onRename?.(title);
          }}
          title={row.title}
        />
      ) : (
        <div className="code-project-thread__row">
          <OctantButton
            className="code-project-thread__title"
            onClick={props.onOpen}
            // Renaming from the keyboard needs no pointer; F2 is the platform
            // convention and the double-click is the pointer equivalent.
            onDoubleClick={props.onRename === undefined ? undefined : () => setRenaming(true)}
            onKeyDown={(event) => {
              if (event.key !== "F2" || props.onRename === undefined) return;
              event.preventDefault();
              setRenaming(true);
            }}
            type="button"
            variant="ghost"
          >
            <span>{row.title}</span>
          </OctantButton>
          {tags.length === 0 ? null : (
            <span className="code-project-thread__tags">
              {tags.map((tag) => (
                <span className="tag" key={tag}>
                  {tag}
                </span>
              ))}
            </span>
          )}
          <ThreadStateMark row={row} />
          {/* The age keeps its column on a row whose board card has not
              arrived, so the statuses above and below stay in one column. */}
          <span className="code-project-thread__age">{age}</span>
          {props.onPin === undefined ? null : (
            <OctantButton
              aria-label={pinned ? `Unpin ${row.title}` : `Pin ${row.title}`}
              aria-pressed={pinned}
              className="code-project-thread__pin"
              onClick={props.onPin}
              type="button"
              variant="ghost"
            >
              {pinned ? (
                <PinOff aria-hidden="true" size={16} />
              ) : (
                <Pin aria-hidden="true" size={16} />
              )}
            </OctantButton>
          )}
        </div>
      )}
      {/* A thread is one line: its title, what is new on it, its status and
          its age. The branch, the change and the rest a person rarely needs
          (staged, committed ahead, checks, why it is blocked) wait behind
          Details, a chevron at the row's end. Until 2026-12-08 the branch, the
          change size and the age were a second line under every title. */}
      {detail.length === 0 ? null : (
        <OctantCollapsible
          chevron="end"
          className="code-project-thread__more"
          summary={<span className="code-project-thread__more-label">Details</span>}
          summaryProps={{ "aria-label": `Details for ${row.title}`, title: "Details" }}
        >
          <dl className="kv">
            {detail.map((fact) => (
              <Fragment key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </Fragment>
            ))}
          </dl>
        </OctantCollapsible>
      )}
    </article>
  );
}

/**
 * A thread the navigation carries reads as its sidebar row does
 * (`threadRowState`), so one thread has one word in both places; the Board's
 * card spoke of its lane instead, and a finished, unread turn read Waiting
 * here beside Finished in the sidebar. With no state to show, the row says
 * the card's lane (In progress, Done) but never its wait. A card whose thread
 * the navigation does not carry keeps the board's reading. Every fact is server-reported, never invented.
 */
function ThreadStateMark({ row }: { readonly row: ThreadRowModel }) {
  const state = threadState(row);
  if (state === undefined) return null;
  // A turn that ended unread wears the check and the ink its sidebar row
  // does: a dot and a grey word beside that row read as another state.
  return (
    <span
      className="code-project-thread__status"
      data-state={state.tone}
      {...(state.finished === true ? { "data-finished": "" } : {})}
    >
      {state.finished === true ? (
        <StatusGlyph glyph="check-circle" size={16} />
      ) : (
        <span aria-hidden="true" className="code-project-thread__status-dot" />
      )}
      {state.label}
    </span>
  );
}

type ThreadStateTone = "ready" | "active" | "attention" | "done" | "danger" | "quiet";

function threadState({ card, thread }: ThreadRowModel):
  | {
      readonly label: string;
      readonly tone: ThreadStateTone;
      readonly wait?: "request" | "dependency";
      /** The turn ended unread, which the row marks as the sidebar does. */
      readonly finished?: true;
    }
  | undefined {
  if (thread !== undefined) {
    const state = sidebarRowState(thread);
    if (state !== undefined) {
      return {
        label: state.word,
        tone: SIDEBAR_TONE[state.tone],
        ...(state.status === "unread" ? { finished: true as const } : {}),
        ...(state.status === "attention"
          ? { wait: "request" as const }
          : state.status === "waiting"
            ? { wait: "dependency" as const }
            : {}),
      };
    }
    // Nothing live to say: the card's lane still says where the work stands,
    // but not a wait, which is the thread's own state and the row's above.
    return card === undefined || card.status === "waiting"
      ? undefined
      : { label: boardStatusLabel(card.status), tone: boardStatusTone(card.status) };
  }
  if (card?.status === "waiting") {
    switch (card.statusReason) {
      case "awaiting-input":
      case "decision-pending":
        return {
          label:
            card.statusReason === "decision-pending"
              ? threadRowAwaitsWord("user-input")
              : "Needs you",
          tone: "attention",
          wait: "request",
        };
      case "recovering":
        return { label: "Recovering", tone: "quiet" };
      case "interrupted":
        return { label: "Interrupted", tone: "danger" };
      case "delivery-waiting":
        return { label: "Waiting", tone: "attention", wait: "dependency" };
    }
  }
  if (card !== undefined) {
    return { label: boardStatusLabel(card.status), tone: boardStatusTone(card.status) };
  }
  return undefined;
}

const SIDEBAR_TONE = {
  progress: "active",
  held: "attention",
  negative: "danger",
  neutral: "quiet",
  positive: "ready",
} as const satisfies Record<string, ThreadStateTone>;

/** The state the sidebar's row for this thread shows, from the same facts. */
function sidebarRowState(thread: CodeThreadNavigationItem) {
  const activity = codeThreadActivity(thread);
  const rest = threadRest(
    {
      activity,
      ...(thread.executing === undefined ? {} : { executing: thread.executing }),
      ...(thread.completedAt === undefined ? {} : { completedAt: thread.completedAt }),
      ...(thread.snooze === undefined ? {} : { snooze: thread.snooze }),
    },
    { now: new Date(), awaitingInput: thread.awaitingInput === true },
  );
  return threadRowState({
    activity,
    unread: thread.unread === true,
    woke: rest.woke === true,
    followUp: thread.followUp === true,
    startedAt: thread.turnStartedAt,
    waitingSince: thread.waitingSince,
    awaitingKind: thread.awaitingKind,
    limited: thread.limited,
    failed: thread.latestTurnFailed === true,
    shelf: rest.shelf,
    updatedAt: thread.updatedAt,
  }).state;
}

interface ThreadFact {
  readonly label: string;
  readonly value: ReactNode;
}

/**
 * When the thread last moved: the thread's own time, the one the sidebar's
 * row reads, and the Board card's last activity only for a thread the
 * sidebar does not list. The page said "6m" from the card beside a sidebar
 * row that said "1d" for the same thread.
 */
function threadMovedAt(
  card: CodeBoardCard | undefined,
  thread: CodeThreadNavigationItem | undefined,
): string | undefined {
  if (thread?.updatedAt !== undefined) return thread.updatedAt;
  if (card === undefined || card.lastMeaningfulActivityAt === null) return undefined;
  return String(card.lastMeaningfulActivityAt);
}

/**
 * How long ago the thread last moved, the one fact a row shows beside its
 * status, in the sidebar row's own words ("2m", "1d"). The date and time are
 * Last activity in the row's Details, not a tooltip here: Pin takes the age's
 * place under the pointer, so a tooltip on it could never be seen. A thread
 * the host reports no activity for shows none: absence, not a placeholder.
 */
function threadAge(
  card: CodeBoardCard | undefined,
  thread: CodeThreadNavigationItem | undefined,
): string | undefined {
  return threadRowShortAge(threadMovedAt(card, thread));
}

/**
 * The disclosure carries the facts that are true but rarely the reason to
 * glance at the board: the branch, the full change count, checks, review, why
 * a thread is blocked, paths, the confirmed delivery target and trailing
 * activity.
 * Everything here is still host-reported, only tucked away.
 */
function detailThreadFacts(
  card: CodeBoardCard | undefined,
  thread: CodeThreadNavigationItem | undefined,
): ReadonlyArray<ThreadFact> {
  const facts: ThreadFact[] = [];
  if (thread !== undefined) {
    facts.push({ label: "Access", value: policyLabel(thread.executionPolicy) });
  }
  if (card === undefined) return facts;
  if (card.worktree.kind === "available") {
    facts.push({ label: "Branch", value: headLabel(card.worktree.head) });
  }
  if (card.changedFiles.kind === "observed") {
    facts.push({
      label: "Changes",
      value: withStaleness(observedChangesLabel(card.changedFiles), card.changedFiles.freshness),
    });
  }
  if (card.checks.state !== "unknown") {
    facts.push({
      label: "Checks",
      value: withStaleness(capitalize(card.checks.state), card.checks.freshness),
    });
  }
  if (card.reviewState.state !== "unknown") {
    facts.push({
      label: "Review",
      value: withStaleness(capitalize(card.reviewState.state), card.reviewState.freshness),
    });
  }
  if (card.linkedPullRequest.kind === "linked") {
    facts.push({
      label: "Pull request",
      value: withStaleness(
        <span data-forge-state={card.linkedPullRequest.state}>
          #{card.linkedPullRequest.number} · {card.linkedPullRequest.state}
        </span>,
        card.linkedPullRequest.freshness,
      ),
    });
  }
  const agents = childAgentsLabel(card.childAgents);
  if (agents !== undefined) facts.push({ label: "Agents", value: agents });
  if (card.recovery.kind === "recovering") {
    facts.push({ label: "Recovery", value: card.recovery.reasons.join(", ") });
  }
  if (card.blockingReason !== undefined) {
    facts.push({ label: "Blocked", value: card.blockingReason });
  }
  if (card.worktree.kind === "available") {
    facts.push({ label: "Worktree", value: String(card.worktree.path) });
  }
  facts.push({
    label: "Delivery",
    value: `${deliveryOutcomeLabel(card.outcomeKind)} · ${capitalize(card.deliverySatisfaction)}`,
  });
  if (card.childAgents.latestSummary !== undefined) {
    facts.push({ label: "Latest agent", value: card.childAgents.latestSummary });
  }
  const movedAt = threadMovedAt(card, thread);
  if (movedAt !== undefined) {
    facts.push({ label: "Last activity", value: new Date(movedAt).toLocaleString() });
  }
  return facts;
}

function withStaleness(value: ReactNode, freshness: CodeBoardCard["githubFreshness"]): ReactNode {
  return freshness === "stale" ? <>{value} · stale</> : value;
}

function observedChangesLabel(
  changes: Extract<CodeBoardCard["changedFiles"], { readonly kind: "observed" }>,
): ReactNode {
  if (changes.workingTreeClean && changes.changedPathCount === 0 && changes.stagedCount === 0) {
    return changes.committedAhead > 0
      ? `Working tree clean · ${changes.committedAhead} committed ahead`
      : "Working tree clean";
  }
  const files = `${changes.changedPathCount} changed ${changes.changedPathCount === 1 ? "file" : "files"}`;
  return (
    <>
      {files} · <DiffStat additions={changes.insertions} deletions={changes.deletions} /> ·{" "}
      {changes.stagedCount} staged · {changes.committedAhead} committed ahead
    </>
  );
}

function childAgentsLabel(agents: CodeBoardCard["childAgents"]): string | undefined {
  const parts: string[] = [];
  if (agents.active > 0) parts.push(`${agents.active} active`);
  if (agents.completed > 0) parts.push(`${agents.completed} completed`);
  if (agents.failed > 0) parts.push(`${agents.failed} failed`);
  return parts.length === 0 ? undefined : parts.join(" · ");
}

function boardStatusTone(status: CodeBoardCard["status"]): ThreadStateTone {
  switch (status) {
    case "ready":
      return "ready";
    case "in-progress":
      return "active";
    case "waiting":
      return "attention";
    case "done":
      return "done";
  }
}

function CodeProjectQuickStart(props: {
  readonly controller: CodeController;
  readonly projectId: ProjectId;
  readonly projectName?: string;
  readonly projectRoot?: string;
  readonly baseRepository?: string;
  readonly hosts?: ReadonlyArray<HostIdentity>;
  readonly providerGroups: ReadonlyArray<PickerGroup>;
  readonly selectedProviderInstanceId?: ProviderInstanceId;
  readonly selectedModelId?: ProviderModelId;
  readonly onSelectProvider?: (selection: {
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
  }) => void;
  readonly onCreateThread?: (
    input: CodeComposerSubmitInput,
    projectId: ProjectId,
  ) => boolean | void | Promise<boolean | void>;
  readonly newThreadWorkspace?: CodeNewThreadWorkspace;
  readonly onChangeNewThreadWorkspace?: (
    projectId: ProjectId,
    newThreadWorkspace: CodeNewThreadWorkspace,
  ) => Promise<boolean>;
  readonly creating?: boolean;
  readonly errorMessage?: string;
  readonly pendingMessage?: string;
  readonly remoteFacts?: WorktreeRemoteFacts;
}) {
  // Absence is not an error: a Project that never chose falls back to the
  // current checkout, which creates no worktree the user did not ask for.
  const habit = resolveCodeNewThreadWorkspace({
    type: "code",
    ...(props.newThreadWorkspace === undefined
      ? {}
      : { newThreadWorkspace: props.newThreadWorkspace }),
  });
  const onChangeNewThreadWorkspace = props.onChangeNewThreadWorkspace;
  return (
    <section aria-label="Code quick start" className="code-project-overview__quick-start">
      <header className="code-project-overview__section-header">
        <h2>Start a Code thread</h2>
      </header>
      {props.onCreateThread === undefined ? (
        <p className="code-project-overview__note" role="status">
          Starting a thread here needs a connection to this computer.
        </p>
      ) : props.controller.status !== "ready" || props.controller.bootstrap === undefined ? (
        <p className="code-project-overview__note" role="status">
          Waiting to connect to this computer.
        </p>
      ) : (
        <>
          {onChangeNewThreadWorkspace === undefined ? null : (
            <label className="code-project-overview__habit">
              <span>New threads start in</span>
              <OctantSelectField
                aria-label="New threads start in"
                onValueChange={(value) =>
                  void onChangeNewThreadWorkspace(props.projectId, value as CodeNewThreadWorkspace)
                }
                options={[
                  { id: "current-checkout", label: "This Project's current checkout" },
                  { id: "managed-worktree", label: "A managed worktree Octant creates" },
                ]}
                value={habit}
              />
            </label>
          )}
          <CodeComposerAdapter
            {...(props.hosts === undefined ? {} : { hosts: props.hosts })}
            newThreadWorkspace={habit}
            projectId={props.projectId}
            {...(props.projectName === undefined ? {} : { projectName: props.projectName })}
            {...(props.projectRoot === undefined ? {} : { projectRoot: props.projectRoot })}
            {...(props.baseRepository === undefined
              ? {}
              : { baseRepository: props.baseRepository })}
            defaultPermissionMode={defaultPermissionModeFor({
              settings: props.controller.bootstrap.settings,
            })}
            defaultPermissionPersistence={
              props.controller.bootstrap.settings.defaultPermissionPersistence
            }
            {...(props.controller.bootstrap.settings.worktrees === undefined
              ? {}
              : { worktreeSettings: props.controller.bootstrap.settings.worktrees })}
            providerGroups={props.providerGroups}
            {...(props.selectedProviderInstanceId === undefined
              ? {}
              : { selectedProviderInstanceId: props.selectedProviderInstanceId })}
            {...(props.selectedModelId === undefined
              ? {}
              : { selectedModelId: props.selectedModelId })}
            onSelectProvider={props.onSelectProvider ?? (() => {})}
            onCreateThread={(input) => props.onCreateThread?.(input, props.projectId)}
            // Escape should not discard the inline draft; a failed or cancelled
            // create remains available for an explicit retry.
            onCancel={() => undefined}
            {...(props.creating === undefined ? {} : { creating: props.creating })}
            {...(props.errorMessage === undefined ? {} : { errorMessage: props.errorMessage })}
            {...(props.pendingMessage === undefined
              ? {}
              : { pendingMessage: props.pendingMessage })}
            {...(props.remoteFacts === undefined ? {} : { worktreeRemoteFacts: props.remoteFacts })}
            execute={props.controller.execute}
          />
        </>
      )}
    </section>
  );
}

function boardStatusLabel(status: CodeBoardCard["status"]): string {
  switch (status) {
    case "ready":
      return "Ready";
    case "in-progress":
      return "In progress";
    case "waiting":
      return "Waiting";
    case "done":
      return "Done";
  }
}

function deliveryOutcomeLabel(kind: CodeBoardCard["outcomeKind"]): string {
  switch (kind) {
    case "investigation-result":
      return "Investigation result";
    case "local-implementation":
      return "Local implementation";
    case "opened-pr":
      return "Opened pull request";
    case "merged-pr":
      return "Merged pull request";
  }
}

function capitalize(value: string): string {
  return value.slice(0, 1).toUpperCase() + value.slice(1).replaceAll("-", " ");
}

function headLabel(
  head:
    | { readonly kind: "branch"; readonly name: string }
    | { readonly kind: "detached" }
    | { readonly kind: "none" },
): string {
  return head.kind === "branch"
    ? head.name
    : head.kind === "detached"
      ? "Detached HEAD"
      : "No Git repository";
}

function lifecycleLabel(lifecycle: "waiting" | "interrupted"): string {
  return lifecycle === "waiting" ? "Waiting" : "Interrupted";
}

function lifecycleSummary(lifecycle: "active" | "archived" | "waiting" | "interrupted"): string {
  switch (lifecycle) {
    case "active":
      return "Active";
    case "archived":
      return "Archived";
    case "waiting":
      return "Waiting";
    case "interrupted":
      return "Interrupted";
  }
}

function policyLabel(policy: ProviderExecutionPolicy): string {
  switch (policy) {
    case "plan":
      return "Plan · read-only";
    case "approval-gated":
      return "Ask for approvals";
    case "auto-accept-edits":
      return "Auto-accept edits";
    case "full-access":
      return "Full access";
    default:
      return policy;
  }
}
