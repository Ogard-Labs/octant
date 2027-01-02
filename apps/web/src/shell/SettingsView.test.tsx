import { OctantCommandProvider } from "../palette/CommandRegistry";
import { defaultOctantHarnessSettings } from "@octant/domain/octant-harness-policy";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { GATEWAY, GATEWAY_SEEN, harnessProviders } from "../settings/harness/harness.test-support";
import { buildTurnDiagnosticsReport } from "@octant/domain";
import { decodeFolderlessThreadBootstrap } from "@octant/contracts/folderless-threads";
import { decodeHostId, LOCAL_HOST_ID } from "@octant/contracts/host";
import { decodeTodoListHostView } from "@octant/contracts/todos";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import {
  decodeSettingsDeepLink,
  type ProviderInstance,
  type SettingsDeepLink,
} from "@octant/contracts";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement, useState, type ReactNode } from "react";
import { PluginSettingsSection } from "./PluginSettingsSection";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { settingsPastFirstRun } from "../App.test-fixtures";
import { makeSnapshot } from "../settings/hostUpdateManagement.test-support";
import { octantSettingsNavigation } from "../settings/octantSettingsNavigation";
import { octantSettingsRegistry } from "../settings/octantSettingsRegistry";
import { settingsPageOf } from "../settings/settingsPages";
import { HostPlatformContext } from "../platform";
import { drawSettingsInOneColumn, oneColumnRules } from "./settingsColumns.test-support";
import { setSettingsListPlace } from "./settingsListPlace";
import { SettingsView, type SettingsViewProps } from "./SettingsView";
import { TodoListHostSettingsContext } from "../todos/todoListHostSettingsContext";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import type { ReviewFlowsView } from "@octant/contracts/review-flows";
import type { FolderlessThreadController } from "../folderless/useFolderlessThreadController";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
import type { DiscoveryController } from "../providers/useDiscoveryController";
import type { ProviderController } from "../providers/useProviderController";
import type { OctantHostBridge } from "./hostBridge";

const now = "2026-07-20T08:00:00.000Z";

const retiredAccount = {
  id: "70000000-0000-4000-8000-000000000096",
  displayName: "Retired endpoint",
  driverKind: "outside-harness-endpoint",
  enabled: true,
  configuration: { kind: "outside-harness-endpoint", modelIds: ["legacy"] },
  version: 1,
};

function folderlessThreadControllerFixture(): FolderlessThreadController {
  return {
    bootstrap: decodeFolderlessThreadBootstrap({
      settings: {
        defaultProviderInstanceId: "10000000-0000-4000-8000-000000000001",
        defaultModelId: "model-a",
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        defaultPersonalityInstructions: "Be calm, direct, and useful.",
        version: 1,
        updatedAt: now,
      },
      threads: [],
    }),
    updateSettings: vi.fn(async () => true),
  } as unknown as FolderlessThreadController;
}

function checkoutThreadControllerFixture(): CheckoutThreadController {
  return {
    bootstrap: {
      settings: {
        defaultExecutionPolicy: "approval-gated",
        defaultPermissionPersistence: "current-session",
        version: 1,
        updatedAt: now,
      },
      threads: [],
      checkouts: [],
      activity: [],
    },
    client: {},
    updateSettings: vi.fn(async () => true),
  } as unknown as CheckoutThreadController;
}

function providerControllerFixture(): ProviderController {
  const controller = {
    status: "ready",
    snapshot: undefined,
    instances: [],
    defaults: { permissionPersistence: "current-session", version: 0 as never },
    observedByInstance: new Map(),
    busy: false,
    probingIds: new Set(),
    updatingIds: new Set(),
    credentialManagementAvailable: false,
    retry: vi.fn(async () => true),
    refresh: vi.fn(async () => true),
  } as unknown as ProviderController;
  return { ...controller, readInstances: () => controller.instances } as ProviderController;
}

function discoveryControllerFixture(): DiscoveryController {
  return {
    snapshot: undefined,
    scanning: false,
    connectingPaths: new Set(),
    scan: vi.fn(async () => {}),
    connect: vi.fn(async () => true),
  } as unknown as DiscoveryController;
}

/** A new computer's settings. Settings without the harness's switch come from a host older than it. */
function shellSettings(harnessOn = false) {
  return { ...defaultShellSettings(), octantHarness: defaultOctantHarnessSettings(harnessOn) };
}

function renderSettings(overrides: Partial<SettingsViewProps> = {}) {
  const props: SettingsViewProps = {
    nativeBoundsAvailable: true,
    onResetLayout: vi.fn(),
    onResetNativeBounds: vi.fn(),
    onSearchChange: vi.fn(),
    onSettingsChange: vi.fn(),
    search: "",
    settings: shellSettings(),
    sidebarVibrancySupported: true,
    ...overrides,
  };
  return { props, ...render(<SettingsView {...props} />) };
}

/** The window's own order: the sidebar with its place, then what stands beside it. */
function BesideSidebar(props: { readonly sidebar?: boolean; readonly children?: ReactNode }) {
  return (
    <>
      {props.sidebar === false ? null : (
        <aside aria-label="Threads">
          <div ref={setSettingsListPlace} />
          <button type="button">A place</button>
        </aside>
      )}
      <main>{props.children}</main>
    </>
  );
}

const COMPACTION_PAGE = { initialDeepLink: { section: "compaction" } } as const;
const NOTIFICATIONS_PAGE = { initialDeepLink: { section: "notifications" } } as const;
const THREADS_PAGE = { initialDeepLink: { section: "threads" } } as const;

function pageNamed(label: string) {
  const section = Object.values(octantSettingsNavigation).find((each) => each.label === label);
  const page = section === undefined ? undefined : settingsPageOf(section.id);
  if (page === undefined) throw new Error(`No Settings page holds ${label}`);
  return page;
}

const settingsList = () => within(screen.getByRole("navigation", { name: "Settings sections" }));

/** Opens a part from the list: its page, then its own row there; a page may also link to it by name. */
function navigateTo(label: string) {
  const page = pageNamed(label);
  fireEvent.click(settingsList().getByRole("button", { name: page.label }));
  // A page that can show one part here is that part, and has no row under it.
  const part = label === page.label ? null : settingsList().queryByRole("button", { name: label });
  if (part !== null) fireEvent.click(part);
}

/** The part is open: its row is the one marked in the list, and its name stands over the page. */
function expectOpen(label: string) {
  const list = settingsList();
  const page = pageNamed(label);
  // A page that keeps its parts itself is open at one of them.
  const own = page.parts.length === 1 ? list.queryByRole("list", { name: page.label }) : null;
  const row =
    own === null
      ? (list.queryByRole("button", { name: label }) ??
        list.getByRole("button", { name: page.label }))
      : within(own).getByRole("button", { current: "page" });
  expect(row).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("heading", { level: 1, name: row.textContent ?? "" })).toBeVisible();
}

it("keeps the Browser without windows off until it is chosen, and promises it to automations only", async () => {
  const user = userEvent.setup();
  const { props } = renderSettings();
  navigateTo("Browser");
  const toggle = screen.getByRole("switch", { name: "Keep Browser available without windows" });
  expect(toggle).not.toBeChecked();
  expect(
    screen.getByText("Lets automations keep using the Browser after the last window closes."),
  ).toBeVisible();
  await user.click(toggle);
  expect(props.onSettingsChange).toHaveBeenCalledWith({ persistentBrowserOwner: true });
  await user.click(screen.getByLabelText("More about Keep Browser available without windows"));
  const details = await screen.findByText(
    /A thread's own Browser page still closes with its window\./,
  );
  expect(details).toBeVisible();
  // Download and upload permissions live on when this goes off, so it names the one kind it ends.
  expect(details).toHaveTextContent(
    "It covers session permissions you give an automation or an agent under Automation permissions while this is on. Turning this off ends them",
  );
});

/** The names in a page's scope line, without its count of the rest. */
function namesInScopeLine(line: string): ReadonlyArray<string> {
  const one = /, except (.+), which applies to /.exec(line)?.[1];
  if (one !== undefined) return [one];
  const several = /, except (.+) and (.+), which apply to /.exec(line);
  return [...(several?.[1]?.split(", ") ?? []), several?.[2] ?? ""].filter(
    (name) => name !== "" && !/^\d+ more$/.test(name),
  );
}

/**
 * Rows whose one sentence may run past the length below, each with its
 * reason. A row is added here only when shortening it would hide what a
 * person must read before choosing (a cost, data leaving this computer, an
 * effect that cannot be undone).
 */
const LONG_ROW_SENTENCES: ReadonlyMap<string, string> = new Map([
  ["secret-store-google-cli-review", "how far a Google token reaches is read before it is stored"],
  [
    "project-pr-review-comment",
    "whose sign-in a comment is posted with, and what it never does, are read before it is on",
  ],
  ["project-pr-review-guide", "what each guide may cost is read before a model is chosen"],
]);

/** One line of about 70 characters, with room for a number or a name filled in. */
const ROW_SENTENCE_LIMIT = 84;

/**
 * Render SettingsView with a controlled `search` prop so the search results
 * panel can be exercised (the real App controls the search string).
 */
function renderSettingsWithSearch(initial: string, overrides: Partial<SettingsViewProps> = {}) {
  const onSearchChange = vi.fn();
  function Harness() {
    const [search, setSearch] = useState(initial);
    return (
      <SettingsView
        {...defaultProps()}
        {...overrides}
        onSearchChange={(value) => {
          onSearchChange(value);
          setSearch(value);
        }}
        search={search}
      />
    );
  }
  return { onSearchChange, ...render(<Harness />) };
}

function defaultProps(): SettingsViewProps {
  return {
    nativeBoundsAvailable: true,
    onResetLayout: vi.fn(),
    onResetNativeBounds: vi.fn(),
    onSearchChange: vi.fn(),
    onSettingsChange: vi.fn(),
    search: "",
    settings: defaultShellSettings(),
    sidebarVibrancySupported: true,
  };
}

/** A browser's Notification: a constructor whose permission is not yet granted. */
function browserNotification(requestPermission: () => Promise<NotificationPermission>) {
  return class {
    static permission: NotificationPermission = "default";
    static requestPermission = requestPermission;
    close(): void {}
  };
}

describe("SettingsView", () => {
  it("keeps ordinary provider settings available in a worktree preview without host credential grants", async () => {
    const { container } = renderSettings({
      initialDeepLink: { section: "providers", setting: "provider-credential-pass-through-add" },
      hostBridge: { worktreeFrontendReady: vi.fn() } as never,
      providerController: providerControllerFixture(),
      discoveryController: discoveryControllerFixture(),
    });
    await waitFor(() => expect(screen.getByText(/View → Restore Bundled UI/)).toBeVisible());
    expect(screen.queryByLabelText("Variable to let through")).toBeNull();
    expect(
      container.querySelector("[data-setting-id='provider-own-telemetry']"),
    ).toBeInTheDocument();
  });

  it.each(["host", "data", "remote-access", "secret-stores", "diagnostics"] as const)(
    "redirects worktree preview administration to the bundled UI for %s",
    (section) => {
      const status = vi.fn(async () => ({}));
      renderSettings({
        initialDeepLink: { section },
        hostBridge: { worktreeFrontendReady: vi.fn() } as never,
        hostControlClient: { status, readDataMap: vi.fn(async () => ({})) } as never,
      });
      expect(screen.getByText(/View → Restore Bundled UI/)).toBeVisible();
      expect(status).not.toHaveBeenCalled();
      if (section === "host") {
        expect(screen.getByRole("button", { name: "Reset pane layout" })).toBeVisible();
      }
    },
  );

  // The page is a chunk of its own. Reading it here keeps the first test that
  // opens it from timing its import against a busy machine.
  beforeAll(async () => {
    await import("./ComputersSettingsPage");
  });

  it.each([false, true])(
    "keeps exactly one Nightly identity beside the name Settings (one column: %s)",
    (oneColumn) => {
      const restore = oneColumn ? drawSettingsInOneColumn() : () => undefined;
      const hostBridge: OctantHostBridge = {
        applicationIdentity: { flavor: "nightly", productName: "Octant Nightly" },
        projectWindowCapability: "C".repeat(43),
        clearProviderCredential: vi.fn(),
        close: vi.fn(),
        maximizeOrRestore: vi.fn(),
        minimize: vi.fn(),
        providerCredentialStatus: vi.fn(async () => "missing" as const),
        resetBounds: vi.fn(),
        selectProjectRoot: vi.fn(),
        setProviderCredential: vi.fn(),
        addProviderApiKey: vi.fn(),
        listProviderApiKeys: vi.fn(async () => []),
        renameProviderApiKey: vi.fn(),
        replaceProviderApiKey: vi.fn(),
        removeProviderApiKey: vi.fn(),
        setActiveProviderApiKey: vi.fn(),
        moveProviderApiKey: vi.fn(),
        setSidebarMaterialPreference: vi.fn(),
        subscribeResolvedMaterial: vi.fn(() => () => undefined),
      };
      const { rerender, props } = renderSettings({ hostBridge });
      expect(screen.getAllByLabelText("Octant Nightly")).toHaveLength(1);
      const identity = screen.getByLabelText("Octant Nightly");
      expect(
        screen.getByRole("heading", { level: 2, name: "Settings" }).parentElement,
      ).toContainElement(identity);
      expect(identity).toBeVisible();
      expect(identity.querySelector("button, a, [tabindex]")).toBeNull();
      const { hostBridge: _bridge, ...remote } = props;
      rerender(<SettingsView {...remote} />);
      expect(screen.queryByLabelText("Octant Nightly")).not.toBeInTheDocument();
      restore();
    },
  );

  it("offers the quit shortcut's second press as a switch in the desktop app only, on by default", () => {
    const onSettingsChange = vi.fn();
    const platform = Object.getOwnPropertyDescriptor(window.navigator, "platform");
    Object.defineProperty(window.navigator, "platform", { value: "MacIntel", configurable: true });
    try {
      const { rerender, props } = renderSettings({
        hostBridge: { setQuitShortcutSecondPress: vi.fn() } as never,
        onSettingsChange,
      });

      const guard = screen.getByRole("switch", { name: "Press ⌘Q twice to quit" });
      expect(guard).toBeChecked();
      fireEvent.click(guard);
      expect(onSettingsChange).toHaveBeenCalledWith({ quitShortcutNeedsSecondPress: false });

      const { hostBridge: _bridge, ...remote } = props;
      rerender(<SettingsView {...remote} />);
      expect(screen.queryByRole("switch", { name: "Press ⌘Q twice to quit" })).toBeNull();
    } finally {
      if (platform === undefined) Reflect.deleteProperty(window.navigator, "platform");
      else Object.defineProperty(window.navigator, "platform", platform);
    }
  });

  it("lets the reader choose to wait for finished replies on Threads", async () => {
    const onSettingsChange = vi.fn();
    renderSettings({ onSettingsChange });
    navigateTo("Threads");
    const control = screen.getByRole("switch", { name: "Stream replies" });
    expect(control).toHaveAttribute("aria-checked", "true");
    await userEvent.setup().click(control);
    expect(onSettingsChange).toHaveBeenLastCalledWith({ streamReplies: false });
  });
  it("falls back to General for a retired execution-profile link and offers no profile page", async () => {
    // A link written before the retired section left the contract.
    renderSettings({ initialDeepLink: { section: "profiles" } as unknown as SettingsDeepLink });
    expect(await screen.findByRole("button", { name: "General" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.queryByRole("button", { name: "Execution profiles" })).not.toBeInTheDocument();
  });

  it.each(["orchestration", "coordinators", "harness"] as const)(
    "puts the helper-agent posture on Orchestration, where a link to it on %s leads too, and offers no Agents page",
    async (section) => {
      renderSettings({
        agentRunSettingsClient: {
          current: vi.fn(async () => ({
            creationPosture: "automatic" as const,
            version: 1 as never,
            updatedAt: now as never,
          })),
          update: vi.fn(),
        },
        initialDeepLink: { section, setting: "subagent-creation-posture" },
      });
      expect(await screen.findByRole("switch", { name: "Let threads start agents" })).toBeChecked();
      expectOpen("Orchestration");
      for (const name of ["Agents", "Agents & coordinators", "Model jobs"]) {
        expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
      }
    },
  );

  it("has a page's parts in the list beside it, with the open one's name over the page and no tabs", async () => {
    const user = userEvent.setup();
    renderSettings();
    navigateTo("Providers & Models");
    const parts = () => within(settingsList().getByRole("list", { name: "Models" }));
    expect(
      parts()
        .getAllByRole("button")
        .map((row) => row.textContent),
    ).toEqual(["Providers & Models", "Navigator & background tasks", "Voice, images & video"]);

    await user.click(parts().getByRole("button", { name: "Navigator & background tasks" }));
    expectOpen("Navigator & background tasks");
    // The row that was pressed keeps the keyboard, so the arrow keys go on from it.
    expect(parts().getByRole("button", { name: "Navigator & background tasks" })).toHaveFocus();
    expect(screen.queryByRole("tablist")).toBeNull();

    navigateTo("Memory");
    expect(settingsList().queryByRole("list", { name: "Memory" })).toBeNull();
  });

  it("opens the next time with the parts of the open page in view and no others", () => {
    const { props, rerender } = renderSettings({ visit: 1 });
    navigateTo("Providers & Models");
    navigateTo("Connectors");
    expect(settingsList().getByRole("list", { name: "Models" })).toBeVisible();
    rerender(<SettingsView {...props} visit={2} />);
    expect(settingsList().queryByRole("list", { name: "Models" })).toBeNull();
    expect(settingsList().getByRole("list", { name: "Skills & connectors" })).toBeVisible();
  });

  it("keeps Coordinators on Orchestration and off Threads", async () => {
    renderSettings({
      checkoutThreadController: checkoutThreadControllerFixture(),
      // The link an earlier layout wrote for Threads & files.
      initialDeepLink: { section: "threads", setting: "code-coordinator-starting" },
    });
    expectOpen("Orchestration");
    expect(screen.getByRole("combobox", { name: "Starting workers" })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Show workers" })).toBeVisible();
    expect(screen.getByRole("spinbutton", { name: "Open workers per coordinator" })).toBeVisible();

    navigateTo("Threads");
    expect(screen.queryByRole("heading", { name: "Coordinators" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Starting workers" })).toBeNull();
  });

  it("gives Navigator's model and the automatic model calls a page of their own", async () => {
    renderSettings({
      providerController: providerControllerFixture(),
      initialDeepLink: { section: "harness", setting: "default-model" },
    });
    expectOpen("Navigator & background tasks");
    expect(
      within(screen.getByRole("main"))
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual(["Navigator", "Automatic model calls"]);
  });

  it("does not render the helper-agent posture without an AgentRunSettingsClient", () => {
    renderSettings({ initialDeepLink: { section: "orchestration" } });
    expect(
      screen.queryByRole("switch", { name: "Let threads start agents" }),
    ).not.toBeInTheDocument();
  });

  it("puts Review flows between Model roles and Agents on Orchestration, with a link on the page's row", async () => {
    const nativeHarnessClient = {
      routing: vi.fn(async () => ({
        configuration: { slots: [], jobSlots: [] },
        version: 1 as never,
        updatedAt: now as never,
      })),
      updateRouting: vi.fn(),
    } as unknown as NativeHarnessClient;
    const agentRunSettingsClient = {
      current: vi.fn(async () => ({
        creationPosture: "automatic" as const,
        version: 1 as never,
        updatedAt: now as never,
      })),
      update: vi.fn(),
    };
    const flows: ReviewFlowsView = {
      kind: "review-flows",
      document: {
        flows: [
          {
            name: "Normal",
            when: "Most changes.",
            default: true,
            steps: [[{ kind: "build", modelRole: "default" as never }]],
          },
        ],
        otherChecks: [],
      },
      version: 1,
      canChange: true,
    };
    const reviewFlowsClient = { read: vi.fn(async () => flows), change: vi.fn() };
    renderSettings({
      agentRunSettingsClient,
      nativeHarnessClient,
      providerController: providerControllerFixture(),
      reviewFlowsClient,
      // A search result for one limit opens the fold that holds it.
      initialDeepLink: { section: "orchestration", setting: "review-flows-limit-steps" },
    });

    expect(await screen.findByRole("group", { name: "Normal" })).toBeVisible();
    await screen.findByRole("switch", { name: "Let threads start agents" });
    const sections = within(screen.getByRole("main"))
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent);
    expect(sections.indexOf("Model roles")).toBeGreaterThanOrEqual(0);
    expect(sections.indexOf("Review flows")).toBe(sections.indexOf("Model roles") + 1);
    expect(sections.indexOf("Agents")).toBe(sections.indexOf("Review flows") + 1);
    const outline = screen.getByRole("navigation", { name: "On this page" });
    expect(
      within(outline)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(sections);
    expect(reviewFlowsClient.read).toHaveBeenCalledOnce();
    expect(screen.getByRole("spinbutton", { name: "Steps in a flow" })).toBeVisible();
  });

  it("offers the archive window for settled threads on Threads and reports Never as off", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings(THREADS_PAGE);
    const select = screen.getByRole("combobox", { name: "Archive settled threads" });
    expect(select).toHaveTextContent("After 7 days");
    await user.click(select);
    await user.click(await screen.findByRole("option", { name: "Never" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({ completedThreadArchiveAfterDays: null });
  });

  it("settles threads automatically by default and lets the person turn it off", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings(THREADS_PAGE);
    const toggle = screen.getByRole("switch", { name: "Settle threads automatically" });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(props.onSettingsChange).toHaveBeenCalledWith({ putAwayThreadsWhenDone: false });
  });

  it("starts the merge and close rules on and the keep-open rule off, and turning one off saves only that rule", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings(THREADS_PAGE);
    expect(screen.queryByRole("switch", { name: "When you mark it Done" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "When its agent reports it finished" })).toBeNull();
    expect(screen.getByRole("switch", { name: "When its pull request merges" })).toBeChecked();
    expect(
      screen.getByRole("switch", { name: "When its pull request closes without merging" }),
    ).toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Keep threads that have an open pull request" }),
    ).not.toBeChecked();
    await user.click(screen.getByRole("switch", { name: "When its pull request merges" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({
      threadSettleRules: { afterInactiveDays: 7, whenPullRequestMerges: false },
    });
  });

  it("settles quiet threads after a week on a new store and lets the person pick another window or Off", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings(THREADS_PAGE);
    const select = screen.getByRole("combobox", { name: "Settle after no activity" });
    expect(select).toHaveTextContent("After 7 days");
    await user.click(select);
    await user.click(await screen.findByRole("option", { name: "After 14 days" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({
      threadSettleRules: { afterInactiveDays: 14 },
    });
    await user.click(select);
    await user.click(await screen.findByRole("option", { name: "Off" }));
    expect(props.onSettingsChange).toHaveBeenLastCalledWith({ threadSettleRules: {} });
  });

  it("holds every compaction rule on the Compaction page, and none on General or Providers & Models", () => {
    const { unmount } = renderSettings(COMPACTION_PAGE);
    const page = screen.getByRole("region", { name: "Compaction" });
    for (const name of [
      "Compact threads on Octant Harness",
      "Compact threads on a provider's agent",
      "Compact quiet threads",
      "Compact Claude threads after a break",
      "Compact near a usage limit",
    ]) {
      expect(within(page).getByRole("combobox", { name })).toBeVisible();
    }
    for (const name of ["Claude threads between scheduled runs", "Background compaction"]) {
      expect(within(page).getByRole("switch", { name })).toBeVisible();
    }
    expect(
      within(page)
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual(["When the window fills", "When a thread goes quiet", "Other rules"]);
    unmount();
    renderSettings();
    expect(screen.queryByRole("combobox", { name: "Compact quiet threads" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Background compaction" })).toBeNull();
  });

  it("saves an account's own choice, shows it on the account, and goes back to the default", async () => {
    const user = userEvent.setup();
    const claude = {
      id: "71000000-0000-4000-8000-000000000001",
      driverKind: "claude",
      displayName: "Claude work",
      enabled: true,
    };
    const codex = {
      id: "71000000-0000-4000-8000-000000000002",
      driverKind: "codex",
      displayName: "Codex",
      enabled: true,
    };
    const image = {
      id: "71000000-0000-4000-8000-000000000003",
      driverKind: "openai-image",
      displayName: "Images",
      enabled: true,
    };
    const providerController = {
      ...providerControllerFixture(),
      instances: [claude, codex, image, retiredAccount],
      observedByInstance: new Map([
        [codex.id, { capabilities: { backgroundCompaction: "supported" } }],
      ]),
    } as never;
    const settings = {
      ...defaultShellSettings(),
      accountCompaction: { [codex.id]: { autoCompactIdleMinutes: 60 } },
    } as never;
    const { props } = renderSettings({ ...COMPACTION_PAGE, providerController, settings });

    const accounts = screen.getByRole("region", { name: "Each account" });
    // An image profile and a retired driver cannot compact.
    expect(within(accounts).queryByText("Images")).toBeNull();
    expect(within(accounts).queryByText(retiredAccount.displayName)).toBeNull();
    // Each account is a fold row whose state stands at its end.
    const fold = (name: string) => {
      const details = within(accounts).getByText(name).closest("details");
      if (details === null) throw new Error(`No fold for ${name}`);
      return details;
    };
    expect(fold("Codex")).toHaveTextContent("1 own choice");
    const claudeRow = fold("Claude work");
    expect(claudeRow).toHaveTextContent("Uses the defaults");

    await user.click(within(claudeRow).getByText("Claude work"));
    // Only the rules that apply to Claude Code: no Octant-kept share, no
    // background switch its runtime does not take.
    expect(
      within(claudeRow)
        .getAllByRole("combobox")
        .map((select) => select.getAttribute("aria-label")),
    ).toEqual([
      "When the window fills for Claude work",
      "When a thread goes quiet for Claude work",
      "After a break for Claude work",
      "Between scheduled runs for Claude work",
      "Near a usage limit for Claude work",
    ]);
    const quiet = within(claudeRow).getByRole("combobox", {
      name: "When a thread goes quiet for Claude work",
    });
    expect(quiet).toHaveTextContent("Use default");
    // The default the choice follows is said in its row, so the choice fits the select.
    expect(quiet.closest("[data-setting-id]")).toHaveTextContent("Default: Never.");
    await user.click(quiet);
    await user.click(await screen.findByRole("option", { name: "After 15 minutes" }));
    expect(props.onSettingsChange).toHaveBeenLastCalledWith({
      accountCompaction: {
        [codex.id]: { autoCompactIdleMinutes: 60 },
        [claude.id]: { autoCompactIdleMinutes: 15 },
      },
    });

    const codexRow = fold("Codex");
    await user.click(within(codexRow).getByText("Codex"));
    const codexQuiet = within(codexRow).getByRole("combobox", {
      name: "When a thread goes quiet for Codex",
    });
    expect(codexQuiet).toHaveTextContent("After 1 hour");
    expect(
      within(codexRow).queryByRole("combobox", { name: "Background compaction for Codex" }),
    ).toBeNull();
    expect(within(codexRow).getByRole("button", { name: "Open Experimental" })).toBeVisible();
    await user.click(codexQuiet);
    await user.click(await screen.findByRole("option", { name: "Use default" }));
    expect(props.onSettingsChange).toHaveBeenLastCalledWith({ accountCompaction: {} });
  });

  it("offers Background compaction to an account whose conversation Octant keeps", async () => {
    const user = userEvent.setup();
    // A model endpoint reports no runtime background preparation: Octant
    // prepares its threads' summaries itself.
    const endpoint = {
      id: "71000000-0000-4000-8000-000000000004",
      driverKind: "openai-compatible",
      displayName: "Endpoint",
      enabled: true,
    };
    const providerController = {
      ...providerControllerFixture(),
      instances: [endpoint],
      observedByInstance: new Map([
        [endpoint.id, { capabilities: { backgroundCompaction: "unsupported" } }],
      ]),
    } as never;
    renderSettings({ ...COMPACTION_PAGE, providerController });

    const accounts = screen.getByRole("region", { name: "Each account" });
    const row = within(accounts).getByText("Endpoint").closest("details");
    if (row === null) throw new Error("No fold for Endpoint");
    await user.click(within(row).getByText("Endpoint"));
    expect(
      within(row)
        .getAllByRole("combobox")
        .map((select) => select.getAttribute("aria-label")),
    ).toEqual([
      "When the window fills for Endpoint",
      "When a thread goes quiet for Endpoint",
      "Near a usage limit for Endpoint",
      "Background compaction for Endpoint",
    ]);
  });

  it("compacts Octant threads at 85% by default and leaves runtimes to themselves", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings(COMPACTION_PAGE);
    const octant = screen.getByRole("combobox", { name: "Compact threads on Octant Harness" });
    const runtime = screen.getByRole("combobox", { name: "Compact threads on a provider's agent" });
    expect(octant).toHaveTextContent("At 85% full");
    expect(runtime).toHaveTextContent("Provider decides");
    await user.click(runtime);
    await user.click(await screen.findByRole("option", { name: "At 70% full" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({ autoCompactRuntimeWindowPercent: 70 });
    await user.click(octant);
    await user.click(await screen.findByRole("option", { name: "Never" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({ autoCompactOctantWindowPercent: null });
  });

  it("shows each Claude account's own compaction settings under the runtime share", async () => {
    const user = userEvent.setup();
    renderSettings({
      ...COMPACTION_PAGE,
      extensionClient: {
        runtimeCompactionDefaults: async () => ({
          claude: { autoCompact: true },
          claudeAccounts: [
            {
              providerInstanceId: "71000000-0000-4000-8000-000000000001",
              name: "Personal",
              autoCompact: false,
              idleCompaction: false,
            },
            {
              providerInstanceId: "71000000-0000-4000-8000-000000000002",
              name: "Work",
              autoCompact: true,
              autoCompactWindow: 180_000,
              modelWindows: [{ model: "claude-opus-4-6", window: 233_000 }],
              backgroundSummary: false,
            },
          ],
          codex: {},
        }),
      } as never,
    });

    await user.click(screen.getByLabelText("More about Compact threads on a provider's agent"));

    expect(
      await screen.findByText(
        /Your own settings: Personal has auto-compact off, idle compaction off; Work compacts by itself at 147K, claude-opus-4-6 at 200K, background summary off; Codex at its model's own limit\./,
      ),
    ).toBeVisible();
  });

  it("leaves quiet threads alone by default and compacts them after the time the person picks", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings(COMPACTION_PAGE);
    const idle = screen.getByRole("combobox", { name: "Compact quiet threads" });
    expect(idle).toHaveTextContent("Never");
    await user.click(idle);
    await user.click(await screen.findByRole("option", { name: "After 30 minutes" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({ autoCompactIdleMinutes: 30 });
  });

  it("offers to compact a Claude thread when the person returns by default, and saves the choice they pick", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings(COMPACTION_PAGE);
    const rule = screen.getByRole("combobox", { name: "Compact Claude threads after a break" });
    expect(rule).toHaveTextContent("When you return");
    await user.click(rule);
    await user.click(await screen.findByRole("option", { name: "Before it costs more" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({
      claudeQuietCompaction: "before-cache-expiry",
    });
    await user.click(rule);
    await user.click(await screen.findByRole("option", { name: "Never" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({ claudeQuietCompaction: "never" });
  });

  it("shows an older record's Before cache expiry switch as that choice", () => {
    renderSettings({
      ...COMPACTION_PAGE,
      settings: { ...defaultShellSettings(), claudeCacheCompaction: true },
    });
    expect(
      screen.getByRole("combobox", { name: "Compact Claude threads after a break" }),
    ).toHaveTextContent("Before it costs more");
  });

  it("leaves the limit rule off by default and turns it on at the share the person picks", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings(COMPACTION_PAGE);
    const limit = screen.getByRole("combobox", { name: "Compact near a usage limit" });
    expect(limit).toHaveTextContent("Never");
    await user.click(limit);
    await user.click(await screen.findByRole("option", { name: "At 90% used" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({ autoCompactLimitPercent: 90 });
  });

  it("leaves background compaction off by default and saves it when switched on", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings(COMPACTION_PAGE);
    const background = screen.getByRole("switch", { name: "Background compaction" });
    expect(background).not.toBeChecked();
    await user.click(background);
    expect(props.onSettingsChange).toHaveBeenCalledWith({ backgroundCompaction: true });
  });

  it("presents one section at a time, defaulting to General", () => {
    renderSettings();

    expect(screen.getByRole("navigation", { name: "Settings sections" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Settings" })).toBeInTheDocument();
    expectOpen("General");
    expect(screen.getByRole("heading", { name: "General" })).toBeInTheDocument();
    // Appearance is in the navigator but its content is not rendered.
    expect(screen.getByRole("button", { name: "Appearance" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Appearance" })).not.toBeInTheDocument();
    expect(screen.queryByRole("slider", { name: "Sidebar width" })).not.toBeInTheDocument();
  });

  it("offers no Thread filter row on the Sidebar page, since the filter is always a field", () => {
    renderSettings();
    navigateTo("Sidebar");

    expect(screen.getByRole("slider", { name: "Sidebar width" })).toBeInTheDocument();
    expect(screen.queryByText(/thread filter/i)).toBeNull();
    expect(screen.queryByRole("group", { name: /thread filter/i })).toBeNull();
  });

  it("opens a page on one compact heading, with no breadcrumb and no section index under four sections", () => {
    renderSettings();
    navigateTo("Text");

    // The list already names the page, so nothing above the heading repeats it.
    expect(screen.queryByRole("navigation", { name: /breadcrumb/i })).toBeNull();
    const heading = screen.getByRole("heading", { level: 1, name: "Text" });
    const header = heading.closest("header");
    // The one glyph is on the way back, drawn where the page has replaced the list.
    expect(
      [...(header?.querySelectorAll("svg") ?? [])].map((glyph) => glyph.closest("button")),
    ).toEqual([screen.getByRole("button", { name: "Back to Settings" })]);
    // No line explains the page under its title.
    expect(header?.querySelectorAll("p")).toHaveLength(0);
    // Text has one section here: too few for an index to save any scrolling.
    expect(document.querySelectorAll(".settings-card-section")).toHaveLength(1);
    expect(screen.queryByRole("navigation", { name: "On this page" })).toBeNull();
  });

  it("resets the Settings content scroll when navigating between sections", () => {
    renderSettings();
    const content = document.querySelector<HTMLElement>(".settings-view__content");
    if (content === null) throw new Error("Expected Settings content scroller");

    content.scrollTop = 480;
    navigateTo("Appearance");

    expect(content.scrollTop).toBe(0);
  });

  it("starts a search's results at their first, and a page opened from them at its top", async () => {
    const user = userEvent.setup();
    renderSettingsWithSearch("");
    navigateTo("Threads");
    const content = document.querySelector<HTMLElement>(".settings-view__content");
    if (content === null) throw new Error("Expected Settings content scroller");

    content.scrollTop = 946;
    await user.type(screen.getByRole("searchbox", { name: "Search settings" }), "computer");
    const listbox = await screen.findByRole("listbox", { name: "Settings search results" });
    expect(content.scrollTop).toBe(0);

    // Threads asks which computer only where there are several, so the row is not there.
    content.scrollTop = 946;
    await user.click(within(listbox).getByRole("option", { name: /^Computer\s*in Threads$/ }));
    expect(screen.getByRole("heading", { level: 1, name: "Threads" })).toHaveFocus();
    expect(content.scrollTop).toBe(0);
  });

  it("shows replies at low detail until another level is chosen on Threads", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings();
    navigateTo("Threads");

    const replyDetail = screen.getByRole("group", { name: "Reply detail" });
    expect(within(replyDetail).getByRole("button", { name: "Low" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("group", { name: "Reply detail setting" })).toHaveAccessibleDescription(
      "Thinking stays folded, and finished tool calls fold to one line.",
    );
    await user.click(within(replyDetail).getByRole("button", { name: "High" }));

    expect(props.onSettingsChange).toHaveBeenCalledWith({ replyDetail: "high" });
  });

  it("is a region in the window and not a dialog over it", () => {
    renderSettings({ onBack: vi.fn() });
    expect(screen.getByRole("region", { name: "Settings" })).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Back to app" })).toBeNull();
  });

  it("clears the search on Escape first, and leaves Settings on the next", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    const { onSearchChange } = renderSettingsWithSearch("mode", { onBack });
    const search = screen.getByRole("searchbox", { name: "Search settings" });
    await user.click(search);
    await user.keyboard("{Escape}");
    expect(onSearchChange).toHaveBeenLastCalledWith("");
    expect(search).toHaveFocus();
    expect(onBack).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("clears the search on Escape from the page too, and puts focus in the field", () => {
    const { onSearchChange } = renderSettingsWithSearch("mode", { onBack: vi.fn() });
    fireEvent.keyDown(screen.getByRole("main"), { key: "Escape" });
    expect(onSearchChange).toHaveBeenLastCalledWith("");
    expect(screen.getByRole("searchbox", { name: "Search settings" })).toHaveFocus();
  });

  it("gives a page picked from a search the keyboard, so the next Escape leaves", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    renderSettingsWithSearch("keybindings", { onBack });
    // The results go with the search, and the row that was pressed with them.
    await user.click(await screen.findByRole("option", { name: /^Keybindings\s*, page$/ }));
    expect(screen.getByRole("heading", { level: 1, name: "Keybindings" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("closes an open menu on Escape before it leaves Settings", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    renderSettings({
      onBack,
      themeController: {
        // Scenery behind the whole window takes the place of the sidebar's own background.
        draft: {
          ...DEFAULT_THEME_SETTINGS,
          appBackground: { ...DEFAULT_THEME_SETTINGS.appBackground, scope: "welcome" },
        },
        applyPatch: vi.fn(async () => true),
      } as never,
    });
    navigateTo("Sidebar");
    await user.click(screen.getByRole("combobox", { name: "Sidebar background type" }));
    expect(await screen.findByRole("listbox")).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(onBack).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("leaves on Escape after a press on a page's words or on the list's empty ground", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    renderSettings({ onBack });
    await user.click(screen.getByRole("heading", { level: 2, name: "Settings" }));
    await user.click(screen.getByRole("main"));
    // The part that scrolls holds the keyboard, so Page Down still moves it.
    expect(screen.getByRole("main")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("leaves an Escape pressed outside it, or already answered, alone", () => {
    const onBack = vi.fn();
    render(
      <>
        <button type="button">A thread&apos;s row</button>
        <SettingsView {...defaultProps()} onBack={onBack} />
      </>,
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "A thread's row" }), { key: "Escape" });
    const answered = createEvent.keyDown(screen.getByRole("main"), { key: "Escape" });
    answered.preventDefault();
    fireEvent(screen.getByRole("main"), answered);
    expect(onBack).not.toHaveBeenCalled();
  });

  it("stands with its list in the sidebar's place, where the search has the keyboard and Escape still leaves", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    const { rerender } = render(<BesideSidebar />);
    rerender(
      <BesideSidebar>
        <SettingsView
          {...defaultProps()}
          hostBridge={{ applicationIdentity: { productName: "Octant Nightly" } } as never}
          onBack={onBack}
          visit={1}
        />
      </BesideSidebar>,
    );
    const place = within(screen.getByRole("complementary", { name: "Threads" }));
    const view = within(screen.getByRole("region", { name: "Settings" }));
    const search = place.getByRole("searchbox", { name: "Search settings" });
    expect(search).toHaveFocus();
    expect(place.getByRole("heading", { level: 2, name: "Settings" })).toHaveClass("sr-only");
    expect(place.getByText("Nightly")).toBeVisible();
    // One list, and the page has Settings to itself.
    expect(view.queryByRole("navigation", { name: "Settings sections" })).toBeNull();
    expect(view.queryByRole("searchbox")).toBeNull();

    await user.click(place.getByRole("button", { name: "Threads" }));
    expect(view.getByRole("heading", { level: 1, name: "Threads" })).toBeVisible();
    expect(place.getByRole("button", { name: "Threads" })).toHaveAttribute("aria-current", "page");

    // The keys of what else the sidebar holds are not Settings' own.
    place.getByRole("button", { name: "A place" }).focus();
    await user.keyboard("{Escape}");
    expect(onBack).not.toHaveBeenCalled();
    search.focus();
    await user.keyboard("{Escape}");
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("keeps the keyboard on the same control when the sidebar is hidden and shown", async () => {
    const user = userEvent.setup();
    const window = (sidebar: boolean) => (
      <BesideSidebar sidebar={sidebar}>
        <SettingsView {...defaultProps()} visit={1} />
      </BesideSidebar>
    );
    const { rerender } = render(<BesideSidebar />);
    rerender(window(true));
    const view = within(screen.getByRole("region", { name: "Settings" }));
    expect(screen.getByRole("searchbox", { name: "Search settings" })).toHaveFocus();
    rerender(window(false));
    expect(view.getByRole("searchbox", { name: "Search settings" })).toHaveFocus();

    await user.tab();
    await user.keyboard("{ArrowDown}");
    expect(view.getByRole("button", { name: "Experimental" })).toHaveFocus();
    rerender(window(true));
    expect(view.queryByRole("button", { name: "Experimental" })).toBeNull();
    expect(screen.getByRole("button", { name: "Experimental" })).toHaveFocus();
  });

  it("puts focus in the search field when it opens beside its page list", () => {
    renderSettings({ onBack: vi.fn(), visit: 1 });
    expect(screen.getByRole("searchbox", { name: "Search settings" })).toHaveFocus();
  });

  it("puts focus on the setting a link names, not in the search field", () => {
    renderSettings({
      initialDeepLink: { section: "sidebar", setting: "sidebar-activity-rows" },
      visit: 1,
    });
    expect(screen.getByRole("searchbox", { name: "Search settings" })).not.toHaveFocus();
    expect(document.activeElement?.closest("[data-setting-id]")).toHaveAttribute(
      "data-setting-id",
      "sidebar-activity-rows",
    );
  });

  it("opens on the page last used in this window, else on General", () => {
    const lastPage = { current: undefined };
    const { unmount } = renderSettings({ lastPage });
    expectOpen("General");
    navigateTo("Appearance");
    unmount();
    const { unmount: leave } = renderSettings({ lastPage });
    expectOpen("Appearance");
    leave();
    renderSettings({ lastPage, initialDeepLink: { section: "browser" } });
    expectOpen("Browser");
  });

  it("marks the active section in the navigator and switches on click", () => {
    renderSettings();

    expect(screen.getByRole("button", { name: "General" })).toHaveAttribute("aria-current", "page");
    navigateTo("Appearance");
    expect(screen.getByRole("button", { name: "Appearance" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("heading", { name: "Appearance" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "General" })).not.toBeInTheDocument();
  });

  it("manages the serving computer through the browser window and confirms its fleet update once", async () => {
    const requests: Array<{ action: string; requestId?: string }> = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      expect(String(url)).toBe("http://127.0.0.1:4100/api/host-control/update");
      expect(new Headers(init?.headers).get("x-octant-window-capability")).toBe(
        "window-capability",
      );
      const request = JSON.parse(String(init?.body));
      requests.push(request);
      if (request.action === "inspect") {
        const snapshot = makeSnapshot();
        return Response.json({ ...snapshot, policy: { ...snapshot.policy, ring: "candidate" } });
      }
      return Response.json({
        requestId: request.requestId,
        hostKind: "headless",
        ring: "candidate",
        state: request.action === "start" ? "updated" : "update-available",
        fromVersion: "0.2.0",
        toVersion: "0.3.0",
      });
    });
    renderSettings({
      hostUpdatePort: {
        baseUrl: "http://127.0.0.1:4100",
        windowCapability: "window-capability",
        fetch,
      },
    });
    expect(await screen.findByText(/^Octant 0\.2\.0 · Preview · (?!self-managed)/)).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Automatic updates" })).toBeVisible();
    expect(requests.map((r) => r.action)).toEqual(["inspect"]);
    fireEvent.click(screen.getByRole("button", { name: "Update all computers…" }));
    const list = await screen.findByRole("list", { name: "Connected computers" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText("Octant 0.2.0 → 0.3.0")).toBeVisible();
    const prepare = requests.find((r) => r.action === "prepare");
    expect(prepare).toMatchObject({
      expectedCurrentVersion: "0.2.0",
      ring: "candidate",
      requestId: expect.any(String),
    });
    expect(requests.some((r) => r.action === "start")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Update 1 computer" }));
    await waitFor(() =>
      expect(requests.filter((r) => r.action === "start")).toEqual([
        expect.objectContaining({
          requestId: prepare?.requestId,
          expectedCurrentVersion: "0.2.0",
          ring: "candidate",
        }),
      ]),
    );
  });

  it("holds the profile on General and what Octant tells you on Notifications", () => {
    renderSettings();
    // The profile is one row at the top, under no heading of its own.
    const profileRow = screen.getByRole("group", { name: "Your profile setting" });
    expect(profileRow.closest("details")).toBeNull();
    expect(within(profileRow).getByRole("button", { name: "Edit" })).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Updates" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Desktop notifications" })).toBeNull();
    const pages = screen.getByRole("navigation", { name: "Settings sections" });
    expect(within(pages).queryByRole("button", { name: "Profile" })).toBeNull();
    expect(within(pages).queryByRole("button", { name: "Access" })).toBeNull();
    navigateTo("Notifications");
    expectOpen("Notifications");
    expect(screen.getByRole("heading", { name: "Desktop notifications" })).toBeVisible();
  });

  it("says the profile is kept on the host's computer, which a Linux host does not call a Mac", () => {
    const props = defaultProps();
    const { unmount } = render(
      <HostPlatformContext.Provider value="linux">
        <SettingsView {...props} />
      </HostPlatformContext.Provider>,
    );
    expect(
      screen.getByText(
        "Kept on this computer, and used as the author of commits when Git has none.",
      ),
    ).toBeVisible();
    unmount();

    render(
      <HostPlatformContext.Provider value="darwin">
        <SettingsView {...props} />
      </HostPlatformContext.Provider>,
    );
    expect(
      screen.getByText("Kept on this Mac, and used as the author of commits when Git has none."),
    ).toBeVisible();
  });

  it("promises no use of a Linux computer's own apps on the Computer use page", () => {
    render(
      <HostPlatformContext.Provider value="linux">
        <SettingsView {...defaultProps()} initialDeepLink={{ section: "computer-use" }} />
      </HostPlatformContext.Provider>,
    );
    expect(screen.getByRole("group", { name: "Computer use setting" })).toHaveTextContent(
      "Lets you and agents use disposable desktops here.",
    );
    expect(screen.queryByText(/use apps on this/)).toBeNull();
  });

  it("keeps links to the pages folded into General and Permissions on the page that holds them now", () => {
    const notifications = renderSettings({ initialDeepLink: { section: "notifications" } });
    expectOpen("Notifications");
    notifications.unmount();
    const profile = renderSettings({ initialDeepLink: { section: "profile" } });
    expectOpen("General");
    profile.unmount();
    const { unmount } = renderSettings({
      initialDeepLink: { section: "profile", setting: "user-profile" },
    });
    expectOpen("General");
    expect(screen.getByLabelText("Name")).toBeVisible();
    unmount();
    renderSettings({ initialDeepLink: { section: "access", setting: "safe-networks" } });
    expectOpen("Permissions");
  });

  it.each([
    ["chat", "Threads"],
    ["work", "Threads"],
    ["background", "Appearance"],
    ["sync", "Computers & devices"],
    ["octant-connect", "Computers & devices"],
    ["device-tools", "Computer use"],
    ["github", "Integrations"],
    ["linear", "Integrations"],
    ["todos", "Data & storage"],
    ["coordinators", "Orchestration"],
  ] as const)(
    "opens a link to the folded %s page on %s, which has no row of its own",
    (section, page) => {
      renderSettings({ initialDeepLink: decodeSettingsDeepLink({ section }) });
      expectOpen(page);
      const rail = screen.getByRole("navigation", { name: "Settings sections" });
      for (const folded of [
        "Chat",
        "Work",
        "Chat & Work",
        "Instructions & replies",
        "Threads & files",
        "Background",
        "Remote access",
        "Sync",
        "Octant Connect",
        "Code",
        "Device tools",
        "GitHub",
        "Linear",
        "To-dos",
      ]) {
        expect(within(rail).queryByRole("button", { name: folded })).toBeNull();
      }
    },
  );

  it("holds text conversations and folder threads in one closed fold at the end of Threads", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings({
      folderlessThreadController: folderlessThreadControllerFixture(),
      checkoutThreadController: checkoutThreadControllerFixture(),
      folderSettings: {
        busy: false,
        message: undefined,
        settings: { defaultAccess: "ask-first", strict: false, restartContinuation: true },
        update: vi.fn(async () => true),
      } as never,
    });
    navigateTo("Threads");
    const headings = within(screen.getByRole("main"))
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual([
      "Access",
      "New threads",
      "Composer",
      "Replies",
      "Settled threads",
      "Visibility and defaults",
    ]);

    const title = screen.getByText("Text conversations and folder threads");
    const fold = title.closest("details");
    if (fold === null) throw new Error("The thread visibility controls are missing.");
    expect(fold).not.toHaveAttribute("open");
    // Closed, it says whether either kind is out of New thread.
    expect(within(fold).getByText("Both shown")).toBeVisible();
    await user.click(title);
    expect(fold).toHaveAttribute("open");

    // Each kind keeps whether it shows, whether it suggests, and its defaults.
    const chat = within(within(fold).getByRole("form", { name: "Text conversations" }));
    expect(chat.getByRole("switch", { name: "Show text conversations" })).toBeChecked();
    expect(
      chat.getByRole("switch", { name: "Suggest my next message in text conversations" }),
    ).toBeChecked();
    expect(chat.getByRole("combobox", { name: "Search used for research" })).toBeVisible();
    const work = within(within(fold).getByRole("group", { name: "Folder threads" }));
    expect(work.getByRole("switch", { name: "Show folder threads" })).toBeChecked();
    expect(
      work.getByRole("switch", { name: "Suggest my next message in folder threads" }),
    ).toBeChecked();
    expect(work.getByRole("group", { name: "Default access for folder threads" })).toBeVisible();

    await user.click(work.getByRole("switch", { name: "Show folder threads" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({ folderThreadsEnabled: false });
  });

  it("keeps visibility controls available when both scopes are hidden", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings({
      settings: {
        ...defaultShellSettings(),
        textThreadsEnabled: false,
        folderThreadsEnabled: false,
      },
    });
    navigateTo("Threads");
    expect(screen.getByText("Both hidden")).toBeVisible();
    await user.click(screen.getByText("Text conversations and folder threads"));
    const show = screen.getByRole("switch", { name: "Show text conversations" });
    expect(show).not.toBeChecked();
    await user.click(show);
    expect(props.onSettingsChange).toHaveBeenCalledWith({ textThreadsEnabled: true });
  });

  it.each([
    ["Threads", 4],
    ["Navigator & background tasks", 1],
  ] as const)(
    "offers a quiet way to Providers & Models from every model row on %s while no provider is ready",
    async (page, rows) => {
      const user = userEvent.setup();
      renderSettings({
        folderlessThreadController: folderlessThreadControllerFixture(),
        checkoutThreadController: checkoutThreadControllerFixture(),
        folderSettings: {
          busy: false,
          message: undefined,
          settings: { defaultAccess: "ask-first", strict: false, restartContinuation: true },
          update: vi.fn(async () => true),
        } as never,
        providerController: providerControllerFixture(),
        discoveryController: discoveryControllerFixture(),
      });
      navigateTo(page);
      for (const fold of document.querySelectorAll("details")) fold.open = true;
      const setups = screen.getAllByRole("button", { name: "Set up a provider" });
      expect(setups).toHaveLength(rows);
      for (const setup of setups) {
        expect(setup).toBeEnabled();
        expect(setup).toHaveAttribute("data-variant", "secondary");
      }
      expect(screen.queryByText("No provider ready")).toBeNull();

      const last = setups.at(-1);
      if (last === undefined) throw new Error("Expected a setup button");
      await user.click(last);
      expectOpen("Providers & Models");
    },
  );

  it("opens Providers & Models from an experimental switch whose account is missing", async () => {
    const user = userEvent.setup();
    renderSettings({
      providerController: providerControllerFixture(),
      discoveryController: discoveryControllerFixture(),
      initialDeepLink: { section: "experimental" },
    });
    const row = screen.getByRole("group", { name: "Claude Code Mode setting" });
    await user.click(within(row).getByRole("button", { name: "Open Providers & Models" }));
    expectOpen("Providers & Models");
  });

  describe("Octant Harness's page", () => {
    const listed = () => settingsList().queryByRole("button", { name: "Octant Harness" });
    const withEndpoint = () => {
      const { controller } = harnessProviders({ instances: [GATEWAY], seen: [GATEWAY_SEEN] });
      return { ...controller, readInstances: () => controller.instances } as ProviderController;
    };

    it("is in the list while the harness is on or the computer keeps an endpoint, and not otherwise", () => {
      const { props, rerender } = renderSettings({
        providerController: providerControllerFixture(),
        discoveryController: discoveryControllerFixture(),
        // The list opens under Models, where its row would be.
        initialDeepLink: { section: "providers" },
      });
      expect(listed()).toBeNull();
      rerender(<SettingsView {...props} settings={shellSettings(true)} />);
      expect(listed()).toBeVisible();
      // Voice, images and titles go on using an endpoint with the harness off.
      rerender(<SettingsView {...props} providerController={withEndpoint()} />);
      expect(listed()).toBeVisible();
    });

    it("turns on under Experimental, which then opens its page", async () => {
      const user = userEvent.setup();
      const { props, rerender } = renderSettings({
        providerController: providerControllerFixture(),
        initialDeepLink: { section: "experimental" },
      });
      const row = screen.getByRole("group", { name: "Octant Harness setting" });
      expect(within(row).queryByRole("button", { name: "Open its settings" })).toBeNull();
      await user.click(within(row).getByRole("switch", { name: "Octant Harness" }));
      expect(props.onSettingsChange).toHaveBeenCalledExactlyOnceWith({
        octantHarness: defaultOctantHarnessSettings(true),
      });

      rerender(<SettingsView {...props} settings={shellSettings(true)} />);
      await user.click(within(row).getByRole("button", { name: "Open its settings" }));
      expectOpen("Octant Harness");
    });

    it.each([undefined, "advisor", "model-endpoints", "harness-model-silence"])(
      "answers a link to it (%s) with its switch while there is nothing else to show",
      async (setting) => {
        renderSettings({
          providerController: providerControllerFixture(),
          initialDeepLink: decodeSettingsDeepLink({
            section: "harness",
            ...(setting === undefined ? {} : { setting }),
          }),
        });
        expectOpen("Experimental");
        await waitFor(() =>
          expect(screen.getByRole("switch", { name: "Octant Harness" })).toHaveFocus(),
        );
      },
    );

    it.each([
      "sign in with chatgpt",
      "verify tools",
      "price",
      "ollama",
      "harness instructions",
      "system prompt",
      "bash",
      "command output",
      "retry",
      "silent model",
    ])(
      "answers a search for %s with its switch, until the page is in the list and answers alone",
      (search) => {
        const found = () =>
          within(screen.getByRole("listbox", { name: "Settings search results" }))
            .getAllByRole("option")
            .map((option) => option.textContent);
        const { props, rerender } = renderSettings({
          providerController: providerControllerFixture(),
          search,
        });
        expect(found()).toContainEqual(
          expect.stringMatching(/^Octant Harness\s*in General › Experimental/),
        );

        rerender(<SettingsView {...props} settings={shellSettings(true)} />);
        expect(found()).toContainEqual(expect.stringMatching(/in Models › Octant Harness/));
        expect(found()).not.toContainEqual(expect.stringMatching(/› Experimental/));
      },
    );

    it("says by the limit that a change was not saved, and not again over the page", async () => {
      const user = userEvent.setup();
      renderSettings({
        onSettingsChange: vi.fn(async () => false),
        readSettingsRefusal: () => "This computer does not have that setting.",
        providerController: providerControllerFixture(),
        settings: shellSettings(true),
        initialDeepLink: { section: "harness" },
      });
      const tries = screen.getByRole("spinbutton", { name: "Tries when a service is busy" });
      await user.clear(tries);
      await user.type(tries, "7{Enter}");

      const row = screen.getByRole("group", { name: "Tries when a service is busy setting" });
      expect(await within(row).findByRole("alert")).toHaveTextContent(
        "This change was not saved. This computer does not have that setting.",
      );
      expect(tries).toHaveValue(5);
      expect(screen.getAllByText(/was not saved/)).toHaveLength(1);
    });

    it("says over the Experimental page that the switch there was not saved", async () => {
      const user = userEvent.setup();
      renderSettings({
        onSettingsChange: vi.fn(async () => false),
        providerController: providerControllerFixture(),
        initialDeepLink: { section: "experimental" },
      });
      const own = screen.getByRole("switch", { name: "Octant Harness" });
      await user.click(own);
      expect(
        await screen.findByText("Your last change here was not saved. Make it again to save it."),
      ).toBeVisible();
      expect(own).not.toBeChecked();
    });

    it("opens its endpoints from Voice while it is off and not in the list, and stays there", async () => {
      const user = userEvent.setup();
      renderSettings({
        providerController: providerControllerFixture(),
        initialDeepLink: { section: "voice" },
      });
      expect(listed()).toBeNull();
      await user.click((await screen.findAllByRole("button", { name: "Open Octant Harness" }))[0]!);
      expectOpen("Octant Harness");
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Add endpoint" })).toHaveFocus(),
      );
      expect(screen.getByRole("switch", { name: "Use Octant Harness" })).not.toBeChecked();
      // Another page takes its row out of the list again.
      navigateTo("Voice, images & video");
      expect(listed()).toBeNull();
    });

    it.each([
      ["Voice, images & video", "Open Octant Harness"],
      ["Experimental", "Open its settings"],
    ])(
      "opens this computer's from %s, whichever computer Providers was last set to",
      async (page, action) => {
        const user = userEvent.setup();
        renderSettings({
          hostFederationTransports: {
            list: () => [
              {
                kind: "local",
                hostId: LOCAL_HOST_ID,
                displayName: "Linden",
                state: { kind: "local-ready" },
              },
              {
                kind: "remote",
                hostId: decodeHostId("70000000-0000-4000-8000-000000000001"),
                displayName: "Birch",
                state: { kind: "unavailable", reason: "offline" },
              },
            ],
            get: () => undefined,
            subscribe: () => () => undefined,
          } as unknown as HostFederationTransports,
          providerController: providerControllerFixture(),
          discoveryController: discoveryControllerFixture(),
          settings: shellSettings(true),
          initialDeepLink: { section: "providers" },
        });
        await user.click(screen.getByRole("combobox", { name: "Computer" }));
        await user.click(await screen.findByRole("option", { name: "Birch (offline)" }));
        expect(await screen.findByText("Birch is offline")).toBeVisible();

        navigateTo(page);
        await user.click((await screen.findAllByRole("button", { name: action }))[0]!);
        expectOpen("Octant Harness");
        expect(screen.getByRole("combobox", { name: "Computer" })).toHaveTextContent("Linden");
        expect(screen.queryByText("Birch is offline")).toBeNull();
      },
    );
  });

  it("focuses a Chat row from a link written for the old Chat page", () => {
    renderSettings({
      folderlessThreadController: folderlessThreadControllerFixture(),
      initialDeepLink: { section: "threads", setting: "text-research-backend" },
    });
    expectOpen("Threads");
    // Its row is in the closed fold, which the link opens.
    expect(screen.getByRole("combobox", { name: "Search used for research" })).toHaveFocus();
  });

  it("lands a coordinator limit's old Permissions link on its row on Orchestration", () => {
    renderSettings({
      initialDeepLink: { section: "permissions", setting: "coordinators-per-project" },
    });
    expectOpen("Orchestration");
    const row = screen.getByRole("group", { name: "Coordinators per Project setting" });
    expect(row).toHaveAttribute("data-focused", "true");
    expect(row).toContainElement(document.activeElement as HTMLElement);
  });

  it("lands a limit's old Permissions link on its row on Limits", () => {
    renderSettings({
      initialDeepLink: { section: "permissions", setting: "pull-request-watch-days" },
    });
    expectOpen("Limits");
    const row = document.querySelector<HTMLElement>('[data-setting-id="pull-request-watch-days"]');
    expect(row).toContainElement(document.activeElement as HTMLElement);
    expect(
      within(screen.getByRole("main"))
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual([
      "Changed limits",
      "Agents and spending",
      "Tool steps",
      "Wake-ups and messages",
      "Octant Shield",
      "Pull requests",
      "Waiting",
    ]);
  });

  it("leaves no limit behind on Permissions", () => {
    renderSettings();
    navigateTo("Permissions");
    expect(screen.queryByRole("heading", { name: "Tool steps" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Wake-ups and messages" })).toBeNull();
    expect(screen.queryByRole("spinbutton", { name: "Coordinators per Project" })).toBeNull();
  });

  it("lands Device tools' old link on its row at the end of Computer use", () => {
    renderSettings({
      hostBridge: {
        getManagedToolsStatus: vi.fn(async () => new Promise<never>(() => undefined)),
      } as never,
      initialDeepLink: { section: "device-tools", setting: "managed-tools-update-check" },
    });
    expectOpen("Computer use");
    expect(
      screen.getByRole("group", { name: "Device tools update check setting" }),
    ).toHaveAttribute("data-focused", "true");
    // Each row on the page has a name no other row has.
    const names = screen.getAllByTestId("setting-row").map((row) => row.getAttribute("aria-label"));
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
  });

  it("lands To-dos' old link on its row on Data & storage", () => {
    const props: SettingsViewProps = {
      initialDeepLink: { section: "todos", setting: "todo-list-host" },
      nativeBoundsAvailable: true,
      onResetLayout: vi.fn(),
      onResetNativeBounds: vi.fn(),
      onSearchChange: vi.fn(),
      onSettingsChange: vi.fn(),
      search: "",
      settings: defaultShellSettings(),
      sidebarVibrancySupported: true,
    };
    render(
      <TodoListHostSettingsContext.Provider
        value={{
          read: {
            status: "ready",
            view: decodeTodoListHostView({
              kind: "todo-list-host",
              thisHostId: "11111111-1111-4111-8111-111111111111",
              choice: { kind: "this-host" },
              ownListEmpty: true,
            }),
          },
          computers: [],
          choose: vi.fn(async () => undefined),
        }}
      >
        <SettingsView {...props} />
      </TodoListHostSettingsContext.Provider>,
    );
    expectOpen("Data & storage");
    expect(screen.getByRole("heading", { level: 2, name: "Notebook" })).toBeVisible();
    expect(screen.getByRole("group", { name: "Keep to-dos and notes on setting" })).toHaveAttribute(
      "data-focused",
      "true",
    );
  });

  it("keeps links to settings moved out of Host and Data on the pages that hold them now", () => {
    const { unmount } = renderSettings({
      initialDeepLink: { section: "host", setting: "host-automation-notifications" },
    });
    expectOpen("Notifications");
    unmount();
    renderSettings({ initialDeepLink: { section: "data", setting: "browser-site-approvals" } });
    expectOpen("Permissions");
  });

  it("moves keyboard shortcuts out of General into a dedicated section", () => {
    renderSettings();

    expect(screen.queryByRole("heading", { name: "Keyboard shortcuts" })).not.toBeInTheDocument();
    navigateTo("Keybindings");

    expectOpen("Keybindings");
    // The title names the shortcuts; their areas are the page's section links.
    expect(screen.queryByRole("heading", { name: "Keyboard shortcuts" })).not.toBeInTheDocument();
    const outline = screen.getByRole("navigation", { name: "On this page" });
    expect(
      within(outline)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(expect.arrayContaining(["App", "Composer", "Terminal", "Typing in the composer"]));
    expect(
      screen.getByRole("button", { name: "Change the shortcut for Open the command palette" }),
    ).toBeVisible();
  });

  describe("where its area has room for one column", () => {
    let restore = () => {};
    beforeEach(() => {
      restore = drawSettingsInOneColumn();
    });
    afterEach(() => restore());

    it("opens as an index that a page replaces, with a way back to the row it came from", async () => {
      const user = userEvent.setup();
      renderSettings({ onBack: vi.fn(), visit: 1 });

      // A phone's keyboard stays down: the name takes focus, not the field.
      expect(screen.getByRole("heading", { level: 2, name: "Settings" })).toHaveFocus();
      expect(screen.getByRole("searchbox", { name: "Search settings" })).toBeVisible();
      expect(screen.queryByRole("heading", { level: 1 })).toBeNull();

      await user.click(screen.getByRole("button", { name: "Appearance" }));
      expect(screen.getByRole("heading", { level: 1, name: "Appearance" })).toHaveFocus();
      expect(screen.queryByRole("navigation", { name: "Settings sections" })).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();

      await user.click(screen.getByRole("button", { name: "Back to Settings" }));
      expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
      expect(screen.getByRole("button", { name: "Appearance" })).toHaveFocus();
    });

    it("has the open page's parts as tabs beside its title, and the pages alone in its index", async () => {
      const user = userEvent.setup();
      renderSettings({ onBack: vi.fn(), visit: 1 });
      await user.click(screen.getByRole("button", { name: "Computers & devices" }));
      const own = await screen.findByRole("tablist", { name: "Parts of Computers & devices" });
      expect(within(own).getByRole("tab", { selected: true })).toHaveTextContent("Devices");
      await user.click(within(own).getByRole("tab", { name: "Connections" }));
      expect(within(own).getByRole("tab", { selected: true })).toHaveTextContent("Connections");
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Computers & devices");

      await user.click(screen.getByRole("button", { name: "Back to Settings" }));
      await user.click(screen.getByRole("button", { name: "Appearance" }));
      const parts = screen.getByRole("tablist", { name: "Parts of Appearance" });
      expect(within(parts).getAllByRole("tab")).toHaveLength(3);
      await user.click(within(parts).getByRole("tab", { name: "Text" }));
      expect(within(parts).getByRole("tab", { selected: true })).toHaveTextContent("Text");
      expect(await screen.findByRole("heading", { name: "Reading" })).toBeVisible();
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Appearance");

      await user.click(screen.getByRole("button", { name: "Back to Settings" }));
      expect(screen.getByRole("button", { name: "Appearance" })).toHaveFocus();
      expect(settingsList().queryByRole("button", { name: "Text" })).toBeNull();
    });

    it("opens a linked page as the page, not the index", () => {
      renderSettings({ initialDeepLink: { section: "browser" }, visit: 1 });
      expect(screen.getByRole("heading", { level: 1, name: "Browser & apps" })).toHaveFocus();
      expect(screen.getByRole("button", { name: "Back to Settings" })).toBeVisible();
    });

    it("shows the field above what a search found, and the index again when it is cleared", async () => {
      const user = userEvent.setup();
      renderSettingsWithSearch("", { onBack: vi.fn(), visit: 1 });
      await user.type(screen.getByRole("searchbox", { name: "Search settings" }), "theme");
      expect(screen.getByRole("heading", { level: 1, name: "Search settings" })).toBeVisible();
      expect(screen.getByRole("searchbox", { name: "Search settings" })).toBeVisible();
      expect(screen.queryByRole("navigation", { name: "Settings sections" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Back to Settings" })).toBeNull();
      await user.keyboard("{Escape}");
      expect(screen.getByRole("navigation", { name: "Settings sections" })).toBeVisible();
    });

    it("goes on showing the page that was open beside the list when the room shrinks", () => {
      restore();
      renderSettings({ onBack: vi.fn(), visit: 1 });
      navigateTo("Appearance");
      restore = drawSettingsInOneColumn();
      expect(screen.getByRole("heading", { level: 1, name: "Appearance" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Back to Settings" })).toBeVisible();
    });

    it("keeps the keyboard on a part as the sidebar turns its tab into a row and back", async () => {
      const user = userEvent.setup();
      // The window's own control takes the keyboard from a sidebar that goes with it.
      const takeKeyboard = (control: HTMLButtonElement | null) => control?.focus();
      const window = (sidebar: boolean) => (
        <BesideSidebar sidebar={sidebar}>
          {sidebar ? null : (
            <button ref={takeKeyboard} type="button">
              Show sidebar
            </button>
          )}
          <SettingsView {...defaultProps()} visit={1} />
        </BesideSidebar>
      );
      const { rerender } = render(window(false));
      await user.click(screen.getByRole("button", { name: "Appearance" }));
      await user.click(screen.getByRole("tab", { name: "Text" }));
      rerender(window(true));
      expect(settingsList().getByRole("button", { name: "Text" })).toHaveFocus();
      rerender(window(false));
      expect(screen.getByRole("tab", { name: "Text" })).toHaveFocus();
    });

    it("leaves the keyboard in a field of the page a search opened as the sidebar takes the list", async () => {
      const user = userEvent.setup();
      function Window(props: { readonly sidebar: boolean }) {
        const [search, setSearch] = useState("");
        return (
          <BesideSidebar sidebar={props.sidebar}>
            <SettingsView
              {...defaultProps()}
              onSearchChange={setSearch}
              search={search}
              visit={1}
            />
          </BesideSidebar>
        );
      }
      const { rerender } = render(<Window sidebar={false} />);
      // The field takes what was typed, and goes out of sight with the list as Enter opens the page.
      await user.click(screen.getByRole("searchbox", { name: "Search settings" }));
      await user.keyboard("captures kept{Enter}");
      const field = screen.getByRole("spinbutton", { name: "Captures kept per thread" });
      await user.click(field);
      rerender(<Window sidebar />);
      expect(field).toHaveFocus();
    });

    it("keeps the keyboard in Settings as its area gets room for two columns and loses it", async () => {
      const user = userEvent.setup();
      const onBack = vi.fn();
      const watched = new Map<Element, () => void>();
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(private readonly changed: () => void) {}
          observe(element: Element) {
            watched.set(element, this.changed);
          }
          unobserve() {}
          disconnect() {}
        },
      );
      onTestFinished(() => {
        vi.unstubAllGlobals();
      });
      const resized = () =>
        act(() => watched.get(screen.getByRole("region", { name: "Settings" }))?.());
      const twoColumns = () => {
        restore();
        resized();
      };
      const oneColumn = () => {
        restore = drawSettingsInOneColumn();
        resized();
      };
      renderSettings({ onBack, visit: 1 });
      await user.click(screen.getByRole("button", { name: "Appearance" }));
      await user.click(screen.getByRole("tab", { name: "Text" }));
      twoColumns();
      expect(settingsList().getByRole("button", { name: "Text" })).toHaveFocus();

      // A row the keyboard only passes opens nothing, as a row or as a tab.
      await user.keyboard("{ArrowUp}");
      oneColumn();
      expect(screen.getByRole("tab", { name: "Appearance" })).toHaveFocus();
      expect(screen.getByRole("tab", { name: "Text" })).toHaveAttribute("aria-selected", "true");

      // What has no place on the page leaves it to the page's name.
      twoColumns();
      await user.keyboard("{Home}");
      expect(settingsList().getByRole("button", { name: "General" })).toHaveFocus();
      oneColumn();
      expect(screen.getByRole("heading", { level: 1, name: "Appearance" })).toHaveFocus();
      twoColumns();
      await user.click(screen.getByRole("searchbox", { name: "Search settings" }));
      oneColumn();
      expect(screen.getByRole("heading", { level: 1, name: "Appearance" })).toHaveFocus();
      await user.keyboard("{Escape}");
      expect(onBack).toHaveBeenCalledOnce();
    });
  });

  it("offers no way back to the list while the list stands beside the page", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");
    // Named inside Settings: a button's own display is a utility of one class,
    // and which stylesheet arrives last is not the same in every window.
    expect(styles).toMatch(/\n\.settings-view \.settings-view__back \{[^}]*display: none;/);
    expect(oneColumnRules()).toMatch(
      /\.settings-view\[data-view="page"\] \.settings-view__back \{\s*display: inline-flex;/,
    );
  });

  it("clears Settings search from an app-owned control and returns focus to the field", async () => {
    const user = userEvent.setup();
    const { onSearchChange } = renderSettingsWithSearch("mode");

    const search = screen.getByRole("searchbox", { name: "Search settings" });
    await user.click(screen.getByRole("button", { name: "Clear settings search" }));

    expect(onSearchChange).toHaveBeenLastCalledWith("");
    expect(search).toHaveFocus();
  });

  it("returns focus to the search field from No settings match's Clear search", async () => {
    const user = userEvent.setup();
    const { onSearchChange } = renderSettingsWithSearch("qqqzzz");

    await user.click(screen.getByRole("button", { name: "Clear search" }));

    expect(onSearchChange).toHaveBeenLastCalledWith("");
    expect(screen.getByRole("searchbox", { name: "Search settings" })).toHaveFocus();
  });

  it("clears the search on Escape without letting Escape leave Settings", async () => {
    const user = userEvent.setup();
    const { onSearchChange } = renderSettingsWithSearch("mode");
    // The window listens for Escape too.
    const pageDismiss = vi.fn();
    const onDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") pageDismiss();
    };
    document.addEventListener("keydown", onDocumentKeyDown);
    try {
      await user.click(screen.getByRole("searchbox", { name: "Search settings" }));
      await user.keyboard("{Escape}");
      expect(onSearchChange).toHaveBeenLastCalledWith("");
      expect(pageDismiss).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", onDocumentKeyDown);
    }
  });

  it("leaves Find to the keybindings editor when focus is inside it", () => {
    renderSettings();
    const editor = document.createElement("div");
    editor.className = "monaco-editor";
    const editorInput = document.createElement("textarea");
    editor.append(editorInput);
    document.body.append(editor);
    try {
      editorInput.focus();
      fireEvent.keyDown(editorInput, { key: "f", metaKey: true });
      expect(editorInput).toHaveFocus();
      fireEvent.keyDown(document.body, { key: "f", metaKey: true });
      expect(screen.getByRole("searchbox", { name: "Search settings" })).toHaveFocus();
    } finally {
      editor.remove();
    }
  });

  it("says a mixed page's scope once at its foot, naming what differs, not on every row", () => {
    renderSettings();

    const scope = screen.getByText(
      "Applies to this app, except Default folder, Thread board and Zen workspace, which apply to this computer.",
    );
    expect(scope).toBeVisible();
    const last = within(screen.getByRole("main")).getAllByTestId("setting-row").at(-1)!;
    expect(last.compareDocumentPosition(scope) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const general = screen.getByRole("heading", { name: "General" }).closest("section")!;
    const firstRow = within(general).getAllByTestId("setting-row")[0]!;
    expect(within(firstRow).queryByText("This app")).toBeNull();
  });

  it.each([
    ["notifications", /paired phones|automation updates/],
    ["editor", /Language servers|Debug adapters/],
    ["orchestration", /Agents|Coordinator playbooks/],
    ["worktrees", /Worktree location/],
    ["threads", /Default model|folder threads/],
    ["usage", /Show spend ceiling/],
    ["sidebar", /suggest groups|into groups/],
  ] as const)(
    "leaves rows this window cannot draw out of the scope line on %s",
    (section, notDrawn) => {
      renderSettings({ initialDeepLink: { section } });

      const line = within(screen.getByRole("main")).queryByText(/^Applies to/);
      expect(line?.textContent ?? "").not.toMatch(notDrawn);
    },
  );

  // Every page with rows of both kinds, so a new one is held to it as well.
  it.each(
    octantSettingsRegistry.sections
      .filter(({ settings }) =>
        (["app", "host"] as const).every((scope) => settings.some((row) => row.scope === scope)),
      )
      .map(({ id }) => id),
  )("names in the scope line of %s only what stands on the page", async (section) => {
    const loaded: Partial<SettingsViewProps> = {
      folderlessThreadController: folderlessThreadControllerFixture(),
      checkoutThreadController: checkoutThreadControllerFixture(),
      settings: { ...defaultShellSettings(), threadFoldersEnabled: true },
      usageClient: { query: vi.fn(() => new Promise(() => {})) } as never,
      folderSettings: {
        busy: false,
        message: undefined,
        settings: { defaultAccess: "ask-first", strict: false, restartContinuation: true },
        update: vi.fn(async () => true),
      } as never,
    };
    for (const window of [{}, loaded]) {
      const { unmount } = renderSettings({ ...window, initialDeepLink: { section } });
      const main = within(screen.getByRole("main"));
      const line = main.queryByText(/^Applies to/)?.textContent ?? "";
      for (const name of namesInScopeLine(line)) {
        expect(await main.findAllByText(name), `${name}, named in "${line}"`).not.toHaveLength(0);
      }
      unmount();
    }
  });

  it("names each notification row this computer answers for in the scope line once it stands", async () => {
    const phone = Promise.withResolvers<unknown>();
    const automation = Promise.withResolvers<unknown>();
    renderSettings({
      ...NOTIFICATIONS_PAGE,
      automationNotificationClient: { status: () => automation.promise } as never,
      hostBridge: { hubAdministrationRequest: () => phone.promise } as never,
    });
    const main = within(screen.getByRole("main"));
    const line = () => main.queryByText(/^Applies to/)?.textContent;

    expect(main.getByText("Reading phone notification settings…")).toBeVisible();
    expect(line()).toBeUndefined();
    await act(async () =>
      phone.resolve({
        status: 200,
        body: {
          pushSender: {
            enabled: false,
            environment: "production",
            ios: "not-stored",
            android: "not-stored",
          },
        },
      }),
    );
    expect(line()).toBe(
      "Applies to this app, except Send to paired phones, which applies to this computer.",
    );
    await act(async () =>
      automation.resolve({ preferences: { enabled: false }, providerDelivery: "unavailable" }),
    );
    expect(line()).toBe(
      "Applies to this app, except Send to paired phones and Send automation updates, which apply to this computer.",
    );
  });

  it("leaves a notification row that could not be read out of the scope line", async () => {
    const fails = () => Promise.reject(new Error("no answer"));
    renderSettings({
      ...NOTIFICATIONS_PAGE,
      automationNotificationClient: { status: fails } as never,
      hostBridge: { hubAdministrationRequest: fails } as never,
    });
    const main = within(screen.getByRole("main"));

    expect(
      await main.findByText("Phone notification settings could not be read from this computer."),
    ).toBeVisible();
    expect(
      await main.findByText("Automation notification settings are unavailable."),
    ).toBeVisible();
    expect(main.queryByText(/^Applies to/)).toBeNull();
  });

  it("points at no Push sender from Notifications, since only a computer in a group has that row", async () => {
    const pushSender = {
      enabled: true,
      environment: "production",
      ios: "not-stored",
      android: "not-stored",
      route: "service",
      service: "https://octant.example",
    };
    const app = renderSettings({
      ...NOTIFICATIONS_PAGE,
      hostBridge: {
        hubAdministrationRequest: async () => ({ status: 200, body: { pushSender } }),
      } as never,
    });
    await screen.findByRole("switch", { name: "Phone notifications" });
    expect(screen.queryByText(/other computers/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Open Computers & devices" }),
    ).not.toBeInTheDocument();
    app.unmount();

    renderSettings(NOTIFICATIONS_PAGE);
    expect(screen.getByText(/^Turn these on in the Octant app on the computer/)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Open Computers & devices" }),
    ).not.toBeInTheDocument();
  });

  it("names the choices under Thread groups in the scope line once it is on", () => {
    const { props, rerender } = renderSettings({ initialDeepLink: { section: "sidebar" } });
    const line = () => within(screen.getByRole("main")).getByText(/^Applies to/).textContent;
    expect(line()).toBe(
      "Applies to this app, except Thread groups, which applies to this computer.",
    );

    rerender(
      <SettingsView {...props} settings={{ ...props.settings, threadFoldersEnabled: true }} />,
    );
    expect(line()).toBe(
      "Applies to this app, except Thread groups, Let agents suggest groups and Sort new threads into groups, which apply to this computer.",
    );
  });

  it("tells a screen reader the scope of a page whose settings all apply to one place", () => {
    renderSettings({ initialDeepLink: { section: "limits" } });

    const header = screen.getByRole("heading", { level: 1, name: "Limits" }).closest("header")!;
    expect(within(header).getByLabelText("Scope: This computer")).toBeInTheDocument();
    expect(within(header).queryByText(/^Applies to/)).toBeNull();
  });

  it("shows one Managed in Octant line where a Nightly client's remote access would be", async () => {
    renderSettings({
      initialDeepLink: { section: "remote-access" },
      hostBridge: {
        managedInOctant: true,
        applicationIdentity: { flavor: "nightly", productName: "Octant Nightly" },
      } as never,
    });

    const section = await screen.findByRole("region", { name: "Computers & devices" });
    expect(section).toHaveTextContent(/^Managed in Octant\./);
    expect(within(section).getAllByText(/Managed in Octant\./)).toHaveLength(1);
    // Nothing here pairs, listens or signs in, and no part repeats why not.
    for (const name of ["Remote access", "Pair a device", "Octant Connect", "Access activity"]) {
      expect(within(section).queryByRole("heading", { name })).toBeNull();
    }
    expect(section).not.toHaveTextContent(/on the host computer/);
  });

  it("signs a computer in to Octant Connect only from a window on that computer", async () => {
    renderSettings({
      initialDeepLink: { section: "octant-connect" },
      // A paired browser's bridge reaches the hub settings and administers no listener.
      hostBridge: { hubAdministrationRequest: vi.fn() } as never,
    });
    // The link opens the page's own tab for it.
    const line = await screen.findByText(/Each computer signs itself in/);
    await waitFor(() => expect(line).toBeVisible());
    expect(screen.queryByRole("textbox", { name: "Address" })).toBeNull();
  });

  it("lands a Nightly client's search for a public entrance setting on the entrance's row in Experimental", async () => {
    renderSettings({
      initialDeepLink: { section: "public-entrance", setting: "hub-public-funnel" },
      hostBridge: {
        managedInOctant: true,
        applicationIdentity: { flavor: "nightly", productName: "Octant Nightly" },
      } as never,
    });

    expectOpen("Experimental");
    // The lazy section replaces the loading state; its outer section carries this id.
    await waitFor(() =>
      expect(document.querySelector('[data-setting-id="hub-public-entrance"]')).toHaveFocus(),
    );
    const section = document.getElementById("settings-public-entrance");
    if (section === null) throw new Error("The public entrance section is missing.");
    expect(section).toHaveTextContent(/Managed in Octant\./);
    // The choices behind the entrance appear only once a window can open it.
    for (const id of ["hub-visitor-links", "hub-webhook-endpoints", "hub-device-relay"]) {
      expect(section.querySelector(`[data-setting-id="${id}"]`)).toBeNull();
    }
    expect(within(section).queryByRole("button")).toBeNull();
    const toggles = within(section).getAllByRole("switch");
    expect(toggles.length).toBeGreaterThan(0);
    for (const toggle of toggles) {
      expect(toggle).toHaveAttribute("aria-disabled", "true");
    }
  });

  it("keeps pairing codes on the host: a client without the local administration bridge gets none", async () => {
    renderSettings({ initialDeepLink: { section: "remote-access" } });

    const section = await screen.findByRole("region", { name: "Computers & devices" });
    expect(section).toHaveTextContent(/on the computer running Octant/);
    expect(screen.queryByRole("button", { name: "Create pairing code" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Create pairing link" })).toBeNull();
    expect(screen.queryByRole("img", { name: "Pairing code QR" })).toBeNull();
  });

  it("takes the remote server-folder journey to the existing binding form without sending a command", async () => {
    const user = userEvent.setup();
    const command = vi.fn();
    renderSettings({
      initialDeepLink: { section: "remote-access" },
      serverProjectsClient: { read: async () => ({ projects: [] }), command } as never,
      shieldServersClient: {
        read: async () => ({
          servers: [
            {
              serverId: "10000000-0000-4000-8000-000000000001",
              alias: "web-1",
              user: "deploy",
              profile: "read-only",
              deployCommands: [],
            },
          ],
          sshAgent: "available",
        }),
        command,
        memberInstall: async () => ({ kind: "member-computers", members: [] }),
      } as never,
    });
    await user.click(await screen.findByRole("radio", { name: "Work in a server folder" }));
    await user.click(screen.getByRole("button", { name: "Continue to server Projects" }));

    const form = await screen.findByRole("form", { name: "Use a folder on a server as a Project" });
    await waitFor(() => expect(within(form).getByLabelText("Project name")).toHaveFocus());
    expect(command).not.toHaveBeenCalled();
  });

  it("takes the Add a provider button on a model role to Providers & Models", async () => {
    const user = userEvent.setup();
    const nativeHarnessClient = {
      routing: vi.fn(async () => ({
        configuration: {
          slots: [
            {
              id: "default" as never,
              candidates: [
                {
                  hostId: "00000000-0000-0000-0000-000000000001" as never,
                  providerInstanceId: "missing-provider" as never,
                  modelId: "missing-model" as never,
                },
              ],
            },
          ],
          jobSlots: [],
        },
        version: 1 as never,
        updatedAt: now as never,
      })),
      updateRouting: vi.fn(),
    } as unknown as NativeHarnessClient;
    renderSettings({
      nativeHarnessClient,
      providerController: providerControllerFixture(),
      discoveryController: discoveryControllerFixture(),
      initialDeepLink: { section: "orchestration" },
    });

    await user.click(await screen.findByRole("button", { name: "Add a provider" }));

    // A role takes any provider's model, so the way on is the list of them all.
    expectOpen("Providers & Models");
    expect(await screen.findByRole("button", { name: "Add provider" })).toBeVisible();
  });

  it("opens an endpoint as a sub-page under Octant Harness and comes back to its row", async () => {
    const user = userEvent.setup();
    const endpoint = {
      id: "80000000-0000-4000-8000-0000000000c1",
      displayName: "Team gateway",
      driverKind: "openai-compatible",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: "https://gateway.example/v1",
        authentication: "none",
        protocol: "auto",
        manualModelIds: [],
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: now,
      updatedAt: now,
    } as unknown as ProviderInstance;
    const providerController = {
      ...providerControllerFixture(),
      instances: [endpoint],
      probe: vi.fn(async () => true),
      probeFailures: new Map(),
    } as ProviderController;
    renderSettings({ providerController, initialDeepLink: { section: "harness" } });

    await user.click(await screen.findByRole("link", { name: /^Team gateway,/ }));

    expect(screen.getByRole("heading", { level: 1, name: "Team gateway" })).toBeVisible();
    expect(screen.queryByRole("heading", { level: 1, name: "Octant Harness" })).toBeNull();
    // The list goes on saying where the endpoint was opened from.
    expect(settingsList().getByRole("button", { current: "page" })).toHaveTextContent(
      "Octant Harness",
    );

    await user.click(screen.getByRole("button", { name: "Back to Octant Harness" }));
    expectOpen("Octant Harness");
    await waitFor(() => expect(screen.getByRole("link", { name: /^Team gateway,/ })).toHaveFocus());
  });

  it("compares a dictation model's price with the one in use on another OpenAI account", async () => {
    const openAi = (id: string, displayName: string) =>
      ({
        id,
        displayName,
        driverKind: "openai-compatible",
        configuration: {
          kind: "openai-compatible-http",
          baseUrl: "https://api.openai.com/v1",
          authentication: "bearer",
          protocol: "responses",
          manualModelIds: [],
        },
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1,
        createdAt: now,
        updatedAt: now,
      }) as unknown as ProviderInstance;
    const inUse = openAi("80000000-0000-4000-8000-0000000000c2", "Old OpenAI account");
    const opened = openAi("80000000-0000-4000-8000-0000000000c3", "New OpenAI account");
    renderSettings({
      providerController: {
        ...providerControllerFixture(),
        instances: [inUse, opened],
        probeFailures: new Map(),
      } as ProviderController,
      settings: {
        ...shellSettings(true),
        voice: {
          ...defaultShellSettings().voice,
          transcription: { providerInstanceId: inUse.id, modelId: "whisper-1" as never },
        },
      },
      initialDeepLink: { section: "harness" },
    });

    await userEvent
      .setup()
      .click(await screen.findByRole("link", { name: /^New OpenAI account,/ }));

    expect(screen.getByTestId("voice-tip")).toHaveTextContent(
      "Dictation will bill New OpenAI account using gpt-transcribe at $0.0045/min (25% less than whisper-1 at $0.006/min).",
    );
  });

  it("saves a model's context window from Octant Harness's own list of models", async () => {
    const user = userEvent.setup();
    const instanceId = "80000000-0000-4000-8000-000000000092";
    const setModelContextWindow = vi.fn(async () => true);
    const fixture = providerControllerFixture();
    const instances = [
      {
        id: instanceId,
        displayName: "Foundry relay",
        driverKind: "azure-foundry",
        configuration: {
          kind: "azure-foundry-openai-http",
          baseUrl: "https://foundry.example.openai.azure.com/openai/v1/",
          authentication: "api-key",
          protocol: "auto",
          manualModelIds: ["deployment-a"],
        },
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
    ];
    const providerController = {
      ...fixture,
      instances,
      readInstances: () => instances,
      observedByInstance: new Map([
        [
          instanceId,
          {
            instanceId,
            readiness: "ready",
            processState: "running",
            models: [
              {
                id: "deployment-a",
                displayName: "deployment-a",
                source: "manual",
                verification: "verified",
                reasoning: "unsupported",
                inputModalities: ["text"],
                options: [],
              },
            ],
            capabilities: {},
            observedAt: now,
          },
        ],
      ]),
      setModelContextWindow,
    } as unknown as ProviderController;
    renderSettings({
      providerController,
      discoveryController: discoveryControllerFixture(),
      initialDeepLink: { section: "harness" },
    });

    // The box opens under the model's name, in the one list across endpoints.
    await user.click(await screen.findByRole("button", { name: "Deployment A" }));
    await user.type(screen.getByLabelText("Context window for deployment-a"), "131072{Enter}");

    expect(setModelContextWindow).toHaveBeenCalledWith(instanceId, "deployment-a", 131_072);
  });

  it("scans once when the Providers section opens", async () => {
    const providerController = providerControllerFixture();
    const discoveryController = discoveryControllerFixture();
    const { rerender } = renderSettings({ providerController, discoveryController });

    navigateTo("Providers & Models");

    await waitFor(() => expect(discoveryController.scan).toHaveBeenCalledTimes(1));

    rerender(
      <SettingsView
        {...defaultProps()}
        discoveryController={{
          ...discoveryController,
        }}
        providerController={providerController}
      />,
    );

    await waitFor(() => expect(discoveryController.scan).toHaveBeenCalledTimes(1));
  });

  it("keeps Chrome off until the person picks it", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings({
      providerController: providerControllerFixture(),
      discoveryController: discoveryControllerFixture(),
      initialDeepLink: { section: "providers" },
    });
    const chrome = await screen.findByRole("switch", { name: "Claude in Chrome" });
    expect(chrome).not.toBeChecked();
    await user.click(chrome);
    expect(props.onSettingsChange).toHaveBeenCalledWith({ claudeChrome: true });
    // The scheduled-run rule moved to the Compaction page with every other rule.
    expect(screen.queryByRole("combobox", { name: "Compact Claude threads" })).toBeNull();
  });

  it("keeps the scheduled-run cache rule off until the person turns it on", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings(COMPACTION_PAGE);
    const rule = screen.getByRole("switch", { name: "Claude threads between scheduled runs" });
    expect(rule).not.toBeChecked();
    await user.click(rule);
    expect(props.onSettingsChange).toHaveBeenCalledWith({ claudeScheduleCompaction: true });
  });

  it("cuts a silent turn off after 30 minutes by default and saves the limit or Off the person picks", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings({
      providerController: providerControllerFixture(),
      discoveryController: discoveryControllerFixture(),
      initialDeepLink: { section: "orchestration" },
    });
    const limit = await screen.findByRole("combobox", { name: "Stalled-turn limit" });
    expect(limit).toHaveTextContent("30 min");
    await user.click(limit);
    await user.click(await screen.findByRole("option", { name: "2 hr" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({ stalledTurnLimitMinutes: 120 });
    await user.click(limit);
    await user.click(await screen.findByRole("option", { name: "Off" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({ stalledTurnLimitMinutes: null });
  });

  it("pauses the stalled-turn limit for a tool call for 2 hours at most by default and saves the pause or Off the person picks", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings({
      providerController: providerControllerFixture(),
      discoveryController: discoveryControllerFixture(),
      initialDeepLink: { section: "orchestration" },
    });
    const pause = await screen.findByRole("combobox", { name: "Time allowed for a running tool" });
    expect(pause).toHaveTextContent("2 hr");
    await user.click(pause);
    await user.click(await screen.findByRole("option", { name: "8 hr" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({ providerToolCallPauseLimitMinutes: 480 });
    await user.click(pause);
    await user.click(await screen.findByRole("option", { name: "Off" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({
      providerToolCallPauseLimitMinutes: null,
    });
  });

  it("keeps provider telemetry and self-update off by default, and saves either switch the person turns", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings({
      providerController: providerControllerFixture(),
      discoveryController: discoveryControllerFixture(),
      initialDeepLink: { section: "providers" },
    });
    const telemetry = await screen.findByRole("switch", {
      name: "Let providers send their own telemetry",
    });
    const selfUpdate = screen.getByRole("switch", { name: "Let providers update themselves" });
    expect(telemetry).not.toBeChecked();
    expect(selfUpdate).not.toBeChecked();
    await user.click(telemetry);
    expect(props.onSettingsChange).toHaveBeenCalledWith({ providerTelemetry: true });
    await user.click(selfUpdate);
    expect(props.onSettingsChange).toHaveBeenCalledWith({ providerSelfUpdate: true });
  });

  it("lets the local computer stop reading one runtime's session history", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings({
      providerController: providerControllerFixture(),
      discoveryController: discoveryControllerFixture(),
      initialDeepLink: { section: "providers", setting: "provider-usage-access" },
    });
    const access = await screen.findByRole("switch", { name: "Read Codex usage history" });
    expect(access).toBeChecked();
    await user.click(access);
    expect(props.onSettingsChange).toHaveBeenCalledWith({ disabledUsageHistoryDrivers: ["codex"] });
  });

  it("lists the provider catalog on Providers & Models and opens a driver's setup without another scan", async () => {
    const providerController = providerControllerFixture();
    const discoveryController = discoveryControllerFixture();
    renderSettings({
      providerController,
      discoveryController,
      initialDeepLink: { section: "providers" },
    });

    fireEvent.click(await screen.findByRole("link", { name: /^Codex, / }));
    expect(screen.getByRole("heading", { level: 1, name: "Codex" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Back to Provider catalog" })).toBeDefined();
    // The page's own look on this host runs once when it opens; browsing the
    // catalog and opening a driver's setup start no other.
    expect(discoveryController.scan).toHaveBeenCalledTimes(1);
  });

  it("says on the page that a change was not saved, until one is", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi
      .fn<SettingsViewProps["onSettingsChange"]>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    let refusal: string | undefined = "This computer does not have that setting.";
    renderSettings({
      onSettingsChange,
      readSettingsRefusal: () => refusal,
      providerController: providerControllerFixture(),
      discoveryController: discoveryControllerFixture(),
      initialDeepLink: { section: "providers" },
    });
    const telemetry = await screen.findByRole("switch", {
      name: "Let providers send their own telemetry",
    });
    await user.click(telemetry);
    // Refused outright, the same change would be refused again.
    expect(
      await screen.findByText(
        "Your last change here was not saved. This computer does not have that setting.",
      ),
    ).toBeVisible();
    refusal = undefined;
    await user.click(telemetry);
    expect(
      await screen.findByText("Your last change here was not saved. Make it again to save it."),
    ).toBeVisible();
    await user.click(telemetry);
    await waitFor(() =>
      expect(screen.queryByText(/Your last change here was not saved/)).toBeNull(),
    );
  });

  it("opens the account a link names, with its Run as itself switch in view", async () => {
    const account = (id: string, displayName: string) => ({
      id,
      displayName,
      driverKind: "claude",
      enabled: true,
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/usr/local/bin/claude",
        authentication: "subscription",
      },
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    const named = "70000000-0000-4000-8000-000000000098";
    const instances = [
      account("70000000-0000-4000-8000-000000000097", "Claude work"),
      account(named, "Claude personal"),
    ] as unknown as ReadonlyArray<ProviderInstance>;
    renderSettings({
      providerController: {
        ...providerControllerFixture(),
        instances,
        readInstances: () => instances,
        setProviderNativeSetup: vi.fn(async () => true),
      } as unknown as ProviderController,
      discoveryController: discoveryControllerFixture(),
      initialDeepLink: decodeSettingsDeepLink({
        section: "providers",
        setting: `provider-${named}-native-setup`,
      }),
    });
    const row = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(
        `[data-setting-id="provider-${named}-native-setup"]`,
      );
      expect(found).not.toBeNull();
      return found!;
    });
    await waitFor(() => expect(row.contains(document.activeElement)).toBe(true));
    // Every fold around the switch is open, and the other account stays closed.
    for (let fold = row.closest("details"); fold !== null;) {
      expect(fold.open).toBe(true);
      fold = fold.parentElement?.closest("details") ?? null;
    }
    expect(screen.queryAllByRole("switch", { name: /as itself/ })).toHaveLength(1);
  });

  it("checks every enabled installed provider when discovery is checked again", async () => {
    const user = userEvent.setup();
    const enabledId = "70000000-0000-4000-8000-000000000091" as never;
    const disabledId = "70000000-0000-4000-8000-000000000092" as never;
    const imageId = "70000000-0000-4000-8000-000000000095" as never;
    const probe = vi.fn(async () => true);
    const instances = [
      retiredAccount,
      {
        id: enabledId,
        displayName: "Enabled Codex",
        driverKind: "codex",
        enabled: true,
        configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" },
        version: 1,
      },
      {
        id: disabledId,
        displayName: "Disabled OpenCode",
        driverKind: "opencode",
        enabled: false,
        configuration: { kind: "opencode-cli", binaryPath: "/usr/local/bin/opencode" },
        version: 1,
      },
      {
        id: imageId,
        displayName: "GPT Image",
        driverKind: "openai-image",
        enabled: true,
        configuration: {
          kind: "openai-image-http",
          modelAllowlist: ["gpt-image-2"],
          defaultModel: "gpt-image-2",
        },
        version: 1,
      },
    ];
    const providerController = {
      ...providerControllerFixture(),
      instances,
      readInstances: () => instances,
      probe,
    } as unknown as ProviderController;
    const discoveryController = discoveryControllerFixture();
    renderSettings({ providerController, discoveryController });
    navigateTo("Providers & Models");
    await waitFor(() => expect(discoveryController.scan).toHaveBeenCalledOnce());

    await user.click(screen.getByRole("button", { name: "Check again" }));

    expect(discoveryController.scan).toHaveBeenCalledTimes(2);
    expect(probe).toHaveBeenCalledOnce();
    expect(probe).toHaveBeenCalledWith(enabledId);
    expect(probe).not.toHaveBeenCalledWith(disabledId);
    expect(probe).not.toHaveBeenCalledWith(imageId);
    expect(probe).not.toHaveBeenCalledWith(retiredAccount.id);
  });

  it("probes providers that become available during the discovery refresh", async () => {
    const user = userEvent.setup();
    const existingId = "70000000-0000-4000-8000-000000000093" as never;
    const discoveredId = "70000000-0000-4000-8000-000000000094" as never;
    const probe = vi.fn(async () => true);
    const discovered = {
      id: discoveredId,
      displayName: "Discovered Codex",
      driverKind: "codex",
      enabled: true,
      configuration: { kind: "codex-cli", binaryPath: "/opt/homebrew/bin/codex" },
      version: 1,
      createdAt: "2026-07-15T10:00:00.000Z",
    };
    const instances = [
      {
        id: existingId,
        displayName: "Existing Codex",
        driverKind: "codex",
        enabled: true,
        configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" },
        version: 1,
        createdAt: "2026-07-14T10:00:00.000Z",
      },
    ];
    const providerController = {
      ...providerControllerFixture(),
      instances,
      readInstances: () => instances,
      probe,
    } as unknown as ProviderController;
    let scanCount = 0;
    const discoveryController = {
      ...discoveryControllerFixture(),
      scan: vi.fn(async () => {
        scanCount += 1;
        if (scanCount > 1) instances.push(discovered);
        return undefined;
      }),
    } as unknown as DiscoveryController;

    renderSettings({ providerController, discoveryController });
    navigateTo("Providers & Models");
    await waitFor(() => expect(discoveryController.scan).toHaveBeenCalledOnce());

    await user.click(screen.getByRole("button", { name: "Check again" }));

    expect(probe).toHaveBeenCalledTimes(2);
    expect(probe).toHaveBeenCalledWith(existingId);
    expect(probe).toHaveBeenCalledWith(discoveredId);
  });

  it("keeps the active Chat field and draft when another default is saved", () => {
    const controller = folderlessThreadControllerFixture();
    const { props, rerender } = renderSettings({ folderlessThreadController: controller });
    navigateTo("Threads");
    fireEvent.click(screen.getByText("Text conversations and folder threads"));
    const field = screen.getByLabelText("Instructions for text conversations");
    field.focus();
    fireEvent.change(field, { target: { value: "An unfinished draft" } });
    const bootstrap = decodeFolderlessThreadBootstrap({
      ...controller.bootstrap,
      settings: {
        ...controller.bootstrap?.settings,
        version: 2,
        defaultResearchEnabled: true,
      },
    });
    rerender(<SettingsView {...props} folderlessThreadController={{ ...controller, bootstrap }} />);
    expect(screen.getByLabelText("Instructions for text conversations")).toBe(field);
    expect(field).toHaveFocus();
    expect(field).toHaveValue("An unfinished draft");
    expect(screen.getByRole("switch", { name: "Enable research by default" })).toBeChecked();
  });

  it("integrates authoritative Chat defaults as a searchable section", () => {
    const folderlessThreadController = {
      ...folderlessThreadControllerFixture(),
      settingsMessage:
        "Text conversation settings changed elsewhere. Review the updated values and save again.",
    } as FolderlessThreadController;
    renderSettings({ folderlessThreadController });

    navigateTo("Threads");
    fireEvent.click(screen.getByText("Text conversations and folder threads"));
    expect(screen.getByRole("form", { name: "Text conversations" })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Search used for research" })).toHaveTextContent(
      "Automatic",
    );
    expect(screen.getByRole("alert")).toHaveTextContent("changed elsewhere");
  });

  it("integrates authoritative Code defaults as a searchable section", () => {
    renderSettings({
      checkoutThreadController: checkoutThreadControllerFixture(),
      initialDeepLink: { section: "threads", setting: "checkout-require-git" },
    });
    expectOpen("Threads");
    expect(screen.getByRole("switch", { name: "Require a Git repository" })).toHaveFocus();
    expect(screen.queryByRole("switch", { name: "Threads without a Project" })).toBeNull();
  });

  it("toggles the sidebar's More row and says what it holds", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    renderSettings({ onSettingsChange });
    navigateTo("Sidebar");

    const control = screen.getByRole("switch", { name: "More row in the sidebar" });
    expect(control).toHaveAttribute("aria-checked", "true");
    expect(control).toHaveAttribute("aria-describedby", "sidebar-more-description");
    expect(document.getElementById("sidebar-more-description")).toHaveTextContent(
      "Puts destinations you use less under a More button instead of in the account menu.",
    );
    await user.click(control);
    expect(onSettingsChange).toHaveBeenLastCalledWith({ sidebarMoreEnabled: false });
  });

  it("keeps each of the Sidebar page's rows under the heading it belongs to", () => {
    renderSettings({ settings: { ...defaultShellSettings(), threadFoldersEnabled: true } });
    navigateTo("Sidebar");

    const outline = screen.getByRole("navigation", { name: "On this page" });
    expect(
      within(outline)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Layout", "Thread list", "Destinations", "Background", "Thread rows"]);
    const rowsUnder = (title: string) =>
      [
        ...(screen
          .getByRole("heading", { level: 2, name: title })
          .closest("section")
          ?.querySelectorAll<HTMLElement>("[data-testid='setting-row']") ?? []),
      ].map((row) => row.dataset.settingId);
    expect(rowsUnder("Layout")).toEqual(["sidebar-width", "sidebar-collapsed", "sidebar-usage"]);
    expect(rowsUnder("Thread list")).toEqual([
      "sidebar-list-headings",
      "thread-folders",
      "thread-folders-agent-proposals",
      "thread-folders-auto-file",
      "project-view-switcher",
    ]);
    expect(rowsUnder("Destinations")).toEqual(["sidebar-destinations", "sidebar-more"]);
  });

  it("says on the Sidebar page what each choice changes on screen", () => {
    renderSettings();
    navigateTo("Sidebar");
    const sentences = {
      "sidebar-list-headings":
        "Groups threads under Needs you, Finished and Earlier instead of in one list.",
      "sidebar-usage":
        "Shows what is left of your plan as a ring around your picture, or as a button.",
    };
    for (const [id, sentence] of Object.entries(sentences)) {
      expect(document.getElementById(`${id}-description`)).toHaveTextContent(sentence);
    }
    // The ring and the button are the icon rail's, so the row says when neither shows.
    expect(screen.getByRole("group", { name: "Plan usage setting" })).toHaveTextContent(
      "they show only while the rail does",
    );
  });

  it("edits each view's sidebar thread rows on the page and writes them through the shell settings patch", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    renderSettings({ onSettingsChange });
    navigateTo("Sidebar");

    expect(screen.getByRole("heading", { name: "Thread rows" })).toBeVisible();
    // The editor is part of the page: no second panel opens over Settings.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("region", { name: "Row preview" })).toBeVisible();
    const views = screen.getByRole("group", { name: "Sidebar view" });
    await user.click(within(views).getByRole("button", { name: "Projects" }));
    // A row there sits under its Project, so it offers no Project icon or name.
    expect(screen.queryByRole("button", { name: "Hide Project name" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Show Project name" })).toBeNull();

    // Hiding Branch there leaves the other view untouched and keeps legacy properties in sync.
    await user.click(screen.getByRole("button", { name: "Hide Branch" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sidebarRowProperties: expect.objectContaining({
          projects: expect.objectContaining({ branch: false, pullRequest: true }),
          // The default list row shows the computer and linked work in place of the branch.
          activity: expect.objectContaining({ project: true, branch: false, pullRequest: true }),
        }),
      }),
    );

    // Activity's rows are edited on their own.
    await user.click(within(views).getByRole("button", { name: "Activity" }));
    await user.click(screen.getByRole("button", { name: "Hide Time and status" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sidebarRowProperties: expect.objectContaining({
          activity: expect.objectContaining({ lastUpdated: false }),
        }),
      }),
    );
  });

  it("draws Glass on Appearance for the window it is in, with the reason that window has none", () => {
    renderSettings({ glassUnavailable: true });
    navigateTo("Appearance");
    // Glass is the window's own setting, so it does not wait for the theme.
    expect(screen.getByRole("group", { name: "Glass setting" })).toHaveTextContent(
      "Glass is off because a browser window cannot be see-through.",
    );
    expect(screen.getByRole("slider", { name: "Glass" })).toBeDisabled();
  });

  it.each([
    [
      "scenery, which the page itself draws the glass over",
      { kind: "pixels", scene: "undersea" },
      undefined,
      "How much of the scenery shows through the side panels.",
    ],
    [
      "a background drawn in the theme's ink",
      { kind: "flowing" },
      undefined,
      "The side panels stay nearly solid over this background, so they can be read.",
    ],
    [
      "scenery with transparency reduced",
      { kind: "pixels", scene: "undersea" },
      { reducedTransparency: true },
      "Glass is off because Reduced transparency is on.",
    ],
    [
      "no background",
      { kind: "none" },
      undefined,
      "Glass is off because a browser window cannot be see-through.",
    ],
  ] as const)("answers on Glass for %s in a browser window", (_, ground, asked, said) => {
    renderSettings({
      glassUnavailable: true,
      themeController: {
        draft: {
          ...DEFAULT_THEME_SETTINGS,
          ...asked,
          appBackground: {
            ...DEFAULT_THEME_SETTINGS.appBackground,
            ...ground,
            scope: "everywhere",
            coversSidebar: true,
          },
        },
        applyPatch: vi.fn(async () => true),
      } as never,
    });
    navigateTo("Appearance");
    expect(screen.getByRole("group", { name: "Glass setting" })).toHaveTextContent(said);
    const slider = screen.getByRole("slider", { name: "Glass" });
    if (said.startsWith("How much")) expect(slider).toBeEnabled();
    else expect(slider).toBeDisabled();
  });

  it("shows the effective fallback note for reduced transparency and unsupported backdrop", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");

    expect(styles).toContain(".shell--material-translucent .settings-view__effective-note");
    expect(styles).toContain("@media (prefers-reduced-transparency: reduce)");
    expect(styles).toContain("@supports");
    expect(styles).toContain("not (backdrop-filter: blur(1px))");
    expect(styles).toContain("not (-webkit-backdrop-filter: blur(1px))");
  });

  it("wraps a page's description where the window is too narrow for it, and never cuts it", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");
    const rule = /^\.settings-view__description-text \{([^}]*)\}/m.exec(styles)?.[1] ?? "";
    expect(rule).toContain("white-space: normal;");
    expect(rule).not.toMatch(/overflow|ellipsis/);
  });

  it("keeps the page and its list on the workspace base, and goes clear with every other page under Glass", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8").replace(
      /\s+/g,
      " ",
    );
    const shell = readFileSync(resolve(process.cwd(), "src/styles/shell.css"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\s+/g, " ");
    const clear =
      /\.shell-frame > \.workspace-layer :is\( ([^)]*\.inbox-layer[^)]*) \) \{ background: transparent; \}/.exec(
        shell,
      )?.[1] ?? "";
    expect(clear.split(", ")).toEqual(
      expect.arrayContaining([".settings-layer", ".settings-view"]),
    );
    expect(styles).toMatch(
      /\.settings-view \{[^}]*background: var\(--octant-panel-opaque, var\(--octant-app-background\)\);/,
    );
    // The list paints nothing of its own: one line parts it from the page.
    const list = /[^_]\.settings-view__list \{([^}]*)\}/.exec(styles)?.[1] ?? "";
    expect(list).not.toContain("background");
    expect(list).toContain(
      "border-inline-end: 1px solid var(--octant-pane-line, var(--octant-border-soft));",
    );
    expect(styles).toContain(
      "--oct-settings-card-fill: color-mix(in srgb, var(--oct-wash-ink) 2%, transparent);",
    );
  });

  it("takes the height of its place in the stage without a stale root style collision", () => {
    const dedicatedStyles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");
    const legacyStyles = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");

    expect(dedicatedStyles).toMatch(/\n\.settings-view\s*\{[^}]*height: 100%;/s);
    expect(dedicatedStyles).not.toMatch(/\n\.settings-view\s*\{[^}]*100vh/s);
    expect(legacyStyles).not.toMatch(/(?:^|\n)\.settings-view\s*\{/);
    expect(legacyStyles).not.toMatch(/(?:^|\n)\.settings-view h1\s*\{/);
  });

  it("suspends sidebar decoration while the workspace background covers it", () => {
    const applyPatch = vi.fn(async () => true);
    renderSettings({
      themeController: {
        draft: {
          ...DEFAULT_THEME_SETTINGS,
          appBackground: {
            ...DEFAULT_THEME_SETTINGS.appBackground,
            kind: "builtin",
            presetId: "warm-walnut-planks",
            scope: "everywhere",
            coversSidebar: true,
          },
        },
        applyPatch,
      } as never,
    });
    navigateTo("Sidebar");
    expect(screen.getByRole("combobox", { name: "Sidebar background type" })).toBeDisabled();
    // The overlay lies on a background, and this sidebar has none of its own.
    expect(screen.queryByLabelText("Sidebar overlay color")).toBeNull();
    expect(screen.queryByRole("slider", { name: "Sidebar overlay opacity" })).toBeNull();
    expect(screen.getByText(/scenery lies behind the whole window, the sidebar too/)).toBeVisible();
    expect(applyPatch).not.toHaveBeenCalled();
  });

  it.each([
    { kind: "none", scope: "everywhere", coversSidebar: true, increasedContrast: false },
    { kind: "theme", scope: "welcome", coversSidebar: true, increasedContrast: false },
    { kind: "theme", scope: "everywhere", coversSidebar: true, increasedContrast: true },
  ])(
    "keeps separate sidebar controls available when no effective background covers it: %j",
    (state) => {
      renderSettings({
        themeController: {
          draft: {
            ...DEFAULT_THEME_SETTINGS,
            increasedContrast: state.increasedContrast,
            appBackground: { ...DEFAULT_THEME_SETTINGS.appBackground, ...state },
          },
          applyPatch: vi.fn(async () => true),
        } as never,
      });
      navigateTo("Sidebar");
      expect(screen.getByRole("combobox", { name: "Sidebar background type" })).toBeEnabled();
      expect(
        screen.queryByText(/scenery lies behind the whole window, the sidebar too/),
      ).not.toBeInTheDocument();
    },
  );

  it("gives sidebar background presets a visible, keyboard-targetable grid", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");

    expect(styles).toContain(".settings-view__preset-grid");
    expect(styles).toContain("grid-template-columns: repeat(5, 28px)");
    expect(styles).toContain(".settings-view__preset-swatch");
    expect(styles).toContain("min-width: 28px");
    expect(styles).toContain("min-height: 28px");
  });

  it("keeps Settings on the shared interface type scale in a centered reading column", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");

    expect(styles).toMatch(/\.settings-view\s*\{[\s\S]*font-family:\s*var\(--oct-font-display\);/);
    expect(styles).toMatch(
      /\.settings-view__columns\s*\{[^}]*grid-template-columns:\s*max\(236px, 16\.875rem\) minmax\(0, 1fr\);/,
    );
    // A bounded reading column centers in what is left beside the page list.
    expect(styles).toMatch(/--oct-settings-reading-width:\s*760px;/);
    expect(styles).toMatch(/\.settings-view__content-inner\s*\{[\s\S]*margin:\s*0 auto;/);
    expect(styles).toMatch(
      /\.settings-view__content-inner\s*\{[\s\S]*padding:\s*var\(--oct-space-6\) var\(--oct-settings-gutter\) var\(--oct-space-12\);/,
    );
    expect(styles).toContain("font-family: var(--oct-font-display)");
    // The list's rows take their size from the navigation-name role rather
    // than from a size of their own.
    expect(styles).not.toMatch(/\.setnav-item\s*\{[^}]*font-size/);
    expect(readFileSync(resolve(process.cwd(), "src/styles/surface.css"), "utf8")).toMatch(
      /\.oct-nav-name\s*\{[^}]*font-size:\s*var\(--oct-type-row-label\)/,
    );
    expect(styles).not.toContain("--octant-ui-font-family");
  });

  it("sizes every value control in Settings from one declared column", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");

    // Sized from their own content, the controls in one column measured 134,
    // 150, 158 and 180 — seven staggered left edges under a right edge they
    // already shared. A stepper's width in particular moved by 16px depending
    // on whether it happened to spell out a unit.
    // One column, from a token that grows with the interface size.
    expect(styles).toMatch(/--oct-settings-control:\s*var\(--oct-control-column\);/);
    for (const selector of [
      "\\.settings-view__select",
      "\\.settings-font-picker",
      "\\.setrow-control > \\.octant-number-stepper",
    ]) {
      expect(styles).toMatch(
        new RegExp(`${selector}[^{}]*\\{[^}]*width:\\s*var\\(--oct-settings-control`),
      );
    }
    // The stepper's own rules load with the app, outside the lazy Settings page.
    const components = readFileSync(resolve(process.cwd(), "src/styles/components.css"), "utf8");
    expect(components).toMatch(
      /\.octant-number-stepper \{[^}]*grid-template-columns:\s*30px minmax\(0, 1fr\) auto 30px;/,
    );
  });

  it("draws every preference section as a label over rows on the page, and boxes only a group that asks for one", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");

    expect(styles).toMatch(
      /\n\.settings-view\s*\{[^}]*background:\s*var\(--octant-panel-opaque, var\(--octant-app-background\)\)/,
    );
    // A section owns its label and its rows, both on the page's ground: the
    // group paints nothing, and its line shows only with more contrast. Only a group marked
    // boxed, and first run, whose steps have no page to stand on, draw a card.
    expect(styles).toMatch(/\.settings-card-section\s*\{[^}]*border:\s*0/);
    expect(styles).toMatch(/\.settings-card-section\s*\{[^}]*box-shadow:\s*none/);
    expect(styles).toMatch(/\.settings-card-section--open\s*\{[\s\S]*box-shadow:\s*none/);
    const flat = styles.replace(/\s+/g, " ");
    expect(flat).toMatch(
      /\.settings-view \.settings-card-section--open > :is\(\.setgroup, \.settings-fact-list, \.settings-panel__body\) \{[^}]*background: none; border: 0; border-top: 1px solid var\(--oct-part-line\);/,
    );
    expect(flat).toMatch(
      /:is\(\.settings-view \[data-boxed="true"\], \.first-run \.settings-card-section--open\) > :is\(\.setgroup, \.settings-fact-list, \.settings-panel__body\) \{[^}]*background: var\(--oct-settings-card-fill\);/,
    );
    // The words of a row start on the heading's own edge while it has no box.
    expect(flat).toMatch(/\.settings-view \{[^}]*--oct-settings-row-inset: 0px;/);
    expect(styles).toContain("border-radius: var(--oct-radius-md)");
    // Code defaults are SettingRows in the shared open sections; there is no
    // Code-only section recipe left to keep in step with them.
    expect(styles).not.toMatch(/\.code-settings__section/);
    expect(styles).toMatch(
      /\.settings-card-section--open > \.settings-fact-list > \.settings-fact-list__row\s*\{[^}]*border-top:\s*1px solid var\(--oct-part-line\)/,
    );
  });

  it("asks how wide its own area is, never the window", () => {
    const sheets = [
      "harness/model-roles.css",
      "harness/native-harness.css",
      "reviewFlows/review-flows.css",
      "settings/system-settings.css",
      "styles/extension-library.css",
      "styles/extensions-settings.css",
      "styles/provider-catalog.css",
      "styles/provider-settings.css",
      "styles/settings.css",
      "styles/settings-specialty.css",
      "styles/usage.css",
      "usage/providerUsageHistory.css",
    ];
    for (const sheet of sheets) {
      const css = readFileSync(resolve(process.cwd(), "src", sheet), "utf8");
      // The sidebar and a split take room the window's width knows nothing of.
      expect(css, sheet).not.toMatch(/@media[^{]*(?:min|max)?-?width/);
    }
    const settings = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");
    expect(settings).toMatch(
      /\n\.settings-view\s*\{[^}]*container:\s*settings-frame \/ inline-size;/,
    );
    expect(settings).toMatch(
      /\.settings-view__content\s*\{[^}]*container:\s*settings-content \/ inline-size;/,
    );
  });

  it("starts its list under the window's controls while the sidebar is hidden", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");
    expect(styles).toMatch(
      /\.shell--sidebar-collapsed \.settings-view__list\s*\{\s*padding-top:\s*calc\(var\(--octant-stage-top, 0px\) \+ var\(--oct-pane-header-h\)\);/,
    );
  });

  it("runs the list's line to the window's top, over the 2px the stage starts under it", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");
    // Every box round the list clips, so each lets those 2px through.
    for (const box of ["settings-view", "settings-view__columns"]) {
      expect(styles).toMatch(
        new RegExp(
          `\\n\\.${box} \\{[^}]*overflow: clip;[^}]*overflow-clip-margin: var\\(--octant-stage-top, 0px\\);`,
        ),
      );
    }
    expect(styles).toMatch(
      /\n\.settings-view__list \{[^}]*margin-top: calc\(-1 \* var\(--octant-stage-top, 0px\)\);\s*padding-top: var\(--octant-stage-top, 0px\);/,
    );
  });

  it("opens a section directly from filtered navigation", () => {
    const { onSearchChange } = renderSettingsWithSearch("dark mode");
    navigateTo("Appearance");
    expect(onSearchChange).toHaveBeenLastCalledWith("");
    expectOpen("Appearance");
  });

  it("replaces the active settings page with search results", async () => {
    const { onSearchChange } = renderSettingsWithSearch("");
    navigateTo("Appearance");

    fireEvent.change(screen.getByRole("searchbox", { name: "Search settings" }), {
      target: { value: "translucent" },
    });
    expect(onSearchChange).toHaveBeenCalledWith("translucent");
    // With a query active, the search results panel replaces section content.
    expect(
      await screen.findByRole("listbox", { name: "Settings search results" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Transparency" })).not.toBeInTheDocument();
  });

  it("lets the person show plan usage at the rail's foot as a ring, a button or not at all", () => {
    const { props } = renderSettings();
    navigateTo("Sidebar");

    const usage = screen.getByRole("group", { name: "Plan usage" });
    expect(within(usage).getByRole("button", { name: "Ring" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(within(usage).getByRole("button", { name: "Button" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({ sidebarUsagePresentation: "button" });
    fireEvent.click(within(usage).getByRole("button", { name: "Hidden" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({ sidebarUsagePresentation: "hidden" });
  });

  it("changes the project view switcher presentation from Sidebar", () => {
    const { props } = renderSettings();
    navigateTo("Sidebar");

    fireEvent.click(
      within(screen.getByRole("group", { name: "Project view switcher" })).getByRole("button", {
        name: "Dropdown",
      }),
    );
    expect(props.onSettingsChange).toHaveBeenCalledWith({
      projectViewSwitcherPresentation: "dropdown",
    });
  });

  it("search returns precise settings and deep-links to the focused control", async () => {
    const user = userEvent.setup();
    const { onSearchChange } = renderSettingsWithSearch("");
    navigateTo("Appearance");

    const searchbox = screen.getByRole("searchbox", { name: "Search settings" });
    await user.type(searchbox, "plan usage");
    const listbox = await screen.findByRole("listbox", { name: "Settings search results" });
    await within(listbox).findByRole("option", { name: /Plan usage/ });
    listbox.focus();
    fireEvent.keyDown(listbox, { key: "Home" });
    fireEvent.keyDown(listbox, { key: "Enter" });
    // Selecting the result clears the search and focuses the control.
    expect(onSearchChange).toHaveBeenLastCalledWith("");
    const usage = screen.getByRole("group", { name: "Plan usage" });
    expect(within(usage).getByRole("button", { name: "Ring" })).toHaveFocus();
  });

  it.each([
    ["Let a credential through", { claude: ["GH_TOKEN"] }],
    // An empty list has no row to focus, so its result lands on the add row.
    ["Let through under Strict", {}],
  ] as const)(
    "search for %s lands on the row that lets a credential through",
    async (label, providerCredentialPassThrough) => {
      const user = userEvent.setup();
      renderSettingsWithSearch("", {
        providerController: providerControllerFixture(),
        discoveryController: discoveryControllerFixture(),
        settings: { ...defaultShellSettings(), providerCredentialPassThrough },
      });
      await user.type(
        screen.getByRole("searchbox", { name: "Search settings" }),
        "credential through",
      );
      const options = await screen.findAllByRole("option");
      const result = options.find(
        (option) => option.querySelector(".settings-search-results__label")?.textContent === label,
      );
      if (result === undefined) throw new Error(`No search result for ${label}`);
      await user.click(result);
      // The row's first control, the variable's name, takes focus.
      await waitFor(() =>
        expect(
          document.activeElement?.closest(
            "[data-setting-id='provider-credential-pass-through-add']",
          ),
        ).not.toBeNull(),
      );
      expect(document.activeElement).toHaveAccessibleName("Variable to let through");
    },
  );

  it("search for the credential list lands on its first row once it has one", async () => {
    const user = userEvent.setup();
    renderSettingsWithSearch("", {
      providerController: providerControllerFixture(),
      discoveryController: discoveryControllerFixture(),
      settings: {
        ...defaultShellSettings(),
        providerCredentialPassThrough: { codex: ["GH_TOKEN"] },
      },
    });
    await user.type(
      screen.getByRole("searchbox", { name: "Search settings" }),
      "credential through",
    );
    const options = await screen.findAllByRole("option");
    const result = options.find(
      (option) =>
        option.querySelector(".settings-search-results__label")?.textContent ===
        "Let through under Strict",
    );
    if (result === undefined) throw new Error("No search result for the credential list");
    await user.click(result);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Stop letting GH_TOKEN through to Codex" }),
      ).toHaveFocus(),
    );
  });

  it.each(["appearance", "sidebar"] as const)(
    "opens Sidebar for a retired %s mode switcher link without changing saved settings",
    (section) => {
      const { props } = renderSettings({
        initialDeepLink: { section, setting: "mode-switcher" },
        settings: { ...defaultShellSettings(), modeSwitcherPresentation: "dropdown" },
      });

      expectOpen("Sidebar");
      expect(screen.queryByRole("group", { name: "Mode switcher" })).toBeNull();
      expect(props.onSettingsChange).not.toHaveBeenCalled();
    },
  );

  it("lands an old Appearance link to one thread-row detail on that list's rows in Sidebar settings", () => {
    renderSettings({
      initialDeepLink: { section: "appearance", setting: "sidebar-projects-branch" },
    });
    expectOpen("Sidebar");
    const projects = within(screen.getByRole("group", { name: "Sidebar view" })).getByRole(
      "button",
      { name: "Projects" },
    );
    expect(projects).toHaveFocus();
    expect(projects).toHaveAttribute("aria-pressed", "true");
  });

  it("deep-links search results into the theme editor and to Reset appearance", () => {
    const themeController = {
      draft: DEFAULT_THEME_SETTINGS,
      applyPatch: vi.fn(async () => true),
      reset: vi.fn(async () => true),
    } as never;
    const { unmount } = renderSettings({
      initialDeepLink: { section: "appearance", setting: "appearance.scheme.light-preset" },
      themeController,
    });
    expect(screen.getByRole("combobox", { name: "Light preset" })).toHaveFocus();
    unmount();

    renderSettings({
      initialDeepLink: { section: "appearance", setting: "reset-appearance" },
      themeController,
    });
    // Named for the theme, not the page: it also resets Background and Text.
    expect(screen.getByRole("button", { name: "Reset theme" })).toHaveFocus();
  });

  it("opens Cloud documents on Connectors only with a local browser and thread setup client", async () => {
    const list = vi.fn(async () => []);
    const start = vi.fn();
    const props = {
      initialDeepLink: { section: "skills", setting: "cloud-documents" },
      extensionClient: {
        snapshot: async () => {
          throw new Error("The agent catalog is unavailable");
        },
        listDiscoveredTooling: async () => ({ servers: [], plugins: [], notes: [] }),
      } as never,
      cloudDocumentSetupClient: {
        list,
        start,
        status: vi.fn(),
        cancel: vi.fn(),
        disconnect: vi.fn(),
      },
    } as const;
    const browser = renderSettings(props);
    expectOpen("Connectors");
    expect(screen.queryByRole("button", { name: "Choose files…" })).toBeNull();
    expect(list).not.toHaveBeenCalled();
    browser.unmount();

    const openBrowserExternal = vi.fn();
    renderSettings({ ...props, hostBridge: { openBrowserExternal } as never });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Choose files…" })).toHaveFocus(),
    );
    expect(list).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    expect(openBrowserExternal).not.toHaveBeenCalled();
  });

  it("sends a link to a setting's old page to the page it moved to", () => {
    renderSettings({ initialDeepLink: { section: "general", setting: "marketplace-fetches" } });
    expectOpen("Connectors");
    expect(screen.getByRole("switch", { name: /package downloads/i })).toHaveFocus();
  });

  it("sends a link written for the old connectors page to the tab that holds the setting now", () => {
    renderSettings({
      initialDeepLink: { section: "connectors", setting: "mcp-servers" },
    });
    expectOpen("MCP servers");
  });

  it("asks Claude Code and Codex for their lists only on their own tab", () => {
    const list = vi.fn(async () => ({ status: "refused" }));
    renderSettings({
      initialDeepLink: { section: "mcp-servers" },
      providerToolingClient: { list } as never,
    });
    expect(list).not.toHaveBeenCalled();
  });

  it("opens Appearance on Scenery for a link written when Background was a page", () => {
    renderSettings({
      initialDeepLink: { section: "background", setting: "app-background" },
      themeController: {
        draft: DEFAULT_THEME_SETTINGS,
        applyPatch: vi.fn(async () => true),
      } as never,
    });

    expectOpen("Appearance");
    expect(screen.getAllByRole("heading", { name: "Scenery" })).toHaveLength(1);
    const tiles = screen.getByRole("radiogroup", { name: "Scenery" });
    expect(tiles).toContainElement(document.activeElement as HTMLElement);
  });

  it("says on Appearance why a background change was not saved", () => {
    renderSettings({
      initialDeepLink: { section: "background" },
      themeController: {
        draft: DEFAULT_THEME_SETTINGS,
        applyPatch: vi.fn(async () => false),
        error: "Appearance settings changed; reload before applying your draft.",
      } as never,
    });
    expect(within(screen.getByRole("main")).getByRole("alert")).toHaveTextContent(
      "Appearance settings changed; reload before applying your draft.",
    );
  });

  it("holds the background controls until the theme has been read", () => {
    renderSettings({
      initialDeepLink: { section: "background" },
      themeController: {
        draft: undefined,
        status: "loading",
        applyPatch: vi.fn(async () => false),
      } as never,
    });
    const page = within(screen.getByRole("main"));
    expect(page.getByRole("status")).toHaveTextContent("Loading Appearance settings…");
    expect(
      page.queryByRole("radiogroup", { name: "Application background" }),
    ).not.toBeInTheDocument();
  });

  it("says once on Appearance that the theme could not be read, and no longer that it is loading", () => {
    renderSettings({
      initialDeepLink: { section: "background" },
      themeController: {
        draft: undefined,
        status: "unavailable",
        error: "Appearance settings are unavailable.",
        applyPatch: vi.fn(async () => false),
      } as never,
    });
    const page = within(screen.getByRole("main"));
    expect(page.getByRole("alert")).toHaveTextContent("Appearance settings are unavailable.");
    expect(page.queryByText("Loading Appearance settings…")).not.toBeInTheDocument();
    expect(
      page.queryByRole("combobox", { name: "Application background" }),
    ).not.toBeInTheDocument();
  });

  it("draws the look on Appearance, the fonts and reading on Text, and neither on the other", () => {
    renderSettings({
      themeController: {
        draft: DEFAULT_THEME_SETTINGS,
        applyPatch: vi.fn(async () => true),
      } as never,
    });
    const headings = () =>
      within(screen.getByRole("main"))
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent);
    navigateTo("Appearance");
    expect(headings()).toEqual([
      "Theme",
      "Scenery",
      "Glass, accent and density",
      "Colors",
      "Accessibility",
    ]);
    expect(screen.queryByRole("button", { name: "Open Text" })).toBeNull();
    navigateTo("Text");
    expect(headings()).toEqual(["Typography", "Reading"]);
  });

  it("opens Text on the row of a font link written when Appearance held it", () => {
    renderSettings({
      initialDeepLink: { section: "appearance", setting: "appearance.typography.ui.size" },
      themeController: {
        draft: DEFAULT_THEME_SETTINGS,
        applyPatch: vi.fn(async () => true),
      } as never,
    });
    expectOpen("Text");
    expect(
      document.querySelector('[data-setting-id="appearance.typography.ui.size"]'),
    ).toHaveAttribute("data-focused", "true");
  });

  it("opens Host on Computer resources for a link written when General held them", async () => {
    const agentRunSettingsClient = {
      current: vi.fn(async () => ({
        creationPosture: "automatic" as const,
        version: 1 as never,
        updatedAt: now as never,
      })),
      update: vi.fn(),
    };
    renderSettings({
      agentRunSettingsClient,
      initialDeepLink: { section: "general", setting: "resource-pause" },
    });
    expect(await screen.findByRole("heading", { level: 1, name: "This computer" })).toBeVisible();
    const page = within(screen.getByRole("main"));
    expect(page.getByRole("heading", { level: 2, name: "Computer resources" })).toBeVisible();
    await waitFor(() =>
      expect(document.querySelector('[data-setting-id="resource-pause"]')).toHaveAttribute(
        "data-focused",
        "true",
      ),
    );
    navigateTo("General");
    expect(page.queryByRole("heading", { name: "Computer resources" })).not.toBeInTheDocument();
    expect(page.getByRole("group", { name: "Your profile setting" })).toBeVisible();
  });

  it("applies a pending deep link from another app surface and reports it consumed", () => {
    const onDeepLinkApplied = vi.fn();
    const { rerender } = renderSettings({ onDeepLinkApplied });

    rerender(
      <SettingsView
        nativeBoundsAvailable
        onResetLayout={vi.fn()}
        onResetNativeBounds={vi.fn()}
        onSearchChange={vi.fn()}
        onSettingsChange={vi.fn()}
        onDeepLinkApplied={onDeepLinkApplied}
        pendingDeepLink={{ section: "host", setting: "reset-layout" }}
        search=""
        settings={defaultShellSettings()}
        sidebarVibrancySupported
      />,
    );
    expect(screen.getByRole("heading", { name: "This computer" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset pane layout" })).toHaveFocus();
    expect(screen.getByText("Pane layout")).toBeVisible();
    expect(
      screen.getByText("Replaces the panes in this workspace with one start pane."),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Your threads and other layouts are kept. Sidebar and dock settings stay the same.",
      ),
    ).toBeInTheDocument();
    expect(onDeepLinkApplied).toHaveBeenCalledOnce();
  });

  it("says in the row that the pane layout was reset, and nothing when it was not", async () => {
    const user = userEvent.setup();
    const onResetLayout = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    renderSettings({ onResetLayout });
    navigateTo("This computer");
    const reset = screen.getByRole("button", { name: "Reset pane layout" });

    await user.click(reset);
    expect(screen.queryByText("Layout reset.")).not.toBeInTheDocument();
    await user.click(reset);
    expect(await screen.findByText("Layout reset.")).toBeVisible();
  });

  it("offers Undo once the pane layout was reset, and says whether every pane came back", async () => {
    const user = userEvent.setup();
    const onUndoLayoutReset = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    renderSettings({ onResetLayout: vi.fn().mockResolvedValue(true), onUndoLayoutReset });
    navigateTo("This computer");
    const reset = screen.getByRole("button", { name: "Reset pane layout" });
    const undo = () => screen.queryByRole("button", { name: "Undo pane layout reset" });

    expect(undo()).toBeNull();
    await user.click(reset);
    await waitFor(() => expect(undo()).toBeVisible());
    await user.click(undo()!);
    expect(await screen.findByText("Your panes are back.")).toBeVisible();
    expect(undo()).toBeNull();
    // Undo went with its answer, so the keyboard stays in the row.
    expect(reset).toHaveFocus();

    await user.click(reset);
    await waitFor(() => expect(undo()).toBeVisible());
    await user.click(undo()!);
    expect(await screen.findByText("Not every pane could be put back.")).toBeVisible();
  });

  it("hides native-only controls in browser mode and shows them in native mode", () => {
    const { rerender } = renderSettings({ nativeBoundsAvailable: false });
    navigateTo("This computer");
    expect(screen.getByRole("button", { name: "Reset pane layout" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reset window size and position" }),
    ).not.toBeInTheDocument();

    rerender(
      <SettingsView
        nativeBoundsAvailable
        onResetLayout={vi.fn()}
        onResetNativeBounds={vi.fn()}
        onSearchChange={vi.fn()}
        onSettingsChange={vi.fn()}
        search=""
        settings={defaultShellSettings()}
        sidebarVibrancySupported
      />,
    );
    navigateTo("This computer");
    expect(
      screen.getByRole("button", { name: "Reset window size and position" }),
    ).toBeInTheDocument();
  });

  it("announces no results when a search matches nothing", () => {
    renderSettingsWithSearch("zzz-nothing");
    const statuses = screen.getAllByRole("status");
    const noResults = statuses.find((el) => /no settings match/i.test(el.textContent ?? ""));
    expect(noResults).toBeDefined();
  });

  it("leads Usage with provider history, which is the only source that knows cost", async () => {
    const usageClient = { query: vi.fn(), export: vi.fn(), reset: vi.fn(), retain: vi.fn() };
    const localUsageHistoryClient = {
      load: vi.fn(async () => {
        throw new Error("history unavailable in this test");
      }),
    };
    renderSettings({
      usageClient: usageClient as never,
      localUsageHistoryClient: localUsageHistoryClient as never,
    });
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "Settings sections" })).getByRole("button", {
        name: "Usage",
      }),
    );

    // The Octant ledger records tokens and states that it has no pricing
    // metadata, so it can never answer "what am I spending". The provider
    // history can, and was reachable only from a per-thread link.
    expect(
      await screen.findByRole("region", { name: "Local provider usage history" }),
    ).toBeVisible();
    expect(localUsageHistoryClient.load).toHaveBeenCalled();
    // Both sources stay one row away from each other.
    const sources = within(settingsList().getByRole("list", { name: "Usage" }));
    expect(sources.getByRole("button", { name: "Spending" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(sources.getByRole("button", { name: "Requests" })).toBeVisible();
    // The embedded view contributes its controls, not a second page title.
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Spending");
    expect(screen.queryByRole("heading", { name: "Usage" })).toBeNull();
  });

  it("shows the spend ceiling row switch off in Usage and saves it when turned on", async () => {
    const user = userEvent.setup();
    const usageClient = { query: vi.fn(), export: vi.fn(), reset: vi.fn(), retain: vi.fn() };
    const localUsageHistoryClient = {
      load: vi.fn(async () => {
        throw new Error("history unavailable in this test");
      }),
    };
    const { props } = renderSettings({
      usageClient: usageClient as never,
      localUsageHistoryClient: localUsageHistoryClient as never,
    });
    navigateTo("Usage");

    const toggle = await screen.findByRole("switch", { name: "Show spend ceiling" });
    // The Usage preferences group lives inside an open Settings kit section so
    // it keeps the same rounded card and row inset as every other Settings page.
    expect(toggle.closest(".settings-card-section--open")).not.toBeNull();
    expect(toggle).not.toBeChecked();
    await user.click(toggle);

    expect(props.onSettingsChange).toHaveBeenCalledWith({ spendCeilingShown: true });
  });

  it("shows the Usage preferences under Spending and not under its other parts", async () => {
    const user = userEvent.setup();
    const usageClient = {
      // Requests stays loading: the test reads only what sits beside it.
      query: vi.fn(() => new Promise(() => {})),
      export: vi.fn(),
      reset: vi.fn(),
      retain: vi.fn(),
    };
    const localUsageHistoryClient = {
      load: vi.fn(async () => {
        throw new Error("history unavailable in this test");
      }),
    };
    renderSettings({
      usageClient: usageClient as never,
      localUsageHistoryClient: localUsageHistoryClient as never,
    });
    navigateTo("Usage");

    expect(await screen.findByRole("switch", { name: "Show spend ceiling" })).toBeVisible();
    // The page's scope line names one of them, so it goes with them.
    const scopeLine = () => within(screen.getByRole("main")).queryByText(/^Applies to/);
    expect(scopeLine()).toHaveTextContent(
      "Applies to this computer, except Show spend ceiling, which applies to this app.",
    );
    const part = (name: string) => settingsList().getByRole("button", { name });
    await user.click(part("Requests"));
    expect(screen.getByRole("heading", { level: 1, name: "Requests" })).toBeVisible();
    expect(screen.queryByRole("switch", { name: "Show spend ceiling" })).not.toBeInTheDocument();
    expect(scopeLine()).toBeNull();
    await user.click(part("Spending"));
    expect(await screen.findByRole("switch", { name: "Show spend ceiling" })).toBeVisible();
    expect(scopeLine()).toBeVisible();

    // Another page and back: the page's own row opens its first part.
    await user.click(part("Requests"));
    navigateTo("Memory");
    await user.click(part("Usage"));
    expect(screen.getByRole("heading", { level: 1, name: "Spending" })).toBeVisible();
  });

  it("offers Turn health in Usage and leaves Settings for the thread of a failed turn", async () => {
    const threadId = "66000000-0000-4000-8000-0000000000d1";
    const report = buildTurnDiagnosticsReport(
      [
        {
          threadId,
          mode: "work",
          providerInstanceId: "66000000-0000-4000-8000-000000000001",
          modelId: "model-a",
          stopReason: "failed",
          metrics: { precision: "unavailable", wallMs: 1_000 },
          diagnostics: {
            toolCalls: 0,
            toolFailures: 0,
            failure: { category: "provider-failed", message: "Provider stopped." },
          },
          startedAt: "2026-11-07T10:00:00.000Z",
          endedAt: "2026-11-07T10:00:01.000Z",
        } as never,
      ],
      { generatedAt: "2026-11-07T12:00:00.000Z", bucket: "day", timeZone: "UTC" },
    );
    const usageClient = {
      query: vi.fn(async () => {
        throw new Error("ledger unavailable in this test");
      }),
      diagnostics: vi.fn(async () => report),
      export: vi.fn(),
      reset: vi.fn(),
      retain: vi.fn(),
    };
    const onOpenUsageSubject = vi.fn();
    renderSettings({ usageClient: usageClient as never, onOpenUsageSubject });
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "Settings sections" })).getByRole("button", {
        name: "Usage",
      }),
    );

    fireEvent.click(settingsList().getByRole("button", { name: "Turn health" }));

    const turns = await screen.findByRole("table", { name: "Turns to investigate" });
    expect(within(turns).getByText(/Provider stopped\./)).toBeVisible();
    // Embedded, it adds no second page title to Settings.
    expect(screen.queryByRole("heading", { name: "Diagnostics" })).toBeNull();
    fireEvent.click(within(turns).getByRole("button", { name: /Open the thread/ }));
    expect(onOpenUsageSubject).toHaveBeenCalledWith("thread.folder", threadId);
  });

  it("draws the Usage dashboard under the page's one title", async () => {
    const usageClient = {
      query: vi.fn(async () => ({
        records: [
          {
            reconciliationId: "rec-1",
            subject: { aggregateType: "thread.text", aggregateId: "thread-1" },
            providerInstanceId: "provider-1",
            modelId: "gpt-4o",
            requestShape: "chat-turn",
            quality: "exact",
            inputTokens: 100,
            outputTokens: 50,
            plannedInputTokens: 95,
            varianceTokens: 5,
            attribution: [{ category: "conversation", plannedTokens: 95, quality: "exact" }],
            observedAt: "2026-07-24T12:00:00.000Z",
          },
        ],
        totals: {
          totalInputTokens: 100,
          totalOutputTokens: 50,
          totalRequests: 1,
          exactCount: 1,
          estimatedCount: 0,
          reconciledCount: 0,
          staleCount: 0,
          unavailableCount: 0,
        },
        byProvider: [],
        byCategory: [],
        byDay: [
          {
            bucketStart: "2026-07-24T12:00:00.000Z",
            inputTokens: 100,
            outputTokens: 50,
            requestCount: 1,
            exactCount: 1,
            estimatedCount: 0,
            reconciledCount: 0,
            staleCount: 0,
            unavailableCount: 0,
          },
        ],
        byWeek: [],
        cumulative: [],
        topConsumers: [],
        hasMore: false,
        queryAt: "2026-07-24T12:00:00.000Z",
        latencyStats: { measurements: [] },
      })),
      export: vi.fn(),
      reset: vi.fn(),
      retain: vi.fn(),
    };
    renderSettings({ usageClient: usageClient as never });
    navigateTo("Usage");
    expect(await screen.findByRole("table", { name: "daily activity" })).toBeVisible();
    expectOpen("Usage");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("mounts provider limits beside the local usage dashboard", async () => {
    const usageClient = {
      query: vi.fn(async () => {
        throw new Error("No local usage records.");
      }),
      export: vi.fn(),
      reset: vi.fn(),
      retain: vi.fn(),
    };
    const providerUsageLimitsClient = {
      list: vi.fn(async () => ({
        version: 1 as const,
        refreshedAt: now,
        entries: [],
      })),
      refresh: vi.fn(async () => ({
        version: 1 as const,
        refreshedAt: now,
        entries: [],
      })),
    };

    renderSettings({
      usageClient: usageClient as never,
      providerUsageLimitsClient: providerUsageLimitsClient as never,
      initialDeepLink: { section: "usage" },
    });

    expect(screen.getByRole("heading", { name: "Provider limits" })).toBeVisible();
    expect(await screen.findByText("No configured providers have reported limits.")).toBeVisible();
    const dashboard = document.querySelector(".usage-dashboard");
    const limits = screen.getByRole("heading", { name: "Provider limits" }).closest("section");
    expect(dashboard).not.toBeNull();
    expect(limits).not.toBeNull();
    expect(
      dashboard!.compareDocumentPosition(limits!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(providerUsageLimitsClient.list).toHaveBeenCalledOnce();
  });

  it("hides the diagnostics export control on Host when no client is provided", () => {
    renderSettings();
    navigateTo("This computer");
    expect(screen.queryByRole("button", { name: /export diagnostics/i })).not.toBeInTheDocument();
  });

  it("exports diagnostics from the Diagnostics page when a client is provided", async () => {
    const diagnosticsExportClient = {
      readJournalGrowth: vi.fn(async () => new Promise<never>(() => undefined)),
      exportEvidence: vi.fn(async () => ({
        kind: "exported" as const,
        packet: {
          packetVersion: 1 as const,
          packetId: "00000000-0000-4000-8000-0000000000aa",
          domain: "provider" as const,
          failureCode: "provider-support-export",
          summary: "Provider timed out.",
          hostVersions: [{ component: "runtime", version: "v22.1.0" }],
          candidateVersions: [{ component: "runtime", version: "v22.1.0" }],
          correlations: [
            {
              correlationId: "00000000-0000-4000-8000-000000000001",
              observedAt: "2026-07-24T12:00:00.000Z",
            },
          ],
          recovery: [{ action: "Verify provider credentials.", automated: false }],
          redactions: [],
          redacted: true as const,
          generatedAt: "2026-07-24T12:00:00.000Z",
        },
        receipt: {
          packetId: "00000000-0000-4000-8000-0000000000aa",
          domain: "provider" as const,
          failureCode: "provider-support-export",
          redactions: [],
          contentDigest: "a".repeat(64),
          generatedAt: "2026-07-24T12:00:00.000Z",
          createdAt: "2026-07-24T12:00:01.000Z",
        },
      })),
    };
    renderSettings({ diagnosticsExportClient: diagnosticsExportClient as never });
    navigateTo("Diagnostics");
    // The failure form opens in a dialog from the row's button.
    fireEvent.click(screen.getByRole("button", { name: "Export a failure report…" }));
    const exportButton = screen.getByRole("button", { name: "Export report" });
    expect(exportButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/describe what happened/i), {
      target: { value: "Provider timed out." },
    });
    fireEvent.change(screen.getByLabelText(/ID shown with the error/i), {
      target: { value: "00000000-0000-4000-8000-000000000001" },
    });
    fireEvent.click(exportButton);
    await waitFor(() => expect(diagnosticsExportClient.exportEvidence).toHaveBeenCalledOnce());
    expect(await screen.findByText(/00000000-0000-4000-8000-0000000000aa/)).toBeInTheDocument();
  });

  it("opens troubleshooting from Reports without exporting diagnostics", () => {
    const run = vi.fn();
    const client = {
      readJournalGrowth: vi.fn(async () => new Promise<never>(() => undefined)),
      exportEvidence: vi.fn(),
      readSupportBundlePreview: vi.fn(),
      exportSupportBundle: vi.fn(),
    };
    render(
      <OctantCommandProvider
        commands={[
          {
            id: "settings:troubleshoot",
            title: "Troubleshoot Octant",
            group: "Settings",
            keywords: [],
            action: { kind: "run", run },
          },
        ]}
      >
        <SettingsView {...defaultProps()} diagnosticsExportClient={client} />
      </OctantCommandProvider>,
    );
    navigateTo("Diagnostics");
    fireEvent.click(screen.getByRole("button", { name: "Troubleshoot Octant" }));
    expect(run).toHaveBeenCalledOnce();
    expect(client.exportEvidence).not.toHaveBeenCalled();
    expect(client.exportSupportBundle).not.toHaveBeenCalled();
  });

  it("gives the command that prints the brief, with Copy, where no window can open it", async () => {
    const user = userEvent.setup();
    renderSettings({
      diagnosticsExportClient: {
        readJournalGrowth: vi.fn(async () => new Promise<never>(() => undefined)),
        exportEvidence: vi.fn(),
        readSupportBundlePreview: vi.fn(),
        exportSupportBundle: vi.fn(),
      } as never,
    });
    navigateTo("Diagnostics");
    const row = screen.getByRole("group", { name: "Troubleshoot Octant setting" });
    expect(row).toHaveAccessibleDescription(expect.stringContaining("nothing is sent"));
    // A thread's own terminal has another octant, which cannot do this.
    expect(row).toHaveTextContent(/in a terminal outside Octant/);
    const copy = within(row).getByRole("button", { name: "Copy octant diagnostics triage" });
    await user.click(copy);
    expect(await navigator.clipboard.readText()).toBe("octant diagnostics triage");
    expect(copy).toHaveTextContent("Copied");
  });

  it("offers Save diagnostics on the Diagnostics page beside the failure report", async () => {
    const diagnosticsExportClient = {
      readJournalGrowth: vi.fn(async () => new Promise<never>(() => undefined)),
      exportEvidence: vi.fn(),
      readSupportBundlePreview: vi.fn(),
      exportSupportBundle: vi.fn(),
    };
    renderSettings({ diagnosticsExportClient: diagnosticsExportClient as never });
    navigateTo("Diagnostics");
    expect(screen.getByRole("button", { name: "Save diagnostics…" })).toBeEnabled();
    expect(screen.getByText("Failure report")).toBeInTheDocument();
    expect(diagnosticsExportClient.readSupportBundlePreview).not.toHaveBeenCalled();
  });

  it("saves diagnostics through the desktop bridge's native dialog when it has one", async () => {
    const diagnosticsExportClient = {
      readJournalGrowth: vi.fn(async () => new Promise<never>(() => undefined)),
      exportEvidence: vi.fn(),
      readSupportBundlePreview: vi.fn(async () => ({
        bundleVersion: 1,
        generatedAt: "2026-10-31T10:00:00.000Z",
        sections: [],
        neverIncluded: ["Messages, prompts, replies, or notes."],
      })),
      exportSupportBundle: vi.fn(),
    };
    const saveSupportBundle = vi.fn(async () => ({
      kind: "saved" as const,
      fileName: "octant-diagnostics-20261031.zip",
    }));
    renderSettings({
      diagnosticsExportClient: diagnosticsExportClient as never,
      hostBridge: { saveSupportBundle } as never,
    });
    navigateTo("Diagnostics");
    fireEvent.click(screen.getByRole("button", { name: "Save diagnostics…" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save file" }));

    expect(await screen.findByText(/Saved octant-diagnostics-20261031\.zip/)).toBeInTheDocument();
    expect(diagnosticsExportClient.exportSupportBundle).not.toHaveBeenCalled();
  });

  it("refreshes selected-root status through the actual Skills Settings view without changing settings or skill authority", async () => {
    let readable = false;
    const snapshot = () => ({
      sequence: 1,
      snapshotAt: now,
      packages: [],
      collisions: [],
      skillRoots: [
        {
          sourceRef: "folder:opaque",
          displayName: "future-skills",
          status: readable ? "ready" : "missing",
          skillCount: readable ? 1 : 0,
          watching: true,
        },
      ],
    });
    const execute = vi.fn(async (_command: { readonly kind: string }) => ({
      kind: "extension-state-updated",
      snapshot: snapshot(),
    }));
    const onSettingsChange = vi.fn();
    renderSettings({
      initialDeepLink: { section: "skills" },
      onSettingsChange,
      extensionClient: {
        snapshot: async () => snapshot(),
        listDiscoveredTooling: async () => ({ servers: [], plugins: [], notes: [] }),
        runtimeCompactionDefaults: async () => ({ claude: { autoCompact: true }, codex: {} }),
        execute,
        effectiveState: async () => ({
          sequence: 1,
          snapshotAt: now,
          scope: {
            hostId: "local",
            mode: "code",
            projectId: null,
            threadId: null,
            providerFamily: "openai-compatible",
          },
          catalogEpoch: `sha256:${"a".repeat(64)}`,
          catalogStatus: "available",
          stale: false,
          packages: [],
          collisions: [],
        }),
      } as never,
    });
    // Skill folders sit directly under Skills without an extra sub-tab hop.
    expect(await screen.findByText(/future-skills: This folder does not exist yet/)).toBeVisible();
    const before = execute.mock.calls.length;
    readable = true;
    fireEvent.click(screen.getByRole("button", { name: "Refresh folder status" }));
    expect(await screen.findByText(/future-skills: Octant can read this folder/)).toHaveTextContent(
      "1 skill found",
    );
    expect(execute.mock.calls.length).toBeGreaterThan(before);
    expect(execute.mock.calls.every(([command]) => command.kind === "reconcile-skills")).toBe(true);
    expect(onSettingsChange).not.toHaveBeenCalled();
  });

  it("mounts the Skills, Connectors and MCP servers settings views when an extension client is provided", async () => {
    const onSettingsChange = vi.fn(async () => true);
    const pickSkillFolder = vi.fn(async () => "/tmp/selected-skills");
    const extensionClient = {
      snapshot: vi.fn(async () => ({
        sequence: 1,
        snapshotAt: now,
        packages: [],
        collisions: [],
        skillRoots: [
          {
            sourceRef: "folder:opaque",
            displayName: "missing-skills",
            status: "missing",
            skillCount: 0,
            watching: true,
          },
        ],
      })),
      effectiveState: vi.fn(async () => ({
        sequence: 1,
        snapshotAt: now,
        scope: {
          hostId: "local",
          mode: "code",
          projectId: null,
          threadId: null,
          providerFamily: "openai-compatible",
        },
        catalogEpoch: `sha256:${"a".repeat(64)}`,
        catalogStatus: "available",
        stale: false,
        packages: [],
        collisions: [],
      })),
      execute: vi.fn(),
      importLocalPluginReceipt: vi.fn(),
      addUserMcpServer: vi.fn() as never,
      listDiscoveredTooling: vi.fn(async () => ({ servers: [], plugins: [], notes: [] })),
      runtimeCompactionDefaults: async () => ({ claude: { autoCompact: true }, codex: {} }),
      mcpServerSignIn: vi.fn() as never,
      mcpServerConnections: vi.fn(async () => ({ servers: [] })),
      projectPins: vi.fn() as never,
      applyDiscoveredTooling: vi.fn() as never,
    };
    renderSettings({
      extensionClient: extensionClient as never,
      onSettingsChange,
      pickSkillFolder,
    });
    navigateTo("Connectors");
    expectOpen("Connectors");
    navigateTo("MCP servers");
    expectOpen("MCP servers");
    expect(await screen.findByText("No MCP servers in Octant yet.")).toBeVisible();
    navigateTo("Skills");
    expectOpen("Skills");
    expect(await screen.findByText(/missing-skills: This folder does not exist yet/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Choose folder…" }));
    await waitFor(() =>
      expect(onSettingsChange).toHaveBeenCalledWith({
        skillFolders: { providers: [], folders: ["/tmp/selected-skills"] },
      }),
    );
    expect(pickSkillFolder).toHaveBeenCalledTimes(1);
  });

  it("mounts This computer and Diagnostics when a host control client is provided", async () => {
    const hostControlClient = {
      status: vi.fn(async () => ({
        identity: { hostId: "host-1", instanceId: "instance-1", serviceMode: "service" },
        versions: { server: "1.2.3", wire: "9" },
        policy: { kind: "known", enabled: true, updatedAt: now },
        readiness: {
          store: { state: "ready", integrity: "verified" },
          replay: { journalHead: 42, projections: 42 },
          clientsConnected: 2,
          uptimeSeconds: 3600,
        },
        capabilities: ["platform:systemd-user-units"],
        work: { active: 0, attentionRequired: false },
        lifecycle: {
          stop: { kind: "available" },
          restart: { kind: "available" },
          enable: { kind: "available" },
          disable: { kind: "available" },
        },
      })),
      lifecycle: vi.fn(),
      backup: vi.fn(),
      restore: vi.fn(),
      readDataMap: vi.fn(async () => new Promise<never>(() => undefined)),
    };
    renderSettings({ hostControlClient: hostControlClient as never });
    navigateTo("This computer");
    expect(await screen.findByText("Managed service")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop service" })).toBeEnabled();
    expect(screen.queryByText("host-1")).toBeNull();
    navigateTo("Diagnostics");
    expect(await screen.findByText("host-1")).toBeInTheDocument();
  });

  it("offers the agent-downloads switch, off by default, beside the other Browser settings", async () => {
    const onSettingsChange = vi.fn();
    renderSettings({ onSettingsChange });
    navigateTo("Browser");
    expect(screen.getByRole("heading", { name: "Uploads and downloads" })).toBeInTheDocument();
    const control = screen.getByRole("switch", { name: "Let agents download files" });
    expect(control).toHaveAttribute("aria-checked", "false");
    expect(screen.getByLabelText("More about Let agents download files")).toBeVisible();
    await userEvent.setup().click(control);
    expect(onSettingsChange).toHaveBeenLastCalledWith({ agentBrowserDownloads: true });
  });

  it("keeps 200 Browser captures a thread until the person chooses another number", async () => {
    const onSettingsChange = vi.fn();
    renderSettings({ onSettingsChange });
    navigateTo("Browser");
    expect(screen.getByRole("heading", { name: "Captures" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Captures kept per thread" })).toHaveValue(200);
    const captures = screen.getByRole("spinbutton", { name: "Captures kept per thread" });
    const typing = userEvent.setup();
    await typing.clear(captures);
    await typing.type(captures, "199{Enter}");
    await typing.click(await screen.findByRole("button", { name: "Delete older captures" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ browserCapturesPerThread: 199 });
  });

  it("keeps tool-call records until the person turns the switch off", async () => {
    const onSettingsChange = vi.fn();
    renderSettings({ onSettingsChange });
    navigateTo("Data & storage");
    expect(screen.getByRole("heading", { name: "Tool-call records" })).toBeInTheDocument();
    const control = screen.getByRole("switch", { name: "Keep tool inputs and outputs" });
    expect(control).toHaveAttribute("aria-checked", "true");
    expect(
      screen.getByText(/limited copy of each tool call in text and folder threads/),
    ).toBeVisible();
    expect(screen.getByText(/removed when its thread is purged/)).toBeInTheDocument();
    await userEvent.setup().click(control);
    expect(onSettingsChange).toHaveBeenLastCalledWith({ keepToolCallRecords: false });
  });

  it("keeps 64 tool steps a turn below Full access and every step at Full access until the person sets a number", async () => {
    const onSettingsChange = vi.fn();
    renderSettings({ onSettingsChange });
    navigateTo("Limits");
    expect(screen.getByRole("heading", { name: "Tool steps" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Tool steps kept per turn" })).toHaveValue(64);
    const fullAccess = screen.getByRole("spinbutton", {
      name: "Tool steps kept per turn at Full access",
    });
    expect(fullAccess).toHaveValue(0);
    expect(screen.getByText("0 is no limit")).toBeVisible();
    // The event stop follows the limit, and is said where the limit is set,
    // under the row's name.
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Tool steps kept per turn" }));
    expect(screen.getByText(/more than 64 updates for each step kept/)).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Tool steps kept per turn at Full access" }),
    );
    expect(screen.getByText(/the number of steps never stops the turn/)).toBeVisible();
    const belowFull = screen.getByRole("spinbutton", { name: "Tool steps kept per turn" });
    await user.clear(belowFull);
    await user.type(belowFull, "63");
    expect(onSettingsChange).toHaveBeenLastCalledWith({ toolStepsPerTurn: 63 });
    await user.clear(fullAccess);
    await user.type(fullAccess, "1");
    expect(onSettingsChange).toHaveBeenLastCalledWith({ fullAccessToolStepsPerTurn: 1 });
  });

  it("lets the person change the largest file and the downloads kept waiting from their defaults", async () => {
    const onSettingsChange = vi.fn();
    renderSettings({ onSettingsChange });
    navigateTo("Browser");
    const user = userEvent.setup();
    const largest = screen.getByRole("combobox", { name: "Largest file" });
    expect(largest).toHaveTextContent("25 MB");
    await user.click(largest);
    await user.click(await screen.findByRole("option", { name: "100 MB" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ browserTransferFileLimitMegabytes: 100 });
    const waiting = screen.getByRole("combobox", { name: "Downloads kept waiting" });
    expect(waiting).toHaveTextContent("5 per page");
    await user.click(waiting);
    await user.click(await screen.findByRole("option", { name: "10 per page" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ browserHeldDownloadLimit: 10 });
  });

  it("lets the person change how many files one upload may send from the default five", async () => {
    const onSettingsChange = vi.fn();
    renderSettings({ onSettingsChange });
    navigateTo("Browser");
    const user = userEvent.setup();
    const files = screen.getByRole("combobox", { name: "Files per upload" });
    expect(files).toHaveTextContent("5 files");
    await user.click(files);
    await user.click(await screen.findByRole("option", { name: "20 files" }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ browserUploadFileCountLimit: 20 });
  });

  it("lists each always-allowed Browser upload and download with its site and folder, and forgets the one the person picks", async () => {
    const onSettingsChange = vi.fn();
    const upload = {
      direction: "upload" as const,
      origin: "https://example.com",
      workspaceRoot: "/projects/brief",
      privatePage: true as const,
    };
    // Remembered before the page was recorded, so it names none and covers any.
    const download = {
      direction: "download" as const,
      origin: upload.origin,
      workspaceRoot: upload.workspaceRoot,
    };
    renderSettings({
      onSettingsChange,
      settings: { ...defaultShellSettings(), rememberedBrowserTransfers: [upload, download] },
    });
    navigateTo("Browser");
    expect(
      screen.getByText(
        "Agents upload files from /projects/brief to this site on Private pages without asking.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Agents save downloads from this site on any page into /projects/brief without asking.",
      ),
    ).toBeVisible();
    // The rows are listed in the order remembered: the upload, then the download.
    const forget = screen.getAllByRole("button", { name: "Forget" });
    expect(forget).toHaveLength(2);
    await userEvent.setup().click(forget[1] as HTMLElement);
    expect(onSettingsChange).toHaveBeenLastCalledWith({ rememberedBrowserTransfers: [upload] });
  });

  it("lists remembered tool approvals beside remembered websites, with the Project's name", async () => {
    const projectId = "44000000-0000-4000-8000-0000000000a1";
    const extensionClient = {
      runtimeCompactionDefaults: async () => ({ claude: { autoCompact: true }, codex: {} }),
      toolGrantsAvailable: true,
      snapshot: vi.fn(async () => ({ packages: [] })),
      listToolGrants: vi.fn(async () => [
        {
          grantId: `sha256:${"1".repeat(64)}`,
          projectId,
          extensionId: "44000000-0000-4000-8000-000000000011",
          packageId: "44000000-0000-4000-8000-000000000012",
          componentId: "files-server",
          mcpToolName: "read_file",
          version: "1.0.0",
          digest: `sha256:${"a".repeat(64)}`,
          definitionDigest: `sha256:${"c".repeat(64)}`,
          grantedAt: "2026-10-12T10:00:00.000Z",
        },
      ]),
      revokeToolGrant: vi.fn(async () => true),
    };
    renderSettings({
      extensionClient: extensionClient as never,
      projectNames: new Map([[projectId, "Octant"]]),
    });
    navigateTo("Permissions");

    // The page leads with what was allowed. Both are fold rows of that group;
    // one remembered approval opens its fold.
    expect(
      within(screen.getByRole("main")).getAllByRole("heading", { level: 2 })[0],
    ).toHaveTextContent("What you have allowed");
    expect(screen.getByText("Remembered websites")).toBeVisible();
    expect(await screen.findByRole("group", { name: "Octant" })).toBeVisible();
    expect(screen.getByText("Remembered tool approvals")).toBeVisible();
    expect(screen.getByRole("group", { name: "Octant" })).toHaveTextContent("read_file");
  });

  it("leaves remembered tool approvals out for a client that is not a local window", () => {
    const extensionClient = {
      runtimeCompactionDefaults: async () => ({ claude: { autoCompact: true }, codex: {} }),
      toolGrantsAvailable: false,
      snapshot: vi.fn(async () => ({ packages: [] })),
      listToolGrants: vi.fn(),
      revokeToolGrant: vi.fn(),
    };
    renderSettings({ extensionClient: extensionClient as never });
    navigateTo("Permissions");

    expect(screen.getByText("Remembered websites")).toBeInTheDocument();
    expect(screen.queryByText("Remembered tool approvals")).not.toBeInTheDocument();
    expect(extensionClient.listToolGrants).not.toHaveBeenCalled();
  });

  it("explains that host controls stay on the host when no client is available", () => {
    renderSettings();
    navigateTo("This computer");
    expect(screen.getByText(/available on the computer running Octant only/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop service" })).not.toBeInTheDocument();
  });

  it("mounts the GitHub section when a GitHub client is provided", async () => {
    const githubClient = {
      authenticationSnapshot: vi.fn(async () => ({
        state: "ready",
        account: { login: "octocat", gitProtocol: "https", scopes: ["repo"] },
        capabilities: [{ kind: "repository-catalogue", available: true }],
      })),
      executeAuthenticationCommand: vi.fn(),
      readCatalogue: vi.fn(),
      recordRecentRepository: vi.fn(),
    };
    renderSettings({ githubClient: githubClient as never });
    navigateTo("Integrations");
    expect(await screen.findByText("octocat")).toBeInTheDocument();
    // On a page two integrations share, each service is one card under its own name.
    expect(screen.getByRole("heading", { level: 2, name: "GitHub" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Manage GitHub" }));
    expect(screen.getByRole("button", { name: "Refresh status" })).toBeEnabled();
  });

  it("explains that the GitHub connection stays on the host when no client is available", () => {
    renderSettings();
    navigateTo("Integrations");
    expect(screen.getByRole("region", { name: "GitHub" })).toHaveTextContent(
      "GitHub is set up on the computer running Octant. Open Settings there.",
    );
    expect(screen.queryByRole("button", { name: "Refresh status" })).not.toBeInTheDocument();
  });

  it("draws each enabled integration under its own name on Integrations, GitHub first", () => {
    renderSettings({
      effectivePlugins: new Map([
        ["github-integration", true],
        ["linear-integration", true],
      ]),
    });
    navigateTo("Integrations");
    const github = screen.getByRole("region", { name: "GitHub" });
    const linear = screen.getByRole("region", { name: "Linear" });
    expect(github).toHaveTextContent("GitHub is set up on the computer running Octant.");
    expect(linear).toHaveTextContent("Linear is set up on the computer running Octant.");
    expect(github.compareDocumentPosition(linear) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it("replaces old controls with an error for an unknown page and recovers on a known page", () => {
    const { rerender } = render(
      createElement(PluginSettingsSection, { entryPoint: "builtin:github/settings" }),
    );
    expect(screen.getByRole("region", { name: "GitHub" })).toBeInTheDocument();

    rerender(createElement(PluginSettingsSection, { entryPoint: "unknown:plugin/settings" }));
    expect(screen.queryByRole("region", { name: "GitHub" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Settings section error" })).toHaveTextContent(
      "Unknown plugin settings-section entry point: unknown:plugin/settings",
    );

    rerender(createElement(PluginSettingsSection, { entryPoint: "builtin:linear/settings" }));
    expect(
      screen.queryByRole("region", { name: "Settings section error" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Linear" })).toBeInTheDocument();
  });

  it("takes a switched-off integration's section off Integrations and keeps the other", () => {
    renderSettings({
      effectivePlugins: new Map([
        ["github-integration", false],
        ["linear-integration", true],
      ]),
    });
    navigateTo("Integrations");
    expect(screen.queryByRole("region", { name: "GitHub" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Linear" })).toBeInTheDocument();
  });

  it("offers no Integrations page, and no row of it in search, once every integration is off", async () => {
    const found = () =>
      within(screen.getByRole("listbox", { name: "Settings search results" }))
        .queryAllByRole("option")
        .map((option) => option.textContent);
    const { unmount } = renderSettings({ search: "disconnect linear" });
    await waitFor(() => expect(found().join("\n")).toContain("Disconnect Linear"));
    unmount();

    renderSettings({
      effectivePlugins: new Map([
        ["github-integration", false],
        ["linear-integration", false],
      ]),
      search: "disconnect linear",
    });
    expect(screen.queryByRole("option", { name: /Disconnect Linear/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Integrations" })).not.toBeInTheDocument();
  });

  it("brings a GitHub row into view from a link to the old GitHub page", async () => {
    const githubClient = {
      authenticationSnapshot: vi.fn(async () => ({
        state: "ready",
        account: { login: "octocat", gitProtocol: "https", scopes: ["repo"] },
        capabilities: [{ kind: "repository-catalogue", available: true }],
      })),
      executeAuthenticationCommand: vi.fn(),
      readCatalogue: vi.fn(),
      recordRecentRepository: vi.fn(),
    };
    renderSettings({
      githubClient: githubClient as never,
      initialDeepLink: { section: "github", setting: "github-connection" },
    });
    expectOpen("Integrations");
    expect(await screen.findByRole("group", { name: "Connection setting" })).toHaveAttribute(
      "data-focused",
      "true",
    );
  });

  it("opens Integrations on web search alone for a link to an integration whose plugin is off", async () => {
    renderSettings({
      effectivePlugins: new Map([
        ["github-integration", false],
        ["linear-integration", false],
      ]),
      initialDeepLink: { section: "linear", setting: "linear-connection" },
    });
    expectOpen("Integrations");
    expect(
      within(screen.getByRole("main"))
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual(["Built-in integrations", "Web search"]);
  });

  it("opens Integrations on the backend row for a link written when Web search was a page", async () => {
    const hostControlClient = {
      readWebSearch: vi.fn(async () => ({
        source: "saved",
        settings: { policy: "any", backends: [] },
        states: [],
      })),
      setWebSearch: vi.fn(),
      setWebSearchKey: vi.fn(),
    };
    renderSettings({
      effectivePlugins: new Map([
        ["github-integration", false],
        ["linear-integration", false],
      ]),
      hostControlClient: hostControlClient as never,
      initialDeepLink: { section: "web-search", setting: "web-search-add" },
    });
    expectOpen("Integrations");
    const page = within(screen.getByRole("main"));
    // Each heading names web search, since GitHub and Linear share the page.
    expect(await page.findByRole("heading", { name: "Web search services" })).toBeVisible();
    expect(
      page.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(["Built-in integrations", "Web search", "Web search services"]);
    await waitFor(() =>
      expect(document.querySelector('[data-setting-id="web-search-add"]')).toHaveAttribute(
        "data-focused",
        "true",
      ),
    );
  });

  it("shows Linear through the plugin Settings contribution when effective", async () => {
    const integrationClient = {
      authenticationSnapshot: vi.fn(async () => ({
        state: "unauthorized",
        capabilities: [],
        remediation: "Connect Linear to authorize this host.",
      })),
      executeAuthenticationCommand: vi.fn(),
      storePersonalCredential: vi.fn(),
      deletePersonalCredential: vi.fn(),
    };
    renderSettings({
      effectivePlugins: new Map([["linear-integration", true]]),
      integrationClient: integrationClient as never,
    });
    navigateTo("Integrations");
    expect(await screen.findByRole("button", { name: "Connect" })).toBeEnabled();
  });

  it("shows the sidebar width as whole pixels, however it was dragged", () => {
    renderSettings({ settings: { ...defaultShellSettings(), sidebarWidth: 357.890625 } });
    navigateTo("Sidebar");

    // Dragging the sidebar's edge saves a fractional width, and the row used to
    // print all of it.
    expect(screen.getByText("358 px")).toBeVisible();
    expect(screen.queryByText(/357\.89/)).toBeNull();
  });

  it("names the page with its own heading, and says Saved after a change", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings(THREADS_PAGE);

    expect(screen.getAllByRole("heading", { name: "Threads" })).toHaveLength(1);

    expect(screen.queryByText("Saved")).toBeNull();
    await user.click(screen.getByRole("switch", { name: "Stream replies" }));
    expect(props.onSettingsChange).toHaveBeenCalledWith({ streamReplies: false });
    expect(await screen.findByText("Saved")).toBeVisible();
  });

  it("says nothing was saved when the host refuses the change", async () => {
    const user = userEvent.setup();
    renderSettings({ ...THREADS_PAGE, onSettingsChange: vi.fn(async () => false) });

    await user.click(screen.getByRole("switch", { name: "Stream replies" }));

    await waitFor(() => expect(screen.queryByText("Saved")).toBeNull());
  });

  it("offers the Desktop notifications choice in the desktop app and in a browser that can notify, and says why where it cannot", async () => {
    const user = userEvent.setup();
    const desktop = renderSettings({
      ...NOTIFICATIONS_PAGE,
      hostBridge: { notifyAttention: vi.fn(async () => undefined) } as never,
    });
    const mode = screen.getByRole("combobox", { name: "Desktop notifications" });
    expect(mode).toHaveTextContent("Banner");
    await user.click(mode);
    await user.click(await screen.findByRole("option", { name: "Banner and sound" }));
    expect(mode).toHaveTextContent("Banner and sound");
    expect(screen.getByRole("switch", { name: "Show notices in the app" })).not.toBeChecked();
    desktop.unmount();
    localStorage.removeItem("octant.notifications.desktop-mode.v1");

    vi.stubGlobal("Notification", browserNotification(vi.fn()));
    try {
      const browser = renderSettings(NOTIFICATIONS_PAGE);
      expect(screen.getByRole("combobox", { name: "Desktop notifications" })).toHaveTextContent(
        "Off",
      );
      expect(screen.queryByText(/cannot show Octant's banners/)).toBeNull();
      browser.unmount();
    } finally {
      vi.unstubAllGlobals();
    }

    // A browser whose Notification constructor refuses (as on a phone) still
    // offers the choice for Sound, and says banners show nothing there.
    vi.stubGlobal(
      "Notification",
      class extends browserNotification(vi.fn()) {
        constructor() {
          super();
          throw new TypeError("Illegal constructor.");
        }
      },
    );
    try {
      const phone = renderSettings(NOTIFICATIONS_PAGE);
      expect(screen.getByRole("combobox", { name: "Desktop notifications" })).toBeInTheDocument();
      expect(
        screen.getByText(
          "This browser cannot show Octant's banners, so Banner shows nothing here. Sound still works.",
        ),
      ).toBeInTheDocument();
      phone.unmount();
    } finally {
      vi.unstubAllGlobals();
      localStorage.removeItem("octant.notifications.browser-banners-refused.v1");
    }

    renderSettings(NOTIFICATIONS_PAGE);
    expect(screen.queryByRole("combobox", { name: "Desktop notifications" })).toBeNull();
    expect(screen.getByText("Not in this browser")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Show notices in the app" })).toBeInTheDocument();
  });

  it("asks the browser's permission when the person chooses a mode with banners, and says so when the browser blocks it", async () => {
    const user = userEvent.setup();
    const requestPermission = vi.fn(async () => "denied" as const);
    vi.stubGlobal("Notification", browserNotification(requestPermission));
    try {
      renderSettings(NOTIFICATIONS_PAGE);
      const mode = screen.getByRole("combobox", { name: "Desktop notifications" });
      await user.click(mode);
      await user.click(await screen.findByRole("option", { name: "Sound" }));
      expect(requestPermission).not.toHaveBeenCalled();
      await user.click(mode);
      await user.click(await screen.findByRole("option", { name: "Banner" }));
      expect(requestPermission).toHaveBeenCalledTimes(1);
      expect(
        await screen.findByText(
          "This browser blocks notifications for this page, so it shows no banners. Sound still works.",
        ),
      ).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
      localStorage.removeItem("octant.notifications.desktop-mode.v1");
    }
  });

  it("links to each section from an On this page row on a page with four or more", async () => {
    const user = userEvent.setup();
    renderSettings({
      ...THREADS_PAGE,
      checkoutThreadController: checkoutThreadControllerFixture(),
      themeController: {
        draft: DEFAULT_THEME_SETTINGS,
        applyPatch: vi.fn(async () => true),
      } as never,
    });

    const outline = screen.getByRole("navigation", { name: "On this page" });
    const links = within(outline).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Access",
      "New threads",
      "Composer",
      "Replies",
      "Settled threads",
      "Visibility and defaults",
    ]);
    const replies = screen.getByRole("heading", { name: "Replies" }).closest("section")!;
    replies.scrollIntoView = vi.fn();
    await user.click(within(outline).getByRole("link", { name: "Replies" }));
    expect(replies.scrollIntoView).toHaveBeenCalled();
    expect(within(outline).getByRole("link", { name: "Replies" })).toHaveAttribute(
      "href",
      `#${replies.id}`,
    );

    // Text has two sections, so it has no row.
    navigateTo("Text");
    expect(screen.queryByRole("navigation", { name: "On this page" })).toBeNull();
    // Appearance is a long page of a preview and five sections, so it has the row.
    navigateTo("Appearance");
    expect(screen.getByRole("navigation", { name: "On this page" })).toBeInTheDocument();
  });

  it("shows every section link on the On this page row and hides none behind a menu", async () => {
    const user = userEvent.setup();
    renderSettings({ initialDeepLink: { section: "limits" } });
    const outline = within(screen.getByRole("navigation", { name: "On this page" }));
    const links = outline.getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Changed limits",
      "Agents and spending",
      "Tool steps",
      "Wake-ups and messages",
      "Octant Shield",
      "Pull requests",
      "Waiting",
    ]);
    expect(outline.queryByRole("button", { name: "More sections" })).toBeNull();
    for (const link of links) {
      expect(link.closest("[inert], [aria-hidden='true']")).toBeNull();
    }
    const last = links.at(-1);
    if (last === undefined) throw new Error("Missing section links");
    const target = document.getElementById(last.getAttribute("href")?.slice(1) ?? "");
    if (!target) throw new Error("Missing the last section");
    target.scrollIntoView = vi.fn();
    last.focus();
    await user.keyboard("{Enter}");
    expect(target.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
  });

  it("keeps search in view, focuses it from Cmd+F, and opens the top result with Enter", async () => {
    const user = userEvent.setup();
    const { onSearchChange } = renderSettingsWithSearch("dark mode");

    const searchbox = screen.getByRole("searchbox", { name: "Search settings" });
    expect(searchbox).toBeVisible();
    await user.click(document.body);
    fireEvent.keyDown(document, { key: "f", metaKey: true });
    await waitFor(() => expect(searchbox).toHaveFocus());

    const listbox = await screen.findByRole("listbox", { name: "Settings search results" });
    const top = within(listbox).getAllByRole("option")[0];
    expect(top).toHaveTextContent("Dark preset");
    fireEvent.keyDown(searchbox, { key: "Enter" });
    expect(onSearchChange).toHaveBeenLastCalledWith("");
  });

  it("opens what was just typed when Enter follows the last keystroke at once", () => {
    const { onSearchChange } = renderSettingsWithSearch("");
    const searchbox = screen.getByRole("searchbox", { name: "Search settings" });
    // No wait between typing and Enter: the listed results have not caught up.
    fireEvent.change(searchbox, { target: { value: "dark mode" } });
    fireEvent.keyDown(searchbox, { key: "Enter" });
    expect(onSearchChange).toHaveBeenLastCalledWith("");
    expectOpen("Appearance");
  });

  it("assigns the settings surface an explicit visual class contract", () => {
    const onSettingsChange = vi.fn();
    render(
      <SettingsView
        nativeBoundsAvailable
        onResetLayout={vi.fn()}
        onResetNativeBounds={vi.fn()}
        onBack={vi.fn()}
        onSearchChange={vi.fn()}
        onSettingsChange={onSettingsChange}
        search=""
        settings={settingsPastFirstRun()}
        sidebarVibrancySupported={false}
      />,
    );

    expect(screen.getByRole("region", { name: "Settings" })).toHaveClass("settings-view");
    expect(screen.getByRole("heading", { level: 2, name: "Settings" })).toHaveClass(
      "settings-view__list-title",
    );
    expect(screen.getByRole("searchbox", { name: "Search settings" })).toHaveClass(
      "settings-view__search-input",
    );
    fireEvent.click(screen.getByRole("button", { name: "Threads" }));
    expect(screen.getByRole("switch", { name: "Stream replies" })).toHaveClass("octant-switch");
    navigateTo("Sidebar");
    expect(
      screen.getByRole("slider", { name: "Sidebar width" }).closest(".octant-slider-field"),
    ).toHaveClass("settings-view__range");
    expect(screen.queryByRole("group", { name: "Mode switcher" })).toBeNull();
    navigateTo("This computer");
    expect(screen.getByRole("button", { name: "Reset pane layout" })).toHaveClass(
      "settings-view__action",
    );
    expect(screen.getByRole("button", { name: "Reset window size and position" })).toHaveClass(
      "settings-view__action",
    );
  });

  it("resets the current pane layout from This computer", async () => {
    const user = userEvent.setup();
    const onResetLayout = vi.fn();
    render(
      <SettingsView
        nativeBoundsAvailable={false}
        onResetLayout={onResetLayout}
        onResetNativeBounds={vi.fn()}
        onSearchChange={vi.fn()}
        onSettingsChange={vi.fn()}
        search=""
        settings={settingsPastFirstRun()}
        sidebarVibrancySupported={false}
      />,
    );
    navigateTo("This computer");
    await user.click(screen.getByRole("button", { name: "Reset pane layout" }));
    expect(onResetLayout).toHaveBeenCalledOnce();
  });

  it("opens workflow history from Experimental without enabling workflows", async () => {
    const onOpenWorkflowHistory = vi.fn();
    const { props, rerender } = renderSettings({
      initialDeepLink: { section: "experimental", setting: "workflows" },
      onOpenWorkflowHistory,
    });
    await userEvent.click(screen.getByRole("button", { name: "View workflow history" }));
    expect(onOpenWorkflowHistory).toHaveBeenCalledOnce();
    expect(props.onSettingsChange).not.toHaveBeenCalled();

    rerender(<SettingsView {...props} settings={{ ...props.settings, workflowsEnabled: true }} />);
    expect(screen.queryByRole("button", { name: "View workflow history" })).toBeNull();
  });

  it("keeps the new host experiments off until enabled separately", async () => {
    const user = userEvent.setup();
    const { props } = renderSettings({
      initialDeepLink: { section: "host", setting: "workflows" },
    });
    expectOpen("Experimental");
    const rows = [
      ["Bots", "botsEnabled"],
      ["Workflows", "workflowsEnabled"],
      ["Browser page tools", "browserPageToolsEnabled"],
      ["Create cloud machines", "cloudMachineProvisioningEnabled"],
    ] as const;
    for (const [label, key] of rows) {
      const toggle = screen.getByRole("switch", { name: label });
      expect(toggle).not.toBeChecked();
      await user.click(toggle);
      expect(props.onSettingsChange).toHaveBeenLastCalledWith({ [key]: true });
    }
  });

  it("keeps Thread groups on the Sidebar page, off by default, with its own choices only once it is on", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    const { rerender } = renderSettings({ onSettingsChange });
    navigateTo("Sidebar");

    const mainSwitch = screen.getByRole("switch", { name: "Thread groups" });
    expect(mainSwitch).not.toBeChecked();
    expectOpen("Sidebar");
    expect(screen.queryByRole("switch", { name: "Let agents suggest groups" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Sort new threads into groups" })).toBeNull();

    await user.click(mainSwitch);
    expect(onSettingsChange).toHaveBeenCalledWith({ threadFoldersEnabled: true });

    rerender(
      <SettingsView
        {...defaultProps()}
        onSettingsChange={onSettingsChange}
        settings={{ ...defaultShellSettings(), threadFoldersEnabled: true }}
      />,
    );

    const agentProposalsSwitch = screen.getByRole("switch", { name: "Let agents suggest groups" });
    const autoFileSwitch = screen.getByRole("switch", { name: "Sort new threads into groups" });
    expect(agentProposalsSwitch).toBeChecked();
    expect(autoFileSwitch).not.toBeChecked();

    await user.click(autoFileSwitch);
    expect(onSettingsChange).toHaveBeenCalledWith({ threadFoldersAutoFileEnabled: true });
  });
});

describe("every Settings row at rest", () => {
  // A row's detail is one sentence; the rest waits behind its details mark. Counted
  // on 2026-11-25, about 240 rows ran to several sentences.
  it("says what it does in one sentence on every page the window can draw", () => {
    // With Octant Harness on, so its page is among them.
    renderSettings({
      providerController: providerControllerFixture(),
      settings: shellSettings(true),
    });
    // This window has no local storage bridge.
    expect(screen.queryByRole("button", { name: "Storage" })).toBeNull();
    const pages = Object.values(octantSettingsNavigation)
      .filter((section) => !("nativeRequired" in section))
      .map(({ label }) => label);
    expect(pages.length).toBeGreaterThan(10);
    const long: string[] = [];
    let read = 0;
    for (const page of pages) {
      navigateTo(page);
      for (const row of document.querySelectorAll<HTMLElement>("[data-testid='setting-row']")) {
        const id = row.dataset.settingId ?? "";
        const words = row.querySelector(
          ":scope > .setrow-hint > span, :scope > .setrow-note > .setrow-hint > span",
        );
        // Transparency holds two sentences and the stylesheet draws one of them,
        // so each is held to the limit on its own.
        const either = words?.querySelectorAll(
          ".settings-view__effective-words, .settings-view__effective-note",
        );
        const drawn = either === undefined || either.length === 0 ? [words] : [...either];
        for (const sentence of drawn.map((part) => part?.textContent?.trim() ?? "")) {
          if (sentence !== "") read += 1;
          if (LONG_ROW_SENTENCES.has(id)) continue;
          const twoSentences = /[.!?]\s+[“"A-Z(]/.test(sentence);
          if (twoSentences || sentence.length > ROW_SENTENCE_LIMIT) {
            long.push(`${page} › ${id}: ${sentence}`);
          }
        }
      }
    }
    expect(long).toEqual([]);
    // It read the rows it says it read: a changed row structure would leave
    // nothing to check and pass on its own.
    expect(read).toBeGreaterThan(60);
    // It draws every page in turn: measured at 2.7 to 5.8 s on one machine,
    // so the default 5 s limit failed it whenever the machine was busy.
  }, 20_000);

  // The pages above draw without the clients that Chat, Work, Code, the agent
  // and remote sections need, so their rows are read here from the source: a
  // written description on any SettingRow in the renderer.
  it("says what it does in one sentence in every Settings source, the pages the test window cannot draw included", () => {
    const root = resolve(__dirname, "..");
    const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
      (file) => file.endsWith(".tsx") && !file.includes(".test."),
    );
    const long: string[] = [];
    let read = 0;
    for (const file of files) {
      const source = readFileSync(resolve(root, file), "utf8");
      if (!source.includes("<SettingRow")) continue;
      for (const row of source.matchAll(/<SettingRow\b([\s\S]*?)>/g)) {
        const written =
          /description=(?:"((?:[^"\\]|\\.)*)"|\{`((?:[^`\\]|\\.)*)`\}|\{\s*"((?:[^"\\]|\\.)*)"\s*\})/.exec(
            row[1] ?? "",
          );
        if (written === null) continue;
        const sentence = (written[1] ?? written[2] ?? written[3] ?? "")
          .replace(/\$\{[^}]*\}/g, "N")
          .trim();
        const id = /settingId="([^"]+)"/.exec(row[1] ?? "")?.[1] ?? file;
        read += 1;
        if (LONG_ROW_SENTENCES.has(id)) continue;
        if (/[.!?]\s+[“"A-Z(]/.test(sentence) || sentence.length > ROW_SENTENCE_LIMIT) {
          long.push(`${file} › ${id}: ${sentence}`);
        }
      }
    }
    expect(long).toEqual([]);
    expect(read).toBeGreaterThan(150);
  });
});
