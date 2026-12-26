// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { colorsForScheme } from "../../design-system/tokens";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const renderedSwitches: Array<{
  readonly trackColor?: { readonly false?: string; readonly true?: string } | undefined;
  readonly thumbColor?: string | undefined;
  readonly ios_backgroundColor?: string | undefined;
  readonly value?: boolean | undefined;
}> = [];

vi.mock("react-native", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("react-native-web");
  return {
    ...actual,
    Switch: (props: {
      readonly trackColor?: { readonly false?: string; readonly true?: string } | undefined;
      readonly thumbColor?: string | undefined;
      readonly ios_backgroundColor?: string | undefined;
      readonly value?: boolean | undefined;
      readonly testID?: string | undefined;
    }) => {
      renderedSwitches.push(props);
      return createElement("input", {
        type: "checkbox",
        checked: props.value === true,
        readOnly: true,
        "data-testid": props.testID,
      });
    },
  };
});

import { ThemeSwitch } from "./ThemeSwitch";

const roots: Root[] = [];
afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
  renderedSwitches.length = 0;
});

function renderSwitch(options: {
  readonly scheme: "light" | "dark";
  readonly accentStyle?: "colour" | "mono";
  readonly increasedContrast?: boolean;
  readonly value: boolean;
}) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => {
    root.render(
      createElement(ThemeProvider, {
        preference: options.scheme,
        ...(options.accentStyle === undefined ? {} : { accentStyle: options.accentStyle }),
        ...(options.increasedContrast === undefined
          ? {}
          : { increasedContrastOverride: options.increasedContrast }),
        children: createElement(ThemeSwitch, {
          testID: "themed-switch",
          value: options.value,
          onValueChange: () => undefined,
        }),
      }),
    );
  });
  host.remove();
  return renderedSwitches.at(-1);
}

describe("ThemeSwitch", () => {
  it("paints active tracks with theme primary accent and contrasting knobs across Colour, Mono, and Increase Contrast", () => {
    for (const scheme of ["light", "dark"] as const) {
      const colour = colorsForScheme(scheme, "colour");
      const onColour = renderSwitch({ scheme, accentStyle: "colour", value: true });
      expect(onColour?.trackColor).toEqual({
        false: colour.switchTrackOff,
        true: colour.primary,
      });
      expect(onColour?.ios_backgroundColor).toBe(colour.switchTrackOff);
      expect(onColour?.thumbColor).toBe(colour.switchThumbOn);

      const offColour = renderSwitch({ scheme, accentStyle: "colour", value: false });
      expect(offColour?.thumbColor).toBe(colour.switchThumbOff);

      const mono = colorsForScheme(scheme, "mono");
      const onMono = renderSwitch({ scheme, accentStyle: "mono", value: true });
      expect(onMono?.trackColor?.true).toBe(mono.primary);
      expect(onMono?.thumbColor).toBe(mono.switchThumbOn);

      const hc = colorsForScheme(scheme, "colour", undefined, { increasedContrast: true });
      const onHc = renderSwitch({ scheme, increasedContrast: true, value: true });
      expect(onHc?.trackColor?.true).toBe(hc.primary);
      expect(onHc?.thumbColor).toBe(hc.switchThumbOn);
    }
  });
});
