// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface ViewProps {
  readonly children?: ReactNode;
  readonly onLayout?: (event: {
    readonly nativeEvent: { readonly layout: { readonly width: number; readonly height: number } };
  }) => void;
}

/** A phone's GL: what is drawn to the view's own buffer is gone once it is shown. */
const phone = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  const drawn = new Set<object>();
  const screen = {};
  let bound: object = screen;
  let made = 0;
  const constants: Record<string, number> = {};
  const calls: Record<string, unknown> = {
    drawingBufferWidth: 2853,
    drawingBufferHeight: 2007,
    getError: () => 0,
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getAttribLocation: () => 0,
    createFramebuffer: () => ({ id: ++made }),
    createTexture: () => ({ id: ++made }),
    bindFramebuffer: (_target: number, framebuffer: object | null) => {
      bound = framebuffer ?? screen;
    },
    drawArrays: () => drawn.add(bound),
    endFrameEXP: () => drawn.delete(screen),
  };
  const gl = new Proxy(calls, {
    get: (target, name: string) => {
      if (name in target) return target[name];
      if (name === name.toUpperCase())
        return (constants[name] ??= Object.keys(constants).length + 1);
      return () => ({});
    },
  });
  return {
    gl,
    takeSnapshotAsync: vi.fn(
      async (_gl: unknown, options: { readonly framebuffer?: object | undefined }) => ({
        uri: drawn.has(options.framebuffer ?? screen) ? "file:///print.jpeg" : "file:///white.jpeg",
      }),
    ),
  };
});

vi.mock("react-native", async () => {
  const { useEffect } = await import("react");
  return {
    ...(await vi.importActual<Record<string, unknown>>("react-native-web")),
    Platform: { OS: "ios" },
    Image: (props: { readonly source: { readonly uri: string } }) =>
      createElement("img", { src: props.source.uri }),
    // The browser build never measures a view in jsdom.
    View: (props: ViewProps) => {
      useEffect(
        () => props.onLayout?.({ nativeEvent: { layout: { width: 951, height: 669 } } }),
        [],
      );
      return createElement("div", null, props.children);
    },
  };
});
vi.mock("expo-asset", () => ({ Asset: {} }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("expo-gl", async () => {
  const { useEffect } = await import("react");
  const GLView = (props: { readonly onContextCreate: (gl: unknown) => void }) => {
    useEffect(() => props.onContextCreate(phone.gl), []);
    return null;
  };
  return {
    GLView: Object.assign(GLView, {
      takeSnapshotAsync: phone.takeSnapshotAsync,
      destroyContextAsync: async () => true,
    }),
  };
});

import { PrintedGround } from "./PrintedGround";

let container: HTMLElement;
let root: Root;
beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("a printed background", () => {
  it("keeps a picture of the print itself, not of the buffer the phone has emptied", async () => {
    await act(async () =>
      root.render(
        createElement(PrintedGround, {
          effect: { kind: "ascii", cell: 10, levels: 4 },
          palette: {
            accent: "#d4d4d8",
            regions: {
              dark: true,
              stage: { paint: "#0b0b0c", veil: 0.72, lit: "#2a2a2c" },
              sidebar: { paint: "#080809", veil: 0.78, lit: "#262628" },
            },
          },
          pattern: "pattern-horizon",
        }),
      ),
    );
    await act(async () => vi.waitFor(() => expect(phone.takeSnapshotAsync).toHaveBeenCalled()));
    expect(container.querySelector("img")?.getAttribute("src")).toBe("file:///print.jpeg");
  });
});
