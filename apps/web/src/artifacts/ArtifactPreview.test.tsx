import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ArtifactPreview } from "./ArtifactPreview";

const picture = (ground: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg"><rect width="320" height="200" fill="${ground}"/><text fill="#3f3f46">Plan</text></svg>`;

function paperAndText(ground: string) {
  const { container } = render(<ArtifactPreview markup={picture(ground)} />);
  return {
    paper: container.querySelector(".artifact-preview")?.getAttribute("data-paper"),
    text: container.querySelector("text")?.getAttribute("fill"),
  };
}

describe("an artifact's picture", () => {
  it("stands on the window's paper in the window's inks when the artifact wears no look", () => {
    expect(paperAndText("#f4f4f5")).toEqual({ paper: "window", text: "var(--artifact-ink)" });
  });

  it("keeps a look's own colours, and says whether its paper is light", () => {
    expect(paperAndText("#faf0e6")).toEqual({ paper: "light", text: "#3f3f46" });
    expect(paperAndText("#101014")).toEqual({ paper: "dark", text: "#3f3f46" });
  });

  it("draws a miniature of its kind where the host drew nothing", () => {
    const { container } = render(<ArtifactPreview kind="chart" markup={undefined} />);
    expect(container.querySelector("svg.miniature")).not.toBeNull();
  });
});
