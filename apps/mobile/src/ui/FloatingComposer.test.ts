// @vitest-environment jsdom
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
