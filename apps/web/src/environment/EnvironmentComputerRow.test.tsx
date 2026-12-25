import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EnvironmentComputerRow } from "./EnvironmentComputerRow";
import type { OpenInState } from "./OpenInMenu";

const PATH = "/Users/ada/Dev/Octant";

function openIn(count: 0 | 2): OpenInState {
  const finder = { id: "finder", label: "Finder", available: true } as const;
  const editor = { id: "vscode", label: "VS Code", available: true } as const;
  return {
    reading: false,
    choices:
      count === 0
        ? undefined
        : { visible: [finder, editor], primary: finder, launch: vi.fn(), choose: vi.fn() },
  };
}

describe("the computer's row", () => {
  it("names the computer and ends with the application buttons in the desktop app", () => {
    render(
      <EnvironmentComputerRow hostName="Studio" isThisComputer openIn={openIn(2)} path={PATH} />,
    );
    const row = screen.getByText("Studio").closest(".environment-item");
    expect(row).toHaveTextContent("Studio, this computer");
    expect(
      within(row as HTMLElement)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Open in Finder", "Choose the application to open in"]);
    // The name states where the thread runs; it is not a button of its own.
    expect(screen.queryByRole("button", { name: /Studio/ })).toBeNull();
  });

  it("offers only Copy path in a browser, where no application can be opened", async () => {
    const user = userEvent.setup();
    render(
      <EnvironmentComputerRow hostName="Studio" isThisComputer openIn={openIn(0)} path={PATH} />,
    );
    expect(screen.getAllByRole("button")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Copy path" }));
    expect(await navigator.clipboard.readText()).toBe(PATH);
    expect(await screen.findByRole("status")).toHaveTextContent("Path copied");
  });

  it("names another computer without claiming it is this one, and never offers to open its folder", () => {
    render(<EnvironmentComputerRow hostName="Office iMac" isThisComputer={false} path={PATH} />);
    expect(screen.getByText("Office iMac").closest("p")).toHaveTextContent(/^Office iMac$/);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Copy path" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Open in/ })).toBeNull();
  });

  it("offers nothing while the desktop app is still reading its applications", () => {
    render(
      <EnvironmentComputerRow
        hostName="Studio"
        isThisComputer
        openIn={{ choices: undefined, reading: true }}
        path={PATH}
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("does not say this computer twice when that is the computer's name", () => {
    render(<EnvironmentComputerRow hostName="This computer" isThisComputer />);
    expect(screen.getByText("This computer").closest("p")).toHaveTextContent(/^This computer$/);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
