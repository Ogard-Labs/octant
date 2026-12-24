import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToolUnavailable, toolCannotOpen } from "./ToolUnavailable";
import { RIGHT_UTILITY_DOCK_SURFACES } from "./rightUtilityDockModel";

afterEach(cleanup);

describe("the state of a tool that cannot show anything here", () => {
  it("wears the tool's mark, a title and one reason, with no button unless a step helps", () => {
    const { container } = render(
      <ToolUnavailable
        reason="Vitals needs a Linux server."
        title={toolCannotOpen("vitals")}
        tool="vitals"
      />,
    );
    const state = screen.getByRole("status");
    expect(screen.getByRole("heading", { name: "Vitals can't open here" })).toBeVisible();
    expect(state).toHaveTextContent("Vitals needs a Linux server.");
    expect(container.querySelectorAll("svg")).toHaveLength(1);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers the one step that helps, and speaks up for a failure", async () => {
    const onClick = vi.fn();
    render(
      <ToolUnavailable
        action={{ label: "Try again", onClick }}
        reason="Octant can't reach the thread's checkout right now."
        failed
        title="Git can't be read"
        tool="review"
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Git can't be read");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onClick).toHaveBeenCalledOnce();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("names every tool in the same words", () => {
    for (const { id, label } of RIGHT_UTILITY_DOCK_SURFACES) {
      expect(toolCannotOpen(id)).toBe(`${label} can't open here`);
    }
  });
});
