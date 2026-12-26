import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { decodeEventActor, HubMemberId } from "@octant/contracts";
import {
  decodeMemberInstallRequestedPayload,
  decodeMemberInstallStepRecordedPayload,
  decodeMemberRemovalRequestedPayload,
  decodeMemberRemovalStepRecordedPayload,
  decodeMemberUpdateRequestedPayload,
  decodeMemberUpdateStepRecordedPayload,
  SHIELD_SERVERS_AGGREGATE,
  SHIELD_SERVERS_EVENT_NAMES,
  MemberInstallResult,
  type MemberUpdateDrain,
  type SshHostSessionView,
} from "@octant/contracts/shield-servers";
import { Schema } from "effect";
import { decodeHeadlessBuildRelease } from "@octant/contracts/app-updates";
import { REMOTE_ACCESS_PROTOCOL_VERSION } from "@octant/contracts/remote-access";
import { canonicalHeadlessReleaseBytes } from "@octant/domain";
import {
  deriveHostRuntimeHostId,
  encodeHostInfoReceipt,
  encodeOwnerReceipt,
  encodeHeadlessArtifactManifest,
  encodeHeadlessArtifactSignature,
  readHostRuntimeProcessStart,
  signHeadlessArtifactManifest,
  type HeadlessArtifactManifest,
  type ReleaseRing,
} from "@octant/host-runtime";
import { AGENT_ACCESS_ORIGIN } from "../clientPrincipal";
import { healthResponse } from "../health";
import { HubTestNetwork, startHubTestHost } from "../hub/hubHost.test-support";
import { identifyInstalledComputer } from "../hub/memberHello";
import { createPinnedHubTransport } from "../hub/pinnedHubTransport";
import { nodeServe } from "../nodeServe";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import {
  ServerConnection,
  type ServerAddress,
  type ServerCall,
  type ServerCallInput,
} from "../serverProjects/serverConnection";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { createHeadlessBuilds, type HeadlessBuildFeed } from "./headlessBuilds";
import {
  COPY_SCRIPT,
  MemberInstallService,
  MemberServerWork,
  type MemberInstallRequester,
  VERIFY_SCRIPT,
} from "./memberInstall";
import { createMemberInstallRouteHandler, MEMBER_INSTALL_PATH } from "./memberInstallRoutes";
import { MemberUpkeepService, type MemberHelloReading, type MemberUpkeepHub } from "./memberUpkeep";
import { ShieldServerStore } from "./shieldServerStore";
import * as sshDiscovery from "./sshHostDiscovery";
import { SshHostSessionService } from "./sshHostSessionService";

const scratches: string[] = [];
afterEach(() => {
  for (const scratch of scratches.splice(0)) rmSync(scratch, { recursive: true, force: true });
});

function scratchDirectory(): string {
  // Resolved, since macOS reaches its temporary folder through a link and the
  // server reports and confirms the resolved data folder.
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "octant-member-install-")));
  scratches.push(scratch);
  return scratch;
}

const JOIN_CODE = "octant-pair:1:join-code-that-must-never-be-journaled";
const COMPARISON_CODE = "482913";
const TICKET_ID = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const MEMBER_ID = Schema.decodeUnknownSync(HubMemberId)("6f1c2a4e-8d3b-4f5a-9c7e-2b1d0a9f8e7d");
const PAIRED_DEVICE = "8d7f5e1c-2b3a-4c5d-8e6f-7a8b9c0d1e2f";
const decodeMemberInstallResult = Schema.decodeUnknownSync(MemberInstallResult);

/**
 * The stand-in Octant CLI the build carries. It records each call in
 * `$HOME/octant-calls.log` and does what the real one would to the login's
 * folders. The listener reports the address the installer selected.
 * Its `server upgrade` swaps the `current` link, and when `$HOME/unhealthy`
 * exists it fails its health check and puts the previous version back, as
 * the real one does. Its `server drain --wait` says `drained`, or
 * `timed-out` with the count `$HOME/turns-running` holds; its `server stop`
 * fails while `$HOME/stop-fails` exists. Like the real one, a migrating upgrade takes its backup
 * through the running owner, so it refuses once \`server stop\` stopped it;
 * \`$HOME/start-fails\` makes the new version's service start fail after the
 * swap, and \`$HOME/old-cli\` makes it a build whose usage predates
 * \`server disable --remove-service\` and \`hub join -\`. Like the real one it
 * refuses to install a version twice, and \`$HOME/listen-fails\` makes its
 * listener fail. Reading its usage is not recorded.
 */
const STAND_IN_CLI = `#!/bin/sh
if [ "$1" = --help ]; then
  echo "Usage:"
  [ -f "$HOME/old-cli" ] || echo "  octant server start --create-service"
  [ -f "$HOME/old-cli" ] || echo "  octant server disable --remove-service"
  exit 0
fi
printf '%s\\n' "$*" >> "$HOME/octant-calls.log"
version_of() { sed -n 's/.*"artifactVersion": *"\\([^"]*\\)".*/\\1/p' "$1/octant-artifact.json"; }
store_of() { sed -n 's/.*"storeVersion": *\\([0-9]*\\).*/\\1/p' "$1/octant-artifact.json"; }
service_report() {
  manager=systemd
  owner="$HOME/.local/share/octant/run/owner.json"
  if [ "$(uname -s)" = Darwin ]; then
    manager=launchd
    owner="$HOME/Library/Application Support/Octant/run/owner.json"
  fi
  if [ ! -f "$owner" ]; then echo ready; return; fi
  node -e '
    const owner = require(process.argv[1]);
    console.log("Octant server service: ready");
    console.log("Manager: " + process.argv[2] + " (active)");
    console.log("Host:", owner.hostId);
    console.log("Instance:", owner.instanceId);
    console.log("Version:", owner.serverVersion);
    console.log("Service mode:", owner.serviceMode);
  ' "$owner" "$manager"
}
case "$1 $2" in
  "server install")
    artifact=$4; root=$6; v=$(version_of "$artifact")
    case "$root" in
      */ssh-sessions/*/install)
        [ "$OCTANT_DATA_DIR" = "\${root%/*}/data" ] && [ "$OCTANT_LOGS_DIR" = "\${root%/*}/logs" ] || exit 14 ;;
    esac
    [ -f "$artifact/octant-artifact.sig" ] || { echo "Octant refuses an unsigned build." >&2; exit 1; }
    [ -e "$root/versions/$v" ] && { echo "Octant version $v is already installed; refusing to overwrite it." >&2; exit 1; }
    mkdir -p "$root/versions/$v" && cp -R "$artifact/." "$root/versions/$v/" && ln -sfn "$root/versions/$v" "$root/current"
    echo '{"schemaVersion":1,"owner":"self-managed","origin":"cli-install","installedAt":"2026-11-20T12:00:00.000Z","updatedAt":"2026-11-20T12:00:00.000Z"}' > "$root/installation.json"
    echo "Octant $v installed at $root." ;;
  "server upgrade")
    artifact=$4; root=$6; v=$(version_of "$artifact"); from=$(readlink "$root/current")
    [ -f "$artifact/octant-artifact.sig" ] || { echo "Octant refuses an unsigned build." >&2; exit 1; }
    [ -e "$root/versions/$v" ] && { echo "Octant version $v is already installed; refusing to overwrite it." >&2; exit 1; }
    if [ "$(store_of "$artifact")" -gt "$(store_of "$root/current")" ] && [ -f "$HOME/owner-stopped" ]; then
      echo "Octant refuses to migrate the store without a verified backup; create one and retry." >&2; exit 1
    fi
    mkdir -p "$root/versions/$v" && cp -R "$artifact/." "$root/versions/$v/" && ln -sfn "$root/versions/$v" "$root/current"
    if [ -f "$HOME/start-fails" ]; then echo "Failed to start octant.service." >&2; exit 1; fi
    rm -f "$HOME/owner-stopped"
    if [ -f "$HOME/unhealthy" ]; then
      ln -sfn "$from" "$root/current"
      echo "Octant $v failed its health check and was rolled back to \${from##*/}." >&2
      exit 1
    fi
    echo "Octant upgraded from \${from##*/} to $v." ;;
  "server enable")
    mkdir -p "$HOME/.config/systemd/user" && echo "[Unit]" > "$HOME/.config/systemd/user/octant.service"
    echo "enabled" ;;
  "server run") exec node "$HOME/temporary-host.cjs" ;;
  "server start")
    rm -f "$HOME/owner-stopped"
    if [ "$3" = --create-service ]; then
      if [ "$(uname -s)" = Darwin ]; then
        mkdir -p "$HOME/Library/LaunchAgents"
        (set -C; echo "<plist/>" > "$HOME/Library/LaunchAgents/app.octant.server.plist") || exit 1
        cp -R "$HOME/staged-host/." "$HOME/Library/Application Support/Octant/"
        if [ -f "$HOME/degraded" ]; then echo "Octant server service: degraded"; exit 1; fi
      else
        mkdir -p "$HOME/.config/systemd/user" "$HOME/.local/share"
        (set -C; echo "[Unit]" > "$HOME/.config/systemd/user/octant.service") || exit 1
        mv "$HOME/staged-host" "$HOME/.local/share/octant"
      fi
    fi
    service_report ;;
  "server status")
    if [ -f "$HOME/swap-job" ]; then echo replaced > "$HOME/Library/LaunchAgents/app.octant.server.plist"; fi
    if [ -f "$HOME/swap-build" ]; then echo changed > "\${0%/bin/octant}/octant-artifact.json"; fi
    service_report ;;
  "server stop")
    [ -f "$HOME/stop-fails" ] && { echo "Octant did not stop." >&2; exit 1; }
    touch "$HOME/owner-stopped"; echo "stopped" ;;
  "server drain")
    if [ "$3" = "--lift" ]; then echo "lifted: this computer admits new turns again."; exit 0; fi
    if [ -f "$HOME/turns-running" ]; then
      echo "draining: $(cat "$HOME/turns-running") turns running. New turns are refused."
      echo "timed-out: $(cat "$HOME/turns-running") turns still running after $4 minutes. New turns are refused."
    else
      echo "drained: no turn is running. New turns are refused."
    fi ;;
  "server disable")
    if [ "$3" = "--remove-service" ]; then rm -f "$HOME/.config/systemd/user/octant.service"; fi
    echo "disabled" ;;
  "server uninstall")
    root=$4; rm -rf "$root"; echo "Octant uninstalled from $root; user data preserved."
    if [ "$5" = "--remove-data" ]; then
      [ "$7" = "$HOME/.local/share/octant" ] || { echo "User-data removal requires confirming the exact canonical data directory path." >&2; exit 1; }
      rm -rf "$7"; echo "Octant user data removed from $7."
    fi ;;
  "hub leave")
    # Like the real one, it exits 0 even when the hub did not hear it.
    # A member that already dropped its own link refuses as the real one does.
    [ -f "$HOME/link-dropped" ] && { echo "This computer has not joined a hub. (not-a-spoke)" >&2; exit 1; }
    if [ -f "$HOME/hub-unreachable" ]; then touch "$HOME/link-dropped"; echo "Left; the hub could not be told."; else touch "$HOME/left-hub"; echo "Left the hub."; fi ;;
  "listener enable")
    [ -f "$HOME/listen-fails" ] && { echo "Port $6 is in use." >&2; exit 1; }
    if [ -f "$HOME/listener-pin" ]; then
      echo "Origin https://$4:$6"
      echo "Key pin $(cat "$HOME/listener-pin")"
    fi
    echo "listening on $4:$6" ;;
  "listener status")
    if [ -f "$HOME/replaced" ];then echo "different listener";else echo "listening on 100.101.102.103:8443";fi ;;
  *) echo "unknown command: $*" >&2; exit 2 ;;
esac
`;

function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKeyBase64: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    privateKeyBase64: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
  };
}

/** A headless build signed with `signingKey`, packed as the release names it. */
function signedBuild(
  folder: string,
  signingKey: string,
  version = "1.2.3",
  storeVersion = 1,
  ring: ReleaseRing = "preview",
  platform: "linux" | "darwin" = "linux",
): string {
  const work = scratchDirectory();
  const arch = platform === "darwin" ? "arm64" : "x64";
  const name = `octant-${version}-${platform}-${arch}`;
  const root = join(work, name);
  const files: ReadonlyArray<
    readonly [HeadlessArtifactManifest["components"][number]["role"], string, string, number]
  > = [
    ["cli", "bin/octant", STAND_IN_CLI, 0o755],
    ["server", "lib/server/main.mjs", "console.log('server');\n", 0o644],
    ["web-assets", "share/web/index.html", "<html></html>\n", 0o644],
    ["native-module", "lib/native/better_sqlite3.node", "native-bytes", 0o755],
    ["migrations", "share/migrations.json", '{"storeVersion":1}\n', 0o644],
    ["notices", "share/NOTICES.txt", "third-party notices\n", 0o644],
    ["service-template", "share/service/octant.service.template", "[Unit]\n", 0o644],
    ["runtime", "lib/runtime/bun", '#!/bin/sh\nexec node "$@"\n', 0o755],
  ];
  const components = files.map(([role, path, body, mode]) => {
    const destination = join(root, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, body);
    chmodSync(destination, mode);
    return {
      role,
      path,
      sha256: createHash("sha256").update(body).digest("hex"),
      byteLength: Buffer.byteLength(body),
      ...(role === "server" || role === "cli" || role === "web-assets" ? { version } : {}),
    };
  });
  const manifest: HeadlessArtifactManifest = {
    schemaVersion: 1,
    product: "octant",
    artifactVersion: version,
    target: { platform, arch },
    wireVersion: "1",
    storeVersion,
    components,
  };
  writeFileSync(join(root, "octant-artifact.json"), encodeHeadlessArtifactManifest(manifest));
  writeFileSync(
    join(root, "octant-artifact.sig"),
    encodeHeadlessArtifactSignature(signHeadlessArtifactManifest(manifest, ring, signingKey)),
  );
  mkdirSync(folder, { recursive: true });
  const tarball = join(folder, `${name}.tar.gz`);
  execFileSync("tar", ["-czf", tarball, "-C", work, name]);
  return tarball;
}

/**
 * A stand-in server: `ssh` runs the remote command in `sh` with `$HOME` set to
 * the server's home and stand-ins for `uname`, `ip` and `loginctl` first on
 * its PATH, so the probe reads a Linux x64 or Apple silicon machine.
 */
function standInServer(addresses: ReadonlyArray<string>, platform: "linux" | "darwin" = "linux") {
  const scratch = scratchDirectory();
  const bin = join(scratch, "bin");
  const home = join(scratch, "home");
  mkdirSync(bin);
  mkdirSync(home);
  const script = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  script(
    "uname",
    platform === "darwin"
      ? 'if [ "$1" = "-s" ]; then echo Darwin; else echo "Darwin arm64"; fi'
      : 'if [ "$1" = "-s" ]; then echo Linux; else echo "Linux x86_64"; fi',
  );
  script(
    "ip",
    [
      "echo '1: lo    inet 127.0.0.1/8 scope host lo'",
      ...addresses.map(
        (address, index) =>
          `echo '${String(index + 2)}: eth${String(index)}    inet ${address}/24 scope global eth${String(index)}'`,
      ),
    ].join("\n"),
  );
  script("loginctl", "echo no");
  const ssh = join(scratch, "ssh");
  writeFileSync(
    ssh,
    `#!/usr/bin/env node
const { spawn } = require('node:child_process');
const env = { PATH: ${JSON.stringify(bin)} + ':' + process.env.PATH, HOME: ${JSON.stringify(home)} };
if (require("node:fs").existsSync(env.HOME + "/custom-environment")) env.OCTANT_DATA_DIR = env.HOME + "/chosen";
const forward = process.argv.indexOf('-W');
if (forward !== -1) {
  const receipt = require('node:fs').readFileSync(env.HOME + '/.local/share/octant/octant-host.json', 'utf8');
  const target = new URL(JSON.parse(receipt).url);
  if (target.hostname !== '127.0.0.1' || process.argv[forward + 1] !== target.host) process.exit(1);
  const stream = require('node:net').connect(Number(target.port), target.hostname);
  stream.setTimeout(5000, () => stream.destroy());
  process.stdin.pipe(stream).pipe(process.stdout);
  stream.on('close', () => process.exit());
  return;
}
const child = spawn('sh', ['-c', process.argv[process.argv.length - 1]], { stdio: 'inherit', env });
child.on('exit', (code) => process.exit(code ?? 1));`,
  );
  chmodSync(ssh, 0o700);
  // The simulated SSH destination has its own system package and service locations.
  const system = join(scratch, "system");
  class FixtureConnection extends ServerConnection {
    override run(server: ServerAddress, input: ServerCallInput) {
      return super.run(server, {
        ...input,
        script: input.script.replaceAll(/\/(?:usr|opt|etc)\//g, (folder) => system + folder),
      });
    }
  }
  const connection = new FixtureConnection({
    sshPath: ssh,
    agentSocket: () => undefined,
    controlDirectory: () => scratch,
  });
  const calls = () =>
    existsSync(join(home, "octant-calls.log"))
      ? readFileSync(join(home, "octant-calls.log"), "utf8")
      : "";
  return {
    connection,
    home,
    system,
    calls,
    sshPath: ssh,
    state: join(
      home,
      platform === "darwin" ? "Library/Application Support/Octant" : ".local/state/octant",
    ),
    data: join(
      home,
      platform === "darwin" ? "Library/Application Support/Octant" : ".local/share/octant",
    ),
  };
}

function openJournal(path: string) {
  const connection = openSqlite(path);
  onTestFinished(() => connection.close());
  applyMigrations(connection, MIGRATIONS, () => "2026-11-20T12:00:00.000Z");
  const runtime = createPhase1RuntimeRegistries();
  return new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => new Date().toISOString(),
  });
}

/**
 * The hub as an update and a removal see it. The member's signed hello names
 * the version its `current` link points at, with the protocol range the test
 * sets, unless the test makes it unreachable or unproven.
 */
function standInUpkeepHub(state: string, home: string) {
  const hello: {
    answer: "signed" | "unreachable" | "unproven";
    protocolRange: { readonly min: number; readonly max: number };
    byVersion: Record<
      string,
      {
        readonly answer?: "signed" | "unreachable" | "unproven";
        readonly buildVersion?: string;
        readonly protocolRange?: { readonly min: number; readonly max: number };
      }
    >;
  } = { answer: "signed", protocolRange: { min: 1, max: 1 }, byVersion: {} };
  const removed: HubMemberId[] = [];
  // Another member the hub admitted later may listen at the departing
  // member's old address; the roster still lists that one.
  const roster = { otherAtOldListener: false, roleOn: true };
  const hub: MemberUpkeepHub = {
    roleOn: () => roster.roleOn,
    listed: () => roster.otherAtOldListener || !existsSync(join(home, "left-hub")),
    hellosFrom: () => roster.roleOn && !existsSync(join(home, "left-hub")),
    listsMember: (memberId) =>
      String(memberId) === String(MEMBER_ID) ? !existsSync(join(home, "left-hub")) : true,
    readHello: async (): Promise<MemberHelloReading> => {
      const current = basename(readlinkSync(join(state, "install", "current")));
      const override = hello.byVersion[current];
      const answer = override?.answer ?? hello.answer;
      if (answer !== "signed") return { status: answer };
      return {
        status: "read",
        buildVersion: override?.buildVersion ?? current,
        protocolRange: override?.protocolRange ?? hello.protocolRange,
      };
    },
    removeMember: async (memberId) => {
      removed.push(memberId);
      writeFileSync(join(home, "left-hub"), "");
      return "removed";
    },
  };
  return { hub, hello, removed, roster };
}

function setUp(
  options: {
    readonly addresses?: ReadonlyArray<string>;
    readonly unproven?: boolean;
    readonly trusted?: boolean;
    /** The build the person placed on this computer, or none. */
    readonly placed?: "1.2.3" | "none";
    readonly unreadDownloadMs?: number;
    /** Where this computer downloads builds from; none by default. */
    readonly feed?: (keys: {
      readonly releaseKey: ReturnType<typeof keyPair>;
      readonly otherKey: ReturnType<typeof keyPair>;
    }) => HeadlessBuildFeed;
    readonly recordsIdentity?: boolean;
    readonly journalPath?: string;
    readonly server?: ReturnType<typeof standInServer>;
    readonly identify?: ConstructorParameters<typeof MemberInstallService>[0]["identify"];
  } = {},
) {
  const server =
    options.server ?? standInServer(options.addresses ?? ["100.101.102.103", "192.168.1.20"]);
  const releaseKey = keyPair();
  const otherKey = keyPair();
  const builds = join(scratchDirectory(), "headless-builds");
  if (options.placed !== "none") {
    signedBuild(
      builds,
      options.trusted === false ? otherKey.privateKeyBase64 : releaseKey.privateKeyBase64,
    );
  }
  const journalPath = options.journalPath ?? join(scratchDirectory(), "events.sqlite3");
  const journal = openJournal(journalPath);
  const store = new ShieldServerStore({
    journal,
    personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
    uuid: randomUUID,
    clock: () => "2026-11-20T12:00:00.000Z",
  });
  store.load();
  if (!options.journalPath) {
    store.register({
      server: { alias: "devbox", user: "build", profile: "operate", deployCommands: [] },
      principal: "local-window",
    });
  }
  const serverId = String(store.servers()[0]?.serverId);
  const direct = {
    hostId: MEMBER_ID,
    pin: "sha256-" + "A".repeat(43),
    fingerprint: "a".repeat(64),
  };
  const headlessBuilds = createHeadlessBuilds({
    folder: builds,
    trustedKeys: {
      stable: [],
      preview: [releaseKey.publicKeyBase64],
      candidate: [releaseKey.publicKeyBase64],
    },
    ...(options.feed === undefined ? {} : { feed: options.feed({ releaseKey, otherKey }) }),
    ...(options.unreadDownloadMs === undefined
      ? {}
      : { unreadDownloadMs: options.unreadDownloadMs }),
  });
  const work = new MemberServerWork();
  const serviceOptions = {
    servers: () => store.servers(),
    connection: server.connection,
    builds: headlessBuilds,
    work,
    identify:
      options.identify ??
      (async (input) =>
        !options.unproven &&
        input.output.includes("listening on " + input.address + ":" + input.port)
          ? direct
          : undefined),
    journal: store,
    uuid: randomUUID,
    now: Date.now,
  } satisfies ConstructorParameters<typeof MemberInstallService>[0];
  const service = new MemberInstallService(serviceOptions);
  const upkeepHub = standInUpkeepHub(server.state, server.home);
  const upkeep = new MemberUpkeepService({
    servers: () => store.servers(),
    connection: server.connection,
    builds: headlessBuilds,
    hub: upkeepHub.hub,
    verifyDirect: async (listener, output) =>
      listener.direct?.hostId === MEMBER_ID &&
      output.includes("listening on " + listener.address + ":" + listener.port),
    journal: store,
    work,
    protocolVersion: 1,
    uuid: randomUUID,
    now: Date.now,
    sleep: (milliseconds) => new Promise((done) => setTimeout(done, Math.min(milliseconds, 50))),
    helloWaitMs: 500,
  });
  const records = () =>
    journal
      .replayAggregateType({
        aggregateType: SHIELD_SERVERS_AGGREGATE,
        afterSequence: 0,
        limit: 100,
      })
      .filter((envelope) => String(envelope.aggregateId) === serverId);
  return {
    server,
    service,
    upkeep,
    upkeepHub,
    store,
    serviceOptions,
    serverId,
    recordsIdentity: options.recordsIdentity !== false,
    records,
    builds,
    otherKey,
    releaseKey,
    journal,
    journalPath,
  };
}

const person: MemberInstallRequester = {
  kind: "person",
  actor: decodeEventActor({ kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID }),
};

const PERSON_PAIRED = { origin: "https://phone.example", admittedBy: "host-person" } as const;

/** One request to the route from a paired device, authenticated as the remote listener binds it. */
async function askAsDevice(
  setup: ReturnType<typeof setUp>,
  principal: { readonly origin: string; readonly admittedBy?: string },
  body: unknown,
  sshSessions?: SshHostSessionService,
): Promise<Response> {
  const route = createMemberInstallRouteHandler({
    windowAuthorityStore: new WindowAuthorityStore(),
    service: setup.service,
    upkeep: setup.upkeep,
    ...(sshSessions === undefined ? {} : { sshSessions }),
  });
  const request = new Request(`http://127.0.0.1${MEMBER_INSTALL_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  bindPrincipalRouteContext(request, {
    principal: {
      kind: "remote-device",
      hostId: "11111111-1111-4111-8111-111111111111",
      deviceId: PAIRED_DEVICE,
      credentialGeneration: 1,
      protocolVersion: 1,
      capabilityDigest: "a".repeat(64),
      sessionId: "55000000-0000-4000-8000-0000000000aa",
      ...principal,
    } as never,
    scopeId: PAIRED_DEVICE as never,
  });
  const response = await route(request);
  if (response === undefined) throw new Error("The route did not answer.");
  return response;
}

function planOf(result: MemberInstallResult) {
  if (result.kind !== "member-install-plan") throw new Error(JSON.stringify(result));
  return result.plan;
}

async function installOver(
  setup: ReturnType<typeof setUp>,
  requester: MemberInstallRequester = person,
) {
  const plan = planOf(await setup.service.prepare(setup.serverId, requester));
  const confirmed = await setup.service.confirm(
    { planId: String(plan.planId), listenAddress: "100.101.102.103" },
    requester,
  );
  if (confirmed.kind !== "member-install-progress") throw new Error(JSON.stringify(confirmed));
  return { plan, progress: await settled(setup, String(confirmed.progress.installId)) };
}

/** Reads an install's steps, as the sheet does, until it stops running. */
async function settled(setup: ReturnType<typeof setUp>, installId: string) {
  for (;;) {
    const read = setup.service.progress(installId, person);
    if (read.kind !== "member-install-progress") throw new Error(JSON.stringify(read));
    if (read.progress.state !== "running") return read.progress;
    await new Promise((done) => setTimeout(done, 10));
  }
}

function writeTemporaryHost(home: string, counts: ReadonlyArray<number>, incompleteAt?: number) {
  writeFileSync(
    join(home, "temporary-host.cjs"),
    `
      const fs = require("node:fs");
      const { OCTANT_DATA_DIR, OCTANT_SERVER_PORT, OCTANT_LOGS_DIR } = process.env;
      if (OCTANT_LOGS_DIR !== require("node:path").dirname(OCTANT_DATA_DIR) + "/logs") process.exit(1);
      const instanceId = "temporary-instance";
      setTimeout(() => process.exit(1), 30_000).unref();
      if (fs.existsSync(process.env.HOME + "/supervise") && !process.argv[2]) {
        const child = require("node:child_process").spawn(process.execPath, [__filename, "host"], { stdio: "inherit" });
        child.once("exit", () => process.exit());
        process.on("SIGTERM", () => process.exit());
        setInterval(() => {
          if (fs.existsSync(process.env.HOME + "/exit-supervisor")) process.exit();
        }, 25).unref();
        return;
      }
      setInterval(() => {
        if (fs.existsSync(process.env.HOME + "/exit-host")) process.exit();
        if (!fs.existsSync(OCTANT_DATA_DIR)) process.exit();
        try { process.kill(${process.pid}, 0); } catch { process.exit(); }
      }, 250).unref();
      let checks = 0;
      require("node:http").createServer((request, response) => {
        const count = ${JSON.stringify(counts)}[checks++];
        const body = JSON.stringify({ product: "Octant", status: "ok", instanceId, activeAgentCount: count });
        response.writeHead(200, { "Content-Length": body.length + (checks === ${incompleteAt ?? 0} ? 1 : 0), Connection: "close" });
        response.end(body);
      }).listen(Number(OCTANT_SERVER_PORT), "127.0.0.1", () => {
        fs.mkdirSync(OCTANT_DATA_DIR + "/run", { recursive: true });
        fs.writeFileSync(OCTANT_DATA_DIR + "/run/owner.json", JSON.stringify({
          hostId: "temporary", instanceId, pid: process.pid
        }));
        fs.writeFileSync(OCTANT_DATA_DIR + "/octant-host.json", JSON.stringify({
          url: "http://127.0.0.1:" + OCTANT_SERVER_PORT + "/", hostId: "temporary", instanceId
        }));
      });
    `,
  );
}

/** The production probe reads these receipts and challenges the instance via curl. */
async function startInstalledHost(
  server: ReturnType<typeof standInServer>,
  stagedVersion?: string,
) {
  const hostId = deriveHostRuntimeHostId(server.data);
  const data = stagedVersion ? join(server.home, "staged-host") : server.data;
  const endpoint = join(server.data, "run/control.sock");
  const instanceId = randomUUID();
  const serverVersion =
    stagedVersion ?? basename(readlinkSync(join(server.state, "install/current")));
  const host = await nodeServe({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) =>
      new URL(request.url).pathname === "/health"
        ? healthResponse(serverVersion, instanceId)
        : new Response(null, { status: 404 }),
  });
  onTestFinished(() => host.stop(true));
  const common = {
    schemaVersion: 1,
    hostId,
    instanceId,
    serverVersion,
    wireVersion: "1",
    serviceMode: "service",
  } as const;
  const now = new Date().toISOString();
  mkdirSync(join(data, "run"), { recursive: true });
  writeFileSync(
    join(data, "octant-host.json"),
    encodeHostInfoReceipt({
      ...common,
      url: host.url.href,
      controlEndpoint: endpoint,
      updatedAt: now,
    }),
  );
  writeFileSync(
    join(data, "run/owner.json"),
    encodeOwnerReceipt({
      ...common,
      endpoint,
      pid: process.pid,
      processStart: await readHostRuntimeProcessStart(process.pid),
      nonceDigest: "a".repeat(64),
      createdAt: now,
    }),
  );
  return { host, hostId, instanceId };
}

function sshClient(setup: ReturnType<typeof setUp>) {
  const sessions = new SshHostSessionService({
    ...setup.serviceOptions,
    sshPath: setup.server.sshPath,
    hasInterruptedAdoption: (...args) => setup.service.hasInterruptedAdoption(...args),
  });
  onTestFinished(() => sessions.dispose());
  const ask = async (body: unknown, status = 200) => {
    const response = await askAsDevice(setup, PERSON_PAIRED, body, sessions);
    const result = decodeMemberInstallResult(await response.json());
    expect(response.status, JSON.stringify(result)).toBe(status);
    return result;
  };
  const inspect = async () => {
    const result = await ask({ kind: "inspect-ssh-host-session", serverId: setup.serverId });
    if (result.kind !== "ssh-host-session-plan") throw Error(JSON.stringify(result));
    return result.plan;
  };
  const adopt = { kind: "adopt-ssh-host-session", serverId: setup.serverId, confirmAdopt: true };
  const confirm = async (planId: string) => {
    const started = await ask({
      kind: "confirm-member-install",
      planId,
      listenAddress: "100.101.102.103",
    });
    if (started.kind !== "member-install-progress") throw Error(JSON.stringify(started));
    return settled(setup, started.progress.installId);
  };
  const install = async () => {
    const { planId, artifactVersion } = planOf(await ask(adopt));
    if (!existsSync(join(setup.server.state, "install")))
      await startInstalledHost(setup.server, artifactVersion);
    return confirm(planId);
  };
  return { ask, inspect, adopt, sessions, install, confirm };
}

/** A service receipt for the stand-in CLI. No forwarded session or HTTP listener is needed. */
async function offlineAdoption(setup: ReturnType<typeof setUp>) {
  const client = sshClient(setup);
  const plan = planOf(await client.ask(client.adopt));
  const staged = join(setup.server.home, "staged-host/run");
  mkdirSync(staged, { recursive: true });
  writeFileSync(
    join(staged, "owner.json"),
    JSON.stringify({
      hostId: deriveHostRuntimeHostId(setup.server.data),
      instanceId: randomUUID(),
      serverVersion: plan.artifactVersion,
      serviceMode: "service",
    }),
  );
  return { client, plan };
}

describe("permanent installation from the SSH review", () => {
  it("requires the person's consent and an offered private address before any install work", async () => {
    const setup = setUp();
    const { ask, adopt } = sshClient(setup);
    const run = vi.spyOn(setup.server.connection, "run");
    for (const consent of [undefined, false]) {
      expect(
        (await askAsDevice(setup, PERSON_PAIRED, { ...adopt, confirmAdopt: consent })).status,
      ).toBe(400);
    }
    expect(
      (await askAsDevice(setup, PERSON_PAIRED, { ...adopt, canRetryInstall: true })).status,
    ).toBe(400);
    const restricted = [
      { origin: "https://phone.example", admittedBy: "hub-roster" },
      { origin: AGENT_ACCESS_ORIGIN, admittedBy: "host-person" },
    ];
    for (const principal of restricted) {
      expect((await askAsDevice(setup, principal, adopt)).status).toBe(403);
    }
    expect(run).not.toHaveBeenCalled();
    const plan = planOf(await ask(adopt));
    const confirm = {
      kind: "confirm-member-install",
      planId: plan.planId,
      listenAddress: "100.101.102.103",
    };
    for (const principal of restricted) {
      expect((await askAsDevice(setup, principal, confirm)).status).toBe(403);
    }
    expect(await ask({ ...confirm, listenAddress: "192.168.1.21" }, 409)).toMatchObject({
      reason: "address-not-offered",
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(setup.records()).toEqual([]);
    expect(existsSync(setup.server.state)).toBe(false);
    const isolated = sshClient(setUp({ addresses: [] }));
    expect(await isolated.ask(isolated.adopt, 409)).toMatchObject({ reason: "no-private-address" });
  });

  it("refuses a changed SSH pin between review and confirmation before copying", async () => {
    const setup = setUp();
    const { ask, adopt } = sshClient(setup);
    const pin = vi
      .spyOn(setup.server.connection, "pinnedKnownHostsFile")
      .mockReturnValue("/fixture/first");
    const plan = planOf(await ask(adopt));
    pin.mockReturnValue("/fixture/replacement");
    expect(
      await ask(
        { kind: "confirm-member-install", planId: plan.planId, listenAddress: "100.101.102.103" },
        409,
      ),
    ).toMatchObject({ reason: "identity-mismatch" });
    expect(setup.records()).toEqual([]);
    expect(existsSync(setup.server.state)).toBe(false);
  });

  it("installs once, replays the verified identity and reuses the restarted service through SSH", async () => {
    const network = new HubTestNetwork();
    const cleanups: Array<() => Promise<void> | void> = [];
    onTestFinished(async () => {
      for (const cleanup of cleanups.reverse()) await cleanup();
    });
    const agent = vi
      .spyOn(sshDiscovery, "resolvePersonSshAgent")
      .mockReturnValue({ kind: "missing", socket: undefined });
    onTestFinished(() => agent.mockRestore());
    const setup = setUp({
      placed: "none",
      identify: (input) =>
        identifyInstalledComputer({
          ...input,
          transport: createPinnedHubTransport(network.network),
          now: Date.now,
          protocolVersion: REMOTE_ACCESS_PROTOCOL_VERSION,
        }),
    });
    const { server } = setup;
    const version = "0.1.0";
    signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, version);
    const client = sshClient(setup);
    expect(await client.inspect()).toMatchObject({ existing: { kind: "none" } });
    const plan = planOf(await client.ask(client.adopt));
    expect(plan).toMatchObject({
      artifactVersion: version,
      service: "systemd-user",
      signature: "verified",
      joins: { kind: "direct" },
    });
    expect(server.calls()).toBe("");
    expect(existsSync(server.state)).toBe(false);
    expect(setup.records()).toEqual([]);

    // Identification uses the private network fixture to challenge a signed hello over loopback.
    const address = "100.101.102.103";
    const target = await startHubTestHost({ name: "Devbox", address, network, cleanups });
    const first = await startInstalledHost(server, version);
    expect(first.hostId).not.toBe(target.hostId);
    if (!target.listener.tlsPin) throw Error("The test listener must present a TLS pin.");
    writeFileSync(join(server.home, "listener-pin"), target.listener.tlsPin);
    const confirm = { kind: "confirm-member-install", planId: plan.planId, listenAddress: address };
    const started = await client.ask(confirm);
    if (started.kind !== "member-install-progress") throw Error(JSON.stringify(started));
    const installId = started.progress.installId;
    await vi.waitFor(
      async () => {
        const read = await client.ask({ kind: "read-member-install", installId });
        expect(read).toMatchObject({ progress: { state: "installed" } });
      },
      { timeout: 10_000 },
    );
    expect(await client.ask(confirm, 409)).toMatchObject({ reason: "plan-expired" });
    const calls = server.calls();
    expect(calls.trim().split("\n")).toEqual([
      expect.stringMatching(/^server install --artifact /),
      "server start --create-service",
      "server status",
      "listener enable --hostname 100.101.102.103 --port 8443",
    ]);
    expect(setup.records()).toHaveLength(7);
    expect(
      setup
        .records()
        .every(({ actor }) => actor.kind === "remote-device" && actor.deviceId === PAIRED_DEVICE),
    ).toBe(true);
    expect(target.direct.inventory().links).toEqual([]);
    expect(target.hub.status().enabled).toBe(false);

    const reviewed = await client.inspect();
    expect(reviewed.existing).toMatchObject({
      kind: "running-compatible",
      hostId: first.hostId,
      owner: "self-managed",
    });
    await first.host.stop(true);
    const restarted = await startInstalledHost(server);
    expect(restarted.hostId).toBe(first.hostId);
    expect(restarted.instanceId).not.toBe(first.instanceId);
    expect(
      await client.ask(
        {
          kind: "open-ssh-host-session",
          mode: "reuse",
          planId: reviewed.planId,
          expectedHostId: first.hostId,
        },
        409,
      ),
    ).toMatchObject({ reason: "identity-mismatch" });
    await client.sessions.dispose();

    const reopened = setUp({ journalPath: setup.journalPath, server, placed: "none" });
    const { ask, inspect } = sshClient(reopened);
    expect(await ask({ kind: "list-member-computers" })).toMatchObject({
      members: [
        {
          serverId: setup.serverId,
          artifactVersion: version,
          listenAddress: address,
          direct: {
            hostId: target.hostId,
            fingerprint: target.direct.endpoint()?.fingerprint,
            pin: target.listener.tlsPin,
          },
        },
      ],
    });
    const current = await inspect();
    expect(current).toMatchObject({
      recommendedAction: "reuse-running",
      existing: { kind: "running-compatible", hostId: restarted.hostId, version },
    });
    const reuse = {
      kind: "open-ssh-host-session",
      planId: current.planId,
      mode: "reuse",
      expectedHostId: restarted.hostId,
      renewableAttachment: true,
    };
    expect(await ask({ ...reuse, mode: "temporary" }, 409)).toMatchObject({
      reason: "existing-running",
    });
    expect(await ask({ ...reuse, expectedHostId: target.hostId }, 409)).toMatchObject({
      reason: "identity-mismatch",
    });
    const connect = async (planId: string) => {
      const result = await ask({ ...reuse, planId });
      if (result.kind !== "ssh-host-session") throw Error(JSON.stringify(result));
      expect(result.session).toMatchObject({
        ownership: "pre-existing",
        hostId: restarted.hostId,
        state: "connected",
        attachmentId: expect.any(String),
      });
      return result.session;
    };
    const disconnect = (session: SshHostSessionView) =>
      ask({
        kind: "disconnect-ssh-host-session",
        sshSessionId: session.sessionId,
        attachmentId: session.attachmentId,
      });
    const [one, two] = await Promise.all([connect(current.planId), connect(current.planId)]);
    expect(one.sessionId).toBe(two.sessionId);
    expect(one.attachmentId).not.toBe(two.attachmentId);
    expect(await disconnect(one)).toMatchObject({
      session: { state: "connected", attachedClients: 1 },
    });
    const checkHealth = async (endpoint: string | undefined) => {
      if (!endpoint) throw Error("Missing endpoint");
      const response = await fetch(new URL("/health", endpoint));
      expect(await response.json()).toMatchObject({ instanceId: restarted.instanceId });
    };
    await checkHealth(two.localEndpoint);
    expect(await disconnect(two)).toMatchObject({
      session: { state: "closed", attachedClients: 0 },
    });
    await expect(fetch(two.localEndpoint + "/health")).rejects.toThrow();
    const again = await connect((await inspect()).planId);
    expect(again.sessionId).not.toBe(two.sessionId);
    await checkHealth(again.localEndpoint);
    expect(await disconnect(again)).toMatchObject({ session: { state: "closed" } });
    await checkHealth(restarted.host.url.href);
    expect(server.calls()).toBe(calls);
    expect(readlinkSync(join(plan.installRoot, "current"))).toBe(
      join(plan.installRoot, "versions", version),
    );
    expect(existsSync(join(server.state, "ssh-sessions"))).toBe(false);
  }, 30_000);

  it.each(["ready", "degraded", "changed descriptor"])(
    "requires the new launchd job to be ready and unchanged (%s)",
    async (condition) => {
      const server = standInServer(["100.101.102.103"], "darwin");
      const setup = setUp({ server, placed: "none" });
      signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, "1.2.3", 1, "preview", "darwin");
      if (condition === "degraded") writeFileSync(join(server.home, "degraded"), "");
      if (condition === "changed descriptor") writeFileSync(join(server.home, "swap-job"), "");
      const { install, inspect } = sshClient(setup);
      const progress = await install();
      const calls = server.calls().trim().split("\n");
      expect(calls.slice(0, 2)).toEqual([
        expect.stringMatching(/^server install /),
        "server start --create-service",
      ]);
      if (condition === "ready") {
        expect(progress.state).toBe("installed");
        expect(calls.slice(2)).toEqual([
          "server status",
          "listener enable --hostname 100.101.102.103 --port 8443",
        ]);
      } else {
        const failed = condition === "degraded" ? "start" : "listen";
        expect(progress.steps.find(({ step }) => step === failed)?.state).toBe("failed");
        expect(calls.slice(2)).toEqual(condition === "degraded" ? [] : ["server status"]);
        if (condition === "degraded") expect((await inspect()).canRetryInstall).toBeUndefined();
      }
    },
  );

  it("refuses an older signed build before installation without falling back to a replacing start", async () => {
    const setup = setUp();
    writeFileSync(join(setup.server.home, "old-cli"), "");
    const progress = await sshClient(setup).install();
    expect(progress.steps.find(({ step }) => step === "install")).toMatchObject({
      state: "failed",
      message: expect.stringContaining("Use a newer signed Octant build"),
    });
    expect(existsSync(join(setup.server.state, "install"))).toBe(false);
    expect(setup.server.calls()).toBe("");
  });

  it("never switches an existing service to another version, even if installed after review", async () => {
    const setup = setUp();
    const { ask, adopt } = sshClient(setup);
    const plan = planOf(await ask(adopt));
    const install = join(setup.server.state, "install");
    const service = join(setup.server.home, ".config/systemd/user/octant.service");
    mkdirSync(join(install, "versions/0.9.0"), { recursive: true });
    symlinkSync("versions/0.9.0", join(install, "current"));
    mkdirSync(dirname(service), { recursive: true });
    writeFileSync(service, "existing service");
    const result = await ask(
      { kind: "confirm-member-install", planId: plan.planId, listenAddress: "100.101.102.103" },
      409,
    );
    expect(result).toMatchObject({ reason: "incompatible-existing" });
    expect(await ask(adopt, 409)).toMatchObject({ reason: "incompatible-existing" });
    expect(readlinkSync(join(install, "current"))).toBe("versions/0.9.0");
    expect(readFileSync(service, "utf8")).toBe("existing service");
    expect(setup.server.calls()).toBe("");
    expect(setup.records()).toEqual([]);
  });

  it("leaves an independent user service that appears during upload unchanged", async () => {
    const setup = setUp();
    const { install } = sshClient(setup);
    const service = join(setup.server.home, ".config/systemd/user/octant.service");
    const connection = setup.server.connection;
    const run = connection.run.bind(connection);
    vi.spyOn(connection, "run").mockImplementation(async (server, input) => {
      const result = await run(server, input);
      if (input.script === VERIFY_SCRIPT) {
        mkdirSync(dirname(service), { recursive: true });
        writeFileSync(service, "existing service");
      }
      return result;
    });
    const progress = await install();
    expect(progress.state).toBe("failed");
    expect(progress.steps.find(({ step }) => step === "install")?.state).toBe("failed");
    expect(existsSync(join(setup.server.state, "install"))).toBe(false);
    expect(setup.server.calls()).toBe("");
    expect(readFileSync(service, "utf8")).toBe("existing service");
    expect(setup.store.memberComputers()).toEqual([]);
  });

  it("requires a new review if the SSH login changes its data folder before confirmation", async () => {
    const setup = setUp();
    const { client, plan } = await offlineAdoption(setup);
    const { connection, calls, state } = setup.server;
    const run = connection.run.bind(connection);
    vi.spyOn(connection, "run").mockImplementation((server, input) =>
      run(server, { ...input, script: 'export XDG_DATA_HOME="$HOME/other data"\n' + input.script }),
    );
    expect(
      await client.ask(
        { kind: "confirm-member-install", planId: plan.planId, listenAddress: "100.101.102.103" },
        409,
      ),
    ).toMatchObject({ reason: "identity-mismatch" });
    expect(setup.records()).toEqual([]);
    expect(existsSync(state)).toBe(false);
    expect(calls()).toBe("");
  });

  it.each([
    ["the login paths cannot be normalized", "tr() { return 1; }"],
    ["the state path spans multiple lines", 'export XDG_STATE_HOME="$HOME/stage\nsuffix"'],
  ])("refuses an adoption plan when %s", async (_, override) => {
    const setup = setUp();
    const { ask, adopt } = sshClient(setup);
    const { connection, calls } = setup.server;
    const run = connection.run.bind(connection);
    vi.spyOn(connection, "run").mockImplementation((server, input) =>
      run(server, { ...input, script: override + "\n" + input.script }),
    );
    expect(await ask(adopt, 409)).toMatchObject({ kind: "member-install-refused" });
    expect(setup.records()).toEqual([]);
    expect(calls()).toBe("");
  });

  it("keeps an adoption valid when the login adds trailing slashes to its XDG folders", async () => {
    const setup = setUp();
    const { client, plan } = await offlineAdoption(setup);
    const { connection, calls } = setup.server;
    const run = connection.run.bind(connection);
    vi.spyOn(connection, "run").mockImplementation((server, input) =>
      run(server, {
        ...input,
        script:
          'export XDG_DATA_HOME="$HOME/.local/share/" XDG_STATE_HOME="$HOME/.local/state/" XDG_CONFIG_HOME="$HOME/.config/"\n' +
          input.script,
      }),
    );
    const progress = await client.confirm(plan.planId);
    expect(progress.steps.find(({ step }) => step === "listen")?.state).toBe("succeeded");
    expect(calls()).toContain("listener enable");
  });

  it("refuses to resume a proven service under another login configuration folder", async () => {
    const setup = setUp();
    const { client, plan } = await offlineAdoption(setup);
    const { home, connection, calls } = setup.server;
    writeFileSync(join(home, "listen-fails"), "");
    const first = await client.confirm(plan.planId);
    expect(first.steps.find(({ step }) => step === "listen")?.state).toBe("failed");
    const before = calls();
    const run = connection.run.bind(connection);
    const probe = vi.spyOn(connection, "run").mockImplementation((server, input) =>
      run(server, {
        ...input,
        script: 'export XDG_CONFIG_HOME="$HOME/other config"\n' + input.script,
      }),
    );
    expect(await client.ask(client.adopt, 409)).toMatchObject({ reason: "incompatible-existing" });
    expect(calls()).toBe(before);
    probe.mockRestore();
    expect(planOf(await client.ask(client.adopt)).installRoot).toBe(plan.installRoot);
  });

  it.each([
    ["install", 4, "XDG_STATE_HOME"],
    ["start", 1, "XDG_DATA_HOME"],
    ["listen", 3, "XDG_STATE_HOME"],
  ] as const)(
    "stops before %s if a login folder changes after review",
    async (step, index, variable) => {
      const setup = setUp();
      const { client, plan } = await offlineAdoption(setup);
      const { connection, calls } = setup.server;
      const run = connection.run.bind(connection);
      vi.spyOn(connection, "run").mockImplementation((server, input) =>
        run(
          server,
          input.args?.[index] === "ssh-adoption"
            ? { ...input, script: `export ${variable}="$HOME/another folder"\n${input.script}` }
            : input,
        ),
      );
      const progress = await client.confirm(plan.planId);
      expect(progress.steps.find((entry) => entry.step === step)?.state).toBe("failed");
      const command = { install: "server install", start: "server start", listen: "server status" };
      expect(calls()).not.toContain(command[step]);
      expect(calls()).not.toContain("listener enable");
      expect(setup.store.memberComputers()).toEqual([]);
      if (step === "install") expect(existsSync(plan.installRoot)).toBe(false);
    },
  );

  it.each([
    "user service",
    "chosen directory",
    "environment override",
    "package record",
    "system unit",
    "packaged launcher",
  ])("protects a %s even if it appears after install but before start", async (kind) => {
    const setup = setUp();
    const { install, inspect, ask, adopt } = sshClient(setup);
    const { home, system, connection } = setup.server;
    const destination = new Map([
      ["user service", join(home, ".config/systemd/user/octant.service")],
      ["chosen directory", join(home, ".octant/data-location.json")],
      ["environment override", join(home, "custom-environment")],
      ["package record", join(system, "opt/octant-headless/installation.json")],
      ["system unit", join(system, "usr/lib/systemd/user/octant.service")],
      ["packaged launcher", join(system, "usr/bin/octant")],
    ]).get(kind);
    if (!destination) throw Error(kind);
    const content = JSON.stringify({ dataDirectory: join(home, "chosen") });
    const occupy = () => {
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, content);
    };
    occupy();
    expect(await ask(adopt, 409)).toMatchObject({ reason: "incompatible-existing" });
    expect(setup.records()).toEqual([]);
    rmSync(kind === "package record" ? dirname(destination) : destination, { recursive: true });
    const run = connection.run.bind(connection);
    vi.spyOn(connection, "run").mockImplementation(async (server, input) => {
      const result = await run(server, input);
      if (input.args?.[4] === "ssh-adoption") {
        occupy();
        if (kind === "user service") await startInstalledHost(setup.server);
      }
      return result;
    });
    const progress = await install();
    expect(progress.steps.find(({ step }) => step === "start")?.state).toBe("failed");
    expect((await inspect()).canRetryInstall).toBeUndefined();
    expect(await ask(adopt, 409)).toMatchObject({ reason: "incompatible-existing" });
    expect(readFileSync(destination, "utf8")).toBe(content);
    expect(setup.server.calls().trim().split("\n")).toEqual([
      expect.stringMatching(/^server install /),
    ]);
    expect(setup.store.memberComputers()).toEqual([]);
  });

  it.each(["install", "start", "listen"] as const)(
    "requires a proven start before resuming after a lost %s reply",
    async (step) => {
      const setup = setUp();
      const { client, plan } = await offlineAdoption(setup);
      const { connection, calls, home, data } = setup.server;
      const run = connection.run.bind(connection);
      const modeIndex = { install: 4, start: 1, listen: 3 }[step];
      let dropped = false;
      vi.spyOn(connection, "run").mockImplementation(async (server, input) => {
        const result = await run(server, input);
        if (dropped || input.args?.[modeIndex] !== "ssh-adoption") return result;
        expect(result).toMatchObject({ status: "ran", exitCode: 0 });
        dropped = true;
        return { status: "unreachable", message: "Connection lost after the command finished." };
      });
      const first = await client.confirm(plan.planId);
      expect(dropped).toBe(true);
      expect(first.steps.find((entry) => entry.step === step)?.state).toBe("failed");
      setup.store.load();
      expect(setup.store.memberComputers()).toEqual([]);
      const before = calls();
      const unit = join(home, ".config/systemd/user/octant.service");
      const owner = join(data, "run/owner.json");
      const snapshot = () =>
        [unit, owner].map((path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined));
      const original = snapshot();
      if (step === "install") expect(original).toEqual([undefined, undefined]);
      else expect(original).toEqual([expect.any(String), expect.any(String)]);
      if (step === "listen") {
        expect((await client.install()).state).toBe("installed");
        expect(calls().slice(before.length).trim().split("\n")).toEqual([
          "server status",
          "listener enable --hostname 100.101.102.103 --port 8443",
        ]);
        setup.store.load();
        expect(setup.store.memberComputers()).toHaveLength(1);
      } else {
        expect(await client.ask(client.adopt, 409)).toMatchObject({
          reason: "incompatible-existing",
        });
        expect(calls()).toBe(before);
        expect(calls()).not.toContain("listener enable");
      }
      expect(snapshot()).toEqual(original);
      expect(readlinkSync(join(plan.installRoot, "current"))).toBe(
        join(plan.installRoot, "versions", plan.artifactVersion),
      );
    },
  );

  it.each(["start", "listen"] as const)(
    "refuses a changed signed build immediately before %s",
    async (step) => {
      const setup = setUp();
      const { client, plan } = await offlineAdoption(setup);
      const { connection, calls } = setup.server;
      const run = connection.run.bind(connection);
      vi.spyOn(connection, "run").mockImplementation(async (server, input) => {
        if (input.args?.[step === "start" ? 1 : 3] === "ssh-adoption") {
          const current = join(plan.installRoot, "current");
          if (step === "start") writeFileSync(join(current, "octant-artifact.sig"), "different");
          else {
            // Even the original manifest and signature cannot authorize a different selection.
            const other = join(plan.installRoot, "other");
            symlinkSync(readlinkSync(current), other);
            rmSync(current);
            symlinkSync(other, current);
          }
        }
        return run(server, input);
      });
      const progress = await client.confirm(plan.planId);
      expect(progress.steps.find((entry) => entry.step === step)?.state).toBe("failed");
      expect(calls()).not.toContain(step === "start" ? "server start" : "server status");
      expect(calls()).not.toContain("listener enable");
      expect(setup.store.memberComputers()).toEqual([]);
    },
  );

  it("rechecks the selected build after the original service reports ready on retry", async () => {
    const setup = setUp();
    const { client, plan } = await offlineAdoption(setup);
    const { home, calls } = setup.server;
    const failure = join(home, "listen-fails");
    writeFileSync(failure, "");
    expect((await client.confirm(plan.planId)).state).toBe("failed");
    rmSync(failure);
    const before = calls();
    writeFileSync(join(home, "swap-build"), "");
    const retry = await client.install();
    expect(retry.steps.find(({ step }) => step === "listen")?.state).toBe("failed");
    expect(calls().slice(before.length)).toBe("server status\n");
    expect(setup.store.memberComputers()).toEqual([]);
  });

  it("offers a retry only on the original controller and never reinstalls or restarts the service", async () => {
    const setup = setUp();
    const { install, inspect } = sshClient(setup);
    const failure = join(setup.server.home, "listen-fails");
    writeFileSync(failure, "");
    expect((await install()).steps.find(({ step }) => step === "listen")?.state).toBe("failed");
    expect(setup.store.memberComputers()).toEqual([]);
    signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, "1.2.4");
    const before = setup.server.calls();
    rmSync(failure);
    const second = sshClient(
      setUp({ server: setup.server, journalPath: setup.journalPath, placed: "none" }),
    );
    expect((await second.inspect()).canRetryInstall).toBeUndefined();
    expect(await second.ask(second.adopt, 409)).toMatchObject({ reason: "incompatible-existing" });
    expect(await inspect()).toMatchObject({
      canRetryInstall: true,
      recommendedAction: "reuse-running",
    });
    expect((await install()).state).toBe("installed");
    expect(setup.server.calls().slice(before.length).trim().split("\n")).toEqual([
      "server status",
      "listener enable --hostname 100.101.102.103 --port 8443",
    ]);
    expect((await inspect()).canRetryInstall).toBeUndefined();
  });

  it.each(["review", "confirmation", "listen"])(
    "rejects a swapped ready instance before retry %s",
    async (phase) => {
      const setup = setUp();
      const { install, ask, inspect, adopt } = sshClient(setup);
      const { connection, home, calls } = setup.server;
      const failure = join(home, "listen-fails");
      writeFileSync(failure, "");
      expect((await install()).steps.find(({ step }) => step === "listen")?.state).toBe("failed");
      rmSync(failure);
      const before = calls();
      const swap = () => startInstalledHost(setup.server);
      if (phase === "review") await swap();
      else if (phase === "confirmation") {
        const { planId } = planOf(await ask(adopt));
        await swap();
        expect(
          await ask(
            { kind: "confirm-member-install", planId, listenAddress: "100.101.102.103" },
            409,
          ),
        ).toMatchObject({ reason: "incompatible-existing" });
      } else {
        const run = connection.run.bind(connection);
        vi.spyOn(connection, "run").mockImplementation(async (server, input) => {
          if (input.args?.[3] === "ssh-adoption") await swap();
          return run(server, input);
        });
        expect((await install()).steps.find(({ step }) => step === "listen")?.state).toBe("failed");
      }
      expect((await inspect()).canRetryInstall).toBeUndefined();
      expect(await ask(adopt, 409)).toMatchObject({ reason: "incompatible-existing" });
      expect(calls()).toBe(before);
      expect(setup.store.memberComputers()).toEqual([]);
    },
  );

  it("rejects an authenticated foreground owner even when the manager claims ready", async () => {
    const setup = setUp();
    const { install, inspect, ask, adopt } = sshClient(setup);
    const { connection, home } = setup.server;
    const run = connection.run.bind(connection);
    vi.spyOn(connection, "run").mockImplementation(async (server, input) => {
      if (input.args?.[1] === "ssh-adoption") {
        const owner = join(home, "staged-host/run/owner.json");
        writeFileSync(owner, readFileSync(owner, "utf8").replace('"service"', '"foreground"'));
      }
      return run(server, input);
    });
    expect((await install()).steps.find(({ step }) => step === "start")?.state).toBe("failed");
    expect((await inspect()).canRetryInstall).toBeUndefined();
    expect(await ask(adopt, 409)).toMatchObject({ reason: "incompatible-existing" });
    expect(setup.server.calls()).not.toContain("listener enable");
  });

  it("refuses a changed local archive even when the same version is still signed", async () => {
    const setup = setUp();
    const { install, ask, adopt } = sshClient(setup);
    writeFileSync(join(setup.server.home, "listen-fails"), "");
    expect((await install()).steps.find(({ step }) => step === "listen")?.state).toBe("failed");
    const before = setup.server.calls();
    signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, "1.2.3", 2);
    expect(await ask(adopt, 409)).toMatchObject({ reason: "incompatible-existing" });
    expect(setup.server.calls()).toBe(before);
  });

  it("refuses a retry when the installed build changed after review", async () => {
    const setup = setUp();
    const { install, ask, adopt } = sshClient(setup);
    writeFileSync(join(setup.server.home, "listen-fails"), "");
    expect((await install()).state).toBe("failed");
    const { planId, installRoot } = planOf(await ask(adopt));
    const before = setup.server.calls();
    writeFileSync(join(installRoot, "current/octant-artifact.sig"), "different");
    const started = await ask({
      kind: "confirm-member-install",
      planId,
      listenAddress: "100.101.102.103",
    });
    if (started.kind !== "member-install-progress") throw Error(JSON.stringify(started));
    const progress = await settled(setup, started.progress.installId);
    expect(progress.steps.find(({ step }) => step === "install")?.state).toBe("failed");
    expect(setup.server.calls()).toBe(before);
    expect(setup.store.memberComputers()).toEqual([]);
  });
});

describe("making a registered server an Octant computer over SSH", () => {
  it.each(["copy", "verify", "cancel-copy", "cancel-verify", "install", "unowned", "missing-pid"])(
    "cleans only the owned SSH bootstrap folder on %s failure",
    async (failure) => {
      const setup = setUp({ addresses: [] });
      const abort = new AbortController();
      const connection = setup.server.connection;
      const run = connection.run.bind(connection);
      let folder = "";
      vi.spyOn(connection, "run").mockImplementation(async (server, input): Promise<ServerCall> => {
        const copy = input.script.includes(COPY_SCRIPT);
        const verify = input.script === VERIFY_SCRIPT;
        const install = input.script.includes('owner":"temporary-ssh"');
        if (copy) folder = input.args?.[0] ?? "";
        if (install && failure === "install") {
          return run(server, { ...input, script: "exit 1" });
        }
        const result = await run(server, input);
        if (copy && failure === "unowned") writeFileSync(join(folder, "session-id"), "other");
        if (copy && failure === "missing-pid") {
          mkdirSync(join(folder, "data"));
          writeFileSync(join(folder, "data", "octant-host.json"), "{}");
          abort.abort();
        }
        if ((copy && failure === "cancel-copy") || (verify && failure === "cancel-verify")) {
          abort.abort();
        }
        if (
          (copy && (failure === "copy" || failure === "unowned")) ||
          (verify && failure === "verify")
        ) {
          return { status: "unreachable", message: "reply lost" };
        }
        return result;
      });
      const sessions = new SshHostSessionService(setup.serviceOptions);
      try {
        const review = await sessions.inspect(setup.serverId, person, abort.signal);
        if (review.kind !== "ssh-host-session-plan") throw new Error(JSON.stringify(review));
        expect(
          await sessions.open(
            { planId: review.plan.planId, mode: "temporary" },
            person,
            abort.signal,
          ),
        ).toMatchObject({ kind: "member-install-refused" });
        expect(folder).not.toBe("");
        expect(existsSync(folder)).toBe(failure === "unowned" || failure === "missing-pid");
        expect(setup.server.calls()).not.toContain("server run");
      } finally {
        await sessions.dispose();
      }
    },
  );

  it("recovers a lost SSH startup reply and drains only after the running instance is idle", async () => {
    const setup = setUp({ addresses: [] });
    writeTemporaryHost(setup.server.home, [2, 0, 0]);
    const delays: number[] = [];
    let now = Date.now();
    let folder = "";
    let pid = 0;
    let port = 0;
    const connection = setup.server.connection;
    const run = connection.run.bind(connection);
    vi.spyOn(connection, "run").mockImplementation(async (server, input): Promise<ServerCall> => {
      const result = await run(server, input);
      if (
        input.script.includes('owner":"temporary-ssh"') &&
        result.status === "ran" &&
        result.exitCode === 0
      ) {
        folder = input.args?.[0] ?? "";
        pid = Number(readFileSync(join(folder, "runtime.pid"), "utf8"));
        port = Number(result.output.toString("utf8").match(/^port=(\d+)$/m)?.[1]);
        return { status: "unreachable", message: "reply lost after startup" };
      }
      return result;
    });
    const sessions = new SshHostSessionService({
      ...setup.serviceOptions,
      now: () => now,
      scheduleTimer: (fn, ms) => {
        delays.push(ms);
        return setTimeout(() => {
          now += ms;
          fn();
        }, 10);
      },
    });
    try {
      const signal = new AbortController().signal;
      const review = await sessions.inspect(setup.serverId, person, signal);
      if (review.kind !== "ssh-host-session-plan") throw new Error(JSON.stringify(review));
      expect(
        await sessions.open(
          { planId: review.plan.planId, mode: "temporary", idleTimeoutMinutes: 1 },
          person,
          signal,
        ),
      ).toMatchObject({ kind: "member-install-refused" });
      expect(pid).toBeGreaterThan(1);
      expect(process.kill(pid, 0)).toBe(true);
      await vi.waitFor(() => expect(existsSync(folder)).toBe(false), { timeout: 10_000 });
      expect(delays).toEqual([15_000, 60_000]);
      expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
      await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
    } finally {
      await sessions.dispose();
    }
  });

  it.each(["startup", "shutdown"])(
    "waits for the last temporary SSH process before cleaning up after %s",
    async (phase) => {
      const setup = setUp({ addresses: [] });
      const { home, connection } = setup.server;
      writeFileSync(join(home, "supervise"), "");
      writeTemporaryHost(home, [0, 0, 2]);
      let now = Date.now();
      let folder = "";
      let child = 0;
      let supervisor = 0;
      let port = 0;
      let checked = false;
      const run = connection.run.bind(connection);
      vi.spyOn(connection, "run").mockImplementation(async (server, input): Promise<ServerCall> => {
        const result = await run(server, input);
        if (input.script.includes("remove_stopped") && !input.script.includes("kill -TERM")) {
          checked = true;
        }
        if (
          input.script.includes('owner":"temporary-ssh"') &&
          result.status === "ran" &&
          result.exitCode === 0
        ) {
          folder = input.args?.[0] ?? "";
          supervisor = Number(readFileSync(join(folder, "runtime.pid"), "utf8"));
          child = Number(result.output.toString("utf8").match(/^ownerPid=(\d+)$/m)?.[1]);
          port = Number(result.output.toString("utf8").match(/^port=(\d+)$/m)?.[1]);
          if (phase === "startup") {
            writeFileSync(join(home, "exit-supervisor"), "");
            await vi.waitFor(() =>
              expect(() => process.kill(supervisor, 0)).toThrow(
                expect.objectContaining({ code: "ESRCH" }),
              ),
            );
            return { status: "unreachable", message: "lost startup" };
          }
        }
        return result;
      });
      const sessions = new SshHostSessionService({
        ...setup.serviceOptions,
        now: () => now,
        scheduleTimer: (fn, ms) =>
          setTimeout(() => {
            now += ms;
            fn();
          }, 30),
        openForward: async ({ remotePort }) => ({
          localPort: remotePort,
          localEndpoint: `http://127.0.0.1:${remotePort}`,
          close: async () => undefined,
        }),
      });
      try {
        const signal = new AbortController().signal;
        const review = await sessions.inspect(setup.serverId, person, signal);
        if (review.kind !== "ssh-host-session-plan") throw new Error(JSON.stringify(review));
        const result = await sessions.open(
          { planId: review.plan.planId, mode: "temporary" },
          person,
          signal,
        );
        if (phase === "shutdown") {
          if (result.kind !== "ssh-host-session") throw new Error(JSON.stringify(result));
          await sessions.disconnect(result.session.sessionId, person);
          await vi.waitFor(() => expect(checked).toBe(true), { timeout: 10_000 });
        } else {
          expect(result.kind).toBe("member-install-refused");
        }
        expect(child).toBeGreaterThan(1);
        expect(child).not.toBe(supervisor);
        expect(() => process.kill(supervisor, 0)).toThrow(
          expect.objectContaining({ code: "ESRCH" }),
        );
        expect(process.kill(child, 0)).toBe(true);
        const receipt = join(folder, "data", "run", "owner.json");
        expect(existsSync(receipt)).toBe(true);
        // A normal host release removes its receipt before the process actually exits.
        rmSync(receipt);
        checked = false;
        await vi.waitFor(() => expect(checked).toBe(true), { timeout: 10_000 });
        expect(existsSync(folder)).toBe(true);
        writeFileSync(join(home, "exit-host"), "");
        await vi.waitFor(() => expect(existsSync(folder)).toBe(false), { timeout: 10_000 });
      } finally {
        await sessions.dispose();
        writeFileSync(join(home, "exit-host"), "");
        if (child > 1) {
          await vi.waitFor(() =>
            expect(() => process.kill(child, 0)).toThrow(
              expect.objectContaining({ code: "ESRCH" }),
            ),
          );
          await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
        }
      }
    },
  );

  it("keeps a temporary SSH process through an incomplete health transfer at idle expiry and waits for work to drain again", async () => {
    const setup = setUp({ addresses: [] });
    // The shared open and reconnect each verify the listener. The sixth health
    // reply looks idle but ends before the advertised length.
    writeTemporaryHost(setup.server.home, [0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 0], 6);
    const delays: number[] = [];
    let advanceClock = false;
    let now = Date.now();
    // First deny the signal, then interrupt shutdown between exit and directory removal.
    let stopAttempts = 0;
    const connection = setup.server.connection;
    const run = connection.run.bind(connection);
    vi.spyOn(connection, "run").mockImplementation(async (server, input): Promise<ServerCall> => {
      if (!input.script.includes("kill -TERM")) return run(server, input);
      if (++stopAttempts === 1) {
        return run(server, { ...input, script: "kill() { return 1; }\n" + input.script });
      }
      const stopped = await run(server, { ...input, script: "rm() { exit 1; }\n" + input.script });
      if (stopped.status === "ran" && stopped.exitCode === 1) {
        return { status: "unreachable", message: "connection dropped" };
      }
      return stopped;
    });
    const sessions = new SshHostSessionService({
      ...setup.serviceOptions,
      connection,
      now: () => now,
      scheduleTimer: (fn, ms) => {
        // Keep attachment and idle timers pending until after reconnect.
        delays.push(ms);
        return setTimeout(
          () => {
            now += ms;
            fn();
          },
          advanceClock ? 5 : ms,
        );
      },
      openForward: async ({ remotePort }) => ({
        localPort: remotePort,
        localEndpoint: `http://127.0.0.1:${remotePort}`,
        close: async () => undefined,
      }),
    });
    const request = async (body: unknown) => {
      const response = await askAsDevice(setup, PERSON_PAIRED, body, sessions);
      expect(response.status).toBe(200);
      return decodeMemberInstallResult(await response.json());
    };
    try {
      const inspect = { kind: "inspect-ssh-host-session", serverId: setup.serverId };
      const restricted = { origin: "https://phone.example", admittedBy: "hub-roster" };
      const denied = await askAsDevice(setup, restricted, inspect, sessions);
      expect(denied.status).toBe(403);
      const review = await request(inspect);
      if (review.kind !== "ssh-host-session-plan") throw new Error(JSON.stringify(review));
      const open = {
        kind: "open-ssh-host-session",
        planId: review.plan.planId,
        mode: "temporary",
        idleTimeoutMinutes: 1,
      };
      const opened = await request(open);
      if (opened.kind !== "ssh-host-session") throw new Error(JSON.stringify(opened));
      const sshSessionId = String(opened.session.sessionId);
      const folder = join(setup.server.state, "ssh-sessions", sshSessionId);
      const pid = Number(readFileSync(join(folder, "runtime.pid"), "utf8"));
      const disconnect = { kind: "disconnect-ssh-host-session", sshSessionId };
      expect((await askAsDevice(setup, restricted, disconnect, sessions)).status).toBe(403);

      const shared = await request({ ...open, renewableAttachment: true });
      if (shared.kind !== "ssh-host-session" || shared.session.attachmentId === undefined) {
        throw new Error("Expected a renewable attachment");
      }
      const attachmentId = shared.session.attachmentId;
      const renew = { kind: "read-ssh-host-session", sshSessionId, attachmentId };
      const release = { ...disconnect, attachmentId };
      for (const invalid of [
        { ...open, attachmentId },
        { ...release, attachmentId: "invalid" },
      ]) {
        expect((await askAsDevice(setup, PERSON_PAIRED, invalid, sessions)).status).toBe(400);
      }
      for (const command of [renew, release]) {
        expect((await askAsDevice(setup, restricted, command, sessions)).status).toBe(403);
      }
      expect(await request(renew)).toMatchObject({
        session: { sessionId: sshSessionId, attachmentId, attachedClients: 2 },
      });
      expect(await request(release)).toMatchObject({ session: { attachedClients: 1 } });
      expect(await request(release)).toMatchObject({ session: { attachedClients: 1 } });
      expect((await askAsDevice(setup, PERSON_PAIRED, renew, sessions)).status).toBe(409);

      expect(await request(disconnect)).toHaveProperty("session.idleShutdownAt");
      expect(await request(open)).toMatchObject({
        session: { sessionId: sshSessionId, state: "connected", attachedClients: 1 },
      });
      expect(Number(readFileSync(join(folder, "runtime.pid"), "utf8"))).toBe(pid);
      advanceClock = true;
      expect(await request(disconnect)).toMatchObject({
        session: { state: "draining-idle", activeTurns: 2 },
      });
      await vi.waitFor(
        () => {
          expect(sessions.read(sshSessionId, person)).toMatchObject({
            session: { state: "closed" },
          });
        },
        { timeout: 10_000 },
      );
      expect(existsSync(folder)).toBe(false);
      expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
      await expect(fetch(`http://127.0.0.1:${opened.session.remotePort}/health`)).rejects.toThrow();
      expect(stopAttempts).toBe(2);
      expect(delays).toEqual([
        180_000, // cancelled by renewal
        180_000, // cancelled by release
        60_000, // cancelled by reconnect
        15_000,
        60_000, // initial work drains
        15_000,
        15_000,
        60_000, // incomplete transfer, more work, then idle again
        15_000,
        15_000,
        60_000, // still running after the failed signal
        15_000, // confirm exit and remove the matching directory
      ]);
    } finally {
      await sessions.dispose();
    }
  });

  it("installs and updates an independent computer after proving its identity without a group", async () => {
    const setup = setUp();
    setup.upkeepHub.roster.roleOn = false;
    const { plan, progress } = await installOver(setup);
    expect(plan.joins).toEqual({ kind: "direct" });
    expect(progress.state).toBe("installed");
    expect(setup.server.calls()).not.toContain("hub ");
    for (let pass = 0; pass < 2; pass++) {
      setup.store.load();
      expect(setup.store.memberComputer(setup.serverId)).toMatchObject({
        direct: { hostId: MEMBER_ID, fingerprint: "a".repeat(64) },
      });
    }
    signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, "1.2.4");
    expect((await updateOver(setup)).progress.state).toBe("updated");
    expect((await removeOver(setup, false)).progress.state).toBe("removed");
    expect(setup.server.calls()).not.toContain("hub ");
    expect(setup.upkeepHub.removed).toEqual([]);
  });
  it("installs, starts and verifies a computer over SSH after one confirmation", async () => {
    const setup = setUp();
    const plan = planOf(await setup.service.prepare(setup.serverId, person));
    // Preparing reads the server and changes nothing on it.
    expect(setup.server.calls()).toBe("");
    expect(existsSync(setup.server.state)).toBe(false);
    expect(plan).toMatchObject({
      alias: "devbox",
      user: "build",
      system: "Linux x86_64",
      target: "linux-x64",
      artifactVersion: "1.2.3",
      ring: "preview",
      signature: "verified",
      installRoot: `${setup.server.state}/install`,
      service: "systemd-user",
      startsAtBoot: false,
      bootCommand: "sudo loginctl enable-linger build",
      addresses: [
        { address: "100.101.102.103", network: "tailscale" },
        { address: "192.168.1.20", network: "lan-private" },
      ],
      listenPort: 8443,
      joins: { kind: "direct" },
    });

    const confirmed = await setup.service.confirm(
      { planId: String(plan.planId), listenAddress: "100.101.102.103" },
      person,
    );
    expect(confirmed.kind).toBe("member-install-progress");
    if (confirmed.kind !== "member-install-progress") return;
    const progress = await settled(setup, String(confirmed.progress.installId));
    expect(progress?.state).toBe("installed");
    expect(progress?.steps.map((step) => [step.step, step.state])).toEqual([
      ["copy", "succeeded"],
      ["verify", "succeeded"],
      ["install", "succeeded"],
      ["start", "succeeded"],
      ["listen", "succeeded"],
      ["identify", "succeeded"],
    ]);
    const root = `${setup.server.state}/install`;
    expect(setup.server.calls().trim().split("\n")).toEqual([
      expect.stringMatching(new RegExp(`^server install --artifact /.+ --install-root ${root}$`)),
      "server enable",
      "server start",
      "listener enable --hostname 100.101.102.103 --port 8443",
    ]);
    expect(setup.server.calls()).not.toContain(JOIN_CODE);
    expect(existsSync(join(root, "current", "bin", "octant"))).toBe(true);
    expect(setup.server.calls()).not.toContain("hub join");
    // The confirmation was spent: the same sheet cannot run twice.
    expect(
      await setup.service.confirm(
        { planId: String(plan.planId), listenAddress: "100.101.102.103" },
        person,
      ),
    ).toMatchObject({ reason: "plan-expired" });
  });

  it("finishes on a retry after a later step failed, without installing the build twice", async () => {
    const setup = setUp();
    writeFileSync(join(setup.server.home, "listen-fails"), "");
    const first = await installOver(setup);
    expect(first.progress.state).toBe("failed");
    rmSync(join(setup.server.home, "listen-fails"));
    const retry = await installOver(setup);
    expect(retry.progress.state).toBe("installed");
    expect(
      setup.server
        .calls()
        .split("\n")
        .filter((line) => line.startsWith("server install")),
    ).toHaveLength(1);
  });

  it("leaves a server that already runs this build untouched on a first attempt", async () => {
    const setup = setUp();
    expect((await installOver(setup)).progress.state).toBe("installed");
    // A second hub window, or this one after a restart, has no failed attempt
    // of its own here, so the CLI's refusal to install twice stands.
    const fresh = new MemberInstallService(setup.serviceOptions);
    const before = setup.server.calls().length;
    const plan = planOf(await fresh.prepare(setup.serverId, person));
    const confirmed = await fresh.confirm(
      { planId: String(plan.planId), listenAddress: "192.168.1.20" },
      person,
    );
    if (confirmed.kind !== "member-install-progress") throw new Error(JSON.stringify(confirmed));
    let progress = confirmed.progress;
    while (progress.state === "running") {
      await new Promise((done) => setTimeout(done, 10));
      const read = fresh.progress(String(progress.installId), person);
      if (read.kind !== "member-install-progress") throw new Error(JSON.stringify(read));
      progress = read.progress;
    }
    expect(progress.steps.find((step) => step.step === "install")?.state).toBe("failed");
    const calls = setup.server.calls().slice(before);
    expect(calls).not.toContain("listener enable");
    expect(calls).not.toContain("server start");
    // The refused attempt leaves no copy of the build behind.
    const attempt = join(setup.server.state, "member-install", String(progress.installId));
    expect(existsSync(join(attempt, "unpacked"))).toBe(false);
    expect(existsSync(join(attempt, "build.tar.gz"))).toBe(false);
  });

  it("refuses an archive that unpacks past its limit, or is not one, without failing the host", async () => {
    const setup = setUp();
    const [name] = readdirSync(setup.builds);
    const path = join(setup.builds, String(name));
    const keys = {
      stable: [],
      preview: [setup.releaseKey.publicKeyBase64],
      candidate: [setup.releaseKey.publicKeyBase64],
    };
    const small = createHeadlessBuilds({
      folder: setup.builds,
      trustedKeys: keys,
      maxUnpackedBytes: 1_024,
    });
    expect(await small.check(path, "linux-x64")).toMatchObject({ status: "refused" });
    const corrupt = join(setup.builds, "octant-9.9.9-linux-x64.tar.gz");
    writeFileSync(corrupt, "not a gzip archive");
    expect(
      await createHeadlessBuilds({ folder: setup.builds, trustedKeys: keys }).check(
        corrupt,
        "linux-x64",
      ),
    ).toMatchObject({ status: "refused" });
  });

  it("offers a final release over the candidate build that led to it", async () => {
    const folder = scratchDirectory();
    for (const version of ["1.2.3-candidate.20261120.1", "1.2.3", "1.2.2"]) {
      writeFileSync(join(folder, `octant-${version}-linux-x64.tar.gz`), "");
    }
    expect(await createHeadlessBuilds({ folder }).find("linux-x64")).toBe(
      join(folder, "octant-1.2.3-linux-x64.tar.gz"),
    );
  });

  it("requires proof of the installed listener even after a successful SSH install", async () => {
    const setup = setUp({ unproven: true });
    const { progress } = await installOver(setup);
    expect(progress.state).toBe("failed");
    expect(progress.steps.at(-1)).toMatchObject({ step: "identify", state: "failed" });
    expect(setup.store.memberComputer(setup.serverId)).toBeUndefined();
  });

  it("refuses an artifact whose signature does not verify, and changes nothing on the server", async () => {
    const untrusted = setUp({ trusted: false });
    const refusal = await untrusted.service.prepare(untrusted.serverId, person);
    expect(refusal).toMatchObject({ kind: "member-install-refused", reason: "build-unverified" });
    expect(untrusted.server.calls()).toBe("");
    expect(existsSync(untrusted.server.state)).toBe(false);
    expect(untrusted.records()).toEqual([]);

    // A build swapped for one no trusted key signed after the sheet was read
    // is refused at the confirmation, before anything is copied or journaled.
    const swapped = setUp();
    const plan = planOf(await swapped.service.prepare(swapped.serverId, person));
    signedBuild(swapped.builds, swapped.otherKey.privateKeyBase64);
    expect(
      await swapped.service.confirm(
        { planId: String(plan.planId), listenAddress: "100.101.102.103" },
        person,
      ),
    ).toMatchObject({ kind: "member-install-refused", reason: "build-unverified" });
    expect(swapped.server.calls()).toBe("");
    expect(existsSync(swapped.server.state)).toBe(false);
    expect(swapped.records()).toEqual([]);
  });

  it("refuses a server with no private address, naming what to set up", async () => {
    const setup = setUp({ addresses: ["203.0.113.7"] });
    const refusal = await setup.service.prepare(setup.serverId, person);
    expect(refusal).toMatchObject({ kind: "member-install-refused", reason: "no-private-address" });
    expect(refusal.kind === "member-install-refused" && refusal.message).toContain(
      "Connect devbox to Tailscale or your local network",
    );
    expect(setup.server.calls()).toBe("");
  });

  it("refuses maintenance when the server at the saved address has changed", async () => {
    const setup = setUp();
    await installOver(setup);
    signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, "1.2.4");
    const update = updatePlanOf(await setup.upkeep.prepareUpdate(setup.serverId, person));
    const removal = removalPlanOf(await setup.upkeep.prepareRemoval(setup.serverId, person));
    writeFileSync(join(setup.server.home, "replaced"), "");
    expect(
      await setup.upkeep.confirmUpdate(
        { planId: update.planId, drain: { kind: "stop-now" } },
        person,
      ),
    ).toMatchObject({ reason: "not-a-member" });
    const result = setup.upkeep.confirmRemoval(
      { planId: removal.planId, deleteData: false },
      person,
    );
    if (result.kind !== "member-removal-progress") throw Error("No progress.");
    expect((await settledRemoval(setup, result.progress.removalId)).state).toBe("failed");
    expect(setup.server.calls()).not.toMatch(/server (?:upgrade|disable|uninstall)/);
  });

  it("the request and each step are journaled with the actor", async () => {
    const setup = setUp();
    // Prepared and confirmed from a device the person paired, through the route.
    const prepared = planOf(
      decodeMemberInstallResult(
        await (
          await askAsDevice(setup, PERSON_PAIRED, {
            kind: "prepare-member-install",
            serverId: setup.serverId,
          })
        ).json(),
      ),
    );
    const confirmed = decodeMemberInstallResult(
      await (
        await askAsDevice(setup, PERSON_PAIRED, {
          kind: "confirm-member-install",
          planId: prepared.planId,
          listenAddress: "100.101.102.103",
        })
      ).json(),
    );
    if (confirmed.kind !== "member-install-progress") throw new Error(JSON.stringify(confirmed));
    const progress = await settled(setup, String(confirmed.progress.installId));
    expect(progress.state).toBe("installed");
    const records = setup.records().filter((envelope) => envelope.eventName.includes("member"));
    const deviceActor = decodeEventActor({
      kind: "remote-device",
      actorId: PAIRED_DEVICE,
      deviceId: PAIRED_DEVICE,
    });
    expect(records.map((envelope) => envelope.actor)).toEqual(
      Array.from({ length: 7 }, () => deviceActor),
    );
    const [requested, ...steps] = records;
    expect(requested?.eventName).toBe(SHIELD_SERVERS_EVENT_NAMES.memberInstallRequested);
    expect(decodeMemberInstallRequestedPayload(requested?.payload)).toMatchObject({
      serverId: setup.serverId,
      target: "linux-x64",
      artifactVersion: "1.2.3",
      ring: "preview",
      listenAddress: "100.101.102.103",
      listenPort: 8443,
      joins: "direct",
    });
    expect(
      steps.map((envelope) => {
        expect(envelope.eventName).toBe(SHIELD_SERVERS_EVENT_NAMES.memberInstallStepRecorded);
        const payload = decodeMemberInstallStepRecordedPayload(envelope.payload);
        return [payload.step, payload.outcome];
      }),
    ).toEqual([
      ["copy", "succeeded"],
      ["verify", "succeeded"],
      ["install", "succeeded"],
      ["start", "succeeded"],
      ["listen", "succeeded"],
      ["identify", "succeeded"],
    ]);
    // No join code, ticket or comparison code is ever journaled.
    const journaled = JSON.stringify(records);
    expect(journaled).not.toContain(JOIN_CODE);
    expect(journaled).not.toContain(TICKET_ID);
    expect(journaled).not.toContain(COMPARISON_CODE);
    // A failed step is journaled with its reason, and nothing after it runs.
    const failing = setUp({ unproven: true });
    await installOver(failing);
    const last = failing.records().at(-1);
    expect(decodeMemberInstallStepRecordedPayload(last?.payload)).toMatchObject({
      step: "identify",
      outcome: "failed",
      failure: "identity-unproven",
    });
  });

  it("a paired device that is not the host's person, a routine, and an agent are refused", async () => {
    const setup = setUp();
    const plan = planOf(await setup.service.prepare(setup.serverId, person));
    for (const requester of [
      { kind: "restricted-device" },
      { kind: "routine" },
      { kind: "agent-grant" },
    ] satisfies ReadonlyArray<MemberInstallRequester>) {
      expect(await setup.service.prepare(setup.serverId, requester)).toMatchObject({
        kind: "member-install-refused",
        reason: "not-the-person",
      });
      expect(
        await setup.service.confirm(
          { planId: String(plan.planId), listenAddress: "100.101.102.103" },
          requester,
        ),
      ).toMatchObject({ kind: "member-install-refused", reason: "not-the-person" });
    }
    // The route reads who is asking from the authenticated principal: a
    // device the hub's roster introduced and an agent grant's session are not
    // the person, and a device the person paired is.
    const prepare = { kind: "prepare-member-install", serverId: setup.serverId };
    const ask = (principal: { readonly origin: string; readonly admittedBy?: string }) =>
      askAsDevice(setup, principal, prepare);
    expect((await ask({ origin: "https://phone.example", admittedBy: "hub-roster" })).status).toBe(
      403,
    );
    expect((await ask({ origin: AGENT_ACCESS_ORIGIN, admittedBy: "host-person" })).status).toBe(
      403,
    );
    expect(setup.server.calls()).toBe("");
    expect(setup.records()).toEqual([]);
    const paired = await ask(PERSON_PAIRED);
    expect(paired.status).toBe(200);
    expect(await paired.json()).toMatchObject({ kind: "member-install-plan" });
  });
});

/** Makes the stand-in server a member at 1.2.3; the calls it has seen so far. */
async function memberAt123(setup: ReturnType<typeof setUp>): Promise<number> {
  const { progress } = await installOver(setup);
  if (progress.state !== "installed") throw new Error(JSON.stringify(progress));
  // Replay an earlier group installation. Only those records may use a roster for teardown.
  const recorded = decodeMemberInstallRequestedPayload(setup.records()[0]?.payload);
  const legacy = decodeMemberInstallRequestedPayload({
    ...recorded,
    installId: randomUUID(),
    joins: "hub",
  });
  const actor = { kind: "local-user" as const, actorId: OCTANT_LOCAL_ACTOR_ID };
  expect(setup.store.recordMemberInstall({ event: "requested", payload: legacy }, actor)).toBe(
    true,
  );
  expect(
    setup.store.recordMemberInstall(
      {
        event: "step",
        payload: {
          serverId: legacy.serverId,
          installId: legacy.installId,
          step: "join",
          outcome: "succeeded",
          ...(setup.recordsIdentity ? { memberId: MEMBER_ID } : {}),
        },
      },
      actor,
    ),
  ).toBe(true);
  return setup.server.calls().length;
}

/** The CLI calls the server saw after `offset`, one per line. */
function callsSince(setup: ReturnType<typeof setUp>, offset: number): ReadonlyArray<string> {
  return setup.server
    .calls()
    .slice(offset)
    .split("\n")
    .filter((line) => line.length > 0);
}

function currentVersion(setup: ReturnType<typeof setUp>): string {
  return basename(readlinkSync(join(setup.server.state, "install", "current")));
}

function upkeepRecords(setup: ReturnType<typeof setUp>) {
  return setup
    .records()
    .filter(
      (envelope) =>
        envelope.eventName.includes("member-update") ||
        envelope.eventName.includes("member-removal"),
    );
}

function updatePlanOf(result: MemberInstallResult) {
  if (result.kind !== "member-update-plan") throw new Error(JSON.stringify(result));
  return result.plan;
}

function removalPlanOf(result: MemberInstallResult) {
  if (result.kind !== "member-removal-plan") throw new Error(JSON.stringify(result));
  return result.plan;
}

/** Reads an update's steps, as the sheet does, until it stops running. */
async function settledUpdate(setup: ReturnType<typeof setUp>, updateId: string) {
  for (;;) {
    const read = setup.upkeep.updateProgress(updateId, person);
    if (read.kind !== "member-update-progress") throw new Error(JSON.stringify(read));
    if (read.progress.state !== "running") return read.progress;
    await new Promise((done) => setTimeout(done, 10));
  }
}

async function settledRemoval(setup: ReturnType<typeof setUp>, removalId: string) {
  for (;;) {
    const read = setup.upkeep.removalProgress(removalId, person);
    if (read.kind !== "member-removal-progress") throw new Error(JSON.stringify(read));
    if (read.progress.state !== "running") return read.progress;
    await new Promise((done) => setTimeout(done, 10));
  }
}

async function updateOver(
  setup: ReturnType<typeof setUp>,
  drain: MemberUpdateDrain = { kind: "stop-now" },
) {
  const plan = updatePlanOf(await setup.upkeep.prepareUpdate(setup.serverId, person));
  const confirmed = await setup.upkeep.confirmUpdate(
    { planId: String(plan.planId), drain },
    person,
  );
  if (confirmed.kind !== "member-update-progress") throw new Error(JSON.stringify(confirmed));
  return { plan, progress: await settledUpdate(setup, String(confirmed.progress.updateId)) };
}

async function removeOver(setup: ReturnType<typeof setUp>, deleteData: boolean) {
  const plan = removalPlanOf(await setup.upkeep.prepareRemoval(setup.serverId, person));
  const confirmed = setup.upkeep.confirmRemoval(
    { planId: String(plan.planId), deleteData },
    person,
  );
  if (confirmed.kind !== "member-removal-progress") throw new Error(JSON.stringify(confirmed));
  return { plan, progress: await settledRemoval(setup, String(confirmed.progress.removalId)) };
}

describe("updating a member and removing Octant from it over SSH", () => {
  it("updates a member by draining, swapping and confirming its signed hello", async () => {
    const setup = setUp();
    const before = await memberAt123(setup);
    signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, "1.2.4");
    const plan = updatePlanOf(await setup.upkeep.prepareUpdate(setup.serverId, person));
    // Preparing reads the install and changes nothing on the server.
    expect(callsSince(setup, before)).toEqual([]);
    expect(plan).toMatchObject({
      alias: "devbox",
      user: "build",
      target: "linux-x64",
      fromVersion: "1.2.3",
      toVersion: "1.2.4",
      ring: "preview",
      signature: "verified",
      installRoot: `${setup.server.state}/install`,
      storeMigration: false,
      drains: ["wait", "stop-now"],
    });
    const confirmed = await setup.upkeep.confirmUpdate(
      { planId: String(plan.planId), drain: { kind: "stop-now" } },
      person,
    );
    if (confirmed.kind !== "member-update-progress") throw new Error(JSON.stringify(confirmed));
    const progress = await settledUpdate(setup, String(confirmed.progress.updateId));
    expect(progress.state).toBe("updated");
    expect(progress.steps.map((step) => [step.step, step.state])).toEqual([
      ["copy", "succeeded"],
      ["verify", "succeeded"],
      ["drain", "succeeded"],
      ["swap", "succeeded"],
      ["confirm", "succeeded"],
    ]);
    const root = `${setup.server.state}/install`;
    expect(callsSince(setup, before)).toEqual([
      // The member stops admitting turns before the swap.
      "server stop",
      expect.stringMatching(new RegExp(`^server upgrade --artifact /.+ --install-root ${root}$`)),
    ]);
    expect(currentVersion(setup)).toBe("1.2.4");
    expect(setup.store.memberComputer(setup.serverId)?.artifactVersion).toBe("1.2.4");
    expect(existsSync(join(setup.server.state, "member-update"))).toBe(true);
    expect(
      existsSync(join(setup.server.state, "member-update", String(confirmed.progress.updateId))),
    ).toBe(false);
    // The confirmation was spent, and there is nothing newer to update to.
    expect(
      await setup.upkeep.confirmUpdate(
        { planId: String(plan.planId), drain: { kind: "stop-now" } },
        person,
      ),
    ).toMatchObject({ reason: "plan-expired" });
    expect(await setup.upkeep.prepareUpdate(setup.serverId, person)).toMatchObject({
      kind: "member-install-refused",
      reason: "no-newer-build",
    });
  });

  it("refuses an update while the hub role is off, before any command changes the member", async () => {
    const setup = setUp();
    const before = await memberAt123(setup);
    signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, "1.2.4");
    setup.upkeepHub.roster.roleOn = false;
    const offRefusal = await setup.upkeep.prepareUpdate(setup.serverId, person);
    expect(offRefusal).toMatchObject({
      kind: "member-install-refused",
      reason: "not-a-member",
    });
    // Make this an Octant computer is hidden for a member, so the refusal
    // names the action the person can take.
    expect(JSON.stringify(offRefusal)).toContain(
      "Turn on the hub in Settings › Computers & devices",
    );
    expect(JSON.stringify(offRefusal)).not.toContain("Octant computer again");

    // A sheet read while the role was on is refused at confirmation once it is off.
    setup.upkeepHub.roster.roleOn = true;
    const plan = updatePlanOf(await setup.upkeep.prepareUpdate(setup.serverId, person));
    setup.upkeepHub.roster.roleOn = false;
    expect(
      await setup.upkeep.confirmUpdate(
        { planId: String(plan.planId), drain: { kind: "stop-now" } },
        person,
      ),
    ).toMatchObject({ kind: "member-install-refused", reason: "not-a-member" });
    expect(callsSince(setup, before)).toEqual([]);
  });

  it("rolls back to the previous version when the updated member's hello does not cover this computer", async () => {
    const setup = setUp();
    const before = await memberAt123(setup);
    signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, "1.2.4");
    setup.upkeepHub.hello.byVersion["1.2.4"] = { protocolRange: { min: 2, max: 3 } };
    const { progress } = await updateOver(setup);
    expect(progress.state).toBe("rolled-back");
    expect(progress.rollbackReason).toBe("protocol-not-covered");
    expect(progress.steps.map((step) => [step.step, step.state])).toEqual([
      ["copy", "succeeded"],
      ["verify", "succeeded"],
      ["drain", "succeeded"],
      ["swap", "succeeded"],
      ["confirm", "failed"],
      ["roll-back", "succeeded"],
    ]);
    expect(progress.steps.find((step) => step.step === "confirm")?.message).toContain(
      "does not cover this computer's 1",
    );
    // The previous version runs again, and the refused one is gone so the
    // update can be tried again.
    expect(currentVersion(setup)).toBe("1.2.3");
    expect(existsSync(join(setup.server.state, "install", "versions", "1.2.4"))).toBe(false);
    expect(callsSince(setup, before)).toEqual([
      "server stop",
      expect.stringMatching(/^server upgrade --artifact /),
      "server stop",
      "server start",
    ]);
    expect(setup.store.memberComputer(setup.serverId)?.artifactVersion).toBe("1.2.3");
    const steps = upkeepRecords(setup)
      .slice(1)
      .map((envelope) => decodeMemberUpdateStepRecordedPayload(envelope.payload));
    expect(steps.slice(-2)).toMatchObject([
      { step: "confirm", outcome: "failed", failure: "protocol-not-covered" },
      { step: "roll-back", outcome: "succeeded" },
    ]);
  });

  it("rolls back when the health check fails after the swap", async () => {
    // `octant server upgrade`'s own health polls fail: it puts the previous
    // version back, and the roll-back starts it and deletes the failed one.
    const unhealthy = setUp();
    const before = await memberAt123(unhealthy);
    signedBuild(unhealthy.builds, unhealthy.releaseKey.privateKeyBase64, "1.2.4");
    writeFileSync(join(unhealthy.server.home, "unhealthy"), "");
    const failed = await updateOver(unhealthy);
    expect(failed.progress.state).toBe("rolled-back");
    expect(failed.progress.rollbackReason).toBe("health-check-failed");
    expect(failed.progress.steps.map((step) => [step.step, step.state])).toEqual([
      ["copy", "succeeded"],
      ["verify", "succeeded"],
      ["drain", "succeeded"],
      ["swap", "failed"],
      ["confirm", "not-run"],
      ["roll-back", "succeeded"],
    ]);
    expect(currentVersion(unhealthy)).toBe("1.2.3");
    expect(existsSync(join(unhealthy.server.state, "install", "versions", "1.2.4"))).toBe(false);
    expect(callsSince(unhealthy, before).at(-1)).toBe("server start");

    // The swap succeeded but the updated member never answers its hello; the restored version does.
    const silent = setUp();
    await memberAt123(silent);
    signedBuild(silent.builds, silent.releaseKey.privateKeyBase64, "1.2.4");
    silent.upkeepHub.hello.byVersion["1.2.4"] = { answer: "unreachable" };
    const unanswered = await updateOver(silent);
    expect(unanswered.progress.state).toBe("rolled-back");
    expect(unanswered.progress.rollbackReason).toBe("health-check-failed");
    expect(unanswered.progress.steps.at(-1)).toMatchObject({
      step: "roll-back",
      state: "succeeded",
    });
    expect(currentVersion(silent)).toBe("1.2.3");
    expect(silent.store.memberComputer(silent.serverId)?.artifactVersion).toBe("1.2.3");
  });

  it("fails the roll-back when the restored version does not confirm its signed hello", async () => {
    // Neither the updated build nor the restored build answers the hub.
    const silent = setUp();
    await memberAt123(silent);
    signedBuild(silent.builds, silent.releaseKey.privateKeyBase64, "1.2.4");
    silent.upkeepHub.hello.answer = "unreachable";
    const unanswered = await updateOver(silent);
    expect(unanswered.progress.state).toBe("failed");
    expect(unanswered.progress.steps.at(-1)).toMatchObject({
      step: "roll-back",
      state: "failed",
      message: expect.stringContaining("did not answer after the roll-back"),
    });

    // The restored build answers with an unsigned/unproven hello.
    const unproven = setUp();
    await memberAt123(unproven);
    signedBuild(unproven.builds, unproven.releaseKey.privateKeyBase64, "1.2.4");
    unproven.upkeepHub.hello.byVersion["1.2.4"] = { answer: "unreachable" };
    unproven.upkeepHub.hello.byVersion["1.2.3"] = { answer: "unproven" };
    const badSignature = await updateOver(unproven);
    expect(badSignature.progress.state).toBe("failed");
    expect(badSignature.progress.steps.at(-1)).toMatchObject({
      step: "roll-back",
      state: "failed",
      message: expect.stringContaining("roll-back was not confirmed"),
    });

    // The restored build reports the wrong version in its signed hello.
    const wrongVersion = setUp();
    await memberAt123(wrongVersion);
    signedBuild(wrongVersion.builds, wrongVersion.releaseKey.privateKeyBase64, "1.2.4");
    wrongVersion.upkeepHub.hello.byVersion["1.2.4"] = { answer: "unreachable" };
    wrongVersion.upkeepHub.hello.byVersion["1.2.3"] = { buildVersion: "1.2.4" };
    const mismatch = await updateOver(wrongVersion);
    expect(mismatch.progress.state).toBe("failed");
    expect(mismatch.progress.steps.at(-1)).toMatchObject({
      step: "roll-back",
      state: "failed",
      message: expect.stringContaining("reports Octant 1.2.4, not 1.2.3, which was restored"),
    });
  });

  it("an update that waits drains the member before swapping", async () => {
    const setup = setUp();
    const before = await memberAt123(setup);
    signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, "1.2.4");
    const { progress } = await updateOver(setup, { kind: "wait", minutes: 10 });
    expect(progress.state).toBe("updated");
    const root = `${setup.server.state}/install`;
    // The member refuses new turns and waits for running ones before it
    // stops, and only then is the build swapped.
    expect(callsSince(setup, before)).toEqual([
      "server drain --wait 10",
      "server stop",
      expect.stringMatching(new RegExp(`^server upgrade --artifact /.+ --install-root ${root}$`)),
    ]);
    expect(progress.steps.find((step) => step.step === "drain")).toEqual({
      step: "drain",
      state: "succeeded",
    });
    const requested = upkeepRecords(setup)[0];
    expect(requested?.eventName).toBe("shield-servers.member-update-requested@2");
    expect(decodeMemberUpdateRequestedPayload(requested?.payload).drain).toEqual({
      kind: "wait",
      minutes: 10,
    });

    // Turns still running when the wait ends are stopped, as the person
    // chose, and the sheet says so; restart continuation resumes them.
    const slow = setUp();
    const slowBefore = await memberAt123(slow);
    signedBuild(slow.builds, slow.releaseKey.privateKeyBase64, "1.2.4");
    writeFileSync(join(slow.server.home, "turns-running"), "2");
    const timedOut = await updateOver(slow, { kind: "wait", minutes: 10 });
    expect(timedOut.progress.state).toBe("updated");
    expect(callsSince(slow, slowBefore).slice(0, 2)).toEqual([
      "server drain --wait 10",
      "server stop",
    ]);
    expect(timedOut.progress.steps.find((step) => step.step === "drain")).toMatchObject({
      state: "succeeded",
      message: expect.stringContaining("2 turns were still running after 10 minutes"),
    });
  });

  it("a failed update lifts the drain and leaves no staged build behind", async () => {
    const setup = setUp();
    const before = await memberAt123(setup);
    signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, "1.2.4");
    writeFileSync(join(setup.server.home, "stop-fails"), "");
    const { progress } = await updateOver(setup, { kind: "wait", minutes: 5 });
    expect(progress.state).toBe("rolled-back");
    expect(progress.steps.map((step) => [step.step, step.state])).toEqual([
      ["copy", "succeeded"],
      ["verify", "succeeded"],
      ["drain", "failed"],
      ["swap", "not-run"],
      ["confirm", "not-run"],
      ["roll-back", "succeeded"],
    ]);
    // Nothing was swapped; the member that was refusing turns admits them
    // again and runs the version it ran before.
    expect(callsSince(setup, before)).toEqual([
      "server drain --wait 5",
      "server stop",
      "server drain --lift",
      "server start",
    ]);
    expect(currentVersion(setup)).toBe("1.2.3");
    expect(setup.store.memberComputer(setup.serverId)?.artifactVersion).toBe("1.2.3");
    // The attempt's copied and unpacked build does not stay behind.
    expect(existsSync(join(setup.server.state, "member-update", String(progress.updateId)))).toBe(
      false,
    );

    // Stopping now never drained, so a failed stop has nothing to lift.
    const stopNow = setUp();
    const stopNowBefore = await memberAt123(stopNow);
    signedBuild(stopNow.builds, stopNow.releaseKey.privateKeyBase64, "1.2.4");
    writeFileSync(join(stopNow.server.home, "stop-fails"), "");
    expect((await updateOver(stopNow)).progress.state).toBe("rolled-back");
    expect(callsSince(stopNow, stopNowBefore)).toEqual(["server stop", "server start"]);
  });

  it("an update journaled before waiting was offered still moves the member's version on", async () => {
    const setup = setUp();
    await memberAt123(setup);
    const updateId = randomUUID();
    const version =
      setup.journal
        .aggregateVersions(SHIELD_SERVERS_AGGREGATE)
        .find((entry) => entry.aggregateId === setup.serverId)?.aggregateVersion ?? 0;
    setup.journal.append({
      aggregate: {
        aggregateType: SHIELD_SERVERS_AGGREGATE,
        aggregateId: setup.serverId as never,
      },
      expectedVersion: version as never,
      events: [
        {
          eventId: randomUUID() as never,
          eventName: SHIELD_SERVERS_EVENT_NAMES.memberUpdateRequestedV1 as never,
          eventVersion: 1,
          correlationId: randomUUID() as never,
          actor: person.actor,
          occurredAt: "2026-11-20T12:00:00.000Z" as never,
          payload: {
            updateId,
            serverId: setup.serverId,
            target: "linux-x64",
            fromVersion: "1.2.3",
            toVersion: "1.2.4",
            ring: "preview",
            drain: "stop-now",
          },
        },
      ],
    });
    const reopened = new ShieldServerStore({
      journal: setup.journal,
      personActor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      hostActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
      uuid: randomUUID,
      clock: () => "2026-11-20T12:00:00.000Z",
    });
    reopened.load();
    expect(
      reopened.recordMemberUpdate(
        {
          event: "step",
          payload: {
            updateId: updateId as never,
            serverId: setup.serverId as never,
            step: "confirm",
            outcome: "succeeded",
          },
        },
        person.actor,
      ),
    ).toBe(true);
    expect(reopened.memberComputer(setup.serverId)?.artifactVersion).toBe("1.2.4");
  });

  it("refuses an update build whose signature does not verify, and changes nothing", async () => {
    const untrusted = setUp();
    const before = await memberAt123(untrusted);
    signedBuild(untrusted.builds, untrusted.otherKey.privateKeyBase64, "1.2.4");
    expect(await untrusted.upkeep.prepareUpdate(untrusted.serverId, person)).toMatchObject({
      kind: "member-install-refused",
      reason: "build-unverified",
    });
    expect(callsSince(untrusted, before)).toEqual([]);
    expect(existsSync(join(untrusted.server.state, "member-update"))).toBe(false);
    expect(currentVersion(untrusted)).toBe("1.2.3");
    expect(upkeepRecords(untrusted)).toEqual([]);

    // A build swapped for one no trusted key signed after the sheet was read
    // is refused at the confirmation, before anything is copied or journaled.
    const swapped = setUp();
    const swappedBefore = await memberAt123(swapped);
    signedBuild(swapped.builds, swapped.releaseKey.privateKeyBase64, "1.2.4");
    const plan = updatePlanOf(await swapped.upkeep.prepareUpdate(swapped.serverId, person));
    signedBuild(swapped.builds, swapped.otherKey.privateKeyBase64, "1.2.4");
    expect(
      await swapped.upkeep.confirmUpdate(
        { planId: String(plan.planId), drain: { kind: "stop-now" } },
        person,
      ),
    ).toMatchObject({ kind: "member-install-refused", reason: "build-unverified" });
    expect(callsSince(swapped, swappedBefore)).toEqual([]);
    expect(currentVersion(swapped)).toBe("1.2.3");
    expect(upkeepRecords(swapped)).toEqual([]);
  });

  it("takes a migrating update's backup through the running member before it stops", async () => {
    const setup = setUp();
    const before = await memberAt123(setup);
    signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, "1.2.4", 2);
    const { plan, progress } = await updateOver(setup);
    expect(plan.storeMigration).toBe(true);
    expect(progress.state).toBe("updated");
    // The upgrade stops the owner itself once its backup is taken.
    expect(callsSince(setup, before)).toEqual([
      expect.stringMatching(/^server upgrade --artifact /),
    ]);
    expect(currentVersion(setup)).toBe("1.2.4");
  });

  it("puts the previous version back when the new one's service does not start", async () => {
    const setup = setUp();
    const before = await memberAt123(setup);
    signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, "1.2.4");
    writeFileSync(join(setup.server.home, "start-fails"), "");
    const { progress } = await updateOver(setup);
    expect(progress.state).toBe("rolled-back");
    expect(progress.steps.find((step) => step.step === "swap")?.message).toBe(
      "Failed to start octant.service.",
    );
    expect(currentVersion(setup)).toBe("1.2.3");
    expect(callsSince(setup, before).slice(-2)).toEqual(["server stop", "server start"]);
  });

  it("refuses a second sheet's update once another has already moved the member on", async () => {
    const setup = setUp();
    await memberAt123(setup);
    signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, "1.2.4");
    const first = updatePlanOf(await setup.upkeep.prepareUpdate(setup.serverId, person));
    const second = updatePlanOf(await setup.upkeep.prepareUpdate(setup.serverId, person));
    const confirmed = await setup.upkeep.confirmUpdate(
      { planId: String(first.planId), drain: { kind: "stop-now" } },
      person,
    );
    if (confirmed.kind !== "member-update-progress") throw new Error(JSON.stringify(confirmed));
    expect((await settledUpdate(setup, String(confirmed.progress.updateId))).state).toBe("updated");
    const afterFirst = setup.server.calls().length;
    expect(
      await setup.upkeep.confirmUpdate(
        { planId: String(second.planId), drain: { kind: "stop-now" } },
        person,
      ),
    ).toMatchObject({ kind: "member-install-refused", reason: "plan-expired" });
    expect(callsSince(setup, afterFirst)).toEqual([]);
    expect(currentVersion(setup)).toBe("1.2.4");
  });

  it("refuses to remove Octant from a member whose installed build cannot remove its service", async () => {
    const setup = setUp();
    const before = await memberAt123(setup);
    writeFileSync(join(setup.server.home, "old-cli"), "");
    const refusal = await setup.upkeep.prepareRemoval(setup.serverId, person);
    expect(refusal).toMatchObject({ kind: "member-install-refused" });
    expect(refusal.kind === "member-install-refused" ? refusal.message : "").toContain(
      "Update devbox first",
    );
    expect(callsSince(setup, before)).toEqual([]);
    // The member still belongs to the hub, so it can be updated.
    expect(setup.store.memberComputer(setup.serverId)).toBeDefined();
  });

  it("refuses up front to remove a member the hub still lists while the hub role is off", async () => {
    const setup = setUp();
    const before = await memberAt123(setup);
    setup.upkeepHub.roster.roleOn = false;
    const refusal = await setup.upkeep.prepareRemoval(setup.serverId, person);
    expect(refusal).toMatchObject({ kind: "member-install-refused" });
    expect(refusal.kind === "member-install-refused" ? refusal.message : "").toContain(
      "Turn on the hub in Settings › Computers & devices",
    );
    expect(callsSince(setup, before)).toEqual([]);
    setup.upkeepHub.roster.roleOn = true;
    expect((await removeOver(setup, false)).progress.state).toBe("removed");
  });

  it("stops offering Update and Remove Octant once the server's login is edited", async () => {
    const setup = setUp();
    await memberAt123(setup);
    expect(
      setup.store.change({
        serverId: setup.serverId,
        server: { alias: "devbox", user: "deploy", profile: "operate", deployCommands: [] },
        principal: "local-window",
      }),
    ).toMatchObject({ kind: "changed" });
    expect(setup.store.memberComputer(setup.serverId)).toBeUndefined();
    expect(await setup.upkeep.prepareRemoval(setup.serverId, person)).toMatchObject({
      reason: "not-a-member",
    });
  });

  it("removes the member through the hub when its own leave did not reach the hub", async () => {
    const setup = setUp();
    await memberAt123(setup);
    writeFileSync(join(setup.server.home, "hub-unreachable"), "");
    const { progress } = await removeOver(setup, false);
    expect(progress.state).toBe("removed");
    expect(setup.upkeepHub.removed).toEqual([MEMBER_ID]);
  });

  it("removes no other member that now listens at the departing member's old address", async () => {
    const setup = setUp();
    await memberAt123(setup);
    expect(setup.store.memberComputer(setup.serverId)?.memberId).toBe(MEMBER_ID);
    setup.upkeepHub.roster.otherAtOldListener = true;
    const { progress } = await removeOver(setup, false);
    expect(progress.state).toBe("removed");
    expect(setup.upkeepHub.removed).toEqual([]);
  });

  it("refuses to remove a member by address when its join recorded no hub identity", async () => {
    const setup = setUp({ recordsIdentity: false });
    await memberAt123(setup);
    writeFileSync(join(setup.server.home, "hub-unreachable"), "");
    const { progress } = await removeOver(setup, false);
    expect(progress.state).toBe("failed");
    expect(setup.upkeepHub.removed).toEqual([]);
  });

  it("finishes removing a member that already left once its old address is cleared from the hub by hand", async () => {
    const setup = setUp({ recordsIdentity: false });
    await memberAt123(setup);
    writeFileSync(join(setup.server.home, "hub-unreachable"), "");
    const first = await removeOver(setup, false);
    expect(first.progress.state).toBe("failed");
    // The retry while the old address is still listed names the absent link,
    // not an SSH or CLI failure, and still removes no one by address.
    const stillListed = await removeOver(setup, false);
    expect(stillListed.progress.state).toBe("failed");
    expect(stillListed.progress.steps.find((step) => step.step === "leave")?.message).toContain(
      "has already left the hub, but the hub still lists its old address",
    );
    expect(setup.upkeepHub.removed).toEqual([]);
    // The owner removes the stale entry in Remote access.
    writeFileSync(join(setup.server.home, "left-hub"), "");
    const retried = await removeOver(setup, false);
    expect(retried.progress.state).toBe("removed");
    expect(retried.progress.steps.map((step) => [step.step, step.state])).toEqual([
      ["leave", "succeeded"],
      ["stop", "succeeded"],
      ["delete", "succeeded"],
    ]);
    expect(setup.upkeepHub.removed).toEqual([]);
  });

  it("removes Octant, leaving the data folder unless asked to delete it", async () => {
    const keep = setUp();
    const before = await memberAt123(keep);
    const data = join(keep.server.home, ".local", "share", "octant");
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, "events.sqlite3"), "threads");
    const unit = join(keep.server.home, ".config", "systemd", "user", "octant.service");
    expect(existsSync(unit)).toBe(true);
    const root = `${keep.server.state}/install`;
    const plan = removalPlanOf(await keep.upkeep.prepareRemoval(keep.serverId, person));
    expect(callsSince(keep, before)).toEqual([]);
    expect(plan).toMatchObject({
      alias: "devbox",
      user: "build",
      installRoot: root,
      dataFolder: data,
      service: "systemd-user",
    });
    const confirmed = keep.upkeep.confirmRemoval(
      { planId: String(plan.planId), deleteData: false },
      person,
    );
    if (confirmed.kind !== "member-removal-progress") throw new Error(JSON.stringify(confirmed));
    const progress = await settledRemoval(keep, String(confirmed.progress.removalId));
    expect(progress.state).toBe("removed");
    expect(progress.steps.map((step) => [step.step, step.state])).toEqual([
      ["leave", "succeeded"],
      ["stop", "succeeded"],
      ["delete", "succeeded"],
    ]);
    expect(callsSince(keep, before)).toEqual([
      "hub leave",
      "server disable --remove-service",
      `server uninstall --install-root ${root}`,
    ]);
    expect(existsSync(root)).toBe(false);
    expect(existsSync(unit)).toBe(false);
    expect(existsSync(join(keep.server.state, "member-install"))).toBe(false);
    expect(readFileSync(join(data, "events.sqlite3"), "utf8")).toBe("threads");
    // The member left by itself, so the hub removed nothing.
    expect(keep.upkeepHub.removed).toEqual([]);
    expect(keep.store.memberComputer(keep.serverId)).toBeUndefined();
    expect(keep.upkeep.members(person)).toEqual({ kind: "member-computers", members: [] });

    const wipe = setUp();
    const wipeBefore = await memberAt123(wipe);
    const wipeData = join(wipe.server.home, ".local", "share", "octant");
    mkdirSync(wipeData, { recursive: true });
    writeFileSync(join(wipeData, "events.sqlite3"), "threads");
    const wiped = await removeOver(wipe, true);
    expect(wiped.progress).toMatchObject({ state: "removed", deleteData: true });
    expect(callsSince(wipe, wipeBefore).at(-1)).toBe(
      `server uninstall --install-root ${wipe.server.state}/install --remove-data --confirm ${wipeData}`,
    );
    expect(existsSync(wipeData)).toBe(false);
  });

  it("the update and removal requests and each step are journaled with the actor, with no secrets", async () => {
    const setup = setUp();
    await memberAt123(setup);
    signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, "1.2.4");
    // Updated and removed from a device the person paired, through the route.
    const askResult = async (body: unknown) =>
      decodeMemberInstallResult(await (await askAsDevice(setup, PERSON_PAIRED, body)).json());
    const listed = await askResult({ kind: "list-member-computers" });
    expect(listed).toMatchObject({
      kind: "member-computers",
      members: [{ serverId: setup.serverId, artifactVersion: "1.2.3" }],
    });
    const plan = updatePlanOf(
      await askResult({ kind: "prepare-member-update", serverId: setup.serverId }),
    );
    const updating = await askResult({
      kind: "confirm-member-update",
      planId: plan.planId,
      drain: { kind: "stop-now" },
    });
    if (updating.kind !== "member-update-progress") throw new Error(JSON.stringify(updating));
    expect((await settledUpdate(setup, String(updating.progress.updateId))).state).toBe("updated");
    const removal = removalPlanOf(
      await askResult({ kind: "prepare-member-removal", serverId: setup.serverId }),
    );
    const removing = await askResult({
      kind: "confirm-member-removal",
      planId: removal.planId,
      deleteData: false,
    });
    if (removing.kind !== "member-removal-progress") throw new Error(JSON.stringify(removing));
    expect((await settledRemoval(setup, String(removing.progress.removalId))).state).toBe(
      "removed",
    );

    const records = upkeepRecords(setup);
    const deviceActor = decodeEventActor({
      kind: "remote-device",
      actorId: PAIRED_DEVICE,
      deviceId: PAIRED_DEVICE,
    });
    expect(records.map((envelope) => envelope.actor)).toEqual(
      Array.from({ length: 10 }, () => deviceActor),
    );
    expect(records.map((envelope) => envelope.eventName)).toEqual([
      SHIELD_SERVERS_EVENT_NAMES.memberUpdateRequested,
      ...Array.from({ length: 5 }, () => SHIELD_SERVERS_EVENT_NAMES.memberUpdateStepRecorded),
      SHIELD_SERVERS_EVENT_NAMES.memberRemovalRequested,
      ...Array.from({ length: 3 }, () => SHIELD_SERVERS_EVENT_NAMES.memberRemovalStepRecorded),
    ]);
    const [updateRequested, ...rest] = records;
    const updateSteps = rest.slice(0, 5);
    const [removalRequested, ...removalSteps] = rest.slice(5);
    const requestedPayload = decodeMemberUpdateRequestedPayload(updateRequested?.payload);
    expect(requestedPayload).toMatchObject({
      serverId: setup.serverId,
      target: "linux-x64",
      fromVersion: "1.2.3",
      toVersion: "1.2.4",
      ring: "preview",
      drain: { kind: "stop-now" },
    });
    expect(
      updateSteps.map((envelope) => {
        const payload = decodeMemberUpdateStepRecordedPayload(envelope.payload);
        return [payload.step, payload.outcome];
      }),
    ).toEqual([
      ["copy", "succeeded"],
      ["verify", "succeeded"],
      ["drain", "succeeded"],
      ["swap", "succeeded"],
      ["confirm", "succeeded"],
    ]);
    expect(decodeMemberRemovalRequestedPayload(removalRequested?.payload)).toMatchObject({
      serverId: setup.serverId,
      deleteData: false,
    });
    expect(
      removalSteps.map((envelope) => {
        const payload = decodeMemberRemovalStepRecordedPayload(envelope.payload);
        return [payload.step, payload.outcome];
      }),
    ).toEqual([
      ["leave", "succeeded"],
      ["stop", "succeeded"],
      ["delete", "succeeded"],
    ]);
    // The shapes are strict: a field they do not name is refused.
    expect(() =>
      decodeMemberUpdateRequestedPayload({ ...requestedPayload, joinCode: JOIN_CODE }),
    ).toThrow();
    // No join code, ticket, comparison code, key or folder is ever journaled.
    const journaled = JSON.stringify(records);
    expect(journaled).not.toContain(JOIN_CODE);
    expect(journaled).not.toContain(TICKET_ID);
    expect(journaled).not.toContain(COMPARISON_CODE);
    expect(journaled).not.toContain(setup.releaseKey.privateKeyBase64);
    expect(journaled).not.toContain(setup.server.home);
  });

  it("a hub-introduced device, a routine and an agent are refused", async () => {
    const setup = setUp();
    const before = await memberAt123(setup);
    signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, "1.2.4");
    const update = updatePlanOf(await setup.upkeep.prepareUpdate(setup.serverId, person));
    const removal = removalPlanOf(await setup.upkeep.prepareRemoval(setup.serverId, person));
    for (const requester of [
      { kind: "restricted-device" },
      { kind: "routine" },
      { kind: "agent-grant" },
    ] satisfies ReadonlyArray<MemberInstallRequester>) {
      const refusal = { kind: "member-install-refused", reason: "not-the-person" };
      expect(setup.upkeep.members(requester)).toMatchObject(refusal);
      expect(await setup.upkeep.prepareUpdate(setup.serverId, requester)).toMatchObject(refusal);
      expect(
        await setup.upkeep.confirmUpdate(
          { planId: String(update.planId), drain: { kind: "stop-now" } },
          requester,
        ),
      ).toMatchObject(refusal);
      expect(await setup.upkeep.prepareRemoval(setup.serverId, requester)).toMatchObject(refusal);
      expect(
        setup.upkeep.confirmRemoval(
          { planId: String(removal.planId), deleteData: true },
          requester,
        ),
      ).toMatchObject(refusal);
    }
    // The route reads who is asking from the authenticated principal.
    for (const body of [
      { kind: "prepare-member-update", serverId: setup.serverId },
      { kind: "confirm-member-update", planId: update.planId, drain: { kind: "stop-now" } },
      { kind: "prepare-member-removal", serverId: setup.serverId },
      { kind: "confirm-member-removal", planId: removal.planId, deleteData: true },
    ]) {
      for (const principal of [
        { origin: "https://phone.example", admittedBy: "hub-roster" },
        { origin: AGENT_ACCESS_ORIGIN, admittedBy: "host-person" },
      ]) {
        expect((await askAsDevice(setup, principal, body)).status).toBe(403);
      }
    }
    expect(callsSince(setup, before)).toEqual([]);
    expect(upkeepRecords(setup)).toEqual([]);
    expect(currentVersion(setup)).toBe("1.2.3");
    expect(existsSync(join(setup.server.state, "install"))).toBe(true);
    const paired = await askAsDevice(setup, PERSON_PAIRED, {
      kind: "prepare-member-update",
      serverId: setup.serverId,
    });
    expect(paired.status).toBe(200);
    expect(await paired.json()).toMatchObject({ kind: "member-update-plan" });
  });
});

const FEED_BASE = "https://octant.sh/updates";
const LISTING_URL = `${FEED_BASE}/candidate/linux-x64.octant-headless.json`;
/** Where octant.sh sends the listing, as it redirects every feed file to the ring's mailbox release. */
const MAILBOX_URL =
  "https://github.com/Ogard-Labs/octant/releases/download/feed-candidate/linux-x64.octant-headless.json";

function buildUrl(version: string): string {
  return `https://github.com/Ogard-Labs/octant/releases/download/v${version}/octant-${version}-linux-x64.tar.gz`;
}

/** A candidate build packed as the release attaches it, kept off this computer's builds folder. */
function releasedBuild(signingKey: string, version: string): Buffer {
  return readFileSync(signedBuild(scratchDirectory(), signingKey, version, 1, "candidate"));
}

/** The ring's signed listing of one build, as `scripts/sign-update-feed.ts --headless` writes it. */
function listingOf(input: {
  readonly version: string;
  readonly bytes: Uint8Array;
  readonly signingKey: string;
}): string {
  const release = decodeHeadlessBuildRelease({
    product: "octant",
    version: input.version,
    target: "linux-x64",
    ring: "candidate",
    url: buildUrl(input.version),
    sha256: createHash("sha256").update(input.bytes).digest("hex"),
    releasedAt: "2026-11-20T12:00:00.000Z",
  });
  const key = createPrivateKey({
    key: Buffer.from(input.signingKey, "base64"),
    format: "der",
    type: "pkcs8",
  });
  const signature = sign(null, canonicalHeadlessReleaseBytes(release), key).toString("base64");
  return JSON.stringify({ schemaVersion: 1, release, signature });
}

/**
 * The release host as the feed reaches it, injected the way the desktop
 * updater's tests inject theirs: the listing behind octant.sh's redirect to
 * the mailbox release, and the build on its release. Offline, every request
 * fails as a dropped connection does. It records each URL asked for.
 */
function standInReleaseHost(files: {
  readonly listing?: string;
  readonly builds?: Readonly<Record<string, Uint8Array>>;
  readonly offline?: boolean;
  /** Holds the listing's answer until it settles; a cancelled request fails at once. */
  readonly listingAnswered?: Promise<void>;
}) {
  const requested: string[] = [];
  const cancelled: string[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    requested.push(url);
    if (files.offline === true) throw new TypeError("fetch failed");
    if (url === MAILBOX_URL && files.listingAnswered !== undefined) {
      const signal = init?.signal ?? undefined;
      await new Promise<void>((done, fail) => {
        signal?.addEventListener("abort", () => {
          cancelled.push(url);
          fail(new DOMException("aborted", "AbortError"));
        });
        void files.listingAnswered?.then(done);
      });
    }
    if (url === LISTING_URL) {
      return new Response(null, { status: 302, headers: { location: MAILBOX_URL } });
    }
    if (url === MAILBOX_URL && files.listing !== undefined) {
      return new Response(files.listing, { status: 200 });
    }
    const build = files.builds?.[url];
    if (build !== undefined) return new Response(new Uint8Array(build), { status: 200 });
    return new Response("Not Found", { status: 404 });
  }) as typeof globalThis.fetch;
  const feed: HeadlessBuildFeed = { baseUrl: FEED_BASE, ring: () => "candidate", fetch };
  return { feed, requested, cancelled };
}

/** Reads a download, as the sheet does, until it is ready or refused. */
async function settledDownload(setup: ReturnType<typeof setUp>, result: MemberInstallResult) {
  if (result.kind !== "member-build-download") throw new Error(JSON.stringify(result));
  for (;;) {
    const read = setup.service.downloadProgress(String(result.download.downloadId), person);
    if (read.kind !== "member-build-download") throw new Error(JSON.stringify(read));
    const { state } = read.download;
    if (state === "ready" || state === "refused") return read.download;
    await new Promise((done) => setTimeout(done, 10));
  }
}

function folderEntries(folder: string): ReadonlyArray<string> {
  return existsSync(folder) ? readdirSync(folder) : [];
}

describe("downloading the build from this computer's ring", () => {
  it("downloads the server's build from the ring when none is on this computer, and installs it", async () => {
    let host: ReturnType<typeof standInReleaseHost> | undefined;
    const setup = setUp({
      placed: "none",
      feed: ({ releaseKey }) => {
        const bytes = releasedBuild(releaseKey.privateKeyBase64, "1.2.3");
        host = standInReleaseHost({
          listing: listingOf({ version: "1.2.3", bytes, signingKey: releaseKey.privateKeyBase64 }),
          builds: { [buildUrl("1.2.3")]: bytes },
        });
        return host.feed;
      },
    });
    const started = await setup.service.prepare(setup.serverId, person);
    expect(started).toMatchObject({
      kind: "member-build-download",
      download: { target: "linux-x64", ring: "candidate", state: "downloading" },
    });
    const download = await settledDownload(setup, started);
    expect(download).toMatchObject({ state: "ready", version: "1.2.3" });
    // The listing behind the feed's redirect, then the build it names, and
    // nothing about this computer in either request.
    expect(host?.requested).toEqual([LISTING_URL, MAILBOX_URL, buildUrl("1.2.3")]);
    // Kept under the release's own name, with nothing staged left beside it.
    expect(folderEntries(setup.builds)).toEqual(["octant-1.2.3-linux-x64.tar.gz"]);
    // Downloading changed nothing on the server.
    expect(setup.server.calls()).toBe("");

    const { plan, progress } = await installOver(setup);
    expect(plan).toMatchObject({ artifactVersion: "1.2.3", ring: "candidate" });
    expect(progress.state).toBe("installed");
    expect(currentVersion(setup)).toBe("1.2.3");
  });

  it("stops the download, cancelling the listing request, when its only sheet closes before the listing answers", async () => {
    let host: ReturnType<typeof standInReleaseHost> | undefined;
    let answer = () => {};
    const listingAnswered = new Promise<void>((done) => {
      answer = done;
    });
    const setup = setUp({
      placed: "none",
      feed: ({ releaseKey }) => {
        const bytes = releasedBuild(releaseKey.privateKeyBase64, "1.2.3");
        host = standInReleaseHost({
          listing: listingOf({ version: "1.2.3", bytes, signingKey: releaseKey.privateKeyBase64 }),
          builds: { [buildUrl("1.2.3")]: bytes },
          listingAnswered,
        });
        return host.feed;
      },
    });
    const started = await setup.service.prepare(setup.serverId, person);
    if (started.kind !== "member-build-download") throw new Error(JSON.stringify(started));
    await new Promise((done) => setTimeout(done, 20));
    expect(setup.service.leaveDownload(String(started.download.downloadId), person)).toMatchObject({
      kind: "member-build-download",
      download: { state: "refused" },
    });
    answer();
    expect(await settledDownload(setup, started)).toMatchObject({ state: "refused" });
    expect(host?.cancelled).toEqual([MAILBOX_URL]);
    expect(host?.requested).not.toContain(buildUrl("1.2.3"));
    expect(folderEntries(setup.builds)).toEqual([]);
  });

  it("stops a download no sheet reads any more even though its sheet never said it closed", async () => {
    let answer = () => {};
    const listingAnswered = new Promise<void>((done) => {
      answer = done;
    });
    let host: ReturnType<typeof standInReleaseHost> | undefined;
    const setup = setUp({
      placed: "none",
      unreadDownloadMs: 50,
      feed: ({ releaseKey }) => {
        const bytes = releasedBuild(releaseKey.privateKeyBase64, "1.2.3");
        host = standInReleaseHost({
          listing: listingOf({ version: "1.2.3", bytes, signingKey: releaseKey.privateKeyBase64 }),
          builds: { [buildUrl("1.2.3")]: bytes },
          listingAnswered,
        });
        return host.feed;
      },
    });
    const started = await setup.service.prepare(setup.serverId, person);
    if (started.kind !== "member-build-download") throw new Error(JSON.stringify(started));
    // The window closed without a leave: nothing reads the download.
    await new Promise((done) => setTimeout(done, 150));
    answer();
    expect(await settledDownload(setup, started)).toMatchObject({ state: "refused" });
    expect(host?.cancelled).toEqual([MAILBOX_URL]);
    expect(folderEntries(setup.builds)).toEqual([]);
  });

  it("keeps downloading for the sheet still open when another sheet reading the same build closes", async () => {
    let answer = () => {};
    const listingAnswered = new Promise<void>((done) => {
      answer = done;
    });
    const setup = setUp({
      placed: "none",
      feed: ({ releaseKey }) => {
        const bytes = releasedBuild(releaseKey.privateKeyBase64, "1.2.3");
        return standInReleaseHost({
          listing: listingOf({ version: "1.2.3", bytes, signingKey: releaseKey.privateKeyBase64 }),
          builds: { [buildUrl("1.2.3")]: bytes },
          listingAnswered,
        }).feed;
      },
    });
    const first = await setup.service.prepare(setup.serverId, person);
    const second = await setup.service.prepare(setup.serverId, person);
    if (first.kind !== "member-build-download" || second.kind !== "member-build-download") {
      throw new Error(JSON.stringify([first, second]));
    }
    expect(String(second.download.downloadId)).toBe(String(first.download.downloadId));
    setup.service.leaveDownload(String(first.download.downloadId), person);
    answer();
    expect(await settledDownload(setup, second)).toMatchObject({
      state: "ready",
      version: "1.2.3",
    });
    expect(folderEntries(setup.builds)).toEqual(["octant-1.2.3-linux-x64.tar.gz"]);
  });

  it("refuses a downloaded build whose digest or signature does not match the feed, and keeps nothing", async () => {
    // The bytes served are not the ones the signed listing names.
    const substituted = setUp({
      placed: "none",
      feed: ({ releaseKey }) => {
        const listed = releasedBuild(releaseKey.privateKeyBase64, "1.2.3");
        const served = releasedBuild(releaseKey.privateKeyBase64, "1.2.3");
        return standInReleaseHost({
          listing: listingOf({
            version: "1.2.3",
            bytes: listed,
            signingKey: releaseKey.privateKeyBase64,
          }),
          builds: { [buildUrl("1.2.3")]: Buffer.concat([served, Buffer.from("tampered")]) },
        }).feed;
      },
    });
    expect(
      await settledDownload(
        substituted,
        await substituted.service.prepare(substituted.serverId, person),
      ),
    ).toMatchObject({ state: "refused", refusal: "digest-mismatch" });
    expect(folderEntries(substituted.builds)).toEqual([]);

    // A listing no key trusted for the ring signed: the build is never asked for.
    let untrustedHost: ReturnType<typeof standInReleaseHost> | undefined;
    const untrusted = setUp({
      placed: "none",
      feed: ({ releaseKey, otherKey }) => {
        const bytes = releasedBuild(releaseKey.privateKeyBase64, "1.2.3");
        untrustedHost = standInReleaseHost({
          listing: listingOf({ version: "1.2.3", bytes, signingKey: otherKey.privateKeyBase64 }),
          builds: { [buildUrl("1.2.3")]: bytes },
        });
        return untrustedHost.feed;
      },
    });
    expect(
      await settledDownload(untrusted, await untrusted.service.prepare(untrusted.serverId, person)),
    ).toMatchObject({ state: "refused", refusal: "untrusted-listing" });
    expect(untrustedHost?.requested).not.toContain(buildUrl("1.2.3"));
    expect(folderEntries(untrusted.builds)).toEqual([]);

    // A genuine listing of a build whose own release signature is not trusted.
    const unsigned = setUp({
      placed: "none",
      feed: ({ releaseKey, otherKey }) => {
        const bytes = releasedBuild(otherKey.privateKeyBase64, "1.2.3");
        return standInReleaseHost({
          listing: listingOf({ version: "1.2.3", bytes, signingKey: releaseKey.privateKeyBase64 }),
          builds: { [buildUrl("1.2.3")]: bytes },
        }).feed;
      },
    });
    expect(
      await settledDownload(unsigned, await unsigned.service.prepare(unsigned.serverId, person)),
    ).toMatchObject({ state: "refused", refusal: "build-unverified" });
    expect(folderEntries(unsigned.builds)).toEqual([]);

    for (const setup of [substituted, untrusted, unsigned]) {
      expect(setup.server.calls()).toBe("");
      expect(setup.records()).toEqual([]);
    }
  });

  it("keeps the hand-placed build when one is newer than the ring's", async () => {
    let host: ReturnType<typeof standInReleaseHost> | undefined;
    const setup = setUp({
      placed: "none",
      feed: ({ releaseKey }) => {
        const bytes = releasedBuild(releaseKey.privateKeyBase64, "1.2.9");
        host = standInReleaseHost({
          listing: listingOf({ version: "1.2.9", bytes, signingKey: releaseKey.privateKeyBase64 }),
          builds: { [buildUrl("1.2.9")]: bytes },
        });
        return host.feed;
      },
    });
    // Install a candidate-ring 1.2.3 member so upkeep stays on the member's own ring.
    signedBuild(setup.builds, setup.releaseKey.privateKeyBase64, "1.2.3", 1, "candidate");
    await memberAt123(setup);
    // The person placed 1.3.0 on the same ring, newer than both the member and the ring's 1.2.9.
    const placed = signedBuild(
      setup.builds,
      setup.releaseKey.privateKeyBase64,
      "1.3.0",
      1,
      "candidate",
    );
    const plan = updatePlanOf(await setup.upkeep.prepareUpdate(setup.serverId, person));
    expect(plan).toMatchObject({ fromVersion: "1.2.3", toVersion: "1.3.0" });
    expect(host?.requested).toEqual([]);

    // With no build newer than the member's on this computer, the ring's is downloaded.
    rmSync(placed);
    const download = await settledDownload(
      setup,
      await setup.upkeep.prepareUpdate(setup.serverId, person),
    );
    expect(download).toMatchObject({ state: "ready", version: "1.2.9" });
    expect(updatePlanOf(await setup.upkeep.prepareUpdate(setup.serverId, person))).toMatchObject({
      fromVersion: "1.2.3",
      toVersion: "1.2.9",
      ring: "candidate",
    });
  });

  it("says where to place a build when the ring cannot be reached", async () => {
    const setup = setUp({
      placed: "none",
      feed: () => standInReleaseHost({ offline: true }).feed,
    });
    const download = await settledDownload(
      setup,
      await setup.service.prepare(setup.serverId, person),
    );
    expect(download).toMatchObject({ state: "refused", refusal: "unreachable" });
    expect(download.message).toContain("No signed Octant build for linux-x64 is on this computer");
    expect(download.message).toContain(
      `Put octant-<version>-linux-x64.tar.gz from Octant's release in ${setup.builds}`,
    );
    expect(folderEntries(setup.builds)).toEqual([]);
    expect(setup.server.calls()).toBe("");
  });
});
