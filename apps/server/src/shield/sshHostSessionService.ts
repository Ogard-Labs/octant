import { isDeepStrictEqual } from "node:util";
import { AggregateId, LaunchSessionToken, type WindowId } from "@octant/contracts";
import type {
  MemberInstallCommand,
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
  serverBindingOf,
  startBuildDownload,
  targetOf,
  VERIFY_SCRIPT,
  type MemberInstallRequester,
  type MemberInstallService,
  type MemberServerWork,
} from "./memberInstall";
import { SSH_HOST_LAUNCH_SCRIPT } from "./sshHostLaunch";
import { openSshHostLoopbackForward, type SshLoopbackForward } from "./sshHostLoopbackForward";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeLaunchToken = Schema.decodeUnknownOption(LaunchSessionToken);
const decodeHealth = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      product: Schema.Literal("Octant"),
      status: Schema.Literal("ok"),
      instanceId: Schema.String,
      activeAgentCount: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    }),
  ),
);
const decodeRunningHealth = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      product: Schema.Literal("Octant"),
      status: Schema.Literal("ok"),
      instanceId: Schema.String,
    }),
  ),
);
const PLAN_LIFETIME_MS = 10 * 60 * 1_000;
const PROBE_TIMEOUT_MS = 20_000;
const COPY_TIMEOUT_MS = 10 * 60 * 1_000;
const STEP_TIMEOUT_MS = 2 * 60 * 1_000;
const ACTIVE_TURN_RECHECK_MS = 15_000;
// The sheet renews every 30 seconds. Allow for throttled background timers and transient failures.
const ATTACHMENT_TIMEOUT_MS = 3 * 60 * 1_000;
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
    if [ -n "$hpid" ] && kill -0 "$hpid" 2>/dev/null; then
      instance=$(sed -n 's/.*"instanceId"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$data/octant-host.json" | head -n 1)
      wire=$(sed -n 's/.*"wireVersion"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$data/octant-host.json" | head -n 1)
      owner_instance=$(sed -n 's/.*"instanceId"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$data/run/owner.json" | head -n 1)
      owner_host=$(sed -n 's/.*"hostId"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$data/run/owner.json" | head -n 1)
      [ -n "$instance" ] && [ "$instance" = "$owner_instance" ] && [ "$hid" = "$owner_host" ] && [ -n "$wire" ] || exit 5
      case "$hport" in
        ''|0*|*[!0-9]*) exit 5 ;;
      esac
      [ "$hport" -le 65535 ] || exit 5
      printf 'running=yes\\nrunningPort=%s\\nrunningHostId=%s\\nrunningVersion=%s\\nrunningInstanceId=%s\\nrunningWireVersion=%s\\n' "$hport" "$hid" "$hver" "$instance" "$wire"
      if [ "\${1:-}" = verify ]; then
        health=$(curl -qfsS --noproxy '*' --max-time 3 --max-filesize 8192 -w '%{http_code}' "http://127.0.0.1:$hport/health") || exit 5
        case "$health" in
          *200) printf 'runningHealth=%s\\n' "$(printf '%s' "\${health%200}" | tr -d '\\r\\n')" ;;
          *) exit 5 ;;
        esac
      fi
    fi
  fi
fi
exit 0`;

/** Establish exclusive ownership before the first archive byte can arrive. */
const COPY_TEMP_SCRIPT = `umask 077
parent="\${1%/*}"
mkdir -p -- "$parent" && [ ! -L "$parent" ] && mkdir -- "$1" || exit 2
printf '%s\\n' "$2" > "$1/session-id" || exit 3
${COPY_SCRIPT}`;

/** Read only a private runtime whose owner is the recorded process or its child. */
const TEMP_RUNTIME_DETAILS = `host="$session_dir/data/octant-host.json"
owner="$session_dir/data/run/owner.json"
[ -f "$host" ] && [ ! -L "$host" ] && [ -f "$owner" ] && [ ! -L "$owner" ] || exit 5
port=$(sed -n 's/.*"url"[[:space:]]*:[[:space:]]*"http:\\/\\/127\\.0\\.0\\.1:\\([0-9][0-9]*\\)[^"]*".*/\\1/p' "$host" | head -n 1)
host_id=$(sed -n 's/.*"hostId"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$host" | head -n 1)
instance=$(sed -n 's/.*"instanceId"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$host" | head -n 1)
owner_id=$(sed -n 's/.*"hostId"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$owner" | head -n 1)
owner_instance=$(sed -n 's/.*"instanceId"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$owner" | head -n 1)
owner_pid=$(sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\\([0-9][0-9]*\\).*/\\1/p' "$owner" | head -n 1)
[ -n "$host_id" ] && [ "$host_id" = "$owner_id" ] && [ -n "$instance" ] && [ "$instance" = "$owner_instance" ] || exit 5
case "$owner_pid" in ''|0*|1|*[!0-9]*) exit 5 ;; esac
kill -0 "$owner_pid" 2>/dev/null || exit 5
[ "$pid" = "$owner_pid" ] || [ "$(ps -p "$owner_pid" -o ppid= | tr -d ' ')" = "$pid" ] || exit 5
# The host unlinks its owner receipt on release. A lost SSH reply must not lose the
# verified child identity needed to wait for both processes to exit.
case "$instance" in ''|*[!a-zA-Z0-9._-]*) exit 5 ;; esac
receipt="$session_dir/runtime.owner"
[ ! -L "$receipt" ] || exit 5
if [ ! -e "$receipt" ]; then
  (umask 077; set -C; printf '%s %s %s\\n' "$pid" "$owner_pid" "$instance" > "$receipt") || exit 5
fi
[ -f "$receipt" ] && [ "$(cat "$receipt")" = "$pid $owner_pid $instance" ] || exit 5
printf 'pid=%s\\nownerPid=%s\\nport=%s\\nhostId=%s\\ninstanceId=%s\\n' "$pid" "$owner_pid" "$port" "$host_id" "$instance"`;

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
[ ! -L "$session_dir" ] && [ ! -L "$session_dir/session-id" ] && [ "$(cat "$session_dir/session-id")" = "$session_id" ] || exit 3
mkdir -- "$install_dir" "$data_dir" "$session_dir/logs"
export OCTANT_DATA_DIR="$data_dir" OCTANT_LOGS_DIR="$session_dir/logs" OCTANT_INSTALL_ROOT="$install_dir"
"$unpacked/bin/octant" server install --artifact "$unpacked" --install-root "$install_dir" >/dev/null
cat > "$install_dir/installation.json" <<EOF
{"schemaVersion":1,"owner":"temporary-ssh","origin":"ssh-temporary","installedAt":"$now_iso","updatedAt":"$now_iso"}
EOF
chmod 600 "$install_dir/installation.json"
rm -rf -- "$unpacked" "$session_dir/build.tar.gz"
chosen_port=$("$install_dir/current/lib/runtime/bun" -e 'const s = require("node:net").createServer(); s.listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); });' </dev/null || true)
case "$chosen_port" in
  ''|*[!0-9]*) exit 10 ;;
esac
# Claim runtime.pid exclusively before exec. If cleanup already claimed it, never start.
OCTANT_SERVER_PORT="$chosen_port" nohup sh -c '
  set -eC
  printf "%s\\n" "$$" > "$1/runtime.pid"
  exec "$2/bin/octant" server run --port "$3"
' sh "$session_dir" "$install_dir/current" "$chosen_port" >"$session_dir/server.log" 2>&1 </dev/null &
pid=$!
i=0
while [ "$i" -lt 40 ]; do
  if ! kill -0 "$pid" 2>/dev/null; then
    exit 9
  fi
  if [ -f "$data_dir/octant-host.json" ] && [ -f "$data_dir/run/owner.json" ]; then
    break
  fi
  i=$((i + 1))
  sleep 0.25
done
[ "$(cat "$session_dir/runtime.pid")" = "$pid" ] || exit 5
${TEMP_RUNTIME_DETAILS}`;

/** Scope all removal to the session and, once known, its recorded supervisor and host. */
const TEMP_SESSION_SCOPE = `set -u
session_dir="$1"
session_id="$2"
expected_pid="\${3:-}"
case "$session_dir" in
  */ssh-sessions/"$session_id") ;;
  *) exit 2 ;;
esac
[ ! -L "$session_dir" ] && [ ! -L "\${session_dir%/*}" ] || exit 2
matches() {
  [ -f "$1" ] && [ ! -L "$1" ] && [ "$(cat "$1" 2>/dev/null)" = "$2" ]
}
owns_session() {
  matches "$session_dir/session-id" "$session_id" && matches "$session_dir/runtime.pid" "$expected_pid"
}`;

/** The foreground supervisor forwards TERM. Its exit alone does not prove the child exited. */
const TEMP_PROCESSES = `${TEMP_SESSION_SCOPE}
owner="$session_dir/data/run/owner.json"
owner_pid="\${4:-}"
instance="\${5:-}"
same_owner() {
  [ -f "$owner" ] && [ ! -L "$owner" ] &&
  [ "$(sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\\([0-9][0-9]*\\).*/\\1/p' "$owner")" = "$owner_pid" ] &&
  [ "$(sed -n 's/.*"instanceId"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$owner")" = "$instance" ]
}
running() {
  owns_session && same_owner && kill -0 "$owner_pid" 2>/dev/null &&
  { [ "$owner_pid" = "$expected_pid" ] || [ "$(ps -p "$owner_pid" -o ppid= | tr -d ' ')" = "$expected_pid" ]; }
}
exited() {
  # A failed kill -0 alone can mean permission denied.
  if kill -0 "$1" 2>/dev/null; then return 1; fi
  found=$(ps -p "$1" -o pid= 2>&1)
  [ "$?" -eq 1 ] && [ -z "$found" ]
}
remove_stopped() {
  exited "$expected_pid" && exited "$owner_pid" && [ -x "\${session_dir%/*}" ] || exit 4
  if [ -e "$session_dir" ]; then
    owns_session || exit 3
    if [ -e "$owner" ] || [ -L "$owner" ]; then same_owner || exit 3; fi
    rm -rf -- "$session_dir" || exit 4
  fi
}`;

const STOP_TEMP_SCRIPT = `${TEMP_PROCESSES}
running || exit 3
kill -TERM "$expected_pid" 2>/dev/null || exit 4
i=0
while [ "$i" -lt 20 ] && kill -0 "$expected_pid" 2>/dev/null; do
  i=$((i + 1))
  sleep 0.2
done
remove_stopped`;

const CHECK_TEMP_SCRIPT = `${TEMP_PROCESSES}
if kill -0 "$expected_pid" 2>/dev/null; then
  running || exit 3
  printf running
else
  remove_stopped
  printf stopped
fi`;

/** Never signal on a lost reply. Exclude a late exec, or recover the same runtime for drain. */
const RECOVER_TEMP_SCRIPT = `${TEMP_PROCESSES}
if [ ! -e "$session_dir" ] && { [ "$3" = staged ] || [ -x "\${session_dir%/*}" ]; }; then
  printf stopped
  exit 0
fi
matches "$session_dir/session-id" "$session_id" || exit 3
record="$session_dir/runtime.pid"
[ ! -L "$record" ] || exit 3
if [ "$3" = staged ] && [ -e "$record" ] && ! matches "$record" cancelled; then exit 3; fi
if [ ! -e "$record" ] || matches "$record" cancelled; then
  for receipt in "$session_dir/runtime.owner" "$session_dir/data/octant-host.json" "$session_dir/data/run/owner.json"; do
    [ ! -e "$receipt" ] && [ ! -L "$receipt" ] || exit 3
  done
fi
if [ ! -e "$record" ]; then
  (set -C; printf cancelled > "$record") || exit 3
fi
if matches "$record" cancelled; then
  rm -rf -- "$session_dir" || exit 4
  printf stopped
  exit 0
fi
[ -f "$record" ] || exit 3
pid=$(cat "$record")
case "$pid" in ''|0*|1|*[!0-9]*) exit 3 ;; esac
expected_pid="$pid"
owns_session || exit 3
if ! kill -0 "$expected_pid" 2>/dev/null; then
  receipt="$session_dir/runtime.owner"
  [ -f "$receipt" ] && [ ! -L "$receipt" ] || exit 3
  read -r recorded_pid owner_pid instance < "$receipt" || exit 3
  [ "$recorded_pid" = "$expected_pid" ] && matches "$receipt" "$expected_pid $owner_pid $instance" || exit 3
  case "$owner_pid" in ''|0*|1|*[!0-9]*) exit 3 ;; esac
  case "$instance" in ''|*[!a-zA-Z0-9._-]*) exit 3 ;; esac
  remove_stopped
  printf stopped
  exit 0
fi
${TEMP_RUNTIME_DETAILS}`;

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
  readonly hasInterruptedAdoption?: MemberInstallService["hasInterruptedAdoption"];
  readonly supportedWireVersion?: string;
  readonly sshPath?: string;
  readonly controllerPort?: number;
  readonly allowedRendererHttpOrigin?: string | null;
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

interface ReviewedLogin {
  readonly remoteUser: string;
  readonly remoteUid: string;
  readonly stateRoot: string;
  readonly dataRoot: string;
}

interface StoredPlan {
  readonly plan: SshHostSessionPlan;
  readonly login: ReviewedLogin;
  readonly serverBinding: string;
  readonly instanceId: string | undefined;
  readonly build?: { readonly path: string; readonly sha256: string };
  readonly expiresAtMs: number;
}

interface Attachment {
  readonly windowId: WindowId | undefined;
  readonly lifetime: AbortController;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly expiresAt: number;
}

interface TemporaryBootstrap {
  readonly sessionId: AggregateId;
  readonly sessionDir: string;
  readonly serverId: AggregateId;
  readonly alias: ShieldServer["alias"];
  readonly serverBinding: string;
  readonly login: ReviewedLogin;
  readonly version: string;
  readonly buildSha256: string;
  readonly idleTimeoutMs: number;
}

interface BootstrapRecovery {
  readonly bootstrap: TemporaryBootstrap;
  readonly phase: "staged" | "starting";
  paused: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

interface ActiveSession {
  readonly login: ReviewedLogin;
  readonly installOwner: string;
  readonly sessionId: AggregateId;
  readonly serverId: AggregateId;
  readonly alias: ShieldServer["alias"];
  readonly serverBinding: string;
  readonly ownership: SshHostSessionOwnership;
  readonly version: string;
  readonly remotePort: number;
  readonly hostId?: string;
  readonly fingerprint?: string | undefined;
  readonly instanceId?: string | undefined;
  readonly buildSha256?: string;
  readonly sessionDir?: string;
  readonly remotePid?: string;
  readonly ownerPid?: string;
  readonly idleTimeoutMs: number;
  state: SshHostSessionView["state"];
  legacyClients: number;
  readonly attachments: Map<AggregateId, Attachment>;
  activeTurns: number;
  idleDeadlineMs?: number | undefined;
  forward?: SshLoopbackForward | undefined;
  idleTimer?: ReturnType<typeof setTimeout> | undefined;
  drain?: AbortController | undefined;
  stopping?: Promise<void>;
  stopUnconfirmed?: boolean;
}

function attachedClients(session: ActiveSession): number {
  return session.legacyClients + session.attachments.size;
}

type Refusal = Extract<MemberInstallResult, { kind: "member-install-refused" }>;

function refused(reason: MemberInstallRefusalReason, message: string): Refusal {
  return { kind: "member-install-refused", reason, message };
}

function parseKeyValues(text: string): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const line of text.split("\n")) {
    const idx = line.indexOf("=");
    if (idx > 0) map.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
  }
  return map;
}

function temporaryRuntime(output: string) {
  const started = parseKeyValues(output);
  const remotePid = started.get("pid") ?? "";
  const ownerPid = started.get("ownerPid") ?? "";
  const remotePort = Number(started.get("port"));
  const hostId = started.get("hostId") ?? "";
  const instanceId = started.get("instanceId") ?? "";
  if (
    !SAFE_PID.test(remotePid) ||
    remotePid === "1" ||
    !SAFE_PID.test(ownerPid) ||
    ownerPid === "1" ||
    !Number.isSafeInteger(remotePort) ||
    remotePort < MIN_LOOPBACK_PORT ||
    remotePort > MAX_LOOPBACK_PORT ||
    !SAFE_HOST_ID.test(hostId) ||
    !SAFE_HOST_ID.test(instanceId)
  )
    return undefined;
  return { remotePid, ownerPid, remotePort, hostId, instanceId };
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
  const wireVersion = [values.get("wireVersion"), values.get("runningWireVersion")].find(
    (version) => version && version !== supportedWireVersion,
  );
  const installedVersion = values.get("version") ?? "";
  if (wireVersion !== undefined) {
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
  readonly #recoveries = new Map<string, BootstrapRecovery>();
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
    const serverBinding = serverBindingOf(
      server,
      this.#options.connection.pinnedKnownHostsFile(server),
    );
    const inspection = await this.#probe(server, serverBinding, signal, false);
    if (inspection.kind !== "inspected") return inspection;
    const { target, login, system, existing, instanceId } = inspection;

    let build: StoredPlan["build"];
    let availableBuild: SshHostSessionPlan["availableBuild"];
    if (existing.kind === "none" || existing.kind === "installed-stopped") {
      const candidate = await this.#options.builds.find(target);
      if (candidate !== undefined) {
        const checked = await this.#options.builds.check(candidate, target);
        if (checked.status === "verified") {
          build = { path: candidate, sha256: checked.sha256 };
          availableBuild = {
            version: checked.version,
            ring: checked.ring,
            signature: "verified",
          };
        }
      } else {
        const download = startBuildDownload(
          this.#options.builds,
          { target },
          signal,
          refused("no-build", "No signed build is available."),
        );
        if (download.kind === "member-build-download") return download;
      }
    }

    if (signal.aborted) return refused("unavailable", "The SSH inspection was cancelled.");
    const current = this.#registeredServer(serverId, serverBinding);
    if ("kind" in current) return current;
    const canRetryInstall =
      existing.kind === "running-compatible" &&
      instanceId !== undefined &&
      this.#options.hasInterruptedAdoption?.(
        serverBinding,
        login.stateRoot,
        existing.version,
        existing.hostId,
        instanceId,
      ) === true;
    const recommendedAction = recommendSshHostAction({
      existing,
      hasVerifiedBuild: build !== undefined,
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
      remoteUser: login.remoteUser,
      system,
      target,
      existing,
      ...(canRetryInstall ? { canRetryInstall: true } : {}),
      ...(availableBuild === undefined ? {} : { availableBuild }),
      recommendedAction,
      consequences,
    };
    this.#plans.set(String(planId), {
      plan,
      login,
      serverBinding,
      instanceId,
      ...(build === undefined ? {} : { build }),
      expiresAtMs: this.#options.now() + PLAN_LIFETIME_MS,
    });
    return { kind: "ssh-host-session-plan", plan };
  }

  async #probe(server: ShieldServer, binding: string, signal: AbortSignal, verify: boolean) {
    const call = await this.#options.connection.run(server, {
      script: SSH_SESSION_PROBE_SCRIPT,
      admissionCurrent: () => !("kind" in this.#registeredServer(server.serverId, binding)),
      args: verify ? ["verify"] : [],
      freshConnection: true,
      timeoutMs: PROBE_TIMEOUT_MS,
      maxOutputBytes: 16 * 1024,
      signal,
    });
    if (call.status !== "ran" || call.exitCode !== 0 || call.truncated) {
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
    const instanceId = values.get("runningInstanceId");
    if (
      values.get("running") === "yes" &&
      (existing.kind === "none" || existing.kind === "installed-stopped")
    ) {
      return refused("identity-mismatch", "The running computer could not be identified.");
    }
    if (existing.kind === "running-compatible") {
      if (
        !instanceId ||
        !SAFE_HOST_ID.test(instanceId) ||
        (verify &&
          Option.getOrUndefined(decodeRunningHealth(values.get("runningHealth") ?? ""))
            ?.instanceId !== instanceId)
      ) {
        return refused(
          "identity-mismatch",
          "The running computer could not be verified. Inspect it again.",
        );
      }
    }
    return {
      kind: "inspected" as const,
      system,
      target,
      login: {
        stateRoot,
        remoteUser,
        remoteUid: values.get("remoteUid") ?? "",
        dataRoot: values.get("data") ?? "",
      },
      existing,
      instanceId,
    };
  }

  async open(
    input: {
      readonly planId: string;
      readonly mode: SshHostSessionMode;
      readonly expectedHostId?: string;
      readonly expectedFingerprint?: string;
      readonly idleTimeoutMinutes?: number;
      readonly renewableAttachment?: true;
      readonly windowId?: WindowId;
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
      readonly renewableAttachment?: true;
      readonly windowId?: WindowId;
    },
    signal: AbortSignal,
  ): Promise<MemberInstallResult> {
    const serverKey = String(stored.plan.serverId);
    const recovery = this.#recoveries.get(serverKey);
    if (recovery !== undefined) {
      if (recovery.paused && recovery.bootstrap.serverBinding === stored.serverBinding) {
        await this.#recoverBootstrap(recovery);
      }
      if (this.#recoveries.has(serverKey)) {
        return refused(
          "unavailable",
          "Octant is checking an interrupted temporary startup. Try again later.",
        );
      }
    }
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
    // Sharing a forward is still an attachment to the reviewed destination.
    const decision = decideSshHostSessionOpen({
      existing: stored.plan.existing,
      requestedMode: input.mode,
      hasVerifiedBuild: stored.build !== undefined,
      ...(input.expectedHostId === undefined ? {} : { expectedHostId: input.expectedHostId }),
      ...(input.expectedFingerprint === undefined
        ? {}
        : { expectedFingerprint: input.expectedFingerprint }),
    });
    if (!decision.allowed) {
      return refused(decision.reason, decision.message);
    }

    // The plan describes what the person reviewed. Check the actual listener and
    // current receipts again, even when reusing an already-open tunnel.
    const fresh = await this.#probe(server, stored.serverBinding, signal, true);
    if (fresh.kind !== "inspected") return fresh;
    if (
      !isDeepStrictEqual(fresh.login, stored.login) ||
      fresh.system !== stored.plan.system ||
      fresh.instanceId !== stored.instanceId ||
      !isDeepStrictEqual(fresh.existing, stored.plan.existing)
    ) {
      return refused(
        "identity-mismatch",
        "The destination changed since inspection. Review it again.",
      );
    }
    // An idle stop may have started while the probe was running.
    if (existingSession?.stopping !== undefined) await existingSession.stopping;
    const invalid = revalidate();
    if (invalid !== undefined) return invalid;
    if (this.#options.now() > stored.expiresAtMs) {
      return refused("plan-expired", "That SSH session review expired. Inspect the server again.");
    }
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
      const reviewed = stored.plan.existing;
      if (
        existingSession.ownership !== decision.ownership ||
        !isDeepStrictEqual(existingSession.login, stored.login) ||
        (input.expectedHostId !== undefined && existingSession.hostId !== input.expectedHostId) ||
        (reviewed.kind === "running-compatible" &&
          (existingSession.hostId !== reviewed.hostId ||
            existingSession.installOwner !== reviewed.owner ||
            existingSession.version !== reviewed.version ||
            existingSession.instanceId !== stored.instanceId ||
            existingSession.fingerprint !== reviewed.fingerprint ||
            existingSession.remotePort !== reviewed.listenPort))
      ) {
        return refused(
          "identity-mismatch",
          "The open SSH connection does not match this review. Inspect the destination again.",
        );
      }
      if (existingSession.buildSha256 !== stored.build?.sha256) {
        return refused(
          "build-unverified",
          "A different temporary build is still running on this server.",
        );
      }
      if (existingSession.ownership === "temporary-ssh") {
        const health = await this.#temporaryHealth(server, existingSession, signal);
        const invalid = revalidate();
        if (invalid !== undefined) return invalid;
        if (
          existingSession.stopping !== undefined ||
          existingSession.stopUnconfirmed ||
          this.#sessionByServer.get(serverKey) !== existingSession.sessionId
        ) {
          return refused("unavailable", "The temporary runtime is shutting down. Try again.");
        }
        if (health === undefined) {
          // A failed observation also invalidates an idle interval already in progress.
          if (existingSession.drain !== undefined) {
            this.#cancelDrain(existingSession);
            existingSession.drain = new AbortController();
            this.#scheduleCheck(existingSession, existingSession.drain.signal);
          }
          return refused("unavailable", "The temporary Octant instance could not be verified.");
        }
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
      return this.#attach(existingSession, input.renewableAttachment, input.windowId);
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
        login: stored.login,
        installOwner: stored.plan.existing.owner,
        version,
        remotePort: listenPort,
        hostId,
        fingerprint: stored.plan.existing.fingerprint,
        instanceId: stored.instanceId,
        idleTimeoutMs,
        state: "connected",
        legacyClients: 0,
        attachments: new Map(),
        activeTurns: 0,
        forward,
      };
      this.#sessions.set(String(sessionId), session);
      this.#sessionByServer.set(serverKey, String(sessionId));
      return this.#attach(session, input.renewableAttachment, input.windowId);
    }

    // Start temporary session-owned runtime from the controller-verified signed archive.
    if (stored.build === undefined) {
      return refused("no-build", "No verified signed headless build is available.");
    }
    const checked = await this.#options.builds.check(stored.build.path, stored.plan.target);
    if (checked.status !== "verified") {
      return refused("build-unverified", `Headless build failed verification (${checked.reason}).`);
    }
    if (checked.sha256 !== stored.build.sha256) {
      return refused(
        "build-unverified",
        "The verified build changed since inspection. Review it again.",
      );
    }
    const sessionDir = `${stored.login.stateRoot}/ssh-sessions/${String(sessionId)}`;
    const bootstrap: TemporaryBootstrap = {
      sessionId,
      sessionDir,
      serverId: server.serverId,
      alias: server.alias,
      serverBinding: stored.serverBinding,
      login: stored.login,
      version: checked.version,
      buildSha256: checked.sha256,
      idleTimeoutMs,
    };
    const beforeCopy = revalidate();
    if (beforeCopy !== undefined) return beforeCopy;
    let session: ActiveSession | undefined;
    let phase: BootstrapRecovery["phase"] = "staged";
    let mayOwnFolder = true;
    try {
      const copyCall = await this.#options.connection.run(server, {
        script: COPY_TEMP_SCRIPT,
        admissionCurrent: () => revalidate() === undefined,
        args: [sessionDir, String(sessionId)],
        stdin: checked.bytes,
        timeoutMs: COPY_TIMEOUT_MS,
        maxOutputBytes: 4 * 1024,
        signal,
      });
      if (
        copyCall.status !== "ran" ||
        copyCall.exitCode !== 0 ||
        copyCall.truncated ||
        copyCall.output.toString("utf8").trim() !== checked.sha256
      ) {
        // A refused mkdir never gave this attempt authority over the existing path.
        mayOwnFolder =
          !(copyCall.status === "ran" && copyCall.exitCode === 2) &&
          !(copyCall.status === "unreachable" && copyCall.notStarted);
        return refused(
          "server-unreachable",
          "Could not copy and verify the signed headless archive over SSH.",
        );
      }
      const beforeVerify = revalidate();
      if (beforeVerify !== undefined) return beforeVerify;
      const verifyCall = await this.#options.connection.run(server, {
        script: VERIFY_SCRIPT,
        admissionCurrent: () => revalidate() === undefined,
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
        verifyCall.truncated ||
        unpackedDir === "" ||
        manifestHash !== checked.manifestSha256 ||
        sigHash !== checked.signatureSha256
      ) {
        return refused(
          "build-unverified",
          "Unpacked remote archive did not match the verified manifest and signature digests.",
        );
      }
      const beforeStart = revalidate();
      if (beforeStart !== undefined) return beforeStart;
      phase = "starting";
      const startCall = await this.#options.connection.run(server, {
        script: START_TEMP_SCRIPT,
        admissionCurrent: () => revalidate() === undefined,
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
      if (startCall.status !== "ran" || startCall.exitCode !== 0 || startCall.truncated) {
        return refused(
          "unavailable",
          "Could not start the temporary Octant runtime on the remote server.",
        );
      }
      const runtime = temporaryRuntime(startCall.output.toString("utf8"));
      if (runtime === undefined) {
        return refused("unavailable", "Octant could not identify the temporary runtime.");
      }
      session = this.#trackTemporary(bootstrap, runtime);
      const beforeForward = revalidate();
      if (beforeForward !== undefined) return beforeForward;
      session.forward = await this.#openForward(server, runtime.remotePort, signal);
      const beforePublish = revalidate();
      if (beforePublish !== undefined) return beforePublish;
      return this.#attach(session, input.renewableAttachment, input.windowId);
    } catch (error) {
      return refused(
        "server-unreachable",
        error instanceof Error ? error.message : "SSH session bootstrap was interrupted.",
      );
    } finally {
      // The originating request may have been cancelled. Cleanup has its own lifetime.
      if (session !== undefined) {
        if (attachedClients(session) === 0) await this.#beginDrain(session);
      } else if (mayOwnFolder && !this.#disposed) {
        const recovery = { bootstrap, phase, paused: false };
        this.#recoveries.set(serverKey, recovery);
        await this.#recoverBootstrap(recovery);
      }
    }
  }

  #trackTemporary(
    bootstrap: TemporaryBootstrap,
    runtime: NonNullable<ReturnType<typeof temporaryRuntime>>,
  ): ActiveSession {
    const session: ActiveSession = {
      ...bootstrap,
      ...runtime,
      ownership: "temporary-ssh",
      installOwner: "temporary-ssh",
      state: "starting",
      legacyClients: 0,
      attachments: new Map(),
      activeTurns: 0,
    };
    this.#sessions.set(session.sessionId, session);
    this.#sessionByServer.set(session.serverId, session.sessionId);
    return session;
  }

  async #recoverBootstrap(recovery: BootstrapRecovery): Promise<void> {
    const { bootstrap } = recovery;
    const { serverId, serverBinding, sessionDir, sessionId } = bootstrap;
    recovery.paused = false;
    const current = this.#registeredServer(serverId, serverBinding);
    if ("kind" in current && current.reason !== "server-unreachable") {
      recovery.paused = true;
      return;
    }
    if (!("kind" in current)) {
      const call = await this.#options.connection
        .run(current, {
          script: RECOVER_TEMP_SCRIPT,
          args: [sessionDir, sessionId, recovery.phase],
          timeoutMs: 10_000,
          maxOutputBytes: 4 * 1024,
          admissionCurrent: () => !("kind" in this.#registeredServer(serverId, serverBinding)),
        })
        .catch(() => undefined);
      if (this.#disposed) return;
      if (call?.status === "ran" && call.exitCode === 0 && !call.truncated) {
        const output = call.output.toString("utf8");
        if (output === "stopped") {
          this.#recoveries.delete(serverId);
          return;
        }
        const runtime = temporaryRuntime(output);
        if (recovery.phase === "starting" && runtime !== undefined) {
          this.#recoveries.delete(serverId);
          await this.#beginDrain(this.#trackTemporary(bootstrap, runtime));
          return;
        }
      }
    }
    // A lost SSH reply or an incomplete receipt does not prove that startup failed.
    recovery.timer = this.#schedule(() => {
      void this.#recoverBootstrap(recovery).catch(() => undefined);
    }, ACTIVE_TURN_RECHECK_MS);
  }

  #attach(session: ActiveSession, renewable?: true, windowId?: WindowId): MemberInstallResult {
    session.state = "connected";
    const attachmentId = renewable ? decodeAggregateId(this.#options.uuid()) : undefined;
    if (attachmentId === undefined) session.legacyClients += 1;
    else this.#renew(session, attachmentId, windowId);
    return { kind: "ssh-host-session", session: toView(session, attachmentId) };
  }

  #renew(session: ActiveSession, attachmentId: AggregateId, windowId?: WindowId): void {
    const previous = session.attachments.get(attachmentId);
    if (previous !== undefined) this.#clear(previous.timer);
    const timer = this.#schedule(() => {
      if (this.#disposed || session.attachments.get(attachmentId)?.timer !== timer) return;
      void this.#release(session, attachmentId).catch(() => undefined);
    }, ATTACHMENT_TIMEOUT_MS);
    session.attachments.set(attachmentId, {
      timer,
      expiresAt: this.#options.now() + ATTACHMENT_TIMEOUT_MS,
      lifetime: previous?.lifetime ?? new AbortController(),
      windowId: previous?.windowId ?? windowId,
    });
  }

  #reservedOrigin(port: number): boolean {
    return (
      port === 80 ||
      port === this.#options.controllerPort ||
      this.#options.allowedRendererHttpOrigin === `http://127.0.0.1:${port}`
    );
  }

  /** Only the local window that attached can request a fresh browser launch. */
  async launch(
    command: Extract<MemberInstallCommand, { kind: "launch-ssh-host-session" }>,
    admission: {
      readonly windowId: WindowId;
      readonly current: () => boolean;
      readonly signal: AbortSignal;
    },
  ): Promise<MemberInstallResult> {
    const { sshSessionId, attachmentId } = command;
    const session = this.#sessions.get(sshSessionId);
    const attachment = session?.attachments.get(attachmentId);
    if (
      !command.confirmLaunch ||
      !session ||
      !attachment ||
      !attachment.windowId ||
      attachment.windowId !== admission.windowId
    ) {
      return refused("session-not-found", "Open a new SSH connection in this window.");
    }
    const forward = session.forward;
    const signal = AbortSignal.any([admission.signal, attachment.lifetime.signal]);
    const validate = (): ShieldServer | Refusal => {
      const live = session.attachments.get(attachmentId);
      if (
        signal.aborted ||
        !admission.current() ||
        session.state !== "connected" ||
        live?.lifetime !== attachment.lifetime ||
        live.expiresAt <= this.#options.now() ||
        this.#sessionByServer.get(session.serverId) !== session.sessionId
      ) {
        return refused("session-not-found", "This SSH attachment ended. Review the server again.");
      }
      if (
        !forward ||
        forward !== session.forward ||
        this.#reservedOrigin(session.remotePort) ||
        forward.localPort !== session.remotePort ||
        forward.localEndpoint !== `http://127.0.0.1:${session.remotePort}` ||
        !forward.ownsTargetOrigin?.()
      ) {
        return refused(
          "unavailable",
          "The matching local port is unavailable. You can still use the SSH connection.",
        );
      }
      return this.#registeredServer(session.serverId, session.serverBinding);
    };
    const server = validate();
    if ("kind" in server) return server;
    const { login, hostId, instanceId, installOwner, ownership } = session;
    if (
      !hostId ||
      !instanceId ||
      !SAFE_HOST_ID.test(instanceId) ||
      !login.remoteUid ||
      !login.dataRoot ||
      installOwner === "unknown" ||
      (ownership === "temporary-ssh") !== (installOwner === "temporary-ssh") ||
      this.#options.connection.pinnedKnownHostsFile(server) === "/dev/null"
    ) {
      return refused("identity-mismatch", "Octant could not verify the owner of this SSH session.");
    }
    // Use only reviewed facts. There is no caller-supplied URL, login, command or secret.
    const call = await this.#options.connection
      .run(server, {
        script: SSH_HOST_LAUNCH_SCRIPT,
        freshConnection: true,
        admissionCurrent: () => !("kind" in validate()),
        stdin: Buffer.from(
          JSON.stringify({
            uid: login.remoteUid,
            user: login.remoteUser,
            dataRoot: login.dataRoot,
            stateRoot: login.stateRoot,
            hostId,
            instanceId,
            port: session.remotePort,
            version: session.version,
            wire: this.#supportedWire,
            owner: installOwner,
            ...(ownership === "temporary-ssh"
              ? { sessionId: session.sessionId, remotePid: session.remotePid }
              : {}),
          }),
        ),
        timeoutMs: PROBE_TIMEOUT_MS,
        maxOutputBytes: 43,
        signal,
      })
      .catch(() => undefined);
    const current = validate();
    if ("kind" in current) return current;
    // Never reflect an SSH diagnostic, unexpected output or parse error to the client.
    if (call?.status === "ran" && call.exitCode === 0 && !call.truncated) {
      const token = decodeLaunchToken(call.output.toString("utf8"));
      if (Option.isSome(token)) return { kind: "ssh-host-launch", launchToken: token.value };
    }
    return refused(
      "unavailable",
      "Octant could not verify a browser launch on this server. The SSH connection is still available.",
    );
  }

  read(
    sessionId: string,
    requester: MemberInstallRequester,
    attachmentId?: AggregateId,
  ): MemberInstallResult {
    if (requester.kind !== "person") {
      return refused("not-the-person", "Only the host's own person can inspect an SSH session.");
    }
    const session = this.#sessions.get(sessionId);
    if (session === undefined) {
      return refused("session-not-found", "SSH session not found.");
    }
    if (attachmentId !== undefined) {
      const attachment = session.attachments.get(attachmentId);
      if (this.#disposed || !attachment || attachment.expiresAt <= this.#options.now()) {
        return refused("session-not-found", "This SSH attachment ended. Review the server again.");
      }
      // A heartbeat also confirms the isolated browser may stay open. Never
      // extend the lease for a destination the forward can no longer use.
      const current = this.#registeredServer(session.serverId, session.serverBinding);
      if ("kind" in current) return current;
      this.#renew(session, attachmentId);
    }
    return { kind: "ssh-host-session", session: toView(session, attachmentId) };
  }

  async disconnect(
    sessionId: string,
    requester: MemberInstallRequester,
    attachmentId?: AggregateId,
  ): Promise<MemberInstallResult> {
    if (requester.kind !== "person") {
      return refused("not-the-person", "Only the host's own person can disconnect an SSH session.");
    }
    const session = this.#sessions.get(sessionId);
    if (session === undefined) {
      return refused("session-not-found", "SSH session not found.");
    }
    await this.#release(session, attachmentId);
    return { kind: "ssh-host-session", session: toView(session) };
  }

  async #release(session: ActiveSession, attachmentId?: AggregateId): Promise<void> {
    if (session.state === "closed") return;
    // A retry or a late close cannot consume another attachment, including a legacy client's.
    if (attachmentId === undefined) {
      if (session.legacyClients === 0) return;
      session.legacyClients -= 1;
    } else {
      const attachment = session.attachments.get(attachmentId);
      if (attachment === undefined) return;
      this.#clear(attachment.timer);
      attachment.lifetime.abort();
      session.attachments.delete(attachmentId);
    }
    if (attachedClients(session) === 0) await this.#beginDrain(session);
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
    const activeTurns = (await this.#temporaryHealth(server, session, signal))?.activeAgentCount;
    // A reconnect can supersede this probe even if the client has since disconnected again.
    if (this.#disposed || signal.aborted) return;
    if (activeTurns !== undefined) session.activeTurns = activeTurns;
    const decision = decideSshHostDisconnect({
      ownership: session.ownership,
      remainingClients: attachedClients(session),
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

  async #temporaryHealth(server: ShieldServer, session: ActiveSession, signal: AbortSignal) {
    if (!session.instanceId) return undefined;
    try {
      const call = await this.#options.connection.run(server, {
        script: READ_TURNS_SCRIPT,
        admissionCurrent: () =>
          !("kind" in this.#registeredServer(session.serverId, session.serverBinding)),
        args: [String(session.remotePort)],
        timeoutMs: 10_000,
        maxOutputBytes: 4 * 1024,
        signal,
      });
      if (call.status !== "ran" || call.exitCode !== 0 || call.truncated) return undefined;
      const health = Option.getOrUndefined(decodeHealth(call.output.toString("utf8")));
      return health?.instanceId === session.instanceId ? health : undefined;
    } catch {
      return undefined;
    }
  }

  async #checkStop(
    session: ActiveSession,
    server: ShieldServer,
    signal: AbortSignal,
  ): Promise<"running" | "stopped" | undefined> {
    if (!session.sessionDir || !session.remotePid || !session.ownerPid || !session.instanceId)
      return undefined;
    const call = await this.#options.connection
      .run(server, {
        script: CHECK_TEMP_SCRIPT,
        admissionCurrent: () =>
          !("kind" in this.#registeredServer(session.serverId, session.serverBinding)),
        args: [
          session.sessionDir,
          session.sessionId,
          session.remotePid,
          session.ownerPid,
          session.instanceId,
        ],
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
      !session.remotePid ||
      !session.ownerPid ||
      !session.instanceId
    )
      return;
    const call = await this.#options.connection
      .run(server, {
        script: STOP_TEMP_SCRIPT,
        admissionCurrent: () =>
          !signal.aborted &&
          !("kind" in this.#registeredServer(session.serverId, session.serverBinding)),
        args: [
          session.sessionDir,
          session.sessionId,
          session.remotePid,
          session.ownerPid,
          session.instanceId,
        ],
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
    const binding = serverBindingOf(server, pinnedKnownHosts);
    return await openSshHostLoopbackForward({
      avoidTargetOrigin: this.#reservedOrigin(remotePort),
      stillRegistered: () => !("kind" in this.#registeredServer(String(server.serverId), binding)),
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
    for (const recovery of this.#recoveries.values()) {
      if (recovery.timer !== undefined) this.#clear(recovery.timer);
    }
    this.#recoveries.clear();
    for (const session of this.#sessions.values()) {
      this.#cancelDrain(session);
      for (const attachment of session.attachments.values()) {
        this.#clear(attachment.timer);
        attachment.lifetime.abort();
      }
      session.attachments.clear();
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

function toView(session: ActiveSession, attachmentId?: AggregateId): SshHostSessionView {
  return {
    sessionId: session.sessionId,
    ...(attachmentId === undefined ? {} : { attachmentId }),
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
    attachedClients: attachedClients(session),
    activeTurns: session.activeTurns,
    ...(session.idleDeadlineMs === undefined
      ? {}
      : { idleShutdownAt: new Date(session.idleDeadlineMs).toISOString() }),
  };
}
