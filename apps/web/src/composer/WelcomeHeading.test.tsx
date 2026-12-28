import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { WelcomeHeading } from "./WelcomeHeading";

afterEach(cleanup);

describe("WelcomeHeading", () => {
  it("asks one question and nothing under it: no quiet line, greeting or count", () => {
    const { container } = render(<WelcomeHeading />);
    expect(screen.getByRole("heading", { name: "What are we building today?" })).toBeVisible();
    expect(container.childElementCount).toBe(1);
    expect(screen.queryByText(/just start typing|Good (morning|evening)/i)).toBeNull();
  });

  it("keeps the question alone once a Project is chosen", () => {
    const { container } = render(<WelcomeHeading projectName="Octant" />);
    expect(container.childElementCount).toBe(1);
    expect(screen.queryByText(/start typing|Pick a Project/)).toBeNull();
  });

  it("asks the general question when no Project is chosen", () => {
    render(<WelcomeHeading projectName="   " />);
    expect(screen.getByRole("heading", { name: "What are we building today?" })).toBeVisible();
  });

  it("names the chosen Project in the question and keeps the full name available", () => {
    render(<WelcomeHeading projectName="Octant" />);
    expect(screen.getByRole("heading", { name: "What should we build in Octant?" })).toBeVisible();
    expect(screen.getByTitle("Octant")).toHaveTextContent("Octant");
    expect(screen.queryByText("What are we building today?")).toBeNull();
  });

  it("keeps a very long Project name whole in the markup so CSS can truncate it to one line", () => {
    const name = "A very long Project name that would never fit on the one line of the question";
    render(<WelcomeHeading projectName={name} />);
    expect(screen.getByTitle(name)).toHaveTextContent(name);
    expect(screen.getByRole("heading")).toHaveClass("welcome__question--project");
  });

  it("changes the words in place when another Project is chosen", () => {
    const { rerender } = render(<WelcomeHeading projectName="One" />);
    const heading = screen.getByRole("heading");
    rerender(<WelcomeHeading projectName="Two" />);
    expect(screen.getByRole("heading")).toBe(heading);
    expect(heading).toHaveTextContent("What should we build in Two?");
  });

  it("draws no mark over the question", () => {
    const { container } = render(<WelcomeHeading projectName="Octant" />);
    expect(container.firstElementChild).toBe(screen.getByRole("heading"));
    expect(container.querySelector("svg")).toBeNull();
  });

  it("puts the Project's own picker where its name stands, and still reads as one question", () => {
    render(
      <WelcomeHeading
        project={<button aria-label="Project: Octant">Octant</button>}
        projectName="Octant"
      />,
    );
    const heading = screen.getByRole("heading", { name: "What should we build in Octant?" });
    expect(heading).toContainElement(screen.getByRole("button", { name: "Project: Octant" }));
    expect(heading).toHaveTextContent("What should we build in Octant?");
  });

  it("says under the question what an out of the ordinary thread will be", () => {
    render(<WelcomeHeading note="One thread plans the work." projectName="Octant" />);
    expect(screen.getByRole("heading").nextElementSibling).toBe(
      screen.getByText("One thread plans the work."),
    );
  });
});
