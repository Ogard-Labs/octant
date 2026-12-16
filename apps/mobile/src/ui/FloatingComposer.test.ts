// @vitest-environment jsdom
import { typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { FloatingComposer, type FloatingComposerProps } from "./FloatingComposer";

vi.mock("react-native", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("react-native-web")),
  useWindowDimensions: () => ({ width: 390, height: 800, scale: 2, fontScale: 1 }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("./haptics", () => ({ hapticSend: () => undefined, hapticSelect: () => undefined }));
const room = vi.hoisted(() => ({ keyboard: 0 }));
vi.mock("./KeyboardRoom", () => ({ useKeyboardHeight: () => room.keyboard }));
vi.mock("./FileMentionSuggestions", () => ({ FileMentionSuggestions: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassSurface")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });

const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
afterEach(() => {
  room.keyboard = 0;
  act(() => root.render(null));
});

async function draw(props: Partial<FloatingComposerProps>): Promise<void> {
  await act(async () =>
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(FloatingComposer, {
          modelLabel: "Ask first",
          onChangeText: () => undefined,
          onPressAttach: () => undefined,
          onPressModel: () => undefined,
          onSubmit: () => undefined,
          placeholder: "Message…",
          typedScope: "test",
          value: "",
          ...props,
        }),
      ),
    ),
  );
}
const all = (id: string) => host.querySelectorAll(`[data-testid="${id}"]`);

it("keeps the message and its controls on one line while the message fits one", async () => {
  await draw({ value: "Fix search" });
  expect(all("mobile-composer-tall")).toHaveLength(0);
  expect(all("mobile-composer-send")).toHaveLength(1);
});

it("moves the controls under a message of more than one line, each of them once, and back for an empty draft", async () => {
  await draw({ value: "Fix search\nand keep the tests" });
  expect(all("mobile-composer-tall")).toHaveLength(1);
  for (const id of ["mobile-composer-attach", "mobile-composer-model", "mobile-composer-send"])
    expect(all(id)).toHaveLength(1);
  // The controls no longer share the message's line.
  const line = all("mobile-composer-tall")[0];
  expect(line?.querySelector('[data-testid="mobile-composer-send"]')).toBeNull();
  expect(line?.querySelector('[data-testid="mobile-composer-input"]')).not.toBeNull();

  await draw({ value: "" });
  expect(all("mobile-composer-tall")).toHaveLength(0);
});

it("names what a chip that is not a model stands for beside its glyph", async () => {
  await draw({ modelIcon: "shield-checkmark-outline", value: "" });
  expect(all("mobile-composer-model")[0]?.textContent).toBe("Ask first");
});

it("keeps the current model separate from the access button and preserves the field when controls move", async () => {
  const options = {
    threadModel: { modelLabel: "Balanced", fullLabel: "Personal — Balanced", driverKind: "codex" },
    modelIcon: "shield-checkmark-outline" as const,
    onPressModel: vi.fn(),
  };
  await draw(options);
  const field = all("mobile-composer-input")[0];
  const current = all("mobile-composer-thread-model")[0];
  expect(current?.getAttribute("aria-label")).toBe("Personal — Balanced");
  expect(current?.getAttribute("role")).not.toBe("button");
  expect(all("mobile-composer-model")[0]?.textContent).toBe("Ask first");
  await draw({ ...options, value: "One\ntwo" });
  expect(all("mobile-composer-input")[0]).toBe(field);
  expect(all("mobile-composer-thread-model")[0]?.textContent).toContain("Balanced");
  await act(async () =>
    host.querySelector<HTMLElement>('[data-testid="mobile-composer-model"]')?.click(),
  );
  expect(options.onPressModel).toHaveBeenCalledOnce();
});

it("leaves room above the keys for a long draft, keeps Queue and Stop separate and restores the draft height", async () => {
  const options = {
    value: "A long message\n".repeat(12),
    voice: { state: "idle" as const, onPress: vi.fn(), notice: undefined },
    busy: true,
    queueSummary: "Queue · 3",
    queues: true,
    onStop: vi.fn(),
    onSubmit: vi.fn(),
  };
  await draw(options);
  const field = host.querySelector<HTMLTextAreaElement>("textarea");
  const height = () => (field === null ? 0 : parseFloat(getComputedStyle(field).maxHeight));
  const closed = height();
  await act(async () => field?.focus());
  room.keyboard = 440;
  await draw(options);
  expect(all("mobile-composer-show-queue")[0]?.textContent).toBe("Queue · 3");
  expect(height()).toBeLessThan(closed);
  expect(all("mobile-composer-voice")).toHaveLength(1);
  expect(all("mobile-composer-send")[0]?.getAttribute("aria-label")).toBe("Queue message");
  await act(async () =>
    host.querySelector<HTMLElement>('[data-testid="mobile-composer-send"]')?.click(),
  );
  expect(options.onSubmit).toHaveBeenCalledOnce();
  expect(options.onStop).not.toHaveBeenCalled();
  room.keyboard = 0;
  await draw(options);
  expect(host.querySelector("textarea")).toBe(field);
  expect(height()).toBe(closed);
  expect(all("mobile-composer-show-queue")).toHaveLength(0);
});

it("explains why a model is unavailable until the picker can open", async () => {
  const threadModel = { modelLabel: "Balanced", fullLabel: "Personal — Balanced" };
  const showReason = async () =>
    act(async () =>
      host.querySelector<HTMLElement>('[data-testid="mobile-composer-thread-model"]')?.click(),
    );
  await draw({ threadModel, modelUnavailable: "Wait for this turn to finish." });
  await showReason();
  expect(host.textContent).toContain("Wait for this turn to finish.");
  await draw({ threadModel, onPressThreadModel: vi.fn() });
  expect(host.textContent).not.toContain("Wait for this turn to finish.");
});

it("keeps the last command reachable above the keyboard and inserts it without sending", async () => {
  const onChangeText = vi.fn();
  const onSubmit = vi.fn();
  room.keyboard = 440;
  await draw({
    value: "/",
    slashCommands: Array.from({ length: 8 }, (_, i) => ({ name: `action${i}` })),
    onChangeText,
    onSubmit,
  });
  const list = host.querySelector<HTMLElement>('[data-testid="mobile-slash-suggestions"]');
  expect(
    list === null ? Infinity : parseFloat(getComputedStyle(list).maxHeight),
  ).toBeLessThanOrEqual(160);
  await act(async () =>
    list?.querySelector<HTMLElement>('[data-testid="mobile-slash-action7"]')?.click(),
  );
  expect(onChangeText).toHaveBeenCalledWith("/action7 ");
  expect(onSubmit).not.toHaveBeenCalled();
});

const predicted = {
  turnId: "first",
  messages: ["Check dark mode on the review screen.", "Try the largest text size."],
};

function enterText(field: HTMLTextAreaElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

it("previews one reply at a time and takes Space as an editable suggestion without sending", async () => {
  const onChangeText = vi.fn();
  const onSubmit = vi.fn();
  await draw({ prediction: predicted, onChangeText, onSubmit });
  const field = host.querySelector("textarea");
  if (!field) throw new Error("Missing message field");
  await act(async () => field.focus());
  expect(field.value).toBe("");
  expect(host.textContent).toContain(predicted.messages[0]);
  await act(async () =>
    host.querySelector<HTMLElement>('[data-testid="mobile-next-message-cycle"]')?.click(),
  );
  expect(host.textContent).toContain(predicted.messages[1]);
  await act(async () => enterText(field, " "));
  expect(onChangeText).toHaveBeenCalledWith(predicted.messages[1]);
  expect(typedClaimFor("test", predicted.messages[1] ?? "").typedByPerson).not.toBe(true);
  expect(onSubmit).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(field);
});

it("leaves ordinary typing and existing drafts alone, hides dismissed choices and accepts a new one by tap", async () => {
  const onChangeText = vi.fn();
  const onSubmit = vi.fn();
  const props = { prediction: predicted, onChangeText, onSubmit };
  await draw(props);
  const field = host.querySelector("textarea");
  if (!field) throw new Error("Missing message field");
  await act(async () => field.focus());
  await act(async () => enterText(field, "Hi"));
  expect(onChangeText).toHaveBeenCalledWith("Hi");
  await draw({ ...props, value: "Hi" });
  expect(all("mobile-next-message-use")).toHaveLength(0);
  await draw({ ...props, busy: true, queues: true });
  expect(all("mobile-next-message-use")).toHaveLength(0);
  await draw(props);
  await act(async () =>
    host.querySelector<HTMLElement>('[data-testid="mobile-next-message-dismiss"]')?.click(),
  );
  await act(async () => enterText(field, " "));
  expect(onChangeText).toHaveBeenLastCalledWith(" ");
  await draw({ ...props, prediction: { ...predicted, turnId: "new" } });
  await act(async () =>
    host.querySelector<HTMLElement>('[data-testid="mobile-next-message-use"]')?.click(),
  );
  expect(onChangeText).toHaveBeenLastCalledWith(predicted.messages[0]);
  expect(onSubmit).not.toHaveBeenCalled();
});

it("keeps a short model name and effort on one line with room to type", async () => {
  await draw({ modelLabel: "Atlas · High", modelDriverKind: "codex" });
  expect(all("mobile-composer-model")[0]?.textContent).toContain("Atlas · High");
  expect(all("mobile-composer-tall")).toHaveLength(0);
});

it("opens a changeable thread's model separately from its access level", async () => {
  const change = vi.fn();
  const access = vi.fn();
  await draw({
    threadModel: { modelLabel: "Fast", fullLabel: "Account — Fast", driverKind: "codex" },
    onPressThreadModel: change,
    onPressModel: access,
    modelIcon: "shield-checkmark-outline",
  });
  const model = host.querySelector<HTMLElement>('[data-testid="mobile-composer-thread-model"]');
  expect(model?.getAttribute("role")).toBe("button");
  expect(model?.textContent).toContain("Fast");
  await act(async () => model?.click());
  expect(change).toHaveBeenCalledOnce();
  expect(access).not.toHaveBeenCalled();
});

vi.mock("./BottomSheet", () => ({
  BottomSheet: (props: { readonly visible: boolean; readonly children: unknown }) =>
    props.visible ? props.children : null,
}));

const click = async (id: string) =>
  act(async () => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.click());

const inserts = {
  pairingKey: "a",
  demo: false,
  transport: {
    hostId: "a",
    authenticatedFetch: async () => Response.json({ kind: "person-memory", untracedThreads: [] }),
  },
  rows: [],
  snippets: ["once more"],
  changeSnippet: vi.fn(),
};

it("replaces only the selected words with a snippet, leaves the caret after it and never sends", async () => {
  const onChangeText = vi.fn();
  const onSubmit = vi.fn();
  const props = { inserts, onChangeText, onSubmit };
  await draw({ ...props, value: "Check this now" });
  const field = host.querySelector("textarea");
  if (!field) throw new Error("Missing message field");
  await act(async () => {
    field.focus();
    field.setSelectionRange(6, 10);
    field.dispatchEvent(new Event("select", { bubbles: true }));
    document.dispatchEvent(new Event("selectionchange"));
  });
  await click("mobile-composer-insert");
  expect(host.textContent).toContain("once more");
  await click("mobile-insert-snippet-0");
  expect(onChangeText).toHaveBeenCalledWith("Check once more now");
  await draw({ ...props, value: "Check once more now" });
  expect(host.querySelector("textarea")).toBe(field);
  expect([field.selectionStart, field.selectionEnd]).toEqual([15, 15]);
  expect(typedClaimFor("test", field.value)).toEqual({});
  expect(onSubmit).not.toHaveBeenCalled();
});

it("drops the open picker when the pairing changes and offers no inserts to a read-only composer", async () => {
  await draw({ inserts });
  await click("mobile-composer-insert");
  expect(host.textContent).toContain("once more");
  await draw({ inserts: { ...inserts, pairingKey: "new", snippets: [] } });
  expect(all("mobile-insert-add")).toHaveLength(0);
  expect(host.textContent).not.toContain("once more");
  await draw({ inserts, editable: false });
  expect(all("mobile-composer-insert")).toHaveLength(0);
});

it("checks Leave no trace again before saving and never offers snippets on a failed read", async () => {
  const threadId = "68000000-0000-4000-8000-000000000001";
  const changeSnippet = vi.fn();
  const authenticatedFetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ kind: "person-memory", untracedThreads: [] }))
    .mockResolvedValueOnce(
      Response.json({
        kind: "person-memory",
        untracedThreads: [{ mode: "work", threadId, markedAt: "2026-12-01T00:00:00.000Z" }],
      }),
    );
  const source = {
    ...inserts,
    changeSnippet,
    transport: { hostId: "a", authenticatedFetch },
    thread: { id: `work:${threadId}`, page: undefined },
  };
  await draw({ inserts: source });
  await click("mobile-composer-insert");
  await click("mobile-insert-edit-0");
  await click("mobile-snippet-save");
  expect(host.textContent).toContain("Leave no trace thread");
  expect(changeSnippet).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("once more");
  await draw({
    inserts: {
      ...source,
      pairingKey: "b",
      transport: { hostId: "b", authenticatedFetch: async () => new Response("", { status: 403 }) },
    },
  });
  await click("mobile-composer-insert");
  expect(host.textContent).toContain("Couldn’t check Leave no trace");
  expect(host.textContent).not.toContain("once more");
});

it("edits and removes snippets without changing the open draft or submitting", async () => {
  const onChangeText = vi.fn();
  const onSubmit = vi.fn();
  const changeSnippet = vi.fn();
  await draw({ value: "Draft", inserts: { ...inserts, changeSnippet }, onChangeText, onSubmit });
  await click("mobile-composer-insert");
  await click("mobile-insert-add");
  const editor = () => {
    const field = host.querySelector<HTMLTextAreaElement>('[data-testid="mobile-insert-text"]');
    if (!field) throw new Error("Missing snippet editor");
    return field;
  };
  await act(async () => enterText(editor(), "Check tests"));
  await click("mobile-snippet-save");
  expect(changeSnippet).toHaveBeenCalledWith(undefined, "Check tests");
  await click("mobile-insert-edit-0");
  await act(async () => enterText(editor(), "Try again"));
  await click("mobile-snippet-save");
  expect(changeSnippet).toHaveBeenCalledWith("once more", "Try again");
  await click("mobile-insert-edit-0");
  await click("mobile-snippet-remove");
  expect(changeSnippet).toHaveBeenCalledWith("once more", undefined);
  expect(onChangeText).not.toHaveBeenCalled();
  expect(onSubmit).not.toHaveBeenCalled();
});

it("inserts a picked file as a tracked mention and keeps a hardware Return from sending behind the picker", async () => {
  const onChangeText = vi.fn();
  const onChooseFileMention = vi.fn();
  const onSubmit = vi.fn();
  const scope = {
    mode: "work" as const,
    threadId: "55555555-5555-4555-8555-555555555555",
    projectId: "66666666-6666-4666-8666-666666666666",
  };
  const transport = {
    hostId: "a",
    authenticatedFetch: async ({ path }: { readonly path: string }) =>
      path === "/api/person-memory"
        ? Response.json({ kind: "person-memory", untracedThreads: [] })
        : Response.json({
            status: "listed",
            listing: {
              kind: "work-file-listing",
              threadId: scope.threadId,
              projectId: scope.projectId,
              entries: [{ kind: "file", path: "plan.md", byteLength: 20, origin: "untouched" }],
              truncated: false,
              observedAt: "2026-11-29T10:00:00.000Z",
            },
          }),
  };
  await draw({
    value: "Check",
    inserts: { ...inserts, transport },
    fileMentionScope: scope,
    onChangeText,
    onChooseFileMention,
    onSubmit,
  });
  await click("mobile-composer-insert");
  await click("mobile-insert-file");
  await act(async () => {
    host
      .querySelector("textarea")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 220));
  });
  await click("mobile-insert-result-0");
  expect(onChangeText).toHaveBeenCalledWith("Check @plan.md ");
  expect(onChooseFileMention).toHaveBeenCalledWith("plan.md");
  expect(onSubmit).not.toHaveBeenCalled();
});

it("inserts thread links and enterprise pull request URLs into a new draft without submitting", async () => {
  const onChangeText = vi.fn();
  const onSubmit = vi.fn();
  const row = {
    hostId: "a",
    mode: "work" as const,
    threadId: "roadmap",
    title: "Roadmap",
    status: "idle",
    freshness: "",
  };
  const project = {
    projectId: "20000000-0000-4000-8000-000000000002",
    projectName: "Octant",
    repositoryOwner: "team",
    repositoryName: "octant",
  };
  const transport = {
    hostId: "a",
    authenticatedFetch: async ({ path }: { readonly path: string }) =>
      path === "/api/person-memory"
        ? Response.json({ kind: "person-memory", untracedThreads: [] })
        : Response.json({
            version: 1,
            query: { version: 1 },
            projects: [{ ...project, kind: "connected", host: "forge.example.com" }],
            rows: [
              {
                ...project,
                number: 12,
                title: "Fix search",
                draft: false,
                state: "open",
                mergeability: "mergeable",
                author: "dev",
                baseBranch: "main",
                headBranch: "fix/search",
                updatedAt: "2026-11-20T09:00:00Z",
                checks: "failing",
                review: "approved",
                linkedThreads: [],
              },
            ],
            repositoriesTruncated: false,
            pullRequestsTruncated: false,
            freshness: { status: "fresh" },
            generatedAt: "2026-11-20T09:01:00.000Z",
          }),
  };
  await draw({ inserts: { ...inserts, transport, rows: [row] }, onChangeText, onSubmit });
  await click("mobile-composer-insert");
  expect(all("mobile-insert-file")).toHaveLength(0);
  await click("mobile-insert-thread");
  await click("mobile-insert-result-0");
  expect(onChangeText).toHaveBeenCalledWith("octant://hosts/a/threads/work/roadmap");
  await click("mobile-composer-insert");
  await click("mobile-insert-pr");
  await click("mobile-insert-result-0");
  expect(onChangeText).toHaveBeenLastCalledWith("https://forge.example.com/team/octant/pull/12");
  expect(onSubmit).not.toHaveBeenCalled();
});
