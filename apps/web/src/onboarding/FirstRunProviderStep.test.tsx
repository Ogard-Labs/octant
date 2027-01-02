import type {
  DiscoverySnapshot,
  ProviderInstance,
  ProviderInstanceId,
  ProviderObservedState,
} from "@octant/contracts";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HostPlatformContext } from "../platform";
import {
  FirstRunProviderStep,
  type FirstRunProviderStepProps,
  type FirstRunProviderSetup,
} from "./FirstRunProviderStep";
import { summarizeFirstRunReadiness } from "./firstRunReadinessModel";

const instanceId = "11111111-1111-4111-8111-111111111111" as ProviderInstanceId;
const instance = {
  id: instanceId,
  displayName: "Ollama",
  driverKind: "ollama",
  enabled: true,
  configuration: {},
} as unknown as ProviderInstance;

// A scan that ran to completion: only then may the surface claim the host has
// no provider on it.
const searchedThisMac = {
  scanning: false,
  snapshot: { status: "completed", candidates: [] } as unknown as DiscoverySnapshot,
} as const;

function mount(overrides: Partial<FirstRunProviderStepProps> = {}) {
  const props: FirstRunProviderStepProps = {
    readiness: summarizeFirstRunReadiness({
      providerStatus: "ready",
      instances: [instance],
      observedByInstance: new Map(),
      discovery: searchedThisMac,
    }),
    onOpenProviderSettings: vi.fn(),
    onRescan: vi.fn(),
    scanning: false,
    ...overrides,
  };
  render(<FirstRunProviderStep {...props} />);
  return props;
}

const AT = "2026-08-15T10:00:00.000Z";

/** A command-line provider as the host records one, found or not by the scan. */
function cli(index: number, displayName: string, enabled: boolean): ProviderInstance {
  return {
    id: `00000000-0000-4000-8000-0000000000${String(index).padStart(2, "0")}` as ProviderInstanceId,
    displayName,
    driverKind: `driver-${String(index)}`,
    enabled,
    configuration: { binaryPath: `/opt/bin/tool-${String(index)}` },
  } as unknown as ProviderInstance;
}

function readyObservation(provider: ProviderInstance) {
  return {
    instanceId: provider.id,
    readiness: "ready",
    processState: "running",
    models: [{ id: "model", displayName: "Model" }],
    capabilities: {},
    observedAt: AT,
  } as unknown as ProviderObservedState;
}

/** A finished scan that searched every provider's folder and found the named ones. */
function readinessFor(
  instances: ReadonlyArray<ProviderInstance>,
  found: ReadonlyArray<ProviderInstance>,
  ready: ReadonlyArray<ProviderInstance>,
) {
  return summarizeFirstRunReadiness({
    providerStatus: "ready",
    instances,
    observedByInstance: new Map(ready.map((provider) => [provider.id, readyObservation(provider)])),
    discovery: {
      scanning: false,
      snapshot: {
        status: "completed",
        candidates: found.map((provider) => ({
          driverKind: provider.driverKind,
          binaryPath: `/opt/bin/tool-${provider.driverKind.slice("driver-".length)}`,
        })),
        searchedDirectories: instances.map((provider) => ({
          driverKind: provider.driverKind,
          directories: ["/opt/bin"],
        })),
      } as unknown as DiscoverySnapshot,
    },
  });
}

// Registry order puts the providers that work last, as a host that recorded
// them in scan order can.
const missing = [3, 4, 5, 6, 7, 8].map((index) => cli(index, `Tool ${String(index)}`, false));
const installedOff = [cli(2, "OpenCode", false), cli(9, "Pi", false)];
const claude = cli(1, "Claude Code", true);
const many = [...missing, ...installedOff, claude];
const manyReadiness = readinessFor(many, [claude, ...installedOff], [claude]);

function rows() {
  return within(screen.getByRole("list")).getAllByRole("listitem");
}

/** A row as it reads: the glyph is decoration, hidden from assistive technology. */
function reading(element: Element | null | undefined) {
  const copy = element?.cloneNode(true) as Element | undefined;
  for (const hidden of copy?.querySelectorAll('[aria-hidden="true"]') ?? []) hidden.remove();
  return copy?.textContent;
}

function rowNames() {
  return rows().map((row) => reading(row.querySelector(".first-run__row-name")));
}

describe("FirstRunProviderStep", () => {
  it("the provider step names the ready provider and lists it first", () => {
    mount({ readiness: manyReadiness });

    expect(screen.getByRole("status")).toHaveTextContent("Claude Code is ready");
    expect(rowNames().slice(0, 3)).toEqual(["Claude Code", "OpenCode", "Pi"]);
  });

  it("names every ready provider in the summary", () => {
    const codex = cli(2, "Codex", true);
    mount({ readiness: readinessFor([claude, codex], [claude, codex], [claude, codex]) });

    expect(screen.getByRole("status")).toHaveTextContent(
      "2 providers are ready: Claude Code and Codex",
    );
  });

  it("a row says its state once and ends in one control for what comes next", () => {
    mount({ readiness: manyReadiness, onSetProviderEnabled: vi.fn() });

    expect(rows().slice(0, 4).map(reading)).toEqual([
      "Claude CodeReadyManage",
      "OpenCodeInstalled",
      "PiInstalled",
      "Tool 3Not installedSet up",
    ]);
    const [ready, off, , missingRow] = rows().map((row) => within(row));
    expect(ready?.getByRole("switch", { name: "Claude Code" })).toBeChecked();
    expect(off?.getByRole("switch", { name: "OpenCode" })).not.toBeChecked();
    expect(off?.queryByRole("button")).toBeNull();
    expect(missingRow?.queryByRole("switch")).toBeNull();
    expect(missingRow?.getAllByRole("button")).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/Disabled|Enabled|Turned off for this host/);
  });

  it("opens sign-in settings without enabling, installing, or changing another provider", async () => {
    const readiness = summarizeFirstRunReadiness({
      providerStatus: "ready",
      instances: [instance],
      observedByInstance: new Map([
        [instanceId, { readiness: "unauthenticated" } as ProviderObservedState],
      ]),
      discovery: searchedThisMac,
    });
    const view = mount({ readiness, onSetProviderEnabled: vi.fn(), onInstallProviderCli: vi.fn() });
    expect(screen.getByText("Sign-in required")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Manage Ollama in Settings" }));
    expect(view.onOpenProviderSettings).toHaveBeenCalledOnce();
    expect(view.onSetProviderEnabled).not.toHaveBeenCalled();
    expect(view.onInstallProviderCli).not.toHaveBeenCalled();
  });

  it("offers Install on a Not installed Claude Code row and switches it on once installed", async () => {
    const claudeOff = {
      id: "00000000-0000-4000-8000-000000000051" as ProviderInstanceId,
      displayName: "Claude Code",
      driverKind: "claude",
      enabled: false,
      configuration: { binaryPath: "/opt/bin/claude" },
    } as unknown as ProviderInstance;
    const readiness = summarizeFirstRunReadiness({
      providerStatus: "ready",
      instances: [claudeOff],
      observedByInstance: new Map(),
      discovery: {
        scanning: false,
        snapshot: {
          status: "completed",
          candidates: [],
          searchedDirectories: [{ driverKind: "claude", directories: ["/opt/bin"] }],
        } as unknown as DiscoverySnapshot,
      },
    });
    let finish: (value: { readonly status: "installed" }) => void = () => undefined;
    const onInstallProviderCli = vi.fn(
      () => new Promise<{ readonly status: "installed" }>((resolve) => (finish = resolve)),
    );
    const props = mount({
      readiness,
      onInstallProviderCli,
      onSetProviderEnabled: vi.fn(),
    });
    // Before the click: whose installer runs, as whom, and that Octant vouches for none of it.
    expect(
      screen.getByText(
        "Install runs the maker's own installer on this computer as you, then turns the provider on. Octant cannot check the installer.",
      ),
    ).toBeVisible();
    expect(rows()[0]).toHaveTextContent("Not installed · From claude.ai");
    expect(screen.getByRole("button", { name: "Install Claude Code" })).toHaveAccessibleDescription(
      /^Downloads Claude Code's installer from claude\.ai and runs it on this computer as you/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Install Claude Code" }));
    expect(onInstallProviderCli).toHaveBeenCalledWith("claude");
    expect(await screen.findByText("Installing Claude Code…")).toBeDefined();
    expect(props.onSetProviderEnabled).not.toHaveBeenCalled();
    finish({ status: "installed" });
    await vi.waitFor(() =>
      expect(props.onSetProviderEnabled).toHaveBeenCalledWith(claudeOff.id, true),
    );
    // The scan runs first, so it can point the provider at the new runtime.
    expect(vi.mocked(props.onRescan).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(props.onSetProviderEnabled!).mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("offers no Install on a Not installed row of a runtime Octant cannot install", () => {
    mount({ readiness: manyReadiness, onInstallProviderCli: vi.fn() });
    expect(screen.queryByRole("button", { name: /^Install / })).toBeNull();
  });

  it("names the hidden providers separately from setup guidance", async () => {
    const user = userEvent.setup();
    mount({ readiness: manyReadiness });

    expect(rowNames()).toEqual(["Claude Code", "OpenCode", "Pi", "Tool 3", "Tool 4"]);
    expect(screen.getByRole("button", { name: "How it works" })).toBeVisible();
    const more = screen.getByRole("button", { name: "4 more providers" });
    expect(
      more.compareDocumentPosition(screen.getByRole("button", { name: "Check again" })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(more).toHaveAttribute("aria-expanded", "false");
    await user.click(more);

    expect(rowNames()).toHaveLength(9);
    expect(screen.getByRole("button", { name: "Fewer providers" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("keeps rows and the focus where they are once the person has turned one on", async () => {
    const user = userEvent.setup();
    const onSetProviderEnabled = vi.fn();
    const props: FirstRunProviderStepProps = {
      readiness: manyReadiness,
      onOpenProviderSettings: vi.fn(),
      onRescan: vi.fn(),
      onSetProviderEnabled,
      scanning: false,
    };
    const view = render(<FirstRunProviderStep {...props} />);

    await user.click(screen.getByRole("switch", { name: "OpenCode" }));
    // The host answers: OpenCode is on and not yet checked, which on a fresh
    // list would sort it behind the providers that are only turned off.
    const enabled = many.map((provider) =>
      provider.displayName === "OpenCode" ? { ...provider, enabled: true } : provider,
    );
    view.rerender(
      <FirstRunProviderStep
        {...props}
        readiness={readinessFor(enabled, [claude, ...installedOff], [claude])}
      />,
    );

    expect(rowNames().slice(0, 3)).toEqual(["Claude Code", "OpenCode", "Pi"]);
    expect(onSetProviderEnabled).toHaveBeenCalledWith(installedOff[0]?.id, true);
    expect(screen.getByRole("switch", { name: "OpenCode" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "OpenCode" })).toHaveFocus();
  });

  it("opens with one sentence and keeps what first run enables behind More", () => {
    mount();

    expect(screen.getByText(/One is enough/)).toBeVisible();
    expect(screen.getByText(/If Claude Code or Codex is already installed/)).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "How it works" }));

    expect(screen.getByText(/If Claude Code or Codex is already installed/)).toBeVisible();
    expect(screen.getByText(/you can turn it off later/)).toBeVisible();
    expect(screen.getByText(/Other detected CLIs stay off until you enable them/)).toBeVisible();
  });

  it("states each provider's status in words and never implies an unverified provider works", () => {
    mount();

    const providers = within(screen.getByRole("list"));
    expect(providers.getByText("Ollama")).toBeVisible();
    expect(providers.getByText("Not checked")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("No provider is ready yet");
    expect(screen.queryByText(/No provider is ready, so Chat cannot answer yet/)).toBeNull();
  });

  it("reports an unreachable registry without claiming anything is ready", () => {
    mount({
      readiness: summarizeFirstRunReadiness({
        providerStatus: "disconnected",
        instances: [],
        observedByInstance: new Map(),
        discovery: searchedThisMac,
      }),
    });

    expect(screen.getByRole("status")).toHaveTextContent("Provider readiness is unavailable");
    expect(screen.getByRole("status")).toHaveTextContent("Nothing is assumed ready.");
    // An unreachable registry is an unknown, not a negative: claiming no
    // provider is ready would contradict the status directly above (`BOOT-02`).
    expect(screen.queryByText(/Chat cannot answer yet/)).toBeNull();
    expect(screen.getByRole("note")).toHaveTextContent(
      /cannot reach its provider registry to check which providers are ready/,
    );
  });

  it("says readiness is still unknown rather than unavailable while the host is checking", () => {
    mount({
      readiness: summarizeFirstRunReadiness({
        providerStatus: "loading",
        instances: [instance],
        observedByInstance: new Map(),
        discovery: searchedThisMac,
      }),
    });

    expect(screen.getByRole("status")).toHaveTextContent("Checking provider readiness");
    expect(screen.queryByText(/Chat cannot answer yet/)).toBeNull();
    expect(screen.getByRole("note")).toHaveTextContent(/still checking/);
  });

  it("says when no provider is configured", () => {
    mount({
      readiness: summarizeFirstRunReadiness({
        providerStatus: "ready",
        instances: [],
        observedByInstance: new Map(),
        discovery: searchedThisMac,
      }),
    });

    expect(screen.getByRole("status")).toHaveTextContent("No provider is set up yet");
    expect(screen.queryByText(/No provider is ready, so Chat cannot answer yet/)).toBeNull();
  });

  it("does not tell a first-run user nothing is configured while the host is still being scanned", () => {
    mount({
      readiness: summarizeFirstRunReadiness({
        providerStatus: "ready",
        instances: [],
        observedByInstance: new Map(),
        discovery: { scanning: true },
      }),
      scanning: true,
    });

    const status = screen.getByRole("status");
    // No host platform is known here, so the copy uses the neutral name.
    expect(status).toHaveTextContent("Octant has not finished checking this computer");
    expect(status).not.toHaveTextContent("No provider is set up yet");
  });

  it("surfaces an incomplete scan as an actionable alert", () => {
    mount({
      discoveryNotice: {
        tone: "attention",
        message: "The scan for installed providers was cancelled.",
        retryable: true,
      },
    });

    expect(screen.getByRole("alert")).toHaveTextContent("was cancelled");
  });

  it("offers setup and a rescan", async () => {
    const user = userEvent.setup();
    const props = mount();

    await user.click(screen.getByRole("button", { name: "Set up a provider" }));
    expect(props.onOpenProviderSettings).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Check again" }));
    expect(props.onRescan).toHaveBeenCalledOnce();
  });

  it("does not offer a second scan while one is running", () => {
    mount({ scanning: true });

    expect(screen.getByRole("button", { name: "Checking…" })).toBeDisabled();
  });
});

// Each host is seen from a window on the other platform, so copy that read the
// window's platform instead of the host's would name the wrong computer.
const HOSTS = [
  { hostPlatform: "linux", window: "MacIntel", computer: "this computer", elsewhere: /this Mac/ },
  {
    hostPlatform: "darwin",
    window: "Linux x86_64",
    computer: "this Mac",
    elsewhere: /this computer/,
  },
] as const;

describe.each(HOSTS)("FirstRunProviderStep on a $hostPlatform host", (host) => {
  beforeEach(() => {
    Object.defineProperty(window.navigator, "platform", { value: host.window, configurable: true });
  });
  afterEach(() => Reflect.deleteProperty(window.navigator, "platform"));

  it("says Octant runs on the host's computer and offers to check that computer again", () => {
    render(
      <HostPlatformContext.Provider value={host.hostPlatform}>
        <FirstRunProviderStep
          onOpenProviderSettings={vi.fn()}
          onRescan={vi.fn()}
          readiness={summarizeFirstRunReadiness({
            providerStatus: "ready",
            instances: [],
            observedByInstance: new Map(),
            discovery: { scanning: false },
            hostPlatform: host.hostPlatform,
          })}
          scanning={false}
        />
      </HostPlatformContext.Provider>,
    );

    expect(screen.getByText(/^Octant runs on/)).toHaveTextContent(
      `Octant runs on ${host.computer} and talks to the AI providers you choose.`,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      `Octant has not finished checking ${host.computer}`,
    );
    expect(
      screen.getByRole("button", {
        name: "Check again",
        description: `Check ${host.computer} again`,
      }),
    ).toBeVisible();
    expect(document.body.textContent).not.toMatch(host.elsewhere);
  });
});

/** What a host with nothing on it offers: every kind, and no account. */
function emptyHost(overrides: Partial<FirstRunProviderStepProps> = {}) {
  const snapshot = {
    status: "completed",
    candidates: [{ driverKind: "pi", binaryPath: "/opt/bin/pi" }],
    searchedDirectories: ["claude", "codex", "grok", "antigravity", "opencode", "pi"].map(
      (driverKind) => ({
        driverKind,
        directories: ["/opt/bin"],
      }),
    ),
  } as unknown as DiscoverySnapshot;
  const setup = {
    instances: [],
    discoverySnapshot: snapshot,
    observedByInstance: new Map<ProviderInstanceId, ProviderObservedState>(),
    busy: false,
    credentialManagementAvailable: true,
    probingIds: new Set<ProviderInstanceId>(),
    onCreate: vi.fn(),
    onCreateAcpAgent: vi.fn(),
    onCreateClaude: vi.fn(),
    onProbe: vi.fn(),
    onBeginProviderAuthentication: vi.fn(async () => undefined),
    onCompleteProviderAuthentication: vi.fn(),
  };
  const props: FirstRunProviderStepProps = {
    setup,
    readiness: readinessFrom([]),
    onOpenProviderSettings: vi.fn(),
    onRescan: vi.fn(async () => undefined),
    onSetProviderEnabled: vi.fn(),
    onInstallProviderCli: vi.fn(async () => ({ status: "installed" as const })),
    scanning: false,
    ...overrides,
  };
  const view = render(<FirstRunProviderStep {...props} />);
  return {
    props,
    arrive: (instances: ReadonlyArray<ProviderInstance>) =>
      view.rerender(
        <FirstRunProviderStep
          {...props}
          readiness={readinessFrom(instances)}
          setup={{ ...setup, instances }}
        />,
      ),
  };
  function readinessFrom(instances: ReadonlyArray<ProviderInstance>) {
    return summarizeFirstRunReadiness({
      providerStatus: "ready",
      instances,
      observedByInstance: new Map(),
      discovery: { scanning: false, snapshot },
    });
  }
}

it("lists every supported provider with a state and one button on a computer with none", async () => {
  const user = userEvent.setup();
  const { props } = emptyHost();

  expect(rowNames()).toEqual(["Codex", "Claude Code", "Grok Build", "Google Antigravity", "Pi"]);
  expect(
    rows().map((row) => [
      row.querySelector(".first-run__row-note")?.textContent,
      within(row).getByRole("button").textContent,
    ]),
  ).toEqual([
    ["Not installed · From\u00a0chatgpt.com", "Install"],
    ["Not installed · From\u00a0claude.ai", "Install"],
    ["Not installed · From\u00a0x.ai", "Install"],
    ["Not installed · From\u00a0antigravity.google", "Install"],
    ["Installed", "Set up"],
  ]);
  for (const row of rows()) expect(row.querySelector("svg")).not.toBeNull();

  // A runtime that is there is set up here; one Octant cannot install has its
  // page in Settings.
  await user.click(screen.getByRole("button", { name: /\d+ more providers/ }));
  await user.click(screen.getByRole("button", { name: "Set up OpenCode" }));
  expect(props.onOpenProviderSettings).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("button", { name: "Set up Pi" }));
  expect(await screen.findByRole("dialog", { name: "Add Pi account" })).toBeVisible();
});

it("calls a kind missing only when a finished scan looked for it", () => {
  emptyHost({ scanning: true });
  expect(rows().map((row) => row.querySelector(".first-run__row-note")?.textContent)).toEqual([
    "Checking",
    "Checking",
    "Checking",
    "Checking",
    "Installed",
  ]);
});

it("switches an installed kind on when its account arrives, and keeps its row", async () => {
  const user = userEvent.setup();
  const { props, arrive } = emptyHost();
  await user.click(screen.getByRole("button", { name: "Install Google Antigravity" }));
  expect(props.onInstallProviderCli).toHaveBeenCalledWith("antigravity");
  await vi.waitFor(() => expect(props.onRescan).toHaveBeenCalledOnce());
  expect(props.onSetProviderEnabled).not.toHaveBeenCalled();

  const arrived = {
    ...cli(7, "Google Antigravity", false),
    driverKind: "antigravity",
  } as ProviderInstance;
  arrive([arrived]);
  await vi.waitFor(() =>
    expect(props.onSetProviderEnabled).toHaveBeenCalledExactlyOnceWith(arrived.id, true),
  );
  expect(rowNames()[3]).toBe("Google Antigravity");
});

function withSetup(state: "ready" | "unauthenticated", enabled = true) {
  const account = {
    ...claude,
    driverKind: "codex",
    displayName: "Personal",
    version: 7,
    enabled,
  } as ProviderInstance;
  const observedByInstance = new Map([
    [account.id, { ...readyObservation(account), readiness: state, detectedVersion: "1.2.3" }],
  ]);
  const setup = {
    instances: [account],
    discoverySnapshot: undefined,
    observedByInstance,
    busy: false,
    credentialManagementAvailable: true,
    probingIds: new Set<ProviderInstanceId>(),
    onCreate: vi.fn(),
    onCreateAcpAgent: vi.fn(),
    onCreateClaude: vi.fn(),
    onProbe: vi.fn(),
    onBeginProviderAuthentication: vi.fn<FirstRunProviderSetup["onBeginProviderAuthentication"]>(
      async () => undefined,
    ),
    onCompleteProviderAuthentication: vi.fn(),
    onUpdateProviderCli: vi.fn(async () => true),
    latestVersions: new Map([[account.id, "1.3.0"]]),
  };
  const view = mount({
    setup,
    onSetProviderEnabled: vi.fn(),
    readiness: summarizeFirstRunReadiness({
      providerStatus: "ready",
      instances: setup.instances,
      observedByInstance,
      discovery: searchedThisMac,
    }),
  });
  return { setup, view, account };
}

it("starts account sign-in here and leaves the provider enabled", async () => {
  const { setup, view, account } = withSetup("unauthenticated");
  expect(setup.onBeginProviderAuthentication).not.toHaveBeenCalled();
  // Signing in is the one thing this account needs, so it is the row's button.
  expect(screen.queryByRole("button", { name: "Manage Personal" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Sign in Personal" }));
  expect(setup.onBeginProviderAuthentication).toHaveBeenCalledWith(account);
  expect(view.onOpenProviderSettings).not.toHaveBeenCalled();
  expect(view.onSetProviderEnabled).not.toHaveBeenCalled();
});

it("checks the chosen provider and runs its CLI update only when requested", async () => {
  const { setup, account, view } = withSetup("ready");
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Manage Personal" }));
  expect(screen.getByText(/1\.2\.3.*1\.3\.0/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Check connection for Personal" }));
  expect(setup.onProbe).toHaveBeenCalledWith(account.id);
  expect(setup.onUpdateProviderCli).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Update CLI for Personal" }));
  expect(setup.onUpdateProviderCli).toHaveBeenCalledExactlyOnceWith(account.id);
  await user.click(screen.getByRole("switch", { name: "Personal" }));
  expect(view.onSetProviderEnabled).toHaveBeenCalledExactlyOnceWith(account.id, false);
});

it("adds accounts without leaving setup and keeps disabled providers inactive", async () => {
  const { setup, view } = withSetup("unauthenticated", false);
  expect(screen.queryByRole("button", { name: "Manage Personal" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Sign in Personal" })).toBeNull();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Set up a provider" }));
  const wizard = await screen.findByRole("dialog", { name: "Add provider" });
  await user.click(within(wizard).getByRole("button", { name: "Cancel" }));
  expect(view.onOpenProviderSettings).not.toHaveBeenCalled();
  expect(view.onSetProviderEnabled).not.toHaveBeenCalled();
  expect(setup.onCreate).not.toHaveBeenCalled();
});

it("protects an unfinished browser sign-in from competing checks and updates", async () => {
  const { setup } = withSetup("unauthenticated");
  setup.onBeginProviderAuthentication.mockResolvedValue({
    attemptId: "attempt" as never,
    signInUrl: "https://example.com/sign-in",
    codeEntry: true,
    expiresAt: new Date(Date.now() + 600000).toISOString() as never,
  });
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Sign in Personal" }));
  expect(await screen.findByRole("button", { name: "Cancel" })).toBeVisible();
  const code = () => screen.getByLabelText("Code from the sign-in page");
  expect(code()).toHaveAttribute("type", "password");
  await user.type(code(), "example");
  expect(code()).toHaveValue("example");
  expect(setup.onBeginProviderAuthentication).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Sign in Personal" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Set up a provider" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Check again" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Check connection for Personal" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Update CLI for Personal" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("button", { name: "Sign in Personal" })).toBeEnabled();
});
