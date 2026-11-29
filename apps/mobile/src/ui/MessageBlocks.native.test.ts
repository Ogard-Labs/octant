import { contrastRatio } from "@octant/theme";
import { expect, it, vi } from "vitest";
import { colorsForScheme } from "../../design-system/tokens";

vi.mock("expo-clipboard", () => ({ setStringAsync: async () => undefined }));
vi.mock("react-native-enriched-markdown", () => ({ EnrichedMarkdownText: () => null }));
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
