// @vitest-environment jsdom
import { act, createElement, Fragment, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";

const system = vi.hoisted(() => ({
  os: "android",
  sheet: undefined as
    | { readonly index: number; readonly swipes: boolean; readonly closes: () => void }
    | undefined,
  /** Whether a sheet has gone as soon as it is asked away, as in a browser. */
  goesAtOnce: false,
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<Record<string, unknown>>("react-native-web");
  return {
    ...web,
    Platform: {
      get OS() {
        return system.os;
      },
      select: (options: Record<string, unknown>) => options[system.os] ?? options.default,
    },
  };
});
vi.mock("@expo/ui/community/bottom-sheet", () => ({
  BottomSheet: (props: {
    readonly index: number;
    readonly enablePanDownToClose: boolean;
    readonly onClose: () => void;
  }) => {
    system.sheet = {
      index: props.index,
      swipes: props.enablePanDownToClose,
      closes: props.onClose,
    };
    const { index, onClose } = props;
    useEffect(() => {
      if (system.goesAtOnce && index === -1) onClose();
      // Only the change of place reports, as the system's own sheet does.
    }, [index]);
    return null;
  },
}));
vi.mock("expo-glass-effect", () => ({
  GlassView: () => null,
  isLiquidGlassAvailable: () => false,
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await vi.importActual<object>("../../design-system/theme")),
  ...(await vi.importActual<object>("../../design-system/tokens")),
}));

import { BottomSheet } from "./BottomSheet";

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  system.sheet = undefined;
  system.goesAtOnce = false;
  vi.unstubAllGlobals();
});

function open(onCloseRequest?: (close: () => void, stay: () => void) => void) {
  const onClose = vi.fn();
  act(() =>
    root.render(
      createElement(ThemeProvider, {
        preference: "dark",
        children: createElement(BottomSheet, {
          visible: true,
          title: "Edit theme",
          onClose,
          children: null,
          ...(onCloseRequest === undefined ? {} : { onCloseRequest }),
        }),
      }),
    ),
  );
  return onClose;
}

describe("a sheet that would lose something", () => {
  it("asks after Back has closed it on Android, and comes back when the person stays", () => {
    system.os = "android";
    let answer: { readonly close: () => void; readonly stay: () => void } | undefined;
    const onClose = open((close, stay) => void (answer = { close, stay }));
    expect(system.sheet).toMatchObject({ index: 0, swipes: true });

    act(() => system.sheet?.closes());
    expect(answer).toBeDefined();
    expect(onClose).not.toHaveBeenCalled();
    expect(system.sheet?.index).toBe(-1);
    act(() => answer?.stay());
    expect(system.sheet?.index).toBe(0);
    expect(onClose).not.toHaveBeenCalled();

    act(() => system.sheet?.closes());
    act(() => answer?.close());
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("cannot be swiped away on iOS, where the system would not let it ask", () => {
    system.os = "ios";
    open(() => undefined);
    expect(system.sheet?.swipes).toBe(false);
    open();
    expect(system.sheet?.swipes).toBe(true);
  });
});

describe("a sheet that hands over to another", () => {
  const draw = (shown: "menu" | "next") => {
    const sheet = (title: string, visible: boolean) =>
      createElement(BottomSheet, { visible, title, onClose: () => undefined, children: null });
    act(() =>
      root.render(
        createElement(ThemeProvider, {
          preference: "dark",
          children: createElement(
            Fragment,
            null,
            shown === "next" ? sheet("Next", true) : null,
            sheet("Menu", shown === "menu"),
          ),
        }),
      ),
    );
  };

  it("shows the next one even when the first is gone before it is drawn again", () => {
    system.os = "web";
    system.goesAtOnce = true;
    draw("menu");
    expect(system.sheet?.index).toBe(0);
    draw("next");
    expect(system.sheet?.index).toBe(0);
  });
});
