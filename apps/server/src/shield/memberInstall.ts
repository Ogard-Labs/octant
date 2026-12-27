import { createHash } from "node:crypto";
import { AggregateId, type EventActor } from "@octant/contracts";
import {
  MEMBER_INSTALL_STEPS,
  type InstalledComputerIdentity,
  type MemberInstallAddressOption,
  type MemberInstallFailure,
  type MemberInstallPlan,
  type MemberInstallProgress,
  type MemberInstallRefusalReason,
  type MemberInstallResult,
  type MemberInstallStep,
  type MemberInstallStepState,
  type MemberInstallTarget,
  type ShieldServer,
} from "@octant/contracts/shield-servers";
import { classifyRemoteListenerAddress, COMMAND_LINE_LISTENER_PORT } from "@octant/domain";
import { Schema } from "effect";
import type {
  ServerAddress,
  ServerCall,
  ServerConnection,
} from "../serverProjects/serverConnection";
import type { HeadlessBuildCheck, HeadlessBuilds } from "./headlessBuilds";
import type { ShieldServerStore } from "./shieldServerStore";

/**
 * Makes a registered server an Octant computer over SSH. Canonical:
 * docs/design/hub-and-spokes.md § Adding a computer over SSH.
 *
 * Preparing reads the server over its own SSH connection (`uname -sm`, its
 * login's data folder, its private addresses) and checks this computer's
 * signed build, and changes nothing on the server. When no build for the
 * server's target is on this computer, it starts downloading one from this
 * computer's ring instead, and the sheet prepares again once it is ready. Only the person's one
 * confirmation runs anything: the build is copied and its digest checked,
 * the copy is recognized as the build checked here, `octant server install`
 * checks the signature again and installs into the login's data folder, the
 * user service starts, the listener comes up on the private address the
 * person picked. Verify its identity at the exact address and pin observed
 * over SSH. This records a maintenance target without pairing any client.
 */

/** Who confirms the sheet. Only the host's own person may: a local window or a device they paired. */
export type MemberInstallRequester =
  /**
   * A window on this computer or a device its person paired, with the actor
   * the route resolved from that principal: the local person, or the device.
   */
  | { readonly kind: "person"; readonly actor: EventActor }
  /** A device the hub's roster introduced, or one whose pairing the journal does not prove. */
  | { readonly kind: "restricted-device" }
  | { readonly kind: "agent-grant" }
  /** A routine or another turn the host started on its own. */
  | { readonly kind: "routine" };

export function serverBindingOf(server: ShieldServer, pinnedKnownHosts?: string): string {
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

export interface MemberInstallOptions {
  /** The account's registered servers, read now. */
  readonly servers: () => ReadonlyArray<ShieldServer>;
  readonly connection: Pick<ServerConnection, "run" | "pinnedKnownHostsFile">;
  readonly builds: HeadlessBuilds;
  readonly identify: (input: {
    readonly address: string;
    readonly port: number;
    readonly output: string;
    readonly version: string;
  }) => Promise<InstalledComputerIdentity | undefined>;
  readonly journal: Pick<ShieldServerStore, "recordMemberInstall">;
  /** Shared with updates and removals, so only one of them runs on a server at a time. */
  readonly work?: MemberServerWork;
  readonly uuid: () => string;
  readonly now: () => number;
}

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);

/** The private listener's port, as `octant server install --pair` uses. */
const LISTEN_PORT = COMMAND_LINE_LISTENER_PORT;
const PLAN_LIFETIME_MS = 15 * 60 * 1_000;
const PROBE_TIMEOUT_MS = 20_000;
const COPY_TIMEOUT_MS = 10 * 60 * 1_000;
const STEP_TIMEOUT_MS = 5 * 60 * 1_000;
const SHORT_STEP_TIMEOUT_MS = 2 * 60 * 1_000;
const EXISTING_INSTALL_MESSAGE =
  "This computer already has an Octant installation or service. Start or update it with its existing manager, then inspect again and reuse the running copy over SSH.";
const UNPROVEN_SERVICE_MESSAGE =
  "Octant could not verify the original user service. Check it with its existing manager, then inspect again.";

/** A fresh SSH adoption must not switch another copy or replace its user service. */
const ADOPTION_TARGET = `case "$(uname -s)" in
  Darwin) state="$HOME/Library/Application Support/Octant" ;;
  *) state="\${XDG_STATE_HOME:-$HOME/.local/state}/octant" ;;
esac
default_location() {
  [ -z "\${OCTANT_DATA_DIR:-}" ] && [ -z "\${OCTANT_INSTALL_ROOT:-}" ] &&
    [ ! -e "$HOME/.octant/data-location.json" ] && [ ! -L "$HOME/.octant/data-location.json" ] || return 1
  case "$(uname -s)" in
    Darwin)
      manager=launchd
      data="$HOME/Library/Application Support/Octant"
      config="$data/config"
      unit="$HOME/Library/LaunchAgents/app.octant.server.plist" ;;
    *)
      manager=systemd
      data="\${XDG_DATA_HOME:-$HOME/.local/share}/octant"
      config="\${XDG_CONFIG_HOME:-$HOME/.config}/octant"
      unit="$HOME/.config/systemd/user/octant.service"
      for file in /opt/octant-headless /usr/bin/octant /usr/lib/systemd/user/octant.service \\
        /usr/local/lib/systemd/user/octant.service /etc/systemd/user/octant.service \\
        "$HOME/.local/share/systemd/user/octant.service"; do
        if [ -e "$file" ] || [ -L "$file" ]; then return 1; fi
      done ;;
  esac
  receipt="$data/run/owner.json"
}
folder_proof() {
  default_location || return 1
  case "$state$data$config$unit" in *[[:cntrl:]]*) return 1 ;; esac
  # An XDG base with a trailing slash still names the same folder.
  folders=$(printf '%s\\n' "$state" "$data" "$config" "$unit" | LC_ALL=C tr -s /) || return 1
  [ -n "$folders" ] || return 1
  digest=$(printf '%s' "$folders" |
    if command -v sha256sum >/dev/null; then sha256sum; else shasum -a 256; fi) || return 1
  printf '%s' "\${digest%% *}"
}
service_present() {
  default_location || return 0
  for file in "$unit" "$receipt" "$data/octant-host.json"; do
    if [ -e "$file" ] || [ -L "$file" ]; then return 0; fi
  done
  return 1
}
install_present() {
  [ -e "$1" ] || [ -L "$1" ] || service_present
}
file_digest() {
  [ -f "$1" ] && [ ! -L "$1" ] || return 1
  value=$(sha256sum -- "$1" 2>/dev/null || shasum -a 256 -- "$1") || return 1
  printf '%s' "\${value%% *}"
}
service_proof() {
  default_location || return 1
  descriptor=$(file_digest "$unit") && owner=$(file_digest "$receipt") || return 1
  host=$(sed -n 's/.*"hostId"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$receipt")
  instance=$(sed -n 's/.*"instanceId"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' "$receipt")
  printf '%s %s %s %s' "$host" "$instance" "$descriptor" "$owner"
}`;

// The CLI authenticates its local control connection. A ready foreground owner
// is not the service we started. Require the manager, service mode and both IDs.
const VERIFY_SERVICE = `${ADOPTION_TARGET}
refuse() { echo "${UNPROVEN_SERVICE_MESSAGE}" >&2; exit 1; }
# Another installation can change current between SSH calls while the original service stays ready.
verify_selection() {
  [ -n "$4" ] && [ "$(folder_proof)" = "$4" ] || refuse
  root="\${1%/current/bin/octant}"
  [ ! -L "$root" ] && physical=$(cd -- "$root" && pwd -P) &&
    [ "$(readlink "$root/current")" = "$physical/versions/$version" ] &&
    [ ! -L "$root/versions" ] && [ ! -L "$root/versions/$version" ] &&
    [ "$(file_digest "$root/current/octant-artifact.json")" = "$2" ] &&
    [ "$(file_digest "$root/current/octant-artifact.sig")" = "$3" ] || refuse
}
verify_service() {
  default_location || refuse
  proof=$(service_proof) || refuse
  set -f
  set -- $proof
  [ "$#" = 4 ] || refuse
  for line in "Octant server service: ready" "Manager: $manager (active)" \\
    "Service mode: service" "Host: $1" "Instance: $2" "Version: $version"; do
    printf '%s\\n' "$status" | grep -Fxq "$line" || refuse
  done
}`;

/**
 * Read-only facts about the server: its system, its login's state folder
 * (where the headless CLI keeps its install), whether systemd keeps the
 * login's services running with no one logged in, and its addresses.
 */
const PROBE_SCRIPT = `exec 2>/dev/null
${ADOPTION_TARGET}
# The line-based reply cannot represent a state path containing a newline.
case "$state" in *[[:cntrl:]]*) exit 1 ;; esac
printf 'system=%s\\n' "$(uname -sm)"
printf 'state=%s\\n' "$state"
if [ "$1" = ssh-adoption ]; then
  printf 'folders=%s\\n' "$(folder_proof)"
  if ! default_location; then echo occupied=custom
  elif install_present "$state/install"; then
    echo occupied=yes
    printf 'proof=%s\\n' "$(service_proof)"
  else echo occupied=no; fi
fi
if command -v loginctl >/dev/null; then printf 'linger=%s\\n' "$(loginctl show-user "$(id -un)" --property=Linger --value)"; fi
printf 'addresses\\n'
ip -o addr show || ifconfig
exit 0`;

/** `$1` work folder, the build on standard input; prints its SHA-256. */
export const COPY_SCRIPT = `exec 2>/dev/null
umask 077
mkdir -p -- "$1" || exit 3
cat > "$1/build.tar.gz" || exit 3
s=$(sha256sum -- "$1/build.tar.gz" || shasum -a 256 -- "$1/build.tar.gz") || exit 3
printf '%s' "\${s%% *}"`;

/** `$1` work folder: unpacks the copy and prints its root and its manifest's and signature's digests. */
export const VERIFY_SCRIPT = `umask 077
cd -- "$1" || exit 3
rm -rf -- unpacked && mkdir unpacked || exit 3
tar -xzf build.tar.gz -C unpacked --no-same-owner || exit 4
set -- unpacked/*
[ "$#" -eq 1 ] && [ -d "$1" ] || exit 5
r=$(cd -- "$1" && pwd -P) || exit 5
digest() { s=$(sha256sum -- "$1" 2>/dev/null || shasum -a 256 -- "$1") || exit 6; printf '%s' "\${s%% *}"; }
printf '%s\\n%s\\n%s' "$r" "$(digest "$r/octant-artifact.json")" "$(digest "$r/octant-artifact.sig")"`;

/**
 * `$1` the unpacked build, `$2` the install root, `$3` the work folder. The
 * build's own CLI installs it and checks its signature first; there is no
 * \`--self-built\` here, ever. The CLI refuses only a version whose folder
 * already exists; it does not stop a different version from being made
 * current. \`$4\` is \`resume\` only when the earlier attempt on
 * this server installed this build and then failed at a later step: that
 * retry goes on past the CLI's refusal when \`current\` holds this exact
 * signed build (the same manifest and signature). For SSH adoption, repeat
 * the check after uploading and reserve a fresh root exclusively.
 * The attempt's uploaded archive and unpacked build are removed whether the
 * CLI installed or refused, keeping its exit status.
 */
const INSTALL_SCRIPT = `${ADOPTION_TARGET}
supports_creation() {
  usage=$("$1/bin/octant" --help) && printf '%s\\n' "$usage" | grep -Fxq '  octant server start --create-service'
}
if [ "$5" = ssh-adoption ] && { [ -z "$6" ] || [ "$(folder_proof)" != "$6" ]; }; then
  echo "${UNPROVEN_SERVICE_MESSAGE}" >&2
  code=1
elif [ "$4" = resume ] && { [ "$5" != ssh-adoption ] || [ ! -L "$2" ]; } &&
  cmp -s -- "$1/octant-artifact.json" "$2/current/octant-artifact.json" &&
  cmp -s -- "$1/octant-artifact.sig" "$2/current/octant-artifact.sig"; then
  echo "This build is already installed."
  code=0
elif [ "$5" = ssh-adoption ] && [ "$4" = fresh ] && ! supports_creation "$1"; then
  echo "This build cannot create a service without replacing an existing one. Use a newer signed Octant build and review again." >&2
  code=1
elif [ "$5" = ssh-adoption ] && { [ "$4" = resume ] || install_present "$2" || ! mkdir -m 700 -- "$2"; }; then
  echo "${EXISTING_INSTALL_MESSAGE}" >&2
  code=1
else
  "$1/bin/octant" server install --artifact "$1" --install-root "$2"
  code=$?
  if [ "$5" = ssh-adoption ] && [ "$code" != 0 ]; then rmdir -- "$2" 2>/dev/null || :; fi
fi
rm -rf -- "$3/unpacked" "$3/build.tar.gz"
exit $code`;

/** `$1` the installed CLI: writes and enables the login's user service, then starts it. */
const START_SCRIPT = `${VERIFY_SERVICE}
if [ "$2" = ssh-adoption ]; then
  version=$3
  verify_selection "$1" "$5" "$6" "$7"
  if [ -n "$4" ]; then
    # Only the original service instance may resume. Never start or enable it again.
    [ "$(service_proof)" = "$4" ] || refuse
    printf '%s' "$4"
    exit 0
  fi
  if service_present; then echo "${EXISTING_INSTALL_MESSAGE}" >&2; exit 1; fi
  status=$("$1" server start --create-service) || refuse
  verify_service
  printf '%s' "$proof"
  exit 0
fi
"$1" server enable >/dev/null && "$1" server start`;

/** `$1` the installed CLI, `$2` address, `$3` port: the listener serves the certificate it makes itself. */
const LISTEN_SCRIPT = `${VERIFY_SERVICE}
if [ "$4" = ssh-adoption ]; then
  version=$5
  [ -n "$6" ] && [ "$(service_proof)" = "$6" ] || refuse
  verify_selection "$1" "$7" "$8" "$9"
  status=$("$1" server status) || refuse
  verify_service
  [ "$proof" = "$6" ] || refuse
  verify_selection "$1" "$7" "$8" "$9"
fi
"$1" listener enable --hostname "$2" --port "$3"`;

/** What the server reported, parsed. */
interface ServerFacts {
  readonly folders: string;
  readonly system: string;
  readonly target: MemberInstallTarget;
  readonly stateRoot: string;
  readonly startsAtBoot: boolean;
  readonly addresses: ReadonlyArray<MemberInstallAddressOption>;
  readonly occupied: boolean;
  readonly proof: string | undefined;
}

interface PreparedPlan {
  readonly folders: string;
  readonly plan: MemberInstallPlan;
  readonly server: ServerAddress;
  readonly stateRoot: string;
  readonly buildPath: string;
  readonly buildSha256: string;
  readonly preparedAt: number;
  readonly adoptionBinding?: string;
  readonly retryKey: string;
  readonly retry?: InterruptedInstall;
}

interface InterruptedInstall {
  readonly folders: string;
  readonly buildPath: string;
  readonly sha256: string;
  readonly version: string;
  readonly proof?: string;
}

interface RunningInstall {
  readonly installId: AggregateId;
  readonly serverId: AggregateId;
  state: MemberInstallProgress["state"];
  /** Replaced whole as each step changes, so a read never sees half a change. */
  steps: ReadonlyArray<MemberInstallStepState>;
}

type StepOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly failure: MemberInstallFailure; readonly message: string };

/** How one call over the server's SSH connection ended, for a script that must exit 0. */
export type ServerStepCall =
  | { readonly ok: true; readonly output: string }
  | {
      readonly ok: false;
      readonly failure: "server-unreachable" | "timed-out" | "command-failed";
      readonly message: string;
    };

/**
 * Which servers have an install, update or removal running now. Each claims
 * the server before it journals its request, so a second confirmation on the
 * same server is refused rather than racing the first.
 */
export class MemberServerWork {
  readonly #running = new Map<string, string>();

  claim(serverId: string, workId: string): boolean {
    if (this.#running.has(serverId)) return false;
    this.#running.set(serverId, workId);
    return true;
  }

  busy(serverId: string): boolean {
    return this.#running.has(serverId);
  }

  release(serverId: string, workId: string): void {
    if (this.#running.get(serverId) === workId) this.#running.delete(serverId);
  }
}

function loginPath(path: string) {
  return path.replaceAll(/\/{2,}/g, "/");
}

function adoptionKey(binding: string, stateRoot: string) {
  return JSON.stringify([binding, loginPath(stateRoot)]);
}

export class MemberInstallService {
  readonly #options: MemberInstallOptions;
  readonly #plans = new Map<string, PreparedPlan>();
  readonly #installs = new Map<string, RunningInstall>();
  readonly #work: MemberServerWork;
  /**
   * The build each server's last attempt installed, at that SSH
   * login and host, before a later step failed, by its SHA-256. Kept in memory: after a restart the
   * CLI's refusal stands, which fails closed.
   */
  readonly #installedBefore = new Map<string, InterruptedInstall>();
  constructor(options: MemberInstallOptions) {
    this.#options = options;
    this.#work = options.work ?? new MemberServerWork();
  }

  /** A review hint only. A retry must still match the signed build on both computers. */
  hasInterruptedAdoption(
    binding: string,
    stateRoot: string,
    version: string,
    hostId: string,
    instanceId: string,
  ): boolean {
    const prior = this.#installedBefore.get(adoptionKey(binding, stateRoot));
    return (
      prior?.version === version && prior.proof?.startsWith(`${hostId} ${instanceId} `) === true
    );
  }

  /** Reads the server and this computer's build and states the plan; changes nothing. */
  /** `signal` is the sheet's request: once it is gone, no download starts for it. */
  async prepare(
    serverId: string,
    requester: MemberInstallRequester,
    signal?: AbortSignal,
    mode: "install" | "ssh-adoption" = "install",
  ): Promise<MemberInstallResult> {
    if (actorOf(requester) === undefined) return refusedRequester(requester);
    const server = this.#server(serverId);
    if (server === undefined) return refused("server-not-found");
    const address = { alias: server.alias, user: server.user };
    const adoptionBinding =
      mode === "ssh-adoption"
        ? serverBindingOf(server, this.#options.connection.pinnedKnownHostsFile(server))
        : undefined;
    const facts = await this.#inspect(server, adoptionBinding);
    if (facts.kind === "member-install-refused") return facts;
    if (facts.facts.addresses.length === 0) {
      return refused(
        "no-private-address",
        `${server.alias} has no Tailscale or private network address, and Octant listens only on one. Connect ${server.alias} to Tailscale or your local network (see the private network guide), then try again.`,
      );
    }
    const occupied = adoptionBinding !== undefined && facts.facts.occupied;
    const retryKey =
      adoptionBinding === undefined
        ? JSON.stringify([serverId, server.user, server.alias])
        : adoptionKey(adoptionBinding, facts.facts.stateRoot);
    const previous = this.#installedBefore.get(retryKey);
    if (
      occupied &&
      (!previous?.proof ||
        previous.proof !== facts.facts.proof ||
        previous.folders !== facts.facts.folders)
    )
      return refused("incompatible-existing", EXISTING_INSTALL_MESSAGE);
    const buildPath = occupied
      ? previous?.buildPath
      : await this.#options.builds.find(facts.facts.target);
    if (buildPath === undefined) {
      return startBuildDownload(
        this.#options.builds,
        { target: facts.facts.target },
        signal,
        refused(
          "no-build",
          `No signed Octant build for ${facts.facts.target} is on this computer. Put octant-<version>-${facts.facts.target}.tar.gz from Octant's release in ${this.#options.builds.folder}, then try again.`,
        ),
      );
    }
    const build = await this.#options.builds.check(buildPath, facts.facts.target);
    if (build.status === "refused") return refused("build-unverified", buildRefusal(build));
    if (occupied && previous?.sha256 !== build.sha256)
      return refused("incompatible-existing", EXISTING_INSTALL_MESSAGE);
    const service = facts.facts.target.startsWith("darwin") ? "launchd-agent" : "systemd-user";
    const plan: MemberInstallPlan = {
      planId: decodeAggregateId(this.#options.uuid()),
      serverId: server.serverId,
      alias: server.alias,
      user: server.user,
      system: facts.facts.system,
      target: facts.facts.target,
      artifactVersion: build.version,
      ring: build.ring,
      signature: "verified",
      installRoot: `${facts.facts.stateRoot}/install`,
      service,
      startsAtBoot: facts.facts.startsAtBoot,
      ...(service === "systemd-user" && !facts.facts.startsAtBoot
        ? { bootCommand: `sudo loginctl enable-linger ${server.user}` }
        : {}),
      addresses: facts.facts.addresses,
      listenPort: LISTEN_PORT,
      joins: { kind: "direct" },
    };
    this.#forgetExpiredPlans();
    this.#plans.set(String(plan.planId), {
      plan,
      folders: facts.facts.folders,
      server: address,
      stateRoot: facts.facts.stateRoot,
      buildPath,
      buildSha256: build.sha256,
      preparedAt: this.#options.now(),
      ...(adoptionBinding === undefined ? {} : { adoptionBinding }),
      retryKey,
      ...(occupied && previous ? { retry: previous } : {}),
    });
    return { kind: "member-install-plan", plan };
  }

  /**
   * The person's one confirmation. Everything is checked again before the
   * request is journaled, and the request is journaled before anything runs
   * on the server; the steps then run in the background and are read back
   * with {@link progress}.
   */
  async confirm(
    input: { readonly planId: string; readonly listenAddress: string },
    requester: MemberInstallRequester,
  ): Promise<MemberInstallResult> {
    const actor = actorOf(requester);
    if (actor === undefined) return refusedRequester(requester);
    this.#forgetExpiredPlans();
    const prepared = this.#plans.get(input.planId);
    if (prepared === undefined) return refused("plan-expired");
    const { plan } = prepared;
    if (!plan.addresses.some((option) => option.address === input.listenAddress)) {
      return refused("address-not-offered");
    }
    const server = this.#server(String(plan.serverId));
    if (server === undefined || server.alias !== plan.alias || server.user !== plan.user) {
      return refused("server-not-found");
    }
    if (this.#work.busy(String(plan.serverId))) return refused("already-installing");
    // The build is checked again: the file the sheet named may have changed since.
    const build = await this.#options.builds.check(prepared.buildPath, plan.target);
    if (build.status === "refused") return refused("build-unverified", buildRefusal(build));
    if (build.sha256 !== prepared.buildSha256) {
      return refused(
        "build-unverified",
        "The build changed after the sheet was read. Open the sheet again.",
      );
    }
    if (prepared.adoptionBinding !== undefined) {
      const current = await this.#inspect(server, prepared.adoptionBinding);
      if (current.kind === "member-install-refused") return current;
      if (
        loginPath(current.facts.stateRoot) !== loginPath(prepared.stateRoot) ||
        current.facts.system !== plan.system ||
        current.facts.folders !== prepared.folders
      ) {
        return refused(
          "identity-mismatch",
          "The SSH destination changed. Review the installation again.",
        );
      }
      if (!current.facts.addresses.some((option) => option.address === input.listenAddress)) {
        return refused("address-not-offered");
      }
      if (
        current.facts.occupied !== (prepared.retry !== undefined) ||
        (prepared.retry &&
          (this.#installedBefore.get(prepared.retryKey) !== prepared.retry ||
            prepared.retry.proof !== current.facts.proof ||
            prepared.retry.sha256 !== build.sha256))
      ) {
        return refused("incompatible-existing", EXISTING_INSTALL_MESSAGE);
      }
    }
    this.#forgetExpiredPlans();
    if (!this.#plans.has(input.planId)) return refused("plan-expired");
    const installId = decodeAggregateId(this.#options.uuid());
    if (!this.#work.claim(String(plan.serverId), String(installId))) {
      return refused("already-installing");
    }
    this.#plans.delete(input.planId);
    const requested = this.#options.journal.recordMemberInstall(
      {
        event: "requested",
        payload: {
          installId,
          serverId: plan.serverId,
          target: plan.target,
          artifactVersion: plan.artifactVersion,
          ring: plan.ring,
          listenAddress: input.listenAddress,
          listenPort: plan.listenPort,
          joins: "direct",
        },
      },
      actor,
    );
    if (!requested) {
      this.#work.release(String(plan.serverId), String(installId));
      return refused("unavailable");
    }
    const install: RunningInstall = {
      installId,
      serverId: plan.serverId,
      state: "running",
      steps: MEMBER_INSTALL_STEPS.map((step): MemberInstallStepState => ({
        step,
        state: "waiting",
      })),
    };
    this.#installs.set(String(installId), install);
    const done = this.#run(install, prepared, build, input.listenAddress, actor).finally(() => {
      this.#work.release(String(plan.serverId), String(installId));
    });
    void done.catch(() => undefined);
    return { kind: "member-install-progress", progress: progressOf(install) };
  }

  /** A sheet reading the download closed; the last one to close stops it. */
  leaveDownload(downloadId: string, requester: MemberInstallRequester): MemberInstallResult {
    if (actorOf(requester) === undefined) return refusedRequester(requester);
    const download = this.#options.builds.leaveDownload(downloadId);
    if (download === undefined) return refused("download-not-found");
    return { kind: "member-build-download", download };
  }

  /** A build download a prepare started, here or for an update, read until it ends. */
  downloadProgress(downloadId: string, requester: MemberInstallRequester): MemberInstallResult {
    if (actorOf(requester) === undefined) return refusedRequester(requester);
    const download = this.#options.builds.downloadProgress(downloadId);
    if (download === undefined) return refused("download-not-found");
    return { kind: "member-build-download", download };
  }

  progress(installId: string, requester: MemberInstallRequester): MemberInstallResult {
    if (actorOf(requester) === undefined) return refusedRequester(requester);
    const install = this.#installs.get(installId);
    if (install === undefined) return refused("install-not-found");
    return { kind: "member-install-progress", progress: progressOf(install) };
  }

  async #run(
    install: RunningInstall,
    prepared: PreparedPlan,
    build: Extract<HeadlessBuildCheck, { readonly status: "verified" }>,
    listenAddress: string,
    actor: EventActor,
  ): Promise<void> {
    const { plan, adoptionBinding } = prepared;
    const work = `${prepared.stateRoot}/member-install/${install.installId}`;
    const cli = `${plan.installRoot}/current/bin/octant`;
    let unpacked = "";
    let listenerOutput = "";
    let direct: InstalledComputerIdentity | undefined;
    const resume =
      adoptionBinding === undefined
        ? this.#installedBefore.get(prepared.retryKey)?.sha256 === build.sha256
        : prepared.retry !== undefined;
    let installed = false;
    let serviceProof: string | undefined;
    const mode = adoptionBinding === undefined ? "install" : "ssh-adoption";
    const selection =
      adoptionBinding === undefined
        ? []
        : [build.manifestSha256, build.signatureSha256, prepared.folders];
    const steps: Readonly<
      Record<(typeof MEMBER_INSTALL_STEPS)[number], () => Promise<StepOutcome>>
    > = {
      copy: async () => {
        const call = await this.#call(prepared, {
          script: COPY_SCRIPT,
          args: [work],
          stdin: build.bytes,
          timeoutMs: COPY_TIMEOUT_MS,
        });
        if (!call.ok) return call;
        return call.output === build.sha256
          ? { ok: true }
          : failed(
              "digest-mismatch",
              `The copy on ${plan.alias} does not match the build checked here. Check that the server has room, then try again.`,
            );
      },
      verify: async () => {
        const call = await this.#call(prepared, {
          script: VERIFY_SCRIPT,
          args: [work],
          timeoutMs: STEP_TIMEOUT_MS,
        });
        if (!call.ok) return call;
        const [root = "", manifest, signature] = call.output.split("\n");
        if (
          !root.startsWith("/") ||
          manifest !== build.manifestSha256 ||
          signature !== build.signatureSha256
        ) {
          return failed(
            "build-mismatch",
            `What arrived on ${plan.alias} is not the build checked here, so nothing was installed.`,
          );
        }
        unpacked = root;
        return { ok: true };
      },
      install: async () => {
        const call = await this.#call(prepared, {
          script: INSTALL_SCRIPT,
          args: [
            unpacked,
            plan.installRoot,
            work,
            resume ? "resume" : "fresh",
            mode,
            prepared.folders,
          ],
          timeoutMs: STEP_TIMEOUT_MS,
        });
        if (!call.ok) return call;
        installed = true;
        return { ok: true };
      },
      start: async () => {
        const call = await this.#call(prepared, {
          script: START_SCRIPT,
          args: [cli, mode, plan.artifactVersion, prepared.retry?.proof ?? "", ...selection],
          timeoutMs: SHORT_STEP_TIMEOUT_MS,
        });
        if (!call.ok) return call;
        if (adoptionBinding !== undefined) {
          if (
            !/^[a-f0-9-]{36} [a-f0-9-]{36} [a-f0-9]{64} [a-f0-9]{64}$/.test(call.output) ||
            (prepared.retry && prepared.retry.proof !== call.output)
          )
            return failed("identity-unproven", UNPROVEN_SERVICE_MESSAGE);
          serviceProof = call.output;
        }
        return { ok: true };
      },
      listen: async () => {
        const call = await this.#call(prepared, {
          script: LISTEN_SCRIPT,
          args: [
            cli,
            listenAddress,
            String(plan.listenPort),
            mode,
            plan.artifactVersion,
            serviceProof ?? "",
            ...selection,
          ],
          timeoutMs: SHORT_STEP_TIMEOUT_MS,
        });
        if (!call.ok) return call;
        listenerOutput = call.output;
        return { ok: true };
      },
      identify: async () => {
        const current = () =>
          adoptionBinding === undefined || this.#currentBinding(plan.serverId) === adoptionBinding;
        if (!current()) return failed("identity-unproven", "The SSH destination changed.");
        direct = await this.#options.identify({
          address: listenAddress,
          port: plan.listenPort,
          output: listenerOutput,
          version: plan.artifactVersion,
        });
        // The runtime ID identifies its data directory. The private listener
        // proves a separate, stable signing identity through its pinned hello.
        if (!current()) direct = undefined;
        return direct
          ? { ok: true }
          : failed(
              "identity-unproven",
              "The installed computer did not prove its identity on the chosen private address. Check its listener and network, then try again.",
            );
      },
    };
    const mark = (step: MemberInstallStep, change: Omit<MemberInstallStepState, "step">) => {
      install.steps = install.steps.map((entry) =>
        entry.step === step ? { step, ...change } : entry,
      );
    };
    for (const step of MEMBER_INSTALL_STEPS) {
      mark(step, { state: "running" });
      const outcome = await steps[step]().catch((): StepOutcome =>
        failed("command-failed", "The step stopped unexpectedly."),
      );
      const recorded = this.#options.journal.recordMemberInstall(
        {
          event: "step",
          payload: {
            installId: install.installId,
            serverId: install.serverId,
            step,
            outcome: outcome.ok ? "succeeded" : "failed",
            ...(outcome.ok ? {} : { failure: outcome.failure }),
            ...(step === "identify" && direct ? { direct } : {}),
          },
        },
        actor,
      );
      if (outcome.ok && recorded) {
        mark(step, { state: "succeeded" });
        continue;
      }
      // A step whose outcome the journal does not hold stops the run as a
      // failed one does: nothing runs that the record would not explain.
      mark(step, {
        state: "failed",
        message: outcome.ok
          ? "This step finished, but Octant could not record it, so nothing more ran."
          : outcome.message,
      });
      install.steps = install.steps.map((entry) =>
        entry.state === "waiting" ? { step: entry.step, state: "not-run" } : entry,
      );
      if (installed && (adoptionBinding === undefined || serviceProof))
        this.#installedBefore.set(prepared.retryKey, {
          folders: prepared.folders,
          buildPath: prepared.buildPath,
          sha256: build.sha256,
          version: build.version,
          ...(serviceProof ? { proof: serviceProof } : {}),
        });
      install.state = "failed";
      return;
    }
    this.#installedBefore.delete(prepared.retryKey);
    install.state = "installed";
  }

  async #inspect(server: ShieldServer, adoptionBinding?: string) {
    const probe = await this.#options.connection.run(
      { alias: server.alias, user: server.user },
      {
        ...(adoptionBinding === undefined
          ? {}
          : {
              args: ["ssh-adoption"],
              admissionCurrent: () => this.#currentBinding(server.serverId) === adoptionBinding,
            }),
        script: PROBE_SCRIPT,
        timeoutMs: PROBE_TIMEOUT_MS,
        maxOutputBytes: 64 * 1024,
      },
    );
    if (
      adoptionBinding !== undefined &&
      this.#currentBinding(server.serverId) !== adoptionBinding
    ) {
      return refused(
        "identity-mismatch",
        "The SSH destination or host key changed. Review the installation again.",
      );
    }
    if (
      probe.status !== "ran" ||
      (adoptionBinding !== undefined && (probe.exitCode !== 0 || probe.truncated))
    ) {
      return refused(
        "server-unreachable",
        `${server.alias} could not be reached${probe.status === "unreachable" ? `: ${probe.message}` : "."}`,
      );
    }
    const facts = readServerFacts(probe.output.toString("utf8"));
    if (facts.kind === "unsupported") {
      return refused(
        "unsupported-system",
        facts.system === undefined
          ? `${server.alias} did not answer \`uname -sm\`, so Octant cannot tell which build it needs. Octant computers run macOS on Apple silicon or Linux on x64 or arm64; Windows is not supported.`
          : `${server.alias} runs ${facts.system}. Octant computers run macOS on Apple silicon or Linux on x64 or arm64.`,
      );
    }
    if (adoptionBinding !== undefined && !/^[a-f0-9]{64}$/.test(facts.facts.folders)) {
      return refused("incompatible-existing", EXISTING_INSTALL_MESSAGE);
    }
    return facts;
  }

  #currentBinding(serverId: string): string | undefined {
    const server = this.#server(serverId);
    if (!server) return undefined;
    return serverBindingOf(server, this.#options.connection.pinnedKnownHostsFile(server));
  }

  #call(
    prepared: PreparedPlan,
    input: {
      readonly script: string;
      readonly args: ReadonlyArray<string>;
      readonly stdin?: Buffer;
      readonly timeoutMs: number;
    },
  ): Promise<ServerStepCall> {
    return callServer(this.#options.connection, prepared.server, {
      ...input,
      ...(prepared.adoptionBinding === undefined
        ? {}
        : {
            admissionCurrent: () =>
              this.#currentBinding(prepared.plan.serverId) === prepared.adoptionBinding,
          }),
    });
  }

  #server(serverId: string): ShieldServer | undefined {
    return this.#options.servers().find((server) => String(server.serverId) === serverId);
  }

  #forgetExpiredPlans(): void {
    const now = this.#options.now();
    for (const [planId, prepared] of this.#plans) {
      if (now - prepared.preparedAt > PLAN_LIFETIME_MS) this.#plans.delete(planId);
    }
  }
}

/** One call over the server's own SSH connection whose script must exit 0; its output, trimmed of a final newline. */
export async function callServer(
  connection: Pick<ServerConnection, "run">,
  server: ServerAddress,
  input: {
    readonly script: string;
    readonly admissionCurrent?: () => boolean;
    readonly args: ReadonlyArray<string>;
    readonly stdin?: Buffer;
    readonly timeoutMs: number;
  },
): Promise<ServerStepCall> {
  const call: ServerCall = await connection.run(server, { ...input, maxOutputBytes: 64 * 1024 });
  if (call.status === "unreachable") {
    return {
      ok: false,
      failure: "server-unreachable",
      message:
        `${server.alias} could not be reached: ${call.message}. Nothing ran after this step.`.slice(
          0,
          1_024,
        ),
    };
  }
  if (call.status !== "ran") {
    return {
      ok: false,
      failure: "timed-out",
      message: `${server.alias} did not finish this step in time.`,
    };
  }
  const output = call.output.toString("utf8").replace(/\n$/, "");
  if (call.exitCode !== 0) {
    return {
      ok: false,
      failure: "command-failed",
      message: (
        lastLine(call.errorOutput) ??
        lastLine(output) ??
        `The step exited ${call.exitCode}.`
      ).slice(0, 1_024),
    };
  }
  return { ok: true, output };
}

/**
 * No suitable build is on this computer: start downloading one from this
 * computer's ring, or join the download already running, for the sheet to
 * read. A computer that reads no feed answers with `fallback`.
 */
export function startBuildDownload(
  builds: Pick<HeadlessBuilds, "download">,
  input: {
    readonly target: MemberInstallTarget;
    readonly newerThan?: string;
    readonly ring?: "stable" | "candidate" | "preview";
  },
  signal: AbortSignal | undefined,
  fallback: MemberInstallResult,
): MemberInstallResult {
  // The sheet that asked closed while its server was read: the feed is asked
  // only while a sheet is open, so nothing starts for it.
  if (signal?.aborted === true) return fallback;
  const download = builds.download(input);
  return download === undefined ? fallback : { kind: "member-build-download", download };
}

export function actorOf(requester: MemberInstallRequester): EventActor | undefined {
  return requester.kind === "person" ? requester.actor : undefined;
}

function refusedRequester(requester: MemberInstallRequester): MemberInstallResult {
  return refused(
    "not-the-person",
    requester.kind === "agent-grant"
      ? "An agent cannot make a server an Octant computer. Do it from a window on this computer or a device you paired."
      : requester.kind === "routine"
        ? "A routine cannot make a server an Octant computer. Do it from a window on this computer or a device you paired."
        : "Only a window on this computer or a device its person paired can make a server an Octant computer.",
  );
}

const MESSAGES: Readonly<Record<MemberInstallRefusalReason, string>> = {
  "not-the-person":
    "Only a window on this computer or a device its person paired can make a server an Octant computer.",
  "server-not-found": "That server is not registered.",
  "server-unreachable": "The server could not be reached.",
  "unsupported-system": "Octant cannot run on that server's system.",
  "no-private-address": "The server has no Tailscale or private network address.",
  "no-build": "No signed Octant build for that server is on this computer.",
  "build-unverified": "The Octant build on this computer did not pass its signature check.",
  "no-hub": "This computer is not a hub.",
  "not-the-hub": "This computer is not the hub.",
  "hub-unavailable": "This computer's hub cannot make a join code right now.",
  "plan-expired": "The sheet is out of date. Open it again.",
  "address-not-offered": "Choose one of the private addresses the server reported.",
  "install-not-found": "That install is not running on this computer.",
  "already-installing": "Octant is already being installed on that server.",
  unavailable: "Octant could not record the request, so nothing ran.",
  "not-a-member": "That server is not an Octant computer this computer made.",
  "no-newer-build": "No newer signed Octant build for that server is on this computer.",
  "update-not-found": "That update is not running on this computer.",
  "removal-not-found": "That removal is not running on this computer.",
  "download-not-found": "That download is not running on this computer. Open the sheet again.",
  "identity-mismatch": "The running host on that server did not match the expected identity.",
  "incompatible-existing": "The existing Octant installation on that server is not compatible.",
  "other-user-owned": "Another user already owns the Octant installation on that server.",
  "existing-running": "An Octant host is already running on that server.",
  "no-running-host": "No running Octant host was found on that server.",
  "session-not-found": "That SSH host session is no longer active.",
};

function refused(
  reason: MemberInstallRefusalReason,
  message?: string,
): Extract<MemberInstallResult, { kind: "member-install-refused" }> {
  return { kind: "member-install-refused", reason, message: message ?? MESSAGES[reason] };
}

function failed(failure: MemberInstallFailure, message: string): StepOutcome & { ok: false } {
  return { ok: false, failure, message: message.slice(0, 1_024) };
}

export function buildRefusal(
  build: Extract<HeadlessBuildCheck, { readonly status: "refused" }>,
): string {
  switch (build.reason) {
    case "unsigned":
      return "The Octant build on this computer carries no release signature, so it is not installed on another computer. Use the signed build from Octant's release.";
    case "unverified":
      return "The Octant build on this computer is not signed by a key Octant trusts for its release ring, so nothing was copied.";
    case "files-mismatch":
      return "A file in the Octant build on this computer does not match its manifest, so nothing was copied.";
    case "wrong-target":
      return "The Octant build on this computer is for another system.";
    case "unreadable":
      return "The Octant build on this computer could not be read.";
  }
}

function progressOf(install: RunningInstall): MemberInstallProgress {
  return {
    installId: install.installId,
    serverId: install.serverId,
    state: install.state,
    steps: install.steps,
  };
}

export function lastLine(text: string): string | undefined {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return lines.at(-1);
}

function readServerFacts(
  text: string,
):
  | { readonly kind: "supported"; readonly facts: ServerFacts }
  | { readonly kind: "unsupported"; readonly system?: string } {
  const at = text.indexOf("\naddresses\n");
  const head = at === -1 ? text : text.slice(0, at);
  const values = new Map<string, string>();
  for (const line of head.split("\n")) {
    const equals = line.indexOf("=");
    if (equals > 0) values.set(line.slice(0, equals), line.slice(equals + 1).trim());
  }
  const system = values.get("system");
  if (system === undefined || system === "") return { kind: "unsupported" };
  const target = targetOf(system);
  const stateRoot = values.get("state") ?? "";
  // A folder too long to state in the sheet is one Octant does not install into.
  if (target === undefined || !stateRoot.startsWith("/") || stateRoot.length > 900) {
    return { kind: "unsupported", system: system.slice(0, 128) };
  }
  return {
    kind: "supported",
    facts: {
      system: system.slice(0, 128),
      target,
      stateRoot,
      startsAtBoot: values.get("linger") === "yes",
      occupied: values.get("occupied") !== "no",
      folders: values.get("folders") ?? "",
      proof: values.get("proof"),
      addresses: privateAddresses(at === -1 ? "" : text.slice(at)),
    },
  };
}

export function targetOf(system: string): MemberInstallTarget | undefined {
  const [kernel, machine] = system.split(/\s+/);
  if (kernel === "Darwin" && machine === "arm64") return "darwin-arm64";
  if (kernel === "Linux" && (machine === "x86_64" || machine === "amd64")) return "linux-x64";
  if (kernel === "Linux" && (machine === "aarch64" || machine === "arm64")) return "linux-arm64";
  return undefined;
}

/** The Tailscale and private network addresses in `ip -o addr` or `ifconfig` output, Tailscale first. */
function privateAddresses(text: string): ReadonlyArray<MemberInstallAddressOption> {
  const found = new Map<string, MemberInstallAddressOption>();
  for (const match of text.matchAll(/\binet6?\s+(?:addr:)?([0-9A-Fa-f:.]+)/g)) {
    const address = match[1]?.toLowerCase() ?? "";
    if (address.startsWith("fe80:") || address.startsWith("169.254.")) continue;
    const network = classifyRemoteListenerAddress(address);
    if (network === "tailscale" || network === "lan-private") {
      found.set(address, { address, network });
    }
  }
  return [...found.values()]
    .sort(
      (left, right) => Number(right.network === "tailscale") - Number(left.network === "tailscale"),
    )
    .slice(0, 16);
}
