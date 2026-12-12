import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WelcomeHeading, WelcomeProjectPickerContext } from "./WelcomeHeading";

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

  it("makes the Project's name a picker of its own in a draft's question", async () => {
    const user = userEvent.setup();
    const pick = vi.fn();
    render(
      <WelcomeProjectPickerContext.Provider value={pick}>
        <WelcomeHeading projectName="Octant" />
      </WelcomeProjectPickerContext.Provider>,
    );
    expect(screen.getByRole("heading", { name: "What should we build in Octant?" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Start in another Project, now Octant" }));
    expect(pick).toHaveBeenCalledOnce();
  });

  it("places the 36px Octant aperture emblem above the question", () => {
    const { container } = render(<WelcomeHeading />);
    const emblem = container.querySelector("svg.welcome__emblem");
    expect(emblem).not.toBeNull();
    expect(emblem?.querySelector("use")).toHaveAttribute("href", "./icons.svg#aperture");
    expect(emblem).toHaveAttribute("width", "36");
    expect(emblem).toHaveAttribute("height", "36");
    const heading = screen.getByRole("heading");
    expect(
      emblem!.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
