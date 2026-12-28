import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import { ProjectReviewFlowsChoice } from "./ProjectReviewFlowsChoice";

const choice = () => screen.getByRole("combobox", { name: "Review flows for this Project" });

describe("a checkout Project's Review flows choice", () => {
  it("uses Settings until the person turns it off, and saves Off", async () => {
    const onChange = vi.fn(async () => true);
    render(<ProjectReviewFlowsChoice off={false} onChange={onChange} />);
    expect(screen.getByRole("group", { name: "Review flows" })).toHaveTextContent(
      "Settings says which threads use review flows. Choose Off to leave this Project out.",
    );
    expect(choice()).toHaveTextContent("Use Settings");

    await chooseSelectFieldOption(userEvent.setup(), choice(), "Off");

    expect(onChange).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("shows Off and saves Use Settings when the person goes back", async () => {
    const onChange = vi.fn(async () => true);
    render(<ProjectReviewFlowsChoice off onChange={onChange} />);
    expect(choice()).toHaveTextContent("Off");

    await chooseSelectFieldOption(userEvent.setup(), choice(), "Use Settings");

    expect(onChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("says so as an error under the choice when the host refuses it", async () => {
    render(<ProjectReviewFlowsChoice off={false} onChange={vi.fn(async () => false)} />);

    await chooseSelectFieldOption(userEvent.setup(), choice(), "Off");

    const row = screen.getByRole("group", { name: "Review flows" });
    expect(await within(row).findByRole("alert")).toHaveTextContent(
      "This choice could not be saved.",
    );
    expect(row).toHaveTextContent(
      "Settings says which threads use review flows. Choose Off to leave this Project out.",
    );
    expect(choice()).toBeEnabled();
  });

  it("is read-only where it cannot be saved", () => {
    render(<ProjectReviewFlowsChoice disabled off={false} onChange={vi.fn()} />);
    expect(choice()).toBeDisabled();
    expect(choice()).toHaveTextContent("Use Settings");
  });
});
