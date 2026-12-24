// Observe a disposable, already-installed user service. Never install, enable,
// restart, repair or stop it here: doing so could hide a failed boot.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import {
  canonicalHeadlessArtifactManifestBytes,
  decodeOwnerReceipt,
  deriveHostRuntimeHostId,
  readHostInfoReceipt,
  requestHostRuntimeControl,
  resolveHostRuntimePaths,
  resolveInstallation,
  type HostRuntimePaths,
} from "@octant/host-runtime";
import { Schema } from "effect";
import { openReadOnlySqlite } from "../apps/server/src/persistence/sqlitePort";
import { checkLinuxPackage, linuxCommand, LinuxEvidenceMismatch } from "./headless-linux-package";
import { findNodeModulesAncestor, verifyDownloadedBuild } from "./verify-headless-build";

const phases = ["installed", "before-boot", "after-boot"] as const;
const Phase = Schema.Literals(phases);
const Target = Schema.Literals(["linux-x64", "linux-arm64"]);
const Version = Schema.String.check(
  Schema.isPattern(/^\d+\.\d+\.\d+(?:-(?:preview|candidate)\.\d{8}\.\d+)?$/),
);
const Digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const Positive = Schema.Int.check(Schema.isGreaterThan(0));
const Observation = Schema.Struct({
  mode: Schema.Literal("signed-linux-service"),
  phase: Phase,
  status: Schema.Literals(["recorded", "verified"]),
  reboot: Schema.Literals(["unavailable", "verified"]),
  target: Target,
  version: Version,
  ring: Schema.Literals(["stable", "candidate", "preview"]),
  manifest: Digest,
  glibc: Schema.String.check(Schema.isPattern(/^2\.\d+$/)),
  nativeFiles: Positive,
  host: Digest,
  boot: Digest,
  invocation: Digest,
  instance: Digest,
  sessions: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  restarts: Schema.Literal(0),
  operation: Schema.Literal("listener-status"),
  recordedAt: Schema.String,
  journal: Digest,
  rows: Positive,
  head: Positive,
});
export type Observation = typeof Observation.Type;

function requireMatch(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new LinuxEvidenceMismatch(reason);
}

function digest(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export function journalEvidence(events: readonly unknown[]) {
  const last = events.at(-1);
  requireMatch(
    typeof last === "object" &&
      last !== null &&
      "global_sequence" in last &&
      Schema.is(Positive)(last.global_sequence),
    "empty or incomplete journal",
  );
  return {
    rows: events.length,
    head: last.global_sequence,
    journal: digest(JSON.stringify(events)),
  };
}

/** Compare each historical prefix against today's rows, including payloads and sequence numbers. */
export function checkContinuity(records: readonly unknown[], events: readonly unknown[]): void {
  let prior: Observation | undefined;
  for (const [index, current] of records.entries()) {
    requireMatch(
      Schema.is(Observation)(current) &&
        current.phase === phases[index] &&
        current.status === (current.phase === "after-boot" ? "verified" : "recorded") &&
        current.reboot === (current.phase === "after-boot" ? "verified" : "unavailable") &&
        Number.isFinite(Date.parse(current.recordedAt)),
      "missing or invalid native observation",
    );
    requireMatch(
      index === 0 ? current.sessions > 0 : current.sessions === 0,
      "unexpected login sessions",
    );
    const prefix = journalEvidence(events.slice(0, current.rows));
    requireMatch(
      prefix.rows === current.rows &&
        prefix.head === current.head &&
        prefix.journal === current.journal,
      "journal history changed",
    );
    if (prior) {
      requireMatch(
        current.target === prior.target &&
          current.version === prior.version &&
          current.ring === prior.ring &&
          current.manifest === prior.manifest &&
          current.glibc === prior.glibc &&
          current.nativeFiles === prior.nativeFiles &&
          current.host === prior.host &&
          current.rows >= prior.rows &&
          Date.parse(current.recordedAt) > Date.parse(prior.recordedAt),
        "host, package or timeline changed",
      );
      const rebooted = current.phase === "after-boot";
      requireMatch(
        (current.boot !== prior.boot) === rebooted &&
          (current.instance !== prior.instance) === rebooted &&
          (current.invocation !== prior.invocation) === rebooted,
        rebooted ? "new boot and service instance required" : "service restarted before boot",
      );
    }
    prior = current;
  }
  requireMatch(prior && prior.rows === events.length, "missing current journal observation");
}

export function checkService(unit: string, login: string) {
  const properties = (output: string) =>
    Object.fromEntries(output.split("\n").map((line) => line.split("=")));
  const service = properties(unit);
  const user = properties(login);
  const invocation = service.InvocationID;
  requireMatch(
    service.ActiveState === "active" &&
      service.SubState === "running" &&
      service.UnitFileState === "enabled" &&
      service.NRestarts === "0" &&
      /^[1-9]\d*$/.test(service.MainPID ?? "") &&
      invocation &&
      /^[a-f0-9]{32}$/.test(invocation),
    "service inactive, disabled, restarted or incomplete",
  );
  requireMatch(
    user.Linger === "yes" &&
      user.Sessions !== undefined &&
      (user.Sessions === ""
        ? user.State === "lingering"
        : user.State === "active" || user.State === "online"),
    "linger or session evidence missing",
  );
  return {
    pid: Number(service.MainPID),
    invocation: digest(invocation),
    sessions: user.Sessions === "" ? 0 : user.Sessions.split(/\s+/).length,
  };
}

function observeService(uid: number) {
  return checkService(
    linuxCommand("/usr/bin/systemctl", [
      "--user",
      "--no-ask-password",
      "show",
      "octant.service",
      "--property=ActiveState,SubState,UnitFileState,NRestarts,MainPID,InvocationID",
    ]),
    linuxCommand("/usr/bin/loginctl", [
      "show-user",
      String(uid),
      "--all",
      "--property=Linger",
      "--property=State",
      "--property=Sessions",
    ]),
  );
}

function text(path: string): string {
  return readFileSync(path, "utf8").trim();
}

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;

export function readStore(directory: string) {
  const db = openReadOnlySqlite(join(directory, "octant.sqlite3"));
  try {
    db.exec("BEGIN");
    const integrity = db.all("PRAGMA integrity_check");
    requireMatch(
      integrity.length === 1 &&
        Schema.is(Schema.Struct({ integrity_check: Schema.Literal("ok") }))(integrity[0]),
      "SQLite integrity check failed",
    );
    const [identity] = db.all(
      "SELECT host_id FROM host_identity_projection WHERE identity_key = 'host'",
    );
    // Headless listeners use their own persistent ID until a projected identity exists.
    const listener =
      identity === undefined
        ? text(join(directory, "remote", "private-listener-host-id"))
        : Schema.decodeUnknownSync(Schema.Struct({ host_id: Schema.String }))(identity).host_id;
    requireMatch(uuid.test(listener), "missing listener identity");
    return { listener, events: db.all("SELECT * FROM event_journal ORDER BY global_sequence") };
  } finally {
    db.close();
  }
}

async function observeHost(paths: HostRuntimePaths, root: string, version: string, pid: number) {
  const status = await requestHostRuntimeControl(paths, { type: "status", principal: "local" });
  requireMatch(status?.ok && status.owner, "service owner unavailable");
  const owner = decodeOwnerReceipt(JSON.stringify(status.owner));
  const response = await requestHostRuntimeControl(paths, {
    type: "diagnostics",
    principal: "local",
  });
  const diagnostics = response?.diagnostics;
  const info = await readHostInfoReceipt(paths);
  requireMatch(
    response?.ok &&
      diagnostics &&
      info &&
      owner.endpoint === paths.socketPath &&
      owner.serviceMode === "service" &&
      owner.serverVersion === version &&
      owner.hostId === deriveHostRuntimeHostId(paths.dataDirectory) &&
      info.serviceMode === "service" &&
      info.hostId === owner.hostId &&
      info.instanceId === owner.instanceId &&
      info.serverVersion === version &&
      diagnostics.identity.endpoint === paths.socketPath &&
      diagnostics.identity.hostId === owner.hostId &&
      diagnostics.identity.instanceId === owner.instanceId &&
      diagnostics.identity.serviceMode === "service" &&
      diagnostics.version.server === version &&
      diagnostics.store.state === "current" &&
      diagnostics.store.integrity === "ok",
    "owner, diagnostics or store mismatch",
  );
  const runtime = join(root, "lib/runtime/bun");
  requireMatch(
    readlinkSync(`/proc/${pid}/exe`) === runtime &&
      readlinkSync(`/proc/${owner.pid}/exe`) === runtime &&
      /^PPid:\s+(\d+)$/m.exec(text(`/proc/${owner.pid}/status`))?.[1] === String(pid),
    "owner does not belong to the installed service",
  );
  const url = new URL("/health", info.url);
  requireMatch(url.hostname === "127.0.0.1", "expected loopback");
  const health = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000) });
  const body: unknown = await health.json();
  requireMatch(
    health.ok &&
      Schema.is(
        Schema.Struct({
          product: Schema.Literal("Octant"),
          status: Schema.Literal("ok"),
          storage: Schema.Literal("ready"),
          instanceId: Schema.Literal(owner.instanceId),
          version: Schema.Literal(version),
        }),
      )(body),
    "health response mismatch",
  );
  // This installed CLI command registers a short-lived local session and
  // reads the listener status. It cannot start the service or enable access.
  const operation = spawnSync(join(root, "bin/octant"), ["listener", "status"], {
    cwd: paths.dataDirectory,
    timeout: 30_000,
    stdio: "ignore",
    env: {
      HOME: homedir(),
      PATH: "/usr/bin:/bin",
      XDG_RUNTIME_DIR: `/run/user/${paths.uid}`,
      OCTANT_DATA_DIR: paths.dataDirectory,
    },
  });
  requireMatch(operation.status === 0, "installed CLI listener status failed");
  const confirmed = await requestHostRuntimeControl(paths, { type: "status", principal: "local" });
  requireMatch(
    confirmed?.ok &&
      confirmed.owner &&
      decodeOwnerReceipt(JSON.stringify(confirmed.owner)).instanceId === owner.instanceId,
    "service owner changed during the CLI operation",
  );
  return { owner, head: diagnostics.replay.journalHead };
}

function readJson(path: string): unknown {
  return JSON.parse(text(path));
}

export function checkInstallerReceipt(
  receipt: unknown,
  expected: {
    readonly outcome: string;
    readonly version: string;
    readonly target: string;
    readonly ring: string;
    readonly installRoot: string;
    readonly launcher: string;
  },
) {
  requireMatch(
    Schema.is(
      Schema.Struct({
        ok: Schema.Literal(true),
        outcome: Schema.Literal(expected.outcome),
        version: Schema.Literal(expected.version),
        target: Schema.Literal(expected.target),
        ring: Schema.Literal(expected.ring),
        installRoot: Schema.Literal(expected.installRoot),
        launcher: Schema.Literal(expected.launcher),
      }),
    )(receipt),
    "public installer receipt mismatch",
  );
}

async function observe(argv: readonly string[]) {
  const [phase, target, version, directory] = argv;
  if (
    argv.length !== 4 ||
    !Schema.is(Phase)(phase) ||
    !Schema.is(Target)(target) ||
    !Schema.is(Version)(version) ||
    !directory ||
    !isAbsolute(directory)
  ) {
    throw new LinuxEvidenceMismatch(
      "Usage: verify-headless-linux.ts installed|before-boot|after-boot linux-x64|linux-arm64 <version> <absolute run directory>",
    );
  }
  const uid = process.getuid?.();
  if (process.platform !== "linux" || !uid) throw new Error("Unprivileged Linux account required.");
  const run = lstatSync(directory);
  requireMatch(
    run.isDirectory() && run.uid === uid && (run.mode & 0o077) === 0,
    "private run directory required",
  );
  if (phase === "installed") {
    requireMatch(
      !existsSync(join(directory, "repeat.json")),
      "capture the initial service before repeat install",
    );
  }
  const previous = phases
    .slice(0, phases.indexOf(phase))
    .map((name) => readJson(join(directory, name + ".json")));
  const paths = resolveHostRuntimePaths(
    {
      platform: "linux",
      uid,
      home: homedir(),
      temporaryDirectory: "/tmp",
      env: { OCTANT_DATA_DIR: join(directory, "data") },
    },
    { createDataDirectory: false },
  );
  const installRoot = join(paths.stateDirectory, "install");
  const current = join(installRoot, "current");
  const root = realpathSync(current);
  requireMatch(
    !findNodeModulesAncestor(join(installRoot, "versions")),
    "node_modules above installed package",
  );
  const selected = await resolveInstallation({ installRoot, uid });
  requireMatch(
    root === join(installRoot, "versions", version),
    "unexpected current version directory",
  );
  const signed = await verifyDownloadedBuild(root);
  requireMatch(
    signed.status === "verified" &&
      signed.manifest.artifactVersion === version &&
      selected.owner === "self-managed" &&
      selected.record?.ring === signed.ring &&
      selected.origin === "installer-script" &&
      selected.selectedVersion === version &&
      selected.signedRing === signed.ring,
    "installed build or release signature mismatch",
  );
  const binaries = checkLinuxPackage(root, signed.manifest, target);
  const launcher = join(directory, "bin", "octant");
  requireMatch(
    realpathSync(launcher) === join(root, "bin/octant"),
    "unexpected installed launcher",
  );
  for (const outcome of phase === "installed"
    ? ["installed"]
    : ["installed", "already-installed"]) {
    const receipt = readJson(
      join(directory, outcome === "installed" ? "install.json" : "repeat.json"),
    );
    checkInstallerReceipt(receipt, {
      outcome,
      version,
      target,
      ring: signed.ring,
      installRoot,
      launcher,
    });
  }

  const service = observeService(uid);
  const { owner, head } = await observeHost(paths, root, version, service.pid);
  const { listener, events } = readStore(paths.dataDirectory);
  const journal = journalEvidence(events);
  const machine = text("/etc/machine-id");
  const boot = text("/proc/sys/kernel/random/boot_id");
  requireMatch(
    /^[0-9a-f]{32}$/.test(machine) &&
      !/^0+$/.test(machine) &&
      uuid.test(boot) &&
      !/^[0-]+$/.test(boot),
    "missing machine or boot identity",
  );
  const final = observeService(uid);
  requireMatch(
    head === journal.head &&
      realpathSync(current) === root &&
      final.pid === service.pid &&
      final.invocation === service.invocation &&
      final.sessions === service.sessions,
    "service or journal changed during observation",
  );
  const record: Observation = {
    mode: "signed-linux-service",
    status: phase === "after-boot" ? "verified" : "recorded",
    reboot: phase === "after-boot" ? "verified" : "unavailable",
    phase,
    target,
    version,
    ring: signed.ring,
    recordedAt: new Date().toISOString(),
    manifest: digest(canonicalHeadlessArtifactManifestBytes(signed.manifest)),
    ...binaries,
    host: digest(JSON.stringify([machine, uid, owner.hostId, listener])),
    boot: digest(boot),
    instance: digest(owner.instanceId),
    invocation: service.invocation,
    sessions: service.sessions,
    restarts: 0,
    operation: "listener-status",
    ...journal,
  };
  checkContinuity([...previous, record], events);
  writeFileSync(join(directory, phase + ".json"), JSON.stringify(record, null, 2) + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  return record;
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await observe(process.argv.slice(2))));
  } catch (error) {
    // A command failure can include paths or private arguments. Only our own
    // fixed verdicts are safe to print.
    console.log(
      JSON.stringify(
        error instanceof LinuxEvidenceMismatch
          ? { status: "failed", reason: error.message }
          : {
              status: "unavailable",
              reason: "Native Linux evidence missing, unreadable or already recorded.",
            },
      ),
    );
    process.exitCode = 1;
  }
}
