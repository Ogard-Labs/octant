// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  MobileInboxRow,
  MobileProviderDirectoryEntry,
  MobileSubagent,
} from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { SubagentsPill, SubagentsSheet } from "./SubagentsSheet";

vi.mock("react-native", async () => {
  const web = await vi.importActual<Record<string, unknown>>("react-native-web");
  return {
    ...web,
    // The person confirms whatever the alert asks.
    Alert: {
      alert: (
        _title: string,
        _body: string,
        buttons: ReadonlyArray<{ style?: string; onPress?: () => void }>,
      ) => buttons.find((button) => button.style === "destructive")?.onPress?.(),
    },
  };
});
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../ui/ComposerSurface", () => ({
  ComposerSurface: (props: { readonly children: ReactNode }) => props.children,
}));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: { readonly visible: boolean; readonly children: ReactNode }) =>
    props.visible ? props.children : null,
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const roots: Root[] = [];
afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
  document.body.replaceChildren();
});

function show(node: ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(createElement(ThemeProvider, null, node)));
  return host;
}

function press(host: HTMLElement, testID: string) {
  const target = host.querySelector(`[data-testid="${testID}"]`);
  if (target === null) throw new Error(`${testID} is not on screen`);
  act(() => target.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

const directory: ReadonlyArray<MobileProviderDirectoryEntry> = [
  {
    providerInstanceId: "p1",
    displayName: "Claude",
    driverKind: "claude",
    models: [{ modelId: "opus", displayName: "Opus 5.5" }],
  },
];

const finished: MobileSubagent = {
  id: "run-1",
  origin: "octant-started",
  task: "Condense group A areas",
  status: "completed",
  providerInstanceId: "p1",
  modelId: "opus",
  effort: "medium",
  latest: "Group A is done.",
  result: "Group A is done.\nAll 44 entries kept.",
  startedAt: "2026-11-26T08:00:00.000Z",
  updatedAt: "2026-11-26T08:08:42.000Z",
  stoppable: false,
  steerable: false,
};
const working: MobileSubagent = {
  id: "obs-1",
  origin: "provider-started",
  task: "Find every caller",
  status: "running",
  providerInstanceId: "p1",
  latest: "Reading ProjectToolSheets.tsx",
  updatedAt: "2026-11-26T08:09:00.000Z",
  stoppable: true,
  steerable: false,
};
const steerable: MobileSubagent = {
  ...working,
  id: "run-2",
  origin: "octant-started",
  task: "Rewrite the parser",
  version: 3,
  steerable: true,
};

it("says there are no subagents only once the computer has said so", () => {
  const open = (unanswered?: "reading" | "failed") =>
    show(
      createElement(SubagentsSheet, {
        liveTasks: [],
        onClose: () => undefined,
        providerDirectory: directory,
        subagents: [],
        visible: true,
        ...(unanswered === undefined ? {} : { unanswered }),
      }),
    ).textContent;
  expect(open("reading")).toBe("");
  expect(open("failed")).toBe("Subagents could not be read.");
  expect(open()).toBe("This thread has no subagents.");
});

function type(host: HTMLElement, testID: string, value: string) {
  const field = host.querySelector(`[data-testid="${testID}"]`);
  if (!(field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement)) {
    throw new Error(`${testID} is not a field on screen`);
  }
  const prototype =
    field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("a thread's subagents on the phone", () => {
  it("counts them over the composer, and shows nothing for a thread without any", () => {
    expect(
      show(
        createElement(SubagentsPill, {
          subagents: [finished, working, { ...finished, id: "run-2", status: "failed" }],
          liveTasks: [{ taskId: "t1" }],
          onPress: () => undefined,
        }),
      ).textContent,
    ).toBe("1 working · 1 failed · 1 finished · 1 background task");
    expect(
      show(createElement(SubagentsPill, { subagents: [], liveTasks: [], onPress: () => undefined }))
        .textContent,
    ).toBe("");
  });

  it("lists the one at work first, with its status, run time, model and latest line", () => {
    const text =
      show(
        createElement(SubagentsSheet, {
          visible: true,
          onClose: () => undefined,
          subagents: [finished, working],
          liveTasks: [],
          providerDirectory: directory,
        }),
      ).textContent ?? "";
    expect(text.indexOf("Find every caller")).toBeLessThan(text.indexOf("Condense group A"));
    expect(text).toContain("Condense group A areas8m 42sFinished · Claude · Opus 5.5 · Medium");
    expect(text).toContain("Group A is done.");
  });

  it("shows waiting and failed agents before running tasks, and folds only finished rows in long lists", () => {
    const host = show(
      createElement(SubagentsSheet, {
        visible: true,
        onClose: vi.fn(),
        liveTasks: [],
        providerDirectory: directory,
        subagents: [
          finished,
          { ...finished, id: "other", task: "Old report", status: "cancelled" },
          working,
          {
            ...finished,
            id: "failed",
            task: "Compile app",
            latest: "Missing dependency",
            status: "failed",
            parentId: working.id,
          },
          { ...working, id: "waiting", task: "Choose target", status: "waiting" },
        ],
      }),
    );
    const order = () =>
      Array.from(host.querySelectorAll('[data-testid^="mobile-subagent-"]'), (element) =>
        element.getAttribute("data-testid"),
      );
    expect(order()).toEqual([
      "mobile-subagent-waiting",
      "mobile-subagent-failed",
      "mobile-subagent-obs-1",
    ]);
    expect(host.textContent).toContain("From Find every caller");
    expect(host.textContent).toContain("Missing dependency");
    expect(host.textContent).toContain("2 finished");
    press(host, "mobile-subagents-finished");
    expect(order().slice(-2)).toEqual(["mobile-subagent-run-1", "mobile-subagent-other"]);
    press(host, "mobile-subagents-finished");
    expect(order()).toHaveLength(3);
  });

  it("opens requests only for the current thread and its workers, and links the available goal", () => {
    const coordinator: MobileInboxRow = {
      hostId: "studio",
      mode: "code",
      threadId: "lead",
      coordinator: true,
      title: "Refresh site",
      status: "waiting",
      freshness: "now",
      waitingAsk: { label: "Question", text: "Keep the logo?" },
    };
    const worker: MobileInboxRow = {
      hostId: "studio",
      mode: "code",
      threadId: "worker",
      coordinatorThreadId: "lead",
      title: "Publish docs",
      status: "waiting",
      freshness: "now",
      waitingAsk: { label: "Approval", text: "Publish to staging?" },
    };
    const onOpenThread = vi.fn();
    const onOpenRequest = vi.fn();
    const onOpen = vi.fn();
    const onClose = vi.fn();
    const host = show(
      createElement(SubagentsSheet, {
        visible: true,
        selectedThread: coordinator,
        onOpenThread,
        onOpenRequest,
        onClose,
        goal: { detail: "Update the site", onOpen },
        threadRows: [
          coordinator,
          worker,
          { ...worker, hostId: "other", title: "Foreign" },
          { ...worker, mode: "work", title: "Foreign" },
          { ...worker, coordinatorThreadId: "other", title: "Foreign" },
          { ...worker, restored: true, title: "Foreign" },
        ],
        liveTasks: [],
        subagents: [working],
        providerDirectory: directory,
      }),
    );
    expect(host.textContent).toContain("Keep the logo?");
    expect(host.textContent).toContain("Publish docs");
    expect(host.textContent).toContain("Publish to staging?");
    expect(host.textContent).not.toContain("Foreign");
    expect(host.textContent).toContain("Update the site");
    press(host, "mobile-subagents-worker-worker");
    expect(onOpenThread).toHaveBeenCalledWith(worker);
    press(host, "mobile-subagents-request");
    expect(onOpenRequest).toHaveBeenCalledOnce();
    press(host, "mobile-subagents-goal");
    expect(onOpen).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("opens a subagent's reply, and stops one at work only after the person confirms", async () => {
    const stopped: string[] = [];
    const host = show(
      createElement(SubagentsSheet, {
        visible: true,
        onClose: () => undefined,
        subagents: [finished, working],
        liveTasks: [],
        providerDirectory: directory,
        onStop: async (subagent: MobileSubagent) => {
          stopped.push(subagent.id);
          return "This subagent already finished.";
        },
      }),
    );
    press(host, "mobile-subagent-run-1");
    expect(host.textContent).toContain("All 44 entries kept.");
    expect(host.querySelector('[data-testid="mobile-subagent-stop"]')).toBeNull();
    press(host, "mobile-subagent-back");
    press(host, "mobile-subagent-obs-1");
    press(host, "mobile-subagent-stop");
    await act(async () => undefined);
    expect(stopped).toEqual(["obs-1"]);
    expect(host.textContent).toContain("This subagent already finished.");
  });

  it("sends a note to a running subagent, clears it when the computer takes it, and keeps it when the computer refuses", async () => {
    const sent: Array<{ id: string; message: string }> = [];
    let answer: string | undefined;
    const host = show(
      createElement(SubagentsSheet, {
        visible: true,
        onClose: () => undefined,
        subagents: [steerable],
        liveTasks: [],
        providerDirectory: directory,
        onSteer: async (subagent: MobileSubagent, message: string) => {
          sent.push({ id: subagent.id, message });
          return answer;
        },
      }),
    );
    press(host, "mobile-subagent-run-2");
    const send = () => host.querySelector('[data-testid="mobile-subagent-note-send"]');
    expect(send()?.getAttribute("aria-disabled")).toBe("true");

    answer = "This subagent already finished.";
    type(host, "mobile-subagent-note", "Use pnpm.");
    press(host, "mobile-subagent-note-send");
    await act(async () => undefined);
    expect(sent).toEqual([{ id: "run-2", message: "Use pnpm." }]);
    expect(host.textContent).toContain("This subagent already finished.");
    const field = host.querySelector('[data-testid="mobile-subagent-note"]');
    expect(field instanceof HTMLTextAreaElement ? field.value : undefined).toBe("Use pnpm.");

    answer = undefined;
    press(host, "mobile-subagent-note-send");
    await act(async () => undefined);
    expect(sent).toHaveLength(2);
    expect(host.textContent).toContain("Sent. The subagent reads it at its next step.");
    expect(host.textContent).not.toContain("This subagent already finished.");
    const cleared = host.querySelector('[data-testid="mobile-subagent-note"]');
    expect(cleared instanceof HTMLTextAreaElement ? cleared.value : undefined).toBe("");
  });

  it("does not send a note longer than the computer takes, and says by how much it is over", async () => {
    const onSteer = vi.fn(async () => undefined);
    const host = show(
      createElement(SubagentsSheet, {
        visible: true,
        onClose: () => undefined,
        subagents: [steerable],
        liveTasks: [],
        providerDirectory: directory,
        onSteer,
      }),
    );
    press(host, "mobile-subagent-run-2");
    type(host, "mobile-subagent-note", "a".repeat(4_100));
    expect(host.textContent).toContain("The note is 4 characters over the limit.");
    press(host, "mobile-subagent-note-send");
    await act(async () => undefined);
    expect(onSteer).not.toHaveBeenCalled();
  });

  it("offers no note to a finished subagent or where this device may not steer", () => {
    const finishedHost = show(
      createElement(SubagentsSheet, {
        visible: true,
        onClose: () => undefined,
        subagents: [finished, steerable],
        liveTasks: [],
        providerDirectory: directory,
        onSteer: async () => undefined,
      }),
    );
    press(finishedHost, "mobile-subagent-run-1");
    expect(finishedHost.querySelector('[data-testid="mobile-subagent-note"]')).toBeNull();

    const readOnlyHost = show(
      createElement(SubagentsSheet, {
        visible: true,
        onClose: () => undefined,
        subagents: [steerable],
        liveTasks: [],
        providerDirectory: directory,
      }),
    );
    press(readOnlyHost, "mobile-subagent-run-2");
    expect(readOnlyHost.querySelector('[data-testid="mobile-subagent-note"]')).toBeNull();
    expect(readOnlyHost.textContent).toContain("Rewrite the parser");
  });
});
