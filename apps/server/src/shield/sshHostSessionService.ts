import { createHash } from "node:crypto";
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
import { Option, Schema } from "effect";
import type { ServerConnection } from "../serverProjects/serverConnection";
import type { HeadlessBuilds } from "./headlessBuilds";
import type { openKeptKeyAgentForServer } from "./keptKeyServerConnection";
import {
  COPY_SCRIPT,
  targetOf,
  VERIFY_SCRIPT,
  type MemberInstallRequester,
  type MemberServerWork,
} from "./memberInstall";
import { openSshHostLoopbackForward, type SshLoopbackForward } from "./sshHostLoopbackForward";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeHealth = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      product: Schema.Literal("Octant"),
      status: Schema.Literal("ok"),
      activeAgentCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    }),
  ),
);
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

/** Args: `$1` sessionDir, `$2` sessionId, `$3` expectedPid. */
const TEMP_SESSION_SCOPE = `set -u
session_dir="$1"
session_id="$2"
expected_pid="$3"
case "$session_dir" in
  */ssh-sessions/"$session_id") ;;
  *) exit 2 ;;
esac
[ ! -L "$session_dir" ] || exit 2
matches() {
  [ -f "$1" ] && [ ! -L "$1" ] && [ "$(cat "$1" 2>/dev/null)" = "$2" ]
}
owns_session() {
  matches "$session_dir/session-id" "$session_id" && matches "$session_dir/runtime.pid" "$expected_pid"
}`;

const STOP_TEMP_SCRIPT = `${TEMP_SESSION_SCOPE}
if [ "$expected_pid" != "0" ]; then
  owns_session || exit 3
  kill -TERM "$expected_pid" 2>/dev/null || exit 4
  i=0
  while [ "$i" -lt 20 ] && kill -0 "$expected_pid" 2>/dev/null; do
    i=$((i + 1))
    sleep 0.2
  done
  if kill -0 "$expected_pid" 2>/dev/null; then
    kill -KILL "$expected_pid" 2>/dev/null || exit 4
    sleep 0.2
    if kill -0 "$expected_pid" 2>/dev/null; then exit 4; fi
  fi
  owns_session || exit 3
else
  matches "$session_dir/session-id" "$session_id" && [ ! -e "$session_dir/runtime.pid" ] || exit 3
fi
rm -rf -- "$session_dir"`;

/** SSH may drop before or after cleanup. A failed kill -0 alone can mean permission denied. */
const CHECK_TEMP_SCRIPT = `${TEMP_SESSION_SCOPE}
if kill -0 "$expected_pid" 2>/dev/null; then
  owns_session || exit 3
  printf running
else
  found=$(ps -p "$expected_pid" -o pid= 2>&1)
  [ "$?" -eq 1 ] && [ -z "$found" ] && [ -x "\${session_dir%/*}" ] || exit 4
  if [ -e "$session_dir" ]; then
    owns_session || exit 3
    rm -rf -- "$session_dir" || exit 4
  fi
  printf stopped
fi`;

/** Args: `$1` remote loopback port. Reads activeAgentCount from local `/health`. */
const READ_TURNS_SCRIPT = `out=$(curl -qfsS --noproxy '*' --max-time 3 -w '%{http_code}' "http://127.0.0.1:$1/health") || exit 1
case "$out" in
  *200) printf '%s' "\${out%200}" ;;
  *) exit 1 ;;
esac`;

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
  drain?: AbortController | undefined;
  stopping?: Promise<void>;
  stopUnconfirmed?: boolean;
}

type Refusal = Extract<MemberInstallResult, { kind: "member-install-refused" }>;

function refused(reason: MemberInstallRefusalReason, message: string): Refusal {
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

  #registeredServer(serverKey: string, expectedBinding: string): ShieldServer | Refusal {
    if (this.#disposed) return refused("unavailable", "The SSH session controller has shut down.");
    const server = this.#options.servers().find((entry) => String(entry.serverId) === serverKey);
    if (server === undefined) {
      return refused("server-not-found", "That registered SSH server no longer exists.");
    }
    const refusal = this.#options.connection.refusal(server);
    if (refusal !== undefined) {
      return refused("server-unreachable", refusal);
    }
    const binding = serverBindingOf(server, this.#options.connection.pinnedKnownHostsFile(server));
    if (binding !== expectedBinding) {
      return refused(
        "identity-mismatch",
        "The registered SSH server or host key changed since inspection. Inspect it again.",
      );
    }

    return server;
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
    // Reuse an existing active/draining session for this server instead of spawning a duplicate.
    const existingSessionId = this.#sessionByServer.get(serverKey);
    const existingSession =
      existingSessionId === undefined ? undefined : this.#sessions.get(existingSessionId);
    // Once the stop command has left, the old forward cannot be reopened safely.
    if (existingSession?.stopping !== undefined) await existingSession.stopping;
    const server = this.#registeredServer(serverKey, stored.serverBinding);
    if ("kind" in server) return server;
    if (signal.aborted) return refused("unavailable", "Opening the SSH session was cancelled.");
    if (this.#options.now() > stored.expiresAtMs) {
      return refused("plan-expired", "That SSH session review expired. Inspect the server again.");
    }
    // Verification, startup and binding a forward can each outlive the reviewed destination.
    const revalidate = (): Refusal | undefined => {
      if (signal.aborted) return refused("unavailable", "Opening the SSH session was cancelled.");
      const current = this.#registeredServer(serverKey, stored.serverBinding);
      return "kind" in current ? current : undefined;
    };
    if (existingSession !== undefined && existingSession.state !== "closed") {
      if (existingSession.serverBinding !== stored.serverBinding) {
        return refused(
          "identity-mismatch",
          "The registered server or host key changed during the SSH session.",
        );
      }
      if (existingSession.stopUnconfirmed) {
        if (existingSession.drain === undefined) {
          existingSession.drain = new AbortController();
          this.#scheduleCheck(existingSession, existingSession.drain.signal);
        }
        return refused(
          "unavailable",
          "The temporary runtime's shutdown could not be confirmed. Try again after the next check.",
        );
      }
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
      this.#cancelDrain(existingSession);
      if (existingSession.forward === undefined) {
        try {
          existingSession.forward = await this.#openForward(
            server,
            existingSession.remotePort,
            signal,
          );
          const invalid = revalidate();
          if (invalid !== undefined) {
            await this.#beginDrain(existingSession);
            return invalid;
          }
        } catch (error) {
          await this.#beginDrain(existingSession);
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
        const invalid = revalidate();
        if (invalid !== undefined) {
          await forward.close().catch(() => undefined);
          return invalid;
        }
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
        serverBinding: stored.serverBinding,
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
      const current = this.#registeredServer(serverKey, stored.serverBinding);
      if ("kind" in current) return;
      await this.#options.connection
        .run(current, {
          script: STOP_TEMP_SCRIPT,
          args: [sessionDir, String(sessionId), remotePid ?? "0"],
          timeoutMs: 30_000,
          maxOutputBytes: 4 * 1024,
        })
        .catch(() => undefined);
    };

    try {
      const beforeCopy = revalidate();
      if (beforeCopy !== undefined) return beforeCopy;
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
      const beforeVerify = revalidate();
      if (beforeVerify !== undefined) return beforeVerify;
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
      const beforeStart = revalidate();
      if (beforeStart !== undefined) return beforeStart;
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
      const beforeForward = revalidate();
      if (beforeForward !== undefined) {
        await cleanupTemporary();
        return beforeForward;
      }
      forward = await this.#openForward(server, parsedPort, signal);
      const beforePublish = revalidate();
      if (beforePublish !== undefined) {
        await cleanupTemporary();
        return beforePublish;
      }
      const session: ActiveSession = {
        sessionId,
        serverId: server.serverId,
        alias: server.alias,
        serverBinding: stored.serverBinding,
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
    if (session.state === "closed" || session.attachedClients === 0) {
      return { kind: "ssh-host-session", session: toView(session) };
    }
    session.attachedClients -= 1;
    if (session.attachedClients === 0) await this.#beginDrain(session);
    return { kind: "ssh-host-session", session: toView(session) };
  }

  #cancelDrain(session: ActiveSession): void {
    session.drain?.abort();
    session.drain = undefined;
    session.idleDeadlineMs = undefined;
    if (session.idleTimer !== undefined) {
      this.#clear(session.idleTimer);
      session.idleTimer = undefined;
    }
  }

  async #beginDrain(session: ActiveSession): Promise<void> {
    const forward = session.forward;
    session.forward = undefined;
    if (session.ownership === "pre-existing") {
      session.state = "closed";
      this.#sessionByServer.delete(String(session.serverId));
      await forward?.close().catch(() => undefined);
      return;
    }
    session.state = "draining-idle";
    const drain = new AbortController();
    session.drain = drain;
    await forward?.close().catch(() => undefined);
    await this.#evaluateDisconnect(session, drain.signal);
  }

  #scheduleCheck(session: ActiveSession, signal: AbortSignal, deadline?: number): void {
    if (signal.aborted || this.#disposed) return;
    session.idleDeadlineMs = deadline;
    const delay =
      deadline === undefined ? ACTIVE_TURN_RECHECK_MS : Math.max(0, deadline - this.#options.now());
    session.idleTimer = this.#schedule(() => {
      void this.#evaluateDisconnect(session, signal).catch(() => undefined);
    }, delay);
  }

  #drainServer(session: ActiveSession, signal: AbortSignal): ShieldServer | undefined {
    const server = this.#registeredServer(String(session.serverId), session.serverBinding);
    if (!("kind" in server)) return server;
    if (server.reason === "server-unreachable") this.#scheduleCheck(session, signal);
    else this.#cancelDrain(session);
    return undefined;
  }

  async #evaluateDisconnect(session: ActiveSession, signal: AbortSignal): Promise<void> {
    if (this.#disposed || signal.aborted) return;
    const server = this.#drainServer(session, signal);
    if (server === undefined) return;
    if (session.stopUnconfirmed) {
      const state = await this.#checkStop(session, server, signal);
      if (signal.aborted || this.#disposed) return;
      if (state === "stopped") {
        this.#closeTemporary(session);
        return;
      }
      session.stopUnconfirmed = state !== "running";
      this.#scheduleCheck(session, signal);
      return;
    }
    const activeTurns = await this.#readActiveTurns(server, session.remotePort, signal);
    // A reconnect can supersede this probe even if the client has since disconnected again.
    if (this.#disposed || signal.aborted) return;
    if (activeTurns !== undefined) session.activeTurns = activeTurns;
    const decision = decideSshHostDisconnect({
      ownership: session.ownership,
      remainingClients: session.attachedClients,
      activeTurns,
      nowMs: this.#options.now(),
      idleTimeoutMs: session.idleTimeoutMs,
      ...(session.idleDeadlineMs === undefined ? {} : { idleDeadlineMs: session.idleDeadlineMs }),
    });
    if (decision.action === "stop-temporary-now") {
      const current = this.#drainServer(session, signal);
      if (current === undefined) return;
      session.idleDeadlineMs = undefined;
      session.stopping = this.#stopTemporary(session, current, signal);
      await session.stopping;
      delete session.stopping;
    } else if (
      decision.action === "wait-for-active-turns" ||
      decision.action === "schedule-idle-stop"
    ) {
      this.#scheduleCheck(
        session,
        signal,
        decision.action === "schedule-idle-stop" ? decision.stopAtMs : undefined,
      );
    }
  }

  async #readActiveTurns(
    server: ShieldServer,
    port: number,
    signal: AbortSignal,
  ): Promise<number | undefined> {
    try {
      const call = await this.#options.connection.run(server, {
        script: READ_TURNS_SCRIPT,
        args: [String(port)],
        timeoutMs: 10_000,
        maxOutputBytes: 4 * 1024,
        signal,
      });
      if (call.status !== "ran" || call.exitCode !== 0 || call.truncated) return undefined;
      return Option.getOrUndefined(decodeHealth(call.output.toString("utf8")))?.activeAgentCount;
    } catch {
      return undefined;
    }
  }

  async #checkStop(
    session: ActiveSession,
    server: ShieldServer,
    signal: AbortSignal,
  ): Promise<"running" | "stopped" | undefined> {
    if (session.sessionDir === undefined || session.remotePid === undefined) return undefined;
    const call = await this.#options.connection
      .run(server, {
        script: CHECK_TEMP_SCRIPT,
        args: [session.sessionDir, String(session.sessionId), session.remotePid],
        timeoutMs: 10_000,
        maxOutputBytes: 4 * 1024,
        signal,
      })
      .catch(() => undefined);
    if (call?.status !== "ran" || call.exitCode !== 0 || call.truncated) return undefined;
    const status = call.output.toString("utf8");
    return status === "running" || status === "stopped" ? status : undefined;
  }

  async #stopTemporary(
    session: ActiveSession,
    server: ShieldServer,
    signal: AbortSignal,
  ): Promise<void> {
    if (
      session.ownership !== "temporary-ssh" ||
      session.sessionDir === undefined ||
      session.remotePid === undefined
    )
      return;
    const call = await this.#options.connection
      .run(server, {
        script: STOP_TEMP_SCRIPT,
        args: [session.sessionDir, String(session.sessionId), session.remotePid],
        timeoutMs: 30_000,
        maxOutputBytes: 4 * 1024,
      })
      .catch(() => undefined);
    if (call?.status === "ran" && call.exitCode === 0) {
      this.#closeTemporary(session);
      return;
    }
    // Only a refusal before SSH started proves the old runtime is still available.
    session.stopUnconfirmed = !(call?.status === "unreachable" && call.notStarted);
    this.#scheduleCheck(session, signal);
  }

  #closeTemporary(session: ActiveSession): void {
    this.#cancelDrain(session);
    session.state = "closed";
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
    return await openSshHostLoopbackForward({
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
      this.#cancelDrain(session);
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
