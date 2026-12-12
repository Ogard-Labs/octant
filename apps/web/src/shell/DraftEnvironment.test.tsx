import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DraftEnvironment } from "./DraftEnvironment";

describe("a draft's Environment button with no header to stand in", () => {
  it("stands against the draft's pane, not the start screen's stage inside it", () => {
    render(
      <section className="workspace-pane">
        <div className="workspace-pane__panel">
          <div className="welcome-stage">
            <DraftEnvironment computer={{ name: "This computer", thisComputer: true }} focused />
          </div>
        </div>
      </section>,
    );
    const place = screen
      .getByRole("button", { name: "Environment" })
      .closest(".draft-environment__button");
    expect(place?.parentElement).toHaveClass("workspace-pane");
    expect(place).toHaveAttribute("data-inline", "true");
  });

  it("keeps it at the draft's own corner where no pane is around the draft", () => {
    render(
      <div className="todo-draft">
        <DraftEnvironment computer={{ name: "This computer", thisComputer: true }} focused />
      </div>,
    );
    const place = screen
      .getByRole("button", { name: "Environment" })
      .closest(".draft-environment__button");
    expect(place?.parentElement).toHaveClass("todo-draft");
  });
});
