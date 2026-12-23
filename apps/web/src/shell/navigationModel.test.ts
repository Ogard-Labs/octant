import type { OctantMode } from "@octant/contracts/modes";
import { describe, expect, it } from "vitest";
import {
  adjacentThread,
  drawnThreadToOpen,
  threadAtPosition,
  buildChatThreadNavigation,
  buildSidebarAppMenu,
  buildSidebarNavigation,
  layoutSidebarDestinations,
  moveSidebarDestination,
  sameLiveTurn,
  SIDEBAR_DESTINATIONS,
  type NavigationAvailability,
  setSidebarDestinationVisibility,
  sidebarDestinationOrder,
  sidebarDestinationVisibility,
  type SidebarNavigationDescriptorId,
  type SidebarNavigationInput,
} from "./navigationModel";

const unavailableCapabilities = {
  createThread: "unavailable",
  inbox: "unavailable",
  projects: "unavailable",
  threadBoard: "unavailable",
  pullRequests: "unavailable",
  githubIssues: "unavailable",
  linearIssues: "unavailable",
  plugins: "unavailable",
  automationsEnabled: false,
  agentsCenterEnabled: false,
  artifactLibrary: "unavailable" as const,
} as const;

const availableBaseCapabilities = {
  ...unavailableCapabilities,
  createThread: "available",
  projects: "available",
} as const;

const codeCapabilities: SidebarNavigationInput = {
  activeMode: "code",
  createThread: "available",
  inbox: "available",
  projects: "available",
  threadBoard: "available",
  pullRequests: "available",
  githubIssues: "available",
  linearIssues: "available",
  plugins: "available",
  automationsEnabled: true,
  agentsCenterEnabled: true,
  artifactLibrary: "available",
  imageLibrary: "available",
};

const untouched = { order: [], visibility: [] } as const;

describe("layoutSidebarDestinations", () => {
  it("keeps the default rows and menu when nobody has customized the sidebar", () => {
    const layout = layoutSidebarDestinations({
      activeMode: "code",
      input: codeCapabilities,
      moreEnabled: false,
      customization: untouched,
    });
    expect(layout.rows).toEqual([
      "new-code-thread",
      "inbox",
      "github-issues",
      "pull-requests",
      "linear-issues",
      "projects",
    ]);
    expect(layout.menu.map((descriptor) => descriptor.id)).toEqual([
      "thread-board",
      "agents",
      "automations",
      "artifact-library",
      "plugins",
    ]);
  });

  it.each(["chat", "work", "code"] as const)(
    "keeps optional destinations reachable under More in %s until promoted or hidden",
    (activeMode) => {
      const input: SidebarNavigationInput = {
        ...codeCapabilities,
        activeMode,
        decisions: "available",
        todos: "available",
      };
      const base = { activeMode, input, moreEnabled: true };
      const layout = layoutSidebarDestinations({ ...base, customization: untouched });
      const destinations = ["decisions", "todos", "thread-board"];
      expect(layout.more.map((row) => row.id).slice(0, 3)).toEqual(destinations);
      expect(layout.rows.filter((id) => destinations.includes(id))).toEqual([]);
      const customized = layoutSidebarDestinations({
        ...base,
        customization: {
          order: ["board", "todos", "inbox"],
          visibility: [
            { id: "board", visibility: "shown" },
            { id: "todos", visibility: "shown" },
            { id: "decisions", visibility: "hidden" },
          ],
        },
      });
      expect(customized.rows.slice(0, 3)).toEqual(["thread-board", "todos", "inbox"]);
      expect(customized.more.filter((row) => destinations.includes(row.id))).toEqual([]);
    },
  );

  it("removes a hidden destination from rows and menu", () => {
    const layout = layoutSidebarDestinations({
      activeMode: "code",
      input: codeCapabilities,
      moreEnabled: false,
      customization: { order: [], visibility: [{ id: "board", visibility: "hidden" }] },
    });
    expect(layout.rows).toEqual([
      "new-code-thread",
      "inbox",
      "github-issues",
      "pull-requests",
      "linear-issues",
      "projects",
    ]);
    expect(layout.menu.map((row) => row.id)).not.toContain("thread-board");
  });

  it("keeps Inbox in the rows where an older store hid it, in the place the person moved it to", () => {
    const layout = layoutSidebarDestinations({
      activeMode: "code",
      input: codeCapabilities,
      moreEnabled: false,
      customization: {
        order: ["new-thread", "board", "inbox"],
        visibility: [
          { id: "inbox", visibility: "hidden" },
          { id: "board", visibility: "shown" },
        ],
      },
    });
    expect(layout.rows).toEqual([
      "new-code-thread",
      "thread-board",
      "inbox",
      "github-issues",
      "pull-requests",
      "linear-issues",
      "projects",
    ]);
  });

  it("promotes a menu destination to a row and stops repeating it in the menu", () => {
    const layout = layoutSidebarDestinations({
      activeMode: "code",
      input: codeCapabilities,
      moreEnabled: false,
      customization: { order: [], visibility: [{ id: "automations", visibility: "shown" }] },
    });
    expect(layout.rows).toContain("automations");
    expect(layout.menu.map((descriptor) => descriptor.id)).not.toContain("automations");
  });

  it("orders the rows by the customized order and appends unlisted rows in the default order", () => {
    const layout = layoutSidebarDestinations({
      activeMode: "code",
      input: codeCapabilities,
      moreEnabled: false,
      customization: {
        order: ["board", "inbox"],
        visibility: [{ id: "board", visibility: "shown" }],
      },
    });
    expect(layout.rows.slice(0, 2)).toEqual(["thread-board", "inbox"]);
    expect(layout.rows.slice(2)).toEqual([
      "new-code-thread",
      "github-issues",
      "pull-requests",
      "linear-issues",
      "projects",
    ]);
  });

  it("keeps an unavailable destination out of the rows even when it is set to show", () => {
    const layout = layoutSidebarDestinations({
      activeMode: "code",
      input: { ...codeCapabilities, plugins: "unavailable", imageLibrary: "unavailable" },
      moreEnabled: false,
      customization: {
        order: [],
        visibility: [
          { id: "plugins", visibility: "shown" },
          { id: "image-library", visibility: "shown" },
        ],
      },
    });
    expect(layout.rows).not.toContain("plugins");
    expect(layout.rows).not.toContain("image-library");
    expect(layout.menu.map((descriptor) => descriptor.id)).not.toContain("plugins");
  });

  it("hides a destination from the menu too, because Don't show means don't show", () => {
    const layout = layoutSidebarDestinations({
      activeMode: "code",
      input: codeCapabilities,
      moreEnabled: false,
      customization: { order: [], visibility: [{ id: "plugins", visibility: "hidden" }] },
    });
    expect(layout.menu.map((descriptor) => descriptor.id)).not.toContain("plugins");
  });

  it("never promotes Automations into Chat, where the center has no authority", () => {
    const layout = layoutSidebarDestinations({
      activeMode: "chat",
      input: { ...codeCapabilities, activeMode: "chat", threadBoard: "unavailable" },
      moreEnabled: false,
      customization: { order: [], visibility: [{ id: "automations", visibility: "shown" }] },
    });
    expect(layout.rows).not.toContain("automations");
  });

  it("resolves the mode's thread creator so one destination names every mode's row", () => {
    for (const [activeMode, descriptor] of [
      ["chat", "new-chat"],
      ["work", "new-work-thread"],
      ["code", "new-code-thread"],
    ] as const) {
      const layout = layoutSidebarDestinations({
        activeMode,
        input: { ...codeCapabilities, activeMode },
        moreEnabled: false,
        customization: untouched,
      });
      expect(layout.rows[0]).toBe(descriptor);
    }
  });

  it("waits with the menu-only destinations under More instead of the account menu", () => {
    const layout = layoutSidebarDestinations({
      activeMode: "code",
      input: codeCapabilities,
      moreEnabled: true,
      customization: untouched,
    });
    expect(layout.more.map((descriptor) => descriptor.id)).toEqual([
      "thread-board",
      "agents",
      "automations",
      "artifact-library",
      "plugins",
    ]);
    expect(layout.menu).toEqual([]);
  });

  it("keeps an unavailable destination out of More, however it is placed", () => {
    const layout = layoutSidebarDestinations({
      activeMode: "code",
      input: { ...codeCapabilities, plugins: "unavailable", imageLibrary: "unavailable" },
      moreEnabled: true,
      customization: untouched,
    });
    expect(layout.more.map((descriptor) => descriptor.id)).toEqual([
      "thread-board",
      "agents",
      "automations",
      "artifact-library",
    ]);
  });

  it("keeps a Don't show destination out of More too", () => {
    const layout = layoutSidebarDestinations({
      activeMode: "code",
      input: codeCapabilities,
      moreEnabled: true,
      customization: { order: [], visibility: [{ id: "plugins", visibility: "hidden" }] },
    });
    expect(layout.more.map((descriptor) => descriptor.id)).not.toContain("plugins");
  });

  it("never offers Automations under More in Chat, where the center has no authority", () => {
    const layout = layoutSidebarDestinations({
      activeMode: "chat",
      input: { ...codeCapabilities, activeMode: "chat", threadBoard: "unavailable" },
      moreEnabled: true,
      customization: untouched,
    });
    expect(layout.more.map((descriptor) => descriptor.id)).not.toContain("automations");
  });
});

describe("sidebar destination preference helpers", () => {
  it("records only deviations from the default visibility", () => {
    const hidden = setSidebarDestinationVisibility(untouched, "board", "hidden");
    expect(hidden.visibility).toEqual([{ id: "board", visibility: "hidden" }]);
    expect(setSidebarDestinationVisibility(hidden, "board", "menu").visibility).toEqual([]);

    const promoted = setSidebarDestinationVisibility(untouched, "plugins", "shown");
    expect(promoted.visibility).toEqual([{ id: "plugins", visibility: "shown" }]);
    expect(setSidebarDestinationVisibility(promoted, "plugins", "menu").visibility).toEqual([]);
  });

  it("stores nothing when Inbox is set to Don't show, and drops an older hidden Inbox on the next save", () => {
    expect(setSidebarDestinationVisibility(untouched, "inbox", "hidden")).toEqual(untouched);

    const older = {
      order: [],
      visibility: [
        { id: "inbox", visibility: "hidden" },
        { id: "todos", visibility: "hidden" },
      ],
    } as const;
    expect(setSidebarDestinationVisibility(older, "plugins", "shown").visibility).toEqual([
      { id: "todos", visibility: "hidden" },
      { id: "plugins", visibility: "shown" },
    ]);
    expect(moveSidebarDestination(older, "board", "up").visibility).toEqual([
      { id: "todos", visibility: "hidden" },
    ]);
  });

  it("reports the effective visibility a reader of the sidebar sees", () => {
    const customized = {
      order: [],
      visibility: [
        { id: "inbox", visibility: "hidden" },
        { id: "board", visibility: "hidden" },
        { id: "plugins", visibility: "shown" },
      ],
    } as const;
    // Inbox is never hidden, whatever an older store says.
    expect(sidebarDestinationVisibility(customized, "inbox")).toBe("shown");
    expect(sidebarDestinationVisibility(customized, "board")).toBe("hidden");
    expect(sidebarDestinationVisibility(customized, "plugins")).toBe("shown");
    expect(sidebarDestinationVisibility(customized, "automations")).toBe("menu");
    expect(sidebarDestinationVisibility(untouched, "inbox")).toBe("shown");
  });

  it("swaps a destination with its neighbour and stores only the arrangement that differs", () => {
    const moved = moveSidebarDestination(untouched, "inbox", "down");
    expect(moved.order[0]).toBe("new-thread");
    expect(moved.order.slice(1, 3)).toEqual(["decisions", "inbox"]);
    const restored = moveSidebarDestination(moved, "inbox", "up");
    expect(
      sidebarDestinationOrder(restored)
        .map((destination) => destination.id)
        .slice(0, 3),
    ).toEqual(["new-thread", "inbox", "decisions"]);
    // Back at the untouched shell, nothing deviates from canonical order.
    expect(restored.order).toEqual([]);
  });
});

describe("buildSidebarNavigation", () => {
  it.each([
    ["chat", ["new-chat", "projects"]],
    ["work", ["new-work-thread", "projects"]],
    ["code", ["new-code-thread", "projects"]],
  ] as const)("returns the approved stable ordering for %s", (activeMode, expectedIds) => {
    expect(descriptorIds({ activeMode, ...availableBaseCapabilities })).toEqual(expectedIds);
  });

  it("keeps secondary destinations out of primary navigation", () => {
    const capabilities = {
      ...availableBaseCapabilities,
      threadBoard: "available" as const,
      pullRequests: "available" as const,
      githubIssues: "available" as const,
      linearIssues: "available" as const,
      plugins: "available" as const,
      automationsEnabled: true,
      artifactLibrary: "unavailable" as const,
    } as const;

    expect(descriptorIds({ activeMode: "chat", ...capabilities })).toEqual([
      "new-chat",
      "projects",
    ]);
    expect(descriptorIds({ activeMode: "work", ...capabilities })).toEqual([
      "new-work-thread",
      "projects",
    ]);
    expect(descriptorIds({ activeMode: "code", ...capabilities })).toEqual([
      "new-code-thread",
      "github-issues",
      "pull-requests",
      "linear-issues",
      "projects",
    ]);
  });

  it("groups capability-backed secondary destinations in the app menu", () => {
    expect(
      buildSidebarAppMenu({
        activeMode: "code",
        ...availableBaseCapabilities,
        agentsCenterEnabled: true,
        automationsEnabled: true,
        artifactLibrary: "available",
        plugins: "available",
      }).map((descriptor) => descriptor.id),
    ).toEqual(["agents", "automations", "artifact-library", "plugins"]);
  });

  it("reaches the Image generator from Artifacts alone and still loads an arrangement that names it", () => {
    // Its page opens from the library header; a sidebar arranged before then
    // may still name it, shown or moved, and loads with the entry skipped.
    for (const moreEnabled of [false, true]) {
      const layout = layoutSidebarDestinations({
        activeMode: "code",
        input: codeCapabilities,
        moreEnabled,
        customization: {
          order: ["image-library", "inbox"],
          visibility: [{ id: "image-library", visibility: "shown" }],
        },
      });
      expect(layout.rows).not.toContain("image-library");
      expect(layout.rows).toContain("inbox");
      expect([...layout.menu, ...layout.more].map((descriptor) => descriptor.id)).not.toContain(
        "image-library",
      );
    }
    expect(SIDEBAR_DESTINATIONS.map((destination) => destination.id)).not.toContain(
      "image-library",
    );
  });

  it("offers the Image generator only when the host serves image generation", () => {
    const ids = (imageLibrary: "available" | "unavailable") =>
      buildSidebarAppMenu({
        ...availableBaseCapabilities,
        activeMode: "code",
        agentsCenterEnabled: false,
        automationsEnabled: false,
        artifactLibrary: "available",
        imageLibrary,
        plugins: "unavailable",
      }).map((descriptor) => descriptor.id);
    expect(ids("available")).toEqual(["artifact-library", "image-library"]);
    expect(ids("unavailable")).toEqual(["artifact-library"]);
  });

  it.each(["disabled", "unavailable", "unauthorized"] as const)(
    "omits %s capabilities rather than presenting false authority",
    (availability) => {
      expect(
        descriptorIds({
          activeMode: "code",
          createThread: availability,
          inbox: availability,
          projects: availability,
          threadBoard: availability,
          pullRequests: availability,
          githubIssues: availability,
          linearIssues: availability,
          plugins: availability,
          automationsEnabled: false,
          agentsCenterEnabled: false,
          artifactLibrary: "unavailable" as const,
        }),
      ).toEqual([]);
    },
  );

  it.each([
    ["chat", "createThread", "new-chat"],
    ["chat", "projects", "projects"],
    ["work", "createThread", "new-work-thread"],
    ["work", "projects", "projects"],
    ["code", "createThread", "new-code-thread"],
    ["code", "projects", "projects"],
    ["code", "githubIssues", "github-issues"],
  ] as const)("gates %s %s independently", (activeMode, capability, expectedId) => {
    expect(
      descriptorIds({
        activeMode,
        ...unavailableCapabilities,
        [capability]: "available",
      }),
    ).toEqual([expectedId]);
  });

  it("offers no flat thread destination, because Projects already nests every thread", () => {
    const ids = new Set<string>(
      (["chat", "work", "code"] as const).flatMap((activeMode) =>
        descriptorIds({ activeMode, ...availableBaseCapabilities, plugins: "available" }),
      ),
    );

    expect(ids.has("threads")).toBe(false);
    expect(ids.has("recent-chats")).toBe(false);
    // Search is a mode-switcher icon, not a navigation row.
    expect(ids.has("search")).toBe(false);
  });

  it("never exposes secondary destinations in primary navigation", () => {
    expect(
      descriptorIds({
        activeMode: "chat",
        ...availableBaseCapabilities,
        automationsEnabled: true,
        artifactLibrary: "unavailable" as const,
      }),
    ).toEqual(["new-chat", "projects"]);
  });

  it("returns Octant-owned labels without fabricating project or thread records", () => {
    expect(buildSidebarNavigation({ activeMode: "chat", ...availableBaseCapabilities })).toEqual([
      { id: "new-chat", label: "New thread" },
      { id: "projects", label: "Projects" },
    ]);
    expect(buildSidebarNavigation({ activeMode: "code", ...availableBaseCapabilities })).toEqual([
      { id: "new-code-thread", label: "New thread" },
      { id: "projects", label: "Projects" },
    ]);
  });

  it("carries Tools off only on rows the host restricted", () => {
    const row = { title: "Planning", readSequence: 0 };
    const [restricted, ordinary] = buildChatThreadNavigation([
      { ...row, threadId: "first", toolsOff: true },
      { ...row, threadId: "second" },
    ]);
    expect(restricted?.toolsOff).toBe(true);
    expect(ordinary).not.toHaveProperty("toolsOff");
  });

  it("keeps session-local unread separate from durable follow-up on thread rows", () => {
    expect(
      buildChatThreadNavigation([
        {
          followUpOpen: true,
          lastSequence: 4,
          projectId: "00000000-0000-4000-8000-000000000201",
          readSequence: 4,
          threadId: "00000000-0000-4000-8000-000000000101",
          title: "Planning",
        },
        {
          followUpOpen: false,
          lastSequence: 3,
          readSequence: 1,
          threadId: "00000000-0000-4000-8000-000000000102",
          title: "Research",
        },
      ]),
    ).toEqual([
      {
        followUp: true,
        projectId: "00000000-0000-4000-8000-000000000201",
        threadId: "00000000-0000-4000-8000-000000000101",
        title: "Planning",
        unread: false,
      },
      {
        followUp: false,
        threadId: "00000000-0000-4000-8000-000000000102",
        title: "Research",
        unread: true,
      },
    ]);
  });

  it("marks a row whose agent waits on its own approval as needing the person, not working", () => {
    const [waiting] = buildChatThreadNavigation([
      {
        awaitingInput: true,
        liveStep: { kind: "tool", tool: "Command", argument: "bun run test" },
        readSequence: 0,
        threadId: "00000000-0000-4000-8000-000000000101",
        title: "Planning",
      },
    ]);
    expect(waiting).toMatchObject({ activity: "attention", awaitingKind: "approval" });
    expect(waiting).not.toHaveProperty("liveStep");
  });

  it("marks a row whose turn waits on a question as needing the person's answer", () => {
    const [waiting] = buildChatThreadNavigation([
      {
        awaitingInput: true,
        awaitingKind: "user-input",
        readSequence: 0,
        threadId: "00000000-0000-4000-8000-000000000101",
        title: "Planning",
      },
    ]);
    expect(waiting).toMatchObject({ activity: "attention", awaitingKind: "user-input" });
  });

  it("carries a running turn's start time and latest step onto the row, and nothing when idle", () => {
    const [running, idle] = buildChatThreadNavigation([
      {
        executing: true,
        liveStep: { kind: "tool", tool: "Command", argument: "bun run test" },
        readSequence: 0,
        threadId: "00000000-0000-4000-8000-000000000101",
        title: "Planning",
        turnStartedAt: "2026-10-06T12:00:00.000Z",
      },
      {
        readSequence: 0,
        threadId: "00000000-0000-4000-8000-000000000102",
        title: "Research",
      },
    ]);
    expect(running).toMatchObject({
      turnStartedAt: "2026-10-06T12:00:00.000Z",
      liveStep: { kind: "tool", tool: "Command", argument: "bun run test" },
    });
    expect(idle).not.toHaveProperty("turnStartedAt");
    expect(idle).not.toHaveProperty("liveStep");
  });

  it("reads two polls of the same live turn as one, so a repeat does not re-render", () => {
    const step = { kind: "tool", tool: "Command", argument: "ls" } as const;
    const first = { turnStartedAt: "2026-10-06T12:00:00.000Z", liveStep: step };
    expect(sameLiveTurn(first, { ...first, liveStep: { ...step } })).toBe(true);
    expect(sameLiveTurn(first, { ...first, liveStep: { ...step, argument: "pwd" } })).toBe(false);
    expect(sameLiveTurn(first, { turnStartedAt: first.turnStartedAt })).toBe(false);
    expect(sameLiveTurn(undefined, undefined)).toBe(true);
    expect(sameLiveTurn(first, undefined)).toBe(false);
  });

  it("marks a row working while the host projects the thread as executing", () => {
    expect(
      buildChatThreadNavigation([
        {
          executing: true,
          followUpOpen: true,
          lastSequence: 4,
          readSequence: 4,
          threadId: "00000000-0000-4000-8000-000000000101",
          title: "Planning",
        },
        {
          executing: false,
          followUpOpen: false,
          lastSequence: 3,
          readSequence: 1,
          threadId: "00000000-0000-4000-8000-000000000102",
          title: "Research",
        },
      ]),
    ).toEqual([
      {
        activity: "working",
        followUp: true,
        threadId: "00000000-0000-4000-8000-000000000101",
        title: "Planning",
        unread: false,
      },
      {
        followUp: false,
        threadId: "00000000-0000-4000-8000-000000000102",
        title: "Research",
        unread: true,
      },
    ]);
  });

  it("forwards last activity when the source includes updatedAt", () => {
    expect(
      buildChatThreadNavigation([
        {
          readSequence: 0,
          threadId: "00000000-0000-4000-8000-000000000101",
          title: "Planning",
          updatedAt: "2026-08-14T12:00:00.000Z",
        },
      ]),
    ).toEqual([
      {
        threadId: "00000000-0000-4000-8000-000000000101",
        title: "Planning",
        updatedAt: "2026-08-14T12:00:00.000Z",
      },
    ]);
  });

  it("forwards the source provider instance so the shared row can resolve its mark", () => {
    expect(
      buildChatThreadNavigation([
        {
          providerInstanceId: "00000000-0000-4000-8000-000000000901",
          readSequence: 0,
          threadId: "00000000-0000-4000-8000-000000000101",
          title: "Provider thread",
        },
      ]),
    ).toEqual([
      {
        providerInstanceId: "00000000-0000-4000-8000-000000000901",
        threadId: "00000000-0000-4000-8000-000000000101",
        title: "Provider thread",
      },
    ]);
  });

  it("passes lineageParentThreadId through when the source carries it", () => {
    expect(
      buildChatThreadNavigation([
        {
          lineageParentThreadId: "00000000-0000-4000-8000-000000000100",
          readSequence: 0,
          threadId: "00000000-0000-4000-8000-000000000101",
          title: "Restored",
        },
      ]),
    ).toEqual([
      {
        lineageParentThreadId: "00000000-0000-4000-8000-000000000100",
        threadId: "00000000-0000-4000-8000-000000000101",
        title: "Restored",
      },
    ]);
  });

  it("omits lineageParentThreadId when the source does not carry it", () => {
    expect(
      buildChatThreadNavigation([
        {
          readSequence: 0,
          threadId: "00000000-0000-4000-8000-000000000101",
          title: "Planning",
        },
      ])[0],
    ).not.toHaveProperty("lineageParentThreadId");
  });

  it("omits unread when lastSequence is absent", () => {
    expect(
      buildChatThreadNavigation([
        {
          readSequence: 0,
          threadId: "00000000-0000-4000-8000-000000000101",
          title: "Planning",
        },
      ]),
    ).toEqual([
      {
        threadId: "00000000-0000-4000-8000-000000000101",
        title: "Planning",
      },
    ]);
  });

  it("never emits duplicate or cross-mode destinations for any supported input", () => {
    const modes: ReadonlyArray<OctantMode> = ["chat", "work", "code"];
    const availability: ReadonlyArray<NavigationAvailability> = [
      "available",
      "disabled",
      "unavailable",
      "unauthorized",
    ];
    const allowedByMode: Record<OctantMode, ReadonlySet<SidebarNavigationDescriptorId>> = {
      chat: new Set([
        "new-chat",
        "inbox",
        "thread-board",
        "agents",
        "artifact-library",
        "plugins",
        "projects",
      ]),
      work: new Set([
        "new-work-thread",
        "inbox",
        "agents",
        "thread-board",
        "projects",
        "automations",
        "artifact-library",
        "plugins",
      ]),
      code: new Set([
        "new-code-thread",
        "inbox",
        "agents",
        "thread-board",
        "github-issues",
        "pull-requests",
        "linear-issues",
        "projects",
        "automations",
        "artifact-library",
        "plugins",
      ]),
    };

    for (const activeMode of modes) {
      for (const threadBoard of availability) {
        for (const pullRequests of availability) {
          for (const githubIssues of availability) {
            for (const plugins of availability) {
              for (const artifactLibrary of availability) {
                for (const automationsEnabled of [false, true]) {
                  for (const agentsCenterEnabled of [false, true]) {
                    const ids = descriptorIds({
                      activeMode,
                      createThread: "available",
                      inbox: threadBoard,
                      projects: "available",
                      threadBoard,
                      pullRequests,
                      githubIssues,
                      linearIssues: githubIssues,
                      plugins,
                      artifactLibrary,
                      automationsEnabled,
                      agentsCenterEnabled,
                    });
                    expect(new Set(ids).size).toBe(ids.length);
                    for (const id of ids) {
                      expect(allowedByMode[activeMode].has(id)).toBe(true);
                    }
                    expect(ids.includes("artifact-library")).toBe(false);
                    expect(ids.includes("agents")).toBe(false);
                  }
                }
              }
            }
          }
        }
      }
    }
  });
});

function descriptorIds(
  input: SidebarNavigationInput,
): ReadonlyArray<SidebarNavigationDescriptorId> {
  return buildSidebarNavigation(input).map((descriptor) => descriptor.id);
}

describe("a Chat thread stopped on a usage limit", () => {
  it("carries the host's limit fact onto its sidebar row", () => {
    const [row] = buildChatThreadNavigation([
      { threadId: "thread-a", title: "Planning", readSequence: 0, limited: {} },
    ]);
    expect(row?.limited).toEqual({});
  });
});

describe("moving between the threads the sidebar draws", () => {
  const row = (threadId: string) => ({ mode: "work" as const, threadId });
  const drawn = ["review-1", "working-2", "idle-3", "idle-4"].map(row);

  it("opens the row below the open one and wraps from the last row to the first", () => {
    expect(adjacentThread(drawn, row("working-2"), "next")).toEqual(row("idle-3"));
    expect(adjacentThread(drawn, row("idle-4"), "next")).toEqual(row("review-1"));
  });

  it("opens the row above the open one and wraps from the first row to the last", () => {
    expect(adjacentThread(drawn, row("idle-3"), "previous")).toEqual(row("working-2"));
    expect(adjacentThread(drawn, row("review-1"), "previous")).toEqual(row("idle-4"));
  });

  it("starts at an end when the open thread is not among the rows", () => {
    expect(adjacentThread(drawn, row("folded-away"), "next")).toEqual(row("review-1"));
    expect(adjacentThread(drawn, undefined, "previous")).toEqual(row("idle-4"));
  });

  it("has nowhere to go when no row is drawn", () => {
    expect(adjacentThread([], row("a"), "next")).toBeUndefined();
  });

  it("opens the third drawn row for position three and nothing when fewer are drawn", () => {
    expect(threadAtPosition(drawn, 3)).toEqual(row("idle-3"));
    expect(threadAtPosition([row("only")], 3)).toBeUndefined();
  });
});

describe("opening a drawn row from the keyboard", () => {
  const lists = {
    chat: [{ threadId: "chat-1", title: "Chat one" }],
    work: [{ threadId: "work-1", title: "Work one", projectId: "project-w" }],
    code: [{ threadId: "code-1", title: "Code one", projectId: "project-c" }],
  };

  it("opens a Chat row from Work and a Work row from Chat in the row's own mode", () => {
    expect(drawnThreadToOpen(lists, { mode: "chat", threadId: "chat-1" })).toEqual({
      threadId: "chat-1",
      title: "Chat one",
      mode: "chat",
    });
    expect(drawnThreadToOpen(lists, { mode: "work", threadId: "work-1" })).toEqual({
      threadId: "work-1",
      title: "Work one",
      mode: "work",
      projectId: "project-w",
    });
  });

  it("never falls back to a different kind with the same id", () => {
    const target = { mode: "code" as const, threadId: "chat-1" };
    expect(drawnThreadToOpen(lists, target)).toBeUndefined();
    const code = [{ threadId: "chat-1", title: "Code", projectId: "checkout" }];
    expect(drawnThreadToOpen({ ...lists, code }, target)).toEqual({
      ...target,
      title: "Code",
      projectId: "checkout",
    });
  });

  it("opens a Code row from the same list as existing conversations", () => {
    expect(drawnThreadToOpen(lists, { mode: "code", threadId: "code-1" })).toEqual({
      threadId: "code-1",
      title: "Code one",
      mode: "code",
      projectId: "project-c",
    });
    expect(drawnThreadToOpen(lists, { mode: "code", threadId: "missing" })).toBeUndefined();
  });
});
