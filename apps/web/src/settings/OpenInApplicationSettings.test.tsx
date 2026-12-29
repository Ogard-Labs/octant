import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { OpenInApplicationSettings } from "./OpenInApplicationSettings";

describe("OpenInApplicationSettings", () => {
  it("configures enabled applications and their order from the detected catalogue", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <OpenInApplicationSettings
        applications={["vscode", "finder"]}
        hostBridge={
          {
            listOpenInApplications: async () => [
              { id: "vscode", label: "VS Code", available: true },
              { id: "finder", label: "Finder", available: true },
              { id: "zed", label: "Zed", available: false },
            ],
          } as never
        }
        onChange={onChange}
      />,
    );

    // Installed is what a person expects of a listed app, so only a missing one says so.
    expect(await screen.findAllByText("Not installed")).toHaveLength(1);
    expect(screen.queryByText("Installed")).not.toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Zed" })).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("switch", { name: "VS Code" }));
    expect(onChange).toHaveBeenCalledWith(["finder"]);

    await user.click(screen.getByRole("button", { name: "Move Finder up" }));
    expect(onChange).toHaveBeenLastCalledWith(["finder", "vscode"]);
  });

  it("says where to choose the apps when this window cannot list them", () => {
    render(<OpenInApplicationSettings applications={["vscode"]} onChange={vi.fn()} />);

    expect(screen.getByText(/You choose these apps in the Octant app on a Mac\./)).toBeVisible();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("steps the arrows over a saved app that is not detected here", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <OpenInApplicationSettings
        applications={["zed", "vscode", "finder"]}
        hostBridge={
          {
            listOpenInApplications: async () => [
              { id: "vscode", label: "VS Code", available: true },
              { id: "finder", label: "Finder", available: true },
              { id: "zed", label: "Zed", available: false },
            ],
          } as never
        }
        onChange={onChange}
      />,
    );

    // VS Code is the first row a person sees, so it cannot go up; Finder is the last.
    expect(await screen.findByRole("button", { name: "Move VS Code up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Finder down" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Move Finder up" }));
    expect(onChange).toHaveBeenLastCalledWith(["zed", "finder", "vscode"]);
  });

  it("writes back an application a later release added when the person changes the list", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <OpenInApplicationSettings
        applications={["future-editor", "vscode", "finder"]}
        hostBridge={
          {
            listOpenInApplications: async () => [
              { id: "vscode", label: "VS Code", available: true },
              { id: "finder", label: "Finder", available: true },
            ],
          } as never
        }
        onChange={onChange}
      />,
    );
    await user.click(await screen.findByRole("switch", { name: "VS Code" }));
    expect(onChange).toHaveBeenCalledWith(["finder", "future-editor"]);
  });
});
