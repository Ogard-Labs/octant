// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { FloatingComposer, type FloatingComposerProps } from "./FloatingComposer";

vi.mock("react-native", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("react-native-web")),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("./haptics", () => ({ hapticSend: () => undefined, hapticSelection: () => undefined }));
vi.mock("./ComposerVoiceButton", () => ({ ComposerVoiceButton: () => null }));
vi.mock("./FileMentionSuggestions", () => ({ FileMentionSuggestions: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassSurface")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });

const host = document.createElement("div");
const root = createRoot(host);
afterEach(() => act(() => root.render(null)));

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
