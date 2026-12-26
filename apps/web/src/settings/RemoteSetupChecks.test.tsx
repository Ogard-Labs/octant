import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ServerProjectsClient } from "@octant/client-runtime/server-projects-client";
import type { ShieldServersClient } from "@octant/client-runtime/shield-servers-client";
import { AggregateId } from "@octant/contracts/events";
import type { RemoteSetupCheckResult, RemoteSetupCheckInput } from "@octant/contracts/remote-setup";
import type { ShieldServer, ShieldServersView } from "@octant/contracts/shield-servers";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { RemoteSetupChecks } from "./RemoteSetupChecks";
import { RemoteSetupGuide } from "./RemoteSetupGuide";
import { ServerAccess } from "./ServerProjectsSettings";

const serverId = AggregateId.make("00000000-0000-4000-8000-000000000710");
const web: ShieldServer = {
  serverId,
  alias: "web1",
  user: "deploy",
  profile: "read-only",
  deployCommands: [],
};
const backup: ShieldServer = {
  ...web,
  serverId: AggregateId.make("00000000-0000-4000-8000-000000000711"),
  alias: "PrivateRelay",
  user: "Lighthouse",
};
function serverView(...servers: ShieldServer[]): ShieldServersView {
  return { sshAgent: "available", servers };
}
const servers = { read: async () => serverView(web) };

function expectMasked(...details: ReadonlyArray<string>) {
  // Base UI keeps inputs for selections and renders its popup in a portal.
  const values = Array.from(document.querySelectorAll("input"), (input) => input.value);
  const dom = [document.body.innerHTML, ...values].join(" ");
  const names = [web, backup].flatMap(({ serverId, alias, user }) => [serverId, alias, user]);
  for (const detail of [...names, ...details]) {
    expect(dom).not.toContain(detail);
  }
}

async function selectServer(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("combobox", { name: "Registered server to check" }));
  await user.click(await screen.findByRole("option", { name: "deploy@web1" }));
}
describe("read-only guided setup checks", () => {
  it("uses the registry's numbers even if the guide reads servers in another order", async () => {
    const user = userEvent.setup();
    const registry = {
      read: async () => serverView(web, backup),
      command: vi.fn(),
      memberInstall: vi
        .fn<ShieldServersClient["memberInstall"]>()
        .mockResolvedValue({ kind: "member-computers", members: [] }),
    };
    const check = vi
      .fn<NonNullable<ServerProjectsClient["check"]>>()
      .mockResolvedValue({ status: "stopped", reason: "needs-local-window" });
    render(
      <SettingsDisplayMaskContext value={{ enabled: true }}>
        <ServerAccess servers={registry} projects={undefined} projectNames={new Map()}>
          {({ rows }) => (
            <>
              {rows()}
              <RemoteSetupGuide
                canConfigureHost={false}
                onContinue={vi.fn()}
                servers={{ read: async () => serverView(backup, web) }}
                checks={{ check }}
              />
            </>
          )}
        </ServerAccess>
      </SettingsDisplayMaskContext>,
    );
    expect(await screen.findByRole("group", { name: "Server 2 setting" })).toBeVisible();
    await user.click(screen.getByRole("radio", { name: "Run a command on a server" }));
    const picker = await screen.findByRole("combobox", { name: "Registered server to check" });
    await user.click(picker);
    const choice = await screen.findByRole("option", { name: "Server 2" });
    expectMasked();
    await user.click(choice);
    expect(picker).toHaveTextContent("Server 2");
    expect(check).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Run read-only checks" }));
    expect(check).toHaveBeenCalledWith(
      { serverId: backup.serverId, runtime: "octant-harness" },
      expect.any(AbortSignal),
    );
    expect(await screen.findByText(/A paired client cannot administer its servers/)).toBeVisible();
    expectMasked();
    expect(registry.command).not.toHaveBeenCalled();
    for (const [command] of registry.memberInstall.mock.calls) {
      expect(command).toEqual({ kind: "list-member-computers" });
    }
  });

  it("keeps the real target and draft through masking, cancellation, reorder and a late reply", async () => {
    const user = userEvent.setup();
    const draft = "/srv/PrivateDraft";
    const actual = "/mnt/ResolvedPath";
    const old = Promise.withResolvers<RemoteSetupCheckResult>();
    const stale = Promise.withResolvers<ShieldServersView>();
    const check = vi
      .fn<NonNullable<ServerProjectsClient["check"]>>()
      .mockResolvedValue({ status: "connected", reason: "ready", folder: actual })
      .mockReturnValueOnce(old.promise);
    const registry = {
      read: vi
        .fn(async () => serverView(backup, web))
        .mockResolvedValueOnce(serverView(web, backup))
        .mockReturnValueOnce(stale.promise),
    };
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <RemoteSetupChecks intent="server-folder" servers={registry} client={{ check }} />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(pane(false));
    await selectServer(user);
    const folder = () => screen.getByRole("textbox", { name: "Directory to check on the server" });
    const picker = () => screen.getByRole("combobox", { name: "Registered server to check" });
    await user.type(folder(), draft);
    await user.click(picker());
    expect(await screen.findByRole("option", { name: "Lighthouse@PrivateRelay" })).toBeVisible();
    rerender(pane(true));
    expectMasked(draft);
    expect(picker()).toHaveTextContent("Server 1");
    await user.click(screen.getByRole("option", { name: "Server 2" }));
    expect(folder()).toHaveAttribute("readonly");
    await user.type(folder(), "-edited");
    expect(folder()).toHaveValue("••••");
    await user.click(screen.getByRole("button", { name: "Run read-only checks" }));
    const request = { serverId: backup.serverId, runtime: "octant-harness", folder: draft };
    expect(check).toHaveBeenCalledWith(request, expect.any(AbortSignal));
    await user.click(screen.getByRole("button", { name: "Stop check" }));
    expect(check.mock.calls[0]?.[1]?.aborted).toBe(true);
    const reload = screen.getByRole("button", { name: "Reload registered servers" });
    await user.click(reload);
    expect(screen.getByRole("button", { name: "Run read-only checks" })).toBeDisabled();
    await user.click(reload);
    expect(
      await screen.findByRole("combobox", { name: "Registered server to check" }),
    ).toHaveTextContent("Server 2");
    await act(async () => stale.resolve(serverView(web)));
    expect(picker()).toHaveTextContent("Server 2");
    expect(folder()).toHaveValue("••••");
    expect(check).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Run read-only checks" }));
    expect(check).toHaveBeenLastCalledWith(request, expect.any(AbortSignal));
    expect(await screen.findByText(/Server directory: ••••/)).toBeVisible();
    await act(async () =>
      old.resolve({ status: "connected", reason: "ready", folder: "/srv/OldReply" }),
    );
    expectMasked(draft, actual, "OldReply");
    rerender(pane(false));
    expect(picker()).toHaveTextContent("Lighthouse@PrivateRelay");
    expect(folder()).toHaveValue(draft);
    expect(folder()).not.toHaveAttribute("readonly");
    expect(screen.getByText(/Server directory: \/mnt\/ResolvedPath/)).toBeVisible();
    rerender(pane(true));
    expectMasked(draft, actual);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("hides failure details and clears the choice when a reload replaces the selected server", async () => {
    const user = userEvent.setup();
    const failure = new Error("deploy@web1 refused /srv/PrivateFolder");
    const registry = {
      read: vi
        .fn(async () => serverView(backup))
        .mockResolvedValueOnce(serverView(web))
        .mockRejectedValueOnce(failure),
    };
    const check = vi.fn().mockRejectedValue(failure);
    render(
      <SettingsDisplayMaskContext value={{ enabled: true }}>
        <RemoteSetupChecks intent="server-command" servers={registry} client={{ check }} />
      </SettingsDisplayMaskContext>,
    );
    await user.click(await screen.findByRole("combobox", { name: "Registered server to check" }));
    await user.click(await screen.findByRole("option", { name: "Server 1" }));
    await user.click(screen.getByRole("button", { name: "Run read-only checks" }));
    expect(await screen.findByText(/Octant on this computer could not answer/)).toBeVisible();
    expectMasked("PrivateFolder");
    const reload = screen.getByRole("button", { name: "Reload registered servers" });
    await user.click(reload);
    expect(await screen.findByText(/could not load registered servers/)).toBeVisible();
    expectMasked("PrivateFolder");
    const run = screen.getByRole("button", { name: "Run read-only checks" });
    expect(run).toBeDisabled();
    await user.click(reload);
    const picker = await screen.findByRole("combobox", { name: "Registered server to check" });
    expect(picker).toHaveTextContent("Choose a server");
    expect(run).toBeDisabled();
    await user.click(picker);
    expect(await screen.findByRole("option", { name: "Server 2" })).toBeVisible();
    expectMasked();
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("loads registration without connecting, checks the chosen folder, and keeps a failed folder for correction", async () => {
    const user = userEvent.setup();
    const check = vi.fn(async () => ({
      status: "disconnected" as const,
      reason: "directory-unavailable" as const,
    }));
    render(<RemoteSetupChecks intent="server-folder" servers={servers} client={{ check }} />);
    await selectServer(user);
    expect(check).not.toHaveBeenCalled();
    const folder = screen.getByRole("textbox", { name: "Directory to check on the server" });
    await user.type(folder, "/srv/missing");
    await user.click(screen.getByRole("button", { name: "Run read-only checks" }));
    expect(check).toHaveBeenCalledWith(
      { serverId, runtime: "octant-harness", folder: "/srv/missing" },
      expect.any(AbortSignal),
    );
    expect(
      await screen.findByText(/SSH answered, but that directory could not be opened/),
    ).toBeVisible();
    expect(folder).toHaveValue("/srv/missing");
    await user.type(folder, "-corrected");
    expect(screen.getByText("Not checked")).toBeVisible();
    expect(screen.queryByText(/SSH answered, but that directory/)).toBeNull();
  });
  it.each([
    ["unknown-identity", /Make your own first SSH connection/],
    ["changed-identity", /verify the change with the server administrator/],
    ["missing-agent", /Start or unlock your agent/],
    ["unsupported-runtime", /Server Projects use Octant Harness/],
    ["host-unavailable", /No uncertain command is restarted/],
  ] as const)(
    "shows a separate remedy for %s without dispatching a command",
    async (reason, remedy) => {
      const user = userEvent.setup();
      const check = vi.fn(async () => ({ status: "disconnected" as const, reason }));
      render(<RemoteSetupChecks intent="server-command" servers={servers} client={{ check }} />);
      await selectServer(user);
      await user.click(screen.getByRole("button", { name: "Run read-only checks" }));
      expect(await screen.findByText(remedy)).toBeVisible();
      expect(check).toHaveBeenCalledTimes(1);
    },
  );
  it("stops a pending check, ignores its late answer, and rechecks only on explicit request", async () => {
    const user = userEvent.setup();
    let finish: ((result: RemoteSetupCheckResult) => void) | undefined;
    const check = vi.fn(
      (_input: RemoteSetupCheckInput, _signal?: AbortSignal) =>
        new Promise<RemoteSetupCheckResult>((resolve) => {
          finish = resolve;
        }),
    );
    render(<RemoteSetupChecks intent="server-command" servers={servers} client={{ check }} />);
    await selectServer(user);
    await user.click(screen.getByRole("button", { name: "Run read-only checks" }));
    await user.click(screen.getByRole("button", { name: "Stop check" }));
    expect(check.mock.calls[0]?.[1]?.aborted).toBe(true);
    await act(async () => finish?.({ status: "connected", reason: "ready", folder: "/srv/app" }));
    // The answer says it stopped; the state word beside the button does not
    // say it a second time.
    expect(screen.getByText(/The check stopped/)).toBeVisible();
    expect(screen.queryByText("Stopped")).toBeNull();
    expect(screen.queryByText(/The read-only SSH check completed/)).toBeNull();
    expect(check).toHaveBeenCalledTimes(1);
    // The word's element stands on, emptied, so the next state is a change
    // to a live region that is already there and is read aloud.
    const phase = document.querySelector(".remote-setup__phase");
    expect(phase).toHaveAttribute("aria-live", "polite");
    expect(phase).toBeEmptyDOMElement();
    await user.click(screen.getByRole("button", { name: "Check again" }));
    expect(screen.getByText("Reconnecting…")).toBeVisible();
    expect(document.querySelector(".remote-setup__phase")).toBe(phase);
    await act(async () => finish?.({ status: "connected", reason: "ready", folder: "/srv/app" }));
    expect(await screen.findByText(/The read-only SSH check completed/)).toBeVisible();
  });
  it("refuses to claim host reachability from a local listener status", async () => {
    const user = userEvent.setup();
    const readHostStatus = vi.fn(async () => ({
      enabled: true,
      state: "ready" as const,
      hostname: "host.local",
      port: 13774,
      origin: null,
      exposureClass: null,
      certificateFingerprint: null,
      certificateReady: true,
      certificateSource: null,
      tlsPin: null,
    }));
    render(<RemoteSetupChecks intent="control-host" readHostStatus={readHostStatus} />);
    expect(readHostStatus).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Run read-only checks" }));
    expect(await screen.findByText(/this is not a remote reachability test/)).toBeVisible();
    expect(readHostStatus).toHaveBeenCalledTimes(1);
  });
  it("shows unavailable checks honestly for older clients and an unavailable host", async () => {
    const { rerender } = render(<RemoteSetupChecks intent="server-command" />);
    expect(screen.getByText(/Read-only connection checks are unavailable/)).toBeVisible();
    rerender(
      <RemoteSetupChecks
        intent="control-host"
        readHostStatus={async () => {
          throw new Error("offline");
        }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Run read-only checks" }));
    expect(await screen.findByText(/Octant on this computer could not answer/)).toBeVisible();
  });
});
