import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import {
  isThreadPendingRequest,
  decodeFleetActivity,
  MAX_FLEET_ACTIVITY_THREADS,
  MAX_FLEET_ACTIVITY_TITLE_LENGTH,
  type FleetActivity,
  type FleetActivitySource,
  type FleetActivityThread,
  type PendingRequest,
  type PendingRequestList,
  type ProductSurfaceSettings,
  type ProjectId,
  type WindowId,
  type WindowWorkspace,
} from "@octant/contracts";
import { admissionSet } from "@octant/domain/shell-policy";
import { enabledModes } from "@octant/domain";
import type { PrincipalKind } from "@octant/domain/remote-access-policy";
import type { WaitingAsk } from "@octant/contracts/pending-requests";
import type { ClientPrincipal } from "./clientPrincipal";

/**
 * The windows the menu bar's fleet read asks about waiting subagents: one saved
 * local window per distinct Work/Code binding pair, whether or not that window
 * is open now, because the menu bar exists for the moment no window is. A
 * window bound to no Project could open no parent and adds nothing. The host
 * keeps a workspace row for every window it ever saved — one dogfooding host
 * held 90, of which 52 were bound to a few checkout Projects — while what a window
 * can answer depends only on what it binds, and the menu bar asks every 2 s, so
 * the second window with the same binding only repeated the read.
 */
export function windowsBoundToAProject(
  workspaces: ReadonlyArray<{ readonly workspace: WindowWorkspace }>,
): ReadonlyArray<WindowId> {
  const windows: WindowId[] = [];
  const seen = new Set<string>();
  for (const { workspace } of workspaces) {
    const { work, code } = workspace.contextByMode;
    if (work.projectId == null && code.projectId == null) continue;
    const key = `${reachKey(workspace, THREAD_ROUTE.folder)}|${reachKey(workspace, THREAD_ROUTE.checkout)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    windows.push(workspace.windowId);
  }
  return windows;
}

/**
 * The windows the fleet read asks about Code requests: one saved local window
 * per distinct Code binding, for the same reason as the Work/Code pair above —
 * a Code reach read is identical for every window bound to the same Project.
 */
export function windowsBoundToACodeProject(
  workspaces: ReadonlyArray<{ readonly workspace: WindowWorkspace }>,
): ReadonlyArray<WindowId> {
  const windows: WindowId[] = [];
  const seen = new Set<string>();
  for (const { workspace } of workspaces) {
    const { code } = workspace.contextByMode;
    if (code.projectId == null) continue;
    const key = reachKey(workspace, THREAD_ROUTE.checkout);
    if (seen.has(key)) continue;
    seen.add(key);
    windows.push(workspace.windowId);
  }
  return windows;
}

/**
 * Two windows answer a reach read alike only when they reach the same
 * Projects: the same lead and the same Projects in their visible panes.
 */
function reachKey(workspace: WindowWorkspace, mode: FolderBoundRoute): string {
  const context = workspace.contextByMode[mode];
  const panes = admissionSet(workspace, mode).map(String).sort().join(",");
  return `${String(context.host)}:${String(context.projectId)}:${String(context.boundRoot)}:${panes}`;
}

/** A thread whose turn the journal projects as queued or running. */
export interface FleetRunningThread {
  readonly threadId: string;
  readonly title: string;
  readonly projectId?: ProjectId;
  readonly turnStartedAt?: string;
}

/** A row before the contract brands its timestamp; the final decode checks every field. */
interface FleetRow {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly title: string;
  readonly projectName?: string;
  readonly state: "needs-you" | "working";
  readonly waitKind?: FleetActivityThread["waitKind"];
  readonly activitySource: FleetActivitySource;
  readonly offerWindowId?: WindowId;
  readonly since?: string;
}

export interface FleetActivitySources {
  readonly readSettings: () => ProductSurfaceSettings;
  /** The same read `/api/pending-requests` serves this window. */
  readonly pending: (
    windowId: WindowId,
    reader: PrincipalKind,
    principal?: ClientPrincipal,
  ) => Promise<PendingRequestList>;
  /** Running threads from each mode's own navigation read, under that read's access check. */
  readonly [THREAD_ROUTE.text]: () => ReadonlyArray<FleetRunningThread>;
  readonly [THREAD_ROUTE.folder]: (
    windowId: WindowId,
  ) => Promise<ReadonlyArray<FleetRunningThread>>;
  readonly [THREAD_ROUTE.checkout]: (
    windowId: WindowId,
  ) => Promise<ReadonlyArray<FleetRunningThread>>;
  /**
   * Optional single snapshot of persisted local window workspaces shared across
   * `boundCodeWindows`, `boundProjectWindows`, and `offerWindows` within one
   * `list()` pass so SQLite is not queried and decoded three times per tick.
   */
  readonly readWindowWorkspaces?: () => ReadonlyArray<{ readonly workspace: WindowWorkspace }>;
  /**
   * Local windows whose persisted workspace binds a checkout Project. Code reach is
   * per bound window, and the menu bar's own window binds none, so its Code
   * needs-you rows are what each of these windows could answer.
   */
  readonly boundCodeWindows: (
    workspaces?: ReadonlyArray<{ readonly workspace: WindowWorkspace }>,
  ) => ReadonlyArray<WindowId>;
  /** Code approvals, questions, and decisions this window could answer. */
  readonly codePending: (windowId: WindowId) => Promise<ReadonlyArray<PendingRequest>>;
  /**
   * Local windows whose persisted workspace binds a folder or checkout Project. A
   * subagent's wait is visible only to a window bound to the parent's project,
   * and the menu bar's own window binds none, so its rows are what each of
   * these windows already lists.
   */
  readonly boundProjectWindows: (
    workspaces?: ReadonlyArray<{ readonly workspace: WindowWorkspace }>,
  ) => ReadonlyArray<WindowId>;
  /** Child approvals and questions this window could open. Answering stays on the session route. */
  readonly childPending: (windowId: WindowId) => Promise<ReadonlyArray<PendingRequest>>;
  /**
   * Persisted local windows that may hold a waiting service offer (Chat, Work,
   * or Code). A service offer belongs to the window whose turn raised it, and
   * the menu bar's own window raises none, so its offer rows gather each saved
   * local window's waiting offers. Unlike Code and subagent reads, offers are
   * keyed by window, so two windows bound to the same Project are not
   * collapsed into one.
   */
  readonly offerWindows: (
    workspaces?: ReadonlyArray<{ readonly workspace: WindowWorkspace }>,
  ) => ReadonlyArray<WindowId>;
  /** Waiting service offers this local window could still open and answer. */
  readonly offerPending: (windowId: WindowId) => Promise<ReadonlyArray<WaitingAsk>>;
  readonly projectName: (projectId: ProjectId) => string | undefined;
}

/**
 * Which threads need the person and which are running, across modes, for the
 * menu bar. It adds no authority and no state of its own: needs-you is the
 * pending-request read, plus the Code requests, subagent waits, and waiting
 * service offers each persisted local window could already open. Working is
 * each mode's journaled run state, and a thread that is both is listed once as
 * needs-you, because a held turn is still running while it waits on an answer.
 */
export class FleetActivityService {
  readonly #sources: FleetActivitySources;

  constructor(sources: FleetActivitySources) {
    this.#sources = sources;
  }

  async list(
    windowId: WindowId,
    reader: PrincipalKind = "local-window",
    principal?: ClientPrincipal,
    includeOfferWindows = false,
  ): Promise<FleetActivity> {
    const modes = enabledModes(this.#sources.readSettings());
    const localWorkspaces =
      reader === "local-window" ? this.#sources.readWindowWorkspaces?.() : undefined;
    const [pending, boundCode, boundChildren, boundOffers, work, code] = await Promise.all([
      this.#sources.pending(windowId, reader, principal),
      reader === "local-window"
        ? Promise.all(
            this.#sources
              .boundCodeWindows(localWorkspaces)
              .map((bound) => this.#sources.codePending(bound)),
          )
        : [],
      reader === "local-window"
        ? Promise.all(
            this.#sources
              .boundProjectWindows(localWorkspaces)
              .map((bound) => this.#sources.childPending(bound)),
          )
        : [],
      reader === "local-window"
        ? Promise.all(
            this.#sources
              .offerWindows(localWorkspaces)
              .map(async (bound) =>
                (await this.#sources.offerPending(bound)).map((offer) => ({ offer, owner: bound })),
              ),
          )
        : [],
      modes.includes(THREAD_ROUTE.folder) ? this.#sources[THREAD_ROUTE.folder](windowId) : [],
      this.#sources[THREAD_ROUTE.checkout](windowId),
    ]);
    const textRows = modes.includes(THREAD_ROUTE.text) ? this.#sources[THREAD_ROUTE.text]() : [];

    // Each source can have its own oldest wait. Keep the kind, source and time
    // of the same request even when a second window lists this thread too.
    const rows = new Map<string, FleetRow>();
    for (const request of [
      ...pending.requests,
      ...boundCode.flat(),
      ...boundChildren.flat().filter((request) => modes.includes(request.mode)),
    ].filter(isThreadPendingRequest)) {
      const key = `${request.mode}:${String(request.threadId)}`;
      const existing = rows.get(key);
      if (existing?.since !== undefined && existing.since <= request.requestedAt) continue;
      rows.set(
        key,
        this.#row({
          mode: request.mode,
          threadId: String(request.threadId),
          title: request.threadTitle,
          ...(request.projectId === undefined ? {} : { projectId: request.projectId }),
          state: "needs-you",
          waitKind:
            request.kind === "approval" ||
            request.kind === "child-approval" ||
            request.kind === "lead-approval"
              ? "permission"
              : "input",
          activitySource: pendingRequestSource(request),
          since: request.requestedAt,
        }),
      );
    }
    const offers = [
      ...(pending.asks ?? []).map((offer) => ({ offer, owner: windowId })),
      ...boundOffers.flat(),
    ]
      .filter(({ offer }) => offer.kind === "service-offer" && modes.includes(offer.mode))
      .toSorted(
        ({ offer: left }, { offer: right }) =>
          left.requestedAt.localeCompare(right.requestedAt) ||
          left.askId.localeCompare(right.askId),
      );
    for (const { offer, owner } of offers) {
      const key = `${offer.mode}:${String(offer.threadId)}`;
      const destination = includeOfferWindows ? { offerWindowId: owner } : {};
      const existing = rows.get(key);
      if (existing?.since !== undefined && existing.since <= offer.requestedAt) {
        // Even a newer offer can only be opened by the window that raised it.
        if (existing.offerWindowId === undefined && includeOfferWindows)
          rows.set(key, { ...existing, ...destination });
        continue;
      }
      rows.set(
        key,
        this.#row({
          ...destination,
          mode: offer.mode,
          threadId: String(offer.threadId),
          title: offer.threadTitle,
          ...(offer.projectId === undefined ? {} : { projectId: offer.projectId }),
          state: "needs-you",
          waitKind: "input",
          activitySource: "session",
          since: offer.requestedAt,
        }),
      );
    }
    const working: FleetRow[] = [];
    for (const [mode, threads] of [
      [THREAD_ROUTE.text, textRows],
      [THREAD_ROUTE.folder, work],
      [THREAD_ROUTE.checkout, code],
    ] as const) {
      for (const thread of threads) {
        if (rows.has(`${mode}:${thread.threadId}`)) continue;
        working.push(
          this.#row({
            mode,
            threadId: thread.threadId,
            title: thread.title,
            ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
            state: "working",
            activitySource: "journal",
            ...(thread.turnStartedAt === undefined ? {} : { since: thread.turnStartedAt }),
          }),
        );
      }
    }
    const ordered = [...Array.from(rows.values()).sort(oldestFirst), ...working.sort(oldestFirst)];
    return decodeFleetActivity({
      threads: ordered.slice(0, MAX_FLEET_ACTIVITY_THREADS),
      truncated: pending.truncated || ordered.length > MAX_FLEET_ACTIVITY_THREADS,
    });
  }

  #row(input: Omit<FleetRow, "projectName"> & { readonly projectId?: ProjectId }): FleetRow {
    const projectName = bounded(
      input.projectId === undefined ? undefined : this.#sources.projectName(input.projectId),
    );
    return {
      ...(input.offerWindowId === undefined ? {} : { offerWindowId: input.offerWindowId }),
      mode: input.mode,
      threadId: input.threadId,
      title: bounded(input.title) ?? "Untitled",
      ...(projectName === undefined ? {} : { projectName }),
      state: input.state,
      ...(input.waitKind === undefined ? {} : { waitKind: input.waitKind }),
      activitySource: input.activitySource,
      ...(input.since === undefined ? {} : { since: input.since }),
    };
  }
}

function oldestFirst(left: FleetRow, right: FleetRow): number {
  return (
    (left.since ?? "").localeCompare(right.since ?? "") ||
    `${left.mode}:${left.threadId}`.localeCompare(`${right.mode}:${right.threadId}`)
  );
}

/**
 * The running threads in a Work or Code navigation read: the rows its runtime
 * sidecar reports executing, which that read already folds from journaled
 * turns and runtime work. An archived row is never running work to show.
 */
export function runningThreadsFromNavigation(navigation: {
  readonly threads: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly projectId: ProjectId;
    readonly lifecycle: string;
  }>;
  readonly runtime: ReadonlyArray<{
    readonly threadId: string;
    readonly executing: boolean;
    readonly turnStartedAt?: string | undefined;
  }>;
}): ReadonlyArray<FleetRunningThread> {
  const running = new Map(
    navigation.runtime
      .filter((entry) => entry.executing)
      .map((entry) => [String(entry.threadId), entry] as const),
  );
  return navigation.threads.flatMap((thread) => {
    const live = running.get(String(thread.id));
    if (live === undefined || thread.lifecycle === "archived") return [];
    return [
      {
        threadId: String(thread.id),
        title: thread.title,
        projectId: thread.projectId,
        ...(live.turnStartedAt === undefined ? {} : { turnStartedAt: live.turnStartedAt }),
      },
    ];
  });
}

/**
 * A Work request and any finished turn's decision are journaled records; a
 * Code approval or question and a Chat question live in the provider session
 * that is parked on them. A subagent's wait, and the agent's own approval or
 * Work question, are read from the thread's live harness session.
 */
function pendingRequestSource(request: PendingRequest): FleetActivitySource {
  if (
    request.kind === "child-approval" ||
    request.kind === "child-question" ||
    request.kind === "lead-approval" ||
    request.kind === "lead-question"
  ) {
    return "session";
  }
  if (request.kind === "decision" || request.mode === THREAD_ROUTE.folder) return "journal";
  return "session";
}

function bounded(value: string | undefined): string | undefined {
  const trimmed = value?.replace(/\s+/g, " ").trim();
  if (trimmed === undefined || trimmed.length === 0) return undefined;
  return trimmed.length > MAX_FLEET_ACTIVITY_TITLE_LENGTH
    ? `${trimmed.slice(0, MAX_FLEET_ACTIVITY_TITLE_LENGTH - 1)}…`
    : trimmed;
}
