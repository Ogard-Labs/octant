// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { ModelPickerSheet, type ModelOption } from "./ModelPickerSheet";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("./ProviderMark", () => ({ ProviderMark: () => null }));
vi.mock("./BottomSheet", () => ({
  BottomSheet: (props: { readonly visible: boolean; readonly children: unknown }) =>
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
    act(() => {
      root?.unmount();
    });
  }
  document.body.replaceChildren();
});

const MODELS: ReadonlyArray<ModelOption> = [
  {
    id: "c1::opus",
    label: "Claude Opus",
    detail: "Claude",
    providerInstanceId: "c1",
    providerLabel: "Claude",
    driverKind: "claude",
  },
  {
    id: "c1::sonnet",
    label: "Claude Sonnet",
    detail: "Claude",
    providerInstanceId: "c1",
    providerLabel: "Claude",
    driverKind: "claude",
  },
  {
    id: "c1::haiku",
    label: "Claude Haiku",
    detail: "Claude",
    providerInstanceId: "c1",
    providerLabel: "Claude",
    driverKind: "claude",
  },
  {
    id: "o1::gpt5",
    label: "GPT-5",
    detail: "Codex",
    providerInstanceId: "o1",
    providerLabel: "Codex",
    driverKind: "codex",
  },
  {
    id: "o1::mini",
    label: "GPT-5 Mini",
    detail: "Codex",
    providerInstanceId: "o1",
    providerLabel: "Codex",
    driverKind: "codex",
  },
  {
    id: "g1::pro",
    label: "Gemini Pro",
    detail: "Gemini",
    providerInstanceId: "g1",
    providerLabel: "Gemini",
    driverKind: "gemini",
  },
  {
    id: "g1::flash",
    label: "Gemini Flash",
    detail: "Gemini",
    providerInstanceId: "g1",
    providerLabel: "Gemini",
    driverKind: "gemini",
  },
];

describe("ModelPickerSheet", () => {
  it("groups models by provider with a filter rail and search instead of splitting index 0 and 1", async () => {
    const selected: string[] = [];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "dark",
          surfaceStyle: "flat",
          children: createElement(ModelPickerSheet, {
            visible: true,
            onClose: () => undefined,
            options: MODELS,
            selectedId: "o1::gpt5",
            onSelect: (id) => selected.push(id),
          }),
        }),
      );
    });

    expect(container.textContent).not.toContain("Active");
    expect(container.textContent).not.toContain("More");
    expect(container.querySelector('[data-testid="mobile-model-provider-rail"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="mobile-model-search"]')).not.toBeNull();

    // Filter to Codex only.
    const codexTab = container.querySelector('[data-testid="mobile-model-provider-o1"]');
    await act(async () => {
      codexTab?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="mobile-model-option-o1::gpt5"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="mobile-model-option-c1::opus"]')).toBeNull();

    const mini = container.querySelector('[data-testid="mobile-model-option-o1::mini"]');
    await act(async () => {
      mini?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(selected).toEqual(["o1::mini"]);
  });
});
