import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { isThreadRoute, type ThreadRoute } from "@octant/contracts/thread-route";
import {
  decodeWorkspaceTab,
  DEFAULT_OPEN_IN_APPLICATIONS,
  DEFAULT_ENVIRONMENT_PRESENTATION_BY_MODE,
  EnvironmentPresentationReplaced,
  ShellSettings,
  ShellSettingsReplaced,
  SidebarRowLayout,
  WindowWorkspace,
  WorkspaceLayoutReplaced,
} from "@octant/contracts";
import { copySidebarRowLayout, sidebarRowLayoutHasField } from "@octant/domain";
import { workspaceWelcomeTitle } from "@octant/domain/shell-policy";
import { NEW_THREAD_TITLE } from "@octant/domain/thread-scope-labels";
import { Schema, SchemaGetter } from "effect";

const upcast = <S extends Schema.Top>(target: S, decode: (value: unknown) => unknown) =>
  Schema.Unknown.pipe(
    Schema.decodeTo(target, {
      decode: SchemaGetter.transform(decode),
      encode: SchemaGetter.passthrough({ strict: false }),
    }),
  );

const PersistedShellSettings = upcast(ShellSettings, upcastPersistedShellSettings);

export const PersistedShellSettingsReplaced = upcast(
  ShellSettingsReplaced,
  upcastPersistedShellSettingsEvent,
);

const PersistedWindowWorkspace = upcast(WindowWorkspace, sanitizePersistedWorkspace);

export const PersistedWorkspaceLayoutReplaced = upcast(
  WorkspaceLayoutReplaced,
  sanitizePersistedWorkspaceEvent,
);

export const PersistedEnvironmentPresentationReplaced = upcast(
  EnvironmentPresentationReplaced,
  upcastPersistedEnvironmentPresentationEvent,
);

export const decodePersistedShellSettings = Schema.decodeUnknownSync(PersistedShellSettings, {
  onExcessProperty: "error",
});
export const decodePersistedShellSettingsReplaced = Schema.decodeUnknownSync(
  PersistedShellSettingsReplaced,
  { onExcessProperty: "error" },
);
export const decodePersistedWindowWorkspace = Schema.decodeUnknownSync(PersistedWindowWorkspace, {
  onExcessProperty: "error",
});
export const decodePersistedWorkspaceLayoutReplaced = Schema.decodeUnknownSync(
  PersistedWorkspaceLayoutReplaced,
  { onExcessProperty: "error" },
);
export const decodePersistedEnvironmentPresentationReplaced = Schema.decodeUnknownSync(
  PersistedEnvironmentPresentationReplaced,
  { onExcessProperty: "error" },
);

const decodeLegacySidebarRowLayout = Schema.decodeUnknownSync(SidebarRowLayout, {
  onExcessProperty: "error",
});

function upcastPersistedShellSettingsEvent(value: unknown): unknown {
  if (!isRecord(value) || !("settings" in value)) return value;
  return { ...value, settings: upcastPersistedShellSettings(value.settings) };
}

function upcastPersistedShellSettings(value: unknown): unknown {
  if (!isRecord(value)) return value;
  // Every version that knows about first-run onboarding writes the field, so
  // a persisted document without it comes from a host that ran Octant before
  // onboarding shipped — a host that has definitionally completed first run.
  // Stamping `completed` here keeps the schema-level `pending` default for
  // what it is for: a genuinely new store, whose settings are first written
  // through the domain default. Without the stamp every upgraded store would
  // decode as `pending` and re-run the first-run walkthrough.
  const withFirstRunOnboarding =
    "firstRunOnboarding" in value ? value : { ...value, firstRunOnboarding: "completed" };
  const withContextSettings =
    "contextSidebarWidth" in withFirstRunOnboarding ||
    "lastContextSurface" in withFirstRunOnboarding
      ? withFirstRunOnboarding
      : { ...withFirstRunOnboarding, contextSidebarWidth: 360, lastContextSurface: null };
  const withModeSwitcher =
    "modeSwitcherPresentation" in withContextSettings
      ? withContextSettings
      : { ...withContextSettings, modeSwitcherPresentation: "dropdown" };
  const withSidebarBackground =
    "sidebarBackground" in withModeSwitcher
      ? withModeSwitcher
      : {
          ...withModeSwitcher,
          sidebarBackground: {
            kind: "none",
            overlayColor: "#1a1a1c",
            overlayOpacity: 100,
            vibrancyMode: "off",
          },
        };
  return {
    ...withSidebarBackground,
    ...("sidebarRowLayouts" in withSidebarBackground
      ? {
          sidebarRowLayouts: upcastPersistedSidebarRowLayouts(
            withSidebarBackground.sidebarRowLayouts,
          ),
        }
      : {}),
    openInApplications:
      "openInApplications" in withSidebarBackground
        ? withSidebarBackground.openInApplications
        : [...DEFAULT_OPEN_IN_APPLICATIONS],
    transcriptTextSize:
      "transcriptTextSize" in withSidebarBackground
        ? withSidebarBackground.transcriptTextSize
        : "small",
    transcriptWidth:
      "transcriptWidth" in withSidebarBackground ? withSidebarBackground.transcriptWidth : "narrow",
    usageBars: "usageBars" in withSidebarBackground ? withSidebarBackground.usageBars : "smooth",
    showThreadProviderIcons:
      "showThreadProviderIcons" in withSidebarBackground
        ? withSidebarBackground.showThreadProviderIcons
        : true,
    showThreadStats:
      "showThreadStats" in withSidebarBackground ? withSidebarBackground.showThreadStats : true,
    // Open or closed is renderer state. Stored floating, pinned, or hidden
    // presentation is dropped before decode rather than restored as a panel.
    environmentPresentationByMode: DEFAULT_ENVIRONMENT_PRESENTATION_BY_MODE,
  };
}

/**
 * Older settings stores and journaled `shell.settings-replaced` events could
 * persist Activity-only project identity fields (`project-icon`, `project-name`)
 * inside the Projects sidebar row layout before the live contract forbade them.
 * Strip those fields (and any spacers orphaned by their removal) on persisted
 * reads and replay while keeping strict validation for malformed layouts and
 * for new commands.
 */
function upcastPersistedSidebarRowLayouts(value: unknown): unknown {
  if (!isRecord(value) || !("projects" in value)) return value;
  let projects: SidebarRowLayout;
  try {
    projects = decodeLegacySidebarRowLayout(value.projects);
  } catch {
    return value;
  }
  if (
    !sidebarRowLayoutHasField(projects, "project-icon") &&
    !sidebarRowLayoutHasField(projects, "project-name")
  ) {
    return value;
  }
  return {
    ...value,
    projects: copySidebarRowLayout(projects, "projects"),
  };
}

function upcastPersistedEnvironmentPresentationEvent(value: unknown): unknown {
  if (!isRecord(value) || !("presentation" in value)) return value;
  return { ...value, presentation: upcastPersistedEnvironmentPresentation(value.presentation) };
}

function upcastPersistedEnvironmentPresentation(_value: unknown): unknown {
  return {
    byTab: [],
    byMode: DEFAULT_ENVIRONMENT_PRESENTATION_BY_MODE,
  };
}

function sanitizePersistedWorkspaceEvent(value: unknown): unknown {
  if (!isRecord(value) || !("workspace" in value)) return value;
  return { ...value, workspace: sanitizePersistedWorkspace(value.workspace) };
}

/**
 * Upcast persisted workspaces into the pane model. A leaf journaled as a tab
 * group collapses to one pane showing the group's active tab — background
 * tabs are deliberately lost; the group's id survives as the pane's, and the
 * renamed top-level fields (`activeGroupIds`, `focusedGroupId`, a stowed
 * entry's `activeGroupId`) carry over under their pane names so restore keeps
 * the same view in front.
 */
function sanitizePersistedWorkspace(value: unknown): unknown {
  if (!isRecord(value) || !isRecord(value.layouts)) return value;
  const layouts = {
    [THREAD_ROUTE.text]: sanitizeLayout(value.layouts[THREAD_ROUTE.text], THREAD_ROUTE.text),
    [THREAD_ROUTE.folder]: sanitizeLayout(value.layouts[THREAD_ROUTE.folder], THREAD_ROUTE.folder),
    [THREAD_ROUTE.checkout]: sanitizeLayout(
      value.layouts[THREAD_ROUTE.checkout],
      THREAD_ROUTE.checkout,
    ),
  };
  const contextByMode = isRecord(value.contextByMode)
    ? {
        [THREAD_ROUTE.text]: sanitizeContextKey(
          value.contextByMode[THREAD_ROUTE.text],
          THREAD_ROUTE.text,
        ),
        [THREAD_ROUTE.folder]: sanitizeContextKey(
          value.contextByMode[THREAD_ROUTE.folder],
          THREAD_ROUTE.folder,
        ),
        [THREAD_ROUTE.checkout]: sanitizeContextKey(
          value.contextByMode[THREAD_ROUTE.checkout],
          THREAD_ROUTE.checkout,
        ),
      }
    : {
        [THREAD_ROUTE.text]: defaultContextKey(THREAD_ROUTE.text),
        [THREAD_ROUTE.folder]: defaultContextKey(THREAD_ROUTE.folder),
        [THREAD_ROUTE.checkout]: defaultContextKey(THREAD_ROUTE.checkout),
      };
  // The result is built explicitly rather than spread from the input: the wire
  // schema rejects excess properties, so the legacy tab-group field names must
  // not survive into the decoded document.
  const result: Record<string, unknown> = {
    windowId: value.windowId,
    activeMode: value.activeMode,
    layouts,
    contextByMode,
    activePaneIds: value.activePaneIds ??
      value.activeGroupIds ?? {
        [THREAD_ROUTE.text]: firstPersistedPaneId(layouts[THREAD_ROUTE.text]),
        [THREAD_ROUTE.folder]: firstPersistedPaneId(layouts[THREAD_ROUTE.folder]),
        [THREAD_ROUTE.checkout]: firstPersistedPaneId(layouts[THREAD_ROUTE.checkout]),
      },
    version: value.version,
  };
  const focusedPaneId = value.focusedPaneId ?? value.focusedGroupId;
  if (focusedPaneId !== undefined) result.focusedPaneId = focusedPaneId;
  if (Array.isArray(value.stowedLayouts)) {
    result.stowedLayouts = value.stowedLayouts.map((entry) => sanitizeStowedLayout(entry));
  }
  return result;
}

function sanitizeStowedLayout(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const mode =
    isRecord(value.context) && isThreadRoute(value.context.mode) ? value.context.mode : undefined;
  if (mode === undefined) return value;
  const layout = sanitizeLayout(value.layout, mode);
  return {
    context: sanitizeContextKey(value.context, mode),
    layout,
    activePaneId: value.activePaneId ?? value.activeGroupId ?? firstPersistedPaneId(layout),
  };
}

function defaultContextKey(mode: ThreadRoute): unknown {
  return { host: "local", mode, projectId: null, boundRoot: null };
}

function sanitizeContextKey(value: unknown, mode: ThreadRoute): unknown {
  if (!isRecord(value)) return defaultContextKey(mode);
  return {
    host: typeof value.host === "string" && value.host.trim().length > 0 ? value.host : "local",
    mode,
    projectId: value.projectId ?? null,
    boundRoot: value.boundRoot ?? null,
  };
}

function firstPersistedPaneId(value: unknown): unknown {
  if (!isRecord(value)) return undefined;
  if (value.kind === "pane") return value.paneId;
  if (value.kind === "group") return value.groupId;
  return value.kind === "split" ? firstPersistedPaneId(value.first) : undefined;
}

function sanitizeLayout(value: unknown, mode: ThreadRoute): unknown {
  if (!isRecord(value)) return value;
  if (value.kind === "split") {
    return {
      ...value,
      first: sanitizeLayout(value.first, mode),
      second: sanitizeLayout(value.second, mode),
    };
  }
  if (value.kind === "pane") {
    // A pane of another Project than its layout's lead keeps that Project's
    // context; dropping it would leave the pane's thread refused after reload.
    return {
      kind: "pane",
      nodeId: value.nodeId,
      paneId: value.paneId,
      surface: sanitizeSurface(value.surface, mode),
      ...(isRecord(value.context) ? { context: sanitizeContextKey(value.context, mode) } : {}),
    };
  }
  if (value.kind !== "group" || !Array.isArray(value.tabs)) return value;
  // A tab-group leaf collapses to one pane showing its active tab; background
  // tabs are deliberately lost. A group with no usable tab renders the mode's
  // welcome surface, reusing the group's uuid as the surface id so the pane
  // keeps a stable identity.
  const active =
    value.tabs.find((tab) => isRecord(tab) && tab.id === value.activeTabId) ??
    value.tabs.find(isRecord);
  return {
    kind: "pane",
    nodeId: value.nodeId,
    paneId: value.groupId,
    surface:
      active === undefined
        ? welcomePersistedSurface(mode, value.groupId)
        : sanitizeSurface(active, mode),
  };
}

function sanitizeSurface(value: unknown, mode: ThreadRoute): unknown {
  if (!isRecord(value) || typeof value.kind !== "string") return value;
  const welcomeInPlace = () => welcomePersistedSurface(mode, value.id);
  if (value.kind === "thread" || value.kind === "draft-thread") {
    if (value.mode !== mode) return welcomeInPlace();
    return decodeOrWelcome(value, welcomeInPlace);
  }
  if (value.kind.startsWith("code-")) {
    if (mode !== THREAD_ROUTE.checkout) return welcomeInPlace();
    // Review now lives in the dock. A restored full-window diff becomes the
    // thread itself so the transcript stays in the pane.
    if (value.kind === "code-diff") {
      const { relativePath: _relativePath, ...rest } = value;
      return decodeOrWelcome({ ...rest, kind: "thread" }, welcomeInPlace);
    }
    return decodeOrWelcome(value, welcomeInPlace);
  }
  if (value.kind === "apple-workbench") {
    if (mode !== THREAD_ROUTE.checkout) return welcomeInPlace();
    return decodeOrWelcome(value, welcomeInPlace);
  }
  if (value.kind === "browser" || value.kind === "files") {
    if (mode === THREAD_ROUTE.text) return welcomeInPlace();
    return decodeOrWelcome(value, welcomeInPlace);
  }
  if (value.kind === "side-chat" || value.kind === "preview" || value.kind === "agent-run") {
    return decodeOrWelcome(value, welcomeInPlace);
  }
  if (value.kind === "canvas") {
    // Canvas tabs briefly persisted a tab-strip `pinned` ordering flag; the
    // pane model has no strip, so the flag is dropped on decode.
    const { pinned: _pinned, ...withoutPin } = value;
    return decodeOrWelcome(withoutPin, welcomeInPlace);
  }
  if (value.kind === "welcome" && value.mode === mode && typeof value.title === "string") {
    return { ...value, title: workspaceWelcomeTitle(mode, value.title) };
  }
  if (["welcome", "settings", "project"].includes(value.kind)) return value;
  // Unknown kinds and the retired `unavailable` placeholder both render the
  // mode's welcome surface in place: a pane never shows a dead view.
  return welcomeInPlace();
}

function decodeOrWelcome(value: Record<string, unknown>, fallback: () => unknown): unknown {
  try {
    return decodeWorkspaceTab(value);
  } catch {
    return fallback();
  }
}

// Persistence upcasts operate on untyped JSON before any schema decode, so the
// welcome surface is built raw here with its original routing information.
function welcomePersistedSurface(mode: ThreadRoute, id: unknown): unknown {
  return { kind: "welcome", id, mode, title: NEW_THREAD_TITLE };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
