import type {
  MemberInstallCommand,
  MemberInstallResult,
  ShieldServer,
  SshHostSessionPlan,
  SshHostSessionView,
} from "@octant/contracts/shield-servers";
import type { LaunchSessionToken } from "@octant/contracts/launch-session";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { ShieldServersSettings, type ShieldServersSettingsProps } from "./ShieldServersSettings";

const server: ShieldServer = {
  serverId: "5e7e0000-0000-4000-8000-000000000001" as ShieldServer["serverId"],
  alias: "devbox",
  user: "build",
  profile: "operate",
  deployCommands: [],
};
const otherServer: ShieldServer = {
  ...server,
  serverId: "5e7e0000-0000-4000-8000-000000000002" as ShieldServer["serverId"],
  alias: "backup",
};
const temporary: SshHostSessionPlan = {
  planId: "9a1b2c3d-0000-4000-8000-000000000001" as SshHostSessionPlan["planId"],
  serverId: server.serverId,
  alias: server.alias,
  user: server.user,
  remoteUser: "builder",
  system: "Linux x86_64",
  target: "linux-x64",
  existing: { kind: "none" },
  availableBuild: { version: "1.2.3", ring: "stable", signature: "verified" },
  recommendedAction: "start-temporary",
  consequences: "Uses a private folder.",
};
const running: SshHostSessionPlan = {
  ...temporary,
  availableBuild: undefined,
  existing: {
    kind: "running-compatible",
    version: "1.2.3",
    owner: "self-managed",
    hostId: "computer-42",
    fingerprint: "b".repeat(64),
    listenPort: 40211,
  },
  recommendedAction: "reuse-running",
  consequences: "Keeps the existing service running.",
};
const connected: SshHostSessionView = {
  sessionId: "ac7d0000-0000-4000-8000-000000000001" as SshHostSessionView["sessionId"],
  serverId: server.serverId,
  alias: "devbox",
  ownership: "temporary-ssh",
  state: "connected",
  remotePort: 13773,
  localPort: 40211,
  localEndpoint: "http://127.0.0.1:40211",
  version: "1.2.3",
  hostId: "computer-42",
  attachedClients: 1,
  activeTurns: 0,
};
const disconnect = { kind: "disconnect-ssh-host-session", sshSessionId: connected.sessionId };
const attachmentId = "ad7d0000-0000-4000-8000-000000000002" as NonNullable<
  SshHostSessionView["attachmentId"]
>;
const attached = { ...connected, attachmentId };
const launchable = { ...attached, remotePort: 40211 };
const launchToken = "A".repeat(43) as LaunchSessionToken;
const launchCommand = {
  kind: "launch-ssh-host-session",
  sshSessionId: attached.sessionId,
  attachmentId,
  confirmLaunch: true,
};
const renew = { kind: "read-ssh-host-session", sshSessionId: connected.sessionId, attachmentId };

function setup(
  answer: (command: MemberInstallCommand) => MemberInstallResult | Promise<MemberInstallResult>,
  managed = false,
  openSshHostSessionBrowser?: NonNullable<
    ShieldServersSettingsProps["sshBrowser"]
  >["openSshHostSessionBrowser"],
  closeSshHostSessionBrowser = vi.fn(async (_attachment: string) => undefined),
) {
  const memberInstall = vi.fn(
    async (command: MemberInstallCommand): Promise<MemberInstallResult> =>
      command.kind === "list-member-computers"
        ? {
            kind: "member-computers",
            members: managed
              ? [
                  {
                    serverId: server.serverId,
                    artifactVersion: "1.2.3",
                    target: "linux-x64",
                    listenAddress: "192.168.1.20",
                    listenPort: 8443,
                  },
                ]
              : [],
          }
        : answer(command),
  );
  const user = userEvent.setup();
  const client = {
    read: async () => ({ servers: [otherServer, server], sshAgent: "available" as const }),
    command: vi.fn(),
    memberInstall,
  };
  const preview = (enabled?: boolean) => (
    <SettingsDisplayMaskContext value={enabled === undefined ? undefined : { enabled }}>
      <ShieldServersSettings
        sshBrowser={
          openSshHostSessionBrowser === undefined
            ? undefined
            : { openSshHostSessionBrowser, closeSshHostSessionBrowser }
        }
        client={client}
        projectNames={new Map()}
      />
    </SettingsDisplayMaskContext>
  );
  const { unmount, rerender } = render(preview());
  const click = async (name: string) => user.click(await screen.findByRole("button", { name }));
  return {
    click,
    mask: (enabled: boolean) => rerender(preview(enabled)),
    review: async () => {
      const row = await screen.findByRole("group", { name: "devbox setting" });
      await user.click(within(row).getByRole("button", { name: "Connect over SSH: devbox" }));
    },
    calls: () =>
      memberInstall.mock.calls
        .map(([command]) => command)
        .filter((command) => command.kind !== "list-member-computers"),
    unmount,
    closeSshHostSessionBrowser,
    user,
  };
}

describe("SSH sessions on registered computers", () => {
  it("keeps the selected server number through review and connection without approving a hidden identity", async () => {
    const inspected = Promise.withResolvers<MemberInstallResult>();
    const opened = Promise.withResolvers<MemberInstallResult>();
    const launch = vi.fn(async () => true);
    const { mask, click, calls, closeSshHostSessionBrowser } = setup(
      (command) => {
        if (command.kind === "inspect-ssh-host-session") return inspected.promise;
        if (command.kind === "open-ssh-host-session") return opened.promise;
        if (command.kind === "launch-ssh-host-session")
          return { kind: "ssh-host-launch", launchToken };
        return { kind: "ssh-host-session", session: { ...launchable, ownership: "pre-existing" } };
      },
      false,
      launch,
    );
    const expectPrivate = () => {
      // Include the portal, background rows, accessible labels and description IDs.
      expect(document.body.innerHTML).not.toMatch(
        /devbox|backup|build@|builder|self-managed|computer-42|Linux x86_64|127\.0\.0\.1|40211/,
      );
      for (const value of [
        server.serverId,
        otherServer.serverId,
        running.planId,
        attached.sessionId,
        attachmentId,
        "b".repeat(64),
      ]) {
        expect(document.body.innerHTML).not.toContain(value);
      }
      expect(screen.getByRole("dialog", { name: "Connect to Server 2 over SSH" })).toBeVisible();
    };
    mask(true);
    expect(await screen.findByRole("button", { name: "Connect over SSH: Server 1" })).toBeVisible();
    await click("Connect over SSH: Server 2");
    expect(screen.getByText("Inspecting Server 2…")).toBeVisible();
    expectPrivate();
    await act(async () =>
      inspected.resolve({
        kind: "ssh-host-session-plan",
        plan: { ...running, canRetryInstall: true },
      }),
    );
    expectPrivate();
    expect(screen.getByLabelText("SSH inspection")).toHaveTextContent("••••@Server 2");
    expect(screen.getByText(/Review the SSH login/)).toBeVisible();
    expect(screen.queryByText("Reuse running Octant")).toBeNull();
    expect(screen.queryByText("Review install retry")).toBeNull();
    expect(calls()).toEqual([{ kind: "inspect-ssh-host-session", serverId: server.serverId }]);

    mask(false);
    expect(screen.getByText("b".repeat(64))).toBeVisible();
    await click("Reuse running Octant");
    expect(calls()[1]).toEqual({
      kind: "open-ssh-host-session",
      mode: "reuse",
      planId: running.planId,
      expectedHostId: "computer-42",
      expectedFingerprint: "b".repeat(64),
      renewableAttachment: true,
    });
    mask(true);
    expect(screen.getByText("Connecting to Server 2…")).toBeVisible();
    expectPrivate();
    await act(async () =>
      opened.resolve({
        kind: "ssh-host-session",
        session: { ...launchable, ownership: "pre-existing" },
      }),
    );
    expectPrivate();
    expect(screen.getByLabelText("SSH connection")).toHaveTextContent(
      "Server 2 · Existing installation",
    );
    expect(screen.queryByText("Open Octant")).toBeNull();
    await click("Copy address");
    expect(await navigator.clipboard.readText()).toBe(launchable.localEndpoint);
    await click("Refresh status");
    expectPrivate();
    expect(calls().slice(2)).toEqual([renew]);
    expect(launch).not.toHaveBeenCalled();

    mask(false);
    expect(screen.getByText(/builder.*permissions/)).toBeVisible();
    await click("Open Octant");
    expect(launch).toHaveBeenCalledExactlyOnceWith({ port: 40211, launchToken, attachmentId });
    mask(true);
    expectPrivate();
    expect(closeSshHostSessionBrowser).not.toHaveBeenCalled();
    await click("Disconnect");
    expect(closeSshHostSessionBrowser).toHaveBeenCalledExactlyOnceWith(attachmentId);
    expect(calls().slice(3)).toEqual([launchCommand, { ...disconnect, attachmentId }]);
  });

  it("hides the temporary login, launch port and refresh error while keeping teardown available", async () => {
    const { mask, review, click, calls, unmount } = setup(
      (command) => {
        if (command.kind === "inspect-ssh-host-session")
          return { kind: "ssh-host-session-plan", plan: temporary };
        if (command.kind === "read-ssh-host-session")
          return {
            kind: "member-install-refused",
            reason: "unavailable",
            message: "PrivateRelay denied renewal.",
          };
        return { kind: "ssh-host-session", session: attached };
      },
      false,
      vi.fn(),
    );
    await review();
    mask(true);
    expect(screen.getByLabelText("SSH inspection")).toHaveTextContent("Verified build");
    expect(screen.queryByText("Review permanent install")).toBeNull();
    expect(screen.queryByText("Start temporary Octant")).toBeNull();
    mask(false);
    await click("Start temporary Octant");
    expect(screen.getByText(/Port 13773/)).toBeVisible();
    mask(true);
    expect(document.body.innerHTML).not.toMatch(/13773|40211|devbox|builder/);
    await click("Refresh status");
    expect(screen.getByText(/could not refresh the connection status/)).toBeVisible();
    expect(document.body.innerHTML).not.toContain("PrivateRelay");
    mask(false);
    expect(screen.getByText("PrivateRelay denied renewal.")).toBeVisible();
    mask(true);
    unmount();
    expect(calls().slice(2)).toEqual([renew, { ...disconnect, attachmentId }]);
  });

  it.each([
    { kind: "member-install-refused", reason: "unavailable", message: "PrivateRelay refused." },
    {
      kind: "ssh-host-session-plan",
      plan: {
        ...temporary,
        recommendedAction: "refused",
        existing: { kind: "other-user-owned", reason: "PrivateRelay refused." },
      },
    },
    {
      kind: "member-build-download",
      download: {
        downloadId: temporary.planId,
        target: temporary.target,
        ring: "stable",
        state: "refused",
        message: "PrivateRelay refused.",
      },
    },
  ] as const)("withholds raw $kind errors until masking is off", async (result) => {
    const { mask, review, calls } = setup(() => result);
    await review();
    mask(true);
    expect(screen.getByRole("dialog")).not.toHaveTextContent("PrivateRelay");
    expect(screen.queryByText("Start temporary Octant")).toBeNull();
    mask(false);
    expect(screen.getByText("PrivateRelay refused.")).toBeVisible();
    expect(calls()).toHaveLength(1);
  });

  it.each([
    [temporary, "Start temporary Octant", "temporary-ssh"],
    [running, "Reuse running Octant", "pre-existing"],
  ] as const)(
    "opens a fresh isolated browser as the reviewed user only after an explicit choice (%s)",
    async (plan, choice, ownership) => {
      const launch = vi.fn(async () => true);
      const { review, click, calls, closeSshHostSessionBrowser } = setup(
        (command) => {
          if (command.kind === "inspect-ssh-host-session")
            return { kind: "ssh-host-session-plan", plan };
          if (command.kind === "launch-ssh-host-session")
            return { kind: "ssh-host-launch", launchToken };
          return { kind: "ssh-host-session", session: { ...launchable, ownership } };
        },
        false,
        launch,
      );
      await review();
      await click(choice);
      expect(await screen.findByText(/builder.*permissions/i)).toBeVisible();
      expect(calls()).toHaveLength(2);
      expect(launch).not.toHaveBeenCalled();
      await click("Open Octant");
      expect(calls().slice(2)).toEqual([launchCommand]);
      expect(launch).toHaveBeenCalledExactlyOnceWith({ port: 40211, launchToken, attachmentId });
      expect(document.body.textContent).not.toContain(launchToken);
      await click("Copy address");
      expect(await navigator.clipboard.readText()).toBe(launchable.localEndpoint);
      await click("Open Octant");
      expect(calls().slice(2)).toEqual([launchCommand, launchCommand]);
      await click("Disconnect");
      expect(closeSshHostSessionBrowser).toHaveBeenCalledExactlyOnceWith(attachmentId);
    },
  );

  it.each(["disconnect", "dismiss", "failed renewal"])(
    "discards a late browser handoff after %s",
    async (action) => {
      const launch = vi.fn();
      const pending = Promise.withResolvers<MemberInstallResult>();
      const { review, click, calls, unmount } = setup(
        (command) => {
          if (command.kind === "inspect-ssh-host-session")
            return { kind: "ssh-host-session-plan", plan: temporary };
          if (command.kind === "launch-ssh-host-session") return pending.promise;
          if (command.kind === "read-ssh-host-session") throw new Error("offline");
          return { kind: "ssh-host-session", session: launchable };
        },
        false,
        launch,
      );
      await review();
      await click("Start temporary Octant");
      await click("Open Octant");
      if (action === "disconnect") await click("Disconnect");
      else if (action === "dismiss") unmount();
      else await click("Refresh status");
      await act(async () => pending.resolve({ kind: "ssh-host-launch", launchToken }));
      expect(calls().slice(2)).toEqual([
        launchCommand,
        action === "failed renewal" ? renew : { ...disconnect, attachmentId },
      ]);
      expect(launch).not.toHaveBeenCalled();
    },
  );

  it.each(["transport error", "wrong attachment", "changed listener", "refused renewal"] as const)(
    "closes this client's browsers on a %s and requires a fresh choice after recovery",
    async (failure) => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const launch = vi.fn(async () => true);
      const shared = { ...launchable, attachedClients: 2 };
      let offline = true;
      const { review, click, calls, closeSshHostSessionBrowser } = setup(
        (command) => {
          if (command.kind === "inspect-ssh-host-session")
            return { kind: "ssh-host-session-plan", plan: temporary };
          if (command.kind === "launch-ssh-host-session")
            return { kind: "ssh-host-launch", launchToken };
          if (command.kind === "read-ssh-host-session" && offline) {
            if (failure === "transport error") throw new Error("offline");
            if (failure === "wrong attachment")
              return { kind: "ssh-host-session", session: { ...shared, attachmentId: undefined } };
            if (failure === "changed listener")
              return {
                kind: "ssh-host-session",
                session: { ...shared, localPort: 41234, localEndpoint: "http://127.0.0.1:41234" },
              };
            return { kind: "member-install-refused", reason: "unavailable", message: "Try again." };
          }
          return { kind: "ssh-host-session", session: shared };
        },
        false,
        launch,
      );
      await review();
      await click("Start temporary Octant");
      await click("Open Octant");
      expect(launch).toHaveBeenCalledTimes(1);
      const tick = async () =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(30_000);
        });
      await tick();
      expect(closeSshHostSessionBrowser).toHaveBeenCalledExactlyOnceWith(attachmentId);
      expect(screen.queryByText("Open Octant")).toBeNull();
      await tick();
      offline = false;
      await tick();
      expect(screen.getByText("Open Octant")).toBeVisible();
      expect(launch).toHaveBeenCalledTimes(1);
      expect(calls().slice(2)).toEqual([launchCommand, renew, renew, renew]);
      await click("Open Octant");
      expect(launch).toHaveBeenCalledTimes(2);
      await click("Disconnect");
      expect(calls().at(-1)).toEqual({ ...disconnect, attachmentId });
    },
  );

  it("closes an authenticated browser if the status read stalls and ignores the late confirmation", async () => {
    const pending = Promise.withResolvers<MemberInstallResult>();
    const launch = vi.fn(async () => true);
    const { review, click, closeSshHostSessionBrowser } = setup(
      (command) => {
        if (command.kind === "inspect-ssh-host-session")
          return { kind: "ssh-host-session-plan", plan: temporary };
        if (command.kind === "launch-ssh-host-session")
          return { kind: "ssh-host-launch", launchToken };
        if (command.kind === "read-ssh-host-session") return pending.promise;
        return { kind: "ssh-host-session", session: launchable };
      },
      false,
      launch,
    );
    await review();
    await click("Start temporary Octant");
    await click("Open Octant");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(async () => {
        screen.getByText("Refresh status").click();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(closeSshHostSessionBrowser).toHaveBeenCalledExactlyOnceWith(attachmentId);
      await act(async () => pending.resolve({ kind: "ssh-host-session", session: launchable }));
      expect(screen.queryByText("Open Octant")).toBeNull();
      expect(launch).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes a browser again if native creation finishes after disconnection", async () => {
    const pending = Promise.withResolvers<boolean>();
    const launch = vi.fn(() => pending.promise);
    const { review, click, closeSshHostSessionBrowser } = setup(
      (command) => {
        if (command.kind === "inspect-ssh-host-session")
          return { kind: "ssh-host-session-plan", plan: temporary };
        if (command.kind === "launch-ssh-host-session")
          return { kind: "ssh-host-launch", launchToken };
        return { kind: "ssh-host-session", session: launchable };
      },
      false,
      launch,
    );
    await review();
    await click("Start temporary Octant");
    await click("Open Octant");
    expect(launch).toHaveBeenCalledTimes(1);
    await click("Disconnect");
    expect(closeSshHostSessionBrowser).toHaveBeenCalledExactlyOnceWith(attachmentId);
    await act(async () => pending.resolve(true));
    expect(closeSshHostSessionBrowser).toHaveBeenCalledTimes(2);
    expect(closeSshHostSessionBrowser).toHaveBeenLastCalledWith(attachmentId);
  });

  it("keeps the general connection available when the browser launch is refused", async () => {
    const launch = vi.fn();
    const { review, click, calls } = setup(
      (command) => {
        if (command.kind === "inspect-ssh-host-session")
          return { kind: "ssh-host-session-plan", plan: temporary };
        if (command.kind === "launch-ssh-host-session")
          return {
            kind: "member-install-refused",
            reason: "identity-mismatch",
            message: "The target changed.",
          };
        return { kind: "ssh-host-session", session: launchable };
      },
      false,
      launch,
    );
    await review();
    await click("Start temporary Octant");
    await click("Open Octant");
    expect(await screen.findByText(/could not open Octant/i)).toBeVisible();
    expect(screen.getByText("Disconnect")).toBeVisible();
    expect(calls()).toHaveLength(3);
    expect(launch).not.toHaveBeenCalled();
  });

  it("never opens a malformed handoff or echoes a secret from a failed launch", async () => {
    const launch = vi.fn();
    const { review, click, calls } = setup(
      (command) => {
        if (command.kind === "inspect-ssh-host-session")
          return { kind: "ssh-host-session-plan", plan: temporary };
        if (command.kind === "launch-ssh-host-session")
          return {
            kind: "ssh-host-launch",
            launchToken: (launchToken + "&bad=1") as LaunchSessionToken,
          };
        return { kind: "ssh-host-session", session: launchable };
      },
      false,
      launch,
    );
    await review();
    await click("Start temporary Octant");
    await click("Open Octant");
    expect(await screen.findByText(/could not open Octant/i)).toBeVisible();
    expect(document.body.textContent).not.toContain(launchToken);
    expect(screen.getByText("Disconnect")).toBeVisible();
    expect(calls()).toHaveLength(3);
    expect(launch).not.toHaveBeenCalled();
  });

  it.each([
    ["a different loopback port", attached],
    [
      "the default HTTP port",
      { ...launchable, localPort: 80, remotePort: 80, localEndpoint: "http://127.0.0.1:80" },
    ],
    ["a missing attachment", { ...launchable, attachmentId: undefined }],
    ["a missing host ID", { ...launchable, hostId: undefined }],
    [
      "a misleading address",
      { ...launchable, localEndpoint: "http://127.0.0.1:40211@untrusted.invalid" },
    ],
  ] as const)(
    "keeps disconnect available but refuses browser launch with %s",
    async (_case, session) => {
      const launch = vi.fn();
      const { review, click, calls } = setup(
        (command) =>
          command.kind === "inspect-ssh-host-session"
            ? { kind: "ssh-host-session-plan", plan: temporary }
            : { kind: "ssh-host-session", session },
        false,
        launch,
      );
      await review();
      await click("Start temporary Octant");
      expect(await screen.findByText("Disconnect")).toBeVisible();
      expect(screen.queryByText("Open Octant")).toBeNull();
      expect(calls()).toHaveLength(2);
      expect(launch).not.toHaveBeenCalled();
    },
  );

  it("explains why a target without owner verification keeps only the SSH connection", async () => {
    const launch = vi.fn();
    const { review, click, calls } = setup(
      (command) =>
        command.kind === "inspect-ssh-host-session"
          ? {
              kind: "ssh-host-session-plan",
              plan: {
                ...running,
                existing: {
                  kind: "running-compatible",
                  owner: "unknown",
                  hostId: "computer-42",
                  listenPort: 40211,
                  version: "1.2.3",
                },
              },
            }
          : { kind: "ssh-host-session", session: { ...launchable, ownership: "pre-existing" } },
      false,
      launch,
    );
    await review();
    await click("Reuse running Octant");
    expect(await screen.findByText(/cannot verify.*owner/i)).toBeVisible();
    expect(screen.queryByText("Open Octant")).toBeNull();
    expect(calls()).toHaveLength(2);
  });

  it("keeps browser launch off clients without a local isolated browser", async () => {
    const { review, click, calls } = setup((command) =>
      command.kind === "inspect-ssh-host-session"
        ? { kind: "ssh-host-session-plan", plan: temporary }
        : { kind: "ssh-host-session", session: launchable },
    );
    await review();
    await click("Start temporary Octant");
    expect(await screen.findByText("Copy address")).toBeVisible();
    expect(screen.queryByText("Open Octant")).toBeNull();
    expect(calls()).toHaveLength(2);
  });

  it("reviews the running installation on a managed computer and sends both identity checks only on reuse", async () => {
    const { calls, click, review, user } = setup((command) => {
      if (command.kind === "inspect-ssh-host-session")
        return { kind: "ssh-host-session-plan", plan: running };
      return {
        kind: "ssh-host-session",
        session: {
          ...connected,
          ownership: "pre-existing",
          attachedClients: command.kind === "disconnect-ssh-host-session" ? 1 : 2,
        },
      };
    }, true);
    await screen.findByRole("button", { name: "Update Octant on devbox" });
    await review();
    const reviewText = (await screen.findByRole("dialog")).textContent;
    for (const detail of [
      "builder",
      "Linux x86_64",
      "self-managed",
      "1.2.3",
      "computer-42",
      "b".repeat(64),
    ]) {
      expect(reviewText).toContain(detail);
    }
    expect(calls()).toEqual([{ kind: "inspect-ssh-host-session", serverId: server.serverId }]);
    expect(screen.queryByText("Start temporary Octant")).toBeNull();
    expect(screen.queryByText("Review permanent install")).toBeNull();
    expect(screen.queryByText("Review install retry")).toBeNull();
    await click("Reuse running Octant");
    expect(calls()[1]).toEqual({
      kind: "open-ssh-host-session",
      renewableAttachment: true,
      planId: running.planId,
      mode: "reuse",
      expectedHostId: "computer-42",
      expectedFingerprint: "b".repeat(64),
    });
    expect(await screen.findByText("http://127.0.0.1:40211")).toBeVisible();
    await click("Copy address");
    expect(await navigator.clipboard.readText()).toBe(connected.localEndpoint);
    await click("Disconnect");
    expect(await screen.findByText(/1 other client/)).toBeVisible();
    expect(screen.queryByText("Copy address")).toBeNull();
    expect(screen.queryByText("Disconnect")).toBeNull();
    await user.keyboard("{Escape}");
    expect(calls().filter((command) => command.kind === disconnect.kind)).toEqual([disconnect]);
  });

  it.each([
    [temporary, "Start temporary Octant", "temporary-ssh", "The temporary copy has stopped."],
    [running, "Reuse running Octant", "pre-existing", "The existing copy keeps running."],
  ] as const)(
    "distinguishes stopping a temporary copy from leaving an existing service running (%s)",
    async (plan, action, ownership, message) => {
      const { review, click, calls } = setup((command) => {
        if (command.kind === "inspect-ssh-host-session")
          return { kind: "ssh-host-session-plan", plan };
        if (command.kind === "disconnect-ssh-host-session")
          return {
            kind: "ssh-host-session",
            session: { ...connected, ownership, state: "closed", attachedClients: 0 },
          };
        return { kind: "ssh-host-session", session: { ...attached, ownership } };
      });
      await review();
      expect(await screen.findByRole("button", { name: action })).toBeVisible();
      expect(screen.queryByRole("button", { name: "Review install retry" })).toBeNull();
      if (ownership === "pre-existing")
        expect(screen.queryByRole("button", { name: "Review permanent install" })).toBeNull();
      await click(action);
      await click("Disconnect");
      expect(await screen.findByText("Disconnected. " + message)).toBeVisible();
      expect(screen.getByRole("button", { name: "Review again" })).toBeVisible();
      expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
      expect(calls().at(-1)).toEqual({ ...disconnect, attachmentId });
    },
  );

  it("starts only the reviewed temporary build, waits for confirmed idle and reconnects after a fresh review", async () => {
    const { calls, click, review, unmount } = setup((command) => {
      if (command.kind === "inspect-ssh-host-session")
        return { kind: "ssh-host-session-plan", plan: temporary };
      if (command.kind === "disconnect-ssh-host-session")
        return {
          kind: "ssh-host-session",
          session: {
            ...connected,
            state: "draining-idle",
            attachedClients: 0,
            localEndpoint: undefined,
            localPort: undefined,
          },
        };
      return { kind: "ssh-host-session", session: connected };
    });
    await review();
    expect((await screen.findByRole("dialog")).textContent).toContain("1.2.3");
    expect(screen.queryByText("Reuse running Octant")).toBeNull();
    await click("Start temporary Octant");
    expect(calls()[1]).toEqual({
      kind: "open-ssh-host-session",
      renewableAttachment: true,
      planId: temporary.planId,
      mode: "temporary",
    });
    expect(await screen.findByText(/temporary/i, { selector: "dd" })).toBeVisible();
    await click("Disconnect");
    expect(await screen.findByText(/confirm.*idle/i)).toBeVisible();
    await click("Review again");
    await click("Start temporary Octant");
    await screen.findByText("Copy address");
    unmount();
    expect(calls().map((c) => c.kind)).toEqual([
      "inspect-ssh-host-session",
      "open-ssh-host-session",
      disconnect.kind,
      "inspect-ssh-host-session",
      "open-ssh-host-session",
      disconnect.kind,
    ]);
  });

  it.each([
    { kind: "incompatible", version: "0.1.0", reason: "This version cannot connect." },
    { kind: "other-user-owned", reason: "Another user owns this installation." },
  ] as const)("shows the $kind refusal without a connection or takeover", async (existing) => {
    const { review, calls } = setup(() => ({
      kind: "ssh-host-session-plan",
      plan: { ...temporary, existing, recommendedAction: "refused" },
    }));
    await review();
    expect(await screen.findByText(existing.reason)).toBeVisible();
    expect(screen.queryByText("Start temporary Octant")).toBeNull();
    expect(screen.queryByText("Review permanent install")).toBeNull();
    expect(calls()).toHaveLength(1);
  });

  it.each([false, true])(
    "offers temporary use of a stopped copy when managed is %s",
    async (managed) => {
      const { review, calls } = setup(
        () => ({
          kind: "ssh-host-session-plan",
          plan: {
            ...temporary,
            existing: {
              kind: "installed-stopped",
              owner: "self-managed",
              version: "1.2.0",
              storeVersion: 4,
            },
            recommendedAction: "adopt-persistent",
          },
        }),
        managed,
      );
      await review();
      expect(await screen.findByText(/Stopped.*1.2.0.*self-managed/)).toBeVisible();
      expect(screen.getByText(/Start the installed copy with its existing manager/)).toBeVisible();
      expect(screen.queryByText("Review permanent install")).toBeNull();
      expect(screen.queryByText("Review install retry")).toBeNull();
      expect(screen.getByText("Start temporary Octant")).toBeVisible();
      expect(screen.queryByText("Reuse running Octant")).toBeNull();
      expect(calls()).toHaveLength(1);
    },
  );

  it("offers a fresh inspection when a stopped installation has no temporary build", async () => {
    const { review, calls, click } = setup(() => ({
      kind: "ssh-host-session-plan",
      plan: {
        ...temporary,
        existing: {
          kind: "installed-stopped",
          owner: "package-manager",
          version: "1.2.0",
          storeVersion: 4,
        },
        availableBuild: undefined,
        recommendedAction: "refused",
      },
    }));
    await review();
    expect(
      await screen.findByText(/Start the installed copy with its existing manager/),
    ).toBeVisible();
    expect(screen.queryByText("Review permanent install")).toBeNull();
    expect(screen.queryByText("Review install retry")).toBeNull();
    expect(screen.queryByText("Start temporary Octant")).toBeNull();
    await click("Review again");
    expect(calls().map((command) => command.kind)).toEqual([
      "inspect-ssh-host-session",
      "inspect-ssh-host-session",
    ]);
  });

  it("keeps reuse available and offers a retry only for an interrupted installation", async () => {
    const { review, calls, click } = setup((command) =>
      command.kind === "inspect-ssh-host-session"
        ? { kind: "ssh-host-session-plan", plan: { ...running, canRetryInstall: true } }
        : {
            kind: "member-install-refused",
            reason: "incompatible-existing",
            message: "The installed build changed.",
          },
    );
    await review();
    expect(await screen.findByText(/retry with the same signed build/)).toBeVisible();
    expect(screen.getByText("Reuse running Octant")).toBeVisible();
    expect(screen.queryByText("Review permanent install")).toBeNull();
    await click("Review install retry");
    expect(await screen.findByText("The installed build changed.")).toBeVisible();
    expect(calls().slice(1)).toEqual([
      { kind: "adopt-ssh-host-session", serverId: server.serverId, confirmAdopt: true },
    ]);
  });

  it("requires a verified build before offering temporary use", async () => {
    const { review, calls } = setup(() => ({
      kind: "ssh-host-session-plan",
      plan: { ...temporary, availableBuild: undefined, recommendedAction: "refused" },
    }));
    await review();
    expect(await screen.findByText(/No verified Octant build/)).toBeVisible();
    expect(screen.queryByText("Start temporary Octant")).toBeNull();
    expect(calls()).toHaveLength(1);
  });

  it.each([
    ["identity-mismatch", "The registered SSH key changed."],
    ["plan-expired", "The review expired."],
    ["not-the-person", "Only the owner can connect."],
  ] as const)("shows %s without falling back to another mode", async (reason, message) => {
    const { review, calls, click } = setup((command) =>
      command.kind === "inspect-ssh-host-session"
        ? { kind: "ssh-host-session-plan", plan: running }
        : {
            kind: "member-install-refused",
            reason,
            message,
          },
    );
    await review();
    await click("Reuse running Octant");
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryByText("Copy address")).toBeNull();
    expect(screen.queryByText("Review permanent install")).toBeNull();
    expect(calls()).toHaveLength(2);
  });

  it("requires separate confirmation for a fresh installation and on reopening after a listener failure", async () => {
    let interrupted = false;
    const { review, calls, click } = setup((command) => {
      if (command.kind === "inspect-ssh-host-session")
        return {
          kind: "ssh-host-session-plan",
          plan: interrupted ? { ...running, canRetryInstall: true } : temporary,
        };
      if (command.kind === "confirm-member-install") {
        interrupted = true;
        return {
          kind: "member-install-progress",
          progress: {
            installId: temporary.planId,
            serverId: server.serverId,
            state: "failed",
            steps: [{ step: "listen", state: "failed", message: "Port taken." }],
          },
        };
      }
      return {
        kind: "member-install-plan",
        plan: {
          ...temporary,
          artifactVersion: "1.2.3",
          ring: "stable",
          signature: "verified",
          installRoot: "/home/build/install",
          service: "systemd-user",
          startsAtBoot: true,
          addresses: [{ address: "192.168.1.20", network: "lan-private" }],
          listenPort: 8443,
          joins: { kind: "direct" },
        },
      };
    });
    await review();
    expect(calls()).toHaveLength(1);
    expect(await screen.findByRole("button", { name: "Review permanent install" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Review install retry" })).toBeNull();
    await click("Review permanent install");
    await screen.findByText("Install and verify");
    expect(calls().slice(1)).toEqual([
      { kind: "adopt-ssh-host-session", serverId: server.serverId, confirmAdopt: true },
    ]);
    await click("Install and verify");
    expect(await screen.findByText("Port taken.")).toBeVisible();
    expect(calls().at(-1)).toEqual({
      kind: "confirm-member-install",
      planId: temporary.planId,
      listenAddress: "192.168.1.20",
    });
    await click("Close");
    await review();
    expect(await screen.findByRole("button", { name: "Review install retry" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Reuse running Octant" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Review permanent install" })).toBeNull();
    await click("Review install retry");
    expect(await screen.findByRole("button", { name: "Install and verify" })).toBeVisible();
    await click("Cancel");
    expect(calls().slice(3)).toEqual([
      { kind: "inspect-ssh-host-session", serverId: server.serverId },
      { kind: "adopt-ssh-host-session", serverId: server.serverId, confirmAdopt: true },
    ]);
  });

  it("releases a late open exactly once if the dialog closes during connection", async () => {
    const pending = Promise.withResolvers<MemberInstallResult>();
    const { review, calls, click, user } = setup((command) =>
      command.kind === "inspect-ssh-host-session"
        ? { kind: "ssh-host-session-plan", plan: temporary }
        : pending.promise,
    );
    await review();
    await click("Start temporary Octant");
    await user.keyboard("{Escape}");
    await act(async () => pending.resolve({ kind: "ssh-host-session", session: attached }));
    await waitFor(() => expect(calls().slice(2)).toEqual([{ ...disconnect, attachmentId }]));
  });

  it("renews only this client, retries transient failures and removes an expired connection", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    let reads = 0;
    const { review, click, unmount, calls } = setup((command) => {
      if (command.kind === "inspect-ssh-host-session")
        return { kind: "ssh-host-session-plan", plan: temporary };
      if (command.kind === "read-ssh-host-session") {
        reads++;
        if (reads === 2) throw new Error("offline");
        if (reads === 4)
          return {
            kind: "member-install-refused",
            reason: "session-not-found",
            message: "This connection expired.",
          };
      }
      return { kind: "ssh-host-session", session: attached };
    });
    await review();
    await click("Start temporary Octant");
    await click("Refresh status");
    expect(calls().slice(2)).toEqual([renew]);
    const tick = async () =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
    await tick();
    expect(screen.queryByText("Copy address")).toBeNull();
    await tick();
    expect(screen.getByText("Copy address")).toBeVisible();
    await tick();
    expect(screen.getByText("This connection expired.")).toBeVisible();
    expect(screen.queryByText("Disconnect")).toBeNull();
    await tick();
    unmount();
    expect(calls().slice(2)).toEqual([renew, renew, renew, renew]);
  });

  it("retries a lost disconnect with the same attachment and ignores a late renewal", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const pending = Promise.withResolvers<MemberInstallResult>();
    let attempts = 0;
    const { review, click, unmount, calls } = setup((command) => {
      if (command.kind === "inspect-ssh-host-session")
        return { kind: "ssh-host-session-plan", plan: temporary };
      if (command.kind === "read-ssh-host-session") return pending.promise;
      if (command.kind === "disconnect-ssh-host-session") {
        if (++attempts === 1) throw new Error("offline");
        return { kind: "ssh-host-session", session: connected };
      }
      return { kind: "ssh-host-session", session: attached };
    });
    await review();
    await click("Start temporary Octant");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    await click("Disconnect");
    await act(async () => {
      pending.resolve({ kind: "ssh-host-session", session: attached });
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.queryByText("Copy address")).toBeNull();
    await click("Retry disconnect");
    expect(await screen.findByText(/1 other client/)).toBeVisible();
    unmount();
    expect(calls().slice(2)).toEqual([
      renew,
      { ...disconnect, attachmentId },
      { ...disconnect, attachmentId },
    ]);
  });

  it("releases only the page's attachment when the page goes away", async () => {
    const { review, click, calls, unmount } = setup((command) =>
      command.kind === "inspect-ssh-host-session"
        ? { kind: "ssh-host-session-plan", plan: temporary }
        : { kind: "ssh-host-session", session: attached },
    );
    await review();
    await click("Start temporary Octant");
    await act(async () => {
      window.dispatchEvent(new PageTransitionEvent("pagehide"));
    });
    unmount();
    expect(calls().slice(2)).toEqual([{ ...disconnect, attachmentId }]);
  });

  it("re-inspects once the verified download is ready without starting Octant", async () => {
    let downloaded = false;
    const { review, calls } = setup(() => {
      if (downloaded) return { kind: "ssh-host-session-plan", plan: temporary };
      downloaded = true;
      return {
        kind: "member-build-download",
        download: {
          downloadId: temporary.planId,
          target: "linux-x64",
          ring: "stable",
          state: "ready",
        },
      };
    });
    await review();
    await screen.findByText("Start temporary Octant");
    expect(calls().map((c) => c.kind)).toEqual([
      "inspect-ssh-host-session",
      "inspect-ssh-host-session",
    ]);
  });

  it("keeps a malformed address out of the clipboard and lets the person disconnect", async () => {
    const { review, click, unmount, calls } = setup((command) =>
      command.kind === "inspect-ssh-host-session"
        ? { kind: "ssh-host-session-plan", plan: temporary }
        : {
            kind: "ssh-host-session",
            session: { ...connected, localEndpoint: "http://127.0.0.1:40211@untrusted.invalid" },
          },
    );
    await review();
    await click("Start temporary Octant");
    expect(await screen.findByText(/address.*unavailable/i)).toBeVisible();
    expect(screen.queryByText("Copy address")).toBeNull();
    expect(screen.queryByText(/untrusted.invalid/)).toBeNull();
    unmount();
    expect(calls().slice(2)).toEqual([disconnect]);
  });

  it("does not release a second client if the first disconnect loses its reply", async () => {
    const { review, click, unmount, calls } = setup((command) => {
      if (command.kind === "inspect-ssh-host-session")
        return { kind: "ssh-host-session-plan", plan: temporary };
      if (command.kind === disconnect.kind) throw new Error("offline");
      return { kind: "ssh-host-session", session: connected };
    });
    await review();
    await click("Start temporary Octant");
    await click("Disconnect");
    expect(await screen.findByText(/could not confirm/i)).toBeVisible();
    unmount();
    expect(calls().slice(2)).toEqual([disconnect]);
  });

  it("reads the current client count and ignores a late status after disconnect", async () => {
    const pending = Promise.withResolvers<MemberInstallResult>();
    let reads = 0;
    const { review, click, calls } = setup((command) => {
      if (command.kind === "inspect-ssh-host-session")
        return { kind: "ssh-host-session-plan", plan: temporary };
      if (command.kind === "read-ssh-host-session") {
        reads += 1;
        if (reads === 2) return pending.promise;
        return { kind: "ssh-host-session", session: { ...connected, attachedClients: 3 } };
      }
      return { kind: "ssh-host-session", session: connected };
    });
    await review();
    await click("Start temporary Octant");
    await click("Refresh status");
    expect(calls()[2]).toEqual({
      kind: "read-ssh-host-session",
      sshSessionId: connected.sessionId,
    });
    expect(await screen.findByText("3", { selector: "dd" })).toBeVisible();
    await click("Refresh status");
    await click("Disconnect");
    await act(async () => pending.resolve({ kind: "ssh-host-session", session: connected }));
    expect(await screen.findByText(/1 other client/)).toBeVisible();
    expect(screen.queryByText("Copy address")).toBeNull();
  });
});
