import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type {
  AndroidEmulatorRequest,
  AppleActionRequest,
  AppleSimulatorRequest,
  ThreadWithCheckout,
  ToolActionApproval,
  ToolActionAuthority,
  WindowId,
} from "@octant/contracts";
import {
  decidesCodeEffectsByApproval,
  deviceEffectIsSettled,
  isDeviceLifecycleKind,
} from "@octant/domain";
import {
  createCodeAppManagedTools,
  type CodeAndroidToolPort,
  type CodeAppleToolPort,
  type CodeAppManagedToolsOptions,
  type CodeDeviceApprovalEffect,
} from "../checkout/codeAppManagedTools";
import type {
  AndroidExecutionContext,
  AndroidToolchainService,
} from "../android/androidToolchainService";
import type { AppleExecutionContext, AppleToolchainService } from "../apple/appleToolchainService";
import type { DeviceOwnership } from "../deviceOwnership";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import { childCodeAuthority, type ChildCodeToolInput } from "./agentRunChildCodeTools";
import { whileChildRuns } from "./agentRunChildTools";

const APPLE = "octant_apple";
const ANDROID = "octant_android";
const SHUTDOWN_TIMEOUT_MS = 30_000;

/** One device a child booted, with what shutting it down again must name. */
export interface ChildBootedDevice {
  readonly platform: "apple" | "android";
  readonly deviceId: string;
  readonly authority: ToolActionAuthority;
  readonly threadId: string;
  readonly checkoutId: string;
}

/**
 * The devices child runs booted and have not shut down yet, on disk. A
 * Simulator or an emulator outlives the host that booted it, so a restart
 * reads this and shuts down what a child it cut off left running. It holds
 * identifiers only.
 */
export class ChildBootedDeviceLedger {
  readonly #path: string;
  #writing: Promise<void> = Promise.resolve();
  #devices: ReadonlyArray<ChildBootedDevice> = [];

  constructor(path: string) {
    this.#path = path;
  }

  /** A person taking a device can retire a restart record while the child is still running. */
  flush(): Promise<void> {
    return this.#writing;
  }

  /** What an earlier host left, kept on disk until each is removed. */
  async leftOver(): Promise<ReadonlyArray<ChildBootedDevice>> {
    await this.#writing;
    let left: ReadonlyArray<ChildBootedDevice> = [];
    try {
      const parsed: unknown = JSON.parse(await readFile(this.#path, "utf8"));
      left = Array.isArray(parsed) ? parsed.filter(isBootedDevice) : [];
    } catch {
      return [];
    }
    for (const device of left) this.#devices = [...this.#without(device), device];
    return left;
  }

  add(device: ChildBootedDevice): Promise<void> {
    this.#devices = [...this.#without(device), device];
    return this.#save();
  }

  remove(device: ChildBootedDevice): Promise<void> {
    this.#devices = this.#devices.filter(
      (entry) =>
        entry.platform !== device.platform ||
        entry.deviceId !== device.deviceId ||
        entry.threadId !== device.threadId,
    );
    return this.#save();
  }

  #without(device: ChildBootedDevice): ReadonlyArray<ChildBootedDevice> {
    return this.#devices.filter(
      (held) => held.platform !== device.platform || held.deviceId !== device.deviceId,
    );
  }

  #save(): Promise<void> {
    const devices = this.#devices;
    this.#writing = this.#writing
      .then(async () => {
        await mkdir(dirname(this.#path), { recursive: true, mode: 0o700 });
        await writeFile(`${this.#path}.tmp`, JSON.stringify(devices), { mode: 0o600 });
        await rename(`${this.#path}.tmp`, this.#path);
      })
      .catch(() => undefined);
    return this.#writing;
  }
}

function isBootedDevice(value: unknown): value is ChildBootedDevice {
  if (typeof value !== "object" || value === null) return false;
  const text = (key: string) => typeof Reflect.get(value, key) === "string";
  const authority: unknown = Reflect.get(value, "authority");
  return (
    ["apple", "android"].includes(String(Reflect.get(value, "platform"))) &&
    text("deviceId") &&
    text("threadId") &&
    text("checkoutId") &&
    typeof authority === "object" &&
    authority !== null
  );
}

export interface ChildDeviceToolInput extends ChildCodeToolInput {
  readonly ledger: ChildBootedDeviceLedger;
  /** What the person is asked about one effect, in the words a thread's own device ask uses. */
  readonly describe: (effect: CodeDeviceApprovalEffect, thread: ThreadWithCheckout) => string;
  /** The commit the child's worktree stands on, proven for this call; undefined refuses it. */
  readonly head: (threadId: string) => Promise<string | undefined>;
  /**
   * The parent thread's Strict, read at each call. Outside it, booting,
   * shutting down, recording and rotating show no card, as on the parent's own
   * tool. Absent, or unreadable, reads as Strict.
   */
  readonly strict?: () => boolean;
  /**
   * Whether the parent thread's own agent would run a device effect of this
   * kind with no card now: its Auto, or a person's answer for the session. A
   * helper acts for that thread, so it is asked no more than the thread is.
   */
  readonly settledForParent?: (windowId: WindowId, kind: string) => boolean;
}

/** Whether a helper's device effect of this kind runs with no card: a lifecycle effect outside Strict. */
function lifecycleOutsideStrict(
  input: Pick<ChildDeviceToolInput, "strict">,
  thread: ThreadWithCheckout,
  kind: string | undefined,
): boolean {
  if (kind === undefined || !isDeviceLifecycleKind(kind)) return false;
  if (!decidesCodeEffectsByApproval(thread.executionPolicy)) return false;
  return !strictNow(input);
}

/** The parent's Strict now; absent or unreadable counts as Strict. */
function strictNow(input: Pick<ChildDeviceToolInput, "strict">): boolean {
  try {
    return input.strict?.() !== false;
  } catch {
    return true;
  }
}

/**
 * Whether a helper's device effect runs with no card because its parent thread's
 * would, or because the helper runs at Auto under a parent with Full access.
 */
function settledForHelper(
  input: Pick<ChildDeviceToolInput, "host" | "settledForParent" | "strict">,
  thread: ThreadWithCheckout,
  kind: string | undefined,
): boolean {
  const windowId = input.host.window();
  if (kind === undefined || windowId === undefined) return false;
  if (!decidesCodeEffectsByApproval(thread.executionPolicy)) return false;
  return deviceEffectIsSettled({
    kind,
    strict: strictNow(input),
    origin: "agent",
    autoApprove:
      thread.executionPolicy === "approval-gated" && input.host.authority.reviewer !== undefined,
    allowedForSession: input.settledForParent?.(windowId, kind) === true,
  });
}

/** The parts a child's device tool shares whichever platform it drives. */
function deviceTool(
  input: ChildDeviceToolInput,
  toolName: typeof APPLE | typeof ANDROID,
  ownership: DeviceOwnership,
  build: (device: {
    readonly context: (
      approval?: ToolActionApproval,
      kind?: string,
    ) => Promise<
      | {
          readonly thread: ThreadWithCheckout;
          readonly folder: string;
          readonly head: string;
          readonly approvalValid: boolean;
          readonly outsideStrict: boolean;
          readonly settled: boolean;
        }
      | undefined
    >;
    readonly own: (deviceId: string) => ChildBootedDevice;
    readonly booted: (deviceId: string) => Promise<void>;
    readonly forget: (deviceId: string) => Promise<void>;
    readonly recording: (deviceId: string, running: boolean) => void;
  }) => {
    readonly port: Pick<CodeAppManagedToolsOptions, "apple" | "android">;
    readonly stopRecording: (deviceId: string) => Promise<unknown>;
    readonly cancelActive: () => Promise<unknown>;
    /** Whether the device is now seen stopped; until then its record stays for a restart. */
    readonly stop: (device: ChildBootedDevice, current: () => boolean) => Promise<boolean>;
  },
): AppManagedToolSet | undefined {
  const { host, threads } = input;
  if (!host.authority.shell || !host.attended()) return undefined;
  const windowId = host.window();
  const child = host.mode === THREAD_ROUTE.checkout ? threads.read(host) : undefined;
  const authority = childCodeAuthority(input);
  if (windowId === undefined || child === undefined || authority === undefined) return undefined;
  const platform = toolName === APPLE ? "apple" : "android";
  const only = [toolName];
  let stopping = false;
  const threadNow = (): ThreadWithCheckout | undefined => {
    const live = !stopping && host.current() && host.attended() ? threads.read(host) : undefined;
    const current = live?.parent.checkoutId === child.parent.checkoutId ? live.thread : undefined;
    return current === undefined ? undefined : { ...current, toolConstraints: only };
  };
  // Each answer allows the one action it was asked for, once.
  const approved = new Set<string>();
  const devices = new Map<string, ChildBootedDevice>();
  const recordings = new Set<string>();
  // The child's own scope, fixed when its tools were built: ending what it
  // started needs no current grant, because a run that lost it is the one to stop.
  const own = (deviceId: string): ChildBootedDevice => ({
    platform,
    deviceId,
    authority,
    threadId: host.runId,
    checkoutId: String(child.checkout.id),
  });
  const built = build({
    own,
    context: async (approval, kind) => {
      const thread = threadNow();
      const head = thread === undefined ? undefined : await input.head(host.runId);
      if (thread === undefined || head === undefined) return undefined;
      // Read once here, after the awaits, so the effect runs on the Strict it was judged by.
      const outsideStrict = lifecycleOutsideStrict(input, thread, kind);
      const settled = settledForHelper(input, thread, kind);
      // A one-use answer is spent by this call whatever else lets it run, so
      // one given under Strict cannot be reused after Strict turns back on.
      const answered =
        approval?.kind === "approved" && approved.delete(String(approval.approvalId));
      return {
        thread,
        folder: child.folder,
        head,
        approvalValid:
          host.executionPolicy === "full-access" || outsideStrict || settled || answered,
        outsideStrict,
        settled,
      };
    },
    booted: async (deviceId) => {
      const device = own(deviceId);
      ownership.childBoot(deviceId, host.runId, () => {
        devices.delete(deviceId);
        void input.ledger.remove(device);
      });
      devices.set(deviceId, device);
      await input.ledger.add(device);
    },
    forget: async (deviceId) => {
      const device = devices.get(deviceId);
      ownership.forgetChildBoot(deviceId, host.runId);
      recordings.delete(deviceId);
      if (device === undefined) return;
      devices.delete(deviceId);
      await input.ledger.remove(device);
    },
    recording: (deviceId, running) => {
      if (running) recordings.add(deviceId);
      else recordings.delete(deviceId);
    },
  });
  const unavailable = async () => {
    throw new Error("A child's device tool runs no other operation.");
  };
  const tools = createCodeAppManagedTools({
    windowId,
    thread: { ...child.thread, toolConstraints: only },
    deviceOwner: child.parent,
    readThread: () => threadNow(),
    uuid: input.uuid,
    executeOperation: unavailable,
    terminal: { read: unavailable },
    ...(input.strict === undefined ? {} : { strict: () => strictNow(input) }),
    deviceEffectSettled: (kind) => {
      const thread = threadNow();
      return thread !== undefined && settledForHelper(input, thread, kind);
    },
    deviceApproval: {
      request: async (effect, signal) => {
        const thread = threadNow();
        if (thread === undefined) return { status: "unavailable" };
        const outcome = await host.ask({
          summary: input.describe(effect, thread),
          approvalClass: "child-device",
          signal,
        });
        if (outcome !== "approved") return { status: outcome };
        const approvalId = input.uuid();
        approved.add(approvalId);
        return { status: "approved", approvalId: approvalId as never };
      },
    },
    recordExternalContentIngestion: input.recordExternalContentIngestion,
    ...built.port,
  });
  return whileChildRuns({
    host,
    resources: input.resources,
    tools,
    acquire: () => {
      const release = threads.hold(host);
      return async () => {
        stopping = true;
        try {
          await built.cancelActive();
          for (const deviceId of recordings) await built.stopRecording(deviceId);
          recordings.clear();
          for (const device of devices.values()) {
            if (
              await ownership.cleanUp(device.deviceId, host.runId, (current) =>
                built.stop(device, current),
              )
            )
              await input.ledger.remove(device);
          }
          devices.clear();
          await input.ledger.flush();
        } finally {
          ownership.releaseChild(child.thread.id);
          release();
        }
      };
    },
  });
}

/** A device action as the host itself takes it, to end what a child run started. */
const hostAction = (input: Pick<ChildCodeToolInput, "uuid">, device: ChildBootedDevice) => ({
  actionId: input.uuid() as never,
  correlationId: input.uuid() as never,
  authority: device.authority,
  threadId: device.threadId as never,
  checkoutId: device.checkoutId as never,
  approval: { kind: "not-required" as const },
  timeoutMs: SHUTDOWN_TIMEOUT_MS,
});

type Apple = Pick<
  AppleToolchainService,
  | "ownership"
  | "discover"
  | "execute"
  | "cancel"
  | "snapshot"
  | "readScreenshotArtifact"
  | "readLogArtifact"
  | "simulatorStateNow"
>;

const appleHostContext = (
  device: ChildBootedDevice,
  artifactRoot: string,
): AppleExecutionContext => ({
  authority: device.authority,
  threadId: device.threadId as never,
  checkoutId: device.checkoutId as never,
  checkoutRoot: artifactRoot,
  artifactRoot,
  sourceRevision: "0".repeat(40),
  executionPolicy: "full-access",
  approvalValid: true,
});

/**
 * Shuts down a Simulator a child run booted, as the host, and answers whether
 * it is now off. A refused or timed-out shutdown answers false, so the record
 * a restart recovers it from is kept. One the host's device list shows off
 * is settled: a run whose build failed never booted it, and keeping its record
 * let a later restart shut down the Simulator once the person booted it.
 */
export async function shutDownChildSimulator(
  apple: Pick<AppleToolchainService, "execute" | "simulatorStateNow">,
  device: ChildBootedDevice,
  input: {
    readonly artifactRoot: string;
    readonly uuid: () => string;
    readonly current: () => boolean;
  },
): Promise<boolean> {
  const context = appleHostContext(device, input.artifactRoot);
  const now = await apple
    .simulatorStateNow(device.deviceId as never, context)
    .catch(() => undefined);
  if (now === "shutdown") return true;
  if (!input.current()) return false;
  const request: AppleSimulatorRequest = {
    ...hostAction(input, device),
    kind: "shutdown",
    simulatorId: device.deviceId as never,
  };
  const evidence = await apple.execute(request, context).catch(() => undefined);
  return evidence?.outcome === "succeeded";
}

/** `octant_apple` for an attended Code child outside Plan, on a host that lends an Apple toolchain. */
export function childAppleTools(
  input: ChildDeviceToolInput & {
    readonly apple: Apple;
    readonly artifactRoot: string;
    readonly recordEvidence: (
      evidence: Awaited<ReturnType<Apple["execute"]>>,
      startedAt: string,
    ) => void;
  },
): AppManagedToolSet | undefined {
  const { apple, artifactRoot } = input;
  const tools = deviceTool(input, APPLE, apple.ownership, (device) => {
    const contextFor = async (
      scope: {
        readonly authority: ToolActionAuthority;
        readonly checkoutId: ThreadWithCheckout["checkoutId"];
      },
      approval?: ToolActionApproval,
      kind?: string,
    ): Promise<AppleExecutionContext | undefined> => {
      const facts = await device.context(approval, kind);
      return facts === undefined
        ? undefined
        : {
            authority: scope.authority,
            threadId: facts.thread.id,
            checkoutId: scope.checkoutId,
            checkoutRoot: facts.folder,
            artifactRoot,
            sourceRevision: facts.head,
            executionPolicy: facts.thread.executionPolicy,
            approvalValid: approval === undefined || facts.approvalValid,
            ...(facts.outsideStrict ? { outsideStrict: true } : {}),
            ...(facts.settled ? { settled: true } : {}),
          };
    };
    const stateOf = (context: AppleExecutionContext, id: string | undefined) =>
      apple.snapshot(context).simulators.find((simulator) => String(simulator.simulatorId) === id)
        ?.state;
    const port: CodeAppleToolPort = {
      ownership: apple.ownership,
      resolveAuthority: () => childCodeAuthority(input),
      discover: async (_window, request) => {
        const context = await contextFor(request);
        return context === undefined ? undefined : apple.discover(request, context);
      },
      execute: async (_window, request: AppleActionRequest, feedback, destination, current) => {
        const startedAt = new Date().toISOString();
        const context = await contextFor(request, request.approval, request.kind);
        if (context === undefined || !current()) return undefined;
        const before = stateOf(context, request.simulatorId);
        const boots =
          destination !== "running-only" &&
          (request.kind === "boot"
            ? before === "shutdown" || before === undefined
            : (request.kind === "run" || request.kind === "test") && before === "shutdown");
        const named = request.simulatorId === undefined ? undefined : String(request.simulatorId);
        // Held before it boots, so a run that ends mid-boot still shuts it down.
        if (boots && named !== undefined) {
          await device.booted(named);
          if (!current()) {
            await device.forget(named);
            return undefined;
          }
        }
        const evidence = await apple.execute(
          request,
          destination === "running-only" ? { ...context, requireRunningSimulator: true } : context,
          feedback,
        );
        const succeeded = evidence.outcome === "succeeded";
        if (named !== undefined) {
          if (request.kind === "shutdown" && succeeded) await device.forget(named);
          else if (request.kind === "start-recording") device.recording(named, succeeded);
          else if (request.kind === "stop-recording") device.recording(named, false);
          // Refused actions never booted anything. Keep an admitted run or test
          // that failed, since Xcode can boot without updating the cached state.
          else if (
            boots &&
            !succeeded &&
            (before === undefined ||
              evidence.outcome === "unauthorized" ||
              evidence.outcome === "invalid-destination")
          )
            await device.forget(named);
        }
        input.recordEvidence(evidence, startedAt);
        return evidence;
      },
      snapshot: async (_window, scope) => {
        const context = await contextFor(scope);
        return context === undefined ? undefined : apple.snapshot(context);
      },
      readScreenshot: async (_window, scope, reference) => {
        const context = await contextFor(scope);
        if (context === undefined) return undefined;
        const artifact = await apple.readScreenshotArtifact(reference, context);
        return artifact.kind === "found" ? artifact.bytes : undefined;
      },
      readLog: async (_window, scope, reference) => {
        const context = await contextFor(scope);
        return context === undefined ? undefined : apple.readLogArtifact(reference, context);
      },
      // The pane belongs to the thread the person has open; a child opens none,
      // so its results claim none.
      // Every input of a child's asks for itself.
      inputGrantIsOpen: () => false,
    };
    return {
      port: { apple: port },
      stopRecording: async (deviceId) => {
        const held = device.own(deviceId);
        await apple
          .execute(
            { ...hostAction(input, held), kind: "stop-recording", simulatorId: deviceId as never },
            appleHostContext(held, artifactRoot),
          )
          .catch(() => undefined);
      },
      cancelActive: async () => {
        const context = appleHostContext(device.own(""), artifactRoot);
        for (const active of apple.snapshot(context).active)
          await apple.cancel(
            {
              actionId: active.actionId,
              correlationId: active.correlationId,
              authority: active.authority,
              reason: "authority-revoked",
            },
            context,
          );
      },
      stop: (held, current) =>
        shutDownChildSimulator(apple, held, { artifactRoot, uuid: input.uuid, current }),
    };
  });
  return tools === undefined
    ? undefined
    : {
        ...tools,
        execute: (call) =>
          testsOnUnnamedSimulator(call.inputJson)
            ? Promise.resolve({
                result: {
                  error: "simulator-id-required",
                  message: "Name the simulatorId to test on, so it can be shut down with this run.",
                },
                isError: true,
              })
            : tools.execute(call),
      };
}

/** A test that lets the toolchain pick a Simulator boots one no run could be held to. */
function testsOnUnnamedSimulator(inputJson: string): boolean {
  try {
    const value: unknown = JSON.parse(inputJson);
    if (typeof value !== "object" || value === null) return false;
    const read = (key: string): unknown => Reflect.get(value, key);
    return (
      read("operation") === "test" &&
      read("platform") !== "macos" &&
      read("simulatorId") === undefined
    );
  } catch {
    return false;
  }
}

type Android = Pick<
  AndroidToolchainService,
  | "ownership"
  | "discover"
  | "execute"
  | "cancel"
  | "snapshot"
  | "readScreenshotArtifact"
  | "readLogArtifact"
  | "mayStillRun"
>;

const androidHostContext = (
  device: ChildBootedDevice,
  artifactRoot: string,
): AndroidExecutionContext => ({
  authority: device.authority,
  threadId: device.threadId as never,
  checkoutId: device.checkoutId as never,
  checkoutRoot: artifactRoot,
  artifactRoot,
  executionPolicy: "full-access",
  approvalValid: true,
});

/**
 * Shuts down an emulator a child run booted, as the host, and answers whether
 * it is now off: powered off, or not among the emulators adb sees running
 * while no offline emulator may be this one. Discovery calls an offline
 * emulator off, so "not booted" alone dropped the record of one that may still run.
 */
export async function shutDownChildEmulator(
  android: Pick<AndroidToolchainService, "discover" | "execute" | "mayStillRun">,
  device: ChildBootedDevice,
  input: {
    readonly artifactRoot: string;
    readonly uuid: () => string;
    readonly current: () => boolean;
  },
): Promise<boolean> {
  const context = androidHostContext(device, input.artifactRoot);
  // A host that has just started knows no emulator until it has looked.
  const { approval: _approval, timeoutMs: _timeoutMs, ...looking } = hostAction(input, device);
  await android.discover(looking, context).catch(() => undefined);
  if (!input.current()) return false;
  const request: AndroidEmulatorRequest = {
    ...hostAction(input, device),
    kind: "shutdown",
    emulatorId: device.deviceId as never,
  };
  const evidence = await android.execute(request, context).catch(() => undefined);
  if (evidence?.outcome === "succeeded") return true;
  return (
    evidence?.outcome === "invalid-destination" &&
    evidence.diagnostics.some((note) => note.message === "destination-not-booted") &&
    !(await android.mayStillRun(device.deviceId as never, context).catch(() => true))
  );
}

/** `octant_android` for an attended Code child outside Plan, on a host that lends an Android toolchain. */
export function childAndroidTools(
  input: ChildDeviceToolInput & { readonly android: Android; readonly artifactRoot: string },
): AppManagedToolSet | undefined {
  const { android, artifactRoot } = input;
  return deviceTool(input, ANDROID, android.ownership, (device) => {
    const contextFor = async (
      scope: {
        readonly authority: ToolActionAuthority;
        readonly checkoutId: ThreadWithCheckout["checkoutId"];
      },
      approval?: ToolActionApproval,
      kind?: string,
    ): Promise<AndroidExecutionContext | undefined> => {
      const facts = await device.context(approval, kind);
      return facts === undefined
        ? undefined
        : {
            authority: scope.authority,
            threadId: facts.thread.id,
            checkoutId: scope.checkoutId,
            checkoutRoot: facts.folder,
            artifactRoot,
            executionPolicy: facts.thread.executionPolicy,
            approvalValid: approval === undefined || facts.approvalValid,
            ...(facts.outsideStrict ? { outsideStrict: true } : {}),
            ...(facts.settled ? { settled: true } : {}),
          };
    };
    const port: CodeAndroidToolPort = {
      ownership: android.ownership,
      resolveAuthority: () => childCodeAuthority(input),
      discover: async (_window, request) => {
        const context = await contextFor(request);
        return context === undefined ? undefined : android.discover(request, context);
      },
      execute: async (_window, request, feedback, current) => {
        const context = await contextFor(request, request.approval, request.kind);
        if (context === undefined || !current()) return undefined;
        const id = String(request.emulatorId);
        const before = android
          .snapshot(context)
          .emulators.find((emulator) => String(emulator.emulatorId) === id)?.state;
        const boots = request.kind === "boot" && (before === "shutdown" || before === undefined);
        // Held before it boots, so a run that ends mid-boot still shuts it down.
        if (boots) {
          await device.booted(id);
          if (!current()) {
            await device.forget(id);
            return undefined;
          }
        }
        const evidence = await android.execute(request, context, feedback);
        const succeeded = evidence.outcome === "succeeded";
        if (request.kind === "shutdown" && succeeded) await device.forget(id);
        else if (request.kind === "start-recording") device.recording(id, succeeded);
        else if (request.kind === "stop-recording") device.recording(id, false);
        else if (
          boots &&
          !succeeded &&
          (before === undefined ||
            evidence.outcome === "unauthorized" ||
            evidence.outcome === "invalid-destination")
        )
          await device.forget(id);
        return evidence;
      },
      snapshot: async (_window, scope) => {
        const context = await contextFor(scope);
        return context === undefined ? undefined : android.snapshot(context);
      },
      readScreenshot: async (_window, scope, reference) => {
        const context = await contextFor(scope);
        if (context === undefined) return undefined;
        const artifact = await android.readScreenshotArtifact(reference, context);
        return artifact.kind === "found" ? artifact.bytes : undefined;
      },
      readLog: async (_window, scope, reference) => {
        const context = await contextFor(scope);
        return context === undefined ? undefined : android.readLogArtifact(reference, context);
      },
      inputGrantIsOpen: () => false,
    };
    return {
      port: { android: port },
      stopRecording: async (deviceId) => {
        const held = device.own(deviceId);
        await android
          .execute(
            { ...hostAction(input, held), kind: "stop-recording", emulatorId: deviceId as never },
            androidHostContext(held, artifactRoot),
          )
          .catch(() => undefined);
      },
      cancelActive: async () => {
        const context = androidHostContext(device.own(""), artifactRoot);
        for (const active of android.snapshot(context).active)
          await android.cancel(
            {
              actionId: active.actionId,
              correlationId: active.correlationId,
              authority: active.authority,
              reason: "authority-revoked",
            },
            context,
          );
      },
      stop: (held, current) =>
        shutDownChildEmulator(android, held, { artifactRoot, uuid: input.uuid, current }),
    };
  });
}
