import {
  decodeExtensionPackageManifest,
  type ExtensionHomeWidgetDeclaration,
  type ExtensionPackageManifest,
} from "@octant/contracts/extensions";

/** A built-in widget Home can place. */
export interface HomeWidget {
  readonly id: string;
  /** The widget's display name, which the section heading shows. */
  readonly displayName: string;
  readonly declaration: ExtensionHomeWidgetDeclaration;
  readonly section: "octant";
}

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
 * The order is Home's own, then the gallery's. Every widget declares sizes, as
 * a plugin's must; Home has not read them since its board became sections.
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
    widget("working-now", "Working", "running", ["small", "wide", "large"], "working-threads"),
    widget("finished", "Finished since you looked", "list", ["wide", "large"], "finished-threads"),
    widget("recent-work", "Recent work", "history", ["small", "wide", "large"], "recent-threads"),
    widget("pull-requests", "Pull requests", "pull-request", ["wide", "large"], "pull-requests"),
    widget("usage", "Plan limits", "gauge", ["small", "wide"], "plan-usage", {
      piece: "figures",
      figures: ["plan-windows"],
    }),
    // Today's turns stand in this strip too (Home reads both); a widget that
    // draws them alone is a personal one.
    widget("activity", "Today and this week", "chart", ["wide", "large"], "activity", {
      piece: "figures",
      figures: ["prs-merged", "issues-closed", "releases-published", "runs"],
    }),
    widget("new-issues", "New issues", "issue", ["small", "wide", "large"], "new-issues"),
    // The card's id before Home's widgets, kept so a stored choice still names it.
    widget(
      "running-services",
      "Local servers",
      "server",
      ["small", "wide", "large"],
      "local-servers",
    ),
    widget("computers", "Computers", "computer", ["wide", "large"], "computers"),
    widget("automations", "Automations", "automation", ["small", "wide", "large"], "automations"),
    widget("handovers", "Handovers", "handover", ["small", "wide", "large"], "handovers"),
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
      "Automations due today",
      "automation",
      ["small", "wide", "large"],
      "routines-due-today",
    ),
    widget("pinned-threads", "Pinned threads", "pin", ["small", "wide", "large"], "pinned-threads"),
  ],
};

/** One widget component. */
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

/** Octant's own widgets, in Home's own order and then the gallery's. */
export function octantHomeWidgets(): ReadonlyArray<HomeWidget> {
  widgets ??= octantHomeWidgetsManifest().components.flatMap((component) => {
    if (component.kind !== "home-widget" || component.homeWidget === undefined) return [];
    return [
      {
        id: String(component.id),
        displayName: component.displayName,
        declaration: component.homeWidget,
        section: "octant" as const,
      },
    ];
  });
  return widgets;
}
