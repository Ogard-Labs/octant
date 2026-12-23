import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type {
  HostBackupOutcome,
  HostControlStatus,
  HostLifecycleAction,
  HostLifecycleOutcome,
  HostRestoreOutcome,
} from "@octant/contracts/host-control";
import type { PurgeThreadsOutcome } from "@octant/contracts/thread-retention";
import { localHostDisplayName } from "@octant/client-runtime";
import type { HostControlClient } from "@octant/client-runtime/host-control-client";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import {
  capabilityLabel,
  HostDataSettingsSection,
  HostSettingsSection,
} from "./HostSettingsSection";
import { composerThreadDrafts } from "../composer/composerThreadDraftStore";
import { CodeDebugWindowState, codeDebugThreadKey } from "../debug/codeDebugWindowState";
import { CodeDebugWindowStoreContext } from "../debug/CodeDebugWindowProvider";
import { decodeCodeProjectFilePath } from "@octant/contracts/code";

const serviceStatus: HostControlStatus = {
  identity: { hostId: "host-1", instanceId: "instance-1", serviceMode: "service" },
  versions: { server: "1.2.3", wire: "9" },
  policy: { kind: "known", enabled: true, updatedAt: "2026-08-11T12:00:00.000Z" },
  readiness: {
    store: { state: "ready", integrity: "verified" },
    replay: { journalHead: 42, projections: 42 },
    clientsConnected: 2,
    uptimeSeconds: 3_723,
  },
  capabilities: ["local-loopback", "provider:mistral-vibe"],
  work: { active: 1, attentionRequired: false },
  lifecycle: {
    stop: { kind: "available" },
    restart: { kind: "available" },
    enable: { kind: "available" },
    disable: { kind: "available" },
  },
};

const foregroundStatus: HostControlStatus = {
  ...serviceStatus,
  identity: { ...serviceStatus.identity, serviceMode: "foreground" },
  policy: { kind: "unavailable", reason: "The service policy could not be read." },
  lifecycle: {
    stop: { kind: "available" },
    restart: {
      kind: "unavailable",
      reason: "No service manager restarts this foreground run; stop it and start it again.",
    },
    enable: { kind: "unavailable", reason: "The service policy could not be read." },
    disable: { kind: "unavailable", reason: "The service policy could not be read." },
  },
};

interface ClientOverrides {
  readonly status?: () => Promise<HostControlStatus>;
  readonly lifecycle?: (action: HostLifecycleAction) => Promise<HostLifecycleOutcome>;
  readonly backup?: (label?: string) => Promise<HostBackupOutcome>;
  readonly restore?: () => Promise<HostRestoreOutcome>;
  readonly purgeThreads?: () => Promise<PurgeThreadsOutcome>;
  readonly setMemoryLimits?: HostControlClient["setMemoryLimits"];
  readonly exportHost?: HostControlClient["exportHost"];
  readonly setThreadRetention?: HostControlClient["setThreadRetention"];
}

function makeClient(overrides: ClientOverrides = {}): HostControlClient {
  return {
    status: overrides.status ?? (async () => serviceStatus),
    lifecycle:
      overrides.lifecycle ??
      (async (action) => ({ kind: "accepted", action, message: "Accepted." })),
    backup:
      overrides.backup ??
      (async () => ({
        kind: "created",
        label: "manual",
        migrationVersion: 4,
        journalHead: 42,
        byteLength: 2_048,
      })),
    restore:
      overrides.restore ??
      (async () => ({
        kind: "refused-online",
        guidance: "Stop the Octant host, then run the offline restore command with --confirm.",
      })),
    readWebSearch: async () => ({
      settings: { policy: "any", backends: [] },
      source: "saved",
      states: [],
    }),
    setWebSearch: async () => ({ kind: "refused", code: "unauthorized", message: "Not here." }),
    setWebSearchKey: async () => ({ kind: "refused", code: "unauthorized", message: "Not here." }),
    readDataMap: async () => ({
      host: {
        hostId: "host-1",
        displayName: localHostDisplayName(),
        kind: "headless",
        serviceMode: "service",
        journal: { kind: "unknown" },
        projections: { kind: "unknown" },
        artifacts: [],
        caches: [],
        credentials: { kind: "unknown" },
        outbound: [],
      },
      projects: { kind: "unknown" },
      related: [
        {
          kind: "thread-retention" as const,
          settings: { section: "data" as const, setting: "thread-retention" },
        },
      ],
    }),
    setMemoryLimits:
      overrides.setMemoryLimits ??
      (async (request) => ({ kind: "saved", limits: request.limits as never })),
    readThreadRetention: async () => ({ windows: [], tombstones: [] }),
    // The host answers with its saved windows, the one just set among them.
    setThreadRetention:
      overrides.setThreadRetention ??
      (async (request) => ({
        windows: [
          {
            scope: request.scope,
            window: request.window,
            updatedAt: "2026-08-19T12:00:00.000Z" as never,
            version: 1 as never,
          },
        ],
        tombstones: [],
      })),
    purgeThreads:
      overrides.purgeThreads ??
      (async () => ({
        operation: "purge-threads",
        scope: { kind: "host" },
        purged: [],
        alreadyPurged: [],
        retained: [],
        delinked: [],
        deleted: [],
        occurredAt: "2026-08-19T12:00:00.000Z" as never,
      })),
    exportHost:
      overrides.exportHost ?? (async () => ({ kind: "refused", reason: "local-owner-only" })),
  };
}

describe("HostSettingsSection", () => {
  it("shows the memory level, the last relief, and an unexpected stop under Readiness", async () => {
    const withMemory: HostControlStatus = {
      ...serviceStatus,
      memory: {
        pressure: "elevated",
        processMegabytes: 2_300,
        limits: { kind: "automatic" },
        effectiveLimits: { pressuredMegabytes: 2_048, criticalMegabytes: 4_096 },
        lastRelief: {
          at: "2026-10-31T10:00:00.000Z",
          pressure: "elevated",
          source: "system",
          idleProviderRuntimesStopped: 1,
          idleSessionsReleased: 0,
          cachesTrimmed: true,
          activeTurnsKept: 2,
        },
        previousStop: {
          lastSeenAt: "2026-10-31T09:00:00.000Z",
          pressure: "critical",
          processMegabytes: 4_100,
        },
      },
    };
    render(
      <HostSettingsSection
        client={makeClient({ status: async () => withMemory })}
        view="diagnostics"
      />,
    );
    expect(await screen.findByText("Low, Octant using 2300 MB")).toBeTruthy();
    expect(
      screen.getByText(
        /stopped 1 idle provider process, released 0 paused sessions, 2 running turns kept going/,
      ),
    ).toBeTruthy();
    expect(screen.getByText("Last unexpected stop")).toBeTruthy();
  });

  it("saves custom memory limits from the Memory section and reads the status back", async () => {
    const memory = {
      pressure: "normal" as const,
      processMegabytes: 600,
      limits: { kind: "automatic" as const },
      effectiveLimits: { pressuredMegabytes: 2_048, criticalMegabytes: 4_096 },
    };
    let saved: HostControlStatus["memory"] = memory;
    const status = vi.fn(async () => ({ ...serviceStatus, memory: saved }));
    const setMemoryLimits = vi.fn<HostControlClient["setMemoryLimits"]>(async (request) => {
      saved = {
        ...memory,
        limits: request.limits as never,
        effectiveLimits: { pressuredMegabytes: 3_072, criticalMegabytes: 6_144 },
      };
      return { kind: "saved", limits: request.limits as never };
    });
    const user = userEvent.setup();
    render(<HostSettingsSection client={makeClient({ status, setMemoryLimits })} />);
    expect(
      await screen.findByText(/Automatic\. On this Mac Octant treats 2 GB as low and 4 GB/),
    ).toBeVisible();

    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Memory limits" }),
      "Custom",
    );
    const low = screen.getByLabelText("Low at");
    const veryLow = screen.getByLabelText("Very low at");
    await user.clear(low);
    await user.type(low, "3");
    await user.clear(veryLow);
    await user.type(veryLow, "6");
    await user.click(screen.getByRole("button", { name: "Save memory limits" }));

    await waitFor(() =>
      expect(setMemoryLimits).toHaveBeenCalledWith({
        limits: { kind: "custom", pressuredGb: 3, criticalGb: 6 },
      }),
    );
    expect(await screen.findByText("Memory limits saved.")).toBeVisible();
    expect(
      await screen.findByText("Custom. Octant treats 3 GB as low and 6 GB as very low."),
    ).toBeVisible();
    expect(status.mock.calls.length).toBeGreaterThan(1);
  });

  it("leaves the memory rows out when the host reports none", async () => {
    render(<HostSettingsSection client={makeClient()} view="diagnostics" />);
    await screen.findByText("Readiness");
    expect(screen.queryByText("Memory")).toBeNull();
  });

  it("keeps host controls on screen when refreshing status fails", async () => {
    const pending = Promise.withResolvers<HostControlStatus>();
    const status = vi
      .fn()
      .mockResolvedValueOnce(serviceStatus)
      .mockReturnValueOnce(pending.promise);
    render(<HostSettingsSection client={makeClient({ status })} />);
    const stop = await screen.findByRole("button", { name: "Stop service" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
    await act(async () => pending.reject(new Error("Host status could not be refreshed.")));
    expect(screen.getByRole("button", { name: "Stop service" })).toBe(stop);
    expect(screen.getByText("Managed service")).toBeInTheDocument();
    expect(await screen.findByText("Host status could not be refreshed.")).toBeVisible();
  });

  it("keeps layout resets and diagnostics reachable while the host is unreachable", async () => {
    render(
      <HostSettingsSection
        client={makeClient({
          status: async () => {
            throw new Error("The host control service is unreachable.");
          },
        })}
        maintenance={<button type="button">Reset pane layout</button>}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("unreachable");
    expect(screen.getByRole("button", { name: "Reset pane layout" })).toBeVisible();
  });

  it("keeps layout resets and diagnostics reachable while host status is still loading", () => {
    render(
      <HostSettingsSection
        client={makeClient({ status: () => new Promise<HostControlStatus>(() => undefined) })}
        maintenance={<button type="button">Reset pane layout</button>}
      />,
    );
    expect(screen.getByText("Loading status…")).toBeVisible();
    expect(screen.getByRole("button", { name: "Reset pane layout" })).toBeVisible();
  });

  it("opens on Computer resources and keeps them while the host loads, answers, or cannot be reached", async () => {
    const resources = <button type="button">Pause new work</button>;
    // The first thing drawn, after the slot a refresh failure is announced in.
    const first = () => document.querySelector("#settings-host > :not(.settings-feedback-slot)");
    const loading = render(
      <HostSettingsSection
        client={makeClient({ status: () => new Promise<HostControlStatus>(() => undefined) })}
        resources={resources}
      />,
    );
    expect(first()).toHaveTextContent("Pause new work");
    loading.unmount();
    const unreachable = render(
      <HostSettingsSection
        client={makeClient({
          status: async () => {
            throw new Error("The host control service is unreachable.");
          },
        })}
        resources={resources}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("unreachable");
    expect(first()).toHaveTextContent("Pause new work");
    unreachable.unmount();
    render(<HostSettingsSection client={makeClient()} resources={resources} />);
    expect(await screen.findByRole("heading", { name: "Service" })).toBeVisible();
    expect(first()).toHaveTextContent("Pause new work");
  });

  it("lands a link to thread retention on the retention controls", async () => {
    render(<HostDataSettingsSection client={makeClient()} focusedSetting="thread-retention" />);
    const retention = await screen.findByRole("region", { name: "Thread retention" });
    await waitFor(() => expect(retention).toContainElement(document.activeElement as HTMLElement));
  });

  it("shows the data inventory openly on Data & privacy, beside retention and backup", async () => {
    render(<HostDataSettingsSection client={makeClient()} />);
    expect(await screen.findByRole("region", { name: "Thread retention" })).toHaveClass(
      "settings-card-section--open",
    );
    // Where each file lives is on Diagnostics, not between backup and retention.
    expect(screen.queryByText("Data map")).toBeNull();
    expect(screen.getByRole("button", { name: "Create backup" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Restore from backup" })).toBeVisible();
  });

  it("says what this computer is and does, and keeps its ids and readiness for Diagnostics", async () => {
    render(<HostSettingsSection client={makeClient()} />);

    expect(await screen.findByText("Managed service")).toBeInTheDocument();
    const startup = screen.getByText(/^On since /);
    expect(startup).toBeInTheDocument();
    // The host's ISO timestamp is said as the app's short date, not printed raw.
    expect(startup).not.toHaveTextContent("2026-08-11T12:00:00.000Z");
    const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
    expect(startup).toHaveTextContent(
      `On since ${shortDate.format(new Date("2026-08-11T12:00:00.000Z"))}.`,
    );
    expect(startup).not.toHaveTextContent(/2026/);
    expect(screen.getByText("1.2.3")).toBeInTheDocument();
    expect(screen.queryByText("host-1")).toBeNull();
    expect(screen.queryByText("instance-1")).toBeNull();
    expect(screen.queryByText("Wire version")).toBeNull();
    expect(screen.queryByText("Local loopback")).toBeNull();
    expect(screen.getByRole("region", { name: "Service" })).toHaveClass(
      "settings-card-section--open",
    );
  });

  it("puts the ids, wire version, readiness and capabilities on Diagnostics, in words", async () => {
    render(<HostSettingsSection client={makeClient()} view="diagnostics" />);

    expect(await screen.findByText("host-1")).toBeInTheDocument();
    expect(screen.getByText("instance-1")).toBeInTheDocument();
    expect(screen.getByText("1.2.3")).toBeInTheDocument();
    expect(screen.getByText("9")).toBeInTheDocument();
    expect(screen.getByText(/verified/)).toBeInTheDocument();
    expect(screen.getByText("42 recorded, 42 applied")).toBeInTheDocument();
    expect(screen.queryByText(/journal \/ projections/)).toBeNull();
    expect(screen.getByText("Local loopback")).toBeInTheDocument();
    expect(screen.getByText("Provider: Mistral Vibe")).toBeInTheDocument();
    expect(screen.getByText("Local loopback")).toHaveAttribute("title", "local-loopback");
    expect(screen.queryByRole("button", { name: "Stop service" })).toBeNull();
    expect(screen.getByRole("region", { name: "Readiness" })).toHaveClass(
      "settings-card-section--open",
    );
  });

  it("names platform capabilities in words, and an unknown one by words made from its id", () => {
    expect(capabilityLabel("platform:process-inspection")).toBe("Process inspection");
    expect(capabilityLabel("platform:secret-store")).toBe("Secret store");
    expect(capabilityLabel("platform:service-manager")).toBe("Service manager");
    expect(capabilityLabel("platform:systemd-user-units")).toBe("Systemd user units");
    expect(capabilityLabel("provider:mistral-vibe")).toBe("Provider: Mistral Vibe");
    expect(capabilityLabel("relay:remote-relay")).toBe("Remote relay");
  });

  it("keeps the section navigable by headings for assistive technology", async () => {
    const computer = render(<HostSettingsSection client={makeClient()} />);
    await screen.findByText("Managed service");

    const headings = screen.getAllByRole("heading").map((h) => h.textContent);
    expect(headings).toEqual(expect.arrayContaining(["Service", "Service policy", "Lifecycle"]));
    expect(headings).not.toContain("Backup");
    computer.unmount();

    render(<HostSettingsSection client={makeClient()} view="diagnostics" />);
    await screen.findByText("host-1");
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(
      expect.arrayContaining(["Versions and ids", "Readiness", "Capabilities"]),
    );

    render(<HostDataSettingsSection client={makeClient()} />);
    await screen.findByText("Thread retention");
    const dataHeadings = screen.getAllByRole("heading").map((h) => h.textContent);
    expect(dataHeadings).toEqual(expect.arrayContaining(["Your data", "Thread retention"]));
    // Backup, restore and the export are rows of Your data, not sections of one row each.
    expect(dataHeadings).not.toContain("Backup");
    expect(dataHeadings).not.toContain("Export my data");
  });

  it("shows an honest unavailable state and recovers through the retry control", async () => {
    let failures = 1;
    const status = vi.fn(async () => {
      if (failures > 0) {
        failures -= 1;
        throw new Error("The host control service is unreachable.");
      }
      return serviceStatus;
    });
    render(<HostSettingsSection client={makeClient({ status })} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The host control service is unreachable.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Managed service")).toBeInTheDocument();
  });

  it("disables unavailable lifecycle controls and shows the reason", async () => {
    render(<HostSettingsSection client={makeClient({ status: async () => foregroundStatus })} />);

    await screen.findByText("Foreground run");
    expect(screen.getByRole("button", { name: "Restart service" })).toBeDisabled();
    expect(
      screen
        .getByText(/No service manager restarts this foreground run; stop it and start it again\./)
        .closest("#host-lifecycle-description"),
    ).not.toBeNull();
    expect(screen.getByText(/The service policy could not be read/)).toBeInTheDocument();
  });

  it("offers only the declared thread retention scopes and thread types", async () => {
    const user = userEvent.setup();
    render(<HostDataSettingsSection client={makeClient()} />);
    await screen.findByText("Thread retention");

    const scope = screen.getByLabelText("Scope");
    expect(scope).toHaveTextContent("This computer");
    await user.click(scope);
    expect(await screen.findAllByRole("option")).toHaveLength(3);
    expect(screen.getByRole("option", { name: "This computer" })).toBeVisible();
    expect(screen.getByRole("option", { name: "One Project" })).toBeVisible();
    expect(screen.getByRole("option", { name: "One thread" })).toBeVisible();
    await user.click(screen.getByRole("option", { name: "One thread" }));

    const mode = screen.getByLabelText("Thread type");
    expect(mode).toHaveTextContent("Text conversations");
    await user.click(mode);
    expect(await screen.findAllByRole("option")).toHaveLength(3);
    expect(screen.getByRole("option", { name: "Text conversations" })).toBeVisible();
    expect(screen.getByRole("option", { name: "Older folder threads" })).toBeVisible();
    expect(screen.getByRole("option", { name: "General threads" })).toBeVisible();
    await user.click(screen.getByRole("option", { name: "Text conversations" }));

    // The window applies to a chosen target, so it waits for one.
    expect(screen.getByLabelText("Retention window")).toBeDisabled();
    await chooseSelectFieldOption(user, scope, "This computer");
    const window = screen.getByLabelText("Retention window");
    await chooseSelectFieldOption(user, window, "7 days");
    expect(window).toHaveTextContent("7 days");
    await chooseSelectFieldOption(user, window, "30 days");
    expect(window).toHaveTextContent("30 days");
  });

  it("shows the window saved for the chosen scope, and can return it to forever", async () => {
    const user = userEvent.setup();
    const saved = {
      windows: [
        {
          scope: { kind: "host" as const },
          window: { kind: "duration-days" as const, days: 30 as never },
          updatedAt: "2026-08-19T12:00:00.000Z" as never,
          version: 1 as never,
        },
        {
          scope: { kind: "thread" as const, mode: "work" as const, threadId: "thread-1" as never },
          window: { kind: "duration-days" as const, days: 14 as never },
          updatedAt: "2026-08-19T12:00:00.000Z" as never,
          version: 1 as never,
        },
      ],
      tombstones: [],
    };
    const setThreadRetention = vi.fn<HostControlClient["setThreadRetention"]>(async () => ({
      windows: [],
      tombstones: [],
    }));
    render(
      <HostDataSettingsSection
        client={{
          ...makeClient({ setThreadRetention }),
          readThreadRetention: async () => saved,
        }}
        threads={[
          { id: "thread-1", title: "Dive plan", mode: "work" },
          { id: "thread-2", title: "Dive log", mode: "work" },
        ]}
      />,
    );
    await screen.findByText("Thread retention");
    const window = screen.getByLabelText("Retention window");
    await waitFor(() => expect(window).toHaveTextContent("30 days"));

    // A thread's own window is shown, also at a length the list does not offer;
    // a thread without one shows no choice, so any choice is a change to save.
    await chooseSelectFieldOption(user, screen.getByLabelText("Scope"), "One thread");
    await chooseSelectFieldOption(
      user,
      screen.getByLabelText("Thread type"),
      "Older folder threads",
    );
    await user.click(screen.getByRole("button", { name: "Dive plan (Older folder threads)" }));
    expect(window).toHaveTextContent("14 days");
    await user.clear(screen.getByLabelText("Find a thread"));
    await user.click(screen.getByRole("button", { name: "Dive log (Older folder threads)" }));
    expect(window).toHaveTextContent("Not set");

    // Back on this computer the saved window can be cleared in one choice.
    await chooseSelectFieldOption(user, screen.getByLabelText("Scope"), "This computer");
    expect(window).toHaveTextContent("30 days");
    await chooseSelectFieldOption(user, window, "Keep forever");
    await waitFor(() =>
      expect(setThreadRetention).toHaveBeenCalledWith({
        scope: { kind: "host" },
        window: { kind: "forever" },
      }),
    );
    await waitFor(() => expect(window).toHaveTextContent("Keep forever"));
  });

  it("asks before it stops the service, and stops nothing when I cancel", async () => {
    const user = userEvent.setup();
    const lifecycle = vi.fn(
      async (action: HostLifecycleAction): Promise<HostLifecycleOutcome> => ({
        kind: "accepted",
        action,
        message: "Accepted.",
      }),
    );
    render(<HostSettingsSection client={makeClient({ lifecycle })} />);

    const stop = await screen.findByRole("button", { name: "Stop service" });
    expect(stop).toHaveAttribute("data-variant", "destructive");
    await user.click(stop);
    const dialog = screen.getByRole("dialog", { name: "Stop the background service?" });
    expect(dialog).toHaveTextContent(
      "Running work is interrupted until Octant starts again, and this window loses its connection.",
    );
    // The status counts open provider sessions, so no number of threads is claimed.
    expect(dialog.textContent).not.toMatch(/\d/u);

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(lifecycle).not.toHaveBeenCalled();
    await waitFor(() => expect(stop).toHaveFocus());
  });

  it("restarts the service without asking", async () => {
    const lifecycle = vi.fn(
      async (action: HostLifecycleAction): Promise<HostLifecycleOutcome> => ({
        kind: "accepted",
        action,
        message: "Restart requested.",
      }),
    );
    render(<HostSettingsSection client={makeClient({ lifecycle })} />);

    const restart = await screen.findByRole("button", { name: "Restart service" });
    expect(restart).toHaveAttribute("data-variant", "secondary");
    fireEvent.click(restart);
    expect(await screen.findByText("Restart requested.")).toBeInTheDocument();
    expect(lifecycle).toHaveBeenCalledExactlyOnceWith("restart");
  });

  it("sends a confirmed stop request and renders the accepted outcome", async () => {
    const lifecycle = vi.fn(
      async (action: HostLifecycleAction): Promise<HostLifecycleOutcome> => ({
        kind: "accepted",
        action,
        message: "The host is draining and will stop.",
      }),
    );
    render(<HostSettingsSection client={makeClient({ lifecycle })} />);

    await screen.findByText("Managed service");
    fireEvent.click(screen.getByRole("button", { name: "Stop service" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Stop service" }),
    );

    expect(await screen.findByText("The host is draining and will stop.")).toBeInTheDocument();
    expect(lifecycle).toHaveBeenCalledExactlyOnceWith("stop");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("renders a refused lifecycle outcome with its guidance instead of pretending success", async () => {
    const lifecycle = vi.fn(
      async (): Promise<HostLifecycleOutcome> => ({
        kind: "refused",
        action: "restart",
        code: "restart-unavailable",
        guidance: "Run octant server restart from a terminal on this host.",
      }),
    );
    render(<HostSettingsSection client={makeClient({ lifecycle })} />);

    await screen.findByText("Managed service");
    fireEvent.click(screen.getByRole("button", { name: "Restart service" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Run octant server restart from a terminal on this host.",
    );
  });

  it("disables automatic startup through the policy control and refreshes status", async () => {
    const lifecycle = vi.fn(
      async (action: HostLifecycleAction): Promise<HostLifecycleOutcome> => ({
        kind: "accepted",
        action,
        message: "Automatic startup is disabled; explicit foreground run remains available.",
      }),
    );
    const status = vi.fn(async () => serviceStatus);
    render(<HostSettingsSection client={makeClient({ lifecycle, status })} />);

    await screen.findByText("Managed service");
    fireEvent.click(screen.getByRole("button", { name: "Disable automatic startup" }));

    await waitFor(() => expect(lifecycle).toHaveBeenCalledWith("disable"));
    await waitFor(() => expect(status.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it("creates a backup with the entered label and shows the path-free receipt", async () => {
    const backup = vi.fn(
      async (label?: string): Promise<HostBackupOutcome> => ({
        kind: "created",
        label: label ?? "manual",
        migrationVersion: 4,
        journalHead: 42,
        byteLength: 2_048,
      }),
    );
    render(<HostDataSettingsSection client={makeClient({ backup })} />);

    await screen.findByLabelText("Backup label");
    fireEvent.change(screen.getByLabelText("Backup label"), {
      target: { value: "pre-upgrade" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create backup" }));

    await waitFor(() => {
      expect(screen.getByText(/Backup pre-upgrade created/)).toBeInTheDocument();
    });
    expect(screen.getByText(/journal head 42/)).toBeInTheDocument();
    expect(backup).toHaveBeenCalledWith("pre-upgrade");
  });

  it("says under the label field why a label cannot be used, and drops it once it can", async () => {
    const backup = vi.fn();
    render(<HostDataSettingsSection client={makeClient({ backup })} />);

    const label = await screen.findByLabelText("Backup label");
    // The field shows the form a label takes and underlines no word as misspelt.
    expect(label).toHaveAttribute("placeholder", "before-upgrade");
    expect(label).toHaveAttribute("spellcheck", "false");
    fireEvent.change(label, { target: { value: "Before Upgrade" } });
    expect(label).toHaveAttribute("aria-invalid", "true");
    expect(label).toHaveAccessibleDescription(/lowercase letters and digits/);
    expect(screen.getByRole("button", { name: "Create backup" })).toBeDisabled();

    fireEvent.change(label, { target: { value: "before-upgrade" } });
    expect(label).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByText(/lowercase letters and digits/)).toBeNull();
    expect(screen.getByRole("button", { name: "Create backup" })).toBeEnabled();
    expect(backup).not.toHaveBeenCalled();
  });

  it("reports a failed backup honestly", async () => {
    const backup = vi.fn(
      async (): Promise<HostBackupOutcome> => ({ kind: "failed", code: "backup-failed" }),
    );
    render(<HostDataSettingsSection client={makeClient({ backup })} />);

    await screen.findByLabelText("Backup label");
    fireEvent.click(screen.getByRole("button", { name: "Create backup" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The backup was not created");
  });

  it("shows the honest online-restore refusal with offline guidance", async () => {
    render(<HostDataSettingsSection client={makeClient()} />);

    await screen.findByLabelText("Backup label");
    fireEvent.click(screen.getByRole("button", { name: "Restore from backup" }));

    await waitFor(() => {
      expect(
        screen.getByText(
          "Stop the Octant host, then run the offline restore command with --confirm.",
        ),
      ).toBeInTheDocument();
    });
  });

  it("completes a full load, lifecycle, backup, and recovery walkthrough with zero console errors", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(
        <>
          <HostSettingsSection client={makeClient()} />
          <HostDataSettingsSection client={makeClient()} />
        </>,
      );
      await screen.findByText("Managed service");
      await screen.findByLabelText("Backup label");

      fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
      fireEvent.click(screen.getByRole("button", { name: "Restart service" }));
      await screen.findByText("Accepted.");
      fireEvent.click(screen.getByRole("button", { name: "Create backup" }));
      await screen.findByText(/Backup manual created/);
      fireEvent.click(screen.getByRole("button", { name: "Restore from backup" }));
      await screen.findByText(/offline restore command/);

      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("supports keyboard-only traversal through the lifecycle and recovery controls", async () => {
    const user = userEvent.setup();
    render(<HostSettingsSection client={makeClient()} />);
    await screen.findByText("Managed service");

    const refresh = screen.getByRole("button", { name: "Refresh status" });
    refresh.focus();
    expect(refresh).toHaveFocus();

    const expectedTabStops = ["Disable automatic startup", "Stop service", "Restart service"];
    for (const name of expectedTabStops) {
      await user.tab();
      expect(screen.getByRole("button", { name })).toHaveFocus();
    }

    render(<HostDataSettingsSection client={makeClient()} />);
    const backupLabel = await screen.findByLabelText("Backup label");
    backupLabel.focus();
    expect(backupLabel).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Create backup" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Restore from backup" })).toHaveFocus();

    await user.keyboard("{Enter}");
    await screen.findByText(/offline restore command/);
  });

  it("keeps every control keyboard-reachable as a native button or input", async () => {
    render(
      <>
        <HostSettingsSection client={makeClient()} />
        <HostDataSettingsSection client={makeClient()} />
      </>,
    );
    await screen.findByText("Managed service");
    await screen.findByLabelText("Backup label");

    for (const name of [
      "Refresh status",
      "Stop service",
      "Restart service",
      "Disable automatic startup",
      "Create backup",
      "Restore from backup",
    ]) {
      const control = screen.getByRole("button", { name });
      expect(control.tagName).toBe("BUTTON");
      expect(control).not.toHaveAttribute("tabindex", "-1");
    }
    expect(screen.getByLabelText("Backup label").tagName).toBe("INPUT");
  });

  it("shows the host's words when a purge stops, naming the file to repair", async () => {
    const user = userEvent.setup();
    const said =
      "Octant cannot read its delegation state at /Users/ada/Octant/hub/delegations.json, so it left the file as it is. Repair or restore that file, or move it aside to forget the remote helpers it records, then try again.";
    render(
      <HostDataSettingsSection
        client={makeClient({
          purgeThreads: async () => {
            throw new Error(said);
          },
        })}
      />,
    );
    await screen.findByText("Thread retention");
    await user.click(screen.getByRole("checkbox", { name: /permanently erases/i }));
    await user.click(screen.getByRole("button", { name: "Purge" }));
    expect(await screen.findByText(said)).toBeVisible();
    expect(screen.queryByText(/Purged \d+ thread/)).toBeNull();
  });

  it("removes this client's drafts for the threads a stopped purge already erased, and no other's", async () => {
    const user = userEvent.setup();
    const erased = "00000000-0000-4000-8000-000000000911";
    // Purged here once, then moved away and back: live again under its id.
    const returned = "00000000-0000-4000-8000-000000000912";
    const returnedTombstone = {
      mode: "chat" as const,
      threadId: returned as never,
      purgedAt: "2026-08-01T12:00:00.000Z" as never,
    };
    for (const threadId of [erased, returned]) {
      composerThreadDrafts.write("chat", threadId, {
        text: "draft",
        caretIndex: 0,
        stagedDropped: false,
      });
    }
    let stopped = false;
    render(
      <HostDataSettingsSection
        client={{
          ...makeClient({
            purgeThreads: async () => {
              stopped = true;
              throw new Error("The purge stopped before it finished.");
            },
          }),
          readThreadRetention: async () => ({
            windows: [],
            tombstones: stopped
              ? [
                  returnedTombstone,
                  {
                    mode: "chat",
                    threadId: erased as never,
                    purgedAt: "2026-08-19T12:00:00.000Z" as never,
                  },
                ]
              : [returnedTombstone],
          }),
        }}
      />,
    );
    await screen.findByText("Thread retention");
    await user.click(screen.getByRole("checkbox", { name: /permanently erases/i }));
    await user.click(screen.getByRole("button", { name: "Purge" }));
    expect(await screen.findByText("The purge stopped before it finished.")).toBeVisible();
    await waitFor(() => expect(composerThreadDrafts.read("chat", erased)).toBeUndefined());
    expect(composerThreadDrafts.read("chat", returned)).toBeDefined();
  });

  it("keeps a finished purge's report when the reload after it fails", async () => {
    const user = userEvent.setup();
    let reads = 0;
    render(
      <HostDataSettingsSection
        client={{
          ...makeClient(),
          readThreadRetention: async () => {
            reads += 1;
            if (reads > 1) throw new Error("The host control service is unreachable.");
            return { windows: [], tombstones: [] };
          },
        }}
      />,
    );
    await screen.findByText("Thread retention");
    await user.click(screen.getByRole("checkbox", { name: /permanently erases/i }));
    await user.click(screen.getByRole("button", { name: "Purge" }));
    expect(await screen.findByText(/Purged 0 threads/)).toBeVisible();
    await waitFor(() => expect(reads).toBe(2));
    expect(screen.queryByText("The host control service is unreachable.")).toBeNull();
  });

  it.each([
    ["chat", false],
    ["code", false],
    ["code", true],
  ] as const)(
    "removes the exact %s thread configuration, reporting local cleanup failure=%s",
    async (mode, failCleanup) => {
      const user = userEvent.setup();
      const threadId = "00000000-0000-4000-8000-000000000901";
      composerThreadDrafts.write(mode, threadId, {
        text: "do not keep",
        caretIndex: 0,
        stagedDropped: false,
      });
      const records = new Map<string, string>();
      let failRemoval = false;
      const storage: Storage = {
        get length() {
          return records.size;
        },
        key: (index) => [...records.keys()][index] ?? null,
        clear: () => records.clear(),
        getItem: (name) => records.get(name) ?? null,
        setItem: (name, value) => {
          records.set(name, value);
        },
        removeItem: (name) => {
          if (failRemoval) throw new Error("Storage unavailable");
          records.delete(name);
        },
      };
      const scope = {
        origin: "http://127.0.0.1:13773",
        windowId: "40000000-0000-4000-8000-000000000001",
        storage,
      };
      const breakpoints = new CodeDebugWindowState(scope);
      const key = codeDebugThreadKey(threadId, "30000000-0000-4000-8000-000000000001");
      const path = decodeCodeProjectFilePath("src/main.js");
      breakpoints.toggleBreakpoint(key, path, 3);
      failRemoval = failCleanup;
      render(
        <CodeDebugWindowStoreContext.Provider value={breakpoints}>
          <HostDataSettingsSection
            client={makeClient({
              purgeThreads: async () => ({
                operation: "purge-threads",
                scope: { kind: "thread", mode, threadId: threadId as never },
                purged: [{ mode, threadId: threadId as never }],
                alreadyPurged: [],
                retained: ["other-threads"],
                delinked: ["usage-records"],
                deleted: ["thread-journal"],
                occurredAt: "2026-08-19T12:00:00.000Z" as never,
              }),
            })}
          />
        </CodeDebugWindowStoreContext.Provider>,
      );
      await screen.findByText("Thread retention");
      // What a purge removes is the group's fold under the sentence the tick box agrees to.
      await user.click(screen.getByText("What a purge removes"));
      expect(screen.getByText(/initialized submodule commits inside them/i)).toBeVisible();
      await user.click(screen.getByRole("checkbox", { name: /permanently erases/i }));
      await user.click(screen.getByRole("button", { name: "Purge" }));
      expect(await screen.findByText(/Purged 1 thread/)).toBeInTheDocument();
      expect(composerThreadDrafts.read(mode, threadId)).toBeUndefined();
      expect(new CodeDebugWindowState(scope).read(key).breakpoints.get(path)).toEqual(
        mode === "code" ? undefined : [3],
      );
      if (failCleanup) {
        expect(
          await screen.findByText(/saved breakpoint settings could not be removed/),
        ).toBeVisible();
        expect(
          [...records.keys()].some((key) => key.startsWith("octant.debug.breakpoints.v1:")),
        ).toBe(true);
        failRemoval = false;
        await user.click(screen.getByRole("button", { name: "Retry breakpoint cleanup" }));
        expect(
          screen.queryByRole("button", { name: "Retry breakpoint cleanup" }),
        ).not.toBeInTheDocument();
        expect(
          [...records.keys()].some((key) => key.startsWith("octant.debug.breakpoints.v1:")),
        ).toBe(false);
      }
    },
  );

  it.each([
    {
      kept: {
        keptFiles: [{ folder: "/Users/a/Mirrors", path: "launch/plan.md" }],
        keptFileCount: 1,
      },
      says: "A file mirrored from a purged thread may still be at /Users/a/Mirrors/launch/plan.md. The folder it was mirrored to now opens through a link, so the purge did not delete through it. Check it before deleting anything: it may be a file of yours with the same name.",
    },
    {
      kept: {
        keptFiles: [
          { folder: "/Users/a/Mirrors", path: "plan.md" },
          { folder: "/Users/a/Mirrors", path: "plan.svg" },
        ],
        keptFileCount: 50,
      },
      says: "50 files mirrored from purged threads may still be on disk: /Users/a/Mirrors/plan.md, /Users/a/Mirrors/plan.svg, and 48 more. The folder they were mirrored to now opens through a link, so the purge did not delete through it. Check them before deleting anything: they may be files of yours with the same names.",
    },
    {
      kept: { keptFileCount: 3 },
      says: "3 files mirrored from purged threads may still be on disk. The folder they were mirrored to now opens through a link, so the purge did not delete through it. Check them before deleting anything: they may be files of yours with the same names.",
    },
  ])(
    "names the files a purge did not delete through a link, without calling them the mirror's: $says",
    async ({ kept, says }) => {
      const user = userEvent.setup();
      render(
        <HostDataSettingsSection
          client={makeClient({
            purgeThreads: async () => ({
              operation: "purge-threads",
              scope: { kind: "host" },
              purged: [],
              alreadyPurged: [],
              retained: ["other-threads"],
              delinked: [],
              deleted: [],
              ...(kept.keptFiles === undefined
                ? {}
                : {
                    keptFiles: kept.keptFiles.map((file) => ({
                      ...file,
                      reason: "mirror-folder-through-link" as const,
                    })),
                  }),
              keptFileCount: kept.keptFileCount,
              occurredAt: "2026-08-19T12:00:00.000Z" as never,
            }),
          })}
        />,
      );
      await screen.findByText("Thread retention");
      await user.click(screen.getByRole("checkbox", { name: /permanently erases/i }));
      await user.click(screen.getByRole("button", { name: "Purge" }));
      expect(await screen.findByText(/Purged 0 threads/)).toHaveTextContent(says);
    },
  );

  it("states an export refusal in words and sets a chosen thread's retention window on choice", async () => {
    const user = userEvent.setup();
    const setThreadRetention = vi.fn<HostControlClient["setThreadRetention"]>(async () => ({
      windows: [],
      tombstones: [],
    }));
    render(
      <HostDataSettingsSection
        client={makeClient({
          exportHost: async () => ({ kind: "refused", reason: "local-owner-only" }),
          setThreadRetention,
        })}
        threads={[
          { id: "thread-1", title: "Dive plan", mode: "work" },
          { id: "thread-2", title: "Dive notes", mode: "chat" },
        ]}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Export my data" }));
    expect(
      await screen.findByText("Only the person at this computer can export its data."),
    ).toBeInTheDocument();
    await user.click(screen.getByLabelText("Scope"));
    await user.click(await screen.findByRole("option", { name: "One thread" }));
    await user.click(screen.getByLabelText("Thread type"));
    await user.click(await screen.findByRole("option", { name: "Older folder threads" }));
    await user.type(screen.getByLabelText("Find a thread"), "dive");
    expect(screen.getByLabelText("Retention window")).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Dive plan (Older folder threads)" }));
    expect(screen.getByLabelText("Find a thread")).toHaveValue("Dive plan");
    expect(
      screen.queryByRole("button", { name: "Dive notes (Text conversations)" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByLabelText("Retention window"));
    await user.click(await screen.findByRole("option", { name: "30 days" }));
    await waitFor(() =>
      expect(setThreadRetention).toHaveBeenCalledWith({
        scope: { kind: "thread", mode: "work", threadId: "thread-1" },
        window: { kind: "duration-days", days: 30 },
      }),
    );
  });

  it("downloads the assembled payload and shows Saved after the click path", async () => {
    const user = userEvent.setup();
    const payload = '{"kind":"complete","threadCount":0}\n';
    const createObjectURL = vi.fn(() => "blob:host-export");
    const originalCreateObjectURL = URL.createObjectURL;
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: createObjectURL,
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        expect(this.download).toBe("octant-host-export.ndjson");
        expect(this.isConnected).toBe(true);
      });
    try {
      render(
        <HostDataSettingsSection
          client={makeClient({
            exportHost: async () => ({
              kind: "exported",
              payload,
              bundle: {
                octant: {
                  format: "octant.host-export/1",
                  hostId: "local" as never,
                  generatedAt: "2026-08-19T12:00:00.000Z" as never,
                  threadCount: 0,
                },
                threads: [],
                projects: [],
                projectMemory: [],
                canvases: [],
                settings: { chatEnabled: true, workEnabled: false, themeMode: "dark" },
                usage: [],
                retention: { windows: [], tombstones: [] },
                omissions: [
                  {
                    subject: "credentials",
                    reason: "Secrets, tokens, and credential material are unrepresentable.",
                  },
                ],
              },
            }),
          })}
        />,
      );
      await user.click(await screen.findByRole("button", { name: "Export my data" }));
      expect(createObjectURL).toHaveBeenCalledOnce();
      expect(click).toHaveBeenCalledOnce();
      expect(await screen.findByText("Saved octant-host-export.ndjson.")).toBeInTheDocument();
    } finally {
      click.mockRestore();
      Object.defineProperty(URL, "createObjectURL", {
        configurable: true,
        value: originalCreateObjectURL,
      });
    }
  });
});
