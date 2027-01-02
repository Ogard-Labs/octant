// @vitest-environment jsdom
import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { AppState } from "react-native";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { decodeThreadWithCheckout, decodeThreadWithFolderGrant } from "@octant/contracts";
import { ThemeProvider } from "../../design-system/theme";
import { catalogueFor } from "../language/catalogues";
import { speak } from "../language/translate";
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
  speak("en", undefined);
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
  projectNameOf?: (projectId: string) => string | undefined,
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
          ...(projectNameOf === undefined ? {} : { projectNameOf }),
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

describe("a proposal for another Project on the phone", () => {
  const AWAY = "20000000-0000-4000-8000-000000000002";
  const ENDED = "The thread that proposed this is no longer a coordinator.";
  const nameOf = (projectId: string) => (projectId === AWAY ? "Website" : undefined);
  const away = (fields: Record<string, unknown> = {}, entry: Record<string, unknown> = {}) => ({
    ...PENDING,
    proposal: {
      ...PENDING.proposal,
      projectId: AWAY,
      workerOptions: { executionPolicy: "approval-gated", branchBase: "trunk" },
      ...fields,
    },
    ...entry,
  });
  const HELD = { held: { heldAt: NOW, reason: "The disk is full." } };
  const button = (container: HTMLElement, label: string) =>
    [...container.querySelectorAll<HTMLElement>("[role=button]")].find(
      (candidate) => candidate.textContent === label,
    );

  it.each([
    ["sends no first message when the host sent it", "sent", 0],
    ["sends the first message once when the host did not", "not-sent", 1],
  ] as const)("%s, and prepares nothing there", async (_name, firstMessage, times) => {
    const host = pairedHost("running", { pending: away(), firstMessage });
    const container = await renderPanel(host.transport, true, undefined, nameOf);
    expect(container.textContent).toContain("Works in Website · Base: trunk");
    await approve(container);
    expect(container.textContent).toContain("Worker approved and started.");
    const kinds = host.calls
      .filter((call) => call.path === "/api/code/commands")
      .map((call) => JSON.parse(String(call.body)).kind);
    expect(kinds).not.toContain("prepare-code-project-checkout");
    expect(kinds.filter((kind) => kind === "start-provider-turn")).toHaveLength(times);
    expect(host.calls.filter((call) => call.path === "/api/code/evidence")).toHaveLength(times);
  });

  it.each([
    [
      { branchBase: "trunk", destinationFolder: "/repos/website/docs" },
      "Jobber i Website · Mappe: /repos/website/docs · Basebranch: trunk",
    ],
    [{}, "Jobber i Website · Basebranch: prosjektets egen"],
    [
      { baseFromDependency: true },
      "Jobber i Website · Starter fra branchen til arbeidet den venter på",
    ],
  ])("says where the work goes in the phone's language: %j", async (workerOptions, line) => {
    speak("nb", catalogueFor("nb"));
    const host = pairedHost("running", {
      pending: away({ workerOptions: { executionPolicy: "approval-gated", ...workerOptions } }),
    });
    const container = await renderPanel(host.transport, true, undefined, nameOf);
    expect(container.textContent).toContain(line);
  });

  it("names no Project the phone does not know", async () => {
    const host = pairedHost("running", { pending: away() });
    const container = await renderPanel(host.transport, true);
    expect(container.textContent).toContain("Works in another Project · Base: trunk");
  });

  const LOST = "The decision reply was lost. Refresh before deciding again.";
  it.each(
    ["Approve and start", "Decline"].flatMap((pressed) => [
      [pressed, "a 403", 403, "This phone can't decide here."] as const,
      [pressed, "a 500", 500, LOST] as const,
      [pressed, "a timeout", "timeout", LOST] as const,
    ]),
  )("after %s, says what %s means and keeps both buttons", async (pressed, _name, status, said) => {
    const host = pairedHost("running", {
      pending: away(),
      answer: { category: "unauthorized", message: "This phone can't decide here." },
      status,
    });
    const container = await renderPanel(host.transport, true, undefined, nameOf);
    await approve(container, pressed);
    expect(container.textContent).toContain(said);
    const decisions = host.calls.filter(({ path }) => path.endsWith("/proposals/commands"));
    expect(decisions).toHaveLength(1);
    for (const label of ["Approve and start", "Decline"]) {
      expect(button(container, label)).toBeDefined();
      expect(button(container, label)?.getAttribute("aria-disabled")).not.toBe("true");
    }
  });

  it("says why a held one cannot be approved, and takes it off hold", async () => {
    const host = pairedHost("running", {
      pending: away(HELD),
      answer: { status: "updated", proposal: away().proposal },
    });
    const container = await renderPanel(host.transport, true, undefined, nameOf);
    expect(container.textContent).toContain("Worker · on hold");
    expect(container.textContent).toContain(
      "On hold. The disk is full. Resume it before you approve it.",
    );
    expect(button(container, "Approve and start")?.getAttribute("aria-disabled")).toBe("true");
    await approve(container, "Resume");
    const commands = host.calls.filter(
      (call) => call.path === "/api/code/planner/proposals/commands",
    );
    expect(commands.map((call) => JSON.parse(String(call.body)))).toEqual([
      {
        kind: "resume-planner-work-proposal",
        proposalId: PENDING.proposal.id,
        expectedVersion: 1,
      },
    ]);
    expect(container.textContent).toContain("Resumed. The worker waits for your approval.");
  });

  it("offers only Decline for one a stopped coordinator left", async () => {
    const host = pairedHost("running", {
      pending: away(HELD, { approvalBlocked: ENDED }),
      answer: {
        status: "declined",
        proposal: { ...away().proposal, status: "declined", resolvedAt: NOW },
      },
    });
    const container = await renderPanel(host.transport, true, undefined, nameOf);
    expect(container.textContent).toContain(`${ENDED} It can't be approved now, only declined.`);
    expect(button(container, "Approve and start")?.getAttribute("aria-disabled")).toBe("true");
    expect(button(container, "Resume")).toBeUndefined();
    await approve(container, "Decline");
    expect(container.textContent).toContain("Worker declined.");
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
function pairedHost(
  turnState: "running" | "failed",
  options: {
    readonly pending?: { readonly proposal: Record<string, unknown> };
    /** Who sent the worker's first message, as the host says it. */
    readonly firstMessage?: "sent" | "not-sent";
    /** What the host answers a decision that creates nothing. */
    readonly answer?: Record<string, unknown>;
    readonly status?: number | "timeout";
  } = {},
) {
  const pending = options.pending ?? PENDING;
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
          proposals: created === undefined ? [pending] : [],
        });
      if (request.path === "/api/code/planner/proposals/commands") {
        if (options.status === "timeout")
          throw new DOMException("The operation timed out.", "TimeoutError");
        if (options.answer !== undefined)
          return Response.json(options.answer, { status: options.status ?? 200 });
        created = {
          ...coordinator,
          id: body.creation.threadId,
          projectId: body.creation.projectId,
          coordinator: undefined,
        };
        return Response.json({
          status: "confirmed",
          proposal: {
            ...pending.proposal,
            status: "confirmed",
            resolvedAt: NOW,
            createdThreadId: body.creation.threadId,
          },
          creation: { kind: "thread-created", thread: created },
          ...(options.firstMessage === undefined ? {} : { firstMessage: options.firstMessage }),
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
