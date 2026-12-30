import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ProjectHuesContext } from "./ProjectIcon";
import { ProjectMark, ProjectNamed, projectMarkInitials } from "./ProjectMark";
import { fallbackProjectHue } from "./projectMarkHues";

describe("ProjectMark", () => {
  it("takes two letters from a Project's name", () => {
    expect(projectMarkInitials("Aurora Docs")).toBe("AD");
    expect(projectMarkInitials("auroradocs-mcp")).toBe("AM");
    expect(projectMarkInitials("Ferie")).toBe("FE");
    expect(projectMarkInitials("Æble")).toBe("ÆB");
    expect(projectMarkInitials("---")).toBe("");
  });

  it("draws the initials on the Project's hue, and a neutral folder for a thread with no Project", () => {
    const { container, rerender } = render(
      <ProjectHuesContext.Provider value={new Map([["p-1", 302]])}>
        <ProjectMark name="Harbor" projectId="p-1" />
      </ProjectHuesContext.Provider>,
    );
    const mark = container.querySelector<HTMLElement>(".project-mark");
    expect(mark).toHaveTextContent("HA");
    expect(mark?.style.getPropertyValue("--project-mark-hue")).toBe("302");

    // A Project this window has no list entry for still gets a hue of its own.
    rerender(<ProjectMark name="Harbor" projectId="p-1" />);
    expect(
      container
        .querySelector<HTMLElement>(".project-mark")
        ?.style.getPropertyValue("--project-mark-hue"),
    ).toBe(String(fallbackProjectHue("p-1")));

    rerender(<ProjectMark name="No Project" />);
    expect(container.querySelector(".project-mark")).toHaveAttribute("data-neutral", "true");

    // The folder the host made for one thread is a Project with an id and no
    // name of its own: lists call it No Project, and so does its mark.
    rerender(<ProjectMark name="No Project" projectId="scratch-1" />);
    expect(container.querySelector(".project-mark")).toHaveAttribute("data-neutral", "true");
  });

  it("keeps a wide pair of letters clear of its edge, as it does a common one", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../styles/shell.css"), "utf8");
    const rule = /^\.project-mark__letters \{([^}]*)\}/m.exec(css)?.[1] ?? "";
    const perWide = Number(/--project-mark-wide, 0\) \* ([\d.]+)\)/.exec(rule)?.[1]);
    const perPixel = Number(/--project-mark-size, 16\) \* ([\d.]+),/.exec(rule)?.[1]);
    // From 20px up a second, slower slope takes over: 1.2 at 32px, not 1.6.
    const slower = /, ([\d.]+) \+ var\(--project-mark-size, 16\) \* ([\d.]+)\)/.exec(rule);
    expect(Number(slower?.[1]) + 32 * Number(slower?.[2])).toBeCloseTo(1.2);
    // Measured in the interface face at the mark's 12px, semibold.
    const width = { WA: 20.5, WE: 19.3, WM: 22.6, WW: 23.8, OO: 18.8, ST: 15.8 };
    for (const [pair, drawn] of Object.entries(width)) {
      const { container } = render(<ProjectMark name={pair} projectId="p-1" />);
      const letters = container.querySelector<HTMLElement>(".project-mark__letters");
      expect(letters).toHaveTextContent(pair);
      const wide = Number(letters?.style.getPropertyValue("--project-mark-wide") || 0);
      const share = drawn * perPixel * (1 - wide * perWide);
      // The letters' own side bearings add to this at each end.
      expect(share, pair).toBeLessThanOrEqual(15.2 / 16);
    }
  });

  it("stands before a Project named in a line of words, and before nothing without one", () => {
    const { container, rerender } = render(<ProjectNamed name="Harbor" projectId="p-1" />);
    expect(container.querySelector(".project-named > .project-mark")).toHaveTextContent("HA");
    expect(container).toHaveTextContent("HAHarbor");

    rerender(<ProjectNamed name="No Project" />);
    expect(container).toHaveTextContent(/^No Project$/);
    expect(container.querySelector(".project-mark")).toBeNull();
  });

  it("takes its row's size unless it is given one", () => {
    const { container, rerender } = render(<ProjectMark name="Harbor" projectId="p-1" />);
    const size = () =>
      container
        .querySelector<HTMLElement>(".project-mark")
        ?.style.getPropertyValue("--project-mark-size");
    expect(size()).toBe("");
    rerender(<ProjectMark name="Harbor" projectId="p-1" size={24} />);
    expect(size()).toBe("24");
  });
});
