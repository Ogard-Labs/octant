import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ProjectMarkLooksContext } from "./ProjectIcon";
import { ProjectMark, ProjectNamed } from "./ProjectMark";
import { fallbackProjectMarkLook } from "./projectMarkLook";

describe("ProjectMark", () => {
  it("draws the Project's own landscape in its hue, and a neutral folder for a thread with no Project", () => {
    const { container, rerender } = render(
      <ProjectMarkLooksContext.Provider value={new Map([["p-1", { hue: 302, scene: "dusk" }]])}>
        <ProjectMark name="Harbor" projectId="p-1" />
      </ProjectMarkLooksContext.Provider>,
    );
    const look = () => {
      const mark = container.querySelector<HTMLElement>(".project-mark");
      return {
        hue: Number(mark?.style.getPropertyValue("--project-mark-hue")),
        scene: mark?.dataset["scene"],
      };
    };
    expect(look()).toEqual({ hue: 302, scene: "dusk" });
    // The name stands beside it, so the picture says nothing of its own.
    expect(container.querySelector(".project-mark")).toHaveAttribute("aria-hidden", "true");
    expect(container).toHaveTextContent("");

    // A Project this window has no list entry for still gets a look of its own.
    rerender(<ProjectMark name="Harbor" projectId="p-1" />);
    expect(look()).toEqual(fallbackProjectMarkLook("p-1"));

    rerender(<ProjectMark name="No Project" />);
    expect(container.querySelector(".project-mark")).toHaveAttribute("data-neutral", "true");

    // The folder the host made for one thread is a Project with an id and no
    // name of its own: lists call it No Project, and so does its mark.
    rerender(<ProjectMark name="No Project" projectId="scratch-1" />);
    expect(container.querySelector(".project-mark")).toHaveAttribute("data-neutral", "true");
  });

  it("stands before a Project named in a line of words, and before nothing without one", () => {
    const { container, rerender } = render(<ProjectNamed name="Harbor" projectId="p-1" />);
    expect(container.querySelector(".project-named > .project-mark")).not.toBeNull();
    expect(container).toHaveTextContent(/^Harbor$/);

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
