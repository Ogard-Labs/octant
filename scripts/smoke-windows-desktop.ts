import { spawn, execFile, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFile, mkdir } from "node:fs/promises";
import { resolve, join, win32 } from "node:path";
import { promisify } from "node:util";
import {
  loadWindowsHostProfileNative,
  attachWindowsHostRuntimeOwner,
  KEYCHAIN_SERVICE_FAMILY_ENVIRONMENT,
} from "@octant/host-runtime";
import {
  resolveWindowsDesktopHost,
  attachWindowsDesktopHost,
} from "../apps/desktop/src/windowsDesktopHost";

const [packageArgument, phase, outputArgument, nightlyArgument] = process.argv.slice(2);
if (
  process.platform !== "win32" ||
  !packageArgument ||
  !outputArgument ||
  (phase !== "owned" &&
    phase !== "attached" &&
    phase !== "background" &&
    phase !== "nightly" &&
    phase !== "nightly-cold" &&
    phase !== "host-only-control") ||
  ((phase === "nightly" || phase === "nightly-cold") && !nightlyArgument)
)
  throw Error("Use the isolated native Windows desktop fixture.");
const directory = resolve(packageArgument),
  output = resolve(outputArgument);
const executable = join(directory, "Octant.exe");
const nightlyExecutable =
  nightlyArgument === undefined ? undefined : join(resolve(nightlyArgument), "Octant Nightly.exe");
const native = loadWindowsHostProfileNative(
  join(directory, "resources/native/octant-windows-host-owner.node"),
);
if (native === undefined) throw Error("The packaged native profile binding is unavailable.");
const host = resolveWindowsDesktopHost({ native, profile: "octant", env: {} });
await mkdir(output, { recursive: true });
await writeFile(join(output, "scope.json"), JSON.stringify({ scope: host.paths.profileId }));
const children = new Set<ChildProcess>();
const births = new WeakMap<ChildProcess, string>();
const executables = new WeakMap<ChildProcess, string>();
const diagnostics = new Map<ChildProcess, { readonly role: string; readonly read: () => string }>();
const checks: string[] = [];
const run = promisify(execFile);
const begin = Date.now();
// One phase's whole budget. The owned-job launcher that runs this script
// (scripts/windows-host-owner/reader.cpp) ends the job 90 seconds after it
// starts, so every wait also stops here: the 15 seconds left over are for the
// failure evidence below and the exit. Keep the two numbers together.
//
// The budget was 34 seconds under a 40-second launcher while a healthy owned
// phase already took 19 to 21 seconds on the hosted runner. Four runs on
// unrelated changes then failed in one day, each at the first start of the
// packaged app, with the script reporting at most 23 to 31 seconds after its
// step began: host readiness at its 18-second limit twice, and the rendered
// welcome window at its 12-second limit twice. Each change passed when run
// again.
const PROOF_BUDGET_MS = 75000;
// A first start of the packaged app: the host until it publishes readiness,
// and a window until it has rendered. A window probe that outlasts its own 8
// seconds counts as nothing observed, so 12 seconds held at most two looks.
const HOST_READY_LIMIT_MS = 40000;
const RENDERED_WINDOW_LIMIT_MS = 30000;
// One answer from the native process probe that is asked once rather than
// polled. Its fixed 8 seconds was the only limit in the cold phase that did
// not leave room for a slow runner: three host-only identity probes were
// killed with nothing on stdout in one day, each on a runner whose Nightly
// phase took 28 to 29 seconds where 23 of 24 passing runs took 17 to 23, and
// each with more than 50 seconds of the phase budget still unused.
const NATIVE_PROBE_LIMIT_MS = 20000;
function check(value: boolean, name: string) {
  if (!value) throw Error(`Windows desktop proof failed: ${name}`);
  checks.push(name);
}
async function until(
  name: string,
  predicate: () => Promise<boolean>,
  limit = RENDERED_WINDOW_LIMIT_MS,
) {
  const end = Math.min(begin + PROOF_BUDGET_MS, Date.now() + limit);
  do {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 100));
  } while (Date.now() < end);
  throw Error(`Windows desktop proof timed out: ${name}`);
}
function launch(
  server = false,
  seed?: string,
  target = executable,
  controlEnvironment?: Readonly<Record<string, string>>,
  desktopArgs: string[] = [],
) {
  const env = { ...(controlEnvironment ?? process.env) };
  if (controlEnvironment === undefined)
    for (const key of [
      "ELECTRON_RUN_AS_NODE",
      "OCTANT_DATA_DIR",
      "OCTANT_LOGS_DIR",
      "OCTANT_CREDENTIAL_BROKER_URL",
      "OCTANT_CREDENTIAL_BROKER_TOKEN",
      "OCTANT_DESKTOP_BRIDGE_SECRET",
      "OCTANT_DESKTOP_PARENT_WATCH",
      KEYCHAIN_SERVICE_FAMILY_ENVIRONMENT,
    ])
      delete env[key];
  if (server)
    Object.assign(env, {
      ELECTRON_RUN_AS_NODE: "1",
      OCTANT_PACKAGED_RUNTIME: "1",
      OCTANT_HOST_SERVICE_MODE: "foreground",
      OCTANT_DESKTOP_BRIDGE_SECRET: seed,
      [KEYCHAIN_SERVICE_FAMILY_ENVIRONMENT]: "octant",
    });
  const child = spawn(
    target,
    server
      ? [join(directory, "resources/app/apps/server/dist/main.mjs")]
      : controlEnvironment === undefined
        ? desktopArgs
        : ["--octant-host-only"],
    {
      env,
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: server,
      ...(controlEnvironment === undefined
        ? {}
        : { detached: true, cwd: win32.toNamespacedPath(directory) }),
    },
  );
  children.add(child);
  executables.set(child, target);
  let diagnostic = "";
  diagnostics.set(child, { role: server ? "server" : "desktop", read: () => diagnostic });
  child.stderr?.on("data", (bytes: Buffer) => {
    diagnostic = (diagnostic + bytes.toString()).slice(-8192);
  });
  child.once("error", () => {
    diagnostic = "The exact owned process did not start.";
  });
  child.once("close", () => {
    children.delete(child);
    void writeFile(
      join(output, `${phase}-${server ? "server" : "desktop"}-${child.pid}.txt`),
      diagnostic.replace(/[A-Za-z0-9_-]{32,}/g, "[redacted]"),
    );
  });
  return child;
}
async function window(
  child: ChildProcess,
  close = false,
  requireRendered = false,
  expectHidden = false,
) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return false;
  if (close && !births.has(child))
    throw Error("An unobserved process cannot receive native close.");
  // A hosted runner's first PowerShell start can outlast the probe's own
  // limit: the probe was then killed with nothing on stdout, twice in one
  // hour on unrelated changes. An observation that never answered observed
  // nothing, so the caller's poll asks again inside its own deadline. A close
  // is sent once and is never retried here.
  const result = await run(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-File",
      resolve(import.meta.dirname, "windows-desktop-window.ps1"),
      "-OwnedPid",
      String(child.pid),
      "-Executable",
      executables.get(child) ?? executable,
      "-ExpectedBirth",
      births.get(child) ?? "",
      "-CapturePath",
      join(output, `${phase}-window.png`),
      "-Mode",
      close ? "close" : "observe",
    ],
    { timeout: 8000, maxBuffer: 8192 },
  ).catch((error: unknown) => {
    if (!close && typeof error === "object" && error !== null && "killed" in error && error.killed)
      return undefined;
    throw error;
  });
  if (result === undefined) return false;
  const value: unknown = JSON.parse(result.stdout);
  if (
    typeof value !== "object" ||
    value === null ||
    !("birth" in value) ||
    typeof value.birth !== "string" ||
    !/^\d{16,20}$/.test(value.birth)
  )
    throw Error("The native process birth was not observed.");
  births.set(child, value.birth);
  if (expectHidden) return "visibleOwnedWindow" in value && value.visibleOwnedWindow === false;
  return (
    "visibleOwnedWindow" in value &&
    value.visibleOwnedWindow === true &&
    (!requireRendered || ("renderedWelcome" in value && value.renderedWelcome === true))
  );
}
function nativeProbeLimit() {
  const limit = Math.min(NATIVE_PROBE_LIMIT_MS, begin + PROOF_BUDGET_MS - Date.now());
  if (limit <= 0) throw Error("The native process probe has no proof budget left.");
  return limit;
}
// Turns a failed one-shot probe into an error that names how far it got. Only
// the probe's own stage lines are kept from its stderr.
function nativeProbeFailure(name: string, limit: number, error: unknown) {
  const killed = typeof error === "object" && error !== null && "killed" in error && error.killed;
  const stderr =
    typeof error === "object" && error !== null && "stderr" in error ? String(error.stderr) : "";
  const stages = stderr
    .split(/\r?\n/)
    .filter((line) => /^octant-stage [a-z-]+ \d+$/.test(line))
    .join(", ");
  return Error(
    `${name} ${killed ? `did not answer within ${limit} ms` : "was refused"} (${stages || "no stage reached"}).`,
    { cause: error },
  );
}
async function observeColdHostWindow(nightly: ChildProcess) {
  const birth = births.get(nightly);
  const remaining = Math.min(8000, begin + PROOF_BUDGET_MS - Date.now());
  if (!nightly.pid || !birth || !nightlyExecutable || remaining <= 0)
    throw Error("The exact cold-launch parent is unavailable.");
  const result = await run(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-File",
      resolve(import.meta.dirname, "windows-desktop-window.ps1"),
      "-Mode",
      "child-observe",
      "-OwnedPid",
      String(nightly.pid),
      "-Executable",
      nightlyExecutable,
      "-ExpectedBirth",
      birth,
      "-ChildExecutable",
      executable,
      "-CapturePath",
      join(output, `${phase}-host-window.png`),
    ],
    { timeout: remaining, maxBuffer: 4096 },
  );
  const value: unknown = JSON.parse(result.stdout);
  if (typeof value !== "object" || value === null || !("childObserved" in value))
    throw Error("The cold host observation was refused.");
  const observation =
    value.childObserved === false
      ? { childObserved: false }
      : value.childObserved === true &&
          "visibleOwnedWindow" in value &&
          typeof value.visibleOwnedWindow === "boolean"
        ? { childObserved: true, visibleOwnedWindow: value.visibleOwnedWindow }
        : undefined;
  if (observation === undefined) throw Error("The cold host observation was refused.");
  await writeFile(join(output, `${phase}-host-window.json`), JSON.stringify(observation));
}
async function joined(child: ChildProcess) {
  await until(
    "owned process exit",
    async () => child.exitCode !== null || child.signalCode !== null,
    8000,
  );
  check(child.exitCode === 0, "the exact owned root exited normally");
}
async function ready(control?: ChildProcess) {
  await until(
    "native storage-ready projection",
    async () => {
      if (control !== undefined && (control.exitCode !== null || control.signalCode !== null))
        throw Error(`The direct host-only control exited before readiness (${control.exitCode}).`);
      return (await host.startup.readHostInfo()) !== undefined;
    },
    HOST_READY_LIMIT_MS,
  );
  const attachment = await attachWindowsDesktopHost(host);
  if (attachment === undefined) throw Error("The actual native owner was absent after readiness.");
  return attachment;
}
async function hostOnlyControlEnvironment(): Promise<Readonly<Record<string, string>>> {
  const result = await run(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "[Console]::WriteLine((@{ profile=[Environment]::GetFolderPath('UserProfile'); local=[Environment]::GetFolderPath('LocalApplicationData'); roaming=[Environment]::GetFolderPath('ApplicationData'); windows=[Environment]::GetFolderPath('Windows') } | ConvertTo-Json -Compress))",
    ],
    { timeout: 4000, maxBuffer: 4096 },
  );
  const value: unknown = JSON.parse(result.stdout);
  const knownFolder = (path: unknown): path is string =>
    typeof path === "string" &&
    path.length < 32768 &&
    !path.includes("\0") &&
    win32.isAbsolute(path);
  if (
    typeof value !== "object" ||
    value === null ||
    !("profile" in value) ||
    !knownFolder(value.profile) ||
    !("local" in value) ||
    !knownFolder(value.local) ||
    !("roaming" in value) ||
    !knownFolder(value.roaming) ||
    !("windows" in value) ||
    !knownFolder(value.windows)
  )
    throw Error("The native known-folder control environment is unavailable.");
  return {
    APPDATA: value.roaming,
    LOCALAPPDATA: value.local,
    [KEYCHAIN_SERVICE_FAMILY_ENVIRONMENT]: "octant",
    PATH: `${value.windows}\\System32;${value.windows}`,
    SystemRoot: value.windows,
    TEMP: win32.join(value.local, "Temp"),
    TMP: win32.join(value.local, "Temp"),
    USERPROFILE: value.profile,
    WINDIR: value.windows,
  };
}
async function verifyHostOnlyDiagnosticPipe(environment: Readonly<Record<string, string>>) {
  const deadline = Math.min(begin + PROOF_BUDGET_MS, Date.now() + 2000);
  const marker = "octant-host-only-diagnostic-pipe\n";
  let probe: ChildProcess;
  try {
    if (Date.now() >= deadline) throw Error("The diagnostic control deadline expired.");
    probe = spawn(
      win32.toNamespacedPath(executable),
      ["-e", "process.stderr.write('octant-host-only-diagnostic-pipe\\n')"],
      {
        env: { ...environment, ELECTRON_RUN_AS_NODE: "1" },
        detached: true,
        cwd: win32.toNamespacedPath(directory),
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
  } catch {
    await writeFile(
      join(output, `${phase}-transport.json`),
      JSON.stringify({ diagnosticControl: true, status: "diagnostic-transport-unavailable" }),
    );
    throw Error("The isolated diagnostic transport is unavailable.");
  }
  children.add(probe);
  let closed = false;
  let exited = false;
  let failed = false;
  let observed = "";
  probe.stderr?.on("data", (bytes: Buffer) => {
    observed = (observed + bytes.toString()).slice(0, 128);
  });
  probe.once("error", () => {
    failed = true;
  });
  probe.once("exit", () => {
    exited = true;
  });
  const completion = new Promise<void>((resolve) => {
    probe.once("close", () => {
      closed = true;
      children.delete(probe);
      resolve();
    });
  });
  const waitForClose = async (limit: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        completion,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, Math.max(0, limit - Date.now()));
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  await waitForClose(deadline - 500);
  if (
    !closed ||
    !exited ||
    failed ||
    probe.exitCode !== 0 ||
    probe.signalCode !== null ||
    observed !== marker ||
    Date.now() > deadline
  ) {
    if (!closed) {
      try {
        probe.kill();
      } catch {
        // The existing owned job must still join it before profile cleanup.
      }
      await waitForClose(deadline);
    }
    await writeFile(
      join(output, `${phase}-transport.json`),
      JSON.stringify({
        diagnosticControl: true,
        status: "diagnostic-transport-unavailable",
        witnessJoined: closed && exited,
      }),
    );
    throw Error("The isolated diagnostic transport is unavailable.");
  }
  await writeFile(
    join(output, `${phase}-transport.json`),
    JSON.stringify({ diagnosticControl: true, status: "ready", witnessJoined: true }),
  );
}
function launcherObservation(details: Readonly<Record<string, unknown>> | undefined) {
  return {
    status: details?.status === "recorded" ? "recorded" : "refused",
    ...(typeof details?.reason === "string" && /^[a-z-]{1,64}$/.test(details.reason)
      ? { reason: details.reason }
      : {}),
    ...(typeof details?.elapsedMs === "number" &&
    Number.isSafeInteger(details.elapsedMs) &&
    details.elapsedMs >= 0
      ? { elapsedMs: details.elapsedMs }
      : {}),
    ...(typeof details?.scannedEntries === "number" &&
    Number.isSafeInteger(details.scannedEntries) &&
    details.scannedEntries >= 0
      ? { scannedEntries: details.scannedEntries }
      : {}),
  };
}
async function launcherRecord() {
  const details = (await host.startup.logs.read({ limit: 20 })).entries
    .filter((entry) => entry.event === "desktop.launcher.record")
    .at(-1)?.details;
  const receipt = launcherObservation(details);
  await writeFile(join(output, `${phase}-launcher.json`), JSON.stringify(receipt));
  console.log(JSON.stringify({ launcherRecord: receipt }));
  check(
    receipt.status === "recorded",
    "the actual desktop owner recorded its validated native launcher",
  );
}
async function coldHostIdentity(nightly: ChildProcess) {
  const found = await attachWindowsHostRuntimeOwner({
    native: host.native,
    scope: host.paths.profileId,
    hostId: host.paths.profileId,
    wireVersion: "1",
  });
  const parentBirth = births.get(nightly);
  if (
    found.status !== "attached" ||
    !/^win32:[0-9a-f]{16}$/.test(found.attachment.owner.processStart) ||
    !nightly.pid ||
    !parentBirth ||
    !nightlyExecutable
  )
    throw Error("The cold native owner could not be observed.");
  const owner = found.attachment.owner;
  const limit = nativeProbeLimit();
  const result = await run(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-File",
      resolve(import.meta.dirname, "windows-desktop-window.ps1"),
      "-Mode",
      "host-only",
      "-OwnedPid",
      String(owner.pid),
      "-Executable",
      executable,
      "-ExpectedBirth",
      BigInt(`0x${owner.processStart.slice(6)}`).toString(),
      "-ParentPid",
      String(nightly.pid),
      "-ParentExecutable",
      nightlyExecutable,
      "-ParentBirth",
      parentBirth,
    ],
    { timeout: limit, maxBuffer: 8192 },
  ).catch((error: unknown) => {
    throw nativeProbeFailure("The exact cold host process observation", limit, error);
  });
  const value: unknown = JSON.parse(result.stdout);
  if (
    typeof value !== "object" ||
    value === null ||
    !("hostOnly" in value) ||
    value.hostOnly !== true ||
    !("pid" in value) ||
    typeof value.pid !== "number" ||
    !Number.isSafeInteger(value.pid) ||
    value.pid <= 0 ||
    !("birth" in value) ||
    typeof value.birth !== "string" ||
    !/^\d{16,20}$/.test(value.birth)
  )
    throw Error("The exact cold host process was not observed.");
  return { pid: value.pid, birth: value.birth };
}
async function coldHostExited(owner: { readonly pid: number; readonly birth: string }) {
  const limit = nativeProbeLimit();
  const result = await run(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-File",
      resolve(import.meta.dirname, "windows-desktop-window.ps1"),
      "-Mode",
      "exited",
      "-OwnedPid",
      String(owner.pid),
      "-Executable",
      executable,
      "-ExpectedBirth",
      owner.birth,
    ],
    { timeout: limit, maxBuffer: 8192 },
  ).catch((error: unknown) => {
    throw nativeProbeFailure("The exact cold host exit observation", limit, error);
  });
  const value: unknown = JSON.parse(result.stdout);
  return (
    typeof value === "object" &&
    value !== null &&
    "originalExited" in value &&
    value.originalExited === true
  );
}
async function stopped(url: string) {
  await until(
    "native projections cleared",
    async () =>
      (await host.startup.readHostInfo()) === undefined &&
      (await host.startup.readBridgeSecret()) === undefined,
    4000,
  );
  // Host shutdown clears projections before it closes the broker and releases
  // the native owner. A cold-launched host is not joined through the client
  // tree, so package run 42586256278 checked once inside that window.
  await until(
    "native discovery confirms the owner stopped",
    async () =>
      (
        await attachWindowsHostRuntimeOwner({
          native: host.native,
          scope: host.paths.profileId,
          hostId: host.paths.profileId,
          wireVersion: "1",
        })
      ).status === "missing",
    4000,
  );
  check(true, "native discovery confirms the owner stopped");
  const listening = await fetch(new URL("/health", url), { signal: AbortSignal.timeout(500) })
    .then(() => true)
    .catch(() => false);
  check(!listening, "the owned server health listener is closed");
}
try {
  if (phase === "owned") {
    const app = launch();
    const first = await ready();
    await until("normal rendered welcome window", () => window(app, false, true));
    check(true, "the normal package opened its owned native window with visible welcome content");
    const receipt = await host.startup.readHostInfo();
    check(
      receipt?.hostId === host.paths.profileId && receipt.serviceMode === "desktop",
      "the desktop child uses the actual native profile and desktop role",
    );
    const duplicate = launch();
    await joined(duplicate);
    check(
      (await host.startup.readHostInfo())?.instanceId === first.probe.instanceId,
      "a second launch retains one actual native server generation",
    );
    check(await window(app), "the settled owned desktop window was freshly captured");
    check(
      await window(app, true),
      "normal owned window close was posted without focus or input injection",
    );
    await joined(app);
    await stopped(first.probe.url);
  } else if (phase === "background") {
    const app = launch(false, undefined, executable, undefined, [
      "--octant-host-only",
      "--octant-background-service",
    ]);
    const first = await ready(app);
    await until("ready host without a visible window", () => window(app, false, false, true));
    await joined(launch());
    await until("reopened host window", () => window(app, false, true));
    check(await window(app, true), "the reopened window accepted close");
    await until("host with its last window closed", () => window(app, false, false, true));
    check(
      (await attachWindowsDesktopHost(host))?.probe.instanceId === first.probe.instanceId,
      "opening and closing the window preserves the login host generation",
    );
  } else if (phase === "attached") {
    const seed = randomBytes(32).toString("base64url");
    const server = launch(true, seed);
    const first = await ready();
    check(first.bridgeSecret === seed, "the actual foreground child publishes its own launch seed");
    const app = launch();
    await until("attached rendered welcome window", () => window(app, false, true));
    const attached = await attachWindowsDesktopHost(host);
    check(
      attached?.probe.instanceId === first.probe.instanceId && attached.bridgeSecret === seed,
      "desktop attachment preserves the native foreground owner and projection generation",
    );
    check(await window(app, true), "the attached desktop closes through its own native window");
    await joined(app);
    check(
      server.exitCode === null &&
        (await attachWindowsDesktopHost(host))?.probe.instanceId === first.probe.instanceId,
      "closing an attached desktop leaves its independently managed host running",
    );
    const owner = await attachWindowsHostRuntimeOwner({
      native,
      scope: host.paths.profileId,
      hostId: host.paths.profileId,
      wireVersion: "1",
    });
    if (owner.status !== "attached") throw Error("The actual foreground owner is unavailable.");
    check(
      await owner.attachment.requestStop(),
      "authenticated native control accepts an explicit owner stop",
    );
    await joined(server);
    await stopped(first.probe.url);
  } else if (phase === "nightly") {
    if (nightlyExecutable === undefined) throw Error("The normal Nightly package is required.");
    const stable = launch();
    const first = await ready();
    await until("Stable rendered welcome window", () => window(stable, false, true));
    await launcherRecord();
    const nightly = launch(false, undefined, nightlyExecutable);
    await until("Nightly rendered welcome window", () => window(nightly, false, true));
    check(
      true,
      "the normal Nightly package rendered welcome content through its native window lease",
    );
    check(
      (await attachWindowsDesktopHost(host))?.probe.instanceId === first.probe.instanceId,
      "Nightly shares Stable's exact native host generation",
    );
    check(await window(nightly, true), "the actual Nightly native window accepted close");
    await joined(nightly);
    check(
      (await attachWindowsDesktopHost(host))?.probe.instanceId === first.probe.instanceId,
      "closing Nightly preserves Stable's running native host",
    );
    check(await window(stable, true), "Stable closes after its Nightly client exits");
    await joined(stable);
    await stopped(first.probe.url);
  } else if (phase === "nightly-cold") {
    if (nightlyExecutable === undefined) throw Error("The normal Nightly package is required.");
    const absent = await attachWindowsHostRuntimeOwner({
      native,
      scope: host.paths.profileId,
      hostId: host.paths.profileId,
      wireVersion: "1",
    });
    check(absent.status === "missing", "the cold launch starts without a native host owner");
    const nightly = launch(false, undefined, nightlyExecutable);
    const first = await ready();
    await until("cold Nightly rendered welcome window", () => window(nightly, false, true));
    const cold = await coldHostIdentity(nightly);
    check(true, "Nightly launched the exact Stable host without an ordinary Stable window");
    await launcherRecord();
    check(await window(nightly, true), "the cold-started Nightly window closes normally");
    await joined(nightly);
    // Joining the Nightly client does not join its separately launched host.
    // Wait for that exact host to exit before reading projections: Windows
    // can refuse opening a file while shutdown has marked it for deletion.
    await until(
      "the exact cold-launched Stable process exited",
      () => coldHostExited(cold),
      NATIVE_PROBE_LIMIT_MS,
    );
    check(true, "the cold-launched Stable process exited before owned job cleanup");
    await stopped(first.probe.url);
  } else {
    const environment = await hostOnlyControlEnvironment();
    await verifyHostOnlyDiagnosticPipe(environment);
    const control = launch(false, undefined, win32.toNamespacedPath(executable), environment);
    await ready(control);
    check(true, "the separate direct host-only diagnostic control reached native readiness");
  }
  const receipt = {
    phase,
    ...(phase === "host-only-control" ? { diagnosticControl: true } : {}),
    checks,
    normalPackagedDesktop: true,
    nativeMetadataPreparedByFixture: true,
    personalAccountsUsed: false,
    workCodeEnabled: false,
  };
  await writeFile(join(output, `${phase}.json`), JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify(receipt));
} catch (error) {
  // Retain only known phase markers and bounded launcher measurements from
  // this attempt. The profile log itself can contain private host details.
  try {
    const events = (await host.startup.logs.read({ limit: 20 })).entries
      .filter((entry) => Date.parse(entry.timestamp) >= begin)
      .flatMap((entry) =>
        entry.event === "server.ready"
          ? [{ event: "server.ready" }]
          : entry.event === "desktop.launcher.record"
            ? [{ event: "desktop.launcher.record", ...launcherObservation(entry.details) }]
            : [],
      );
    await writeFile(join(output, `${phase}-host-phases.json`), JSON.stringify({ events }));
  } catch {
    await writeFile(
      join(output, `${phase}-host-phases.json`),
      JSON.stringify({ status: "unavailable" }),
    );
  }
  // Startup failures can leave a modal native error window before the server
  // publishes discovery. Observe it through the same exact PID/birth guard.
  for (const child of children) {
    if (diagnostics.get(child)?.role !== "desktop") continue;
    try {
      await window(child);
      if (phase === "nightly-cold" && executables.get(child) === nightlyExecutable) {
        try {
          await observeColdHostWindow(child);
        } catch {
          await writeFile(
            join(output, `${phase}-host-window.json`),
            JSON.stringify({ status: "unavailable" }),
          );
        }
      }
    } catch {
      await writeFile(
        join(output, `${phase}-window-refused.txt`),
        "The exact owned failure window could not be captured.",
      );
    }
  }
  throw error;
} finally {
  // The existing suspended owned-job launcher joins every descendant after
  // this controller exits, including cancellation or an unexpected failure.
  for (const [child, diagnostic] of diagnostics) {
    await writeFile(
      join(output, `${phase}-${diagnostic.role}-${child.pid}.txt`),
      diagnostic.read().replace(/[A-Za-z0-9_-]{32,}/g, "[redacted]"),
    );
  }
  for (const child of children) child.kill();
}
