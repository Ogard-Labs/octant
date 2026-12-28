import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { AndroidArtifactScope } from "./androidRuntimeStore";
import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  decodeAndroidEmulatorEvidence,
  decodeAndroidEmulatorRequest,
  sameToolActionAuthority,
  decodeAndroidEmulatorId,
  decodeAndroidEmulatorRecord,
  decodeAndroidRuntimeSnapshot,
  decodeAndroidSdkDiscovery,
  decodeAndroidSdkId,
  DEVICE_RECORDING_LIMIT_SECONDS,
  type AndroidActionProgress,
  type AndroidDiscoveryRequest,
  type AndroidEmulatorEvidence,
  type AndroidEmulatorRecord,
  type AndroidEmulatorRequest,
  type AndroidRuntimeSnapshot,
  type AndroidSdkDiscovery,
  type AndroidToolchainFailure,
  type ToolActionCancellation,
} from "@octant/contracts";
import {
  boundedDeviceLogTail,
  DEVICE_LOG_BUDGET,
  DEVICE_LOG_BUDGET_BESIDE_CRASHES,
  deviceOpenUrlDiagnostic,
  evaluateAndroidEmulatorRequest,
  isAndroidEmulatorInputKind,
  isAndroidEmulatorOpenInputKind,
  redactedAndroidInputDiagnostic,
  type AndroidExecutionScope,
} from "@octant/domain";
import { DeviceOwnership } from "../deviceOwnership";
import {
  describeDeviceScreen,
  FEEDBACK_READ_MS,
  type DeviceInputFeedback,
  type DeviceInputGuard,
  type ScreenField,
} from "../deviceScreen";
import type {
  AndroidScreenFallbackReason,
  AndroidScreenTransport,
} from "@octant/contracts/android-toolchain-rpc";
import { takeMultipartImageFrames } from "@octant/domain/managed-device-stream";
import type { ServeAvdAttachment, ServeAvdOpening, ServeAvdPort } from "./serveAvdBrokerClient";

export interface AndroidProcessResult {
  readonly termination: "exited" | "cancelled" | "timed-out" | "unavailable";
  readonly exitCode: number | null;
  readonly stdout: Uint8Array;
  readonly stderr: Uint8Array;
  readonly cleanupUncertain: boolean;
}

/**
 * A process Octant started and does not wait on. `stop` ends exactly that
 * process, within a bound, and reports whether it is gone; it never names a
 * process by anything but the handle it was started with.
 */
export type DetachedProcessStart =
  | { readonly kind: "spawned"; readonly stop: () => Promise<"stopped" | "still-running"> }
  | { readonly kind: "unavailable"; readonly message: string };

export interface AndroidExecutionContext extends AndroidExecutionScope {
  readonly checkoutRoot: string;
  readonly artifactRoot: string;
}

export type AndroidDiscoveryResult =
  | {
      readonly kind: "discovered";
      readonly sdk: AndroidSdkDiscovery;
      readonly emulators: ReadonlyArray<AndroidEmulatorRecord>;
    }
  | { readonly kind: "failure"; readonly failure: AndroidToolchainFailure };

export interface AndroidScreenWatch {
  readonly kind: "watching";
  readonly screen: { readonly width: number; readonly height: number };
  readonly frames: ReadableStream<Uint8Array>;
  /** The serve-avd stream, or adb screencap snapshots and why the stream is not used. */
  readonly transport: AndroidScreenTransport;
}

export interface AndroidToolchainServiceOptions {
  readonly execute: (
    input: {
      readonly argv: ReadonlyArray<string>;
      readonly cwd: string;
      readonly environment: Readonly<Record<string, string>>;
      readonly timeoutMs: number;
      readonly outputRetention?: "first" | "newest";
    },
    signal?: AbortSignal,
  ) => Promise<AndroidProcessResult>;
  /**
   * The emulator binary does not exit. Boot starts it this way and then waits
   * on adb; without this, boot is unavailable rather than hanging the action.
   */
  readonly spawnDetached?: (input: {
    readonly argv: ReadonlyArray<string>;
    readonly cwd: string;
    readonly environment: Readonly<Record<string, string>>;
  }) => Promise<DetachedProcessStart>;
  /**
   * Whether the person turned snapshot boot on, read at each boot. Absent or
   * false boots cold, with no quickboot snapshot loaded or saved.
   */
  readonly snapshotBoot?: () => boolean;
  readonly realpath: (path: string) => Promise<string>;
  readonly observeEmulators?: (emulators: ReadonlyArray<AndroidEmulatorRecord>) => void;
  readonly writeArtifact: (
    reference: string,
    bytes: Uint8Array,
    scope: AndroidArtifactScope,
  ) => Promise<void>;
  readonly readArtifact: (
    reference: string,
    scope: AndroidArtifactScope,
  ) => Promise<Uint8Array | undefined>;
  readonly now: () => string;
  readonly newId: () => string;
  readonly environment?: () => Readonly<Record<string, string | undefined>>;
  readonly access?: (path: string) => Promise<void>;
  /** Managed serve-avd for an already booted emulator serial. Absent means adb. */
  readonly serveAvd?: ServeAvdPort;
  readonly fetchImpl?: typeof fetch;
  /** Overrides how long typing waits after a tap or swipe; tests shorten it. */
  readonly textSettleMs?: number;
  /** Overrides how long an attached serve-avd may take to answer; tests shorten it. */
  readonly streamWaitMs?: Partial<{ readonly headers: number; readonly firstFrame: number }>;
  /** Overrides how long a shutdown waits for the emulator to leave adb; tests shorten it. */
  readonly shutdownSettle?: Partial<{
    readonly timeoutMs: number;
    readonly pollMs: number;
    readonly absentMs: number;
  }>;
}

/**
 * How long a shutdown waits, after adb accepted the power-off, for the emulator
 * to leave adb. Saving the emulator's state kept it running for 10 s to about
 * 80 s after the power-off was accepted when measured, so the wait sits well
 * above that.
 */
const SHUTDOWN_SETTLE_MS = 180_000;
const SHUTDOWN_POLL_MS = 1_000;
/**
 * How long the serial must stay off adb before the emulator counts as stopped.
 * Adb dropped a powering-off emulator for about 5 s while it moved from
 * `device` to `offline`, with the emulator still running for 25 s more.
 */
const SHUTDOWN_ABSENT_MS = 15_000;
const MAX_RECENT = 64;
const MAX_DIAGNOSTICS = 16;
const SCREEN_POLL_MS = 400;
// Typing right after a tap loses the first characters: the tap focuses the field,
// but the input method binds to it a moment later (observed: "octant" typed as "ctant").
const TEXT_AFTER_POINTER_MS = 700;
/**
 * How long an attached serve-avd may take to answer the stream request and to
 * send its first picture. On a Mac under heavy load the tool needed up to
 * about 17 s to come up, so the limits sit above that. Past them the pane
 * falls back to snapshots and tries the stream again on its own.
 */
const STREAM_CONFIG_MS = 10_000;
const STREAM_HEADERS_MS = 20_000;
const STREAM_FIRST_FRAME_MS = 20_000;
const MAXIMUM_FRAME_BYTES = 8 * 1024 * 1024;
/** The artifact store's own bound; a recording it would refuse is a failed recording with a reason. */
const MAXIMUM_RECORDING_BYTES = 16 * 1024 * 1024;
/** Low enough that a recording at the time limit stays under the bound above. */
const RECORDING_BIT_RATE = 1_500_000;
const RECORDING_START_GRACE_MS = 750;
const RECORDING_FINISH_MS = 10_000;
/** uiautomator's dump of a crowded screen is tens of kilobytes; anything far past that is not one. */
const MAX_UI_DUMP_BYTES = 4 * 1024 * 1024;
/** The crash buffer's share of a `logs` read that asked for crashes. */
const CRASH_BUFFER_BUDGET = { lines: 200, bytes: 16 * 1024 } as const;
/** A log artifact read back for a tool result; describe-ui and logs write far less. */
const MAX_LOG_ARTIFACT_BYTES = 256 * 1024;

export class AndroidToolchainService {
  readonly ownership = new DeviceOwnership();
  readonly #options: AndroidToolchainServiceOptions;
  readonly #access: (path: string) => Promise<void>;
  #sequence = 0;
  #discoveryStarted = 0;
  #discoveryCommitted = 0;
  readonly #lifetime = new AbortController();
  readonly #commands = new Set<Promise<AndroidProcessResult>>();
  readonly #screenWatches = new Set<AbortController>();
  #sdk: AndroidSdkDiscovery = unavailableSdk("1970-01-01T00:00:00.000Z");
  #emulators: ReadonlyArray<AndroidEmulatorRecord> = [];
  readonly #recent: Array<{
    readonly evidence: AndroidEmulatorEvidence;
    readonly context: AndroidExecutionContext;
    readonly fingerprint: string;
  }> = [];
  readonly #active = new Map<
    string,
    {
      readonly controller: AbortController;
      readonly context: AndroidExecutionContext;
      readonly done: Promise<void>;
      readonly markDone: () => void;
      progress: AndroidActionProgress;
    }
  >();
  // Screen recordings this host is making. `screenrecord` outlives the action
  // that started it; stopping asks it to finish, then collects the file.
  readonly #recordings = new Map<
    string,
    {
      readonly emulatorId: AndroidEmulatorRecord["emulatorId"];
      readonly threadId: AndroidExecutionContext["threadId"];
      readonly checkoutId: AndroidExecutionContext["checkoutId"];
      readonly startedAt: string;
      readonly devicePath: string;
      readonly adb: string;
      readonly serial: string;
      readonly context: AndroidExecutionContext;
      readonly controller: AbortController;
      readonly finished: Promise<AndroidProcessResult>;
    }
  >();
  // Emulators whose recorder is still starting; a second start must not launch another.
  readonly #recordingStarts = new Set<string>();
  // When each emulator last took a tap or swipe, so typing can wait for the field's input method.
  readonly #lastPointerInput = new Map<string, number>();
  readonly #paneOpenRequests = new Map<
    string,
    {
      readonly requestId: string;
      readonly emulatorId: AndroidEmulatorRecord["emulatorId"];
      readonly requestedAt: string;
      readonly threadId: AndroidExecutionContext["threadId"];
      readonly checkoutId: AndroidExecutionContext["checkoutId"];
    }
  >();

  constructor(options: AndroidToolchainServiceOptions) {
    this.#options = options;
    this.#access = options.access ?? ((path) => access(path));
  }

  async discover(
    request: AndroidDiscoveryRequest,
    context: AndroidExecutionContext,
  ): Promise<AndroidDiscoveryResult> {
    if (this.#lifetime.signal.aborted) {
      return {
        kind: "failure",
        failure: { category: "unavailable", message: "The Android runtime is closed." },
      };
    }
    if (
      request.authority.extension.kind !== "core" ||
      request.authority.mode !== THREAD_ROUTE.checkout ||
      !sameToolActionAuthority(request.authority, context.authority) ||
      request.threadId !== context.threadId ||
      request.checkoutId !== context.checkoutId
    ) {
      return {
        kind: "failure",
        failure: {
          category: "unauthorized",
          message: "Android discovery is outside this task's authority.",
        },
      };
    }
    const discovery = ++this.#discoveryStarted;
    const beforeDiscovery = new Map(
      this.#emulators.map((emulator) => [emulator.emulatorId, emulator]),
    );
    const sdk = await this.#discoverSdk();
    if (!sdk.available || sdk.emulatorPath === undefined || sdk.adbPath === undefined) {
      if (discovery > this.#discoveryCommitted) {
        this.#discoveryCommitted = discovery;
        this.#sdk = sdk;
        this.#emulators = [];
        this.#options.observeEmulators?.([]);
        this.#sequence += 1;
      }
      return this.#discoverySnapshot();
    }
    const listed = await this.#command([sdk.emulatorPath, "-list-avds"], context, 30_000);
    const names = succeeded(listed)
      ? text(listed.stdout)
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.length > 0)
      : [];
    const devices = await this.#command([sdk.adbPath, "devices", "-l"], context, 15_000);
    const serials = succeeded(devices) ? parseAdbDevices(text(devices.stdout)) : [];
    const emulators: AndroidEmulatorRecord[] = [];
    for (const name of names) {
      let emulatorId: AndroidEmulatorRecord["emulatorId"];
      try {
        emulatorId = decodeAndroidEmulatorId(name);
      } catch {
        continue;
      }
      const serial = await this.#serialForAvd(sdk.adbPath, name, serials, context);
      const before = beforeDiscovery.get(emulatorId);
      // The shutdown action owns this state until it has seen the emulator stop.
      // Adb drops and re-lists a powering-off emulator (and shows it `offline`)
      // for as long as it takes to save its state, so what adb says now would
      // call it running or shut down while it is neither.
      if (before?.state === "shutting-down" && before.serial !== undefined) {
        emulators.push(before);
        continue;
      }
      emulators.push(
        decodeAndroidEmulatorRecord({
          emulatorId,
          name,
          state: serial === undefined ? "shutdown" : "booted",
          ...(serial === undefined ? {} : { serial }),
        }),
      );
    }
    // An older result must not resurrect devices removed by a newer discovery,
    // including devices that were not yet in the snapshot when both began.
    if (discovery < this.#discoveryCommitted) return this.#discoverySnapshot();
    // A boot or shutdown may finish while these commands run.
    // Records are immutable: changed identities carry the newer state and serial.
    const reconciled = new Map(emulators.map((emulator) => [emulator.emulatorId, emulator]));
    for (const current of this.#emulators) {
      if (beforeDiscovery.get(current.emulatorId) !== current)
        reconciled.set(current.emulatorId, current);
    }
    this.#discoveryCommitted = discovery;
    this.#sdk = sdk;
    for (const previous of this.#emulators) {
      if (
        previous.serial !== undefined &&
        reconciled.get(previous.emulatorId)?.serial === undefined
      ) {
        this.#releaseServeAvd(previous.serial);
      }
    }
    this.#emulators = [...reconciled.values()];
    // An offline or unnamed serial could still be the claimed AVD. Only a
    // complete inventory can prove that the device has stopped.
    if (
      succeeded(listed) &&
      emulators.length === names.length &&
      succeeded(devices) &&
      parseAdbListedSerials(text(devices.stdout))?.every((serial) =>
        this.#emulators.some((device) => device.serial === serial),
      )
    ) {
      this.ownership.reconcile(
        new Set(
          this.#emulators
            .filter((device) => device.state !== "shutdown" && device.state !== "unavailable")
            .map((device) => device.emulatorId),
        ),
      );
    }
    this.#options.observeEmulators?.(this.#emulators);
    this.#sequence += 1;
    return this.#discoverySnapshot();
  }

  #discoverySnapshot(): AndroidDiscoveryResult {
    if (
      !this.#sdk.available ||
      this.#sdk.emulatorPath === undefined ||
      this.#sdk.adbPath === undefined
    ) {
      return {
        kind: "failure",
        failure: {
          category: "sdk-not-found",
          message:
            "The Android SDK is unavailable on this host. Install platform-tools and an emulator, then retry.",
        },
      };
    }
    return { kind: "discovered", sdk: this.#sdk, emulators: this.#emulators };
  }

  async execute(
    request: AndroidEmulatorRequest,
    context: AndroidExecutionContext,
    feedback?: DeviceInputFeedback,
  ): Promise<AndroidEmulatorEvidence> {
    const startedAt = this.#options.now();
    if (this.#lifetime.signal.aborted)
      return evidence(
        request,
        "unavailable",
        startedAt,
        this.#options.now(),
        [{ severity: "note", message: "The Android runtime is closed." }],
        [],
        "not-required",
      );
    const decision = evaluateAndroidEmulatorRequest(request, context, this.#emulators, this.#sdk);
    if (decision.kind === "denied") {
      return this.#record(
        deniedEvidence(request, decision.reason, startedAt, this.#options.now()),
        request,
        context,
      );
    }
    if (isAndroidEmulatorInputKind(request.kind) || isAndroidEmulatorOpenInputKind(request.kind)) {
      const prior = this.#findCompleted(request, context);
      if (prior !== undefined) return prior;
    }
    if (this.#active.has(String(request.actionId))) {
      return deniedEvidence(request, "action-already-running", startedAt, this.#options.now());
    }
    const controller = new AbortController();
    const active = this.#activate(request, controller, context);
    try {
      const run = async (guard?: DeviceInputGuard) =>
        this.#record(
          await this.#run(request, context, controller.signal, startedAt, guard),
          request,
          context,
        );
      if (!feedback || !isAndroidEmulatorInputKind(request.kind)) return await run();
      const adb = this.#sdk.adbPath;
      const serial = this.#serialOf(request.emulatorId);
      return await feedback.observe(
        controller,
        request.kind === "tap" && request.target !== undefined,
        async (signal) => {
          if (!adb || !serial || serial !== this.#serialOf(request.emulatorId)) return undefined;
          const screen = await this.#readScreen(
            adb,
            serial,
            { timeoutMs: Math.min(request.timeoutMs, FEEDBACK_READ_MS) },
            context,
            signal,
          );
          return screen.kind === "read"
            ? describedAndroidElements(screen.elements, request.kind === "type-text")
            : undefined;
        },
        (guard) => {
          // The baseline may have outlived this emulator's original connection.
          if (serial !== this.#serialOf(request.emulatorId)) controller.abort();
          return run(guard);
        },
      );
    } finally {
      this.#active.delete(String(request.actionId));
      active.markDone();
    }
  }

  async cancel(
    cancellation: ToolActionCancellation,
    context: AndroidExecutionContext,
  ): Promise<boolean> {
    const active = this.#active.get(String(cancellation.actionId));
    if (
      active === undefined ||
      !androidContextMatches(active.context, context) ||
      !sameToolActionAuthority(cancellation.authority, context.authority) ||
      cancellation.correlationId !== active.progress.correlationId
    )
      return false;
    active.controller.abort();
    return true;
  }

  snapshot(context: AndroidExecutionContext): AndroidRuntimeSnapshot {
    const pane = this.#paneOpenRequests.get(String(context.threadId));
    return decodeAndroidRuntimeSnapshot({
      sequence: this.#sequence,
      snapshotAt: this.#options.now(),
      sdk: this.#sdk,
      emulators: this.#emulators,
      // What this host can do beyond the original actions; the pane offers
      // an item only once it is listed here.
      capabilities: { openUrl: true, recordScreen: true, volume: true, rotate: true },
      recordings: [...this.#recordings.values()]
        .filter(
          (recording) =>
            String(recording.threadId) === String(context.threadId) &&
            String(recording.checkoutId) === String(context.checkoutId),
        )
        .map(({ emulatorId, startedAt }) => ({ emulatorId, startedAt })),
      active: [...this.#active.values()]
        .filter((entry) => androidContextMatches(entry.context, context))
        .map((entry) => entry.progress),
      recentEvidence: this.#recent
        .filter((entry) => androidContextMatches(entry.context, context))
        .map((entry) => entry.evidence),
      ...(pane !== undefined &&
      pane.threadId === context.threadId &&
      pane.checkoutId === context.checkoutId
        ? {
            paneOpenRequest: {
              requestId: pane.requestId,
              emulatorId: pane.emulatorId,
              requestedAt: pane.requestedAt,
            },
          }
        : {}),
    });
  }

  requestPaneOpen(
    context: AndroidExecutionContext,
    emulatorId: AndroidEmulatorRecord["emulatorId"],
  ): AndroidRuntimeSnapshot {
    // Pane-open intents are transient UI hints, not task history. Keep recent
    // requests without retaining every task visited during the host lifetime.
    const threadKey = String(context.threadId);
    this.#paneOpenRequests.delete(threadKey);
    if (this.#paneOpenRequests.size >= 256) {
      const oldest = this.#paneOpenRequests.keys().next().value;
      if (oldest !== undefined) this.#paneOpenRequests.delete(oldest);
    }
    this.#paneOpenRequests.set(threadKey, {
      requestId: this.#options.newId(),
      emulatorId,
      requestedAt: this.#options.now(),
      threadId: context.threadId,
      checkoutId: context.checkoutId,
    });
    this.#sequence += 1;
    return this.snapshot(context);
  }

  async readScreenshotArtifact(
    reference: string,
    context: AndroidExecutionContext,
  ): Promise<
    | { readonly kind: "found"; readonly bytes: Uint8Array }
    | { readonly kind: "unavailable"; readonly message: string }
    | { readonly kind: "unauthorized"; readonly message: string }
  > {
    const bytes = await this.#options.readArtifact(reference, context);
    if (bytes === undefined) {
      return { kind: "unavailable", message: "That screenshot is not available." };
    }
    return { kind: "found", bytes };
  }

  /**
   * The text a `describe-ui` or `logs` action kept, for the tool result that
   * asked for it. Only log artifacts are read this way, and only within the
   * thread and checkout that own them.
   */
  async readLogArtifact(
    reference: string,
    context: AndroidExecutionContext,
  ): Promise<string | undefined> {
    if (!reference.startsWith("android-log-")) return undefined;
    const bytes = await this.#options.readArtifact(reference, context);
    if (bytes === undefined || bytes.byteLength > MAX_LOG_ARTIFACT_BYTES) return undefined;
    return text(bytes);
  }

  async close(): Promise<void> {
    this.ownership.close();
    // Before the lifetime ends and commands stop running: finish each recorder
    // and delete its file so nothing of the screen stays on the device.
    const recordings = [...this.#recordings.values()];
    this.#recordings.clear();
    await Promise.allSettled(recordings.map((recording) => this.#discardRecording(recording)));
    this.#lifetime.abort();
    const activeActions = [...this.#active.values()];
    for (const active of activeActions) active.controller.abort();
    for (const watch of this.#screenWatches) watch.abort();
    await Promise.allSettled([...this.#commands, ...activeActions.map(({ done }) => done)]);
    this.#screenWatches.clear();
  }

  async watchScreen(
    emulatorId: string,
    context: AndroidExecutionContext,
    signal: AbortSignal,
  ): Promise<AndroidScreenWatch | { readonly kind: "unavailable"; readonly message: string }> {
    if (this.#lifetime.signal.aborted)
      return { kind: "unavailable", message: "The Android runtime is closed." };
    const emulator = this.#emulators.find(
      (candidate) => String(candidate.emulatorId) === emulatorId,
    );
    if (emulator === undefined || emulator.state !== "booted" || emulator.serial === undefined) {
      return { kind: "unavailable", message: "That emulator is not booted." };
    }
    const serial = emulator.serial;
    const lifetime = new AbortController();
    this.#screenWatches.add(lifetime);
    const finish = () => {
      lifetime.abort();
      signal.removeEventListener("abort", finish);
      this.#screenWatches.delete(lifetime);
    };
    lifetime.signal.addEventListener(
      "abort",
      () => {
        signal.removeEventListener("abort", finish);
        this.#screenWatches.delete(lifetime);
      },
      { once: true },
    );
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
    let fallback: AndroidScreenFallbackReason = "not-emulator";
    if (/^emulator-[0-9]+$/.test(serial) && !lifetime.signal.aborted) {
      const managed = await this.#watchManaged(serial, lifetime.signal);
      if (managed.kind === "fallback") fallback = managed.reason;
      else {
        const reader = managed.frames.getReader();
        const frames = new ReadableStream<Uint8Array>(
          {
            pull: async (controller) => {
              const next = await reader.read();
              if (next.done) {
                finish();
                controller.close();
                return;
              }
              controller.enqueue(next.value);
            },
            cancel: async () => {
              await reader.cancel();
              finish();
            },
          },
          { highWaterMark: 0 },
        );
        return { kind: "watching", screen: managed.screen, frames, transport: { kind: "stream" } };
      }
    }
    if (lifetime.signal.aborted) {
      finish();
      return { kind: "unavailable", message: "The emulator screen could not be captured." };
    }
    const adb = this.#sdk.adbPath;
    if (adb === undefined) {
      finish();
      return { kind: "unavailable", message: "adb is unavailable on this host." };
    }
    let first: Uint8Array | undefined;
    try {
      if (!lifetime.signal.aborted)
        first = await this.#screencap(adb, serial, context, lifetime.signal);
    } catch {
      finish();
      return { kind: "unavailable", message: "The emulator screen could not be captured." };
    }
    if (first === undefined || lifetime.signal.aborted) {
      finish();
      return { kind: "unavailable", message: "The emulator screen could not be captured." };
    }
    const size = pngSize(first);
    if (size === undefined) {
      finish();
      return { kind: "unavailable", message: "The emulator screen capture was not a PNG." };
    }
    const firstFrame = first;
    let last = firstFrame;
    const frames = new ReadableStream<Uint8Array>(
      {
        start: (controller) => {
          controller.enqueue(lengthPrefixed(firstFrame));
        },
        pull: async (controller) => {
          try {
            while (!lifetime.signal.aborted) {
              await sleep(SCREEN_POLL_MS, lifetime.signal);
              if (lifetime.signal.aborted) break;
              const next = await this.#screencap(adb, serial, context, lifetime.signal);
              if (next === undefined || sameBytes(next, last)) continue;
              last = next;
              controller.enqueue(lengthPrefixed(next));
              return;
            }
            controller.close();
            finish();
          } catch (error) {
            finish();
            controller.error(error);
          }
        },
        cancel: finish,
      },
      { highWaterMark: 0 },
    );
    return {
      kind: "watching",
      screen: size,
      frames,
      transport: { kind: "screencap", reason: fallback },
    };
  }

  async #run(
    request: AndroidEmulatorRequest,
    context: AndroidExecutionContext,
    signal: AbortSignal,
    startedAt: string,
    guard?: DeviceInputGuard,
  ): Promise<AndroidEmulatorEvidence> {
    const adb = this.#sdk.adbPath;
    const emulatorBin = this.#sdk.emulatorPath;
    if (request.kind === "open-input") {
      const note = redactedAndroidInputDiagnostic(request);
      return await this.#logged(request, "succeeded", startedAt, [note], "not-required");
    }
    if (request.kind === "boot") {
      if (emulatorBin === undefined) return await this.#unavailable(request, startedAt, "emulator");
      const spawn = this.#options.spawnDetached;
      if (spawn === undefined) {
        return await this.#unavailable(request, startedAt, "emulator");
      }
      this.#setState(request.emulatorId, "booting");
      const started = await spawn({
        argv: [
          emulatorBin,
          "-avd",
          String(request.emulatorId),
          "-no-window",
          "-no-audio",
          // A boot is cold unless the person turned snapshot boot on. A
          // quickboot snapshot saved at power-off can load "successfully"
          // and then leave adb offline for minutes, so the boot times out.
          ...(this.#options.snapshotBoot?.() === true ? [] : ["-no-snapshot"]),
        ],
        cwd: context.checkoutRoot,
        environment: androidEnv(this.#options.environment?.() ?? {}, this.#sdk),
      });
      if (started.kind !== "spawned") {
        this.#setState(request.emulatorId, "shutdown");
        return await this.#unavailable(request, startedAt, "emulator");
      }
      const ready = await this.#waitUntilBooted(
        request.emulatorId,
        context,
        request.timeoutMs,
        signal,
      );
      // An emulator that never came online keeps running and holds the AVD,
      // so a boot that gives up ends the process it started.
      const stopped = ready ? undefined : await started.stop();
      const stuck = stopped === "still-running";
      this.#setState(request.emulatorId, ready ? "booted" : "shutdown");
      return await this.#logged(
        request,
        ready ? "succeeded" : stuck ? "interrupted" : signal.aborted ? "cancelled" : "timed-out",
        startedAt,
        [
          {
            severity: "note",
            message: ready
              ? "emulator booted"
              : stuck
                ? "emulator did not become ready and could not be stopped"
                : "emulator did not become ready; the process was stopped",
          },
        ],
        stuck ? "uncertain" : "complete",
      );
    }
    if (adb === undefined) return await this.#unavailable(request, startedAt, "adb");
    const serial = this.#serialOf(request.emulatorId);
    if (serial === undefined) {
      return deniedEvidence(request, "destination-not-booted", startedAt, this.#options.now());
    }
    if (request.kind === "shutdown") {
      const target = serial;
      // Powering off ends a recording with it, and the file would stay on the
      // device's storage after the next boot, so it is finished and deleted first.
      const running = this.#recordings.get(String(request.emulatorId));
      if (running !== undefined) {
        this.#recordings.delete(String(request.emulatorId));
        await this.#discardRecording(running);
      }
      // `emu kill` needs the console-auth token that confined launches do not
      // mount. Powering off through adbd reaches the same outcome and keeps the
      // console-control secret out of the sandbox; `adb root` is best-effort so
      // adbd can honour `reboot -p` on userdebug images, and a production image
      // that refuses either step reports an honest failure instead of the
      // console's `KO` the state update would mistake for success.
      // The pane shows "Shutting down" from here until the emulator has left adb.
      this.#setState(request.emulatorId, "shutting-down");
      // Whatever ends this action leaves the emulator in the state it is really in:
      // shut down once seen stopped, running otherwise.
      let settled = false;
      try {
        await this.#command([adb, "-s", target, "root"], context, 15_000, signal);
        const result = await this.#command(
          [adb, "-s", target, "shell", "reboot", "-p"],
          context,
          request.timeoutMs,
          signal,
        );
        // `reboot -p` returns once the power-off is accepted; the emulator takes
        // seconds more to exit, so "shut down" is only reported once adb agrees.
        if (succeeded(result) && (await this.#waitUntilStopped(target, context, signal))) {
          this.#setState(request.emulatorId, "shutdown", true);
          settled = true;
          return await this.#fromProcess(request, result, startedAt);
        }
        if (!succeeded(result)) return await this.#fromProcess(request, result, startedAt);
        return await this.#logged(
          request,
          signal.aborted ? "cancelled" : "timed-out",
          startedAt,
          [
            {
              severity: "note",
              message: "The emulator accepted the power-off but is still running.",
            },
          ],
          "complete",
        );
      } finally {
        if (!settled) this.#setState(request.emulatorId, "booted");
      }
    }
    if (request.kind === "screenshot") {
      const bytes = await this.#screencap(adb, serial, context, signal);
      if (bytes === undefined) return await this.#unavailable(request, startedAt, "screencap");
      const reference = `android-screenshot-${request.actionId}`;
      await this.#storeArtifact(reference, bytes, context);
      return evidence(
        request,
        "succeeded",
        startedAt,
        this.#options.now(),
        [],
        [{ kind: "screenshot", reference }],
        "complete",
      );
    }
    if (request.kind === "describe-ui") {
      const screen = await this.#readScreen(adb, serial, request, context, signal);
      if (screen.kind === "failed") {
        return await this.#logged(
          request,
          screen.outcome,
          startedAt,
          [{ severity: "note", message: screen.message }],
          "complete",
        );
      }
      const described = describedAndroidElements(screen.elements);
      const reference = `android-log-${request.actionId}`;
      await this.#options.writeArtifact(
        reference,
        new TextEncoder().encode(`${described.text}\n`),
        request,
      );
      const total = described.total;
      return evidence(
        request,
        "succeeded",
        startedAt,
        this.#options.now(),
        [
          {
            severity: "note",
            message: described.truncated
              ? `describe-ui listed ${described.shown} of ${total} elements`
              : `describe-ui listed ${total} elements`,
          },
        ],
        [{ kind: "log", reference }],
        "complete",
        described.truncated,
      );
    }
    if (request.kind === "logs") {
      if (request.packageName === undefined) {
        return deniedEvidence(request, "invalid-destination", startedAt, this.#options.now());
      }
      const read = await this.#readLogs(adb, serial, request, request.packageName, context, signal);
      if (read.kind === "failed") {
        return await this.#logged(
          request,
          read.outcome,
          startedAt,
          [{ severity: "note", message: read.message }],
          "complete",
        );
      }
      const reference = `android-log-${request.actionId}`;
      await this.#options.writeArtifact(
        reference,
        new TextEncoder().encode(`${read.text}\n`),
        request,
      );
      return evidence(
        request,
        "succeeded",
        startedAt,
        this.#options.now(),
        [{ severity: "note", message: read.note }],
        [{ kind: "log", reference }],
        "complete",
        read.truncated,
      );
    }
    if (isAndroidEmulatorInputKind(request.kind)) {
      const emulatorKey = String(request.emulatorId);
      if (request.kind === "type-text") {
        const waitMs =
          (this.#options.textSettleMs ?? TEXT_AFTER_POINTER_MS) -
          (Date.now() - (this.#lastPointerInput.get(emulatorKey) ?? 0));
        if (waitMs > 0) await sleep(waitMs, signal);
      }
      try {
        // A tap on a named element becomes a tap at that element's centre,
        // read from the screen as it is now, and then travels the same way a
        // tap at a point does.
        let input = request;
        if (request.kind === "tap" && request.target !== undefined) {
          const aimed = await this.#aimAtElement(
            adb,
            serial,
            request,
            request.target,
            context,
            signal,
            guard,
          );
          if (aimed.kind === "refused") {
            return await this.#logged(
              request,
              aimed.outcome,
              startedAt,
              [{ severity: "note", message: aimed.message }],
              "complete",
            );
          }
          input = { ...request, point: aimed.point };
        }
        const current = () =>
          !signal.aborted &&
          guard?.current() !== false &&
          serial === this.#serialOf(request.emulatorId);
        const managed = current()
          ? await this.#serveAvdInput(input, serial, signal, startedAt, current)
          : undefined;
        if (managed !== undefined) return managed;
        if (!current()) {
          return await this.#logged(
            request,
            "cancelled",
            startedAt,
            [{ severity: "note", message: "Input cancelled before delivery." }],
            "not-required",
          );
        }
        const argv = inputArgv(adb, serial, input);
        if (argv === undefined) {
          return deniedEvidence(request, "invalid-destination", startedAt, this.#options.now());
        }
        const result = await this.#command(argv, context, request.timeoutMs, signal);
        if (lostServerMidCommand(result)) {
          // The device may already have acted, so this is not a failure to
          // retry: a retried type-text typed its text twice.
          return await this.#logged(
            request,
            "interrupted",
            startedAt,
            [
              {
                severity: "note",
                message: `${request.kind} may have reached the emulator; adb lost its server before the device answered`,
              },
            ],
            "complete",
          );
        }
        const note = succeeded(result)
          ? redactedAndroidInputDiagnostic(input)
          : { severity: "note" as const, message: `${request.kind} ${outcomeFor(result)}` };
        return await this.#logged(
          request,
          outcomeFor(result),
          startedAt,
          [note],
          result.cleanupUncertain ? "uncertain" : "complete",
        );
      } finally {
        // Stamped once the pointer has been delivered, not when it was
        // requested: attaching the helper and reading the screen can take
        // longer than the settling interval itself.
        if (request.kind === "tap" || request.kind === "swipe") {
          this.#lastPointerInput.set(emulatorKey, Date.now());
        }
      }
    }
    if (request.kind === "start-recording") {
      const key = String(request.emulatorId);
      if (this.#recordings.has(key) || this.#recordingStarts.has(key)) {
        return await this.#logged(
          request,
          "failed",
          startedAt,
          [{ severity: "note", message: "This emulator is already being recorded." }],
          "complete",
        );
      }
      this.#recordingStarts.add(key);
      try {
        const devicePath = `/sdcard/octant-recording-${request.actionId}.mp4`;
        const controller = new AbortController();
        const finished = this.#command(
          [
            adb,
            "-s",
            serial,
            "shell",
            "screenrecord",
            "--time-limit",
            String(DEVICE_RECORDING_LIMIT_SECONDS),
            "--bit-rate",
            String(RECORDING_BIT_RATE),
            devicePath,
          ],
          context,
          (DEVICE_RECORDING_LIMIT_SECONDS + 15) * 1_000,
          controller.signal,
        );
        // A recording that ends at once never started: report why, keep nothing.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const early = await Promise.race([
          finished,
          new Promise<undefined>((resolve) => {
            timer = setTimeout(() => resolve(undefined), RECORDING_START_GRACE_MS);
          }),
        ]);
        clearTimeout(timer);
        if (early !== undefined) {
          return await this.#logged(
            request,
            "failed",
            startedAt,
            [{ severity: "note", message: "The emulator did not start recording." }],
            "complete",
          );
        }
        this.#recordings.set(key, {
          emulatorId: request.emulatorId,
          threadId: context.threadId,
          checkoutId: context.checkoutId,
          startedAt: this.#options.now(),
          devicePath,
          adb,
          serial,
          context,
          controller,
          finished,
        });
        return await this.#logged(
          request,
          "succeeded",
          startedAt,
          [{ severity: "note", message: "start-recording completed" }],
          "complete",
        );
      } finally {
        this.#recordingStarts.delete(key);
      }
    }
    if (request.kind === "stop-recording") {
      const key = String(request.emulatorId);
      const recording = this.#recordings.get(key);
      if (
        recording === undefined ||
        String(recording.threadId) !== String(context.threadId) ||
        String(recording.checkoutId) !== String(context.checkoutId)
      ) {
        return await this.#logged(
          request,
          "failed",
          startedAt,
          [{ severity: "note", message: "No recording is running on this emulator." }],
          "complete",
        );
      }
      this.#recordings.delete(key);
      // SIGINT lets `screenrecord` finish the file; killing the adb client
      // alone would leave the device process writing an unfinished one.
      await this.#command(
        [adb, "-s", serial, "shell", "pkill", "-2", "screenrecord"],
        context,
        15_000,
        signal,
      );
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        recording.finished,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, RECORDING_FINISH_MS);
        }),
      ]);
      clearTimeout(timer);
      recording.controller.abort();
      const pulled = await this.#command(
        [adb, "-s", serial, "exec-out", "cat", recording.devicePath],
        context,
        60_000,
        signal,
      );
      await this.#command(
        [adb, "-s", serial, "shell", "rm", "-f", recording.devicePath],
        context,
        15_000,
        signal,
      );
      const bytes = pulled.stdout;
      const isMedia =
        bytes.byteLength >= 16 &&
        bytes.byteLength <= MAXIMUM_RECORDING_BYTES &&
        [0x66, 0x74, 0x79, 0x70].every((byte, index) => bytes[index + 4] === byte);
      if (!succeeded(pulled) || !isMedia) {
        return await this.#logged(
          request,
          "failed",
          startedAt,
          [{ severity: "note", message: "The recording was empty or larger than Octant keeps." }],
          "complete",
        );
      }
      const reference = `android-recording-${request.actionId}`;
      await this.#storeArtifact(reference, bytes, context);
      const logReference = `android-log-${request.actionId}`;
      await this.#options.writeArtifact(
        logReference,
        new TextEncoder().encode("stop-recording completed\n"),
        request,
      );
      return evidence(
        request,
        "succeeded",
        startedAt,
        this.#options.now(),
        [{ severity: "note", message: "stop-recording completed" }],
        [
          { kind: "log", reference: logReference },
          { kind: "recording", reference },
        ],
        "complete",
      );
    }
    if (request.kind === "open-url") {
      if (request.url === undefined) {
        return deniedEvidence(request, "url-required", startedAt, this.#options.now());
      }
      const result = await this.#command(
        [
          adb,
          "-s",
          serial,
          "shell",
          "am",
          "start",
          "-a",
          "android.intent.action.VIEW",
          "-d",
          deviceShellWord(request.url),
        ],
        context,
        request.timeoutMs,
        signal,
      );
      // `am start` can exit 0 after printing `Error: Activity not started,
      // unable to resolve Intent`, so its own error line decides as well.
      const outcome = lostServerMidCommand(result)
        ? "interrupted"
        : succeeded(result) && reportsActivityError(result)
          ? "failed"
          : outcomeFor(result);
      // The device's own output can quote the address, so only the note,
      // which names the origin, is kept.
      return await this.#logged(
        request,
        outcome,
        startedAt,
        [deviceOpenUrlDiagnostic(request.url, outcome === "succeeded" ? "completed" : outcome)],
        result.cleanupUncertain ? "uncertain" : "complete",
      );
    }
    if (request.kind === "rotate") {
      if (request.orientation === undefined) {
        return deniedEvidence(request, "orientation-required", startedAt, this.#options.now());
      }
      // Turning auto-rotate off first keeps the sensor from undoing the
      // setting; the emulator keeps the chosen rotation until it is changed.
      const settings = [
        ["accelerometer_rotation", "0"],
        ["user_rotation", request.orientation === "landscape" ? "1" : "0"],
      ] as const;
      let result: AndroidProcessResult | undefined;
      for (const [key, value] of settings) {
        result = await this.#command(
          [adb, "-s", serial, "shell", "settings", "put", "system", key, value],
          context,
          request.timeoutMs,
          signal,
        );
        if (!succeeded(result)) break;
      }
      if (result === undefined) throw new Error("rotate ran no command.");
      const outcome = lostServerMidCommand(result) ? "interrupted" : outcomeFor(result);
      return await this.#logged(
        request,
        outcome,
        startedAt,
        [
          {
            severity: "note",
            message: `rotate to ${request.orientation} ${outcome === "succeeded" ? "completed" : outcome}`,
          },
        ],
        result.cleanupUncertain ? "uncertain" : "complete",
      );
    }
    if (request.kind === "install") {
      if (request.apkPath === undefined) {
        return deniedEvidence(request, "invalid-destination", startedAt, this.#options.now());
      }
      let apk: string;
      try {
        apk = await confinedCheckoutFile(
          context.checkoutRoot,
          request.apkPath,
          this.#options.realpath,
        );
      } catch {
        return deniedEvidence(request, "invalid-destination", startedAt, this.#options.now());
      }
      const result = await this.#command(
        [adb, "-s", serial, "install", "-r", apk],
        context,
        request.timeoutMs,
        signal,
      );
      return await this.#fromProcess(request, result, startedAt);
    }
    if (request.kind === "launch") {
      if (request.packageName === undefined) {
        return deniedEvidence(request, "invalid-destination", startedAt, this.#options.now());
      }
      const result = await this.#command(
        [
          adb,
          "-s",
          serial,
          "shell",
          "monkey",
          "-p",
          request.packageName,
          "-c",
          "android.intent.category.LAUNCHER",
          "1",
        ],
        context,
        request.timeoutMs,
        signal,
      );
      return await this.#fromProcess(request, result, startedAt);
    }
    return deniedEvidence(request, "invalid-destination", startedAt, this.#options.now());
  }

  /**
   * Each dump gets its own file. Optional feedback reads for the same action
   * use fresh names so a late first dump cannot masquerade as the second.
   */
  async #readScreen(
    adb: string,
    serial: string,
    request: { readonly actionId?: AndroidEmulatorRequest["actionId"]; readonly timeoutMs: number },
    context: AndroidExecutionContext,
    signal: AbortSignal,
  ): Promise<
    | { readonly kind: "read"; readonly elements: ReadonlyArray<AndroidScreenElement> }
    | {
        readonly kind: "failed";
        readonly outcome: AndroidEmulatorEvidence["outcome"];
        readonly message: string;
      }
  > {
    const devicePath = `/data/local/tmp/octant-ui-${request.actionId ?? randomUUID()}.xml`;
    try {
      const dumped = await this.#command(
        [adb, "-s", serial, "shell", "uiautomator", "dump", devicePath],
        context,
        request.timeoutMs,
        signal,
      );
      const said = `${text(dumped.stdout)}\n${text(dumped.stderr)}`;
      // uiautomator waits for the screen to settle before it reads it, and
      // gives up on a screen an animation or a busy app keeps changing. That
      // passes on its own, so it is worth trying again, unlike a broken dump.
      if (/could not get idle state/i.test(said)) {
        return {
          kind: "failed",
          outcome: "failed",
          message:
            "ui-not-idle: the screen kept changing (an animation or a busy app), so uiautomator could not read it; try again in a moment",
        };
      }
      if (!succeeded(dumped)) {
        const reason = firstLine(said);
        return {
          kind: "failed",
          outcome: outcomeFor(dumped),
          message: `ui-dump-failed: ${reason === "" ? outcomeFor(dumped) : reason}`.slice(0, 2048),
        };
      }
      const read = await this.#command(
        [adb, "-s", serial, "exec-out", "cat", devicePath],
        context,
        request.timeoutMs,
        signal,
      );
      const xml = read.stdout.byteLength > MAX_UI_DUMP_BYTES ? "" : text(read.stdout);
      // A partial dump might hide a second target with the same short ID.
      if (
        !succeeded(read) ||
        !xml.includes("<hierarchy") ||
        !(/<\/hierarchy>\s*$/.test(xml) || /<hierarchy\b[^>]*\/>\s*$/.test(xml))
      ) {
        return {
          kind: "failed",
          outcome: succeeded(read) ? "failed" : outcomeFor(read),
          message: "ui-dump-unreadable: uiautomator reported a dump that could not be read back",
        };
      }
      return { kind: "read", elements: parseAndroidUiHierarchy(xml) };
    } finally {
      // Not tied to the action's signal: a cancelled read still removes its file.
      await this.#command([adb, "-s", serial, "shell", "rm", "-f", devicePath], context, 15_000);
    }
  }

  async #aimAtElement(
    adb: string,
    serial: string,
    request: AndroidEmulatorRequest,
    target: string,
    context: AndroidExecutionContext,
    signal: AbortSignal,
    guard?: DeviceInputGuard,
  ): Promise<
    | { readonly kind: "aimed"; readonly point: { readonly x: number; readonly y: number } }
    | {
        readonly kind: "refused";
        readonly outcome: AndroidEmulatorEvidence["outcome"];
        readonly message: string;
      }
  > {
    const screen = await this.#readScreen(adb, serial, request, context, signal);
    if (screen.kind === "failed") return { ...screen, kind: "refused" };
    guard?.remember(describedAndroidElements(screen.elements));
    const match = matchAndroidElement(screen.elements, target);
    if (match.kind === "refused") {
      return { kind: "refused", outcome: "failed", message: match.message };
    }
    return { kind: "aimed", point: match.element.center };
  }

  /**
   * An app's own log lines, by its process id, and the crash buffer when
   * asked for. A process that is not running has no log of its own, but its
   * crash may still be in the crash buffer, which is often why it stopped.
   */
  async #readLogs(
    adb: string,
    serial: string,
    request: AndroidEmulatorRequest,
    packageName: string,
    context: AndroidExecutionContext,
    signal: AbortSignal,
  ): Promise<
    | {
        readonly kind: "read";
        readonly text: string;
        readonly note: string;
        readonly truncated: boolean;
      }
    | {
        readonly kind: "failed";
        readonly outcome: AndroidEmulatorEvidence["outcome"];
        readonly message: string;
      }
  > {
    const includeCrashes = request.includeCrashes === true;
    const budget = includeCrashes ? DEVICE_LOG_BUDGET_BESIDE_CRASHES : DEVICE_LOG_BUDGET;
    const pidof = await this.#command(
      [adb, "-s", serial, "shell", "pidof", "-s", packageName],
      context,
      15_000,
      signal,
    );
    const pid = succeeded(pidof) ? text(pidof.stdout).trim() : "";
    const running = /^[0-9]+$/.test(pid);
    if (!running && !includeCrashes) {
      return {
        kind: "failed",
        outcome: "failed",
        message: `app-not-running: ${packageName} has no running process, so it has no log of its own; launch it, or ask for includeCrashes to read the crash buffer`,
      };
    }
    const sections: string[] = [];
    const notes: string[] = [];
    let truncated = false;
    let lines = 0;
    if (running) {
      let window = ["-t", "500"];
      if (request.sinceSeconds !== undefined) {
        // logcat filters by the device's clock, which need not match this host's.
        const clock = await this.#command(
          [adb, "-s", serial, "shell", "date", "+%s"],
          context,
          15_000,
          signal,
        );
        const now = Number(text(clock.stdout).trim());
        if (succeeded(clock) && Number.isSafeInteger(now) && now > request.sinceSeconds) {
          window = ["-t", `${now - request.sinceSeconds}.000`];
        } else {
          notes.push("the emulator's clock was unreadable, so these are its newest lines instead");
        }
      }
      const log = await this.#command(
        [adb, "-s", serial, "logcat", "-d", "-v", "threadtime", ...window, `--pid=${pid}`],
        context,
        request.timeoutMs,
        signal,
        // `-t <time>` bounds the window but not its line count, so a chatty
        // app can write more than the capture keeps; keep its newest lines.
        "newest",
      );
      if (!succeeded(log)) return logReadFailure(log);
      const bounded = boundedDeviceLogTail(text(log.stdout), budget);
      sections.push(`--- ${packageName} (pid ${pid}) ---`, bounded.text || "(no lines)");
      truncated ||= bounded.truncated;
      lines += bounded.lines;
    } else {
      sections.push(`--- ${packageName} ---`, `(${packageName} is not running)`);
    }
    if (includeCrashes) {
      const crashes = await this.#command(
        [adb, "-s", serial, "logcat", "-d", "-b", "crash", "-v", "threadtime", "-t", "200"],
        context,
        request.timeoutMs,
        signal,
      );
      if (!succeeded(crashes)) return logReadFailure(crashes);
      const bounded = boundedDeviceLogTail(text(crashes.stdout), CRASH_BUFFER_BUDGET);
      sections.push("--- crash buffer ---", bounded.text || "(no crashes)");
      truncated ||= bounded.truncated;
      lines += bounded.lines;
    }
    const from = includeCrashes ? `${packageName} and the crash buffer` : packageName;
    return {
      kind: "read",
      text: sections.join("\n"),
      note: [
        `logs returned ${lines} ${lines === 1 ? "line" : "lines"} from ${from}`,
        ...notes,
      ].join("; "),
      truncated,
    };
  }

  async #discoverSdk(): Promise<AndroidSdkDiscovery> {
    const env = this.#options.environment?.() ?? process.env;
    const home = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT ?? (await this.#installedSdkHome());
    const emulatorPath = home === undefined ? undefined : join(home, "emulator", "emulator");
    const adbPath = home === undefined ? undefined : join(home, "platform-tools", "adb");
    const emulatorOk = emulatorPath !== undefined && (await this.#exists(emulatorPath));
    const adbOk = adbPath !== undefined && (await this.#exists(adbPath));
    return decodeAndroidSdkDiscovery({
      sdkId: decodeAndroidSdkId(this.#options.newId()),
      ...(home === undefined ? {} : { sdkRoot: home }),
      ...(adbOk ? { adbPath } : {}),
      ...(emulatorOk ? { emulatorPath } : {}),
      available: emulatorOk && adbOk,
      discoveredAt: this.#options.now(),
    });
  }

  async #installedSdkHome(): Promise<string | undefined> {
    const candidates = defaultSdkHomes();
    for (const candidate of candidates) {
      // A partial install (adb without the emulator) must not hide a complete
      // SDK further down the list.
      if (
        (await this.#exists(join(candidate, "platform-tools", "adb"))) &&
        (await this.#exists(join(candidate, "emulator", "emulator")))
      ) {
        return candidate;
      }
    }
    return candidates[0];
  }

  async #exists(path: string): Promise<boolean> {
    try {
      await this.#access(path);
      return true;
    } catch {
      return false;
    }
  }

  async #runningAvdName(adb: string, serial: string, context: AndroidExecutionContext) {
    // `adb emu avd name` talks to the emulator console, which authenticates
    // against ~/.emulator_console_auth_token — a file confined launches do
    // not mount. `getprop` travels over adbd, whose keys live under the
    // already-mounted ~/.android, so this match works inside confinement.
    const named = await this.#command(
      [adb, "-s", serial, "shell", "getprop", "ro.boot.qemu.avd_name"],
      context,
      5_000,
    );
    const name = text(named.stdout).trim();
    return succeeded(named) && /^[A-Za-z0-9._-]+$/.test(name) ? name : undefined;
  }

  async #serialForAvd(
    adb: string,
    avd: string,
    serials: ReadonlyArray<string>,
    context: AndroidExecutionContext,
  ): Promise<string | undefined> {
    for (const serial of serials) {
      if ((await this.#runningAvdName(adb, serial, context)) === avd) return serial;
    }
    return undefined;
  }

  async #waitUntilBooted(
    emulatorId: AndroidEmulatorRecord["emulatorId"],
    context: AndroidExecutionContext,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    const adb = this.#sdk.adbPath;
    if (adb === undefined) return false;
    while (Date.now() < deadline && !signal.aborted) {
      const devices = await this.#command([adb, "devices", "-l"], context, 10_000, signal);
      const serials = succeeded(devices) ? parseAdbDevices(text(devices.stdout)) : [];
      const serial = await this.#serialForAvd(adb, String(emulatorId), serials, context);
      if (serial !== undefined) {
        const booted = await this.#command(
          [adb, "-s", serial, "shell", "getprop", "sys.boot_completed"],
          context,
          10_000,
          signal,
        );
        if (succeeded(booted) && text(booted.stdout).trim() === "1") {
          this.#setState(emulatorId, "booted", false, serial);
          return true;
        }
      }
      await sleep(1_000, signal);
    }
    return false;
  }

  /**
   * Whether an emulator that discovery calls off may still be this AVD,
   * running: adb lists a serial it cannot name over adbd (offline, or not yet
   * authorized), and that emulator's console names this AVD or cannot say, or
   * adb cannot be read at all. Discovery calls such an emulator off, so a
   * helper's cleanup does not take "not booted" alone as proof that the one it
   * held has stopped; an offline emulator of another AVD keeps no record, or
   * a restart shut down the stopped one once the person had booted it.
   */
  async mayStillRun(
    emulatorId: AndroidEmulatorRecord["emulatorId"],
    context: AndroidExecutionContext,
  ): Promise<boolean> {
    const adb = this.#sdk.adbPath;
    if (adb === undefined) return true;
    const devices = await this.#command([adb, "devices"], context, 10_000);
    if (!succeeded(devices)) return true;
    const output = text(devices.stdout);
    const listed = parseAdbListedSerials(output);
    if (listed === undefined) return true;
    const ready = parseAdbDevices(output);
    for (const serial of listed) {
      if (ready.includes(serial)) {
        // It may have come online since discovery or failed the earlier name lookup.
        const name = await this.#runningAvdName(adb, serial, context);
        if (!name || name === emulatorId) return true;
        continue;
      }
      // The console answers while adbd does not; it needs the console token,
      // which a confined launch may not have, and then this cannot say.
      const named = await this.#command([adb, "-s", serial, "emu", "avd", "name"], context, 5_000);
      // Only a console that names an AVD and says OK rules this one out. adb
      // exits 0 on a refused console too ("KO: authentication required"),
      // which read as another AVD and dropped the record of one still running.
      if (!succeeded(named)) return true;
      const lines = text(named.stdout)
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      const avd = lines[0];
      if (avd === undefined || lines[1] !== "OK" || !/^[A-Za-z0-9._-]+$/.test(avd)) return true;
      if (avd === String(emulatorId)) return true;
    }
    return false;
  }

  /** Whether the serial stayed off adb, for long enough to mean it, within the settle budget. */
  async #waitUntilStopped(
    serial: string,
    context: AndroidExecutionContext,
    signal: AbortSignal,
  ): Promise<boolean> {
    const adb = this.#sdk.adbPath;
    if (adb === undefined) return false;
    const settle = this.#options.shutdownSettle;
    const deadline = Date.now() + (settle?.timeoutMs ?? SHUTDOWN_SETTLE_MS);
    const absentFor = settle?.absentMs ?? SHUTDOWN_ABSENT_MS;
    let absentSince: number | undefined;
    for (;;) {
      const devices = await this.#command([adb, "devices"], context, 10_000, signal);
      const now = Date.now();
      // A listing that fails says nothing about the emulator, so it is not "gone".
      if (
        succeeded(devices) &&
        parseAdbListedSerials(text(devices.stdout))?.includes(serial) === false
      ) {
        absentSince ??= now;
        if (now - absentSince >= absentFor) return true;
      } else {
        absentSince = undefined;
      }
      if (now >= deadline || signal.aborted) return false;
      await sleep(settle?.pollMs ?? SHUTDOWN_POLL_MS, signal);
    }
  }

  async #watchManaged(
    serial: string,
    signal: AbortSignal,
  ): Promise<
    | Omit<AndroidScreenWatch, "transport">
    | { readonly kind: "fallback"; readonly reason: AndroidScreenFallbackReason }
  > {
    const opened = await this.#openServeAvd(serial, signal);
    if (opened.status !== "attached") return { kind: "fallback", reason: opened.reason };
    const noFrames = { kind: "fallback", reason: "no-frames" } as const;
    const attachment = opened.attachment;
    if (signal.aborted) return noFrames;
    const fetchImpl = this.#options.fetchImpl ?? fetch;
    const screen = await readServeAvdScreen(fetchImpl, attachment, serial, signal);
    if (screen === undefined || signal.aborted) return noFrames;
    const headers = headerDeadline(
      signal,
      this.#options.streamWaitMs?.headers ?? STREAM_HEADERS_MS,
    );
    let response: Response;
    try {
      response = await fetchImpl(attachment.streamUrl, {
        redirect: "error",
        credentials: "omit",
        signal: headers.signal,
      });
    } catch {
      return noFrames;
    } finally {
      headers.stop();
    }
    if (!response.ok || response.body === null) {
      await response.body?.cancel();
      return noFrames;
    }
    const reader = response.body.getReader();
    const first = await readFirstFrames(
      reader,
      signal,
      this.#options.streamWaitMs?.firstFrame ?? STREAM_FIRST_FRAME_MS,
    );
    if (first === undefined) {
      await reader.cancel().catch(() => undefined);
      return noFrames;
    }
    let rest = first.rest;
    const pending = [...first.frames];
    const frames = new ReadableStream<Uint8Array>(
      {
        pull: async (controller) => {
          try {
            while (!signal.aborted) {
              const next = pending.shift();
              if (next !== undefined) {
                controller.enqueue(lengthPrefixed(next));
                return;
              }
              const chunk = await reader.read();
              if (chunk.done) break;
              const taken = takeMultipartImageFrames(concatBytes(rest, chunk.value));
              rest = taken.rest;
              pending.push(...taken.frames);
            }
            controller.close();
          } catch (error) {
            controller.error(error);
          } finally {
            if (signal.aborted) await reader.cancel().catch(() => undefined);
          }
        },
        cancel: () => reader.cancel(),
      },
      { highWaterMark: 0 },
    );
    return { kind: "watching", screen, frames };
  }

  /**
   * Sends one input through serve-avd when the broker has attached a booted
   * serial. Undefined means nothing was sent and adb should deliver it.
   * A refused action is not also sent through adb.
   */
  async #serveAvdInput(
    request: AndroidEmulatorRequest,
    serial: string,
    signal: AbortSignal,
    startedAt: string,
    current: () => boolean,
  ): Promise<AndroidEmulatorEvidence | undefined> {
    if (this.#options.serveAvd === undefined || !/^emulator-[0-9]+$/.test(serial)) {
      return undefined;
    }
    const command = serveAvdCommand(request);
    if (command === undefined) return undefined;
    const opened = await this.#openServeAvd(serial, signal);
    if (opened.status !== "attached" || signal.aborted) return undefined;
    const attachment = opened.attachment;
    const fetchImpl = this.#options.fetchImpl ?? fetch;
    let body: Readonly<Record<string, unknown>> | undefined;
    if (command.kind === "direct") body = command.body;
    else {
      const screen = await readServeAvdScreen(fetchImpl, attachment, serial, signal);
      if (screen === undefined) return undefined;
      body = command.build(screen);
      if (body === undefined) return undefined;
    }
    if (!current()) return undefined;
    let response: Response;
    try {
      response = await fetchImpl(
        `${attachment.origin}/helper/${encodeURIComponent(serial)}/action`,
        {
          method: "POST",
          redirect: "error",
          credentials: "omit",
          signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
      );
    } catch {
      return await this.#logged(
        request,
        "unavailable",
        startedAt,
        [{ severity: "note", message: `${request.kind} did not reach the emulator stream` }],
        "uncertain",
      );
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = undefined;
    }
    const refused = !response.ok || (isRecord(payload) && payload.ok === false);
    return await this.#logged(
      request,
      refused ? "failed" : "succeeded",
      startedAt,
      [
        redactedAndroidInputDiagnostic(request),
        { severity: "note", message: "sent through serve-avd" },
      ],
      "complete",
    );
  }

  /** Attaches serve-avd to a booted emulator, using the same SDK the server runs adb from. */
  async #openServeAvd(
    serial: string,
    signal: AbortSignal,
  ): Promise<
    | Extract<ServeAvdOpening, { readonly status: "attached" }>
    | { readonly status: "unavailable"; readonly reason: AndroidScreenFallbackReason }
  > {
    const port = this.#options.serveAvd;
    if (port === undefined) return { status: "unavailable", reason: "no-desktop" };
    const sdkRoot = this.#sdk.sdkRoot;
    try {
      return await port.open(serial, sdkRoot === undefined ? { signal } : { sdkRoot, signal });
    } catch {
      return { status: "unavailable", reason: "desktop-unreachable" };
    }
  }

  /** Asks the device's recorder to finish, waits for it, and deletes the file it wrote. */
  async #discardRecording(recording: {
    readonly devicePath: string;
    readonly adb: string;
    readonly serial: string;
    readonly context: AndroidExecutionContext;
    readonly controller: AbortController;
    readonly finished: Promise<AndroidProcessResult>;
  }): Promise<void> {
    await this.#command(
      [recording.adb, "-s", recording.serial, "shell", "pkill", "-2", "screenrecord"],
      recording.context,
      15_000,
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      recording.finished,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, RECORDING_FINISH_MS);
      }),
    ]);
    clearTimeout(timer);
    recording.controller.abort();
    await this.#command(
      [recording.adb, "-s", recording.serial, "shell", "rm", "-f", recording.devicePath],
      recording.context,
      15_000,
    );
  }

  async #screencap(
    adb: string,
    serial: string,
    context: AndroidExecutionContext,
    signal?: AbortSignal,
  ): Promise<Uint8Array | undefined> {
    const result = await this.#command(
      [adb, "-s", serial, "exec-out", "screencap", "-p"],
      context,
      15_000,
      signal,
    );
    if (
      !succeeded(result) ||
      result.stdout.byteLength < 24 ||
      result.stdout.byteLength > MAXIMUM_FRAME_BYTES
    )
      return undefined;
    return result.stdout;
  }

  async #command(
    argv: ReadonlyArray<string>,
    context: AndroidExecutionContext,
    timeoutMs: number,
    signal?: AbortSignal,
    outputRetention?: "newest",
  ): Promise<AndroidProcessResult> {
    const combined =
      signal === undefined
        ? this.#lifetime.signal
        : AbortSignal.any([signal, this.#lifetime.signal]);
    if (combined.aborted)
      return {
        termination: "cancelled",
        exitCode: null,
        stdout: new Uint8Array(),
        stderr: new Uint8Array(),
        cleanupUncertain: false,
      };
    const command = this.#options.execute(
      {
        argv,
        cwd: context.checkoutRoot,
        environment: androidEnv(this.#options.environment?.() ?? {}, this.#sdk),
        timeoutMs,
        ...(outputRetention === undefined ? {} : { outputRetention }),
      },
      combined,
    );
    this.#commands.add(command);
    try {
      return await command;
    } finally {
      this.#commands.delete(command);
    }
  }

  #activate(
    request: AndroidEmulatorRequest,
    controller: AbortController,
    context: AndroidExecutionContext,
  ) {
    const progress: AndroidActionProgress = {
      actionId: request.actionId,
      correlationId: request.correlationId,
      authority: request.authority,
      kind: request.kind,
      state: "running",
      step: stepFor(request.kind),
      sequence: 1,
      updatedAt: this.#options.now() as AndroidActionProgress["updatedAt"],
    };
    const { promise: done, resolve: markDone } = Promise.withResolvers<void>();
    const active = { controller, progress, context, done, markDone };
    this.#active.set(String(request.actionId), active);
    return active;
  }

  #findCompleted(
    request: AndroidEmulatorRequest,
    context: AndroidExecutionContext,
  ): AndroidEmulatorEvidence | undefined {
    for (let index = this.#recent.length - 1; index >= 0; index -= 1) {
      const entry = this.#recent[index];
      if (entry === undefined || entry.evidence.outcome === "unauthorized") continue;
      if (String(entry.evidence.actionId) !== String(request.actionId)) continue;
      if (
        !androidContextMatches(entry.context, context) ||
        entry.fingerprint !== androidRequestFingerprint(request)
      ) {
        return deniedEvidence(
          request,
          "action-identity-conflict",
          this.#options.now(),
          this.#options.now(),
        );
      }
      return replayedFrom(entry.evidence);
    }
    return undefined;
  }

  #record(
    value: AndroidEmulatorEvidence,
    request: AndroidEmulatorRequest,
    context: AndroidExecutionContext,
  ): AndroidEmulatorEvidence {
    if (value.emulatorId !== undefined) {
      if (value.kind === "shutdown" && value.outcome === "succeeded")
        this.ownership.stopped(value.emulatorId);
      if (
        (value.requestedBy?.kind === "local-user" || value.requestedBy?.kind === "remote-device") &&
        (value.outcome === "succeeded" || value.outcome === "interrupted") &&
        (isAndroidEmulatorInputKind(value.kind) ||
          value.kind === "open-url" ||
          value.kind === "rotate")
      )
        this.ownership.personUsed(value.emulatorId);
    }
    this.#recent.push({
      evidence: value,
      context,
      fingerprint: androidRequestFingerprint(request),
    });
    if (this.#recent.length > MAX_RECENT) this.#recent.splice(0, this.#recent.length - MAX_RECENT);
    this.#sequence += 1;
    return value;
  }

  async #storeArtifact(
    reference: string,
    bytes: Uint8Array,
    context: AndroidExecutionContext,
  ): Promise<void> {
    await this.#options.writeArtifact(reference, bytes, context);
  }

  async #logged(
    request: AndroidEmulatorRequest,
    outcome: AndroidEmulatorEvidence["outcome"],
    startedAt: string,
    diagnostics: AndroidEmulatorEvidence["diagnostics"],
    cleanup: AndroidEmulatorEvidence["cleanup"],
  ): Promise<AndroidEmulatorEvidence> {
    const reference = `android-log-${request.actionId}`;
    await this.#options.writeArtifact(
      reference,
      new TextEncoder().encode(diagnostics.map((item) => item.message).join("\n") + "\n"),
      request,
    );
    return evidence(
      request,
      outcome,
      startedAt,
      this.#options.now(),
      diagnostics,
      [{ kind: "log", reference }],
      cleanup,
    );
  }

  async #fromProcess(
    request: AndroidEmulatorRequest,
    result: AndroidProcessResult,
    startedAt: string,
  ): Promise<AndroidEmulatorEvidence> {
    const message =
      text(result.stderr).trim() ||
      text(result.stdout).trim() ||
      `${request.kind} ${outcomeFor(result)}`;
    return await this.#logged(
      request,
      outcomeFor(result),
      startedAt,
      [{ severity: "note", message: message.slice(0, 2048) }],
      result.cleanupUncertain ? "uncertain" : "complete",
    );
  }

  async #unavailable(
    request: AndroidEmulatorRequest,
    startedAt: string,
    tool: string,
  ): Promise<AndroidEmulatorEvidence> {
    return await this.#logged(
      request,
      "unavailable",
      startedAt,
      [{ severity: "note", message: `${tool} is unavailable on this host.` }],
      "not-required",
    );
  }

  #serialOf(emulatorId: AndroidEmulatorRecord["emulatorId"]): string | undefined {
    return this.#emulators.find((candidate) => candidate.emulatorId === emulatorId)?.serial;
  }

  /** Stops the serial's serve-avd; one left running would outlive its emulator. */
  #releaseServeAvd(serial: string): void {
    const port = this.#options.serveAvd;
    if (port === undefined) return;
    void Promise.resolve()
      .then(() => port.release(serial))
      .catch(() => undefined);
  }

  #setState(
    emulatorId: AndroidEmulatorRecord["emulatorId"],
    state: AndroidEmulatorRecord["state"],
    clearSerial = false,
    serial?: string,
  ): void {
    if (clearSerial) {
      const lost = this.#serialOf(emulatorId);
      if (lost !== undefined) this.#releaseServeAvd(lost);
    }
    this.#emulators = this.#emulators.map((emulator) => {
      if (emulator.emulatorId !== emulatorId) return emulator;
      const next: AndroidEmulatorRecord = {
        emulatorId: emulator.emulatorId,
        name: emulator.name,
        state,
        ...(emulator.apiLevel === undefined ? {} : { apiLevel: emulator.apiLevel }),
      };
      if (clearSerial) return next;
      const resolved = serial ?? emulator.serial;
      return resolved === undefined ? next : { ...next, serial: resolved };
    });
    this.#options.observeEmulators?.(this.#emulators);
  }
}

const replayedEvidence = new WeakSet<object>();

function replayedFrom<Evidence extends object>(value: Evidence): Evidence {
  const replay = { ...value };
  replayedEvidence.add(replay);
  return replay;
}

export function isReplayedAndroidEvidence(value: object): boolean {
  return replayedEvidence.has(value);
}

function unavailableSdk(discoveredAt: string): AndroidSdkDiscovery {
  return decodeAndroidSdkDiscovery({
    sdkId: decodeAndroidSdkId("00000000-0000-4000-8000-000000000001"),
    available: false,
    discoveredAt,
  });
}

/**
 * Directories a confined toolchain command must read and write even though
 * they sit beneath the private-home deny: `~/.android` holds the AVD store,
 * the adb keys, and the emulator's lock and launch files, and a configured
 * `ANDROID_AVD_HOME` replaces where the AVDs themselves live. Without the
 * grant `emulator -list-avds` exits 0 with an empty list on a host that has
 * devices, so the pane reports none forever. AVDs are large, so people move
 * them to another disk and leave a link at `~/.android/avd`; a grant on the
 * folder that holds a link does not reach what it names, so its target is
 * granted too.
 */
export function androidToolchainStorePaths(
  environment: Readonly<Record<string, string | undefined>>,
  home: string = homedir(),
): ReadonlyArray<string> {
  const store = join(home, ".android");
  const paths = [store];
  const avdHome = environment.ANDROID_AVD_HOME;
  // An explicitly empty override is unset: an empty string is not an absolute
  // path, and forwarding it would make the confinement builder refuse every
  // Android command instead of just one override.
  if (avdHome !== undefined && avdHome !== "" && !paths.includes(avdHome)) paths.push(avdHome);
  const moved = movedAvdStore(store, home);
  if (moved !== undefined && !paths.includes(moved)) paths.push(moved);
  return paths;
}

/** Where a linked `~/.android/avd` leads, unless that is a folder holding the home itself. */
function movedAvdStore(store: string, home: string): string | undefined {
  try {
    const target = realpathSync(join(store, "avd"));
    const homeTarget = realpathSync(home);
    if (target === join(realpathSync(store), "avd")) return undefined;
    return target === homeTarget || homeTarget.startsWith(target === sep ? sep : `${target}${sep}`)
      ? undefined
      : target;
  } catch {
    // No store yet, or a link whose disk is not attached: nothing to add.
    return undefined;
  }
}

function androidEnv(
  env: Readonly<Record<string, string | undefined>>,
  sdk: AndroidSdkDiscovery,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const name of [
    "HOME",
    "TMPDIR",
    "TEMP",
    "TMP",
    "ANDROID_HOME",
    "ANDROID_SDK_ROOT",
    "ANDROID_AVD_HOME",
  ]) {
    const value = env[name];
    // Empty is unset: an empty path override is not usable toolchain state.
    if (value !== undefined && value !== "") next[name] = value;
  }
  if (sdk.sdkRoot !== undefined) {
    next.ANDROID_HOME = sdk.sdkRoot;
    next.ANDROID_SDK_ROOT = sdk.sdkRoot;
  }
  // Whichever adb client finds no server running forks the shared one, and that
  // server inherits this environment. With mDNS discovery on, adb 37's server
  // aborts about two seconds after it starts on macOS 27 (a Rust panic in its
  // mDNS network watcher), so every command restarted it, the emulator dropped
  // to `offline`, input took seconds to land, and a command whose server died
  // mid-flight exited 255 after the device had already acted. Octant reaches
  // emulators over adb's local transport and never uses wireless discovery.
  next.ADB_MDNS = "0";
  return next;
}

/**
 * Where an SDK lives when neither `ANDROID_HOME` nor `ANDROID_SDK_ROOT` says.
 * Android Studio installs under the home directory; the Homebrew
 * `android-commandlinetools` cask installs under the Homebrew prefix, and an
 * app launched from Finder never sees the shell profile that would export it.
 */
function defaultSdkHomes(): ReadonlyArray<string> {
  if (process.platform !== "darwin") return [join(homedir(), "Android", "Sdk")];
  return [
    join(homedir(), "Library", "Android", "sdk"),
    "/opt/homebrew/share/android-commandlinetools",
    "/usr/local/share/android-commandlinetools",
  ];
}

/**
 * Every emulator serial adb lists, whatever its state. A powering-off emulator
 * is listed as `offline` for as long as it takes to save its state, which was
 * over a minute when measured, and it is running until adb drops it.
 * An incomplete listing cannot prove a serial is gone.
 */
function parseAdbListedSerials(output: string): ReadonlyArray<string> | undefined {
  const [header, ...lines] = output.split(/\r?\n/);
  if (header?.trim() !== "List of devices attached" || !output.endsWith("\n")) return undefined;
  const serials: string[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const match =
      /^(\S+)\s+(?:device|offline|unauthorized|authorizing|bootloader|recovery|rescue|sideload|no permissions)(?:\s|$)/.exec(
        line.trim(),
      );
    if (!match?.[1]) return undefined;
    const serial = match[1];
    if (!serial.startsWith("emulator-")) continue;
    if (!/^emulator-[0-9]+$/.test(serial)) return undefined;
    serials.push(serial);
  }
  return serials;
}

function parseAdbDevices(output: string): ReadonlyArray<string> {
  const serials: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    const match = /^(emulator-[0-9]+)\s+device\b/.exec(line.trim());
    if (match?.[1] !== undefined) serials.push(match[1]);
  }
  return serials;
}

function inputArgv(
  adb: string,
  serial: string,
  request: AndroidEmulatorRequest,
): ReadonlyArray<string> | undefined {
  if (request.kind === "tap" && request.point !== undefined) {
    return [
      adb,
      "-s",
      serial,
      "shell",
      "input",
      "tap",
      String(Math.round(request.point.x)),
      String(Math.round(request.point.y)),
    ];
  }
  if (request.kind === "swipe" && request.point !== undefined && request.toPoint !== undefined) {
    return [
      adb,
      "-s",
      serial,
      "shell",
      "input",
      "swipe",
      String(Math.round(request.point.x)),
      String(Math.round(request.point.y)),
      String(Math.round(request.toPoint.x)),
      String(Math.round(request.toPoint.y)),
      String(request.durationMs ?? 300),
    ];
  }
  if (request.kind === "type-text" && request.text !== undefined) {
    return [adb, "-s", serial, "shell", "input", "text", adbText(request.text)];
  }
  if (request.kind === "key-press" && request.key !== undefined) {
    const keycode = androidKey(request.key);
    if (keycode === undefined) return undefined;
    return [adb, "-s", serial, "shell", "input", "keyevent", keycode];
  }
  return undefined;
}

function adbText(value: string): string {
  // adb joins argv into a command that the device shell parses again.
  // Quote the whole token so typed punctuation cannot become shell syntax.
  return `'${value.replaceAll(" ", "%s").replaceAll("'", "'\\''")}'`;
}

/**
 * One word for the device shell: adb joins argv into a command line the
 * device parses again, so the whole value is single-quoted.
 */
function deviceShellWord(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function reportsActivityError(result: AndroidProcessResult): boolean {
  return `${text(result.stdout)}\n${text(result.stderr)}`
    .split(/\r?\n/)
    .some((line) => line.trimStart().startsWith("Error:"));
}

function androidKey(key: string): string | undefined {
  const keys: Record<string, string> = {
    home: "KEYCODE_HOME",
    lock: "KEYCODE_POWER",
    "volume-up": "KEYCODE_VOLUME_UP",
    "volume-down": "KEYCODE_VOLUME_DOWN",
    return: "KEYCODE_ENTER",
    enter: "KEYCODE_ENTER",
    escape: "KEYCODE_BACK",
    back: "KEYCODE_BACK",
    space: "KEYCODE_SPACE",
    delete: "KEYCODE_DEL",
    left: "KEYCODE_DPAD_LEFT",
    right: "KEYCODE_DPAD_RIGHT",
    up: "KEYCODE_DPAD_UP",
    down: "KEYCODE_DPAD_DOWN",
  };
  return keys[key.toLowerCase()];
}

function stepFor(kind: AndroidEmulatorRequest["kind"]): AndroidActionProgress["step"] {
  if (kind === "boot") return "preparing-destination";
  if (
    kind === "screenshot" ||
    kind === "describe-ui" ||
    kind === "start-recording" ||
    kind === "stop-recording"
  ) {
    return "capturing-screen";
  }
  if (kind === "logs") return "collecting-logs";
  if (kind === "install") return "installing";
  if (kind === "launch") return "launching";
  if (isAndroidEmulatorInputKind(kind) || isAndroidEmulatorOpenInputKind(kind)) {
    return "injecting-input";
  }
  return "cleaning-up";
}

function succeeded(result: AndroidProcessResult): boolean {
  return result.termination === "exited" && result.exitCode === 0 && !result.cleanupUncertain;
}

/**
 * Whether an `adb shell` command exited without either side saying why. A
 * client that never reached the device names the reason (`adb: device
 * offline`, `device 'emulator-5554' not found`, `cannot connect to daemon`),
 * and a device-side failure prints its exception; when the server dies after
 * the command was handed to the device, the client exits 255 with only adb's
 * own `* daemon …` start notices on stderr.
 */
function lostServerMidCommand(result: AndroidProcessResult): boolean {
  // 255 is what the client returned when its server was aborted mid-command;
  // any other code is the device's own exit status and stays a failure.
  if (result.termination !== "exited" || result.exitCode !== 255) return false;
  if (result.cleanupUncertain) return false;
  return text(result.stderr)
    .split(/\r?\n/)
    .every((line) => line.trim() === "" || line.startsWith("* "));
}

function outcomeFor(result: AndroidProcessResult): AndroidEmulatorEvidence["outcome"] {
  if (result.cleanupUncertain) return "interrupted";
  if (result.termination === "cancelled") return "cancelled";
  if (result.termination === "timed-out") return "timed-out";
  if (result.termination === "unavailable") return "unavailable";
  if (result.exitCode === null) return "process-died";
  return result.exitCode === 0 ? "succeeded" : "failed";
}

function deniedEvidence(
  request: AndroidEmulatorRequest,
  reason: string,
  startedAt: string,
  completedAt: string,
): AndroidEmulatorEvidence {
  const outcome =
    reason === "invalid-destination" || reason.startsWith("destination-")
      ? "invalid-destination"
      : reason === "toolchain-unavailable"
        ? "unavailable"
        : "unauthorized";
  return evidence(
    request,
    outcome,
    startedAt,
    completedAt,
    [{ severity: "note", message: reason }],
    [],
    "not-required",
  );
}

function evidence(
  request: AndroidEmulatorRequest,
  outcome: AndroidEmulatorEvidence["outcome"],
  startedAt: string,
  completedAt: string,
  diagnostics: AndroidEmulatorEvidence["diagnostics"],
  artifacts: AndroidEmulatorEvidence["artifacts"],
  cleanup: AndroidEmulatorEvidence["cleanup"],
  truncated?: boolean,
): AndroidEmulatorEvidence {
  return decodeAndroidEmulatorEvidence({
    actionId: request.actionId,
    correlationId: request.correlationId,
    authority: request.authority,
    kind: request.kind,
    emulatorId: request.emulatorId,
    ...(request.requestedBy === undefined ? {} : { requestedBy: request.requestedBy }),
    outcome,
    diagnostics: diagnostics.slice(0, MAX_DIAGNOSTICS),
    artifacts,
    cleanup,
    ...(truncated === undefined ? {} : { truncated }),
    durationMs: Math.max(0, Date.parse(completedAt) - Date.parse(startedAt) || 0),
    completedAt,
  });
}

function firstLine(value: string): string {
  return (
    value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ""
  );
}

function logReadFailure(result: AndroidProcessResult): {
  readonly kind: "failed";
  readonly outcome: AndroidEmulatorEvidence["outcome"];
  readonly message: string;
} {
  const outcome = outcomeFor(result);
  const reason = firstLine(`${text(result.stderr)}\n${text(result.stdout)}`);
  return {
    kind: "failed",
    outcome: outcome === "succeeded" ? "failed" : outcome,
    message: `logs ${outcome}${reason === "" ? "" : `: ${reason}`}`.slice(0, 2048),
  };
}

/**
 * One element uiautomator reported on screen. Bounds and centre are in screen
 * pixels in the current rotation, the space `input tap` takes, so a centre can
 * be tapped as it is.
 */
export interface AndroidScreenElement {
  readonly text: string;
  readonly contentDesc: string;
  readonly resourceId: string;
  readonly className: string;
  readonly clickable: boolean;
  readonly enabled: boolean;
  readonly bounds: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
  };
  /** The middle of the part of the element that is on screen. */
  readonly center: { readonly x: number; readonly y: number };
}

/**
 * The elements of a uiautomator dump as one flat list, in document order.
 * Kept are elements with some part on screen that carry a label, an id, or a
 * click: the layout containers between them have none of those, and on a
 * typical screen they outnumber the elements an agent can name or tap.
 */
export function parseAndroidUiHierarchy(xml: string): ReadonlyArray<AndroidScreenElement> {
  const nodes: Array<Omit<AndroidScreenElement, "center"> & { readonly topLevel: boolean }> = [];
  let depth = 0;
  // Attribute values are quoted and may hold `>`, so a tag ends only at a `>`
  // outside quotes.
  const tags = /<node\b((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|<\/node\s*>/g;
  for (const tag of xml.matchAll(tags)) {
    const attributes = tag[1];
    if (attributes === undefined) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    const values = new Map<string, string>();
    for (const attribute of attributes.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const name = attribute[1];
      if (name !== undefined) values.set(name, xmlText(attribute[2] ?? attribute[3] ?? ""));
    }
    const bounds = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(values.get("bounds") ?? "");
    if (bounds !== null) {
      const secure = values.get("password") === "true";
      nodes.push({
        text: secure ? "" : (values.get("text") ?? ""),
        contentDesc: secure ? "" : (values.get("content-desc") ?? ""),
        resourceId: values.get("resource-id") ?? "",
        className: values.get("class") ?? "",
        clickable: values.get("clickable") === "true",
        enabled: values.get("enabled") !== "false",
        bounds: {
          left: Number(bounds[1]),
          top: Number(bounds[2]),
          right: Number(bounds[3]),
          bottom: Number(bounds[4]),
        },
        topLevel: depth === 0,
      });
    }
    if (tag[2] !== "/") depth += 1;
  }
  // The windows at the top of the dump span the screen, so together they are
  // its extent; anything outside it is scrolled away or off the display.
  const windows = nodes.filter((node) => node.topLevel);
  const screenRight = Math.max(0, ...windows.map((node) => node.bounds.right));
  const screenBottom = Math.max(0, ...windows.map((node) => node.bounds.bottom));
  const elements: AndroidScreenElement[] = [];
  for (const { topLevel: _topLevel, ...node } of nodes) {
    const left = Math.max(0, node.bounds.left);
    const top = Math.max(0, node.bounds.top);
    const right = Math.min(screenRight, node.bounds.right);
    const bottom = Math.min(screenBottom, node.bounds.bottom);
    if (right <= left || bottom <= top) continue;
    if (node.text === "" && node.contentDesc === "" && node.resourceId === "" && !node.clickable) {
      continue;
    }
    elements.push({
      ...node,
      center: { x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) },
    });
  }
  return elements;
}

function shortResourceId(id: string): string {
  return id.replace(/^[^:/]+:id\/(?=.)/, "");
}

export function describedAndroidElements(
  elements: ReadonlyArray<AndroidScreenElement>,
  redactDisplayText = false,
) {
  return describeDeviceScreen(
    elements.filter(
      (element) =>
        element.clickable ||
        element.text !== "" ||
        element.contentDesc !== "" ||
        element.className.endsWith("EditText"),
    ),
    describedElement,
    redactDisplayText,
  );
}

function describedElement(element: AndroidScreenElement, label: ScreenField): string {
  return [
    element.className.slice(element.className.lastIndexOf(".") + 1) || "View",
    ...(element.text === "" ? [] : [`text=${label(element.text)}`]),
    ...(element.contentDesc === "" ? [] : [`desc=${label(element.contentDesc)}`]),
    ...(element.resourceId === ""
      ? []
      : [`id=${label(shortResourceId(element.resourceId), "id")}`]),
    `center=(${element.center.x},${element.center.y})`,
    ...(element.clickable ? ["clickable"] : []),
    ...(element.enabled ? [] : ["disabled"]),
  ].join(" ");
}

/**
 * The one element a tap target names. A resource-id is the most specific
 * name an app gives an element, then its content description, then its text;
 * the first of those any element carries exactly decides, and a name more than
 * one element carries is refused rather than guessed at.
 */
export function matchAndroidElement(
  elements: ReadonlyArray<AndroidScreenElement>,
  target: string,
):
  | {
      readonly kind: "matched";
      readonly element: AndroidScreenElement;
      readonly by: "resource-id" | "content-desc" | "text";
    }
  | {
      readonly kind: "refused";
      readonly reason: "target-not-found" | "target-ambiguous";
      readonly matches: number;
      readonly message: string;
    } {
  const tiers = [
    ["resource-id", (element: AndroidScreenElement) => element.resourceId],
    ["content-desc", (element: AndroidScreenElement) => element.contentDesc],
    ["text", (element: AndroidScreenElement) => element.text],
  ] as const;
  for (const [by, name] of tiers) {
    const matches = elements.filter(
      (element) =>
        name(element) === target ||
        (by === "resource-id" && shortResourceId(element.resourceId) === target),
    );
    const [only] = matches;
    if (only === undefined) continue;
    if (matches.length === 1) return { kind: "matched", element: only, by };
    return {
      kind: "refused",
      reason: "target-ambiguous",
      matches: matches.length,
      message: `target-ambiguous: ${matches.length} elements on screen have ${by} ${JSON.stringify(target)}; name one by an id only it has, or tap its point`,
    };
  }
  return {
    kind: "refused",
    reason: "target-not-found",
    matches: 0,
    message: `target-not-found: no element on screen has the resource-id, content-desc, or text ${JSON.stringify(target)} (0 matches); describe-ui lists what is there`,
  };
}

function xmlText(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos);/gi, (whole, entity: string) => {
    const name = entity.toLowerCase();
    if (name === "amp") return "&";
    if (name === "lt") return "<";
    if (name === "gt") return ">";
    if (name === "quot") return '"';
    if (name === "apos") return "'";
    const code = name.startsWith("#x") ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : whole;
  });
}

async function confinedCheckoutFile(
  checkoutRoot: string,
  relativePath: string,
  realpath: (path: string) => Promise<string>,
): Promise<string> {
  if (isAbsolute(relativePath)) throw new Error("absolute path denied");
  const canonicalRoot = await realpath(checkoutRoot);
  const candidate = await realpath(resolve(canonicalRoot, relativePath));
  const fromRoot = relative(canonicalRoot, candidate);
  if (fromRoot === ".." || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
    throw new Error("path outside checkout");
  }
  return candidate;
}

function text(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function pngSize(
  bytes: Uint8Array,
): { readonly width: number; readonly height: number } | undefined {
  if (bytes.byteLength < 24) return undefined;
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
    return undefined;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function lengthPrefixed(frame: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + frame.byteLength);
  new DataView(out.buffer).setUint32(0, frame.byteLength);
  out.set(frame, 4);
  return out;
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolveSleep) => {
    if (signal.aborted) {
      resolveSleep();
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolveSleep();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}

function androidContextMatches(
  left: AndroidExecutionContext,
  right: AndroidExecutionContext,
): boolean {
  return (
    sameToolActionAuthority(left.authority, right.authority) &&
    String(left.threadId) === String(right.threadId) &&
    String(left.checkoutId) === String(right.checkoutId)
  );
}

function androidRequestFingerprint(request: AndroidEmulatorRequest): string {
  return createHash("sha256")
    .update(JSON.stringify(decodeAndroidEmulatorRequest(request)))
    .digest("hex");
}

type ServeAvdCommand =
  | { readonly kind: "direct"; readonly body: Readonly<Record<string, unknown>> }
  | {
      readonly kind: "point";
      readonly build: (screen: {
        readonly width: number;
        readonly height: number;
      }) => Readonly<Record<string, unknown>> | undefined;
    };

/** Keys serve-avd names directly. Anything else stays on one adb keyevent. */
function serveAvdCommand(request: AndroidEmulatorRequest): ServeAvdCommand | undefined {
  if (request.kind === "tap" && request.point !== undefined) {
    const point = request.point;
    return {
      kind: "point",
      build: (screen) => {
        const at = screenFraction(point, screen);
        return at === undefined ? undefined : { action: "tap", x: at.x, y: at.y };
      },
    };
  }
  if (request.kind === "swipe" && request.point !== undefined && request.toPoint !== undefined) {
    const from = request.point;
    const to = request.toPoint;
    const durationMs = request.durationMs ?? 300;
    return {
      kind: "point",
      build: (screen) => {
        const start = screenFraction(from, screen);
        const end = screenFraction(to, screen);
        if (start === undefined || end === undefined) return undefined;
        return {
          action: "swipe",
          x1: start.x,
          y1: start.y,
          x2: end.x,
          y2: end.y,
          durationMs,
        };
      },
    };
  }
  if (request.kind === "type-text" && request.text !== undefined) {
    return { kind: "direct", body: { action: "text", text: request.text } };
  }
  if (request.kind === "key-press" && request.key !== undefined) {
    const name = request.key.toLowerCase();
    if (name === "home") return { kind: "direct", body: { action: "button", button: "home" } };
    if (name === "back" || name === "escape") {
      return { kind: "direct", body: { action: "button", button: "back" } };
    }
    if (name === "lock") return { kind: "direct", body: { action: "button", button: "power" } };
    if (name === "volume-up" || name === "volume-down") {
      return { kind: "direct", body: { action: "button", button: name } };
    }
    if (name === "enter" || name === "return") {
      return { kind: "direct", body: { action: "key", code: "Enter" } };
    }
  }
  return undefined;
}

/** Aborts the stream request if headers do not arrive. The body keeps the parent signal. */
function headerDeadline(
  parent: AbortSignal,
  timeoutMs: number,
): { readonly signal: AbortSignal; stop: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParent = () => controller.abort();
  if (parent.aborted) controller.abort();
  else parent.addEventListener("abort", onParent, { once: true });
  return {
    signal: controller.signal,
    stop: () => clearTimeout(timer),
  };
}

function screenFraction(
  point: { readonly x: number; readonly y: number },
  screen: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number } | undefined {
  if (screen.width <= 0 || screen.height <= 0) return undefined;
  return { x: point.x / screen.width, y: point.y / screen.height };
}

async function readServeAvdScreen(
  fetchImpl: typeof fetch,
  attachment: ServeAvdAttachment,
  serial: string,
  signal: AbortSignal,
): Promise<{ readonly width: number; readonly height: number } | undefined> {
  let response: Response;
  try {
    response = await fetchImpl(`${attachment.origin}/helper/${encodeURIComponent(serial)}/config`, {
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.any([signal, AbortSignal.timeout(STREAM_CONFIG_MS)]),
    });
  } catch {
    return undefined;
  }
  if (!response.ok) return undefined;
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return undefined;
  }
  if (!isRecord(body) || typeof body.width !== "number" || typeof body.height !== "number") {
    return undefined;
  }
  if (!Number.isFinite(body.width) || !Number.isFinite(body.height)) return undefined;
  if (body.width <= 0 || body.height <= 0 || body.width > 20_000 || body.height > 20_000) {
    return undefined;
  }
  return { width: body.width, height: body.height };
}

type ReadChunk = { readonly done: false; readonly value: Uint8Array } | { readonly done: true };

async function readFirstFrames(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<{ readonly frames: readonly Uint8Array[]; readonly rest: Uint8Array } | undefined> {
  let rest: Uint8Array = new Uint8Array();
  const deadline = Date.now() + timeoutMs;
  while (!signal.aborted && Date.now() < deadline) {
    const chunk = await readChunk(reader, deadline - Date.now(), signal);
    if (chunk === undefined || chunk.done) return undefined;
    const taken = takeMultipartImageFrames(concatBytes(rest, chunk.value));
    rest = taken.rest;
    if (taken.frames.length > 0) return { frames: taken.frames, rest };
  }
  return undefined;
}

function readChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<ReadChunk | undefined> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: ReadChunk | undefined) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      resolve(value);
    };
    const onAbort = () => finish(undefined);
    const timer = setTimeout(() => finish(undefined), Math.max(0, timeoutMs));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    reader.read().then(
      (result) => {
        if (result.done) finish({ done: true });
        else finish({ done: false, value: result.value });
      },
      () => finish(undefined),
    );
  });
}

function concatBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  if (left.byteLength === 0) return right;
  const out = new Uint8Array(left.byteLength + right.byteLength);
  out.set(left, 0);
  out.set(right, left.byteLength);
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
