// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeNativeHarnessSessionView } from "@octant/contracts";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { ThreadPanesContent, type ThreadPanesContentProps } from "./ThreadPanesSheet";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@legendapp/list/react-native", () => ({ LegendList: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn() }));
vi.mock("expo-file-system", () => ({ File: vi.fn(), Paths: {} }));
vi.mock("../ui/ImagePreviewModal", () => ({ ImagePreviewModal: () => null }));
vi.mock("../ui/octantNativeUi", () => ({ presentNativeFilePreview: vi.fn() }));
vi.mock("../ui/BottomSheet", () => ({ BottomSheet: () => null }));
vi.mock("../ui/SegmentedControl", () => ({ SegmentedControl: () => null }));
vi.mock("../sites/useOpenSite", () => ({
  useOpenSite: () => ({
    state: { kind: "none" },
    hostLabel: "",
    open: () => undefined,
    close: () => undefined,
  }),
}));
vi.mock("../sites/SitePage", () => ({ SitePage: () => null }));
vi.mock("../pulls/ChangedFilePager", () => ({ ChangedFilePager: () => null }));
vi.mock("../pulls/CreatePullRequestSheet", () => ({ CreatePullRequestSheet: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const threadId = "00000000-0000-4000-8000-000000000020";
const session = {
  id: "00000000-0000-4000-8000-000000000010",
  threadId,
  mode: "chat",
  leadSlotId: "default",
  lead: {
    hostId: "00000000-0000-4000-8000-0000000000aa",
    providerInstanceId: "00000000-0000-4000-8000-000000000001",
    modelId: "session-lead",
  },
  status: "idle",
  turnsRun: 2,
  cutovers: 0,
  startedAt: "2026-09-05T12:00:00.000Z",
  updatedAt: "2026-09-05T12:05:00.000Z",
  version: 4,
};
let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
});

/** The Agents pane over a computer that has `harness` for the thread, or no such session. */
async function renderAgents(
  props: Partial<ThreadPanesContentProps>,
  harness: Readonly<Record<string, unknown>> | null = null,
) {
  const commands: unknown[] = [];
  const transport: MobileRemoteTransport = {
    hostId: "host-1",
    authenticatedFetch: async ({ method, path, body }) => {
      if (!path.startsWith("/api/native-harness/")) return new Response(null, { status: 404 });
      if (method === "POST") {
        commands.push(JSON.parse(String(body)));
        return Response.json({});
      }
      return Response.json({ view: harness });
    },
  };
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root?.render(
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: createElement(ThreadPanesContent, {
          activePane: "agents",
          agents: { subagents: [], liveTasks: [], refused: false },
          checkoutThread: undefined,
          hasGitCheckout: false,
          mode: "chat",
          onOpenAgents: () => undefined,
          onOpenTool: () => undefined,
          onOpenView: () => undefined,
          threadId,
          tools: [],
          transport,
          views: [],
          visible: true,
          ...props,
        }),
      }),
    ),
  );
  const find = (testID: string) =>
    container.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
  return { commands, container, find };
}

function harnessView(more: Readonly<Record<string, unknown>> = {}) {
  return decodeNativeHarnessSessionView({
    session,
    routes: [],
    turns: [],
    reductions: [],
    interventions: [],
    activatedFollowUpIds: [],
    questions: [],
    approvals: [],
    tasks: [{ title: "Read the parser", status: "in-progress" }],
    ...more,
  });
}

describe("the Agents pane on the phone", () => {
  it("opens the thread's subagents from a Chat's one row", async () => {
    const onOpenAgents = vi.fn();
    const { container, find } = await renderAgents({
      agents: {
        subagents: [
          {
            id: "run-1",
            origin: "octant-started",
            task: "Check the links",
            status: "running",
            updatedAt: "2026-09-05T12:05:00.000Z",
            stoppable: true,
            steerable: false,
          },
        ],
        liveTasks: [],
        refused: false,
      },
      onOpenAgents,
    });
    const row = find("mobile-pane-agents-open");
    expect(row?.textContent).toBe("1 working");
    act(() => row?.click());
    expect(onOpenAgents).toHaveBeenCalledOnce();
    expect(container.textContent).not.toContain("Mac");
  });

  it("says there are none, or that this device may not read them", async () => {
    const none = await renderAgents({});
    expect(none.container.textContent).toContain("This thread has started no agents.");
    act(() => root?.unmount());
    const refused = await renderAgents({
      agents: { subagents: [], liveTasks: [], refused: true },
    });
    expect(refused.container.textContent).toContain(
      "Open this thread on its computer to see its agents.",
    );
  });

  it("says there are none only once the computer has answered", async () => {
    const none = "This thread has started no agents.";
    const empty = { subagents: [], liveTasks: [], refused: false };
    const reading = await renderAgents({ agents: { ...empty, unanswered: "reading" } });
    expect(reading.container.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(reading.container.textContent).not.toContain(none);
    act(() => root?.unmount());
    const failed = await renderAgents({ agents: { ...empty, unanswered: "failed" } });
    expect(failed.container.textContent).toContain("The agents could not be read.");
    expect(failed.container.textContent).not.toContain(none);
  });

  it("states how the thread's own session is doing and pauses it", async () => {
    const { commands, container, find } = await renderAgents({}, harnessView());
    expect(container.textContent).toContain("Agent coordination");
    expect(container.textContent).toContain("Idle");
    expect(find("mobile-pane-harness-task")?.textContent).toBe("In progress: Read the parser");
    expect(container.textContent).not.toContain("Restarted from a summary");
    await act(async () => find("mobile-pane-harness-pause")?.click());
    expect(commands).toEqual([
      { kind: "pause-native-harness-session", sessionId: session.id, expectedVersion: 4 },
    ]);
  });

  it("resumes a session a restart stopped, and offers a watching device neither", async () => {
    const stopped = harnessView({
      session: {
        ...session,
        status: "recovery-required",
        detail: "The turn stopped at a restart.",
      },
    });
    const { commands, container, find } = await renderAgents({}, stopped);
    expect(container.textContent).toContain("The turn stopped at a restart.");
    await act(async () => find("mobile-pane-harness-pause")?.click());
    expect(commands).toEqual([
      expect.objectContaining({
        kind: "resume-native-harness-session",
        continueInterrupted: true,
      }),
    ]);
    act(() => root?.unmount());
    const watching = await renderAgents({ watchingOnly: true }, stopped);
    expect(watching.find("mobile-pane-harness")).not.toBeNull();
    expect(watching.find("mobile-pane-harness-pause")).toBeNull();
  });
});
