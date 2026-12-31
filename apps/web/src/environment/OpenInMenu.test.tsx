import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OpenInApplicationId } from "@octant/contracts/shell";
import type { OctantHostBridge } from "../shell/hostBridge";
import { WindowNoticeContext, type WindowNotice } from "../shell/windowNotice";
import { OpenInButtons, useOpenIn } from "./OpenInMenu";

const threadId = "20000000-0000-4000-8000-000000000001";

afterEach(() => {
  localStorage.clear();
});

function bridge(open: OctantHostBridge["openCodeCheckoutInApplication"] = vi.fn(async () => {})) {
  return {
    listOpenInApplications: async () => [
      { id: "vscode", label: "VS Code", available: true },
      { id: "zed", label: "Zed", available: false },
      { id: "finder", label: "Finder", available: true },
    ],
    openCodeCheckoutInApplication: open,
  } as never;
}

/** The thread's Environment: always mounted, with the button drawn only while the card is open. */
function Environment(props: {
  readonly active?: boolean;
  readonly applications: ReadonlyArray<OpenInApplicationId>;
  readonly hostBridge?: OctantHostBridge;
  readonly shown?: boolean;
  readonly say?: (notice: WindowNotice) => void;
}) {
  return (
    <WindowNoticeContext.Provider value={props.say}>
      <EnvironmentContent {...props} />
    </WindowNoticeContext.Provider>
  );
}

function EnvironmentContent(props: {
  readonly active?: boolean;
  readonly applications: ReadonlyArray<OpenInApplicationId>;
  readonly hostBridge?: OctantHostBridge;
  readonly shown?: boolean;
}) {
  const openIn = useOpenIn({
    ...(props.active === undefined ? {} : { active: props.active }),
    applications: props.applications,
    ...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge }),
    threadId,
  });
  return props.shown === false || openIn.choices === undefined ? null : (
    <OpenInButtons choices={openIn.choices} />
  );
}

describe("Open in", () => {
  it("opens the checkout in the first detected application from the button, and lists only detected ones", async () => {
    const user = userEvent.setup();
    const open = vi.fn(async () => undefined);
    render(<Environment applications={["zed", "finder", "vscode"]} hostBridge={bridge(open)} />);

    await user.click(await screen.findByRole("button", { name: "Open in Finder" }));
    expect(open).toHaveBeenCalledWith({ threadId, applicationId: "finder" });

    await user.click(screen.getByRole("button", { name: "Choose the application to open in" }));
    expect(await screen.findByRole("menuitem", { name: "VS Code" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Zed" })).not.toBeInTheDocument();
  });

  it("names both icon buttons and ends the pair with the chevron that opens the list", async () => {
    render(<Environment applications={["finder", "vscode"]} hostBridge={bridge()} />);

    const group = await screen.findByRole("group", { name: "Open checkout in an application" });
    const primary = screen.getByRole("button", { name: "Open in Finder" });
    const chevron = screen.getByRole("button", { name: "Choose the application to open in" });
    // Both stand at the end of the computer's row, not in a row of their own.
    expect(group.parentElement).toHaveClass("environment-item__actions");
    expect(primary).not.toHaveClass("environment-row");
    expect(chevron.querySelector("svg")).toHaveAttribute("width", "12");
    expect(within(group).getAllByRole("button")).toEqual([primary, chevron]);
  });

  it("leaves the chevron out where one application is all there is to choose", async () => {
    render(<Environment applications={["finder", "zed"]} hostBridge={bridge()} />);

    expect(await screen.findByRole("button", { name: "Open in Finder" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Choose the application to open in" })).toBeNull();
  });

  it("draws the icon the desktop app read, and Octant's glyph where it read none", async () => {
    const user = userEvent.setup();
    const icon = "data:image/png;base64,iVBORw0KGgo=";
    render(
      <Environment
        applications={["finder", "vscode"]}
        hostBridge={
          {
            listOpenInApplications: async () => [
              { id: "vscode", label: "VS Code", available: true },
              { id: "finder", label: "Finder", available: true, icon },
            ],
            openCodeCheckoutInApplication: vi.fn(async () => {}),
          } as never
        }
      />,
    );

    const finder = await screen.findByRole("button", { name: "Open in Finder" });
    // Decoration only: the button's own name says which application it is.
    expect(finder.querySelector("img")).toHaveAttribute("src", icon);
    expect(finder.querySelector("img")).toHaveAttribute("alt", "");
    // A pointer reaches the button a moment before it presses, by when the menu
    // answers. A bare click in the turn that drew the button was lost.
    await user.click(screen.getByRole("button", { name: "Choose the application to open in" }));
    const editor = await screen.findByRole("menuitem", { name: "VS Code" });
    expect(editor.querySelector("img")).toBeNull();
    expect(editor.querySelector("svg")).not.toBeNull();
  });

  it("does not ask the desktop app for its applications where no folder can be opened", () => {
    const list = vi.fn(async () => []);
    const { container } = render(
      <Environment
        active={false}
        applications={["finder"]}
        hostBridge={{ ...(bridge() as object), listOpenInApplications: list } as never}
      />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(list).not.toHaveBeenCalled();
  });

  it("opens an application chosen from the list and offers it on the button from then on", async () => {
    const user = userEvent.setup();
    const open = vi.fn(async () => undefined);
    const { unmount } = render(
      <Environment applications={["finder", "vscode"]} hostBridge={bridge(open)} />,
    );

    await user.click(
      await screen.findByRole("button", { name: "Choose the application to open in" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "VS Code" }));
    expect(open).toHaveBeenCalledWith({ threadId, applicationId: "vscode" });
    expect(screen.getByRole("button", { name: "Open in VS Code" })).toBeVisible();

    unmount();
    render(<Environment applications={["finder", "vscode"]} hostBridge={bridge(open)} />);
    expect(await screen.findByRole("button", { name: "Open in VS Code" })).toBeVisible();
  });

  it("reports an Open in failure in the window's notice stack even when Environment closed first", async () => {
    const user = userEvent.setup();
    let fail: (reason: Error) => void = () => undefined;
    const open = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject;
        }),
    );
    const host = bridge(open);
    const say = vi.fn();
    const { rerender } = render(
      <Environment applications={["finder"]} hostBridge={host} say={say} />,
    );

    await user.click(await screen.findByRole("button", { name: "Open in Finder" }));
    rerender(<Environment applications={["finder"]} hostBridge={host} say={say} shown={false} />);
    expect(screen.queryByRole("button", { name: "Open in Finder" })).toBeNull();
    fail(new Error("checkout unavailable"));

    await waitFor(() =>
      expect(say).toHaveBeenCalledWith({
        title: "Could not open application",
        detail: "Octant could not open Finder.",
        tone: "warning",
      }),
    );
    expect(document.querySelector(".toast-stack")).toBeNull();
  });

  it("draws nothing outside the desktop app", () => {
    const { container } = render(<Environment applications={["finder"]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
