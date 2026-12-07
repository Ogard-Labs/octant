import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenInMenu } from "./OpenInMenu";

const threadId = "20000000-0000-4000-8000-000000000001";

afterEach(() => {
  localStorage.clear();
});

function bridge(open = vi.fn(async () => undefined)) {
  return {
    listOpenInApplications: async () => [
      { id: "vscode", label: "VS Code", available: true },
      { id: "zed", label: "Zed", available: false },
      { id: "finder", label: "Finder", available: true },
    ],
    openCodeCheckoutInApplication: open,
  } as never;
}

describe("OpenInMenu", () => {
  it("opens the checkout in the first detected application from the button, and lists only detected ones", async () => {
    const user = userEvent.setup();
    const open = vi.fn(async () => undefined);
    render(
      <OpenInMenu
        applications={["zed", "finder", "vscode"]}
        hostBridge={bridge(open)}
        threadId={threadId}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Open in Finder" }));
    expect(open).toHaveBeenCalledWith({ threadId, applicationId: "finder" });

    await user.click(screen.getByRole("button", { name: "Open in another application" }));
    expect(await screen.findByRole("menuitem", { name: "VS Code" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Zed" })).not.toBeInTheDocument();
  });

  it("opens an application chosen from the list and offers it on the button from then on", async () => {
    const user = userEvent.setup();
    const open = vi.fn(async () => undefined);
    const { unmount } = render(
      <OpenInMenu
        applications={["finder", "vscode"]}
        hostBridge={bridge(open)}
        threadId={threadId}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Open in another application" }));
    await user.click(await screen.findByRole("menuitem", { name: "VS Code" }));
    expect(open).toHaveBeenCalledWith({ threadId, applicationId: "vscode" });
    expect(screen.getByRole("button", { name: "Open in VS Code" })).toBeVisible();

    unmount();
    render(
      <OpenInMenu
        applications={["finder", "vscode"]}
        hostBridge={bridge(open)}
        threadId={threadId}
      />,
    );
    expect(await screen.findByRole("button", { name: "Open in VS Code" })).toBeVisible();
  });

  it("draws nothing outside the desktop app", () => {
    const { container } = render(<OpenInMenu applications={["finder"]} threadId={threadId} />);
    expect(container).toBeEmptyDOMElement();
  });
});
