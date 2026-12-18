import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer, type Server, type Socket } from "node:net";
import { AggregateId } from "@octant/contracts";
import type {
  MemberInstallRefusalReason,
  MemberInstallResult,
  MemberInstallTarget,
  ShieldServer,
  SshHostSessionExisting,
  SshHostSessionMode,
  SshHostSessionOwnership,
  SshHostSessionPlan,
  SshHostSessionView,
} from "@octant/contracts/shield-servers";
import {
  decideSshHostDisconnect,
  decideSshHostSessionOpen,
  DEFAULT_SSH_SESSION_IDLE_TIMEOUT_MINUTES,
  recommendSshHostAction,
} from "@octant/domain";
import { Schema } from "effect";
import { serverSshEnvironment, type ServerConnection } from "../serverProjects/serverConnection";
import { serverStreamSshArguments, SshStdioDuplex } from "../serverProjects/serverPreviewTunnel";
import type { HeadlessBuilds } from "./headlessBuilds";
import { openKeptKeyAgentForServer } from "./keptKeyServerConnection";
import {
  COPY_SCRIPT,
  targetOf,
  VERIFY_SCRIPT,
  type MemberInstallRequester,
  type MemberServerWork,
} from "./memberInstall";
import { resolvePersonSshAgent } from "./sshHostDiscovery";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const PLAN_LIFETIME_MS = 10 * 60 * 1_000;
const PROBE_TIMEOUT_MS = 20_000;
const COPY_TIMEOUT_MS = 10 * 60 * 1_000;
const STEP_TIMEOUT_MS = 2 * 60 * 1_000;
const ACTIVE_TURN_RECHECK_MS = 15_000;
const MIN_LOOPBACK_PORT = 1;
const MAX_LOOPBACK_PORT = 65_535;
const SAFE_HOST_ID = /^[A-Za-z0-9._-]{1,128}$/;
const SAFE_FINGERPRINT = /^[a-f0-9]{64}$/;
const SAFE_PID = /^[1-9][0-9]{0,9}$/;
const SAFE_OWNER = /^[a-z-]{1,64}$/;
const SAFE_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;

/**
 * Read-only discovery script run over a registered SSH destination. Inspects
 * architecture, remote login user, state folder, existing installation owner
 * and version, and whether a host owned by the same user (or another user) is
 * currently running on loopback. Changes nothing on the remote server.
 */
export const SSH_SESSION_PROBE_SCRIPT = `exec 2>/dev/null
printf 'system=%s\\n' "$(uname -sm)"
printf 'remoteUser=%s\\n' "$(id -un)"
printf 'remoteUid=%s\\n' "$(id -u)"
case "$(uname -s)" in
  Darwin)
    state="$HOME/Library/Application Support/Octant"
    data="$state"
    ;;
  *)
    state="\${XDG_STATE_HOME:-$HOME/.local/state}/octant"
    data="\${XDG_DATA_HOME:-$HOME/.local/share}/octant"
    ;;
esac
printf 'state=%s\\n' "$state"
printf 'data=%s\\n' "$data"
inst="$state/install"
if [ -e "$inst/installation.json" ] && [ ! -L "$inst/installation.json" ]; then
  owner=$(sed -n 's/.*"owner"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$inst/installation.json" | head -n 1)
  printf 'owner=%s\\n' "$owner"
fi
if [ -f "$inst/current/octant-artifact.json" ]; then
  ver=$(sed -n 's/.*"artifactVersion"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$inst/current/octant-artifact.json" | head -n 1)
  sv=$(sed -n 's/.*"storeVersion"[[:space:]]*:[[:space:]]*\\([0-9][0-9]*\\).*/\\1/p' "$inst/current/octant-artifact.json" | head -n 1)
  wv=$(sed -n 's/.*"wireVersion"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$inst/current/octant-artifact.json" | head -n 1)
  printf 'version=%s\\nstoreVersion=%s\\nwireVersion=%s\\n' "$ver" "$sv" "$wv"
fi
if [ -f "$data/octant-host.json" ] && [ ! -L "$data/octant-host.json" ]; then
  infoUid=$(stat -c '%u' "$data/octant-host.json" || stat -f '%u' "$data/octant-host.json")
  printf 'hostInfoUid=%s\\n' "$infoUid"
  if [ "$infoUid" = "$(id -u)" ]; then
    hpid=""
    if [ -f "$data/run/owner.json" ] && [ ! -L "$data/run/owner.json" ]; then
      hpid=$(sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\\([0-9][0-9]*\\).*/\\1/p' "$data/run/owner.json" | head -n 1)
    fi
    hport=$(sed -n 's/.*"url"[[:space:]]*:[[:space:]]*"http:\\/\\/127\\.0\\.0\\.1:\\([0-9][0-9]*\\)[^"]*".*/\\1/p' "$data/octant-host.json" | head -n 1)
    hid=$(sed -n 's/.*"hostId"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$data/octant-host.json" | head -n 1)
    hver=$(sed -n 's/.*"serverVersion"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$data/octant-host.json" | head -n 1)
    if [ -n "$hpid" ] && kill -0 "$hpid" 2>/dev/null && [ -n "$hport" ]; then
      printf 'running=yes\\nrunningPort=%s\\nrunningHostId=%s\\nrunningVersion=%s\\n' "$hport" "$hid" "$hver"
    fi
  fi
fi
exit 0`;

/**
 * Starts a temporary session-owned headless runtime strictly bound to 127.0.0.1
 * inside `$1` (`<state>/ssh-sessions/<sessionId>`). Writes `installation.json`
 * with `owner: "temporary-ssh"` and `runtime.pid` so cleanup only ever stops
 * this exact process and removes this exact directory.
 * Args: `$1` sessionDir, `$2` unpackedDir, `$3` sessionId, `$4` installedAtIso
 */
const START_TEMP_SCRIPT = `set -eu
umask 077
session_dir="$1"
unpacked="$2"
session_id="$3"
now_iso="$4"
install_dir="$session_dir/install"
data_dir="$session_dir/data"
mkdir -p -- "$install_dir" "$data_dir"
"$unpacked/bin/octant" server install --artifact "$unpacked" --install-root "$install_dir" >/dev/null
cat > "$install_dir/installation.json" <<EOF
{"schemaVersion":1,"owner":"temporary-ssh","origin":"ssh-temporary","installedAt":"$now_iso","updatedAt":"$now_iso"}
EOF
chmod 600 "$install_dir/installation.json"
printf '%s\\n' "$session_id" > "$session_dir/session-id"
rm -rf -- "$unpacked" "$session_dir/build.tar.gz"
chosen_port=$("$install_dir/current/lib/runtime/bun" -e 'const s = require("node:net").createServer(); s.listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); });' </dev/null || true)
case "$chosen_port" in
  ''|*[!0-9]*) exit 10 ;;
esac
OCTANT_SERVER_PORT="$chosen_port" OCTANT_DATA_DIR="$data_dir" OCTANT_INSTALL_ROOT="$install_dir" nohup "$install_dir/current/bin/octant" server run --port "$chosen_port" >"$session_dir/server.log" 2>&1 </dev/null &
pid=$!
printf '%s\\n' "$pid" > "$session_dir/runtime.pid"
i=0
port=""
host_id=""
while [ "$i" -lt 40 ]; do
  if ! kill -0 "$pid" 2>/dev/null; then
    exit 9
  fi
  if [ -f "$data_dir/octant-host.json" ] && [ ! -L "$data_dir/octant-host.json" ]; then
    port=$(sed -n 's/.*"url"[[:space:]]*:[[:space:]]*"http:\\/\\/127\\.0\\.0\\.1:\\([0-9][0-9]*\\)[^"]*".*/\\1/p' "$data_dir/octant-host.json" | head -n 1 || true)
    host_id=$(sed -n 's/.*"hostId"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$data_dir/octant-host.json" | head -n 1 || true)
    if [ -n "$port" ]; then
      break
    fi
  fi
  i=$((i + 1))
  sleep 0.25
done
[ -n "$port" ] || { kill "$pid" 2>/dev/null || true; exit 10; }
printf 'pid=%s\\nport=%s\\nhostId=%s\\n' "$pid" "$port" "$host_id"`;

/** Args: `$1` sessionDir, `$2` sessionId, `$3` expectedPid. Only stops/removes proven session files. */
const STOP_TEMP_SCRIPT = `set -u
session_dir="$1"
session_id="$2"
expected_pid="$3"
case "$session_dir" in
  */ssh-sessions/*) ;;
  *) exit 2 ;;
esac
if [ -f "$session_dir/session-id" ] && [ "$(cat "$session_dir/session-id" 2>/dev/null)" = "$session_id" ]; then
  if [ -f "$session_dir/runtime.pid" ] && [ "$(cat "$session_dir/runtime.pid" 2>/dev/null)" = "$expected_pid" ]; then
    kill -TERM "$expected_pid" 2>/dev/null || true
    i=0
    while [ "$i" -lt 20 ] && kill -0 "$expected_pid" 2>/dev/null; do
      i=$((i + 1))
      sleep 0.2
    done
    kill -KILL "$expected_pid" 2>/dev/null || true
  fi
  rm -rf -- "$session_dir"
fi
exit 0`;

/** Args: `$1` remote loopback port. Reads activeAgentCount from local `/health`. */
const READ_TURNS_SCRIPT = `out=$(curl -fsS --max-time 3 "http://127.0.0.1:$1/health" 2>/dev/null || true)
printf '%s' "$out"`;

export interface SshLoopbackForward {
  readonly localPort: number;
  readonly localEndpoint: string;
  readonly close: () => Promise<void>;
}

export interface SshHostSessionServiceOptions {
  readonly servers: () => ReadonlyArray<ShieldServer>;
  readonly connection: Pick<ServerConnection, "run" | "refusal" | "pinnedKnownHostsFile">;
  readonly builds: HeadlessBuilds;
  readonly keys?: Parameters<typeof openKeptKeyAgentForServer>[0]["keys"];
  readonly work?: MemberServerWork;
  readonly supportedWireVersion?: string;
  readonly sshPath?: string;
  readonly openForward?: (input: {
    readonly server: ShieldServer;
    readonly remotePort: number;
    readonly signal: AbortSignal;
  }) => Promise<SshLoopbackForward>;
  readonly uuid: () => string;
  readonly now: () => number;
  readonly scheduleTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
}

interface StoredPlan {
  readonly plan: SshHostSessionPlan;
  readonly stateRoot: string;
  readonly serverBinding: string;
  readonly buildPath?: string;
  readonly expiresAtMs: number;
}

interface ActiveSession {
  readonly sessionId: AggregateId;
  readonly serverId: AggregateId;
  readonly alias: ShieldServer["alias"];
  readonly server: ShieldServer;
  readonly serverBinding: string;
  readonly ownership: SshHostSessionOwnership;
  readonly version: string;
  readonly remotePort: number;
  readonly hostId?: string;
  readonly sessionDir?: string;
  readonly remotePid?: string;
  readonly idleTimeoutMs: number;
  state: SshHostSessionView["state"];
  attachedClients: number;
  activeTurns: number;
  idleDeadlineMs?: number | undefined;
  forward?: SshLoopbackForward | undefined;
  idleTimer?: ReturnType<typeof setTimeout> | undefined;
}

function refused(reason: MemberInstallRefusalReason, message: string): MemberInstallResult {
  return { kind: "member-install-refused", reason, message };
}

function serverBindingOf(server: ShieldServer, pinnedKnownHosts?: string): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        String(server.serverId),
        server.alias,
        server.user,
        server.signIn ?? "ssh-agent",
        pinnedKnownHosts ?? "",
      ]),
    )
    .digest("hex");
}

function parseKeyValues(text: string): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const line of text.split("\n")) {
    const idx = line.indexOf("=");
    if (idx > 0) map.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
  }
  return map;
}

function parseProbeExisting(
  values: ReadonlyMap<string, string>,
  supportedWireVersion: string,
): SshHostSessionExisting {
  const remoteUid = values.get("remoteUid") ?? "";
  const hostInfoUid = values.get("hostInfoUid") ?? "";
  if (hostInfoUid !== "" && remoteUid !== "" && hostInfoUid !== remoteUid) {
    return {
      kind: "other-user-owned",
      reason:
        "An existing Octant host on this server is owned by a different user account; refusing to attach or take control.",
    };
  }
  const wireVersion = values.get("wireVersion") ?? "";
  const installedVersion = values.get("version") ?? "";
  if (wireVersion !== "" && wireVersion !== supportedWireVersion) {
    return {
      kind: "incompatible",
      version: SAFE_VERSION.test(installedVersion) ? installedVersion : "unknown",
      reason: `Existing installation uses wire protocol ${wireVersion}, incompatible with this client (${supportedWireVersion}).`,
    };
  }
  const rawOwner = values.get("owner") ?? "unknown";
  const owner = SAFE_OWNER.test(rawOwner) ? rawOwner : "unknown";
  const running = values.get("running") === "yes";
  const runningPort = Number(values.get("runningPort") ?? "");
  const runningHostId = values.get("runningHostId") ?? "";
  const runningVersion = values.get("runningVersion") ?? installedVersion;
  const runningFp = values.get("runningFingerprint") ?? "";
  if (
    running &&
    Number.isSafeInteger(runningPort) &&
    runningPort >= MIN_LOOPBACK_PORT &&
    runningPort <= MAX_LOOPBACK_PORT &&
    SAFE_HOST_ID.test(runningHostId)
  ) {
    return {
      kind: "running-compatible",
      hostId: runningHostId,
      version: SAFE_VERSION.test(runningVersion) ? runningVersion : "unknown",
      owner,
      listenPort: runningPort,
      ...(SAFE_FINGERPRINT.test(runningFp) ? { fingerprint: runningFp } : {}),
    };
  }
  if (SAFE_VERSION.test(installedVersion)) {
    const storeVersion = Number(values.get("storeVersion") ?? "0");
    return {
      kind: "installed-stopped",
      version: installedVersion,
      owner,
      storeVersion: Number.isSafeInteger(storeVersion) && storeVersion >= 0 ? storeVersion : 0,
    };
  }
  return { kind: "none" };
}

/**
 * Manages SSH-only devbox discovery, temporary session-owned runtimes, reuse of
 * verified pre-existing hosts, loopback-only forwarding, and disconnect/idle
 * cleanup. Never opens a public listener and never stops a pre-existing host.
 */
export class SshHostSessionService {
  readonly #options: SshHostSessionServiceOptions;
  readonly #plans = new Map<string, StoredPlan>();
  readonly #sessions = new Map<string, ActiveSession>();
  readonly #sessionByServer = new Map<string, string>();
  readonly #openingByServer = new Map<string, Promise<MemberInstallResult>>();
  readonly #supportedWire: string;
  readonly #schedule: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly #clear: (handle: ReturnType<typeof setTimeout>) => void;
  #disposed = false;

  constructor(options: SshHostSessionServiceOptions) {
    this.#options = options;
    this.#supportedWire = options.supportedWireVersion ?? "1";
    this.#schedule = options.scheduleTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.#clear = options.clearTimer ?? ((handle) => clearTimeout(handle));
  }

  async inspect(
    serverId: string,
    requester: MemberInstallRequester,
    signal: AbortSignal,
  ): Promise<MemberInstallResult> {
    if (requester.kind !== "person") {
      return refused("not-the-person", "Only the host's own person can start an SSH session.");
    }
    const server = this.#options.servers().find((entry) => String(entry.serverId) === serverId);
    if (server === undefined) {
      return refused("server-not-found", "That registered SSH server no longer exists.");
    }
    const refusal = this.#options.connection.refusal(server);
    if (refusal !== undefined) {
      return refused("server-unreachable", refusal);
    }
    const call = await this.#options.connection.run(server, {
      script: SSH_SESSION_PROBE_SCRIPT,
      freshConnection: true,
      timeoutMs: PROBE_TIMEOUT_MS,
      maxOutputBytes: 16 * 1024,
      signal,
    });
    if (call.status !== "ran" || call.exitCode !== 0) {
      return refused(
        "server-unreachable",
        call.status === "unreachable" ? call.message : "Could not inspect the SSH server.",
      );
    }
    const values = parseKeyValues(call.output.toString("utf8"));
    const system = (values.get("system") ?? "").slice(0, 128);
    const target: MemberInstallTarget | undefined = targetOf(system);
    const stateRoot = values.get("state") ?? "";
    if (target === undefined || !stateRoot.startsWith("/") || stateRoot.length > 900) {
      return refused(
        "unsupported-system",
        `SSH-only headless sessions are not supported on '${system || "unknown"}'.`,
      );
    }
    const remoteUser = (values.get("remoteUser") ?? server.user).slice(0, 64) || server.user;
    const existing = parseProbeExisting(values, this.#supportedWire);

    let buildPath: string | undefined;
    let availableBuild: SshHostSessionPlan["availableBuild"];
    if (existing.kind === "none" || existing.kind === "installed-stopped") {
      const candidate = await this.#options.builds.find(target);
      if (candidate !== undefined) {
        const checked = await this.#options.builds.check(candidate, target);
        if (checked.status === "verified") {
          buildPath = candidate;
          availableBuild = {
            version: checked.version,
            ring: checked.ring,
            signature: "verified",
          };
        }
      } else {
        const download = this.#options.builds.download({ target });
        if (download !== undefined) {
          return { kind: "member-build-download", download };
        }
      }
    }

    const recommendedAction = recommendSshHostAction({
      existing,
      hasVerifiedBuild: buildPath !== undefined,
    });
    const consequences =
      existing.kind === "running-compatible"
        ? "Reusing forwards only this server's loopback endpoint over SSH. Disconnecting closes the tunnel without stopping the running host. Persistent adoption and pairing remain separate."
        : "Starting a temporary runtime uploads a verified headless build into a private session folder, listens only on 127.0.0.1 (no public listener), and stops after disconnect once active turns finish and the idle timeout expires. Persistent installation and pairing require explicit adoption.";
    const planId = decodeAggregateId(this.#options.uuid());
    const plan: SshHostSessionPlan = {
      planId,
      serverId: server.serverId,
      alias: server.alias,
      user: server.user,
      remoteUser,
      system,
      target,
      existing,
      ...(availableBuild === undefined ? {} : { availableBuild }),
      recommendedAction,
      consequences,
    };
    const pinnedKnownHosts = this.#options.connection.pinnedKnownHostsFile(server);
    this.#plans.set(String(planId), {
      plan,
      stateRoot,
      serverBinding: serverBindingOf(server, pinnedKnownHosts),
      ...(buildPath === undefined ? {} : { buildPath }),
      expiresAtMs: this.#options.now() + PLAN_LIFETIME_MS,
    });
    return { kind: "ssh-host-session-plan", plan };
  }

  async open(
    input: {
      readonly planId: string;
      readonly mode: SshHostSessionMode;
      readonly expectedHostId?: string;
      readonly expectedFingerprint?: string;
      readonly idleTimeoutMinutes?: number;
    },
    requester: MemberInstallRequester,
    signal: AbortSignal,
  ): Promise<MemberInstallResult> {
    if (requester.kind !== "person") {
      return refused("not-the-person", "Only the host's own person can open an SSH session.");
    }
    const stored = this.#plans.get(input.planId);
    if (stored === undefined || this.#options.now() > stored.expiresAtMs) {
      this.#plans.delete(input.planId);
      return refused("plan-expired", "That SSH session review expired. Inspect the server again.");
    }
    const serverKey = String(stored.plan.serverId);
    // Serialize concurrent opens for the same server so reconnects share one runtime.
    let inFlight: Promise<MemberInstallResult> | undefined;
    while ((inFlight = this.#openingByServer.get(serverKey)) !== undefined) {
      await inFlight.catch(() => undefined);
    }
    const promise = this.#openSerialized(stored, input, signal).finally(() => {
      if (this.#openingByServer.get(serverKey) === promise) {
        this.#openingByServer.delete(serverKey);
      }
    });
    this.#openingByServer.set(serverKey, promise);
    return await promise;
  }

  async #openSerialized(
    stored: StoredPlan,
    input: {
      readonly planId: string;
      readonly mode: SshHostSessionMode;
      readonly expectedHostId?: string;
      readonly expectedFingerprint?: string;
      readonly idleTimeoutMinutes?: number;
    },
    signal: AbortSignal,
  ): Promise<MemberInstallResult> {
    const serverKey = String(stored.plan.serverId);
    const server = this.#options.servers().find((entry) => String(entry.serverId) === serverKey);
    if (server === undefined) {
      return refused("server-not-found", "That registered SSH server no longer exists.");
    }
    const refusal = this.#options.connection.refusal(server);
    if (refusal !== undefined) {
      return refused("server-unreachable", refusal);
    }
    const binding = serverBindingOf(server, this.#options.connection.pinnedKnownHostsFile(server));
    if (binding !== stored.serverBinding) {
      return refused(
        "identity-mismatch",
        "The registered SSH server or host key changed since inspection. Inspect it again.",
      );
    }

    // Reuse an existing active/draining session for this server instead of spawning a duplicate.
    const existingSessionId = this.#sessionByServer.get(serverKey);
    const existingSession =
      existingSessionId === undefined ? undefined : this.#sessions.get(existingSessionId);
    if (existingSession !== undefined && existingSession.state !== "closed") {
      if (
        input.expectedHostId !== undefined &&
        existingSession.hostId !== undefined &&
        existingSession.hostId !== input.expectedHostId
      ) {
        return refused(
          "identity-mismatch",
          "Connected session host identity does not match expected host id.",
        );
      }
      if (existingSession.idleTimer !== undefined) {
        this.#clear(existingSession.idleTimer);
        existingSession.idleTimer = undefined;
      }
      existingSession.idleDeadlineMs = undefined;
      if (existingSession.forward === undefined) {
        try {
          existingSession.forward = await this.#openForward(
            server,
            existingSession.remotePort,
            signal,
          );
        } catch (error) {
          return refused(
            "server-unreachable",
            error instanceof Error ? error.message : "Could not reopen SSH loopback forward.",
          );
        }
      }
      existingSession.attachedClients += 1;
      existingSession.state = "connected";
      return { kind: "ssh-host-session", session: toView(existingSession) };
    }

    const decision = decideSshHostSessionOpen({
      existing: stored.plan.existing,
      requestedMode: input.mode,
      hasVerifiedBuild: stored.buildPath !== undefined,
      ...(input.expectedHostId === undefined ? {} : { expectedHostId: input.expectedHostId }),
      ...(input.expectedFingerprint === undefined
        ? {}
        : { expectedFingerprint: input.expectedFingerprint }),
    });
    if (!decision.allowed) {
      return refused(decision.reason, decision.message);
    }

    const idleTimeoutMs =
      (input.idleTimeoutMinutes ?? DEFAULT_SSH_SESSION_IDLE_TIMEOUT_MINUTES) * 60 * 1_000;
    const sessionId = decodeAggregateId(this.#options.uuid());

    if (decision.ownership === "pre-existing") {
      if (stored.plan.existing.kind !== "running-compatible") {
        return refused("no-running-host", "No compatible running Octant host is available.");
      }
      const { listenPort, hostId, version } = stored.plan.existing;
      let forward: SshLoopbackForward;
      try {
        forward = await this.#openForward(server, listenPort, signal);
      } catch (error) {
        return refused(
          "server-unreachable",
          error instanceof Error ? error.message : "Could not open SSH loopback forward.",
        );
      }
      const session: ActiveSession = {
        sessionId,
        serverId: server.serverId,
        alias: server.alias,
        server,
        serverBinding: binding,
        ownership: "pre-existing",
        version,
        remotePort: listenPort,
        hostId,
        idleTimeoutMs,
        state: "connected",
        attachedClients: 1,
        activeTurns: 0,
        forward,
      };
      this.#sessions.set(String(sessionId), session);
      this.#sessionByServer.set(serverKey, String(sessionId));
      return { kind: "ssh-host-session", session: toView(session) };
    }

    // Start temporary session-owned runtime from the controller-verified signed archive.
    if (stored.buildPath === undefined) {
      return refused("no-build", "No verified signed headless build is available.");
    }
    const checked = await this.#options.builds.check(stored.buildPath, stored.plan.target);
    if (checked.status !== "verified") {
      return refused("build-unverified", `Headless build failed verification (${checked.reason}).`);
    }
    const sessionDir = `${stored.stateRoot}/ssh-sessions/${String(sessionId)}`;
    let remotePid: string | undefined;
    let forward: SshLoopbackForward | undefined;
    const cleanupTemporary = async () => {
      if (forward !== undefined) {
        await forward.close().catch(() => undefined);
        forward = undefined;
      }
      await this.#options.connection
        .run(server, {
          script: STOP_TEMP_SCRIPT,
          args: [sessionDir, String(sessionId), remotePid ?? "0"],
          timeoutMs: 30_000,
          maxOutputBytes: 4 * 1024,
        })
        .catch(() => undefined);
    };

    try {
      const copyCall = await this.#options.connection.run(server, {
        script: COPY_SCRIPT,
        args: [sessionDir],
        stdin: checked.bytes,
        timeoutMs: COPY_TIMEOUT_MS,
        maxOutputBytes: 4 * 1024,
        signal,
      });
      if (
        copyCall.status !== "ran" ||
        copyCall.exitCode !== 0 ||
        copyCall.output.toString("utf8").trim() !== checked.sha256
      ) {
        await cleanupTemporary();
        return refused(
          "server-unreachable",
          "Could not copy and verify the signed headless archive over SSH.",
        );
      }
      const verifyCall = await this.#options.connection.run(server, {
        script: VERIFY_SCRIPT,
        args: [sessionDir],
        timeoutMs: STEP_TIMEOUT_MS,
        maxOutputBytes: 8 * 1024,
        signal,
      });
      const [unpackedDir = "", manifestHash = "", sigHash = ""] =
        verifyCall.status === "ran" ? verifyCall.output.toString("utf8").trim().split("\n") : [];
      if (
        verifyCall.status !== "ran" ||
        verifyCall.exitCode !== 0 ||
        unpackedDir === "" ||
        manifestHash !== checked.manifestSha256 ||
        sigHash !== checked.signatureSha256
      ) {
        await cleanupTemporary();
        return refused(
          "build-unverified",
          "Unpacked remote archive did not match the verified manifest and signature digests.",
        );
      }
      const startCall = await this.#options.connection.run(server, {
        script: START_TEMP_SCRIPT,
        args: [
          sessionDir,
          unpackedDir,
          String(sessionId),
          new Date(this.#options.now()).toISOString(),
        ],
        timeoutMs: STEP_TIMEOUT_MS,
        maxOutputBytes: 8 * 1024,
        signal,
      });
      if (startCall.status !== "ran" || startCall.exitCode !== 0) {
        await cleanupTemporary();
        return refused(
          "unavailable",
          "Could not start the temporary Octant runtime on the remote server.",
        );
      }
      const started = parseKeyValues(startCall.output.toString("utf8"));
      const parsedPid = started.get("pid") ?? "";
      const parsedPort = Number(started.get("port") ?? "");
      const parsedHostId = started.get("hostId") ?? "";
      if (
        !SAFE_PID.test(parsedPid) ||
        !Number.isSafeInteger(parsedPort) ||
        parsedPort < MIN_LOOPBACK_PORT ||
        parsedPort > MAX_LOOPBACK_PORT
      ) {
        await cleanupTemporary();
        return refused(
          "unavailable",
          "Temporary runtime reported an invalid PID or loopback port.",
        );
      }
      remotePid = parsedPid;
      forward = await this.#openForward(server, parsedPort, signal);
      const session: ActiveSession = {
        sessionId,
        serverId: server.serverId,
        alias: server.alias,
        server,
        serverBinding: binding,
        ownership: "temporary-ssh",
        version: checked.version,
        remotePort: parsedPort,
        ...(SAFE_HOST_ID.test(parsedHostId) ? { hostId: parsedHostId } : {}),
        sessionDir,
        remotePid,
        idleTimeoutMs,
        state: "connected",
        attachedClients: 1,
        activeTurns: 0,
        forward,
      };
      this.#sessions.set(String(sessionId), session);
      this.#sessionByServer.set(serverKey, String(sessionId));
      return { kind: "ssh-host-session", session: toView(session) };
    } catch (error) {
      await cleanupTemporary();
      return refused(
        "server-unreachable",
        error instanceof Error ? error.message : "SSH session bootstrap was interrupted.",
      );
    }
  }

  read(sessionId: string, requester: MemberInstallRequester): MemberInstallResult {
    if (requester.kind !== "person") {
      return refused("not-the-person", "Only the host's own person can inspect an SSH session.");
    }
    const session = this.#sessions.get(sessionId);
    if (session === undefined) {
      return refused("session-not-found", "SSH session not found.");
    }
    return { kind: "ssh-host-session", session: toView(session) };
  }

  async disconnect(
    sessionId: string,
    requester: MemberInstallRequester,
  ): Promise<MemberInstallResult> {
    if (requester.kind !== "person") {
      return refused("not-the-person", "Only the host's own person can disconnect an SSH session.");
    }
    const session = this.#sessions.get(sessionId);
    if (session === undefined) {
      return refused("session-not-found", "SSH session not found.");
    }
    if (session.state === "closed") {
      return { kind: "ssh-host-session", session: toView(session) };
    }
    session.attachedClients = Math.max(0, session.attachedClients - 1);
    if (session.attachedClients === 0 && session.forward !== undefined) {
      await session.forward.close().catch(() => undefined);
      session.forward = undefined;
    }
    await this.#evaluateDisconnect(session);
    return { kind: "ssh-host-session", session: toView(session) };
  }

  async #evaluateDisconnect(session: ActiveSession): Promise<void> {
    if (session.idleTimer !== undefined) {
      this.#clear(session.idleTimer);
      session.idleTimer = undefined;
    }
    if (session.attachedClients > 0) {
      session.state = "connected";
      session.idleDeadlineMs = undefined;
      return;
    }
    if (session.ownership === "pre-existing") {
      session.state = "closed";
      session.idleDeadlineMs = undefined;
      this.#sessionByServer.delete(String(session.serverId));
      return;
    }
    session.activeTurns = await this.#readActiveTurns(session);
    const nowMs = this.#options.now();
    const decision = decideSshHostDisconnect({
      ownership: session.ownership,
      remainingClients: session.attachedClients,
      activeTurns: session.activeTurns,
      nowMs,
      idleTimeoutMs: session.idleTimeoutMs,
      ...(session.idleDeadlineMs === undefined ? {} : { idleDeadlineMs: session.idleDeadlineMs }),
    });
    if (decision.action === "wait-for-active-turns") {
      session.state = "draining-idle";
      session.idleDeadlineMs = undefined;
      if (!this.#disposed) {
        session.idleTimer = this.#schedule(() => {
          void this.#evaluateDisconnect(session).catch(() => undefined);
        }, ACTIVE_TURN_RECHECK_MS);
      }
      return;
    }
    if (decision.action === "schedule-idle-stop") {
      session.state = "draining-idle";
      session.idleDeadlineMs = decision.stopAtMs;
      if (!this.#disposed) {
        session.idleTimer = this.#schedule(
          () => {
            void this.#evaluateDisconnect(session).catch(() => undefined);
          },
          Math.max(0, decision.stopAtMs - nowMs),
        );
      }
      return;
    }
    if (decision.action === "stop-temporary-now") {
      await this.#stopTemporary(session);
    }
  }

  async #readActiveTurns(session: ActiveSession): Promise<number> {
    const call = await this.#options.connection
      .run(session.server, {
        script: READ_TURNS_SCRIPT,
        args: [String(session.remotePort)],
        timeoutMs: 10_000,
        maxOutputBytes: 4 * 1024,
      })
      .catch(() => undefined);
    if (call?.status !== "ran" || call.exitCode !== 0) return 0;
    try {
      const parsed: unknown = JSON.parse(call.output.toString("utf8"));
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        const count = (parsed as { readonly activeAgentCount?: unknown }).activeAgentCount;
        return typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : 0;
      }
    } catch {
      // Unreachable/non-JSON health means nothing confirmed active.
    }
    return 0;
  }

  async #stopTemporary(session: ActiveSession): Promise<void> {
    if (session.ownership !== "temporary-ssh") return;
    if (session.sessionDir !== undefined && session.remotePid !== undefined) {
      await this.#options.connection
        .run(session.server, {
          script: STOP_TEMP_SCRIPT,
          args: [session.sessionDir, String(session.sessionId), session.remotePid],
          timeoutMs: 30_000,
          maxOutputBytes: 4 * 1024,
        })
        .catch(() => undefined);
    }
    session.state = "closed";
    session.idleDeadlineMs = undefined;
    this.#sessionByServer.delete(String(session.serverId));
  }

  async #openForward(
    server: ShieldServer,
    remotePort: number,
    signal: AbortSignal,
  ): Promise<SshLoopbackForward> {
    if (this.#options.openForward !== undefined) {
      return await this.#options.openForward({ server, remotePort, signal });
    }
    const pinnedKnownHosts = this.#options.connection.pinnedKnownHostsFile(server);
    return await openDefaultSshLoopbackForward({
      server,
      remotePort,
      servers: this.#options.servers,
      ...(pinnedKnownHosts === undefined ? {} : { pinnedKnownHosts }),
      ...(this.#options.keys === undefined ? {} : { keys: this.#options.keys }),
      ...(this.#options.sshPath === undefined ? {} : { sshPath: this.#options.sshPath }),
      signal,
    });
  }

  /** Closes all local SSH forwards and timers on server shutdown without killing pre-existing hosts. */
  async dispose(): Promise<void> {
    this.#disposed = true;
    for (const session of this.#sessions.values()) {
      if (session.idleTimer !== undefined) {
        this.#clear(session.idleTimer);
        session.idleTimer = undefined;
      }
      if (session.forward !== undefined) {
        await session.forward.close().catch(() => undefined);
        session.forward = undefined;
      }
      if (session.ownership === "pre-existing") {
        session.state = "closed";
      }
    }
    this.#plans.clear();
  }
}

function toView(session: ActiveSession): SshHostSessionView {
  return {
    sessionId: session.sessionId,
    serverId: session.serverId,
    alias: session.alias,
    ownership: session.ownership,
    state: session.state,
    remotePort: session.remotePort,
    ...(session.forward === undefined
      ? {}
      : {
          localPort: session.forward.localPort,
          localEndpoint: session.forward.localEndpoint,
        }),
    ...(session.hostId === undefined ? {} : { hostId: session.hostId }),
    version: session.version,
    attachedClients: session.attachedClients,
    activeTurns: session.activeTurns,
    ...(session.idleDeadlineMs === undefined
      ? {}
      : { idleShutdownAt: new Date(session.idleDeadlineMs).toISOString() }),
  };
}

/** Opens a fixed 127.0.0.1 TCP listener forwarding every socket to `127.0.0.1:<remotePort>` over `ssh -W`. */
async function openDefaultSshLoopbackForward(input: {
  readonly server: ShieldServer;
  readonly remotePort: number;
  readonly servers: () => ReadonlyArray<ShieldServer>;
  readonly pinnedKnownHosts?: string;
  readonly keys?: Parameters<typeof openKeptKeyAgentForServer>[0]["keys"];
  readonly sshPath?: string;
  readonly signal: AbortSignal;
}): Promise<SshLoopbackForward> {
  input.signal.throwIfAborted();
  const target = `127.0.0.1:${input.remotePort}`;
  const sockets = new Set<Socket>();
  const children = new Set<ReturnType<typeof spawn>>();
  const listener: Server = createServer((socket) => {
    sockets.add(socket);
    void (async () => {
      let releaseLease: (() => void) | undefined;
      let keptSocket: string | undefined;
      if (input.server.signIn === "octant-key" && input.keys !== undefined) {
        const lease = await openKeptKeyAgentForServer({
          server: input.server,
          servers: input.servers,
          keys: input.keys,
          signal: AbortSignal.timeout(15_000),
        });
        if (lease.kind === "missing-key") {
          socket.destroy();
          return;
        }
        if (lease.kind === "kept-key") {
          keptSocket = lease.socket;
          releaseLease = () => {
            void lease.close().catch(() => undefined);
          };
        }
      }
      const child = spawn(
        input.sshPath ?? "ssh",
        serverStreamSshArguments(
          input.server,
          target,
          undefined,
          input.pinnedKnownHosts,
          keptSocket,
        ),
        {
          env: serverSshEnvironment(process.env, resolvePersonSshAgent().socket),
          stdio: ["pipe", "pipe", "pipe"],
        },
      );
      children.add(child);
      child.stderr.resume();
      const stream = new SshStdioDuplex(child, () => {});
      socket.pipe(stream).pipe(socket);
      const teardown = () => {
        children.delete(child);
        sockets.delete(socket);
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
        releaseLease?.();
        releaseLease = undefined;
      };
      socket.once("close", teardown);
      child.once("close", () => {
        stream.destroy();
        socket.destroy();
        teardown();
      });
      child.once("error", () => {
        stream.destroy();
        socket.destroy();
        teardown();
      });
    })().catch(() => socket.destroy());
  });
  const onAbortDuringBind = () => {
    listener.close();
  };
  input.signal.addEventListener("abort", onAbortDuringBind, { once: true });
  try {
    await new Promise<void>((resolveListen, rejectListen) => {
      listener.once("error", rejectListen);
      listener.listen(0, "127.0.0.1", () => {
        listener.removeListener("error", rejectListen);
        resolveListen();
      });
    });
  } finally {
    input.signal.removeEventListener("abort", onAbortDuringBind);
  }
  const addr = listener.address();
  if (addr === null || typeof addr !== "object" || input.signal.aborted) {
    listener.close();
    throw new Error("Could not bind local loopback forward port.");
  }
  const close = async () => {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    }
    children.clear();
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    await new Promise<void>((done) => listener.close(() => done()));
  };
  return {
    localPort: addr.port,
    localEndpoint: `http://127.0.0.1:${addr.port}`,
    close,
  };
}
