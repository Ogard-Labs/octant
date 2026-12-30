// @vitest-environment jsdom
import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { AppState } from "react-native";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { decodeThreadWithCheckout, decodeThreadWithFolderGrant } from "@octant/contracts";
import { ThemeProvider } from "../../design-system/theme";
import { CoordinatorProposalsPanel } from "./CoordinatorProposalsPanel";
import type { ThreadRoutineScope } from "./threadRoutineScope";
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => undefined) }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const roots: Root[] = [];
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.replaceChildren();
});

const PROJECT = "20000000-0000-4000-8000-000000000001";
const COORDINATOR = "84000000-0000-4000-8000-000000000009";
const NOW = "2026-11-10T00:00:00.000Z";
const coordinator = decodeThreadWithCheckout({
  id: COORDINATOR,
  projectId: PROJECT,
  bindingRevisionId: "70000000-0000-4000-8000-000000000001",
  repositoryId: `repo_${"a".repeat(64)}`,
  checkoutId: "30000000-0000-4000-8000-000000000001",
  title: "Backlog",
  lifecycle: "active",
  coordinator: true,
  providerInstanceId: "60000000-0000-4000-8000-000000000001",
  modelId: "model-a",
  executionPolicy: "auto-accept-edits",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "feature/coordinate",
    remoteName: "origin",
    proposedBaseRepository: "octant/octant",
    proposedBaseBranch: "main",
    outcomeKind: "local-implementation",
    confirmedAt: NOW,
  },
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
});
const PENDING = {
  proposal: {
    id: "70000000-0000-4000-8000-000000000101",
    projectId: PROJECT,
    plannerThreadId: COORDINATOR,
    fromCoordinator: true,
    title: "Fix the flaky test",
    intent: "Find and fix it.",
    status: "pending",
    proposedAt: NOW,
    workerOptions: { executionPolicy: "approval-gated" },
  },
  proposalVersion: 1,
};

async function renderPanel(
  transport: MobileRemoteTransport,
  actsAsHostPerson: boolean,
  scope?: ThreadRoutineScope,
) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () =>
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(CoordinatorProposalsPanel, {
          transport,
          thread: coordinator,
          actsAsHostPerson,
          scope,
        }),
      }),
    ),
  );
  await act(async () => {
    await Promise.resolve();
  });
  return container;
}

describe("a coordinator's proposals on the phone", () => {
  it("shows a session the person did not pair a pending worker with its requested level and no decision", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: (async () =>
        Response.json({
          designation: { kind: "none", projectId: PROJECT, updatedAt: NOW },
          designationVersion: 0,
          proposals: [PENDING],
        })) as MobileRemoteTransport["authenticatedFetch"],
    };
    const container = await renderPanel(transport, false);
    const text = container.textContent ?? "";
    expect(text).toContain("Fix the flaky test");
    expect(text).toContain("Requested level: Ask first or lower");
    expect(text).toContain("Approve at a window on this computer.");
    expect(container.querySelectorAll("[role=button]")).toHaveLength(0);
  });

  it("links to a refresh in the named scope when a stale coordinator cannot decide", async () => {
    const host = pairedHost("running");
    const onRefresh = vi.fn();
    const container = await renderPanel(host.transport, true, {
      computer: "Studio",
      project: "Website",
      thread: "Release",
      coordinator: true,
      watchingOnly: false,
      actsAsHostPerson: true,
      connected: false,
      onRefresh,
      onDetails: vi.fn(),
    });
    expect(container.textContent).toContain("Website · Studio · Release");
    expect(container.textContent).toContain("Refresh to check worker proposals");
    expect(container.textContent).not.toContain("Approve and start");
    await act(async () =>
      container
        .querySelector<HTMLElement>('[data-testid="mobile-coordinator-proposals-help"]')
        ?.click(),
    );
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(host.calls.some((call) => call.path.includes("/commands"))).toBe(false);
  });

  it("approves a worker as it was asked for from a phone the person paired, then sends its request", async () => {
    const host = pairedHost("running");
    const container = await renderPanel(host.transport, true);
    expect(container.textContent).not.toContain("Approve at a window on this computer.");
    await approve(container);

    const confirm = host.calls.find((call) => call.path === "/api/code/planner/proposals/commands");
    expect(JSON.parse(String(confirm?.body))).toMatchObject({
      kind: "confirm-planner-work-proposal",
      proposalId: PENDING.proposal.id,
      expectedVersion: 1,
      creation: {
        kind: WIRE_THREAD_COMMAND.checkout.createManaged,
        projectId: PROJECT,
        providerInstanceId: coordinator.providerInstanceId,
        modelId: "model-a",
        executionPolicy: "approval-gated",
        sourceBranch: "main",
      },
    });
    // The worker's first message is the proposal's request, staged and started.
    const evidence = host.calls.find((call) => call.path === "/api/code/evidence");
    expect(evidence?.body).toBe("Find and fix it.");
    expect(host.startedThreadId()).toBe(host.createdThreadId());
    expect(container.textContent).toContain("Worker approved and started.");
  });

  it("says the worker's first turn did not start when the host answers it failed", async () => {
    const host = pairedHost("failed");
    const container = await renderPanel(host.transport, true);
    await approve(container);

    expect(host.startedThreadId()).toBe(host.createdThreadId());
    expect(container.textContent).not.toContain("Worker approved and started.");
    expect(container.textContent).toContain("Open it to retry.");
  });

  it("queues a worker that waits for earlier work and never says it started", async () => {
    const BUILD = "84000000-0000-4000-8000-000000000010";
    const WAITING = {
      ...PENDING,
      proposal: {
        ...PENDING.proposal,
        workerOptions: { executionPolicy: "approval-gated", after: [BUILD] },
      },
    };
    const calls: Array<{ readonly method: string; readonly path: string; readonly body?: string }> =
      [];
    let queued = false;
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: (async (request: { method: string; path: string; body?: string }) => {
        calls.push(request);
        if (request.method === "GET")
          return Response.json({
            designation: { kind: "none", projectId: PROJECT, updatedAt: NOW },
            designationVersion: 0,
            proposals: queued ? [] : [WAITING],
          });
        if (request.path === "/api/code/planner/proposals/commands") {
          queued = true;
          return Response.json({
            status: "queued",
            proposal: {
              ...WAITING.proposal,
              status: "queued",
              resolvedAt: NOW,
              stagedStartId: "90000000-0000-4000-8000-000000000001",
              waitingFor: [BUILD],
            },
            stagedStartId: "90000000-0000-4000-8000-000000000001",
            waitingFor: [BUILD],
          });
        }
        return Response.json({}, { status: 503 });
      }) as MobileRemoteTransport["authenticatedFetch"],
    };
    const container = await renderPanel(transport, true);
    // The phone cannot tell whether the earlier work is done, so the button
    // promises approval and not a start.
    expect(container.textContent).not.toContain("Approve and start");
    await approve(container, "Approve");

    const commands = calls.filter((call) => call.path === "/api/code/planner/proposals/commands");
    expect(commands).toHaveLength(1);
    expect(JSON.parse(String(commands[0]?.body))).toEqual({
      kind: "queue-planner-work-proposal",
      proposalId: WAITING.proposal.id,
      expectedVersion: 1,
    });
    // Nothing was created or started from the phone.
    expect(calls.some((call) => call.path === "/api/code/commands")).toBe(false);
    expect(container.textContent).toContain(
      "Worker approved. It starts when the work it waits for is done.",
    );
  });

  it("keeps foreground wakes on a single polling chain and ignores superseded reads", async () => {
    vi.useFakeTimers();
    const listeners = new Set<(state: string) => void>();
    vi.spyOn(AppState, "addEventListener").mockImplementation(((_event, listener) => {
      listeners.add(listener as (state: string) => void);
      return {
        remove: () => {
          listeners.delete(listener as (state: string) => void);
        },
      };
    }) as typeof AppState.addEventListener);

    const pendingResponses: Array<(response: Response) => void> = [];
    let fetchCount = 0;
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: (async () => {
        fetchCount += 1;
        if (fetchCount <= 2) {
          return new Promise<Response>((resolve) => {
            pendingResponses.push(resolve);
          });
        }
        return Response.json({
          designation: { kind: "none", projectId: PROJECT, updatedAt: NOW },
          designationVersion: 0,
          proposals: [{ ...PENDING, proposal: { ...PENDING.proposal, title: "Fresh after wake" } }],
        });
      }) as MobileRemoteTransport["authenticatedFetch"],
    };

    const container = await renderPanel(transport, false);
    expect(fetchCount).toBe(1);

    // Background and return while read #1 is still pending.
    for (const listener of listeners) listener("background");
    for (const listener of listeners) listener("active");
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchCount).toBe(2);

    // Read #2 resolves with newer data, then stale read #1 resolves later.
    await act(async () => {
      pendingResponses[1]?.(
        Response.json({
          designation: { kind: "none", projectId: PROJECT, updatedAt: NOW },
          designationVersion: 0,
          proposals: [{ ...PENDING, proposal: { ...PENDING.proposal, title: "Fresh after wake" } }],
        }),
      );
      await Promise.resolve();
    });
    await act(async () => {
      pendingResponses[0]?.(
        Response.json({
          designation: { kind: "none", projectId: PROJECT, updatedAt: NOW },
          designationVersion: 0,
          proposals: [
            { ...PENDING, proposal: { ...PENDING.proposal, title: "Stale before wake" } },
          ],
        }),
      );
      await Promise.resolve();
    });
    expect(container.textContent).toContain("Fresh after wake");
    expect(container.textContent).not.toContain("Stale before wake");

    // Advancing one poll interval triggers exactly one poll, not two.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetchCount).toBe(3);
  });

  it("loads and approves a Work coordinator proposal over the remote session", async () => {
    const workCoordinator = decodeThreadWithFolderGrant({
      id: COORDINATOR,
      projectId: PROJECT,
      bindingRevisionId: "70000000-0000-4000-8000-000000000001",
      workingDirectory: ".",
      title: "Sprint Work Coordinator",
      lifecycle: "active",
      providerInstanceId: "60000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const workPending = {
      proposal: {
        id: "70000000-0000-4000-8000-000000000202",
        projectId: PROJECT,
        coordinatorThreadId: COORDINATOR,
        title: "Draft launch checklist",
        intent: "Prepare launch notes and verify docs.",
        status: "pending",
        proposedAt: NOW,
        workerOptions: { access: "ask-first" },
      },
      proposalVersion: 2,
    };
    const calls: Array<{ readonly method: string; readonly path: string; readonly body?: string }> =
      [];
    let created: Record<string, unknown> | undefined;
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: (async (request: { method: string; path: string; body?: string }) => {
        calls.push(request);
        const body = request.body === undefined ? undefined : JSON.parse(String(request.body));
        if (request.path === `/api/work/coordinator/${PROJECT}` && request.method === "GET") {
          return Response.json({
            designation: {
              kind: "designated",
              projectId: PROJECT,
              coordinatorThreadId: COORDINATOR,
              designatedAt: NOW,
            },
            designationVersion: 1,
            proposals: created === undefined ? [workPending] : [],
          });
        }
        if (request.path === "/api/work/coordinator/proposals/commands") {
          created = {
            ...workCoordinator,
            id: body.creation.threadId,
            title: body.creation.title,
            coordinatorThreadId: COORDINATOR,
          };
          return Response.json({
            status: "confirmed",
            proposal: {
              ...workPending.proposal,
              status: "confirmed",
              resolvedAt: NOW,
              createdThreadId: body.creation.threadId,
            },
            creation: { kind: "thread-created", thread: created },
          });
        }
        if (request.path === "/api/work/turns") {
          return Response.json({
            kind: "accepted",
            turn: {
              requestId: body.requestId,
              threadId: body.threadId,
              turnId: body.turnId,
              projectId: PROJECT,
              authority: body.authority,
              status: "accepted",
              prompt: body.prompt,
              transcript: [{ role: "user", text: body.prompt }],
              capabilities: {
                workspace: "project-backed",
                confinement: "project-root-confined",
                shell: "denied",
                git: "denied",
                worktree: "denied",
                pullRequest: "denied",
                code: "denied",
              },
              version: 1,
              acceptedAt: NOW,
              updatedAt: NOW,
            },
          });
        }
        return Response.json({}, { status: 404 });
      }) as MobileRemoteTransport["authenticatedFetch"],
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(CoordinatorProposalsPanel, {
            mode: "work",
            transport,
            thread: workCoordinator,
            actsAsHostPerson: true,
          }),
        }),
      ),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(container.textContent).toContain("Draft launch checklist");
    expect(container.textContent).toContain("Requested level: Ask first or lower");
    await approve(container);
    expect(calls.some((call) => call.path === "/api/work/coordinator/proposals/commands")).toBe(
      true,
    );
    expect(calls.some((call) => call.path === "/api/work/turns")).toBe(true);
    expect(container.textContent).toContain("Worker approved and started.");
  });
});

async function approve(container: HTMLElement, label = "Approve and start") {
  const button = [...container.querySelectorAll<HTMLElement>("[role=button]")].find(
    (candidate) => candidate.textContent === label,
  );
  if (button === undefined) throw new Error(`No ${label} button.`);
  await act(async () => button.click());
  for (let round = 0; round < 5; round += 1)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
}

/** A host that creates the worker and answers its first turn's start with `turnState`. */
function pairedHost(turnState: "running" | "failed") {
  const calls: Array<{ readonly method: string; readonly path: string; readonly body?: string }> =
    [];
  let created: Record<string, unknown> | undefined;
  let startedThreadId: string | undefined;
  const checkout = {
    id: coordinator.checkoutId,
    repositoryId: coordinator.repositoryId,
    kind: "existing-worktree",
    availability: "available",
    head: { kind: "branch", name: "main", oid: "a".repeat(40) },
    observedAt: NOW,
  };
  const transport: MobileRemoteTransport = {
    hostId: "host-1",
    authenticatedFetch: (async (request: { method: string; path: string; body?: string }) => {
      calls.push(request);
      const body =
        request.body === undefined || request.path === "/api/code/evidence"
          ? undefined
          : JSON.parse(String(request.body));
      if (request.path.startsWith("/api/code/planner/") && request.method === "GET")
        return Response.json({
          designation: { kind: "none", projectId: PROJECT, updatedAt: NOW },
          designationVersion: 0,
          proposals: created === undefined ? [PENDING] : [],
        });
      if (request.path === "/api/code/planner/proposals/commands") {
        created = { ...coordinator, id: body.creation.threadId, coordinator: undefined };
        return Response.json({
          status: "confirmed",
          proposal: {
            ...PENDING.proposal,
            status: "confirmed",
            resolvedAt: NOW,
            createdThreadId: body.creation.threadId,
          },
          creation: { kind: "thread-created", thread: created },
        });
      }
      if (request.path === "/api/code/bootstrap")
        return Response.json({
          settings: {
            defaultExecutionPolicy: "approval-gated",
            defaultPermissionPersistence: "current-session",
            requireGitRepository: true,
            defaultDiffLayout: "unified",
            updatedAt: NOW,
            version: 1,
          },
          threads: created === undefined ? [] : [created],
          checkouts: [checkout],
          activity: [],
        });
      if (request.path === "/api/code/evidence")
        return Response.json({
          contentId: "60000000-0000-4000-8000-000000000001",
          digest: "a".repeat(64),
          byteLength: 16,
        });
      if (request.path === "/api/code/commands" && body.kind === "prepare-code-project-checkout")
        return Response.json({
          kind: "checkout-prepared",
          bindingRevisionId: "70000000-0000-4000-8000-000000000002",
          checkout,
        });
      if (request.path === "/api/code/commands" && body.kind === "start-provider-turn") {
        startedThreadId = body.threadId;
        return Response.json({
          kind: "provider-turn-state",
          operationId: body.operationId,
          state: turnState,
        });
      }
      return Response.json({}, { status: 503 });
    }) as MobileRemoteTransport["authenticatedFetch"],
  };
  return {
    transport,
    calls,
    createdThreadId: () => created?.["id"],
    startedThreadId: () => startedThreadId,
  };
}
