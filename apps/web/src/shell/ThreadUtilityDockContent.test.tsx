import { decodePreviewTarget } from "@octant/contracts/previews";
import { buildTarget } from "../preview/previewViewTestModel";
import { act, configure, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { decodeCodeProjectPullRequestView } from "@octant/contracts";
import { createCheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import { decodeProjectId } from "@octant/contracts/projects";
import { describe, expect, it, vi } from "vitest";
import { ThreadUtilityDockContent } from "./ThreadUtilityDockContent";
import { ServerCodeProjectsContext } from "../projects/serverProjectEntries";
import { decodeBindingRevisionId } from "@octant/contracts/projects";

// Each dock tool is a lazy module: the first test to need one pays its import,
// about 750ms for Files on its own, which left the default 1s wait no margin.
configure({ asyncUtilTimeout: 5000 });

vi.mock("../checkout/CodeWorkspaceTab", () => ({
  default: (props: { readonly tab: { readonly kind: string; readonly projectPath?: string } }) => (
    <p>{`${props.tab.kind}:${props.tab.projectPath ?? "none"}`}</p>
  ),
}));

vi.mock("../android/AndroidEmulatorPane", () => ({
  AndroidEmulatorPane: () => <p>android-emulator-pane</p>,
}));

vi.mock("../browser/BrowserWorkspace", () => ({
  BrowserWorkspace: (props: { readonly tab: { readonly threadId?: string } }) => (
    <p>{`browser:${props.tab.threadId ?? "none"}`}</p>
  ),
}));

const threadId = "10000000-0000-4000-8000-000000000001";
const checkoutThreadView = {
  thread: { id: threadId },
  checkout: { id: "20000000-0000-4000-8000-000000000002" },
} as never;
const checkoutThreadController = { activeView: checkoutThreadView, client: {} } as never;

function props() {
  return {
    appleProjectPath: "App/App.xcodeproj",
    appleToolchainClient: {} as never,
    folderlessThreadClient: {} as never,
    folderlessThreadReadCursorStore: { read: vi.fn(), write: vi.fn() } as never,
    checkoutThreadClient: {} as never,
    checkoutThreadController,
    checkoutThreadView,
    onOpenFile: vi.fn(),
    onSidecarOpened: vi.fn(),
    subject: { mode: "code" as const, threadId },
    surface: "ios-simulator" as const,
  };
}

describe("thread utility dock content", () => {
  it("switches between same-named files by target in the local Document tool", async () => {
    const user = userEvent.setup();
    const first = buildTarget("Report.pdf");
    const second = decodePreviewTarget({
      ...first,
      targetId: "12345678-1234-4111-8111-111111111111",
      opaqueRef: "other",
    });
    const recent = [
      { target: first, origin: "Reports" },
      { target: second, origin: "Plans" },
    ];
    const onOpenDocument = vi.fn();
    const open = vi.fn().mockResolvedValue({ kind: "unavailable", target: first });
    render(
      <ThreadUtilityDockContent
        {...props()}
        surface="document"
        subject={{ mode: "work", threadId, projectId: first.projectId }}
        localDocuments={recent}
        previewClient={{ open, cancel: vi.fn() } as never}
        onOpenDocument={onOpenDocument}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await user.click(await screen.findByRole("combobox", { name: "Document" }));
    await user.click(await screen.findByRole("option", { name: /Report.pdf.*Plans/ }));
    expect(onOpenDocument).toHaveBeenCalledWith(recent[1]);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]?.[0]).toEqual(first);
  });

  it("opens server Work Files with its server location and read-only rows", async () => {
    const projectId = decodeProjectId("10000000-0000-4000-8000-000000000002");
    render(
      <ServerCodeProjectsContext.Provider
        value={{
          projects: [],
          folderProjects: [
            {
              projectId,
              name: "Notes",
              location: "notes:/srv/notes",
              bindingRevisionId: decodeBindingRevisionId("10000000-0000-4000-8000-000000000003"),
            },
          ],
          refresh: vi.fn(),
        }}
      >
        <ThreadUtilityDockContent
          {...props()}
          surface="files"
          subject={{ mode: "work", threadId, projectId }}
          workFileListingClient={
            {
              list: vi.fn(async () => ({
                status: "listed",
                listing: {
                  kind: "work-file-listing",
                  threadId,
                  projectId,
                  entries: [
                    { kind: "file", path: "server.md", byteLength: 12, origin: "untouched" },
                  ],
                  truncated: false,
                  observedAt: "2026-11-08T12:00:00.000Z",
                },
              })),
            } as never
          }
        />
      </ServerCodeProjectsContext.Provider>,
    );
    // A cold Files import can outlast the row lookup under load. Wait for
    // the actual module before checking the asynchronous directory listing.
    await act(() => vi.dynamicImportSettled());
    expect(await screen.findByTitle("server.md")).toBeVisible();
    expect(screen.getByText(/Files on notes:\/srv\/notes/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /server.md/ })).toBeNull();
  });
  it("remounts the AgentRun hierarchy as the Agents dock tool", async () => {
    render(
      <ThreadUtilityDockContent
        {...props()}
        agentRunClient={
          {
            parentSummary: vi.fn(async () => ({
              parentThreadId: threadId,
              entries: [],
            })),
            acknowledge: vi.fn(),
            cancel: vi.fn(),
            steer: vi.fn(),
            retry: vi.fn(),
            resume: vi.fn(),
          } as never
        }
        surface="agents"
      />,
    );
    expect(await screen.findByRole("status")).toHaveTextContent(/Loading Agents/i);
    expect(
      await screen.findByText(/They appear here when the thread hands off/, undefined, {
        timeout: 10_000,
      }),
    ).toBeVisible();
    expect(screen.queryByRole("form", { name: "Create subagent" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Provider instance ID")).not.toBeInTheDocument();
  });

  it("opens Agents on the subagent a composer tray row asked for", async () => {
    // The dock hands each tool only its allowlisted inputs; a request the
    // allowlist did not name reached the Agents tool as nothing, and the tool
    // opened on its list.
    const runId = "30000000-0000-4000-8000-000000000003";
    render(
      <ThreadUtilityDockContent
        {...props()}
        agentRunClient={
          {
            parentSummary: vi.fn(async () => ({
              parentThreadId: threadId,
              entries: [
                {
                  runId,
                  requestId: "40000000-0000-4000-8000-000000000004",
                  parentThreadId: threadId,
                  role: "review",
                  task: "Say hello",
                  lifecycleStatus: "completed",
                  executionKind: "octant-managed",
                  usageQuality: "unavailable",
                  resultAcknowledgement: { required: true, acknowledged: false },
                  result: { reference: "result", text: "Hello!", truncated: false },
                  version: 4,
                  updatedAt: "2026-09-26T19:00:35.599Z",
                },
              ],
            })),
            conversation: vi.fn(async () => {
              throw new Error("no live transcript in this fixture");
            }),
          } as never
        }
        onAgentViewRequestHandled={vi.fn()}
        requestedAgentView={{ kind: "child", runId }}
        surface="agents"
      />,
    );

    expect(await screen.findByRole("region", { name: "Agent" }, { timeout: 10_000 })).toBeVisible();
  });

  it("opens Agents on a zero-child thread and shows the Off refusal without a create form", async () => {
    render(
      <ThreadUtilityDockContent
        {...props()}
        agentRunClient={
          {
            parentSummary: vi.fn(async () => ({
              parentThreadId: threadId,
              entries: [],
            })),
            acknowledge: vi.fn(),
            cancel: vi.fn(),
            steer: vi.fn(),
            retry: vi.fn(),
            resume: vi.fn(),
          } as never
        }
        agentRunSettingsClient={
          {
            current: vi.fn(async () => ({
              creationPosture: "off",
              version: 1,
              updatedAt: "2026-07-14T10:00:00.000Z",
            })),
            update: vi.fn(),
          } as never
        }
        surface="agents"
      />,
    );
    expect(
      await screen.findAllByText("Agents are turned off", {}, { timeout: 10_000 }),
    ).not.toHaveLength(0);
    expect(screen.queryByRole("form", { name: "Create subagent" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Task")).not.toBeInTheDocument();
  });

  it("opens iOS Simulator through the real Apple workbench surface", async () => {
    render(<ThreadUtilityDockContent {...props()} />);
    expect(await screen.findByText("apple-workbench:App/App.xcodeproj")).toBeVisible();
  });

  it("states why iOS Simulator is unavailable when the thread has no Xcode project", async () => {
    const { appleProjectPath: _missing, ...withoutProject } = props();
    render(<ThreadUtilityDockContent {...withoutProject} />);
    expect(await screen.findByText("iOS Simulator can't open here")).toBeVisible();
  });

  it("renders the read-only cited files viewer when Files is open on a text thread", async () => {
    render(
      <ThreadUtilityDockContent
        {...props()}
        subject={{ mode: "chat", threadId }}
        surface="files"
      />,
    );

    // The Files pane is lazy-loaded; a cold module transform can exceed the
    // query library's one-second default in the full renderer suite.
    expect(
      await screen.findByText("Click a file a reply mentions to read it here.", undefined, {
        timeout: 5_000,
      }),
    ).toBeVisible();
  });

  it("lists the active Project's pull requests and hands a row to the shell", async () => {
    const user = userEvent.setup();
    const onSelectProjectPullRequest = vi.fn();
    const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");
    const view = decodeCodeProjectPullRequestView({
      version: 1,
      query: { version: 1 },
      projects: [
        {
          kind: "connected",
          projectId,
          projectName: "Octant",
          repositoryOwner: "octant",
          repositoryName: "octant",
        },
        {
          kind: "connected",
          projectId: "10000000-0000-4000-8000-000000000002",
          projectName: "Elsewhere",
          repositoryOwner: "octant",
          repositoryName: "elsewhere",
        },
      ],
      rows: [
        {
          projectId,
          projectName: "Octant",
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 12,
          title: "List active pull requests",
          draft: false,
          state: "open",
          mergeability: "mergeable",
          author: "octocat",
          baseBranch: "main",
          headBranch: "feature/list",
          updatedAt: "2026-09-08T00:00:00.000Z",
          checks: "passing",
          review: "approved",
          linkedThreads: [],
        },
      ],
      repositoriesTruncated: false,
      pullRequestsTruncated: false,
      freshness: { status: "fresh", lastSuccessfulRefreshAt: "2026-09-08T00:00:00.000Z" },
      generatedAt: "2026-09-08T00:00:00.000Z",
    });
    render(
      <ThreadUtilityDockContent
        {...props()}
        checkoutThreadClient={
          {
            queryProjectPullRequests: vi.fn(async () => view),
            refreshProjectPullRequests: vi.fn(async () => view),
          } as never
        }
        onSelectProjectPullRequest={onSelectProjectPullRequest}
        subject={{ mode: "code", threadId, projectId }}
        surface="pull-requests"
      />,
    );

    // The module is lazy-loaded; a cold module transform can exceed the query
    // library's one-second default in the full renderer suite.
    const row = await screen.findByRole(
      "button",
      { name: /List active pull requests/i },
      { timeout: 5_000 },
    );
    expect(screen.queryByRole("region", { name: "Project Elsewhere" })).toBeNull();

    await user.click(row);
    expect(onSelectProjectPullRequest).toHaveBeenCalledWith(
      expect.objectContaining({ number: 12, title: "List active pull requests" }),
    );
  });

  it("includes GitLab in the local dock's Project list and offers Babysit there", async () => {
    const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");
    const serverUrl = "http://127.0.0.1";
    const checkoutThreadClient = createCheckoutThreadClient({
      baseUrl: serverUrl,
      windowCapability: "test",
      fetch: vi.fn(),
    });
    const project = {
      projectId,
      projectName: "App",
      forge: "gitlab",
      repositoryOwner: "acme/platform",
      repositoryName: "app",
    };
    const generatedAt = "2026-09-08T00:00:00.000Z";
    const query = vi.spyOn(checkoutThreadClient, "queryProjectPullRequests").mockResolvedValue(
      decodeCodeProjectPullRequestView({
        version: 1,
        query: { version: 1, forges: ["gitlab"] },
        projects: [{ kind: "connected", ...project, host: "gitlab.com" }],
        rows: [
          {
            ...project,
            number: 12,
            title: "Fix pipeline",
            draft: false,
            state: "open",
            mergeability: "mergeable",
            author: "dev",
            baseBranch: "main",
            headBranch: "fix/pipeline",
            updatedAt: generatedAt,
            checks: "failing",
            review: "approved",
            linkedThreads: [{ threadId, title: "Repair pipeline" }],
          },
        ],
        repositoriesTruncated: false,
        pullRequestsTruncated: false,
        freshness: { status: "fresh", lastSuccessfulRefreshAt: generatedAt },
        generatedAt,
      }),
    );
    render(
      <ThreadUtilityDockContent
        {...props()}
        checkoutThreadClient={checkoutThreadClient}
        serverUrl={serverUrl}
        windowCapability="test"
        subject={{ mode: "code", threadId, projectId, hostId: "local" }}
        surface="pull-requests"
      />,
    );
    await screen.findByText("Fix pipeline");
    expect(query).toHaveBeenCalledWith({ version: 1, forges: ["gitlab"] });
    expect(screen.getByRole("button", { name: "Babysit acme/platform/app!12" })).toBeVisible();
  });

  it("explains that Pull requests needs a Project on the active thread", async () => {
    render(<ThreadUtilityDockContent {...props()} surface="pull-requests" />);

    expect(
      await screen.findByText("Pull requests can't open here", undefined, { timeout: 5_000 }),
    ).toBeVisible();
    expect(screen.getByText("This thread has no Project to list pull requests for.")).toBeVisible();
  });

  it("uses a loading state while Code utility data is still arriving", async () => {
    render(
      <ThreadUtilityDockContent
        {...props()}
        checkoutThreadController={{ client: {} } as never}
        surface="terminal"
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Loading Terminal");
    expect(screen.queryByText("Terminal can't open here")).not.toBeInTheDocument();
  });

  it("states why iOS Simulator is unavailable when the Apple toolchain client is missing", async () => {
    const { appleToolchainClient: _missing, ...withoutClient } = props();
    render(<ThreadUtilityDockContent {...withoutClient} />);
    expect(await screen.findByText("iOS Simulator can't open here")).toBeVisible();
    expect(screen.queryByText(/apple-workbench/)).not.toBeInTheDocument();
  });

  it("does not leak Simulator state from another pane's thread", async () => {
    render(
      <ThreadUtilityDockContent
        {...props()}
        subject={{ mode: "code", threadId: "10000000-0000-4000-8000-000000000099" }}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Loading iOS Simulator" })).toBeVisible();
    expect(screen.queryByText("apple-workbench:App/App.xcodeproj")).not.toBeInTheDocument();
  });

  it("does not stop the Simulator destination when the dock tab unmounts", async () => {
    const execute = vi.fn();
    const { unmount } = render(
      <ThreadUtilityDockContent {...props()} appleToolchainClient={{ execute } as never} />,
    );
    await screen.findByText("apple-workbench:App/App.xcodeproj");
    unmount();
    expect(execute).not.toHaveBeenCalled();
  });

  it("renders the live Browser instance owned by the thread", async () => {
    const stop = vi.fn();
    const { unmount } = render(
      <ThreadUtilityDockContent
        {...props()}
        browserAutomationClient={{ stop } as never}
        subject={{ mode: "code", threadId }}
        surface="browser"
      />,
    );
    expect(await screen.findByText(`browser:${threadId}`)).toBeVisible();
    unmount();
    expect(stop).not.toHaveBeenCalled();
  });

  it("opens Review for the checkout thread without a workspace diff tab", async () => {
    render(<ThreadUtilityDockContent {...props()} surface="review" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Git status is unavailable");
    expect(screen.queryByText(/code-diff/)).not.toBeInTheDocument();
  });

  it("renders the live Terminal instance owned by the thread", async () => {
    render(<ThreadUtilityDockContent {...props()} surface="terminal" />);
    expect(await screen.findByText("code-terminal:none")).toBeVisible();
  });

  it("does not offer a Propose plan form in the dock", async () => {
    render(
      <ThreadUtilityDockContent
        {...props()}
        planClient={
          {
            read: vi.fn(async () => ({ plan: null, history: [] })),
            execute: vi.fn(),
          } as never
        }
        surface="plan"
      />,
    );
    expect(screen.queryByRole("button", { name: "Propose plan" })).not.toBeInTheDocument();
  });

  it("renders the Android emulator pane from a checkout thread without an Xcode project", async () => {
    render(
      <ThreadUtilityDockContent
        {...props()}
        androidToolchainClient={{ execute: vi.fn() } as never}
        surface="android-emulator"
      />,
    );
    expect(await screen.findByText("android-emulator-pane")).toBeVisible();
  });

  it("states why Android emulator is unavailable when the toolchain client is missing", async () => {
    render(<ThreadUtilityDockContent {...props()} surface="android-emulator" />);
    expect(await screen.findByText("Android emulator can't open here")).toBeVisible();
  });
});
