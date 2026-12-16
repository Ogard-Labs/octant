// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { ModelPickerSheet, type ModelOption } from "./ModelPickerSheet";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("./ProviderMark", () => ({ ProviderMark: () => null, hasProviderMark: () => true }));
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

    expect(container.querySelector('[data-testid="mobile-model-option-c1::opus"]')).toBeNull();
    await act(async () =>
      container.querySelector<HTMLElement>('[data-testid="mobile-model-provider-all"]')?.click(),
    );
    expect(container.querySelector('[data-testid="mobile-model-option-c1::opus"]')).not.toBeNull();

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

it("keeps settings with the checked row, stars independently, and applies only the chosen model", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  const pick = vi.fn();
  const apply = vi.fn(async () => true).mockResolvedValueOnce(false);
  const toggle = vi.fn();
  const record = vi.fn();
  function Picker() {
    const [selectedId, setSelectedId] = useState("o1::gpt5");
    return createElement(ThemeProvider, {
      preference: "dark",
      surfaceStyle: "flat",
      children: createElement(ModelPickerSheet, {
        visible: true,
        onClose: () => undefined,
        options: MODELS,
        selectedId,
        onSelect: (id) => {
          pick(id);
          setSelectedId(id);
        },
        onApply: apply,
        applyDisabled: selectedId === "o1::gpt5",
        onChangeValue: () => undefined,
        values: { effort: "high" },
        settings: [
          { id: "effort", kind: "selection", displayName: "Reasoning", values: ["low", "high"] },
        ],
        modelPreferences: {
          favorites: ["c1::opus"],
          recent: ["missing", "g1::pro"],
          toggle,
          record,
        },
      }),
    });
  }
  await act(async () => root.render(createElement(Picker)));
  const find = (id: string) =>
    container.querySelector<HTMLElement>(`[data-testid="mobile-model-${id}"]`);
  const click = async (id: string) => {
    expect(find(id), id).not.toBeNull();
    await act(async () => find(id)?.click());
  };
  const labels = container.textContent ?? "";
  expect(labels.indexOf("Reasoning")).toBeGreaterThan(labels.indexOf("GPT-5"));
  expect(labels.indexOf("Reasoning")).toBeLessThan(labels.indexOf("GPT-5 Mini"));
  await click("apply");
  expect(apply).not.toHaveBeenCalled();
  await click("star-o1::mini");
  expect(toggle).toHaveBeenCalledWith("o1::mini");
  expect(pick).not.toHaveBeenCalled();
  await click("favorites");
  expect(find("option-c1::opus")?.textContent).toContain("Claude Opus");
  expect(find("option-o1::mini")).toBeNull();
  expect(find("setting-effort")).toBeNull();
  expect(find("selection")?.textContent).toContain("GPT-5 · Codex · High");
  await click("recent");
  expect(find("option-g1::pro")?.textContent).toContain("Gemini Pro");
  expect(container.textContent).not.toContain("missing");
  await click("option-g1::pro");
  expect(find("selection")?.textContent).toContain("Gemini Pro · Gemini · High");
  expect(record).not.toHaveBeenCalled();
  await click("apply");
  expect(record).not.toHaveBeenCalled();
  await click("apply");
  expect(apply).toHaveBeenCalledTimes(2);
  expect(record).toHaveBeenCalledWith("g1::pro");
});
