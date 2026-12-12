import {
  decodeExtensionPackageManifest,
  type ExtensionPackageManifest,
} from "@octant/contracts/extensions";
import { bundledHomeWidgets, type HomeWidget } from "./homeWidgetContributions";

/**
 * Octant's own Home widgets, as one bundled package of `home-widget`
 * components that the manifest schema decodes exactly as it decodes a
 * plugin's, so Octant's widgets declare nothing a plugin could not.
 *
 * This is not one of the first-party plugins: that catalog is decoded when the
 * window's start-up code loads, and its component ids are the plugin switches
 * a person turns, which a widget is not. Only Home's page imports this module,
 * so the widgets load with the page that shows them.
 *
 * The order is the default board's, then the gallery's. Handovers starts
 * Small, so it can join the desktop app's board after This week; New issues
 * reads the issue reads with each issue's creation date.
 */
const OCTANT_HOME_WIDGETS = {
  manifestVersion: 1,
  extensionId: "10000000-0000-4000-8000-000000000081",
  packageId: "20000000-0000-4000-8000-000000000081",
  slug: "home-widgets",
  displayName: "Octant widgets",
  version: "1.0.0",
  digest: `sha256:${"8".repeat(64)}`,
  source: { kind: "bundled", sourceRef: "app:home-widgets" },
  provenance: { publisher: "Octant", reviewed: true },
  license: { kind: "spdx", identifier: "MIT" },
  compatibility: {
    platforms: ["macos", "linux", "windows"],
    modes: ["chat", "work", "code"],
    providerFamilies: [],
  },
  declaredCapabilities: [],
  components: [
    widget("needs-you", "Needs you", "request", ["wide", "large"], "waiting-requests"),
    widget("working-now", "Working now", "running", ["small", "wide", "large"], "working-threads"),
    widget("usage", "Usage", "gauge", ["small", "wide"], "plan-usage", {
      piece: "figures",
      figures: ["plan-windows"],
    }),
    widget(
      "pull-requests",
      "Your pull requests",
      "pull-request",
      ["wide", "large"],
      "pull-requests",
    ),
    widget("today", "Today", "clock", ["wide", "large"], "turns-by-hour", {
      piece: "chart",
      series: "turns",
    }),
    widget("recent-work", "Recent work", "history", ["small", "wide", "large"], "recent-threads"),
    widget("new-issues", "New issues", "issue", ["small", "wide", "large"], "new-issues"),
    widget("activity", "This week", "chart", ["wide", "large"], "activity", {
      piece: "figures",
      figures: ["prs-merged", "issues-closed", "releases-published", "runs"],
    }),
    widget("handovers", "Handovers", "handover", ["small", "wide", "large"], "handovers"),
    // The card's id before the board, kept so a stored choice still names it.
    widget(
      "running-services",
      "Local servers",
      "server",
      ["small", "wide", "large"],
      "local-servers",
    ),
    widget("computers", "Computers", "computer", ["wide", "large"], "computers"),
    widget("automations", "Automations", "automation", ["small", "wide", "large"], "automations"),
    widget("open-issues", "Open issues", "issue", ["small", "wide", "large"], "open-issues"),
    widget("ci-failures", "CI failures", "check-failed", ["wide", "large"], "failing-checks"),
    widget(
      "your-repositories",
      "Your repositories",
      "repository",
      ["wide", "large"],
      "your-repositories",
    ),
    widget(
      "branches-to-push",
      "Branches with work to push",
      "branch",
      ["wide", "large"],
      "branches-to-push",
    ),
    widget(
      "routines-due-today",
      "Routines due today",
      "automation",
      ["small", "wide", "large"],
      "routines-due-today",
    ),
    widget("pinned-threads", "Pinned threads", "pin", ["small", "wide", "large"], "pinned-threads"),
  ],
};

/** One widget component; its first size is the one it starts at. */
function widget(
  id: string,
  displayName: string,
  glyph: string,
  sizes: ReadonlyArray<string>,
  read: string,
  view: Readonly<Record<string, unknown>> = { piece: "list" },
) {
  return {
    id,
    kind: "home-widget",
    displayName,
    declaredCapabilities: [],
    homeWidget: { glyph, sizes, defaultSize: sizes[0], read, view },
  };
}

let manifest: ExtensionPackageManifest | undefined;
let widgets: ReadonlyArray<HomeWidget> | undefined;

/** Octant's widget package, decoded on first use. */
export function octantHomeWidgetsManifest(): ExtensionPackageManifest {
  manifest ??= decodeExtensionPackageManifest(OCTANT_HOME_WIDGETS);
  return manifest;
}

/** Octant's own widgets, in the default board's order and then the gallery's. */
export function octantHomeWidgets(): ReadonlyArray<HomeWidget> {
  widgets ??= bundledHomeWidgets(octantHomeWidgetsManifest());
  return widgets;
}
