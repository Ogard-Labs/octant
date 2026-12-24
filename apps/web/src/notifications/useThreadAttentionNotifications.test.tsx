import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OctantHostBridge } from "../shell/hostBridge";
import { writeDesktopNotificationMode, writeInAppNotices } from "./desktopNotificationMode";
import type { ThreadAttentionSignal } from "./threadAttention";
import {
  useThreadAttentionNotifications,
  type ThreadAttentionNotificationsInput,
} from "./useThreadAttentionNotifications";

const played = vi.hoisted(() => [] as string[]);
vi.mock("./attentionSound", () => ({
  playAttentionSound: (kind: string) => {
    played.push(kind);
  },
  primeAttentionSound: () => () => undefined,
}));

const finished: ThreadAttentionSignal = {
  threadId: "thread-a",
  reason: "turn-finished",
  title: "Rewrite the diff pane",
  source: "chat",
};
const approval: ThreadAttentionSignal = {
  threadId: "thread-b",
  reason: "approval-required",
  title: "Deploy the preview",
  source: "work",
};
const question: ThreadAttentionSignal = {
  threadId: "thread-c",
  reason: "question-asked",
  title: "Name the release",
  source: "code",
};

function desktopBridge(): OctantHostBridge & {
  readonly notifyAttention: ReturnType<typeof vi.fn>;
} {
  return {
    notifyAttention: vi.fn(() => Promise.resolve()),
    setAttentionBadge: vi.fn(() => Promise.resolve()),
  } as unknown as OctantHostBridge & { readonly notifyAttention: ReturnType<typeof vi.fn> };
}

beforeEach(() => {
  played.length = 0;
  localStorage.clear();
  writeDesktopNotificationMode("banner-and-sound");
  writeInAppNotices(true);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("useThreadAttentionNotifications", () => {
  it("uses the Inbox count for badge-only updates and restores watched waits on blur", () => {
    const hostBridge = desktopBridge();
    const { rerender } = renderHook(
      (input: ThreadAttentionNotificationsInput) => useThreadAttentionNotifications(input),
      { initialProps: { hostBridge, signals: [], waitingThreads: { inbox: 0, unfocused: 0 } } },
    );
    rerender({ hostBridge, signals: [], waitingThreads: { inbox: 2, unfocused: 3 } });
    expect(hostBridge.setAttentionBadge).toHaveBeenLastCalledWith(2);
    act(() => {
      vi.mocked(document.hasFocus).mockReturnValue(false);
      window.dispatchEvent(new Event("blur"));
    });
    expect(hostBridge.setAttentionBadge).toHaveBeenLastCalledWith(3);
    expect(hostBridge.notifyAttention).not.toHaveBeenCalled();
    expect(played).toEqual([]);
  });

  it("plays no sound and shows no notice for what was already waiting when the window loaded", () => {
    const hostBridge = desktopBridge();
    const waitingThreads = { inbox: 0, unfocused: 0 };
    const loading: ThreadAttentionNotificationsInput = {
      waitingThreads,
      hostBridge,
      signals: [],
      loadedSources: [],
    };
    const { result, rerender } = renderHook(
      (input: ThreadAttentionNotificationsInput) => useThreadAttentionNotifications(input),
      { initialProps: loading },
    );
    // Chat's and Work's first lists arrive.
    rerender({
      waitingThreads,
      hostBridge,
      signals: [finished, approval],
      loadedSources: ["chat", "work"],
    });
    expect(played).toEqual([]);
    expect(result.current.notices).toEqual([]);

    // Code's first read failed and its retry brings what was already waiting.
    rerender({
      waitingThreads,
      hostBridge,
      signals: [finished, approval, question],
      loadedSources: ["chat", "work", "code"],
    });
    expect(played).toEqual([]);
    expect(result.current.notices).toEqual([]);

    // Something that happens after the load is announced as before.
    const later: ThreadAttentionSignal = { ...question, threadId: "thread-d" };
    rerender({
      waitingThreads,
      hostBridge,
      signals: [finished, approval, question, later],
      loadedSources: ["chat", "work", "code"],
    });
    expect(played).toEqual(["needs-you"]);
    expect(result.current.notices.map((notice) => notice.item)).toEqual([later]);
  });

  it("keeps the load's banner for a window that is not in front, without a sound", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const hostBridge = desktopBridge();
    renderHook(
      (input: ThreadAttentionNotificationsInput) => useThreadAttentionNotifications(input),
      {
        initialProps: {
          hostBridge,
          signals: [approval],
          waitingThreads: { inbox: 1, unfocused: 1 },
        },
      },
    );
    expect(played).toEqual([]);
    expect(hostBridge.notifyAttention).toHaveBeenCalledWith({
      reason: "approval-required",
      threadTitle: "Deploy the preview",
      silent: true,
    });
  });
});
