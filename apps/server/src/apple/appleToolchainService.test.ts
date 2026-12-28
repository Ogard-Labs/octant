import type {
  AppleBuildRequest,
  AppleDiscoveryRequest,
  AppleSimulatorRequest,
  AppleSimulatorRecord,
  AppleRuntimeSnapshot,
  ToolActionAuthority,
  ToolActionCancellation,
} from "@octant/contracts";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { link, mkdir, mkdtemp, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type {
  SimulatorDeviceInput,
  SimulatorDeviceInputResult,
} from "@octant/contracts/simulator-device";
import type { DeviceOwnership } from "../deviceOwnership";
import { DeviceInputFeedback } from "../deviceScreen";
import { simulatorInputThroughDesktop } from "./simulatorInputThroughDesktop";

const artifactFixture = mkdtempSync(join(tmpdir(), "octant-apple-build-"));
afterAll(() => rmSync(artifactFixture, { recursive: true, force: true }));

type ServiceConstructor = new (options: Record<string, unknown>) => {
  readonly ownership: DeviceOwnership;
  discover(request: AppleDiscoveryRequest, context: ExecutionContext): Promise<any>;
  execute(
    request: AppleBuildRequest | AppleSimulatorRequest,
    context: ExecutionContext,
    feedback?: DeviceInputFeedback,
  ): Promise<any>;
  cancel(request: ToolActionCancellation, context: ExecutionContext): Promise<boolean>;
  snapshot(context: ExecutionContext): any;
  refreshedSnapshot(context: ExecutionContext): Promise<any>;
  noteOrientation(simulatorId: never, orientation: "portrait" | "landscape"): void;
  requestPaneOpen(
    context: ExecutionContext,
    simulatorId: AppleSimulatorRecord["simulatorId"],
  ): AppleRuntimeSnapshot;
  close(): Promise<void>;
  simulatorStateNow(simulatorId: never, context: ExecutionContext): Promise<string | undefined>;
  reconcileAfterRestart(
    receipts: ReadonlyArray<Record<string, unknown>>,
    context: ExecutionContext,
  ): Promise<ReadonlyArray<any>>;
  readScreenshotArtifact(
    reference: string,
    context: ExecutionContext,
  ): Promise<
    | { readonly kind: "found"; readonly bytes: Uint8Array }
    | { readonly kind: "unavailable"; readonly message: string }
    | { readonly kind: "unauthorized"; readonly message: string }
  >;
  readLogArtifact(reference: string, context: ExecutionContext): Promise<string | undefined>;
};

let AppleToolchainService: ServiceConstructor;
let isReplayedEvidence: (value: unknown) => boolean;

// A cold import transforms the service's full dependency graph in the worker.
beforeAll(async () => {
  const path = "./appleToolchainService";
  const loaded = await import(path);
  AppleToolchainService = loaded.AppleToolchainService as ServiceConstructor;
  isReplayedEvidence = loaded.isReplayedEvidence as typeof isReplayedEvidence;
}, 30_000);

const ids = {
  action: "30000000-0000-4000-8000-000000000001",
  correlation: "30000000-0000-4000-8000-000000000002",
  host: "30000000-0000-4000-8000-000000000003",
  project: "30000000-0000-4000-8000-000000000004",
  root: "30000000-0000-4000-8000-000000000005",
  worktree: "30000000-0000-4000-8000-000000000006",
  provider: "30000000-0000-4000-8000-000000000007",
  thread: "30000000-0000-4000-8000-000000000008",
  checkout: "30000000-0000-4000-8000-000000000009",
  simulator: "30000000-0000-4000-8000-000000000010",
  approval: "30000000-0000-4000-8000-000000000011",
} as const;

const authority: ToolActionAuthority = {
  hostId: ids.host as never,
  mode: "code",
  projectId: ids.project as never,
  rootId: ids.root as never,
  worktreeId: ids.worktree as never,
  providerInstanceId: ids.provider as never,
  extension: { kind: "core" },
};

interface ExecutionContext {
  readonly requireRunningSimulator?: true;
  readonly authority: ToolActionAuthority;
  readonly threadId: any;
  readonly checkoutId: any;
  readonly checkoutRoot: string;
  readonly artifactRoot: string;
  readonly sourceRevision: string;
  readonly executionPolicy: "plan" | "approval-gated" | "full-access";
  readonly approvalValid: boolean;
  readonly inputGranted?: boolean;
  readonly settled?: boolean;
}

const context: ExecutionContext = {
  authority,
  threadId: ids.thread,
  checkoutId: ids.checkout,
  checkoutRoot: "/private/octant-fixture",
  artifactRoot: join(artifactFixture, "artifacts"),
  sourceRevision: "a".repeat(40),
  executionPolicy: "full-access",
  approvalValid: true,
};

const discoveryRequest: AppleDiscoveryRequest = {
  actionId: ids.action as never,
  correlationId: ids.correlation as never,
  authority,
  threadId: ids.thread as never,
  checkoutId: ids.checkout as never,
  projectPath: "Fixture/Fixture.xcodeproj",
};

function buildRequest(overrides: Partial<AppleBuildRequest> = {}): AppleBuildRequest {
  return {
    ...discoveryRequest,
    kind: "build",
    platform: "ios",
    scheme: "Fixture",
    configuration: "debug",
    simulatorId: ids.simulator as never,
    timeoutMs: 120_000,
    approval: { kind: "approved", approvalId: ids.approval as never },
    ...overrides,
  };
}

function simulatorRequest(overrides: Partial<AppleSimulatorRequest> = {}): AppleSimulatorRequest {
  return {
    actionId: ids.action as never,
    correlationId: ids.correlation as never,
    authority,
    threadId: ids.thread as never,
    checkoutId: ids.checkout as never,
    kind: "logs",
    simulatorId: ids.simulator as never,
    bundleIdentifier: "app.octant.fixture",
    timeoutMs: 30_000,
    approval: { kind: "not-required" },
    ...overrides,
  };
}

function processResult(
  stdout = "",
  options: {
    readonly stderr?: string;
    readonly exitCode?: number | null;
    readonly termination?: "exited" | "cancelled" | "timed-out" | "unavailable";
    readonly cleanupUncertain?: boolean;
  } = {},
) {
  return {
    termination: options.termination ?? "exited",
    exitCode: options.exitCode === undefined ? 0 : options.exitCode,
    stdout: new TextEncoder().encode(stdout),
    stderr: new TextEncoder().encode(options.stderr ?? ""),
    parserFailed: false,
    cleanupUncertain: options.cleanupUncertain ?? false,
  } as const;
}

function discoveryExecutor() {
  return vi.fn(
    async (input: {
      readonly argv: ReadonlyArray<string>;
      readonly literalReadPaths?: ReadonlyArray<string>;
      readonly literalMetadataPaths?: ReadonlyArray<string>;
      readonly regexReadWritePaths?: ReadonlyArray<string>;
      readonly machLookupNames?: ReadonlyArray<string>;
      readonly allowPseudoTty?: boolean;
      readonly allowJobCreation?: boolean;
      readonly allowSignal?: boolean;
      readonly additionalReadRoots?: ReadonlyArray<string>;
      readonly additionalWriteRoots?: ReadonlyArray<string>;
    }) => {
      const command = input.argv.join(" ");
      if (command === "xcode-select -p") {
        return processResult("/Applications/Xcode.app/Contents/Developer\n");
      }
      if (command === "xcodebuild -license check") return processResult("");
      if (command === "xcodebuild -version")
        return processResult("Xcode 16.4\nBuild version 16F6\n");
      if (command === "swift --version") return processResult("Apple Swift version 6.1\n");
      if (command === "xcodebuild -showsdks") {
        return processResult(
          "iOS Simulator 18.5 -sdk iphonesimulator18.5\nmacOS 15.5 -sdk macosx15.5\n",
        );
      }
      if (command === "xcrun simctl list devices available --json") {
        return processResult(
          JSON.stringify({
            devices: {
              "com.apple.CoreSimulator.SimRuntime.iOS-18-5": [
                {
                  name: "iPhone 16",
                  udid: ids.simulator,
                  state: "Booted",
                  isAvailable: true,
                },
              ],
            },
          }),
        );
      }
      if (command.includes("-list -json")) {
        return processResult(
          JSON.stringify({
            project: {
              schemes: ["Fixture"],
              configurations: ["Debug", "Release"],
              targets: ["Fixture", "FixtureTests"],
            },
          }),
        );
      }
      return processResult("", { exitCode: 1, stderr: `unexpected command: ${command}` });
    },
  );
}

describe("AppleToolchainService discovery", () => {
  it("retires ownership only on a complete Simulator inventory", async () => {
    const base = discoveryExecutor();
    let inventory = "";
    const service = new AppleToolchainService({
      execute: (input: Parameters<typeof base>[0]) =>
        input.argv.includes("simctl") ? Promise.resolve(processResult(inventory)) : base(input),
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => ids.action,
    });
    const phone = { udid: ids.simulator, name: "Phone", isAvailable: true };
    const listing = (...devices: unknown[]) =>
      JSON.stringify({ devices: { "com.apple.CoreSimulator.SimRuntime.iOS-18-5": devices } });
    const retired = vi.fn();
    try {
      service.ownership.childBoot(ids.simulator, ids.thread, retired);
      for (inventory of [
        "{}",
        '{"devices":[]}',
        listing({ ...phone, state: "Creating" }),
        listing({ ...phone, state: "Shutdown" }, { name: "Incomplete" }),
        listing({ ...phone, state: "Booted" }, phone),
        '{"devices":',
      ]) {
        await service.discover(discoveryRequest, context);
        expect(await service.simulatorStateNow(ids.simulator as never, context)).toBeUndefined();
        expect(retired).not.toHaveBeenCalled();
      }
      inventory = listing({ ...phone, state: "Booted" });
      await service.discover(discoveryRequest, context);
      expect(retired).not.toHaveBeenCalled();
      inventory = listing({ ...phone, state: "Shutdown" });
      expect(await service.simulatorStateNow(ids.simulator as never, context)).toBe("shutdown");
      expect(retired).toHaveBeenCalledOnce();
      service.ownership.childBoot(ids.simulator, ids.thread, retired);
      inventory = '{"devices":{}}';
      await service.discover(discoveryRequest, context);
      expect(retired).toHaveBeenCalledTimes(2);
    } finally {
      await service.close();
    }
  });

  it("reads a Simulator's state from the host now, but keeps a passing state like booting out of its cache", async () => {
    const base = discoveryExecutor();
    let hostState = "Booted";
    const execute = vi.fn(async (input: Parameters<typeof base>[0]) => {
      if (input.argv.join(" ") === "xcrun simctl list devices available --json")
        return processResult(
          JSON.stringify({
            devices: {
              "com.apple.CoreSimulator.SimRuntime.iOS-18-5": [
                { name: "iPhone 16", udid: ids.simulator, state: hostState, isAvailable: true },
              ],
            },
          }),
        );
      return base(input);
    });
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const cached = () =>
      (service.snapshot(context) as AppleRuntimeSnapshot).simulators.find(
        (simulator) => String(simulator.simulatorId) === ids.simulator,
      )?.state;
    hostState = "Booting";
    expect(await service.simulatorStateNow(ids.simulator as never, context)).toBe("booting");
    // A cached "booting" would refuse every later shutdown, and nothing else would clear it.
    expect(cached()).toBe("booted");
    hostState = "Shutdown";
    expect(await service.simulatorStateNow(ids.simulator as never, context)).toBe("shutdown");
    expect(cached()).toBe("shutdown");
  });

  it("discovers Xcode, SDKs, project metadata, and available Simulators truthfully", async () => {
    const execute = discoveryExecutor();
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });

    const result = await service.discover(discoveryRequest, context);

    expect(result.kind).toBe("discovered");
    expect(result.toolchain).toMatchObject({ available: true, xcodeVersion: "16.4" });
    expect(result.toolchain.sdks).toEqual(
      expect.arrayContaining([expect.objectContaining({ canonicalName: "iphonesimulator18.5" })]),
    );
    expect(result.workspace).toMatchObject({
      schemes: ["Fixture"],
      targets: ["Fixture", "FixtureTests"],
    });
    expect(result.simulators).toEqual([
      expect.objectContaining({ simulatorId: ids.simulator, state: "booted", platform: "ios" }),
    ]);
    expect(JSON.stringify(result.workspace)).not.toContain(context.checkoutRoot);
  });

  it("accepts an absolute project path inside the checkout and refuses one outside with its reason", async () => {
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });

    const inside = await service.discover(
      { ...discoveryRequest, projectPath: `${context.checkoutRoot}/Fixture/Fixture.xcodeproj` },
      context,
    );
    expect(inside.kind).toBe("discovered");
    expect(inside.workspace.projectPath).toBe("Fixture/Fixture.xcodeproj");

    const outside = await service.discover(
      { ...discoveryRequest, projectPath: "/Users/someone/Other/Other.xcodeproj" },
      context,
    );
    expect(outside).toMatchObject({
      kind: "failure",
      failure: {
        category: "invalid",
        message: expect.stringContaining("outside this thread's checkout"),
      },
    });
  });

  it("tells the host which Simulators it found and in what state, and says nothing when discovery is refused", async () => {
    const observeSimulators = vi.fn();
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      observeSimulators,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });

    await service.discover(discoveryRequest, {
      ...context,
      threadId: "40000000-0000-4000-8000-000000000001",
    });
    expect(observeSimulators).not.toHaveBeenCalled();

    await service.discover(discoveryRequest, context);
    expect(observeSimulators).toHaveBeenCalledTimes(1);
    expect(observeSimulators).toHaveBeenCalledWith([
      expect.objectContaining({ simulatorId: ids.simulator, state: "booted" }),
    ]);
  });

  it("fails closed before discovery when thread authority does not match", async () => {
    const execute = discoveryExecutor();
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    const result = await service.discover(discoveryRequest, {
      ...context,
      threadId: "40000000-0000-4000-8000-000000000001",
    });
    expect(result).toMatchObject({ kind: "failure", failure: { category: "unauthorized" } });
    expect(JSON.stringify(result)).not.toContain(context.checkoutRoot);
    expect(execute).not.toHaveBeenCalled();
  });

  it("denies extension-owned authority while core Apple discovery, build, and evidence stay core-only", async () => {
    const execute = discoveryExecutor();
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    // A trusted extension (for example an installed Build iOS Apps plugin) can
    // never own the core Apple capability: discovery and actions fail closed.
    const extensionAuthority: ToolActionAuthority = {
      ...authority,
      extension: {
        kind: "trusted-extension",
        extensionId: "30000000-0000-4000-8000-000000000020" as never,
      },
    };
    const extensionContext: ExecutionContext = { ...context, authority: extensionAuthority };

    const discovery = await service.discover(
      { ...discoveryRequest, authority: extensionAuthority },
      extensionContext,
    );
    expect(discovery).toMatchObject({ kind: "failure", failure: { category: "unauthorized" } });

    const build = await service.execute(
      buildRequest({ authority: extensionAuthority }),
      extensionContext,
    );
    expect(build.outcome).toBe("unauthorized");
    expect(build.authority.extension.kind).toBe("trusted-extension");
    expect(JSON.stringify(build)).toContain("core-capability-required");
    expect(execute).not.toHaveBeenCalled();

    // The same service instance keeps serving the core path with core
    // authority; an absent or disabled extension changes nothing.
    const core = await service.discover(discoveryRequest, context);
    expect(core.kind).toBe("discovered");
    expect(execute).toHaveBeenCalled();
  });

  it("says a Swift package alone is not an Xcode project, without probing the host", async () => {
    const execute = discoveryExecutor();
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });

    const result = await service.discover(
      { ...discoveryRequest, projectPath: "Package.swift" },
      context,
    );

    expect(result).toEqual({
      kind: "failure",
      failure: {
        category: "invalid",
        message:
          "The Simulator needs an Xcode project (.xcodeproj) or workspace (.xcworkspace); a Swift package (Package.swift) alone has none. Add one, then try again.",
        step: "project",
      },
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it("reports unavailable Xcode without attempting project discovery", async () => {
    const execute = vi.fn(async () => processResult("", { exitCode: 1 }));
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });

    await expect(service.discover(discoveryRequest, context)).resolves.toEqual({
      kind: "failure",
      failure: {
        category: "xcode-not-found",
        message: "Xcode is unavailable on this host.",
        step: "xcode",
      },
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  describe("names the probe that failed", () => {
    const failing = (matches: string, result: ReturnType<typeof processResult>) => {
      const healthy = discoveryExecutor();
      return vi.fn(async (input: Parameters<typeof healthy>[0]) =>
        input.argv.join(" ").includes(matches) ? result : healthy(input),
      );
    };
    const discoverWith = (execute: ReturnType<typeof failing>) =>
      new AppleToolchainService({
        execute,
        realpath: async (path: string) => path,
        now: () => "2026-07-27T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      }).discover(discoveryRequest, context);
    const commands = (execute: ReturnType<typeof failing>) =>
      execute.mock.calls.map(([input]) => input.argv.join(" "));

    it("reports an unaccepted Xcode licence before any other xcodebuild probe", async () => {
      const execute = failing(
        "-license check",
        processResult("", { exitCode: 1, stderr: "Xcode license has not been accepted." }),
      );

      await expect(discoverWith(execute)).resolves.toMatchObject({
        kind: "failure",
        failure: { category: "unavailable", step: "licence" },
      });
      expect(commands(execute)).not.toContain("xcodebuild -version");
    });

    it("reports Command Line Tools alone as the Xcode step, not as an unaccepted licence", async () => {
      const execute = failing(
        "xcode-select -p",
        processResult("/Library/Developer/CommandLineTools\n"),
      );

      await expect(discoverWith(execute)).resolves.toMatchObject({
        kind: "failure",
        failure: { category: "unavailable", step: "xcode" },
      });
      expect(commands(execute)).not.toContain("xcodebuild -license check");
    });

    it("does not blame the licence for a licence probe that timed out", async () => {
      const execute = failing(
        "-license check",
        processResult("", { termination: "timed-out", exitCode: null }),
      );

      await expect(discoverWith(execute)).resolves.toMatchObject({
        kind: "failure",
        failure: { category: "unavailable", step: "xcode" },
      });
    });

    it("does not blame the licence for a licence probe that failed for another reason", async () => {
      const execute = failing(
        "-license check",
        processResult("", { exitCode: 1, stderr: "xcrun: error: unable to find utility" }),
      );

      await expect(discoverWith(execute)).resolves.toMatchObject({
        kind: "failure",
        failure: { category: "unavailable", step: "xcode" },
      });
    });

    it("reports Xcode tools that do not answer as the Xcode step", async () => {
      const execute = failing("swift --version", processResult("", { exitCode: 1 }));

      await expect(discoverWith(execute)).resolves.toMatchObject({
        kind: "failure",
        failure: { category: "unavailable", step: "xcode" },
      });
    });

    it("reports a Simulator listing that fails as the runtime step", async () => {
      const execute = failing("simctl list devices", processResult("", { exitCode: 1 }));

      await expect(discoverWith(execute)).resolves.toMatchObject({
        kind: "failure",
        failure: { category: "unavailable", step: "runtime" },
      });
    });

    it("reports a project xcodebuild cannot list as the project step", async () => {
      const execute = failing("-list -json", processResult("", { exitCode: 1 }));
      const result = await discoverWith(execute);

      expect(result).toMatchObject({
        kind: "failure",
        failure: { category: "unavailable", step: "project" },
      });
    });
  });
});

describe("AppleToolchainService lifecycle", () => {
  it("scopes recent evidence to the requesting thread and checkout", async () => {
    const service = new AppleToolchainService({
      execute: vi.fn(),
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    const firstContext = { ...context, executionPolicy: "plan" as const };
    const secondContext = {
      ...firstContext,
      threadId: "30000000-0000-4000-8000-000000000013",
      checkoutId: "30000000-0000-4000-8000-000000000014",
    };
    await service.execute(buildRequest(), firstContext);
    await service.execute(
      buildRequest({
        actionId: "30000000-0000-4000-8000-000000000015" as never,
        correlationId: "30000000-0000-4000-8000-000000000016" as never,
        threadId: secondContext.threadId as never,
        checkoutId: secondContext.checkoutId as never,
      }),
      secondContext,
    );

    expect(
      service.snapshot(firstContext).recentEvidence.map(({ actionId }: any) => actionId),
    ).toEqual([ids.action]);
  });

  it("refuses a stopped inferred Simulator and closes its input grant", async () => {
    const { SimulatorInputGrants } = await import("./simulatorInputGrants");
    const grants = new SimulatorInputGrants();
    const scope = { threadId: ids.thread, windowId: "test", simulatorId: ids.simulator };
    const execute = discoveryExecutor();
    const service = new AppleToolchainService({
      execute,
      observeSimulators: (devices: readonly AppleSimulatorRecord[]) =>
        grants.closeUnlessBooted(devices),
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    grants.open(scope);
    execute.mockClear();
    execute.mockResolvedValueOnce(
      processResult(
        JSON.stringify({
          devices: {
            "com.apple.CoreSimulator.SimRuntime.iOS-18-5": [
              { name: "Phone", udid: ids.simulator, state: "Shutdown", isAvailable: true },
            ],
          },
        }),
      ),
    );
    const result = await service.execute(buildRequest({ kind: "run" }), {
      ...context,
      requireRunningSimulator: true,
    });
    expect(result.outcome).toBe("invalid-destination");
    expect(grants.isOpen(scope)).toBe(false);
    expect(execute.mock.calls.map(([input]) => input.argv.join(" "))).toEqual([
      "xcrun simctl list devices available --json",
    ]);
  });

  it("refuses an inferred run when a second known Simulator has booted since approval", async () => {
    const base = discoveryExecutor();
    let secondState = "Shutdown";
    const execute = vi.fn(async (input: Parameters<typeof base>[0]) => {
      if (input.argv.join(" ") !== "xcrun simctl list devices available --json") return base(input);
      return processResult(
        JSON.stringify({
          devices: {
            "com.apple.CoreSimulator.SimRuntime.iOS-18-5": [
              { name: "Phone", udid: ids.simulator, state: "Booted", isAvailable: true },
              {
                name: "Tablet",
                udid: "30000000-0000-4000-8000-000000000030",
                state: secondState,
                isAvailable: true,
              },
            ],
          },
        }),
      );
    });
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    execute.mockClear();
    secondState = "Booted";
    const result = await service.execute(buildRequest({ kind: "run" }), {
      ...context,
      requireRunningSimulator: true,
    });
    expect(result.outcome).toBe("invalid-destination");
    expect(execute.mock.calls.map(([input]) => input.argv.join(" "))).toEqual([
      "xcrun simctl list devices available --json",
    ]);
  });

  it.each([false, true])("builds, installs and launches (inferred %s)", async (inferred) => {
    const execute = discoveryExecutor();
    execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
      const command = input.argv.join(" ");
      const discovered = await discoveryExecutor()(input);
      if (!String(new TextDecoder().decode(discovered.stderr)).startsWith("unexpected"))
        return discovered;
      if (command.includes("-showBuildSettings -json")) {
        return processResult(
          JSON.stringify([
            {
              buildSettings: {
                TARGET_BUILD_DIR: join(
                  context.artifactRoot,
                  `derived-${ids.action}`,
                  "Build/Products/Debug-iphonesimulator",
                ),
                WRAPPER_NAME: "Fixture.app",
                PRODUCT_BUNDLE_IDENTIFIER: "app.octant.fixture",
              },
            },
          ]),
        );
      }
      if (command.startsWith("xcrun simctl bootstatus ")) return processResult("booted\n");
      if (
        command.startsWith("xcodebuild ") ||
        command.startsWith("xcrun simctl install ") ||
        command.startsWith("xcrun simctl launch ")
      ) {
        return processResult("ok\n");
      }
      return discovered;
    });
    const writeArtifact = vi.fn(async () => undefined);
    const persistedReceipts: ReadonlyArray<ReadonlyArray<Record<string, unknown>>> = [];
    const service = new AppleToolchainService({
      execute,
      writeArtifact,
      persistReceipts: async (receipts: ReadonlyArray<Record<string, unknown>>) => {
        (persistedReceipts as Array<ReadonlyArray<Record<string, unknown>>>).push(receipts);
      },
      realpath: async (path: string) => path,
      now: (() => {
        let second = 0;
        return () => `2026-07-27T20:00:${String(second++).padStart(2, "0")}.000Z`;
      })(),
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const evidence = await service.execute(
      buildRequest({ kind: "run" }),
      inferred ? { ...context, requireRunningSimulator: true } : context,
    );
    expect(
      execute.mock.calls.some(
        ([input]) => input.argv.includes("bootstatus") || input.argv.includes("boot"),
      ),
    ).toBe(!inferred);

    expect(evidence).toMatchObject({
      kind: "run",
      outcome: "succeeded",
      simulatorId: ids.simulator,
      cleanup: "complete",
    });
    expect(execute.mock.calls.map(([input]) => input.argv.join(" ")).join("\n")).toContain(
      `xcrun simctl launch --terminate-running-process ${ids.simulator} app.octant.fixture`,
    );
    // The app was copied into the Simulator, so the build's derived data is
    // gone once the action ends rather than piling up per action.
    const derivedRoot = join(context.artifactRoot, `derived-${ids.action}`);
    expect(existsSync(derivedRoot)).toBe(false);
    const buildLaunches = execute.mock.calls.filter(([input]) =>
      input.argv.includes("-derivedDataPath"),
    );
    expect(buildLaunches).toHaveLength(2);
    for (const [input] of buildLaunches) {
      expect(input.additionalWriteRoots).toEqual([derivedRoot]);
    }
    const installLaunch = execute.mock.calls.find(([input]) =>
      input.argv.join(" ").startsWith("xcrun simctl install "),
    )?.[0];
    expect(installLaunch?.additionalReadRoots).toEqual([derivedRoot]);
    expect(installLaunch?.additionalWriteRoots).toBeUndefined();
    expect(service.snapshot(context).recentEvidence).toContainEqual(evidence);
    expect(service.snapshot(context).active).toEqual([]);
    expect(writeArtifact).toHaveBeenCalled();
    expect(persistedReceipts).toContainEqual([
      expect.objectContaining({
        kind: "run",
        bundleIdentifier: "app.octant.fixture",
      }),
    ]);
  });

  it("keeps a test run's result bundle as evidence and removes the rest of its build tree", async () => {
    const execute = discoveryExecutor();
    execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
      const command = input.argv.join(" ");
      const discovered = await discoveryExecutor()(input);
      if (!String(new TextDecoder().decode(discovered.stderr)).startsWith("unexpected"))
        return discovered;
      if (command.startsWith("xcodebuild ")) {
        const derived = input.argv[input.argv.indexOf("-derivedDataPath") + 1] ?? "";
        mkdirSync(join(derived, "Build", "Products"), { recursive: true });
        writeFileSync(join(derived, "Build", "Products", "Fixture.app"), "binary");
        const bundle = input.argv[input.argv.indexOf("-resultBundlePath") + 1];
        if (input.argv.includes("-resultBundlePath") && bundle !== undefined) {
          mkdirSync(bundle, { recursive: true });
          writeFileSync(join(bundle, "Info.plist"), "verdict");
        }
        return processResult("ok\n");
      }
      return discovered;
    });
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const evidence = await service.execute(buildRequest({ kind: "test" }), context);

    expect(evidence).toMatchObject({ kind: "test", outcome: "succeeded" });
    expect(existsSync(join(context.artifactRoot, `derived-${ids.action}`))).toBe(false);
    expect(
      readFileSync(
        join(context.artifactRoot, `apple-xcresult-${ids.action}`, "Info.plist"),
        "utf8",
      ),
    ).toBe("verdict");
  });

  it("confines only the test session launch to the measured grant set it asks for", async () => {
    // The test action splits into build-for-testing, which needs no grants,
    // and test-without-building, which carries the closed set the session
    // measured. Widening either way would hand an unmeasured launch
    // capabilities it never asked for.
    const execute = discoveryExecutor();
    execute.mockImplementation(
      async (input: {
        readonly argv: ReadonlyArray<string>;
        readonly literalReadPaths?: ReadonlyArray<string>;
        readonly literalMetadataPaths?: ReadonlyArray<string>;
        readonly regexReadWritePaths?: ReadonlyArray<string>;
        readonly machLookupNames?: ReadonlyArray<string>;
        readonly allowPseudoTty?: boolean;
        readonly allowJobCreation?: boolean;
        readonly allowSignal?: boolean;
      }) => {
        const command = input.argv.join(" ");
        const discovered = await discoveryExecutor()(input);
        if (!String(new TextDecoder().decode(discovered.stderr)).startsWith("unexpected"))
          return discovered;
        if (command.startsWith("xcodebuild ")) return processResult("ok\n");
        return discovered;
      },
    );
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    await service.execute(buildRequest({ kind: "test" }), context);
    await service.execute(buildRequest({ kind: "build" }), context);

    const launchFor = (verb: string) =>
      execute.mock.calls.find(
        ([input]) =>
          input.argv.join(" ").startsWith("xcodebuild ") &&
          input.argv.join(" ").split(" ").at(-1) === verb,
      )?.[0];
    const testLaunch = launchFor("test-without-building");
    expect(testLaunch?.literalReadPaths).toEqual([
      expect.stringContaining("Library/Developer/Xcode/SDKToSimulatorIndexMapping.plist"),
    ]);
    expect(testLaunch?.literalMetadataPaths).toEqual([
      "/private",
      "/private/var",
      "/private/var/tmp",
    ]);
    expect(testLaunch?.regexReadWritePaths).toEqual([
      "^/private/var/tmp/com\\.apple\\.launchd\\.[^/]+(/.*)?$",
    ]);
    expect(testLaunch?.machLookupNames).toEqual([
      "com.apple.PowerManagement.control",
      "com.apple.testmanagerd.control",
      "com.apple.dt.instruments.dtarbiter.xpc",
      "com.apple.dt.instruments.dtsecurity.xpc",
    ]);
    expect(testLaunch?.allowPseudoTty).toBe(true);
    expect(testLaunch?.allowJobCreation).toBe(true);
    expect(testLaunch?.allowSignal).toBe(true);
    expect(testLaunch?.additionalWriteRoots).toEqual([
      join(context.artifactRoot, `derived-${ids.action}`),
    ]);
    expect(testLaunch?.argv).toContain(
      join(context.artifactRoot, `derived-${ids.action}`, "results.xcresult"),
    );
    for (const ungranted of [launchFor("build-for-testing"), launchFor("build")]) {
      expect(ungranted?.additionalWriteRoots).toEqual([
        join(context.artifactRoot, `derived-${ids.action}`),
      ]);
      expect(ungranted?.literalReadPaths).toBeUndefined();
      expect(ungranted?.literalMetadataPaths).toBeUndefined();
      expect(ungranted?.regexReadWritePaths).toBeUndefined();
      expect(ungranted?.machLookupNames).toBeUndefined();
      expect(ungranted?.allowPseudoTty).toBeUndefined();
      expect(ungranted?.allowJobCreation).toBeUndefined();
      expect(ungranted?.allowSignal).toBeUndefined();
    }
  });

  it("maps cancellation, timeout, process death, and cleanup uncertainty distinctly", async () => {
    const cases = [
      ["cancelled", "cancelled", false],
      ["timed-out", "timed-out", false],
      ["exited", "process-died", false],
      ["timed-out", "interrupted", true],
    ] as const;
    for (const [termination, outcome, cleanupUncertain] of cases) {
      const execute = discoveryExecutor();
      const service = new AppleToolchainService({
        execute,
        realpath: async (path: string) => path,
        now: () => "2026-07-27T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      });
      await service.discover(discoveryRequest, context);
      execute.mockResolvedValue(
        processResult("", {
          termination,
          exitCode: termination === "exited" ? null : 1,
          cleanupUncertain,
        }),
      );
      const evidence = await service.execute(buildRequest(), context);
      expect(evidence.outcome).toBe(outcome);
      expect(evidence.cleanup).toBe(cleanupUncertain ? "uncertain" : "complete");
    }
  });

  it("keeps an ordinary failed build distinct from process death", async () => {
    const execute = discoveryExecutor();
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    execute.mockResolvedValue(processResult("", { exitCode: 65, stderr: "build failed" }));

    await expect(service.execute(buildRequest(), context)).resolves.toMatchObject({
      outcome: "failed",
      cleanup: "complete",
    });
  });

  it("cancels only the exactly owned active action", async () => {
    const execute = discoveryExecutor();
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    execute.mockImplementation(
      async (_input: unknown, signal?: AbortSignal) =>
        await new Promise((resolve) => {
          if (signal?.aborted) {
            resolve(processResult("", { termination: "cancelled", exitCode: null }));
            return;
          }
          signal?.addEventListener(
            "abort",
            () => resolve(processResult("", { termination: "cancelled", exitCode: null })),
            { once: true },
          );
        }),
    );
    const running = service.execute(buildRequest(), context);
    await vi.waitFor(() => expect(service.snapshot(context).active).toHaveLength(1));
    const cancellation: ToolActionCancellation = {
      actionId: ids.action as never,
      correlationId: ids.correlation as never,
      authority,
      reason: "user-requested",
    };
    await expect(service.cancel(cancellation, context)).resolves.toBe(true);
    await expect(running).resolves.toMatchObject({ outcome: "cancelled" });
    await expect(
      service.cancel(cancellation, {
        ...context,
        threadId: "40000000-0000-4000-8000-000000000001",
      }),
    ).resolves.toBe(false);
  });

  it("aborts owned actions and waits for their process cleanup before closing", async () => {
    const execute = discoveryExecutor();
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    let releaseCleanup: (() => void) | undefined;
    let abortObserved = false;
    execute.mockImplementation(
      async (_input: unknown, signal?: AbortSignal) =>
        await new Promise((resolve) => {
          if (signal?.aborted) {
            abortObserved = true;
            releaseCleanup = () =>
              resolve(processResult("", { termination: "cancelled", exitCode: null }));
            return;
          }
          signal?.addEventListener(
            "abort",
            () => {
              abortObserved = true;
              releaseCleanup = () =>
                resolve(processResult("", { termination: "cancelled", exitCode: null }));
            },
            { once: true },
          );
        }),
    );
    const running = service.execute(buildRequest(), context);
    await vi.waitFor(() => expect(service.snapshot(context).active).toHaveLength(1));

    let closeResolved = false;
    const closing = service.close().then(() => {
      closeResolved = true;
    });
    await vi.waitFor(() => expect(abortObserved).toBe(true));
    await Promise.resolve();
    expect(closeResolved).toBe(false);

    releaseCleanup?.();
    await expect(running).resolves.toMatchObject({ outcome: "cancelled", cleanup: "complete" });
    await expect(closing).resolves.toBeUndefined();
    expect(service.snapshot(context).active).toEqual([]);
  });

  it("serializes active receipt persistence across overlapping actions", async () => {
    const execute = discoveryExecutor();
    let releasePersistence: (() => void) | undefined;
    let persistenceCalls = 0;
    let concurrentPersistence = 0;
    let maximumConcurrentPersistence = 0;
    const service = new AppleToolchainService({
      execute,
      persistReceipts: async () => {
        persistenceCalls += 1;
        concurrentPersistence += 1;
        maximumConcurrentPersistence = Math.max(
          maximumConcurrentPersistence,
          concurrentPersistence,
        );
        if (persistenceCalls === 1) {
          await new Promise<void>((resolve) => {
            releasePersistence = resolve;
          });
        }
        concurrentPersistence -= 1;
      },
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);

    const first = service.execute(buildRequest(), context);
    const second = service.execute(
      buildRequest({
        actionId: "30000000-0000-4000-8000-000000000013" as never,
        correlationId: "30000000-0000-4000-8000-000000000014" as never,
      }),
      context,
    );
    await vi.waitFor(() => expect(service.snapshot(context).active).toHaveLength(2));
    await Promise.resolve();
    expect(maximumConcurrentPersistence).toBe(1);
    releasePersistence?.();
    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
    expect(service.snapshot(context).active).toEqual([]);
  });

  it("reconciles a stale launched app as interrupted and performs scoped cleanup", async () => {
    const execute = vi.fn(async () => processResult("ok\n"));
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    const evidence = await service.reconcileAfterRestart(
      [
        {
          actionId: ids.action,
          correlationId: ids.correlation,
          authority,
          threadId: ids.thread,
          checkoutId: ids.checkout,
          kind: "run",
          simulatorId: ids.simulator,
          bundleIdentifier: "app.octant.fixture",
          startedAt: "2026-07-27T19:59:00.000Z",
        },
      ],
      context,
    );
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        argv: ["xcrun", "simctl", "terminate", ids.simulator, "app.octant.fixture"],
      }),
      undefined,
    );
    expect(evidence).toEqual([
      expect.objectContaining({ outcome: "interrupted", cleanup: "complete" }),
    ]);
  });

  it("reads an app's log by its executable's process or its subsystem, without leaking project paths", async () => {
    const base = discoveryExecutor();
    const execute = vi.fn(async (input: Parameters<typeof base>[0]) => {
      const command = input.argv.join(" ");
      if (command.startsWith("xcrun simctl appinfo")) {
        return processResult(
          '{\n    CFBundleDisplayName = Fixture;\n    CFBundleExecutable = "Fixture App";\n    CFBundleIdentifier = "app.octant.fixture";\n}\n',
        );
      }
      if (command.includes("log show")) {
        return processResult(
          `Timestamp               Ty Process[PID:TID]\n2026-11-05 10:00:00.000 E  Fixture App[42:7] loaded ${context.checkoutRoot}/secret.swift\n`,
        );
      }
      return base(input);
    });
    const artifacts = new Map<string, Uint8Array>();
    const service = new AppleToolchainService({
      execute,
      writeArtifact: async (reference: string, bytes: Uint8Array) => {
        artifacts.set(reference, bytes);
      },
      readArtifact: async (reference: string) => artifacts.get(reference),
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const plan = { ...context, executionPolicy: "plan" as const, approvalValid: false };
    const evidence = await service.execute(simulatorRequest(), plan);
    expect(evidence).toMatchObject({ outcome: "succeeded", truncated: false });
    const commands = execute.mock.calls.map(([input]) => input.argv);
    expect(commands).toContainEqual([
      "xcrun",
      "simctl",
      "appinfo",
      ids.simulator,
      "app.octant.fixture",
    ]);
    expect(commands).toContainEqual([
      "xcrun",
      "simctl",
      "spawn",
      ids.simulator,
      "log",
      "show",
      "--style",
      "compact",
      "--last",
      "5m",
      "--predicate",
      'process == "Fixture App" OR subsystem == "app.octant.fixture"',
    ]);
    expect(evidence.diagnostics).toEqual([
      { severity: "note", message: "logs returned 2 lines from app.octant.fixture" },
    ]);
    expect(JSON.stringify(evidence)).not.toContain(context.checkoutRoot);
    const log = await (service as any).readLogArtifact(evidence.artifacts[0].reference, plan);
    expect(log).toContain("loaded [PROJECT]/secret.swift");
    expect(log).not.toContain(context.checkoutRoot);
    // Another thread holds no such evidence, so it reads nothing.
    expect(
      await (service as any).readLogArtifact(evidence.artifacts[0].reference, {
        ...context,
        threadId: "40000000-0000-4000-8000-000000000001",
      }),
    ).toBeUndefined();
  });

  it("returns the newest log lines when the window holds more than the process capture keeps", async () => {
    const base = discoveryExecutor();
    const full = Array.from(
      { length: 2_000 },
      (_unused, index) => `2026-11-05 10:00:00.000 E  Fixture App[42:7] line ${index}`,
    ).join("\n");
    // The process port keeps a bounded part of an oversized output, and which
    // end follows the launch's retention.
    const cap = 4_096;
    const execute = vi.fn(
      async (input: Parameters<typeof base>[0] & { readonly outputRetention?: string }) => {
        const command = input.argv.join(" ");
        if (command.startsWith("xcrun simctl appinfo")) {
          return processResult('{\n    CFBundleExecutable = "Fixture App";\n}\n');
        }
        if (command.includes("log show")) {
          return processResult(
            input.outputRetention === "newest" ? full.slice(-cap) : full.slice(0, cap),
          );
        }
        return base(input);
      },
    );
    const artifacts = new Map<string, Uint8Array>();
    const service = new AppleToolchainService({
      execute,
      writeArtifact: async (reference: string, bytes: Uint8Array) => {
        artifacts.set(reference, bytes);
      },
      readArtifact: async (reference: string) => artifacts.get(reference),
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const evidence = await service.execute(simulatorRequest(), context);
    expect(evidence.outcome).toBe("succeeded");
    const log = await (service as any).readLogArtifact(evidence.artifacts[0].reference, context);
    expect(log.trim().split("\n").at(-1)).toContain("line 1999");
  });

  it("falls back to the app's subsystem when the installed app's executable cannot be read", async () => {
    const base = discoveryExecutor();
    const execute = vi.fn(async (input: Parameters<typeof base>[0]) => {
      const command = input.argv.join(" ");
      if (command.startsWith("xcrun simctl appinfo")) {
        return processResult("", { exitCode: 1, stderr: "not installed" });
      }
      if (command.includes("log show")) return processResult("");
      return base(input);
    });
    const service = new AppleToolchainService({
      execute,
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const evidence = await service.execute(simulatorRequest({ sinceSeconds: 90 }), context);
    expect(evidence.outcome).toBe("succeeded");
    const shown = execute.mock.calls
      .map(([input]) => input.argv)
      .find((argv) => argv.includes("show"));
    expect(shown?.slice(-4)).toEqual([
      "--last",
      "2m",
      "--predicate",
      'subsystem == "app.octant.fixture"',
    ]);
    expect(evidence.diagnostics[0].message).toContain("executable could not be read");
  });

  it("hands back the newest three crash reports whose header names the app, and none for others", async () => {
    const reports = await mkdtemp(join(tmpdir(), "octant-crash-reports-"));
    try {
      const header = (bundleID: string) =>
        `${JSON.stringify({ app_name: "Fixture", bundleID, name: "Fixture" })}\n`;
      const write = async (name: string, body: string, minutesAgo: number) => {
        const path = join(reports, name);
        await writeFile(path, body);
        const at = new Date(Date.parse("2026-11-05T10:00:00.000Z") - minutesAgo * 60_000);
        await utimes(path, at, at);
      };
      await write("Fixture-1.ips", `${header("app.octant.fixture")}{"exception":"first"}`, 40);
      await write("Fixture-2.ips", `${header("app.octant.fixture")}{"exception":"second"}`, 30);
      await write("Fixture-3.ips", `${header("app.octant.fixture")}${"x".repeat(20_000)}`, 20);
      await write("Fixture-4.ips", `${header("app.octant.fixture")}{"exception":"newest"}`, 10);
      await write("Other-1.ips", `${header("com.example.other")}{"exception":"other"}`, 1);
      await write("Fixture-5.crash", `${header("app.octant.fixture")}{}`, 0);
      await symlink(join(reports, "Fixture-1.ips"), join(reports, "Fixture-link.ips"));

      const base = discoveryExecutor();
      const written: Uint8Array[] = [];
      const service = new AppleToolchainService({
        execute: vi.fn(async (input: Parameters<typeof base>[0]) => {
          const command = input.argv.join(" ");
          if (command.startsWith("xcrun simctl appinfo")) {
            return processResult("{\n    CFBundleExecutable = Fixture;\n}\n");
          }
          if (command.includes("log show")) return processResult("a line\n");
          return base(input);
        }),
        writeArtifact: async (_reference: string, bytes: Uint8Array) => {
          written.push(bytes);
        },
        diagnosticReportsDirectory: reports,
        realpath: async (path: string) => path,
        now: () => "2026-07-27T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      });
      await service.discover(discoveryRequest, context);
      const evidence = await service.execute(simulatorRequest({ includeCrashes: true }), context);
      expect(evidence).toMatchObject({ outcome: "succeeded", truncated: true });
      expect(evidence.diagnostics[0].message).toBe(
        "logs returned 1 line from app.octant.fixture and 3 crash reports",
      );
      const log = new TextDecoder().decode(written[0]);
      const named = [...log.matchAll(/^--- (\S+\.ips) /gm)].map((match) => match[1]);
      expect(named).toEqual(["Fixture-4.ips", "Fixture-3.ips", "Fixture-2.ips"]);
      expect(log).not.toContain("other");
      // Each report keeps only its start.
      expect(log.length).toBeLessThan(3 * 8 * 1024 + 1_024);
    } finally {
      rmSync(reports, { recursive: true, force: true });
    }
  });

  it("keeps a crash report whose first 8 KiB end inside a character", async () => {
    const reports = await mkdtemp(join(tmpdir(), "octant-crash-reports-"));
    try {
      const header = `${JSON.stringify({ app_name: "Fixture", bundleID: "app.octant.fixture" })}\n`;
      // "é" is two bytes and starts at byte 8191, so the read stops between them.
      const body = `${header}${"x".repeat(8_191 - header.length)}é${"y".repeat(100)}`;
      await writeFile(join(reports, "Fixture-1.ips"), body);

      const base = discoveryExecutor();
      const written: Uint8Array[] = [];
      const service = new AppleToolchainService({
        execute: vi.fn(async (input: Parameters<typeof base>[0]) => {
          const command = input.argv.join(" ");
          if (command.startsWith("xcrun simctl appinfo")) {
            return processResult("{\n    CFBundleExecutable = Fixture;\n}\n");
          }
          if (command.includes("log show")) return processResult("a line\n");
          return base(input);
        }),
        writeArtifact: async (_reference: string, bytes: Uint8Array) => {
          written.push(bytes);
        },
        diagnosticReportsDirectory: reports,
        realpath: async (path: string) => path,
        now: () => "2026-07-27T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      });
      await service.discover(discoveryRequest, context);
      const evidence = await service.execute(simulatorRequest({ includeCrashes: true }), context);
      expect(evidence).toMatchObject({ outcome: "succeeded", truncated: true });
      expect(evidence.diagnostics[0].message).toBe(
        "logs returned 1 line from app.octant.fixture and 1 crash reports",
      );
      const log = new TextDecoder().decode(written[0]);
      expect(log).toContain("--- Fixture-1.ips ");
      expect(log).toContain("x".repeat(100));
      expect(log).not.toContain("é");
    } finally {
      rmSync(reports, { recursive: true, force: true });
    }
  });

  it("reconciles the shared Simulator state after owned boot and shutdown", async () => {
    const execute = discoveryExecutor();
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const cached = service.snapshot(context).simulators[0];
    expect(cached?.state).toBe("booted");
    execute.mockResolvedValue(processResult("ok\n"));
    await service.execute(
      simulatorRequest({ kind: "shutdown", approval: buildRequest().approval }),
      context,
    );
    expect(service.snapshot(context).simulators[0]?.state).toBe("shutdown");
  });

  it("lists a Simulator created after discovery on a later snapshot, reading the device list at most once per interval", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-07-27T20:00:00.000Z"));
      const created = "30000000-0000-4000-8000-000000000030";
      let listed = false;
      let listReads = 0;
      const base = discoveryExecutor();
      const execute = vi.fn(async (input: Parameters<typeof base>[0]) => {
        if (input.argv.join(" ") === "xcrun simctl list devices available --json" && listed) {
          listReads += 1;
          return processResult(
            JSON.stringify({
              devices: {
                "com.apple.CoreSimulator.SimRuntime.iOS-18-5": [
                  { name: "iPhone 16", udid: ids.simulator, state: "Booted", isAvailable: true },
                  { name: "iPhone 18 Pro", udid: created, state: "Shutdown", isAvailable: true },
                ],
              },
            }),
          );
        }
        return base(input);
      });
      const service = new AppleToolchainService({
        execute,
        realpath: async (path: string) => path,
        now: () => "2026-07-27T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      });
      await service.discover(discoveryRequest, context);
      listed = true;
      vi.setSystemTime(new Date("2026-07-27T20:01:00.000Z"));

      service.snapshot(context);
      service.snapshot(context);
      await vi.waitFor(() =>
        expect(service.snapshot(context).simulators).toContainEqual(
          expect.objectContaining({ name: "iPhone 18 Pro", state: "shutdown" }),
        ),
      );
      expect(listReads).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a Simulator created while the pane is open on the first poll that can see it, even when the poll lands a few milliseconds early", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-07-27T20:00:00.000Z"));
      const created = "30000000-0000-4000-8000-000000000030";
      let listed = false;
      const base = discoveryExecutor();
      const execute = vi.fn(async (input: Parameters<typeof base>[0]) => {
        if (input.argv.join(" ") === "xcrun simctl list devices available --json" && listed) {
          return processResult(
            JSON.stringify({
              devices: {
                "com.apple.CoreSimulator.SimRuntime.iOS-18-5": [
                  { name: "iPhone 16", udid: ids.simulator, state: "Booted", isAvailable: true },
                  { name: "iPhone 18 Pro", udid: created, state: "Shutdown", isAvailable: true },
                ],
              },
            }),
          );
        }
        return base(input);
      });
      const service = new AppleToolchainService({
        execute,
        realpath: async (path: string) => path,
        now: () => "2026-07-27T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      });
      await service.discover(discoveryRequest, context);
      // The pane's first read, straight after discovery, sees only the first device.
      await service.refreshedSnapshot(context);
      await vi.advanceTimersByTimeAsync(5_000);
      listed = true;
      // The pane polls every 15 s, and a tick may land slightly early.
      await vi.advanceTimersByTimeAsync(14_990);
      const polled = await service.refreshedSnapshot(context);
      expect(polled.simulators).toContainEqual(
        expect.objectContaining({ name: "iPhone 18 Pro", state: "shutdown" }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["pane refresh", "boot"],
    ["state probe", "boot"],
    ["pane refresh", "test"],
    ["state probe", "test"],
    ["discovery", "test"],
  ] as const)("ignores a stale shutdown from a %s after a newer %s", async (source, operation) => {
    const base = discoveryExecutor();
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let delayed = false;
    const service = new AppleToolchainService({
      execute: async (input: Parameters<typeof base>[0]) => {
        if (
          input.argv.includes("build-for-testing") ||
          input.argv.includes("test-without-building")
        )
          return processResult("ok");
        if (input.argv[1] !== "simctl") return base(input);
        if (input.argv[2] === "boot" || input.argv[2] === "bootstatus") return processResult("ok");
        if (delayed) {
          started.resolve();
          await resume.promise;
        }
        return processResult(
          JSON.stringify({
            devices: {
              "com.apple.CoreSimulator.SimRuntime.iOS-18-5": [
                { name: "Phone", udid: ids.simulator, state: "Shutdown", isAvailable: true },
              ],
            },
          }),
        );
      },
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => ids.action,
    });
    try {
      await service.discover(discoveryRequest, context);
      delayed = true;
      const pending =
        source === "pane refresh"
          ? service.refreshedSnapshot(context)
          : source === "discovery"
            ? service.discover(discoveryRequest, context)
            : service.simulatorStateNow(ids.simulator as never, context);
      await started.promise;
      const owner = {
        id: ids.thread as never,
        title: "Boot",
        projectId: ids.project as never,
        bindingRevisionId: ids.root as never,
        checkoutId: ids.checkout as never,
      };
      const use = { id: ids.simulator, owner, actor: owner.id, operation, input: false };
      const claim = service.ownership.begin(use);
      if (claim.kind !== "claimed") throw new Error(claim.error);
      const retired = vi.fn();
      service.ownership.childBoot(ids.simulator, ids.thread, retired);
      const boot = await service.execute(
        operation === "boot"
          ? simulatorRequest({ kind: "boot", approval: buildRequest().approval })
          : buildRequest({ kind: "test" }),
        context,
      );
      claim.finish(boot.outcome === "succeeded");
      expect(boot.outcome).toBe("succeeded");
      resume.resolve();
      await pending;
      expect(retired).not.toHaveBeenCalled();
      expect(
        service.ownership.refusal({
          ...use,
          owner: { ...owner, id: ids.action as never },
        })?.error,
      ).toBe("device-in-use");
      if (operation === "boot")
        expect(service.snapshot(context).simulators[0]?.state).toBe("booted");
    } finally {
      resume.resolve();
      await service.close();
    }
  });

  it("boots a Simulator created after discovery by reading the device list again", async () => {
    const created = "30000000-0000-4000-8000-000000000030";
    let listed = false;
    const base = discoveryExecutor();
    const execute = vi.fn(async (input: Parameters<typeof base>[0]) => {
      if (input.argv.join(" ") === "xcrun simctl list devices available --json" && listed) {
        return processResult(
          JSON.stringify({
            devices: {
              "com.apple.CoreSimulator.SimRuntime.iOS-18-5": [
                { name: "iPhone 16", udid: ids.simulator, state: "Booted", isAvailable: true },
                { name: "iPhone 18 Pro", udid: created, state: "Shutdown", isAvailable: true },
              ],
            },
          }),
        );
      }
      if (input.argv[1] === "simctl" && input.argv[2] === "boot") return processResult("ok\n");
      if (input.argv[1] === "simctl" && input.argv[2] === "bootstatus")
        return processResult("ok\n");
      return base(input);
    });
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    listed = true;

    const booted = await service.execute(
      simulatorRequest({
        kind: "boot",
        simulatorId: created as never,
        approval: buildRequest().approval,
      }),
      context,
    );

    expect(booted.outcome).toBe("succeeded");
    expect(service.snapshot(context).simulators).toContainEqual(
      expect.objectContaining({ name: "iPhone 18 Pro", state: "booted" }),
    );
  });

  it.each([
    { was: "Shutdown", is: "Booted", kind: "terminate", outcome: "succeeded" },
    { was: "Shutdown", is: "Shutdown", kind: "terminate", outcome: "invalid-destination" },
    { was: "Booted", is: "Shutdown", kind: "boot", outcome: "succeeded" },
    { was: "Booted", is: "Booted", kind: "boot", outcome: "invalid-destination" },
  ] as const)(
    "answers $kind with $outcome for a Simulator last seen $was that is now $is",
    async ({ was, is, kind, outcome }) => {
      let state: string = was;
      const base = discoveryExecutor();
      const execute = vi.fn(async (input: Parameters<typeof base>[0]) => {
        if (input.argv.join(" ") === "xcrun simctl list devices available --json") {
          return processResult(
            JSON.stringify({
              devices: {
                "com.apple.CoreSimulator.SimRuntime.iOS-18-5": [
                  { name: "iPhone 16", udid: ids.simulator, state, isAvailable: true },
                ],
              },
            }),
          );
        }
        if (input.argv[1] === "simctl" && input.argv[2] !== "list") return processResult("ok\n");
        return base(input);
      });
      const service = new AppleToolchainService({
        execute,
        realpath: async (path: string) => path,
        now: () => "2026-07-27T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      });
      await service.discover(discoveryRequest, context);
      // Something other than Octant starts or stops it.
      state = is;

      const answered = await service.execute(
        simulatorRequest({ kind, approval: buildRequest().approval }),
        context,
      );

      expect(answered.outcome).toBe(outcome);
      await service.close();
    },
  );

  it("lets a cancel stop an action that is still reading the device list for a new Simulator", async () => {
    const created = "30000000-0000-4000-8000-000000000030";
    let listed = false;
    const base = discoveryExecutor();
    const controlled: string[] = [];
    const execute = vi.fn(async (input: Parameters<typeof base>[0], signal?: AbortSignal) => {
      if (input.argv.join(" ") === "xcrun simctl list devices available --json" && listed) {
        return await new Promise<ReturnType<typeof processResult>>((resolve) => {
          signal?.addEventListener(
            "abort",
            () => resolve(processResult("", { termination: "cancelled", exitCode: null })),
            { once: true },
          );
        });
      }
      if (input.argv[1] === "simctl") controlled.push(input.argv[2] ?? "");
      return base(input);
    });
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    listed = true;

    const running = service.execute(
      simulatorRequest({
        kind: "boot",
        simulatorId: created as never,
        approval: buildRequest().approval,
      }),
      context,
    );
    await vi.waitFor(() => expect(service.snapshot(context).active).toHaveLength(1));
    await expect(
      service.cancel(
        {
          actionId: ids.action as never,
          correlationId: ids.correlation as never,
          authority,
          reason: "user-requested",
        },
        context,
      ),
    ).resolves.toBe(true);
    await running;
    expect(controlled).not.toContain("boot");
  });

  it("puts a Simulator back to shutdown when boot does not become ready, so Boot can be offered again", async () => {
    const execute = discoveryExecutor();
    const service = new AppleToolchainService({
      execute,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    execute.mockResolvedValue(processResult("ok\n"));
    await service.execute(
      simulatorRequest({
        kind: "shutdown",
        actionId: "30000000-0000-4000-8000-000000000021" as never,
        approval: buildRequest().approval,
      }),
      context,
    );
    expect(service.snapshot(context).simulators[0]?.state).toBe("shutdown");
    execute.mockResolvedValue(processResult("", { exitCode: 1, stderr: "Unable to boot" }));
    const failed = await service.execute(
      simulatorRequest({
        kind: "boot",
        actionId: "30000000-0000-4000-8000-000000000022" as never,
        approval: buildRequest().approval,
      }),
      context,
    );
    expect(failed.outcome).not.toBe("succeeded");
    expect(service.snapshot(context).simulators[0]?.state).toBe("shutdown");
    execute.mockResolvedValue(processResult("ok\n"));
    const retried = await service.execute(
      simulatorRequest({
        kind: "boot",
        actionId: "30000000-0000-4000-8000-000000000023" as never,
        approval: buildRequest().approval,
      }),
      context,
    );
    expect(retried.outcome).toBe("succeeded");
    expect(service.snapshot(context).simulators[0]?.state).toBe("booted");
  });

  it("stamps an in-app pane request on the snapshot for that thread only", async () => {
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const simulatorId = service.snapshot(context).simulators[0]?.simulatorId;
    if (simulatorId === undefined) throw new Error("expected a discovered Simulator");
    const opened = (
      service as unknown as {
        requestPaneOpen: (
          scope: ExecutionContext,
          id: typeof simulatorId,
        ) => {
          readonly paneOpenRequest?: {
            readonly requestId: string;
            readonly simulatorId: typeof simulatorId;
            readonly requestedAt: string;
          };
        };
      }
    ).requestPaneOpen(context, simulatorId);
    expect(opened.paneOpenRequest).toEqual({
      requestId: "30000000-0000-4000-8000-000000000012",
      simulatorId,
      projectPath: discoveryRequest.projectPath,
      requestedAt: "2026-07-27T20:00:00.000Z",
    });
    expect(
      service.snapshot({
        ...context,
        threadId: "30000000-0000-4000-8000-000000000099" as never,
      }).paneOpenRequest,
    ).toBeUndefined();
    const other = { ...context, threadId: "30000000-0000-4000-8000-000000000099" as never };
    service.requestPaneOpen(other, simulatorId);
    expect(service.snapshot(context).paneOpenRequest).toEqual(opened.paneOpenRequest);
    expect(service.snapshot(other).paneOpenRequest).toBeDefined();
    for (let index = 0; index < 256; index += 1) {
      service.requestPaneOpen(
        { ...context, threadId: `40000000-0000-4000-8000-${String(index).padStart(12, "0")}` },
        simulatorId,
      );
      if (index === 128) service.requestPaneOpen(context, simulatorId);
    }
    expect(service.snapshot(other).paneOpenRequest).toBeUndefined();
    expect(service.snapshot(context).paneOpenRequest).toBeDefined();
  });

  it("keeps a shutdown that finished while a slower discovery was still reading", async () => {
    const base = discoveryExecutor();
    let releaseProjectProbe!: () => void;
    const projectProbeHeld = new Promise<void>((resolve) => {
      releaseProjectProbe = resolve;
    });
    let holdProjectProbe = false;
    const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) => {
      const command = input.argv.join(" ");
      if (command.includes("simctl shutdown")) return processResult("ok\n");
      if (holdProjectProbe && command.includes("-list -json")) await projectProbeHeld;
      return base(input);
    });
    const service = new AppleToolchainService({
      execute: execute as never,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);

    // The discovery has read the device list as booted and is now stuck on
    // the project probe; the shutdown completes before it returns.
    holdProjectProbe = true;
    const slowDiscovery = service.discover(discoveryRequest, context);
    await vi.waitFor(() =>
      expect(
        execute.mock.calls.filter(([input]) => input.argv.join(" ").includes("-list -json")),
      ).toHaveLength(2),
    );
    await service.execute(
      simulatorRequest({ kind: "shutdown", approval: buildRequest().approval }),
      context,
    );
    expect(service.snapshot(context).simulators[0]?.state).toBe("shutdown");
    releaseProjectProbe();
    const discovered = await slowDiscovery;

    expect(discovered.kind).toBe("discovered");
    if (discovered.kind !== "discovered") return;
    expect(discovered.simulators[0]?.state).toBe("shutdown");
    expect(service.snapshot(context).simulators[0]?.state).toBe("shutdown");
  });

  it("captures the Simulator screen into a file it reads back and removes, never onto the checkout", async () => {
    const execute = discoveryExecutor();
    const artifacts = new Map<string, Uint8Array>();
    const writeArtifact = vi.fn(async (reference: string, bytes: Uint8Array) => {
      artifacts.set(reference, bytes);
    });
    const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
    const service = new AppleToolchainService({
      execute,
      captureDirectory,
      writeArtifact,
      readArtifact: async (reference: string) => artifacts.get(reference),
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);
    // Xcode 27's simctl writes the PNG to the path it is given and reports
    // that path on stdout; a `-` would become a file named `-` in the cwd.
    execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
      const target = input.argv.at(-1)!;
      await writeFile(target, png);
      return processResult(`Wrote screenshot to: ${target}\n`);
    });

    const evidence = await service.execute(
      simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined }),
      context,
    );

    expect(evidence.outcome).toBe("succeeded");
    expect(evidence.kind).toBe("screenshot");
    const screenshot = evidence.artifacts.find(
      (artifact: { readonly kind: string }) => artifact.kind === "screenshot",
    );
    expect(screenshot).toBeDefined();
    expect(artifacts.get(screenshot!.reference)).toEqual(png);
    const command = execute.mock.calls.at(-1)?.[0] as {
      readonly argv: ReadonlyArray<string>;
      readonly additionalWriteRoots?: ReadonlyArray<string>;
    };
    expect(command.argv.slice(0, 7)).toEqual([
      "xcrun",
      "simctl",
      "io",
      ids.simulator,
      "screenshot",
      "--type",
      "png",
    ]);
    // The launch that writes the capture is the only launch granted the
    // directory it lands in.
    expect(command.additionalWriteRoots).toEqual([captureDirectory]);
    const capturePath = command.argv[7]!;
    expect(dirname(capturePath)).toBe(captureDirectory);
    expect(capturePath).not.toBe("-");
    expect(existsSync(capturePath)).toBe(false);
    // The capture path is host-private; the log keeps simctl's own line.
    const log = evidence.artifacts.find(
      (artifact: { readonly kind: string }) => artifact.kind === "log",
    );
    expect(new TextDecoder().decode(artifacts.get(log!.reference))).toContain(
      "Wrote screenshot to:",
    );

    const readBack = await service.readScreenshotArtifact(screenshot!.reference, context);
    expect(readBack).toEqual({ kind: "found", bytes: png });
    await expect(
      service.readScreenshotArtifact("apple-screenshot-other", context),
    ).resolves.toEqual({
      kind: "unauthorized",
      message: "Apple screenshot evidence is not available for this thread.",
    });
  });

  it("creates a missing capture directory as a private one before the launch that writes it", async () => {
    const execute = discoveryExecutor();
    const root = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
    const captureDirectory = join(root, "captures", "nested");
    const service = new AppleToolchainService({
      execute,
      captureDirectory,
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
      await writeFile(
        input.argv.at(-1)!,
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      return processResult("");
    });

    const evidence = await service.execute(
      simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined }),
      context,
    );

    expect(evidence.outcome).toBe("succeeded");
    expect((await stat(captureDirectory)).isDirectory()).toBe(true);
    if (process.platform !== "win32") {
      // Windows has no POSIX mode bits to assert.
      expect((await stat(captureDirectory)).mode & 0o777).toBe(0o700);
    }
  });

  it("reports a capture directory it cannot create instead of launching the screenshot", async () => {
    const execute = discoveryExecutor();
    const root = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
    const blockingFile = join(root, "blocking");
    await writeFile(blockingFile, new Uint8Array([1]));
    const service = new AppleToolchainService({
      execute,
      captureDirectory: join(blockingFile, "captures"),
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    execute.mockClear();

    const evidence = await service.execute(
      simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined }),
      context,
    );

    expect(evidence.outcome).not.toBe("succeeded");
    expect(execute).not.toHaveBeenCalled();
  });

  it("removes the captured file even when the screenshot artifact cannot be stored", async () => {
    const execute = discoveryExecutor();
    const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
    const service = new AppleToolchainService({
      execute,
      captureDirectory,
      writeArtifact: async (reference: string) => {
        if (reference.startsWith("apple-screenshot-")) throw new Error("ENOSPC: no space left");
      },
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    let capturePath: string | undefined;
    execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
      capturePath = input.argv.at(-1)!;
      await writeFile(
        capturePath,
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      return processResult(`Wrote screenshot to: ${capturePath}\n`);
    });

    const evidence = await service.execute(
      simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined }),
      context,
    );

    expect(evidence.outcome).not.toBe("succeeded");
    expect(capturePath).toBeDefined();
    expect(existsSync(capturePath!)).toBe(false);
  });

  it("clears a capture left behind by a process that outlived its action before taking the next one", async () => {
    const execute = discoveryExecutor();
    const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
    const leftover = join(
      captureDirectory,
      "octant-apple-capture-local-30000000-0000-4000-8000-0000000000aa.png",
    );
    const recent = join(
      captureDirectory,
      "octant-apple-capture-local-30000000-0000-4000-8000-0000000000bb.png",
    );
    const unrelated = join(captureDirectory, "someone-elses.png");
    for (const path of [leftover, recent, unrelated]) await writeFile(path, new Uint8Array([1]));
    const old = new Date(Date.now() - 5 * 60_000);
    await utimes(leftover, old, old);
    await utimes(unrelated, old, old);
    const service = new AppleToolchainService({
      execute,
      captureDirectory,
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
      await writeFile(
        input.argv.at(-1)!,
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      return processResult("");
    });

    await service.execute(
      simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined }),
      context,
    );

    expect(existsSync(leftover)).toBe(false);
    // A capture another action may still be writing, and files that are not ours, stay.
    expect(existsSync(recent)).toBe(true);
    expect(existsSync(unrelated)).toBe(true);
  });

  it("leaves the file of a capture that is still running, however long it has been", async () => {
    const execute = discoveryExecutor();
    const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
    const artifacts = new Map<string, Uint8Array>();
    const service = new AppleToolchainService({
      execute,
      captureDirectory,
      writeArtifact: async (reference: string, bytes: Uint8Array) => {
        artifacts.set(reference, bytes);
      },
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    let releaseSlowCapture!: () => void;
    const slowCaptureHeld = new Promise<void>((resolve) => {
      releaseSlowCapture = resolve;
    });
    let slowPath = "";
    execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
      const path = input.argv.at(-1)!;
      await writeFile(path, png);
      if (slowPath === "") {
        // The first capture wrote its file long ago and its process is still going.
        slowPath = path;
        const old = new Date(Date.now() - 5 * 60_000);
        await utimes(path, old, old);
        await slowCaptureHeld;
      }
      return processResult("");
    });
    const slowAction = "30000000-0000-4000-8000-0000000000c1";
    const quickAction = "30000000-0000-4000-8000-0000000000c2";

    const slow = service.execute(
      simulatorRequest({
        kind: "screenshot",
        bundleIdentifier: undefined,
        actionId: slowAction as never,
      }),
      context,
    );
    await vi.waitFor(() => expect(slowPath).not.toBe(""));
    await service.execute(
      simulatorRequest({
        kind: "screenshot",
        bundleIdentifier: undefined,
        actionId: quickAction as never,
      }),
      context,
    );
    expect(existsSync(slowPath)).toBe(true);
    releaseSlowCapture();

    expect((await slow).outcome).toBe("succeeded");
    expect(artifacts.get(`apple-screenshot-${slowAction}`)).toEqual(png);
  });

  it("removes a file written after the capture that asked for it was given up on", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const execute = discoveryExecutor();
      const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
      const service = new AppleToolchainService({
        execute,
        captureDirectory,
        writeArtifact: async () => undefined,
        realpath: async (path: string) => path,
        now: () => "2026-07-27T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      });
      await service.discover(discoveryRequest, context);
      let capturePath = "";
      execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
        capturePath = input.argv.at(-1)!;
        // The command is given up on; its process is still out there.
        return { ...processResult(""), termination: "timed-out" as const, exitCode: null };
      });

      await service.execute(
        simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined }),
        context,
      );
      // The abandoned process writes its file after the action already cleaned up.
      await writeFile(
        capturePath,
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      await vi.advanceTimersByTimeAsync(61_000);

      await vi.waitFor(() => expect(existsSync(capturePath)).toBe(false));
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps coming back for a file when the host could not confirm the capture's process ended", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const execute = discoveryExecutor();
      const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
      const service = new AppleToolchainService({
        execute,
        captureDirectory,
        writeArtifact: async () => undefined,
        realpath: async (path: string) => path,
        now: () => "2026-07-27T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      });
      await service.discover(discoveryRequest, context);
      let capturePath = "";
      execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
        capturePath = input.argv.at(-1)!;
        // It exited, but the host could not confirm its whole process group did.
        return processResult("", { exitCode: 1, cleanupUncertain: true });
      });

      await service.execute(
        simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined }),
        context,
      );
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      // Written after the first return visit already passed.
      await writeFile(
        capturePath,
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      await vi.advanceTimersByTimeAsync(4 * 60_000);

      await vi.waitFor(() => expect(existsSync(capturePath)).toBe(false));
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves a retried capture's file alone when an earlier attempt's return visit comes round", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const execute = discoveryExecutor();
      const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
      const artifacts = new Map<string, Uint8Array>();
      const service = new AppleToolchainService({
        execute,
        captureDirectory,
        writeArtifact: async (reference: string, bytes: Uint8Array) => {
          artifacts.set(reference, bytes);
        },
        realpath: async (path: string) => path,
        now: () => "2026-07-27T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      });
      await service.discover(discoveryRequest, context);
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      let attempt = 0;
      let capturePath = "";
      let releaseRetry!: () => void;
      let markRetryWritten!: () => void;
      const retryHeld = new Promise<void>((resolve) => {
        releaseRetry = resolve;
      });
      const retryWritten = new Promise<void>((resolve) => {
        markRetryWritten = resolve;
      });
      execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
        attempt += 1;
        capturePath = input.argv.at(-1)!;
        if (attempt === 1) {
          return { ...processResult(""), termination: "timed-out" as const, exitCode: null };
        }
        await writeFile(capturePath, png);
        markRetryWritten();
        await retryHeld;
        return processResult("");
      });
      const request = simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined });

      await service.execute(request, context);
      // The same action is asked for again and is still capturing a minute later.
      const retried = service.execute(request, context);
      await vi.waitFor(() => expect(attempt).toBe(2));
      // The mock's counter lands before its write settles, so waiting on the
      // attempt alone lets the return visit run ahead of the retried capture's
      // file — on a busy host the file check below then sees nothing.
      await retryWritten;
      await vi.advanceTimersByTimeAsync(61_000);
      // A removal runs off the event loop; give it real time to have happened.
      vi.useRealTimers();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(existsSync(capturePath)).toBe(true);
      releaseRetry();

      expect((await retried).outcome).toBe("succeeded");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the capture's own result when its file cannot be cleaned up", async () => {
    const execute = discoveryExecutor();
    const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
    const service = new AppleToolchainService({
      execute,
      captureDirectory,
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
      // Something else in the shared temporary root put a full directory there.
      await mkdir(join(input.argv.at(-1)!, "inside"), { recursive: true });
      return processResult("", { exitCode: 1, stderr: "Invalid device state" });
    });

    const evidence = await service.execute(
      simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined }),
      context,
    );

    // The command failed, and that is what is recorded — not "interrupted"
    // because a directory could not be removed afterwards.
    expect(evidence.outcome).toBe("failed");
  });

  it("gives every attempt at a capture its own file, so an abandoned writer cannot touch a retry", async () => {
    const execute = discoveryExecutor();
    const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
    const service = new AppleToolchainService({
      execute,
      captureDirectory,
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const paths: string[] = [];
    execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
      paths.push(input.argv.at(-1)!);
      return { ...processResult(""), termination: "timed-out" as const, exitCode: null };
    });
    const request = simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined });

    await service.execute(request, context);
    await service.execute(request, context);

    expect(paths).toHaveLength(2);
    expect(paths[0]).not.toBe(paths[1]);
    for (const path of paths)
      expect(path.startsWith(join(captureDirectory, "octant-apple-capture-"))).toBe(true);
  });

  it("reports a capture too large to keep as failed, with the reason, not as interrupted", async () => {
    const execute = discoveryExecutor();
    const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
    const writeArtifact = vi.fn(async (_reference: string, bytes: Uint8Array) => {
      // The production store refuses anything above 16 MiB.
      if (bytes.byteLength > 16 * 1024 * 1024) throw new Error("Apple artifact is invalid.");
    });
    const service = new AppleToolchainService({
      execute,
      captureDirectory,
      writeArtifact,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
      const oversized = new Uint8Array(17 * 1024 * 1024);
      oversized.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      await writeFile(input.argv.at(-1)!, oversized);
      return processResult("");
    });

    const evidence = await service.execute(
      simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined }),
      context,
    );

    expect(evidence.outcome).toBe("failed");
    expect(
      writeArtifact.mock.calls.every(([reference]) => !reference.startsWith("apple-screenshot-")),
    ).toBe(true);
  });

  it("comes back for a leftover that was too young to judge when the service started", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
      const young = join(
        captureDirectory,
        "octant-apple-capture-local-30000000-0000-4000-8000-0000000000ee.png",
      );
      await writeFile(young, new Uint8Array([1]));

      new AppleToolchainService({
        execute: discoveryExecutor(),
        captureDirectory,
        realpath: async (path: string) => path,
        now: () => "2026-07-27T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      });
      // Seconds old at start, so the first pass leaves it; no capture follows.
      // The pass runs off the event loop, so it is given real time to finish
      // before the file is aged — otherwise the pass itself would see it as old.
      const firstPassDone = Date.now() + 200;
      while (Date.now() < firstPassDone) await new Promise((resolve) => setImmediate(resolve));
      expect(existsSync(young)).toBe(true);
      const old = new Date(Date.now() - 5 * 60_000);
      await utimes(young, old, old);
      await vi.advanceTimersByTimeAsync(61_000);

      await vi.waitFor(() => expect(existsSync(young)).toBe(false));
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not let one service instance sweep a capture another instance is still taking", async () => {
    const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
    const execute = discoveryExecutor();
    const options = {
      captureDirectory,
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    };
    const running = new AppleToolchainService({ execute, ...options });
    await running.discover(discoveryRequest, context);
    let capturePath = "";
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
      capturePath = input.argv.at(-1)!;
      await writeFile(
        capturePath,
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      const old = new Date(Date.now() - 5 * 60_000);
      await utimes(capturePath, old, old);
      await held;
      return processResult("");
    });
    const capture = running.execute(
      simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined }),
      context,
    );
    await vi.waitFor(() => expect(capturePath).not.toBe(""));

    // A replacement service in the same process sweeps as it starts.
    new AppleToolchainService({ execute: discoveryExecutor(), ...options });
    const sweepDone = Date.now() + 200;
    while (Date.now() < sweepDone) await new Promise((resolve) => setImmediate(resolve));

    expect(existsSync(capturePath)).toBe(true);
    release();
    expect((await capture).outcome).toBe("succeeded");
  });

  it("reads no more of a capture than it agreed to, even if the file grows under it", async () => {
    const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
    const execute = discoveryExecutor();
    const stored: number[] = [];
    const service = new AppleToolchainService({
      execute,
      captureDirectory,
      writeArtifact: async (_reference: string, bytes: Uint8Array) => {
        stored.push(bytes.byteLength);
      },
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
      // Just over the limit: the size check and the read must agree it is too big.
      const grown = new Uint8Array(16 * 1024 * 1024 + 1);
      grown.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      await writeFile(input.argv.at(-1)!, grown);
      return processResult("");
    });

    const evidence = await service.execute(
      simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined }),
      context,
    );

    expect(evidence.outcome).toBe("failed");
    expect(stored.every((size) => size <= 16 * 1024 * 1024)).toBe(true);
  });

  it("sweeps only its own host's captures when two hosts share a temporary directory", async () => {
    const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
    const mine = join(
      captureDirectory,
      "octant-apple-capture-hosta-30000000-0000-4000-8000-0000000000f1.png",
    );
    const theirs = join(
      captureDirectory,
      "octant-apple-capture-hostb-30000000-0000-4000-8000-0000000000f2.png",
    );
    const old = new Date(Date.now() - 5 * 60_000);
    for (const path of [mine, theirs]) {
      await writeFile(path, new Uint8Array([1]));
      await utimes(path, old, old);
    }

    new AppleToolchainService({
      execute: discoveryExecutor(),
      captureDirectory,
      captureOwner: "hosta",
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });

    await vi.waitFor(() => expect(existsSync(mine)).toBe(false));
    // The other host's capture may still be running; its age proves nothing here.
    expect(existsSync(theirs)).toBe(true);
  });

  it("shrugs off a return visit that cannot remove what it finds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", onRejection);
    try {
      const execute = discoveryExecutor();
      const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
      const service = new AppleToolchainService({
        execute,
        captureDirectory,
        writeArtifact: async () => undefined,
        realpath: async (path: string) => path,
        now: () => "2026-07-27T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      });
      await service.discover(discoveryRequest, context);
      let capturePath = "";
      execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
        capturePath = input.argv.at(-1)!;
        return { ...processResult(""), termination: "timed-out" as const, exitCode: null };
      });
      await service.execute(
        simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined }),
        context,
      );
      // Something else in the shared temporary root put a directory there.
      await mkdir(join(capturePath, "inside"), { recursive: true });

      await vi.advanceTimersByTimeAsync(20 * 60_000);
      vi.useRealTimers();
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(rejections).toEqual([]);
    } finally {
      vi.useRealTimers();
      process.off("unhandledRejection", onRejection);
    }
  });

  it("clears captures a previous run left behind when the service starts", async () => {
    const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
    const leftover = join(
      captureDirectory,
      "octant-apple-capture-local-30000000-0000-4000-8000-0000000000dd.png",
    );
    await writeFile(leftover, new Uint8Array([1]));
    const old = new Date(Date.now() - 5 * 60_000);
    await utimes(leftover, old, old);

    new AppleToolchainService({
      execute: discoveryExecutor(),
      captureDirectory,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });

    await vi.waitFor(() => expect(existsSync(leftover)).toBe(false));
  });

  it("never reads through a link planted where the capture should be, or keeps what is not a PNG", async () => {
    const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
    const secret = join(captureDirectory, "host-secret.txt");
    const pngElsewhere = join(captureDirectory, "someone-elses.png");
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
    await writeFile(secret, "AWS_SECRET_ACCESS_KEY=do-not-leak");
    await writeFile(pngElsewhere, png);
    // Code from the checkout shares this temporary root and knows the file's name.
    const plants: Array<(capturePath: string) => Promise<void>> = [
      (capturePath) => symlink(secret, capturePath),
      (capturePath) => symlink(pngElsewhere, capturePath),
      (capturePath) => link(pngElsewhere, capturePath),
      (capturePath) => writeFile(capturePath, "AWS_SECRET_ACCESS_KEY=do-not-leak"),
    ];
    for (const [index, plant] of plants.entries()) {
      const execute = discoveryExecutor();
      const artifacts = new Map<string, Uint8Array>();
      const service = new AppleToolchainService({
        execute,
        captureDirectory,
        writeArtifact: async (reference: string, bytes: Uint8Array) => {
          artifacts.set(reference, bytes);
        },
        realpath: async (path: string) => path,
        now: () => "2026-07-27T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      });
      await service.discover(discoveryRequest, context);
      execute.mockImplementation(async (input: { readonly argv: ReadonlyArray<string> }) => {
        await plant(input.argv.at(-1)!);
        return processResult("");
      });

      const evidence = await service.execute(
        simulatorRequest({
          kind: "screenshot",
          bundleIdentifier: undefined,
          actionId: `30000000-0000-4000-8000-0000000000e${index}` as never,
        }),
        context,
      );

      expect(evidence.outcome).toBe("failed");
      expect(
        evidence.artifacts.some(
          (artifact: { readonly kind: string }) => artifact.kind === "screenshot",
        ),
      ).toBe(false);
      const kept = [...artifacts.values()]
        .map((bytes) => new TextDecoder().decode(bytes))
        .join(" ");
      expect(kept).not.toContain("do-not-leak");
    }
  });

  it("reports a capture that produced no file as failed instead of recording an empty screen", async () => {
    const execute = discoveryExecutor();
    const artifacts = new Map<string, Uint8Array>();
    const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-capture-test-"));
    const service = new AppleToolchainService({
      execute,
      captureDirectory,
      writeArtifact: async (reference: string, bytes: Uint8Array) => {
        artifacts.set(reference, bytes);
      },
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    execute.mockResolvedValue(processResult("Wrote screenshot to: somewhere-else\n"));

    const evidence = await service.execute(
      simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined }),
      context,
    );

    expect(evidence.outcome).toBe("failed");
    expect(evidence.artifacts.map((artifact: { readonly kind: string }) => artifact.kind)).toEqual([
      "log",
    ]);
    expect(
      evidence.diagnostics.map((item: { readonly message: string }) => item.message),
    ).toContainEqual(expect.stringContaining("no PNG"));
  });

  it("records a failed capture without inventing a screenshot artifact", async () => {
    const execute = discoveryExecutor();
    const writeArtifact = vi.fn(async () => undefined);
    const service = new AppleToolchainService({
      execute,
      writeArtifact,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    execute.mockResolvedValue(processResult("", { exitCode: 1, stderr: "Invalid device state\n" }));

    const evidence = await service.execute(
      simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined }),
      context,
    );

    expect(evidence.outcome).toBe("failed");
    expect(evidence.artifacts.map((artifact: { readonly kind: string }) => artifact.kind)).toEqual([
      "log",
    ]);
  });
});

describe("AppleToolchainService Open URL", () => {
  const actor = {
    kind: "local-user" as const,
    actorId: "30000000-0000-4000-8000-000000000099" as never,
  };
  const url = "https://example.com/reset?token=do-not-keep-this";

  function openUrlService(openurl: { readonly stderr?: string; readonly exitCode?: number }) {
    const discovery = discoveryExecutor();
    const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) =>
      input.argv[2] === "openurl"
        ? processResult("", openurl)
        : await discovery(input as Parameters<typeof discovery>[0]),
    );
    const artifacts = new Map<string, Uint8Array>();
    const service = new AppleToolchainService({
      execute,
      writeArtifact: async (reference: string, bytes: Uint8Array) => {
        artifacts.set(reference, bytes);
      },
      realpath: async (path: string) => path,
      now: () => "2026-10-14T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    const openedWith = () => execute.mock.calls.filter(([input]) => input.argv[2] === "openurl");
    return { service, artifacts, openedWith };
  }

  function openUrlRequest(overrides: Partial<AppleSimulatorRequest> = {}) {
    return simulatorRequest({
      kind: "open-url",
      bundleIdentifier: undefined,
      requestedBy: actor,
      url: url as never,
      approval: { kind: "approved", approvalId: ids.approval as never },
      ...overrides,
    });
  }

  it("opens the approved address on the Simulator as one argument and records only its origin", async () => {
    const { service, artifacts, openedWith } = openUrlService({});
    const gated = { ...context, executionPolicy: "approval-gated" as const, approvalValid: true };
    await service.discover(discoveryRequest, gated);

    const evidence = await service.execute(openUrlRequest(), gated);

    expect(evidence.outcome).toBe("succeeded");
    expect(evidence.requestedBy).toEqual(actor);
    expect(openedWith().map(([input]) => input.argv)).toEqual([
      ["xcrun", "simctl", "openurl", ids.simulator, url],
    ]);
    expect(evidence.diagnostics[0]?.message).toContain("https://example.com");
    expect(JSON.stringify(evidence)).not.toContain("do-not-keep-this");
    for (const bytes of artifacts.values()) {
      expect(new TextDecoder().decode(bytes)).not.toContain("do-not-keep-this");
    }
  });

  it("keeps the address out of a failure even when simctl quotes it back", async () => {
    const { service, artifacts } = openUrlService({
      exitCode: 1,
      stderr: `An error was encountered processing the command: ${url}\n`,
    });
    await service.discover(discoveryRequest, context);

    const evidence = await service.execute(openUrlRequest(), context);

    expect(evidence.outcome).toBe("failed");
    expect(JSON.stringify(evidence)).not.toContain("do-not-keep-this");
    for (const bytes of artifacts.values()) {
      expect(new TextDecoder().decode(bytes)).not.toContain("do-not-keep-this");
    }
  });

  it("asks before every Open URL: no approval, Plan, or an input grant never sends it", async () => {
    const { service, openedWith } = openUrlService({});
    const gated = { ...context, executionPolicy: "approval-gated" as const, approvalValid: false };
    await service.discover(discoveryRequest, gated);

    const unapproved = await service.execute(
      openUrlRequest({ approval: { kind: "not-required" } }),
      gated,
    );
    expect(unapproved.outcome).toBe("unauthorized");

    // Allow input covers taps and typing, not opening an address.
    const underGrant = await service.execute(
      openUrlRequest({
        actionId: "30000000-0000-4000-8000-000000000013" as never,
        approval: { kind: "not-required" },
      }),
      { ...gated, approvalValid: true, inputGranted: true },
    );
    expect(underGrant.outcome).toBe("unauthorized");

    const planned = await service.execute(
      openUrlRequest({ actionId: "30000000-0000-4000-8000-000000000014" as never }),
      { ...context, executionPolicy: "plan" as const },
    );
    expect(planned.outcome).toBe("unauthorized");

    // A person or an agent asks for an address, never the host, even under Full access.
    const byHost = await service.execute(
      openUrlRequest({
        actionId: "30000000-0000-4000-8000-000000000015" as never,
        requestedBy: { kind: "system", actorId: actor.actorId },
      }),
      context,
    );
    expect(byHost.outcome).toBe("unauthorized");
    expect(openedWith()).toEqual([]);
  });

  it("tells the pane this host can open an address and record the screen", async () => {
    const { service } = openUrlService({});
    expect(service.snapshot(context).capabilities).toEqual({ openUrl: true, recordScreen: true });
  });
});

describe("AppleToolchainService screen recording", () => {
  const actor = {
    kind: "local-user" as const,
    actorId: "30000000-0000-4000-8000-000000000099" as never,
  };
  const startId = "30000000-0000-4000-8000-0000000000a1" as never;
  const stopId = "30000000-0000-4000-8000-0000000000a2" as never;

  async function recordingService(
    options: {
      readonly endsAtOnce?: boolean;
      readonly shutdownExitCode?: number;
      readonly recorderSurvives?: boolean;
    } = {},
  ) {
    const discovery = discoveryExecutor();
    const captureDirectory = await mkdtemp(join(tmpdir(), "octant-apple-recording-test-"));
    const artifacts = new Map<string, Uint8Array>();
    let recordedPath: string | undefined;
    const execute = vi.fn(
      async (input: { readonly argv: ReadonlyArray<string> }, signal?: AbortSignal) => {
        if (input.argv[2] === "shutdown") {
          return processResult("", { exitCode: options.shutdownExitCode ?? 0 });
        }
        if (input.argv[3] !== "io" && input.argv[2] !== "io") {
          return await discovery(input as Parameters<typeof discovery>[0]);
        }
        recordedPath = input.argv.at(-1);
        if (options.endsAtOnce === true) return processResult("", { exitCode: 1 });
        // simctl keeps recording until it is told to stop, then closes the file.
        await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve()));
        await writeFile(
          recordedPath!,
          Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 1, 2, 3, 4, 5, 6, 7, 8]),
        );
        return processResult("", {
          termination: "cancelled",
          exitCode: null,
          cleanupUncertain: options.recorderSurvives === true,
        });
      },
    );
    const service = new AppleToolchainService({
      execute: execute as never,
      captureDirectory,
      writeArtifact: async (reference: string, bytes: Uint8Array) => {
        artifacts.set(reference, bytes);
      },
      realpath: async (path: string) => path,
      now: () => "2026-10-14T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    return { service, artifacts, execute, recordedPath: () => recordedPath };
  }

  function recording(kind: "start-recording" | "stop-recording", actionId: never, extra = {}) {
    return simulatorRequest({
      kind,
      actionId,
      bundleIdentifier: undefined,
      requestedBy: actor,
      approval: { kind: "approved", approvalId: ids.approval as never },
      ...extra,
    });
  }

  it("records until stopped, then keeps the video as evidence like a screenshot", async () => {
    const { service, artifacts, execute } = await recordingService();
    const gated = { ...context, executionPolicy: "approval-gated" as const, approvalValid: true };
    await service.discover(discoveryRequest, gated);

    const started = await service.execute(recording("start-recording", startId), gated);
    expect(started.outcome).toBe("succeeded");
    expect(service.snapshot(gated).recordings).toEqual([
      { simulatorId: ids.simulator, startedAt: "2026-10-14T20:00:00.000Z" },
    ]);
    const command = execute.mock.calls.find(([input]) => input.argv.includes("recordVideo"))?.[0];
    expect(command?.argv.slice(0, 5)).toEqual([
      "xcrun",
      "simctl",
      "io",
      ids.simulator,
      "recordVideo",
    ]);

    const stopped = await service.execute(recording("stop-recording", stopId), gated);

    expect(stopped.outcome).toBe("succeeded");
    expect(stopped.artifacts).toContainEqual({
      kind: "recording",
      reference: `apple-recording-${stopId}`,
    });
    expect(artifacts.get(`apple-recording-${stopId}`)?.byteLength).toBe(16);
    expect(service.snapshot(gated).recordings).toEqual([]);
  });

  it("stops the recorder by interrupting it, and refuses a recording whose recorder did not stop", async () => {
    const { service, execute, artifacts } = await recordingService({ recorderSurvives: true });
    await service.discover(discoveryRequest, context);
    await service.execute(recording("start-recording", startId), context);
    const command = execute.mock.calls.find(([input]) => input.argv.includes("recordVideo"))?.[0];
    expect((command as { interruptFirst?: boolean } | undefined)?.interruptFirst).toBe(true);

    const stopped = await service.execute(
      recording("stop-recording", "30000000-0000-4000-8000-0000000000a5" as never),
      context,
    );

    expect(stopped.outcome).toBe("failed");
    expect([...artifacts.keys()].some((key) => key.startsWith("apple-recording-"))).toBe(false);
  });

  it("launches one recorder when two starts arrive together", async () => {
    const { service, execute } = await recordingService();
    await service.discover(discoveryRequest, context);
    const second = "30000000-0000-4000-8000-0000000000a3" as never;

    const [one, two] = await Promise.all([
      service.execute(recording("start-recording", startId), context),
      service.execute(recording("start-recording", second), context),
    ]);

    expect([one.outcome, two.outcome].sort()).toEqual(["failed", "succeeded"]);
    expect(execute.mock.calls.filter(([input]) => input.argv.includes("recordVideo"))).toHaveLength(
      1,
    );
    await service.close();
  });

  it("keeps a recording when the Simulator fails to shut down, and drops it when it does", async () => {
    const shutdown = (actionId: never) =>
      recording("stop-recording", actionId, { kind: "shutdown", requestedBy: undefined });
    const failing = await recordingService({ shutdownExitCode: 1 });
    await failing.service.discover(discoveryRequest, context);
    await failing.service.execute(recording("start-recording", startId), context);
    await failing.service.execute(
      shutdown("30000000-0000-4000-8000-0000000000a4" as never),
      context,
    );
    expect(failing.service.snapshot(context).recordings).toHaveLength(1);
    await failing.service.close();

    const working = await recordingService();
    await working.service.discover(discoveryRequest, context);
    await working.service.execute(recording("start-recording", startId), context);
    await working.service.execute(
      shutdown("30000000-0000-4000-8000-0000000000a4" as never),
      context,
    );
    expect(working.service.snapshot(context).recordings).toEqual([]);
  });

  it("reports a recording that never started and a stop with nothing to stop", async () => {
    const { service } = await recordingService({ endsAtOnce: true });
    await service.discover(discoveryRequest, context);

    const started = await service.execute(recording("start-recording", startId), context);
    expect(started.outcome).toBe("failed");
    expect(service.snapshot(context).recordings).toEqual([]);

    const stopped = await service.execute(recording("stop-recording", stopId), context);
    expect(stopped.outcome).toBe("failed");
    expect(
      stopped.artifacts.some((artifact: { kind: string }) => artifact.kind === "recording"),
    ).toBe(false);
  });

  it("asks before starting, refuses Plan and the host asking on its own, and never asks again to stop", async () => {
    const { service, execute } = await recordingService();
    const gated = { ...context, executionPolicy: "approval-gated" as const, approvalValid: false };
    await service.discover(discoveryRequest, gated);

    const unapproved = await service.execute(
      recording("start-recording", startId, { approval: { kind: "not-required" } }),
      gated,
    );
    expect(unapproved.outcome).toBe("unauthorized");

    const planned = await service.execute(recording("start-recording", startId), {
      ...context,
      executionPolicy: "plan" as const,
    });
    expect(planned.outcome).toBe("unauthorized");

    const byHost = await service.execute(
      recording("start-recording", startId, {
        requestedBy: { kind: "system", actorId: actor.actorId },
      }),
      context,
    );
    expect(byHost.outcome).toBe("unauthorized");
    expect(execute.mock.calls.some(([input]) => input.argv.includes("recordVideo"))).toBe(false);

    // Stopping ends what a person already approved starting.
    const stop = await service.execute(
      recording("stop-recording", stopId, { approval: { kind: "not-required" } }),
      gated,
    );
    expect(stop.outcome).not.toBe("unauthorized");
  });
});

describe("AppleToolchainService Rotate", () => {
  const actor = {
    kind: "local-user" as const,
    actorId: "30000000-0000-4000-8000-000000000099" as never,
  };

  function rotateService(reply: SimulatorDeviceInputResult = { kind: "delivered" }) {
    const deliver = vi.fn(async (_input: SimulatorDeviceInput, _signal?: AbortSignal) => reply);
    const execute = discoveryExecutor();
    const service = new AppleToolchainService({
      execute,
      injectSimulatorInput: simulatorInputThroughDesktop({ deliver }),
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-10-14T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    return { service, deliver, execute };
  }

  function rotateRequest(overrides: Partial<AppleSimulatorRequest> = {}) {
    return simulatorRequest({
      kind: "rotate",
      bundleIdentifier: undefined,
      requestedBy: actor,
      orientation: "landscape",
      approval: { kind: "approved", approvalId: ids.approval as never },
      ...overrides,
    });
  }

  it("hands the approved orientation to the desktop helper for that Simulator", async () => {
    const { service, deliver } = rotateService();
    const gated = { ...context, executionPolicy: "approval-gated" as const, approvalValid: true };
    await service.discover(discoveryRequest, gated);

    const evidence = await service.execute(rotateRequest(), gated);

    expect(evidence.outcome).toBe("succeeded");
    expect(evidence.requestedBy).toEqual(actor);
    expect(deliver.mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({
        kind: "rotate",
        udid: ids.simulator,
        orientation: "landscape",
      }),
    ]);
  });

  it("reports which way a rotated Simulator sits until it is shut down", async () => {
    const { service, execute } = rotateService({ kind: "delivered", orientation: "landscape" });
    await service.discover(discoveryRequest, context);
    expect(service.snapshot(context).orientations).toEqual([]);

    await service.execute(rotateRequest(), context);
    expect(service.snapshot(context).orientations).toEqual([
      { simulatorId: ids.simulator, orientation: "landscape" },
    ]);

    execute.mockResolvedValue(processResult("ok\n"));
    await service.execute(
      simulatorRequest({ kind: "shutdown", approval: buildRequest().approval }),
      context,
    );
    expect(service.snapshot(context).orientations).toEqual([]);
  });

  it("reports a Simulator already turned when its live view began, without a rotate", async () => {
    const { service } = rotateService();
    await service.discover(discoveryRequest, context);

    service.noteOrientation(ids.simulator as never, "portrait");
    expect(service.snapshot(context).orientations).toEqual([]);

    service.noteOrientation(ids.simulator as never, "landscape");
    expect(service.snapshot(context).orientations).toEqual([
      { simulatorId: ids.simulator, orientation: "landscape" },
    ]);

    service.noteOrientation(ids.simulator as never, "portrait");
    expect(service.snapshot(context).orientations).toEqual([
      { simulatorId: ids.simulator, orientation: "portrait" },
    ]);
  });

  it("leaves out the orientation of a Simulator that is no longer discovered", async () => {
    const { service, execute } = rotateService({ kind: "delivered", orientation: "landscape" });
    await service.discover(discoveryRequest, context);
    await service.execute(rotateRequest(), context);
    expect(service.snapshot(context).orientations).toHaveLength(1);

    // The Simulator was deleted: the next discovery lists none.
    const listing = execute.getMockImplementation()!;
    execute.mockImplementation(async (input) =>
      input.argv.join(" ") === "xcrun simctl list devices available --json"
        ? processResult(JSON.stringify({ devices: {} }))
        : listing(input),
    );
    await service.discover(discoveryRequest, context);
    expect(service.snapshot(context).simulators).toEqual([]);
    expect(service.snapshot(context).orientations).toEqual([]);
  });

  it("reports a rotation the helper refused as failed and says why", async () => {
    const { service } = rotateService({
      kind: "refused",
      reason: "rotate-unavailable",
      message: "Rotate needs the managed serve-sim tool, and it is not installed.",
    });
    await service.discover(discoveryRequest, context);

    const evidence = await service.execute(rotateRequest(), context);

    expect(evidence.outcome).toBe("failed");
    expect(evidence.diagnostics[0]?.message).toContain("rotate-unavailable");
  });

  it("asks before every Rotate: no approval, Plan, or an input grant never sends it", async () => {
    const { service, deliver } = rotateService();
    const gated = { ...context, executionPolicy: "approval-gated" as const, approvalValid: false };
    await service.discover(discoveryRequest, gated);

    const unapproved = await service.execute(
      rotateRequest({ approval: { kind: "not-required" } }),
      gated,
    );
    expect(unapproved.outcome).toBe("unauthorized");

    // Allow input covers taps and typing, not turning the device.
    const underGrant = await service.execute(
      rotateRequest({
        actionId: "30000000-0000-4000-8000-000000000013" as never,
        approval: { kind: "not-required" },
      }),
      { ...gated, approvalValid: true, inputGranted: true },
    );
    expect(underGrant.outcome).toBe("unauthorized");

    const planned = await service.execute(
      rotateRequest({ actionId: "30000000-0000-4000-8000-000000000014" as never }),
      { ...context, executionPolicy: "plan" as const },
    );
    expect(planned.outcome).toBe("unauthorized");

    // Only a person rotates the device, never the host, even under Full access.
    const byHost = await service.execute(
      rotateRequest({
        actionId: "30000000-0000-4000-8000-000000000015" as never,
        requestedBy: { kind: "system", actorId: actor.actorId },
      }),
      context,
    );
    expect(byHost.outcome).toBe("unauthorized");
    expect(deliver).not.toHaveBeenCalled();
  });

  it("tells the pane this host can rotate", async () => {
    const { service } = rotateService();
    expect(service.snapshot(context).capabilities).toEqual({
      openUrl: true,
      recordScreen: true,
      volume: true,
      rotate: true,
      longPress: true,
      pinch: true,
    });
  });
});

describe("AppleToolchainService app management", () => {
  const actor = {
    kind: "local-user" as const,
    actorId: "30000000-0000-4000-8000-000000000099" as never,
  };
  const app = "app.octant.fixture";

  function managementService(
    options: {
      readonly reply?: Parameters<typeof processResult>;
      readonly realpath?: (path: string) => Promise<string>;
      readonly onRun?: (argv: ReadonlyArray<string>) => void;
    } = {},
  ) {
    const discovery = discoveryExecutor();
    const managed = new Set(["install", "uninstall", "launch", "push", "privacy", "ui"]);
    const execute = vi.fn(async (input: Parameters<typeof discovery>[0]) => {
      const command = input.argv[2] ?? "";
      if (!managed.has(command) && command !== "location" && command !== "listapps")
        return await discovery(input);
      options.onRun?.(input.argv);
      return processResult(...(options.reply ?? []));
    });
    const artifacts: string[] = [];
    const captureDirectory = mkdtempSync(join(artifactFixture, "captures-"));
    const service = new AppleToolchainService({
      execute,
      captureDirectory,
      writeArtifact: async (_reference: string, bytes: Uint8Array) => {
        artifacts.push(new TextDecoder().decode(bytes));
      },
      realpath: options.realpath ?? (async (path: string) => path),
      now: () => "2026-10-14T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    const ran = () =>
      execute.mock.calls
        .map(([input]) => input)
        .filter((input) => managed.has(input.argv[2] ?? "") || input.argv[2] === "location");
    return { service, ran, artifacts, captureDirectory };
  }

  const managed = (overrides: Partial<AppleSimulatorRequest>) =>
    simulatorRequest({
      bundleIdentifier: undefined,
      requestedBy: actor,
      approval: { kind: "approved", approvalId: ids.approval as never },
      ...overrides,
    });

  it("installs an app from inside the checkout and may read nothing else for it", async () => {
    const { service, ran } = managementService();
    await service.discover(discoveryRequest, context);

    const evidence = await service.execute(
      managed({ kind: "install", appPath: "build/Fixture.app" as never }),
      context,
    );

    expect(evidence).toMatchObject({ outcome: "succeeded", requestedBy: actor });
    expect(evidence.diagnostics[0]?.message).toBe("install completed (build/Fixture.app)");
    const appPath = join(context.checkoutRoot, "build/Fixture.app");
    expect(ran()).toEqual([
      expect.objectContaining({
        argv: ["xcrun", "simctl", "install", ids.simulator, appPath],
        additionalReadRoots: [appPath],
      }),
    ]);
  });

  it.each([
    ["a link leads out of the checkout", "build/Fixture.app"],
    ["is named by its place outside the checkout", "/Applications/Other.app"],
  ])("installs nothing that %s", async (_name, appPath) => {
    const { service, ran } = managementService({
      realpath: async (path) => (path.endsWith("Fixture.app") ? "/Applications/Other.app" : path),
    });
    await service.discover(discoveryRequest, context);

    const evidence = await service.execute(
      managed({ kind: "install", appPath: appPath as never }),
      context,
    );

    expect(evidence.outcome).toBe("failed");
    expect(evidence.diagnostics[0]?.message).toContain("app-not-found");
    expect(JSON.stringify(evidence)).not.toContain("/Applications/Other.app");
    expect(ran()).toEqual([]);
  });

  it("hands a push payload over in a private file, removes it, and records none of it", async () => {
    const payload = '{"aps":{"alert":"Your code is 482913"}}';
    let handed: { readonly path: string; readonly text: string } | undefined;
    const { service, artifacts } = managementService({
      onRun: (argv) => {
        const path = String(argv[5]);
        handed = { path, text: readFileSync(path, "utf8") };
      },
    });
    await service.discover(discoveryRequest, context);

    const evidence = await service.execute(
      managed({ kind: "push", bundleIdentifier: app as never, payload }),
      context,
    );

    expect(evidence.outcome).toBe("succeeded");
    expect(handed?.text).toBe(payload);
    expect(existsSync(handed?.path ?? "")).toBe(false);
    expect(JSON.stringify([evidence, artifacts])).not.toContain("482913");
  });

  it.each([
    ["push", { bundleIdentifier: app as never, payload: '{"aps":{"alert":"482913"}}' }],
    ["set-location", { location: { latitude: 48.2913, longitude: 10 } }],
  ] as const)("keeps what a failed %s quotes back out of the evidence", async (kind, fields) => {
    const { service, artifacts } = managementService({
      reply: ["", { exitCode: 1, stderr: "refused 482913 and 48.2913" }],
    });
    await service.discover(discoveryRequest, context);

    const evidence = await service.execute(managed({ kind, ...fields }), context);

    expect(evidence.outcome).toBe("failed");
    expect(JSON.stringify([evidence, artifacts])).not.toMatch(/482913|48\.2913/);
  });

  it("says when a push failed because the app may not send notifications", async () => {
    const { service } = managementService({
      reply: [
        "",
        { exitCode: 211, stderr: "Repository could not save 482913. Source is not authorized." },
      ],
    });
    await service.discover(discoveryRequest, context);
    const evidence = await service.execute(
      managed({ kind: "push", bundleIdentifier: app as never, payload: '{"aps":{}}' }),
      context,
    );
    expect(evidence.diagnostics[0]?.message).toContain("not allowed to send notifications");
    expect(JSON.stringify(evidence)).not.toContain("482913");
  });

  it("stops at the first setting the Simulator refuses", async () => {
    const { service, ran } = managementService({ reply: ["", { exitCode: 1, stderr: "no" }] });
    await service.discover(discoveryRequest, context);
    const evidence = await service.execute(
      managed({ kind: "set-appearance", appearance: "dark", textSize: "large" }),
      context,
    );
    expect(evidence.outcome).toBe("failed");
    expect(ran()).toHaveLength(1);
  });

  it("returns the installed apps as a log the caller can read", async () => {
    const { service } = managementService({
      reply: [
        `{\n    "${app}" =     {\n        ApplicationType = User;\n        CFBundleName = Fixture;\n    };\n}\n`,
      ],
    });
    await service.discover(discoveryRequest, context);
    const evidence = await service.execute(
      managed({ kind: "list-apps", approval: { kind: "not-required" } }),
      { ...context, executionPolicy: "plan" },
    );
    expect(evidence.outcome).toBe("succeeded");
    expect(evidence.artifacts[0]?.kind).toBe("log");
  });

  it("asks before it changes an app, unless the host already settled it, and never in Plan", async () => {
    const { service, ran } = managementService();
    const gated = { ...context, executionPolicy: "approval-gated" as const, approvalValid: false };
    await service.discover(discoveryRequest, gated);
    const launch = managed({
      kind: "launch",
      bundleIdentifier: app as never,
      approval: { kind: "not-required" },
    });

    expect((await service.execute(launch, gated)).outcome).toBe("unauthorized");
    expect(
      (
        await service.execute(
          { ...launch, actionId: "30000000-0000-4000-8000-000000000013" as never },
          { ...context, executionPolicy: "plan", settled: true },
        )
      ).outcome,
    ).toBe("unauthorized");
    expect(ran()).toEqual([]);

    expect(
      (
        await service.execute(
          { ...launch, actionId: "30000000-0000-4000-8000-000000000014" as never },
          { ...gated, approvalValid: true, settled: true },
        )
      ).outcome,
    ).toBe("succeeded");
    expect(ran()).toHaveLength(1);
  });
});

describe("AppleToolchainService Fold", () => {
  const actor = {
    kind: "local-user" as const,
    actorId: "30000000-0000-4000-8000-000000000099" as never,
  };

  function foldService(options: { readonly folds: boolean; readonly hinge?: number }) {
    const deliver = vi.fn(async (_input: SimulatorDeviceInput) => ({ kind: "delivered" as const }));
    const readSimulatorFold = vi.fn(async () => options.hinge);
    const discovery = discoveryExecutor();
    const execute = vi.fn(async (input: Parameters<typeof discovery>[0]) => {
      const command = input.argv.join(" ");
      if (command === "xcrun simctl list devices available --json") {
        const type = options.folds ? "iPhone-Duo" : "iPhone-17";
        return processResult(
          JSON.stringify({
            devices: {
              [`com.apple.CoreSimulator.SimRuntime.${options.folds ? "iOS-27-2-iPhone19-4" : "iOS-27-1"}`]:
                [
                  {
                    name: "Phone",
                    udid: ids.simulator,
                    state: "Booted",
                    isAvailable: true,
                    deviceTypeIdentifier: `com.apple.CoreSimulator.SimDeviceType.${type}`,
                  },
                ],
            },
          }),
        );
      }
      if (input.argv[4] === "screenshot") {
        writeFileSync(String(input.argv.at(-1)), new Uint8Array([137, 80, 78, 71]));
        return processResult("");
      }
      return await discovery(input);
    });
    const service = new AppleToolchainService({
      execute,
      injectSimulatorInput: simulatorInputThroughDesktop({ deliver }),
      readSimulatorFold,
      captureDirectory: mkdtempSync(join(artifactFixture, "fold-")),
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-10-14T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    const ran = (operation: string) =>
      execute.mock.calls.map(([input]) => input.argv).find((argv) => argv[4] === operation);
    return { service, deliver, readSimulatorFold, ran };
  }

  const foldRequest = simulatorRequest({
    kind: "fold",
    bundleIdentifier: undefined,
    requestedBy: actor,
    degrees: 130,
    approval: { kind: "approved", approvalId: ids.approval as never },
  });

  it("offers and sends a fold only for a Simulator with a hinge", async () => {
    const duo = foldService({ folds: true });
    await duo.service.discover(discoveryRequest, context);
    expect(duo.service.snapshot(context).capabilities.foldable).toEqual([ids.simulator]);
    // Its runtime is made for the one device and says so in its name.
    expect(duo.service.snapshot(context).simulators[0]?.runtimeVersion).toBe("27.2");
    const folded = await duo.service.execute(foldRequest, context);
    expect(folded.outcome).toBe("succeeded");
    expect(folded.diagnostics[0]?.message).toBe("fold completed (130 degrees)");
    expect(duo.deliver.mock.calls[0]?.[0]).toMatchObject({ kind: "fold", degrees: 130 });

    const flat = foldService({ folds: false });
    await flat.service.discover(discoveryRequest, context);
    expect(flat.service.snapshot(context).capabilities.foldable).toBeUndefined();
    const refused = await flat.service.execute(foldRequest, context);
    expect(refused.outcome).toBe("failed");
    expect(refused.diagnostics[0]?.message).toContain("no-hinge");
    expect(flat.deliver).not.toHaveBeenCalled();
  });

  it.each([
    ["the inner screen of an open one", { folds: true, hinge: 130 }, ["--display=primary-1"]],
    ["the outer screen of a closed one", { folds: true, hinge: 0 }, ["--display=primary"]],
    ["the outer screen when the hinge cannot be read", { folds: true }, ["--display=primary"]],
    ["the only screen of one with no hinge", { folds: false, hinge: 180 }, []],
  ] as const)("captures and records %s", async (_name, options, display) => {
    const { service, ran, readSimulatorFold } = foldService(options);
    await service.discover(discoveryRequest, context);
    await service.execute(
      simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined }),
      context,
    );
    const named = (argv: readonly string[] | undefined) =>
      argv?.filter((argument) => argument.startsWith("--display"));
    expect(named(ran("screenshot"))).toEqual(display);
    expect(readSimulatorFold).toHaveBeenCalledTimes(options.folds ? 1 : 0);
    await service.execute(
      simulatorRequest({
        kind: "start-recording",
        actionId: "30000000-0000-4000-8000-000000000021" as never,
        bundleIdentifier: undefined,
        requestedBy: actor,
        approval: { kind: "approved", approvalId: ids.approval as never },
      }),
      context,
    );
    expect(named(ran("recordVideo"))).toEqual(display);
  });
});

describe("AppleToolchainService Simulator input", () => {
  const actor = {
    kind: "local-user" as const,
    actorId: "30000000-0000-4000-8000-000000000099" as never,
  };

  it("reports Volume only when the desktop's device helper can deliver the key", async () => {
    const make = (injectSimulatorInput?: () => Promise<ReturnType<typeof processResult>>) =>
      new AppleToolchainService({
        execute: discoveryExecutor(),
        ...(injectSimulatorInput === undefined ? {} : { injectSimulatorInput }),
        writeArtifact: async () => undefined,
        realpath: async (path: string) => path,
        now: () => "2026-10-14T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      });
    // Recording is `simctl` alone, so it does not wait on the helper.
    expect(make().snapshot(context).capabilities).toEqual({ openUrl: true, recordScreen: true });
    expect(make(async () => processResult("ok\n")).snapshot(context).capabilities).toEqual({
      openUrl: true,
      recordScreen: true,
      volume: true,
      rotate: true,
      longPress: true,
      pinch: true,
    });
  });

  it("says that pasted text is on the Simulator's pasteboard, and still never records it", async () => {
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      injectSimulatorInput: simulatorInputThroughDesktop({
        deliver: async () => ({ kind: "delivered", pasted: true }),
      }),
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-10-14T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const evidence = await service.execute(
      simulatorRequest({
        kind: "type-text",
        bundleIdentifier: undefined,
        requestedBy: actor,
        text: "Ærlig talt!",
      }),
      context,
    );
    expect(evidence.outcome).toBe("succeeded");
    expect(evidence.diagnostics[0]?.message).toContain("pasted from the Simulator's pasteboard");
    expect(JSON.stringify(evidence)).not.toContain("Ærlig");
  });

  it("hands a volume key to the device helper as the key the person pressed", async () => {
    const injectSimulatorInput = vi.fn(async () => processResult("ok\n"));
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      injectSimulatorInput,
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-10-14T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const evidence = await service.execute(
      simulatorRequest({
        kind: "key-press",
        bundleIdentifier: undefined,
        key: "volume-up",
        requestedBy: actor,
        approval: { kind: "approved", approvalId: ids.approval as never },
      }),
      context,
    );
    expect(evidence.outcome).toBe("succeeded");
    expect(injectSimulatorInput).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "key-press", key: "volume-up" }),
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
  });

  it("injects tap through the workbench channel and never re-runs a finished actionId", async () => {
    const execute = discoveryExecutor();
    const injectSimulatorInput = vi.fn(async () => processResult("ok\n"));
    const service = new AppleToolchainService({
      execute,
      injectSimulatorInput,
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const request = simulatorRequest({
      kind: "tap",
      bundleIdentifier: undefined,
      requestedBy: actor,
      point: { x: 10, y: 20 },
      approval: { kind: "approved", approvalId: ids.approval as never },
    });
    const used = vi.spyOn(service.ownership, "personUsed");
    const first = await service.execute(request, context);
    expect(first.outcome).toBe("succeeded");
    expect(first.requestedBy).toEqual(actor);
    expect(injectSimulatorInput).toHaveBeenCalledTimes(1);

    const second = await service.execute(request, context);
    expect(used).toHaveBeenCalledExactlyOnceWith(request.simulatorId);
    expect(second).toEqual(first);
    expect(injectSimulatorInput).toHaveBeenCalledTimes(1);
    // The service says which answer was delivered and which was remembered, so
    // a caller never has to guess from timestamps.
    expect(isReplayedEvidence(first)).toBe(false);
    expect(isReplayedEvidence(second)).toBe(true);
  });

  it("delivers input to a Simulator the host holds open even though the request carries no approval", async () => {
    const injectSimulatorInput = vi.fn(async () => processResult("ok\n"));
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      injectSimulatorInput,
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    const gated = { ...context, executionPolicy: "approval-gated" as const };
    await service.discover(discoveryRequest, gated);
    const tap = simulatorRequest({
      kind: "tap",
      bundleIdentifier: undefined,
      requestedBy: actor,
      point: { x: 10, y: 20 },
      approval: { kind: "not-required" },
    });

    // Asked as the pane asks once the host has said the Simulator is open.
    const granted = await service.execute(tap, { ...gated, inputGranted: true });
    expect(granted.outcome).toBe("succeeded");
    expect(injectSimulatorInput).toHaveBeenCalledTimes(1);

    // The same request without the host's grant is refused before anything is sent.
    const ungranted = await service.execute(
      { ...tap, actionId: "30000000-0000-4000-8000-000000000013" as never },
      gated,
    );
    expect(ungranted.outcome).toBe("unauthorized");
    expect(injectSimulatorInput).toHaveBeenCalledTimes(1);
  });

  it("opens a Simulator to input without injecting anything", async () => {
    const injectSimulatorInput = vi.fn(async () => processResult("ok\n"));
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      injectSimulatorInput,
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    const gated = {
      ...context,
      executionPolicy: "approval-gated" as const,
      approvalValid: true,
    };
    await service.discover(discoveryRequest, gated);
    const evidence = await service.execute(
      simulatorRequest({
        kind: "open-input",
        bundleIdentifier: undefined,
        requestedBy: actor,
        approval: { kind: "approved", approvalId: ids.approval as never },
      }),
      gated,
    );
    expect(evidence.outcome).toBe("succeeded");
    expect(evidence.kind).toBe("open-input");
    expect(JSON.stringify(evidence.diagnostics)).toContain("Input is allowed to this Simulator.");
    expect(injectSimulatorInput).not.toHaveBeenCalled();
  });

  it("replaces host paths in the reason an action recorded no evidence", async () => {
    const discovery = discoveryExecutor();
    const execute = vi.fn(async (input: { readonly argv: readonly string[] }) => {
      if (input.argv.includes("screenshot"))
        throw new Error(
          `ENOENT: no such file or directory, realpath '${context.checkoutRoot}/Fixture.xcodeproj'`,
        );
      return discovery(input as never);
    });
    const artifacts = new Map<string, Uint8Array>();
    const service = new AppleToolchainService({
      execute: execute as never,
      writeArtifact: async (reference: string, bytes: Uint8Array) => {
        artifacts.set(reference, bytes);
      },
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const evidence = await service.execute(
      simulatorRequest({ kind: "screenshot", bundleIdentifier: undefined }),
      context,
    );
    const recorded = `${JSON.stringify(evidence.diagnostics)} ${[...artifacts.values()]
      .map((bytes) => new TextDecoder().decode(bytes))
      .join(" ")}`;
    expect(recorded).toContain("[PROJECT]/Fixture.xcodeproj");
    expect(recorded).not.toContain(context.checkoutRoot);
    // With no other output the note was also picked up as the log's last line,
    // so the same reason was listed twice.
    expect(evidence.diagnostics).toHaveLength(1);
  });

  it("records both ends of a swipe that did not happen, beside the reason", async () => {
    const artifacts = new Map<string, Uint8Array>();
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      injectSimulatorInput: async () =>
        processResult("", {
          exitCode: 1,
          stderr: "point-off-screen: The point is outside the 1206×2622 screen.",
        }),
      writeArtifact: async (reference: string, bytes: Uint8Array) => {
        artifacts.set(reference, bytes);
      },
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);

    const evidence = await service.execute(
      simulatorRequest({
        kind: "swipe",
        bundleIdentifier: undefined,
        point: { x: 603, y: 2_000 },
        toPoint: { x: 3_000, y: 500 },
        durationMs: 250,
        requestedBy: { kind: "local-user", actorId: "30000000-0000-4000-8000-000000000099" },
        approval: buildRequest().approval,
      } as never),
      context,
    );

    const recorded = `${JSON.stringify(evidence.diagnostics)} ${[...artifacts.values()]
      .map((bytes) => new TextDecoder().decode(bytes))
      .join(" ")}`;
    expect(evidence.outcome).toBe("failed");
    expect(recorded).toContain(
      "swipe failed (x=603, y=2000 to x=3000, y=500): point-off-screen: The point is outside",
    );
  });

  it("says why typed text was refused by its reason code, and still keeps the words out", async () => {
    const discovery = discoveryExecutor();
    const artifacts = new Map<string, Uint8Array>();
    const service = new AppleToolchainService({
      execute: discovery,
      injectSimulatorInput: async () =>
        processResult("", {
          exitCode: 1,
          stderr: "keyboard-layout-unsupported: typing needs a QWERTY Simulator keyboard",
        }),
      writeArtifact: async (reference: string, bytes: Uint8Array) => {
        artifacts.set(reference, bytes);
      },
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);

    const evidence = await service.execute(
      simulatorRequest({
        kind: "type-text",
        bundleIdentifier: undefined,
        text: "hunter2",
        requestedBy: { kind: "local-user", actorId: "30000000-0000-4000-8000-000000000099" },
        approval: buildRequest().approval,
      } as never),
      context,
    );

    const recorded = `${JSON.stringify(evidence.diagnostics)} ${[...artifacts.values()]
      .map((bytes) => new TextDecoder().decode(bytes))
      .join(" ")}`;
    expect(evidence.outcome).toBe("failed");
    expect(recorded).toContain("type-text failed: keyboard-layout-unsupported (text redacted)");
    // Only the code is kept: the words after it are the host's, and on another
    // host they can quote what was typed.
    expect(recorded).not.toContain("QWERTY");
    expect(recorded).not.toContain("hunter2");
  });

  it("tells the agent that text the Simulator cannot type was not typed", async () => {
    const artifacts = new Map<string, Uint8Array>();
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      injectSimulatorInput: async () =>
        processResult("", { exitCode: 1, stderr: "unsupported-character: cannot type this" }),
      writeArtifact: async (reference: string, bytes: Uint8Array) => {
        artifacts.set(reference, bytes);
      },
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);

    const evidence = await service.execute(
      simulatorRequest({
        kind: "type-text",
        bundleIdentifier: undefined,
        text: "a, b! æøå 日本",
        requestedBy: { kind: "local-user", actorId: "30000000-0000-4000-8000-000000000099" },
        approval: buildRequest().approval,
      } as never),
      context,
    );

    expect(evidence.outcome).toBe("failed");
    const recorded = JSON.stringify(evidence.diagnostics);
    expect(recorded).toContain("nothing was typed");
    expect(recorded).not.toContain("æøå");
  });

  it("keeps nothing of a typed-text failure whose first word is not one of the helper's codes", async () => {
    const artifacts = new Map<string, Uint8Array>();
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      // A host error can begin with what was typed, and a secret can look like a code.
      injectSimulatorInput: async () =>
        processResult("", { exitCode: 1, stderr: "correct-horse: invalid keystroke" }),
      writeArtifact: async (reference: string, bytes: Uint8Array) => {
        artifacts.set(reference, bytes);
      },
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);

    const evidence = await service.execute(
      simulatorRequest({
        kind: "type-text",
        bundleIdentifier: undefined,
        text: "correct-horse",
        requestedBy: { kind: "local-user", actorId: "30000000-0000-4000-8000-000000000099" },
        approval: buildRequest().approval,
      } as never),
      context,
    );

    const recorded = `${JSON.stringify(evidence.diagnostics)} ${[...artifacts.values()]
      .map((bytes) => new TextDecoder().decode(bytes))
      .join(" ")}`;
    expect(recorded).toContain("type-text failed (text redacted)");
    expect(recorded).not.toContain("correct-horse");
  });

  it("names the host's refusal when a key-press fails instead of reading as interrupted", async () => {
    // Observed 2026-09-19 under the packaged app: a failed inject used to
    // surface as "Apple key-press interrupted." with an empty log.
    const execute = discoveryExecutor();
    const artifacts = new Map<string, Uint8Array>();
    const service = new AppleToolchainService({
      execute,
      injectSimulatorInput: async () =>
        processResult("", {
          exitCode: 1,
          stderr:
            "2026-09-19 16:30:07.225 helper: Connection invalid\n" +
            "Connection Invalid error for service com.apple.hiservices-xpcservice.\n" +
            `script at ${context.checkoutRoot}/run.scpt`,
        }),
      writeArtifact: async (reference: string, bytes: Uint8Array) => {
        artifacts.set(reference, bytes);
      },
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const evidence = await service.execute(
      simulatorRequest({
        kind: "key-press",
        bundleIdentifier: undefined,
        requestedBy: actor,
        key: "return",
        approval: { kind: "approved", approvalId: ids.approval as never },
      }),
      context,
    );
    expect(evidence.outcome).toBe("failed");
    expect(JSON.stringify(evidence.diagnostics)).toContain("com.apple.hiservices-xpcservice");
    // The refusal is named without carrying the host's checkout path with it.
    expect(JSON.stringify(evidence.diagnostics)).not.toContain(context.checkoutRoot);
    const log = evidence.artifacts.find(
      (artifact: { readonly kind: string }) => artifact.kind === "log",
    );
    expect(new TextDecoder().decode(artifacts.get(log!.reference))).toContain(
      "com.apple.hiservices-xpcservice",
    );
  });

  it("records a tap the desktop found disconnected as failed and says why, never as completed", async () => {
    // Observed 2026-10-08 on Xcode 27.0: with Device Hub holding the
    // Simulator's input, every pane tap was journaled "tap completed" and
    // nothing moved.
    const deliver = vi.fn(async () => ({
      kind: "refused" as const,
      reason: "input-disconnected",
      message:
        "Simulator input is disconnected. Repair input restarts the Simulator's home screen.",
    }));
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      injectSimulatorInput: simulatorInputThroughDesktop({ deliver }),
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const evidence = await service.execute(
      simulatorRequest({
        kind: "tap",
        bundleIdentifier: undefined,
        requestedBy: actor,
        point: { x: 603, y: 1311 },
        approval: { kind: "approved", approvalId: ids.approval as never },
      }),
      context,
    );
    expect(evidence.outcome).toBe("failed");
    expect(evidence.diagnostics).toEqual([
      {
        severity: "note",
        message:
          "tap failed: input-disconnected: Simulator input is disconnected. Repair input restarts the Simulator's home screen.",
      },
    ]);
  });

  it("sends Repair input to the desktop under the input grant, whoever asks, and refuses it without one", async () => {
    const deliver = vi.fn(async (_input: SimulatorDeviceInput, _signal?: AbortSignal) => ({
      kind: "delivered" as const,
    }));
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      injectSimulatorInput: simulatorInputThroughDesktop({ deliver }),
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    const gated = { ...context, executionPolicy: "approval-gated" as const };
    await service.discover(discoveryRequest, gated);
    const repair = simulatorRequest({
      kind: "repair-input",
      bundleIdentifier: undefined,
      requestedBy: actor,
      approval: { kind: "not-required" },
    });
    const ungranted = await service.execute(repair, gated);
    expect(ungranted.outcome).toBe("unauthorized");
    expect(deliver).not.toHaveBeenCalled();

    const repaired = await service.execute(
      { ...repair, actionId: "30000000-0000-4000-8000-000000000030" as never },
      { ...gated, inputGranted: true },
    );
    expect(repaired.outcome).toBe("succeeded");
    expect(deliver.mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({ kind: "repair-input", udid: ids.simulator }),
    ]);

    const agentRepair = simulatorRequest({
      kind: "repair-input",
      actionId: "30000000-0000-4000-8000-000000000031" as never,
      bundleIdentifier: undefined,
      requestedBy: {
        kind: "agent",
        actorId: "30000000-0000-4000-8000-000000000098" as never,
        providerInstanceId: ids.provider as never,
        threadId: ids.thread as never,
      },
      approval: { kind: "not-required" },
    });
    const byAgentUngranted = await service.execute(agentRepair, gated);
    expect(byAgentUngranted.outcome).toBe("unauthorized");
    expect(deliver).toHaveBeenCalledTimes(1);

    const byAgent = await service.execute(
      { ...agentRepair, actionId: "30000000-0000-4000-8000-000000000032" as never },
      { ...gated, inputGranted: true },
    );
    expect(byAgent.outcome).toBe("succeeded");
    expect(deliver).toHaveBeenCalledTimes(2);
  });

  it("refuses to re-inject interrupted input under the same actionId", async () => {
    const execute = discoveryExecutor();
    const injectSimulatorInput = vi.fn(async () =>
      processResult("", { cleanupUncertain: true, termination: "exited", exitCode: 0 }),
    );
    const service = new AppleToolchainService({
      execute,
      injectSimulatorInput,
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const request = simulatorRequest({
      kind: "key-press",
      bundleIdentifier: undefined,
      requestedBy: actor,
      key: "return",
      approval: { kind: "approved", approvalId: ids.approval as never },
    });
    const first = await service.execute(request, context);
    expect(first.outcome).toBe("interrupted");
    const second = await service.execute(request, context);
    expect(second.outcome).toBe("interrupted");
    expect(JSON.stringify(second.diagnostics)).toContain("Issue a new actionId");
    expect(injectSimulatorInput).toHaveBeenCalledTimes(1);
  });

  it("never stores typed text in diagnostics or log artifacts", async () => {
    const execute = discoveryExecutor();
    const artifacts = new Map<string, Uint8Array>();
    const secret = "hunter2-should-not-persist";
    const service = new AppleToolchainService({
      execute,
      injectSimulatorInput: async () => processResult(`echoed:${secret}\n`),
      writeArtifact: async (reference: string, bytes: Uint8Array) => {
        artifacts.set(reference, bytes);
      },
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const evidence = await service.execute(
      simulatorRequest({
        kind: "type-text",
        bundleIdentifier: undefined,
        requestedBy: actor,
        text: secret,
        approval: { kind: "approved", approvalId: ids.approval as never },
      }),
      context,
    );
    expect(evidence.outcome).toBe("succeeded");
    expect(JSON.stringify(evidence)).not.toContain(secret);
    expect(evidence.diagnostics[0]?.message).toContain("redacted");
    for (const bytes of artifacts.values()) {
      expect(new TextDecoder().decode(bytes)).not.toContain(secret);
    }
  });

  it("reports unavailable input honestly off Darwin when no injector is configured", async () => {
    const execute = discoveryExecutor();
    const service = new AppleToolchainService({
      execute,
      platform: "linux",
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const evidence = await service.execute(
      simulatorRequest({
        kind: "tap",
        bundleIdentifier: undefined,
        requestedBy: actor,
        point: { x: 1, y: 2 },
        approval: { kind: "approved", approvalId: ids.approval as never },
      }),
      context,
    );
    expect(evidence.outcome).toBe("unavailable");
    expect(evidence.diagnostics[0]?.message).toContain("unavailable");
    expect(evidence.diagnostics[0]?.message).toContain("Open the thread on the Mac");
  });

  it("reports every input kind unavailable on Darwin when the host has no device helper, and never runs osascript", async () => {
    const execute = discoveryExecutor();
    const service = new AppleToolchainService({
      execute,
      platform: "darwin",
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const kinds = [
      simulatorRequest({
        actionId: "30000000-0000-4000-8000-000000000021" as never,
        kind: "tap",
        bundleIdentifier: undefined,
        requestedBy: actor,
        point: { x: 10, y: 20 },
        approval: { kind: "approved", approvalId: ids.approval as never },
      }),
      simulatorRequest({
        actionId: "30000000-0000-4000-8000-000000000022" as never,
        kind: "tap",
        bundleIdentifier: undefined,
        requestedBy: actor,
        target: "Login",
        approval: { kind: "approved", approvalId: ids.approval as never },
      }),
      simulatorRequest({
        actionId: "30000000-0000-4000-8000-000000000023" as never,
        kind: "type-text",
        bundleIdentifier: undefined,
        requestedBy: actor,
        text: "hello",
        approval: { kind: "approved", approvalId: ids.approval as never },
      }),
      simulatorRequest({
        actionId: "30000000-0000-4000-8000-000000000024" as never,
        kind: "key-press",
        bundleIdentifier: undefined,
        requestedBy: actor,
        key: "return",
        approval: { kind: "approved", approvalId: ids.approval as never },
      }),
      simulatorRequest({
        actionId: "30000000-0000-4000-8000-000000000025" as never,
        kind: "swipe",
        bundleIdentifier: undefined,
        requestedBy: actor,
        point: { x: 10, y: 200 },
        toPoint: { x: 10, y: 40 },
        durationMs: 250,
        approval: { kind: "approved", approvalId: ids.approval as never },
      } as never),
    ];
    for (const request of kinds) {
      const evidence = await service.execute(request, context);
      expect(evidence.outcome).toBe("unavailable");
      if (request.kind === "type-text") {
        expect(JSON.stringify(evidence.diagnostics)).toContain("text redacted");
        expect(JSON.stringify(evidence.diagnostics)).not.toContain("hello");
      } else {
        expect(JSON.stringify(evidence.diagnostics)).toContain("device helper");
        expect(JSON.stringify(evidence.diagnostics)).toContain("never activates Simulator.app");
      }
    }
    expect(execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ argv: expect.arrayContaining(["osascript"]) }),
      expect.anything(),
    );
  });

  it("reconciles an interrupted type-text receipt with requestedBy after restart", async () => {
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    const evidence = await service.reconcileAfterRestart(
      [
        {
          actionId: ids.action,
          correlationId: ids.correlation,
          authority,
          threadId: ids.thread,
          checkoutId: ids.checkout,
          kind: "type-text",
          simulatorId: ids.simulator,
          requestedBy: actor,
          startedAt: "2026-07-27T19:59:00.000Z",
        },
      ],
      context,
    );
    expect(evidence).toHaveLength(1);
    expect(evidence[0]?.kind).toBe("type-text");
    expect(evidence[0]?.outcome).toBe("interrupted");
    expect(evidence[0]?.requestedBy).toEqual(actor);
  });

  it("keeps the must-reissue note when interrupted evidence already has a full diagnostic list", async () => {
    const { withInputMustReissueNote: appendNote } = await import("./appleToolchainService");
    const filled = {
      actionId: ids.action,
      correlationId: ids.correlation,
      authority,
      kind: "key-press" as const,
      outcome: "interrupted" as const,
      requestedBy: actor,
      diagnostics: Array.from({ length: 64 }, (_, index) => ({
        severity: "note" as const,
        message: `filled-${String(index)}`,
      })),
      artifacts: [],
      cleanup: "uncertain" as const,
      durationMs: 1,
      completedAt: "2026-07-27T20:00:00.000Z" as const,
    };
    const next = appendNote(filled as never);
    expect(next.diagnostics).toHaveLength(64);
    expect(next.diagnostics.at(-1)?.message).toContain("Issue a new actionId");
  });

  it("describes the Simulator screen as bounded text under Plan mode and marks 300-element truncation", async () => {
    const artifacts = new Map<string, Uint8Array>();
    const elements = [
      {
        role: "Button",
        identifier: "com.example.signIn",
        label: "Sign in",
        title: "",
        value: "",
        enabled: true,
        frame: { x: 48, y: 880, width: 1110, height: 156 },
        center: { x: 603, y: 958 },
      },
      {
        role: "TextField",
        identifier: "",
        label: "Email",
        title: "",
        value: "ada@example.test",
        enabled: false,
        frame: { x: 48, y: 600, width: 1110, height: 120 },
        center: { x: 603, y: 660 },
      },
    ];
    elements.push({
      role: "Group",
      identifier: "layout",
      label: "",
      title: "",
      value: "",
      enabled: true,
      frame: { x: 0, y: 0, width: 100, height: 100 },
      center: { x: 50, y: 50 },
    });
    let payload = { elements, total: elements.length, truncated: false };
    const injectSimulatorInput = vi.fn(async () => processResult(JSON.stringify(payload)));
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      injectSimulatorInput,
      writeArtifact: async (reference: string, bytes: Uint8Array) => {
        artifacts.set(reference, bytes);
      },
      readArtifact: async (reference: string) => artifacts.get(reference),
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    const plan = { ...context, executionPolicy: "plan" as const, approvalValid: false };
    await service.discover(discoveryRequest, plan);

    const described = await service.execute(
      simulatorRequest({
        kind: "describe-ui",
        bundleIdentifier: undefined,
        approval: { kind: "not-required" },
      }),
      plan,
    );
    expect(described.outcome).toBe("succeeded");
    expect(described.truncated).toBe(false);
    expect(described.diagnostics).toEqual([
      { severity: "note", message: "describe-ui listed 2 elements" },
    ]);
    const logRef = (
      described.artifacts as ReadonlyArray<{ readonly kind: string; readonly reference: string }>
    ).find((artifact) => artifact.kind === "log")?.reference;
    const text = logRef === undefined ? undefined : await service.readLogArtifact(logRef, plan);
    expect(text).toContain('Button id="com.example.signIn" label="Sign in" center=(603,958)');
    expect(text).toContain(
      'TextField label="Email" value="ada@example.test" center=(603,660) disabled',
    );

    expect(text).not.toContain("frame=");
    expect(text).not.toContain("layout");
    payload = {
      elements: Array.from({ length: 300 }, (_, index) => ({
        role: "Button",
        identifier: `item-${String(index)}`,
        label: `Item ${String(index)}`,
        title: "",
        value: "",
        enabled: true,
        frame: { x: 0, y: index * 10, width: 100, height: 10 },
        center: { x: 50, y: index * 10 + 5 },
      })),
      total: 350,
      truncated: true,
    };
    const capped = await service.execute(
      simulatorRequest({
        actionId: "30000000-0000-4000-8000-000000000099" as never,
        kind: "describe-ui",
        bundleIdentifier: undefined,
        approval: { kind: "not-required" },
      }),
      plan,
    );
    expect(capped.outcome).toBe("succeeded");
    expect(capped.truncated).toBe(true);
    expect(capped.diagnostics[0]?.message).toBe("describe-ui listed 300 of 350 elements");
  });

  it("shows the redacted Simulator screen when the baseline fails and preserves success when the next read fails", async () => {
    const artifacts: string[] = [];
    const typedText = "private echo".repeat(100);
    let reads = 0;
    const injectSimulatorInput = vi.fn(async (request: AppleSimulatorRequest) => {
      if (request.kind !== "describe-ui") return processResult("");
      reads++;
      if (reads === 1 || reads === 4) return processResult("unreadable");
      const element = {
        role: "SecureTextField",
        identifier: "pin",
        label: "",
        title: "",
        value: "hidden value",
        enabled: true,
        frame: { x: 10, y: 12, width: 100, height: 40 },
        center: { x: 60, y: 32 },
      };
      return processResult(
        JSON.stringify({
          elements: [
            element,
            { ...element, role: "TextField", identifier: "name", value: typedText.slice(0, 1024) },
          ],
          total: 2,
          truncated: false,
        }),
      );
    });
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      injectSimulatorInput,
      writeArtifact: async (_reference: string, bytes: Uint8Array) => {
        artifacts.push(new TextDecoder().decode(bytes));
      },
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const feedback = new DeviceInputFeedback(() => true);
    const typed = await service.execute(
      simulatorRequest({
        kind: "type-text",
        requestedBy: actor,
        text: typedText,
      }),
      context,
      feedback,
    );
    expect(typed.outcome).toBe("succeeded");
    expect(feedback.screen).toEqual({
      kind: "full",
      truncated: false,
      text: 'SecureTextField id="pin" center=(60,32)\nTextField id="name" value="[redacted]" center=(60,32)',
    });
    const failedRead = new DeviceInputFeedback(() => true);
    const tapped = await service.execute(
      simulatorRequest({
        actionId: "30000000-0000-4000-8000-000000000041" as never,
        kind: "tap",
        requestedBy: actor,
        target: "pin",
      }),
      context,
      failedRead,
    );
    expect(tapped.outcome).toBe("succeeded");
    expect(failedRead.screen.kind).toBe("unavailable");
    expect(injectSimulatorInput.mock.calls.map(([request]) => request.kind)).toEqual([
      "describe-ui",
      "type-text",
      "describe-ui",
      "describe-ui",
      "tap",
      "describe-ui",
    ]);
    expect(injectSimulatorInput.mock.calls[0]?.[0]).toMatchObject({ feedback: true });
    expect(injectSimulatorInput.mock.calls[2]?.[0].text).toBeUndefined();
    expect(injectSimulatorInput.mock.calls[3]?.[0]).not.toHaveProperty("feedback");
    expect(artifacts).toHaveLength(2);
    expect(JSON.stringify([artifacts, service.snapshot(context)])).not.toMatch(
      /hidden value|private echo/,
    );
    await service.close();
  });

  it("cancels a named tap when the caller leaves during the required screen lookup", async () => {
    const controller = new AbortController();
    const injectSimulatorInput = vi.fn(async () => {
      controller.abort();
      return processResult(
        JSON.stringify({
          elements: [
            {
              role: "Button",
              identifier: "save",
              label: "Save",
              title: "",
              value: "",
              enabled: true,
              frame: { x: 10, y: 12, width: 100, height: 40 },
              center: { x: 60, y: 32 },
            },
          ],
          total: 1,
          truncated: false,
        }),
      );
    });
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      injectSimulatorInput,
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const result = await service.execute(
      simulatorRequest({ kind: "tap", target: "save", requestedBy: actor }),
      context,
      new DeviceInputFeedback(() => !controller.signal.aborted),
    );
    expect(result.outcome).toBe("cancelled");
    expect(injectSimulatorInput).toHaveBeenCalledOnce();
  });

  it("taps a Simulator element by exact priority (identifier, label, title, value) and refuses 0 or multiple matches", async () => {
    const screenElements = [
      {
        role: "Button",
        identifier: "continue",
        label: "Secondary",
        title: "",
        value: "",
        enabled: true,
        frame: { x: 100, y: 200, width: 200, height: 80 },
        center: { x: 200, y: 240 },
      },
      {
        role: "Button",
        identifier: "other-btn",
        label: "continue",
        title: "",
        value: "",
        enabled: true,
        frame: { x: 100, y: 300, width: 200, height: 80 },
        center: { x: 200, y: 340 },
      },
      {
        role: "Button",
        identifier: "",
        label: "Save",
        title: "",
        value: "",
        enabled: true,
        frame: { x: 100, y: 400, width: 200, height: 80 },
        center: { x: 200, y: 440 },
      },
      {
        role: "Button",
        identifier: "",
        label: "Duplicate",
        title: "",
        value: "",
        enabled: true,
        frame: { x: 100, y: 500, width: 200, height: 80 },
        center: { x: 200, y: 540 },
      },
      {
        role: "Button",
        identifier: "",
        label: "Duplicate",
        title: "",
        value: "",
        enabled: true,
        frame: { x: 100, y: 600, width: 200, height: 80 },
        center: { x: 200, y: 640 },
      },
      {
        role: "StaticText",
        identifier: "",
        label: "",
        title: "DetailsTitle",
        value: "",
        enabled: true,
        frame: { x: 100, y: 700, width: 200, height: 80 },
        center: { x: 200, y: 740 },
      },
      {
        role: "TextField",
        identifier: "",
        label: "",
        title: "",
        value: "QueryText",
        enabled: true,
        frame: { x: 100, y: 800, width: 200, height: 80 },
        center: { x: 200, y: 840 },
      },
    ];
    const injectSimulatorInput = vi.fn(async (request: { readonly kind: string }) =>
      request.kind === "describe-ui"
        ? processResult(
            JSON.stringify({
              elements: screenElements,
              total: screenElements.length,
              truncated: false,
            }),
          )
        : processResult(""),
    );
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      injectSimulatorInput,
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);

    const runTap = (actionId: string, target: string) =>
      service.execute(
        simulatorRequest({
          actionId: actionId as never,
          kind: "tap",
          bundleIdentifier: undefined,
          requestedBy: actor,
          target,
          approval: { kind: "approved", approvalId: ids.approval as never },
        }),
        context,
      );

    // Identifier beats label even when another element carries the same label.
    const byId = await runTap("30000000-0000-4000-8000-000000000041", "continue");
    expect(byId.outcome).toBe("succeeded");
    expect(byId.diagnostics[0]?.message).toBe("tap completed (target=continue, x=200, y=240)");
    expect(injectSimulatorInput.mock.calls[1]?.[0]).toMatchObject({
      kind: "tap",
      point: { x: 200, y: 240 },
      upright: true,
    });
    expect(
      (injectSimulatorInput.mock.calls[1]?.[0] as Record<string, unknown>).target,
    ).toBeUndefined();

    // Label, title, and value each resolve when higher tiers have no match.
    const byLabel = await runTap("30000000-0000-4000-8000-000000000042", "Save");
    expect(byLabel.outcome).toBe("succeeded");
    expect(byLabel.diagnostics[0]?.message).toBe("tap completed (target=Save, x=200, y=440)");

    const byTitle = await runTap("30000000-0000-4000-8000-000000000043", "DetailsTitle");
    expect(byTitle.outcome).toBe("succeeded");
    expect(byTitle.diagnostics[0]?.message).toBe(
      "tap completed (target=DetailsTitle, x=200, y=740)",
    );

    const byValue = await runTap("30000000-0000-4000-8000-000000000044", "QueryText");
    expect(byValue.outcome).toBe("succeeded");
    expect(byValue.diagnostics[0]?.message).toBe("tap completed (target=QueryText, x=200, y=840)");

    const tapsBeforeRefusals = injectSimulatorInput.mock.calls.filter(
      ([req]) => req.kind === "tap",
    ).length;
    expect(tapsBeforeRefusals).toBe(4);

    // Zero matches -> target-not-found with 0 matches, nothing tapped.
    const missing = await runTap("30000000-0000-4000-8000-000000000045", "Missing");
    expect(missing.outcome).toBe("failed");
    expect(missing.diagnostics[0]?.message).toContain("target-not-found");
    expect(missing.diagnostics[0]?.message).toContain("0 matches");

    // Multiple matches -> target-ambiguous with exact count, nothing tapped.
    const ambiguous = await runTap("30000000-0000-4000-8000-000000000046", "Duplicate");
    expect(ambiguous.outcome).toBe("failed");
    expect(ambiguous.diagnostics[0]?.message).toContain("target-ambiguous");
    expect(ambiguous.diagnostics[0]?.message).toContain("2 elements");

    const tapsAfterRefusals = injectSimulatorInput.mock.calls.filter(
      ([req]) => req.kind === "tap",
    ).length;
    expect(tapsAfterRefusals).toBe(4);
  });

  it("refuses target-based Simulator tap without tapping when describe-ui returns a truncated hierarchy", async () => {
    const injectSimulatorInput = vi.fn(async (request: { readonly kind: string }) =>
      request.kind === "describe-ui"
        ? processResult(
            JSON.stringify({
              elements: [
                {
                  role: "Button",
                  identifier: "",
                  label: "Continue",
                  title: "",
                  value: "",
                  enabled: true,
                  frame: { x: 100, y: 200, width: 200, height: 80 },
                  center: { x: 200, y: 240 },
                },
              ],
              total: 320,
              truncated: true,
            }),
          )
        : processResult(""),
    );
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      injectSimulatorInput,
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);

    const refused = await service.execute(
      simulatorRequest({
        actionId: "30000000-0000-4000-8000-000000000047" as never,
        kind: "tap",
        bundleIdentifier: undefined,
        requestedBy: actor,
        target: "Continue",
        approval: { kind: "approved", approvalId: ids.approval as never },
      }),
      context,
    );

    expect(refused.outcome).toBe("failed");
    expect(refused.truncated).toBe(true);
    expect(refused.diagnostics[0]?.message).toContain("target-truncated");
    expect(refused.diagnostics[0]?.message).toContain("1 of 320 elements returned");
    expect(injectSimulatorInput.mock.calls.filter(([req]) => req.kind === "tap")).toHaveLength(0);
  });

  it("fails closed as unavailable for describe-ui when no desktop device helper is wired", async () => {
    const service = new AppleToolchainService({
      execute: discoveryExecutor(),
      platform: "darwin",
      writeArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-07-27T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);

    const evidence = await service.execute(
      simulatorRequest({
        kind: "describe-ui",
        bundleIdentifier: undefined,
        approval: { kind: "not-required" },
      }),
      context,
    );
    expect(evidence.outcome).toBe("unavailable");
    expect(evidence.diagnostics[0]?.message).toContain("device helper");
    expect(evidence.diagnostics[0]?.message).toContain("never activates Simulator.app");
  });
});
