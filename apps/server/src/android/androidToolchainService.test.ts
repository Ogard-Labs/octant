import type { DeviceOwnership } from "../deviceOwnership";
import { DeviceInputFeedback } from "../deviceScreen";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AndroidDiscoveryRequest,
  AndroidEmulatorRequest,
  ToolActionAuthority,
  ToolActionCancellation,
} from "@octant/contracts";
import { beforeAll, describe, expect, it, vi } from "vitest";

type ServiceConstructor = new (options: Record<string, unknown>) => {
  readonly ownership: DeviceOwnership;
  discover(request: AndroidDiscoveryRequest, context: ExecutionContext): Promise<any>;
  execute(
    request: AndroidEmulatorRequest,
    context: ExecutionContext,
    feedback?: DeviceInputFeedback,
  ): Promise<any>;
  snapshot(context: ExecutionContext): any;
  mayStillRun(emulatorId: never, context: ExecutionContext): Promise<boolean>;
  cancel(request: ToolActionCancellation, context: ExecutionContext): Promise<boolean>;
  requestPaneOpen(context: ExecutionContext, emulatorId: string): any;
  watchScreen(
    id: string,
    context: ExecutionContext,
    signal: AbortSignal,
  ): Promise<
    | {
        kind: "watching";
        screen: { width: number; height: number };
        frames: ReadableStream<Uint8Array>;
        transport: { kind: "stream" } | { kind: "screencap"; reason: string };
      }
    | { kind: "unavailable"; message: string }
  >;
  close(): Promise<void>;
};

let AndroidToolchainService: ServiceConstructor;
let isReplayedAndroidEvidence: (value: unknown) => boolean;
let androidToolchainStorePaths: (
  environment: Readonly<Record<string, string | undefined>>,
  home?: string,
) => ReadonlyArray<string>;

beforeAll(async () => {
  const path = "./androidToolchainService";
  const loaded = await import(path).catch(() => undefined);
  expect(loaded).toBeDefined();
  expect(loaded?.AndroidToolchainService).toBeTypeOf("function");
  AndroidToolchainService = loaded!.AndroidToolchainService as ServiceConstructor;
  isReplayedAndroidEvidence = loaded!.isReplayedAndroidEvidence as typeof isReplayedAndroidEvidence;
  androidToolchainStorePaths = loaded!
    .androidToolchainStorePaths as typeof androidToolchainStorePaths;
});

const ids = {
  action: "30000000-0000-4000-8000-000000000001",
  correlation: "30000000-0000-4000-8000-000000000002",
  host: "30000000-0000-4000-8000-000000000003",
  project: "30000000-0000-4000-8000-000000000004",
  provider: "30000000-0000-4000-8000-000000000007",
  thread: "30000000-0000-4000-8000-000000000008",
  checkout: "30000000-0000-4000-8000-000000000009",
  approval: "30000000-0000-4000-8000-000000000011",
} as const;

const authority: ToolActionAuthority = {
  hostId: ids.host as never,
  mode: "code",
  projectId: ids.project as never,
  providerInstanceId: ids.provider as never,
  extension: { kind: "core" },
};

interface ExecutionContext {
  readonly authority: ToolActionAuthority;
  readonly threadId: any;
  readonly checkoutId: any;
  readonly checkoutRoot: string;
  readonly artifactRoot: string;
  readonly executionPolicy: "plan" | "approval-gated" | "full-access";
  readonly approvalValid: boolean;
  readonly inputGranted?: boolean;
}

const context: ExecutionContext = {
  authority,
  threadId: ids.thread,
  checkoutId: ids.checkout,
  checkoutRoot: "/private/project",
  artifactRoot: "/private/artifacts",
  executionPolicy: "full-access",
  approvalValid: true,
};

const actor = { kind: "local-user" as const, actorId: "30000000-0000-4000-8000-000000000099" };

const discoveryRequest: AndroidDiscoveryRequest = {
  actionId: ids.action as never,
  correlationId: ids.correlation as never,
  authority,
  threadId: ids.thread as never,
  checkoutId: ids.checkout as never,
};

function processResult(stdout: string) {
  return {
    termination: "exited" as const,
    exitCode: 0,
    stdout: new TextEncoder().encode(stdout),
    stderr: new Uint8Array(),
    cleanupUncertain: false,
  };
}

function discoveryExecutor() {
  // Powering off takes the emulator off adb, as it does a moment later on a real host.
  let poweredOff = false;
  return vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) => {
    const argv = input.argv.join(" ");
    if (argv.includes("reboot")) poweredOff = true;
    if (argv.includes("-list-avds")) return processResult("Pixel_8_API_34\n");
    if (argv.includes("devices")) {
      if (poweredOff) return processResult("List of devices attached\n");
      return processResult(
        "List of devices attached\nemulator-5554          device product:sdk_gphone64_arm64\n",
      );
    }
    if (argv.includes("ro.boot.qemu.avd_name")) {
      return processResult("Pixel_8_API_34\n");
    }
    if (argv.includes("sys.boot_completed")) return processResult("1\n");
    if (argv.includes("input tap") || argv.includes("input swipe") || argv.includes("input text")) {
      return processResult("");
    }
    if (argv.includes("root") || argv.includes("reboot")) return processResult("");
    return processResult("");
  });
}

function action(kind: AndroidEmulatorRequest["kind"], extra: Record<string, unknown> = {}) {
  return {
    actionId: ids.action,
    correlationId: ids.correlation,
    authority,
    threadId: ids.thread,
    checkoutId: ids.checkout,
    kind,
    emulatorId: "Pixel_8_API_34",
    approval: { kind: "not-required" },
    timeoutMs: 30_000,
    ...extra,
  } as AndroidEmulatorRequest;
}

describe("AndroidToolchainService", () => {
  it("retires ownership only on a complete emulator inventory", async () => {
    const base = discoveryExecutor();
    const header = "List of devices attached\n";
    let inventory = "";
    let names = "Pixel_8_API_34\n";
    const service = new AndroidToolchainService({
      execute: async (input: Parameters<typeof base>[0]) => {
        if (input.argv.includes("-list-avds")) return processResult(names);
        if (input.argv.includes("devices")) return processResult(inventory);
        return base(input);
      },
      access: async () => undefined,
      realpath: async (path: string) => path,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      now: () => "2026-09-18T10:00:00.000Z",
      newId: () => ids.action,
    });
    const id = "Pixel_8_API_34";
    const retired = vi.fn();
    try {
      service.ownership.childBoot(id, ids.thread, retired);
      for (inventory of [
        "",
        "missing header\n",
        header + "emulator-5554\n",
        header + "emulator-5554 unknown-state\n",
        header + "emulator-5554 offline",
        header + "emulator-5554 device\nemulator-\n",
        header + "emulator-5554 offline\n",
        header + "emulator-5554 device\n",
      ]) {
        await service.discover(discoveryRequest, context);
        expect(retired).not.toHaveBeenCalled();
        expect(await service.mayStillRun(id as never, context)).toBe(true);
      }
      expect(await service.mayStillRun("Pixel_9" as never, context)).toBe(false);
      inventory = header;
      names = "invalid name\n";
      await service.discover(discoveryRequest, context);
      expect(retired).not.toHaveBeenCalled();
      names = id + "\n";
      await service.discover(discoveryRequest, context);
      expect(retired).toHaveBeenCalledOnce();
      service.ownership.childBoot(id, ids.thread, retired);
      names = "";
      inventory = header + "attached-phone\tdevice product:phone\n";
      await service.discover(discoveryRequest, context);
      expect(retired).toHaveBeenCalledTimes(2);
    } finally {
      await service.close();
    }
  });

  it("counts an offline emulator as possibly the one a helper held only when it is that AVD, or cannot say", async () => {
    // emulator-5556 is offline: adbd cannot name it, but its console can.
    const offlineNamed = (name: string | undefined) =>
      vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) => {
        const argv = input.argv.join(" ");
        if (argv.includes("-list-avds")) return processResult("Pixel_8_API_34\nPixel_9\n");
        if (argv.includes("devices"))
          return processResult("List of devices attached\nemulator-5556          offline\n");
        if (argv.includes("emu avd name"))
          return name === undefined
            ? { ...processResult(""), exitCode: 1 }
            : name.startsWith("KO") || name === ""
              ? processResult(`${name}\r\n`)
              : processResult(`${name}\r\nOK\r\n`);
        return processResult("");
      });
    const mayRun = async (name: string | undefined) => {
      const service = new AndroidToolchainService({
        execute: offlineNamed(name) as never,
        access: async () => undefined,
        realpath: async (path: string) => path,
        environment: () => ({ ANDROID_HOME: "/sdk" }),
        writeArtifact: async () => undefined,
        now: () => "2026-09-18T10:00:00.000Z",
        newId: () => ids.action,
      });
      try {
        const reconcile = vi.spyOn(service.ownership, "reconcile");
        await service.discover(discoveryRequest, context);
        expect(reconcile).not.toHaveBeenCalled();
        return await service.mayStillRun("Pixel_8_API_34" as never, context);
      } finally {
        await service.close();
      }
    };
    // Another AVD offline does not keep a stopped one's record.
    expect(await mayRun("Pixel_9")).toBe(false);
    expect(await mayRun("Pixel_8_API_34")).toBe(true);
    expect(await mayRun(undefined)).toBe(true);
    // A refused console says nothing about which AVD it is, however adb exits.
    expect(await mayRun("KO: authentication required")).toBe(true);
    expect(await mayRun("")).toBe(true);
  });

  it("names the AVD store, and a configured ANDROID_AVD_HOME, as state confined commands may write", () => {
    const home = "/home/without-a-store";
    const store = join(home, ".android");
    expect(androidToolchainStorePaths({}, home)).toEqual([store]);
    expect(androidToolchainStorePaths({ ANDROID_AVD_HOME: "/store/avds" }, home)).toEqual([
      store,
      "/store/avds",
    ]);
    // An explicitly empty override is unset: forwarding "" would make the
    // confinement builder refuse every Android command, not just this one.
    expect(androidToolchainStorePaths({ ANDROID_AVD_HOME: "" }, home)).toEqual([store]);
  });

  it("follows an AVD store linked to another disk, but never to a folder holding the home", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-avd-store-")));
    try {
      const home = join(root, "home");
      const store = join(home, ".android");
      const disk = join(root, "disk", "avds");
      mkdirSync(store, { recursive: true });
      mkdirSync(disk, { recursive: true });
      const link = join(store, "avd");

      mkdirSync(link);
      expect(androidToolchainStorePaths({}, home)).toEqual([store]);
      rmSync(link, { recursive: true });

      symlinkSync(disk, link);
      expect(androidToolchainStorePaths({}, home)).toEqual([store, disk]);
      expect(androidToolchainStorePaths({ ANDROID_AVD_HOME: disk }, home)).toEqual([store, disk]);

      for (const wide of [home, root, "/"]) {
        rmSync(link);
        symlinkSync(wide, link);
        expect(androidToolchainStorePaths({}, home)).toEqual([store]);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("drops an empty ANDROID_AVD_HOME instead of forwarding it to toolchain commands", async () => {
    const environments: Array<Record<string, string>> = [];
    const base = discoveryExecutor();
    const service = new AndroidToolchainService({
      execute: vi.fn(
        async (input: {
          readonly argv: ReadonlyArray<string>;
          readonly environment: Record<string, string>;
        }) => {
          environments.push(input.environment);
          return base(input);
        },
      ),
      access: async () => undefined,
      realpath: async (path: string) => path,
      environment: () => ({ ANDROID_HOME: "/sdk", ANDROID_AVD_HOME: "" }),
      writeArtifact: async () => undefined,
      now: () => "2026-09-18T10:00:00.000Z",
      newId: () => ids.action,
    });
    try {
      await service.discover(discoveryRequest, context);
      expect(environments.length).toBeGreaterThan(0);
      expect(environments.every((env) => env.ANDROID_AVD_HOME === undefined)).toBe(true);
    } finally {
      await service.close();
    }
  });

  it("passes a configured ANDROID_AVD_HOME through to toolchain commands", async () => {
    const environments: Array<Record<string, string>> = [];
    const base = discoveryExecutor();
    const service = new AndroidToolchainService({
      execute: vi.fn(
        async (input: {
          readonly argv: ReadonlyArray<string>;
          readonly environment: Record<string, string>;
        }) => {
          environments.push(input.environment);
          return base(input);
        },
      ),
      access: async () => undefined,
      realpath: async (path: string) => path,
      environment: () => ({ ANDROID_HOME: "/sdk", ANDROID_AVD_HOME: "/store/avds" }),
      writeArtifact: async () => undefined,
      now: () => "2026-09-18T10:00:00.000Z",
      newId: () => ids.action,
    });
    try {
      await service.discover(discoveryRequest, context);
      expect(environments.length).toBeGreaterThan(0);
      expect(environments.every((env) => env.ANDROID_AVD_HOME === "/store/avds")).toBe(true);
    } finally {
      await service.close();
    }
  });

  it.each([false, true])(
    "keeps a newer empty discovery when an older listing finishes (initially populated: %s)",
    async (populated) => {
      const base = discoveryExecutor();
      let release = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let hold = false;
      let removed = false;
      const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) => {
        if (removed && input.argv.includes("-list-avds")) return processResult("");
        const result = await base(input);
        if (hold && input.argv.includes("devices")) {
          hold = false;
          await gate;
        }
        return result;
      });
      const service = new AndroidToolchainService({
        execute,
        access: async () => undefined,
        realpath: async (path: string) => path,
        environment: () => ({ ANDROID_HOME: "/sdk" }),
        writeArtifact: async () => undefined,
        now: () => "2026-09-18T10:00:00.000Z",
        newId: () => ids.action,
      });
      try {
        if (populated) await service.discover(discoveryRequest, context);
        hold = true;
        const pending = service.discover(discoveryRequest, context);
        await vi.waitFor(() => expect(hold).toBe(false));
        removed = true;
        expect(await service.discover(discoveryRequest, context)).toMatchObject({
          kind: "discovered",
          emulators: [],
        });
        release();
        expect(await pending).toMatchObject({ kind: "discovered", emulators: [] });
      } finally {
        release();
        await service.close();
      }
    },
  );

  it("does not let an older SDK failure clear a newer successful discovery", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    const service = new AndroidToolchainService({
      execute: discoveryExecutor(),
      access: async () => {
        if (first) {
          first = false;
          await gate;
          throw new Error("missing");
        }
      },
      realpath: async (path: string) => path,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      now: () => "2026-09-18T10:00:00.000Z",
      newId: () => ids.action,
    });
    try {
      const pending = service.discover(discoveryRequest, context);
      await vi.waitFor(() => expect(first).toBe(false));
      const latest = await service.discover(discoveryRequest, context);
      expect(latest).toMatchObject({
        kind: "discovered",
        emulators: [{ emulatorId: "Pixel_8_API_34" }],
      });
      release();
      expect(await pending).toEqual(latest);
    } finally {
      release();
      await service.close();
    }
  });

  it("preserves a shutdown completed while discovery was reading stale devices", async () => {
    const base = discoveryExecutor();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let hold = false;
    const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) => {
      const result = await base(input);
      // Only the discovery that is being held reads stale devices; the shutdown's own
      // wait for the emulator to leave adb must not queue behind it.
      if (hold && input.argv.includes("devices")) {
        hold = false;
        await gate;
      }
      return result;
    });
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      realpath: async (path: string) => path,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      now: () => "2026-09-18T10:00:00.000Z",
      newId: () => ids.action,
      shutdownSettle: { absentMs: 0, pollMs: 1 },
    });
    try {
      await service.discover(discoveryRequest, context);
      hold = true;
      const pending = service.discover(discoveryRequest, context);
      await vi.waitFor(() =>
        expect(execute.mock.calls.filter(([call]) => call.argv.includes("devices"))).toHaveLength(
          2,
        ),
      );
      expect((await service.execute(action("shutdown"), context)).outcome).toBe("succeeded");
      release();
      const discovered = await pending;
      expect(discovered.emulators[0]).toMatchObject({ state: "shutdown" });
      expect(discovered.emulators[0].serial).toBeUndefined();
    } finally {
      release();
      await service.close();
    }
  });

  describe("shutting an emulator down", () => {
    /**
     * Adb keeps listing the emulator after the power-off is accepted, as a real one does:
     * as a device, then not at all for a moment as the transport restarts, then `offline`
     * while the emulator saves its state, and finally not at all.
     */
    function slowExitingEmulator(listedAfterPowerOff: number) {
      let poweredOff = false;
      let listings = 0;
      const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) => {
        const argv = input.argv.join(" ");
        if (argv.includes("-list-avds")) return processResult("Pixel_8_API_34\n");
        if (argv.includes("devices")) {
          if (!poweredOff) {
            return processResult("List of devices attached\nemulator-5554          device\n");
          }
          listings += 1;
          if (listings > listedAfterPowerOff || (listings > 1 && listings <= 3)) {
            return processResult("List of devices attached\n");
          }
          const state = listings === 1 ? "device" : "offline";
          return processResult(`List of devices attached\nemulator-5554          ${state}\n`);
        }
        if (argv.includes("ro.boot.qemu.avd_name")) return processResult("Pixel_8_API_34\n");
        if (argv.includes("reboot")) poweredOff = true;
        return processResult("");
      });
      return Object.assign(execute, { listings: () => listings });
    }

    function serviceFor(
      execute: ReturnType<typeof slowExitingEmulator>,
      extra: Record<string, unknown> = {},
    ) {
      const states: Array<string | undefined> = [];
      const service = new AndroidToolchainService({
        execute,
        access: async () => undefined,
        realpath: async (path: string) => path,
        environment: () => ({ ANDROID_HOME: "/sdk" }),
        writeArtifact: async () => undefined,
        now: () => "2026-10-16T10:00:00.000Z",
        newId: () => ids.action,
        shutdownSettle: { timeoutMs: 5_000, pollMs: 5, absentMs: 150 },
        observeEmulators: (emulators: ReadonlyArray<{ state: string }>) =>
          states.push(emulators[0]?.state),
        ...extra,
      });
      return { service, states };
    }

    it("keeps the emulator shutting down until adb has stayed without it, through a discovery and a brief gap", async () => {
      const execute = slowExitingEmulator(40);
      const { service, states } = serviceFor(execute);
      try {
        await service.discover(discoveryRequest, context);
        states.length = 0;
        const shutdown = service.execute(action("shutdown"), context);
        await vi.waitFor(() =>
          expect(service.snapshot(context).emulators[0]).toMatchObject({ state: "shutting-down" }),
        );
        // The pane re-reads discovery while the emulator is still running; that must not
        // bring it back as running, nor call it shut down when adb has dropped it for a moment.
        const meanwhile = await service.discover(discoveryRequest, context);
        expect(meanwhile.emulators[0]).toMatchObject({ state: "shutting-down" });
        expect((await shutdown).outcome).toBe("succeeded");
        // It was reported stopped only after the last listing, not at the first gap.
        expect(execute.listings()).toBeGreaterThan(40);
        expect(service.snapshot(context).emulators[0]).toMatchObject({ state: "shutdown" });
        expect(service.snapshot(context).emulators[0].serial).toBeUndefined();
        expect(states).toEqual(["shutting-down", "shutting-down", "shutdown"]);
      } finally {
        await service.close();
      }
    });

    it("keeps ownership when adb returns an incomplete reply after power-off", async () => {
      const execute = slowExitingEmulator(0);
      const { service } = serviceFor(execute, {
        shutdownSettle: { timeoutMs: 0, pollMs: 1, absentMs: 0 },
      });
      try {
        await service.discover(discoveryRequest, context);
        const retired = vi.fn();
        service.ownership.childBoot("Pixel_8_API_34", ids.thread, retired);
        execute.mockResolvedValue(processResult(""));
        expect((await service.execute(action("shutdown"), context)).outcome).toBe("timed-out");
        expect(retired).not.toHaveBeenCalled();
      } finally {
        await service.close();
      }
    });

    it("says the emulator is still running when it does not stop in time", async () => {
      const { service } = serviceFor(slowExitingEmulator(Number.POSITIVE_INFINITY), {
        shutdownSettle: { timeoutMs: 100, pollMs: 5, absentMs: 150 },
      });
      try {
        await service.discover(discoveryRequest, context);
        const evidence = await service.execute(action("shutdown"), context);
        expect(evidence.outcome).toBe("timed-out");
        expect(service.snapshot(context).emulators[0]).toMatchObject({
          state: "booted",
          serial: "emulator-5554",
        });
      } finally {
        await service.close();
      }
    });

    it("stops the serial's serve-avd once the emulator has stopped, and not before", async () => {
      const release = vi.fn(async () => undefined);
      const { service } = serviceFor(slowExitingEmulator(40), {
        serveAvd: { open: vi.fn(), release },
      });
      try {
        await service.discover(discoveryRequest, context);
        const shutdown = service.execute(action("shutdown"), context);
        await vi.waitFor(() =>
          expect(service.snapshot(context).emulators[0]).toMatchObject({ state: "shutting-down" }),
        );
        expect(release).not.toHaveBeenCalled();
        await shutdown;
        expect(release).toHaveBeenCalledExactlyOnceWith("emulator-5554");
      } finally {
        await service.close();
      }
    });

    it("stops the serial's serve-avd when discovery finds the emulator gone, and keeps it while the emulator stays", async () => {
      const release = vi.fn(async () => undefined);
      let listed = true;
      const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) => {
        const argv = input.argv.join(" ");
        if (argv.includes("-list-avds")) return processResult("Pixel_8_API_34\n");
        if (argv.includes("devices")) {
          return processResult(
            listed
              ? "List of devices attached\nemulator-5554          device\n"
              : "List of devices attached\n",
          );
        }
        if (argv.includes("ro.boot.qemu.avd_name")) return processResult("Pixel_8_API_34\n");
        return processResult("");
      });
      const { service } = serviceFor(execute as never, { serveAvd: { open: vi.fn(), release } });
      try {
        await service.discover(discoveryRequest, context);
        await service.discover(discoveryRequest, context);
        expect(release).not.toHaveBeenCalled();
        listed = false;
        await service.discover(discoveryRequest, context);
        expect(release).toHaveBeenCalledExactlyOnceWith("emulator-5554");
      } finally {
        await service.close();
      }
    });
  });

  it.each([
    "hello world",
    "it's quoted",
    "a; printf INJECTED",
    "$(printf INJECTED)",
    "`printf INJECTED`",
    "a\nb",
    '"quoted" & | < > \\',
  ])("keeps typed text literal when the device shell reparses it: %s", async (text) => {
    const execute = discoveryExecutor();
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      realpath: async (path: string) => path,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      now: () => "2026-09-18T10:00:00.000Z",
      newId: () => ids.action,
    });
    try {
      await service.discover(discoveryRequest, context);
      const result = await service.execute(action("type-text", { text, requestedBy: actor }), {
        ...context,
        inputGranted: true,
      });
      expect(result.outcome).toBe("succeeded");
      const argv = execute.mock.calls.find(([call]) => call.argv.includes("text"))?.[0].argv;
      expect(argv).toBeDefined();
      // Match adb's device-shell parsing; the fake input command only prints arguments.
      const command = argv?.slice(4).join(" ") ?? "";
      const received = execFileSync(
        "/bin/sh",
        ["-c", `input() { printf '%s\\0' "$@"; }; ${command}`],
        { encoding: "utf8" },
      );
      expect(received.split("\0")).toEqual(["text", text.replaceAll(" ", "%s"), ""]);
    } finally {
      await service.close();
    }
  });

  it("waits for the field's input method before typing right after a tap", async () => {
    const calls: Array<{ readonly kind: string; readonly at: number }> = [];
    const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) => {
      const argv = input.argv.join(" ");
      if (argv.includes("input tap")) calls.push({ kind: "tap", at: Date.now() });
      if (argv.includes("input text")) calls.push({ kind: "text", at: Date.now() });
      return discoveryExecutor()(input);
    });
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      realpath: async (path: string) => path,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      now: () => "2026-09-18T10:00:00.000Z",
      newId: () => ids.action,
      textSettleMs: 150,
    });
    try {
      await service.discover(discoveryRequest, context);
      const granted = { ...context, inputGranted: true };
      await service.execute(
        action("tap", { point: { x: 10, y: 10 }, requestedBy: actor }),
        granted,
      );
      await service.execute(
        action("type-text", {
          text: "octant",
          requestedBy: actor,
          actionId: "30000000-0000-4000-8000-000000000201",
        }),
        granted,
      );
      const tap = calls.find((call) => call.kind === "tap");
      const text = calls.find((call) => call.kind === "text");
      expect(tap).toBeDefined();
      expect(text).toBeDefined();
      expect((text?.at ?? 0) - (tap?.at ?? 0)).toBeGreaterThanOrEqual(140);
    } finally {
      await service.close();
    }
  });

  it("waits for the field's input method before typing even when the tap itself was slow to deliver", async () => {
    const calls: Array<{ readonly kind: string; readonly at: number }> = [];
    const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) => {
      const argv = input.argv.join(" ");
      if (argv.includes("input tap")) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        calls.push({ kind: "tap", at: Date.now() });
      }
      if (argv.includes("input text")) calls.push({ kind: "text", at: Date.now() });
      return discoveryExecutor()(input);
    });
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      realpath: async (path: string) => path,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      now: () => "2026-09-18T10:00:00.000Z",
      newId: () => ids.action,
      textSettleMs: 150,
    });
    try {
      await service.discover(discoveryRequest, context);
      const granted = { ...context, inputGranted: true };
      await service.execute(
        action("tap", { point: { x: 10, y: 10 }, requestedBy: actor }),
        granted,
      );
      await service.execute(
        action("type-text", {
          text: "octant",
          requestedBy: actor,
          actionId: "30000000-0000-4000-8000-000000000201",
        }),
        granted,
      );
      const tap = calls.find((call) => call.kind === "tap");
      const text = calls.find((call) => call.kind === "text");
      expect(tap).toBeDefined();
      expect(text).toBeDefined();
      expect((text?.at ?? 0) - (tap?.at ?? 0)).toBeGreaterThanOrEqual(140);
    } finally {
      await service.close();
    }
  });

  it("refuses discovery outside the requesting task authority before probing the SDK", async () => {
    const execute = discoveryExecutor();
    const access = vi.fn(async () => undefined);
    const service = new AndroidToolchainService({
      execute,
      access,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => ids.action,
    });
    const stranger = "30000000-0000-4000-8000-000000000099";
    for (const request of [
      { ...discoveryRequest, threadId: stranger as never },
      { ...discoveryRequest, checkoutId: stranger as never },
      { ...discoveryRequest, authority: { ...authority, hostId: stranger as never } },
      { ...discoveryRequest, authority: { ...authority, mode: "chat" as const } },
    ]) {
      expect(await service.discover(request, context)).toMatchObject({
        kind: "failure",
        failure: { category: "unauthorized" },
      });
    }
    expect(access).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it("discovers AVDs the SDK lists and which adb already sees", async () => {
    const execute = discoveryExecutor();
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    const result = await service.discover(discoveryRequest, context);
    expect(result.kind).toBe("discovered");
    if (result.kind !== "discovered") return;
    expect(result.sdk.available).toBe(true);
    expect(result.emulators).toEqual([
      expect.objectContaining({
        emulatorId: "Pixel_8_API_34",
        state: "booted",
        serial: "emulator-5554",
      }),
    ]);
  });

  it("opens a grant without sending adb input", async () => {
    const execute = discoveryExecutor();
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    execute.mockClear();
    const evidence = await service.execute(
      action("open-input", {
        requestedBy: actor,
        approval: { kind: "approved", approvalId: ids.approval },
      }),
      { ...context, executionPolicy: "approval-gated", approvalValid: true },
    );
    expect(evidence.outcome).toBe("succeeded");
    expect(evidence.kind).toBe("open-input");
    expect(JSON.stringify(evidence.diagnostics)).toContain("Input is allowed to this emulator.");
    expect(execute).not.toHaveBeenCalled();
  });

  describe("Open URL", () => {
    const url = "https://example.com/it's?a=1&token=do-not-keep-this";

    function openUrlService(stdout = "") {
      const discovery = discoveryExecutor();
      const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) =>
        input.argv.includes("am") ? processResult(stdout) : await discovery(input),
      );
      const artifacts = new Map<string, Uint8Array>();
      const service = new AndroidToolchainService({
        execute,
        access: async () => undefined,
        environment: () => ({ ANDROID_HOME: "/sdk" }),
        writeArtifact: async (reference: string, bytes: Uint8Array) => {
          artifacts.set(reference, bytes);
        },
        readArtifact: async () => undefined,
        realpath: async (path: string) => path,
        now: () => "2026-10-14T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      });
      const opened = () => execute.mock.calls.filter(([input]) => input.argv.includes("am"));
      return { service, artifacts, opened };
    }

    it("opens the approved address as one quoted word for the device shell and records only its origin", async () => {
      const { service, artifacts, opened } = openUrlService("Starting: Intent { }\n");
      const gated = { ...context, executionPolicy: "approval-gated" as const, approvalValid: true };
      await service.discover(discoveryRequest, gated);

      const evidence = await service.execute(
        action("open-url", {
          requestedBy: actor,
          url,
          approval: { kind: "approved", approvalId: ids.approval },
        }),
        gated,
      );

      expect(evidence.outcome).toBe("succeeded");
      // adb hands its argv to the device shell as one line, so the address
      // must arrive as a single quoted word: `&` and `'` stay data.
      expect(opened().map(([input]) => input.argv.slice(3))).toEqual([
        [
          "shell",
          "am",
          "start",
          "-a",
          "android.intent.action.VIEW",
          "-d",
          "'https://example.com/it'\\''s?a=1&token=do-not-keep-this'",
        ],
      ]);
      expect(evidence.diagnostics[0]?.message).toContain("https://example.com");
      expect(JSON.stringify(evidence)).not.toContain("do-not-keep-this");
      for (const bytes of artifacts.values()) {
        expect(new TextDecoder().decode(bytes)).not.toContain("do-not-keep-this");
      }
    });

    it("reports an address no app on the device opens as failed, though am exits 0", async () => {
      const { service } = openUrlService(
        "Error: Activity not started, unable to resolve Intent { act=android.intent.action.VIEW }\n",
      );
      await service.discover(discoveryRequest, context);

      const evidence = await service.execute(
        action("open-url", { requestedBy: actor, url }),
        context,
      );

      expect(evidence.outcome).toBe("failed");
      expect(JSON.stringify(evidence)).not.toContain("do-not-keep-this");
    });

    it("asks before every Open URL: no approval, Plan, or an input grant never sends it", async () => {
      const { service, opened } = openUrlService();
      const gated = {
        ...context,
        executionPolicy: "approval-gated" as const,
        approvalValid: false,
      };
      await service.discover(discoveryRequest, gated);

      const unapproved = await service.execute(
        action("open-url", { requestedBy: actor, url }),
        gated,
      );
      expect(unapproved.outcome).toBe("unauthorized");

      const underGrant = await service.execute(
        action("open-url", {
          actionId: "30000000-0000-4000-8000-000000000013",
          requestedBy: actor,
          url,
        }),
        { ...gated, approvalValid: true, inputGranted: true },
      );
      expect(underGrant.outcome).toBe("unauthorized");

      const planned = await service.execute(
        action("open-url", {
          actionId: "30000000-0000-4000-8000-000000000014",
          requestedBy: actor,
          url,
          approval: { kind: "approved", approvalId: ids.approval },
        }),
        { ...context, executionPolicy: "plan" as const },
      );
      expect(planned.outcome).toBe("unauthorized");

      // A person or an agent asks for an address, never the host, even under Full access.
      const byHost = await service.execute(
        action("open-url", {
          actionId: "30000000-0000-4000-8000-000000000015",
          requestedBy: { ...actor, kind: "system" },
          url,
        }),
        context,
      );
      expect(byHost.outcome).toBe("unauthorized");
      expect(opened()).toEqual([]);
    });

    it("tells the pane this host can open an address", () => {
      const { service } = openUrlService();
      expect(service.snapshot(context).capabilities).toEqual({
        openUrl: true,
        recordScreen: true,
        volume: true,
        rotate: true,
      });
    });
  });

  describe("Rotate", () => {
    function rotateService() {
      const discovery = discoveryExecutor();
      const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) =>
        input.argv.includes("settings") ? processResult("") : await discovery(input),
      );
      const service = new AndroidToolchainService({
        execute,
        access: async () => undefined,
        environment: () => ({ ANDROID_HOME: "/sdk" }),
        writeArtifact: async () => undefined,
        readArtifact: async () => undefined,
        realpath: async (path: string) => path,
        now: () => "2026-10-14T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      });
      const rotated = () => execute.mock.calls.filter(([input]) => input.argv.includes("settings"));
      return { service, rotated };
    }

    it("turns auto-rotate off and sets the approved orientation through adb", async () => {
      const { service, rotated } = rotateService();
      const gated = { ...context, executionPolicy: "approval-gated" as const, approvalValid: true };
      await service.discover(discoveryRequest, gated);

      const evidence = await service.execute(
        action("rotate", {
          requestedBy: actor,
          orientation: "landscape",
          approval: { kind: "approved", approvalId: ids.approval },
        }),
        gated,
      );

      expect(evidence.outcome).toBe("succeeded");
      expect(rotated().map(([input]) => input.argv.slice(3))).toEqual([
        ["shell", "settings", "put", "system", "accelerometer_rotation", "0"],
        ["shell", "settings", "put", "system", "user_rotation", "1"],
      ]);
    });

    it("asks before every Rotate: no approval, Plan, an input grant, or a non-person never sends it", async () => {
      const { service, rotated } = rotateService();
      const gated = {
        ...context,
        executionPolicy: "approval-gated" as const,
        approvalValid: false,
      };
      await service.discover(discoveryRequest, gated);

      const unapproved = await service.execute(
        action("rotate", { requestedBy: actor, orientation: "portrait" }),
        gated,
      );
      expect(unapproved.outcome).toBe("unauthorized");

      const underGrant = await service.execute(
        action("rotate", {
          actionId: "30000000-0000-4000-8000-000000000013",
          requestedBy: actor,
          orientation: "portrait",
        }),
        { ...gated, approvalValid: true, inputGranted: true },
      );
      expect(underGrant.outcome).toBe("unauthorized");

      const planned = await service.execute(
        action("rotate", {
          actionId: "30000000-0000-4000-8000-000000000014",
          requestedBy: actor,
          orientation: "portrait",
          approval: { kind: "approved", approvalId: ids.approval },
        }),
        { ...context, executionPolicy: "plan" as const },
      );
      expect(planned.outcome).toBe("unauthorized");

      const byHost = await service.execute(
        action("rotate", {
          actionId: "30000000-0000-4000-8000-000000000015",
          requestedBy: { ...actor, kind: "system" },
          orientation: "portrait",
        }),
        context,
      );
      expect(byHost.outcome).toBe("unauthorized");
      expect(rotated()).toEqual([]);
    });
  });

  describe("Screen recording", () => {
    const video = Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 1, 2, 3, 4, 5, 6, 7, 8]);
    const startId = "30000000-0000-4000-8000-0000000000a1";
    const stopId = "30000000-0000-4000-8000-0000000000a2";

    function recordingService(options: { readonly endsAtOnce?: boolean } = {}) {
      const discovery = discoveryExecutor();
      let finishRecording: (() => void) | undefined;
      const execute = vi.fn(
        async (input: { readonly argv: ReadonlyArray<string> }, signal?: AbortSignal) => {
          if (input.argv.includes("pkill")) {
            finishRecording?.();
            return processResult("");
          }
          if (input.argv.includes("screenrecord")) {
            if (options.endsAtOnce === true) return { ...processResult(""), exitCode: 1 };
            await new Promise<void>((resolve) => {
              finishRecording = resolve;
              signal?.addEventListener("abort", () => resolve());
            });
            return processResult("");
          }
          if (input.argv.includes("cat")) return { ...processResult(""), stdout: video };
          if (input.argv.includes("rm")) return processResult("");
          return await discovery(input);
        },
      );
      const artifacts = new Map<string, Uint8Array>();
      const service = new AndroidToolchainService({
        execute: execute as never,
        access: async () => undefined,
        environment: () => ({ ANDROID_HOME: "/sdk" }),
        writeArtifact: async (reference: string, bytes: Uint8Array) => {
          artifacts.set(reference, bytes);
        },
        readArtifact: async () => undefined,
        realpath: async (path: string) => path,
        now: () => "2026-10-14T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
        shutdownSettle: { absentMs: 0, pollMs: 1 },
      });
      return { service, artifacts, execute };
    }

    const approved = { kind: "approved", approvalId: ids.approval };

    it("records until stopped, then keeps the video as evidence like a screenshot", async () => {
      const { service, artifacts, execute } = recordingService();
      const gated = { ...context, executionPolicy: "approval-gated" as const, approvalValid: true };
      await service.discover(discoveryRequest, gated);

      const started = await service.execute(
        action("start-recording", { actionId: startId, requestedBy: actor, approval: approved }),
        gated,
      );
      expect(started.outcome).toBe("succeeded");
      expect(service.snapshot(gated).recordings).toEqual([
        { emulatorId: "Pixel_8_API_34", startedAt: "2026-10-14T20:00:00.000Z" },
      ]);

      const stopped = await service.execute(
        action("stop-recording", { actionId: stopId, requestedBy: actor }),
        gated,
      );

      expect(stopped.outcome).toBe("succeeded");
      expect(stopped.artifacts).toContainEqual({
        kind: "recording",
        reference: `android-recording-${stopId}`,
      });
      expect(artifacts.get(`android-recording-${stopId}`)).toEqual(video);
      expect(service.snapshot(gated).recordings).toEqual([]);
      // The device copy is removed, and the recording was asked to finish, not killed.
      const argvs = execute.mock.calls.map(([input]) => input.argv.join(" "));
      expect(argvs.some((line) => line.includes("shell pkill -2 screenrecord"))).toBe(true);
      expect(argvs.some((line) => line.includes("shell rm -f /sdcard/octant-recording-"))).toBe(
        true,
      );
    });

    it("launches one recorder when two starts arrive together", async () => {
      const { service, execute } = recordingService();
      await service.discover(discoveryRequest, context);

      const [one, two] = await Promise.all([
        service.execute(
          action("start-recording", { actionId: startId, requestedBy: actor }),
          context,
        ),
        service.execute(
          action("start-recording", {
            actionId: "30000000-0000-4000-8000-0000000000a3",
            requestedBy: actor,
          }),
          context,
        ),
      ]);

      expect([one.outcome, two.outcome].sort()).toEqual(["failed", "succeeded"]);
      expect(
        execute.mock.calls.filter(
          ([input]) => input.argv.includes("screenrecord") && input.argv.includes("--time-limit"),
        ),
      ).toHaveLength(1);
      await service.close();
    });

    it("finishes the recording and deletes its device file before a shutdown or close", async () => {
      const removed = (execute: ReturnType<typeof recordingService>["execute"]) =>
        execute.mock.calls.filter(([input]) => input.argv.includes("rm")).length;

      const shuttingDown = recordingService();
      await shuttingDown.service.discover(discoveryRequest, context);
      await shuttingDown.service.execute(
        action("start-recording", { actionId: startId, requestedBy: actor }),
        context,
      );
      await shuttingDown.service.execute(action("shutdown"), context);
      expect(removed(shuttingDown.execute)).toBe(1);
      expect(shuttingDown.service.snapshot(context).recordings).toEqual([]);

      const closing = recordingService();
      await closing.service.discover(discoveryRequest, context);
      await closing.service.execute(
        action("start-recording", { actionId: startId, requestedBy: actor }),
        context,
      );
      await closing.service.close();
      expect(removed(closing.execute)).toBe(1);
    });

    it("reports a recording that never started and a stop with nothing to stop", async () => {
      const { service } = recordingService({ endsAtOnce: true });
      await service.discover(discoveryRequest, context);

      const started = await service.execute(
        action("start-recording", { actionId: startId, requestedBy: actor }),
        context,
      );
      expect(started.outcome).toBe("failed");
      expect(service.snapshot(context).recordings).toEqual([]);

      const stopped = await service.execute(
        action("stop-recording", { actionId: stopId, requestedBy: actor }),
        context,
      );
      expect(stopped.outcome).toBe("failed");
    });

    it("asks before starting, refuses Plan and the host asking on its own, and never asks again to stop", async () => {
      const { service, execute } = recordingService();
      const gated = {
        ...context,
        executionPolicy: "approval-gated" as const,
        approvalValid: false,
      };
      await service.discover(discoveryRequest, gated);

      const unapproved = await service.execute(
        action("start-recording", { actionId: startId, requestedBy: actor }),
        gated,
      );
      expect(unapproved.outcome).toBe("unauthorized");

      const planned = await service.execute(
        action("start-recording", { actionId: startId, requestedBy: actor, approval: approved }),
        { ...context, executionPolicy: "plan" as const },
      );
      expect(planned.outcome).toBe("unauthorized");

      const byHost = await service.execute(
        action("start-recording", {
          actionId: startId,
          requestedBy: { ...actor, kind: "system" },
        }),
        context,
      );
      expect(byHost.outcome).toBe("unauthorized");
      expect(execute.mock.calls.some(([input]) => input.argv.includes("screenrecord"))).toBe(false);

      const stop = await service.execute(
        action("stop-recording", { actionId: stopId, requestedBy: actor }),
        gated,
      );
      expect(stop.outcome).not.toBe("unauthorized");
    });
  });

  it("sends a tap through adb once the destination is booted", async () => {
    const execute = discoveryExecutor();
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const evidence = await service.execute(
      action("tap", { requestedBy: actor, point: { x: 40, y: 80 } }),
      context,
    );
    expect(evidence.outcome).toBe("succeeded");
    expect(execute.mock.calls.some((call) => call[0].argv.includes("tap"))).toBe(true);
  });

  it("boots an AVD as a detached process and waits for adb readiness", async () => {
    let attached = false;
    const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) => {
      const argv = input.argv.join(" ");
      if (argv.includes("-list-avds")) return processResult("Pixel_8_API_34\n");
      if (argv.includes("devices")) {
        return processResult(
          attached
            ? "List of devices attached\nemulator-5554          device\n"
            : "List of devices attached\n",
        );
      }
      if (argv.includes("ro.boot.qemu.avd_name")) return processResult("Pixel_8_API_34\n");
      if (argv.includes("sys.boot_completed")) return processResult("1\n");
      return processResult("");
    });
    const spawnDetached = vi.fn(async () => {
      attached = true;
      return { kind: "spawned" as const, stop: async () => "stopped" as const };
    });
    const service = new AndroidToolchainService({
      execute,
      spawnDetached,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    const listed = await service.discover(discoveryRequest, context);
    expect(listed.kind).toBe("discovered");
    if (listed.kind === "discovered") {
      expect(listed.emulators[0]?.state).toBe("shutdown");
    }
    const evidence = await service.execute(action("boot", { timeoutMs: 5_000 }), context);
    expect(spawnDetached).toHaveBeenCalledWith(
      expect.objectContaining({
        argv: expect.arrayContaining([
          "-avd",
          "Pixel_8_API_34",
          "-no-window",
          "-no-audio",
          "-no-snapshot",
        ]),
      }),
    );
    expect(evidence.outcome).toBe("succeeded");
  });

  it("boots from a quickboot snapshot only while the person has snapshot boot turned on", async () => {
    let snapshotBoot = true;
    let attached = false;
    const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) => {
      const argv = input.argv.join(" ");
      if (argv.includes("-list-avds")) return processResult("Pixel_8_API_34\n");
      if (argv.includes("devices")) {
        return processResult(
          attached
            ? "List of devices attached\nemulator-5554          device\n"
            : "List of devices attached\n",
        );
      }
      if (argv.includes("ro.boot.qemu.avd_name")) return processResult("Pixel_8_API_34\n");
      if (argv.includes("sys.boot_completed")) return processResult("1\n");
      return processResult("");
    });
    const spawnDetached = vi.fn(async (_input: { readonly argv: ReadonlyArray<string> }) => {
      attached = true;
      return { kind: "spawned" as const, stop: async () => "stopped" as const };
    });
    const service = new AndroidToolchainService({
      execute,
      spawnDetached,
      snapshotBoot: () => snapshotBoot,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);

    const warm = await service.execute(action("boot", { timeoutMs: 5_000 }), context);
    expect(warm.outcome).toBe("succeeded");
    expect(spawnDetached.mock.calls[0]?.[0].argv).toEqual(
      expect.arrayContaining(["-avd", "Pixel_8_API_34", "-no-window", "-no-audio"]),
    );
    expect(spawnDetached.mock.calls[0]?.[0].argv).not.toContain("-no-snapshot");

    // The setting is read at each boot, so turning it off needs no restart.
    snapshotBoot = false;
    attached = false;
    await service.discover(discoveryRequest, context);
    await service.execute(action("boot", { timeoutMs: 5_000 }), context);
    expect(spawnDetached.mock.calls[1]?.[0].argv).toContain("-no-snapshot");
  });

  describe("an emulator that never comes online", () => {
    async function bootNeverReady(stop: () => Promise<"stopped" | "still-running">) {
      const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) => {
        const argv = input.argv.join(" ");
        if (argv.includes("-list-avds")) return processResult("Pixel_8_API_34\n");
        // adb sees the emulator, but it stays offline and never reports a device.
        if (argv.includes("devices")) {
          return processResult("List of devices attached\nemulator-5554          offline\n");
        }
        return processResult("");
      });
      const spawnDetached = vi.fn(async () => ({ kind: "spawned" as const, stop }));
      const service = new AndroidToolchainService({
        execute,
        spawnDetached,
        access: async () => undefined,
        environment: () => ({ ANDROID_HOME: "/sdk" }),
        writeArtifact: async () => undefined,
        readArtifact: async () => undefined,
        realpath: async (path: string) => path,
        now: () => "2026-09-20T20:00:00.000Z",
        newId: () => "30000000-0000-4000-8000-000000000012",
      });
      await service.discover(discoveryRequest, context);
      const evidence = await service.execute(action("boot", { timeoutMs: 1_200 }), context);
      return { evidence, state: service.snapshot(context).emulators[0]?.state };
    }

    it("stops the emulator it started and reports a complete cleanup", async () => {
      const stop = vi.fn(async () => "stopped" as const);
      const { evidence, state } = await bootNeverReady(stop);
      expect(stop).toHaveBeenCalledTimes(1);
      expect(evidence.outcome).toBe("timed-out");
      expect(evidence.cleanup).toBe("complete");
      expect(state).toBe("shutdown");
    });

    it("does not claim a complete cleanup when the emulator would not stop", async () => {
      const { evidence } = await bootNeverReady(async () => "still-running");
      expect(evidence.outcome).toBe("interrupted");
      expect(evidence.cleanup).toBe("uncertain");
    });
  });

  it("stamps a pane-open request for the bound thread", async () => {
    const service = new AndroidToolchainService({
      execute: discoveryExecutor(),
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    });
    const snapshot = service.requestPaneOpen(context, "Pixel_8_API_34" as never);
    expect(snapshot.paneOpenRequest).toEqual({
      requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      emulatorId: "Pixel_8_API_34",
      requestedAt: "2026-09-20T20:00:00.000Z",
    });
    const other = { ...context, threadId: "30000000-0000-4000-8000-000000000099" as never };
    service.requestPaneOpen(other, "Pixel_8_API_34" as never);
    expect(service.snapshot(context).paneOpenRequest).toEqual(snapshot.paneOpenRequest);
    expect(service.snapshot(other).paneOpenRequest).toBeDefined();
    for (let index = 0; index < 256; index += 1) {
      service.requestPaneOpen(
        { ...context, threadId: `40000000-0000-4000-8000-${String(index).padStart(12, "0")}` },
        "Pixel_8_API_34",
      );
      if (index === 128) service.requestPaneOpen(context, "Pixel_8_API_34");
    }
    expect(service.snapshot(other).paneOpenRequest).toBeUndefined();
    expect(service.snapshot(context).paneOpenRequest).toBeDefined();
  });

  it("returns replayed evidence for a repeated input without sending it again", async () => {
    const execute = discoveryExecutor();
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => "30000000-0000-4000-8000-000000000012",
    });
    await service.discover(discoveryRequest, context);
    const request = action("tap", { requestedBy: actor, point: { x: 1, y: 2 } });
    const used = vi.spyOn(service.ownership, "personUsed");
    const first = await service.execute(request, context);
    execute.mockClear();
    const second = await service.execute(request, context);
    expect(used).toHaveBeenCalledExactlyOnceWith(request.emulatorId);
    expect(first.outcome).toBe("succeeded");
    expect(second.outcome).toBe("succeeded");
    expect(isReplayedAndroidEvidence(second)).toBe(true);
    expect(execute).not.toHaveBeenCalled();
  });
  it("keeps completed input evidence scoped and rejects changed or unauthorized replay", async () => {
    const execute = discoveryExecutor();
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => ids.action,
    });
    await service.discover(discoveryRequest, context);
    const request = action("tap", { requestedBy: actor, point: { x: 1, y: 2 } });
    await service.execute(request, context);
    const other = { ...context, threadId: "30000000-0000-4000-8000-000000000099" as never };
    expect(service.snapshot(other).recentEvidence).toEqual([]);
    execute.mockClear();
    const forbidden = await service.execute(request, other);
    expect(forbidden.outcome).toBe("unauthorized");
    const changed = await service.execute({ ...request, point: { x: 3, y: 4 } }, context);
    expect(changed.outcome).toBe("unauthorized");
    const revoked = await service.execute(request, { ...context, executionPolicy: "plan" });
    expect(revoked.outcome).toBe("unauthorized");
    expect(execute).not.toHaveBeenCalled();
  });

  it("keeps a running action private and only lets its owner cancel it", async () => {
    const held = Promise.withResolvers<void>();
    const discovery = discoveryExecutor();
    let signalSeen: AbortSignal | undefined;
    const execute = vi.fn(
      async (input: { readonly argv: ReadonlyArray<string> }, signal?: AbortSignal) => {
        if (!input.argv.includes("tap")) return discovery(input);
        signalSeen = signal;
        await held.promise;
        return processResult("");
      },
    );
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => ids.action,
    });
    await service.discover(discoveryRequest, context);
    const request = action("tap", { requestedBy: actor, point: { x: 1, y: 2 } });
    const running = service.execute(request, context);
    try {
      await vi.waitFor(() => expect(signalSeen).toBeDefined());
      const other = { ...context, threadId: "30000000-0000-4000-8000-000000000099" as never };
      expect(service.snapshot(other).active).toEqual([]);
      const cancellation: ToolActionCancellation = {
        actionId: request.actionId,
        correlationId: request.correlationId,
        authority: request.authority,
        reason: "user-requested",
      };
      expect(await service.cancel(cancellation, other)).toBe(false);
      expect(signalSeen?.aborted).toBe(false);
      const duplicate = service.execute(request, context);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(execute.mock.calls.filter(([input]) => input.argv.includes("tap"))).toHaveLength(1);
      expect((await duplicate).outcome).toBe("unauthorized");
      expect(await service.cancel(cancellation, context)).toBe(true);
      expect(signalSeen?.aborted).toBe(true);
    } finally {
      held.resolve();
      await running;
    }
  });

  it("waits for action cleanup and refuses new work after closing", async () => {
    const writing = Promise.withResolvers<void>();
    const finishWrite = Promise.withResolvers<void>();
    const execute = discoveryExecutor();
    const writeArtifact = vi.fn(async () => {
      writing.resolve();
      await finishWrite.promise;
    });
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => ids.action,
    });
    await service.discover(discoveryRequest, context);
    const request = action("tap", { requestedBy: actor, point: { x: 1, y: 2 } });
    const running = service.execute(request, context);
    await writing.promise;
    let closed = false;
    const closing = service.close().then(() => {
      closed = true;
    });
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(closed).toBe(false);
      execute.mockClear();
      expect((await service.execute(request, context)).outcome).toBe("unavailable");
      expect(execute).not.toHaveBeenCalled();
      expect(writeArtifact).toHaveBeenCalledTimes(1);
    } finally {
      finishWrite.resolve();
      await running;
      await closing;
    }
    expect(service.snapshot(context).active).toEqual([]);
  });

  it("waits for the cancelled first capture to exit before closing", async () => {
    const held = Promise.withResolvers<void>();
    const discovery = discoveryExecutor();
    let signalSeen: AbortSignal | undefined;
    const execute = async (
      input: { readonly argv: ReadonlyArray<string> },
      signal?: AbortSignal,
    ) => {
      if (!input.argv.includes("screencap")) return discovery(input);
      signalSeen = signal;
      await held.promise;
      return processResult("");
    };
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => ids.action,
    });
    await service.discover(discoveryRequest, context);
    const watching = service.watchScreen("Pixel_8_API_34", context, new AbortController().signal);
    try {
      await vi.waitFor(() => expect(signalSeen).toBeDefined());
      let closed = false;
      const closing = service.close().then(() => {
        closed = true;
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(signalSeen?.aborted).toBe(true);
      expect(closed).toBe(false);
      held.resolve();
      await closing;
      expect(closed).toBe(true);
      expect(await service.discover(discoveryRequest, context)).toMatchObject({
        kind: "failure",
        failure: { category: "unavailable" },
      });
    } finally {
      held.resolve();
      await watching;
    }
  });

  it("captures only when a reader asks and stops polling after reader cancellation", async () => {
    vi.useFakeTimers();
    try {
      const discovery = discoveryExecutor();
      let captures = 0;
      const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) => {
        if (!input.argv.includes("screencap")) return discovery(input);
        captures++;
        const png = new Uint8Array(24);
        png.set([0x89, 0x50, 0x4e, 0x47]);
        new DataView(png.buffer).setUint32(16, 100);
        new DataView(png.buffer).setUint32(20, 200);
        png[8] = captures;
        return { ...processResult(""), stdout: png };
      });
      const service = new AndroidToolchainService({
        execute,
        access: async () => undefined,
        environment: () => ({ ANDROID_HOME: "/sdk" }),
        writeArtifact: async () => undefined,
        readArtifact: async () => undefined,
        realpath: async (path: string) => path,
        now: () => "2026-09-20T20:00:00.000Z",
        newId: () => ids.action,
      });
      await service.discover(discoveryRequest, context);
      const watch = await service.watchScreen(
        "Pixel_8_API_34",
        context,
        new AbortController().signal,
      );
      if (watch.kind !== "watching") throw new Error("expected screen");
      expect(watch.transport).toEqual({ kind: "screencap", reason: "no-desktop" });
      await vi.advanceTimersByTimeAsync(4_000);
      expect(captures).toBe(1);
      const reader = watch.frames.getReader();
      await reader.read();
      const next = reader.read();
      await vi.advanceTimersByTimeAsync(400);
      expect((await next).done).toBe(false);
      const beforeCancel = captures;
      await reader.cancel();
      await vi.advanceTimersByTimeAsync(4_000);
      expect(captures).toBe(beforeCancel);
      await service.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows serve-avd's stream for a booted emulator, PNG parts included, and does not screencap", async () => {
    const execute = discoveryExecutor();
    // An emulator image without `screencap -j` makes serve-avd send PNG parts.
    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xd9);
    const header = new TextEncoder().encode(
      `--frame\r\nContent-Type: image/png\r\nContent-Length: ${png.length}\r\n\r\n`,
    );
    const multipart = new Uint8Array([...header, ...png, 0x0d, 0x0a]);
    const sdkRoots: Array<string | undefined> = [];
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => ids.action,
      serveAvd: {
        open: async (_serial: string, options?: { readonly sdkRoot?: string }) => {
          sdkRoots.push(options?.sdkRoot);
          return {
            status: "attached" as const,
            attachment: {
              origin: "http://127.0.0.1:9",
              streamUrl: "http://127.0.0.1:9/helper/emulator-5554/stream.mjpeg",
            },
          };
        },
      },
      fetchImpl: async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/config")) {
          return new Response(JSON.stringify({ width: 1080, height: 1920 }));
        }
        if (url.endsWith("/stream.mjpeg")) return new Response(multipart);
        return new Response("no", { status: 404 });
      },
    });
    await service.discover(discoveryRequest, context);
    execute.mockClear();
    const watch = await service.watchScreen(
      "Pixel_8_API_34",
      context,
      new AbortController().signal,
    );
    if (watch.kind !== "watching") throw new Error("expected a managed stream");
    expect(watch.screen).toEqual({ width: 1080, height: 1920 });
    expect(watch.transport).toEqual({ kind: "stream" });
    // serve-avd runs the same adb the server discovered, not whatever is on PATH.
    expect(sdkRoots).toEqual(["/sdk"]);
    const reader = watch.frames.getReader();
    const chunk = await reader.read();
    expect(chunk.done).toBe(false);
    if (chunk.done) return;
    const length = new DataView(chunk.value.buffer, chunk.value.byteOffset, 4).getUint32(0);
    expect(chunk.value.slice(4, 4 + length)).toEqual(png);
    expect(execute).not.toHaveBeenCalled();
    await reader.cancel();
    await service.close();
  });

  describe("a serve-avd that is slow to send its first picture", () => {
    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xd9);
    const part = new Uint8Array([
      ...new TextEncoder().encode(
        `--frame\r\nContent-Type: image/png\r\nContent-Length: ${png.length}\r\n\r\n`,
      ),
      ...png,
      0x0d,
      0x0a,
    ]);

    function slowService(delayMs: number, streamWaitMs?: { firstFrame: number }) {
      const discovery = discoveryExecutor();
      const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) => {
        if (!input.argv.includes("screencap")) return discovery(input);
        const shot = new Uint8Array(24);
        shot.set([0x89, 0x50, 0x4e, 0x47]);
        new DataView(shot.buffer).setUint32(16, 100);
        new DataView(shot.buffer).setUint32(20, 200);
        return { ...processResult(""), stdout: shot };
      });
      const service = new AndroidToolchainService({
        execute,
        access: async () => undefined,
        environment: () => ({ ANDROID_HOME: "/sdk" }),
        writeArtifact: async () => undefined,
        readArtifact: async () => undefined,
        realpath: async (path: string) => path,
        now: () => "2026-09-20T20:00:00.000Z",
        newId: () => ids.action,
        ...(streamWaitMs === undefined ? {} : { streamWaitMs }),
        serveAvd: {
          open: async () => {
            await new Promise((resolve) => setTimeout(resolve, 50));
            return {
              status: "attached" as const,
              attachment: {
                origin: "http://127.0.0.1:9",
                streamUrl: "http://127.0.0.1:9/helper/emulator-5554/stream.mjpeg",
              },
            };
          },
        },
        fetchImpl: async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith("/config")) {
            return new Response(JSON.stringify({ width: 1080, height: 1920 }));
          }
          if (!url.endsWith("/stream.mjpeg")) return new Response("no", { status: 404 });
          let timer: ReturnType<typeof setTimeout> | undefined;
          return new Response(
            new ReadableStream<Uint8Array>({
              start: (controller) => {
                timer = setTimeout(() => controller.enqueue(part), delayMs);
              },
              // A reader that gave up must not meet a late picture.
              cancel: () => clearTimeout(timer),
            }),
          );
        },
      });
      return { service, execute };
    }

    it("still reaches the live stream when the first picture comes after the old five seconds budget", async () => {
      const { service } = slowService(400, { firstFrame: 5_000 });
      await service.discover(discoveryRequest, context);
      const watch = await service.watchScreen(
        "Pixel_8_API_34",
        context,
        new AbortController().signal,
      );
      if (watch.kind !== "watching") throw new Error("expected a managed stream");
      expect(watch.transport).toEqual({ kind: "stream" });
      await watch.frames.cancel();
      await service.close();
    });

    it("waits past the old five seconds by default when the stream attaches slowly under load", async () => {
      vi.useFakeTimers();
      try {
        const { service } = slowService(12_000);
        await service.discover(discoveryRequest, context);
        const watching = service.watchScreen(
          "Pixel_8_API_34",
          context,
          new AbortController().signal,
        );
        await vi.advanceTimersByTimeAsync(12_500);
        const watch = await watching;
        if (watch.kind !== "watching") throw new Error("expected a managed stream");
        expect(watch.transport).toEqual({ kind: "stream" });
        await watch.frames.cancel();
        await service.close();
      } finally {
        vi.useRealTimers();
      }
    });

    it("falls back to snapshots, saying no frames came, when the picture never arrives in time", async () => {
      const { service } = slowService(5_000, { firstFrame: 150 });
      await service.discover(discoveryRequest, context);
      const watch = await service.watchScreen(
        "Pixel_8_API_34",
        context,
        new AbortController().signal,
      );
      if (watch.kind !== "watching") throw new Error("expected snapshots");
      expect(watch.transport).toEqual({ kind: "screencap", reason: "no-frames" });
      await watch.frames.cancel();
      await service.close();
    });
  });

  it("says why it falls back to screencap when serve-avd does not attach", async () => {
    const discovery = discoveryExecutor();
    let captures = 0;
    const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) => {
      if (!input.argv.includes("screencap")) return discovery(input);
      captures += 1;
      const png = new Uint8Array(24);
      png.set([0x89, 0x50, 0x4e, 0x47]);
      new DataView(png.buffer).setUint32(16, 100);
      new DataView(png.buffer).setUint32(20, 200);
      return { ...processResult(""), stdout: png };
    });
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => ids.action,
      serveAvd: {
        open: async () => ({ status: "unavailable" as const, reason: "tool-exited" as const }),
      },
    });
    await service.discover(discoveryRequest, context);
    const watch = await service.watchScreen(
      "Pixel_8_API_34",
      context,
      new AbortController().signal,
    );
    expect(watch.kind).toBe("watching");
    if (watch.kind === "watching") {
      expect(watch.transport).toEqual({ kind: "screencap", reason: "tool-exited" });
    }
    expect(captures).toBe(1);
    if (watch.kind === "watching") await watch.frames.cancel();
    await service.close();
  });

  it("sends a tap through the managed emulator and does not also send adb", async () => {
    const execute = discoveryExecutor();
    const actions: unknown[] = [];
    let current = true;
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => ids.action,
      serveAvd: {
        open: async () => ({
          status: "attached" as const,
          attachment: {
            origin: "http://127.0.0.1:9",
            streamUrl: "http://127.0.0.1:9/helper/emulator-5554/stream.mjpeg",
          },
        }),
      },
      fetchImpl: async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/config")) {
          current = false;
          return new Response(JSON.stringify({ width: 1080, height: 1920 }));
        }
        if (url.endsWith("/action")) {
          actions.push(JSON.parse(String(init?.body)));
          return new Response(JSON.stringify({ ok: true }));
        }
        return new Response("no", { status: 404 });
      },
    });
    await service.discover(discoveryRequest, context);
    execute.mockClear();
    const evidence = await service.execute(
      action("tap", { point: { x: 540, y: 960 }, requestedBy: actor }),
      context,
    );
    expect(evidence.outcome).toBe("succeeded");
    expect(actions).toEqual([{ action: "tap", x: 0.5, y: 0.5 }]);
    expect(evidence.diagnostics).toContainEqual({
      severity: "note",
      message: "sent through serve-avd",
    });
    expect(execute).not.toHaveBeenCalled();

    // Losing authority while reading the managed screen stops both delivery paths.
    current = true;
    const cancelled = await service.execute(
      action("tap", {
        actionId: "30000000-0000-4000-8000-000000000422",
        point: { x: 540, y: 960 },
        requestedBy: actor,
      }),
      context,
      new DeviceInputFeedback(() => current),
    );
    expect(cancelled.outcome).toBe("cancelled");
    expect(actions).toHaveLength(1);
    expect(execute.mock.calls.some(([input]) => input.argv.includes("tap"))).toBe(false);
    await service.close();
  });

  it("does not send adb when the managed emulator refuses the tap", async () => {
    const execute = discoveryExecutor();
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => ids.action,
      serveAvd: {
        open: async () => ({
          status: "attached" as const,
          attachment: {
            origin: "http://127.0.0.1:9",
            streamUrl: "http://127.0.0.1:9/helper/emulator-5554/stream.mjpeg",
          },
        }),
      },
      fetchImpl: async (input: RequestInfo | URL) => {
        if (String(input).endsWith("/config")) {
          return new Response(JSON.stringify({ width: 100, height: 200 }));
        }
        return new Response(JSON.stringify({ ok: false, error: "failed" }), { status: 500 });
      },
    });
    await service.discover(discoveryRequest, context);
    execute.mockClear();
    const evidence = await service.execute(
      action("tap", { point: { x: 1, y: 1 }, requestedBy: actor }),
      context,
    );
    expect(evidence.outcome).toBe("failed");
    expect(execute).not.toHaveBeenCalled();
    await service.close();
  });

  it("presses the volume keys through adb as key events", async () => {
    const execute = discoveryExecutor();
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => ids.action,
    });
    await service.discover(discoveryRequest, context);
    for (const [index, [key, keycode]] of [
      ["volume-up", "KEYCODE_VOLUME_UP"],
      ["volume-down", "KEYCODE_VOLUME_DOWN"],
    ].entries() as IterableIterator<[number, [string, string]]>) {
      execute.mockClear();
      const evidence = await service.execute(
        action("key-press", {
          key,
          requestedBy: actor,
          actionId: `30000000-0000-4000-8000-0000000002${String(index).padStart(2, "0")}`,
        }),
        context,
      );
      expect(evidence.outcome, key).toBe("succeeded");
      expect(execute.mock.calls[0]?.[0].argv, key).toContain(keycode);
    }
    await service.close();
  });

  it("sends an unmapped key through adb once", async () => {
    const execute = discoveryExecutor();
    const opened: string[] = [];
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => ids.action,
      serveAvd: {
        open: async (serial: string) => {
          opened.push(serial);
          return {
            status: "attached" as const,
            attachment: {
              origin: "http://127.0.0.1:9",
              streamUrl: "http://127.0.0.1:9/helper/emulator-5554/stream.mjpeg",
            },
          };
        },
      },
    });
    await service.discover(discoveryRequest, context);
    execute.mockClear();
    const evidence = await service.execute(
      action("key-press", { key: "space", requestedBy: actor }),
      context,
    );
    expect(evidence.outcome).toBe("succeeded");
    expect(opened).toEqual([]);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0].argv).toContain("KEYCODE_SPACE");
    await service.close();
  });

  it("keeps one adb server alive across ten pane inputs", async () => {
    // The fake models the shared adb server: the first client that finds none
    // starts it with that client's environment, and a server started with mDNS
    // discovery on aborts before the next command, as adb 37 does on macOS 27.
    let server: { readonly pid: number; readonly crashes: boolean } | undefined;
    let nextPid = 4_000;
    const serverPids: number[] = [];
    const base = discoveryExecutor();
    const execute = vi.fn(
      async (input: {
        readonly argv: ReadonlyArray<string>;
        readonly environment: Record<string, string>;
      }) => {
        if (input.argv[0]?.endsWith("/adb")) {
          if (server === undefined || server.crashes) {
            nextPid += 1;
            server = { pid: nextPid, crashes: input.environment.ADB_MDNS !== "0" };
          }
          if (input.argv.includes("input")) serverPids.push(server.pid);
        }
        return base(input);
      },
    );
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => ids.action,
    });
    try {
      await service.discover(discoveryRequest, context);
      const inputs: ReadonlyArray<Record<string, unknown>> = [
        { kind: "tap", point: { x: 40, y: 80 } },
        { kind: "swipe", point: { x: 40, y: 800 }, toPoint: { x: 40, y: 200 } },
        { kind: "key-press", key: "home" },
        { kind: "type-text", text: "hello" },
        { kind: "key-press", key: "back" },
        { kind: "tap", point: { x: 120, y: 300 } },
        { kind: "type-text", text: "world" },
        { kind: "swipe", point: { x: 500, y: 900 }, toPoint: { x: 100, y: 900 } },
        { kind: "key-press", key: "enter" },
        { kind: "tap", point: { x: 10, y: 10 } },
      ];
      for (const [index, { kind, ...extra }] of inputs.entries()) {
        const evidence = await service.execute(
          action(kind as AndroidEmulatorRequest["kind"], {
            ...extra,
            requestedBy: actor,
            actionId: `30000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`,
          }),
          context,
        );
        expect(evidence.outcome).toBe("succeeded");
      }
      expect(serverPids).toHaveLength(10);
      expect(new Set(serverPids).size).toBe(1);
    } finally {
      await service.close();
    }
  });

  it("reports typed text as interrupted, not failed, when adb loses its server after handing it over", async () => {
    let stderr = "";
    const base = discoveryExecutor();
    const execute = vi.fn(async (input: { readonly argv: ReadonlyArray<string> }) => {
      if (!input.argv.includes("text")) return base(input);
      return {
        termination: "exited" as const,
        exitCode: 255,
        stdout: new Uint8Array(),
        stderr: new TextEncoder().encode(stderr),
        cleanupUncertain: false,
      };
    });
    const service = new AndroidToolchainService({
      execute,
      access: async () => undefined,
      environment: () => ({ ANDROID_HOME: "/sdk" }),
      writeArtifact: async () => undefined,
      readArtifact: async () => undefined,
      realpath: async (path: string) => path,
      now: () => "2026-09-20T20:00:00.000Z",
      newId: () => ids.action,
    });
    try {
      await service.discover(discoveryRequest, context);
      stderr = "* daemon not running; starting now at tcp:5037\n* daemon started successfully\n";
      const lost = await service.execute(
        action("type-text", {
          text: "hello",
          requestedBy: actor,
          actionId: "30000000-0000-4000-8000-000000000201",
        }),
        context,
      );
      expect(lost.outcome).toBe("interrupted");
      expect(JSON.stringify(lost.diagnostics)).toContain("may have reached the emulator");
      expect(JSON.stringify(lost.diagnostics)).not.toContain("hello");

      // A client that never reached the device says so, and that is a failure.
      stderr = "adb: device offline\n";
      const refused = await service.execute(
        action("type-text", {
          text: "hello",
          requestedBy: actor,
          actionId: "30000000-0000-4000-8000-000000000202",
        }),
        context,
      );
      expect(refused.outcome).toBe("failed");
    } finally {
      await service.close();
    }
  });

  describe("reading the screen and the app's log", () => {
    const screenXml =
      "<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>" +
      '<hierarchy rotation="0">' +
      '<node index="0" text="" resource-id="" class="android.widget.FrameLayout" content-desc="" clickable="false" enabled="true" bounds="[0,0][1080,2400]">' +
      '<node index="0" text="Sign in" resource-id="com.example:id/sign_in" class="android.widget.Button" content-desc="" clickable="true" enabled="true" bounds="[100,1000][980,1100]" />' +
      '<node index="1" text="Terms &amp; conditions" resource-id="" class="android.widget.TextView" content-desc="" clickable="false" enabled="false" bounds="[100,1200][980,1300]" />' +
      '<node index="2" text="Scrolled away" resource-id="" class="android.widget.TextView" content-desc="" clickable="false" enabled="true" bounds="[100,2500][980,2600]" />' +
      '<node index="3" text="Collapsed" resource-id="" class="android.widget.TextView" content-desc="" clickable="false" enabled="true" bounds="[100,100][100,200]" />' +
      '<node index="4" text="" resource-id="com.example:id/layout" class="android.widget.LinearLayout" content-desc="" clickable="false" enabled="true" bounds="[0,0][1080,900]">' +
      '<node index="0" text="" resource-id="" class="android.widget.ImageButton" content-desc="Back" clickable="true" enabled="true" bounds="[0,-40][100,60]" />' +
      "</node></node></hierarchy>";

    function inspectionService(
      answer: (
        argv: ReadonlyArray<string>,
        outputRetention?: "first" | "newest",
      ) => ReturnType<typeof processResult> | Promise<ReturnType<typeof processResult>> | undefined,
      executionContext: ExecutionContext = context,
    ) {
      const discovery = discoveryExecutor();
      const execute = vi.fn(
        async (input: {
          readonly argv: ReadonlyArray<string>;
          readonly outputRetention?: "first" | "newest";
        }) => {
          return answer(input.argv, input.outputRetention) ?? (await discovery(input));
        },
      );
      const artifacts = new Map<string, Uint8Array>();
      const service = new AndroidToolchainService({
        execute,
        access: async () => undefined,
        environment: () => ({ ANDROID_HOME: "/sdk" }),
        writeArtifact: async (reference: string, bytes: Uint8Array) => {
          artifacts.set(reference, bytes);
        },
        readArtifact: async (reference: string) => artifacts.get(reference),
        realpath: async (path: string) => path,
        now: () => "2026-11-05T10:00:00.000Z",
        newId: () => ids.action,
      });
      // Only what the action under test sends, not what discovery sent first.
      let discovered = 0;
      const commands = () =>
        execute.mock.calls.slice(discovered).map(([input]) => input.argv.slice(1));
      const ready = service.discover(discoveryRequest, executionContext).then(() => {
        discovered = execute.mock.calls.length;
      });
      return { service, commands, artifacts, ready };
    }

    function uiDump(xml: string) {
      return (argv: ReadonlyArray<string>) => {
        if (argv.includes("uiautomator")) {
          return processResult("UI hierchary dumped to: /data/local/tmp/octant-ui.xml\n");
        }
        if (argv.includes("cat")) return processResult(xml);
        if (argv.includes("rm") || argv.includes("input")) return processResult("");
        return undefined;
      };
    }

    const dumpPath = `/data/local/tmp/octant-ui-${ids.action}.xml`;

    it("lists each labelled element on screen once, with a centre a tap can use, under Plan", async () => {
      const plan = { ...context, executionPolicy: "plan" as const, approvalValid: false };
      const { service, commands, ready } = inspectionService(uiDump(screenXml), plan);
      try {
        await ready;
        const evidence = await service.execute(action("describe-ui"), plan);
        expect(evidence).toMatchObject({ outcome: "succeeded", truncated: false });
        expect(commands()).toEqual([
          ["-s", "emulator-5554", "shell", "uiautomator", "dump", dumpPath],
          ["-s", "emulator-5554", "exec-out", "cat", dumpPath],
          ["-s", "emulator-5554", "shell", "rm", "-f", dumpPath],
        ]);
        const reference = evidence.artifacts.find(
          (artifact: { readonly kind: string }) => artifact.kind === "log",
        )?.reference;
        const listing = await (service as any).readLogArtifact(reference, plan);
        expect(listing.trim().split("\n")).toEqual([
          'Button text="Sign in" id="sign_in" center=(540,1050) clickable',
          'TextView text="Terms & conditions" center=(540,1250) disabled',
          'ImageButton desc="Back" center=(50,30) clickable',
        ]);
        expect(evidence.diagnostics).toEqual([
          { severity: "note", message: "describe-ui listed 3 elements" },
        ]);
      } finally {
        await service.close();
      }
    });

    it("checks cancellation again after resolving a named tap", async () => {
      const controller = new AbortController();
      const { service, commands, ready } = inspectionService((argv) => {
        if (argv.includes("cat")) controller.abort();
        return uiDump(screenXml)(argv);
      });
      try {
        await ready;
        const result = await service.execute(
          action("tap", { requestedBy: actor, target: "sign_in" }),
          context,
          new DeviceInputFeedback(() => !controller.signal.aborted),
        );
        expect(result.outcome).toBe("cancelled");
        expect(commands().some((argv) => argv.includes("tap"))).toBe(false);
        expect(commands().filter((argv) => argv.includes("rm"))).toHaveLength(1);
      } finally {
        await service.close();
      }
    });

    it("bounds the observation while its independent dump cleanup finishes", async () => {
      const cleanup = Promise.withResolvers<ReturnType<typeof processResult>>();
      const cleaning = Promise.withResolvers<void>();
      let tapped = false;
      const { service, commands, ready } = inspectionService((argv) => {
        if (argv.includes("tap")) tapped = true;
        if (tapped && argv.includes("rm")) {
          cleaning.resolve();
          return cleanup.promise;
        }
        return uiDump(screenXml)(argv);
      });
      try {
        await ready;
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        const feedback = new DeviceInputFeedback(() => true);
        const delivered = service.execute(
          action("tap", { requestedBy: actor, target: "sign_in" }),
          context,
          feedback,
        );
        await cleaning.promise;
        await vi.advanceTimersByTimeAsync(4_000);
        await expect(delivered).resolves.toMatchObject({ outcome: "succeeded" });
        expect(feedback.screen).toEqual({ kind: "unavailable" });
        expect(commands().filter((argv) => argv.includes("tap"))).toHaveLength(1);
        expect(commands().filter((argv) => argv.includes("rm"))).toHaveLength(2);
      } finally {
        vi.useRealTimers();
        cleanup.resolve(processResult(""));
        await service.close();
      }
    });

    it("hides partial text echoes while preserving the Android resource ID", async () => {
      let typed = false;
      const { service, ready } = inspectionService((argv) => {
        if (argv.includes("text")) typed = true;
        return uiDump(screenXml.replace("Sign in", typed ? "clipped" : ""))(argv);
      });
      try {
        await ready;
        const feedback = new DeviceInputFeedback(() => true);
        const result = await service.execute(
          action("type-text", { requestedBy: actor, text: "clipped input" }),
          context,
          feedback,
        );
        expect(result.outcome).toBe("succeeded");
        expect(feedback.screen).toMatchObject({
          kind: "changes",
          text: expect.stringContaining('text="[redacted]" id="sign_in"'),
        });
        expect(JSON.stringify(feedback.screen)).not.toContain("clipped");
      } finally {
        await service.close();
      }
    });

    it("uses the short id for a single tap and reports only the settled changes outside evidence", async () => {
      let tappedAt = 0;
      let readAt = 0;
      const { service, commands, artifacts, ready } = inspectionService((argv) => {
        if (argv.includes("tap")) tappedAt = Date.now();
        if (argv.includes("cat")) readAt = Date.now();
        return uiDump(tappedAt ? screenXml.replace("Sign in", "Signed in") : screenXml)(argv);
      });
      try {
        await ready;
        const feedback = new DeviceInputFeedback(() => true);
        const request = action("tap", { requestedBy: actor, target: "sign_in" });
        const evidence = await service.execute(request, context, feedback);
        expect(evidence.outcome).toBe("succeeded");
        expect(evidence.diagnostics[0].message).toContain("target=sign_in, x=540, y=1050");
        expect(readAt - tappedAt).toBeGreaterThanOrEqual(250);
        expect(feedback.screen).toEqual({
          kind: "changes",
          text: '- Button text="Sign in" id="sign_in" center=(540,1050) clickable\n+ Button text="Signed in" id="sign_in" center=(540,1050) clickable',
          truncated: false,
        });
        expect(JSON.stringify(service.snapshot(context))).not.toContain("Signed in");
        expect(artifacts.size).toBe(1);
        expect(new TextDecoder().decode([...artifacts.values()][0])).not.toContain("Signed in");
        const replay = new DeviceInputFeedback(() => true);
        expect(isReplayedAndroidEvidence(await service.execute(request, context, replay))).toBe(
          true,
        );
        expect(replay.screen.kind).toBe("unavailable");
        expect(commands().filter((argv) => argv.includes("tap"))).toHaveLength(1);
        const reads = commands().filter((argv) => argv.includes("cat"));
        expect(reads).toHaveLength(2);
        expect(reads[0]?.at(-1)).not.toBe(reads[1]?.at(-1));
        expect(commands().filter((argv) => argv.includes("rm"))).toHaveLength(2);
      } finally {
        await service.close();
      }
    });

    it("does not tap when a partial Android dump might be missing a duplicate", async () => {
      const partial = screenXml.slice(0, screenXml.indexOf('text="Terms'));
      const { service, commands, ready } = inspectionService(uiDump(partial));
      try {
        await ready;
        const refused = await service.execute(
          action("tap", { requestedBy: actor, target: "sign_in" }),
          context,
          new DeviceInputFeedback(() => true),
        );
        expect(refused.outcome).toBe("failed");
        expect(refused.diagnostics[0].message).toContain("ui-dump-unreadable");
        expect(commands().some((argv) => argv.includes("tap"))).toBe(false);
      } finally {
        await service.close();
      }
    });

    it("refuses a short id shared across packages and still accepts the full id", async () => {
      const duplicate = screenXml.replace(
        'resource-id="" class="android.widget.TextView"',
        'resource-id="other:id/sign_in" class="android.widget.TextView"',
      );
      const { service, commands, ready } = inspectionService(uiDump(duplicate));
      try {
        await ready;
        const refused = await service.execute(
          action("tap", { requestedBy: actor, target: "sign_in" }),
          context,
          new DeviceInputFeedback(() => true),
        );
        expect(refused.diagnostics[0].message).toContain("target-ambiguous: 2 elements");
        expect(commands().filter((argv) => argv.includes("cat"))).toHaveLength(1);
        expect(commands().some((argv) => argv.includes("tap"))).toBe(false);
        const accepted = await service.execute(
          action("tap", {
            requestedBy: actor,
            actionId: "30000000-0000-4000-8000-000000000301",
            target: "com.example:id/sign_in",
          }),
          context,
        );
        expect(accepted.outcome).toBe("succeeded");
        expect(commands().filter((argv) => argv.includes("tap"))).toHaveLength(1);
      } finally {
        await service.close();
      }
    });

    it("omits password fields' contents and keeps delivered typing successful when the next dump fails", async () => {
      const secure = screenXml
        .replace('text="Sign in"', 'text="private value" password="true"')
        .replace(
          'content-desc="" clickable="true"',
          'content-desc="private description" clickable="true"',
        );
      let typed = false;
      const { service, commands, artifacts, ready } = inspectionService((argv) => {
        if (argv.includes("text")) typed = true;
        if (typed && argv.includes("cat")) throw new Error("private read failure");
        return uiDump(secure)(argv);
      });
      try {
        await ready;
        await service.execute(action("describe-ui"), context);
        const listing = new TextDecoder().decode([...artifacts.values()][0]);
        expect(listing).not.toContain("private");
        expect(listing).toContain('id="sign_in"');
        const feedback = new DeviceInputFeedback(() => true);
        const evidence = await service.execute(
          action("type-text", {
            actionId: "30000000-0000-4000-8000-000000000302",
            requestedBy: actor,
            text: "private input",
          }),
          context,
          feedback,
        );
        expect(evidence.outcome).toBe("succeeded");
        expect(feedback.screen).toEqual({ kind: "unavailable" });
        expect(JSON.stringify(evidence)).not.toContain("private");
        expect(commands().filter((argv) => argv.includes("text"))).toHaveLength(1);
        expect(commands().filter((argv) => argv.includes("rm"))).toHaveLength(3);
      } finally {
        await service.close();
      }
    });

    it("lists at most 300 elements and marks the listing truncated", async () => {
      const crowded =
        '<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">' +
        Array.from(
          { length: 350 },
          (_unused, index) =>
            `<node text="Row ${index}" class="android.widget.TextView" bounds="[0,${index * 6}][1080,${index * 6 + 6}]" />`,
        ).join("") +
        "</node></hierarchy>";
      const { service, ready } = inspectionService(uiDump(crowded));
      try {
        await ready;
        const evidence = await service.execute(action("describe-ui"), context);
        expect(evidence.truncated).toBe(true);
        expect(evidence.diagnostics[0].message).toBe("describe-ui listed 300 of 350 elements");
      } finally {
        await service.close();
      }
    });

    it("reports a screen that never settles as a failure worth retrying, and still removes the dump", async () => {
      const { service, commands, ready } = inspectionService((argv) => {
        if (argv.includes("uiautomator"))
          return processResult("ERROR: could not get idle state.\n");
        if (argv.includes("rm")) return processResult("");
        return undefined;
      });
      try {
        await ready;
        const evidence = await service.execute(action("describe-ui"), context);
        expect(evidence.outcome).toBe("failed");
        expect(evidence.diagnostics[0].message).toMatch(/^ui-not-idle: .*try again/);
        expect(commands()).toContainEqual(["-s", "emulator-5554", "shell", "rm", "-f", dumpPath]);
        expect(commands().some((argv) => argv.includes("cat"))).toBe(false);
      } finally {
        await service.close();
      }
    });

    it("taps the centre of the element a target names, preferring its content-desc to another's text", async () => {
      const labelled =
        '<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">' +
        '<node text="Sign in" class="android.widget.TextView" bounds="[0,200][100,300]" />' +
        '<node content-desc="Sign in" class="android.widget.Button" clickable="true" bounds="[0,0][100,100]" />' +
        "</node></hierarchy>";
      const { service, commands, ready } = inspectionService(uiDump(labelled));
      try {
        await ready;
        const evidence = await service.execute(
          action("tap", { requestedBy: actor, target: "Sign in" }),
          context,
        );
        expect(evidence.outcome).toBe("succeeded");
        expect(commands()).toContainEqual([
          "-s",
          "emulator-5554",
          "shell",
          "input",
          "tap",
          "50",
          "50",
        ]);
        expect(evidence.diagnostics[0].message).toBe("tap completed (target=Sign in, x=50, y=50)");
      } finally {
        await service.close();
      }
    });

    it("refuses a target several elements carry, or none does, naming the count and tapping nothing", async () => {
      const repeated =
        '<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">' +
        '<node text="Item" class="android.widget.TextView" bounds="[0,0][100,100]" />' +
        '<node text="Item" class="android.widget.TextView" bounds="[0,200][100,300]" />' +
        "</node></hierarchy>";
      const { service, commands, ready } = inspectionService(uiDump(repeated));
      try {
        await ready;
        const ambiguous = await service.execute(
          action("tap", { requestedBy: actor, target: "Item" }),
          context,
        );
        expect(ambiguous.outcome).toBe("failed");
        expect(ambiguous.diagnostics[0].message).toMatch(/^target-ambiguous: 2 elements/);
        const missing = await service.execute(
          action("tap", {
            actionId: "30000000-0000-4000-8000-000000000301",
            requestedBy: actor,
            target: "Checkout",
          }),
          context,
        );
        expect(missing.outcome).toBe("failed");
        expect(missing.diagnostics[0].message).toMatch(/^target-not-found: .*\(0 matches\)/);
        expect(commands().some((argv) => argv.includes("input"))).toBe(false);
      } finally {
        await service.close();
      }
    });

    it("reads an app's own log by its process and the crash buffer, keeping the newest lines", async () => {
      const appLog = Array.from(
        { length: 400 },
        (_unused, index) => `11-05 10:00:00.000  1234  1234 I Example: line ${index}`,
      ).join("\n");
      const { service, commands, ready } = inspectionService((argv) => {
        if (argv.includes("pidof")) return processResult("1234\n");
        if (argv.includes("crash")) {
          return processResult(
            "11-05 09:59:59.000  1234  1234 E AndroidRuntime: FATAL EXCEPTION: main\n",
          );
        }
        if (argv.includes("logcat")) return processResult(appLog);
        return undefined;
      });
      try {
        await ready;
        const evidence = await service.execute(
          action("logs", { packageName: "com.example.app", includeCrashes: true }),
          context,
        );
        expect(evidence).toMatchObject({ outcome: "succeeded", truncated: true });
        expect(commands()).toContainEqual([
          "-s",
          "emulator-5554",
          "shell",
          "pidof",
          "-s",
          "com.example.app",
        ]);
        expect(commands()).toContainEqual([
          "-s",
          "emulator-5554",
          "logcat",
          "-d",
          "-v",
          "threadtime",
          "-t",
          "500",
          "--pid=1234",
        ]);
        expect(commands()).toContainEqual([
          "-s",
          "emulator-5554",
          "logcat",
          "-d",
          "-b",
          "crash",
          "-v",
          "threadtime",
          "-t",
          "200",
        ]);
        const text = await (service as any).readLogArtifact(`android-log-${ids.action}`, context);
        const lines = text.trim().split("\n");
        // Beside crashes the app's own log keeps half the room, from its newest end.
        expect(lines[0]).toBe("--- com.example.app (pid 1234) ---");
        expect(lines[1]).toContain("line 150");
        expect(lines).toContain("--- crash buffer ---");
        expect(lines.at(-1)).toContain("FATAL EXCEPTION: main");
        expect(evidence.diagnostics[0].message).toBe(
          "logs returned 251 lines from com.example.app and the crash buffer",
        );
      } finally {
        await service.close();
      }
    });

    it("reads back only the window asked for, by the emulator's own clock", async () => {
      const { service, commands, ready } = inspectionService((argv) => {
        if (argv.includes("pidof")) return processResult("1234\n");
        if (argv.includes("date")) return processResult("1762336800\n");
        if (argv.includes("logcat")) return processResult("a line\n");
        return undefined;
      });
      try {
        await ready;
        await service.execute(
          action("logs", { packageName: "com.example.app", sinceSeconds: 120 }),
          context,
        );
        expect(commands()).toContainEqual([
          "-s",
          "emulator-5554",
          "logcat",
          "-d",
          "-v",
          "threadtime",
          "-t",
          "1762336680.000",
          "--pid=1234",
        ]);
      } finally {
        await service.close();
      }
    });

    it("returns the newest lines of a window that holds more than the process capture keeps", async () => {
      const full = Array.from(
        { length: 2_000 },
        (_unused, index) => `11-05 10:00:00.000  1234  1234 I Example: line ${index}`,
      ).join("\n");
      // `-t <time>` bounds the window, not its line count; the process port
      // keeps a bounded part of an oversized output, and which end follows the
      // launch's retention.
      const cap = 4_096;
      const { service, artifacts, ready } = inspectionService((argv, outputRetention) => {
        if (argv.includes("pidof")) return processResult("1234\n");
        if (argv.includes("date")) return processResult("1762336800\n");
        if (argv.includes("logcat")) {
          return processResult(
            outputRetention === "newest" ? full.slice(-cap) : full.slice(0, cap),
          );
        }
        return undefined;
      });
      try {
        await ready;
        const evidence = await service.execute(
          action("logs", { packageName: "com.example.app", sinceSeconds: 120 }),
          context,
        );
        expect(evidence.outcome).toBe("succeeded");
        const text = new TextDecoder().decode(artifacts.get(`android-log-${ids.action}`));
        expect(text.trim().split("\n").at(-1)).toContain("line 1999");
      } finally {
        await service.close();
      }
    });

    it("refuses the log of an app that is not running, unless the crash buffer was asked for", async () => {
      const { service, commands, ready } = inspectionService((argv) => {
        if (argv.includes("pidof")) return { ...processResult(""), exitCode: 1 };
        if (argv.includes("crash")) return processResult("E AndroidRuntime: FATAL EXCEPTION\n");
        return undefined;
      });
      try {
        await ready;
        const refused = await service.execute(
          action("logs", { packageName: "com.example.app" }),
          context,
        );
        expect(refused.outcome).toBe("failed");
        expect(refused.diagnostics[0].message).toMatch(/^app-not-running: com\.example\.app/);
        const crashes = await service.execute(
          action("logs", {
            actionId: "30000000-0000-4000-8000-000000000302",
            packageName: "com.example.app",
            includeCrashes: true,
          }),
          context,
        );
        expect(crashes.outcome).toBe("succeeded");
        expect(commands().some((argv) => argv.some((word) => word.startsWith("--pid=")))).toBe(
          false,
        );
      } finally {
        await service.close();
      }
    });
  });
  it.runIf(process.platform === "darwin")(
    "finds a Homebrew command-line-tools SDK when no SDK variable is set, past a partial Android Studio one",
    async () => {
      const sdk = "/opt/homebrew/share/android-commandlinetools";
      const partial = join(homedir(), "Library", "Android", "sdk", "platform-tools", "adb");
      const service = new AndroidToolchainService({
        execute: discoveryExecutor(),
        access: async (path: string) => {
          if (path !== partial && !path.startsWith(`${sdk}/`)) throw new Error("ENOENT");
        },
        environment: () => ({}),
        writeArtifact: async () => undefined,
        readArtifact: async () => undefined,
        realpath: async (path: string) => path,
        now: () => "2026-09-20T20:00:00.000Z",
        newId: () => ids.action,
      });
      try {
        const result = await service.discover(discoveryRequest, context);
        expect(result.kind).toBe("discovered");
        if (result.kind !== "discovered") return;
        expect(result.sdk).toMatchObject({
          available: true,
          sdkRoot: sdk,
          adbPath: `${sdk}/platform-tools/adb`,
        });
      } finally {
        await service.close();
      }
    },
  );
});
