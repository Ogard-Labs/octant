import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import { decodeAgentRunId } from "@octant/contracts/agent-run";
import { decodeThreadId } from "@octant/contracts/thread-id";
import {
  decodeThreadPendingRequest,
  type ThreadPendingRequest,
} from "@octant/contracts/pending-requests";
import { decodeThreadWithFolderGrant } from "@octant/contracts/folder-threads";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import {
  client,
  checkoutShellBootstrap,
  checkoutThreadId,
  codes,
  projectId,
  projectWindowCapability,
  projects,
  windowId,
  folderProjectId,
  folderProjects,
  folderThreadId,
} from "./App.test-fixtures";

/**
 * Choosing Review request on a waiting subagent's row, rendered through the
 * whole shell because the row is found in the palette and the parent thread
 * is opened by the shell: the list the row came from and the list the shell
 * opens threads from are read separately and can disagree for a moment.
 *
 * A suite of its own, as the thread-rest suite is: a full-shell render leaves
 * state the next one in the same file trips over.
 */
const runId = decodeAgentRunId("30000000-0000-4000-8000-000000000003");
const lateCheckoutThreadId = decodeThreadId("00000000-0000-4000-8000-0000000008f1");
const requestedAt = "2026-10-12T09:00:00.000Z";
const dockWait = { timeout: 5_000 };

function childRequest(input: {
  readonly mode: "code" | "work";
  readonly threadId: string;
  readonly threadTitle: string;
  readonly projectId: string;
}): ThreadPendingRequest {
  return decodeThreadPendingRequest({
    mode: input.mode,
    kind: "child-approval",
    projectId: input.projectId,
    threadId: input.threadId,
    threadTitle: input.threadTitle,
    child: { runId, role: "review", task: "Inspect parser" },
    text: "Run the parser tests?",
    requestedAt,
  });
}

/** The host's pending-requests route, which the shell reads through its own client. */
function hostListsPendingRequests(...requests: ReadonlyArray<ThreadPendingRequest>): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      // The client sends a `reads` word, so match the path and not the whole URL.
      if (new URL(url, "http://host.test").pathname !== "/api/pending-requests")
        throw new Error(`unexpected fetch ${url}`);
      return new Response(JSON.stringify({ requests, truncated: false }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
}

function agentRuns(): AgentRunClient {
  return {
    parentSummary: vi.fn(async (parentThreadId) => ({
      parentThreadId,
      entries: [
        {
          runId,
          task: "Inspect parser",
          lifecycleStatus: "running",
          parentThreadId,
          requestId: String(runId),
          role: "review",
          executionKind: "octant-managed",
          usageQuality: "unavailable",
          resultAcknowledgement: { required: false, acknowledged: false },
          version: 1,
          updatedAt: "2026-10-12T09:00:00.000Z",
        },
      ],
    })),
    conversation: vi.fn(async () => {
      throw new Error("No live transcript in this fixture");
    }),
    center: vi.fn(),
    snapshotCanvas: vi.fn(),
    acknowledge: vi.fn(),
    cancel: vi.fn(),
    steer: vi.fn(),
    retry: vi.fn(),
    resume: vi.fn(),
    usageResume: vi.fn(),
  } as never;
}

/** The fixture Code client, plus a second thread the list shows only once `lateListed()` says so. */
function codesWithLateThread(lateListed: () => boolean): CheckoutThreadClient {
  const base = codes();
  const late = async () => {
    const first = (await base.bootstrap()).threads[0];
    if (first === undefined) throw new Error("The Code fixture listed no thread.");
    return { ...first, id: lateCheckoutThreadId, title: "Late parent" };
  };
  return {
    ...base,
    navigation: vi.fn(async () => {
      const navigation = await base.navigation();
      return lateListed()
        ? ({ ...navigation, threads: [...navigation.threads, await late()] } as never)
        : navigation;
    }),
  };
}

async function reviewRequestFromPalette(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
  await user.keyboard("{Control>}k{/Control}");
  const search = await screen.findByRole("combobox", {
    name: "Search threads, Projects and commands",
  });
  await waitFor(() => expect(search).toHaveFocus());
  await user.keyboard("review request");
  const row = await screen.findByRole("option", { name: /Review request/ });
  await user.click(row);
}

function shell(input: {
  readonly checkoutThreadClient: CheckoutThreadClient;
  readonly agentRunClient: AgentRunClient;
  readonly shellClient?: ReturnType<typeof client>;
  readonly folderThreadClient?: unknown;
}) {
  return (
    <App
      agentRunClient={input.agentRunClient}
      checkoutThreadClient={input.checkoutThreadClient}
      isNarrow={false}
      launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
      projectClient={input.folderThreadClient === undefined ? projects() : folderProjects()}
      projectWindowCapability={projectWindowCapability}
      shellClient={input.shellClient ?? client(checkoutShellBootstrap())}
      {...(input.folderThreadClient === undefined
        ? {}
        : { folderThreadClient: input.folderThreadClient as never })}
    />
  );
}

// Review request opens the side panel and its Agents tab, two chunks the shell
// loads lazily. Their first load used to happen inside the first test's waits:
// on a loaded machine the Agents tab took longer than Testing Library's default
// second to appear, and Node 26 CI runners have taken several seconds for a
// cold chunk (see App.threadRest.test.tsx). Loading them here keeps that cost
// out of the tests; both still render through their lazy boundaries.
// The hook gets more than its default 10 s, which a cold import of both chunks
// on a busy runner can approach.
beforeAll(async () => {
  await Promise.all([import("./shell/RightUtilityDock"), import("./dockModules/AgentsModule")]);
}, 30_000);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Review request on a waiting subagent", () => {
  it("opens the listed parent thread on its Agents tab with that subagent", async () => {
    const user = userEvent.setup();
    const agentRunClient = agentRuns();
    hostListsPendingRequests(
      childRequest({
        mode: "code",
        threadId: String(checkoutThreadId),
        threadTitle: "Controller foundation",
        projectId: String(projectId),
      }),
    );
    render(
      shell({
        agentRunClient,
        checkoutThreadClient: codes(),
      }),
    );

    await reviewRequestFromPalette(user);

    // The detail waits on the run list's first read as well as a render.
    const dock = await screen.findByRole("complementary", { name: "Side panel" }, dockWait);
    expect(await within(dock).findByRole("region", { name: "Agent" }, dockWait)).toBeVisible();
    // The detail is on screen one commit before the effect that opens its
    // transcript runs, so the read is awaited rather than assumed.
    await waitFor(() => expect(agentRunClient.conversation).toHaveBeenCalledWith(runId));
  });

  it("reads the thread list once more and opens a parent that was not listed yet", async () => {
    const user = userEvent.setup();
    const agentRunClient = agentRuns();
    let listed = false;
    const checkoutThreadClient = codesWithLateThread(() => listed);
    const shellClient = client(checkoutShellBootstrap());
    hostListsPendingRequests(
      childRequest({
        mode: "code",
        threadId: String(lateCheckoutThreadId),
        threadTitle: "Late parent",
        projectId: String(projectId),
      }),
    );
    render(
      shell({
        agentRunClient,
        checkoutThreadClient,
        shellClient,
      }),
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    const readsBefore = vi.mocked(checkoutThreadClient.navigation).mock.calls.length;
    // The host lists the thread after the window's list was read and before Review request.
    listed = true;

    await reviewRequestFromPalette(user);

    await waitFor(() =>
      expect(shellClient.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: expect.objectContaining({
            kind: "open-surface",
            surface: expect.objectContaining({
              kind: "thread",
              threadId: lateCheckoutThreadId,
            }),
          }),
        }),
      ),
    );
    expect(vi.mocked(checkoutThreadClient.navigation).mock.calls.length).toBeGreaterThan(
      readsBefore,
    );
    expect(screen.queryByText(/could not open Late parent/)).not.toBeInTheDocument();
  });

  it("says so when the thread list still does not hold the parent after a re-read", async () => {
    const user = userEvent.setup();
    const shellClient = client(checkoutShellBootstrap());
    hostListsPendingRequests(
      childRequest({
        mode: "code",
        threadId: String(lateCheckoutThreadId),
        threadTitle: "Late parent",
        projectId: String(projectId),
      }),
    );
    render(
      shell({
        agentRunClient: agentRuns(),
        checkoutThreadClient: codesWithLateThread(() => false),
        shellClient,
      }),
    );

    await reviewRequestFromPalette(user);

    expect(
      await screen.findByText(/Octant could not open Late parent: this window no longer lists/),
    ).toBeVisible();
    expect(shellClient.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({ kind: "open-surface" }),
      }),
    );
  });

  it("switches a Code window to Work when the waiting subagent's parent is a folder thread", async () => {
    const user = userEvent.setup();
    const shellClient = client(checkoutShellBootstrap());
    const thread = decodeThreadWithFolderGrant({
      id: folderThreadId,
      projectId: folderProjectId,
      title: "Quarterly brief",
      lifecycle: "active",
      providerInstanceId: "90000000-0000-4000-8000-000000000001",
      modelId: "gpt-5",
      bindingRevisionId: "30000000-0000-4000-8000-000000000001",
      workingDirectory: ".",
      version: 1,
      createdAt: "2026-07-26T09:30:00.000Z",
      updatedAt: "2026-07-26T09:30:00.000Z",
    });
    const folderThreadNavigation = async () => ({ threads: [thread], runtime: [] });
    hostListsPendingRequests(
      childRequest({
        mode: "work",
        threadId: String(folderThreadId),
        threadTitle: "Quarterly brief",
        projectId: String(folderProjectId),
      }),
    );
    render(
      shell({
        agentRunClient: agentRuns(),
        checkoutThreadClient: codes(),
        shellClient,
        folderThreadClient: {
          bootstrap: vi.fn(folderThreadNavigation),
          navigation: vi.fn(folderThreadNavigation),
        },
      }),
    );

    await reviewRequestFromPalette(user);

    await waitFor(() =>
      expect(shellClient.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: expect.objectContaining({ kind: "set-active-mode", mode: "work" }),
        }),
      ),
    );
    await waitFor(() =>
      expect(shellClient.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: expect.objectContaining({
            kind: "open-surface",
            surface: expect.objectContaining({ kind: "thread", threadId: folderThreadId }),
          }),
        }),
      ),
    );
  });
});
