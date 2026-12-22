// @vitest-environment jsdom
import { contrastRatio } from "@octant/theme";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MessageActionsDisabledContext } from "./MessageActionsDisabledContext";
import { ThemeProvider } from "../../design-system/theme";
import { colorsForScheme } from "../../design-system/tokens";

const { drawn } = vi.hoisted(() => ({
  drawn: [] as Array<{
    readonly markdown: string;
    readonly selectable: boolean;
    readonly enableBlockContextMenu: boolean;
    readonly onLinkPress: (event: { readonly url: string }) => void;
  }>,
}));

vi.mock("expo-clipboard", () => ({ setStringAsync: async () => undefined }));
vi.mock("react-native-enriched-markdown", () => ({
  EnrichedMarkdownText: (props: (typeof drawn)[number]) => {
    drawn.push(props);
    return null;
  },
}));
vi.mock("./PlainBlocks", () => ({ PlainBlocks: () => null, ReplyCode: () => null }));
vi.mock("./useWhileHere", () => ({ useWhileHere: () => () => () => undefined }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

it("draws a reply's task list in theme colours that read at 4.5:1 in light and dark", async () => {
  const { replyMarkdownStyle } = await import("./MessageBlocks.native");
  for (const scheme of ["light", "dark"] as const) {
    const colors = colorsForScheme(scheme);
    const style = replyMarkdownStyle(colors);
    const paragraph = style.paragraph?.color ?? "";
    const task = style.taskList;
    // An unchecked item is drawn in the list's colour, so it matches the paragraphs around it.
    expect(style.list?.color).toBe(paragraph);
    // A reply sits on the page or on a card.
    for (const ground of [colors.background, colors.surfaceSolid, colors.surfaceElevatedSolid]) {
      for (const ink of [paragraph, task?.checkedTextColor, task?.borderColor, task?.checkedColor])
        expect(
          contrastRatio(ink ?? "", ground),
          `${scheme} ${ink} on ${ground}`,
        ).toBeGreaterThanOrEqual(4.5);
    }
    expect(
      contrastRatio(task?.checkmarkColor ?? "", task?.checkedColor ?? ""),
    ).toBeGreaterThanOrEqual(4.5);
  }
});

it("keeps tables and lists at reading size and aligns bullets with task boxes", async () => {
  const { replyMarkdownStyle } = await import("./MessageBlocks.native");
  for (const scheme of ["light", "dark"] as const) {
    const colors = colorsForScheme(scheme);
    const { paragraph, list, taskList, table } = replyMarkdownStyle(colors);
    for (const block of [list, table]) {
      expect(block?.fontSize).toBe(paragraph?.fontSize);
      expect(block?.lineHeight).toBe(paragraph?.lineHeight);
    }
    expect(list?.markerMinWidth).toBeGreaterThan(0);
    expect(list?.markerMinWidth).toBe(taskList?.checkboxSize);
    expect(
      contrastRatio(table?.headerTextColor ?? "", table?.headerBackgroundColor ?? ""),
    ).toBeGreaterThanOrEqual(4.5);
  }
});

it("keeps inline code, headings and body text in proportion when the phone supplies a larger font scale", async () => {
  const { replyMarkdownStyle } = await import("./MessageBlocks.native");
  const colors = colorsForScheme("light");
  const normal = replyMarkdownStyle(colors);
  const large = replyMarkdownStyle(colors, 1.5);
  for (const key of ["paragraph", "code", "h1", "blockquote", "list", "table"] as const) {
    expect(large[key]?.fontSize).toBe((normal[key]?.fontSize ?? 0) * 1.5);
  }
  expect(large.paragraph?.lineHeight).toBe((normal.paragraph?.lineHeight ?? 0) * 1.5);
});

it("opens a file a Code reply cites when its link is pressed, and leaves web links to the browser", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const { MessageBlocks } = await import("./MessageBlocks.native");
  const opened: string[] = [];
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(MessageBlocks, {
          text: "Fixed in `apps/web/src/App.tsx:12`; see [the docs](https://example.com).",
          tone: "assistant",
          onOpenCitedFile: (path: string) => opened.push(path),
        }),
      ),
    ),
  );
  const markdown = drawn.at(-1)?.markdown ?? "";
  const fileLink = /\]\((#octant-file-[0-9a-f]+)\)/.exec(markdown)?.[1] ?? "";
  act(() => drawn.at(-1)?.onLinkPress({ url: fileLink }));
  act(() => drawn.at(-1)?.onLinkPress({ url: "https://example.com" }));
  expect(opened).toEqual(["apps/web/src/App.tsx"]);
  act(() => root.unmount());
});

it("withholds the native menu, text selection and links on a held reply", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const { MessageBlocks } = await import("./MessageBlocks.native");
  const open = vi.fn();
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(
          MessageActionsDisabledContext.Provider,
          { value: true },
          createElement(MessageBlocks, {
            text: "Read `apps/web/src/App.tsx`",
            tone: "assistant",
            onOpenCitedFile: open,
          }),
        ),
      ),
    ),
  );
  const reply = drawn.at(-1);
  expect(reply?.enableBlockContextMenu).toBe(false);
  expect(reply?.selectable).toBe(false);
  const link = /\]\((#octant-file-[0-9a-f]+)\)/.exec(reply?.markdown ?? "")?.[1];
  expect(link).toBeDefined();
  act(() => reply?.onLinkPress({ url: link ?? "" }));
  expect(open).not.toHaveBeenCalled();
  act(() => root.unmount());
});
