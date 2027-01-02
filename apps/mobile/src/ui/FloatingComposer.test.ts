// @vitest-environment jsdom
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { formatAgentMention } from "@octant/domain/agent-mentions";
import { typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { FloatingComposer, type FloatingComposerProps } from "./FloatingComposer";

const phone = vi.hoisted(() => ({ width: 390, height: 800, scale: 2, fontScale: 1 }));
const platform = vi.hoisted(() => ({ OS: "web" }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: {
      ...web.Platform,
      get OS() {
        return platform.OS;
      },
    },
    useWindowDimensions: () => phone,
  };
});
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
const copyText = vi.hoisted(() => vi.fn(async (_value: string) => true));
vi.mock("expo-clipboard", () => ({ setStringAsync: copyText }));
vi.mock("./haptics", () => ({ hapticSend: () => undefined, hapticSelect: () => undefined }));
const room = vi.hoisted(() => ({ keyboard: 0 }));
vi.mock("./KeyboardRoom", () => ({ useKeyboardHeight: () => room.keyboard }));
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
  platform.OS = "web";
  phone.fontScale = 1;
  phone.width = 390;
  room.keyboard = 0;
  vi.useRealTimers();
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

it("moves the controls under an empty field whose hint would not fit beside them", async () => {
  await draw({ placeholder: "Reply…" });
  expect(all("mobile-composer-tall")).toHaveLength(0);
  await draw({ placeholder: "Plan, ask, build something new today…" });
  expect(all("mobile-composer-tall")).toHaveLength(1);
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

it("draws Stop as a quiet tile in Send's place, the same size and with its own action", async () => {
  const onStop = vi.fn();
  await draw({ busy: true, onChangeText: vi.fn(), onStop, onSubmit: vi.fn(), value: "" });
  const stop = host.querySelector<HTMLElement>('[data-testid="mobile-composer-stop"]');
  expect(host.querySelector('[data-testid="mobile-composer-send"]')).toBeNull();
  const look = getComputedStyle(stop!);
  expect([look.width, look.height]).toEqual(["34px", "34px"]);
  // A fill seen through, not the solid one Send wears.
  expect(look.backgroundColor).toMatch(/^rgba\(.*,\s*0\.08\d*\)$/u);
  act(() => stop!.click());
  expect(onStop).toHaveBeenCalledOnce();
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

it("fits a wrapped mention at large text sizes when there is room above the keyboard", async () => {
  phone.fontScale = 2.65;
  room.keyboard = 300;
  const value = "Ask @model(98000000-0000-4000-8000-000000000004/astra)";
  await draw({ value });
  const field = host.querySelector("textarea");
  if (!field) throw new Error("Missing draft");
  const line = parseFloat(getComputedStyle(field).minHeight);
  expect(parseFloat(getComputedStyle(field).maxHeight)).toBeGreaterThanOrEqual(2 * line);

  room.keyboard = 555;
  await draw({ value });
  expect(parseFloat(getComputedStyle(field).maxHeight)).toBe(line);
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

it("says each note on a fill of its own, since a picture may lie behind the box", async () => {
  const note = "This connection only reads. Reply on the computer.";
  await draw({ footerHint: note, testID: "box" });
  const box = all("box")[0];
  let under = [...host.querySelectorAll("*")].findLast((part) => part.textContent === note);
  const fills = new Set<string>();
  for (; under && under !== box; under = under.parentElement ?? undefined)
    fills.add(getComputedStyle(under).backgroundColor);
  expect(
    [...fills].filter((fill) => !["", "rgba(0, 0, 0, 0)", "transparent"].includes(fill)),
  ).toHaveLength(1);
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

it("keeps the field and its words while a running turn's queue is asked for, and sends nothing", async () => {
  const onSubmit = vi.fn();
  const voice = { state: "idle" as const, onPress: vi.fn(), notice: undefined };
  const draft = { onSubmit, value: "And the docs", voice };
  await draw(draft);
  const field = host.querySelector("textarea");
  field?.focus();
  // Pressed as a return key would, which Send's own button cannot be here.
  const pressReturn = () =>
    act(async () =>
      field?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })),
    );
  await draw({ ...draft, busy: true, keepsOpen: true });
  expect(host.querySelector("textarea")).toBe(field);
  expect(field?.readOnly).toBe(false);
  expect(document.activeElement).toBe(field);
  expect(all("mobile-composer-send")[0]?.getAttribute("aria-disabled")).toBe("true");
  await pressReturn();
  expect(onSubmit).not.toHaveBeenCalled();

  await draw({ ...draft, busy: true, keepsOpen: true, queues: true });
  await pressReturn();
  expect(onSubmit).toHaveBeenCalledOnce();

  // A queue this phone may not use still closes it.
  await draw({ ...draft, busy: true });
  expect(field?.readOnly).toBe(true);
});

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

it("keeps the words while Send waits for the thread, in a field named apart from its prompt", async () => {
  const onSubmit = vi.fn();
  const held = {
    value: "Try the smaller fix",
    inputLabel: "Message",
    placeholder: "Reply…",
    onSubmit,
  };
  await draw({ ...held, sendHeld: true });
  const field = host.querySelector("textarea");
  expect(field?.getAttribute("aria-label")).toBe("Message");
  expect(field?.placeholder).toBe("Reply…");
  expect(field?.readOnly).toBe(false);
  await click("mobile-composer-send");
  expect(onSubmit).not.toHaveBeenCalled();
  await draw(held);
  expect(host.querySelector("textarea")).toBe(field);
  await click("mobile-composer-send");
  expect(onSubmit).toHaveBeenCalledOnce();
});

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

it.each([
  [390, true],
  [402, true],
  [440, false],
])("names the model beside four buttons on a %ipt phone", async (width, below) => {
  phone.width = width;
  await draw({
    modelLabel: "Atlas · High",
    modelDriverKind: "codex",
    inserts,
    voice: { state: "idle", onPress: vi.fn(), notice: undefined },
  });
  for (const id of ["attach", "insert", "voice", "send"])
    expect(all(`mobile-composer-${id}`)).toHaveLength(1);
  expect(all("mobile-composer-model")[0]?.textContent).toContain("Atlas · High");
  // Where the name and the message cannot share a line, the controls go below.
  expect(all("mobile-composer-tall")).toHaveLength(below ? 1 : 0);
});

const member = "98000000-0000-4000-8000-000000000001";
const projectId = "98000000-0000-4000-8000-000000000002";
const threadId = "98000000-0000-4000-8000-000000000003";
const providerInstanceId = "98000000-0000-4000-8000-000000000004";
const computer = { memberId: member, name: "Cabin" };
const project = { projectId, name: "Research", mode: "work" };
const target = {
  driverKind: "codex",
  displayName: "Personal",
  providerInstanceId,
  modelIds: ["swift"],
  models: [{ id: "swift", label: "Swift" }],
  reasoningByModel: { swift: ["low", "high"] },
};
const emptyCatalog = { computers: [], projects: [], targets: [] };
const catalog = { ...emptyCatalog, computers: [computer], targets: [target] };
const modelRow = "mobile-at-model-" + providerInstanceId + "/swift";

it("puts the provider below the model at accessibility text sizes", async () => {
  const authenticatedFetch = vi.fn(async () => Response.json(catalog));
  const props = {
    inserts: { ...inserts, transport: { hostId: "a", authenticatedFetch } },
    agentMentionScope: { mode: "chat" as const, threadId },
    value: "@swift",
  };
  const labels = () => {
    const container = Array.from(all(modelRow)[0]?.children ?? []).find((node) =>
      node.textContent?.includes("Swift"),
    );
    if (!container) throw new Error("Missing model label");
    expect(container.textContent).toContain("Personal");
    return getComputedStyle(container).flexDirection;
  };
  await draw(props);
  expect(labels()).toBe("row");
  phone.fontScale = 2;
  await draw(props);
  expect(labels()).toBe("column");
  expect(authenticatedFetch).toHaveBeenCalledOnce();
});

it("sizes an iOS pick from its visible words until the next keystroke, keeping the field", async () => {
  platform.OS = "ios";
  phone.fontScale = 2.65;
  const authenticatedFetch = vi.fn(async () => Response.json(catalog));
  const onChangeText = vi.fn<(text: string) => void>();
  const props = {
    inserts: { ...inserts, transport: { hostId: "a", authenticatedFetch } },
    agentMentionScope: { mode: "chat" as const, threadId },
    onChangeText,
  };
  await draw({ ...props, value: "Ask @swift" });
  const field = host.querySelector("textarea");
  if (!field) throw new Error("Missing draft");
  const limit = getComputedStyle(field).maxHeight;
  await click(modelRow);
  await click("mobile-at-reasoning-high");
  const value = onChangeText.mock.calls[0]?.[0];
  if (!value) throw new Error("No mention selected");
  await draw({ ...props, value });
  expect(host.querySelector("textarea")).toBe(field);
  expect(field.value).toBe("Ask @[Swift · Personal · high] ");
  expect(getComputedStyle(field).position).toBe("absolute");
  expect(getComputedStyle(field).maxHeight).not.toBe(limit);
  expect(field.selectionStart).toBe(field.value.length);
  expect(host.textContent).not.toContain(providerInstanceId);
  await act(async () => enterText(field, field.value + "a"));
  expect(getComputedStyle(field).position).not.toBe("absolute");
  expect(getComputedStyle(field).maxHeight).toBe(limit);
  expect(host.querySelector("textarea")).toBe(field);
  expect(onChangeText).toHaveBeenLastCalledWith(value + "a");
});

it("uses a narrow search only on the source host when a model is beyond the first page", async () => {
  vi.useFakeTimers();
  const requests: unknown[] = [];
  const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(
    async ({ body }) => {
      const request = JSON.parse(String(body));
      requests.push(request);
      return Response.json(
        request.search
          ? catalog
          : {
              ...catalog,
              targets: [{ ...target, modelIds: ["other"], models: [], omittedModels: 1 }],
            },
      );
    },
  );
  await draw({
    inserts: { ...inserts, transport: { hostId: "a", authenticatedFetch } },
    agentMentionScope: { mode: "chat", threadId },
    onChangeText: vi.fn(),
    value: "Review @swift",
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(210);
  });
  expect(all(modelRow)).toHaveLength(1);
  expect(requests).toEqual([
    { mode: "chat", threadId },
    { mode: "chat", threadId, search: "swift" },
  ]);
});

it("mixes account, model and computer picks with bound files and keeps file metadata", async () => {
  vi.useFakeTimers();
  const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async ({ path }) =>
    path === "/api/thread-mentions/agents"
      ? Response.json({
          ...catalog,
          targets: [{ ...target, modelIds: ["swift", "swift.md-v2", "balanced"] }],
        })
      : Response.json({
          status: "listed",
          listing: {
            kind: "work-file-listing",
            threadId,
            projectId,
            entries: [{ kind: "file", path: "swift.md", byteLength: 18, origin: "untouched" }],
            truncated: false,
            observedAt: "2026-11-29T10:00:00.000Z",
          },
        }),
  );
  const transport = { hostId: "a", authenticatedFetch };
  const onChangeText = vi.fn();
  const onChooseFileMention = vi.fn();
  const onSubmit = vi.fn();
  const props = {
    inserts: { ...inserts, transport },
    agentMentionScope: { mode: "work" as const, threadId },
    fileMentionScope: { mode: "work" as const, threadId, projectId },
    fileMentionTransport: transport,
    onChangeText,
    onChooseFileMention,
    onSubmit,
  };
  room.keyboard = 440;
  await draw({ ...props, value: "Review @" });
  // Move to the last model before the independent file response arrives.
  await act(async () => {
    host
      .querySelector("textarea")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(210);
  });
  const list = all("mobile-at-mention-suggestions")[0];
  if (!list) throw new Error("Missing suggestions");
  expect(parseFloat(getComputedStyle(list).maxHeight)).toBeLessThanOrEqual(160);
  expect(list.textContent).toContain("Personal");
  expect(list.textContent).toContain("Swift");
  expect(list.textContent).toContain("Cabin");
  expect(list.textContent).toContain("swift.md");
  await act(async () => {
    host
      .querySelector("textarea")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  });
  expect(onChangeText).toHaveBeenCalledExactlyOnceWith(
    "Review " +
      formatAgentMention({ kind: "model", modelId: "balanced", providerInstanceId }) +
      " ",
  );
  expect(onChooseFileMention).not.toHaveBeenCalled();
  onChangeText.mockClear();
  await draw({ ...props, value: "Review @swi" });
  expect(all("mobile-file-mention-swift.md")).toHaveLength(0);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(210);
  });
  expect(all(modelRow)).toHaveLength(1);
  expect(all("mobile-at-computer-" + member)).toHaveLength(0);
  await click("mobile-file-mention-swift.md");
  expect(onChooseFileMention).toHaveBeenCalledExactlyOnceWith("swift.md");
  expect(onChangeText).toHaveBeenCalledExactlyOnceWith("Review @swift.md ");

  // A complete filename beats a partial model name with the same prefix.
  await draw({ ...props, value: "Review @swift.md" });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(210);
  });
  onChangeText.mockClear();
  onChooseFileMention.mockClear();
  await act(async () => {
    host
      .querySelector("textarea")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  });
  expect(onChooseFileMention).toHaveBeenCalledExactlyOnceWith("swift.md");
  expect(onChangeText).toHaveBeenCalledExactlyOnceWith("Review @swift.md ");
  expect(onSubmit).not.toHaveBeenCalled();
});

it("opens a provider's models, lets hardware Return tag the provider itself and Escape dismiss", async () => {
  const authenticatedFetch = vi.fn(async () => Response.json(catalog));
  const onChangeText = vi.fn();
  const onSubmit = vi.fn();
  const props = {
    inserts: { ...inserts, transport: { hostId: "a", authenticatedFetch } },
    agentMentionScope: { mode: "chat" as const },
    value: "Ask @personal",
    onChangeText,
    onSubmit,
  };
  await draw(props);
  const field = host.querySelector("textarea");
  if (!field) throw new Error("Missing composer");
  const key = async (key: string) =>
    act(async () => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
  expect(all(modelRow)).toHaveLength(1);
  await key("Escape");
  expect(all("mobile-at-mention-suggestions")).toHaveLength(0);
  await draw({ ...props, value: "Ask @provider" });
  expect(all(modelRow)).toHaveLength(0);
  await key("Enter");
  const value = "Ask " + formatAgentMention({ kind: "provider", providerInstanceId }) + " ";
  expect(onChangeText).toHaveBeenCalledExactlyOnceWith(value);
  expect(onSubmit).not.toHaveBeenCalled();
  await draw({ ...props, value });
  expect(field.value).toBe("Ask @[Personal] ");
  expect(typedClaimFor("test", value).typedByPerson).toBe(true);
  await act(async () => enterText(field, field.value + "now"));
  expect(onChangeText).toHaveBeenLastCalledWith(value + "now");
  await draw({ ...props, value, inserts: { ...inserts, pairingKey: "b" } });
  expect(field.value).not.toContain("Personal");
  expect(field.value).not.toContain(providerInstanceId);
});

it("offers a computer that only accepts moves without looking up agents or Projects", async () => {
  const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>();
  const onChangeText = vi.fn();
  await draw({
    value: "Please continue on @cab",
    inserts: { ...inserts, transport: { hostId: "a", authenticatedFetch } },
    agentMentionScope: { mode: "work", threadId },
    moveComputers: [{ name: "Cabin Mac", memberId: member }],
    onChangeText,
  });
  await click("mobile-at-move-" + member);
  expect(onChangeText).toHaveBeenCalledExactlyOnceWith('Please continue on @"Cabin Mac" ');
  expect(authenticatedFetch).not.toHaveBeenCalled();
});

it("reads only a picked computer and Project and binds its provider, model and reasoning", async () => {
  const authenticatedFetch = vi
    .fn<MobileRemoteTransport["authenticatedFetch"]>()
    .mockResolvedValueOnce(Response.json(catalog))
    .mockResolvedValueOnce(Response.json({ ...emptyCatalog, projects: [project] }))
    .mockResolvedValueOnce(
      Response.json({ ...emptyCatalog, targets: [{ ...target, displayName: "Remote" }] }),
    );
  const onChangeText = vi.fn();
  const agentMentionScope = { mode: "code" as const, projectId: threadId };
  const rememberAgentLabel = vi.fn();
  const props = {
    inserts: { ...inserts, rememberAgentLabel, transport: { hostId: "a", authenticatedFetch } },
    agentMentionScope,
    onChangeText,
  };
  await draw({ ...props, value: "Check private text @cab" });
  expect(authenticatedFetch).toHaveBeenCalledOnce();
  await click("mobile-at-computer-" + member);
  expect(host.textContent).not.toContain("Personal");
  const choice = all("mobile-at-project-" + projectId)[0];
  expect(choice?.getAttribute("aria-label")).toBe("Choose Project Research");
  expect(choice?.textContent).not.toContain("Work");
  await click("mobile-at-project-" + projectId);
  expect(host.textContent).toContain("Remote");
  expect(all("mobile-at-destination")).toHaveLength(1);
  await click(modelRow);
  expect(onChangeText).not.toHaveBeenCalled();
  await click("mobile-at-reasoning-high");
  expect(
    authenticatedFetch.mock.calls.map(([request]) => JSON.parse(String(request.body))),
  ).toEqual([
    agentMentionScope,
    { ...agentMentionScope, member },
    { ...agentMentionScope, member, destinationProjectId: projectId },
  ]);
  const tag = formatAgentMention({
    kind: "model",
    providerInstanceId,
    modelId: "swift",
    reasoning: "high",
    destination: { member, projectId },
  });
  expect(rememberAgentLabel).toHaveBeenCalledExactlyOnceWith(
    tag,
    "@[Swift · Remote · high · Cabin / Research]",
  );
  const value = "Check private text " + tag + " ";
  expect(onChangeText).toHaveBeenCalledExactlyOnceWith(value);
  const field = host.querySelector("textarea");
  if (!field) throw new Error("Missing composer");
  // Native reports content size; react-native-web obtains it from scrollHeight.
  Object.defineProperty(field, "scrollHeight", { configurable: true, value: 66 });
  await draw({ ...props, value });
  expect(all("mobile-composer-tall")).toHaveLength(1);
  expect(all("mobile-composer-tall")[0]?.querySelector("textarea")).toBe(field);
  expect(
    all("mobile-composer-tall")[0]?.querySelector('[data-testid="mobile-composer-send"]'),
  ).toBeNull();
  expect(field.value).toBe("Check private text @[Swift · Remote · high · Cabin / Research] ");
  expect(field.selectionStart).toBe(field.value.length);
  expect(all("mobile-at-mention-suggestions")).toHaveLength(0);
  await act(async () => {
    field.focus();
    field.setSelectionRange(24, 24);
    field.dispatchEvent(new Event("select", { bubbles: true }));
    document.dispatchEvent(new Event("selectionchange"));
  });
  await click("mobile-copy-agent-reference");
  expect(copyText).toHaveBeenCalledExactlyOnceWith(tag);
  expect(host.textContent).toContain("Copied");
  await act(async () => enterText(field, field.value.replaceAll("]", "")));
  expect(onChangeText).toHaveBeenLastCalledWith("Check private text  ");
});

it.each(["computer", "provider", "model"] as const)(
  "keeps both destination IDs when tagging a linked %s without explicit reasoning",
  async (kind) => {
    const authenticatedFetch = vi
      .fn<MobileRemoteTransport["authenticatedFetch"]>()
      .mockResolvedValueOnce(Response.json(catalog))
      .mockResolvedValueOnce(Response.json({ ...emptyCatalog, projects: [project] }))
      .mockResolvedValueOnce(Response.json({ ...emptyCatalog, targets: [target] }));
    const onChangeText = vi.fn();
    await draw({
      value: "Build on @computer",
      inserts: { ...inserts, transport: { hostId: "a", authenticatedFetch } },
      agentMentionScope: { mode: "chat", threadId },
      onChangeText,
    });
    await click("mobile-at-computer-" + member);
    await click("mobile-at-project-" + projectId);
    if (kind === "computer") await click("mobile-at-destination");
    else if (kind === "provider") await click("mobile-at-provider-" + providerInstanceId);
    else {
      await click(modelRow);
      await click("mobile-at-default");
    }
    const destination = { member, projectId };
    const canonical = formatAgentMention(
      kind === "computer"
        ? { kind, destination }
        : kind === "provider"
          ? { kind, destination, providerInstanceId }
          : { kind, destination, providerInstanceId, modelId: "swift" },
    );
    expect(onChangeText).toHaveBeenCalledExactlyOnceWith("Build on " + canonical + " ");
  },
);

it("drops late computer choices across threads and never falls back to a different target", async () => {
  const pending = Promise.withResolvers<Response>();
  const authenticatedFetch = vi
    .fn<MobileRemoteTransport["authenticatedFetch"]>()
    .mockResolvedValueOnce(Response.json(catalog))
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(Response.json(catalog))
    .mockResolvedValueOnce(Response.json({ ...emptyCatalog, projects: [project] }))
    .mockResolvedValueOnce(Response.json(emptyCatalog));
  const onChangeText = vi.fn();
  const props = {
    value: "@",
    inserts: { ...inserts, transport: { hostId: "a", authenticatedFetch } },
    agentMentionScope: { mode: "chat" as const, threadId },
    onChangeText,
  };
  await draw({ ...props, editable: false });
  await draw({ ...props, inserts: { ...props.inserts, demo: true } });
  await draw({ ...props, inserts: undefined });
  expect(authenticatedFetch).not.toHaveBeenCalled();
  await draw(props);
  await click("mobile-at-computer-" + member);
  expect(host.textContent).toContain("Loading");
  await draw({ ...props, agentMentionScope: { mode: "chat", threadId: projectId } });
  expect(authenticatedFetch.mock.calls[1]?.[0].signal?.aborted).toBe(true);
  await act(async () => pending.resolve(Response.json({ ...emptyCatalog, projects: [project] })));
  expect(host.textContent).not.toContain("Research");
  await click("mobile-at-computer-" + member);
  await click("mobile-at-project-" + projectId);
  expect(host.textContent).toContain("No models are available");
  expect(all("mobile-at-destination")).toHaveLength(0);
  expect(all(modelRow)).toHaveLength(0);
  expect(onChangeText).not.toHaveBeenCalled();
});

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

it("names Send for what it does while a turn runs, and gives the other way by hold, action and key", async () => {
  const onSubmit = vi.fn();
  const onOther = vi.fn();
  const sendChoice = {
    label: "Send into the running turn",
    hint: "Offered to the running turn.",
    menuLabel: "While a turn runs",
    other: { label: "Queue for the next turn", onSend: onOther },
  };
  const running = { busy: true, queues: true, onSubmit, sendChoice, value: "Shorter, please" };
  await draw(running);
  const send = () => host.querySelector<HTMLElement>('[data-testid="mobile-composer-send"]');
  expect(send()?.getAttribute("aria-label")).toBe("Send into the running turn");
  expect(all("mobile-composer-send-hint")[0]?.textContent).toBe("Offered to the running turn.");
  await act(async () => send()?.click());
  expect([onSubmit.mock.calls.length, onOther.mock.calls.length]).toEqual([1, 0]);

  const returnKey = (keys: KeyboardEventInit) =>
    act(async () =>
      host
        .querySelector("textarea")
        ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, ...keys })),
    );
  await returnKey({});
  await returnKey({ metaKey: true });
  await returnKey({ ctrlKey: true });
  expect([onSubmit.mock.calls.length, onOther.mock.calls.length]).toEqual([2, 2]);

  vi.useFakeTimers();
  await act(async () => {
    send()?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    await vi.advanceTimersByTimeAsync(700);
  });
  const other = document.querySelector<HTMLElement>(
    '[data-testid="mobile-composer-send-menu-send-other"]',
  );
  expect(other?.textContent).toContain("Queue for the next turn");
  await act(async () => other?.click());
  expect(onOther).toHaveBeenCalledTimes(3);
  expect(onSubmit).toHaveBeenCalledTimes(2);
});

it("sends as usual with Command-Return when a message can only go one way", async () => {
  const onSubmit = vi.fn();
  const commandReturn = () =>
    act(async () =>
      host
        .querySelector("textarea")
        ?.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true }),
        ),
    );
  await draw({ onSubmit, value: "Fix search" });
  await commandReturn();
  await draw({
    onSubmit,
    value: "/compact",
    busy: true,
    queues: true,
    sendChoice: { label: "Queue for the next turn", hint: "", menuLabel: "While a turn runs" },
  });
  await commandReturn();
  expect(onSubmit).toHaveBeenCalledTimes(2);
});
