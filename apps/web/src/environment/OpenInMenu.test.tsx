import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { releasePaneActionsHost, setPaneActionsHost } from "../shell/paneActionsHost";
import { OpenInMenu } from "./OpenInMenu";

const host = document.createElement("span");

afterEach(() => {
  releasePaneActionsHost("open-in", host);
  host.remove();
});

describe("OpenInMenu", () => {
  it("shows detected enabled applications in preference order and launches the selected one", async () => {
    const user = userEvent.setup();
    document.body.append(host);
    setPaneActionsHost("open-in", host);
    const openCodeCheckoutInApplication = vi.fn(async () => undefined);
    render(
      <OpenInMenu
        applications={["zed", "finder", "vscode"]}
        hostBridge={
          {
            listOpenInApplications: async () => [
              { id: "vscode", label: "VS Code", available: true },
              { id: "zed", label: "Zed", available: false },
              { id: "finder", label: "Finder", available: true },
            ],
            openCodeCheckoutInApplication,
          } as never
        }
        threadId="20000000-0000-4000-8000-000000000001"
      />,
    );

    const trigger = await screen.findByRole("button", {
      name: "Open checkout in an application. Default Finder",
    });
    expect(host).toContainElement(trigger);
    await user.click(trigger);
    expect(screen.queryByRole("menuitem", { name: "Zed" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("menuitem", { name: "VS Code" }));

    expect(openCodeCheckoutInApplication).toHaveBeenCalledWith({
      threadId: "20000000-0000-4000-8000-000000000001",
      applicationId: "vscode",
    });
  });
});

describe("OpenInMenu without a header", () => {
  it("draws nothing where no pane header has a place for it", () => {
    const { container } = render(
      <OpenInMenu
        applications={["finder"]}
        hostBridge={
          {
            listOpenInApplications: async () => [
              { id: "finder", label: "Finder", available: true },
            ],
            openCodeCheckoutInApplication: async () => undefined,
          } as never
        }
        threadId="20000000-0000-4000-8000-000000000001"
      />,
    );

    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("button", { name: /Open checkout in an application/ })).toBeNull();
  });
});
