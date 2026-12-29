import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RemoteSetupGuide } from "./RemoteSetupGuide";

describe("remote setup", () => {
  it("distinguishes controlling a host, server commands and server folders before opening setup", async () => {
    const open = vi.fn();
    const user = userEvent.setup();
    render(<RemoteSetupGuide canConfigureHost={true} onContinue={open} />);
    const guide = screen.getByRole("region", { name: "What do you want to do remotely?" });
    expect(within(guide).getByRole("radio", { name: "Control an Octant computer" })).toBeChecked();
    expect(guide).toHaveTextContent("Files, providers and thread history stay on that computer.");
    expect(open).not.toHaveBeenCalled();
    await user.click(within(guide).getByRole("button", { name: "Continue to pairing" }));
    expect(open).toHaveBeenLastCalledWith("control-host");

    await user.click(within(guide).getByRole("radio", { name: "Run a command on a server" }));
    expect(guide).toHaveTextContent("Registration does not test a connection.");
    expect(guide).toHaveTextContent("Never repeat a command whose result is uncertain.");
    await user.click(
      within(guide).getByRole("button", { name: "Continue to server registration" }),
    );
    expect(open).toHaveBeenLastCalledWith("server-command");

    await user.click(within(guide).getByRole("radio", { name: "Work in a server folder" }));
    expect(guide).toHaveTextContent("Only files and commands run on the server.");
    expect(guide).toHaveTextContent("Saved actions, extra folders");
    expect(guide).toHaveTextContent("Octant Harness");
    await user.click(within(guide).getByRole("button", { name: "Continue to server Projects" }));
    expect(open).toHaveBeenLastCalledWith("server-folder");
    expect(open).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["tailscale-setup", "Get Tailscale", "https://tailscale.com/download"],
    ["cloudflare-setup", "Open Cloudflare Zero Trust", "https://one.dash.cloudflare.com/"],
  ])(
    "opens the provider instructions from a %s search result",
    async (focusedSetting, name, url) => {
      const open = vi.fn();
      const browser = vi.fn(async () => {});
      render(
        <RemoteSetupGuide
          externalUrlHost={{ openBrowserExternal: browser }}
          canConfigureHost
          onContinue={open}
          focusedSetting={focusedSetting}
        />,
      );
      const action = screen.getByRole("button", { name });
      expect(action).toBeVisible();
      await userEvent.click(action);
      expect(browser).toHaveBeenCalledWith(url);
      expect(open).not.toHaveBeenCalled();
    },
  );

  it.each([
    [true, "Then pair the device under Pair a device."],
    [false, "Then pair this device."],
  ])(
    "ends the Tailscale steps with pairing, the one way in (host controls: %s)",
    (canConfigureHost, ending) => {
      render(
        <RemoteSetupGuide
          canConfigureHost={canConfigureHost}
          onContinue={() => {}}
          focusedSetting="tailscale-setup"
        />,
      );
      const guide = screen.getByRole("region", { name: "What do you want to do remotely?" });
      expect(guide).toHaveTextContent(ending);
      expect(guide).not.toHaveTextContent(/hub|join code/i);
    },
  );

  it("focuses the real journey choices from the searchable checks setting", () => {
    render(
      <RemoteSetupGuide
        canConfigureHost={true}
        onContinue={() => {}}
        focusedSetting="remote-setup-checks"
      />,
    );
    expect(screen.getByRole("radio", { name: "Control an Octant computer" })).toHaveFocus();
  });

  it("directs a client without host controls to the host instead of offering an inert continuation", async () => {
    const open = vi.fn();
    const user = userEvent.setup();
    render(<RemoteSetupGuide canConfigureHost={false} onContinue={open} />);
    await user.click(screen.getByRole("radio", { name: "Control an Octant computer" }));

    expect(
      screen.getByText(
        /Open Settings › Computers & devices in the Octant desktop app on that computer/,
      ),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Continue to pairing" })).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });
});
