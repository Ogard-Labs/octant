import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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

describe("a draft's Environment card", () => {
  it("says where the thread will start with a thread's own rows, and that nothing starts before it is sent", async () => {
    const user = userEvent.setup();
    render(
      <DraftEnvironment
        codeStart={{ workspace: "managed-worktree", branch: "main" }}
        computer={{ name: "Studio", thisComputer: true }}
        focused
        project={{ name: "Octant", folder: "/Users/person/Code/octant" }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Environment" }));
    const card = screen.getByRole("region", { name: "Environment" });
    const start = within(card).getByRole("group", { name: "Computer and folder" });
    expect(start).toHaveTextContent("Studio");
    expect(start).toHaveTextContent("Octant");
    expect(start).toHaveTextContent("~/Code/octant");
    expect(within(card).getByRole("group", { name: "Git" })).toHaveTextContent("mainNew worktree");
    expect(card).toHaveTextContent("Nothing starts until you send.");
    // Nothing exists yet to open, measure or add to.
    expect(within(card).queryByRole("group", { name: "Running" })).toBeNull();
    expect(within(card).queryByRole("group", { name: "Usage" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Add to this thread" })).toBeNull();
  });

  it("names a missing Project in one row and claims no Git for it", async () => {
    const user = userEvent.setup();
    render(<DraftEnvironment computer={{ name: "Studio", thisComputer: false }} focused />);
    await user.click(screen.getByRole("button", { name: "Environment" }));
    const card = screen.getByRole("region", { name: "Environment" });
    expect(within(card).getByRole("group", { name: "Computer and folder" })).toHaveTextContent(
      "No Project",
    );
    expect(card.querySelector(".environment-branch")).toBeNull();
  });
});
