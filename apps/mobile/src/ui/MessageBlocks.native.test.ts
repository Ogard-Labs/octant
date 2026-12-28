// @vitest-environment jsdom
import { contrastRatio } from "@octant/theme";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { Platform } from "react-native";
import type { MarkdownStyle } from "react-native-enriched-markdown";
import { afterEach, expect, it, vi } from "vitest";
import { MessageActionsDisabledContext } from "./MessageActionsDisabledContext";
import { ThemeProvider } from "../../design-system/theme";
import { colorsForScheme } from "../../design-system/tokens";

const { drawn } = vi.hoisted(() => ({
  drawn: [] as Array<{
    readonly markdown: string;
    readonly selectable: boolean;
    readonly enableBlockContextMenu: boolean;
    readonly containerStyle?: { readonly marginTop: number };
    readonly md4cFlags?: { readonly latexMath?: boolean };
    readonly markdownStyle: MarkdownStyle;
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
vi.mock("./PlainBlocks", () => ({
  PlainBlocks: () => null,
  ReplyCode: () => null,
  replyCodeLine: 22,
}));
vi.mock("./useWhileHere", () => ({ useWhileHere: () => () => () => undefined }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

const system = Platform.OS;
afterEach(() => {
  Platform.OS = system;
});

async function draw(props: {
  readonly text: string;
  readonly tone?: "assistant" | "thinking";
  readonly accentStyle?: "colour" | "mono";
}) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const { MessageBlocks } = await import("./MessageBlocks.native");
  const root = createRoot(document.createElement("div"));
  drawn.length = 0;
  await act(async () =>
    root.render(
      createElement(
        ThemeProvider,
        { preference: "light", accentStyle: props.accentStyle ?? "colour" } as never,
        createElement(MessageBlocks, { text: props.text, tone: props.tone ?? "assistant" }),
      ),
    ),
  );
  act(() => root.unmount());
  return [...drawn];
}

it("redraws just the growing paragraph and restores one selectable run when settled", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const { MessageBlocks } = await import("./MessageBlocks.native");
  const root = createRoot(document.createElement("div"));
  const render = async (text: string, streaming: boolean) => {
    drawn.length = 0;
    await act(async () =>
      root.render(
        createElement(
          ThemeProvider,
          { preference: "light" } as never,
          createElement(MessageBlocks, { text, streaming, tone: "assistant" }),
        ),
      ),
    );
    return drawn.map((props) => props.markdown);
  };
  try {
    expect(await render("One\n\nTwo\n\nThr", true)).toEqual(["One", "Two", "Thr"]);
    expect(await render("One\n\nTwo\n\nThree", true)).toEqual(["Three"]);
    expect(await render("One\n\nTwo\n\nThree", false)).toEqual(["One\n\nTwo\n\nThree"]);
    expect(drawn[0]?.selectable).toBe(true);
  } finally {
    act(() => root.unmount());
  }
});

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
  for (const key of ["paragraph", "h1", "h2", "h6", "blockquote", "codeBlock"] as const) {
    expect(normal[key]?.lineHeight).toBeGreaterThan(0);
    expect(large[key]?.lineHeight).toBe((normal[key]?.lineHeight ?? 0) * 1.5);
  }
  // The library gives each heading level a line of its own, up to twice its size.
  for (const key of ["h1", "h2", "h3", "h4", "h5", "h6", "blockquote"] as const)
    expect(normal[key]?.lineHeight).toBe(normal.paragraph?.lineHeight);
});

it("draws inline code in the ink of the words around it", async () => {
  const { replyMarkdownStyle } = await import("./MessageBlocks.native");
  for (const scheme of ["light", "dark"] as const)
    for (const quiet of [false, true]) {
      const style = replyMarkdownStyle(colorsForScheme(scheme), 1, { quiet });
      expect(style.code?.color).toBe(style.paragraph?.color);
    }
});

it("draws a block inside a quote or a deep list step in the theme, light and dark", async () => {
  const { replyMarkdownStyle } = await import("./MessageBlocks.native");
  for (const scheme of ["light", "dark"] as const) {
    const colors = colorsForScheme(scheme);
    const block = replyMarkdownStyle(colors).codeBlock;
    expect(block?.backgroundColor).toBe(colors.surfaceSolid);
    expect(contrastRatio(block?.color ?? "", block?.backgroundColor ?? "")).toBeGreaterThan(4.5);
    // Its edge shows against the fill, which the ordinary hairline did not in dark.
    expect(contrastRatio(block?.borderColor ?? "", colors.surfaceSolid)).toBeGreaterThan(1.4);
  }
});

it("draws a reply in the app's own face on Android, and the system's on iOS", async () => {
  const { replyMarkdownStyle } = await import("./MessageBlocks.native");
  const blocks = ["paragraph", "h1", "h3", "list", "blockquote", "table"] as const;
  Platform.OS = "android";
  const android = replyMarkdownStyle(colorsForScheme("light"));
  for (const key of blocks) expect(android[key]?.fontFamily).toBe("DMSans");
  expect(android.code?.fontFamily).toBe("JetBrainsMonoNerdFont");
  Platform.OS = "ios";
  const ios = replyMarkdownStyle(colorsForScheme("light"));
  for (const key of blocks) expect(ios[key]?.fontFamily).toBeUndefined();
});

it("keeps dollar signs in a reply as they were written", async () => {
  const [reply] = await draw({ text: "Run $(foo) and $(bar)" });
  expect(reply?.md4cFlags?.latexMath).toBe(false);
});

it("drops the room over a heading that opens a reply, and keeps it after a code block", async () => {
  const text = "## Result\nwords\n\n```\na\n```\n## Next\nwords\n\n```\nb\n```\nmore words";
  // The two systems join a heading's margin with the paragraph's above it in their own ways.
  for (const os of ["ios", "android"] as const) {
    Platform.OS = os;
    const [first, next, plain] = await draw({ text });
    const margin = first?.markdownStyle.h2?.marginTop ?? 0;
    const paragraph = first?.markdownStyle.paragraph?.marginBottom ?? 0;
    expect(os === "ios" ? Math.max(margin, paragraph) : margin + paragraph).toBe(24);
    expect(first?.containerStyle?.marginTop).toBe(-margin);
    expect(margin + (next?.containerStyle?.marginTop ?? 0) + 12).toBe(24);
    expect(plain?.containerStyle).toBeUndefined();
  }
});

it("draws opened thinking smaller and quieter than the reply", async () => {
  const colors = colorsForScheme("light");
  const [thinking] = await draw({ text: "**Planning** the answer", tone: "thinking" });
  const [reply] = await draw({ text: "**Planning** the answer" });
  const style = thinking?.markdownStyle;
  expect(style?.paragraph?.color).toBe(colors.textSecondary);
  expect(style?.strong?.color).toBe(colors.textSecondary);
  expect(style?.paragraph?.fontSize).toBeLessThan(reply?.markdownStyle.paragraph?.fontSize ?? 0);
});

it("underlines a link at rest only where its colour does not set it apart", async () => {
  const text = "See [the docs](https://example.com)";
  const [colour] = await draw({ text });
  const [mono] = await draw({ text, accentStyle: "mono" });
  expect(colour?.markdownStyle.link?.underline).toBe(false);
  expect(mono?.markdownStyle.link?.underline).toBe(true);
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

it("opens a thread the phone lists when a reply's link to it is pressed", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const { MessageBlocks } = await import("./MessageBlocks.native");
  const { ThreadLinksContext } = await import("./threadLinks");
  const listed = "7a2d3c4b-5e6f-4a70-9b8c-0d1e2f3a4b5c";
  const open = vi.fn();
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(
          ThreadLinksContext.Provider,
          { value: { titleOf: (id) => (id === listed ? "Release" : undefined), open } },
          createElement(MessageBlocks, {
            text: `Closed [the release](octant:thread/${listed}).`,
            tone: "assistant",
          }),
        ),
      ),
    ),
  );
  const url = /\]\(([^)]+)\)/.exec(drawn.at(-1)?.markdown ?? "")?.[1] ?? "";
  act(() => drawn.at(-1)?.onLinkPress({ url }));
  expect(open).toHaveBeenCalledWith(listed);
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
