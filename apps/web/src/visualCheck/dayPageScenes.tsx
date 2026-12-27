import { decodeProjectId } from "@octant/contracts";
import { decodeChatArchivedThreads } from "@octant/contracts/chat";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { decodeTodoListView } from "@octant/contracts/todos";
import {
  NEEDS_YOU_PRESENTATION,
  THREAD_STATUS_PRESENTATION,
} from "@octant/theme/status-presentation";
import { ArchiveView, type ArchiveViewProps } from "../shell/ArchiveView";
import { TodosView, type TodoStartProps } from "../todos/TodosView";
import type { TodoList } from "../todos/useTodoList";
import { drawn } from "./surfaceScenes";

const noop = (): void => undefined;

const HOST = decodeStableHostId("11111111-1111-4111-8111-111111111111");
const PROJECTS = {
  storefront: { id: "00000000-0000-4000-8000-0000000000a1", name: "Storefront" },
  atlas: { id: "00000000-0000-4000-8000-0000000000a2", name: "Atlas API" },
  handbook: { id: "00000000-0000-4000-8000-0000000000a3", name: "Handbook" },
} as const;
type ProjectName = keyof typeof PROJECTS;

const threadId = (n: number) => `00000000-0000-4000-8000-0000000002${String(n).padStart(2, "0")}`;

function todo(
  n: number,
  title: string,
  more: {
    readonly state?: "open" | "done";
    readonly tags?: ReadonlyArray<string>;
    readonly project?: ProjectName;
    readonly thread?: boolean;
  } = {},
) {
  const project = more.project === undefined ? undefined : PROJECTS[more.project];
  return {
    id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`,
    title,
    notes: "",
    state: more.state ?? "open",
    projects:
      project === undefined ? [] : [{ hostId: HOST, projectId: project.id, name: project.name }],
    tags: more.tags ?? [],
    threads: more.thread === true ? [{ hostId: HOST, threadId: threadId(n), mode: "code" }] : [],
    rank: n,
    version: 1,
    createdAt: "2026-11-14T10:00:00.000Z",
    updatedAt: "2026-11-14T10:00:00.000Z",
  };
}

const TODOS: TodoList = {
  read: {
    status: "ready",
    view: decodeTodoListView({
      kind: "todo-list",
      hostId: HOST,
      todos: [
        todo(1, "Write release notes for the order page", { project: "storefront" }),
        todo(2, "Try the new search on a slow connection", {
          tags: ["search"],
          project: "storefront",
        }),
        todo(3, "Remove the unused date helpers", { project: "atlas" }),
        todo(4, "Ask about rounding on old invoices", { tags: ["billing"] }),
        todo(5, "Read the onboarding chapter once more", { tags: ["docs"], project: "handbook" }),
        todo(6, "Move the queue to a worker", { project: "atlas", thread: true }),
        todo(7, "Draft the onboarding chapter", { project: "handbook", thread: true }),
        todo(8, "Choose a name for the release", { state: "done" }),
        todo(9, "Replace the date picker", { state: "done", project: "storefront" }),
      ],
    }),
  },
  change: () => new Promise(noop),
};

const WORKING = THREAD_STATUS_PRESENTATION.working;
const NEEDS_YOU = NEEDS_YOU_PRESENTATION["user-input"];

const TODO_START: TodoStartProps = {
  threadStates: new Map([
    [
      `${HOST}:code:${threadId(6)}`,
      {
        phase: "running" as const,
        label: "Working",
        mark: WORKING,
        title: "Move the queue to a worker",
      },
    ],
    [
      `${HOST}:code:${threadId(7)}`,
      {
        phase: "waiting" as const,
        label: "Needs you",
        mark: NEEDS_YOU,
        title: "Draft the onboarding chapter",
      },
    ],
  ]),
  onStart: noop,
  onOpenThread: noop,
  unlinked: new Map(),
  onLink: noop,
};

function TodosScene() {
  return (
    <div className="visual-check__pane">
      <TodosView
        list={TODOS}
        projects={Object.values(PROJECTS).map(({ id, name }) => ({
          id: decodeProjectId(id),
          name,
        }))}
        start={TODO_START}
      />
    </div>
  );
}

function archivedThread(n: number, title: string, updatedAt: string, project?: ProjectName) {
  return {
    id: threadId(n),
    title,
    lifecycle: "archived",
    providerInstanceId: "00000000-0000-4000-8000-0000000003a1",
    modelId: "claude-sonnet-4",
    researchEnabled: false,
    researchRouting: "automatic",
    personalityInstructions: "Be brief.",
    version: 1,
    createdAt: updatedAt,
    updatedAt,
    ...(project === undefined ? {} : { projectId: PROJECTS[project].id }),
  };
}

const ARCHIVED = decodeChatArchivedThreads({
  threads: [
    archivedThread(41, "Compare the three search libraries", "2026-08-17T15:10:00.000Z", "atlas"),
    archivedThread(42, "Write the holiday opening hours", "2026-08-15T08:00:00.000Z", "handbook"),
    archivedThread(
      43,
      "Fix the checkout total on refunds",
      "2026-08-12T08:00:00.000Z",
      "storefront",
    ),
    archivedThread(44, "Plan a weekend in Bergen", "2026-08-02T08:00:00.000Z"),
    archivedThread(45, "Rename the pricing tiers", "2026-07-20T08:00:00.000Z", "storefront"),
  ],
});

const ARCHIVE_CLIENT: NonNullable<ArchiveViewProps["chatClient"]> = {
  archivedThreads: async () => ARCHIVED,
};

function ArchiveScene() {
  return (
    <ArchiveView
      chatClient={ARCHIVE_CLIENT}
      onOpenThread={noop}
      onRestoreThread={async () => true}
      projects={Object.values(PROJECTS)}
    />
  );
}

export const DAY_PAGE_RENDERERS = [
  { id: "todos-page", render: () => <TodosScene />, settled: drawn(".todo-row") },
  {
    id: "archive-page",
    render: () => <ArchiveScene />,
    settled: drawn(".archive-view__list .page-row"),
  },
];
