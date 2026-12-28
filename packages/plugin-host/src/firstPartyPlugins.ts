import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeExtensionContentDigest,
  decodeExtensionPackageManifest,
  type ExtensionContribution,
  type ExtensionPackageManifest,
} from "@octant/contracts/extensions";

/**
 * The first-party plugins built into Octant: one definition that the server
 * (which journals the switches a person can turn) and the renderer (which
 * draws their contributions) both read. Adding a bundled plugin is one entry
 * in `firstPartyPlugins` below.
 */
export type FirstPartyPluginComponentId =
  | "board"
  | "second-model-pull-request-reviewer"
  | "bundled-pull-request-guide-writer"
  | "bundled-boat-cloud-machine"
  | "git-branch-ship-target"
  | "github-integration"
  | "gitlab-integration"
  | "linear-integration"
  | "azure-arm-integration"
  | "appearance-pack"
  | "preview-viewers"
  | "zen";

export const BOARD_EXTENSION_ID = "10000000-0000-4000-8000-0000000000b1" as const;
export const GITHUB_EXTENSION_ID = "10000000-0000-4000-8000-0000000000c1" as const;
export const GITLAB_EXTENSION_ID = "10000000-0000-4000-8000-000000000071" as const;
export const ZEN_EXTENSION_ID = "10000000-0000-4000-8000-000000000051" as const;

export const SECOND_MODEL_PULL_REQUEST_REVIEWER_EXTENSION_ID =
  "10000000-0000-4000-8000-000000000061" as const;
export const SECOND_MODEL_PULL_REQUEST_REVIEWER_COMPONENT_ID =
  "second-model-pull-request-reviewer" as const;

export const BUNDLED_PULL_REQUEST_GUIDE_WRITER_EXTENSION_ID =
  "10000000-0000-4000-8000-000000000062" as const;
export const BUNDLED_PULL_REQUEST_GUIDE_WRITER_COMPONENT_ID =
  "bundled-pull-request-guide-writer" as const;

export const BUNDLED_BOAT_CLOUD_MACHINE_EXTENSION_ID =
  "10000000-0000-4000-8000-000000000063" as const;
export const BUNDLED_BOAT_CLOUD_MACHINE_COMPONENT_ID = "bundled-boat-cloud-machine" as const;

export const GIT_BRANCH_SHIP_TARGET_EXTENSION_ID = "10000000-0000-4000-8000-000000000064" as const;
export const GIT_BRANCH_SHIP_TARGET_COMPONENT_ID = "git-branch-ship-target" as const;

const digest = (nibble: string) => decodeExtensionContentDigest(`sha256:${nibble.repeat(64)}`);

function firstPartyManifest(value: unknown): ExtensionPackageManifest {
  return decodeExtensionPackageManifest(value);
}

function boardPlugin(): ExtensionPackageManifest {
  return firstPartyManifest({
    manifestVersion: 1,
    extensionId: "10000000-0000-4000-8000-0000000000b1",
    packageId: "20000000-0000-4000-8000-0000000000b1",
    slug: "board",
    displayName: "Board",
    version: "1.0.0",
    digest: digest("b"),
    source: { kind: "bundled", sourceRef: "app:board" },
    provenance: { publisher: "Octant", reviewed: true },
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: {
      platforms: ["macos", "linux", "windows"],
      modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
      providerFamilies: [],
    },
    declaredCapabilities: [],
    primaryComponentId: "board",
    components: [
      {
        id: "board",
        kind: "board",
        displayName: "Board",
        declaredCapabilities: [],
        entryPoint: "builtin:board",
      },
    ],
    contributions: [
      {
        point: "sidebar.destination",
        componentId: "board",
        destinationId: "thread-board",
        label: "Board",
        modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
        entryPoint: "builtin:board/destination",
      },
      {
        point: "board.view",
        componentId: "board",
        viewId: "thread-status",
        label: "Board",
        modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
      },
    ],
  });
}

function githubPlugin(): ExtensionPackageManifest {
  return firstPartyManifest({
    manifestVersion: 1,
    extensionId: "10000000-0000-4000-8000-0000000000c1",
    packageId: "20000000-0000-4000-8000-0000000000c1",
    slug: "github",
    displayName: "GitHub",
    version: "1.0.0",
    digest: digest("c"),
    source: { kind: "bundled", sourceRef: "app:github" },
    provenance: { publisher: "Octant", reviewed: true },
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: {
      platforms: ["macos", "linux", "windows"],
      modes: [THREAD_ROUTE.checkout],
      providerFamilies: [],
    },
    declaredCapabilities: ["network", "credentials"],
    primaryComponentId: "github-integration",
    components: [
      {
        id: "github-integration",
        kind: "integration",
        displayName: "GitHub",
        declaredCapabilities: ["network", "credentials"],
        entryPoint: "builtin:github",
      },
    ],
    contributions: [
      {
        point: "sidebar.destination",
        componentId: "github-integration",
        destinationId: "pull-requests",
        label: "Pull requests",
        modes: [THREAD_ROUTE.checkout],
        entryPoint: "builtin:github/sidebar-destination",
      },
      {
        point: "sidebar.destination",
        componentId: "github-integration",
        destinationId: "github-issues",
        label: "Issues",
        modes: [THREAD_ROUTE.checkout],
        entryPoint: "builtin:github/issues-destination",
      },
      {
        point: "settings.section",
        componentId: "github-integration",
        sectionId: "github",
        label: "GitHub",
        scope: "host",
        keywords:
          "github account gh cli authentication connection setup sign in refresh scopes repositories issues pull requests",
        entryPoint: "builtin:github/settings",
        description: "Connect the GitHub CLI and manage authentication scopes.",
      },
    ],
  });
}

/**
 * Bundled GitLab. Its forge adapter reaches GitLab only through each call's
 * host port, signed in with the person's own `glab` login, which the host
 * attaches; the plugin never sees a token. Switching it off removes the
 * adapter before any `glab` run or request and deletes nothing.
 */
function gitlabPlugin(): ExtensionPackageManifest {
  return firstPartyManifest({
    manifestVersion: 1,
    extensionId: "10000000-0000-4000-8000-000000000071",
    packageId: "20000000-0000-4000-8000-000000000071",
    slug: "gitlab",
    displayName: "GitLab",
    version: "1.0.0",
    digest: digest("3"),
    source: { kind: "bundled", sourceRef: "app:gitlab" },
    provenance: { publisher: "Octant", reviewed: true },
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: {
      platforms: ["macos", "linux", "windows"],
      modes: [THREAD_ROUTE.checkout],
      providerFamilies: [],
    },
    declaredCapabilities: ["network", "credentials"],
    primaryComponentId: "gitlab-integration",
    components: [
      {
        id: "gitlab-integration",
        kind: "integration",
        displayName: "GitLab",
        declaredCapabilities: ["network", "credentials"],
        entryPoint: "builtin:gitlab",
      },
    ],
    contributions: [
      {
        point: "settings.section",
        componentId: "gitlab-integration",
        sectionId: "gitlab",
        label: "GitLab",
        scope: "host",
        keywords:
          "gitlab glab cli authentication connection sign in self-managed merge requests version certificate",
        entryPoint: "builtin:gitlab/settings",
        description: "See the glab login Octant uses for each GitLab host.",
      },
    ],
  });
}

function linearPlugin(): ExtensionPackageManifest {
  return firstPartyManifest({
    manifestVersion: 1,
    extensionId: "10000000-0000-4000-8000-0000000000e1",
    packageId: "20000000-0000-4000-8000-0000000000e1",
    slug: "linear",
    displayName: "Linear",
    version: "1.0.0",
    digest: digest("e"),
    source: { kind: "bundled", sourceRef: "app:linear" },
    provenance: { publisher: "Octant", reviewed: true },
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: {
      platforms: ["macos", "linux", "windows"],
      modes: [THREAD_ROUTE.checkout],
      providerFamilies: [],
    },
    declaredCapabilities: ["network", "credentials"],
    primaryComponentId: "linear-integration",
    components: [
      {
        id: "linear-integration",
        kind: "integration",
        displayName: "Linear",
        declaredCapabilities: ["network", "credentials"],
        entryPoint: "builtin:linear",
      },
    ],
    contributions: [
      {
        point: "sidebar.destination",
        componentId: "linear-integration",
        destinationId: "linear-issues",
        label: "Linear",
        modes: [THREAD_ROUTE.checkout],
        entryPoint: "builtin:linear/sidebar-destination",
      },
      {
        point: "settings.section",
        componentId: "linear-integration",
        sectionId: "linear",
        label: "Linear",
        scope: "host",
        keywords:
          "linear workspace authentication connection setup oauth connect disconnect reconnect issues",
        entryPoint: "builtin:linear/settings",
        description: "Connect Linear with OAuth. Tokens stay on this host.",
      },
    ],
  });
}

/**
 * Bundled appearance pack. Host built-ins (system, light, dark) stay in the
 * host; this package contributes the branded Octant preset so disabling the
 * pack removes that surface and nothing else.
 */
function appearancePlugin(): ExtensionPackageManifest {
  return firstPartyManifest({
    manifestVersion: 1,
    extensionId: "10000000-0000-4000-8000-0000000000a1",
    packageId: "20000000-0000-4000-8000-0000000000a1",
    slug: "appearance",
    displayName: "Octant appearance",
    version: "1.0.0",
    digest: digest("a"),
    source: { kind: "bundled", sourceRef: "app:appearance" },
    provenance: { publisher: "Octant", reviewed: true },
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: {
      platforms: ["macos", "linux", "windows"],
      modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
      providerFamilies: [],
    },
    declaredCapabilities: [],
    primaryComponentId: "appearance-pack",
    components: [
      {
        id: "appearance-pack",
        kind: "appearance-pack",
        displayName: "Octant appearance",
        declaredCapabilities: [],
      },
    ],
    contributions: [
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "monolith",
        label: "Monolith",
      },
      { point: "appearance.preset", componentId: "appearance-pack", presetId: "ink", label: "Ink" },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "obsidian",
        label: "Obsidian",
      },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "onyx",
        label: "Onyx",
      },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "carbon",
        label: "Carbon",
      },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "slate",
        label: "Slate",
      },
      { point: "appearance.preset", componentId: "appearance-pack", presetId: "ash", label: "Ash" },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "crimson",
        label: "Crimson",
      },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "coral",
        label: "Coral",
      },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "clay",
        label: "Clay",
      },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "ember",
        label: "Ember",
      },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "octant",
        label: "Brass",
      },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "sand",
        label: "Sand",
      },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "olive",
        label: "Olive",
      },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "moss",
        label: "Moss",
      },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "mint",
        label: "Mint",
      },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "lagoon",
        label: "Lagoon",
      },
      { point: "appearance.preset", componentId: "appearance-pack", presetId: "sky", label: "Sky" },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "harbor",
        label: "Harbor",
      },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "cobalt",
        label: "Cobalt",
      },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "iris",
        label: "Iris",
      },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "plum",
        label: "Plum",
      },
      {
        point: "appearance.preset",
        componentId: "appearance-pack",
        presetId: "rose",
        label: "Rose",
      },
    ],
  });
}

/**
 * Bundled structured preview viewers. Text, markdown, and image stay
 * host-owned; PDF, tables, workbooks, documents, and slides come from this
 * package so a disabled pack cannot select those viewers.
 */
function previewPlugin(): ExtensionPackageManifest {
  return firstPartyManifest({
    manifestVersion: 1,
    extensionId: "10000000-0000-4000-8000-0000000000d1",
    packageId: "20000000-0000-4000-8000-0000000000d1",
    slug: "preview-viewers",
    displayName: "Structured preview",
    version: "1.0.0",
    digest: digest("d"),
    source: { kind: "bundled", sourceRef: "app:preview-viewers" },
    provenance: { publisher: "Octant", reviewed: true },
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: {
      platforms: ["macos", "linux", "windows"],
      modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
      providerFamilies: [],
    },
    declaredCapabilities: [],
    primaryComponentId: "preview-viewers",
    components: [
      {
        id: "preview-viewers",
        kind: "preview-viewer",
        displayName: "Structured preview",
        declaredCapabilities: [],
      },
    ],
    contributions: [
      {
        point: "preview.viewer",
        componentId: "preview-viewers",
        viewerId: "structured-documents",
        label: "Structured documents",
        kinds: ["pdf", "table", "workbook", "document", "slides"],
      },
    ],
  });
}

function azurePlugin(): ExtensionPackageManifest {
  return firstPartyManifest({
    manifestVersion: 1,
    extensionId: "10000000-0000-4000-8000-0000000000f1",
    packageId: "20000000-0000-4000-8000-0000000000f1",
    slug: "azure-arm",
    displayName: "Azure Resource Manager reads",
    version: "1.0.0",
    digest: digest("f"),
    source: { kind: "bundled", sourceRef: "app:azure-arm" },
    provenance: { publisher: "Octant", reviewed: true },
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: {
      platforms: ["macos", "linux", "windows"],
      modes: [THREAD_ROUTE.checkout],
      providerFamilies: [],
    },
    declaredCapabilities: ["network", "credentials"],
    primaryComponentId: "azure-arm-integration",
    components: [
      {
        id: "azure-arm-integration",
        kind: "integration",
        displayName: "Azure Resource Manager reads",
        declaredCapabilities: ["network", "credentials"],
        entryPoint: "builtin:azure-arm",
      },
    ],
    contributions: [],
  });
}

/**
 * Bundled Zen workspace. The Zen layouts, backgrounds, focus zones and events
 * stay on disk when the plugin is off; the surface, its routes and its
 * assistant tool are what go away. The built-in background catalog stays in
 * the host because app backdrops use it too.
 */
function zenPlugin(): ExtensionPackageManifest {
  return firstPartyManifest({
    manifestVersion: 1,
    extensionId: "10000000-0000-4000-8000-000000000051",
    packageId: "20000000-0000-4000-8000-000000000051",
    slug: "zen",
    displayName: "Zen",
    version: "1.0.0",
    digest: digest("5"),
    source: { kind: "bundled", sourceRef: "app:zen" },
    provenance: { publisher: "Octant", reviewed: true },
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: {
      platforms: ["macos", "linux", "windows"],
      modes: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
      providerFamilies: [],
    },
    declaredCapabilities: [],
    primaryComponentId: "zen",
    components: [
      {
        id: "zen",
        kind: "ui-surface",
        displayName: "Zen",
        declaredCapabilities: [],
      },
    ],
    contributions: [],
  });
}

/**
 * Bundled second-model pull request reviewer. Contributes a read-only
 * `pull-request-reviewer` component through the same seam a third-party
 * reviewer plugin uses; Project and thread settings stay off by default until
 * the person picks a reviewer model and turns review on.
 */
function secondModelPullRequestReviewerPlugin(): ExtensionPackageManifest {
  return firstPartyManifest({
    manifestVersion: 1,
    extensionId: SECOND_MODEL_PULL_REQUEST_REVIEWER_EXTENSION_ID,
    packageId: "20000000-0000-4000-8000-000000000061",
    slug: "pull-request-reviewer",
    displayName: "Second-model PR reviewer",
    version: "1.0.0",
    digest: digest("6"),
    source: { kind: "bundled", sourceRef: "app:pull-request-reviewer" },
    provenance: { publisher: "Octant", reviewed: true },
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: {
      platforms: ["macos", "linux", "windows"],
      modes: [THREAD_ROUTE.checkout],
      providerFamilies: [],
    },
    declaredCapabilities: [],
    primaryComponentId: SECOND_MODEL_PULL_REQUEST_REVIEWER_COMPONENT_ID,
    components: [
      {
        id: SECOND_MODEL_PULL_REQUEST_REVIEWER_COMPONENT_ID,
        kind: "pull-request-reviewer",
        displayName: "Second-model PR reviewer",
        declaredCapabilities: [],
      },
    ],
    contributions: [],
  });
}

/**
 * Bundled pull request review guide writer: a Code-only
 * `pull-request-guide-writer` component resolved through the same effective
 * activation seam a third-party guide writer plugin uses.
 */
function bundledPullRequestGuideWriterPlugin(): ExtensionPackageManifest {
  return firstPartyManifest({
    manifestVersion: 1,
    extensionId: BUNDLED_PULL_REQUEST_GUIDE_WRITER_EXTENSION_ID,
    packageId: "20000000-0000-4000-8000-000000000062",
    slug: "pull-request-guide-writer",
    displayName: "PR review guide writer",
    version: "1.0.0",
    digest: digest("7"),
    source: { kind: "bundled", sourceRef: "app:pull-request-guide-writer" },
    provenance: { publisher: "Octant", reviewed: true },
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: {
      platforms: ["macos", "linux", "windows"],
      modes: [THREAD_ROUTE.checkout],
      providerFamilies: [],
    },
    declaredCapabilities: [],
    primaryComponentId: BUNDLED_PULL_REQUEST_GUIDE_WRITER_COMPONENT_ID,
    components: [
      {
        id: BUNDLED_PULL_REQUEST_GUIDE_WRITER_COMPONENT_ID,
        kind: "pull-request-guide-writer",
        displayName: "PR review guide writer",
        declaredCapabilities: [],
      },
    ],
    contributions: [],
  });
}

/**
 * Bundled Boat.dev cloud machine target: creates, suspends, resumes and
 * destroys Ubuntu cloud computers in the person's own Boat.dev account through
 * the `cloud-machine-target` seam, binding each as a server Project.
 */
function bundledBoatCloudMachinePlugin(): ExtensionPackageManifest {
  return firstPartyManifest({
    manifestVersion: 1,
    extensionId: BUNDLED_BOAT_CLOUD_MACHINE_EXTENSION_ID,
    packageId: "20000000-0000-4000-8000-000000000063",
    slug: "boat-cloud-machine",
    displayName: "Boat.dev cloud machines",
    version: "1.0.0",
    digest: digest("8"),
    source: { kind: "bundled", sourceRef: "app:boat-cloud-machine" },
    provenance: { publisher: "Octant", reviewed: true },
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: {
      platforms: ["macos", "linux", "windows"],
      modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
      providerFamilies: [],
    },
    declaredCapabilities: ["network", "credentials"],
    primaryComponentId: BUNDLED_BOAT_CLOUD_MACHINE_COMPONENT_ID,
    components: [
      {
        id: BUNDLED_BOAT_CLOUD_MACHINE_COMPONENT_ID,
        kind: "cloud-machine-target",
        displayName: "Boat.dev",
        declaredCapabilities: ["network", "credentials"],
      },
    ],
    contributions: [],
  });
}

/**
 * Bundled git-branch delivery plugin: lets a person configure a `git-branch`
 * delivery destination on a remote they already own. Switching this plugin off
 * blocks registration and delivery for destinations bound to it while keeping
 * journaled history intact.
 */
function gitBranchShipTargetPlugin(): ExtensionPackageManifest {
  return firstPartyManifest({
    manifestVersion: 1,
    extensionId: GIT_BRANCH_SHIP_TARGET_EXTENSION_ID,
    packageId: "20000000-0000-4000-8000-000000000064",
    slug: "git-branch-delivery",
    displayName: "Git branch delivery",
    version: "1.0.0",
    digest: digest("9"),
    source: { kind: "bundled", sourceRef: "app:git-branch-delivery" },
    provenance: { publisher: "Octant", reviewed: true },
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: {
      platforms: ["macos", "linux", "windows"],
      modes: [THREAD_ROUTE.checkout],
      providerFamilies: [],
    },
    declaredCapabilities: ["network", "credentials"],
    primaryComponentId: GIT_BRANCH_SHIP_TARGET_COMPONENT_ID,
    components: [
      {
        id: GIT_BRANCH_SHIP_TARGET_COMPONENT_ID,
        kind: "ship-target",
        displayName: "Git branch delivery",
        declaredCapabilities: ["network", "credentials"],
      },
    ],
    contributions: [],
  });
}

/**
 * Every first-party plugin, and whether a person may switch it off in
 * Settings. A switchable plugin starts on and keeps its data while off; the
 * others are core parts of Octant that have no switch.
 */
// Manifests decode on first use: nothing reads the catalog while the server or
// renderer opens, and each decode costs meaningful module-evaluation time.
type FirstPartyPlugin = {
  readonly manifest: ExtensionPackageManifest;
  readonly switchable: boolean;
};

let firstPartyPluginsCache: ReadonlyArray<FirstPartyPlugin> | undefined;
function firstPartyPlugins(): ReadonlyArray<FirstPartyPlugin> {
  return (firstPartyPluginsCache ??= [
    { manifest: boardPlugin(), switchable: true },
    { manifest: secondModelPullRequestReviewerPlugin(), switchable: true },
    { manifest: bundledPullRequestGuideWriterPlugin(), switchable: true },
    { manifest: bundledBoatCloudMachinePlugin(), switchable: true },
    { manifest: gitBranchShipTargetPlugin(), switchable: true },
    { manifest: githubPlugin(), switchable: true },
    { manifest: gitlabPlugin(), switchable: true },
    { manifest: linearPlugin(), switchable: false },
    { manifest: azurePlugin(), switchable: false },
    { manifest: appearancePlugin(), switchable: false },
    { manifest: previewPlugin(), switchable: false },
    { manifest: zenPlugin(), switchable: true },
  ]);
}

export function firstPartyPluginCatalog(): ReadonlyArray<ExtensionPackageManifest> {
  return firstPartyPlugins().map((plugin) => plugin.manifest);
}

/** The bundled plugins a person can switch on or off; each is on until switched off. */
export function switchableFirstPartyPlugins(): ReadonlyArray<ExtensionPackageManifest> {
  return firstPartyPlugins()
    .filter((plugin) => plugin.switchable)
    .map((plugin) => plugin.manifest);
}

export interface SwitchableFirstPartyFeature {
  readonly extensionId: ExtensionPackageManifest["extensionId"];
  readonly slug: ExtensionPackageManifest["slug"];
  readonly displayName: string;
  readonly componentId: FirstPartyPluginComponentId;
}

/** Plain descriptors for the built-in Octant features a person can toggle in Settings. */
export function switchableFirstPartyFeatures(): ReadonlyArray<SwitchableFirstPartyFeature> {
  return switchableFirstPartyPlugins().map((manifest) => ({
    extensionId: manifest.extensionId,
    slug: manifest.slug,
    displayName: manifest.displayName,
    componentId: String(
      manifest.primaryComponentId ?? manifest.components[0]?.id,
    ) as FirstPartyPluginComponentId,
  }));
}

/** The switchable built-in feature with this extension id, if it is one. */
export function switchableFirstPartyFeature(
  extensionId: string,
): SwitchableFirstPartyFeature | undefined {
  return switchableFirstPartyFeatures().find(
    (feature) => String(feature.extensionId) === extensionId,
  );
}

/** The switchable bundled plugin with this extension id, if it is one. */
export function switchableFirstPartyPlugin(
  extensionId: string,
): ExtensionPackageManifest | undefined {
  return switchableFirstPartyPlugins().find(
    (manifest) => String(manifest.extensionId) === extensionId,
  );
}

export function firstPartyContributions(): ReadonlyArray<ExtensionContribution> {
  return firstPartyPluginCatalog().flatMap((plugin) => plugin.contributions ?? []);
}

export function isFirstPartyPluginComponentId(value: string): value is FirstPartyPluginComponentId {
  return firstPartyPluginCatalog().some((plugin) =>
    plugin.components.some((component) => String(component.id) === value),
  );
}
