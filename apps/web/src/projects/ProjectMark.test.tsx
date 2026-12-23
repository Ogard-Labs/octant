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
