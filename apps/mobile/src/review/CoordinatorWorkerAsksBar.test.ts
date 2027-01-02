// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { CoordinatorWorkerAsksBar, isProtectedWorkerAsk } from "./CoordinatorWorkerAsksBar";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-local-authentication", () => ({}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => true) }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo-haptics", () => ({
  impactAsync: vi.fn(async () => undefined),
  notificationAsync: vi.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success" },
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  withAlpha: (color: string) => color,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const HOST_ID = "host-1";
const COORD_ID = "11111111-1111-4111-8111-111111111111";
const WORKER_1_ID = "22222222-2222-4222-8222-222222222222";
const WORKER_2_ID = "33333333-3333-4333-8333-333333333333";
const CHECKOUT_1_ID = "44444444-4444-4444-8444-444444444444";
const CHECKOUT_2_ID = "44444444-4444-4444-8444-444444444445";
const APPROVAL_1_ID = "55555555-5555-4555-8555-555555555555";
const PROJECT_ID = "66666666-6666-4666-8666-666666666666";
const NOW = "2026-12-29T10:00:00.000Z";

const coordinatorRow: MobileInboxRow = {
  hostId: HOST_ID,
  mode: "code",
  threadId: COORD_ID,
  title: "Release coordinator",
  status: "active",
  freshness: NOW,
  coordinator: true,
};

const worker1: MobileInboxRow = {
  hostId: HOST_ID,
  mode: "code",
  threadId: WORKER_1_ID,
  projectId: PROJECT_ID,
  title: "Installer build",
  status: "active",
  freshness: NOW,
  coordinatorThreadId: COORD_ID,
  live: "needs-input",
  waitingAsk: { label: "Approval", text: "Run installer signing script" },
};

const worker2: MobileInboxRow = {
  hostId: HOST_ID,
  mode: "code",
  threadId: WORKER_2_ID,
  projectId: PROJECT_ID,
  title: "Docs check",
  status: "active",
  freshness: NOW,
  coordinatorThreadId: COORD_ID,
  live: "needs-input",
  waitingAsk: { label: "Question", text: "Include preview notes?", question: true },
};

const directedRow: MobileInboxRow = { ...worker1, directorThreadId: COORD_ID };
delete (directedRow as { coordinatorThreadId?: string }).coordinatorThreadId;

const mounted: Array<{ root: Root; container: HTMLDivElement }> = [];

function renderNode(node: ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(createElement(ThemeProvider, null, node)));
  mounted.push({ root, container });
  return { container, root };
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
}

afterEach(() => {
  while (mounted.length > 0) {
    const entry = mounted.pop();
    if (entry === undefined) continue;
    act(() => entry.root.unmount());
    entry.container.remove();
  }
  document.body.replaceChildren();
});

describe("CoordinatorWorkerAsksBar inline mobile answering", () => {
  it("lists the waiting question of a thread a person put there, and names the coordinator on it", () => {
    const coordinator = renderNode(
      createElement(CoordinatorWorkerAsksBar, {
        selected: coordinatorRow,
        rows: [coordinatorRow, directedRow],
        onOpenThread: vi.fn(),
      }),
    );
    expect(
      coordinator.container.querySelector(
        `[data-testid="mobile-coordinator-worker-row-${WORKER_1_ID}"]`,
      ),
    ).not.toBeNull();
    const own = renderNode(
      createElement(CoordinatorWorkerAsksBar, {
        selected: directedRow,
        rows: [coordinatorRow, directedRow],
        onOpenThread: vi.fn(),
      }),
    );
    expect(own.container.textContent).toContain("Directed by Release coordinator");
    expect(own.container.textContent).not.toContain("Worker of");
  });

  it("presents one waiting worker at a time with pager controls and advances when resolved", async () => {
    const onOpenThread = vi.fn();
    const { container, root } = renderNode(
      createElement(CoordinatorWorkerAsksBar, {
        selected: coordinatorRow,
        rows: [coordinatorRow, worker1, worker2],
        onOpenThread,
      }),
    );

    expect(container.textContent).toContain("2 workers waiting");
    expect(
      container.querySelector('[data-testid="mobile-coordinator-ask-position"]')?.textContent,
    ).toBe("1 of 2");
    expect(
      container.querySelector(`[data-testid="mobile-coordinator-worker-row-${WORKER_1_ID}"]`),
    ).not.toBeNull();
    expect(
      container.querySelector(`[data-testid="mobile-coordinator-worker-row-${WORKER_2_ID}"]`),
    ).toBeNull();

    const next = container.querySelector<HTMLElement>(
      '[data-testid="mobile-coordinator-ask-next"]',
    );
    await act(async () => next?.click());
    expect(
      container.querySelector('[data-testid="mobile-coordinator-ask-position"]')?.textContent,
    ).toBe("2 of 2");
    expect(
      container.querySelector(`[data-testid="mobile-coordinator-worker-row-${WORKER_2_ID}"]`),
    ).not.toBeNull();

    const { waitingAsk: _resolvedAsk, ...worker2Working } = worker2;
    act(() =>
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(CoordinatorWorkerAsksBar, {
            selected: coordinatorRow,
            rows: [coordinatorRow, worker1, { ...worker2Working, live: "working" }],
            onOpenThread,
          }),
        ),
      ),
    );
    expect(
      container.querySelector(`[data-testid="mobile-coordinator-worker-row-${WORKER_1_ID}"]`),
    ).not.toBeNull();
    expect(container.querySelector('[data-testid="mobile-coordinator-ask-pager"]')).toBeNull();
  });

  it("answers a worker approval inline using the original worker request and device identity", async () => {
    const postedBodies: Array<Record<string, unknown>> = [];
    const onAnswered = vi.fn();
    const transport: MobileRemoteTransport = {
      hostId: HOST_ID,
      authenticatedFetch: vi.fn(async (input) => {
        if (input.method === "GET" && input.path.startsWith("/api/pending-requests")) {
          return new Response(
            JSON.stringify({
              requests: [
                {
                  mode: "code",
                  kind: "approval",
                  projectId: PROJECT_ID,
                  threadId: WORKER_1_ID,
                  threadTitle: worker1.title,
                  requestedAt: NOW,
                  text: "Run installer signing script",
                  answer: {
                    threadId: WORKER_1_ID,
                    checkoutId: CHECKOUT_1_ID,
                    approvalId: APPROVAL_1_ID,
                  },
                },
              ],
              truncated: false,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (input.method === "PUT" && input.path === "/api/code/evidence") {
          return new Response(
            JSON.stringify({
              contentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              digest: "a".repeat(64),
              byteLength: String(input.body ?? "").length,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (input.method === "POST") {
          const command = JSON.parse(String(input.body ?? "{}")) as Record<string, unknown>;
          postedBodies.push(command);
          return new Response(
            JSON.stringify({
              kind: "provider-turn-state",
              operationId: command.operationId,
              state: "running",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("{}", { status: 404 });
      }),
    };

    const { container } = renderNode(
      createElement(CoordinatorWorkerAsksBar, {
        selected: coordinatorRow,
        rows: [coordinatorRow, worker1],
        onOpenThread: vi.fn(),
        transport,
        actsAsHostPerson: true,
        authenticator: {
          hasDeviceCredential: async () => true,
          authenticate: async () => "confirmed" as const,
        },
        onAnswered,
      }),
    );
    await flush();

    expect(container.querySelector('[data-testid="mobile-code-approval-card"]')).not.toBeNull();
    expect(container.textContent).toContain("Run installer signing script");

    const allow = [...container.querySelectorAll<HTMLElement>('[role="button"]')].find(
      (button) => button.textContent?.trim() === "Allow once",
    );
    expect(allow).toBeTruthy();
    await act(async () => allow?.click());
    await flush();

    expect(postedBodies).toHaveLength(1);
    expect(postedBodies[0]).toMatchObject({
      kind: "answer-provider-approval",
      threadId: WORKER_1_ID,
      checkoutId: CHECKOUT_1_ID,
      approvalId: APPROVAL_1_ID,
      decision: "approved",
    });
    expect(onAnswered).toHaveBeenCalled();
  });

  it("explains when the host rejects a stale or already-answered worker approval and refreshes", async () => {
    const onAnswered = vi.fn();
    const transport: MobileRemoteTransport = {
      hostId: HOST_ID,
      authenticatedFetch: vi.fn(async (input) => {
        if (input.method === "GET" && input.path.startsWith("/api/pending-requests")) {
          return new Response(
            JSON.stringify({
              requests: [
                {
                  mode: "code",
                  kind: "approval",
                  projectId: PROJECT_ID,
                  threadId: WORKER_1_ID,
                  threadTitle: worker1.title,
                  requestedAt: NOW,
                  text: "Run installer signing script",
                  answer: {
                    threadId: WORKER_1_ID,
                    checkoutId: CHECKOUT_1_ID,
                    approvalId: APPROVAL_1_ID,
                  },
                },
              ],
              truncated: false,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        const command = JSON.parse(String(input.body ?? "{}")) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            kind: "operation-failed",
            operationId: command.operationId,
            failure: {
              category: "stale",
              message: "That request was already answered on another device.",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    };

    const { container } = renderNode(
      createElement(CoordinatorWorkerAsksBar, {
        selected: coordinatorRow,
        rows: [coordinatorRow, worker1],
        onOpenThread: vi.fn(),
        transport,
        actsAsHostPerson: true,
        authenticator: {
          hasDeviceCredential: async () => true,
          authenticate: async () => "confirmed" as const,
        },
        onAnswered,
      }),
    );
    await flush();

    const deny = [...container.querySelectorAll<HTMLElement>('[role="button"]')].find(
      (button) => button.textContent?.trim() === "Deny",
    );
    expect(deny).toBeTruthy();
    await act(async () => deny?.click());
    await flush();

    expect(
      container.querySelector('[data-testid="mobile-code-approval-note"]')?.textContent,
    ).toContain("That request was already answered on another device.");
    expect(onAnswered).toHaveBeenCalled();
  });

  it("blocks inline answering when offline, read-only, or on a protected secret/sign-in ask", async () => {
    const transport: MobileRemoteTransport = {
      hostId: HOST_ID,
      authenticatedFetch: vi.fn(
        async () =>
          new Response(JSON.stringify({ requests: [], truncated: false }), { status: 200 }),
      ),
    };

    const offlineView = renderNode(
      createElement(CoordinatorWorkerAsksBar, {
        selected: coordinatorRow,
        rows: [coordinatorRow, worker1],
        onOpenThread: vi.fn(),
        transport,
        offline: true,
      }),
    );
    expect(
      offlineView.container.querySelector(
        `[data-testid="mobile-coordinator-worker-offline-${WORKER_1_ID}"]`,
      )?.textContent,
    ).toContain("Reconnect to answer this worker's request.");

    const protectedWorker: MobileInboxRow = {
      ...worker1,
      waitingAsk: {
        label: "Question",
        text: "super-secret-value",
        question: true,
        secret: true,
        protectedKind: "secret",
        requiresHostHandOff: true,
      },
    };
    expect(isProtectedWorkerAsk(protectedWorker.waitingAsk)).toBe(true);
    const protectedView = renderNode(
      createElement(CoordinatorWorkerAsksBar, {
        selected: coordinatorRow,
        rows: [coordinatorRow, protectedWorker],
        onOpenThread: vi.fn(),
        transport,
      }),
    );
    expect(
      protectedView.container.querySelector(
        `[data-testid="mobile-coordinator-worker-protected-${WORKER_1_ID}"]`,
      )?.textContent,
    ).toContain("Open this worker to answer this protected request safely.");
    expect(protectedView.container.textContent).not.toContain("super-secret-value");
    expect(
      protectedView.container.querySelector('[data-testid="mobile-code-question"]'),
    ).toBeNull();

    const readonlyView = renderNode(
      createElement(CoordinatorWorkerAsksBar, {
        selected: coordinatorRow,
        rows: [coordinatorRow, worker1],
        onOpenThread: vi.fn(),
        transport,
        watchingOnly: true,
      }),
    );
    await flush();
    expect(
      readonlyView.container.querySelector(
        `[data-testid="mobile-coordinator-worker-readonly-${WORKER_1_ID}"]`,
      )?.textContent,
    ).toContain("Read-only access on this device.");
  });

  it("pages individual requests on one worker (2 questions + 1 approval) and advances after settlement", async () => {
    const q1Id = "77777777-7777-4777-8777-777777777771";
    const q2Id = "77777777-7777-4777-8777-777777777772";
    const a1Id = "77777777-7777-4777-8777-777777777773";
    let pendingRequests: Array<Record<string, unknown>> = [
      {
        mode: "code",
        kind: "question",
        projectId: PROJECT_ID,
        threadId: WORKER_1_ID,
        threadTitle: worker1.title,
        requestedAt: "2026-12-29T10:00:01.000Z",
        text: "First question prompt?",
        options: [{ label: "Alpha" }],
        answer: {
          threadId: WORKER_1_ID,
          checkoutId: CHECKOUT_1_ID,
          requestId: q1Id,
        },
      },
      {
        mode: "code",
        kind: "question",
        projectId: PROJECT_ID,
        threadId: WORKER_1_ID,
        threadTitle: worker1.title,
        requestedAt: "2026-12-29T10:00:02.000Z",
        text: "Second question prompt?",
        options: [{ label: "Beta" }],
        answer: {
          threadId: WORKER_1_ID,
          checkoutId: CHECKOUT_1_ID,
          requestId: q2Id,
        },
      },
      {
        mode: "code",
        kind: "approval",
        projectId: PROJECT_ID,
        threadId: WORKER_1_ID,
        threadTitle: worker1.title,
        requestedAt: "2026-12-29T10:00:03.000Z",
        text: "Approve release command",
        answer: {
          threadId: WORKER_1_ID,
          checkoutId: CHECKOUT_1_ID,
          approvalId: a1Id,
        },
      },
    ];
    const onAnswered = vi.fn();
    const transport: MobileRemoteTransport = {
      hostId: HOST_ID,
      authenticatedFetch: vi.fn(async (input) => {
        if (input.method === "GET" && input.path.startsWith("/api/pending-requests")) {
          return new Response(JSON.stringify({ requests: pendingRequests, truncated: false }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (input.method === "PUT" && input.path === "/api/code/evidence") {
          return new Response(
            JSON.stringify({
              contentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              digest: "a".repeat(64),
              byteLength: String(input.body ?? "").length,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (input.method === "POST") {
          const command = JSON.parse(String(input.body ?? "{}")) as Record<string, unknown>;
          if (command.kind === "answer-provider-approval") {
            pendingRequests = pendingRequests.filter(
              (req) => (req.answer as Record<string, unknown>)?.approvalId !== command.approvalId,
            );
          }
          return new Response(
            JSON.stringify({
              kind: "provider-turn-state",
              operationId: command.operationId,
              state: "running",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("{}", { status: 404 });
      }),
    };

    const { container } = renderNode(
      createElement(CoordinatorWorkerAsksBar, {
        selected: coordinatorRow,
        rows: [coordinatorRow, worker1],
        onOpenThread: vi.fn(),
        transport,
        actsAsHostPerson: true,
        authenticator: {
          hasDeviceCredential: async () => true,
          authenticate: async () => "confirmed" as const,
        },
        onAnswered,
      }),
    );
    await flush();

    // Pager shows 1 of 3 individual requests and renders ONLY request 1.
    expect(
      container.querySelector('[data-testid="mobile-coordinator-ask-position"]')?.textContent,
    ).toBe("1 of 3");
    expect(container.querySelectorAll('[data-testid="mobile-code-question"]')).toHaveLength(1);
    expect(container.querySelector('[data-testid="mobile-code-approval-card"]')).toBeNull();
    expect(container.textContent).toContain("First question prompt?");
    expect(container.textContent).not.toContain("Second question prompt?");
    expect(container.textContent).not.toContain("Approve release command");

    // Advancing shows ONLY request 2.
    const next = container.querySelector<HTMLElement>(
      '[data-testid="mobile-coordinator-ask-next"]',
    );
    await act(async () => next?.click());
    await flush();
    expect(
      container.querySelector('[data-testid="mobile-coordinator-ask-position"]')?.textContent,
    ).toBe("2 of 3");
    expect(container.querySelectorAll('[data-testid="mobile-code-question"]')).toHaveLength(1);
    expect(container.textContent).toContain("Second question prompt?");
    expect(container.textContent).not.toContain("First question prompt?");

    // Advancing again shows ONLY request 3 (the approval).
    await act(async () => next?.click());
    await flush();
    expect(
      container.querySelector('[data-testid="mobile-coordinator-ask-position"]')?.textContent,
    ).toBe("3 of 3");
    expect(container.querySelectorAll('[data-testid="mobile-code-approval-card"]')).toHaveLength(1);
    expect(container.querySelector('[data-testid="mobile-code-question"]')).toBeNull();
    expect(container.textContent).toContain("Approve release command");

    // Settling request 3 refreshes the authoritative pending list and clamps cleanly to 2 of 2.
    const allow = [...container.querySelectorAll<HTMLElement>('[role="button"]')].find(
      (button) => button.textContent?.trim() === "Allow once",
    );
    expect(allow).toBeTruthy();
    await act(async () => allow?.click());
    await flush();
    expect(onAnswered).toHaveBeenCalled();
    expect(
      container.querySelector('[data-testid="mobile-coordinator-ask-position"]')?.textContent,
    ).toBe("2 of 2");
    expect(container.textContent).toContain("Second question prompt?");
  });

  it("classifies a secret: true question labeled Question as protected from host payload and suppresses preview text", async () => {
    const secretQId = "88888888-8888-4888-8888-888888888881";
    const transport: MobileRemoteTransport = {
      hostId: HOST_ID,
      authenticatedFetch: vi.fn(async (input) => {
        if (input.method === "GET" && input.path.startsWith("/api/pending-requests")) {
          return new Response(
            JSON.stringify({
              requests: [
                {
                  mode: "code",
                  kind: "question",
                  projectId: PROJECT_ID,
                  threadId: WORKER_1_ID,
                  threadTitle: worker1.title,
                  requestedAt: NOW,
                  text: "Enter signing passphrase xyz-secret-999",
                  options: [],
                  secret: true,
                  answer: {
                    threadId: WORKER_1_ID,
                    checkoutId: CHECKOUT_1_ID,
                    requestId: secretQId,
                  },
                },
              ],
              truncated: false,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("{}", { status: 404 });
      }),
    };

    const { container } = renderNode(
      createElement(CoordinatorWorkerAsksBar, {
        selected: coordinatorRow,
        rows: [coordinatorRow, worker1],
        onOpenThread: vi.fn(),
        transport,
      }),
    );
    await flush();

    expect(
      container.querySelector(`[data-testid="mobile-coordinator-worker-protected-${WORKER_1_ID}"]`)
        ?.textContent,
    ).toContain("Open this worker to answer this protected request safely.");
    expect(container.textContent).toContain("Question");
    expect(container.textContent).not.toContain("xyz-secret-999");
    expect(container.querySelector('[data-testid="mobile-code-question"]')).toBeNull();
  });

  it("reconciles cleanly when the same worker asks a new question after answering its last one, when settled externally, or when refresh fails", async () => {
    const q1Id = "99999999-9999-4999-8999-999999999991";
    const q2Id = "99999999-9999-4999-8999-999999999992";
    const q3Id = "99999999-9999-4999-8999-999999999993";
    let failNextFetch = false;
    let pendingRequests: Array<Record<string, unknown>> = [
      {
        mode: "code",
        kind: "question",
        projectId: PROJECT_ID,
        threadId: WORKER_1_ID,
        threadTitle: worker1.title,
        requestedAt: "2026-12-29T10:00:01.000Z",
        text: "Initial worker question?",
        options: [{ label: "Yes" }],
        answer: {
          threadId: WORKER_1_ID,
          checkoutId: CHECKOUT_1_ID,
          requestId: q1Id,
        },
      },
    ];
    const transport: MobileRemoteTransport = {
      hostId: HOST_ID,
      authenticatedFetch: vi.fn(async (input) => {
        if (input.method === "GET" && input.path.startsWith("/api/pending-requests")) {
          if (failNextFetch) {
            failNextFetch = false;
            throw new Error("Temporary network error");
          }
          return new Response(JSON.stringify({ requests: pendingRequests, truncated: false }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (input.method === "PUT" && input.path === "/api/code/evidence") {
          return new Response(
            JSON.stringify({
              contentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              digest: "a".repeat(64),
              byteLength: String(input.body ?? "").length,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (input.method === "POST") {
          const command = JSON.parse(String(input.body ?? "{}")) as Record<string, unknown>;
          pendingRequests = [];
          return new Response(
            JSON.stringify({
              kind: "provider-turn-state",
              operationId: command.operationId,
              state: "running",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("{}", { status: 404 });
      }),
    };

    const workerWithQ1: MobileInboxRow = {
      ...worker1,
      freshness: "2026-12-29T10:00:01.000Z",
      waitingAsk: {
        requestId: q1Id,
        askKind: "question",
        label: "Question",
        text: "Initial worker question?",
        question: true,
      },
    };
    const { container, root } = renderNode(
      createElement(CoordinatorWorkerAsksBar, {
        selected: coordinatorRow,
        rows: [coordinatorRow, workerWithQ1],
        onOpenThread: vi.fn(),
        transport,
        actsAsHostPerson: true,
      }),
    );
    await flush();
    expect(container.textContent).toContain("Initial worker question?");

    // (a) Answer worker A's last question: bar clears immediately.
    const optionBtn = [
      ...container.querySelectorAll<HTMLElement>('[role="radio"], [role="button"]'),
    ].find((button) => button.textContent?.includes("Yes"));
    expect(optionBtn).toBeTruthy();
    await act(async () => optionBtn?.click());
    const submitBtn = container.querySelector<HTMLElement>(
      '[data-testid="mobile-questionnaire-submit"]',
    );
    if (submitBtn !== null) {
      await act(async () => submitBtn.click());
    }
    await flush();
    expect(container.textContent).not.toContain("Initial worker question?");

    // Worker A later asks a brand new question while still being the same child worker id.
    pendingRequests = [
      {
        mode: "code",
        kind: "question",
        projectId: PROJECT_ID,
        threadId: WORKER_1_ID,
        threadTitle: worker1.title,
        requestedAt: "2026-12-29T10:05:00.000Z",
        text: "Brand new follow-up question?",
        options: [{ label: "Proceed" }],
        answer: {
          threadId: WORKER_1_ID,
          checkoutId: CHECKOUT_1_ID,
          requestId: q2Id,
        },
      },
    ];
    const workerWithQ2: MobileInboxRow = {
      ...worker1,
      freshness: "2026-12-29T10:05:00.000Z",
      waitingAsk: {
        requestId: q2Id,
        askKind: "question",
        label: "Question",
        text: "Brand new follow-up question?",
        question: true,
      },
    };
    act(() =>
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(CoordinatorWorkerAsksBar, {
            selected: coordinatorRow,
            rows: [coordinatorRow, workerWithQ2],
            onOpenThread: vi.fn(),
            transport,
            actsAsHostPerson: true,
          }),
        ),
      ),
    );
    await flush();
    expect(container.textContent).toContain("Brand new follow-up question?");

    // (b) External settlement removes worker A's question and inbox updates to working: bar clears cleanly.
    pendingRequests = [];
    const { waitingAsk: _cleared, ...workerWorking } = workerWithQ2;
    act(() =>
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(CoordinatorWorkerAsksBar, {
            selected: coordinatorRow,
            rows: [
              coordinatorRow,
              { ...workerWorking, live: "working", freshness: "2026-12-29T10:06:00.000Z" },
            ],
            onOpenThread: vi.fn(),
            transport,
            actsAsHostPerson: true,
          }),
        ),
      ),
    );
    await flush();
    expect(container.textContent).not.toContain("Brand new follow-up question?");
    expect(container.querySelector('[data-testid="mobile-code-question"]')).toBeNull();

    // (c) Failed refresh when a newer inbox ask arrives must NOT freeze stale empty state.
    failNextFetch = true;
    const workerWithQ3: MobileInboxRow = {
      ...worker1,
      freshness: "2026-12-29T10:07:00.000Z",
      waitingAsk: {
        requestId: q3Id,
        askKind: "question",
        label: "Question",
        text: "Fresh ask during transient fetch failure?",
        question: true,
      },
    };
    act(() =>
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(CoordinatorWorkerAsksBar, {
            selected: coordinatorRow,
            rows: [coordinatorRow, workerWithQ3],
            onOpenThread: vi.fn(),
            transport,
            actsAsHostPerson: true,
          }),
        ),
      ),
    );
    await flush();
    expect(container.textContent).toContain("Fresh ask during transient fetch failure?");
  });

  it("invalidates authoritative-empty cache when a reissued ask advances requestedAt and preserves other workers on failed post-answer HTTP refresh", async () => {
    const q1Id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
    const q2Id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
    let failPendingReadWith500 = false;
    let pendingRequests: Array<Record<string, unknown>> = [
      {
        mode: "code",
        kind: "question",
        projectId: PROJECT_ID,
        threadId: WORKER_1_ID,
        threadTitle: worker1.title,
        requestedAt: "2026-12-29T10:00:01.000Z",
        text: "Confirm deploy?",
        options: [{ label: "Yes" }],
        answer: {
          threadId: WORKER_1_ID,
          checkoutId: CHECKOUT_1_ID,
          requestId: q1Id,
        },
      },
      {
        mode: "code",
        kind: "question",
        projectId: PROJECT_ID,
        threadId: WORKER_2_ID,
        threadTitle: worker2.title,
        requestedAt: "2026-12-29T10:00:02.000Z",
        text: "Second worker still waiting?",
        options: [{ label: "Continue" }],
        answer: {
          threadId: WORKER_2_ID,
          checkoutId: CHECKOUT_2_ID,
          requestId: q2Id,
        },
      },
    ];
    const transport: MobileRemoteTransport = {
      hostId: HOST_ID,
      authenticatedFetch: vi.fn(async (input) => {
        if (input.method === "GET" && input.path.startsWith("/api/pending-requests")) {
          if (failPendingReadWith500) {
            return new Response("upstream failure", { status: 500 });
          }
          return new Response(JSON.stringify({ requests: pendingRequests, truncated: false }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (input.method === "PUT" && input.path === "/api/code/evidence") {
          return new Response(
            JSON.stringify({
              contentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              digest: "a".repeat(64),
              byteLength: String(input.body ?? "").length,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (input.method === "POST") {
          const command = JSON.parse(String(input.body ?? "{}")) as Record<string, unknown>;
          pendingRequests = pendingRequests.filter(
            (r) => (r.answer as { requestId?: string })?.requestId !== q1Id,
          );
          return new Response(
            JSON.stringify({
              kind: "provider-turn-state",
              operationId: command.operationId,
              state: "running",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("{}", { status: 404 });
      }),
    };

    const row1: MobileInboxRow = {
      ...worker1,
      freshness: "2026-12-29T10:00:01.000Z",
      waitingAsk: {
        requestId: q1Id,
        askKind: "question",
        requestedAt: "2026-12-29T10:00:01.000Z",
        label: "Question",
        text: "Confirm deploy?",
        question: true,
      },
    };
    const row2: MobileInboxRow = {
      ...worker2,
      freshness: "2026-12-29T10:00:02.000Z",
      waitingAsk: {
        requestId: q2Id,
        askKind: "question",
        requestedAt: "2026-12-29T10:00:02.000Z",
        label: "Question",
        text: "Second worker still waiting?",
        question: true,
      },
    };

    const { container, root } = renderNode(
      createElement(CoordinatorWorkerAsksBar, {
        selected: coordinatorRow,
        rows: [coordinatorRow, row1, row2],
        onOpenThread: vi.fn(),
        transport,
        actsAsHostPerson: true,
      }),
    );
    await flush();
    expect(
      container.querySelector('[data-testid="mobile-coordinator-ask-position"]')?.textContent,
    ).toBe("1 of 2");

    // Answering worker 1 while post-answer /api/pending-requests returns HTTP 500
    // must NOT treat the failed refresh as authoritative empty and drop worker 2.
    failPendingReadWith500 = true;
    const yesButton = [
      ...container.querySelectorAll<HTMLElement>('[role="radio"], [role="button"]'),
    ].find((button) => button.textContent?.includes("Yes"));
    expect(yesButton).toBeTruthy();
    await act(async () => yesButton?.click());
    const submit1 = container.querySelector<HTMLElement>(
      '[data-testid="mobile-questionnaire-submit"]',
    );
    if (submit1 !== null) {
      await act(async () => submit1.click());
    }
    await flush();
    expect(
      container.querySelector('[data-testid="mobile-coordinator-ask-position"]')?.textContent,
    ).toBe("1 of 2");
    const nextButton = container.querySelector<HTMLElement>('[aria-label="Next"]');
    expect(nextButton).toBeTruthy();
    await act(async () => nextButton?.click());
    await flush();
    expect(container.textContent).toContain("Second worker still waiting?");

    // Now test reissuing an ask with the same requestId/text/freshness but a newer requestedAt
    // after an authoritative-empty post-answer refresh.
    failPendingReadWith500 = false;
    pendingRequests = [
      {
        mode: "code",
        kind: "question",
        projectId: PROJECT_ID,
        threadId: WORKER_1_ID,
        threadTitle: worker1.title,
        requestedAt: "2026-12-29T10:00:01.000Z",
        text: "Confirm deploy?",
        options: [{ label: "Yes" }],
        answer: {
          threadId: WORKER_1_ID,
          checkoutId: CHECKOUT_1_ID,
          requestId: q1Id,
        },
      },
    ];
    act(() =>
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(CoordinatorWorkerAsksBar, {
            selected: coordinatorRow,
            rows: [coordinatorRow, row1],
            onOpenThread: vi.fn(),
            transport,
            actsAsHostPerson: true,
          }),
        ),
      ),
    );
    await flush();
    // Answer row1 -> post-answer refresh returns authoritative empty.
    const answerBtn = [
      ...container.querySelectorAll<HTMLElement>('[role="radio"], [role="button"]'),
    ].find((button) => button.textContent?.includes("Yes"));
    expect(answerBtn).toBeTruthy();
    await act(async () => answerBtn?.click());
    const submit2 = container.querySelector<HTMLElement>(
      '[data-testid="mobile-questionnaire-submit"]',
    );
    if (submit2 !== null) {
      await act(async () => submit2.click());
    }
    await flush();
    expect(container.textContent).not.toContain("Confirm deploy?");

    // Reissued request with identical id/text/worker metadata except newer requestedAt.
    pendingRequests = [
      {
        mode: "code",
        kind: "question",
        projectId: PROJECT_ID,
        threadId: WORKER_1_ID,
        threadTitle: worker1.title,
        requestedAt: "2026-12-29T10:15:00.000Z",
        text: "Confirm deploy?",
        options: [{ label: "Yes" }],
        answer: {
          threadId: WORKER_1_ID,
          checkoutId: CHECKOUT_1_ID,
          requestId: q1Id,
        },
      },
    ];
    const reissuedRow1: MobileInboxRow = {
      ...row1,
      waitingAsk: {
        ...row1.waitingAsk!,
        requestedAt: "2026-12-29T10:15:00.000Z",
      },
    };
    act(() =>
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(CoordinatorWorkerAsksBar, {
            selected: coordinatorRow,
            rows: [coordinatorRow, reissuedRow1],
            onOpenThread: vi.fn(),
            transport,
            actsAsHostPerson: true,
          }),
        ),
      ),
    );
    await flush();
    expect(container.textContent).toContain("Confirm deploy?");
    expect(container.querySelector('[data-testid="mobile-code-question"]')).not.toBeNull();
  });

  it("remounts a reissued approval card with the same requestId and newer requestedAt after a failed post-answer refresh and ignores truncated refreshes", async () => {
    const firstRequestedAt = "2026-12-29T10:00:00.000Z";
    const secondRequestedAt = "2026-12-29T10:20:00.000Z";
    let pendingMode: "first" | "truncated" | "reissued" = "first";
    const postedBodies: Array<Record<string, unknown>> = [];
    const approvalPayload = (requestedAt: string) => ({
      mode: "code",
      kind: "approval",
      projectId: PROJECT_ID,
      threadId: WORKER_1_ID,
      threadTitle: worker1.title,
      requestedAt,
      text: "Run installer signing script",
      answer: {
        threadId: WORKER_1_ID,
        checkoutId: CHECKOUT_1_ID,
        approvalId: APPROVAL_1_ID,
      },
    });
    const transport: MobileRemoteTransport = {
      hostId: HOST_ID,
      authenticatedFetch: vi.fn(async (input) => {
        if (input.method === "GET" && input.path.startsWith("/api/pending-requests")) {
          if (pendingMode === "truncated") {
            return new Response(JSON.stringify({ requests: [], truncated: true }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response(
            JSON.stringify({
              requests: [
                approvalPayload(pendingMode === "first" ? firstRequestedAt : secondRequestedAt),
              ],
              truncated: false,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (input.method === "PUT" && input.path === "/api/code/evidence") {
          return new Response(
            JSON.stringify({
              contentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              digest: "a".repeat(64),
              byteLength: String(input.body ?? "").length,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (input.method === "POST") {
          const command = JSON.parse(String(input.body ?? "{}")) as Record<string, unknown>;
          postedBodies.push(command);
          return new Response(
            JSON.stringify({
              kind: "provider-turn-state",
              operationId: command.operationId,
              state: "running",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("{}", { status: 404 });
      }),
    };

    const firstRow: MobileInboxRow = {
      ...worker1,
      waitingAsk: {
        requestId: APPROVAL_1_ID,
        askKind: "approval",
        requestedAt: firstRequestedAt,
        label: "Approval needed",
        text: "Run installer signing script",
      },
    };
    const { container, root } = renderNode(
      createElement(CoordinatorWorkerAsksBar, {
        selected: coordinatorRow,
        rows: [coordinatorRow, firstRow],
        onOpenThread: vi.fn(),
        transport,
        actsAsHostPerson: true,
        authenticator: {
          hasDeviceCredential: async () => true,
          authenticate: async () => "confirmed" as const,
        },
      }),
    );
    await flush();

    // Answer the first approval while the post-answer refresh returns a truncated HTTP 200:
    // the card stays mounted and the truncated read must NOT clear the row as authoritative empty.
    pendingMode = "truncated";
    const allowFirst = [...container.querySelectorAll<HTMLElement>('[role="button"]')].find(
      (button) => button.textContent?.trim() === "Allow once",
    );
    expect(allowFirst).toBeTruthy();
    await act(async () => allowFirst?.click());
    await flush();
    expect(postedBodies).toHaveLength(1);
    expect(container.textContent).toContain("Run installer signing script");

    // Reissue the same approvalId with a newer requestedAt: card must remount cleanly
    // without carrying forward the settled state from the previous instance.
    pendingMode = "reissued";
    const reissuedRow: MobileInboxRow = {
      ...worker1,
      waitingAsk: {
        requestId: APPROVAL_1_ID,
        askKind: "approval",
        requestedAt: secondRequestedAt,
        label: "Approval needed",
        text: "Run installer signing script",
      },
    };
    act(() =>
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(CoordinatorWorkerAsksBar, {
            selected: coordinatorRow,
            rows: [coordinatorRow, reissuedRow],
            onOpenThread: vi.fn(),
            transport,
            actsAsHostPerson: true,
            authenticator: {
              hasDeviceCredential: async () => true,
              authenticate: async () => "confirmed" as const,
            },
          }),
        ),
      ),
    );
    await flush();
    expect(container.querySelector('[data-testid="mobile-code-approval-card"]')).not.toBeNull();
    const allowSecond = [...container.querySelectorAll<HTMLElement>('[role="button"]')].find(
      (button) => button.textContent?.trim() === "Allow once",
    );
    expect(allowSecond).toBeTruthy();
    await act(async () => allowSecond?.click());
    await flush();
    expect(postedBodies).toHaveLength(2);
  });
});
