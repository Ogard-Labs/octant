import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeProjectId } from "@octant/contracts";
import { decodeFolderlessArchivedThreads } from "@octant/contracts/folderless-threads";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { decodeTodoListView } from "@octant/contracts/todos";
import {
  NEEDS_YOU_PRESENTATION,
  THREAD_STATUS_PRESENTATION,
} from "@octant/theme/status-presentation";
import { ArchiveView, type ArchiveViewProps } from "../shell/ArchiveView";
import type { TodosPageView } from "../todos/TodosPage";
import type { TodoStartProps } from "../todos/TodosView";
import type { TodoList } from "../todos/useTodoList";
import { TodosPageScene, type SceneNote } from "./noteScenes";
import { archivedThread } from "./shellFixtures";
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
    threads:
      more.thread === true
        ? [{ hostId: HOST, threadId: threadId(n), mode: THREAD_ROUTE.checkout }]
        : [],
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
const NEEDS_YOU = NEEDS_YOU_PRESENTATION;

const TODO_START: TodoStartProps = {
  threadStates: new Map([
    [
      `${HOST}:${THREAD_ROUTE.checkout}:${threadId(6)}`,
      {
        phase: "running" as const,
        label: "Working",
        mark: WORKING,
        title: "Move the queue to a worker",
      },
    ],
    [
      `${HOST}:${THREAD_ROUTE.checkout}:${threadId(7)}`,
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

const PROJECT_LIST = Object.values(PROJECTS).map(({ id, name }) => ({
  id: decodeProjectId(id),
  name,
}));
const [STOREFRONT, ATLAS, HANDBOOK] = PROJECT_LIST;
const at = (project: (typeof PROJECT_LIST)[number] | undefined) =>
  project === undefined ? [] : [project];

const NOTES: ReadonlyArray<SceneNote> = [
  {
    kind: "note",
    title: "What the checkout call decided",
    text: `The total is worked out once, on the order page, and the receipt reads it from there.

Three things to keep in mind:
- Refunds go back in the **currency the order was paid in**.
- A voucher counts before the shipping, never after it.
- Nobody rounds a line, only the sum.

## Still open
- [x] Ask Ingrid whether the old invoices need the same rule
- [ ] Change \`totalOf\` in its own pull request, because the reports read those rows too
- [ ] Tell support what a refund looks like now`,
    at: "2026-08-18T07:20:00.000Z",
    tags: ["billing"],
    projects: at(STOREFRONT),
  },
  {
    kind: "note",
    title: "Names for the release",
    text: "Harbour, Lantern, Slow Sunday. Lantern is taken by the lamp shop.",
    at: "2026-08-17T15:10:00.000Z",
  },
  {
    kind: "note",
    title: "Search is slow after a restart",
    text: "The first query after a restart takes four seconds. The index is read from disk in one go.",
    at: "2026-08-16T09:00:00.000Z",
    tags: ["search"],
    projects: at(ATLAS),
  },
  {
    kind: "note",
    title: "Reading list for new people",
    text: "Start with the onboarding chapter, then the two pages on orders.",
    at: "2026-08-12T09:00:00.000Z",
    tags: ["docs"],
    projects: at(HANDBOOK),
  },
  {
    kind: "note",
    title: "Things the support inbox keeps asking about, and what we answer them",
    text: "Where is my receipt? It is under Orders.",
    at: "2026-07-30T09:00:00.000Z",
  },
];

const PROMPTS: ReadonlyArray<SceneNote> = [
  {
    kind: "prompt",
    title: "Explain it to a new colleague",
    text: "Explain how this part of the code works to somebody who starts on Monday.",
    at: "2026-08-10T09:00:00.000Z",
    tags: ["docs"],
  },
  {
    kind: "prompt",
    title: "Find what is missing a test",
    text: "Look at what changed on this branch and list the behavior no test holds.",
    at: "2026-08-14T09:00:00.000Z",
  },
  {
    kind: "prompt",
    title: "Review the change before I open it",
    text: `Read the whole change on this branch as a careful reviewer.

Tell me first what could go wrong for a person using it, then what is hard to read. Leave out matters of taste. Point to the line for each one.`,
    at: "2026-08-18T08:45:00.000Z",
    tags: ["review"],
    projects: [...at(STOREFRONT), ...at(ATLAS)],
  },
  {
    kind: "prompt",
    title: "Write the release notes",
    text: "Write release notes from the merged changes since the last tag.",
    at: "2026-08-15T09:00:00.000Z",
    projects: at(STOREFRONT),
  },
];

function pageScene(view: TodosPageView) {
  return (
    <TodosPageScene
      notes={[...NOTES, ...PROMPTS]}
      projects={PROJECT_LIST}
      todos={{ list: TODOS, projects: PROJECT_LIST, start: TODO_START }}
      view={view}
    />
  );
}

const ARCHIVED = decodeFolderlessArchivedThreads({
  threads: [
    archivedThread(
      41,
      "Compare the three search libraries",
      "2026-08-17T15:10:00.000Z",
      PROJECTS.atlas.id,
    ),
    archivedThread(
      42,
      "Write the holiday opening hours",
      "2026-08-15T08:00:00.000Z",
      PROJECTS.handbook.id,
    ),
    archivedThread(
      43,
      "Fix the checkout total on refunds",
      "2026-08-12T08:00:00.000Z",
      PROJECTS.storefront.id,
    ),
    archivedThread(44, "Plan a weekend in Bergen", "2026-08-02T08:00:00.000Z"),
    archivedThread(
      45,
      "Rename the pricing tiers",
      "2026-07-20T08:00:00.000Z",
      PROJECTS.storefront.id,
    ),
  ],
});

const ARCHIVE_CLIENT: NonNullable<ArchiveViewProps["folderlessThreadClient"]> = {
  archivedThreads: async () => ARCHIVED,
};

function ArchiveScene() {
  return (
    <ArchiveView
      folderlessThreadClient={ARCHIVE_CLIENT}
      onOpenThread={noop}
      onRestoreThread={async () => true}
      projects={Object.values(PROJECTS)}
    />
  );
}

export const DAY_PAGE_RENDERERS = [
  { id: "todos-page", render: () => pageScene("todos"), settled: drawn(".todo-row") },
  {
    id: "notes-page",
    render: () => pageScene("note"),
    // The open note is formatted once that code has loaded; a narrow page is the list alone.
    settled: drawn("[data-composer-box], .notes-split__list:only-child"),
  },
  { id: "prompts-page", render: () => pageScene("prompt"), settled: drawn(".note-list__row") },
  {
    id: "archive-page",
    render: () => <ArchiveScene />,
    settled: drawn(".archive-view__list .page-row"),
  },
];
