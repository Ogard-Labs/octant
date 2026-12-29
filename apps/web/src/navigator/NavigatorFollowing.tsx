import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import "../styles/board.css";
import "../activeWork/active-work.css";
import type { NavigatorAssistantClient } from "@octant/client-runtime";
import type { ActiveWorkClient } from "@octant/client-runtime/active-work-client";
import {
  LOCAL_HOST_ID,
  decodeThreadId,
  type NavigatorBriefing,
  type NavigatorBriefingDecision,
  type NavigatorBriefingItem,
  type NavigatorFollowedThread,
  type NavigatorSavedCandidate,
  type NavigatorSavedEntryRole,
  type NavigatorSavedEntryState,
  type NavigatorSavedOpenTarget,
  type NavigatorSavedTarget,
  type ThreadId,
} from "@octant/contracts";
import type { ActiveWorkRow } from "@octant/contracts/active-work";
import {
  groupNavigatorSavedEntries,
  navigatorSavedSelectionId,
  type NavigatorSavedProjectGroup,
} from "@octant/domain";
import { threadBoardGroup, type ThreadBoardGroup } from "@octant/domain/thread-board-policy";
import type { StatusPresentation } from "@octant/theme/status-presentation";
import { WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useThreadActivityRevision } from "../polling/ThreadActivityRevisions";
import { samePollingData } from "../polling/samePollingData";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { AskAnswer, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { MessageSquare, Network, Plus, Search, X } from "../ui/icons";
import { StateWord, StatusMark } from "../ui/StatusMark";
import {
  buildNavigatorSavedTarget,
  isNavigatorAuthFailure,
  useNavigatorSavedFollowing,
  useNavigatorSavedFollowingContext,
  type NavigatorSavedFollowingController,
} from "./useNavigatorSavedFollowing";

/**
 * A finished thread is noticed within this long while Navigator is on screen.
 * The window's change feed does not reach every Navigator front, so the list
 * reads on this beat as Navigator's cards do when idle.
 */
const FOLLOWING_POLL_MS = 5_000;

export type NavigatorFollowingClient = Pick<
  NavigatorAssistantClient,
  | "listFollowed"
  | "clearFollowed"
  | "readSavedFollowing"
  | "listSavedFollowingCandidates"
  | "saveFollowing"
  | "removeSavedFollowing"
  | "clearSavedFollowing"
  | "requestFollowingBriefing"
  | "dismissFollowingBriefing"
  | "resolveSavedFollowingOpen"
>;

/** What a window lends Navigator's panel so it can follow threads and coordinators across Projects. */
export interface NavigatorFollowingClients {
  readonly client: NavigatorFollowingClient;
  /** This computer's active work, the reading the Agents page and its digest show. */
  readonly activeWork: ActiveWorkClient;
  /** Opens a thread (or permanent Project conversation when `openSaved` is absent). */
  readonly openThread: (thread: {
    readonly mode: FolderBoundRoute;
    readonly threadId: string;
  }) => void;
  /** Opens any accessible saved selection, including untouched permanent Project conversations and Chat threads. */
  readonly openSaved?: (target: NavigatorSavedOpenTarget) => void;
  /** Optional shared controller so Navigator and source menus update together. */
  readonly savedController?: NavigatorSavedFollowingController;
  /** Revision token bumped when workspace/Project access changes. */
  readonly accessRevision?: unknown;
}

/** How a recent followed thread is doing, by the window's own reading; `unknown` until it has one. */
type FollowedState = ThreadBoardGroup | "unknown";

const FOLLOWED_PRESENTATION: Readonly<Record<FollowedState, StatusPresentation>> = {
  ...WORK_GROUP_PRESENTATION,
  unknown: { tone: "neutral", glyph: "clock", label: "Checking…" },
};

const SAVED_STATE_PRESENTATION: Readonly<Record<NavigatorSavedEntryState, StatusPresentation>> = {
  "needs-you": WORK_GROUP_PRESENTATION["needs-you"],
  failed: { tone: "negative", glyph: "x-circle", label: "Failed" },
  blocked: { tone: "held", glyph: "alert", label: "Blocked" },
  working: WORK_GROUP_PRESENTATION.working,
  waiting: WORK_GROUP_PRESENTATION.waiting,
  paused: WORK_GROUP_PRESENTATION.paused,
  finished: WORK_GROUP_PRESENTATION.finished,
  idle: { tone: "neutral", glyph: "dot", label: "Idle" },
  settled: WORK_GROUP_PRESENTATION.done,
  stale: { tone: "neutral", glyph: "clock-fading", label: "Stale" },
  unavailable: { tone: "neutral", glyph: "alert", label: "Unavailable" },
};

/**
 * Navigator's Following panel:
 *
 * - **Saved**: durable, explicit personal selections of eligible ordinary
 *   threads, named coordinators, workers, and permanent Project conversations
 *   across Projects, restored by stable identity across reloads and restarts.
 *   Reopening the list never starts a provider turn or requests a briefing;
 *   only explicit **Report back** generates a verified on-demand briefing.
 * - **Recent**: the existing window-local list of up to 8 threads Navigator's
 *   confirmed cards started or messaged, kept private to this window.
 */
export function NavigatorFollowing(props: {
  readonly following: NavigatorFollowingClients | undefined;
  /** Navigator is replying; a Recent chat report asked now would wait behind that reply. */
  readonly turnActive: boolean;
  readonly className?: string;
  /** Compact mode when mounted inside a thread dock tab or narrow container. */
  readonly narrow?: boolean;
  /** Sends a Recent report into Navigator's conversation as the person's turn; false when not taken. */
  readonly onReport: (prompt: string) => Promise<boolean>;
}) {
  const { following } = props;
  const contextSaved = useNavigatorSavedFollowingContext();
  const externalSaved = following?.savedController ?? contextSaved;
  const localSaved = useNavigatorSavedFollowing(
    externalSaved === undefined ? following?.client : undefined,
    {
      enabled: externalSaved === undefined && following?.client.readSavedFollowing !== undefined,
      accessRevision: following?.accessRevision,
    },
  );
  const saved = externalSaved ?? localSaved;
  const supportsSaved = following?.client.readSavedFollowing !== undefined || saved.supported;

  const [recentThreads, setRecentThreads] = useState<ReadonlyArray<NavigatorFollowedThread>>([]);
  const [recentStates, setRecentStates] = useState<Readonly<Record<string, FollowedState>>>({});
  const [recentBusy, setRecentBusy] = useState(false);
  const [recentMessage, setRecentMessage] = useState<string>();
  const [activeTab, setActiveTab] = useState<"saved" | "recent">("saved");
  const userPickedTab = useRef(false);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [browseQuery, setBrowseQuery] = useState("");
  const [candidates, setCandidates] = useState<ReadonlyArray<NavigatorSavedCandidate>>([]);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const [candidatesError, setCandidatesError] = useState<string>();
  const revision = useThreadActivityRevision("toolApprovals");
  const accessRevision = following?.accessRevision;
  const client = following?.client;
  const activeWorkRef = useRef(following?.activeWork);
  activeWorkRef.current = following?.activeWork;
  const clientRef = useRef(client);
  const browseEpochRef = useRef(0);
  const browseAbortRef = useRef<AbortController | null>(null);
  const recentEpochRef = useRef(0);
  const recentAbortRef = useRef<AbortController | null>(null);
  const browseAccessRevisionRef = useRef(accessRevision);
  const authInvalidationEpoch = saved.authInvalidationEpoch ?? 0;
  const prevAuthInvalidationEpochRef = useRef(authInvalidationEpoch);
  const notifyAuthFailureRef = useRef(saved.notifyAuthFailure);
  notifyAuthFailureRef.current = saved.notifyAuthFailure;

  const invalidateAuthScopedReads = useCallback(() => {
    browseEpochRef.current += 1;
    browseAbortRef.current?.abort();
    browseAbortRef.current = null;
    recentEpochRef.current += 1;
    recentAbortRef.current?.abort();
    recentAbortRef.current = null;
    setCandidates([]);
    setCandidatesLoading(false);
    setRecentThreads([]);
    setRecentStates({});
  }, []);

  useLayoutEffect(() => {
    if (clientRef.current !== client) {
      clientRef.current = client;
      browseEpochRef.current += 1;
      browseAbortRef.current?.abort();
      browseAbortRef.current = null;
      recentEpochRef.current += 1;
      recentAbortRef.current?.abort();
      recentAbortRef.current = null;
    }
  }, [client]);

  useLayoutEffect(() => {
    if (saved.subscribeAuthInvalidation === undefined) return;
    return saved.subscribeAuthInvalidation(invalidateAuthScopedReads);
  }, [invalidateAuthScopedReads, saved.subscribeAuthInvalidation]);

  useLayoutEffect(() => {
    if (prevAuthInvalidationEpochRef.current !== authInvalidationEpoch) {
      prevAuthInvalidationEpochRef.current = authInvalidationEpoch;
      invalidateAuthScopedReads();
    }
  }, [authInvalidationEpoch, invalidateAuthScopedReads]);

  useEffect(
    () => () => {
      browseEpochRef.current += 1;
      browseAbortRef.current?.abort();
      browseAbortRef.current = null;
      recentEpochRef.current += 1;
      recentAbortRef.current?.abort();
      recentAbortRef.current = null;
    },
    [],
  );

  useEffect(() => {
    setRecentThreads([]);
    setRecentStates({});
    setBrowseOpen(false);
    setBrowseQuery("");
    setCandidates([]);
    setCandidatesError(undefined);
    setCandidatesLoading(false);
    userPickedTab.current = false;
  }, [client]);

  const refreshRecent = useCallback(
    async (outerSignal: AbortSignal) => {
      if (client === undefined) return;
      const requestClient = client;
      const requestEpoch = ++recentEpochRef.current;
      const controller = new AbortController();
      recentAbortRef.current?.abort();
      recentAbortRef.current = controller;
      const onOuterAbort = () => controller.abort();
      if (outerSignal.aborted) {
        controller.abort();
      } else {
        outerSignal.addEventListener("abort", onOuterAbort, { once: true });
      }
      const isStale = () =>
        controller.signal.aborted ||
        outerSignal.aborted ||
        requestEpoch !== recentEpochRef.current ||
        clientRef.current !== requestClient;
      try {
        let listed: ReadonlyArray<NavigatorFollowedThread>;
        try {
          listed = await requestClient.listFollowed(controller.signal);
        } catch (caught) {
          if (isStale()) return;
          if (isNavigatorAuthFailure(caught)) {
            invalidateAuthScopedReads();
            notifyAuthFailureRef.current?.(
              caught instanceof Error && caught.message.trim().length > 0
                ? caught.message
                : "Navigator is not authorized for this window.",
            );
          }
          return;
        }
        if (isStale()) return;
        setRecentThreads((current) => (samePollingData(current, listed) ? current : listed));
        if (listed.length === 0) {
          setRecentStates((current) => (Object.keys(current).length === 0 ? current : {}));
          return;
        }
        const activeWork = activeWorkRef.current;
        if (activeWork === undefined) return;
        const answer = await activeWork.read(controller.signal);
        if (isStale()) return;
        const next = followedStates(listed, answer.status === "answered" ? answer.work : undefined);
        setRecentStates((current) => (samePollingData(current, next) ? current : next));
      } finally {
        outerSignal.removeEventListener("abort", onOuterAbort);
        if (recentAbortRef.current === controller) {
          recentAbortRef.current = null;
        }
      }
    },
    [client, invalidateAuthScopedReads],
  );
  useVisibleRefresh(client === undefined ? undefined : refreshRecent, revision, FOLLOWING_POLL_MS);

  // If the person has only window-local Recent entries and no Saved selections yet
  // (and has not explicitly chosen a tab), show Recent immediately so existing
  // Recent workflows stay one click away.
  useEffect(() => {
    if (userPickedTab.current) return;
    if (saved.state.entries.length === 0 && recentThreads.length > 0 && !browseOpen) {
      setActiveTab("recent");
    } else if (saved.state.entries.length > 0) {
      setActiveTab("saved");
    }
  }, [browseOpen, recentThreads.length, saved.state.entries.length]);

  useEffect(() => {
    const accessChanged = browseAccessRevisionRef.current !== accessRevision;
    browseAccessRevisionRef.current = accessRevision;
    if (!browseOpen) {
      browseEpochRef.current += 1;
      browseAbortRef.current?.abort();
      browseAbortRef.current = null;
      setCandidates([]);
      setCandidatesError(undefined);
      setCandidatesLoading(false);
      return;
    }
    const listCandidates = client?.listSavedFollowingCandidates;
    if (listCandidates === undefined) return;
    const controller = new AbortController();
    browseAbortRef.current?.abort();
    browseAbortRef.current = controller;
    const requestEpoch = ++browseEpochRef.current;
    const requestClient = client;
    // Clear stale candidates immediately on access change so revoked titles
    // never linger while the fresh authorized list loads.
    if (accessChanged) {
      setCandidates([]);
    }
    setCandidatesLoading(true);
    setCandidatesError(undefined);
    void listCandidates(controller.signal)
      .then((next) => {
        if (
          controller.signal.aborted ||
          requestEpoch !== browseEpochRef.current ||
          clientRef.current !== requestClient
        ) {
          return;
        }
        setCandidates(next);
      })
      .catch((caught: unknown) => {
        if (
          controller.signal.aborted ||
          requestEpoch !== browseEpochRef.current ||
          clientRef.current !== requestClient
        ) {
          return;
        }
        const message =
          caught instanceof Error && caught.message.trim().length > 0
            ? caught.message
            : "Could not load available conversations. Try again.";
        if (isNavigatorAuthFailure(caught)) {
          invalidateAuthScopedReads();
          notifyAuthFailureRef.current?.(message);
        }
        setCandidatesError(message);
      })
      .finally(() => {
        if (browseAbortRef.current === controller) {
          browseAbortRef.current = null;
        }
        if (requestEpoch === browseEpochRef.current && clientRef.current === requestClient) {
          setCandidatesLoading(false);
        }
      });
    return () => {
      controller.abort();
      if (browseAbortRef.current === controller) {
        browseAbortRef.current = null;
      }
    };
  }, [accessRevision, browseOpen, client, invalidateAuthScopedReads, revision]);

  const groupedSaved = useMemo(
    () => groupNavigatorSavedEntries(saved.state.entries),
    [saved.state.entries],
  );

  const filteredCandidates = useMemo(() => {
    const q = browseQuery.trim().toLowerCase();
    if (q.length === 0) return candidates;
    return candidates.filter((candidate) => {
      const haystack = [
        candidate.title,
        candidate.projectName ?? "No Project",
        candidate.hostName,
        roleLabel(candidate.role),
        candidate.ownerCoordinator?.title ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [browseQuery, candidates]);

  const candidatesByProject = useMemo(() => {
    const buckets = new Map<
      string,
      {
        readonly key: string;
        readonly projectName: string;
        readonly hostName: string;
        readonly items: NavigatorSavedCandidate[];
      }
    >();
    const hosts = new Set(filteredCandidates.map((c) => String(c.hostId)));
    const showHost =
      hosts.size > 1 || filteredCandidates.some((c) => String(c.hostId) !== String(LOCAL_HOST_ID));
    for (const candidate of filteredCandidates) {
      const key = `${String(candidate.hostId)}:${candidate.projectId === null ? "no-project" : String(candidate.projectId)}`;
      let bucket = buckets.get(key);
      if (bucket === undefined) {
        bucket = {
          key,
          projectName: candidate.projectName ?? "No Project",
          hostName: candidate.hostName,
          items: [],
        };
        buckets.set(key, bucket);
      }
      bucket.items.push(candidate);
    }
    return { groups: [...buckets.values()], showHost };
  }, [filteredCandidates]);

  if (following === undefined) return null;

  // Backward-compatible path for hosts/mocks that serve only window-local Recent.
  if (!supportsSaved) {
    if (recentThreads.length === 0) return null;
    const stopped = recentThreads.some((thread) => {
      const state = recentStates[followedKey(thread)] ?? "unknown";
      return state !== "working" && state !== "unknown";
    });
    return (
      <OctantApprovalCard
        actions={
          <>
            <AskAnswer disabled={recentBusy} onClick={() => void clearRecent()} tone="way-out">
              Clear
            </AskAnswer>
            <AskAnswer
              disabled={recentBusy || !stopped || props.turnActive}
              onClick={() => void reportRecent()}
              tone="proceed"
            >
              Report back
            </AskAnswer>
          </>
        }
        {...(props.className === undefined ? {} : { className: props.className })}
        context={
          <ul className="active-work__rows">
            {recentThreads.map((thread) => {
              const state = recentStates[followedKey(thread)] ?? "unknown";
              return (
                <li key={followedKey(thread)}>
                  <OctantButton
                    className="active-work__row"
                    onClick={() =>
                      following.openThread({ mode: thread.mode, threadId: thread.threadId })
                    }
                    type="button"
                    variant="bare"
                  >
                    <StatusMark state={FOLLOWED_PRESENTATION[state]} />
                    <span className="active-work__title">{thread.title}</span>
                    <span className="active-work__reason oct-meta">
                      {FOLLOWED_PRESENTATION[state].label}
                    </span>
                  </OctantButton>
                </li>
              );
            })}
          </ul>
        }
        detail="Threads Navigator started or messaged for you"
        error={recentMessage}
        kind="proposal"
        label="Following"
        summary="Following"
      />
    );
  }

  async function openTarget(target: NavigatorSavedOpenTarget, decisionId?: string): Promise<void> {
    if (following === undefined) return;
    let authorizedTarget: NavigatorSavedOpenTarget | undefined = target;
    if (
      saved.resolveOpen !== undefined &&
      following.client.resolveSavedFollowingOpen !== undefined
    ) {
      authorizedTarget = await saved.resolveOpen(target, decisionId);
      if (authorizedTarget === undefined) return;
    }
    if (following.openSaved !== undefined) {
      following.openSaved(authorizedTarget);
      return;
    }
    if (
      authorizedTarget.kind === "thread" &&
      (authorizedTarget.mode === "code" || authorizedTarget.mode === "work")
    ) {
      following.openThread({
        mode: authorizedTarget.mode,
        threadId: String(authorizedTarget.threadId),
      });
    } else if (
      authorizedTarget.kind === "project-conversation" &&
      authorizedTarget.threadId !== undefined
    ) {
      following.openThread({
        mode: authorizedTarget.mode,
        threadId: String(authorizedTarget.threadId),
      });
    }
  }

  function openDecisionOrigin(decision: NavigatorBriefingDecision): void {
    void openTarget(
      {
        kind: "thread",
        hostId: decision.origin.hostId,
        mode: decision.origin.mode,
        threadId: decision.origin.threadId,
        projectId: decision.origin.projectId,
        ...(decision.origin.requestId === undefined
          ? {}
          : { requestId: decision.origin.requestId }),
        ...(decision.origin.childRunId === undefined
          ? {}
          : { childRunId: decision.origin.childRunId }),
      },
      decision.decisionId,
    );
  }

  async function reportRecent() {
    if (recentBusy) return;
    setRecentBusy(true);
    setRecentMessage(undefined);
    try {
      const titles = recentThreads.map((thread) => `"${thread.title}"`).join(", ");
      const sent = await props.onReport(
        `Report on the threads you started or messaged: ${titles}.`,
      );
      if (!sent) setRecentMessage("Navigator did not take the request. Try again.");
    } finally {
      setRecentBusy(false);
    }
  }

  async function clearRecent() {
    if (following === undefined || recentBusy) return;
    const requestClient = following.client;
    const requestEpoch = ++recentEpochRef.current;
    setRecentMessage(undefined);
    try {
      const left = await requestClient.clearFollowed();
      if (requestEpoch !== recentEpochRef.current || clientRef.current !== requestClient) return;
      setRecentThreads(left);
    } catch (caught) {
      if (requestEpoch !== recentEpochRef.current || clientRef.current !== requestClient) return;
      if (isNavigatorAuthFailure(caught)) {
        invalidateAuthScopedReads();
        notifyAuthFailureRef.current?.(
          caught instanceof Error && caught.message.trim().length > 0
            ? caught.message
            : "Navigator is not authorized for this window.",
        );
      }
      setRecentMessage("The list could not be cleared. Try again.");
    }
  }

  async function saveFromRecent(thread: NavigatorFollowedThread) {
    let threadId: ThreadId;
    try {
      threadId = decodeThreadId(thread.threadId);
    } catch {
      return;
    }
    // Look up projectId if active work already has it; otherwise server resolves from threadId.
    const target: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: thread.mode,
      projectId: null,
      threadId,
    };
    const ok = await saved.follow(target);
    if (ok) {
      userPickedTab.current = true;
      setActiveTab("saved");
    }
  }

  const recentStopped = recentThreads.some((thread) => {
    const state = recentStates[followedKey(thread)] ?? "unknown";
    return state !== "working" && state !== "unknown";
  });

  const savedCount = saved.state.entries.length;
  const recentCount = recentThreads.length;
  const uniqueDecisionCount = saved.state.uniqueDecisionCount;
  const briefing = saved.state.briefing;

  return (
    <section
      aria-label="Following"
      className={[
        "navigator-following",
        ...(props.narrow === true ? ["navigator-following--narrow"] : []),
        ...(props.className === undefined ? [] : [props.className]),
      ].join(" ")}
    >
      <header className="navigator-following__header">
        <div className="navigator-following__title-row">
          <h3 className="navigator-following__title">Following</h3>
          <div aria-label="Following view" className="navigator-following__tabs" role="tablist">
            <OctantButton
              aria-selected={activeTab === "saved"}
              className="navigator-following__tab"
              data-selected={activeTab === "saved" ? "true" : undefined}
              onClick={() => {
                userPickedTab.current = true;
                setActiveTab("saved");
              }}
              role="tab"
              size="xs"
              type="button"
              variant="bare"
            >
              Saved{savedCount > 0 ? ` (${String(savedCount)})` : ""}
            </OctantButton>
            <OctantButton
              aria-selected={activeTab === "recent"}
              className="navigator-following__tab"
              data-selected={activeTab === "recent" ? "true" : undefined}
              onClick={() => {
                userPickedTab.current = true;
                setActiveTab("recent");
                setBrowseOpen(false);
              }}
              role="tab"
              size="xs"
              type="button"
              variant="bare"
            >
              Recent{recentCount > 0 ? ` (${String(recentCount)})` : ""}
            </OctantButton>
          </div>
          {activeTab === "saved" && uniqueDecisionCount > 0 ? (
            <span className="navigator-following__decision-count" role="status">
              {uniqueDecisionCount === 1
                ? "1 decision"
                : `${String(uniqueDecisionCount)} decisions`}
            </span>
          ) : null}
        </div>
        <div className="navigator-following__actions">
          {activeTab === "saved" ? (
            <>
              <OctantButton
                aria-expanded={browseOpen}
                disabled={saved.busy}
                onClick={() => {
                  userPickedTab.current = true;
                  setActiveTab("saved");
                  setBrowseOpen((open) => !open);
                }}
                size="xs"
                type="button"
                variant="ghost"
              >
                <Plus aria-hidden="true" size={12} />
                {browseOpen ? "Done" : "Browse"}
              </OctantButton>
              {savedCount > 0 ? (
                <OctantButton
                  disabled={saved.busy}
                  onClick={() => void saved.clearSaved()}
                  size="xs"
                  type="button"
                  variant="ghost"
                >
                  Clear saved
                </OctantButton>
              ) : null}
              <OctantButton
                disabled={saved.busy || savedCount === 0}
                onClick={() => void saved.requestBriefing()}
                size="xs"
                type="button"
                variant="secondary"
              >
                Report back
              </OctantButton>
            </>
          ) : (
            <>
              {recentCount > 0 ? (
                <OctantButton
                  disabled={recentBusy}
                  onClick={() => void clearRecent()}
                  size="xs"
                  type="button"
                  variant="ghost"
                >
                  Clear
                </OctantButton>
              ) : null}
              <OctantButton
                disabled={recentBusy || recentCount === 0 || !recentStopped || props.turnActive}
                onClick={() => void reportRecent()}
                size="xs"
                type="button"
                variant="secondary"
              >
                Report back
              </OctantButton>
            </>
          )}
        </div>
      </header>

      {saved.error === undefined || activeTab !== "saved" ? null : (
        <OctantAlert className="navigator-following__alert" tone="warning">
          {saved.error}
        </OctantAlert>
      )}
      {recentMessage === undefined || activeTab !== "recent" ? null : (
        <OctantAlert className="navigator-following__alert" tone="warning">
          {recentMessage}
        </OctantAlert>
      )}

      {activeTab === "saved" ? (
        <div className="navigator-following__panel" role="tabpanel">
          {browseOpen ? (
            <div
              aria-label="Browse conversations to follow"
              className="navigator-following__browse"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setBrowseOpen(false);
                }
              }}
            >
              <div className="navigator-following__browse-search">
                <Search aria-hidden="true" className="oct-meta" size={16} />
                <OctantInput
                  aria-label="Filter threads and coordinators"
                  onChange={(event) => setBrowseQuery(event.target.value)}
                  placeholder="Filter Projects, coordinators, or threads…"
                  value={browseQuery}
                />
              </div>
              {candidatesError === undefined ? null : (
                <OctantAlert tone="warning">{candidatesError}</OctantAlert>
              )}
              {candidatesLoading && candidates.length === 0 ? (
                <p className="navigator-following__empty oct-meta" role="status">
                  Loading conversations…
                </p>
              ) : candidatesByProject.groups.length === 0 ? (
                <p className="navigator-following__empty oct-meta" role="status">
                  {browseQuery.trim().length > 0
                    ? "No matching threads or coordinators."
                    : "No eligible conversations found."}
                </p>
              ) : (
                <div className="navigator-following__browse-groups">
                  {candidatesByProject.groups.map((group) => (
                    <div className="navigator-following__group" key={group.key}>
                      <div className="navigator-following__group-head oct-meta">
                        <span>{group.projectName}</span>
                        {candidatesByProject.showHost ? (
                          <span className="navigator-following__host">{group.hostName}</span>
                        ) : null}
                      </div>
                      <ul className="navigator-following__rows">
                        {group.items.map((candidate) => {
                          const currentlySaved = saved.isSaved(candidate.target);
                          return (
                            <li
                              className="navigator-following__row-wrap"
                              data-selected={currentlySaved ? "true" : undefined}
                              key={String(candidate.selectionId)}
                            >
                              <div className="navigator-following__candidate-info">
                                <RoleIcon role={candidate.role} />
                                <span className="navigator-following__row-title">
                                  {candidate.title}
                                </span>
                                <span className="navigator-following__row-meta oct-meta">
                                  {roleLabel(candidate.role)}
                                  {candidate.ownerCoordinator === undefined
                                    ? ""
                                    : ` · ${candidate.ownerCoordinator.title}`}
                                </span>
                              </div>
                              <OctantButton
                                aria-pressed={currentlySaved}
                                disabled={saved.busy}
                                onClick={async () => {
                                  await saved.toggle(candidate.target);
                                }}
                                size="xs"
                                type="button"
                                variant={currentlySaved ? "secondary" : "ghost"}
                              >
                                {currentlySaved ? "Following" : "Follow"}
                              </OctantButton>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {briefing === null ? null : (
            <BriefingView
              briefing={briefing}
              busy={saved.busy}
              identifyHost={groupedSaved.identifyHost}
              onDismiss={() => void saved.dismissBriefing()}
              onOpenDecision={openDecisionOrigin}
              onOpenItem={(item) => void openTarget(item.openTarget)}
            />
          )}

          {savedCount === 0 ? (
            <p className="navigator-following__empty oct-meta">
              No saved selections yet. Use Browse or any thread, coordinator, or Project menu to
              follow work across Projects.
            </p>
          ) : (
            <div className="navigator-following__groups">
              {groupedSaved.groups.map((group) => (
                <SavedProjectGroupSection
                  busy={saved.busy}
                  group={group}
                  identifyHost={groupedSaved.identifyHost}
                  key={group.key}
                  onOpen={(target) => void openTarget(target)}
                  onUnfollow={(selectionId) => void saved.unfollow(selectionId)}
                />
              ))}

              {groupedSaved.unavailable.length === 0 ? null : (
                <div
                  aria-label="Unavailable selections"
                  className="navigator-following__group navigator-following__group--unavailable"
                >
                  <div className="navigator-following__group-head oct-meta">
                    <span>Unavailable</span>
                  </div>
                  <ul className="navigator-following__rows">
                    {groupedSaved.unavailable.map((entry) => (
                      <li className="navigator-following__row-wrap" key={String(entry.selectionId)}>
                        <div className="navigator-following__row-static">
                          <StateWord state={SAVED_STATE_PRESENTATION[entry.state]} />
                          <span className="navigator-following__row-meta oct-meta">
                            {entry.reason}
                          </span>
                        </div>
                        <OctantButton
                          aria-label="Unfollow unavailable selection"
                          disabled={saved.busy}
                          onClick={() => void saved.unfollow(entry.selectionId)}
                          size="xs"
                          type="button"
                          variant="ghost"
                        >
                          Unfollow
                        </OctantButton>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="navigator-following__panel" role="tabpanel">
          {recentThreads.length === 0 ? (
            <p className="navigator-following__empty oct-meta">
              Recent confirmed Navigator starts and messages in this window appear here (up to 8).
            </p>
          ) : (
            <>
              <p className="navigator-following__caption oct-meta">
                Recent activity in this window (up to 8). Saved selections are kept separately.
              </p>
              <ul className="navigator-following__rows">
                {recentThreads.map((thread) => {
                  const state = recentStates[followedKey(thread)] ?? "unknown";
                  let alreadySaved = false;
                  try {
                    alreadySaved = saved.isSaved({
                      kind: "thread",
                      hostId: LOCAL_HOST_ID,
                      mode: thread.mode,
                      projectId: null,
                      threadId: decodeThreadId(thread.threadId),
                    });
                  } catch {
                    alreadySaved = false;
                  }
                  return (
                    <li className="navigator-following__row-wrap" key={followedKey(thread)}>
                      <OctantButton
                        className="navigator-following__row"
                        onClick={() =>
                          following.openThread({ mode: thread.mode, threadId: thread.threadId })
                        }
                        type="button"
                        variant="bare"
                      >
                        <StatusMark state={FOLLOWED_PRESENTATION[state]} />
                        <span className="navigator-following__row-main">
                          <span className="navigator-following__row-title">{thread.title}</span>
                        </span>
                        <span className="navigator-following__row-state oct-meta">
                          {FOLLOWED_PRESENTATION[state].label}
                        </span>
                      </OctantButton>
                      {following.client.saveFollowing === undefined || alreadySaved ? null : (
                        <OctantButton
                          aria-label={`Save ${thread.title}`}
                          disabled={saved.busy}
                          onClick={() => void saveFromRecent(thread)}
                          size="xs"
                          type="button"
                          variant="ghost"
                        >
                          Save
                        </OctantButton>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function SavedProjectGroupSection(props: {
  readonly group: NavigatorSavedProjectGroup;
  readonly identifyHost: boolean;
  readonly busy: boolean;
  readonly onOpen: (target: NavigatorSavedOpenTarget) => void;
  readonly onUnfollow: (
    selectionId: NavigatorSavedProjectGroup["entries"][number]["selectionId"],
  ) => void;
}) {
  const { group } = props;
  return (
    <div className="navigator-following__group">
      <div className="navigator-following__group-head oct-meta">
        <span>{group.projectName}</span>
        {props.identifyHost ? (
          <span className="navigator-following__host">{group.hostName}</span>
        ) : null}
      </div>
      <ul className="navigator-following__rows">
        {group.entries.map((entry) => {
          const presentation = SAVED_STATE_PRESENTATION[entry.state];
          return (
            <li className="navigator-following__row-wrap" key={String(entry.selectionId)}>
              <OctantButton
                className="navigator-following__row"
                onClick={() => props.onOpen(entry.openTarget)}
                type="button"
                variant="bare"
              >
                <StatusMark state={presentation} />
                <span className="navigator-following__row-main">
                  <span className="navigator-following__row-heading">
                    <RoleIcon role={entry.role} />
                    <span className="navigator-following__row-title">{entry.title}</span>
                    {entry.role === "thread" || entry.role === "project-conversation" ? null : (
                      <span className="navigator-following__row-role oct-meta">
                        {roleLabel(entry.role)}
                      </span>
                    )}
                  </span>
                  {entry.progress === undefined ? (
                    entry.ownerCoordinator === undefined ? null : (
                      <span className="navigator-following__row-progress oct-meta">
                        Worker of {entry.ownerCoordinator.title}
                      </span>
                    )
                  ) : (
                    <span className="navigator-following__row-progress oct-meta">
                      {entry.progress.text}
                    </span>
                  )}
                </span>
                <span className="navigator-following__row-state" data-tone={presentation.tone}>
                  {presentation.label}
                </span>
              </OctantButton>
              <OctantButton
                aria-label={`Unfollow ${entry.title}`}
                disabled={props.busy}
                onClick={() => props.onUnfollow(entry.selectionId)}
                size="xs"
                type="button"
                variant="ghost"
              >
                Unfollow
              </OctantButton>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function BriefingView(props: {
  readonly briefing: NavigatorBriefing;
  readonly identifyHost: boolean;
  readonly busy: boolean;
  readonly onDismiss: () => void;
  readonly onOpenDecision: (decision: NavigatorBriefingDecision) => void;
  readonly onOpenItem: (item: NavigatorBriefingItem) => void;
}) {
  const { briefing } = props;
  const decisionCount = briefing.decisions.length;
  return (
    <section aria-label="Briefing" className="navigator-following__briefing">
      <header className="navigator-following__briefing-head">
        <div className="navigator-following__briefing-title">
          <strong>Briefing</strong>
          <span className="oct-meta">
            {decisionCount === 0
              ? "No decisions waiting"
              : decisionCount === 1
                ? "1 decision needs you"
                : `${String(decisionCount)} decisions need you`}
          </span>
          {briefing.scrubbedForAccessChange === true ? (
            <span className="oct-meta">· Updated after access changed</span>
          ) : null}
        </div>
        <OctantIconButton
          disabled={props.busy}
          label="Dismiss briefing"
          onClick={props.onDismiss}
          size="icon-sm"
          type="button"
        >
          <X aria-hidden="true" size={12} />
        </OctantIconButton>
      </header>

      {briefing.decisions.length === 0 ? null : (
        <div className="navigator-following__briefing-section">
          <h4 className="navigator-following__section-label oct-meta">Needs your decision</h4>
          <ul className="navigator-following__rows">
            {briefing.decisions.map((decision) => (
              <li className="navigator-following__briefing-decision" key={decision.decisionId}>
                <div className="navigator-following__briefing-decision-body">
                  <StatusMark state={SAVED_STATE_PRESENTATION["needs-you"]} />
                  <div className="navigator-following__row-main">
                    <span className="navigator-following__row-title">{decision.prompt}</span>
                    <span className="navigator-following__row-progress oct-meta">
                      {decision.origin.threadTitle}
                      {decision.ownerCoordinator === undefined
                        ? ""
                        : ` · ${decision.ownerCoordinator.title}`}
                      {decision.origin.projectName === undefined
                        ? ""
                        : ` · ${decision.origin.projectName}`}
                      {props.identifyHost ? ` · ${decision.origin.hostName}` : ""}
                    </span>
                  </div>
                </div>
                <OctantButton
                  onClick={() => props.onOpenDecision(decision)}
                  size="xs"
                  type="button"
                  variant="secondary"
                >
                  Open original request
                </OctantButton>
              </li>
            ))}
          </ul>
        </div>
      )}

      {briefing.blockers.length === 0 ? null : (
        <div className="navigator-following__briefing-section">
          <h4 className="navigator-following__section-label oct-meta">Blocked</h4>
          <ul className="navigator-following__rows">
            {briefing.blockers.map((item) => (
              <li
                className="navigator-following__row-wrap"
                key={`blocker:${String(item.selectionId)}`}
              >
                <OctantButton
                  className="navigator-following__row"
                  onClick={() => props.onOpenItem(item)}
                  type="button"
                  variant="bare"
                >
                  <StatusMark state={SAVED_STATE_PRESENTATION[item.state]} />
                  <span className="navigator-following__row-main">
                    <span className="navigator-following__row-title">
                      {item.title}
                      {item.projectName === undefined ? "" : ` · ${item.projectName}`}
                    </span>
                    <span className="navigator-following__row-progress oct-meta">
                      {item.blockedBy ?? item.whatChanged}
                    </span>
                  </span>
                  <span className="navigator-following__row-state oct-meta">
                    Next: {item.nextStepOwner}
                  </span>
                </OctantButton>
              </li>
            ))}
          </ul>
        </div>
      )}

      {briefing.updates.length === 0 ? null : (
        <div className="navigator-following__briefing-section">
          <h4 className="navigator-following__section-label oct-meta">What changed & next step</h4>
          <ul className="navigator-following__rows">
            {briefing.updates.map((item) => (
              <li
                className="navigator-following__row-wrap"
                key={`update:${String(item.selectionId)}`}
              >
                <OctantButton
                  className="navigator-following__row"
                  onClick={() => props.onOpenItem(item)}
                  type="button"
                  variant="bare"
                >
                  <StatusMark state={SAVED_STATE_PRESENTATION[item.state]} />
                  <span className="navigator-following__row-main">
                    <span className="navigator-following__row-title">
                      {item.title}
                      {item.projectName === undefined ? "" : ` · ${item.projectName}`}
                      {props.identifyHost ? ` · ${item.hostName}` : ""}
                    </span>
                    <span className="navigator-following__row-progress oct-meta">
                      {item.whatChanged} · Next: {item.nextStepOwner}
                    </span>
                  </span>
                  <span
                    className="navigator-following__row-state"
                    data-tone={SAVED_STATE_PRESENTATION[item.state].tone}
                  >
                    {SAVED_STATE_PRESENTATION[item.state].label}
                  </span>
                </OctantButton>
              </li>
            ))}
          </ul>
        </div>
      )}

      {briefing.unavailableCount === 0 && briefing.staleCount === 0 ? null : (
        <p className="navigator-following__briefing-note oct-meta" role="status">
          {[
            briefing.unavailableCount > 0
              ? briefing.unavailableCount === 1
                ? "1 unavailable selection omitted."
                : `${String(briefing.unavailableCount)} unavailable selections omitted.`
              : undefined,
            briefing.staleCount > 0
              ? briefing.staleCount === 1
                ? "1 selection is stale (computer unreachable)."
                : `${String(briefing.staleCount)} selections are stale (computer unreachable).`
              : undefined,
          ]
            .filter((part): part is string => part !== undefined)
            .join(" ")}
        </p>
      )}
    </section>
  );
}

function RoleIcon(props: { readonly role: NavigatorSavedEntryRole }) {
  if (props.role === "coordinator") {
    return (
      <Network aria-hidden="true" className="navigator-following__role-icon oct-meta" size={12} />
    );
  }
  if (props.role === "project-conversation") {
    return (
      <MessageSquare
        aria-hidden="true"
        className="navigator-following__role-icon oct-meta"
        size={12}
      />
    );
  }
  return null;
}

function roleLabel(role: NavigatorSavedEntryRole): string {
  switch (role) {
    case "project-conversation":
      return "Project conversation";
    case "coordinator":
      return "Coordinator";
    case "worker":
      return "Worker";
    case "thread":
      return "Thread";
  }
}

function followedKey(thread: Pick<NavigatorFollowedThread, "mode" | "threadId">): string {
  return `${thread.mode}:${String(thread.threadId)}`;
}

/**
 * Each recent followed thread's state from this computer's active work. Active work
 * lists every thread that is not settled, so a thread a whole list leaves out has
 * finished. Without an answer nothing is claimed, and a list the host cut short
 * (it caps the rows it returns) proves nothing about a thread it leaves out.
 */
function followedStates(
  threads: ReadonlyArray<NavigatorFollowedThread>,
  work: { readonly rows: ReadonlyArray<ActiveWorkRow>; readonly truncated: boolean } | undefined,
): Readonly<Record<string, FollowedState>> {
  return Object.fromEntries(
    threads.map((thread): readonly [string, FollowedState] => {
      if (work === undefined) return [followedKey(thread), "unknown"];
      const rows = work.rows;
      const row = rows.find(
        (candidate) =>
          candidate.runId === undefined &&
          candidate.mode === thread.mode &&
          String(candidate.threadId) === String(thread.threadId),
      );
      if (row === undefined && work.truncated) return [followedKey(thread), "unknown"];
      return [followedKey(thread), row === undefined ? "finished" : threadBoardGroup(row.board)];
    }),
  );
}

export { buildNavigatorSavedTarget, navigatorSavedSelectionId };
