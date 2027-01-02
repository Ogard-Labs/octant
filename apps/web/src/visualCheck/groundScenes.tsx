import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeAppBackground,
  DEFAULT_THEME_SETTINGS,
  type SidebarVibrancyMode,
  type ThemeSettings,
} from "@octant/contracts/theme";
import type { WorkspaceLayoutNode, WorkspaceTab } from "@octant/contracts/shell";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import {
  enforceSidebarBackgroundAccessibility,
  resolveAppBackground,
  type ResolvedAppBackground,
} from "@octant/domain/theme-policy";
import type { ReactNode } from "react";
import { AgentsCenter } from "../agents/AgentsCenter";
import { ProjectSidebarSection } from "../projects/ProjectSidebarSection";
import { holdThreadEnvironmentCardHost } from "../shell/environmentCardHost";
import { FloatingEnvironment } from "../shell/FloatingEnvironment";
import { ShellFrame } from "../shell/ShellFrame";
import { ShellSidebar } from "../shell/ShellSidebar";
import type { SidebarThreadSearchModel } from "../shell/SidebarThreadSearch";
import { usePrefersReducedMotion } from "../shell/useShellPresentation";
import { WindowControls } from "../shell/WindowControls";
import { AppBackdrop } from "../theme/AppBackdrop";
import { StageScenery } from "../theme/Scenery";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import {
  agentRunClient,
  CODE_PROJECT,
  planUsageClient,
  RAIL_ACCOUNTS,
  SIDEBAR_THREADS,
  VISUAL_NOW,
} from "./fixtures";
import { SHELL_WINDOW_CONTROLS } from "./shellFixtures";
import { BUSY_HOME_READY } from "./surfaceScenes";

/**
 * The application ground under a slice of the shell: the sidebar column and
 * one workspace column, a start screen, a destination page or a thread, each set the way
 * the window sets it for that ground, Glass level and Tint, so a change that
 * blurs, recolours, covers or resizes a ground or its coat shows in the
 * picture. Each ground is drawn once in each scheme; together they reach every
 * background, effect, Glass level, Tint, both scopes, and the two
 * accessibility fallbacks, without drawing the whole cross product.
 */

const noop = (): void => undefined;

/** The sidebar's search with nothing typed, as the window always hands it one. */
const IDLE_SEARCH: SidebarThreadSearchModel = {
  query: "",
  onQueryChange: noop,
  contentStatus: "idle",
  onOpen: noop,
  onShowAll: noop,
};

/**
 * The kinds SplitWorkspace writes on these panes, held to the contract: the
 * stylesheet clears the pane fill by kind, so a fixture with a kind of its own
 * drew a ground the window never showed.
 */
const THREAD_PANE_KIND = "thread" satisfies WorkspaceTab["kind"];
const START_PANE_KIND = "draft-thread" satisfies WorkspaceTab["kind"];
const START_LAYOUT: WorkspaceLayoutNode = {
  kind: "pane",
  nodeId: "ground-start" as never,
  paneId: "ground-start" as never,
  surface: { id: "ground-start", kind: START_PANE_KIND } as never,
};

/** The photo a person uploaded, read from a picture that ships in the repo. */
const PHOTO_ID = "00000000-0000-4000-8000-000000000901";
const PHOTO_URL = "zen-backgrounds/nordic-fjord-aurora.jpg";
const photoFetcher = async (): Promise<Blob> => {
  const response = await fetch(PHOTO_URL);
  if (!response.ok) throw new Error("The fixture photo could not be read.");
  return response.blob();
};

/**
 * The desktop a Glass window shows through: a stand-in picture where the
 * native material would show the person's desktop. The stylesheet draws it
 * (see visualCheck.css); these are the same files, decoded before the picture.
 */
const DESKTOP_URL = {
  dark: "zen-backgrounds/soft-sunset.jpg",
  light: "zen-backgrounds/soft-sunset-light.jpg",
};

type Glass = SidebarVibrancyMode;

interface Ground {
  readonly id: string;
  /** The stored application ground, as Settings would save it. */
  readonly background: Readonly<Record<string, unknown>>;
  readonly glass: Glass;
  /** A Tint the person set; absent, the Glass level's own coat. */
  readonly tint?: number;
  /**
   * What the workspace column shows: the start screen, a destination page,
   * Home with work on it, with nothing but the plan's limits or with nothing at
   * all, or a thread with the Environment section open beside it.
   */
  readonly column: "start" | "page" | "home" | "quiet-home" | "empty-home" | "thread";
  /** A thread's Environment section is open beside it. */
  readonly environment?: boolean;
  /** The thread's composer also carries the model picker, for a scene that opens it. */
  readonly modelPicker?: boolean;
  /** Something waits for the person, so a lamp in the picture is lit. */
  readonly waits?: boolean;
  readonly reducedTransparency?: boolean;
  readonly increasedContrast?: boolean;
}

const welcome = { scope: "welcome" } as const;
const everywhere = { scope: "everywhere" } as const;
/** A photo shown whole and as it is. */
const WHOLE = { effect: "none", photoOpacity: 100 } as const;

const GROUNDS: ReadonlyArray<Ground> = [
  // A built-in picture, plain and through each effect.
  {
    id: "ground-builtin",
    background: { kind: "builtin", presetId: "soft-glow", ...welcome },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-builtin-everywhere-strong",
    background: { kind: "builtin", presetId: "lofoten-night", ...everywhere },
    glass: "strong",
    column: "page",
  },
  {
    id: "ground-builtin-pixelate",
    background: { kind: "builtin", presetId: "lofoten-night", effect: "pixelate", ...welcome },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-builtin-dither-subtle",
    background: { kind: "builtin", presetId: "lofoten-night", effect: "dither", ...everywhere },
    glass: "subtle",
    column: "start",
  },
  // A person's photo.
  {
    id: "ground-photo",
    background: { kind: "photo", backgroundId: PHOTO_ID, effect: "none", ...welcome },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-photo-everywhere-subtle-tint",
    background: { kind: "photo", backgroundId: PHOTO_ID, effect: "none", ...everywhere },
    glass: "subtle",
    tint: 55,
    column: "page",
  },
  {
    id: "ground-photo-pixelate",
    background: { kind: "photo", backgroundId: PHOTO_ID, effect: "pixelate", ...everywhere },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-photo-dither-strong",
    background: { kind: "photo", backgroundId: PHOTO_ID, effect: "dither", ...welcome },
    glass: "strong",
    column: "start",
  },
  // The drawn grounds: a moving scene, then each landscape, where it is a start
  // screen's own picture and where it stands behind everything.
  {
    id: "ground-pixels",
    background: { kind: "pixels", scene: "drift", ...welcome },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-pixels-start",
    background: { kind: "pixels", scene: "ridges", ...welcome },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-pixels-aurora",
    background: { kind: "pixels", scene: "aurora", ...welcome },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-pixels-dunes",
    background: { kind: "pixels", scene: "dunes", ...welcome },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-pixels-fjord",
    background: { kind: "pixels", scene: "fjord", ...welcome },
    glass: "off",
    column: "start",
  },
  // Two of those with a lamp in them: resting, and lit while something waits.
  {
    id: "ground-pixels-lighthouse",
    background: { kind: "pixels", scene: "lighthouse", ...welcome },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-pixels-lighthouse-waits",
    background: { kind: "pixels", scene: "lighthouse", ...welcome },
    glass: "off",
    column: "start",
    waits: true,
  },
  {
    id: "ground-pixels-undersea",
    background: { kind: "pixels", scene: "undersea", ...welcome },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-pixels-undersea-waits",
    background: { kind: "pixels", scene: "undersea", ...welcome },
    glass: "off",
    column: "start",
    waits: true,
  },
  {
    id: "ground-pixels-pines",
    background: { kind: "pixels", scene: "pines", ...welcome },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-pixels-snowfall",
    background: { kind: "pixels", scene: "snowfall", ...welcome },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-pixels-skyline",
    background: { kind: "pixels", scene: "skyline", ...welcome },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-pixels-clouds",
    background: { kind: "pixels", scene: "clouds", ...welcome },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-pixels-orbit",
    background: { kind: "pixels", scene: "orbit", ...welcome },
    glass: "off",
    column: "start",
  },
  // The one whose ink changes across the picture.
  {
    id: "ground-pixels-signal",
    background: { kind: "pixels", scene: "signal", ...welcome },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-pixels-signal-everywhere",
    background: { kind: "pixels", scene: "signal", ...everywhere },
    glass: "off",
    column: "page",
  },
  {
    id: "ground-pixels-dunes-everywhere",
    background: { kind: "pixels", scene: "dunes", effectCell: 5, ...everywhere },
    glass: "off",
    column: "page",
  },
  {
    id: "ground-pixels-fjord-everywhere",
    background: { kind: "pixels", scene: "fjord", ...everywhere },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-pixels-burst-strong",
    background: { kind: "pixels", scene: "burst", effect: "dither", ...welcome },
    glass: "strong",
    column: "start",
  },
  {
    id: "ground-pixels-picture-subtle",
    background: {
      kind: "pixels",
      scene: "picture",
      backgroundId: PHOTO_ID,
      effect: "dither",
      ...everywhere,
    },
    glass: "subtle",
    column: "start",
  },
  // Flowing colour.
  {
    id: "ground-flowing",
    background: { kind: "flowing", ...welcome },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-flowing-everywhere-subtle",
    background: { kind: "flowing", ...everywhere },
    glass: "subtle",
    column: "page",
  },
  // No ground: the plain page, and Glass alone.
  {
    id: "ground-none",
    background: { kind: "none" },
    glass: "off",
    column: "start",
  },
  {
    id: "ground-none-strong",
    background: { kind: "none" },
    glass: "strong",
    column: "page",
  },
  {
    // Below the floor: the coat is clamped to it, whatever Tint says.
    id: "ground-none-subtle-tint-floor",
    background: { kind: "none" },
    glass: "subtle",
    tint: 20,
    column: "start",
  },
  // A thread over a landscape behind everything: the sheet down its middle and
  // the picture sharp beside it with Glass off; then at Glass's default level
  // with Environment open over it.
  {
    id: "thread-ground-everywhere",
    background: { kind: "pixels", scene: "ridges", ...everywhere },
    glass: "off",
    column: "thread",
  },
  {
    id: "thread-ground-everywhere-subtle",
    background: { kind: "pixels", scene: "ridges", ...everywhere },
    glass: "subtle",
    column: "thread",
    environment: true,
  },
  // Menus stay opaque in a desktop window, with or without a ground.
  {
    id: "float-ground-none-glass-model-picker",
    background: { kind: "none" },
    glass: "strong",
    column: "thread",
    modelPicker: true,
  },
  {
    id: "float-ground-none-glass-menu",
    background: { kind: "none" },
    glass: "strong",
    column: "thread",
  },
  {
    id: "float-ground-pixels-glass-model-picker",
    background: { kind: "pixels", scene: "ridges", ...everywhere },
    glass: "strong",
    column: "thread",
    modelPicker: true,
  },
  // Home with nothing to list: the ground stands free under and beside the
  // plan's limits, over a dark photo behind everything and under Glass too. A
  // landscape stands under the last words, also where they are the sentence of
  // an empty one.
  {
    id: "ground-pixels-quiet-home",
    background: { kind: "pixels", scene: "ridges", ...welcome },
    glass: "off",
    column: "quiet-home",
  },
  {
    id: "ground-photo-quiet-home",
    background: { kind: "photo", backgroundId: PHOTO_ID, ...WHOLE, ...welcome },
    glass: "off",
    column: "quiet-home",
  },
  {
    id: "ground-photo-quiet-home-everywhere-strong",
    background: { kind: "photo", backgroundId: PHOTO_ID, ...WHOLE, ...everywhere },
    glass: "strong",
    column: "quiet-home",
  },
  {
    id: "ground-pixels-empty-home",
    background: { kind: "pixels", scene: "ridges", ...welcome },
    glass: "off",
    column: "empty-home",
  },
  // Home with work on it under Glass: rows and hairlines, flat on the page's
  // sheet, over a landscape, over a photo at the thinnest coat, and
  // with no ground. A ground shows here only where it is behind everything.
  {
    id: "cards-ground-pixels-strong",
    background: { kind: "pixels", scene: "ridges", ...everywhere },
    glass: "strong",
    column: "home",
  },
  {
    id: "cards-ground-photo-subtle-tint-floor",
    background: { kind: "photo", backgroundId: PHOTO_ID, effect: "none", ...everywhere },
    glass: "subtle",
    tint: 20,
    column: "home",
  },
  {
    id: "cards-ground-none-subtle",
    background: { kind: "none" },
    glass: "subtle",
    column: "home",
  },
  // The fallbacks a person or the system can ask for.
  {
    id: "ground-reduced-transparency",
    background: { kind: "pixels", scene: "ridges", ...everywhere },
    glass: "strong",
    column: "start",
    reducedTransparency: true,
  },
  {
    id: "ground-increased-contrast",
    background: { kind: "builtin", presetId: "lofoten-night", ...welcome },
    glass: "subtle",
    column: "start",
    increasedContrast: true,
  },
];

function groundTheme(ground: Ground, plain: ThemeSettings): ThemeSettings {
  return {
    ...plain,
    reducedTransparency: ground.reducedTransparency === true,
    increasedContrast: ground.increasedContrast === true,
    appBackground: decodeAppBackground(ground.background),
    sidebarBackground: { ...plain.sidebarBackground, vibrancyMode: ground.glass },
    ...(ground.tint === undefined ? {} : { glassTint: ground.tint }),
  };
}

/** Resolves once `selector` matches, or fails the picture after a few seconds. */
async function drawn(selector: string): Promise<void> {
  const deadline = performance.now() + 10_000;
  while (document.querySelector(selector) === null) {
    if (performance.now() > deadline) throw new Error(`Nothing matched ${selector} in time.`);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

/** A ground behind everything is read through its frost, which comes after the picture. */
async function frosted(): Promise<void> {
  const deadline = performance.now() + 10_000;
  while (document.documentElement.style.getPropertyValue("--octant-frost") === "") {
    if (performance.now() > deadline) throw new Error("The ground made no frost in time.");
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

async function decoded(url: string): Promise<void> {
  const image = new Image();
  image.src = new URL(url, document.baseURI).href;
  await image.decode();
}

function lightPage(): boolean {
  return document.documentElement.dataset.octantThemeMode === "light";
}

/** Waits for the picture that stands in for the desktop behind a window's Glass. */
export async function desktopBehindGlass(): Promise<void> {
  await decoded(lightPage() ? DESKTOP_URL.light : DESKTOP_URL.dark);
}

/** Waits for what the ground draws after the first render: a picture or a canvas. */
async function groundSettled(ground: Ground, resolved: ResolvedAppBackground): Promise<void> {
  if (hostGlass(ground)) await desktopBehindGlass();
  if (resolved.kind === "builtin" && resolved.effect.kind === "none") {
    const url = lightPage()
      ? (resolved.backgroundLightUrl ?? resolved.backgroundUrl)
      : resolved.backgroundUrl;
    if (url !== null) await decoded(url);
  } else if (resolved.kind === "builtin" || resolved.kind === "photo") {
    await drawn(".app-backdrop__photo[data-photo-ready='true']");
  } else if (resolved.landscape !== undefined && resolved.scope === "welcome") {
    await drawn(".scenery > canvas[data-ready='true']");
  } else if (resolved.kind === "pixels") {
    await drawn(".app-backdrop__pixels[data-ready='true']");
  } else if (resolved.kind === "flowing") {
    await drawn(".app-backdrop__flowing[data-engine]");
  }
  const drawnInInk =
    resolved.kind === "flowing" || (resolved.kind === "pixels" && resolved.landscape === undefined);
  if (resolved.kind !== "none" && resolved.scope === "everywhere" && !drawnInInk) await frosted();
}

/**
 * The settings the window draws from: the accessible draft, as the app makes
 * it. Neither the ground nor the Glass level it keeps depends on the scheme,
 * so the plain settings stand in for the scene's own.
 */
function accessibleTheme(ground: Ground): ThemeSettings {
  return enforceSidebarBackgroundAccessibility(groundTheme(ground, DEFAULT_THEME_SETTINGS));
}

function resolvedGround(ground: Ground, reducedMotion: boolean): ResolvedAppBackground {
  return resolveAppBackground(accessibleTheme(ground), reducedMotion);
}

/**
 * Whether the host confirms Glass. The window asks for the level the
 * accessible draft keeps, and the host turns its material on for any level but
 * Off; Reduce transparency sets it Off, so the host leaves the window opaque.
 */
function hostGlass(ground: Ground): boolean {
  return accessibleTheme(ground).sidebarBackground.vibrancyMode !== "off";
}

const PROFILE = { ...defaultShellSettings().userProfile, displayName: "Ada Lovelace" };

function Sidebar(props: { readonly coveredByWorkspace: boolean }) {
  const actions = {
    "new-thread": noop,
    inbox: noop,
    "thread-board": noop,
    "pull-requests": noop,
    projects: noop,
    plugins: noop,
  };
  return (
    <ShellSidebar
      backgroundCoveredByWorkspace={props.coveredByWorkspace}
      navigation={{ actions }}
      inboxCount={3}
      onAddFolder={noop}
      onOpenArchive={noop}
      onOpenNavigator={noop}
      onOpenSettings={noop}
      projectSection={
        <ProjectSidebarSection
          activityMode={THREAD_ROUTE.checkout}
          archivedProjects={[]}
          availabilityByProject={new Map()}
          now={new Date(VISUAL_NOW)}
          onArchive={noop}
          onMove={noop}
          onProjectOpen={noop}
          onReorder={noop}
          onRestore={noop}
          onSelectThread={noop}
          projects={[CODE_PROJECT]}
          projectViewsEnabled
          projectViewsMode={THREAD_ROUTE.checkout}
          threads={SIDEBAR_THREADS}
        />
      }
      // The window as a new install draws it: the icon rail beside the open
      // sidebar. Without it these scenes drew the sidebar of the Icon rail
      // choices When hidden and Never, with its own destination rows and
      // profile row, which the shell scenes already cover.
      railBeside
      railPins={{
        projects: [
          { id: String(CODE_PROJECT.id), name: CODE_PROJECT.name, active: true, onOpen: noop },
        ],
        onUnpin: noop,
      }}
      settings={{
        ...defaultShellSettings(),
        userProfile: PROFILE,
        sidebarDestinations: { order: [], visibility: [{ id: "board", visibility: "shown" }] },
      }}
      settingsShortcut="⌘,"
      threadSearch={IDLE_SEARCH}
    />
  );
}

/**
 * The workspace column the way the window builds it around one pane: a start
 * screen on the welcome stage when the ground is shown behind start screens,
 * or a destination page over the hidden workspace.
 */
function Column(props: {
  readonly ground: Ground;
  readonly resolved: ResolvedAppBackground;
  readonly start: ReactNode;
  readonly home: ReactNode;
  readonly thread: ReactNode;
  readonly environment: ReactNode;
}) {
  if (props.ground.column === "thread") {
    // Environment stands inside the thread's pane, so both share the thread's veil.
    return (
      <div className="primary-workspace-layer">
        <main className="workspace">
          <div className="workspace-root">
            <section
              aria-label="Workspace pane: Fix composer focus after send"
              className="workspace-pane"
              data-active="true"
              data-focused="false"
              data-header="false"
              data-surface-kind={THREAD_PANE_KIND}
            >
              <div className="workspace-pane__panel">{props.thread}</div>
              {props.ground.environment === true ? (
                <>
                  <div
                    className="workspace-pane__environment"
                    ref={holdThreadEnvironmentCardHost}
                  />
                  <FloatingEnvironment onClose={noop}>{props.environment}</FloatingEnvironment>
                </>
              ) : null}
            </section>
          </div>
        </main>
      </div>
    );
  }
  const starts = props.resolved.kind !== "none" && props.resolved.scope === "welcome";
  const landscape = starts && props.resolved.landscape !== undefined;
  const onStage = starts && !landscape;
  const { column } = props.ground;
  return (
    <div className="primary-workspace-layer">
      {column === "page" ? (
        <div className="agents-center-layer">
          <AgentsCenter client={agentRunClient()} />
        </div>
      ) : null}
      {column === "home" || column === "quiet-home" || column === "empty-home" ? (
        <div className="inbox-layer">{props.home}</div>
      ) : null}
      <main
        className="workspace"
        hidden={column !== "start"}
        {...(onStage ? { "data-octant-start-only": "true" } : {})}
        {...(landscape ? { "data-octant-scenery": "true" } : {})}
      >
        <StageScenery layout={START_LAYOUT} />
        <div className="workspace-root">
          <section
            aria-label="Workspace pane: New thread"
            className="workspace-pane"
            data-active="true"
            data-focused="false"
            data-header="false"
            data-surface-kind={START_PANE_KIND}
          >
            <div className="workspace-pane__panel">
              {onStage ? (
                <div className="welcome-stage" data-octant-welcome-stage>
                  {props.start}
                </div>
              ) : (
                props.start
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

function GroundScene(props: {
  readonly ground: Ground;
  readonly start: ReactNode;
  readonly home: ReactNode;
  readonly thread: ReactNode;
  readonly environment: ReactNode;
}) {
  const reducedMotion = usePrefersReducedMotion();
  const resolved = resolvedGround(props.ground, reducedMotion);
  const glass = hostGlass(props.ground);
  const shown = resolved.kind !== "none";
  const behindEverything = shown && resolved.scope === "everywhere";
  const { landscape } = resolved;
  const backdrop = (placement: "welcome" | "shell") => (
    <AppBackdrop fetcher={photoFetcher} placement={placement} resolved={resolved} />
  );
  return (
    <PlanUsageProvider client={planUsageClient()} instances={RAIL_ACCOUNTS}>
      <ShellFrame
        {...(behindEverything ? { backdrop: backdrop("shell") } : {})}
        {...(!shown || behindEverything
          ? {}
          : landscape === undefined
            ? { welcomeGround: backdrop("welcome") }
            : {
                scenery: {
                  landscape,
                  effect: resolved.effect,
                  moves: resolved.backgroundAnimated,
                },
              })}
        chrome={<header className="window-chrome" />}
        {...(props.ground.column === "start" || props.ground.column === "thread"
          ? {}
          : { stage: "page" as const })}
        somethingWaits={props.ground.waits === true}
        contextSidebarWidth={360}
        material={glass ? "translucent" : "opaque"}
        onCommitSidebarWidth={noop}
        onPreviewSidebarWidth={noop}
        sidebar={<Sidebar coveredByWorkspace={behindEverything && resolved.coversSidebar} />}
        sidebarRailBeside
        sidebarResizable={false}
        sidebarVibrancyMode={accessibleTheme(props.ground).sidebarBackground.vibrancyMode}
        sidebarWidth={280}
        wideContextOpen={false}
        windowControls={<WindowControls {...SHELL_WINDOW_CONTROLS} />}
        workspace={
          <Column
            ground={props.ground}
            resolved={resolved}
            start={props.start}
            home={props.home}
            environment={props.environment}
            thread={props.thread}
          />
        }
      />
    </PlanUsageProvider>
  );
}

export interface GroundRenderer {
  readonly id: string;
  readonly render: () => ReactNode;
  readonly theme: (plain: ThemeSettings) => ThemeSettings;
  readonly desktop?: "opaque" | "glass";
  readonly seededRandom: true;
  readonly settled: () => Promise<void>;
}

/** What a ground scene draws in its workspace column, by what the column shows. */
export interface GroundColumns {
  readonly start: () => ReactNode;
  readonly home: (options: { readonly quiet: boolean }) => ReactNode;
  readonly emptyHome: () => ReactNode;
  readonly thread: (options: { readonly modelPicker: boolean }) => ReactNode;
  readonly environment: () => ReactNode;
}

/** The ground scenes, each drawing the start screen or the thread it is given. */
export function groundRenderers(columns: GroundColumns): ReadonlyArray<GroundRenderer> {
  return GROUNDS.map((ground) => ({
    id: ground.id,
    render: () => (
      <GroundScene
        environment={ground.environment === true ? columns.environment() : null}
        ground={ground}
        home={
          ground.column === "home" || ground.column === "quiet-home"
            ? columns.home({ quiet: ground.column === "quiet-home" })
            : ground.column === "empty-home"
              ? columns.emptyHome()
              : null
        }
        start={ground.column === "start" || ground.column === "page" ? columns.start() : null}
        thread={
          ground.column === "thread"
            ? columns.thread({ modelPicker: ground.modelPicker === true })
            : null
        }
      />
    ),
    theme: (plain) => groundTheme(ground, plain),
    // A Glass level is set only in the desktop app; a browser never gets Glass.
    ...(ground.glass === "off" ? {} : { desktop: hostGlass(ground) ? "glass" : "opaque" }),
    seededRandom: true,
    settled: async () => {
      await groundSettled(
        ground,
        resolvedGround(ground, window.matchMedia("(prefers-reduced-motion: reduce)").matches),
      );
      if (ground.column === "quiet-home") await drawn(".home-columns[data-quiet][data-columns]");
      if (ground.column === "empty-home") await drawn(".home-columns[data-quiet] .surface-empty");
      // The sections read their rows, and the composer arrives, after the first frames.
      if (ground.column === "home") await drawn(BUSY_HOME_READY);
    },
  }));
}
