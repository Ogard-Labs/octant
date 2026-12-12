import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { ExtensionPackageState, type ExtensionActivationState } from "@octant/contracts/extensions";
import {
  isExtensionComponentHostAdmitted,
  isExtensionComponentModeSafe,
  resolveExtensionActivation,
  outsideDriverHostLaunch,
  listOutsideImageDriverChoices,
  resolveOutsideDriverActivation,
  resolveStoredCloudMachineTargetActivation,
  outsideImageDriverModels,
  outsideVideoDriverModels,
  resolveOutsideDriverRebind,
  resolveOutsideHarnessEndpointActivation,
  resolveOutsideImageDriverActivation,
  resolveOutsideVideoDriverActivation,
} from "./activation";

const effective: ExtensionActivationState = {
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

describe("effective extension activation", () => {
  it.each([
    ["chat", "skill-instructions", ["instructions"], true],
    ["chat", "app", ["apps"], false],
    ["chat", "mcp-tool", ["mcp", "shell"], false],
    ["work", "app", ["apps"], true],
    ["work", "hook", ["hooks"], false],
    ["work", "mcp-tool", ["mcp", "shell"], false],
    ["code", "hook", ["hooks", "shell"], true],
    ["code", "apple-development-adapter", ["apple-development"], true],
    ["code", "board", [], true],
    ["work", "board", [], false],
    ["chat", "integration", ["network", "credentials"], false],
    ["work", "integration", ["network", "credentials"], false],
    ["code", "integration", ["network", "credentials"], true],
    ["chat", "appearance-pack", [], true],
    ["work", "appearance-pack", [], true],
    ["code", "appearance-pack", [], true],
    ["chat", "preview-viewer", [], true],
    ["work", "preview-viewer", [], true],
    ["code", "preview-viewer", [], true],
    ["chat", "ui-surface", [], true],
    ["work", "ui-surface", [], true],
    ["code", "ui-surface", [], true],
    ["chat", "provider-driver", [], true],
    ["work", "provider-driver", [], true],
    ["code", "provider-driver", [], true],
    ["chat", "provider-driver", ["shell"], false],
    ["work", "provider-driver", ["shell"], false],
    ["code", "provider-driver", ["shell"], true],
    ["chat", "desktop-provider", ["computer-use"], false],
    ["work", "desktop-provider", ["computer-use"], true],
    ["code", "desktop-provider", ["computer-use"], true],
    ["chat", "language-server", [], false],
    ["work", "language-server", [], false],
    ["code", "language-server", [], true],
    ["chat", "debug-adapter", [], false],
    ["work", "debug-adapter", [], false],
    ["code", "debug-adapter", ["filesystem", "shell", "network"], true],
    ["chat", "pull-request-reviewer", [], false],
    ["work", "pull-request-reviewer", [], false],
    ["code", "pull-request-reviewer", [], true],
    ["chat", "pull-request-guide-writer", [], false],
    ["work", "pull-request-guide-writer", [], false],
    ["code", "pull-request-guide-writer", [], true],
    ["chat", "ship-target", ["network", "credentials"], false],
    ["work", "ship-target", ["network", "credentials"], false],
    ["code", "ship-target", ["network", "credentials"], true],
    // Home is one board in every mode, and a widget is data the host draws.
    ["chat", "home-widget", [], true],
    ["work", "home-widget", [], true],
    ["code", "home-widget", [], true],
    // Cloud machines are host-level person acts, never offered to threads.
    ["chat", "cloud-machine-target", ["network"], false],
    ["work", "cloud-machine-target", ["network"], false],
    ["code", "cloud-machine-target", ["network"], false],
    // Third-party media tools declare no raw capabilities and compose over MediaToolHostPort.
    ["chat", "media-tool", [], true],
    ["work", "media-tool", [], true],
    ["code", "media-tool", [], true],
    ["chat", "media-tool", ["filesystem"], false],
    ["work", "media-tool", ["shell"], false],
  ] as const)(
    "maps %s %s mode safety from component kind and capabilities",
    (mode, kind, declaredCapabilities, expected) => {
      expect(
        isExtensionComponentModeSafe(mode, {
          id: "component" as never,
          kind,
          displayName: "Component",
          declaredCapabilities,
        }),
      ).toBe(expected);
    },
  );

  it.each([
    ["darwin", "canvas-export-target", true],
    ["linux", "canvas-export-target", true],
    ["win32", "canvas-export-target", false],
    ["darwin", "cloud-machine-target", true],
    ["linux", "cloud-machine-target", true],
    ["win32", "cloud-machine-target", false],
    ["darwin", "media-tool", true],
    ["linux", "media-tool", true],
    ["win32", "media-tool", false],
    ["darwin", "provider-driver", true],
    ["linux", "provider-driver", true],
    ["win32", "provider-driver", false],
    ["darwin", "pull-request-reviewer", false],
    ["linux", "pull-request-reviewer", false],
    ["win32", "pull-request-reviewer", false],
    ["darwin", "pull-request-guide-writer", false],
    ["linux", "pull-request-guide-writer", false],
    ["win32", "pull-request-guide-writer", false],
    ["darwin", "ship-target", false],
    ["linux", "ship-target", false],
    ["win32", "ship-target", false],
    ["linux", "mcp-server", true],
    // A widget runs no process, so every host may offer one.
    ["darwin", "home-widget", true],
    ["linux", "home-widget", true],
    ["win32", "home-widget", true],
  ] as const)(
    "lets a %s host run a stored %s component only where it confines it: %s",
    (platform, kind, expected) => {
      expect(
        isExtensionComponentHostAdmitted(platform, {
          id: "component" as never,
          kind,
          displayName: "Component",
          declaredCapabilities: [],
        }),
      ).toBe(expected);
    },
  );

  it("admits confined worker and outside-driver components on Windows only when native Windows confinement is available", () => {
    const canvasExport = {
      id: "export" as never,
      kind: "canvas-export-target" as const,
      displayName: "Export",
      declaredCapabilities: [],
    };
    const outsideDriver = {
      id: "driver" as never,
      kind: "provider-driver" as const,
      displayName: "Driver",
      declaredCapabilities: [],
    };
    const cloudMachine = {
      id: "cloud" as never,
      kind: "cloud-machine-target" as const,
      displayName: "Cloud",
      declaredCapabilities: ["network", "credentials"] as const,
    };
    const pullRequestReviewer = {
      id: "reviewer" as never,
      kind: "pull-request-reviewer" as const,
      displayName: "Reviewer",
      declaredCapabilities: [],
    };
    const pullRequestGuideWriter = {
      id: "guide" as never,
      kind: "pull-request-guide-writer" as const,
      displayName: "Guide",
      declaredCapabilities: [],
    };
    for (const component of [canvasExport, outsideDriver, cloudMachine]) {
      expect(isExtensionComponentHostAdmitted("win32", component)).toBe(false);
      expect(
        isExtensionComponentHostAdmitted("win32", component, {
          windowsConfinementAvailable: false,
        }),
      ).toBe(false);
      expect(
        isExtensionComponentHostAdmitted("win32", component, {
          windowsConfinementAvailable: true,
        }),
      ).toBe(true);
      expect(isExtensionComponentHostAdmitted("linux", component)).toBe(true);
      expect(
        isExtensionComponentHostAdmitted("freebsd", component, {
          windowsConfinementAvailable: true,
        }),
      ).toBe(false);
    }
    for (const unimplemented of [pullRequestReviewer, pullRequestGuideWriter]) {
      expect(
        isExtensionComponentHostAdmitted("win32", unimplemented, {
          windowsConfinementAvailable: true,
        }),
      ).toBe(false);
    }
  });

  it.each([
    ["host-prohibited", { hostAllowed: false }],
    ["mode-prohibited", { modeAllowed: false }],
    ["project-prohibited", { projectAllowed: false }],
    ["thread-prohibited", { threadAllowed: false }],
    ["stale-catalog-epoch", { catalogCurrent: false }],
    ["not-installed", { installed: false }],
    ["quarantined", { quarantined: true }],
    ["untrusted", { trusted: false }],
    ["plugin-disabled", { pluginDesired: false }],
    ["component-disabled", { componentDesired: false }],
    ["incompatible", { compatible: false }],
    ["draining", { draining: true }],
    ["broken", { broken: true }],
    ["unavailable", { unavailable: true }],
    ["interrupted", { interrupted: true }],
    ["waiting", { waiting: true }],
  ] as const)("returns the deterministic first block reason %s", (reason, patch) => {
    const result = resolveExtensionActivation({
      hostAllowed: true,
      modeAllowed: true,
      projectAllowed: true,
      threadAllowed: true,
      catalogCurrent: true,
      ...effective,
      ...patch,
    });
    expect(result).toEqual({ kind: "blocked", reason });
  });

  it("returns effective only when every independent dimension passes", () => {
    expect(
      resolveExtensionActivation({
        hostAllowed: true,
        modeAllowed: true,
        projectAllowed: true,
        threadAllowed: true,
        catalogCurrent: true,
        ...effective,
      }),
    ).toEqual({ kind: "effective" });
  });

  it("never lets a later pass override an earlier prohibition", () => {
    expect(
      resolveExtensionActivation({
        hostAllowed: false,
        modeAllowed: true,
        projectAllowed: true,
        threadAllowed: true,
        catalogCurrent: true,
        ...effective,
        waiting: true,
      }),
    ).toEqual({ kind: "blocked", reason: "host-prohibited" });
  });

  it("exhaustively selects the first blocked dimension for every truth-table row", () => {
    const dimensions = [
      ["host-prohibited", "hostAllowed", true, false],
      ["mode-prohibited", "modeAllowed", true, false],
      ["project-prohibited", "projectAllowed", true, false],
      ["thread-prohibited", "threadAllowed", true, false],
      ["stale-catalog-epoch", "catalogCurrent", true, false],
      ["not-installed", "installed", true, false],
      ["quarantined", "quarantined", false, true],
      ["untrusted", "trusted", true, false],
      ["plugin-disabled", "pluginDesired", true, false],
      ["component-disabled", "componentDesired", true, false],
      ["incompatible", "compatible", true, false],
      ["draining", "draining", false, true],
      ["broken", "broken", false, true],
      ["unavailable", "unavailable", false, true],
      ["interrupted", "interrupted", false, true],
      ["waiting", "waiting", false, true],
    ] as const;

    const mismatches: Array<{
      readonly row: number;
      readonly expected: unknown;
      readonly actual: unknown;
    }> = [];
    for (let row = 0; row < 2 ** dimensions.length; row += 1) {
      const state = {
        hostAllowed: true,
        modeAllowed: true,
        projectAllowed: true,
        threadAllowed: true,
        catalogCurrent: true,
        ...effective,
      };
      let expected:
        | { readonly kind: "effective" }
        | {
            readonly kind: "blocked";
            readonly reason: (typeof dimensions)[number][0];
          } = { kind: "effective" };
      for (const [index, [reason, key, pass, blocked]] of dimensions.entries()) {
        const isBlocked = (row & (1 << index)) !== 0;
        Object.assign(state, { [key]: isBlocked ? blocked : pass });
        if (isBlocked && expected.kind === "effective") {
          expected = { kind: "blocked", reason };
        }
      }
      const actual = resolveExtensionActivation(state);
      if (
        actual.kind !== expected.kind ||
        (actual.kind === "blocked" &&
          expected.kind === "blocked" &&
          actual.reason !== expected.reason)
      ) {
        mismatches.push({ row, expected, actual });
      }
    }
    expect(mismatches).toEqual([]);
  }, 30_000);
});

describe("outside driver activation for a provider instance", () => {
  const driver = {
    extensionId: "00000000-0000-4000-8000-000000000911",
    packageId: "00000000-0000-4000-8000-000000000912",
    componentId: "driver",
    version: "0.1.0",
    digest: `sha256:${"e".repeat(64)}`,
  } as const;
  const packageState = (
    activation: Partial<ExtensionActivationState> = {},
    overrides: Record<string, unknown> = {},
  ) =>
    Schema.decodeUnknownSync(ExtensionPackageState)({
      extensionId: driver.extensionId,
      packageId: driver.packageId,
      slug: "loopback-chat",
      displayName: "Loopback chat",
      stateVersion: 4,
      version: driver.version,
      digest: driver.digest,
      source: { kind: "local-folder", sourceRef: "folder-1" },
      compatibility: {
        platforms: ["macos"],
        modes: ["chat", "work", "code"],
        providerFamilies: [],
      },
      activation: { ...effective, ...activation },
      components: [
        {
          component: {
            id: "driver",
            kind: "provider-driver",
            displayName: "Loopback chat",
            declaredCapabilities: [],
            entryPoint: "dist/driver.mjs",
          },
          activation: { ...effective, ...activation },
          effectiveState: { kind: "effective" },
        },
      ],
      diagnostics: [],
      ...overrides,
    });
  const resolve = (
    state: ExtensionPackageState | undefined,
    options: {
      readonly platform?: string;
      readonly compatible?: boolean;
      readonly strict?: boolean;
      readonly windowsConfinementAvailable?: boolean;
    } = {},
  ) =>
    resolveOutsideDriverActivation({
      platform: options.platform ?? "darwin",
      packageState: state,
      compatible: options.compatible ?? true,
      driver,
      ...(options.strict === undefined ? {} : { strict: options.strict }),
      ...(options.windowsConfinementAvailable === undefined
        ? {}
        : { windowsConfinementAvailable: options.windowsConfinementAvailable }),
    });

  it("admits the exact package a person trusted and switched on, on a host that confines it", () => {
    expect(resolve(packageState())).toEqual({ kind: "effective" });
  });

  it("admits the same trusted, switched-on package on Linux and on Windows only when Windows confinement is available", () => {
    expect(resolve(packageState(), { platform: "linux" })).toEqual({ kind: "effective" });
    expect(resolve(packageState({ trusted: false }), { platform: "linux" })).toEqual({
      kind: "blocked",
      reason: "untrusted",
    });
    expect(resolve(undefined, { platform: "win32" })).toEqual({
      kind: "blocked",
      reason: "host-prohibited",
    });
    expect(
      resolve(packageState(), { platform: "win32", windowsConfinementAvailable: false }),
    ).toEqual({
      kind: "blocked",
      reason: "host-prohibited",
    });
    expect(
      resolve(packageState(), { platform: "win32", windowsConfinementAvailable: true }),
    ).toEqual({
      kind: "effective",
    });
    expect(
      resolve(packageState({ trusted: false }), {
        platform: "win32",
        windowsConfinementAvailable: true,
      }),
    ).toEqual({
      kind: "blocked",
      reason: "untrusted",
    });
  });

  it("admits a confined outside driver on macOS, Linux, and confined Windows even under Strict", () => {
    expect(resolve(packageState(), { platform: "linux", strict: true })).toEqual({
      kind: "effective",
    });
    expect(resolve(packageState(), { platform: "linux", strict: false })).toEqual({
      kind: "effective",
    });
    expect(resolve(packageState(), { platform: "darwin", strict: true })).toEqual({
      kind: "effective",
    });
    expect(
      resolve(packageState(), {
        platform: "win32",
        strict: true,
        windowsConfinementAvailable: true,
      }),
    ).toEqual({
      kind: "effective",
    });
    expect(
      resolve(packageState(), {
        platform: "win32",
        strict: false,
        windowsConfinementAvailable: false,
      }),
    ).toEqual({
      kind: "blocked",
      reason: "host-prohibited",
    });
  });

  it("runs an outside driver confined on macOS, Linux, and Windows with confinement available, and refuses Windows without it", () => {
    expect(outsideDriverHostLaunch("darwin")).toBe("confined");
    expect(outsideDriverHostLaunch("linux")).toBe("confined");
    expect(outsideDriverHostLaunch("win32")).toBe("prohibited");
    expect(outsideDriverHostLaunch("win32", { windowsConfinementAvailable: false })).toBe(
      "prohibited",
    );
    expect(outsideDriverHostLaunch("win32", { windowsConfinementAvailable: true })).toBe(
      "confined",
    );
    expect(outsideDriverHostLaunch("freebsd", { windowsConfinementAvailable: true })).toBe(
      "prohibited",
    );
  });

  it("is superseded when the package selects any other version or digest", () => {
    expect(resolve(packageState({}, { digest: `sha256:${"f".repeat(64)}` }))).toEqual({
      kind: "blocked",
      reason: "superseded",
    });
    expect(resolve(packageState({}, { version: "0.2.0" }))).toEqual({
      kind: "blocked",
      reason: "superseded",
    });
  });

  it("follows the ladder for quarantine, trust, switches, and compatibility", () => {
    expect(resolve(undefined)).toEqual({ kind: "blocked", reason: "not-installed" });
    expect(resolve(packageState({ installed: false }))).toEqual({
      kind: "blocked",
      reason: "not-installed",
    });
    expect(resolve(packageState({ quarantined: true }))).toEqual({
      kind: "blocked",
      reason: "quarantined",
    });
    expect(resolve(packageState({ trusted: false }))).toEqual({
      kind: "blocked",
      reason: "untrusted",
    });
    expect(resolve(packageState({ pluginDesired: false }))).toEqual({
      kind: "blocked",
      reason: "plugin-disabled",
    });
    expect(resolve(packageState({ componentDesired: false }))).toEqual({
      kind: "blocked",
      reason: "component-disabled",
    });
    expect(resolve(packageState(), { compatible: false })).toEqual({
      kind: "blocked",
      reason: "incompatible",
    });
  });
  describe("rebinding an instance to the digest its person trusted", () => {
    const newer = { version: "0.2.0", digest: `sha256:${"f".repeat(64)}` } as const;
    const rebind = (state: ExtensionPackageState | undefined) =>
      resolveOutsideDriverRebind({ packageState: state, driver });

    it("moves the instance to the selection its source is trusted at, whatever the switches say", () => {
      expect(rebind(packageState({ pluginDesired: false }, newer))).toEqual({
        ...driver,
        ...newer,
      });
    });

    it("never moves it to a selection that is still held, untrusted, or quarantined", () => {
      expect(rebind(packageState({ trusted: false }, newer))).toBeUndefined();
      expect(rebind(packageState({ quarantined: true }, newer))).toBeUndefined();
      expect(rebind(packageState({ installed: false }, newer))).toBeUndefined();
      expect(rebind(undefined)).toBeUndefined();
    });

    it("leaves an instance that already binds the selection where it is", () => {
      expect(rebind(packageState())).toBeUndefined();
    });

    it("never moves it to another package or another component", () => {
      expect(
        rebind(packageState({}, { ...newer, packageId: "00000000-0000-4000-8000-000000000913" })),
      ).toBeUndefined();
      const renamed = packageState({}, newer);
      expect(
        rebind({
          ...renamed,
          components: renamed.components.map((entry) => ({
            ...entry,
            component: { ...entry.component, id: "other-driver" as never },
          })),
        }),
      ).toBeUndefined();
    });
  });
});

describe("outside image drivers as choices in the image tools", () => {
  const driver = {
    extensionId: "00000000-0000-4000-8000-000000000921",
    packageId: "00000000-0000-4000-8000-000000000922",
    componentId: "images",
    version: "1.2.0",
    digest: `sha256:${"f".repeat(64)}`,
  } as const;
  const mediaGeneration = {
    media: "image",
    models: [{ modelId: "example-image-1", usdMicrosPerImage: 40_000 }],
  } as const;
  // A fixture package as the extension projection holds it after install.
  const fixturePackage = (
    activation: Partial<ExtensionActivationState> = {},
    component: Record<string, unknown> = { mediaGeneration },
  ) =>
    Schema.decodeUnknownSync(ExtensionPackageState)({
      extensionId: driver.extensionId,
      packageId: driver.packageId,
      slug: "example-images",
      displayName: "Example images",
      stateVersion: 3,
      version: driver.version,
      digest: driver.digest,
      source: { kind: "local-folder", sourceRef: "folder-images" },
      compatibility: {
        platforms: ["macos"],
        modes: ["chat", "work", "code"],
        providerFamilies: [],
      },
      activation: { ...effective, ...activation },
      components: [
        {
          component: {
            id: "images",
            kind: "provider-driver",
            displayName: "Example images",
            declaredCapabilities: [],
            entryPoint: "dist/images.mjs",
            ...component,
          },
          activation: { ...effective, ...activation },
          effectiveState: { kind: "effective" },
        },
      ],
      diagnostics: [],
    });
  const choices = (packages: ReadonlyArray<ExtensionPackageState>) =>
    listOutsideImageDriverChoices({ platform: "darwin", packages, compatible: () => true });

  it("offers an installed, trusted and enabled image driver with the models and prices it declares", () => {
    expect(choices([fixturePackage()])).toEqual([
      {
        driver,
        displayName: "Example images",
        source: { kind: "local-folder", sourceRef: "folder-images" },
        models: mediaGeneration.models,
      },
    ]);
    expect(
      resolveOutsideImageDriverActivation({
        platform: "darwin",
        packageState: fixturePackage(),
        compatible: true,
        driver,
      }),
    ).toEqual({ kind: "effective" });
  });

  it.each([
    ["untrusted", { trusted: false }],
    ["plugin-disabled", { pluginDesired: false }],
    ["component-disabled", { componentDesired: false }],
    ["quarantined", { quarantined: true }],
  ] as const)("does not offer a driver that is %s", (reason, activation) => {
    expect(choices([fixturePackage(activation)])).toEqual([]);
    expect(
      resolveOutsideImageDriverActivation({
        platform: "darwin",
        packageState: fixturePackage(activation),
        compatible: true,
        driver,
      }),
    ).toEqual({ kind: "blocked", reason });
  });

  it("does not offer a harness endpoint driver to the image tools, or an image driver on a host that runs none", () => {
    expect(choices([fixturePackage({}, {})])).toEqual([]);
    expect(
      resolveOutsideImageDriverActivation({
        platform: "darwin",
        packageState: fixturePackage({}, {}),
        compatible: true,
        driver,
      }),
    ).toEqual({ kind: "blocked", reason: "incompatible" });
    expect(
      listOutsideImageDriverChoices({
        platform: "win32",
        packages: [fixturePackage()],
        compatible: () => true,
      }),
    ).toEqual([]);
    expect(
      listOutsideImageDriverChoices({
        platform: "win32",
        packages: [fixturePackage()],
        compatible: () => true,
        windowsConfinementAvailable: true,
      }),
    ).toHaveLength(1);
  });

  it("stops offering a profile's driver once the package selects another digest", () => {
    expect(
      resolveOutsideImageDriverActivation({
        platform: "darwin",
        packageState: fixturePackage(),
        compatible: true,
        driver: { ...driver, digest: `sha256:${"0".repeat(64)}` },
      }),
    ).toEqual({ kind: "blocked", reason: "superseded" });
  });
});

describe("outside video drivers as choices in the video tools", () => {
  const driver = {
    extensionId: "00000000-0000-4000-8000-000000000931",
    packageId: "00000000-0000-4000-8000-000000000932",
    componentId: "video",
    version: "1.2.0",
    digest: `sha256:${"e".repeat(64)}`,
  } as const;
  const videoModel = {
    modelId: "example-video-1",
    displayName: "Example Video",
    durations: { kind: "range", min: 2, max: 10 },
    resolutions: ["720p"],
    aspectRatios: [{ ratio: "16:9" }],
    audio: "none",
    inputs: { firstFrame: false, lastFrame: false, maxReferenceImages: 0 },
    price: { kind: "per-second", rates: [{ resolution: "720p", usdMicrosPerSecond: 50_000 }] },
    job: { cancel: "running", removal: { kind: "delete" }, resumeWindowHours: 24 },
  } as const;
  const fixturePackage = (
    mediaGeneration: Record<string, unknown> | undefined,
    activation: Partial<ExtensionActivationState> = {},
  ) =>
    Schema.decodeUnknownSync(ExtensionPackageState)({
      extensionId: driver.extensionId,
      packageId: driver.packageId,
      slug: "example-video",
      displayName: "Example video",
      stateVersion: 3,
      version: driver.version,
      digest: driver.digest,
      source: { kind: "local-folder", sourceRef: "folder-video" },
      compatibility: {
        platforms: ["macos"],
        modes: ["chat", "work", "code"],
        providerFamilies: [],
      },
      activation: { ...effective, ...activation },
      components: [
        {
          component: {
            id: "video",
            kind: "provider-driver",
            displayName: "Example video",
            declaredCapabilities: [],
            entryPoint: "dist/video.mjs",
            ...(mediaGeneration === undefined ? {} : { mediaGeneration }),
          },
          activation: { ...effective, ...activation },
          effectiveState: { kind: "effective" },
        },
      ],
      diagnostics: [],
    });
  const video = { media: "video", models: [videoModel] };
  const image = { media: "image", models: [{ modelId: "example-image-1" }] };
  const ladder = (
    packageState: ExtensionPackageState,
    target: Omit<typeof driver, "digest"> & { readonly digest: string } = driver,
  ) => ({
    platform: "darwin",
    packageState,
    compatible: true,
    driver: target,
  });

  it("admits an installed, trusted and enabled video driver with exactly the models it declares", () => {
    const input = ladder(fixturePackage(video));
    expect(resolveOutsideVideoDriverActivation(input)).toEqual({ kind: "effective" });
    expect(outsideVideoDriverModels(input)).toEqual([videoModel]);
    expect(outsideImageDriverModels(input)).toBeUndefined();
  });

  it.each([
    ["untrusted", { trusted: false }],
    ["plugin-disabled", { pluginDesired: false }],
    ["component-disabled", { componentDesired: false }],
    ["quarantined", { quarantined: true }],
  ] as const)("does not admit a driver that is %s", (reason, activation) => {
    expect(resolveOutsideVideoDriverActivation(ladder(fixturePackage(video, activation)))).toEqual({
      kind: "blocked",
      reason,
    });
  });

  it("lets no family run another family's package", () => {
    const blocked = { kind: "blocked", reason: "incompatible" };
    expect(resolveOutsideVideoDriverActivation(ladder(fixturePackage(image)))).toEqual(blocked);
    expect(resolveOutsideVideoDriverActivation(ladder(fixturePackage(undefined)))).toEqual(blocked);
    expect(resolveOutsideImageDriverActivation(ladder(fixturePackage(video)))).toEqual(blocked);
    for (const media of [video, image]) {
      expect(resolveOutsideHarnessEndpointActivation(ladder(fixturePackage(media)))).toEqual(
        blocked,
      );
    }
    expect(resolveOutsideHarnessEndpointActivation(ladder(fixturePackage(undefined)))).toEqual({
      kind: "effective",
    });
  });

  it("declares nothing at any digest but the one a profile binds", () => {
    const moved = { ...driver, digest: `sha256:${"0".repeat(64)}` };
    const input = ladder(fixturePackage(video), moved);
    expect(outsideVideoDriverModels(input)).toBeUndefined();
    expect(resolveOutsideVideoDriverActivation(input)).toEqual({
      kind: "blocked",
      reason: "superseded",
    });
  });
});

describe("stored cloud machine target activation", () => {
  const pkg = (overrides: Partial<ExtensionActivationState> = {}) =>
    Schema.decodeUnknownSync(ExtensionPackageState)({
      extensionId: "40000000-0000-4000-8000-000000000001",
      packageId: "40000000-0000-4000-8000-000000000002",
      slug: "example-cloud",
      displayName: "Example Cloud",
      version: "1.0.0",
      digest: `sha256:${"a".repeat(64)}`,
      source: { kind: "local-folder", sourceRef: "example-cloud" },
      provenance: { publisher: "Example" },
      license: { kind: "spdx", identifier: "MIT" },
      compatibility: {
        platforms: ["macos", "linux", "windows"],
        modes: ["work", "code"],
        providerFamilies: [],
      },
      declaredCapabilities: ["network", "credentials"],
      lifecycleState: "installed",
      stateVersion: 1,
      updatedAt: "2026-12-11T00:00:00.000Z",
      activation: { ...effective, ...overrides },
      components: [
        {
          component: {
            id: "cloud-machine",
            kind: "cloud-machine-target",
            displayName: "Example Cloud",
            declaredCapabilities: ["network", "credentials"],
            entryPoint: "entry:cloud-machine",
            cloudMachineTarget: {
              targetId: "example.cloud/machines",
              hosts: ["api.example.test"],
            },
          },
          activation: { ...effective, ...overrides },
          effectiveState: { kind: "effective" },
        },
      ],
      diagnostics: [],
    });

  it("admits a stored cloud machine target on macOS, Linux, and Windows only with confinement available, and requires install, trust, and enablement", () => {
    expect(
      resolveStoredCloudMachineTargetActivation({
        platform: "darwin",
        packageState: pkg(),
        componentId: "cloud-machine",
      }),
    ).toEqual({ kind: "effective" });
    expect(
      resolveStoredCloudMachineTargetActivation({
        platform: "linux",
        packageState: pkg(),
        componentId: "cloud-machine",
      }),
    ).toEqual({ kind: "effective" });
    expect(
      resolveStoredCloudMachineTargetActivation({
        platform: "win32",
        packageState: pkg(),
        componentId: "cloud-machine",
      }),
    ).toEqual({ kind: "blocked", reason: "host-prohibited" });
    expect(
      resolveStoredCloudMachineTargetActivation({
        platform: "win32",
        packageState: pkg(),
        componentId: "cloud-machine",
        windowsConfinementAvailable: false,
      }),
    ).toEqual({ kind: "blocked", reason: "host-prohibited" });
    expect(
      resolveStoredCloudMachineTargetActivation({
        platform: "win32",
        packageState: pkg(),
        componentId: "cloud-machine",
        windowsConfinementAvailable: true,
      }),
    ).toEqual({ kind: "effective" });
    expect(
      resolveStoredCloudMachineTargetActivation({
        platform: "win32",
        packageState: pkg({ trusted: false }),
        componentId: "cloud-machine",
        windowsConfinementAvailable: true,
      }),
    ).toEqual({ kind: "blocked", reason: "untrusted" });
    expect(
      resolveStoredCloudMachineTargetActivation({
        platform: "darwin",
        packageState: pkg({ trusted: false }),
        componentId: "cloud-machine",
      }),
    ).toEqual({ kind: "blocked", reason: "untrusted" });
    expect(
      resolveStoredCloudMachineTargetActivation({
        platform: "darwin",
        packageState: pkg({ pluginDesired: false }),
        componentId: "cloud-machine",
      }),
    ).toEqual({ kind: "blocked", reason: "plugin-disabled" });
  });
});
