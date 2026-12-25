import type {
  ExtensionComponent,
  ExtensionComponentId,
  ExtensionHomeWidgetDeclaration,
  ExtensionPackageId,
  ExtensionPackageManifest,
  ExtensionPackageState,
} from "@octant/contracts/extensions";

/**
 * A widget Home can place: what its tile shows, as the data its component
 * declared. The id is assigned by the host, never taken from the package:
 * Octant's own widgets keep bare ids, and a plugin's names its package and
 * component, so no plugin can take Octant's ids or another plugin's.
 */
export type HomeWidget = {
  readonly id: string;
  /** The component's own name, which the tile's head shows. */
  readonly displayName: string;
  readonly declaration: ExtensionHomeWidgetDeclaration;
} & (
  | { readonly section: "octant" }
  | {
      readonly section: "plugins";
      /** The plugin's own name, which the tile's head adds, so a host-drawn control never passes as Octant's. */
      readonly pluginName: string;
    }
);

export function contributedHomeWidgetId(
  packageId: ExtensionPackageId | string,
  componentId: ExtensionComponentId | string,
): string {
  return `plugin:${String(packageId)}:${String(componentId)}`;
}

function declarationOf(component: ExtensionComponent): ExtensionHomeWidgetDeclaration | undefined {
  return component.kind === "home-widget" ? component.homeWidget : undefined;
}

/**
 * The widgets the gallery may offer from plugins: those whose component the
 * host reports effective, which already means installed, trusted, and enabled
 * at both the plugin and the component. A widget is data the manifest decode
 * has already bounded, so nothing else is read from the package.
 */
export function homeWidgetContributions(packages: WidgetPackages): ReadonlyArray<HomeWidget> {
  return declaredWidgets(packages, ({ effectiveState }) => effectiveState.kind === "effective");
}

/**
 * The widgets of installed plugins that are not on offer now: switched off,
 * not trusted yet, or held back by the host. Only their names are of use: a
 * widget the person placed says it is off, and one that is in neither list
 * says it is no longer installed.
 */
export function homeWidgetsOff(packages: WidgetPackages): ReadonlyArray<HomeWidget> {
  return declaredWidgets(
    packages,
    ({ effectiveState }) =>
      effectiveState.kind === "blocked" && effectiveState.reason !== "not-installed",
  );
}

type WidgetPackages = ReadonlyArray<
  Pick<ExtensionPackageState, "packageId" | "slug" | "displayName" | "components">
>;

function declaredWidgets(
  packages: WidgetPackages,
  listed: (state: ExtensionPackageState["components"][number]) => boolean,
): ReadonlyArray<HomeWidget> {
  return packages.flatMap((pkg) =>
    pkg.components.flatMap((state) => {
      const declaration = declarationOf(state.component);
      if (declaration === undefined || !listed(state)) return [];
      return [
        {
          id: contributedHomeWidgetId(pkg.packageId, state.component.id),
          displayName: state.component.displayName,
          declaration,
          section: "plugins" as const,
          pluginName: pkg.displayName ?? String(pkg.slug),
        },
      ];
    }),
  );
}

/**
 * Octant's own widgets, read from its bundled manifest by the same rule as a
 * plugin's, under their bare component ids.
 */
export function bundledHomeWidgets(manifest: ExtensionPackageManifest): ReadonlyArray<HomeWidget> {
  return manifest.components.flatMap((component) => {
    const declaration = declarationOf(component);
    if (declaration === undefined) return [];
    return [
      {
        id: String(component.id),
        displayName: component.displayName,
        declaration,
        section: "octant" as const,
      },
    ];
  });
}
