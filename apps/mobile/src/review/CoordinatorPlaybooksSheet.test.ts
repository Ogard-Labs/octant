// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodePlaybooksView } from "@octant/contracts/playbook";
import type { MobileInboxRow } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { CoordinatorPlaybooksSheet, PlaybookAskCards } from "./CoordinatorPlaybooksSheet";
import { CoordinatorWorkerAsksBar } from "./CoordinatorWorkerAsksBar";
import type { CoordinatorPlaybooksState } from "./useCoordinatorPlaybooks";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-local-authentication", () => ({}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => undefined) }));
vi.mock("expo-haptics", () => ({
  impactAsync: vi.fn(async () => undefined),
  notificationAsync: vi.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success" },
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: { readonly visible: boolean; readonly children: unknown }) =>
    props.visible ? props.children : null,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const roots: Root[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.replaceChildren();
});

const THREAD_ID = "84000000-0000-4000-8000-000000000009";
const PROJECT_ID = "20000000-0000-4000-8000-000000000001";
const PLAYBOOK_ID = "44444444-4444-4444-8444-444444444444";
const REVISION_ID = "55555555-5555-4555-8555-555555555555";
const RUN_ID = "22222222-2222-4222-8222-222222222222";
const NOW = "2026-12-12T10:00:00.000Z";

const sampleView = decodePlaybooksView({
  runs: [
    {
      playbookRunId: RUN_ID,
      threadId: THREAD_ID,
      projectId: PROJECT_ID,
      playbookId: PLAYBOOK_ID,
      revisionId: REVISION_ID,
      name: "Release check",
      steps: [
        { title: "Run smoke suite", instructions: "Run checks.", kind: "work" },
        {
          title: "Approve tag",
          instructions: "Should we tag v1.4 now?",
          kind: "ask",
          question: { choices: ["Tag now", "Wait"], reasonAllowed: true },
        },
        { title: "Publish notes", instructions: "Write release notes.", kind: "work", retries: 0 },
      ],
      startedAt: NOW,
      stepStates: [
        { step: 1, status: "done", attempt: 1, resultSource: "helper", at: NOW },
        { step: 2, status: "waiting-for-person", attempt: 1, at: NOW },
        {
          step: 3,
          status: "failed",
          attempt: 1,
          failure: { reason: "reported", detail: "Missing changelog" },
          at: NOW,
        },
      ],
    },
  ],
  playbooks: [
    {
      id: PLAYBOOK_ID,
      projectId: PROJECT_ID,
      name: "Release check",
      revisionId: REVISION_ID,
      steps: [{ title: "Run smoke suite", instructions: "Run checks.", kind: "work" }],
      savedBy: "agent",
      savedAt: NOW,
    },
  ],
});

function makePlaybookState(execute = vi.fn(async () => true)): CoordinatorPlaybooksState {
  const run = sampleView.runs[0];
  const askStep = run?.steps[1];
  const askState = run?.stepStates[1];
  return {
    view: sampleView,
    liveRuns: sampleView.runs,
    waitingAsks:
      run !== undefined && askStep !== undefined && askState !== undefined
        ? [{ run, stepNumber: 2, step: askStep, state: askState }]
        : [],
    summaryLabel: "Playbook: Needs answer",
    busy: false,
    message: undefined,
    refresh: vi.fn(),
    execute,
  };
}

function renderNode(node: ReturnType<typeof createElement>): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => {
    root.render(createElement(ThemeProvider, { preference: "light", children: node }));
  });
  return container;
}

describe("coordinator playbooks and worker asks on mobile", () => {
  it("submits answer-step and withdraw-step from a playbook ask card", async () => {
    const execute = vi.fn(async () => true);
    const playbooks = makePlaybookState(execute);
    const container = renderNode(
      createElement(PlaybookAskCards, {
        playbooks,
        actsAsHostPerson: true,
        watchingOnly: false,
      }),
    );

    expect(container.textContent).toContain("Release check · Approve tag");
    expect(container.textContent).toContain("Should we tag v1.4 now?");

    const waitChoice = container.querySelector<HTMLElement>(
      '[data-testid="mobile-playbook-choice-Wait"]',
    );
    await act(async () => waitChoice?.click());
    const answerButton = container.querySelector<HTMLElement>(
      '[data-testid="mobile-playbook-answer-submit"]',
    );
    await act(async () => answerButton?.click());

    expect(execute).toHaveBeenCalledWith({
      kind: "answer-step",
      threadId: THREAD_ID,
      playbookRunId: RUN_ID,
      step: 2,
      choice: "Wait",
    });

    const withdrawButton = container.querySelector<HTMLElement>(
      '[data-testid="mobile-playbook-withdraw"]',
    );
    await act(async () => withdrawButton?.click());
    expect(execute).toHaveBeenCalledWith({
      kind: "withdraw-step",
      threadId: THREAD_ID,
      playbookRunId: RUN_ID,
      step: 2,
    });
  });

  it("renders live runs, retry-step, and saved playbooks in CoordinatorPlaybooksSheet", async () => {
    const execute = vi.fn(async () => true);
    const playbooks = makePlaybookState(execute);
    const container = renderNode(
      createElement(CoordinatorPlaybooksSheet, {
        visible: true,
        onClose: vi.fn(),
        coordinatorThreadId: THREAD_ID,
        playbooks,
        actsAsHostPerson: true,
        watchingOnly: false,
      }),
    );

    expect(container.textContent).toContain("Release check");
    expect(container.textContent).toContain("Missing changelog");

    const retryButton = container.querySelector<HTMLElement>(
      `[data-testid="mobile-playbook-retry-${RUN_ID}-3"]`,
    );
    await act(async () => retryButton?.click());
    expect(execute).toHaveBeenCalledWith({
      kind: "retry-step",
      threadId: THREAD_ID,
      playbookRunId: RUN_ID,
      step: 3,
    });
  });

  it("lists waiting child workers on a coordinator and opens them on tap", async () => {
    const onOpenThread = vi.fn();
    const coordinatorRow: MobileInboxRow = {
      hostId: "host-1",
      mode: "code",
      threadId: THREAD_ID,
      title: "Release coordinator",
      status: "active",
      freshness: NOW,
      coordinator: true,
    };
    const waitingWorker: MobileInboxRow = {
      hostId: "host-1",
      mode: "code",
      threadId: "worker-1",
      title: "Fix packaging",
      status: "active",
      freshness: NOW,
      coordinatorThreadId: THREAD_ID,
      waitingAsk: { label: "Approval", text: "Run build script" },
    };
    const container = renderNode(
      createElement(CoordinatorWorkerAsksBar, {
        selected: coordinatorRow,
        rows: [coordinatorRow, waitingWorker],
        onOpenThread,
      }),
    );

    expect(container.textContent).toContain("1 worker waiting");
    expect(container.textContent).toContain("Fix packaging");
    expect(container.textContent).toContain("Approval: Run build script");

    const openWorker = container.querySelector<HTMLElement>(
      '[data-testid="mobile-coordinator-open-worker-worker-1"]',
    );
    await act(async () => openWorker?.click());
    expect(onOpenThread).toHaveBeenCalledWith(waitingWorker);
  });

  it("hides playbook answer and run-control mutations when the host is stale", () => {
    const execute = vi.fn(async () => true);
    const playbooks = makePlaybookState(execute);
    const asks = renderNode(
      createElement(PlaybookAskCards, {
        playbooks,
        actsAsHostPerson: true,
        watchingOnly: false,
        allowMutations: false,
      }),
    );
    expect(asks.querySelector('[data-testid="mobile-playbook-choice-0"]')).toBeNull();
    expect(asks.querySelector('[data-testid="mobile-playbook-withdraw"]')).toBeNull();

    const sheet = renderNode(
      createElement(CoordinatorPlaybooksSheet, {
        visible: true,
        onClose: vi.fn(),
        coordinatorThreadId: THREAD_ID,
        playbooks,
        actsAsHostPerson: true,
        watchingOnly: false,
        allowMutations: false,
      }),
    );
    expect(sheet.querySelector(`[data-testid="mobile-playbook-retry-${RUN_ID}-3"]`)).toBeNull();
    expect(sheet.textContent).toContain("Reconnect to check playbook runs");
    act(() =>
      sheet.querySelector<HTMLElement>('[data-testid="mobile-playbooks-refresh"]')?.click(),
    );
    expect(playbooks.refresh).toHaveBeenCalledOnce();
    expect(execute).not.toHaveBeenCalled();
  });

  it("explains unavailable playbooks without claiming the coordinator has no runs", () => {
    const playbooks = makePlaybookState(vi.fn(async () => true));
    const sheet = renderNode(
      createElement(CoordinatorPlaybooksSheet, {
        visible: true,
        onClose: vi.fn(),
        coordinatorThreadId: THREAD_ID,
        playbooks: {
          ...playbooks,
          view: undefined,
          liveRuns: [],
          waitingAsks: [],
          readProblem: "refused",
        },
        actsAsHostPerson: false,
        watchingOnly: true,
        scope: {
          computer: "Office",
          project: "Website",
          thread: "Release",
          coordinator: true,
          watchingOnly: true,
          actsAsHostPerson: false,
          connected: true,
          onRefresh: vi.fn(),
          onDetails: vi.fn(),
        },
      }),
    );
    expect(sheet.textContent).toContain("Website · Office · Release");
    expect(sheet.textContent).toContain("has not granted access");
    expect(sheet.textContent).not.toContain("No playbook is running");
    expect(sheet.textContent).not.toContain("Loading playbooks");
  });
});
