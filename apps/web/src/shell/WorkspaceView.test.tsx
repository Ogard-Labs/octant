import {
  decodeProjectId,
  decodeProjectSummary,
  type ProjectAvailability,
  type ProjectSummary,
} from "@octant/contracts/projects";
import {
  decodeLayoutNodeId,
  decodePaneId,
  decodeWorkspaceTab,
  decodeWorkspaceTabId,
  type WorkspaceTab,
} from "@octant/contracts/shell";
import {
  decodeFolderlessThreadBootstrap,
  decodeFolderlessThreadView,
} from "@octant/contracts/folderless-threads";
import { decodeCodeBoardView } from "@octant/contracts";
import { decodeThreadExternalContentState } from "@octant/contracts/content-provenance";
import { useEffect, useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WindowNoticeStackContext } from "./windowNotice";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createNewTaskDrafts,
  NewTaskDraftsContext,
  newThreadDraftScope,
} from "../composer/useNewTaskPrompt";
import { WorkspaceView, type WorkspaceViewProps } from "./WorkspaceView";
import { THREAD_MOVE_ASKED_EVENT } from "./environmentCardHost";
import { buildChunk, buildManifest } from "../preview/previewViewTestModel";
import { threadUtilityDockKey } from "./rightUtilityDockSelection";
import type { ThreadBrowserPages } from "./threadBrowserPages";
// The page cards load with a thread's first Browser card. Loaded here, a test
// waits for the cards and never for the module.
import "../threadActivity/ThreadBrowserCards";
import { stubSurfaceDragHandle } from "../App.test-fixtures";
import { createFolderlessThreadReadCursorStore } from "../folderless/useFolderlessThreadController";
import { noticePill } from "../composer/composerNotices.test-support";
import { createCheckoutThreadControllers } from "../checkout/checkoutThreadControllers";
import { useCoordinatorWorkersPanel } from "../checkout/coordinatorWorkersPanelStore";
import { runningProgramOf } from "../checkout/terminalRunningPrograms";
import { publishRunningProgram } from "../checkout/terminalShellPrograms";
import { writeTerminalSplits } from "../checkout/terminalSplits";
import { busyTerminalPromptSnapshot } from "../checkout/busyTerminalPrompt";
import {
  agentBrowserCardContext,
  resetBrowserCardActivityForTests,
  restoreBrowserCard,
} from "../threadActivity/browserCardActivity";
import {
  checkoutThreadClient,
  gitObservation,
  ids as codeIds,
  pullRequestReviewNone,
} from "../checkout/CodeDeliveryPane.test-fixtures";

const ids = {
  checkout: "10000000-0000-4000-8000-000000000001",
  pane: decodePaneId("10000000-0000-4000-8000-000000000002"),
  node: decodeLayoutNodeId("10000000-0000-4000-8000-000000000003"),
  tab: "10000000-0000-4000-8000-000000000004",
  thread: "10000000-0000-4000-8000-000000000005",
  project: "10000000-0000-4000-8000-000000000007",
  window: "10000000-0000-4000-8000-000000000006",
} as const;

/*
 * Each row names what proves the surface itself rendered inside the boundary.
 * Most surfaces state themselves with a heading; a checkout thread does not — it is
 * named by the pane that holds it, so the region it publishes is what says the
 * thread and not a fallback is on screen.
 */
const codeTabs: ReadonlyArray<
  readonly [
    WorkspaceTab["kind"],
    string,
    "monaco" | "xterm" | undefined,
    { readonly role: string; readonly name: string },
  ]
> = [
  ["thread", "Overview", undefined, { role: "region", name: "Thread conversation" }],
  ["code-terminal", "Terminal", "xterm", { role: "heading", name: "No terminal attached" }],
  ["code-test", "Tests", undefined, { role: "heading", name: "Tests can't open here" }],
  ["code-git", "Git", undefined, { role: "heading", name: "Git can't open here" }],
  [
    "code-pr",
    "Pull request",
    undefined,
    { role: "heading", name: "This pull request can't open here" },
  ],
  [
    "code-local-review",
    "Review findings",
    undefined,
    { role: "region", name: "Review findings and correction draft" },
  ],
];

afterEach(resetBrowserCardActivityForTests);

// A Canvas tab stands in here for the Canvas itself, so a test reads what the
// workspace hands it.
const canvasTabProps = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock("../canvas/CanvasWorkspaceTab", () => ({
  CanvasWorkspaceTab: (props: Record<string, unknown>) => {
    canvasTabProps.push(props);
    return <div data-testid="canvas-tab-stand-in" />;
  },
}));

const codeProject = (lifecycle: "active" | "archived"): ProjectSummary =>
  ({
    id: ids.project,
    type: "code",
    name: "Octant",
    lifecycle,
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: "2026-07-21T00:00:00.000Z",
    updatedAt: "2026-07-21T00:00:00.000Z",
    binding: { canonicalRoot: "/Users/example/code/octant" },
    codeAccessPersistence: "current-session",
  }) as never;

describe("WorkspaceView welcome", () => {
  const welcome = {
    id: ids.tab,
    kind: "welcome",
    mode: "code",
    title: "Welcome to Code",
  } as WorkspaceTab;
  it("opens an approved coordinator proposal's thread before the ordinary navigation list has refreshed", async () => {
    const project = codeProject("active");
    const props = propsFor({
      id: decodeWorkspaceTabId(ids.tab),
      kind: "project",
      mode: "code",
      title: project.name,
      projectId: project.id,
    });
    const onOpenCheckoutThread = vi.fn();
    const createdThreadId = "90000000-0000-4000-8000-000000000010";
    const client = {
      ...checkoutThreadClient(),
      queryBoard: vi.fn(async () =>
        decodeCodeBoardView({
          version: 1,
          query: { version: 1 },
          cards: [],
          generatedAt: "2026-11-02T00:00:00.000Z",
        }),
      ),
      readPlanner: vi.fn(async () => ({
        designation: { kind: "none", projectId: project.id, updatedAt: "2026-11-02T00:00:00.000Z" },
        designationVersion: 0,
        proposals: [
          {
            proposal: {
              id: "90000000-0000-4000-8000-000000000011",
              projectId: project.id,
              plannerThreadId: ids.thread,
              title: "Newly approved task",
              intent: "Inspect the parser.",
              status: "confirmed",
              proposedAt: "2026-11-02T00:00:00.000Z",
              resolvedAt: "2026-11-02T00:00:00.000Z",
              createdThreadId,
            },
            proposalVersion: 2,
          },
        ],
      })),
    };
    render(
      <WorkspaceView
        {...props}
        projects={[project]}
        onOpenCheckoutThread={onOpenCheckoutThread}
        checkoutThreadController={{
          ...props.checkoutThreadController,
          client: client as never,
          navigation: [],
          bootstrap: {
            settings: {} as never,
            threads: [],
            checkouts: [],
            activity: [],
            runtime: [],
          },
        }}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    // The page, then the coordinator panel and its read, load lazily; under CI load
    // each took longer than the default one second.
    // No proposal waits, so the coordinator row, which stands in the page's
    // settings, is shut until it is pressed.
    await userEvent.click(
      await screen.findByRole("tab", { name: "Settings" }, { timeout: 10_000 }),
    );
    await userEvent.click(
      await screen.findByRole(
        "button",
        { name: "Manage Coordinator and workers" },
        { timeout: 10_000 },
      ),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Open created thread" }, { timeout: 10_000 }),
    );
    expect(onOpenCheckoutThread).toHaveBeenCalledWith(createdThreadId, "Thread", project.id);
  });

  it("uses the shared checkout composer when the only checkout Project is archived", async () => {
    render(<WorkspaceView {...propsFor(welcome)} projects={[codeProject("archived")]} />);
    // The composer loads lazily; on a cold run its import alone took longer
    // than the default one second to find the heading in.
    await act(() => vi.dynamicImportSettled());

    expect(
      await screen.findByRole("heading", { name: "What are we building today?" }),
    ).toBeVisible();
    expect(screen.queryByRole("region", { name: "Code welcome" })).not.toBeInTheDocument();
  });

  it("keeps a new task's message when its Project binding changes and clears only for an explicit new draft", async () => {
    const first = codeProject("active");
    const second = {
      ...first,
      id: decodeProjectId("10000000-0000-4000-8000-000000000008"),
      name: "Second Project",
    };
    const makeProps = (project: ProjectSummary, id: WorkspaceTab["id"]) =>
      propsFor({
        kind: "draft-thread",
        id,
        mode: "code",
        title: "New thread",
        projectId: project.id,
      });
    const projects = [first, second];
    const { rerender } = render(
      <WorkspaceView {...makeProps(first, decodeWorkspaceTabId(ids.tab))} projects={projects} />,
    );
    await userEvent.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Keep this message while choosing a Project",
    );
    rerender(
      <WorkspaceView
        {...makeProps(second, decodeWorkspaceTabId(codeIds.thread))}
        projects={projects}
      />,
    );
    expect(await screen.findByRole("textbox", { name: "First message" })).toHaveValue(
      "Keep this message while choosing a Project",
    );
    rerender(
      <WorkspaceView
        {...makeProps(first, decodeWorkspaceTabId(ids.tab))}
        projects={projects}
        crossContextOffer={{
          message: "This Project needs another window.",
          canOpenInNewWindow: false,
        }}
      />,
    );
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
      "Keep this message while choosing a Project",
    );
    // The notice stays with the composer: on a start screen it stands above
    // the context row, inside the same stack as the card.
    expect(screen.getByRole("alert").closest(".composer-stack")).not.toBeNull();
    expect(
      screen.queryByText("Open it in a new window to keep its authority."),
    ).not.toBeInTheDocument();
    rerender(
      <WorkspaceView
        {...makeProps(first, decodeWorkspaceTabId(ids.tab))}
        projects={projects}
        draftResetRevisions={{ [newThreadDraftScope("code")]: 1 }}
      />,
    );
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("");
  });

  it("shows the paired computer's Code start screen in place of the local checkout draft", () => {
    const first = codeProject("active");
    const tab = {
      kind: "draft-thread",
      id: decodeWorkspaceTabId(ids.tab),
      mode: "code",
      title: "New thread",
      projectId: first.id,
    } as WorkspaceTab;
    render(
      <WorkspaceView
        {...propsFor(tab)}
        projects={[first]}
        renderPairedComputerCodeStart={() => <p>Laptop's Code threads</p>}
      />,
    );
    expect(screen.getByText("Laptop's Code threads")).toBeInTheDocument();
    // No local composer is offered, so nothing can be created on this computer.
    expect(screen.queryByRole("textbox", { name: "First message" })).toBeNull();
  });

  it("keeps the local checkout draft while the picker names this computer", async () => {
    const first = codeProject("active");
    const tab = {
      kind: "draft-thread",
      id: decodeWorkspaceTabId(ids.tab),
      mode: "code",
      title: "New thread",
      projectId: first.id,
    } as WorkspaceTab;
    render(
      <WorkspaceView
        {...propsFor(tab)}
        projects={[first]}
        renderPairedComputerCodeStart={() => undefined}
      />,
    );
    expect(await screen.findByRole("textbox", { name: "First message" })).toBeInTheDocument();
  });

  it("starts every pane showing the mode's New thread draft over together", async () => {
    const otherPane = "10000000-0000-4000-8000-000000000033";
    const first = codeProject("active");
    const left = propsFor({
      kind: "draft-thread",
      id: decodeWorkspaceTabId(ids.tab),
      mode: "code",
      title: "New thread",
      projectId: first.id,
    });
    const rightTab = {
      kind: "draft-thread",
      id: decodeWorkspaceTabId(codeIds.thread),
      mode: "code",
      title: "New thread",
      projectId: first.id,
    } as WorkspaceTab;
    const split = {
      kind: "split",
      nodeId: "10000000-0000-4000-8000-000000000031",
      orientation: "horizontal",
      ratio: 0.5,
      first: left.layout,
      second: {
        kind: "pane",
        nodeId: "10000000-0000-4000-8000-000000000032",
        paneId: otherPane,
        surface: rightTab,
      },
    } as never as WorkspaceViewProps["layout"];
    const view = (revisions?: Readonly<Record<string, number>>) => (
      <WorkspaceView
        {...left}
        layout={split}
        projects={[first]}
        workspace={
          { ...left.workspace, layouts: { ...left.workspace.layouts, code: split } } as never
        }
        {...(revisions === undefined ? {} : { draftResetRevisions: revisions })}
      />
    );
    const { rerender } = render(view());
    const composers = await screen.findAllByRole("textbox", { name: "First message" });
    expect(composers).toHaveLength(2);
    await userEvent.type(composers[0]!, "Left draft");
    await userEvent.type(composers[1]!, "Right draft");

    // A window holds one New thread draft per mode, so a split shows that one
    // draft twice and starting it over clears both.
    rerender(view({ [newThreadDraftScope("code")]: 1 }));
    const after = screen.getAllByRole("textbox", { name: "First message" });
    expect(after[0]).toHaveValue("");
    expect(after[1]).toHaveValue("");
  });

  it("keeps a canceled draft's attachments for the next New thread", async () => {
    const user = userEvent.setup();
    const drafts = createNewTaskDrafts();
    drafts.writeImages(newThreadDraftScope("code"), [
      new File([new Uint8Array([1])], "brief.png", { type: "image/png" }),
    ]);
    const tab = {
      kind: "draft-thread",
      id: decodeWorkspaceTabId(ids.tab),
      mode: "code",
      title: "New thread",
    } as WorkspaceTab;
    const view = propsFor(tab);
    render(
      <NewTaskDraftsContext.Provider value={drafts}>
        <WorkspaceView {...view} />
      </NewTaskDraftsContext.Provider>,
    );

    expect(await screen.findByText("brief.png")).toBeVisible();
    await user.click(screen.getByRole("textbox", { name: "First message" }));
    await user.keyboard("{Escape}");

    // A draft stays until it is sent or discarded, so closing its pane leaves
    // it for New thread to return to.
    expect(view.onClosePane).toHaveBeenCalledWith(ids.pane);
    expect(drafts.readImages(newThreadDraftScope("code"))).toHaveLength(1);
  });

  it("keeps a checkout draft's attachments when another surface replaces its start screen", async () => {
    const drafts = createNewTaskDrafts();
    drafts.writeImages(newThreadDraftScope("code"), [
      new File([new Uint8Array([1])], "brief.png", { type: "image/png" }),
    ]);
    const draft = {
      kind: "draft-thread",
      id: decodeWorkspaceTabId(ids.tab),
      mode: "code",
      title: "New thread",
    } as WorkspaceTab;
    const thread = {
      id: decodeWorkspaceTabId(ids.tab),
      kind: "thread",
      mode: "code",
      title: "Opened thread",
      threadId: ids.thread,
    } as WorkspaceTab;
    const view = (surface: WorkspaceTab, workspaceVersion: number) => {
      const layout = {
        kind: "pane" as const,
        nodeId: ids.node,
        paneId: ids.pane,
        surface,
      };
      const base = propsFor(surface);
      return (
        <NewTaskDraftsContext.Provider value={drafts}>
          <WorkspaceView
            {...base}
            layout={layout as never}
            workspace={{
              ...base.workspace,
              layouts: { chat: layout, work: layout, code: layout },
            }}
            workspaceVersion={workspaceVersion as never}
          />
        </NewTaskDraftsContext.Provider>
      );
    };

    const rendered = render(view(draft, 1));
    expect(await screen.findByText("brief.png")).toBeVisible();

    rendered.rerender(view(thread, 2));
    expect(drafts.readImages(newThreadDraftScope("code"))).toHaveLength(1);

    rendered.rerender(view(draft, 3));
    expect(drafts.readImages(newThreadDraftScope("code"))).toHaveLength(1);
    expect(await screen.findByText("brief.png")).toBeVisible();
  });

  it("starts a Chat from the welcome pane that submitted, not the active pane", async () => {
    const user = userEvent.setup();
    const tab = {
      id: decodeWorkspaceTabId(ids.tab),
      kind: "welcome",
      mode: "chat",
      title: "Welcome to Chat",
    } as WorkspaceTab;
    const onCreateFolderlessThread = vi.fn();
    render(
      <WorkspaceView
        {...propsFor(tab)}
        mode="chat"
        onCreateFolderlessThread={onCreateFolderlessThread}
      />,
    );

    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(
      within(welcome).getByRole("textbox", { name: "First message" }),
      "From this pane",
    );
    await user.click(within(welcome).getByRole("button", { name: "Create thread" }));

    expect(onCreateFolderlessThread).toHaveBeenCalledWith("From this pane", undefined, ids.pane);
  });

  it("keeps the selected checkout Project context in the shared composer", async () => {
    render(
      <WorkspaceView
        {...propsFor(welcome)}
        draftProjectSelection={{ code: codeProject("active").id }}
        projects={[codeProject("active")]}
      />,
    );

    await act(() => vi.dynamicImportSettled());
    expect(await screen.findByRole("button", { name: "Project: Octant" })).toBeVisible();
    expect(screen.getAllByText("Octant").length).toBeGreaterThan(0);
    expect(screen.queryByRole("region", { name: "Code welcome" })).not.toBeInTheDocument();
  });
});

describe("WorkspaceView New thread", () => {
  const codeWelcome = {
    id: decodeWorkspaceTabId(ids.tab),
    kind: "welcome",
    mode: "code",
    title: "Welcome to Code",
  } as WorkspaceTab;
  it("draws no list, card or activity panel on Code's start, a New thread or the Work start", async () => {
    const tabs = [
      codeWelcome,
      {
        id: decodeWorkspaceTabId(ids.tab),
        kind: "draft-thread",
        mode: "code",
        title: "New thread",
      },
      {
        id: decodeWorkspaceTabId(ids.tab),
        kind: "welcome",
        mode: "work",
        title: "Welcome to Work",
      },
    ] as ReadonlyArray<WorkspaceTab>;
    for (const tab of tabs) {
      const { unmount } = render(<WorkspaceView {...propsFor(tab)} />);
      await screen.findByRole("textbox", { name: "First message" });
      await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      expect(screen.queryByRole("region", { name: "Home cards" })).toBeNull();
      expect(screen.queryByRole("region", { name: "Activity" })).toBeNull();
      unmount();
    }
  });

  it("takes the work a Home row hands over into the draft that stands there, once", async () => {
    const issue = {
      owner: "octant",
      name: "octant",
      number: 42,
      title: "Fix the flaky login test",
    } as NonNullable<NonNullable<WorkspaceViewProps["codeHome"]>["pendingIssue"]>;
    const newThread = {
      kind: "draft-thread",
      id: decodeWorkspaceTabId(ids.tab),
      mode: "code",
      title: "New thread",
    } as WorkspaceTab;
    const consumed = vi.fn();
    function Window() {
      const [pendingIssue, setPendingIssue] = useState<typeof issue>();
      return (
        <>
          <WorkspaceView
            {...propsFor(newThread)}
            codeHome={{
              ...(pendingIssue === undefined ? {} : { pendingIssue }),
              onPendingIssueConsumed: () => {
                consumed();
                setPendingIssue(undefined);
              },
            }}
          />
          <button onClick={() => setPendingIssue(issue)} type="button">
            Start from the issue
          </button>
        </>
      );
    }
    render(
      <NewTaskDraftsContext.Provider value={createNewTaskDrafts()}>
        <Window />
      </NewTaskDraftsContext.Provider>,
    );
    await screen.findByRole("textbox", { name: "First message" });
    await userEvent.click(screen.getByRole("button", { name: "Start from the issue" }));
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
        "Work on octant/octant#42: Fix the flaky login test",
      ),
    );
    expect(consumed).toHaveBeenCalledOnce();
  });
});

describe("WorkspaceView Code tab registration", () => {
  it("gives an unsplit conversation one title row of its own instead of a window strip", async () => {
    render(<WorkspaceView {...propsFor(codeTab("thread", "Planning"))} />);

    expect(await screen.findByTitle("Drag to move or split")).toHaveTextContent("Planning");
    // Alone in the window there is nothing to close into.
    expect(screen.queryByRole("button", { name: "Close Planning" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tablist", { name: "Open threads" })).not.toBeInTheDocument();
  });

  it.each(codeTabs)(
    "routes %s through an explicit Code pane boundary",
    async (kind, title, deferredAdapter, expected) => {
      const { container } = render(<WorkspaceView {...propsFor(codeTab(kind, title))} />);

      // The first checkout pane also loads its deferred renderer on a cold start.
      expect(
        await screen.findByRole(expected.role, { name: expected.name }, { timeout: 10_000 }),
      ).toBeVisible();
      expect(
        screen.queryByRole("heading", { name: "No Code Project open" }),
      ).not.toBeInTheDocument();
      const boundary = container.querySelector(`[data-code-tab-kind="${kind}"]`);
      expect(boundary).toBeVisible();
      if (deferredAdapter === undefined) {
        expect(boundary).not.toHaveAttribute("data-deferred-code-adapter");
      } else {
        expect(boundary).toHaveAttribute("data-deferred-code-adapter", deferredAdapter);
      }
    },
  );

  it("keeps the thread's Environment filled while its Git page stands in the thread's place", async () => {
    render(<WorkspaceView {...propsFor(codeTab("code-git", "Git"))} />);

    expect(
      await screen.findByText("Git can't open here", undefined, { timeout: 5_000 }),
    ).toBeVisible();
    expect(
      await screen.findByRole("region", { name: "Environment details" }, { timeout: 5_000 }),
    ).toBeVisible();
  });

  it("routes code-file through a Code pane boundary that loads the file", async () => {
    // Unlike the other Code surfaces, this pane resolves an authoritative file
    // projection before it can render: it starts unavailable, the host answers,
    // and the editor takes over. Asserting the transient unavailable heading
    // would race React's Suspense reveal, so assert the settled editor instead.
    const props = propsFor(codeTab("code-file", "README.md"));
    const { container } = render(<WorkspaceView {...props} />);

    expect(
      await screen.findByRole("region", { name: "Code editor for README.md" }, { timeout: 5_000 }),
    ).toBeVisible();
    expect(props.checkoutThreadController.client.openFile).toHaveBeenCalledWith(
      codeIds.thread,
      codeIds.checkout,
      "README.md",
    );
    const boundary = container.querySelector('[data-code-tab-kind="code-file"]');
    expect(boundary).toBeVisible();
    expect(boundary).toHaveAttribute("data-deferred-code-adapter", "monaco");
  });

  it("routes a persistent Apple workbench tab through shared client state", async () => {
    const tab = codeTab("apple-workbench", "Apple workbench");
    const base = propsFor(tab);
    const appleToolchainClient = {
      discover: vi.fn(() => new Promise(() => undefined)),
      snapshot: vi.fn(),
      execute: vi.fn(),
      cancel: vi.fn(),
    } as never;
    const { container } = render(
      <WorkspaceView {...base} appleToolchainClient={appleToolchainClient} />,
    );
    expect(await screen.findByRole("heading", { name: "Loading Apple toolchain" })).toBeVisible();
    expect(container.querySelector('[data-code-tab-kind="apple-workbench"]')).toBeVisible();
  });

  it("keeps utility launching out of the main thread pane", async () => {
    const base = propsFor(codeTab("thread", "A very long Code thread title"));
    render(<WorkspaceView {...base} />);
    await screen.findByRole("region", { name: "Thread conversation" });
    expect(screen.queryByRole("button", { name: "Open utility" })).toBeNull();
    expect(
      screen.getByRole("region", { name: "Workspace pane: A very long Code thread title" }),
    ).toBeVisible();
  });

  it("renders a live Browser picture-in-picture preview while hidden and opens the Browser tab on request", async () => {
    const user = userEvent.setup();
    // The cards' own code replaces the plain card as it arrives; have it first.
    await import("../threadActivity/ThreadBrowserCards");
    const base = propsFor(codeTab("thread", "Browser owner"));
    const onRevealBrowserActivity = vi.fn();
    const onOpenSurface = vi.fn();
    const onOpenThreadBrowser = vi.fn();
    const browserAutomationClient = {
      inspectThread: vi.fn(async () => ({
        status: "running",
        threadId: codeIds.thread,
        context: {
          contextId: "30000000-0000-4000-8000-000000000001",
          threadId: codeIds.thread,
          policy: {},
          state: "active",
        },
        observation: {
          title: "Preview page",
          url: "https://example.com",
          screenshotDataUrl: "data:image/jpeg;base64,AQID",
          stale: false,
        },
        evidence: [],
      })),
    } as never;

    const { unmount } = render(
      <WorkspaceView
        {...base}
        browserAutomationClient={browserAutomationClient}
        onOpenSurface={onOpenSurface}
        onOpenThreadBrowser={onOpenThreadBrowser}
        onRevealBrowserActivity={onRevealBrowserActivity}
      />,
    );

    await waitFor(() =>
      expect(agentBrowserCardContext(String(codeIds.thread))).toBe(
        "30000000-0000-4000-8000-000000000001",
      ),
    );
    // Asked for anew each time: the first card is replaced as the code arrives.
    await waitFor(() => {
      const preview = screen.getByRole("group", { name: "Browser preview" });
      expect(preview).toBeVisible();
      expect(preview.querySelector("img")).toHaveAttribute("src", "data:image/jpeg;base64,AQID");
    });
    await waitFor(() =>
      expect(onRevealBrowserActivity).toHaveBeenCalledWith({
        paneId: ids.pane,
        threadId: String(codeIds.thread),
        sessionIds: ["30000000-0000-4000-8000-000000000001"],
      }),
    );
    expect(onRevealBrowserActivity).toHaveBeenCalledOnce();
    expect(onOpenSurface).not.toHaveBeenCalled();
    expect(onOpenThreadBrowser).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Open in side panel" }));
    expect(onOpenThreadBrowser).toHaveBeenCalledWith({
      paneId: ids.pane,
      threadId: String(codeIds.thread),
    });

    unmount();
    render(
      <WorkspaceView
        {...base}
        browserAutomationClient={browserAutomationClient}
        onOpenSurface={onOpenSurface}
        onRevealBrowserActivity={onRevealBrowserActivity}
      />,
    );
    await waitFor(() => expect(onRevealBrowserActivity).toHaveBeenCalledTimes(2));
    expect(onOpenSurface).not.toHaveBeenCalled();
  });

  it("reveals the live Browser preview immediately when an open Browser tab is minimized after prior dismissal", async () => {
    const user = userEvent.setup();
    const base = propsFor(codeTab("thread", "Browser owner"));
    const inspectThread = vi.fn(async () => ({
      status: "running",
      threadId: codeIds.thread,
      context: {
        contextId: "30000000-0000-4000-8000-000000000003",
        threadId: codeIds.thread,
        policy: {},
        state: "active",
      },
      observation: {
        title: "Docs page",
        url: "https://docs.example.com",
        screenshotDataUrl: "data:image/jpeg;base64,AQID",
        stale: false,
      },
      evidence: [],
    }));
    const browserClient = { inspectThread } as never;

    const { rerender } = render(
      <WorkspaceView
        {...base}
        browserAutomationClient={browserClient}
        onOpenThreadBrowser={vi.fn()}
        onRevealBrowserActivity={vi.fn()}
      />,
    );

    const preview = await screen.findByRole("group", { name: "Browser preview" });
    await user.click(within(preview).getByRole("button", { name: "Dismiss Browser preview" }));
    expect(screen.queryByRole("group", { name: "Browser preview" })).toBeNull();

    // Open in the side panel, then minimize back to PiP (clears prior dismissal).
    rerender(
      <WorkspaceView
        {...base}
        browserAutomationClient={browserClient}
        browserToolThreadId={String(codeIds.thread)}
        onOpenThreadBrowser={vi.fn()}
        onRevealBrowserActivity={vi.fn()}
      />,
    );
    act(() => restoreBrowserCard(String(codeIds.thread)));
    rerender(
      <WorkspaceView
        {...base}
        browserAutomationClient={browserClient}
        onOpenThreadBrowser={vi.fn()}
        onRevealBrowserActivity={vi.fn()}
      />,
    );

    const restored = await screen.findByRole("group", { name: "Browser preview" });
    expect(restored).toBeVisible();
    expect(within(restored).getByText("Docs page")).toBeVisible();
  });

  it("gives a page of the thread's Browser its own card, opened by its tab, while the side panel lists it as out of sight", async () => {
    const user = userEvent.setup();
    const base = propsFor(codeTab("thread", "Browser owner"));
    const pageContext = "30000000-0000-4000-8000-000000000011";
    const onOpenThreadBrowserPage = vi.fn();
    const inspect = vi.fn(async () => ({
      status: "running",
      threadId: codeIds.thread,
      context: {
        contextId: pageContext,
        threadId: codeIds.thread,
        policy: {},
        state: "active",
      },
      observation: {
        title: "Second page",
        url: "https://second.example",
        screenshotDataUrl: "data:image/jpeg;base64,AQID",
        stale: false,
      },
      evidence: [],
    }));
    const browserAutomationClient = {
      inspect,
      inspectThread: vi.fn(async () => ({
        status: "ready",
        threadId: codeIds.thread,
        evidence: [],
      })),
    } as never;
    const threadBrowserPages: ThreadBrowserPages = new Map([
      [
        threadUtilityDockKey("code", String(codeIds.thread)),
        [{ tabId: "browser" }, { tabId: "page-2", contextId: pageContext }],
      ],
    ]);
    const view = (extra: Partial<WorkspaceViewProps> = {}) => (
      <WorkspaceView
        {...base}
        browserAutomationClient={browserAutomationClient}
        onOpenThreadBrowserPage={onOpenThreadBrowserPage}
        threadBrowserPages={threadBrowserPages}
        {...extra}
      />
    );

    const { rerender } = render(view());
    const card = await screen.findByRole("group", { name: "Browser preview: Second page" });
    expect(inspect).toHaveBeenCalledWith(
      expect.objectContaining({ contextId: pageContext, threadId: codeIds.thread }),
      expect.any(AbortSignal),
    );
    await user.click(within(card).getByRole("button", { name: "Open in side panel" }));
    expect(onOpenThreadBrowserPage).toHaveBeenCalledWith({
      paneId: ids.pane,
      threadId: String(codeIds.thread),
      tabId: "page-2",
    });

    // The panel shows this thread's Browser: the window lists no page for it.
    rerender(view({ threadBrowserPages: new Map() }));
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Browser preview: Second page" })).toBeNull(),
    );
  });

  it("offers no Browser card while the dock or bottom panel shows this thread's Browser", async () => {
    const base = propsFor(codeTab("thread", "Browser owner"));
    const inspectThread = vi.fn(async () => ({
      status: "running",
      threadId: codeIds.thread,
      context: {
        contextId: "30000000-0000-4000-8000-000000000002",
        threadId: codeIds.thread,
        policy: {},
        state: "active",
      },
      observation: {
        title: "Preview page",
        url: "https://example.com",
        screenshotDataUrl: "data:image/jpeg;base64,AQID",
        stale: false,
      },
      evidence: [],
    }));

    render(
      <WorkspaceView
        {...base}
        browserAutomationClient={{ inspectThread } as never}
        browserToolThreadId={String(codeIds.thread)}
        onRevealBrowserActivity={vi.fn()}
      />,
    );

    await waitFor(() => expect(inspectThread).toHaveBeenCalled());
    expect(inspectThread).toHaveBeenCalledWith(
      { threadId: codeIds.thread, freshPicture: false },
      expect.any(AbortSignal),
    );
    await waitFor(() => expect(agentBrowserCardContext(String(codeIds.thread))).toBeUndefined());
    expect(screen.queryByRole("group", { name: "Browser preview" })).toBeNull();
  });

  it("keeps Code auxiliary probes off when conversation history is unavailable", async () => {
    const tab = codeTab("thread", "Unavailable history");
    const base = propsFor(tab);
    const unavailableController = {
      ...base.checkoutThreadController,
      conversationHistory: "unavailable",
    } as never;
    const checkoutThreadControllers = createCheckoutThreadControllers();
    checkoutThreadControllers.publish(codeIds.thread as never, unavailableController);
    const inspectThread = vi.fn();

    render(
      <WorkspaceView
        {...base}
        browserAutomationClient={{ inspectThread } as never}
        checkoutThreadController={unavailableController}
        checkoutThreadControllers={checkoutThreadControllers}
      />,
    );

    expect(await screen.findByRole("region", { name: "Thread conversation" })).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(inspectThread).not.toHaveBeenCalled();
  });
});

/** Closes a pane the way a person does: right-click over its own header. */
async function closePaneShowing(title: string): Promise<void> {
  const header = (
    await screen.findByRole("region", { name: `Workspace pane: ${title}` })
  ).querySelector<HTMLElement>(".workspace-pane__header")!;
  await userEvent.pointer({ target: header, keys: "[MouseRight]" });
  await userEvent.click(await screen.findByRole("menuitem", { name: "Close pane" }));
}

/** Opens the row that holds the servers running outside this checkout, where there is one. */
async function showLocalServers(): Promise<void> {
  const servers = await screen.findByRole("group", { name: "Local servers" }, { timeout: 5_000 });
  const other = within(servers).queryByRole("button", { name: /^Other servers/ });
  if (other?.getAttribute("aria-expanded") === "false") fireEvent.click(other);
}

describe("WorkspaceView Local servers wiring", () => {
  it("opens a prepared local server as a restricted Browser tab for exactly one origin", async () => {
    const wired = localServersWiring();
    const onOpenSurface = vi.fn(async () => true);
    render(
      <WorkspaceView
        {...wired.props}
        browserAutomationClient={wired.browserAutomationClient}
        onOpenSurface={onOpenSurface}
      />,
    );
    await showLocalServers();

    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: "Open http://127.0.0.1:5173/ in a new Browser tab" },
        { timeout: 5_000 },
      ),
    );

    await waitFor(() =>
      expect(onOpenSurface).toHaveBeenCalledWith(
        "browser",
        ids.pane,
        // The tab is named by the context this Open created, not by the thread.
        "60000000-0000-4000-8000-000000000001",
      ),
    );
    expect(wired.create).toHaveBeenCalledWith(
      expect.objectContaining({
        policy: expect.objectContaining({
          profileMode: "isolated",
          allowedOrigins: ["http://127.0.0.1:5173"],
        }),
      }),
    );
    expect(wired.act).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "navigate", target: "http://127.0.0.1:5173/" }),
    );
    // The tab adopted this context, so nothing releases it behind the user's back.
    expect(wired.stop).not.toHaveBeenCalled();
  });

  it("releases the context it just created when the Open navigation fails", async () => {
    // Without a tab named by it, a created-then-abandoned context would hold a
    // host Browser session no user control can reach until it expires.
    const wired = localServersWiring({ navigationFailure: new Error("transport closed") });
    const onOpenSurface = vi.fn();
    render(
      <WorkspaceView
        {...wired.props}
        browserAutomationClient={wired.browserAutomationClient}
        onOpenSurface={onOpenSurface}
      />,
    );
    await showLocalServers();

    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: "Open http://127.0.0.1:5173/ in a new Browser tab" },
        { timeout: 5_000 },
      ),
    );

    await waitFor(() =>
      expect(wired.stop).toHaveBeenCalledWith({
        contextId: "60000000-0000-4000-8000-000000000001",
        threadId: codeIds.thread,
      }),
    );
    expect(onOpenSurface).not.toHaveBeenCalled();
    // Exactly one release: the tab-adoption compensation must not fire a second
    // stop for a context the navigation failure already released.
    expect(wired.stop).toHaveBeenCalledTimes(1);
    // The failure is still the user's to see, not something the cleanup ate.
    expect(
      await screen.findByText("Octant could not open a Browser tab for this server."),
    ).toBeVisible();
  });

  it("releases the context it just created when no tab adopts it", async () => {
    // The shell resolves a rejected workspace mutation instead of throwing, so
    // a settled Open proves nothing on its own. Only a committed tab bound to
    // this exact context gives the user a way to close the session; without
    // one the context would hold a host Browser session until it expires.
    const wired = localServersWiring();
    const onOpenSurface = vi.fn(async () => false);
    render(
      <WorkspaceView
        {...wired.props}
        browserAutomationClient={wired.browserAutomationClient}
        onOpenSurface={onOpenSurface}
      />,
    );
    await showLocalServers();

    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: "Open http://127.0.0.1:5173/ in a new Browser tab" },
        { timeout: 5_000 },
      ),
    );

    await waitFor(() =>
      expect(wired.stop).toHaveBeenCalledWith({
        contextId: "60000000-0000-4000-8000-000000000001",
        threadId: codeIds.thread,
      }),
    );
    expect(wired.stop).toHaveBeenCalledTimes(1);
    // A failed Open must read as failed rather than as a silent success.
    expect(
      await screen.findByText("Octant could not open a Browser tab for this server."),
    ).toBeVisible();
  });

  it("still reports the failed Open when releasing the orphaned context also fails", async () => {
    const wired = localServersWiring({
      navigationFailure: new Error("transport closed"),
      stopFailure: new Error("host unreachable"),
    });
    const onOpenSurface = vi.fn();
    render(
      <WorkspaceView
        {...wired.props}
        browserAutomationClient={wired.browserAutomationClient}
        onOpenSurface={onOpenSurface}
      />,
    );
    await showLocalServers();

    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: "Open http://127.0.0.1:5173/ in a new Browser tab" },
        { timeout: 5_000 },
      ),
    );

    expect(
      await screen.findByText("Octant could not open a Browser tab for this server."),
    ).toBeVisible();
    expect(wired.stop).toHaveBeenCalledTimes(1);
    expect(onOpenSurface).not.toHaveBeenCalled();
  });

  it("keeps the first server's session when a second one is opened", async () => {
    // Every Open creates a new tab and context for exactly one origin.
    const wired = localServersWiring({ second: true });
    const onOpenSurface = vi.fn(async (..._args: ReadonlyArray<unknown>) => true);
    render(
      <WorkspaceView
        {...wired.props}
        browserAutomationClient={wired.browserAutomationClient}
        onOpenSurface={onOpenSurface}
      />,
    );
    await showLocalServers();

    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: "Open http://127.0.0.1:5173/ in a new Browser tab" },
        { timeout: 5_000 },
      ),
    );
    await waitFor(() => expect(wired.create).toHaveBeenCalledTimes(1));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Open http://127.0.0.1:4321/ in a new Browser tab",
      }),
    );
    await waitFor(() => expect(wired.create).toHaveBeenCalledTimes(2));

    // The first context is never stopped to make room for the second.
    expect(wired.stop).not.toHaveBeenCalled();
    for (const call of wired.create.mock.calls) {
      expect(call[0]).toMatchObject({ dedicated: true });
    }
    expect(wired.create.mock.calls[0]?.[0].policy.allowedOrigins).toEqual([
      "http://127.0.0.1:5173",
    ]);
    expect(wired.create.mock.calls[1]?.[0].policy.allowedOrigins).toEqual([
      "http://127.0.0.1:4321",
    ]);
    // Each Open lands in its own tab, named by the context it created.
    const opened = onOpenSurface.mock.calls.map((call) => call[2]);
    expect(opened).toHaveLength(2);
    expect(new Set(opened).size).toBe(2);
  });

  it("carries the host's certificate decision into the isolated context it opens", async () => {
    const wired = localServersWiring({ https: true });
    render(
      <WorkspaceView
        {...wired.props}
        browserAutomationClient={wired.browserAutomationClient}
        onOpenSurface={vi.fn(async () => true)}
      />,
    );
    await showLocalServers();

    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: "Open https://127.0.0.1:8443/ in a new Browser tab" },
        { timeout: 5_000 },
      ),
    );

    await waitFor(() =>
      expect(wired.create).toHaveBeenCalledWith(
        expect.objectContaining({
          policy: expect.objectContaining({
            allowedOrigins: ["https://127.0.0.1:8443"],
            acceptsLocalCertificate: true,
          }),
        }),
      ),
    );
  });

  it("copies a local server URL to the clipboard and confirms it in words", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(globalThis.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    try {
      const wired = localServersWiring();
      render(<WorkspaceView {...wired.props} />);
      await showLocalServers();
      fireEvent.click(
        await screen.findByRole("button", { name: /More actions for/ }, { timeout: 5_000 }),
      );
      fireEvent.click(await screen.findByRole("menuitem", { name: "Copy http://127.0.0.1:5173/" }));

      expect(await screen.findByText("Copied")).toBeVisible();
      expect(writeText).toHaveBeenCalledWith("http://127.0.0.1:5173/");
    } finally {
      Reflect.deleteProperty(globalThis.navigator, "clipboard");
    }
  });

  it("hides Open when the shell has no Browser tab path instead of rendering a dead control", async () => {
    const wired = localServersWiring();
    // No browserAutomationClient and no onOpenSurface: nowhere to put the tab.
    render(<WorkspaceView {...wired.props} />);
    await showLocalServers();

    expect(await screen.findByText("127.0.0.1:5173", undefined, { timeout: 5_000 })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Open http/ })).toBeNull();
  });
});

function localServersWiring(
  options: {
    readonly second?: boolean;
    readonly https?: boolean;
    readonly navigationFailure?: Error;
    readonly stopFailure?: Error;
  } = {},
) {
  const base = propsFor(codeTab("thread", "Local servers owner"));
  const now = "2026-08-14T08:00:00.000Z";
  const observation = {
    status: "ready",
    projectId: ids.project,
    projectName: "Octant",
    repositoryRoot: "/Users/example/code/octant",
    worktreeRoot: "/Users/example/code/octant",
    branch: { kind: "named", name: "feature/local-servers" },
    changes: "clean",
    observedAt: now,
  };
  const projectClient = {
    bootstrap: vi.fn(),
    search: vi.fn(),
    executeProject: vi.fn(),
    memory: vi.fn(),
    environment: vi.fn(async () => observation),
    environmentForThread: vi.fn(async () => observation),
    executeMemory: vi.fn(),
  } as never;
  const project = {
    id: ids.project,
    type: "code",
    name: "Octant",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: now,
    updatedAt: now,
    binding: { canonicalRoot: "/Users/example/code/octant" },
    codeAccessPersistence: "current-session",
  } as never;
  const listener = {
    listenerId: "lsn_0123456789abcdef0123456789abcdef",
    port: options.https === true ? 8443 : 5173,
    url: options.https === true ? "https://127.0.0.1:8443/" : "http://127.0.0.1:5173/",
    processName: "node",
    framework: "vite",
    attribution: "current-checkout",
    startSource: "octant",
    bindScope: "loopback",
    health: "listening",
    openAvailable: true,
    stop: { status: "available", confirmationRequired: false },
  };
  // A second classified leftover on its own port, so opening one after the
  // other exercises two Opens rather than a repeat of the same one.
  const otherListener = {
    ...listener,
    listenerId: "lsn_0123456789abcdef0123456789abcde0",
    port: 4321,
    url: "http://127.0.0.1:4321/",
  };
  const listeners = options.second === true ? [listener, otherListener] : [listener];
  const localServerClient = {
    execute: vi.fn(async (command: { kind: string; listenerId?: string }) => {
      if (command.kind !== "open-local-server") {
        return {
          kind: "local-servers-listed",
          requestId: "90000000-0000-4000-8000-000000000002",
          snapshot: {
            threadId: codeIds.thread,
            projectId: ids.project,
            currentCheckout: listeners,
            other: [],
            observedAt: now,
          },
        };
      }
      const target = listeners.find((entry) => entry.listenerId === command.listenerId) ?? listener;
      const url = new URL(target.url);
      return {
        kind: "local-server-open-prepared",
        requestId: "90000000-0000-4000-8000-000000000001",
        listenerId: target.listenerId,
        target: {
          url: target.url,
          allowedOrigin: url.origin,
          acceptsLocalCertificate: url.protocol === "https:",
        },
      };
    }),
  } as never;
  const authority = {
    rootId: "40000000-0000-4000-8000-000000000001",
    providerInstanceId: "50000000-0000-4000-8000-000000000001",
    extension: { kind: "core" },
  };
  const resolve = vi.fn(async () => ({ threadId: codeIds.thread, authority }));
  let mintedContexts = 0;
  const create = vi.fn(async (input: { policy: { allowedOrigins: ReadonlyArray<string> } }) => ({
    status: "ready",
    threadId: codeIds.thread,
    context: {
      contextId: `60000000-0000-4000-8000-00000000000${++mintedContexts}`,
      threadId: codeIds.thread,
      actionId: "70000000-0000-4000-8000-000000000001",
      correlationId: "70000000-0000-4000-8000-000000000002",
      authority,
      policy: {
        profileMode: "isolated",
        allowedOrigins: input.policy.allowedOrigins,
        credentialFieldProtection: true,
        maxConcurrentTabs: 1,
        sessionTimeoutMs: 300_000,
      },
      state: "active",
      createdAt: "2026-08-14T08:00:00.000Z",
    },
    evidence: [],
  }));
  const act = vi.fn(async () => {
    if (options.navigationFailure !== undefined) throw options.navigationFailure;
    return { status: "ready", threadId: codeIds.thread, evidence: [] };
  });
  const stop = vi.fn(async () => {
    if (options.stopFailure !== undefined) throw options.stopFailure;
    return { status: "ready", threadId: codeIds.thread, evidence: [] };
  });
  const browserAutomationClient = {
    resolve,
    create,
    act,
    stop,
    inspectThread: vi.fn(async () => ({
      status: "ready",
      threadId: codeIds.thread,
      evidence: [],
    })),
    releaseThread: vi.fn(),
  } as never;
  const props: WorkspaceViewProps = {
    ...base,
    checkoutThreadController: {
      ...(base.checkoutThreadController as object),
      navigation: [{ threadId: codeIds.thread, projectId: ids.project }],
    } as never,
    projects: [project],
    projectClient,
    localServerClient,
  };
  return { props, browserAutomationClient, create, act, stop };
}

describe("WorkspaceView pane title facts", () => {
  it("names the thread's pull request and its Project as the breadcrumb before the pane title", async () => {
    const base = propsFor(codeTab("thread", "Faster issue validation"));
    const project = {
      id: ids.project,
      type: "code",
      name: "Octant",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
      binding: { canonicalRoot: "/Users/example/code/octant" },
      codeAccessPersistence: "current-session",
    } as never;
    const navigation = [
      {
        threadId: codeIds.thread,
        projectId: ids.project,
        pullRequestSummaries: {
          items: [
            {
              identity: {
                projectId: ids.project,
                repositoryOwner: "acme",
                repositoryName: "octant",
                number: 917,
              },
              title: "Faster issue validation",
              state: "open",
              checks: "failing",
              review: "pending",
              mergeability: "mergeable",
              freshness: "fresh",
              readyToMerge: false,
            },
          ],
          hiddenCount: 0,
        },
      },
    ];
    const bootstrap = {
      threads: [{ id: codeIds.thread, checkoutId: codeIds.checkout }],
      checkouts: [
        {
          id: codeIds.checkout,
          head: { kind: "branch", name: "fix/validation", oid: "a".repeat(40) },
        },
      ],
    };
    const onSelectPullRequest = vi.fn();
    render(
      <WorkspaceView
        {...base}
        checkoutThreadController={
          { ...(base.checkoutThreadController as object), navigation, bootstrap } as never
        }
        onSelectPullRequest={onSelectPullRequest}
        projects={[project]}
      />,
    );

    const header = (
      await screen.findByRole("region", { name: "Workspace pane: Faster issue validation" })
    ).querySelector<HTMLElement>(".workspace-pane__header")!;
    const chip = within(header).getByText("#917");
    expect(chip).toHaveAttribute("data-pr-state", "open");
    expect(chip).toHaveAttribute("data-checks", "failing");
    // The Project and the branch ride in the title row as two chips.
    expect(within(header).getByText("Octant")).toBeVisible();
    // The branch lives in the composer's strip, not repeated in the header.
    expect(within(header).queryByText("fix/validation")).not.toBeInTheDocument();
    expect(within(header).getByText("/")).toHaveClass("workspace-pane__crumb");

    // The pane tab's mention is a control, not a mark: it hands the shell the
    // request's full identity so the dock can open it.
    const user = userEvent.setup();
    await user.click(within(header).getByRole("button", { name: "Pull request #917 · Open" }));
    expect(onSelectPullRequest).toHaveBeenCalledWith({
      projectId: ids.project,
      repositoryOwner: "acme",
      repositoryName: "octant",
      number: 917,
    });
  });

  it("says No Project behind a folder for a thread started without one", async () => {
    const base = propsFor(codeTab("thread", "Try the parser"));
    const project = {
      id: ids.project,
      type: "code",
      name: "hei",
      origin: "scratch",
      lifecycle: "active",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
      binding: { canonicalRoot: "/Users/example/scratch/hei" },
      codeAccessPersistence: "current-session",
    } as never;
    const navigation = [{ threadId: codeIds.thread, projectId: ids.project }];
    render(
      <WorkspaceView
        {...base}
        checkoutThreadController={
          { ...(base.checkoutThreadController as object), navigation } as never
        }
        projects={[project]}
      />,
    );

    const header = (
      await screen.findByRole("region", { name: "Workspace pane: Try the parser" })
    ).querySelector<HTMLElement>(".workspace-pane__header")!;
    expect(within(header).getByText("No Project")).toBeVisible();
    expect(header.querySelector(".workspace-pane__context .project-mark")).toHaveAttribute(
      "data-neutral",
      "true",
    );
    expect(within(header).queryByText("hei")).toBeNull();
  });
});

describe("WorkspaceView pull request a thread worked on", () => {
  it("opens one from the Environment as a tab of that thread", async () => {
    const props = propsFor(codeTab("thread", "Composition"));
    (props.checkoutThreadControllers as ReturnType<typeof createCheckoutThreadControllers>).publish(
      codeIds.thread as never,
      {
        ...(props.checkoutThreadController as object),
        navigation: [
          {
            threadId: codeIds.thread,
            projectId: ids.project,
            pullRequestSummaries: {
              items: [
                {
                  identity: {
                    projectId: ids.project,
                    repositoryOwner: "acme",
                    repositoryName: "octant",
                    number: 917,
                  },
                  title: "Faster issue validation",
                  state: "merged",
                  checks: "passing",
                  review: "approved",
                  mergeability: "unknown",
                  freshness: "fresh",
                  readyToMerge: false,
                },
              ],
              hiddenCount: 0,
            },
          },
        ],
      } as never,
    );
    const onOpenThreadPullRequestTab = vi.fn();

    render(<WorkspaceView {...props} onOpenThreadPullRequestTab={onOpenThreadPullRequestTab} />);
    await userEvent.click(
      await screen.findByRole("button", { name: /^Pull request 917, Faster issue validation/ }),
    );

    expect(onOpenThreadPullRequestTab).toHaveBeenCalledWith(
      codeIds.thread,
      { projectId: ids.project, repositoryOwner: "acme", repositoryName: "octant", number: 917 },
      "#917",
    );
  });

  it("draws it with the pull-request page view and unlinks it from that thread", async () => {
    const pullRequest = {
      projectId: ids.project,
      repositoryOwner: "acme",
      repositoryName: "octant",
      number: 917,
    };
    const tab = { ...codeTab("code-pr", "#917"), pullRequest } as WorkspaceTab;
    const props = propsFor(tab);
    const unlinkPullRequest = vi.fn(async () => ({ status: "ok" }) as const);
    (props.checkoutThreadControllers as ReturnType<typeof createCheckoutThreadControllers>).publish(
      codeIds.thread as never,
      {
        ...(props.checkoutThreadController as object),
        unlinkPullRequest,
      } as never,
    );
    const renderThreadPullRequest = vi.fn(
      (input: Parameters<NonNullable<WorkspaceViewProps["renderThreadPullRequest"]>>[0]) => (
        <button onClick={() => void input.onUnlink?.()} type="button">
          {`Unlink #${String(input.pullRequest.number)}`}
        </button>
      ),
    );

    render(<WorkspaceView {...props} renderThreadPullRequest={renderThreadPullRequest} />);
    await userEvent.click(await screen.findByRole("button", { name: "Unlink #917" }));

    expect(renderThreadPullRequest).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: codeIds.thread, pullRequest }),
    );
    expect(unlinkPullRequest).toHaveBeenCalledWith(codeIds.thread, pullRequest);
  });
});

describe("WorkspaceView concurrent checkout threads", () => {
  it("shows each open checkout thread its own composition rather than the focused one's", async () => {
    const threadBId = "b0000000-0000-4000-8000-000000000002";
    const checkoutBId = "20000000-0000-4000-8000-000000000002";
    const tabA = codeTab("thread", "Thread A");
    const tabBId = "10000000-0000-4000-8000-000000000024" as WorkspaceTab["id"];
    const tabB = {
      id: tabBId,
      kind: "thread",
      mode: "code",
      threadId: threadBId,
      title: "Thread B",
    } as WorkspaceTab;
    const base = propsFor(tabA);
    const split = {
      kind: "split",
      nodeId: "10000000-0000-4000-8000-000000000021",
      orientation: "horizontal",
      ratio: 0.5,
      first: base.layout,
      second: {
        kind: "pane",
        nodeId: "10000000-0000-4000-8000-000000000022",
        paneId: "10000000-0000-4000-8000-000000000023",
        surface: tabB,
      },
    } as never as WorkspaceViewProps["layout"];
    const controllers = createCheckoutThreadControllers();
    controllers.publish(codeIds.thread as never, base.checkoutThreadController);
    controllers.publish(
      threadBId as never,
      {
        ...(base.checkoutThreadController as object),
        activeView: {
          ...((base.checkoutThreadController.activeView ?? {}) as object),
          checkout: {
            ...((base.checkoutThreadController.activeView?.checkout ?? {}) as object),
            id: checkoutBId,
          },
          thread: {
            ...((base.checkoutThreadController.activeView?.thread ?? {}) as object),
            id: threadBId,
            checkoutId: checkoutBId,
            title: "Second composition",
            // The two panes are told apart by a state only this thread is in.
            // The title cannot do it any more: a thread is named by the pane
            // that holds it, and both panes are titled from their own tab.
            lifecycle: "waiting",
          },
        },
      } as never,
    );

    render(
      <WorkspaceView
        {...base}
        checkoutThreadControllers={controllers}
        layout={split}
        workspace={
          { ...base.workspace, layouts: { ...base.workspace.layouts, code: split } } as never
        }
      />,
    );

    const paneA = await screen.findByRole(
      "region",
      { name: "Workspace pane: Thread A" },
      { timeout: 5_000 },
    );
    const paneB = await screen.findByRole(
      "region",
      { name: "Workspace pane: Thread B" },
      { timeout: 5_000 },
    );
    const waitingNotice = "This thread is waiting for you, or for Octant to recover it.";
    await waitFor(() => expect(within(paneB).getByText(waitingNotice)).toBeVisible(), {
      timeout: 5_000,
    });
    expect(within(paneA).queryByText(waitingNotice)).toBeNull();
  });

  it("waits for a checkout thread's own controller instead of borrowing another thread's", async () => {
    const base = propsFor(codeTab("thread", "Thread A"));

    render(
      <WorkspaceView {...base} checkoutThreadControllers={createCheckoutThreadControllers()} />,
    );

    expect(
      await screen.findByRole("heading", { name: "Preparing this thread" }, { timeout: 5_000 }),
    ).toBeVisible();
    expect(screen.queryByRole("region", { name: "Thread conversation" })).not.toBeInTheDocument();
  });
});

describe("WorkspaceView subagent tray", () => {
  function agentRunClient() {
    return {
      parentSummary: vi.fn(async (parentThreadId: string) => ({
        parentThreadId,
        entries: [
          {
            runId: "90000000-0000-4000-8000-000000000001",
            requestId: "90000000-0000-4000-8000-000000000002",
            parentThreadId,
            role: "research",
            task: "collect evidence",
            lifecycleStatus: "running",
            executionKind: "octant-managed",
            usageQuality: "measured",
            resultAcknowledgement: { required: false, acknowledged: false },
            version: 1,
            updatedAt: "2026-08-14T10:00:00.000Z",
          },
        ],
      })),
      acknowledge: vi.fn(),
      cancel: vi.fn(async () => ({ results: [] })),
    } as never;
  }

  function chatPane(projectId?: string, researchEnabled = false) {
    const now = "2026-07-28T16:00:00.000Z";
    const providerId = "20000000-0000-4000-8000-000000000001";
    const thread = {
      id: ids.thread,
      ...(projectId ? { projectId } : {}),
      title: "Release plan",
      lifecycle: "active" as const,
      providerInstanceId: providerId,
      modelId: "model-a",
      researchEnabled,
      researchRouting: "automatic" as const,
      personalityInstructions: "Be concise.",
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    const execute = vi.fn();
    const folderlessThreadClient = {
      bootstrap: vi.fn(async () =>
        decodeFolderlessThreadBootstrap({
          settings: {
            defaultProviderInstanceId: providerId,
            defaultModelId: "model-a",
            defaultResearchEnabled: false,
            defaultResearchRouting: "automatic",
            defaultPersonalityInstructions: "Be concise.",
            version: 1,
            updatedAt: now,
          },
          threads: [thread],
          ...(researchEnabled ? { webSearchReady: true } : {}),
        }),
      ),
      execute,
      search: vi.fn(async () => []),
      subscribe: vi.fn(async function* () {}),
      thread: vi.fn(async () =>
        decodeFolderlessThreadView({
          thread,
          turns: [],
          lastSequence: 0,
          contents: [],
          attachments: [],
          citations: [],
          workItems: [],
          workListVersion: 0,
          followUpVersion: 0,
        }),
      ),
      upload: vi.fn(),
      discard: vi.fn(),
    } as never;
    const tab = {
      id: ids.tab,
      kind: "thread",
      mode: "chat",
      threadId: ids.thread,
      title: "Release plan",
    } as WorkspaceTab;
    return { tab, folderlessThreadClient, execute };
  }

  it("opens the active Chat's move review from the composer without submitting a turn", async () => {
    const { tab, folderlessThreadClient, execute } = chatPane();
    const destination = "88888888-8888-4888-8888-888888888888";
    const name = "Office Mac";
    const commands: unknown[] = [];
    vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
      if (!String(url).endsWith("/api/thread-move-requests/transfer"))
        return new Response(null, { status: 404 });
      const command = JSON.parse(String(init?.body));
      commands.push(command);
      if (command.kind === "inspect")
        return Response.json({ status: "available", computers: [{ memberId: destination, name }] });
      return Response.json({
        status: "preview",
        destination,
        name,
        provider: destination,
        providerName: "My provider",
        model: "example-model",
        turns: 3,
        bytes: 80,
        review: "a".repeat(64),
      });
    });
    try {
      const user = userEvent.setup();
      render(
        <WorkspaceView
          {...propsFor(tab)}
          folderlessThreadClient={folderlessThreadClient}
          folderlessThreadReadCursorStore={createFolderlessThreadReadCursorStore()}
          mode="chat"
          onReviewMove={() => window.dispatchEvent(new Event(THREAD_MOVE_ASKED_EVENT))}
        />,
      );
      const field = await screen.findByRole("textbox", { name: "Message" }, { timeout: 8_000 });
      await user.click(field);
      await user.paste('Please continue on @"Office Mac"');
      expect(field).toHaveValue('Please continue on @"Office Mac"');
      await user.keyboard("{Enter}");
      expect(await screen.findByText("Move to Office Mac?")).toBeVisible();
      expect(screen.getByRole("textbox", { name: "Next message" })).toHaveValue(
        "Continue from where you left off.",
      );
      expect(screen.getByRole("button", { name: "Move and continue" })).toBeDisabled();
      expect(commands.at(-1)).toEqual({ kind: "preview", threadId: ids.thread, destination });
      expect(execute).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["general threads", { general: true, folder: false }, "Research uses Octant web search."],
    ["folder threads", { general: false, folder: true }, "Research uses Octant web search."],
    ["neither", { general: false, folder: false }, "Research uses provider-native research."],
  ] as const)(
    "names a marked text conversation's search with Strict the default for %s",
    async (_which, strict, line) => {
      const { tab, folderlessThreadClient } = chatPane(undefined, true);
      const base = propsFor(tab);
      const controller = base.checkoutThreadController;
      const providerId = "20000000-0000-4000-8000-000000000001";
      const readExternalContent = async () =>
        decodeThreadExternalContentState({
          threadId: ids.thread,
          externalContentIngested: true,
          version: 1,
          ingestionCount: 1,
          sources: [],
        });
      const instances = [
        {
          id: providerId,
          displayName: "Anthropic",
          enabled: true,
          driverKind: "anthropic-compatible",
          configuration: {
            kind: "anthropic-compatible-http",
            baseUrl: "https://api.anthropic.com",
            authentication: "x-api-key",
          },
        },
      ];
      const observedStates = [
        {
          instanceId: providerId,
          readiness: "ready",
          models: [{ id: "model-a", displayName: "Model A", inputModalities: [], options: [] }],
          capabilities: { appManagedTools: "supported", nativeWebResearch: "supported" },
        },
      ];
      render(
        <WorkspaceView
          {...base}
          checkoutThreadController={
            {
              ...controller,
              bootstrap: {
                ...controller.bootstrap,
                settings: {
                  ...controller.bootstrap?.settings,
                  ...(strict.general ? { defaultStrict: true } : {}),
                },
              },
            } as never
          }
          contextClient={{ externalContentAvailable: true, readExternalContent } as never}
          folderDefaultStrict={strict.folder}
          folderlessThreadClient={folderlessThreadClient}
          folderlessThreadReadCursorStore={createFolderlessThreadReadCursorStore()}
          mode="chat"
          providerController={{ snapshot: { instances, observedStates, defaults: {} } } as never}
        />,
      );
      expect(
        await screen.findByRole("button", { name: /^Outside content/ }, { timeout: 8_000 }),
      ).toBeVisible();
      await waitFor(() => expect(document.body).toHaveTextContent(line));
    },
  );

  it("keeps a text thread's composer free of a subagent tray", async () => {
    const { tab, folderlessThreadClient } = chatPane(ids.project);
    const onOpenSubagent = vi.fn();
    render(
      <WorkspaceView
        {...propsFor(tab)}
        agentRunClient={agentRunClient()}
        folderlessThreadClient={folderlessThreadClient}
        folderlessThreadReadCursorStore={createFolderlessThreadReadCursorStore()}
        mode="chat"
        onOpenSubagent={onOpenSubagent}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Release plan" });
    // Subagents live in Environment rather than a composer tray.
    expect(screen.queryByRole("group", { name: "Agents" })).toBeNull();
    expect(onOpenSubagent).not.toHaveBeenCalled();
    expect(screen.queryByRole("form", { name: "Create subagent" })).not.toBeInTheDocument();
  });

  it("forwards the Browser reveal callback from a text thread's live Browser preview", async () => {
    const user = userEvent.setup();
    const now = "2026-07-28T16:00:00.000Z";
    const providerId = "20000000-0000-4000-8000-000000000001";
    const thread = {
      id: ids.thread,
      title: "Release plan",
      lifecycle: "active" as const,
      providerInstanceId: providerId,
      modelId: "model-a",
      researchEnabled: false,
      researchRouting: "automatic" as const,
      personalityInstructions: "Be concise.",
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    const view = decodeFolderlessThreadView({
      thread,
      turns: [],
      lastSequence: 0,
      contents: [],
      attachments: [],
      citations: [],
      workItems: [],
      workListVersion: 0,
      followUpVersion: 0,
    });
    const folderlessThreadClient = {
      bootstrap: vi.fn(async () =>
        decodeFolderlessThreadBootstrap({
          settings: {
            defaultProviderInstanceId: providerId,
            defaultModelId: "model-a",
            defaultResearchEnabled: false,
            defaultResearchRouting: "automatic",
            defaultPersonalityInstructions: "Be concise.",
            version: 1,
            updatedAt: now,
          },
          threads: [thread],
        }),
      ),
      execute: vi.fn(),
      search: vi.fn(async () => []),
      subscribe: vi.fn(async function* () {}),
      thread: vi.fn(async () => view),
      threadWindow: vi.fn(async () => ({
        version: 1 as const,
        view,
        hasEarlier: false,
        hasLater: false,
        supersededTurnCount: 0,
      })),
      upload: vi.fn(),
      discard: vi.fn(),
    } as never;
    const inspectThread = vi.fn(async () => ({
      status: "running",
      threadId: ids.thread,
      context: {
        contextId: "30000000-0000-4000-8000-000000000009",
        threadId: ids.thread,
        policy: {
          profileMode: "isolated",
          allowedOrigins: ["https://chat.example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 300_000,
        },
        state: "active",
      },
      observation: {
        title: "Chat docs",
        url: "https://chat.example.com",
        screenshotDataUrl: "data:image/jpeg;base64,AQID",
        stale: false,
      },
      evidence: [],
    }));
    const onOpenThreadBrowser = vi.fn();
    const tab = {
      id: ids.tab,
      kind: "thread",
      mode: "chat",
      threadId: ids.thread,
      title: "Release plan",
    } as WorkspaceTab;
    render(
      <WorkspaceView
        {...propsFor(tab)}
        browserAutomationClient={{ inspectThread } as never}
        folderlessThreadClient={folderlessThreadClient}
        folderlessThreadReadCursorStore={createFolderlessThreadReadCursorStore()}
        mode="chat"
        onOpenThreadBrowser={onOpenThreadBrowser}
      />,
    );

    const preview = await screen.findByRole("group", { name: "Browser preview" });
    await user.click(within(preview).getByRole("button", { name: "Open in side panel" }));
    expect(onOpenThreadBrowser).toHaveBeenCalledWith({
      paneId: ids.pane,
      threadId: String(ids.thread),
    });
  });

  it("asks the Chat pane for the page that holds a search hit it has not loaded and spends the hit once shown", async () => {
    const now = "2026-07-28T16:00:00.000Z";
    const providerId = "20000000-0000-4000-8000-000000000001";
    const hitTurnId = "70000000-0000-4000-8000-000000000001";
    const thread = {
      id: ids.thread,
      title: "Release plan",
      lifecycle: "active" as const,
      providerInstanceId: providerId,
      modelId: "model-a",
      researchEnabled: false,
      researchRouting: "automatic" as const,
      personalityInstructions: "Be concise.",
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    const view = decodeFolderlessThreadView({
      thread,
      turns: [],
      lastSequence: 0,
      contents: [],
      attachments: [],
      citations: [],
      workItems: [],
      workListVersion: 0,
      followUpVersion: 0,
    });
    const hitPage = decodeFolderlessThreadView({
      ...view,
      turns: [
        {
          id: hitTurnId,
          threadId: ids.thread,
          sequence: 1,
          userMessageRef: {
            contentId: "70000000-0000-4000-8000-000000000002",
            digest: "a".repeat(64),
            byteLength: 3,
          },
          attachmentIds: [],
          attempts: [],
          createdAt: now,
        },
      ],
      contents: [
        {
          contentId: "70000000-0000-4000-8000-000000000002",
          role: "user",
          body: "Hit",
          digest: "a".repeat(64),
          byteLength: 3,
        },
      ],
    });
    const threadWindow = vi.fn(async (_id: unknown, request: { readonly through?: string }) => ({
      version: 1 as const,
      view: request.through === undefined ? view : hitPage,
      hasEarlier: true,
      hasLater: request.through !== undefined,
      supersededTurnCount: 0,
    }));
    const onFolderlessTurnRevealed = vi.fn();
    const folderlessThreadClient = {
      bootstrap: vi.fn(async () =>
        decodeFolderlessThreadBootstrap({
          settings: {
            defaultProviderInstanceId: providerId,
            defaultModelId: "model-a",
            defaultResearchEnabled: false,
            defaultResearchRouting: "automatic",
            defaultPersonalityInstructions: "Be concise.",
            version: 1,
            updatedAt: now,
          },
          threads: [thread],
        }),
      ),
      execute: vi.fn(),
      search: vi.fn(async () => []),
      subscribe: vi.fn(async function* () {}),
      thread: vi.fn(async () => view),
      threadWindow,
      upload: vi.fn(),
      discard: vi.fn(),
    } as never;
    const tab = {
      id: ids.tab,
      kind: "thread",
      mode: "chat",
      threadId: ids.thread,
      title: "Release plan",
    } as WorkspaceTab;
    render(
      <WorkspaceView
        {...propsFor(tab)}
        folderlessThreadClient={folderlessThreadClient}
        folderlessThreadReadCursorStore={createFolderlessThreadReadCursorStore()}
        mode="chat"
        onTurnRevealed={onFolderlessTurnRevealed}
        revealTurn={{ mode: "chat", threadId: ids.thread as never, turnId: hitTurnId as never }}
      />,
    );

    await waitFor(() =>
      expect(threadWindow).toHaveBeenCalledWith(ids.thread, { limit: 30, through: hitTurnId }),
    );
    // Once the hit is on screen the jump is spent, so the shell can drop it.
    await waitFor(() => expect(onFolderlessTurnRevealed).toHaveBeenCalledOnce());
  });

  it("keeps a folder thread's composer free of a subagent tray", async () => {
    const tab = {
      id: ids.tab,
      kind: "thread",
      mode: "work",
      threadId: ids.thread,
      title: "Draft brief",
    } as WorkspaceTab;
    render(
      <WorkspaceView
        {...propsFor(tab)}
        agentRunClient={agentRunClient()}
        folderThreads={[
          {
            id: ids.thread,
            projectId: ids.project,
            title: "Draft brief",
            lifecycle: "active",
            providerInstanceId: "00000000-0000-4000-8000-000000000901",
            modelId: "gpt-4",
            version: 1,
            createdAt: "2026-07-26T20:00:00.000Z",
            updatedAt: "2026-07-26T20:00:00.000Z",
          } as never,
        ]}
        folderThreadClient={
          { bootstrap: vi.fn(async () => ({ threads: [] })), execute: vi.fn() } as never
        }
        mode="work"
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Draft brief" });
    expect(screen.queryByRole("group", { name: "Agents" })).toBeNull();
  });

  it("shows a checkout thread's working subagent in Environment rather than in its composer", async () => {
    render(
      <WorkspaceView
        {...propsFor(codeTab("thread", "Overview"))}
        agentRunClient={agentRunClient()}
      />,
    );
    const group = await screen.findByRole("group", { name: "Running" }, { timeout: 5_000 });
    expect(group.closest(".composer")).toBeNull();
    expect(await within(group).findByText("collect evidence")).toBeVisible();
  });
});

/** A card that asks stands in the stack above the composer, never inside it. */
function expectAskAboveComposer(card: HTMLElement) {
  expect(card).toBeVisible();
  expect(card.closest(".ask-stack")).not.toBeNull();
  expect(card.closest(".composer")).toBeNull();
}

describe("WorkspaceView coordinator composer", () => {
  it("opens the Workers panel beside a Project's conversation", async () => {
    const workerId = "40000000-0000-4000-8000-0000000000ab";
    const base = propsFor(codeTab("thread", "Octant"));
    const controller = base.checkoutThreadController as unknown as {
      readonly bootstrap?: Record<string, unknown>;
    };
    function OpenWorkers() {
      const [, setOpen] = useCoordinatorWorkersPanel(String(codeIds.thread));
      useEffect(() => {
        setOpen(true);
        return () => setOpen(false);
      }, [setOpen]);
      return null;
    }
    render(
      <>
        <OpenWorkers />
        <WorkspaceView
          {...base}
          projects={[codeProject("active")]}
          checkoutThreadController={
            {
              ...controller,
              bootstrap: {
                projects: [],
                checkouts: [],
                threads: [],
                ...controller.bootstrap,
                projectConversationIds: [codeIds.thread],
              },
              navigation: [
                {
                  threadId: codeIds.thread,
                  projectId: ids.project,
                  title: "Octant",
                  coordinator: true,
                },
                {
                  threadId: workerId,
                  projectId: ids.project,
                  title: "Fix the parser",
                  coordinatorThreadId: codeIds.thread,
                },
              ],
            } as never
          }
        />
      </>,
    );
    const panel = await screen.findByRole(
      "complementary",
      { name: /^Workers of / },
      { timeout: 10_000 },
    );
    expect(panel.closest(".project-conversation")).not.toBeNull();
    expect(panel).toHaveTextContent("Fix the parser");
  });

  // Two workers of one coordinator, the first two tasks into a list of five.
  const PARSER = "40000000-0000-4000-8000-0000000000ab";
  const DOCS = "40000000-0000-4000-8000-0000000000ac";
  const progress = {
    turnProgress: { completed: 2, total: 5 },
    liveStep: { kind: "tool", tool: "Command", argument: "bun run test" },
  };

  async function openWorkerFromPill() {
    const user = userEvent.setup();
    const pill = await screen.findByRole(
      "button",
      { name: "2 workers, 1 needs you. Show them" },
      { timeout: 5_000 },
    );
    expect(pill.closest(".composer-pills")).not.toBeNull();
    await user.click(pill);
    const list = await screen.findByRole("list", { name: "Active workers" });
    expect(list).toHaveTextContent("2 of 5 · Running bun run test");
    await user.click(within(list).getByRole("button", { name: /^Fix the parser\./ }));
  }

  it("keeps a Code coordinator's workers in hand above its composer, each with its progress", async () => {
    const base = propsFor(codeTab("thread", "Release coordinator"));
    const onOpenCheckoutThread = vi.fn();
    const worker = { projectId: ids.project, coordinatorThreadId: codeIds.thread };
    render(
      <WorkspaceView
        {...base}
        checkoutThreadController={
          {
            ...(base.checkoutThreadController as object),
            navigation: [
              { threadId: codeIds.thread, projectId: ids.project, title: "Hub", coordinator: true },
              {
                ...worker,
                ...progress,
                threadId: PARSER,
                title: "Fix the parser",
                executing: true,
              },
              { ...worker, threadId: DOCS, title: "Docs", awaitingInput: true },
            ],
          } as never
        }
        onOpenCheckoutThread={onOpenCheckoutThread}
      />,
    );
    await openWorkerFromPill();
    expect(onOpenCheckoutThread).toHaveBeenCalledExactlyOnceWith(
      PARSER,
      "Fix the parser",
      ids.project,
    );
  });

  it("keeps a Work coordinator's workers in hand above its composer, each with its progress", async () => {
    const onOpenFolderThread = vi.fn();
    const thread = {
      id: ids.thread,
      projectId: ids.project,
      title: "Launch hub",
      lifecycle: "active",
      providerInstanceId: "00000000-0000-4000-8000-000000000901",
      modelId: "gpt-4",
      version: 1,
      createdAt: "2026-07-26T20:00:00.000Z",
      updatedAt: "2026-07-26T20:00:00.000Z",
    } as never;
    const worker = { projectId: ids.project, coordinatorThreadId: ids.thread };
    render(
      <WorkspaceView
        {...propsFor({
          id: ids.tab,
          kind: "thread",
          mode: "work",
          threadId: ids.thread,
          title: "Launch hub",
        } as WorkspaceTab)}
        folderThreadClient={
          { bootstrap: vi.fn(async () => ({ threads: [thread] })), execute: vi.fn() } as never
        }
        folderThreadNavigationRows={
          [
            {
              threadId: ids.thread,
              projectId: ids.project,
              title: "Launch hub",
              coordinator: true,
            },
            {
              ...worker,
              ...progress,
              threadId: PARSER,
              title: "Fix the parser",
              activity: "working",
            },
            { ...worker, threadId: DOCS, title: "Docs", activity: "attention" },
          ] as never
        }
        folderThreads={[thread]}
        mode="work"
        onOpenFolderThread={onOpenFolderThread}
      />,
    );
    await openWorkerFromPill();
    expect(onOpenFolderThread).toHaveBeenCalledExactlyOnceWith(
      PARSER,
      ids.project,
      "Fix the parser",
    );
    // Started together, they are one line in the transcript until it is opened.
    const line = screen.getByRole("button", { name: "2 workers, 1 needs you, 1 working" });
    expect(line.closest(".transcript-scroll")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /^Worker Fix the parser/ })).toBeNull();
    await userEvent.click(line);
    expect(
      screen.getByRole("button", { name: "Worker Fix the parser, Working, 2 of 5 tasks done" }),
    ).toBeVisible();
  });

  const workerQuestion = (requestId: string, text: string) => ({
    mode: "code",
    kind: "question",
    projectId: ids.project,
    threadId: codeIds.thread,
    threadTitle: "Tidy the address book",
    text,
    options: [{ label: "Drop it" }, { label: "Keep it" }],
    requestedAt: "2026-10-06T09:56:00.000Z",
    answer: { threadId: codeIds.thread, checkoutId: codeIds.checkout, requestId },
  });
  const askingWorker = (
    base: WorkspaceViewProps,
    requests:
      | ReadonlyArray<ReturnType<typeof workerQuestion>>
      | Promise<ReadonlyArray<ReturnType<typeof workerQuestion>>>,
    worker = true,
  ) => (
    <WorkspaceView
      {...base}
      checkoutThreadController={
        {
          ...(base.checkoutThreadController as object),
          navigation: [
            {
              threadId: codeIds.thread,
              projectId: ids.project,
              title: "Tidy the address book",
              ...(worker ? { coordinatorThreadId: "40000000-0000-4000-8000-0000000000ac" } : {}),
            },
          ],
        } as never
      }
      workerRequestSource={{
        pendingRequestClient: {
          list: async () => ({ requests: await requests, truncated: false }),
        } as never,
        answerClients: {} as never,
        feedRevision: 0,
        modes: ["code"],
        settings: {},
        workspace: {},
      }}
    />
  );

  it("asks what a worker escalated above the worker's own composer, and in no other thread", async () => {
    const base = propsFor(codeTab("thread", "Tidy the address book"));
    const requests = [workerQuestion("escalation-1", "Drop the staging table?")];
    const { rerender } = render(askingWorker(base, requests));
    const card = await screen.findByRole(
      "region",
      { name: "Provider question" },
      { timeout: 5_000 },
    );
    expectAskAboveComposer(card);
    expect(card).toHaveTextContent("Drop the staging table?");
    rerender(askingWorker(base, requests, false));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Provider question" })).toBeNull(),
    );
  });

  it("leaves the worker's running turn to ask its own question once, beside the escalation", async () => {
    const base = propsFor(codeTab("thread", "Tidy the address book"));
    const checkoutThreadController = {
      ...(base.checkoutThreadController as object),
      providerRequests: [
        { kind: "input", requestId: "turn-1", prompt: "Which host?", options: ["One", "Two"] },
      ],
    } as never;
    (base.checkoutThreadControllers as ReturnType<typeof createCheckoutThreadControllers>).publish(
      codeIds.thread as never,
      checkoutThreadController,
    );
    const listed = Promise.withResolvers<ReadonlyArray<ReturnType<typeof workerQuestion>>>();
    render(askingWorker({ ...base, checkoutThreadController }, listed.promise));
    // The turn's own card is up before the list answers, so a second one can only be the list's.
    await screen.findByText("Which host?", {}, { timeout: 5_000 });
    listed.resolve([
      workerQuestion("turn-1", "Which host?"),
      workerQuestion("escalation-1", "Drop the staging table?"),
    ]);
    await screen.findByText("Drop the staging table?", {}, { timeout: 5_000 });
    expect(screen.getAllByText("Which host?")).toHaveLength(1);
  });

  it("lists a worker's approval above its coordinator's composer and opens that worker", async () => {
    const user = userEvent.setup();
    const workerId = "40000000-0000-4000-8000-0000000000aa";
    const base = propsFor(codeTab("thread", "Release coordinator"));
    const onOpenCheckoutThread = vi.fn();
    const list = vi.fn(async () => ({
      requests: [
        {
          mode: "code",
          kind: "approval",
          projectId: ids.project,
          threadId: workerId,
          threadTitle: "Fix the parser",
          text: "Run: bun run test",
          requestedAt: "2026-10-06T09:56:00.000Z",
          answer: { threadId: workerId, checkoutId: codeIds.checkout, approvalId: "approval-1" },
        },
      ],
      truncated: false,
    }));
    render(
      <WorkspaceView
        {...base}
        checkoutThreadController={
          {
            ...(base.checkoutThreadController as object),
            navigation: [
              {
                threadId: codeIds.thread,
                projectId: ids.project,
                title: "Release coordinator",
                coordinator: true,
              },
              {
                threadId: workerId,
                projectId: ids.project,
                title: "Fix the parser",
                coordinatorThreadId: codeIds.thread,
              },
            ],
          } as never
        }
        onOpenCheckoutThread={onOpenCheckoutThread}
        workerRequestSource={{
          pendingRequestClient: { list } as never,
          answerClients: {} as never,
          feedRevision: 0,
          modes: ["code"],
          settings: {},
          workspace: {},
        }}
      />,
    );
    const region = await screen.findByRole(
      "group",
      { name: "Worker requests" },
      { timeout: 5_000 },
    );
    expectAskAboveComposer(region);
    expect(region).toHaveTextContent("Fix the parser");
    expect(region).toHaveTextContent("Run: bun run test");
    await user.click(within(region).getByRole("button", { name: "Open worker" }));
    expect(onOpenCheckoutThread).toHaveBeenCalledExactlyOnceWith(
      workerId,
      "Fix the parser",
      ids.project,
    );
  });
});

describe("WorkspaceView agent approval card", () => {
  const approval = {
    id: "00000000-0000-4000-8000-000000000061",
    toolName: "bash",
    summary: "bash: bun run test",
    approvalClass: "shell-commands",
    status: "pending",
    askedAt: "2026-10-16T12:06:00.000Z",
  };
  function harnessClient(approvals: ReadonlyArray<unknown>) {
    return {
      session: vi.fn(async () => ({
        session: {
          id: "00000000-0000-4000-8000-000000000010",
          threadId: ids.thread,
          mode: "code",
          leadSlotId: "default",
          lead: {
            hostId: "00000000-0000-4000-8000-0000000000aa",
            providerInstanceId: "00000000-0000-4000-8000-000000000001",
            modelId: "frontier-large",
          },
          status: "running",
          turnsRun: 1,
          cutovers: 0,
          startedAt: "2026-10-16T12:00:00.000Z",
          updatedAt: "2026-10-16T12:05:00.000Z",
          version: 4,
        },
        routes: [],
        turns: [],
        reductions: [],
        interventions: [],
        activatedFollowUpIds: [],
        questions: [],
        approvals,
      })),
      command: vi.fn(),
      answerQuestion: vi.fn(),
      decideApproval: vi.fn(async () => ({
        kind: "approval-decided",
        approval: { ...approval, status: "approved", settledAt: "2026-10-16T12:06:05.000Z" },
      })),
    } as never;
  }

  it("shows a checkout thread's own pending approval above its composer and decides it there", async () => {
    const client = harnessClient([approval]);
    render(
      <WorkspaceView {...propsFor(codeTab("thread", "Overview"))} nativeHarnessClient={client} />,
    );
    const card = await screen.findByRole(
      "group",
      { name: "Approval requested" },
      { timeout: 5_000 },
    );
    expectAskAboveComposer(card);
    await userEvent.click(within(card).getByRole("button", { name: "Allow once" }));
    await waitFor(() =>
      expect((client as { decideApproval: unknown }).decideApproval).toHaveBeenCalledWith(
        codeIds.thread,
        { approvalId: approval.id, decision: "approve" },
      ),
    );
  });

  it("shows no card for a thread with no approval waiting", async () => {
    const client = harnessClient([]);
    render(
      <WorkspaceView {...propsFor(codeTab("thread", "Overview"))} nativeHarnessClient={client} />,
    );
    await waitFor(() => expect((client as { session: unknown }).session).toHaveBeenCalled(), {
      timeout: 5_000,
    });
    expect(screen.queryByRole("group", { name: "Approval requested" })).not.toBeInTheDocument();
  });
});

describe("WorkspaceView agent question card", () => {
  const question = {
    id: "00000000-0000-4000-8000-000000000071",
    prompt: "Which quarter should the summary cover?",
    options: ["Q3", "Q4"],
    status: "pending",
    askedAt: "2026-10-16T12:06:00.000Z",
  };
  function harnessClient(mode: "work" | "code", threadId: string, asking = true) {
    return {
      session: vi.fn(async () => ({
        session: {
          id: "00000000-0000-4000-8000-000000000010",
          threadId,
          mode,
          leadSlotId: "default",
          lead: {
            hostId: "00000000-0000-4000-8000-0000000000aa",
            providerInstanceId: "00000000-0000-4000-8000-000000000001",
            modelId: "frontier-large",
          },
          status: asking ? "running" : "idle",
          turnsRun: 1,
          cutovers: 0,
          startedAt: "2026-10-16T12:00:00.000Z",
          updatedAt: "2026-10-16T12:05:00.000Z",
          version: 4,
        },
        routes: [],
        turns: [],
        reductions: [],
        interventions: [],
        activatedFollowUpIds: [],
        questions: asking ? [question] : [],
        approvals: [],
      })),
      command: vi.fn(),
      decideApproval: vi.fn(),
      answerQuestion: vi.fn(async () => ({
        kind: "question-answered",
        question: {
          ...question,
          status: "answered",
          answer: "Q4",
          settledAt: "2026-10-16T12:06:05.000Z",
        },
      })),
    };
  }

  function renderFolderThread(client: ReturnType<typeof harnessClient>) {
    const tab = {
      id: ids.tab,
      kind: "thread",
      mode: "work",
      threadId: ids.thread,
      title: "Draft brief",
    } as WorkspaceTab;
    return render(
      <WorkspaceView
        {...propsFor(tab)}
        nativeHarnessClient={client as never}
        folderThreads={[
          {
            id: ids.thread,
            projectId: ids.project,
            title: "Draft brief",
            lifecycle: "active",
            providerInstanceId: "00000000-0000-4000-8000-000000000901",
            modelId: "gpt-4",
            version: 1,
            createdAt: "2026-07-26T20:00:00.000Z",
            updatedAt: "2026-07-26T20:00:00.000Z",
          } as never,
        ]}
        folderThreadClient={
          { bootstrap: vi.fn(async () => ({ threads: [] })), execute: vi.fn() } as never
        }
        mode="work"
      />,
    );
  }

  it("reads an opened folder thread's harness session once for the cards above its composer and the notes in it", async () => {
    const client = harnessClient("work", ids.thread, false);
    renderFolderThread(client);
    await waitFor(() => expect(document.querySelector(".composer")).not.toBeNull(), {
      timeout: 5_000,
    });
    await waitFor(() => expect(client.session).toHaveBeenCalled());
    // Give any second reader the same chance to ask before counting.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(client.session).toHaveBeenCalledExactlyOnceWith(ids.thread);
  });

  it("shows a folder thread's own pending question above its composer and answers it there", async () => {
    const client = harnessClient("work", ids.thread);
    renderFolderThread(client);
    const card = await screen.findByRole(
      "region",
      { name: "Provider question" },
      { timeout: 5_000 },
    );
    expectAskAboveComposer(card);
    await userEvent.click(within(card).getByRole("radio", { name: "Q4" }));
    await userEvent.click(within(card).getByRole("button", { name: "Submit" }));
    await waitFor(() =>
      expect(client.answerQuestion).toHaveBeenCalledWith(ids.thread, {
        questionId: question.id,
        answer: "Q4",
      }),
    );
  });

  it("leaves a checkout thread's question to Code's own inline question", async () => {
    const client = harnessClient("code", codeIds.thread);
    render(
      <WorkspaceView
        {...propsFor(codeTab("thread", "Overview"))}
        nativeHarnessClient={client as never}
      />,
    );
    await waitFor(() => expect(client.session).toHaveBeenCalled(), { timeout: 5_000 });
    expect(screen.queryByRole("region", { name: "Provider question" })).not.toBeInTheDocument();
  });
});

describe("WorkspaceView's offer about a Project that is not open here", () => {
  it("is said in an existing thread's pill, which can be dismissed", async () => {
    const base = propsFor(codeTab("thread", "Overview"));
    const onDismiss = vi.fn();
    render(
      <WorkspaceView
        {...base}
        crossContextOffer={{
          message: "That Project belongs to a different window.",
          canOpenInNewWindow: false,
        }}
        onDismissCrossContextOffer={onDismiss}
      />,
    );
    await waitFor(() => expect(document.querySelector(".composer")).not.toBeNull());
    expect(noticePill()).toHaveTextContent(
      "That Project is not open here. That Project belongs to a different window.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});

describe("WorkspaceView cross-Project notice without a composer", () => {
  it("draws the notice in the window's notice stack, with Open in new window and Dismiss", () => {
    const stack = document.createElement("div");
    stack.className = "toast-stack";
    document.body.append(stack);
    try {
      const base = propsFor(codeTab("thread", "Overview"));
      const onDismiss = vi.fn();
      const onOpen = vi.fn();
      // No active pane means no composer to stand beside.
      const noPane = "ffffffff-ffff-4fff-8fff-ffffffffffff" as never;
      render(
        <WindowNoticeStackContext value={stack}>
          <WorkspaceView
            {...base}
            crossContextOffer={{
              message: "That Project belongs to a different window.",
              canOpenInNewWindow: true,
            }}
            workspace={{
              ...base.workspace,
              activePaneIds: { chat: noPane, work: noPane, code: noPane },
            }}
            onDismissCrossContextOffer={onDismiss}
            onOpenCrossContextInNewWindow={onOpen}
          />
        </WindowNoticeStackContext>,
      );
      const notice = within(stack).getByText("That Project belongs to a different window.");
      expect(notice.closest(".toast")).not.toBeNull();
      fireEvent.click(within(stack).getByRole("button", { name: "Open in new window" }));
      expect(onOpen).toHaveBeenCalledOnce();
      fireEvent.click(within(stack).getByRole("button", { name: "Dismiss notification" }));
      expect(onDismiss).toHaveBeenCalledOnce();
    } finally {
      stack.remove();
    }
  });
});

describe("WorkspaceView cross-Project notice beside a pane with no composer", () => {
  it("draws the notice in the window's notice stack when the active pane is a Browser tab", () => {
    const stack = document.createElement("div");
    stack.className = "toast-stack";
    document.body.append(stack);
    try {
      const base = propsFor(codeTab("browser", "Browser"));
      render(
        <WindowNoticeStackContext value={stack}>
          <WorkspaceView
            {...base}
            crossContextOffer={{
              message: "That Project belongs to a different window.",
              canOpenInNewWindow: true,
            }}
            onOpenCrossContextInNewWindow={vi.fn()}
          />
        </WindowNoticeStackContext>,
      );

      expect(within(stack).getByText("That Project belongs to a different window.")).toBeVisible();
      // It leaves this window, so it draws the leave-arrow.
      expect(within(stack).getByRole("button", { name: "Open in new window" })).toHaveTextContent(
        "↗",
      );
    } finally {
      stack.remove();
    }
  });
});

describe("WorkspaceView checkout draft integrations", () => {
  it("threads the GitHub onboarding clients into the checkout draft composer", async () => {
    const tab = {
      id: ids.tab,
      kind: "draft-thread",
      mode: "code",
      title: "New thread",
    } as WorkspaceTab;
    const githubClient = {
      authenticationSnapshot: vi.fn(),
      executeAuthenticationCommand: vi.fn(),
      readCatalogue: vi.fn(),
      recordRecentRepository: vi.fn(),
    } as never;
    const githubCloneClient = {
      execute: vi.fn(),
      listOperations: vi.fn(),
    } as never;
    render(
      <WorkspaceView
        {...propsFor(tab)}
        githubClient={githubClient}
        githubCloneClient={githubCloneClient}
        onCreateProject={vi.fn(async () => undefined)}
      />,
    );
    // GitHub lives inside the Project menu as a way to make a new Project.
    fireEvent.click(await screen.findByRole("button", { name: "Project: Choose a Project" }));
    expect(
      await screen.findByRole("option", { name: "Add Project from GitHub repository…" }),
    ).toBeVisible();
  });
});

describe("WorkspaceView preview tab", () => {
  it.each([
    { targetKind: "file", displayName: "brief" },
    { targetKind: "file", displayName: "brief.bin" },
    { targetKind: "attachment", displayName: "brief.pdf" },
  ] as const)(
    "rechecks only local files on folder removal for a $targetKind named $displayName",
    async ({ targetKind, displayName }) => {
      const base = buildManifest({ kind: "pdf", displayName, bounds: { pages: 1 } });
      const target = { ...base.target, kind: targetKind };
      const props = propsFor({
        ...target,
        id: decodeWorkspaceTabId(ids.tab),
        kind: "preview",
        mode: "code",
        title: displayName,
        targetKind,
      });
      const page = buildChunk({
        kind: "pdf",
        sequence: 0,
        descriptor: { kind: "pdf", page: 1 },
        payload: { kind: "pdf", pageText: "Approved brief" },
        isFinal: true,
      });
      const previewClient = {
        open: vi
          .fn()
          .mockResolvedValueOnce({ kind: "limited-fidelity", manifest: { ...base, target } })
          .mockResolvedValue({ kind: "unauthorized", targetId: target.targetId }),
        readChunks: vi.fn().mockResolvedValue({ kind: "chunks", chunks: [page] }),
        cancel: vi.fn(),
        handoff: vi.fn(),
        refresh: vi.fn(),
      };
      const main = { id: `folder_${"a".repeat(64)}`, label: "Main", kind: "main" };
      const extra = { id: `folder_${"b".repeat(64)}`, label: "Briefs", kind: "extra" };
      const project = decodeProjectSummary({
        ...codeProject("active"),
        id: target.projectId,
        bindingRevisionId: "00000000-0000-4000-8000-000000000003",
        workingFolders: [main, extra],
      });
      const view = (current: ProjectSummary) => (
        <WorkspaceView {...props} projects={[current]} previewClient={previewClient} />
      );
      const { rerender } = render(view(project));
      const visiblePage = await screen.findByRole("document", undefined, { timeout: 5_000 });
      expect(visiblePage).toHaveTextContent("Approved brief");
      const renamed = { ...project, name: "Renamed" };
      rerender(view(renamed));
      expect(visiblePage).toBeInTheDocument();
      expect(previewClient.open).toHaveBeenCalledOnce();

      rerender(view(decodeProjectSummary({ ...renamed, workingFolders: [main] })));
      if (targetKind === "attachment") {
        expect(visiblePage).toBeInTheDocument();
        expect(previewClient.open).toHaveBeenCalledOnce();
      } else {
        expect(visiblePage).not.toBeInTheDocument();
        expect(await screen.findByRole("alert")).toHaveTextContent("You do not have access");
        expect(previewClient.open).toHaveBeenCalledTimes(2);
      }
    },
  );

  it("renders a persistent preview tab through the existing preview shell", async () => {
    const previewTab: WorkspaceTab = {
      id: ids.tab,
      kind: "preview",
      mode: "work",
      title: "report.pdf",
      targetId: "11111111-2222-4333-8444-555555555555",
      projectId: "00000000-0000-4000-8000-000000000899",
      hostId: "22222222-3333-4444-8555-666666666666",
      targetKind: "file",
      opaqueRef: "opaque-token",
      displayName: "report.pdf",
    } as WorkspaceTab;
    const base = propsFor(previewTab);
    const open = vi.fn(async () => ({ kind: "unauthorized" }));
    const previewClient = {
      open,
      readChunks: vi.fn(async () => ({ kind: "chunks", chunks: [] })),
      cancel: vi.fn(async () => undefined),
    } as never;
    const { rerender } = render(<WorkspaceView {...base} previewClient={previewClient} />);
    // The preview shell renders the display name as the section heading.
    expect(await screen.findByRole("heading", { name: "report.pdf" })).toBeVisible();
    // An unauthorized outcome surfaces an honest access message, never a
    // guessed file body.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have access to this preview.",
    );
    const project = {
      ...codeProject("active"),
      type: "work",
      id: decodeProjectId("00000000-0000-4000-8000-000000000899"),
      bindingRevisionId: "00000000-0000-4000-8000-000000000003",
    } as ProjectSummary;
    rerender(<WorkspaceView {...base} projects={[project]} previewClient={previewClient} />);
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
  });
});

describe("WorkspaceView tab isolation", () => {
  it("does not retain an active Browser context when another Browser tab becomes active", async () => {
    const secondTabId = "10000000-0000-4000-8000-000000000008" as WorkspaceTab["id"];
    const firstThreadId = ids.thread;
    const secondThreadId = "10000000-0000-4000-8000-000000000009";
    const firstTab = {
      kind: "browser",
      id: ids.tab,
      mode: "code",
      title: "Browser A",
      threadId: firstThreadId,
    } as WorkspaceTab;
    const secondTab = {
      kind: "browser",
      id: secondTabId,
      mode: "code",
      title: "Browser B",
      threadId: secondThreadId,
    } as WorkspaceTab;
    const contextId = "60000000-0000-4000-8000-000000000001";
    const browserAutomationClient = {
      inspectThread: vi.fn(async ({ threadId }) =>
        threadId === firstThreadId
          ? {
              status: "running",
              threadId: firstThreadId,
              context: {
                contextId,
                threadId: firstThreadId,
                actionId: "70000000-0000-4000-8000-000000000001",
                correlationId: "80000000-0000-4000-8000-000000000001",
                authority: {
                  hostId: "local",
                  mode: "code",
                  projectId: ids.project,
                  rootId: "40000000-0000-4000-8000-000000000001",
                  providerInstanceId: "50000000-0000-4000-8000-000000000001",
                  extension: { kind: "core" },
                },
                policy: {
                  profileMode: "isolated",
                  allowedOrigins: ["https://example.com"],
                  credentialFieldProtection: true,
                  maxConcurrentTabs: 1,
                  sessionTimeoutMs: 300_000,
                },
                state: "active",
                createdAt: "2026-08-05T18:00:00.000Z",
              },
              evidence: [],
            }
          : { status: "ready", threadId, evidence: [] },
      ),
      releaseThread: vi.fn(async ({ threadId }) => ({ status: "ready", threadId, evidence: [] })),
      inspect: vi.fn(async () => ({
        status: "running",
        threadId: firstThreadId,
        context: {
          contextId,
          threadId: firstThreadId,
          actionId: "70000000-0000-4000-8000-000000000001",
          correlationId: "80000000-0000-4000-8000-000000000001",
          authority: {
            hostId: "local",
            mode: "code",
            projectId: ids.project,
            rootId: "40000000-0000-4000-8000-000000000001",
            providerInstanceId: "50000000-0000-4000-8000-000000000001",
            extension: { kind: "core" },
          },
          policy: {
            profileMode: "isolated",
            allowedOrigins: ["https://example.com"],
            credentialFieldProtection: true,
            maxConcurrentTabs: 1,
            sessionTimeoutMs: 300_000,
          },
          state: "active",
          createdAt: "2026-08-05T18:00:00.000Z",
        },
        evidence: [],
      })),
    } as never;
    const firstProps = propsFor(firstTab);
    const { rerender } = render(
      <WorkspaceView {...firstProps} browserAutomationClient={browserAutomationClient} />,
    );
    expect(
      await screen.findByRole("button", { name: "More Browser actions" }, { timeout: 5_000 }),
    ).toBeVisible();

    const secondProps = propsFor(secondTab);
    const secondLayout = {
      ...(secondProps.layout as Extract<WorkspaceViewProps["layout"], { kind: "pane" }>),
      surface: secondTab,
    };
    rerender(
      <WorkspaceView
        {...secondProps}
        browserAutomationClient={browserAutomationClient as never}
        layout={secondLayout}
        workspace={{
          ...secondProps.workspace,
          layouts: {
            ...secondProps.workspace.layouts,
            code: secondLayout,
          },
        }}
      />,
    );

    expect(screen.getByRole("button", { name: "Start browser" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "More Browser actions" })).not.toBeInTheDocument();
  });

  it("closes a Browser tab locally without waiting for authoritative cleanup", async () => {
    const browserTab = {
      kind: "browser",
      id: ids.tab,
      mode: "code",
      title: "Browser A",
      threadId: ids.thread,
    } as WorkspaceTab;
    const base = propsFor(browserTab);
    const inspectThread = vi.fn(async () => ({
      status: "ready",
      threadId: ids.thread,
      evidence: [],
    }));
    const releaseThread = vi.fn(() => new Promise(() => undefined));
    const browserAutomationClient = { inspectThread, releaseThread } as never;
    render(<WorkspaceView {...base} browserAutomationClient={browserAutomationClient} />);

    await closePaneShowing("Browser A");

    await waitFor(() => expect(releaseThread).toHaveBeenCalledOnce());
    expect(releaseThread).toHaveBeenCalledWith({ threadId: ids.thread });
    expect(base.onClosePane).toHaveBeenCalledWith(ids.pane);
    expect(vi.mocked(base.onClosePane).mock.invocationCallOrder[0]).toBeLessThan(
      releaseThread.mock.invocationCallOrder[0]!,
    );
  });

  it("stops the shell a closing terminal tab owns, and leaves the thread's own terminal running", async () => {
    const terminalId = "b0000000-0000-4000-8000-000000000001";
    const secondary = { ...codeTab("code-terminal", "Terminal 2"), terminalId } as WorkspaceTab;
    const secondaryProps = propsFor(secondary);
    const executeOperation = secondaryProps.checkoutThreadController.client!
      .executeOperation as ReturnType<typeof vi.fn>;
    render(<WorkspaceView {...secondaryProps} />);

    await closePaneShowing("Terminal 2");

    // This tab minted the identity and is the only thing that carries it, so
    // closing it without stopping the shell would strand a running process.
    await waitFor(() =>
      expect(executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "stop-terminal",
          terminalId,
          threadId: codeIds.thread,
          checkoutId: codeIds.checkout,
        }),
      ),
    );

    const sharedProps = propsFor(codeTab("code-terminal", "Terminal"));
    const shared = sharedProps.checkoutThreadController.client!.executeOperation as ReturnType<
      typeof vi.fn
    >;
    render(<WorkspaceView {...sharedProps} />);
    await closePaneShowing("Terminal");

    // A tab with no identity of its own only views the thread's original
    // terminal, which stays reachable from the thread's Terminal surface.
    await waitFor(() => expect(sharedProps.onClosePane).toHaveBeenCalled());
    expect(shared).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "stop-terminal" as const }),
    );
  });

  it("asks before a busy terminal tab closed from a pane's row of tabs stops its shell", async () => {
    const terminalId = "b0000000-0000-4000-8000-000000000009";
    const busy = { ...codeTab("code-terminal", "Terminal 4"), terminalId } as WorkspaceTab;
    const other = {
      ...codeTab("code-git", "Git"),
      id: "d0000000-0000-4000-8000-000000000009",
    } as WorkspaceTab;
    const base = propsFor(busy);
    const executeOperation = base.checkoutThreadController.client!.executeOperation as ReturnType<
      typeof vi.fn
    >;
    const onCloseContentTab = vi.fn();
    publishRunningProgram(String(busy.id), "vim", terminalId);
    render(
      <WorkspaceView
        {...base}
        contentTabs={new Map([[ids.pane, [busy, other]]])}
        onCloseContentTab={onCloseContentTab}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Close vim" }));
    await waitFor(() => expect(busyTerminalPromptSnapshot()?.program).toBe("vim"));
    expect(executeOperation).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "stop-terminal" as const }),
    );
    busyTerminalPromptSnapshot()?.answer(true);

    await waitFor(() => expect(onCloseContentTab).toHaveBeenCalledWith(ids.pane, busy.id));
    expect(executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "stop-terminal", terminalId }),
    );
    expect(runningProgramOf(String(busy.id))).toBeUndefined();
  });

  it("closes without asking when the host says a program the tab still names has ended", async () => {
    const terminalId = "b0000000-0000-4000-8000-000000000010";
    const quiet = { ...codeTab("code-terminal", "Terminal 5"), terminalId } as WorkspaceTab;
    const other = {
      ...codeTab("code-git", "Git"),
      id: "d0000000-0000-4000-8000-000000000010",
    } as WorkspaceTab;
    const base = propsFor(quiet);
    const client = base.checkoutThreadController.client!;
    const executeOperation = client.executeOperation as ReturnType<typeof vi.fn>;
    // The tab heard "vim" before it went behind another; the shell is at its prompt now.
    client.watchTerminal = async function* (_request, signal) {
      yield { terminalId, text: "", replace: true, characters: 0, state: "running" } as never;
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
    };
    const onCloseContentTab = vi.fn();
    publishRunningProgram(String(quiet.id), "vim");
    render(
      <WorkspaceView
        {...base}
        contentTabs={new Map([[ids.pane, [quiet, other]]])}
        onCloseContentTab={onCloseContentTab}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Close vim" }));

    await waitFor(() => expect(onCloseContentTab).toHaveBeenCalledWith(ids.pane, quiet.id));
    expect(busyTerminalPromptSnapshot()).toBeUndefined();
    expect(executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "stop-terminal", terminalId }),
    );
  });

  it("closes the thread's own terminal tab without asking about the thread's shell, which runs on", async () => {
    const own = codeTab("code-terminal", "Terminal");
    const props = propsFor(own);
    // The thread's own shell runs a program and the tab's one split sits at
    // its prompt: the close stops only the split, so it asks nothing.
    const split = "b0000000-0000-4000-8000-0000000000aa";
    writeTerminalSplits(String(own.id), String(codeIds.thread), {
      kind: "split",
      direction: "right",
      first: { kind: "shell", terminalId: String(codeIds.thread) },
      second: { kind: "shell", terminalId: split },
    });
    publishRunningProgram(String(own.id), "npm", String(codeIds.thread));
    render(<WorkspaceView {...props} />);

    // The pane names the program running in the thread's shell.
    await closePaneShowing("npm");

    await waitFor(() => expect(props.onClosePane).toHaveBeenCalled());
    expect(busyTerminalPromptSnapshot()).toBeUndefined();
    expect(runningProgramOf(String(own.id))).toBeUndefined();
    sessionStorage.clear();
  });

  // The tab is the only thing carrying the identity, so if it goes while the
  // shell is still running there is nothing left to retry or stop it with.
  it("keeps a terminal tab when its shell will not stop", async () => {
    const terminalId = "b0000000-0000-4000-8000-000000000002";
    const secondary = { ...codeTab("code-terminal", "Terminal 3"), terminalId } as WorkspaceTab;
    const secondaryProps = propsFor(secondary);
    const executeOperation = secondaryProps.checkoutThreadController.client!
      .executeOperation as ReturnType<typeof vi.fn>;
    executeOperation.mockImplementation(async (command) =>
      command.kind === "stop-terminal"
        ? {
            kind: "operation-failed",
            operationId: command.operationId,
            failure: { category: "failed", message: "The terminal could not be stopped." },
          }
        : gitObservation,
    );
    render(<WorkspaceView {...secondaryProps} />);

    await closePaneShowing("Terminal 3");

    await waitFor(() =>
      expect(executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "stop-terminal" as const }),
      ),
    );
    expect(secondaryProps.onClosePane).not.toHaveBeenCalled();
  });

  // A terminal the host no longer owns has already stopped, so there is nothing
  // left to strand. Keeping the tab open would leave the user unable to close a
  // shell they already ended from inside it.
  it("closes a terminal tab whose shell has already stopped", async () => {
    const terminalId = "b0000000-0000-4000-8000-000000000003";
    const secondary = { ...codeTab("code-terminal", "Terminal 4"), terminalId } as WorkspaceTab;
    const secondaryProps = propsFor(secondary);
    const executeOperation = secondaryProps.checkoutThreadController.client!
      .executeOperation as ReturnType<typeof vi.fn>;
    executeOperation.mockImplementation(async (command) =>
      command.kind === "stop-terminal"
        ? {
            kind: "operation-failed",
            operationId: command.operationId,
            failure: { category: "unavailable", message: "Terminal is unavailable." },
          }
        : gitObservation,
    );
    render(<WorkspaceView {...secondaryProps} />);

    await closePaneShowing("Terminal 4");

    await waitFor(() => expect(secondaryProps.onClosePane).toHaveBeenCalledWith(ids.pane));
  });

  it("closes one local server's tab without releasing the thread's other contexts", async () => {
    // Releasing the thread would stop every context it owns, taking the other
    // local servers' sessions down with this one.
    const contextId = "60000000-0000-4000-8000-000000000002";
    const browserTab = {
      kind: "browser",
      id: ids.tab,
      mode: "code",
      title: "Browser A",
      threadId: ids.thread,
      contextId,
    } as WorkspaceTab;
    const base = propsFor(browserTab);
    const releaseThread = vi.fn(async () => ({ status: "ready", evidence: [] }));
    const stop = vi.fn(async () => ({ status: "ready", evidence: [] }));
    render(
      <WorkspaceView
        {...base}
        browserAutomationClient={
          {
            inspect: vi.fn(async () => ({ status: "ready", threadId: ids.thread, evidence: [] })),
            inspectThread: vi.fn(),
            releaseThread,
            stop,
          } as never
        }
      />,
    );

    await closePaneShowing("Browser A");

    await waitFor(() => expect(stop).toHaveBeenCalledWith({ contextId, threadId: ids.thread }));
    expect(releaseThread).not.toHaveBeenCalled();
  });

  it("still closes a Browser tab locally when best-effort server cleanup is unavailable", async () => {
    const browserTab = {
      kind: "browser",
      id: ids.tab,
      mode: "code",
      title: "Browser A",
      threadId: ids.thread,
    } as WorkspaceTab;
    const base = propsFor(browserTab);
    const releaseThread = vi.fn(async () => {
      throw new Error("offline");
    });
    render(
      <WorkspaceView
        {...base}
        browserAutomationClient={{ inspectThread: vi.fn(), releaseThread } as never}
      />,
    );

    await closePaneShowing("Browser A");

    await waitFor(() => expect(releaseThread).toHaveBeenCalledOnce());
    expect(base.onClosePane).toHaveBeenCalledWith(ids.pane);
  });
});

describe("WorkspaceView Work overview", () => {
  it("keeps quick-start disabled until the exact Project is explicitly available", async () => {
    const projectId = "00000000-0000-4000-8000-000000000901" as never;
    render(
      <WorkspaceView
        {...workProjectPropsFor({
          availability: {
            projectId,
            status: "unavailable",
            reason: "missing",
            observedAt: "2026-07-26T21:00:00.000Z" as ProjectAvailability["observedAt"],
          },
          workMutationClient: undefined,
          workOverviewClient: undefined,
          project: {
            id: projectId,
            type: "work",
            name: "Workspace",
            lifecycle: "active",
            pinned: true,
            rank: "0/1" as ProjectSummary["rank"],
            version: 1 as ProjectSummary["version"],
            createdAt: "2026-07-26T21:00:00.000Z" as ProjectSummary["createdAt"],
            updatedAt: "2026-07-26T21:00:00.000Z" as ProjectSummary["updatedAt"],
            binding: { canonicalRoot: "/Users/example/Workspace" },
            bindingRevisionId: "30000000-0000-4000-8000-000000000901" as never,
          },
          promotionReload: async () => undefined,
        })}
        availabilityByProject={new Map()}
        canCreateFolderThread
        onCreateFolderThread={vi.fn(async () => true)}
      />,
    );

    const composer = await screen.findByRole("region", { name: "Project quick start" });
    expect(within(composer).getByRole("textbox", { name: "Start a new thread" })).toBeDisabled();
  });

  it("creates from the exact Project tab instead of ambient active Project state", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-4000-8000-000000000901" as never;
    const onCreateFolderThread = vi.fn(async () => true);
    render(
      <WorkspaceView
        {...workProjectPropsFor({
          availability: {
            projectId,
            status: "available",
            observedAt: "2026-07-26T21:00:00.000Z" as ProjectAvailability["observedAt"],
          },
          workMutationClient: undefined,
          workOverviewClient: undefined,
          project: {
            id: projectId,
            type: "work",
            name: "Workspace",
            lifecycle: "active",
            pinned: true,
            rank: "0/1" as ProjectSummary["rank"],
            version: 1 as ProjectSummary["version"],
            createdAt: "2026-07-26T21:00:00.000Z" as ProjectSummary["createdAt"],
            updatedAt: "2026-07-26T21:00:00.000Z" as ProjectSummary["updatedAt"],
            binding: { canonicalRoot: "/Users/example/Workspace" },
            bindingRevisionId: "30000000-0000-4000-8000-000000000901" as never,
          },
          promotionReload: async () => undefined,
        })}
        canCreateFolderThread
        onCreateFolderThread={onCreateFolderThread}
      />,
    );

    const composer = await screen.findByRole("region", { name: "Project quick start" });
    await user.type(
      within(composer).getByRole("textbox", { name: "Start a new thread" }),
      "Prepare the brief",
    );
    await user.click(within(composer).getByRole("button", { name: "Start thread" }));

    await waitFor(() => {
      expect(onCreateFolderThread).toHaveBeenCalledWith(projectId, "Prepare the brief");
    });
  });

  it("reloads overview and promotion after creating a starter artifact", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-4000-8000-000000000901" as never;
    const load = vi
      .fn()
      .mockResolvedValueOnce({
        projectId,
        filesAndArtifacts: [],
        workflowsAndThreads: [],
        approvals: [],
        versions: [],
        validation: [],
        exports: [],
      })
      .mockResolvedValueOnce({
        projectId,
        filesAndArtifacts: [{ id: "artifact-1", label: "notes.md", detail: "markdown" }],
        workflowsAndThreads: [],
        approvals: [],
        versions: [],
        validation: [],
        exports: [],
      });
    const mutate = vi.fn(async () => ({
      requestId: "33333333-3333-4333-8333-333333333333",
      outcome: {
        kind: "created" as const,
        artifact: {
          artifactId: "11111111-1111-4111-8111-111111111111",
          projectId,
          format: "markdown" as const,
          artifactRef: "opaque-artifact-token-1",
          displayName: "notes.md",
          createdAt: "2026-07-26T21:00:00.000Z",
        },
        version: {
          versionId: "22222222-2222-4222-8222-222222222222",
          artifactId: "11111111-1111-4111-8111-111111111111",
          projectId,
          format: "markdown" as const,
          sourceVersion: {
            contentSha256: "0".repeat(64),
            byteSize: 12,
            observedAt: "2026-07-26T21:00:00.000Z",
          },
          createdBy: {
            kind: "local-user" as const,
            actorId: "44444444-4444-4444-8444-444444444444",
          },
          createdAt: "2026-07-26T21:00:00.000Z",
          sequence: 1,
        },
        previewTarget: {
          targetId: "55555555-5555-4555-8555-555555555555",
          projectId,
          hostId: "66666666-6666-4666-8666-666666666666",
          kind: "artifact-version" as const,
          opaqueRef: "opaque-artifact-token-1",
          displayName: "notes.md",
        },
      },
    }));
    const promotionReload = vi.fn(async () => undefined);

    render(
      <WorkspaceView
        {...workProjectPropsFor({
          availability: {
            projectId,
            status: "available",
            observedAt: "2026-07-26T21:00:00.000Z" as ProjectAvailability["observedAt"],
          },
          workMutationClient: { mutate } as never,
          workOverviewClient: { load } as never,
          project: {
            id: projectId,
            type: "work",
            name: "Workspace",
            lifecycle: "active",
            pinned: true,
            rank: "0/1" as ProjectSummary["rank"],
            version: 1 as ProjectSummary["version"],
            createdAt: "2026-07-26T21:00:00.000Z" as ProjectSummary["createdAt"],
            updatedAt: "2026-07-26T21:00:00.000Z" as ProjectSummary["updatedAt"],
            binding: { canonicalRoot: "/Users/example/Workspace" },
            bindingRevisionId: "30000000-0000-4000-8000-000000000901" as never,
          },
          promotionReload,
        })}
      />,
    );

    const composer = await screen.findByRole("region", { name: "Starter note" });
    await user.type(
      within(composer).getByRole("textbox", { name: "Starter artifact content" }),
      "# Notes",
    );
    await user.click(within(composer).getByRole("button", { name: "Create starter artifact" }));

    await waitFor(() => {
      expect(mutate).toHaveBeenCalledWith({
        kind: "create-artifact",
        requestId: expect.any(String),
        projectId,
        format: "markdown",
        displayName: "notes.md",
        content: "# Notes",
      });
      expect(load).toHaveBeenCalledTimes(2);
      expect(promotionReload).toHaveBeenCalledOnce();
    });
  });

  it("reloads promotion when the overview finishes loading with an artifact", async () => {
    const projectId = "00000000-0000-4000-8000-000000000901" as never;
    const promotionReload = vi.fn(async () => undefined);
    const load = vi.fn(async () => ({
      projectId,
      filesAndArtifacts: [{ id: "artifact-1", label: "notes.md", detail: "markdown" }],
      workflowsAndThreads: [],
      approvals: [],
      versions: [],
      validation: [],
      exports: [],
    }));

    render(
      <WorkspaceView
        {...workProjectPropsFor({
          availability: {
            projectId,
            status: "available",
            observedAt: "2026-07-26T21:00:00.000Z" as ProjectAvailability["observedAt"],
          },
          workMutationClient: undefined,
          workOverviewClient: { load } as never,
          project: {
            id: projectId,
            type: "work",
            name: "Workspace",
            lifecycle: "active",
            pinned: true,
            rank: "0/1" as ProjectSummary["rank"],
            version: 1 as ProjectSummary["version"],
            createdAt: "2026-07-26T21:00:00.000Z" as ProjectSummary["createdAt"],
            updatedAt: "2026-07-26T21:00:00.000Z" as ProjectSummary["updatedAt"],
            binding: { canonicalRoot: "/Users/example/Workspace" },
            bindingRevisionId: "30000000-0000-4000-8000-000000000901" as never,
          },
          promotionReload,
        })}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("notes.md")).toBeVisible();
      expect(promotionReload).toHaveBeenCalledOnce();
    });
  });
});

describe("WorkspaceView folder thread tab", () => {
  it("renders a functional folder thread workspace composer", async () => {
    const mutate = vi.fn().mockResolvedValue({
      outcome: {
        kind: "created",
        artifact: {
          displayName: "ship-the-preview.md",
        },
      },
    });
    const threadClient = {
      bootstrap: vi.fn().mockResolvedValue({
        threads: [
          {
            id: ids.thread,
            projectId: ids.project,
            title: "Draft brief",
            lifecycle: "active",
            providerInstanceId: "00000000-0000-4000-8000-000000000901",
            modelId: "gpt-4",
            version: 1,
            createdAt: "2026-07-26T20:00:00.000Z",
            updatedAt: "2026-07-26T20:00:00.000Z",
          },
        ],
      }),
      execute: vi.fn(),
    };

    const project = {
      id: ids.project,
      type: "work",
      name: "Knowledge Base",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: "2026-07-26T20:00:00.000Z",
      updatedAt: "2026-07-26T20:00:00.000Z",
      binding: { canonicalRoot: "/Users/example/Documents/work-root" },
      bindingHistory: [],
    } as unknown as ProjectSummary;

    render(
      <WorkspaceView
        {...propsFor({
          id: ids.tab as never,
          kind: "thread",
          mode: "work",
          threadId: ids.thread as never,
          title: "Draft brief",
        })}
        workMutationClient={{ mutate } as never}
        folderThreadClient={threadClient as never}
        projects={[project]}
      />,
    );

    expect(await screen.findByRole("heading", { name: "Draft brief" })).toBeVisible();
    expect(await screen.findByRole("region", { name: "Environment details" })).toBeVisible();
    expect(screen.getByText(/Knowledge Base · work-root/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Open Environment" })).not.toBeInTheDocument();
    const composer = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(composer, "Ship the preview");
    await userEvent.click(screen.getByRole("button", { name: "Create artifact" }));
    await waitFor(() => {
      expect(mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "create-artifact",
          projectId: ids.project,
          format: "markdown",
          displayName: "ship-the-preview.md",
          content: "Ship the preview",
        }),
      );
    });
  });

  it("defers Work Browser probes until the transcript is display-ready", async () => {
    const thread = {
      id: ids.thread,
      projectId: ids.project,
      title: "Draft brief",
      lifecycle: "active",
      providerInstanceId: "00000000-0000-4000-8000-000000000901",
      modelId: "gpt-4",
      version: 1,
      createdAt: "2026-07-26T20:00:00.000Z",
      updatedAt: "2026-07-26T20:00:00.000Z",
    } as never;
    let resolveTranscript: (value: {
      readonly threadId: typeof ids.thread;
      readonly turns: [];
      readonly liveCursor: 0;
    }) => void = () => undefined;
    const transcript = new Promise<{
      readonly threadId: typeof ids.thread;
      readonly turns: [];
      readonly liveCursor: 0;
    }>((resolve) => {
      resolveTranscript = resolve;
    });
    const browserAutomationClient = {
      inspectThread: vi.fn(async () => ({
        status: "ready",
        threadId: ids.thread,
        evidence: [],
      })),
    };
    const bootstrap = vi.fn(async () => ({ threads: [thread] }));

    render(
      <WorkspaceView
        {...propsFor({
          id: ids.tab as never,
          kind: "thread",
          mode: "work",
          threadId: ids.thread as never,
          title: "Draft brief",
        })}
        browserAutomationClient={browserAutomationClient as never}
        mode="work"
        folderThreadClient={{ bootstrap } as never}
        folderThreads={[thread]}
        folderTurnClient={{ transcript: vi.fn(() => transcript) } as never}
      />,
    );

    expect(await screen.findByRole("heading", { name: "Draft brief" })).toBeVisible();
    expect(browserAutomationClient.inspectThread).not.toHaveBeenCalled();

    resolveTranscript({ threadId: ids.thread, turns: [], liveCursor: 0 });
    await waitFor(() => expect(browserAutomationClient.inspectThread).toHaveBeenCalledOnce());
    expect(bootstrap).not.toHaveBeenCalled();
  });

  it("renders a live Browser picture-in-picture card on a folder thread only while its Browser tab is hidden", async () => {
    const thread = {
      id: ids.thread,
      projectId: ids.project,
      title: "Research brief",
      lifecycle: "active",
      providerInstanceId: "00000000-0000-4000-8000-000000000901",
      modelId: "gpt-4",
      version: 1,
      createdAt: "2026-07-26T20:00:00.000Z",
      updatedAt: "2026-07-26T20:00:00.000Z",
    } as never;
    const inspectThread = vi.fn(async () => ({
      status: "running",
      threadId: ids.thread,
      context: {
        contextId: "30000000-0000-4000-8000-000000000010",
        threadId: ids.thread,
        policy: {},
        state: "active",
      },
      observation: {
        title: "Work docs",
        url: "https://work.example.com",
        screenshotDataUrl: "data:image/jpeg;base64,AQID",
        stale: false,
      },
      evidence: [],
    }));
    const workProps = {
      ...propsFor({
        id: ids.tab as never,
        kind: "thread",
        mode: "work",
        threadId: ids.thread as never,
        title: "Research brief",
      }),
      browserAutomationClient: { inspectThread } as never,
      mode: "work" as const,
      folderThreadClient: { bootstrap: vi.fn(async () => ({ threads: [thread] })) } as never,
      folderThreads: [thread],
      folderTurnClient: {
        transcript: vi.fn(async () => ({ threadId: ids.thread, turns: [], liveCursor: 0 })),
      } as never,
    };

    const { rerender } = render(<WorkspaceView {...workProps} />);

    const preview = await screen.findByRole("group", { name: "Browser preview" });
    expect(preview).toBeVisible();
    expect(within(preview).getByText("Work docs")).toBeVisible();

    rerender(<WorkspaceView {...workProps} browserToolThreadId={String(ids.thread)} />);
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Browser preview" })).toBeNull(),
    );
    expect(inspectThread).toHaveBeenLastCalledWith(
      { threadId: ids.thread, freshPicture: false },
      expect.any(AbortSignal),
    );
  });
});

describe("WorkspaceView Chat surfaces", () => {
  it("loads a Side Chat tab without opening an ordinary thread when access is unavailable", async () => {
    const tab = decodeWorkspaceTab({
      id: ids.tab,
      kind: "side-chat",
      mode: "code",
      title: "Side Chat about Composition",
      sourceThreadId: ids.thread,
    });
    const { projectWindowCapability: _capability, ...props } = propsFor(tab);
    render(<WorkspaceView {...props} />);
    // Only the tab's lazy module is needed for the unavailable state.
    await act(async () => {
      await import("../folderless/SideChatWorkspaceTab");
    });

    expect(await screen.findByText("Side Chat is not available on this computer.")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Thread conversation" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Thread workspace" })).not.toBeInTheDocument();
  });

  it("mounts Chat quick start in the existing Project workspace tab", async () => {
    const project = {
      id: "00000000-0000-4000-8000-000000000912",
      type: "chat",
      name: "Launch planning",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as never as ProjectSummary;
    const tab = {
      id: ids.tab,
      kind: "project",
      mode: "chat",
      title: project.name,
      projectId: project.id,
    } as WorkspaceTab;
    const onCreateMemoryProjectThread = vi.fn(async () => false);
    const base = propsFor(tab);
    render(
      <WorkspaceView
        {...base}
        folderlessThreadController={
          {
            ...base.folderlessThreadController,
            bootstrap: { threads: [] },
            status: "ready",
          } as never
        }
        mode="chat"
        onCreateMemoryProjectThread={onCreateMemoryProjectThread}
        projects={[project]}
        workspace={{
          ...base.workspace,
          activeMode: "chat",
          contextByMode: {
            ...base.workspace.contextByMode,
            chat: { host: "local" as never, mode: "chat", projectId: project.id, boundRoot: null },
          },
        }}
      />,
    );

    const quickStart = await screen.findByRole("region", { name: "Project quick start" });
    fireEvent.change(within(quickStart).getByRole("textbox", { name: "Start a new thread" }), {
      target: { value: "Prepare launch brief" },
    });
    fireEvent.click(within(quickStart).getByRole("button", { name: "Start thread" }));

    await waitFor(() =>
      expect(onCreateMemoryProjectThread).toHaveBeenCalledWith(
        project.id,
        "Prepare launch brief",
        undefined,
      ),
    );
  });

  it("discards a memory Project overview draft when that surface is replaced", async () => {
    const drafts = createNewTaskDrafts();
    const projectId = "00000000-0000-4000-8000-000000000918";
    drafts.write(`thread.text:overview:${projectId}`, "Abandoned brief");
    const project = {
      id: projectId,
      type: "chat",
      name: "Launch planning",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as never as ProjectSummary;
    const tab = {
      id: ids.tab,
      kind: "project",
      mode: "chat",
      title: project.name,
      projectId: project.id,
    } as WorkspaceTab;
    const base = propsFor(tab);
    const view = (surface: WorkspaceTab, workspaceVersion: number) => {
      const layout = {
        kind: "pane" as const,
        nodeId: ids.node,
        paneId: ids.pane,
        surface,
      };
      return (
        <NewTaskDraftsContext.Provider value={drafts}>
          <WorkspaceView
            {...base}
            folderlessThreadController={
              {
                ...base.folderlessThreadController,
                bootstrap: { threads: [] },
                status: "ready",
              } as never
            }
            layout={layout as never}
            mode="chat"
            projects={[project]}
            workspace={{
              ...base.workspace,
              activeMode: "chat",
              layouts: { chat: layout, work: layout, code: layout },
              contextByMode: {
                ...base.workspace.contextByMode,
                chat: {
                  host: "local" as never,
                  mode: "chat",
                  projectId: project.id,
                  boundRoot: null,
                },
              },
            }}
            workspaceVersion={workspaceVersion as never}
          />
        </NewTaskDraftsContext.Provider>
      );
    };

    const rendered = render(view(tab, 1));
    expect(await screen.findByRole("region", { name: "Project quick start" })).toBeVisible();
    expect(drafts.read(`thread.text:overview:${projectId}`)).toBe("Abandoned brief");

    rendered.rerender(
      view(
        {
          id: ids.tab,
          kind: "welcome",
          mode: "chat",
          title: "Welcome to Chat",
        } as WorkspaceTab,
        2,
      ),
    );

    expect(drafts.read(`thread.text:overview:${projectId}`)).toBe("");
  });

  it("keeps a memory Project overview draft when a replace rolls back", async () => {
    const drafts = createNewTaskDrafts();
    const projectId = "00000000-0000-4000-8000-000000000919";
    drafts.write(`thread.text:overview:${projectId}`, "Keep this brief");
    const project = {
      id: projectId,
      type: "chat",
      name: "Launch planning",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as never as ProjectSummary;
    const tab = {
      id: ids.tab,
      kind: "project",
      mode: "chat",
      title: project.name,
      projectId: project.id,
    } as WorkspaceTab;
    const welcome = {
      id: ids.tab,
      kind: "welcome",
      mode: "chat",
      title: "Welcome to Chat",
    } as WorkspaceTab;
    const base = propsFor(tab);
    const view = (surface: WorkspaceTab, workspaceVersion: number) => {
      const layout = {
        kind: "pane" as const,
        nodeId: ids.node,
        paneId: ids.pane,
        surface,
      };
      return (
        <NewTaskDraftsContext.Provider value={drafts}>
          <WorkspaceView
            {...base}
            folderlessThreadController={
              {
                ...base.folderlessThreadController,
                bootstrap: { threads: [] },
                status: "ready",
              } as never
            }
            layout={layout as never}
            mode="chat"
            projects={[project]}
            workspace={{
              ...base.workspace,
              activeMode: "chat",
              layouts: { chat: layout, work: layout, code: layout },
              contextByMode: {
                ...base.workspace.contextByMode,
                chat: {
                  host: "local" as never,
                  mode: "chat",
                  projectId: project.id,
                  boundRoot: null,
                },
              },
            }}
            workspaceVersion={workspaceVersion as never}
          />
        </NewTaskDraftsContext.Provider>
      );
    };

    const rendered = render(view(tab, 1));
    expect(await screen.findByRole("region", { name: "Project quick start" })).toBeVisible();

    rendered.rerender(view(welcome, 1));
    expect(drafts.read(`thread.text:overview:${projectId}`)).toBe("Keep this brief");

    rendered.rerender(view(tab, 1));
    expect(drafts.read(`thread.text:overview:${projectId}`)).toBe("Keep this brief");
  });

  it("keeps a memory Project overview draft when another pane still shows that Project", async () => {
    const drafts = createNewTaskDrafts();
    const projectId = "00000000-0000-4000-8000-000000000920";
    drafts.write(`thread.text:overview:${projectId}`, "Shared brief");
    const project = {
      id: projectId,
      type: "chat",
      name: "Launch planning",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as never as ProjectSummary;
    const leftTab = {
      id: ids.tab,
      kind: "project",
      mode: "chat",
      title: "Launch planning",
      projectId: project.id,
    } as WorkspaceTab;
    const rightTab = {
      id: decodeWorkspaceTabId(codeIds.thread),
      kind: "project",
      mode: "chat",
      title: "Launch planning copy",
      projectId: project.id,
    } as WorkspaceTab;
    const otherPane = "10000000-0000-4000-8000-000000000034";
    const base = propsFor(leftTab);
    const split = {
      kind: "split",
      nodeId: "10000000-0000-4000-8000-000000000035",
      orientation: "horizontal",
      ratio: 0.5,
      first: base.layout,
      second: {
        kind: "pane",
        nodeId: "10000000-0000-4000-8000-000000000036",
        paneId: otherPane,
        surface: rightTab,
      },
    } as never as WorkspaceViewProps["layout"];
    const idle = {
      kind: "pane" as const,
      nodeId: decodeLayoutNodeId("10000000-0000-4000-8000-000000000040"),
      paneId: decodePaneId("10000000-0000-4000-8000-000000000041"),
      surface: {
        id: decodeWorkspaceTabId("10000000-0000-4000-8000-000000000042"),
        kind: "welcome" as const,
        mode: "work" as const,
        title: "Welcome to Work",
      },
    };
    render(
      <NewTaskDraftsContext.Provider value={drafts}>
        <WorkspaceView
          {...base}
          folderlessThreadController={
            {
              ...base.folderlessThreadController,
              bootstrap: { threads: [] },
              status: "ready",
            } as never
          }
          layout={split}
          mode="chat"
          projects={[project]}
          workspace={{
            ...base.workspace,
            activeMode: "chat",
            layouts: { chat: split, work: idle, code: idle },
            contextByMode: {
              ...base.workspace.contextByMode,
              chat: {
                host: "local" as never,
                mode: "chat",
                projectId: project.id,
                boundRoot: null,
              },
            },
          }}
        />
      </NewTaskDraftsContext.Provider>,
    );

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Launch planning" }),
    ).toBeVisible();
    await closePaneShowing("Launch planning");
    expect(base.onClosePane).toHaveBeenCalledWith(ids.pane);
    expect(drafts.read(`thread.text:overview:${projectId}`)).toBe("Shared brief");
  });

  it("discards a memory Project overview draft when its last pane closes", async () => {
    const drafts = createNewTaskDrafts();
    const projectId = "00000000-0000-4000-8000-000000000921";
    drafts.write(`thread.text:overview:${projectId}`, "Last overview");
    const project = {
      id: projectId,
      type: "chat",
      name: "Solo planning",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as never as ProjectSummary;
    const tab = {
      id: ids.tab,
      kind: "project",
      mode: "chat",
      title: "Solo planning",
      projectId: project.id,
    } as WorkspaceTab;
    const welcome = {
      id: decodeWorkspaceTabId(codeIds.thread),
      kind: "welcome",
      mode: "chat",
      title: "Welcome to Chat",
    } as WorkspaceTab;
    const otherPane = "10000000-0000-4000-8000-000000000037";
    const base = propsFor(tab);
    const split = {
      kind: "split",
      nodeId: "10000000-0000-4000-8000-000000000038",
      orientation: "horizontal",
      ratio: 0.5,
      first: base.layout,
      second: {
        kind: "pane",
        nodeId: "10000000-0000-4000-8000-000000000039",
        paneId: otherPane,
        surface: welcome,
      },
    } as never as WorkspaceViewProps["layout"];
    const idle = {
      kind: "pane" as const,
      nodeId: decodeLayoutNodeId("10000000-0000-4000-8000-000000000043"),
      paneId: decodePaneId("10000000-0000-4000-8000-000000000044"),
      surface: {
        id: decodeWorkspaceTabId("10000000-0000-4000-8000-000000000045"),
        kind: "welcome" as const,
        mode: "work" as const,
        title: "Welcome to Work",
      },
    };
    render(
      <NewTaskDraftsContext.Provider value={drafts}>
        <WorkspaceView
          {...base}
          folderlessThreadController={
            {
              ...base.folderlessThreadController,
              bootstrap: { threads: [] },
              status: "ready",
            } as never
          }
          layout={split}
          mode="chat"
          projects={[project]}
          workspace={{
            ...base.workspace,
            activeMode: "chat",
            layouts: { chat: split, work: idle, code: idle },
            contextByMode: {
              ...base.workspace.contextByMode,
              chat: {
                host: "local" as never,
                mode: "chat",
                projectId: project.id,
                boundRoot: null,
              },
            },
          }}
        />
      </NewTaskDraftsContext.Provider>,
    );

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Solo planning" }),
    ).toBeVisible();
    await closePaneShowing("Solo planning");
    expect(base.onClosePane).toHaveBeenCalledWith(ids.pane);
    expect(drafts.read(`thread.text:overview:${projectId}`)).toBe("");
  });

  it("disables memory Project quick start for an archived Project", async () => {
    const project = {
      id: "00000000-0000-4000-8000-000000000913",
      type: "chat",
      name: "Archived planning",
      lifecycle: "archived",
      pinned: false,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as never as ProjectSummary;
    const tab = {
      id: ids.tab,
      kind: "project",
      mode: "chat",
      title: project.name,
      projectId: project.id,
    } as WorkspaceTab;
    const base = propsFor(tab);
    render(
      <WorkspaceView
        {...base}
        folderlessThreadController={
          {
            ...base.folderlessThreadController,
            bootstrap: { threads: [] },
            status: "ready",
          } as never
        }
        mode="chat"
        onCreateMemoryProjectThread={vi.fn(async () => true)}
        projects={[project]}
      />,
    );

    const quickStart = await screen.findByRole("region", { name: "Project quick start" });
    expect(within(quickStart).getByRole("textbox", { name: "Start a new thread" })).toBeDisabled();
    expect(within(quickStart).getByRole("button", { name: "Start thread" })).toBeDisabled();
  });

  it("lists none of Chat's threads on Chat's start", async () => {
    const project = {
      id: "00000000-0000-4000-8000-000000000917",
      type: "chat",
      name: "Launch planning",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as never as ProjectSummary;
    const archived = {
      id: "00000000-0000-4000-8000-000000000919",
      projectId: project.id,
      title: "Hide archived",
      lifecycle: "archived",
    };
    const deleted = {
      id: "00000000-0000-4000-8000-000000000920",
      projectId: project.id,
      title: "Hide deleted",
      lifecycle: "deleted",
    };
    const tab: WorkspaceTab = {
      id: decodeWorkspaceTabId(ids.tab),
      kind: "welcome",
      mode: "chat",
      title: "New Chat",
    };
    render(
      <WorkspaceView
        {...propsFor(tab)}
        folderlessThreadController={
          {
            ...propsFor(tab).folderlessThreadController,
            bootstrap: { threads: [archived, deleted] },
            status: "ready",
          } as never
        }
        mode="chat"
        onOpenFolderlessThread={vi.fn()}
        projects={[project]}
      />,
    );
    expect(await screen.findByRole("textbox", { name: "First message" })).toBeVisible();
    for (const title of ["Hide archived", "Hide deleted"]) {
      expect(screen.queryByRole("button", { name: title })).not.toBeInTheDocument();
    }
  });

  it("routes bounded Chat Overview sections to the Project thread hierarchy", async () => {
    const project = {
      id: "00000000-0000-4000-8000-000000000916",
      type: "chat",
      name: "Long-running planning",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as never as ProjectSummary;
    const threads = Array.from({ length: 10 }, (_, index) => ({
      id: `00000000-0000-4000-8000-0000000009${index + 20}`,
      projectId: project.id,
      title: `Planning ${index + 1}`,
    }));
    const tab = {
      id: ids.tab,
      kind: "project",
      mode: "chat",
      title: project.name,
      projectId: project.id,
    } as WorkspaceTab;
    const base = propsFor(tab);
    const onViewAllMemoryProjectThreads = vi.fn();
    render(
      <WorkspaceView
        {...base}
        folderlessThreadClient={
          {
            thread: vi.fn(async (threadId: string) => ({
              thread: threads.find((candidate) => candidate.id === threadId),
              attachments: [],
              workItems: [],
            })),
          } as never
        }
        folderlessThreadController={
          { ...base.folderlessThreadController, bootstrap: { threads }, status: "ready" } as never
        }
        mode="chat"
        onViewAllMemoryProjectThreads={onViewAllMemoryProjectThreads}
        projects={[project]}
      />,
    );

    fireEvent.click(
      (await screen.findAllByRole("button", { name: "View all Project threads" }))[0]!,
    );
    expect(onViewAllMemoryProjectThreads).toHaveBeenCalledWith(project.id);
  });

  it("does not expose a Project-thread route for an archived memory Project", async () => {
    const project = {
      id: "00000000-0000-4000-8000-000000000917",
      type: "chat",
      name: "Archived planning",
      lifecycle: "archived",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as never as ProjectSummary;
    const threads = Array.from({ length: 10 }, (_, index) => ({
      id: `00000000-0000-4000-8000-0000000009${index + 40}`,
      projectId: project.id,
      title: `Archived planning ${index + 1}`,
    }));
    const tab = {
      id: ids.tab,
      kind: "project",
      mode: "chat",
      title: project.name,
      projectId: project.id,
    } as WorkspaceTab;
    const base = propsFor(tab);
    render(
      <WorkspaceView
        {...base}
        folderlessThreadClient={
          { thread: vi.fn(async () => ({ attachments: [], workItems: [] })) } as never
        }
        folderlessThreadController={
          { ...base.folderlessThreadController, bootstrap: { threads }, status: "ready" } as never
        }
        mode="chat"
        onViewAllMemoryProjectThreads={vi.fn()}
        projects={[project]}
      />,
    );

    await screen.findByText("Showing 8 of 10 Project threads.");
    expect(
      screen.queryByRole("button", { name: "View all Project threads" }),
    ).not.toBeInTheDocument();
  });
});

const now = "2026-07-29T12:00:00.000Z";

describe("WorkspaceView text thread Environment", () => {
  it("mounts authoritative Chat context inside the tab without filesystem or approval sections", async () => {
    const user = userEvent.setup();
    const now = "2026-07-28T16:00:00.000Z";
    const providerId = "20000000-0000-4000-8000-000000000001";
    const project = {
      id: ids.project,
      type: "chat",
      name: "Planning",
      lifecycle: "active",
      pinned: true,
      rank: "0/1",
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as unknown as ProjectSummary;
    const thread = {
      id: ids.thread,
      projectId: ids.project,
      title: "Release plan",
      lifecycle: "active" as const,
      providerInstanceId: providerId,
      modelId: "model-a",
      researchEnabled: false,
      researchRouting: "automatic" as const,
      personalityInstructions: "Be concise.",
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    const view = decodeFolderlessThreadView({
      thread,
      turns: [],
      lastSequence: 0,
      contents: [],
      attachments: [],
      citations: [],
      workItems: [],
      workListVersion: 0,
      followUpVersion: 0,
    });
    const folderlessThreadClient = {
      bootstrap: vi.fn(async () =>
        decodeFolderlessThreadBootstrap({
          settings: {
            defaultProviderInstanceId: providerId,
            defaultModelId: "model-a",
            defaultResearchEnabled: false,
            defaultResearchRouting: "automatic",
            defaultPersonalityInstructions: "Be concise.",
            version: 1,
            updatedAt: now,
          },
          threads: [thread],
        }),
      ),
      execute: vi.fn(),
      search: vi.fn(async () => []),
      subscribe: vi.fn(async function* () {}),
      thread: vi.fn(async () => view),
      upload: vi.fn(),
      discard: vi.fn(),
    };
    const canvasClient = {
      create: vi.fn(),
      threadReferenceCards: vi.fn(async () => ({
        mode: "chat" as const,
        threadId: ids.thread,
        projectId: ids.project,
        cards: [],
      })),
    } as never;
    const tab = {
      id: ids.tab,
      kind: "thread",
      mode: "chat",
      threadId: ids.thread,
      title: "Release plan",
    } as WorkspaceTab;
    const base = propsFor(tab);

    render(
      <WorkspaceView
        {...base}
        folderlessThreadClient={folderlessThreadClient as never}
        folderlessThreadReadCursorStore={createFolderlessThreadReadCursorStore()}
        canvasClient={canvasClient}
        mode="chat"
        projects={[project]}
      />,
    );

    expect(await screen.findByRole("region", { name: "Environment details" })).toBeVisible();
    expect(screen.getByText(/Planning · No folder/)).toBeVisible();
    // The Chat's own facts: a count only when there is something to count (this
    // thread has no attachment or source), and no memory row while memory is
    // Project-scoped, which is the constant case.
    expect(screen.queryByText("Memory")).not.toBeInTheDocument();
    expect(screen.queryByText("Project-scoped")).not.toBeInTheDocument();
    expect(screen.queryByText("Attachments")).not.toBeInTheDocument();
    expect(screen.queryByText("Sources")).not.toBeInTheDocument();
    expect(screen.queryByText("Git")).not.toBeInTheDocument();
    expect(screen.queryByText("Approvals")).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "New artifact…" }));
    expect(await screen.findByRole("region", { name: "Create artifact" })).toBeVisible();
  });
});

describe("WorkspaceView Canvas tab", () => {
  it("hands a Chat Canvas the Chat picker, so Studio decides on pictures by the thread's own model", async () => {
    canvasTabProps.length = 0;
    const chatGroups = [{ instance: { id: "chat-instance" } }] as never;
    const workGroups = [{ instance: { id: "work-instance" } }] as never;
    const codeGroups = [{ instance: { id: "code-instance" } }] as never;
    const tab = {
      id: ids.tab,
      kind: "canvas",
      mode: "chat",
      title: "Chat sketch",
      canvasId: "10000000-0000-4000-8000-00000000000b",
      projectId: null,
    } as WorkspaceTab;

    render(
      <WorkspaceView
        {...propsFor(tab)}
        folderlessProviderGroups={chatGroups}
        checkoutProviderGroups={codeGroups}
        mode="chat"
        folderProviderGroups={workGroups}
      />,
    );

    expect(await screen.findByTestId("canvas-tab-stand-in")).toBeInTheDocument();
    expect(canvasTabProps.at(-1)?.["providerGroups"]).toBe(chatGroups);
  });
});

function codeTab(kind: WorkspaceTab["kind"], title: string): WorkspaceTab {
  const base = {
    id: ids.tab,
    kind,
    mode: "code",
    threadId: codeIds.thread,
    title,
  };
  if (kind === "code-file") return { ...base, kind, relativePath: "README.md" } as WorkspaceTab;
  if (kind === "apple-workbench") {
    return { ...base, kind, projectPath: "Fixture.xcodeproj" } as WorkspaceTab;
  }
  return base as WorkspaceTab;
}

function propsFor(tab: WorkspaceTab): WorkspaceViewProps {
  const client = checkoutThreadClient();
  (client.executeOperation as ReturnType<typeof vi.fn>).mockImplementation(async (command) => {
    if (command.kind === "observe-pull-request") return pullRequestReviewNone;
    if (command.kind === "stop-terminal") {
      return {
        kind: "terminal-state",
        operationId: command.operationId,
        terminalId: command.terminalId,
        state: "exited",
        exitCode: 0,
      };
    }
    return gitObservation;
  });
  const layout = {
    kind: "pane",
    nodeId: ids.node,
    paneId: ids.pane,
    surface: tab,
  } as const;
  const checkoutThreadControllers = createCheckoutThreadControllers();
  const props = {
    environmentDockOpen: true,
    availabilityByProject: new Map(),
    folderlessThreadClient: {} as never,
    folderlessThreadController: {} as never,
    folderlessThreadReadCursorStore: {} as never,
    checkoutThreadControllers,
    checkoutThreadController: {
      activeView: {
        checkout: {
          id: codeIds.checkout,
          repositoryId: "c0000000-0000-4000-8000-000000000001",
          kind: "existing-worktree",
          availability: "available",
          head: { kind: "branch", name: "feature/composition", oid: "a".repeat(40) },
          observedAt: "2026-07-21T12:00:00.000Z",
        },
        thread: {
          id: codeIds.thread,
          checkoutId: codeIds.checkout,
          executionPolicy: "approval-gated",
          title: "Composition",
          lifecycle: "active",
          deliveryTarget: {
            branchIntent: "feature/composition",
            proposedBaseBranch: "development",
            proposedBaseRepository: "octant",
            remoteName: "origin",
            outcomeKind: "opened-pr",
          },
        },
        lastSequence: 1,
      },
      client,
      conversation: [],
      conversationHistory: "loaded",
      providerRequests: [],
      providerAnswerRefusal: undefined,
      answerProviderRequest: vi.fn(async () => true),
      cancelTurn: vi.fn(async () => true),

      turnActivity: new Map(),
      turnErrorInTranscript: false,
      followUps: new Map(),
      pendingDraft: "",
      completeFollowUp: vi.fn(async () => true),
      markFollowUp: vi.fn(async () => true),
      refreshFollowUp: vi.fn(async () => undefined),
      sendFollowUp: vi.fn(async () => true),
      setPendingDraft: vi.fn(),
      status: "ready",
      threadUsage: { inputTokens: 0, outputTokens: 0, limits: [] },
      turnStatus: "idle",
    } as never,
    workPromotionController: {
      pendingProposals: [],
      availableArtifactRefs: [],
      deliveryTargetsByProject: new Map(),
      proposing: false,
      reload: vi.fn(async () => undefined),
      propose: vi.fn(async () => undefined),
      approve: vi.fn(async () => undefined),
      dismiss: vi.fn(async () => false),
    },
    codeProviderChoices: [],
    drag: stubSurfaceDragHandle(),
    layout: layout as never,
    mode: "code",
    onActivatePane: vi.fn(),
    onArchiveProject: vi.fn(),
    onCreateFolderlessThread: vi.fn(),
    onClearFocus: vi.fn(),
    onClosePane: vi.fn(),
    onCommitResize: vi.fn(),
    onFocus: vi.fn(),
    onOpenCheckoutThread: vi.fn(),
    onOpenCodeSurface: vi.fn(),
    onPreviewResize: vi.fn(),
    onRelinkProject: vi.fn(),
    onRenameProject: vi.fn(),
    onSplitPane: vi.fn(),
    projects: [],
    providerController: {} as never,
    workspace: {
      windowId: ids.window,
      activeMode: "code",
      layouts: { chat: layout, work: layout, code: layout },
      activePaneIds: { chat: ids.pane, work: ids.pane, code: ids.pane },
      contextByMode: {
        chat: { host: "local", mode: "chat", projectId: null, boundRoot: null },
        work: { host: "local", mode: "work", projectId: null, boundRoot: null },
        code: { host: "local", mode: "code", projectId: null, boundRoot: null },
      },
      version: 1,
    } as never,
    projectServerUrl: "http://localhost:0",
    projectWindowCapability: "test-capability",
  } as WorkspaceViewProps;
  // At runtime the shell holds one controller per open checkout thread; these tests
  // stand in one for the thread the fixture tab is bound to.
  checkoutThreadControllers.publish(codeIds.thread as never, props.checkoutThreadController);
  if ("threadId" in tab)
    checkoutThreadControllers.publish(tab.threadId as never, props.checkoutThreadController);
  return props;
}

function workProjectPropsFor(input: {
  readonly availability: ProjectAvailability;
  readonly workMutationClient: WorkspaceViewProps["workMutationClient"];
  readonly workOverviewClient: WorkspaceViewProps["workOverviewClient"];
  readonly project: ProjectSummary;
  readonly promotionReload: () => Promise<void>;
}): WorkspaceViewProps {
  const tab: WorkspaceTab = {
    id: ids.tab,
    kind: "project",
    mode: "work",
    title: input.project.name,
    projectId: input.project.id,
  } as WorkspaceTab;
  const layout = {
    kind: "pane",
    nodeId: ids.node,
    paneId: ids.pane,
    surface: tab,
  } as const;
  return {
    ...propsFor(tab),
    availabilityByProject: new Map([[input.project.id, input.availability]]),
    ...(input.workMutationClient === undefined
      ? {}
      : { workMutationClient: input.workMutationClient }),
    ...(input.workOverviewClient === undefined
      ? {}
      : { workOverviewClient: input.workOverviewClient }),
    workPromotionController: {
      pendingProposals: [],
      availableArtifactRefs: [],
      deliveryTargetsByProject: new Map(),
      proposing: false,
      reload: input.promotionReload,
      propose: vi.fn(async () => undefined),
      approve: vi.fn(async () => undefined),
      dismiss: vi.fn(async () => false),
    },
    layout: layout as never,
    mode: "work",
    projects: [input.project],
    workspace: {
      windowId: ids.window,
      activeMode: "work",
      layouts: { chat: layout, work: layout, code: layout },
      activePaneIds: { chat: ids.pane, work: ids.pane, code: ids.pane },
      contextByMode: {
        chat: { host: "local", mode: "chat", projectId: null, boundRoot: null },
        work: { host: "local", mode: "work", projectId: input.project.id, boundRoot: null },
        code: { host: "local", mode: "code", projectId: null, boundRoot: null },
      },
      version: 1,
    } as never,
  };
}
