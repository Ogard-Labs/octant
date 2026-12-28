// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Alert } from "react-native";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { MOBILE_COPY } from "../copy";
import type { WaitingMessage } from "./outbox";
import { OutboxEntry } from "./OutboxEntry";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: { visible: boolean; children: ReactNode }) =>
    props.visible ? props.children : null,
}));

const pairing = { hostKeyFingerprint: "fp", keyId: "phone" };
const studio = { hostId: "studio", ...pairing, label: "Studio" };
const laptop = { hostId: "laptop", ...pairing, label: "Laptop" };
const row = { hostId: "laptop", mode: "work", threadId: "one", title: "Release notes" };
const waiting = (id: string, fields: Partial<WaitingMessage> = {}): WaitingMessage => ({
  id,
  text: "Words " + id,
  mode: "work",
  threadId: "one",
  hostId: "studio",
  pairing,
  writtenAt: new Date().toISOString(),
  ...fields,
});

const computers = { laptop: "unavailable" };
const outbox = {
  messages: [] as ReadonlyArray<WaitingMessage>,
  unsaved: false,
  discard: vi.fn(),
  undoDiscard: vi.fn(),
  deleting: new Set<string>(),
  tryAgain: vi.fn(),
  repairFile: vi.fn(),
};
vi.mock("./OutboxContext", async () => {
  const { useState } = await import("react");
  return {
    useOutbox: () => {
      const [openAt, showAt] = useState<string>();
      return { ...outbox, openAt, showAt };
    },
  };
});
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => ({
    hosts: [studio, laptop],
    health: [
      { hostId: "studio", kind: "ready" },
      { hostId: "laptop", kind: computers.laptop },
    ],
  }),
}));
vi.mock("../inbox/MobileThreadsContext", () => ({
  useMobileThreads: () => ({
    rows: [
      { ...row, mode: "code", title: "Wrong mode" },
      row,
      { ...row, title: "Design", hostId: "studio" },
      { ...row, hostId: "studio", mode: "chat", toolsOff: true },
    ],
    hostLabel: (id: string) => (id === "studio" ? "Studio" : "Laptop"),
    lastStanding: () => ({ accessLevel: "full", actsAsHostPerson: true }),
  }),
}));

afterEach(() => {
  outbox.deleting.clear();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it.each(["inbox", "activity"] as const)(
  "opens a blocked attachment first from %s and lets the person repair only that send",
  async (place) => {
    const node = document.createElement("div");
    const root = createRoot(node);
    const file = {
      id: "broken",
      displayName: "sketch.jpg",
      mediaType: "image/jpeg",
      byteLength: 9,
    };
    const blocked = waiting("blocked", { refused: "Unreadable", files: [file] });
    outbox.messages = [
      waiting("first", { threadId: "not-yet-created", start: {} }),
      blocked,
      waiting("uncertain", {
        threadId: "two",
        attempted: true,
        refused: "Too old",
        start: {},
        files: [{ ...file, id: "maybe" }],
      }),
    ];
    const alert = vi.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const click = async (id: string) => {
      const button = node.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      expect(button).not.toBeNull();
      await act(async () => button?.click());
    };
    try {
      await act(async () =>
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(OutboxEntry, { onOpenThread: vi.fn(), place }),
          }),
        ),
      );
      await click("mobile-open-outbox");
      const text = node.textContent ?? "";
      expect(text.indexOf("Words blocked")).toBeGreaterThan(-1);
      expect(text.indexOf("Words blocked")).toBeLessThan(text.indexOf("Words first"));
      expect(node.querySelector('[data-testid="mobile-outbox-replace-maybe"]')).toBeNull();
      await click("mobile-outbox-replace-broken");
      expect(alert.mock.calls[0]?.[2]?.map((button) => button.text)).toContain(
        MOBILE_COPY.attachFromFiles,
      );
      await click("mobile-outbox-remove-broken");
      await act(async () =>
        alert.mock.calls[1]?.[2]?.find((button) => button.style === "destructive")?.onPress?.(),
      );
      expect(outbox.repairFile).toHaveBeenCalledWith(blocked, file, undefined);
      expect(outbox.discard).not.toHaveBeenCalled();
      expect(outbox.tryAgain).not.toHaveBeenCalled();
    } finally {
      outbox.messages = [];
      act(() => root.unmount());
    }
  },
);

it("shows only a nonempty Outbox, links the exact thread and never retries an uncertain send", async () => {
  const node = document.createElement("div");
  const root = createRoot(node);
  const open = vi.fn();
  const render = () =>
    act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(OutboxEntry, { onOpenThread: open }),
        }),
      ),
    );
  const click = async (id: string) => {
    const button = node.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    expect(button).not.toBeNull();
    await act(async () => button?.click());
  };
  const refused = waiting("blocked", { refused: "Queue full." });
  const alert = vi.spyOn(Alert, "alert").mockImplementation(() => undefined);
  try {
    await render();
    expect(node.textContent).toBe("");
    outbox.messages = [
      refused,
      waiting("tools-off", { mode: "chat", refused: "Cannot send here." }),
      waiting("behind"),
      waiting("maybe", { attempted: true, hostId: "laptop" }),
      waiting("later", { threadId: "two", hostId: "laptop" }),
      waiting("replaced", { pairing: { ...pairing, hostKeyFingerprint: "old" }, refused: "Held" }),
    ];
    outbox.unsaved = true;
    await render();
    expect(node.textContent).toContain("Outbox");
    expect(node.textContent).not.toContain("Words");
    await click("mobile-open-outbox");
    for (const text of [
      "Studio",
      "Laptop",
      "Release notes",
      "Queue full.",
      MOBILE_COPY.outboxOtherComputer,
      "earlier message",
      MOBILE_COPY.outboxMayBeSent,
      MOBILE_COPY.outboxWaiting,
      MOBILE_COPY.outboxUnsaved,
    ])
      expect(node.textContent).toContain(text);
    expect(node.textContent).not.toContain("Wrong mode");
    expect(node.textContent).toContain("This phone can only read this thread.");
    expect(node.querySelector('[data-testid="mobile-outbox-retry-tools-off"]')).toBeNull();
    expect(node.querySelectorAll('[data-testid^="mobile-outbox-retry-"]')).toHaveLength(1);
    expect(outbox.tryAgain).not.toHaveBeenCalled();
    await click("mobile-outbox-open-replaced");
    expect(open).not.toHaveBeenCalled();
    await click("mobile-outbox-delete-maybe");
    expect(alert).toHaveBeenCalledWith(
      MOBILE_COPY.outboxDeleteTitle,
      MOBILE_COPY.outboxDeleteSent,
      expect.any(Array),
    );
    expect(outbox.discard).not.toHaveBeenCalled();
    await click("mobile-outbox-delete-blocked");
    expect(outbox.discard).toHaveBeenCalledWith(refused);
    outbox.deleting.add(refused.id);
    await render();
    expect(node.querySelector('[data-testid="mobile-outbox-retry-blocked"]')).toBeNull();
    await click("mobile-outbox-undo-blocked");
    expect(outbox.undoDiscard).toHaveBeenCalledWith(refused.id);
    outbox.deleting.clear();
    await render();
    await click("mobile-outbox-retry-blocked");
    expect(outbox.tryAgain).toHaveBeenCalledWith(refused);
    await click("mobile-outbox-open-maybe");
    expect(open).toHaveBeenCalledWith(row);
  } finally {
    act(() => root.unmount());
  }
});

it("stands in Inbox only while a message may need the person, and in Activity with all of them", async () => {
  const node = document.createElement("div");
  const root = createRoot(node);
  const shown = async (
    place: "inbox" | "activity",
    messages: ReadonlyArray<WaitingMessage>,
    unsaved = false,
  ) => {
    outbox.messages = messages;
    outbox.unsaved = unsaved;
    await act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(OutboxEntry, {
            key: `${place}:${messages.map(({ id }) => id).join()}:${unsaved}`,
            onOpenThread: () => undefined,
            place,
          }),
        }),
      ),
    );
    return node.textContent;
  };
  try {
    expect(await shown("inbox", [waiting("later")])).toBe("");
    expect(await shown("activity", [waiting("later")])).toContain("Outbox");
    const start = { projectId: "p" } as unknown as NonNullable<WaitingMessage["start"]>;
    for (const message of [
      waiting("refused", { refused: "Queue full." }),
      waiting("maybe", { attempted: true }),
      waiting("first", { start }),
    ])
      expect(await shown("inbox", [waiting("later"), message])).toContain("Outbox");
    expect(await shown("inbox", [waiting("later")], true)).toContain("Outbox");
    const held = [waiting("held", { hostId: "laptop" })];
    expect(await shown("inbox", held)).toBe("");
    computers.laptop = "unauthorized";
    expect(await shown("activity", held)).toContain("Outbox");
    expect(await shown("inbox", held)).toContain("Outbox");
  } finally {
    computers.laptop = "unavailable";
    outbox.messages = [];
    outbox.unsaved = false;
    act(() => root.unmount());
  }
});
