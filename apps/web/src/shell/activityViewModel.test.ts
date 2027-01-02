import type { UtcTimestamp } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  ACTIVITY_VIEW_STORAGE_KEY,
  buildSidebarFolderView,
  filterSidebarActivityView,
  flattenSidebarStatusView,
  matchesSidebarSearch,
  buildSidebarStatusView,
  readThreadArrangement,
  writeThreadArrangement,
} from "./activityViewModel";
import type { ThreadNavigationItem } from "./navigationModel";

const projectId = "11111111-1111-4111-8111-111111111111";

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key) {
      return map.get(key) ?? null;
    },
    key() {
      return null;
    },
    removeItem(key) {
      map.delete(key);
    },
    setItem(key, value) {
      map.set(key, value);
    },
  };
}

function thread(
  overrides: Partial<ThreadNavigationItem> & Pick<ThreadNavigationItem, "threadId" | "title">,
): ThreadNavigationItem {
  return overrides;
}

describe("buildSidebarFolderView", () => {
  it("lifts a thread waiting on an approval above the rest, even with no unread mark", () => {
    const view = buildSidebarFolderView({
      projects: [{ id: projectId, name: "Octant" }],
      threads: [
        thread({ threadId: "new", title: "New", updatedAt: "2026-08-14T10:00:00.000Z" }),
        thread({
          threadId: "asks",
          title: "Asks",
          activity: "attention",
          awaitingKind: "approval",
          updatedAt: "2026-07-01T10:00:00.000Z",
        }),
      ],
    });
    expect(view.groups[0]).toMatchObject({ id: "priority", threads: [{ threadId: "asks" }] });
  });

  it("puts unread and follow-up threads in Priority, then lists the rest newest first", () => {
    const view = buildSidebarFolderView({
      projects: [{ id: projectId, name: "octant" }],
      threads: [
        thread({
          followUp: true,
          projectId,
          threadId: "follow-up",
          title: "Review sidebar activity features",
          updatedAt: "2026-08-12T10:00:00.000Z",
        }),
        thread({
          projectId,
          threadId: "today",
          title: "Update AuroraDocs logos",
          unread: true,
          updatedAt: "2026-08-14T12:00:00.000Z",
        }),
        thread({
          threadId: "yesterday",
          title: "Estimate app rebrand effort",
          updatedAt: "2026-08-13T18:00:00.000Z",
        }),
        thread({
          projectId,
          threadId: "wednesday",
          title: "Plan Octant UI redesign",
          updatedAt: "2026-08-12T09:00:00.000Z",
        }),
      ],
    });

    expect(view.groups.map((group) => group.id)).toEqual(["priority", "threads"]);
    expect(view.groups[0]).toMatchObject({
      id: "priority",
      label: "Priority",
      threads: [
        expect.objectContaining({
          attention: "unread",
          projectName: "octant",
          threadId: "today",
        }),
        expect.objectContaining({
          attention: "follow-up",
          projectName: "octant",
          threadId: "follow-up",
        }),
      ],
    });
    expect(view.groups[1]).toMatchObject({
      id: "threads",
      label: "Threads",
      threads: [
        expect.objectContaining({
          projectName: "No Project",
          threadId: "yesterday",
        }),
        expect.objectContaining({
          projectName: "octant",
          threadId: "wednesday",
        }),
      ],
    });
  });

  it("uses the mode's unfiled label for threads without a Project", () => {
    const view = buildSidebarFolderView({
      projects: [],
      unfiledLabel: "Recents",
      threads: [
        thread({ threadId: "rootless", title: "hei", updatedAt: "2026-08-13T18:00:00.000Z" }),
      ],
    });
    expect(view.groups[0]).toMatchObject({
      label: "Threads",
      threads: [expect.objectContaining({ projectName: "Recents", threadId: "rootless" })],
    });
  });

  it("leaves out the groups that hold nothing and lists an undated thread with the rest", () => {
    const view = buildSidebarFolderView({
      projects: [],
      threads: [thread({ threadId: "undated", title: "Loose chat" })],
    });

    expect(view.groups.map((group) => group.id)).toEqual(["threads"]);
    expect(view.groups[0]).toMatchObject({
      label: "Threads",
      threads: [
        expect.objectContaining({
          projectName: "No Project",
          threadId: "undated",
        }),
      ],
    });
  });

  it("files the pins first, then what needs the person, then the rest, and lists a running thread at the foot", () => {
    const view = buildSidebarFolderView({
      projects: [{ id: projectId, name: "Octant" }],
      threads: [
        thread({ threadId: "idle", title: "Idle", updatedAt: "2026-08-14T10:00:00.000Z" }),
        thread({ threadId: "running", title: "Running", activity: "working" }),
        thread({
          threadId: "asks",
          title: "Asks",
          activity: "attention",
          awaitingKind: "approval",
        }),
        thread({ threadId: "pinned", title: "Pinned", pinned: true }),
        thread({
          threadId: "pinned-running",
          title: "Pinned and running",
          pinned: true,
          activity: "working",
        }),
      ],
    });
    expect(
      view.groups.map((group) => [group.label, group.threads.map((row) => row.threadId)]),
    ).toEqual([
      ["Pinned", ["pinned", "pinned-running"]],
      ["Priority", ["asks"]],
      ["Threads", ["idle"]],
    ]);
    expect(view.groups.map((group) => group.id)).toEqual(["pinned", "priority", "threads"]);
    // A pinned thread keeps its place while its turn runs; any other stands at the foot.
    expect(view.working.map((row) => row.threadId)).toEqual(["running"]);
  });
});

describe("filterSidebarActivityView", () => {
  const view = buildSidebarFolderView({
    projects: [{ id: projectId, name: "octant" }],
    threads: [
      thread({
        projectId,
        threadId: "today",
        title: "Update AuroraDocs logos",
        unread: true,
        updatedAt: "2026-08-14T12:00:00.000Z",
      }),
      thread({
        threadId: "yesterday",
        title: "Estimate app rebrand effort",
        updatedAt: "2026-08-13T18:00:00.000Z",
      }),
      thread({
        pinned: true,
        projectId,
        threadId: "pinned",
        title: "Always here",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }),
    ],
  });

  it("leaves the grouped presentation alone until the query has content", () => {
    expect(filterSidebarActivityView(view, "   ")).toBe(view);
  });

  it("keeps a row whose title matches and drops groups that then have nothing", () => {
    const filtered = filterSidebarActivityView(view, "aurora");
    expect(filtered.groups.map((group) => group.id)).toEqual(["priority"]);
    expect(filtered.groups[0]?.threads.map((item) => item.threadId)).toEqual(["today"]);
    expect(filtered.groups[0]?.threads[0]).toMatchObject({
      projectName: "octant",
      title: "Update AuroraDocs logos",
    });
  });

  it("matches the Project, Recents, or Unfiled folder word on the row", () => {
    expect(
      filterSidebarActivityView(view, "no project").groups.map((group) =>
        group.threads.map((item) => item.threadId),
      ),
    ).toEqual([["yesterday"]]);
    expect(
      filterSidebarActivityView(view, "OCTANT").groups.flatMap((group) =>
        group.threads.map((item) => item.threadId),
      ),
    ).toEqual(["pinned", "today"]);
    expect(
      filterSidebarActivityView(
        buildSidebarFolderView({
          projects: [],
          unfiledLabel: "Recents",
          threads: [
            thread({
              threadId: "rootless",
              title: "hei",
              updatedAt: "2026-08-13T18:00:00.000Z",
            }),
          ],
        }),
        "recents",
      ).groups[0]?.threads,
    ).toEqual([expect.objectContaining({ projectName: "Recents", threadId: "rootless" })]);
  });

  it("ignores case and collapsed whitespace in the query", () => {
    expect(matchesSidebarSearch("  AURORA  ", "Update AuroraDocs logos")).toBe(true);
    expect(filterSidebarActivityView(view, "  AURORA  ").groups).toHaveLength(1);
  });

  it("returns no groups when nothing matches", () => {
    expect(filterSidebarActivityView(view, "no such thread").groups).toEqual([]);
  });
});

describe("activity view preference", () => {
  it("keeps one arrangement across thread kinds without overwriting earlier choices", () => {
    const storage = memoryStorage();
    writeThreadArrangement("projects", storage, globalThis, "code");
    expect(readThreadArrangement(storage, globalThis, "all")).toBe("projects");
    writeThreadArrangement("folders", storage, globalThis, "work");
    expect(readThreadArrangement(storage, globalThis, "all")).toBe("folders");
    writeThreadArrangement("status", storage, globalThis, "all");
    expect(readThreadArrangement(storage, globalThis, "all")).toBe("status");
    expect(readThreadArrangement(storage, globalThis, "work")).toBe("folders");
    expect(readThreadArrangement(storage, globalThis, "code")).toBe("projects");
  });

  it("opens on Status and round-trips each arrangement", () => {
    const storage = memoryStorage();
    expect(readThreadArrangement(storage)).toBe("status");
    writeThreadArrangement("projects", storage);
    expect(storage.getItem(`${ACTIVITY_VIEW_STORAGE_KEY}.chat`)).toBe("off");
    expect(readThreadArrangement(storage)).toBe("projects");
    writeThreadArrangement("folders", storage);
    expect(readThreadArrangement(storage)).toBe("folders");
    writeThreadArrangement("status", storage);
    expect(storage.getItem(`${ACTIVITY_VIEW_STORAGE_KEY}.chat`)).toBe("status");
    expect(readThreadArrangement(storage)).toBe("status");
  });

  it("keeps a tree chosen before Status existed, and opens the list where the feed was chosen", () => {
    expect(
      readThreadArrangement(
        memoryStorage({ [`${ACTIVITY_VIEW_STORAGE_KEY}.code`]: "off" }),
        globalThis,
        "code",
      ),
    ).toBe("projects");
    // "on" was the feed, which is gone: the mode opens on the list.
    expect(
      readThreadArrangement(
        memoryStorage({ [`${ACTIVITY_VIEW_STORAGE_KEY}.code`]: "on" }),
        globalThis,
        "code",
      ),
    ).toBe("status");
    // So does a feed chosen before each mode kept its own arrangement.
    const beforeModes = memoryStorage({ [ACTIVITY_VIEW_STORAGE_KEY]: "on" });
    expect(readThreadArrangement(beforeModes, globalThis, "work")).toBe("status");
    expect(beforeModes.getItem(`${ACTIVITY_VIEW_STORAGE_KEY}.work`)).toBe("on");
  });

  it("keeps Chat, Work, and Code arrangements independent", () => {
    const storage = memoryStorage();
    writeThreadArrangement("projects", storage, globalThis, "chat");
    expect(readThreadArrangement(storage, globalThis, "chat")).toBe("projects");
    expect(readThreadArrangement(storage, globalThis, "code")).toBe("status");
    writeThreadArrangement("folders", storage, globalThis, "code");
    expect(readThreadArrangement(storage, globalThis, "chat")).toBe("projects");
    expect(readThreadArrangement(storage, globalThis, "code")).toBe("folders");
  });

  it("copies a pre-mode preference into each mode once", () => {
    const storage = memoryStorage({ [ACTIVITY_VIEW_STORAGE_KEY]: "off" });
    expect(readThreadArrangement(storage, globalThis, "work")).toBe("projects");
    expect(storage.getItem(ACTIVITY_VIEW_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(`${ACTIVITY_VIEW_STORAGE_KEY}.chat`)).toBe("off");
    writeThreadArrangement("status", storage, globalThis, "work");
    expect(readThreadArrangement(storage, globalThis, "chat")).toBe("projects");
    expect(readThreadArrangement(storage, globalThis, "work")).toBe("status");
  });

  it("falls back to Status for a corrupt value", () => {
    const storage = memoryStorage({ [ACTIVITY_VIEW_STORAGE_KEY]: "maybe" });
    expect(readThreadArrangement(storage)).toBe("status");
  });

  it("falls back to Status when resolving storage itself throws", () => {
    const throwingStorage = {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("denied");
      },
    } as unknown as Storage;
    const storageHolder = {
      get localStorage(): Storage {
        throw new DOMException("denied", "SecurityError");
      },
    };
    expect(readThreadArrangement(undefined, storageHolder)).toBe("status");
    expect(() => writeThreadArrangement("projects", undefined, storageHolder)).not.toThrow();
    expect(readThreadArrangement(throwingStorage)).toBe("status");
    expect(() => writeThreadArrangement("projects", throwingStorage)).not.toThrow();
  });

  it("keeps a pinned thread at the top, above attention and recency", () => {
    const view = buildSidebarFolderView({
      projects: [{ id: "project-one", name: "Octant" }],
      threads: [
        {
          threadId: "unread",
          title: "Needs a look",
          projectId: "project-one",
          unread: true,
          updatedAt: "2026-08-14T11:59:00.000Z",
        },
        {
          threadId: "pinned",
          title: "Always here",
          projectId: "project-one",
          pinned: true,
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });

    expect(view.groups[0]?.id).toBe("pinned");
    expect(view.groups[0]?.threads.map((thread) => thread.threadId)).toEqual(["pinned"]);
    expect(view.groups[1]?.id).toBe("priority");
  });
});

describe("unread turn status", () => {
  it("keeps unread stopped turns in the list without counting them as Finished", () => {
    const view = buildSidebarStatusView({
      projects: [],
      threads: [
        thread({ threadId: "failed", title: "Failure", unread: true, latestTurnFailed: true }),
        thread({ threadId: "held", title: "Held", unread: true, limited: {} }),
        thread({
          threadId: "reset",
          title: "Reset passed",
          activity: "unread",
          unread: true,
          limited: { resetsAt: "2000-01-01T00:00:00.000Z" as UtcTimestamp },
        }),
        thread({ threadId: "reply", title: "Reply", unread: true }),
      ],
    });
    const finished = view.groups.find((group) => group.label === "Finished");
    expect(finished?.threads.map((row) => row.threadId)).toEqual(["reply"]);
    const unread = view.groups.flatMap((group) => group.threads).filter((row) => row.unread);
    expect(unread.map((row) => row.threadId).sort()).toEqual(["failed", "held", "reply", "reset"]);
  });
});

describe("buildSidebarStatusView", () => {
  it("keeps a pinned thread when a different kind has the same ID among the running ones", () => {
    const view = buildSidebarStatusView({
      projects: [],
      threads: [
        thread({ mode: "work", threadId: "shared", title: "Running", activity: "working" }),
        thread({ mode: "code", threadId: "shared", title: "Pinned", pinned: true }),
      ],
    });
    expect(view.groups.map((group) => [group.label, group.threads.map((row) => row.mode)])).toEqual(
      [["Pinned", ["code"]]],
    );
    expect(view.working.map((row) => row.mode)).toEqual(["work"]);
  });

  it("groups threads by their state, pinned first: Needs you, Finished, then Earlier for the rest, with what works in the foot", () => {
    const view = buildSidebarStatusView({
      projects: [{ id: projectId, name: "Octant" }],
      threads: [
        thread({ threadId: "idle-old", title: "Idle old", updatedAt: "2026-08-10T10:00:00.000Z" }),
        thread({ threadId: "idle-new", title: "Idle new", updatedAt: "2026-08-14T10:00:00.000Z" }),
        thread({ threadId: "working", title: "Running", activity: "working" }),
        thread({ threadId: "review", title: "Finished", unread: true }),
        thread({
          threadId: "watching",
          title: "Watching its pull request",
          waitingSince: "2026-08-14T09:00:00.000Z",
        }),
        // A turn its watch started is read before it counts as waiting.
        thread({
          threadId: "watched-unread",
          title: "Woken by its pull request",
          unread: true,
          waitingSince: "2026-08-14T09:00:00.000Z",
        }),
        thread({
          threadId: "asks",
          title: "Asks",
          activity: "attention",
          awaitingKind: "approval",
        }),
        thread({
          threadId: "pinned",
          title: "Pinned and running",
          pinned: true,
          activity: "working",
        }),
      ],
    });
    expect(
      view.groups.map((group) => [group.label, group.threads.map((row) => row.threadId)]),
    ).toEqual([
      ["Pinned", ["pinned"]],
      ["Needs you", ["asks"]],
      ["Finished", ["review", "watched-unread"]],
      ["Earlier", ["idle-new", "idle-old", "watching"]],
    ]);
    // A pinned row says so with its own mark, so only the states have headings.
    expect(view.groups.map((group) => group.unheaded === true)).toEqual([
      true,
      false,
      false,
      false,
    ]);
    const flat = flattenSidebarStatusView(view);
    expect(flat.working.map((row) => row.threadId)).toEqual(["working", "watching"]);
    expect(
      flat.groups.map((group) => [group.label, group.threads.map((row) => row.threadId)]),
    ).toEqual([
      ["Pinned", ["pinned"]],
      ["Threads", ["asks", "idle-new", "idle-old", "review", "watched-unread"]],
    ]);
  });

  it("draws no Earlier caption over a list with nothing in any state, pinned threads aside", () => {
    const idle = thread({ threadId: "idle", title: "Idle" });
    const view = (threads: ReadonlyArray<ThreadNavigationItem>) =>
      buildSidebarStatusView({ projects: [], threads }).groups;
    expect(view([idle])).toMatchObject([{ label: "Threads", unheaded: true }]);
    expect(view([])).toEqual([]);
    // Any state above it, and the rest is named again.
    expect(
      view([idle, thread({ threadId: "review", title: "Finished", unread: true })]).at(-1),
    ).toEqual(expect.not.objectContaining({ unheaded: true }));
  });

  it("keeps a coordinator with the pins and its worker among the running ones", () => {
    const view = buildSidebarStatusView({
      projects: [{ id: projectId, name: "Octant" }],
      threads: [
        thread({ threadId: "coordinator", title: "Backlog", coordinator: true }),
        thread({
          threadId: "worker",
          title: "Fix the flaky test",
          activity: "working",
          coordinatorThreadId: "coordinator",
          coordinatorTitle: "Backlog",
        }),
      ],
    });
    expect(
      view.groups.map((group) => [group.label, group.threads.map((row) => row.threadId)]),
    ).toEqual([["Pinned", ["coordinator"]]]);
    expect(view.working.map((row) => [row.threadId, row.coordinatorTitle])).toEqual([
      ["worker", "Backlog"],
    ]);
  });
});

describe("flattenSidebarStatusView", () => {
  it("heads the list with the pinned threads and coordinators, then what waits on the person, then the rest newest first", () => {
    const flat = flattenSidebarStatusView(
      buildSidebarStatusView({
        projects: [{ id: projectId, name: "Octant" }],
        threads: [
          thread({
            threadId: "idle-new",
            title: "Idle new",
            updatedAt: "2026-08-14T10:00:00.000Z",
          }),
          // It moved longest ago and still leads the unpinned rows.
          thread({
            threadId: "asks",
            title: "Asks",
            activity: "attention",
            awaitingKind: "approval",
            updatedAt: "2026-08-01T10:00:00.000Z",
          }),
          thread({
            threadId: "finished",
            title: "Finished",
            unread: true,
            updatedAt: "2026-08-12T10:00:00.000Z",
          }),
          // A pin keeps its place, whatever the thread needs.
          thread({
            threadId: "pinned-asks",
            title: "Pinned and asking",
            pinned: true,
            activity: "attention",
            awaitingKind: "approval",
            updatedAt: "2026-08-02T10:00:00.000Z",
          }),
          thread({
            threadId: "coordinator",
            title: "Backlog",
            coordinator: true,
            updatedAt: "2026-08-13T10:00:00.000Z",
          }),
        ],
      }),
    );
    expect(
      flat.groups.map((group) => [group.label, group.threads.map((row) => row.threadId)]),
    ).toEqual([
      ["Pinned", ["coordinator", "pinned-asks"]],
      ["Threads", ["asks", "idle-new", "finished"]],
    ]);
    // A folded heading is remembered under these ids.
    expect(flat.groups.map((group) => group.id)).toEqual(["pinned", "threads"]);
  });

  it("is one run of threads, with no group for pins, when nothing is pinned", () => {
    const flat = flattenSidebarStatusView(
      buildSidebarStatusView({
        projects: [{ id: projectId, name: "Octant" }],
        threads: [
          thread({ threadId: "idle", title: "Idle", updatedAt: "2026-08-14T10:00:00.000Z" }),
          thread({
            threadId: "asks",
            title: "Asks",
            activity: "attention",
            awaitingKind: "approval",
            updatedAt: "2026-08-01T10:00:00.000Z",
          }),
        ],
      }),
    );
    expect(
      flat.groups.map((group) => [group.label, group.threads.map((row) => row.threadId)]),
    ).toEqual([["Threads", ["asks", "idle"]]]);
    expect(flat.groups.map((group) => group.id)).toEqual(["threads"]);
  });

  it("leaves out the group that holds nothing", () => {
    const pinnedOnly = flattenSidebarStatusView(
      buildSidebarStatusView({
        projects: [],
        threads: [thread({ threadId: "pinned", title: "Pinned", pinned: true })],
      }),
    );
    expect(pinnedOnly.groups.map((group) => group.id)).toEqual(["pinned"]);
    const runningOnly = flattenSidebarStatusView(
      buildSidebarStatusView({
        projects: [],
        threads: [thread({ threadId: "running", title: "Running", activity: "working" })],
      }),
    );
    expect(runningOnly.groups).toEqual([]);
    expect(runningOnly.working.map((row) => row.threadId)).toEqual(["running"]);
  });
});

describe("Activity view with Project conversations, multi-Project coordinators, and deduplication", () => {
  const projectB = "22222222-2222-4222-8222-222222222222";
  const projects = [
    { id: projectId, name: "Octant" },
    { id: projectB, name: "Website" },
  ];

  it("defaults to Activity (status) when no saved arrangement exists", () => {
    expect(readThreadArrangement(memoryStorage())).toBe("status");
  });

  it("omits untouched Project conversations and places used ones by activity or Pinned independently of the rail", () => {
    const view = buildSidebarStatusView({
      projects,
      threads: [
        thread({
          threadId: "untouched-conv",
          title: "Octant",
          projectId,
          coordinator: true,
          projectConversation: true,
          projectConversationUsed: false,
        }),
        thread({
          threadId: "shortcut-conv",
          title: "Project conversation",
          projectId: projectB,
          coordinator: true,
          projectConversation: true,
          projectConversationShortcut: true,
        }),
        thread({
          threadId: "used-earlier-conv",
          title: "Octant",
          projectId,
          coordinator: true,
          projectConversation: true,
          projectConversationUsed: true,
          updatedAt: "2026-08-14T10:00:00.000Z",
        }),
        thread({
          threadId: "used-working-conv",
          title: "Website",
          projectId: projectB,
          coordinator: true,
          projectConversation: true,
          projectConversationUsed: true,
          activity: "working",
          updatedAt: "2026-08-14T11:00:00.000Z",
        }),
        thread({
          threadId: "pinned-conv",
          title: "Pinned Project",
          projectId,
          coordinator: true,
          projectConversation: true,
          projectConversationUsed: true,
          pinned: true,
          updatedAt: "2026-08-14T12:00:00.000Z",
        }),
      ],
    });

    expect(
      view.groups.map((group) => [
        group.label,
        group.threads.map((row) => [row.threadId, row.title, row.projectName]),
      ]),
    ).toEqual([
      ["Pinned", [["pinned-conv", "Project conversation", "Octant"]]],
      ["Threads", [["used-earlier-conv", "Project conversation", "Octant"]]],
    ]);
    expect(view.working.map((row) => [row.threadId, row.title, row.projectName])).toEqual([
      ["used-working-conv", "Project conversation", "Website"],
    ]);

    // Groups view also omits untouched Project conversations and keeps used ones.
    const folders = buildSidebarFolderView({
      projects,
      threads: [
        thread({
          threadId: "untouched-conv",
          title: "Octant",
          projectId,
          coordinator: true,
          projectConversation: true,
          projectConversationUsed: false,
        }),
        thread({
          threadId: "used-earlier-conv",
          title: "Octant",
          projectId,
          coordinator: true,
          projectConversation: true,
          projectConversationUsed: true,
        }),
      ],
    });
    expect(folders.groups.flatMap((g) => g.threads.map((t) => t.threadId))).toEqual([
      "used-earlier-conv",
    ]);
  });

  it("keeps named coordinators in Pinned with compact multi-Project scope, deduplicates rows, and moves Finished to Earlier when read", () => {
    const unreadFinished = thread({
      threadId: "finished-thread",
      title: "Refactor parser",
      projectId,
      unread: true,
      updatedAt: "2026-08-14T09:00:00.000Z",
    });
    const askingWorker = thread({
      threadId: "worker-ask",
      title: "Approve migration",
      projectId: projectB,
      activity: "attention",
      awaitingKind: "approval",
      coordinatorThreadId: "multi-coord",
      coordinatorTitle: "Release coordinator",
      updatedAt: "2026-08-14T10:00:00.000Z",
    });
    const multiCoord = thread({
      threadId: "multi-coord",
      title: "Release coordinator",
      projectId,
      coordinator: true,
      coordinatorScopeProjectIds: [projectId, projectB, "revoked-project"],
      updatedAt: "2026-08-14T11:00:00.000Z",
    });

    // Pass askingWorker twice to verify single-listing deduplication.
    const view = buildSidebarStatusView({
      projects,
      threads: [multiCoord, unreadFinished, askingWorker, askingWorker],
    });
    expect(
      view.groups.map((group) => [group.label, group.threads.map((row) => row.threadId)]),
    ).toEqual([
      ["Pinned", ["multi-coord"]],
      ["Needs you", ["worker-ask"]],
      ["Finished", ["finished-thread"]],
    ]);
    // Revoked project is omitted; authorized Projects form the compact scope label.
    expect(view.groups[0]?.threads[0]?.coordinatorScopeLabel).toBe("Octant, Website");

    // Once read, Finished moves to Earlier without duplicating.
    const afterRead = buildSidebarStatusView({
      projects,
      threads: [multiCoord, { ...unreadFinished, unread: false }, askingWorker],
    });
    expect(
      afterRead.groups.map((group) => [group.label, group.threads.map((row) => row.threadId)]),
    ).toEqual([
      ["Pinned", ["multi-coord"]],
      ["Needs you", ["worker-ask"]],
      ["Earlier", ["finished-thread"]],
    ]);
  });

  it("fails closed when the authorized Project catalog is empty while preserving standalone unbound threads", () => {
    const multiCoord = thread({
      threadId: "coord-no-catalog",
      title: "Release",
      projectId: "secret-a",
      coordinator: true,
      coordinatorScopeProjectIds: ["secret-a", "secret-b"],
      updatedAt: "2026-08-14T12:00:00.000Z",
    });
    const inaccessibleWorker = thread({
      threadId: "worker-secret",
      title: "Approve confidential transfer",
      projectId: "secret-a",
      coordinatorThreadId: "coord-no-catalog",
      activity: "attention",
      awaitingKind: "approval",
      updatedAt: "2026-08-14T11:30:00.000Z",
    });
    const standalone = thread({
      threadId: "standalone-note",
      title: "Standalone brainstorm",
      updatedAt: "2026-08-14T11:00:00.000Z",
    });

    const status = buildSidebarStatusView({
      projects: [],
      threads: [multiCoord, inaccessibleWorker, standalone],
    });
    expect(status.groups.flatMap((g) => g.threads.map((t) => t.threadId))).toEqual([
      "coord-no-catalog",
      "standalone-note",
    ]);
    expect(status.groups[0]?.threads[0]?.coordinatorScopeLabel).toBeUndefined();
    expect(status.groups.find((g) => g.label === "Needs you")).toBeUndefined();
    expect(status.groups[1]?.threads[0]).toMatchObject({
      threadId: "standalone-note",
      projectName: "No Project",
    });

    const folders = buildSidebarFolderView({
      projects: [],
      threads: [multiCoord, inaccessibleWorker, standalone],
    });
    expect(folders.groups.flatMap((g) => g.threads.map((t) => t.threadId))).toEqual([
      "coord-no-catalog",
      "standalone-note",
    ]);
  });
});
