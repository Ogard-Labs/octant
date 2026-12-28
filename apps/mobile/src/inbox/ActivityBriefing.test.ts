// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { MobileInboxRow } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import type { BottomSheetProps } from "../ui/BottomSheet";
import { ActivityBriefing } from "./ActivityBriefing";
import { ProjectOverview } from "./ProjectOverview";
import { useActivityRows } from "./useActivityRows";
import { collectionActivityId, projectActivityId } from "./threadCollections";
import { activityPullRequests, computerActivity } from "./computerActivity";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: BottomSheetProps) => (props.visible ? props.children : null),
}));

it("shows current PR and computer status separately from the visit and opens the selected records", async () => {
  const rootElement = document.createElement("div");
  const root = createRoot(rootElement);
  const onOpenThread = vi.fn();
  const onOpenPullRequest = vi.fn();
  const onOpenComputer = vi.fn();
  const target = { projectId: "app", repositoryOwner: "team", repositoryName: "web", number: 28 };
  const now = new Date();
  const ask: MobileInboxRow = {
    hostId: "studio",
    mode: "work",
    threadId: "ask",
    title: "Question",
    status: "active",
    live: "needs-input",
    freshness: now.toISOString(),
  };
  const pull: MobileInboxRow = {
    hostId: "studio",
    mode: "code",
    threadId: "pr",
    title: "Open PR",
    status: "active",
    freshness: now.toISOString(),
    pullRequests: { ...target, state: "open", readyToMerge: true, count: 3 },
  };
  const current = new Set(["studio"]);
  const { groups } = computerActivity(
    [
      ask,
      pull,
      { ...pull, threadId: "copy" },
      {
        ...pull,
        threadId: "draft",
        pullRequests: { ...target, number: 29, state: "draft", readyToMerge: true, count: 1 },
      },
      {
        ...pull,
        threadId: "checks",
        pullRequests: { ...target, number: 30, state: "open", checks: "passing", count: 1 },
      },
    ],
    current,
    undefined,
    now,
  );
  const press = async (id: string) => {
    const button = rootElement.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    expect(button, id).toBeTruthy();
    await act(async () => button?.click());
  };
  try {
    await act(async () =>
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(ActivityBriefing, {
            groups,
            pulls: activityPullRequests(groups, new Map()),
            current,
            computerCount: 2,
            briefing: { compared: current, items: [{ row: ask, kind: "decision" }] },
            hostLabel: (id) => id,
            offline: ["mini"],
            viewId: "collection:one",
            onOpenThread,
            onOpenPullRequest,
            onOpenComputer,
          }),
        ),
      ),
    );
    expect(rootElement.textContent).toBe("Briefing");
    await press("mobile-briefing-details");
    expect(rootElement.textContent).toContain("1 decision");
    expect(rootElement.textContent).toContain("1 PR ready to merge");
    expect(rootElement.textContent).toContain("1 computer offline");
    expect(rootElement.textContent).toContain("Current lists from 1 of 2 computers.");
    await press("mobile-briefing-review");
    expect(onOpenThread).toHaveBeenCalledWith(
      ask,
      expect.objectContaining({ collectionId: "collection:one" }),
    );
    await press("mobile-briefing-details");
    await press("mobile-briefing-pull-0");
    expect(onOpenPullRequest).toHaveBeenCalledWith({ hostId: "studio", target });
    await press("mobile-briefing-details");
    await press("mobile-briefing-offline-0");
    expect(onOpenComputer).toHaveBeenCalledWith("mini");
    await press("mobile-briefing-details");
    await press("mobile-briefing-period");
    await press("mobile-briefing-period-week");
    expect(rootElement.textContent).toContain("Last 7 days");
  } finally {
    act(() => root.unmount());
  }
});

const owner = "11111111-1111-4111-8111-111111111111";
const projectHost = "22222222-2222-4222-8222-222222222222";
const projectId = "00000000-0000-4000-8000-0000000000a1";
const project = { hostId: projectHost, projectId, name: "App", mode: "code" } as const;
const fresh = "2026-12-16T11:34:00.000Z";
const thread: MobileInboxRow = {
  hostId: projectHost,
  mode: "code",
  projectId,
  threadId: "work",
  status: "active",
  freshness: fresh,
  title: "Build App",
  branch: "private",
  pullRequests: {
    projectId,
    repositoryOwner: "team",
    repositoryName: "app",
    state: "open",
    checks: "failing",
    number: 7,
    count: 1,
  },
};
const getList = vi.fn(async () =>
  Response.json({
    kind: "todo-list",
    hostId: owner,
    todos: [
      {
        id: "00000000-0000-4000-8000-000000000001",
        title: "Prepare release",
        notes: "Hidden note",
        projects: [{ hostId: projectHost, projectId, name: "App" }],
        threads: [],
        state: "open",
        tags: [],
        version: 1,
        rank: 1,
        createdAt: fresh,
        updatedAt: fresh,
      },
    ],
  }),
);
const sources = [
  { hostId: projectHost, authenticatedFetch: async () => new Response(null, { status: 403 }) },
  { hostId: owner, authenticatedFetch: getList },
];
const session = {
  hosts: sources,
  transports: sources,
  health: sources.map(({ hostId }) => ({ hostId, kind: "ready" })),
};
const threads = {
  lastStanding: () => ({ actsAsHostPerson: true }),
  currentLists: new Map(sources.map((s) => [s, 1])),
  projects: [project, { ...project, hostId: owner }],
};
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
vi.mock("../session/MobileSessionContext", () => ({ useMobileSession: () => session }));
vi.mock("./MobileThreadsContext", () => ({ useMobileThreads: () => threads }));
const collection = {
  id: "collection:app",
  name: "Launch",
  members: [
    { hostId: projectHost, filterId: "app" },
    { hostId: owner, filterId: "missing" },
  ],
};
vi.mock("./useThreadViews", () => ({
  useThreadViews: () => ({
    byHost: new Map([
      [
        projectHost,
        { filters: [{ id: "app", name: "App", mode: "code", projectIds: [projectId] }] },
      ],
    ]),
    collections: [collection],
    focus: { ready: true, rows: [thread, { ...thread, title: "Other App", hostId: owner }] },
  }),
}));

it("keeps partial in-app collections scoped and refuses the same incomplete widget target", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  function Selected(props: { readonly viewId: string }) {
    const scope = useActivityRows(props.viewId);
    return createElement(
      "span",
      null,
      scope.collection ? scope.rows.map((r) => r.title) : "Unavailable",
    );
  }
  try {
    await act(async () => root.render(createElement(Selected, { viewId: collection.id })));
    expect(container.textContent).toBe("Unavailable");
    await act(async () =>
      root.render(createElement(Selected, { viewId: collectionActivityId(collection.id) })),
    );
    expect(container.textContent).toBe(thread.title);
  } finally {
    act(() => root.unmount());
  }
});

it("keeps a Project on its computer, finds linked to-dos on another and drops unavailable lists", async () => {
  const rootElement = document.createElement("div");
  const root = createRoot(rootElement);
  const onOpenPullRequest = vi.fn();
  const onOpenThread = vi.fn();
  const button = (id: string) => rootElement.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  function Overview() {
    const scope = useActivityRows(projectActivityId(projectHost, projectId));
    const { groups } = computerActivity(scope.rows, scope.current, undefined, new Date());
    return createElement(ProjectOverview, {
      groups,
      pulls: activityPullRequests(groups, new Map()),
      projects: scope.todoProjects,
      details: new Map([[projectHost, ["branch"] as const]]),
      hidden: undefined,
      urgent: false,
      hostLabel: () => undefined,
      onOpenThread,
      onOpenPullRequest,
    });
  }
  const render = () =>
    act(async () => root.render(createElement(ThemeProvider, null, createElement(Overview))));
  try {
    await render();
    expect(getList).toHaveBeenCalledWith({ method: "GET", path: "/api/todos" });
    expect(button("mobile-project-checks")?.textContent).toContain("1");
    await act(async () => button("mobile-project-checks")?.click());
    expect(rootElement.textContent).toContain("#7 checks failing");
    const right = () =>
      [...rootElement.querySelectorAll<HTMLElement>('[role="button"]')].find((node) =>
        node.textContent?.includes(thread.title),
      );
    await act(async () => right()?.click());
    expect(onOpenPullRequest).toHaveBeenCalledWith(
      expect.objectContaining({ hostId: projectHost }),
    );
    await act(async () => button("mobile-project-changes")?.click());
    expect(rootElement.textContent).not.toMatch(/private|Other App/);
    await act(async () => right()?.click());
    expect(onOpenThread).toHaveBeenCalledWith(thread);
    await act(async () => button("mobile-project-todos")?.click());
    expect(rootElement.textContent).toContain("Prepare release");
    expect(rootElement.textContent).not.toContain("Hidden note");
    const listHost = session.health.find((h) => h.hostId === owner);
    if (listHost) listHost.kind = "stale";
    try {
      await render();
      expect(rootElement.textContent).not.toContain("Prepare release");
      expect(rootElement.textContent).toContain("To-do lists unavailable");
    } finally {
      if (listHost) listHost.kind = "ready";
    }
  } finally {
    act(() => root.unmount());
  }
});
