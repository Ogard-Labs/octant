import type { AutomationClient } from "@octant/client-runtime";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { cloneElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { FIRST_PARTY_PLUGINS_EFFECTIVE } from "./contributionRegistry";
import {
  chats,
  folderlessShellBootstrap,
  openMoreDestination,
  client,
  checkoutShellBootstrap,
  codes,
  projectBootstrap,
  projectId,
  projectWindowCapability,
  projects,
  providers,
  providersWithToolModel,
  windowId,
  folderProjectId,
  folderProjects,
  workShellBootstrap,
  folderThreadId,
} from "../App.test-fixtures";
import {
  CANVAS_SCHEMA_VERSION,
  LOCAL_HOST_ID,
  decodeCanvasActor,
  decodeCanvasBlock,
  decodeCanvasId,
  decodeCanvasVersion,
  decodeCanvasVersionId,
  decodeCodeProjectPullRequestView,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeThreadWithFolderGrant,
  decodeUtcTimestamp,
} from "@octant/contracts";
import type { ConnectSharedId } from "@octant/contracts/connect-shared";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { OctantHostBridge } from "./hostBridge";
import {
  automationCheckoutDraftFixture,
  automationDefinitionFixture,
  automationRunFixture,
  automationSummaryFixture,
} from "@octant/domain/automation-fixtures";
import { decodeThreadId } from "@octant/contracts/thread-id";

const checkoutThreadId = decodeThreadId("00000000-0000-4000-8000-000000000805");

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const automationGate = vi.hoisted(() => ({ enabled: false }));
vi.mock("../automation/automationCenterGate", () => ({
  get AUTOMATION_CENTER_NAVIGATION_ENABLED() {
    return automationGate.enabled;
  },
}));

afterEach(() => {
  automationGate.enabled = false;
  vi.unstubAllGlobals();
});

describe("WorkspaceRailLayers", () => {
  it("keeps Automations hidden when that host capability is absent", async () => {
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Automations" })).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("complementary", { name: "Octant sidebar" })).getByRole("button", {
        name: "Pull requests",
      }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Issues" })).not.toBeInTheDocument();
  });

  it("opens the Code pull-request workspace from the sidebar without refreshing GitHub", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codeApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    const sidebar = within(await screen.findByRole("complementary", { name: "Octant sidebar" }));
    expect(await sidebar.findByRole("button", { name: "Pull requests" })).toBeVisible();
    await user.click(sidebar.getByRole("button", { name: "Pull requests" }));
    await act(() => vi.dynamicImportSettled());
    expect(await screen.findByRole("region", { name: "Pull requests" })).toBeVisible();
    expect(document.querySelector(".workspace")).toHaveAttribute("hidden");
    // LazyRailSurface exposes the region before CodeProjectPullRequests's effect runs load.
    await waitFor(() => {
      expect(codeApi.queryProjectPullRequests).toHaveBeenCalledWith({ version: 1 });
    });
    expect(codeApi.refreshProjectPullRequests).not.toHaveBeenCalled();
  });

  it("groups by the Project login without a default GitHub viewer", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    const bootstrap = projectBootstrap();
    const githubProfile = { host: "code.example.com", login: "work" };
    const repository = {
      projectId,
      projectName: "Octant",
      repositoryOwner: "octant",
      repositoryName: "octant",
    };
    const generatedAt = "2026-09-08T00:00:00.000Z";
    vi.mocked(codeApi.queryProjectPullRequests).mockResolvedValue(
      decodeCodeProjectPullRequestView({
        version: 1,
        query: { version: 1 },
        projects: [{ kind: "connected", ...repository, host: githubProfile.host }],
        rows: ["work", "teammate"].map((author, index) => ({
          ...repository,
          author,
          number: index + 1,
          title: `Change by ${author}`,
          draft: false,
          state: "open",
          mergeability: "mergeable",
          baseBranch: "main",
          headBranch: `feature/${author}`,
          updatedAt: generatedAt,
          checks: "passing",
          review: "pending",
          ...(index === 1 && { reviewRequestedFrom: ["work"] }),
          linkedThreads: [],
        })),
        repositoriesTruncated: false,
        pullRequestsTruncated: false,
        freshness: { status: "fresh", lastSuccessfulRefreshAt: generatedAt },
        generatedAt,
      }),
    );
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codeApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({
          ...bootstrap,
          active: bootstrap.active.map((project) =>
            project.id === projectId ? { ...project, githubProfile } : project,
          ),
        })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    const sidebar = within(await screen.findByRole("complementary", { name: "Octant sidebar" }));
    await user.click(await sidebar.findByRole("button", { name: "Pull requests" }));
    await act(() => vi.dynamicImportSettled());
    expect(await screen.findByText("Change by teammate")).toBeVisible();
    expect(screen.getByText("Needs your review")).toBeVisible();
    expect(screen.getByText("Your pull requests")).toBeVisible();
    expect(codeApi.refreshProjectPullRequests).not.toHaveBeenCalled();
  });

  it("opens a new thread directly from a blocking workspace reader", async () => {
    const user = userEvent.setup();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    await user.click(
      within(await screen.findByRole("complementary", { name: "Octant sidebar" })).getByRole(
        "button",
        { name: "Pull requests" },
      ),
    );
    expect(await screen.findByRole("region", { name: "Pull requests" })).toBeVisible();
    expect(document.querySelector(".workspace")).toHaveAttribute("hidden");

    await user.click(screen.getAllByRole("button", { name: "New thread" })[0] as HTMLElement);
    // The list of Projects and the new-thread draft load on demand, and on a
    // loaded CI runner that cold import outlasted findBy's one-second wait.
    // Wait for the import itself.
    await act(() => vi.dynamicImportSettled());
    const list = await screen.findByRole("dialog", { name: "Start a thread in" });
    await user.click(within(list).getByRole("option", { name: /Octant/ }));
    await act(() => vi.dynamicImportSettled());

    expect(await screen.findByRole("region", { name: "New thread" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Pull requests" })).not.toBeInTheDocument();
    // It is a page of its own, not Home with a composer.
    expect(screen.queryByRole("region", { name: "Home" })).not.toBeInTheDocument();
  });

  it("opens the host-scoped GitHub issue browser from the gated Issues row", async () => {
    const user = userEvent.setup();
    let issueReads = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/api/github/authentication")) {
          return jsonResponse({
            state: "ready",
            account: { login: "octocat", gitProtocol: "https", scopes: ["repo"] },
            capabilities: [
              { kind: "repository-catalogue", available: true },
              { kind: "issues-read", available: true },
              { kind: "pull-requests-read", available: true },
              { kind: "projects-read", available: false },
            ],
          });
        }
        if (url.endsWith("/api/github/catalogue/reads")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as { readonly kind?: string };
          if (body.kind === "recent-repositories") {
            return jsonResponse({ kind: "recent-repositories", rows: [] });
          }
          if (body.kind === "repositories") {
            return jsonResponse({
              kind: "repositories",
              page: {
                rows: [
                  {
                    nodeId: "R_kgDOG8x1Aa",
                    owner: "octant",
                    name: "octant",
                    visibility: "private",
                    defaultBranch: "development",
                    viewerPermission: "admin",
                    capabilities: [{ kind: "issues-read", available: true }],
                  },
                ],
                sort: "pushed-desc",
                hasNextPage: false,
                freshness: { status: "fresh" },
              },
            });
          }
          if (body.kind === "issues") {
            issueReads += 1;
            return jsonResponse({
              kind: "issues",
              page: {
                rows: [
                  {
                    number: 12,
                    title: "Catalogue search",
                    state: "open",
                    author: "octocat",
                    updatedAt: "2026-08-28T09:00:00.000Z",
                    url: "https://github.com/octant/octant/issues/12",
                  },
                ],
                sort: "updated-desc",
                hasNextPage: false,
                freshness: { status: "fresh" },
              },
            });
          }
        }
        return new Response("not found", { status: 404 });
      }),
    );

    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    expect(await screen.findByRole("button", { name: "Issues" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Issues" }));
    expect(await screen.findByRole("region", { name: "GitHub issues" })).toBeVisible();
    expect(document.querySelector(".workspace")).toHaveAttribute("hidden");
    // With no recent repository the page asks for one rather than listing
    // the catalogue; the chooser on the toolbar is where the list lives.
    expect(screen.queryByRole("option", { name: /octant\/octant/ })).not.toBeInTheDocument();
    await user.click(
      await screen.findByRole("button", { name: "Repository: Choose a repository" }),
    );
    await user.click(await screen.findByRole("option", { name: /octant\/octant/ }));
    await screen.findByText("Catalogue search");
    await user.click(screen.getByRole("button", { name: /^Filter/ }));
    await user.click(await screen.findByRole("menuitemradio", { name: /^Closed/ }));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(issueReads).toBe(2));
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("region", { name: "GitHub issues" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Issues" }));
    expect(await screen.findByText("Catalogue search")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /^Filter/ }));
    expect(
      await screen.findByRole("menuitemradio", { name: /^Closed/, checked: true }),
    ).toBeVisible();
    expect(issueReads).toBe(2);
  });

  it("opens the complete Automation Center from the sidebar once the release gate flips", async () => {
    automationGate.enabled = true;
    // Resolve both Code chunks before timing queries against their rendered
    // content. The pane label appears before the nested workspace finishes loading.
    await Promise.all([
      import("../checkout/CodeWorkspaceTab"),
      import("../checkout/CodeWorkspace"),
    ]);
    const user = userEvent.setup();
    const definition = automationDefinitionFixture(automationCheckoutDraftFixture());
    const run = automationRunFixture(definition, {
      lifecycle: "completed",
      threadId: String(checkoutThreadId),
    });
    const summary = automationSummaryFixture({
      id: definition.id,
      displayName: definition.displayName,
      mode: "code",
      projectId: definition.projectId,
      latestRunLifecycle: "completed",
    });
    const automationApi = {
      list: vi.fn(async () => ({ items: [summary] })),
      get: vi.fn(async () => ({ automation: definition, runs: [run] })),
      history: vi.fn(async () => ({ runs: [run] })),
      execute: vi.fn(),
    } as unknown as AutomationClient;
    const codeApi = codes();
    render(
      <App
        automationClient={automationApi}
        folderlessThreadClient={chats()}
        checkoutThreadClient={codeApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    expect(await screen.findByRole("region", { name: "Thread conversation" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "More destinations" }));
    await user.click(await screen.findByRole("menuitem", { name: "Automations" }));
    await act(() => vi.dynamicImportSettled());

    expect(await screen.findByRole("heading", { name: "Automations" })).toBeVisible();
    expect(document.querySelector(".workspace")).toHaveAttribute("hidden");
    expect(await screen.findByRole("button", { name: "Nightly build check" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("heading", { name: "Automation Center" })).not.toBeInTheDocument();
    expect(document.querySelector(".workspace")).not.toHaveAttribute("hidden");
    await user.click(screen.getByRole("button", { name: "More destinations" }));
    await user.click(await screen.findByRole("menuitem", { name: "Automations" }));

    await user.click(await screen.findByRole("button", { name: "Nightly build check" }));
    expect(await screen.findByRole("heading", { name: "Nightly build check" })).toBeVisible();
    await user.click(await screen.findByRole("button", { name: "Open thread" }));

    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Automation Center" })).not.toBeInTheDocument(),
    );
    expect(document.querySelector(".workspace")).not.toHaveAttribute("hidden");
    expect(
      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
    expect(await screen.findByRole("region", { name: "Thread conversation" })).toBeVisible();
  });

  it("does not keep a GitHub placeholder overlay after the destination is absent", async () => {
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );

    expect(
      await screen.findByRole("region", { name: "Workspace pane: Controller foundation" }),
    ).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Pull requests" })).not.toBeInTheDocument();
    expect(document.querySelector(".rail-placeholder")).toBeNull();
    expect(document.querySelector(".workspace")).not.toHaveAttribute("hidden");
  });

  it("reads both sources on one Board and opens the original folder Project and thread", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/work/overview") || url.includes("/api/work/board")) {
          return new Response("{}", {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response("not found", { status: 404 });
      }),
    );
    const queryBoard = vi.fn(async () => ({
      version: 1 as const,
      query: { version: 1 as const },
      cards: [
        {
          threadId: folderThreadId,
          projectId: folderProjectId,
          title: "Draft brief",
          status: "ready" as const,
          statusReason: "idle-unmet-delivery" as const,
          deliveryTarget: "Draft brief",
          deliverySatisfaction: "pending" as const,
          providerInstanceId: "90000000-0000-4000-8000-000000000001",
          modelId: "gpt-5",
          executing: false,
          binding: { kind: "bound" as const, workingDirectory: "." },
          activeRequest: { kind: "none" as const },
          artifacts: { count: 0 },
          citations: { count: 0, staleCount: 0 },
          goal: { kind: "none" as const },
          childRuns: { active: 0, completed: 0, failed: 0, unacknowledgedResults: 0 },
          pullRequestSummaries: { items: [], hiddenCount: 0 },
          recovery: { kind: "ok" as const },
          staleEvidence: false,
          followUp: false,
          lastMeaningfulActivityAt: null,
        },
      ],
      generatedAt: "2026-07-26T09:30:00.000Z",
    }));
    const folderThreadClient = {
      bootstrap: vi.fn(async () => ({
        threads: [
          decodeThreadWithFolderGrant({
            id: folderThreadId,
            projectId: folderProjectId,
            title: "Draft brief",
            lifecycle: "active",
            providerInstanceId: "90000000-0000-4000-8000-000000000001",
            modelId: "gpt-5",
            bindingRevisionId: "30000000-0000-4000-8000-000000000001",
            workingDirectory: ".",
            version: 1,
            createdAt: "2026-07-26T09:30:00.000Z",
            updatedAt: "2026-07-26T09:30:00.000Z",
          }),
        ],
      })),
      execute: vi.fn(),
      queryBoard,
    };
    const codeApi = codes();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codeApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={folderProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(workShellBootstrap())}
        folderThreadClient={folderThreadClient as never}
      />,
    );

    await openMoreDestination(user, "Board");
    await act(async () => {
      await import("../checkout/CheckoutBoard");
    });
    expect(await screen.findByRole("region", { name: "Thread board" })).toBeVisible();
    await waitFor(() => expect(queryBoard).toHaveBeenCalledWith({ version: 1 }));
    expect(codeApi.queryBoard).toHaveBeenCalledWith({ version: 1 });
    expect(document.querySelector(".workspace")).toHaveAttribute("hidden");

    const board = screen.getByRole("region", { name: "Thread board" });
    await user.click(await within(board).findByRole("button", { name: "Draft brief" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Thread board" })).not.toBeInTheDocument(),
    );
    expect(
      await screen.findByRole("region", { name: "Workspace pane: Draft brief" }),
    ).toBeVisible();
  });

  it("closes the Board when the plugin is switched off and stops offering it", async () => {
    const user = userEvent.setup();
    const effective = FIRST_PARTY_PLUGINS_EFFECTIVE as Map<string, boolean>;
    const queryBoard = vi.fn(async () => ({
      version: 1 as const,
      query: { version: 1 as const },
      cards: [],
      generatedAt: "2026-07-26T09:30:00.000Z",
    }));
    const folderThreadClient = {
      bootstrap: vi.fn(async () => ({ threads: [] })),
      execute: vi.fn(),
      queryBoard,
    };
    const app = (
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={folderProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(workShellBootstrap())}
        folderThreadClient={folderThreadClient as never}
      />
    );
    const { rerender } = render(app);
    try {
      await openMoreDestination(user, "Board");
      expect(await screen.findByRole("region", { name: "Thread board" })).toBeVisible();

      effective.set("board", false);
      rerender(cloneElement(app));
      await waitFor(() =>
        expect(screen.queryByRole("region", { name: "Thread board" })).not.toBeInTheDocument(),
      );
      await user.click(await screen.findByRole("button", { name: "More destinations" }));
      expect(screen.queryByRole("menuitem", { name: "Board" })).toBeNull();
    } finally {
      effective.set("board", true);
    }
  });

  it("offers the same Board with an older text thread open", async () => {
    const user = userEvent.setup();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );

    const sidebar = within(await screen.findByRole("complementary", { name: "Octant sidebar" }));
    await user.click(await sidebar.findByRole("button", { name: /Older chat/ }));
    expect(await screen.findByRole("region", { name: "Workspace pane: Older chat" })).toBeVisible();
    expect(screen.queryByRole("group", { name: "Workspace mode" })).not.toBeInTheDocument();
    await openMoreDestination(user, "Board");
    expect(await screen.findByRole("region", { name: "Thread board" })).toBeVisible();
  });

  it("opens Pull requests from a text thread, the same page it is from a Code one", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codeApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );

    const sidebar = within(await screen.findByRole("complementary", { name: "Octant sidebar" }));
    await user.click(await sidebar.findByRole("button", { name: /Older chat/ }));
    expect(await screen.findByRole("region", { name: "Workspace pane: Older chat" })).toBeVisible();
    await user.click(await sidebar.findByRole("button", { name: "Pull requests" }));
    expect(await screen.findByRole("region", { name: "Pull requests" })).toBeVisible();
    await waitFor(() => {
      expect(codeApi.queryProjectPullRequests).toHaveBeenCalledWith({ version: 1 });
    });
  });

  it("opens Automations, Agents and Artifacts beside a text thread, and Back returns to it", async () => {
    automationGate.enabled = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ entries: [], runs: [], items: [] })),
    );
    const user = userEvent.setup();
    const shell = client(folderlessShellBootstrap());
    render(
      <App
        automationClient={
          { list: vi.fn(async () => ({ items: [] })) } as unknown as AutomationClient
        }
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shell}
      />,
    );

    const sidebar = within(await screen.findByRole("complementary", { name: "Octant sidebar" }));
    await user.click(await sidebar.findByRole("button", { name: /Older chat/ }));
    const pane = await screen.findByRole("region", { name: "Workspace pane: Older chat" });
    // A thread view still loading can close the menu opened next.
    await act(() => vi.dynamicImportSettled());
    for (const place of ["Automations", "Agents", "Artifacts"]) {
      await user.click(screen.getByRole("button", { name: "More destinations" }));
      await user.click(await screen.findByRole("menuitem", { name: place }));
      // Each place is a chunk of its own, loaded the first time it is opened.
      await act(() => vi.dynamicImportSettled());
      expect(await screen.findByRole("heading", { name: place, level: 1 })).toBeVisible();
      expect(document.querySelector(".workspace")).toHaveAttribute("hidden");
      await user.click(screen.getByRole("button", { name: "Back" }));
      expect(screen.queryByRole("heading", { name: place, level: 1 })).not.toBeInTheDocument();
      expect(document.querySelector(".workspace")).not.toHaveAttribute("hidden");
      expect(pane).toBeVisible();
    }
  });

  it("keeps the reader mounted when opening a shared artifact from Artifacts and returns on Back", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ entries: [], runs: [], items: [] })),
    );
    const shareId = "a".repeat(32) as ConnectSharedId;
    const nowIso = decodeUtcTimestamp("2026-12-29T12:00:00.000Z");
    const canvasId = decodeCanvasId("11111111-1111-4111-8111-111111111111");
    const versionId = decodeCanvasVersionId("22222222-2222-4222-8222-222222222222");
    const threadId = decodeThreadId("55555555-5555-4555-8555-555555555555");
    const sharedStatus = {
      address: "https://connect.example.org",
      takes: true,
      name: "Ben",
      card: "2".repeat(64),
      own: [],
      others: [
        {
          share: shareId,
          title: "Quarterly Plan",
          from: { name: "Anna", address: "anna@example.org" },
          may: "view" as const,
          standing: { kind: "in-step" as const },
        },
      ],
      asks: [],
      asked: [],
      work: [],
    };
    const hostBridge = {
      close: vi.fn(),
      maximizeOrRestore: vi.fn(),
      minimize: vi.fn(),
      projectWindowCapability,
      resetBounds: vi.fn(),
      selectProjectRoot: vi.fn(),
      setSidebarMaterialPreference: vi.fn(),
      subscribeResolvedMaterial: vi.fn(() => () => undefined),
      hubAdministrationRequest: vi.fn(async (operation: string) => {
        if (operation === "connect-shares") {
          return { status: 200, body: sharedStatus };
        }
        if (operation === "connect-shares-page-get") {
          return {
            status: 200,
            body: {
              outcome: {
                kind: "ready",
                version: decodeCanvasVersion({
                  schemaVersion: CANVAS_SCHEMA_VERSION,
                  canvasId,
                  versionId,
                  sequence: 1,
                  definition: {
                    schemaVersion: CANVAS_SCHEMA_VERSION,
                    title: "Quarterly Plan",
                    blocks: [
                      decodeCanvasBlock({
                        blockId: "intro-1",
                        schemaVersion: CANVAS_SCHEMA_VERSION,
                        kind: "rich-text",
                        text: "Shared roadmap body.",
                      }),
                    ],
                    sourceManifest: [],
                    provenance: {
                      mode: THREAD_ROUTE.text,
                      hostId: LOCAL_HOST_ID,
                      projectId: null,
                      threadId,
                      actor: decodeCanvasActor({
                        kind: "local-user",
                        actorId: "00000000-0000-4000-8000-000000000000",
                      }),
                      providerInstanceId: decodeProviderInstanceId(
                        "00000000-0000-4000-8000-000000000003",
                      ),
                      modelId: decodeProviderModelId("octant-local"),
                      createdAt: nowIso,
                    },
                  },
                  createdBy: decodeCanvasActor({
                    kind: "local-user",
                    actorId: "00000000-0000-4000-8000-000000000000",
                  }),
                  createdAt: nowIso,
                }),
              },
              meta: {
                share: shareId,
                may: "view",
                standing: { kind: "in-step" },
                from: { name: "Anna", address: "anna@example.org" },
                title: "Quarterly Plan",
                passedOver: [],
              },
            },
          };
        }
        return { status: 404, body: undefined };
      }),
    } as unknown as OctantHostBridge;

    const user = userEvent.setup();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={codes()}
        hostBridge={hostBridge}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );

    await act(() => vi.dynamicImportSettled());
    await user.click(screen.getByRole("button", { name: "More destinations" }));
    await user.click(await screen.findByRole("menuitem", { name: "Artifacts" }));
    await act(() => vi.dynamicImportSettled());
    expect(await screen.findByRole("heading", { name: "Artifacts", level: 1 })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Shared" }));
    expect(await screen.findByText("Quarterly Plan")).toBeVisible();

    // Opening the shared item keeps ReaderPagesContainer mounted and shows SharedArtifactPage.
    await user.click(screen.getByRole("button", { name: "Open" }));
    await act(() => vi.dynamicImportSettled());
    const sharedPage = await screen.findByTestId("shared-artifact-page");
    expect(sharedPage).toBeVisible();
    expect(
      await within(sharedPage).findByRole("heading", { name: "Quarterly Plan", level: 1 }),
    ).toBeVisible();
    expect(document.querySelector(".workspace")).toHaveAttribute("hidden");

    // Back returns directly to Artifacts without unmounting into the workspace.
    await user.click(within(sharedPage).getByRole("button", { name: "Back" }));
    expect(screen.queryByTestId("shared-artifact-page")).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Artifacts", level: 1 })).toBeVisible();
  });
});
