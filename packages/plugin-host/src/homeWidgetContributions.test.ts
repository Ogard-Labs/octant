import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  decodeExtensionPackageManifest,
  ExtensionPackageState,
  type ExtensionActivationState,
} from "@octant/contracts/extensions";
import { HomeWidgetId } from "@octant/contracts/home-widgets";
import {
  contributedHomeWidgetId,
  homeWidgetContributions,
  homeWidgetsOff,
} from "./homeWidgetContributions";
import { octantHomeWidgets, octantHomeWidgetsManifest } from "./octantHomeWidgets";

const packageId = "20000000-0000-4000-8000-00000000c0de";
const otherPackageId = "20000000-0000-4000-8000-00000000beef";

const on: ExtensionActivationState = {
  installed: true,
  trusted: true,
  pluginDesired: true,
  componentDesired: true,
  compatible: true,
  policyAllowed: true,
  quarantined: false,
  draining: false,
  broken: false,
  unavailable: false,
  interrupted: false,
  waiting: false,
};

const standUp = {
  glyph: "list",
  sizes: ["small", "wide"],
  defaultSize: "small",
  read: "working-threads",
  view: { piece: "list" },
};

function packageState(
  input: {
    readonly packageId?: string;
    readonly componentId?: string;
    readonly effectiveState?: unknown;
  } = {},
): ExtensionPackageState {
  const id = input.packageId ?? packageId;
  return Schema.decodeUnknownSync(ExtensionPackageState)({
    extensionId: "10000000-0000-4000-8000-00000000c0de",
    packageId: id,
    slug: "standup",
    displayName: "Stand-up pack",
    stateVersion: 3,
    version: "1.0.0",
    digest: `sha256:${"c".repeat(64)}`,
    source: { kind: "local-folder", sourceRef: "standup" },
    compatibility: { platforms: ["macos"], modes: ["chat", "work", "code"], providerFamilies: [] },
    activation: on,
    components: [
      {
        component: {
          id: input.componentId ?? "standup-notes",
          kind: "home-widget",
          displayName: "Stand-up",
          declaredCapabilities: [],
          homeWidget: standUp,
        },
        activation: on,
        effectiveState: input.effectiveState ?? { kind: "effective" },
      },
    ],
    diagnostics: [],
  });
}

describe("Home widgets", () => {
  it("offers a plugin's widgets only while the host reports the component effective", () => {
    expect(homeWidgetContributions([packageState()])).toEqual([
      {
        id: `plugin:${packageId}:standup-notes`,
        displayName: "Stand-up",
        section: "plugins",
        pluginName: "Stand-up pack",
        declaration: standUp,
      },
    ]);
    for (const reason of ["plugin-disabled", "untrusted", "not-installed", "component-disabled"]) {
      expect(
        homeWidgetContributions([packageState({ effectiveState: { kind: "blocked", reason } })]),
      ).toEqual([]);
    }
  });

  it("knows an installed plugin's widget that is off from one that is not installed", () => {
    const names = (effectiveState: unknown) =>
      homeWidgetsOff([packageState({ effectiveState })]).map((widget) => widget.displayName);
    for (const reason of ["plugin-disabled", "component-disabled", "untrusted", "broken"]) {
      expect(names({ kind: "blocked", reason })).toEqual(["Stand-up"]);
    }
    expect(names({ kind: "blocked", reason: "not-installed" })).toEqual([]);
    expect(names({ kind: "effective" })).toEqual([]);
  });

  it("names a plugin's widget by its package and component, so no plugin takes Octant's ids or another plugin's", () => {
    const widgets = homeWidgetContributions([
      packageState({ componentId: "needs-you" }),
      packageState({ packageId: otherPackageId, componentId: "needs-you" }),
    ]);
    const ids = widgets.map((widget) => widget.id);
    expect(ids).toEqual([
      contributedHomeWidgetId(packageId, "needs-you"),
      contributedHomeWidgetId(otherPackageId, "needs-you"),
    ]);
    expect(new Set(ids).size).toBe(2);
    const octantIds = new Set(octantHomeWidgets().map((widget) => widget.id));
    for (const id of ids) {
      expect(octantIds.has(id)).toBe(false);
      // The board stores the id, so it must be one the settings accept.
      expect(Schema.decodeUnknownSync(HomeWidgetId)(id)).toBe(id);
    }
  });

  it("declares every Octant widget through the schema a plugin uses, under the ids already stored", () => {
    const widgets = octantHomeWidgets();
    expect(widgets.map((widget) => [widget.id, widget.displayName])).toEqual([
      ["needs-you", "Needs you"],
      ["working-now", "Working"],
      ["finished", "Finished since you looked"],
      ["recent-work", "Recent work"],
      ["pull-requests", "Pull requests"],
      ["usage", "Plan limits"],
      ["activity", "Today and this week"],
      ["new-issues", "New issues"],
      ["running-services", "Local servers"],
      ["computers", "Computers"],
      ["automations", "Automations"],
      ["handovers", "Handovers"],
      ["open-issues", "Open issues"],
      ["ci-failures", "CI failures"],
      ["your-repositories", "Your repositories"],
      ["branches-to-push", "Branches with work to push"],
      ["routines-due-today", "Automations due today"],
      ["pinned-threads", "Pinned threads"],
    ]);
    // The start screen's cards stored these ids; a widget that replaces a
    // card keeps its id, so a stored choice still names it.
    for (const stored of [
      "needs-you",
      "working-now",
      "running-services",
      "pull-requests",
      "ci-failures",
      "computers",
    ]) {
      expect(widgets.some((widget) => widget.id === stored)).toBe(true);
    }
    for (const widget of widgets) {
      expect(widget.section).toBe("octant");
      expect(Schema.decodeUnknownSync(HomeWidgetId)(widget.id)).toBe(widget.id);
    }

    // The bundled package is decoded like any other, and each widget would
    // decode the same way in a plugin's own package: Octant takes no field a
    // plugin cannot.
    const manifest = octantHomeWidgetsManifest();
    expect(manifest.declaredCapabilities).toEqual([]);
    expect(manifest.compatibility.modes).toEqual(["chat", "work", "code"]);
    for (const component of manifest.components) {
      expect(component.kind).toBe("home-widget");
      const asPlugin = decodeExtensionPackageManifest({
        ...manifest,
        source: { kind: "local-folder", sourceRef: "copy" },
        provenance: { reviewed: false },
        components: [component],
      });
      expect(asPlugin.components[0]).toEqual(component);
    }
  });

  it("reads new issues for New issues and open issues for Open issues", () => {
    const declaration = (id: string) =>
      octantHomeWidgets().find((widget) => widget.id === id)?.declaration;
    expect(declaration("new-issues")?.read).toBe("new-issues");
    expect(declaration("open-issues")?.read).toBe("open-issues");
  });
});
