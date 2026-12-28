import { useFirstSendDisk } from "./composer/firstSend.test-fixtures";
import { type ShellBootstrap } from "@octant/contracts";
import { applyWorkspaceOperation } from "@octant/domain/shell-policy";
import { configure, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, vi } from "vitest";
import { bootstrap, createdFolderlessThreadId, folderThreadId } from "./App.test-fixtures";

// Observe the real pane boundary without replacing its rendered behavior.
const paneBoundary = vi.hoisted(() => ({
  observing: false,
  renders: 0,
  latest: undefined as import("./app/ThreadPaneContainer").ThreadPaneContainerProps | undefined,
}));
// A reply's code block colours its code through Monaco, whose theme service
// reads matchMedia, which jsdom lacks. Monaco reported that from a timer of its
// own, past the code block's catch: "mainWindow.matchMedia is not a function",
// twice a run, failing the file although every test passed. The code stays
// plain text here; colouring has its own tests.
//
// The stub stands in for the whole module. Spreading the real one in loaded
// all of Monaco the first time a test asked for the runtime, about five
// seconds here, and the next test to wait on `vi.dynamicImportSettled()` waited
// for it: "opens nothing for a link to an archived Project" timed out in a full
// local run of this file and passed alone. No test here draws an editor; a tab
// that asks for one gets the adapters' own "Couldn't load" notice.
vi.mock("./checkout/monacoRuntime", () => {
  const notLoaded = () => {
    throw new Error("This file does not load the editor runtime.");
  };
  return { colorizeCode: async () => undefined, mount: notLoaded, mountDiff: notLoaded };
});
vi.mock("./app/ThreadPaneContainer", async (original) => {
  const actual = await original<typeof import("./app/ThreadPaneContainer")>();
  const { createElement } = await import("react");
  return {
    ...actual,
    ThreadPaneContainer: (props: import("./app/ThreadPaneContainer").ThreadPaneContainerProps) => {
      if (paneBoundary.observing) {
        paneBoundary.renders += 1;
        paneBoundary.latest = props;
      }
      return createElement(actual.ThreadPaneContainer, props);
    },
  };
});

// Observe streamed Chat workspace renders without altering rendered behavior.
const folderlessThreadBoundary = vi.hoisted(() => ({
  observing: false,
  renders: 0,
  latest: undefined as
    | import("./folderless/FolderlessWorkspace").FolderlessWorkspaceProps
    | undefined,
}));
vi.mock("./folderless/FolderlessWorkspace", async (original) => {
  const actual = await original<typeof import("./folderless/FolderlessWorkspace")>();
  const { createElement } = await import("react");
  return {
    ...actual,
    FolderlessWorkspace: (
      props: import("./folderless/FolderlessWorkspace").FolderlessWorkspaceProps,
    ) => {
      if (folderlessThreadBoundary.observing) {
        folderlessThreadBoundary.renders += 1;
        folderlessThreadBoundary.latest = props;
      }
      return createElement(actual.FolderlessWorkspace, props);
    },
  };
});

// Observe which Project the `/` skills and plugins affordance is asked about,
// without altering what it returns.
const commandAudience = vi.hoisted(() => ({
  latest: undefined as
    | { readonly mode: string; readonly projectId: string | null; readonly threadId: string | null }
    | undefined,
}));
vi.mock("./palette/useCommandSkills", async (original) => {
  const actual = await original<typeof import("./palette/useCommandSkills")>();
  return {
    ...actual,
    useCommandExtensions: (
      client: Parameters<typeof actual.useCommandExtensions>[0],
      options: Parameters<typeof actual.useCommandExtensions>[1],
    ) => {
      if (options?.audience !== undefined) commandAudience.latest = options.audience;
      return actual.useCommandExtensions(client, options);
    },
  };
});

// Server Projects come from the host's catalog, which no test here serves; this
// lets one test name them.
const serverProjectsStub = vi.hoisted(() => ({
  projects: [] as ReadonlyArray<import("./projects/serverProjectEntries").ServerCheckoutProject>,
}));
vi.mock("./projects/serverProjectEntries", async (original) => {
  const actual = await original<typeof import("./projects/serverProjectEntries")>();
  return {
    ...actual,
    useServerCodeProjectsSource: (
      ...args: Parameters<typeof actual.useServerCodeProjectsSource>
    ) => {
      const real = actual.useServerCodeProjectsSource(...args);
      return serverProjectsStub.projects.length === 0
        ? real
        : { ...real, catalog: "ready" as const, projects: serverProjectsStub.projects };
    },
  };
});

// With the gate off the window has no paired-computer registry, or only the
// transports a test stands in for it.
const federationGate = vi.hoisted(() => ({ off: false, transports: undefined as unknown }));
vi.mock("./host/useHostFederationLifecycle", async (original) => {
  const actual = await original<typeof import("./host/useHostFederationLifecycle")>();
  type Federation = ReturnType<typeof actual.useHostFederationLifecycle>;
  return {
    ...actual,
    useHostFederationLifecycle: (...args: Parameters<typeof actual.useHostFederationLifecycle>) =>
      federationGate.off
        ? federationGate.transports === undefined
          ? undefined
          : ({ transports: federationGate.transports } as Federation)
        : actual.useHostFederationLifecycle(...args),
  };
});

// A paired computer's start screen reads that computer over its session. These
// tests ask only whether it took a pane, so it stands in as an empty region
// named for the computer.
vi.mock("./host/PairedComputerCheckoutSurface", async () => {
  const { createElement } = await import("react");
  return {
    PairedComputerCheckoutSurface: (props: { readonly selectedHostId: string }) =>
      createElement("section", { "aria-label": `New thread on ${props.selectedHostId}` }),
  };
});

const automationGate = vi.hoisted(() => ({ enabled: false }));
vi.mock("./automation/automationCenterGate", () => ({
  get AUTOMATION_CENTER_NAVIGATION_ENABLED() {
    return automationGate.enabled;
  },
}));

// Full-shell interactions can wait for a lazy chunk and several controller
// updates. Give findBy and waitFor the same budget as the dock tests. They
// still return as soon as the UI is ready, within the original test deadline.
configure({ asyncUtilTimeout: 5_000 });

// Settings is a lazy chunk. The first test in the file to open it otherwise
// waits on a cold import of the whole Settings module graph behind the
// "Opening Settings" fallback, and under CI load that took longer than
// findBy's 1 s default, so whichever Settings test ran first failed on its
// first Settings query. Loading the chunk once here keeps that cost out of
// every test's assertions; the lazy boundary still renders through Suspense.
// Search threads is a lazy chunk too, so its first click needs the same head start.
// So is a folder thread's workspace: run on its own, the test that opens a created
// Folder thread failed waiting 1 s for its prompt while the chunk loaded.
beforeAll(async () => {
  await Promise.all([
    import("./app/ReaderPagesContainer"),
    import("./app/SettingsContainer"),
    import("./onboarding/FirstRunOnboarding"),
    import("./shell/SettingsView"),
    import("./shell/ThreadSearchOverlay"),
    import("./folder/FolderWorkspace"),
  ]);
  // Cold chunks on a busy runner can near the 10 s hook default.
}, 30_000);

afterEach(() => {
  automationGate.enabled = false;
  federationGate.off = false;
  federationGate.transports = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  try {
    window.sessionStorage.clear();
  } catch {
    // ignore
  }
  try {
    window.localStorage.clear();
  } catch {
    // ignore
  }
});

/** Tests that need the side panel show it as a person does, from the thread's header. */
async function showRightUtilityDock(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const toggle = await waitFor(() => paneHeaderButton(/^(Show|Hide) side panel$/));
  if (toggle.getAttribute("aria-expanded") === "true") return;
  await user.click(toggle);
}

/**
 * The controls at the end of the focused thread's header: Environment, then
 * the side panel's and the bottom panel's toggles. Waiting for them waits for
 * the thread's tools to be known.
 */
async function findHeaderTools(): Promise<HTMLElement> {
  return waitFor(() => {
    const tools = document.querySelector<HTMLElement>(
      '.workspace-pane[data-active="true"] .workspace-pane__header-tools',
    );
    if (tools === null) throw new Error("The focused thread's header has no controls yet");
    return tools;
  });
}

/**
 * A panel or Environment control for the focused thread: Environment stays at
 * the end of the focused pane's header, while the bottom-panel and side-panel
 * toggles sit at the header's end when the side panel is hidden and move to the
 * expanded side panel bar's trailing edge while open.
 */
function paneHeaderButton(name: string | RegExp): HTMLElement {
  const sideBar = document.querySelector<HTMLElement>(".side-panel-bar__toggles");
  if (sideBar !== null) {
    const inSideBar = within(sideBar).queryByRole("button", { hidden: true, name });
    if (inSideBar !== null) return inSideBar;
  }
  const pane = document.querySelector<HTMLElement>('.workspace-pane[data-active="true"]');
  if (pane === null) throw new Error("No pane is focused");
  const header = pane.querySelector<HTMLElement>(".workspace-pane__header");
  if (header === null) throw new Error("The focused pane has no header");
  return within(header).getByRole("button", { hidden: true, name });
}

/** The focused thread's Environment button, at the end of its pane's header. */
function environmentButton(): HTMLElement {
  return paneHeaderButton("Environment");
}

/** The side panel's tab bar: every tool open beside the thread is a tab in it. */
function panelTabs(): HTMLElement {
  return screen.getByRole("tablist", { name: "Side panel" });
}

/** A tool's tab in the side panel; `aria-selected` says it is the one in front. */
function toolTab(name: string): HTMLElement {
  return within(panelTabs()).getByRole("tab", { name });
}

/** Closes a tool's tab in the side panel, then opens the tool afresh from the +. */
async function reopenTool(user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> {
  await user.click(within(panelTabs()).getByRole("button", { name: `Close ${name}` }));
  await openFromPanelAdd(user, name);
}

/** Opens the + at the end of the side panel's tab bar, showing the panel first. */
async function openAddToolMenu(
  user: ReturnType<typeof userEvent.setup>,
  _dock?: HTMLElement,
): Promise<HTMLElement> {
  await showRightUtilityDock(user);
  const panel = screen.queryByRole("complementary", { name: "Side panel" }) ?? document.body;
  await user.click(await within(panel).findByRole("button", { name: "Add tool" }));
  return screen.findByRole("menu", { name: "Add tool" });
}

/** Opens a tool from the + at the end of the side panel's tab bar. */
async function openFromPanelAdd(
  user: ReturnType<typeof userEvent.setup>,
  tool: string,
): Promise<void> {
  const menu = await openAddToolMenu(user);
  if (tool === "Agents" || tool === "Plan")
    await user.click(within(menu).getByRole("menuitem", { name: "More tools" }));
  await user.click(within(menu).getByRole("menuitem", { name: new RegExp(`^${tool}`) }));
}

/** Work with nothing open: the Work welcome tab, which renders Work's home. */
// Search and the sidebar wait for every enabled list before declaring it empty.
function emptyFolderThreads() {
  const empty = async () => ({ threads: [] });
  return { bootstrap: empty, archivedThreads: empty } as never;
}

/** Code with nothing open: the Code welcome tab, which renders Code Home. */
function codeHomeShellBootstrap(): ShellBootstrap {
  const value = bootstrap();
  return {
    ...value,
    workspace: applyWorkspaceOperation(value.workspace, { kind: "set-active-mode", mode: "code" }),
  };
}

/**
 * The sidebar header's compose button. With the sidebar hidden the window's
 * controls offer the same action under the same name, so the class tells them
 * apart.
 */
function composeButton(name: string): HTMLElement {
  const button = screen
    .getAllByRole("button", { name })
    .find((candidate) => candidate.classList.contains("sidebar__new-thread"));
  if (button === undefined) throw new Error(`No header compose button named ${name}`);
  return button;
}

async function findComposeButton(name: string): Promise<HTMLElement> {
  return waitFor(() => composeButton(name));
}

async function pickNewThreadProject(
  user: ReturnType<typeof userEvent.setup>,
  project: RegExp,
): Promise<void> {
  const list = await screen.findByRole("dialog", { name: "Start a thread in" });
  await user.click(within(list).getByRole("option", { name: project }));
}

const firstSendDisk = useFirstSendDisk(createdFolderlessThreadId, folderThreadId);

export {
  paneBoundary,
  folderlessThreadBoundary,
  commandAudience,
  serverProjectsStub,
  federationGate,
  showRightUtilityDock,
  findHeaderTools,
  paneHeaderButton,
  environmentButton,
  panelTabs,
  toolTab,
  reopenTool,
  openAddToolMenu,
  openFromPanelAdd,
  emptyFolderThreads,
  codeHomeShellBootstrap,
  composeButton,
  findComposeButton,
  pickNewThreadProject,
  firstSendDisk,
};
