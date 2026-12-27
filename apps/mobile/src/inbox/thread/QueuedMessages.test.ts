// @vitest-environment jsdom
import { act, createElement, type ReactNode, type Ref } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeThreadMessageQueueSnapshot } from "@octant/contracts";
import type { RemoteSessionStanding } from "@octant/client-runtime";
import { ThemeProvider } from "../../../design-system/theme";
import {
  conversationComposerAccess,
  listMobileThreadSurfaces,
} from "../../surfaces/threadSurfacePresentation";
import { QueuedMessages } from "./QueuedMessages";
import { threadQueueActions } from "./queuedMessageRows";

const scroll = vi.hoisted(() => ({ toEnd: 0, sizeChanged: () => undefined as void }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<Record<string, unknown>>("react-native-web");
  const { createElement: element, useImperativeHandle } = await import("react");
  return {
    ...web,
    // No layout here: the test says when the content changed its size.
    ScrollView: (props: {
      readonly children?: ReactNode;
      readonly onContentSizeChange?: () => void;
      readonly ref?: Ref<{ readonly scrollToEnd: () => void }>;
    }) => {
      useImperativeHandle(props.ref, () => ({
        scrollToEnd: () => {
          scroll.toEnd += 1;
        },
      }));
      scroll.sizeChanged = () => props.onContentSizeChange?.();
      return element("div", null, props.children);
    },
  };
});
vi.mock("../../../design-system", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../../../design-system/tokens")),
  ...(await vi.importActual<Record<string, unknown>>("../../../design-system/theme")),
  ...(await vi.importActual<Record<string, unknown>>("../../../design-system/tone")),
  GlassSurface: ({ children }: { readonly children?: unknown }) => children,
}));
vi.mock("@expo/vector-icons", () => ({
  Ionicons: () => null,
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const roots: Root[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.replaceChildren();
});

const queueSnapshot = decodeThreadMessageQueueSnapshot({
  scope: { mode: "work", threadId: "84000000-0000-4000-8000-000000000001" },
  version: 1,
  paused: false,
  items: [
    {
      messageId: "00000000-0000-4000-8000-000000000301",
      status: "queued",
      revision: 1,
      createdAt: "2026-11-26T09:00:00.000Z",
      payload: { mode: "work", prompt: "Also update the docs" },
    },
    {
      messageId: "00000000-0000-4000-8000-000000000302",
      status: "dispatching",
      revision: 1,
      createdAt: "2026-11-26T09:01:00.000Z",
      payload: { mode: "work", prompt: "Run the checks next" },
    },
  ],
});

const manage = { onMove: vi.fn(), onPause: vi.fn(), onResume: vi.fn() };

function renderQueue(
  session: RemoteSessionStanding,
  queue = queueSnapshot,
  onEdit = vi.fn(async () => true),
  agentLabels?: ReadonlyMap<string, string>,
  settling?: string,
  rerender?: (render: (next: typeof queue) => void) => void,
) {
  const surfaces = listMobileThreadSurfaces({ mode: "work", session });
  const composerAccess = conversationComposerAccess(surfaces);
  const actions = threadQueueActions(
    {
      offlineDemo: false,
      composerEditable: composerAccess.editable,
      allowProductMutations: true,
    },
    {
      onEdit,
      onSendNow: vi.fn(),
      onRemove: vi.fn(),
      manage: session.actsAsHostPerson ? manage : undefined,
    },
  );
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  const render = (shown: typeof queue) =>
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(QueuedMessages, {
          actions,
          agentLabels,
          changing: false,
          queue: shown,
          settling,
          senderPlace: () => ({ thread: { title: "Budget numbers" } }),
        }),
      }),
    );
  act(() => render(queue));
  rerender?.((next) => act(() => render(next)));
  return container;
}

describe("QueuedMessages", () => {
  it("names who a waiting message is from and shows their words, not the frame round them", () => {
    const queue = decodeThreadMessageQueueSnapshot({
      ...queueSnapshot,
      items: [
        {
          ...queueSnapshot.items[0],
          payload: { mode: "work", prompt: "Message from another thread:\n\nUse the totals." },
          sender: {
            kind: "thread",
            threadId: "00000000-0000-4000-8000-000000000302",
            text: "Use the totals.",
          },
        },
      ],
    });
    const host = renderQueue({ actsAsHostPerson: true, accessLevel: "full" }, queue);
    expect(host.textContent).toContain("Message from Budget numbersUse the totals.");
    expect(host.textContent).not.toContain("Message from another thread");
  });

  it("keeps a waiting reference readable during edits and sends its original address", async () => {
    const id = "00000000-0000-4000-8000-000000000301";
    const provider = "ff000000-0000-4000-8000-000000000456";
    const prompt = "Review @model(" + provider + "/swift)";
    const queue = decodeThreadMessageQueueSnapshot({
      ...queueSnapshot,
      items: [{ ...queueSnapshot.items[0], payload: { mode: "work", prompt } }],
    });
    const onEdit = vi.fn(async () => true);
    const label = "@[Swift · Personal]";
    const labels = new Map([["@model(" + provider + "/swift)", label]]);
    const host = renderQueue(
      { actsAsHostPerson: true, accessLevel: "full" },
      queue,
      onEdit,
      labels,
    );
    expect(host.textContent).toContain(label);
    expect(host.textContent).not.toContain(provider);
    await act(async () =>
      host.querySelector<HTMLElement>("[data-testid^='mobile-thread-queue-edit-']")?.click(),
    );
    const input = host.querySelector("textarea");
    if (!input) throw new Error("Missing queue editor");
    expect(input.value).toContain(label);
    expect(input.value).not.toContain(provider);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        input,
        input.value + " now",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      host.querySelector<HTMLElement>("[data-testid='mobile-thread-queue-save']")?.click(),
    );
    expect(onEdit).toHaveBeenCalledExactlyOnceWith(id, prompt + " now", true);
  });

  it("shows queued messages without Edit, Send now, or Remove controls on a read-only pairing", () => {
    const container = renderQueue({ actsAsHostPerson: false, accessLevel: "read-only" });
    expect(container.textContent).toContain("Also update the docs");
    expect(container.textContent).toContain("Run the checks next");
    // What each one waits on is still said, though nothing here can change it.
    expect(container.textContent).toContain("Waits for the next turn");
    expect(container.textContent).toContain("Sending");
    expect(container.querySelector("[data-testid^='mobile-thread-queue-edit-']")).toBeNull();
    expect(container.querySelector("[data-testid^='mobile-thread-queue-send-now-']")).toBeNull();
    expect(container.querySelector("[data-testid^='mobile-thread-queue-remove-']")).toBeNull();
  });

  it("tells a message going into the running turn from one that waits and one being delivered", () => {
    const [waiting, delivering] = queueSnapshot.items;
    const said = (item: unknown) => {
      const queue = decodeThreadMessageQueueSnapshot({ ...queueSnapshot, items: [item] });
      const prompt = String((item as { payload: { prompt: string } }).payload.prompt);
      return renderQueue(
        { actsAsHostPerson: false, accessLevel: "read-only" },
        queue,
      ).textContent?.replace(prompt, "");
    };
    expect(said(waiting)).toBe("Waits for the next turn");
    expect(said({ ...waiting, steering: true })).toBe("Sending into the running turn");
    expect(said(delivering)).toBe("Sending");
  });

  it("does not promise the next turn to a message that may follow the one going into this turn", () => {
    const [first] = queueSnapshot.items;
    const behind = (fields: object) => {
      const queue = decodeThreadMessageQueueSnapshot({
        ...queueSnapshot,
        items: [
          { ...first, steering: true },
          { ...first, messageId: "00000000-0000-4000-8000-000000000303", ...fields },
        ],
      });
      return renderQueue({ actsAsHostPerson: false, accessLevel: "read-only" }, queue).textContent;
    };
    expect(behind({})).toMatch(/Queued$/);
    expect(behind({ waitsForNextTurn: true })).toMatch(/Waits for the next turn$/);
  });

  it("renders Edit, Send now, and Remove only for waiting rows on a control-capable pairing", () => {
    const container = renderQueue({ actsAsHostPerson: false, accessLevel: "full" });
    expect(
      container.querySelector(
        "[data-testid='mobile-thread-queue-edit-00000000-0000-4000-8000-000000000301']",
      ),
    ).not.toBeNull();
    expect(
      container.querySelector(
        "[data-testid='mobile-thread-queue-send-now-00000000-0000-4000-8000-000000000301']",
      ),
    ).not.toBeNull();
    expect(
      container.querySelector(
        "[data-testid='mobile-thread-queue-remove-00000000-0000-4000-8000-000000000301']",
      ),
    ).not.toBeNull();
    expect(
      container.querySelector(
        "[data-testid='mobile-thread-queue-edit-00000000-0000-4000-8000-000000000302']",
      ),
    ).toBeNull();
  });

  const person = { actsAsHostPerson: true, accessLevel: "full" } as const;
  const [first] = queueSnapshot.items;
  const second = "00000000-0000-4000-8000-000000000304";
  const twoWaiting = (held: object = {}) =>
    decodeThreadMessageQueueSnapshot({
      ...queueSnapshot,
      ...held,
      items: [first, { ...first, messageId: second }],
    });
  const press = (host: Element, id: string) =>
    act(async () => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.click());

  it("does not call a message waiting before the computer has offered it to the turn", () => {
    const queue = decodeThreadMessageQueueSnapshot({ ...queueSnapshot, items: [first] });
    const id = String(first?.messageId);
    expect(renderQueue(person, queue, undefined, undefined, id).textContent).toContain("Queued");
    expect(renderQueue(person, queue).textContent).toContain("Waits for the next turn");
  });

  it("brings a message just sent into view, and leaves the list alone when one moves or goes", () => {
    const both = twoWaiting();
    const [one, two] = both.items;
    if (one === undefined || two === undefined) throw new Error("two messages expected");
    const third = { ...two, messageId: queueSnapshot.items[1]!.messageId };
    let show: (next: typeof both) => void = () => undefined;
    renderQueue(person, both, undefined, undefined, undefined, (render) => (show = render));
    const change = (items: typeof both.items) => {
      show({ ...both, items });
      scroll.sizeChanged();
      return scroll.toEnd;
    };
    scroll.toEnd = 0;
    expect(change([one, two])).toBe(0);
    expect(change([one, two, third])).toBe(1);
    expect(change([one, third, two])).toBe(1);
    expect(change([one, third])).toBe(1);
  });

  it("pauses a queue whose order matters and moves a message within it", async () => {
    const host = renderQueue(person, twoWaiting());
    expect(host.textContent).toContain("2 messages in queue");
    await press(host, "mobile-thread-queue-pause");
    expect(manage.onPause).toHaveBeenCalledOnce();
    await press(host, `mobile-thread-queue-more-${second}`);
    await act(async () =>
      document
        .querySelector<HTMLElement>(`[data-testid="mobile-thread-queue-more-${second}-list-up"]`)
        ?.click(),
    );
    expect(manage.onMove).toHaveBeenCalledExactlyOnceWith(second, -1);
  });

  it("says why a queue is held and resumes it, and leaves that to the computer on another's phone", async () => {
    const queue = twoWaiting({ paused: true, holdReason: "failed" });
    const host = renderQueue(person, queue);
    expect(host.textContent).toContain("The last turn failed.");
    expect(host.textContent).not.toContain("Send now");
    await press(host, "mobile-thread-queue-resume");
    expect(manage.onResume).toHaveBeenCalledOnce();

    const guest = renderQueue({ actsAsHostPerson: false, accessLevel: "approve-and-steer" }, queue);
    expect(guest.textContent).toContain("Continue it on your computer.");
    expect(guest.querySelector("[data-testid='mobile-thread-queue-resume']")).toBeNull();
    expect(guest.querySelector("[data-testid^='mobile-thread-queue-more-']")).toBeNull();
  });
});
