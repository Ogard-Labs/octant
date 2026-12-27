// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  return { OS: "ios" };
});
// The system's own, as plain elements that show the styles they were handed.
vi.mock("react-native", () => {
  const shown =
    (tag: string) => (props: { readonly style?: unknown; readonly children?: unknown }) =>
      createElement(
        tag,
        { "data-style": JSON.stringify([props.style].flat(3)) },
        props.children as never,
      );
  const StyleSheet = { flatten: (style: unknown) => Object.assign({}, ...[style].flat(3)) };
  return { Platform: platform, StyleSheet, Text: shown("span"), TextInput: shown("textarea") };
});

afterEach(() => {
  vi.resetModules();
  document.body.replaceChildren();
});

async function drawn(os: string, style: object) {
  platform.OS = os;
  const { Text, TextInput } = await import("./Text");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render([
      createElement(Text, { key: "text", style }, "Threads"),
      createElement(TextInput, { key: "field", style }),
    ]),
  );
  const styles = [...host.children].map(
    (node) => JSON.parse(node.getAttribute("data-style") ?? "[]") as ReadonlyArray<object>,
  );
  act(() => root.unmount());
  return styles.map((list) => Object.assign({}, ...list) as Record<string, unknown>);
}

it("draws the app's text and fields in DM Sans on Android, at the weight asked", async () => {
  for (const style of await drawn("android", { fontWeight: "600" })) {
    expect(style).toEqual({ fontFamily: "DMSans", fontWeight: "600" });
  }
});

it("leaves the system's font on iOS, and a family a style names on Android", async () => {
  for (const style of await drawn("ios", { fontWeight: "600" })) {
    expect(style).toEqual({ fontWeight: "600" });
  }
  for (const style of await drawn("android", { fontFamily: "JetBrainsMonoNerdFont" })) {
    expect(style.fontFamily).toBe("JetBrainsMonoNerdFont");
  }
});

it("leaves text inside text to its parent's typeface, as a code block's coloured tokens are", async () => {
  platform.OS = "android";
  const { Text } = await import("./Text");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(
        Text,
        { style: { fontFamily: "JetBrainsMonoNerdFont" } },
        createElement(Text, { style: { color: "red" } }, "const"),
      ),
    ),
  );
  const styleOf = (node: Element | null) =>
    Object.assign(
      {},
      ...(JSON.parse(node?.getAttribute("data-style") ?? "[]") as ReadonlyArray<object>),
    ) as Record<string, unknown>;
  expect(styleOf(host.firstElementChild).fontFamily).toBe("JetBrainsMonoNerdFont");
  // No family of its own: Android draws it in the block's monospace font.
  expect(styleOf(host.firstElementChild?.firstElementChild ?? null)).toEqual({ color: "red" });
  act(() => root.unmount());
});
