import { THREAD_STATUS_PRESENTATION } from "@octant/theme/status-presentation";
import { WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import { render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { StatusMark } from "./StatusMark";

const css = readFileSync(resolve(import.meta.dirname, "status-mark.css"), "utf8");

describe("StatusMark", () => {
  it("draws a state's own glyph and tone, hidden from a screen reader that reads the word", () => {
    const { container } = render(<StatusMark state={WORK_GROUP_PRESENTATION["needs-you"]} />);
    const mark = container.querySelector(".status-mark");
    expect(mark).toHaveAttribute("data-tone", "held");
    expect(mark).toHaveAttribute("aria-hidden", "true");
    expect(mark?.querySelector("svg.octant-icon-circle-help")).not.toBeNull();
  });

  it("turns the Working mark, and holds it still over a group where nothing runs", () => {
    const { container, rerender } = render(<StatusMark state={WORK_GROUP_PRESENTATION.working} />);
    expect(container.querySelector("svg.octant-spinner")).not.toBeNull();
    rerender(<StatusMark state={WORK_GROUP_PRESENTATION.working} still />);
    expect(container.querySelector("svg.octant-spinner")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("inks every tone the state table uses through a token, none by a colour of its own", () => {
    const tones = new Set(
      [...Object.values(THREAD_STATUS_PRESENTATION), ...Object.values(WORK_GROUP_PRESENTATION)].map(
        ({ tone }) => tone,
      ),
    );
    tones.delete("neutral");
    for (const tone of tones) {
      expect(css).toMatch(new RegExp(`\\[data-tone="${tone}"\\][^}]*color:\\s*var\\(--`, "s"));
    }
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|oklch\(/i);
  });
});
