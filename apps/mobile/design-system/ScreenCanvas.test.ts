// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "./theme";
import { darkColors } from "./tokens";

vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
});

vi.mock("react-native", async () => vi.importActual<Record<string, unknown>>("react-native-web"));
vi.mock("expo-linear-gradient", () => ({
  LinearGradient: (props: { readonly testID?: string }) =>
    createElement("div", { "data-testid": props.testID ?? "gradient" }),
}));
vi.mock("./PrintedGround", () => ({
  PrintedGround: (props: { readonly testID?: string }) =>
    createElement("div", { "data-testid": props.testID ?? "printed-ground" }),
}));
vi.mock("./groundPictures", () => ({
  pictureSource: (picture: string) =>
    picture === "plain" || picture === "custom" ? undefined : { uri: `bundled://${picture}` },
}));
vi.mock("./themeAtmospheres", () => ({
  themeAtmosphereOpacity: { light: 0.58, dark: 0.36 },
}));

import { ScreenCanvas } from "./ScreenCanvas";

const roots: Root[] = [];
afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
});

function renderCanvas(options: {
  readonly picture?: "plain" | "soft-glow" | "pattern-mesh" | "custom";
  readonly customImageUri?: string;
  readonly veil?: "stage" | "none";
  readonly increasedContrast?: boolean;
  readonly reduceTransparency?: boolean;
}) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => {
    root.render(
      createElement(ThemeProvider, {
        preference: "dark",
        increasedContrastOverride: options.increasedContrast,
        reduceTransparencyOverride: options.reduceTransparency,
        children: createElement(ScreenCanvas, {
          ...(options.picture === undefined ? {} : { picture: options.picture }),
          ...(options.customImageUri === undefined
            ? {}
            : { customImageUri: options.customImageUri }),
          ...(options.veil === undefined ? {} : { veil: options.veil }),
          children: createElement("div", { id: "child" }, "content"),
        }),
      }),
    );
  });
  return host;
}

describe("ScreenCanvas", () => {
  it("paints the picture and reading veil in stage mode and omits the veil in workbench none mode", () => {
    const stage = renderCanvas({ picture: "soft-glow", veil: "stage" });
    expect(stage.querySelector('[data-testid="mobile-canvas-picture-soft-glow"]')).not.toBeNull();
    const veil = stage.querySelector<HTMLElement>('[data-testid="mobile-canvas-reading-veil"]');
    expect(veil).not.toBeNull();
    expect(getComputedStyle(veil!).backgroundColor).toBe(darkColors.stageVeil);
    stage.remove();

    const workbench = renderCanvas({ picture: "soft-glow", veil: "none" });
    expect(
      workbench.querySelector('[data-testid="mobile-canvas-picture-soft-glow"]'),
    ).not.toBeNull();
    expect(workbench.querySelector('[data-testid="mobile-canvas-reading-veil"]')).toBeNull();
    workbench.remove();
  });

  it("deepens the reading veil under Reduce Transparency", () => {
    const reduced = renderCanvas({ picture: "soft-glow", reduceTransparency: true });
    const veil = reduced.querySelector<HTMLElement>('[data-testid="mobile-canvas-reading-veil"]');
    expect(veil).not.toBeNull();
    expect(getComputedStyle(veil!).backgroundColor).toBe(darkColors.stageVeilDense);
    reduced.remove();
  });

  it("suppresses bundled and custom background pictures when Increase Contrast is enabled", () => {
    const bundled = renderCanvas({ picture: "soft-glow", increasedContrast: true });
    expect(bundled.querySelector('[data-testid="mobile-canvas-picture-soft-glow"]')).toBeNull();
    expect(bundled.querySelector('[data-testid="mobile-canvas-reading-veil"]')).toBeNull();
    bundled.remove();

    const custom = renderCanvas({
      picture: "custom",
      customImageUri: "file:///photo.jpg",
      increasedContrast: true,
    });
    expect(custom.querySelector('[data-testid="mobile-canvas-custom-image"]')).toBeNull();
    custom.remove();

    const patternActive = renderCanvas({ picture: "pattern-mesh", veil: "stage" });
    expect(
      patternActive.querySelector('[data-testid="mobile-canvas-picture-pattern-mesh"]'),
    ).not.toBeNull();
    patternActive.remove();

    const patternHc = renderCanvas({ picture: "pattern-mesh", increasedContrast: true });
    expect(
      patternHc.querySelector('[data-testid="mobile-canvas-picture-pattern-mesh"]'),
    ).toBeNull();
    patternHc.remove();
  });

  it("lets a nested workbench ScreenCanvas reuse an ancestor root ScreenCanvas without duplicating the ground layer", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    act(() => {
      root.render(
        createElement(ThemeProvider, {
          preference: "dark",
          children: createElement(ScreenCanvas, {
            picture: "soft-glow",
            root: true,
            testID: "outer-canvas",
            veil: "none",
            children: createElement(ScreenCanvas, {
              picture: "soft-glow",
              testID: "inner-workbench",
              veil: "none",
              children: createElement("div", { id: "child" }, "content"),
            }),
          }),
        }),
      );
    });
    expect(host.querySelectorAll('[data-testid="mobile-canvas-picture-soft-glow"]')).toHaveLength(
      1,
    );
    const inner = host.querySelector<HTMLElement>('[data-testid="inner-workbench"]');
    expect(inner).not.toBeNull();
    expect(getComputedStyle(inner!).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    host.remove();
  });
});
