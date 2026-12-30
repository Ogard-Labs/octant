import type {
  MemberInstallCommand,
  MemberInstallPlan,
  MemberInstallProgress,
  MemberInstallResult,
  ShieldServer,
} from "@octant/contracts/shield-servers";
import { ShieldServersClientFailure } from "@octant/client-runtime/shield-servers-client";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import { MemberInstallSheet } from "./MemberInstallSheet";
import { ShieldServersSettings } from "./ShieldServersSettings";

const SERVER: ShieldServer = {
  serverId: "5e7e0000-0000-4000-8000-000000000001" as ShieldServer["serverId"],
  alias: "devbox",
  user: "build",
  profile: "operate",
  deployCommands: [],
};

const PLAN = {
  planId: "9a1b2c3d-0000-4000-8000-000000000001" as MemberInstallPlan["planId"],
  serverId: SERVER.serverId,
  alias: "devbox",
  user: "build",
  system: "Linux x86_64",
  target: "linux-x64",
  artifactVersion: "1.2.3",
  ring: "stable",
  signature: "verified",
  installRoot: "/home/build/.local/state/octant/install",
  service: "systemd-user",
  startsAtBoot: false,
  bootCommand: "sudo loginctl enable-linger build",
  addresses: [
    { address: "100.101.102.103", network: "tailscale" },
    { address: "192.168.1.20", network: "lan-private" },
  ],
  listenPort: 8443,
  joins: { kind: "hub", hubName: "Studio" },
} as MemberInstallPlan;

function progress(
  state: MemberInstallProgress["state"],
  steps: MemberInstallProgress["steps"],
): MemberInstallProgress {
  return {
    installId: "7c0e8d51-0000-4000-8000-000000000001",
    serverId: SERVER.serverId,
    state,
    steps,
  } as MemberInstallProgress;
}

function setup(answers: (command: MemberInstallCommand) => MemberInstallResult) {
  const memberInstall = vi.fn(async (command: MemberInstallCommand) => answers(command));
  const onOpenPrivateNetworkGuide = vi.fn();
  const user = userEvent.setup();
  render(
    <MemberInstallSheet
      client={{ memberInstall }}
      onClose={() => {}}
      onOpenPrivateNetworkGuide={onOpenPrivateNetworkGuide}
      server={SERVER}
    />,
  );
  return { memberInstall, onOpenPrivateNetworkGuide, user };
}

describe("Make this an Octant computer", () => {
  it("withholds the private listener review and restores the selected address for confirmation", async () => {
    const memberInstall = vi.fn(
      async (command: MemberInstallCommand): Promise<MemberInstallResult> => {
        if (command.kind === "list-member-computers")
          return { kind: "member-computers", members: [] };
        if (command.kind === "prepare-member-install")
          return { kind: "member-install-plan", plan: PLAN };
        return {
          kind: "member-install-progress",
          progress: progress("failed", [
            { step: "listen", state: "failed", message: "PrivateRelay refused." },
          ]),
        };
      },
    );
    const client = {
      read: async () => ({ servers: [SERVER], sshAgent: "available" as const }),
      command: vi.fn(),
      memberInstall,
    };
    const preview = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ShieldServersSettings client={client} projectNames={new Map()} />
      </SettingsDisplayMaskContext>
    );
    const user = userEvent.setup();
    const mounted = render(preview(false));
    await user.click(
      await screen.findByRole("button", { name: "Make this an Octant computer: devbox" }),
    );
    await chooseSelectFieldOption(
      user,
      await screen.findByRole("combobox", { name: "Listens on" }),
      "192.168.1.20 (private network)",
    );
    mounted.rerender(preview(true));
    expect(screen.getByRole("dialog", { name: "Make Server 1 an Octant computer" })).toBeVisible();
    expect(document.body.innerHTML).not.toMatch(
      /devbox|100\.101|192\.168|8443|Studio|loginctl|\/home\/build/,
    );
    expect(screen.queryByText("Install and join")).toBeNull();
    mounted.rerender(preview(false));
    await user.click(screen.getByRole("button", { name: "Install and join" }));
    expect(memberInstall).toHaveBeenCalledWith({
      kind: "confirm-member-install",
      planId: PLAN.planId,
      listenAddress: "192.168.1.20",
    });
    expect(screen.getByText("PrivateRelay refused.")).toBeVisible();
    mounted.rerender(preview(true));
    expect(screen.getByText("Failed")).toBeVisible();
    expect(document.body.innerHTML).not.toMatch(/PrivateRelay|devbox/);
  });

  it("states that a standalone installation needs separate pairing and never asks for a join", async () => {
    const { user, memberInstall } = setup((command) =>
      command.kind === "prepare-member-install"
        ? { kind: "member-install-plan", plan: { ...PLAN, joins: { kind: "direct" } } }
        : {
            kind: "member-install-progress",
            progress: progress("installed", [{ step: "identify", state: "succeeded" }]),
          },
    );
    await user.click(await screen.findByRole("button", { name: "Install and verify" }));
    expect(await screen.findByText(/Pair directly/i)).toBeVisible();
    expect(screen.queryByText(/your hub/i)).toBeNull();
    expect(memberInstall).toHaveBeenCalledTimes(2);
  });
  it("states what Octant read and will do before anything runs, then shows each step's outcome", async () => {
    const running = progress("running", [
      { step: "copy", state: "running" },
      { step: "verify", state: "waiting" },
      { step: "install", state: "waiting" },
      { step: "start", state: "waiting" },
      { step: "listen", state: "waiting" },
      { step: "join", state: "waiting" },
    ]);
    const finished = progress("failed", [
      { step: "copy", state: "succeeded" },
      { step: "verify", state: "succeeded" },
      { step: "install", state: "succeeded" },
      { step: "start", state: "succeeded" },
      {
        step: "listen",
        state: "failed",
        message: "100.101.102.103 is not an address of this computer.",
      },
      { step: "join", state: "not-run" },
    ]);
    const { memberInstall, user } = setup((command) =>
      command.kind === "prepare-member-install"
        ? { kind: "member-install-plan", plan: PLAN }
        : command.kind === "confirm-member-install"
          ? { kind: "member-install-progress", progress: running }
          : { kind: "member-install-progress", progress: finished },
    );

    const facts = await screen.findByLabelText("What Octant will do");
    const text = facts.textContent ?? "";
    expect(text).toContain("build@devbox");
    expect(text).toContain("Linux x86_64");
    expect(text).toContain("uname -sm");
    expect(text).toContain("Version 1.2.3 from the stable release");
    expect(text).toContain("release signature and every file's digest were checked");
    expect(text).toContain("/home/build/.local/state/octant/install");
    expect(text).toContain("never uses sudo");
    expect(text).toContain("A user service of build");
    expect(within(facts).getByText("sudo loginctl enable-linger build")).toBeTruthy();
    expect(text).toContain("Port 8443");
    expect(text).toContain("Your hub, Studio");
    expect(text).toContain("comparison code devbox shows matches");
    expect(screen.getByRole("combobox", { name: "Listens on" }).textContent).toContain(
      "100.101.102.103 (Tailscale)",
    );
    // Reading the plan ran nothing on the server.
    expect(memberInstall.mock.calls.map(([command]) => command.kind)).toEqual([
      "prepare-member-install",
    ]);

    await user.click(screen.getByRole("button", { name: "Install and join" }));
    expect(memberInstall).toHaveBeenCalledWith({
      kind: "confirm-member-install",
      planId: PLAN.planId,
      listenAddress: "100.101.102.103",
    });
    const steps = await screen.findByRole("list", { name: "Steps" });
    expect(
      within(steps)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Copy the buildRunning…",
      "Verify it on the serverWaiting",
      "InstallWaiting",
      "Start the serviceWaiting",
      "Turn on remote accessWaiting",
      "Join the hubWaiting",
    ]);
    expect(
      await screen.findByText("Nothing ran after the step that failed.", {}, { timeout: 3_000 }),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("list", { name: "Steps" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Copy the buildDone",
      "Verify it on the serverDone",
      "InstallDone",
      "Start the serviceDone",
      "Turn on remote accessFailed100.101.102.103 is not an address of this computer.",
      "Join the hubNot run",
    ]);
  });

  it("downloads the build when none is on this computer, shows downloading, verifying and ready, then states the plan", async () => {
    const download = {
      downloadId: "3d2c1b0a-0000-4000-8000-000000000001",
      target: "linux-x64",
      ring: "candidate",
    } as Extract<MemberInstallResult, { kind: "member-build-download" }>["download"];
    const reads = [
      { ...download, state: "verifying", version: "1.2.3" },
      { ...download, state: "ready", version: "1.2.3" },
    ] as const;
    vi.useFakeTimers();
    try {
      let prepares = 0;
      let read = 0;
      const { memberInstall } = await act(async () =>
        setup((command) => {
          if (command.kind === "prepare-member-install") {
            prepares += 1;
            return prepares === 1
              ? { kind: "member-build-download", download: { ...download, state: "downloading" } }
              : { kind: "member-install-plan", plan: PLAN };
          }
          const next = reads[Math.min(read, reads.length - 1)];
          read += 1;
          return { kind: "member-build-download", download: { ...download, ...next } };
        }),
      );

      const stages = screen.getByRole("list", { name: "Download" });
      expect(
        within(stages)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual([
        "Download Octant for linux-x64 from the candidate releaseRunning…",
        "Verify the release's signed listing, the digest and the build's signatureWaiting",
        "ReadyWaiting",
      ]);
      await act(async () => vi.advanceTimersByTimeAsync(1_000));
      expect(
        screen.getByText("Download Octant 1.2.3 for linux-x64 from the candidate release"),
      ).toBeTruthy();
      expect(
        screen
          .getByText("Verify the release's signed listing, the digest and the build's signature")
          .closest("li"),
      ).toHaveTextContent("Running…");
      await act(async () => vi.advanceTimersByTimeAsync(1_000));
      expect(screen.getByLabelText("What Octant will do")).toBeVisible();
      expect(memberInstall.mock.calls.map(([command]) => command.kind)).toEqual([
        "prepare-member-install",
        "read-member-build-download",
        "read-member-build-download",
        "prepare-member-install",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("closing the sheet ends its prepare request and stops reading the build it was downloading", async () => {
    const download = {
      downloadId: "3d2c1b0a-0000-4000-8000-000000000004",
      target: "linux-x64",
      ring: "candidate",
      state: "downloading",
    } as Extract<MemberInstallResult, { kind: "member-build-download" }>["download"];
    const signals: AbortSignal[] = [];
    const memberInstall = vi.fn(
      async (command: MemberInstallCommand, signal?: AbortSignal): Promise<MemberInstallResult> => {
        if (signal !== undefined) signals.push(signal);
        return { kind: "member-build-download", download };
      },
    );
    const sheet = (
      <MemberInstallSheet
        client={{ memberInstall }}
        onClose={() => {}}
        onOpenPrivateNetworkGuide={() => {}}
        server={SERVER}
      />
    );
    // Dismissed before the host answered: its prepare request is aborted.
    const early = render(sheet);
    early.unmount();
    expect(signals[0]?.aborted).toBe(true);

    // Dismissed while the build downloads: the host hears that this sheet left.
    const late = render(sheet);
    await screen.findByRole("list", { name: "Download" });
    late.unmount();
    expect(memberInstall.mock.calls.map(([command]) => command)).toContainEqual({
      kind: "leave-member-build-download",
      downloadId: download.downloadId,
    });
  });

  it("keeps reading its download when Settings re-renders the open sheet with a new client", async () => {
    const download = {
      downloadId: "3d2c1b0a-0000-4000-8000-000000000005",
      target: "linux-x64",
      ring: "candidate",
      state: "downloading",
    } as Extract<MemberInstallResult, { kind: "member-build-download" }>["download"];
    const memberInstall = vi.fn(
      async (_command: MemberInstallCommand): Promise<MemberInstallResult> => ({
        kind: "member-build-download",
        download,
      }),
    );
    const sheet = () => (
      <MemberInstallSheet
        client={{ memberInstall }}
        onClose={() => {}}
        onOpenPrivateNetworkGuide={() => {}}
        server={SERVER}
      />
    );
    const view = render(sheet());
    await screen.findByRole("list", { name: "Download" });
    view.rerender(sheet());
    view.rerender(sheet());
    expect(memberInstall.mock.calls.map(([command]) => command.kind)).not.toContain(
      "leave-member-build-download",
    );
    view.unmount();
    expect(
      memberInstall.mock.calls.filter(
        ([command]) => command.kind === "leave-member-build-download",
      ),
    ).toHaveLength(1);
  });

  it("keeps reading a download after one read fails, then states the plan", async () => {
    const download = {
      downloadId: "3d2c1b0a-0000-4000-8000-000000000003",
      target: "linux-x64",
      ring: "candidate",
    } as Extract<MemberInstallResult, { kind: "member-build-download" }>["download"];
    let prepares = 0;
    let reads = 0;
    const { memberInstall } = setup((command) => {
      if (command.kind === "prepare-member-install") {
        prepares += 1;
        return prepares === 1
          ? { kind: "member-build-download", download: { ...download, state: "downloading" } }
          : { kind: "member-install-plan", plan: PLAN };
      }
      reads += 1;
      if (reads === 1) throw new Error("connection lost");
      return {
        kind: "member-build-download",
        download: { ...download, state: "ready", version: "1.2.3" },
      };
    });
    expect(
      await screen.findByLabelText("What Octant will do", {}, { timeout: 4_000 }),
    ).toBeTruthy();
    expect(reads).toBe(2);
    expect(memberInstall.mock.calls.at(-1)?.[0].kind).toBe("prepare-member-install");
  });

  it("says where to place a build when the download is refused", async () => {
    setup(() => ({
      kind: "member-build-download",
      download: {
        downloadId: "3d2c1b0a-0000-4000-8000-000000000002",
        target: "linux-x64",
        ring: "candidate",
        state: "refused",
        refusal: "unreachable",
        message:
          "No signed Octant build for linux-x64 is on this computer, and the candidate release could not be reached or lists none. Put octant-<version>-linux-x64.tar.gz from Octant's release in /data/headless-builds, then try again.",
      } as Extract<MemberInstallResult, { kind: "member-build-download" }>["download"],
    }));
    expect(await screen.findByText(/in \/data\/headless-builds, then try again/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Install and join" })).toBeNull();
  });

  it("keeps showing progress after a progress read fails once", async () => {
    const steps: MemberInstallProgress["steps"] = [
      { step: "copy", state: "succeeded" },
      { step: "verify", state: "succeeded" },
      { step: "install", state: "succeeded" },
      { step: "start", state: "succeeded" },
      { step: "listen", state: "failed", message: "Port taken." },
      { step: "join", state: "not-run" },
    ];
    let reads = 0;
    const memberInstall = vi.fn(async (command: MemberInstallCommand) => {
      if (command.kind === "prepare-member-install") {
        return { kind: "member-install-plan", plan: PLAN } as MemberInstallResult;
      }
      if (command.kind === "confirm-member-install") {
        return {
          kind: "member-install-progress",
          progress: progress("running", [{ step: "copy", state: "running" }]),
        } as MemberInstallResult;
      }
      reads += 1;
      if (reads === 1) throw new Error("connection lost");
      return {
        kind: "member-install-progress",
        progress: progress("failed", steps),
      } as MemberInstallResult;
    });
    const user = userEvent.setup();
    render(
      <MemberInstallSheet
        client={{ memberInstall }}
        onClose={() => {}}
        onOpenPrivateNetworkGuide={() => {}}
        server={SERVER}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Install and join" }));
    expect(
      await screen.findByText("Nothing ran after the step that failed.", {}, { timeout: 4_000 }),
    ).toBeTruthy();
    expect(reads).toBe(2);
  });

  it("stops reading progress once the host no longer accepts this window", async () => {
    const memberInstall = vi.fn(async (command: MemberInstallCommand) => {
      if (command.kind === "prepare-member-install") {
        return { kind: "member-install-plan", plan: PLAN } as MemberInstallResult;
      }
      if (command.kind === "confirm-member-install") {
        return {
          kind: "member-install-progress",
          progress: progress("running", [{ step: "copy", state: "running" }]),
        } as MemberInstallResult;
      }
      throw new ShieldServersClientFailure("Unauthorized", 401);
    });
    const user = userEvent.setup();
    render(
      <MemberInstallSheet
        client={{ memberInstall }}
        onClose={() => {}}
        onOpenPrivateNetworkGuide={() => {}}
        server={SERVER}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Install and join" }));
    expect(
      await screen.findByText(/no longer accepts this window/, {}, { timeout: 4_000 }),
    ).toBeTruthy();
    await new Promise((done) => setTimeout(done, 1_500));
    expect(memberInstall.mock.calls.filter(([c]) => c.kind === "read-member-install")).toHaveLength(
      1,
    );
  });

  it("refuses a server with no private address and links the private network guide", async () => {
    const { onOpenPrivateNetworkGuide, user } = setup(() => ({
      kind: "member-install-refused",
      reason: "no-private-address",
      message:
        "devbox has no Tailscale or private network address, and Octant listens only on one. Connect devbox to Tailscale or your local network (see the private network guide), then try again.",
    }));
    expect(await screen.findByText(/Connect devbox to Tailscale/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Install and join" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open the private network guide" }));
    expect(onOpenPrivateNetworkGuide).toHaveBeenCalledTimes(1);
  });

  it("is offered on a registered server's row and opens the sheet for that server", async () => {
    const memberInstall = vi.fn(
      async (_command: MemberInstallCommand): Promise<MemberInstallResult> => ({
        kind: "member-install-plan",
        plan: PLAN,
      }),
    );
    const user = userEvent.setup();
    render(
      <ShieldServersSettings
        client={{
          read: async () => ({ servers: [SERVER], sshAgent: "available" }),
          command: async () => ({
            kind: "shield-servers-refused",
            reason: "unavailable",
            message: "",
          }),
          memberInstall,
        }}
        projectNames={new Map()}
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: "Make this an Octant computer: devbox" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Make devbox an Octant computer" }),
    ).toBeTruthy();
    expect(memberInstall).toHaveBeenCalledWith(
      { kind: "prepare-member-install", serverId: SERVER.serverId },
      expect.any(AbortSignal),
    );
  });
});
