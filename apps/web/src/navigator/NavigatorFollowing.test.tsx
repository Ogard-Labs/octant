import { NavigatorAssistantClientFailure } from "@octant/client-runtime";
import type { ActiveWorkAnswer } from "@octant/client-runtime/active-work-client";
import { decodeActiveWorkRow, type ActiveWorkRow } from "@octant/contracts/active-work";
import {
  LOCAL_HOST_ID,
  decodeAgentRunId,
  decodeHostId,
  decodeNavigatorFollowedThread,
  decodeProjectId,
  decodeThreadId,
  decodeUtcTimestamp,
  type NavigatorBriefing,
  type NavigatorFollowedThread,
  type NavigatorResolveOpenInput,
  type NavigatorResolveOpenResult,
  type NavigatorSavedCandidate,
  type NavigatorSavedFollowingState,
  type NavigatorSavedOpenTarget,
  type NavigatorSavedSelectionId,
  type NavigatorSavedTarget,
} from "@octant/contracts";
import { navigatorSavedSelectionId, scrubNavigatorBriefing } from "@octant/domain";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NavigatorFollowing, type NavigatorFollowingClients } from "./NavigatorFollowing";
import { useNavigatorSavedFollowing } from "./useNavigatorSavedFollowing";

afterEach(cleanup);

const upload = decodeNavigatorFollowedThread({
  mode: "code",
  threadId: "dd000000-0000-4000-8000-000000000001",
  title: "Flaky upload test",
  act: "started",
  actedAt: "2026-12-01T10:00:00.000Z",
});
const incidents = decodeNavigatorFollowedThread({
  mode: "work",
  threadId: "dd000000-0000-4000-8000-000000000002",
  title: "Upload incidents",
  act: "messaged",
  actedAt: "2026-12-01T10:01:00.000Z",
});

function row(
  thread: NavigatorFollowedThread,
  status: "in-progress" | "waiting",
  reason: ActiveWorkRow["board"]["reason"] = status === "in-progress"
    ? "executing"
    : "awaiting-input",
): ActiveWorkRow {
  return decodeActiveWorkRow({
    kind: "thread",
    mode: thread.mode,
    threadId: thread.threadId,
    title: thread.title,
    board: { status, reason },
    pullRequests: [],
    issues: [],
    updatedAt: "2026-12-01T10:02:00.000Z",
  });
}

function clients(
  threads: ReadonlyArray<NavigatorFollowedThread>,
  rows: ReadonlyArray<ActiveWorkRow>,
) {
  return {
    client: {
      listFollowed: vi.fn(async () => threads),
      clearFollowed: vi.fn(async () => []),
    },
    activeWork: {
      read: vi.fn(async (): Promise<ActiveWorkAnswer> => ({
        status: "answered",
        work: { rows, truncated: false },
      })),
    },
    openThread: vi.fn(),
  } satisfies NavigatorFollowingClients;
}

function following(lent: NavigatorFollowingClients, onReport = vi.fn(async () => true)) {
  render(
    <NavigatorFollowing
      className="prompt"
      following={lent}
      onReport={onReport}
      turnActive={false}
    />,
  );
  return onReport;
}

describe("Navigator's Following list", () => {
  it("shows each followed thread with how it is doing, and opens one on a press", async () => {
    const lent = clients([incidents, upload], [row(upload, "in-progress")]);
    following(lent);

    const finished = await screen.findByRole("button", { name: /Upload incidents/ });
    expect(finished).toHaveTextContent("Finished");
    expect(screen.getByRole("button", { name: /Flaky upload test/ })).toHaveTextContent("Working");

    await userEvent.click(finished);

    expect(lent.openThread).toHaveBeenCalledWith({
      mode: "work",
      threadId: incidents.threadId,
    });
  });

  it("asks Navigator for the report as the person's turn once a thread has stopped", async () => {
    const onReport = following(clients([incidents, upload], [row(upload, "in-progress")]));

    const report = await screen.findByRole("button", { name: "Report back" });
    await waitFor(() => expect(report).toBeEnabled());
    await userEvent.click(report);

    expect(onReport).toHaveBeenCalledWith(
      'Report on the threads you started or messaged: "Upload incidents", "Flaky upload test".',
    );
  });

  it("offers no report while every followed thread is still working", async () => {
    const lent = clients([upload], [row(upload, "in-progress")]);
    following(lent);

    expect(await screen.findByRole("button", { name: /Flaky upload test/ })).toHaveTextContent(
      "Working",
    );
    expect(screen.getByRole("button", { name: "Report back" })).toBeDisabled();
  });

  it("says a thread that was cut off is Paused, as the Board does, and lets a report be asked", async () => {
    following(clients([upload], [row(upload, "waiting", "interrupted")]));

    const cutOff = await screen.findByRole("button", { name: /Flaky upload test/ });
    await waitFor(() => expect(cutOff).toHaveTextContent("Paused"));
    expect(screen.queryByText("Finished")).toBeNull();
    expect(screen.getByRole("button", { name: "Report back" })).toBeEnabled();
  });

  it("claims no state before this computer's work has been read", async () => {
    const lent = clients([upload], []);
    lent.activeWork.read.mockResolvedValue({ status: "unreachable" });
    following(lent);

    expect(await screen.findByRole("button", { name: /Flaky upload test/ })).toHaveTextContent(
      "Checking…",
    );
    expect(screen.getByRole("button", { name: "Report back" })).toBeDisabled();
  });

  it("claims no state for a thread a cut-off reading of this computer's work leaves out", async () => {
    const lent = clients([upload], []);
    lent.activeWork.read.mockResolvedValue({
      status: "answered",
      work: { rows: [], truncated: true },
    });
    following(lent);

    expect(await screen.findByRole("button", { name: /Flaky upload test/ })).toHaveTextContent(
      "Checking…",
    );
    expect(screen.getByRole("button", { name: "Report back" })).toBeDisabled();
  });

  it("forgets the list on Clear", async () => {
    const lent = clients([upload], []);
    following(lent);

    await userEvent.click(await screen.findByRole("button", { name: "Clear" }));

    expect(lent.client.clearFollowed).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Clear" })).toBeNull());
    expect(screen.queryByText("Flaky upload test")).toBeNull();
  });
});

describe("Navigator Saved following and on-demand briefings", () => {
  const PROJECT_OCTANT = decodeProjectId("10000000-0000-4000-8000-000000000001");
  const PROJECT_SITE = decodeProjectId("10000000-0000-4000-8000-000000000002");
  const REMOTE_HOST = decodeHostId("99999999-9999-4999-8999-999999999999");
  const THREAD_RELEASE = decodeThreadId("20000000-0000-4000-8000-000000000001");
  const THREAD_NOTES = decodeThreadId("20000000-0000-4000-8000-000000000002");
  const THREAD_SEARCH = decodeThreadId("20000000-0000-4000-8000-000000000003");
  const THREAD_DUPE_A = decodeThreadId("20000000-0000-4000-8000-000000000005");
  const THREAD_DUPE_B = decodeThreadId("20000000-0000-4000-8000-000000000006");
  const TS = decodeUtcTimestamp("2026-12-29T10:00:00.000Z");

  function section11Targets() {
    const release: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_OCTANT,
      threadId: THREAD_RELEASE,
    };
    const notes: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_OCTANT,
      threadId: THREAD_NOTES,
    };
    const search: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_OCTANT,
      threadId: THREAD_SEARCH,
    };
    const siteConv: NavigatorSavedTarget = {
      kind: "project-conversation",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_SITE,
    };
    return { release, notes, search, siteConv };
  }

  it("supports Browse follow/unfollow without sending a message, keeps Saved separate from >8 Recent actions, and never requests a briefing automatically on open", async () => {
    const user = userEvent.setup();
    const { release, siteConv } = section11Targets();
    const savedTargets: NavigatorSavedTarget[] = [];
    const recentList: NavigatorFollowedThread[] = Array.from({ length: 8 }, (_, index) =>
      decodeNavigatorFollowedThread({
        mode: "code",
        threadId: `dd000000-0000-4000-8000-0000000000${String(index + 10)}`,
        title: `Recent task ${String(index + 1)}`,
        act: "started",
        actedAt: TS,
      }),
    );

    const candidates: NavigatorSavedCandidate[] = [
      {
        selectionId: navigatorSavedSelectionId(siteConv),
        target: siteConv,
        role: "project-conversation",
        hostId: LOCAL_HOST_ID,
        hostName: "This Mac",
        projectId: PROJECT_SITE,
        projectName: "Octant Site",
        title: "Project conversation",
        state: "idle",
        saved: false,
      },
      {
        selectionId: navigatorSavedSelectionId(release),
        target: release,
        role: "coordinator",
        hostId: LOCAL_HOST_ID,
        hostName: "This Mac",
        projectId: PROJECT_OCTANT,
        projectName: "Octant",
        title: "Release 2.0",
        state: "working",
        saved: false,
      },
    ];

    const buildState = (): NavigatorSavedFollowingState => ({
      kind: "navigator-saved-following-state",
      entries: savedTargets.map((target) => {
        const candidate = candidates.find(
          (item) => String(item.selectionId) === String(navigatorSavedSelectionId(target)),
        )!;
        return {
          access: "accessible" as const,
          selectionId: candidate.selectionId,
          target,
          savedAt: TS,
          role: candidate.role,
          hostId: candidate.hostId,
          hostName: candidate.hostName,
          projectId: candidate.projectId,
          ...(candidate.projectName === undefined ? {} : { projectName: candidate.projectName }),
          title: candidate.title,
          state: candidate.state,
          pendingDecisionCount: 0,
          openTarget:
            target.kind === "project-conversation"
              ? {
                  kind: "project-conversation" as const,
                  hostId: target.hostId,
                  mode: target.mode,
                  projectId: target.projectId,
                }
              : {
                  kind: "thread" as const,
                  hostId: target.hostId,
                  mode: target.mode,
                  threadId: target.threadId,
                  projectId: target.projectId,
                },
        };
      }),
      uniqueDecisionCount: 0,
      briefing: null,
    });

    const requestBriefing = vi.fn(async () => buildState());
    const onReport = vi.fn(async () => true);
    const openSaved = vi.fn<(target: NavigatorSavedOpenTarget) => void>();

    const lent: NavigatorFollowingClients = {
      client: {
        listFollowed: vi.fn(async () => recentList),
        clearFollowed: vi.fn(async () => {
          recentList.splice(0);
          return [];
        }),
        readSavedFollowing: vi.fn(async () => buildState()),
        listSavedFollowingCandidates: vi.fn(async () => candidates),
        saveFollowing: vi.fn(async (target) => {
          savedTargets.push(target);
          return buildState();
        }),
        removeSavedFollowing: vi.fn(async (id) => {
          const idx = savedTargets.findIndex(
            (t) => String(navigatorSavedSelectionId(t)) === String(id),
          );
          if (idx >= 0) savedTargets.splice(idx, 1);
          return buildState();
        }),
        clearSavedFollowing: vi.fn(async () => {
          savedTargets.splice(0);
          return buildState();
        }),
        requestFollowingBriefing: requestBriefing,
        dismissFollowingBriefing: vi.fn(async () => buildState()),
      },
      activeWork: {
        read: vi.fn(async () => ({
          status: "answered" as const,
          work: { rows: [], truncated: false },
        })),
      },
      openThread: vi.fn(),
      openSaved,
    };

    render(<NavigatorFollowing following={lent} onReport={onReport} turnActive={false} />);

    // Reopening alone starts NO automatic briefing and NO provider turn.
    await screen.findByRole("tab", { name: /Saved/ });
    expect(requestBriefing).not.toHaveBeenCalled();
    expect(onReport).not.toHaveBeenCalled();

    // Switch to Saved and open Browse to follow an untouched permanent Project conversation.
    await user.click(screen.getByRole("tab", { name: /Saved/ }));
    await user.click(screen.getByRole("button", { name: "Browse" }));

    const browse = await screen.findByLabelText("Browse conversations to follow");
    const followButtons = within(browse).getAllByRole("button", { name: "Follow" });
    await user.click(followButtons[0]!);

    await waitFor(() => expect(screen.getByRole("tab", { name: "Saved (1)" })).toBeVisible());
    // Close Browse via Escape.
    await user.keyboard("{Escape}");
    expect(screen.queryByLabelText("Browse conversations to follow")).toBeNull();

    // Clicking the saved permanent Project conversation opens it via openSaved.
    await user.click(screen.getByRole("button", { name: /^Project conversation/ }));
    expect(openSaved).toHaveBeenCalledWith({
      kind: "project-conversation",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_SITE,
    });

    // Clearing Recent leaves Saved completely intact!
    await user.click(screen.getByRole("tab", { name: "Recent (8)" }));
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "Recent" })).toBeVisible());
    expect(screen.getByRole("tab", { name: "Saved (1)" })).toBeVisible();
    expect(requestBriefing).not.toHaveBeenCalled();
    expect(onReport).not.toHaveBeenCalled();
  });

  it("deduplicates a shared coordinator and worker decision, opens the original worker request, scrubs a revoked Project from open view and saved briefing immediately, and allows Unfollow without another report", async () => {
    const user = userEvent.setup();
    const { release, notes, search, siteConv } = section11Targets();
    const releaseId = navigatorSavedSelectionId(release);
    const notesId = navigatorSavedSelectionId(notes);
    const searchId = navigatorSavedSelectionId(search);
    const siteId = navigatorSavedSelectionId(siteConv);

    let siteAccessible = true;
    let siteSaved = true;
    let cachedBriefing: NavigatorBriefing | null = null;

    const currentEntries = () => [
      {
        access: "accessible" as const,
        selectionId: releaseId,
        target: release,
        savedAt: TS,
        role: "coordinator" as const,
        hostId: LOCAL_HOST_ID,
        hostName: "This Mac",
        projectId: PROJECT_OCTANT,
        projectName: "Octant",
        title: "Release 2.0",
        state: "needs-you" as const,
        progress: {
          text: "Draft release notes is waiting for your answer",
          kind: "blocked" as const,
          updatedAt: TS,
        },
        pendingDecisionCount: 1,
        openTarget: {
          kind: "thread" as const,
          hostId: LOCAL_HOST_ID,
          mode: "code" as const,
          threadId: THREAD_RELEASE,
          projectId: PROJECT_OCTANT,
        },
        updatedAt: TS,
      },
      {
        access: "accessible" as const,
        selectionId: notesId,
        target: notes,
        savedAt: TS,
        role: "worker" as const,
        hostId: LOCAL_HOST_ID,
        hostName: "This Mac",
        projectId: PROJECT_OCTANT,
        projectName: "Octant",
        title: "Draft release notes",
        state: "needs-you" as const,
        pendingDecisionCount: 1,
        ownerCoordinator: { threadId: THREAD_RELEASE, title: "Release 2.0" },
        openTarget: {
          kind: "thread" as const,
          hostId: LOCAL_HOST_ID,
          mode: "code" as const,
          threadId: THREAD_NOTES,
          projectId: PROJECT_OCTANT,
        },
        updatedAt: TS,
      },
      {
        access: "accessible" as const,
        selectionId: searchId,
        target: search,
        savedAt: TS,
        role: "coordinator" as const,
        hostId: LOCAL_HOST_ID,
        hostName: "This Mac",
        projectId: PROJECT_OCTANT,
        projectName: "Octant",
        title: "Search redesign",
        state: "working" as const,
        pendingDecisionCount: 0,
        openTarget: {
          kind: "thread" as const,
          hostId: LOCAL_HOST_ID,
          mode: "code" as const,
          threadId: THREAD_SEARCH,
          projectId: PROJECT_OCTANT,
        },
        updatedAt: TS,
      },
      ...(siteSaved
        ? [
            siteAccessible
              ? {
                  access: "accessible" as const,
                  selectionId: siteId,
                  target: siteConv,
                  savedAt: TS,
                  role: "project-conversation" as const,
                  hostId: LOCAL_HOST_ID,
                  hostName: "This Mac",
                  projectId: PROJECT_SITE,
                  projectName: "Octant Site",
                  title: "Project conversation",
                  state: "working" as const,
                  pendingDecisionCount: 0,
                  openTarget: {
                    kind: "project-conversation" as const,
                    hostId: LOCAL_HOST_ID,
                    mode: "code" as const,
                    projectId: PROJECT_SITE,
                  },
                  updatedAt: TS,
                }
              : {
                  access: "unavailable" as const,
                  selectionId: siteId,
                  target: siteConv,
                  savedAt: TS,
                  state: "unavailable" as const,
                  reason: "Access unavailable",
                },
          ]
        : []),
    ];

    const readState = (): NavigatorSavedFollowingState => {
      const entries = currentEntries();
      if (cachedBriefing !== null) {
        const scrubbed = scrubNavigatorBriefing({
          briefing: cachedBriefing,
          currentEntries: entries,
        });
        if (scrubbed.changed) cachedBriefing = scrubbed.briefing;
      }
      return {
        kind: "navigator-saved-following-state",
        entries,
        uniqueDecisionCount: 1,
        briefing: cachedBriefing,
      };
    };

    const requestFollowingBriefing = vi.fn(async () => {
      cachedBriefing = {
        generatedAt: TS,
        decisions: [
          {
            decisionId: "question:code:beta",
            kind: "question",
            prompt: "Should the Octant release notes mention the beta feature?",
            requestedAt: TS,
            origin: {
              hostId: LOCAL_HOST_ID,
              hostName: "This Mac",
              mode: "code",
              projectId: PROJECT_OCTANT,
              projectName: "Octant",
              threadId: THREAD_NOTES,
              threadTitle: "Draft release notes",
            },
            ownerCoordinator: { threadId: THREAD_RELEASE, title: "Release 2.0" },
            sourceSelectionIds: [releaseId, notesId],
          },
        ],
        blockers: [],
        updates: [
          {
            selectionId: releaseId,
            target: release,
            hostId: LOCAL_HOST_ID,
            hostName: "This Mac",
            projectId: PROJECT_OCTANT,
            projectName: "Octant",
            role: "coordinator",
            title: "Release 2.0",
            state: "needs-you",
            whatChanged: "Draft release notes is waiting for your answer",
            nextStepOwner: "You (Draft release notes)",
            openTarget: {
              kind: "thread",
              hostId: LOCAL_HOST_ID,
              mode: "code",
              threadId: THREAD_RELEASE,
              projectId: PROJECT_OCTANT,
            },
            pullRequests: [],
            issues: [],
          },
          {
            selectionId: siteId,
            target: siteConv,
            hostId: LOCAL_HOST_ID,
            hostName: "This Mac",
            projectId: PROJECT_SITE,
            projectName: "Octant Site",
            role: "project-conversation",
            title: "Project conversation",
            state: "working",
            whatChanged: "Updating Octant Site download links",
            nextStepOwner: "Project conversation (Octant Site)",
            openTarget: {
              kind: "project-conversation",
              hostId: LOCAL_HOST_ID,
              mode: "code",
              projectId: PROJECT_SITE,
            },
            pullRequests: [],
            issues: [],
          },
        ],
        unavailableCount: 0,
        staleCount: 0,
      };
      return readState();
    });

    const removeSavedFollowing = vi.fn(async (id: NavigatorSavedSelectionId) => {
      if (String(id) === String(siteId)) siteSaved = false;
      return readState();
    });

    const openSaved = vi.fn<(target: NavigatorSavedOpenTarget) => void>();
    const makeClients = (accessRevision: number): NavigatorFollowingClients => ({
      client: {
        listFollowed: vi.fn(async () => []),
        clearFollowed: vi.fn(async () => []),
        readSavedFollowing: vi.fn(async () => readState()),
        listSavedFollowingCandidates: vi.fn(async () => []),
        saveFollowing: vi.fn(async () => readState()),
        removeSavedFollowing,
        clearSavedFollowing: vi.fn(async () => readState()),
        requestFollowingBriefing,
        dismissFollowingBriefing: vi.fn(async () => {
          cachedBriefing = null;
          return readState();
        }),
      },
      activeWork: {
        read: vi.fn(async () => ({
          status: "answered" as const,
          work: { rows: [], truncated: false },
        })),
      },
      openThread: vi.fn(),
      openSaved,
      accessRevision,
    });

    const { rerender } = render(
      <NavigatorFollowing
        following={makeClients(1)}
        onReport={vi.fn(async () => true)}
        turnActive={false}
      />,
    );

    // Saved list shows 4 entries and 1 shared decision (NOT 2), with NO briefing yet.
    expect(await screen.findByRole("tab", { name: "Saved (4)" })).toBeVisible();
    expect(screen.getByText("1 decision")).toBeVisible();
    expect(screen.queryByLabelText("Briefing")).toBeNull();
    expect(requestFollowingBriefing).not.toHaveBeenCalled();

    // Explicitly press Report back.
    await user.click(screen.getByRole("button", { name: "Report back" }));
    const briefingRegion = await screen.findByRole("region", { name: "Briefing" });
    expect(within(briefingRegion).getByText("1 decision needs you")).toBeVisible();
    expect(
      within(briefingRegion).getByText("Should the Octant release notes mention the beta feature?"),
    ).toBeVisible();
    expect(
      within(briefingRegion).getAllByRole("button", { name: "Open original request" }),
    ).toHaveLength(1);
    expect(within(briefingRegion).getByText(/Updating Octant Site download links/)).toBeVisible();

    // Open original request opens the worker (Draft release notes), not the coordinator.
    await user.click(within(briefingRegion).getByRole("button", { name: "Open original request" }));
    expect(openSaved).toHaveBeenCalledWith({
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      threadId: THREAD_NOTES,
      projectId: PROJECT_OCTANT,
    });

    // Now revoke access to Octant Site while the briefing is open!
    siteAccessible = false;
    rerender(
      <NavigatorFollowing
        following={makeClients(2)}
        onReport={vi.fn(async () => true)}
        turnActive={false}
      />,
    );

    // Octant Site title, details, and briefing text MUST disappear IMMEDIATELY without another Report back!
    await waitFor(() => {
      expect(screen.queryByText(/Octant Site/)).toBeNull();
      expect(screen.queryByText(/Updating Octant Site download links/)).toBeNull();
    });
    expect(requestFollowingBriefing).toHaveBeenCalledTimes(1);
    expect(screen.getByText("1 unavailable selection omitted.")).toBeVisible();
    expect(screen.getByText("Access unavailable")).toBeVisible();

    // Unfollow the unavailable entry directly WITHOUT requesting another report!
    await user.click(screen.getByRole("button", { name: "Unfollow unavailable selection" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "Saved (3)" })).toBeVisible());
    expect(removeSavedFollowing).toHaveBeenCalledWith(siteId);
    expect(requestFollowingBriefing).toHaveBeenCalledTimes(1);
  });

  it("identifies computers when remote selections exist, separates identical thread titles by Project, and renders cleanly in narrow/dock mode", async () => {
    const dupeA: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_OCTANT,
      threadId: THREAD_DUPE_A,
    };
    const dupeB: NavigatorSavedTarget = {
      kind: "thread",
      hostId: REMOTE_HOST,
      mode: "code",
      projectId: PROJECT_SITE,
      threadId: THREAD_DUPE_B,
    };
    const state: NavigatorSavedFollowingState = {
      kind: "navigator-saved-following-state",
      entries: [
        {
          access: "accessible",
          selectionId: navigatorSavedSelectionId(dupeA),
          target: dupeA,
          savedAt: TS,
          role: "thread",
          hostId: LOCAL_HOST_ID,
          hostName: "This Mac",
          projectId: PROJECT_OCTANT,
          projectName: "Octant",
          title: "Release checklist",
          state: "failed",
          pendingDecisionCount: 0,
          openTarget: {
            kind: "thread",
            hostId: LOCAL_HOST_ID,
            mode: "code",
            threadId: THREAD_DUPE_A,
            projectId: PROJECT_OCTANT,
          },
          updatedAt: TS,
        },
        {
          access: "unavailable",
          selectionId: navigatorSavedSelectionId(dupeB),
          target: dupeB,
          savedAt: TS,
          state: "stale",
          reason: "Computer unreachable",
        },
      ],
      uniqueDecisionCount: 0,
      briefing: null,
    };

    const lent: NavigatorFollowingClients = {
      client: {
        listFollowed: vi.fn(async () => []),
        clearFollowed: vi.fn(async () => []),
        readSavedFollowing: vi.fn(async () => state),
        listSavedFollowingCandidates: vi.fn(async () => []),
        saveFollowing: vi.fn(async () => state),
        removeSavedFollowing: vi.fn(async () => state),
        clearSavedFollowing: vi.fn(async () => state),
        requestFollowingBriefing: vi.fn(async () => state),
        dismissFollowingBriefing: vi.fn(async () => state),
      },
      activeWork: {
        read: vi.fn(async () => ({
          status: "answered" as const,
          work: { rows: [], truncated: false },
        })),
      },
      openThread: vi.fn(),
    };

    const { container } = render(
      <NavigatorFollowing
        following={lent}
        narrow
        onReport={vi.fn(async () => true)}
        turnActive={false}
      />,
    );

    expect(await screen.findByText("This Mac")).toBeVisible();
    expect(screen.getByText("Release checklist")).toBeVisible();
    expect(screen.getByText("Failed")).toBeVisible();
    // Stale entry is clearly marked Stale, NEVER Finished!
    expect(screen.getByText("Stale")).toBeVisible();
    expect(screen.getByText("Computer unreachable")).toBeVisible();
    expect(screen.queryByText("Finished")).toBeNull();
    expect(container.querySelector(".navigator-following--narrow")).not.toBeNull();
  });

  it("refreshes Browse immediately on accessRevision change and discards stale in-flight Browse responses", async () => {
    const user = userEvent.setup();
    const { release, siteConv } = section11Targets();

    const initialCandidates: NavigatorSavedCandidate[] = [
      {
        selectionId: navigatorSavedSelectionId(release),
        target: release,
        role: "coordinator",
        hostId: LOCAL_HOST_ID,
        hostName: "This Mac",
        projectId: PROJECT_OCTANT,
        projectName: "Octant",
        title: "Release 2.0",
        state: "working",
        saved: false,
      },
      {
        selectionId: navigatorSavedSelectionId(siteConv),
        target: siteConv,
        role: "project-conversation",
        hostId: LOCAL_HOST_ID,
        hostName: "This Mac",
        projectId: PROJECT_SITE,
        projectName: "Secret Site Project",
        title: "Project conversation",
        state: "idle",
        saved: false,
      },
    ];
    const postRevokeCandidates: NavigatorSavedCandidate[] = [initialCandidates[0]!];

    let resolveSlowFirstBrowse!: (value: ReadonlyArray<NavigatorSavedCandidate>) => void;
    let browseCallCount = 0;
    const listSavedFollowingCandidates = vi.fn(() => {
      browseCallCount += 1;
      if (browseCallCount === 1) {
        return new Promise<ReadonlyArray<NavigatorSavedCandidate>>((resolve) => {
          resolveSlowFirstBrowse = resolve;
        });
      }
      if (browseCallCount === 2) {
        return Promise.resolve(postRevokeCandidates);
      }
      return Promise.reject(
        new NavigatorAssistantClientFailure("Navigator is not authorized for this window.", 403),
      );
    });

    const emptyState: NavigatorSavedFollowingState = {
      kind: "navigator-saved-following-state",
      entries: [],
      uniqueDecisionCount: 0,
      briefing: null,
    };
    const sharedClient: NavigatorFollowingClients["client"] = {
      listFollowed: vi.fn(async () => []),
      clearFollowed: vi.fn(async () => []),
      readSavedFollowing: vi.fn(async () => emptyState),
      listSavedFollowingCandidates,
      saveFollowing: vi.fn(async () => emptyState),
      removeSavedFollowing: vi.fn(async () => emptyState),
      clearSavedFollowing: vi.fn(async () => emptyState),
      requestFollowingBriefing: vi.fn(async () => emptyState),
      dismissFollowingBriefing: vi.fn(async () => emptyState),
    };
    const activeWork = {
      read: vi.fn(async () => ({
        status: "answered" as const,
        work: { rows: [], truncated: false },
      })),
    };

    const { rerender } = render(
      <NavigatorFollowing
        following={{ client: sharedClient, activeWork, openThread: vi.fn(), accessRevision: 1 }}
        onReport={vi.fn(async () => true)}
        turnActive={false}
      />,
    );

    await screen.findByRole("button", { name: "Browse" });
    await user.click(screen.getByRole("button", { name: "Browse" }));
    expect(listSavedFollowingCandidates).toHaveBeenCalledTimes(1);

    // While the first Browse request is still in flight, access changes and bumps accessRevision.
    rerender(
      <NavigatorFollowing
        following={{ client: sharedClient, activeWork, openThread: vi.fn(), accessRevision: 2 }}
        onReport={vi.fn(async () => true)}
        turnActive={false}
      />,
    );

    const browse = await screen.findByLabelText("Browse conversations to follow");
    await waitFor(() => expect(within(browse).getByText("Release 2.0")).toBeVisible());
    expect(within(browse).queryByText("Secret Site Project")).toBeNull();

    // Now the older stale Browse response arrives late -> MUST be discarded!
    resolveSlowFirstBrowse(initialCandidates);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(within(browse).queryByText("Secret Site Project")).toBeNull();
    expect(within(browse).getByText("Release 2.0")).toBeVisible();

    // If Browse then fails with 403, visible candidates are immediately cleared!
    rerender(
      <NavigatorFollowing
        following={{ client: sharedClient, activeWork, openThread: vi.fn(), accessRevision: 3 }}
        onReport={vi.fn(async () => true)}
        turnActive={false}
      />,
    );
    await waitFor(() => expect(within(browse).queryByText("Release 2.0")).toBeNull());
    expect(within(browse).getByText(/not authorized/i)).toBeVisible();
  });

  it("discards a late in-flight Report back that resolves after a newer access-revocation read, and clears visible state immediately on 403 auth failure", async () => {
    const user = userEvent.setup();
    const { release, siteConv } = section11Targets();
    const releaseId = navigatorSavedSelectionId(release);
    const siteId = navigatorSavedSelectionId(siteConv);

    const preRevokeState: NavigatorSavedFollowingState = {
      kind: "navigator-saved-following-state",
      entries: [
        {
          access: "accessible",
          selectionId: releaseId,
          target: release,
          savedAt: TS,
          role: "coordinator",
          hostId: LOCAL_HOST_ID,
          hostName: "This Mac",
          projectId: PROJECT_OCTANT,
          projectName: "Octant",
          title: "Release 2.0",
          state: "working",
          pendingDecisionCount: 0,
          openTarget: {
            kind: "thread",
            hostId: LOCAL_HOST_ID,
            mode: "code",
            threadId: THREAD_RELEASE,
            projectId: PROJECT_OCTANT,
          },
        },
        {
          access: "accessible",
          selectionId: siteId,
          target: siteConv,
          savedAt: TS,
          role: "project-conversation",
          hostId: LOCAL_HOST_ID,
          hostName: "This Mac",
          projectId: PROJECT_SITE,
          projectName: "Octant Site",
          title: "Project conversation",
          state: "needs-you",
          pendingDecisionCount: 1,
          openTarget: {
            kind: "project-conversation",
            hostId: LOCAL_HOST_ID,
            mode: "code",
            projectId: PROJECT_SITE,
          },
        },
      ],
      uniqueDecisionCount: 1,
      briefing: null,
    };

    const postRevokeState: NavigatorSavedFollowingState = {
      kind: "navigator-saved-following-state",
      entries: [
        preRevokeState.entries[0]!,
        {
          access: "unavailable",
          selectionId: siteId,
          target: siteConv,
          savedAt: TS,
          state: "unavailable",
          reason: "Access unavailable",
        },
      ],
      uniqueDecisionCount: 0,
      briefing: null,
    };

    const staleBriefingResponse: NavigatorSavedFollowingState = {
      ...preRevokeState,
      briefing: {
        generatedAt: TS,
        decisions: [
          {
            decisionId: "question:code:revoked-site",
            kind: "question",
            prompt: "Leaked revoked Octant Site question?",
            requestedAt: TS,
            origin: {
              hostId: LOCAL_HOST_ID,
              hostName: "This Mac",
              mode: "code",
              projectId: PROJECT_SITE,
              projectName: "Octant Site",
              threadId: THREAD_NOTES,
              threadTitle: "Revoked worker",
            },
            sourceSelectionIds: [siteId],
          },
        ],
        blockers: [],
        updates: [],
        unavailableCount: 0,
        staleCount: 0,
      },
    };

    let currentReadMode: "pre" | "post" | "forbidden" = "pre";
    let resolveSlowBriefing!: (state: NavigatorSavedFollowingState) => void;

    const sharedClient: NavigatorFollowingClients["client"] = {
      listFollowed: vi.fn(async () => []),
      clearFollowed: vi.fn(async () => []),
      readSavedFollowing: vi.fn(async () => {
        if (currentReadMode === "forbidden") {
          throw new NavigatorAssistantClientFailure(
            "Navigator is not authorized for this window.",
            403,
          );
        }
        return currentReadMode === "pre" ? preRevokeState : postRevokeState;
      }),
      listSavedFollowingCandidates: vi.fn(async () => []),
      saveFollowing: vi.fn(async () => preRevokeState),
      removeSavedFollowing: vi.fn(async () => postRevokeState),
      clearSavedFollowing: vi.fn(async () => postRevokeState),
      requestFollowingBriefing: vi.fn(
        () =>
          new Promise<NavigatorSavedFollowingState>((resolve) => {
            resolveSlowBriefing = resolve;
          }),
      ),
      dismissFollowingBriefing: vi.fn(async () => postRevokeState),
    };
    const activeWork = {
      read: vi.fn(async () => ({
        status: "answered" as const,
        work: { rows: [], truncated: false },
      })),
    };

    const { rerender } = render(
      <NavigatorFollowing
        following={{ client: sharedClient, activeWork, openThread: vi.fn(), accessRevision: 1 }}
        onReport={vi.fn(async () => true)}
        turnActive={false}
      />,
    );

    expect(await screen.findByText("Octant Site")).toBeVisible();

    // Start Report back (stays in flight).
    await user.click(screen.getByRole("button", { name: "Report back" }));

    // While Report back is in flight, access is revoked and accessRevision bumps.
    currentReadMode = "post";
    rerender(
      <NavigatorFollowing
        following={{ client: sharedClient, activeWork, openThread: vi.fn(), accessRevision: 2 }}
        onReport={vi.fn(async () => true)}
        turnActive={false}
      />,
    );

    await waitFor(() => expect(screen.queryByText("Octant Site")).toBeNull());
    expect(screen.getByText("Release 2.0")).toBeVisible();

    // Now the stale Report back resolves late -> MUST be discarded and CANNOT resurrect the revoked question!
    resolveSlowBriefing(staleBriefingResponse);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText(/Leaked revoked Octant Site question/)).toBeNull();
    expect(screen.queryByText("Octant Site")).toBeNull();
    expect(screen.queryByRole("region", { name: "Briefing" })).toBeNull();

    // Now authorization fails with 403 -> all visible sensitive state is immediately cleared!
    currentReadMode = "forbidden";
    rerender(
      <NavigatorFollowing
        following={{ client: sharedClient, activeWork, openThread: vi.fn(), accessRevision: 3 }}
        onReport={vi.fn(async () => true)}
        turnActive={false}
      />,
    );

    await waitFor(() => expect(screen.queryByText("Release 2.0")).toBeNull());
    expect(screen.getByText(/not authorized/i)).toBeVisible();
  });

  it("rechecks live access before opening and preserves requestId and childRunId on Open original request", async () => {
    const user = userEvent.setup();
    const { release, siteConv } = section11Targets();
    const releaseId = navigatorSavedSelectionId(release);
    const siteId = navigatorSavedSelectionId(siteConv);
    const CHILD_RUN_ID = decodeAgentRunId("60000000-0000-4000-8000-000000000055");
    const DECISION_ID = `child-approval:code:${String(THREAD_NOTES)}:${String(CHILD_RUN_ID)}:Approve subagent write`;

    const stateWithBriefing: NavigatorSavedFollowingState = {
      kind: "navigator-saved-following-state",
      entries: [
        {
          access: "accessible",
          selectionId: releaseId,
          target: release,
          savedAt: TS,
          role: "coordinator",
          hostId: LOCAL_HOST_ID,
          hostName: "This Mac",
          projectId: PROJECT_OCTANT,
          projectName: "Octant",
          title: "Release 2.0",
          state: "needs-you",
          pendingDecisionCount: 1,
          openTarget: {
            kind: "thread",
            hostId: LOCAL_HOST_ID,
            mode: "code",
            threadId: THREAD_RELEASE,
            projectId: PROJECT_OCTANT,
          },
        },
        {
          access: "accessible",
          selectionId: siteId,
          target: siteConv,
          savedAt: TS,
          role: "project-conversation",
          hostId: LOCAL_HOST_ID,
          hostName: "This Mac",
          projectId: PROJECT_SITE,
          projectName: "Octant Site",
          title: "Project conversation",
          state: "working",
          pendingDecisionCount: 0,
          openTarget: {
            kind: "project-conversation",
            hostId: LOCAL_HOST_ID,
            mode: "code",
            projectId: PROJECT_SITE,
          },
        },
      ],
      uniqueDecisionCount: 1,
      briefing: {
        generatedAt: TS,
        decisions: [
          {
            decisionId: DECISION_ID,
            kind: "approval",
            prompt: "Approve subagent write",
            requestedAt: TS,
            origin: {
              hostId: LOCAL_HOST_ID,
              hostName: "This Mac",
              mode: "code",
              projectId: PROJECT_OCTANT,
              projectName: "Octant",
              threadId: THREAD_NOTES,
              threadTitle: "Draft release notes",
              requestId: "req-subagent-1",
              childRunId: CHILD_RUN_ID,
            },
            ownerCoordinator: { threadId: THREAD_RELEASE, title: "Release 2.0" },
            sourceSelectionIds: [releaseId],
          },
        ],
        blockers: [],
        updates: [],
        unavailableCount: 0,
        staleCount: 0,
      },
    };

    const scrubbedState: NavigatorSavedFollowingState = {
      ...stateWithBriefing,
      entries: [
        stateWithBriefing.entries[0]!,
        {
          access: "unavailable",
          selectionId: siteId,
          target: siteConv,
          savedAt: TS,
          state: "unavailable",
          reason: "Access unavailable",
        },
      ],
    };

    const openSaved = vi.fn<(target: NavigatorSavedOpenTarget) => void>();
    const resolveSavedFollowingOpen = vi.fn(
      async (input: NavigatorResolveOpenInput): Promise<NavigatorResolveOpenResult> => {
        if (input.target.kind === "project-conversation") {
          return {
            kind: "navigator-saved-open-unavailable",
            state: "unavailable",
            reason: "Access unavailable",
            stateSnapshot: scrubbedState,
          };
        }
        return {
          kind: "navigator-saved-open-authorized",
          openTarget: input.target,
        };
      },
    );

    const lent: NavigatorFollowingClients = {
      client: {
        listFollowed: vi.fn(async () => []),
        clearFollowed: vi.fn(async () => []),
        readSavedFollowing: vi.fn(async () => stateWithBriefing),
        listSavedFollowingCandidates: vi.fn(async () => []),
        saveFollowing: vi.fn(async () => stateWithBriefing),
        removeSavedFollowing: vi.fn(async () => stateWithBriefing),
        clearSavedFollowing: vi.fn(async () => stateWithBriefing),
        requestFollowingBriefing: vi.fn(async () => stateWithBriefing),
        dismissFollowingBriefing: vi.fn(async () => stateWithBriefing),
        resolveSavedFollowingOpen,
      },
      activeWork: {
        read: vi.fn(async () => ({
          status: "answered" as const,
          work: { rows: [], truncated: false },
        })),
      },
      openThread: vi.fn(),
      openSaved,
    };

    render(
      <NavigatorFollowing following={lent} onReport={vi.fn(async () => true)} turnActive={false} />,
    );

    // 1. Clicking Open original request rechecks live access and preserves BOTH requestId and childRunId.
    const openOriginal = await screen.findByRole("button", { name: "Open original request" });
    await user.click(openOriginal);

    expect(resolveSavedFollowingOpen).toHaveBeenCalledWith({
      target: {
        kind: "thread",
        hostId: LOCAL_HOST_ID,
        mode: "code",
        threadId: THREAD_NOTES,
        projectId: PROJECT_OCTANT,
        requestId: "req-subagent-1",
        childRunId: CHILD_RUN_ID,
      },
      decisionId: DECISION_ID,
    });
    expect(openSaved).toHaveBeenCalledWith({
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      threadId: THREAD_NOTES,
      projectId: PROJECT_OCTANT,
      requestId: "req-subagent-1",
      childRunId: CHILD_RUN_ID,
    });

    // 2. Clicking a revoked saved selection fails the live recheck -> does NOT call openSaved,
    //    scrubs Octant Site immediately, and shows the honest unavailable state!
    openSaved.mockClear();
    await user.click(screen.getByRole("button", { name: /^Project conversation/ }));

    await waitFor(() => expect(screen.queryByText("Octant Site")).toBeNull());
    expect(openSaved).not.toHaveBeenCalled();
    expect(screen.getAllByText("Access unavailable").length).toBeGreaterThan(0);
  });

  it.each([401, 403] as const)(
    "immediately clears cached Browse candidates and discards late in-flight Browse responses when Saved refresh hits %d without an accessRevision change",
    async (status) => {
      const user = userEvent.setup();
      const { release, siteConv } = section11Targets();
      const releaseId = navigatorSavedSelectionId(release);

      const initialSavedState: NavigatorSavedFollowingState = {
        kind: "navigator-saved-following-state",
        entries: [
          {
            access: "accessible",
            selectionId: releaseId,
            target: release,
            savedAt: TS,
            role: "coordinator",
            hostId: LOCAL_HOST_ID,
            hostName: "This Mac",
            projectId: PROJECT_OCTANT,
            projectName: "Octant",
            title: "Release 2.0",
            state: "working",
            pendingDecisionCount: 0,
            openTarget: {
              kind: "thread",
              hostId: LOCAL_HOST_ID,
              mode: "code",
              threadId: THREAD_RELEASE,
              projectId: PROJECT_OCTANT,
            },
          },
        ],
        uniqueDecisionCount: 0,
        briefing: null,
      };

      const initialCandidates: NavigatorSavedCandidate[] = [
        {
          selectionId: navigatorSavedSelectionId(siteConv),
          target: siteConv,
          role: "project-conversation",
          hostId: LOCAL_HOST_ID,
          hostName: "This Mac",
          projectId: PROJECT_SITE,
          projectName: "Revoked Secret Project",
          title: "Revoked Secret Conversation",
          state: "idle",
          saved: false,
        },
      ];

      let failSaved = false;
      let browseCall = 0;
      let resolveDelayedBrowse!: (candidates: ReadonlyArray<NavigatorSavedCandidate>) => void;
      let delayedBrowseSignal: AbortSignal | undefined;

      const sharedClient: NavigatorFollowingClients["client"] = {
        listFollowed: vi.fn(async () => []),
        clearFollowed: vi.fn(async () => []),
        readSavedFollowing: vi.fn(async () => {
          if (failSaved) {
            throw new NavigatorAssistantClientFailure(
              `Navigator authorization failed (${String(status)}).`,
              status,
            );
          }
          return initialSavedState;
        }),
        listSavedFollowingCandidates: vi.fn((signal?: AbortSignal) => {
          browseCall += 1;
          if (browseCall === 1) {
            return Promise.resolve(initialCandidates);
          }
          delayedBrowseSignal = signal;
          return new Promise<ReadonlyArray<NavigatorSavedCandidate>>((resolve) => {
            resolveDelayedBrowse = resolve;
          });
        }),
        saveFollowing: vi.fn(async () => initialSavedState),
        removeSavedFollowing: vi.fn(async () => initialSavedState),
        clearSavedFollowing: vi.fn(async () => initialSavedState),
        requestFollowingBriefing: vi.fn(async () => {
          if (failSaved) {
            throw new NavigatorAssistantClientFailure(
              `Navigator authorization failed (${String(status)}).`,
              status,
            );
          }
          return initialSavedState;
        }),
        dismissFollowingBriefing: vi.fn(async () => initialSavedState),
      };
      const activeWork = {
        read: vi.fn(async () => ({
          status: "answered" as const,
          work: { rows: [], truncated: false },
        })),
      };

      // Part 1: Browse has already cached candidate titles; Saved refresh hits 401/403
      // with NO accessRevision change -> BOTH Saved AND Browse clear immediately.
      render(
        <NavigatorFollowing
          following={{ client: sharedClient, activeWork, openThread: vi.fn(), accessRevision: 1 }}
          onReport={vi.fn(async () => true)}
          turnActive={false}
        />,
      );

      expect(await screen.findByText("Release 2.0")).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Browse" }));
      const browse = await screen.findByLabelText("Browse conversations to follow");
      expect(await within(browse).findByText("Revoked Secret Project")).toBeVisible();
      expect(within(browse).getByText("Revoked Secret Conversation")).toBeVisible();

      failSaved = true;
      // Trigger Saved refresh via visibility change with ZERO accessRevision change.
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "visible",
      });
      document.dispatchEvent(new Event("visibilitychange"));

      await waitFor(() => {
        expect(screen.queryByText("Release 2.0")).toBeNull();
        expect(within(browse).queryByText("Revoked Secret Project")).toBeNull();
        expect(within(browse).queryByText("Revoked Secret Conversation")).toBeNull();
      });

      // Part 2: Re-open Browse so a delayed Browse request is in flight while Saved
      // hits 401/403 with NO accessRevision change -> Browse aborts & late response
      // resolving AFTER the auth failure CANNOT restore revoked titles!
      await user.click(screen.getByRole("button", { name: "Done" }));
      await user.click(screen.getByRole("button", { name: "Browse" }));
      expect(browseCall).toBe(2);
      expect(delayedBrowseSignal?.aborted).toBe(false);

      // Saved hits 401/403 again while the 2nd Browse request is still in flight.
      document.dispatchEvent(new Event("visibilitychange"));

      await waitFor(() => expect(delayedBrowseSignal?.aborted).toBe(true));

      // Even if the late in-flight Browse promise ignores AbortSignal and resolves
      // with revoked titles, it must be discarded completely.
      resolveDelayedBrowse(initialCandidates);
      await new Promise((resolve) => setTimeout(resolve, 20));
      const browseAfter = screen.getByLabelText("Browse conversations to follow");
      expect(within(browseAfter).queryByText("Revoked Secret Project")).toBeNull();
      expect(within(browseAfter).queryByText("Revoked Secret Conversation")).toBeNull();
    },
  );

  it("clears Saved state when Browse itself hits 403 without an accessRevision change", async () => {
    const user = userEvent.setup();
    const { release } = section11Targets();
    const releaseId = navigatorSavedSelectionId(release);

    const savedState: NavigatorSavedFollowingState = {
      kind: "navigator-saved-following-state",
      entries: [
        {
          access: "accessible",
          selectionId: releaseId,
          target: release,
          savedAt: TS,
          role: "coordinator",
          hostId: LOCAL_HOST_ID,
          hostName: "This Mac",
          projectId: PROJECT_OCTANT,
          projectName: "Octant",
          title: "Release 2.0",
          state: "working",
          pendingDecisionCount: 0,
          openTarget: {
            kind: "thread",
            hostId: LOCAL_HOST_ID,
            mode: "code",
            threadId: THREAD_RELEASE,
            projectId: PROJECT_OCTANT,
          },
        },
      ],
      uniqueDecisionCount: 0,
      briefing: null,
    };

    const sharedClient: NavigatorFollowingClients["client"] = {
      listFollowed: vi.fn(async () => []),
      clearFollowed: vi.fn(async () => []),
      readSavedFollowing: vi.fn(async () => savedState),
      listSavedFollowingCandidates: vi.fn(async () => {
        throw new NavigatorAssistantClientFailure(
          "Navigator is not authorized for this window.",
          403,
        );
      }),
      saveFollowing: vi.fn(async () => savedState),
      removeSavedFollowing: vi.fn(async () => savedState),
      clearSavedFollowing: vi.fn(async () => savedState),
      requestFollowingBriefing: vi.fn(async () => savedState),
      dismissFollowingBriefing: vi.fn(async () => savedState),
    };
    const activeWork = {
      read: vi.fn(async () => ({
        status: "answered" as const,
        work: { rows: [], truncated: false },
      })),
    };

    render(
      <NavigatorFollowing
        following={{ client: sharedClient, activeWork, openThread: vi.fn(), accessRevision: 1 }}
        onReport={vi.fn(async () => true)}
        turnActive={false}
      />,
    );

    expect(await screen.findByText("Release 2.0")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Browse" }));

    await waitFor(() => expect(screen.queryByText("Release 2.0")).toBeNull());
    const browse = screen.getByLabelText("Browse conversations to follow");
    expect(within(browse).getByText(/not authorized/i)).toBeVisible();
  });

  it.each([401, 403] as const)(
    "preserves the 5-second listFollowed polling cadence when authorization fails with %d instead of entering an immediate retry loop",
    async (status) => {
      vi.useFakeTimers();
      try {
        const emptyState: NavigatorSavedFollowingState = {
          kind: "navigator-saved-following-state",
          entries: [],
          uniqueDecisionCount: 0,
          briefing: null,
        };
        const listFollowed = vi.fn(async () => {
          throw new NavigatorAssistantClientFailure(
            `Navigator is not authorized (${String(status)}).`,
            status,
          );
        });
        const sharedClient: NavigatorFollowingClients["client"] = {
          listFollowed,
          clearFollowed: vi.fn(async () => []),
          readSavedFollowing: vi.fn(async () => emptyState),
          listSavedFollowingCandidates: vi.fn(async () => []),
          saveFollowing: vi.fn(async () => emptyState),
          removeSavedFollowing: vi.fn(async () => emptyState),
          clearSavedFollowing: vi.fn(async () => emptyState),
          requestFollowingBriefing: vi.fn(async () => emptyState),
          dismissFollowingBriefing: vi.fn(async () => emptyState),
        };
        const activeWork = {
          read: vi.fn(async () => ({
            status: "answered" as const,
            work: { rows: [], truncated: false },
          })),
        };

        // Mirrors App.tsx where navigatorConversation recreates the `following`
        // wrapper object whenever useNavigatorSavedFollowing updates (including
        // when authInvalidationEpoch increments on a 401/403 failure).
        function AppLikeHarness() {
          const savedController = useNavigatorSavedFollowing(sharedClient);
          const wrappedFollowing: NavigatorFollowingClients = {
            client: sharedClient,
            activeWork,
            savedController,
            openThread: vi.fn(),
          };
          return (
            <NavigatorFollowing
              following={wrappedFollowing}
              onReport={vi.fn(async () => true)}
              turnActive={false}
            />
          );
        }

        render(<AppLikeHarness />);

        // Flush the initial poll and any synchronous/microtask re-renders over 200 ms.
        await act(async () => {
          await vi.advanceTimersByTimeAsync(200);
        });
        expect(listFollowed).toHaveBeenCalledTimes(1);

        // Almost a full 5-second cadence later: still ZERO retries.
        await act(async () => {
          await vi.advanceTimersByTimeAsync(4_700);
        });
        expect(listFollowed).toHaveBeenCalledTimes(1);

        // Crossing 5,000 ms triggers exactly the next scheduled poll.
        await act(async () => {
          await vi.advanceTimersByTimeAsync(150);
        });
        expect(listFollowed).toHaveBeenCalledTimes(2);

        // That 401/403 also stays quiet for the next cadence instead of looping.
        await act(async () => {
          await vi.advanceTimersByTimeAsync(200);
        });
        expect(listFollowed).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([401, 403] as const)(
    "aborts and discards a delayed in-flight listFollowed (Recent) response when Browse hits %d so zero revoked titles appear",
    async (status) => {
      const user = userEvent.setup();
      const { release } = section11Targets();
      const releaseId = navigatorSavedSelectionId(release);

      const savedState: NavigatorSavedFollowingState = {
        kind: "navigator-saved-following-state",
        entries: [
          {
            access: "accessible",
            selectionId: releaseId,
            target: release,
            savedAt: TS,
            role: "coordinator",
            hostId: LOCAL_HOST_ID,
            hostName: "This Mac",
            projectId: PROJECT_OCTANT,
            projectName: "Octant",
            title: "Release 2.0",
            state: "working",
            pendingDecisionCount: 0,
            openTarget: {
              kind: "thread",
              hostId: LOCAL_HOST_ID,
              mode: "code",
              threadId: THREAD_RELEASE,
              projectId: PROJECT_OCTANT,
            },
          },
        ],
        uniqueDecisionCount: 0,
        briefing: null,
      };

      const revokedRecent = decodeNavigatorFollowedThread({
        mode: "code",
        threadId: String(THREAD_NOTES),
        title: "Revoked Recent Secret Thread",
        act: "started",
        actedAt: "2026-12-29T09:50:00.000Z",
      });

      let resolveDelayedRecent!: (threads: ReadonlyArray<NavigatorFollowedThread>) => void;
      let recentSignal: AbortSignal | undefined;

      const sharedClient: NavigatorFollowingClients["client"] = {
        listFollowed: vi.fn((signal?: AbortSignal) => {
          recentSignal = signal;
          return new Promise<ReadonlyArray<NavigatorFollowedThread>>((resolve) => {
            resolveDelayedRecent = resolve;
          });
        }),
        clearFollowed: vi.fn(async () => []),
        readSavedFollowing: vi.fn(async () => savedState),
        listSavedFollowingCandidates: vi.fn(async () => {
          throw new NavigatorAssistantClientFailure(
            `Navigator is not authorized (${String(status)}).`,
            status,
          );
        }),
        saveFollowing: vi.fn(async () => savedState),
        removeSavedFollowing: vi.fn(async () => savedState),
        clearSavedFollowing: vi.fn(async () => savedState),
        requestFollowingBriefing: vi.fn(async () => savedState),
        dismissFollowingBriefing: vi.fn(async () => savedState),
      };
      const activeWork = {
        read: vi.fn(async () => ({
          status: "answered" as const,
          work: { rows: [], truncated: false },
        })),
      };

      render(
        <NavigatorFollowing
          following={{ client: sharedClient, activeWork, openThread: vi.fn(), accessRevision: 1 }}
          onReport={vi.fn(async () => true)}
          turnActive={false}
        />,
      );

      // Saved renders while listFollowed (Recent) is still in flight.
      expect(await screen.findByText("Release 2.0")).toBeVisible();
      expect(recentSignal).toBeDefined();
      expect(recentSignal?.aborted).toBe(false);

      // Browse hits 401/403 -> Saved clears AND the in-flight listFollowed signal aborts.
      await user.click(screen.getByRole("button", { name: "Browse" }));
      await waitFor(() => {
        expect(screen.queryByText("Release 2.0")).toBeNull();
        expect(recentSignal?.aborted).toBe(true);
      });

      // Release the delayed listFollowed response AFTER the auth failure.
      resolveDelayedRecent([revokedRecent]);
      await new Promise((resolve) => setTimeout(resolve, 20));

      // Zero revoked titles may appear in Saved OR Recent!
      expect(screen.queryByText("Release 2.0")).toBeNull();
      expect(screen.queryByText("Revoked Recent Secret Thread")).toBeNull();
      expect(screen.getByRole("tab", { name: "Recent" })).toBeInTheDocument();
      await user.click(screen.getByRole("tab", { name: "Recent" }));
      expect(screen.queryByText("Revoked Recent Secret Thread")).toBeNull();
    },
  );
});
