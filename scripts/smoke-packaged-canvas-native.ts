import { Effect, Schema } from "effect";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createServer } from "node:net";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { request as httpsRequest } from "node:https";
import { decodeWindowId } from "@octant/contracts";
import { createRemoteConnection } from "../packages/client-runtime/src/remoteConnection";
import {
  Persistence,
  makePersistenceLive,
} from "../apps/server/src/persistence/persistenceService";
import { ShellService } from "../apps/server/src/shellService";
import { PairingDeviceLifecycleService } from "../apps/server/src/remote/pairingDeviceLifecycleService";
import { createPrivateListenerSetting } from "../apps/server/src/remote/privateListenerSetting";
import { resolvePrivateListenerHostIdentity } from "../apps/server/src/remote/privateListenerHostIdentity";
import { realpath } from "node:fs/promises";
import {
  CanvasPublicSharePublished,
  CanvasPublicShareRecordUpdated,
} from "@octant/contracts/canvas-public-share";
import { CanvasExportRecorded } from "@octant/contracts/canvas-export";
import { deriveHostRuntimeHostId } from "../packages/host-runtime/src/paths";
import {
  makeKeychainCredentialStore,
  makeKeychainCredentialPurgeStore,
} from "../apps/desktop/src/keychainCredentialStore";
import { startShareService } from "../apps/share/src/server";
import { readShareConfig } from "../apps/share/src/config";
import { openReadOnlySqlite } from "../apps/server/src/persistence/sqlitePort";
import { createQuitAppleScript } from "./package-desktop";
import {
  cleanupPackagedProcess,
  coldLaunchPhases,
  collectHostInteractionMarks,
  formatColdLaunchPhases,
  readHostStartupTimes,
  runBoundedCommand,
  sanitizedPackagedEnvironment,
  spawnPackagedApplication,
  stagePackagedAppBundle,
  waitForProcessCleanup,
} from "./packaged-smoke-process";

const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

// Vision sometimes reads "Public" as "Pubic" or "publi". Keep the
// observed spelling for the controller's exact row check on the next capture.
// The approval card still has to name Public link and the owned service exactly.
export function publicLinkMenuLabel(
  rows: ReadonlyArray<{ readonly text: string }>,
): string | undefined {
  const options = rows.filter((row) => /^(?:Public|Pubic|publi) link [—-] Ready$/.test(row.text));
  return options.length === 1 ? options[0]?.text : undefined;
}

// Only the tab has a Comments control, but Vision can still read it and the
// heading through the scrim while the receipt or Share panel blocks input.
// Vision sometimes misses the small version picker entirely.
export function showsFixtureCanvasTab(rows: ReadonlyArray<{ readonly text: string }>): boolean {
  return (
    rows.some(({ text }) => /\bComments\b/.test(text)) &&
    rows.some(({ text }) => /Signups this week/i.test(text)) &&
    !rows.some(({ text }) =>
      /\b(?:Exported|Copy link|Public links|read-only snapshot)\b/i.test(text),
    )
  );
}

// Keep row boundaries so the title check can distinguish a wrap from a gap.
const payloadLines = (rows: ReadonlyArray<{ readonly text: string }>) =>
  rows.map(({ text }) => text.trim()).join("\n");
// Vision has read the key in this small type as "kind® and as "kin. The kind
// itself has to be whole.
const publicShareKind = /"kin(?:d["®]?)?\s*:\s*"canvas-public-share-document"/;

export function showsPublicShareKind(rows: ReadonlyArray<{ readonly text: string }>): boolean {
  return publicShareKind.test(payloadLines(rows));
}

// The card's shield stands before its question, and Vision reads the mark as a
// bullet on the same row ("• Export to Public link" on the hosted runner).
export function showsCardQuestion(
  rows: ReadonlyArray<{ readonly text: string }>,
  question: string,
): boolean {
  return (
    rows.filter(({ text }) => text.trim().replace(/^[^\p{L}\p{N}]+/u, "") === question).length === 1
  );
}

// Vision has read the colon before the port as a dot. The address and the port
// have to be the test's own.
export function showsCardAccount(
  rows: ReadonlyArray<{ readonly text: string }>,
  host: string,
): boolean {
  const names = [`Posts as ${host}`, `Posts as ${host.replace(/:(?=\d+$)/, ".")}`];
  return rows.some(({ text }) => {
    const row = text.trim();
    return names.some(
      (name) => row === name || (row.includes("Approve export") && row.endsWith(` ${name}`)),
    );
  });
}

export function showsOwnedSharePayload(rows: ReadonlyArray<{ readonly text: string }>): boolean {
  // The sidebar repeats the title. Require the entire JSON field in consecutive rows.
  const fields = payloadLines(rows);
  return (
    publicShareKind.test(fields) &&
    /^["']?title["'][ \t]*\n?:[ \t]*\n?["']Weekly[ \n]signups[ \n]brief["'][,.]?$/m.test(fields)
  );
}

// No place on the web is chosen until the person picks one, so the panel opens
// with an empty choice. The other rows only say what cannot be used yet.
export function emptyDestinationTrigger(
  rows: ReadonlyArray<{ readonly text: string }>,
): string | undefined {
  return rows.find((row) => /^Choose a destination$/i.test(row.text.trim()))?.text;
}

// Vision can merge the two slashes of an address. The host and the port have to
// be the test's own.
const addressReadings = (publicUrl: string): ReadonlyArray<string> => [
  publicUrl,
  publicUrl.replace("http://127.0.0.1:", "http:/127.0.0.1:"),
];

// Match a whole address even if it shares a row with Save address. The journal
// must still confirm the exact URL before the smoke enables public links.
export function showsServiceAddress(
  rows: ReadonlyArray<{ readonly text: string }>,
  publicUrl: string,
): boolean {
  const readings = addressReadings(publicUrl);
  return rows.some(({ text }) => text.split(/\s+/).some((word) => readings.includes(word)));
}

// The card that asks before a link is revoked names the link, whose id wraps
// onto a row of its own, so only the address and the start of its path count.
export function showsRevokeCard(
  rows: ReadonlyArray<{ readonly text: string }>,
  publicUrl: string,
): boolean {
  const readings = addressReadings(publicUrl);
  return (
    rows.some(({ text }) => /Revoke this public link\?/i.test(text)) &&
    rows.some(({ text }) =>
      readings.some((address) => text.toLowerCase().includes(`${address}/s/`)),
    )
  );
}

async function freePort(hostname = "127.0.0.1"): Promise<number> {
  const listener = createServer();
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, hostname, resolve);
  });
  const address = listener.address();
  await new Promise<void>((resolve, reject) =>
    listener.close((error) => (error === undefined ? resolve() : reject(error))),
  );
  if (address === null || typeof address === "string") throw Error("No fixture port.");
  return address.port;
}

async function exited(child: ChildProcess, milliseconds: number): Promise<boolean> {
  const until = Date.now() + milliseconds;
  while (child.exitCode === null && child.signalCode === null && Date.now() < until)
    await pause(50);
  return child.exitCode !== null || child.signalCode !== null;
}

function groupProcesses(group: number): ReadonlyArray<number> {
  return execFileSync("/bin/ps", ["-axo", "pid=,pgid="], {
    encoding: "utf8",
    timeout: 3000,
  })
    .trim()
    .split("\n")
    .flatMap((line) => {
      const [pid, pgid] = line.trim().split(/\s+/).map(Number);
      return pid !== undefined && pgid === group ? [pid] : [];
    });
}

// API-seeded pairing is fixture setup, never evidence of native pairing UI.
// The production packaged gateway still verifies host identity, pinned TLS,
// session challenge and a fresh signed proof for every product request.
async function seedPairedFixture(dataDirectory: string, projectId: string, signal: AbortSignal) {
  const hostname = Object.values(networkInterfaces())
    .flat()
    .find((entry) => {
      if (entry === undefined || entry.internal || entry.family !== "IPv4") return false;
      const octets = entry.address.split(".").map(Number);
      return (
        octets[0] === 10 ||
        (octets[0] === 192 && octets[1] === 168) ||
        (octets[0] === 172 && octets[1] !== undefined && octets[1] >= 16 && octets[1] <= 31)
      );
    })?.address;
  if (hostname === undefined) throw Error("No isolated-runner RFC1918 interface for real pairing.");
  const port = await freePort(hostname);
  const origin = `https://${hostname}:${port}`;
  const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const publicKeyPem = String(keys.publicKey.export({ format: "pem", type: "spki" }));
  const fingerprint = createHash("sha256")
    .update(keys.publicKey.export({ format: "der", type: "spki" }))
    .digest("hex");
  const knownDevice = await Effect.runPromise(
    Effect.flatMap(Persistence, (persistence) =>
      Effect.sync(() => {
        const identity = resolvePrivateListenerHostIdentity({
          connection: persistence.connection,
          dataDirectory,
        });
        const lifecycle = new PairingDeviceLifecycleService({
          hostId: identity.hostId,
          journal: persistence.journal,
          connection: persistence.connection,
        });
        const device = lifecycle.admitIntroducedDevice({
          devicePublicKey: publicKeyPem,
          deviceLabel: "Owned artifact acceptance client",
          origin,
          sourceClass: "lan-private",
          // Below Full, so it is not the person: it reads links but may not export or revoke.
          accessLevel: "approve-and-steer",
        });
        const shell = new ShellService({
          persistence,
          uuid: randomUUID,
          clock: () => new Date().toISOString(),
        });
        const windowId = decodeWindowId(String(device.deviceId));
        shell.bootstrap(windowId);
        shell.execute({
          kind: "apply-workspace-operation",
          windowId,
          expectedVersion: 0,
          operation: {
            kind: "switch-project-surface",
            mode: "chat",
            surface: {
              kind: "project",
              id: randomUUID(),
              projectId,
              mode: "chat",
              title: "Artifact fixtures",
            },
          },
        });
        return {
          hostId: String(device.hostId),
          deviceId: String(device.deviceId),
          credentialGeneration: device.credentialGeneration,
          hostKeyFingerprint: identity.signing.hostKeyFingerprint,
        };
      }),
    ).pipe(
      Effect.provide(makePersistenceLive({ environment: { OCTANT_DATA_DIR: dataDirectory } })),
    ),
  );
  createPrivateListenerSetting(dataDirectory).save({ hostname, port, origin, tls: "self-made" });
  const certificatePath = join(dataDirectory, "remote", "private-listener-tls-cert.pem");
  const pinnedFetch: typeof globalThis.fetch = Object.assign(
    async (
      input: Parameters<typeof globalThis.fetch>[0],
      init?: Parameters<typeof globalThis.fetch>[1],
    ) => {
      const request = new Request(input, init);
      const destination = new URL(request.url);
      if (destination.origin !== origin)
        throw Error("The paired fixture requested another origin.");
      const certificate = await readFile(certificatePath);
      const body = Buffer.from(await request.arrayBuffer());
      return new Promise<Response>((resolve, reject) => {
        const connection = httpsRequest(
          destination,
          {
            method: request.method,
            headers: Object.fromEntries(request.headers),
            ca: certificate,
            rejectUnauthorized: true,
            servername: "",
            timeout: 8000,
            signal: AbortSignal.any([request.signal, signal]),
          },
          (response) => {
            const chunks: Buffer[] = [];
            response.on("data", (chunk: Buffer) => chunks.push(chunk));
            response.once("error", reject);
            response.once("aborted", () => reject(Error("The owned paired response was aborted.")));
            response.once("end", () => {
              const headers = new Headers();
              for (const [key, value] of Object.entries(response.headers)) {
                if (Array.isArray(value)) for (const item of value) headers.append(key, item);
                else if (value !== undefined) headers.set(key, value);
              }
              const bytes = Buffer.concat(chunks);
              resolve(
                new Response(bytes.length === 0 ? null : bytes, {
                  status: response.statusCode ?? 500,
                  headers,
                }),
              );
            });
          },
        );
        connection.once("timeout", () =>
          connection.destroy(Error("Owned paired request timed out.")),
        );
        connection.once("error", reject);
        connection.end(body.length === 0 ? undefined : body);
      });
    },
    { preconnect: () => undefined },
  );
  const connection = createRemoteConnection({
    origin,
    webBuildVersion: "0.1.0",
    fetch: pinnedFetch,
    knownDevice,
    deviceKey: {
      loadOrCreate: async () => ({ publicKeyPem, fingerprint }),
      current: async () => ({ publicKeyPem, fingerprint }),
      sign: async (payload) =>
        sign("sha256", Buffer.from(payload), {
          key: keys.privateKey,
          dsaEncoding: "ieee-p1363",
        }).toString("base64url"),
      clear: async () => undefined,
    },
  });
  return { connection, origin };
}

async function main(): Promise<void> {
  if (process.platform !== "darwin" || process.arch !== "arm64")
    throw Error("Packaged native artifact validation requires Apple Silicon macOS.");
  const nativeControllerPath = process.env.OCTANT_QA_NATIVE_CONTROLLER;
  if (nativeControllerPath === undefined) throw Error("Supply the built owned native controller.");
  await runBoundedCommand(nativeControllerPath, ["preflight"], process.env, 5000);
  const artifacts = resolve(process.env.OCTANT_QA_OUTPUT ?? "/tmp/octant-packaged-canvas-native");
  const root = await mkdtemp(join(tmpdir(), "octant-canvas-native."));
  let bundle: string | undefined;
  let app: ReturnType<typeof spawnPackagedApplication> | undefined;
  let watchdog: ChildProcess | undefined;
  let shareService: ReturnType<typeof startShareService> | undefined;
  let pairedFixture: Awaited<ReturnType<typeof seedPairedFixture>> | undefined;
  let fixtureDataDirectory: string | undefined;
  let scratchHostScope: string | undefined;
  let ownerSecretStore: ReturnType<typeof makeKeychainCredentialStore> | undefined;
  let publishedCredentialRef: string | undefined;
  let ownerSecretCleanupFailed = false;
  let ownerSecretCleanupVerified = false;
  const controller = new AbortController();
  const interrupted = () => controller.abort();
  process.once("SIGTERM", interrupted);
  process.once("SIGINT", interrupted);
  // One bound for the whole run. A passing hosted run now takes about seven
  // minutes (about 40 s of cold launch, some 45 observed stages of 5-10 s each,
  // and the real 61 s listing-retry throttle). The earlier 420 s bound expired
  // mid-stage on ordinary runs and was reported as a stage that was not
  // observed. The workflow allows another two minutes for cleanup.
  const runBudgetMs = 720_000;
  const timer = setTimeout(interrupted, runBudgetMs);
  let verified = false;
  let cleanupVerified = false;
  let pid: number | undefined;
  let port: number | undefined;
  try {
    await mkdir(artifacts, { recursive: true });
    await mkdir(join(root, "home"));
    await mkdir(join(root, "tmp"));
    port = await freePort();
    bundle = stagePackagedAppBundle(resolve("out/Octant.app"));
    const executable = join(bundle, "Contents/MacOS/Octant");
    const env = {
      ...sanitizedPackagedEnvironment(
        { HOME: process.env.HOME, TMPDIR: join(root, "tmp") },
        join(root, "data"),
      ),
      OCTANT_SERVER_PORT: String(port),
      // Local launch marks on the app's stderr and a service log of this run's
      // own, so a slow cold launch reports which phase took the time.
      OCTANT_PERF_TRACE: "1",
      OCTANT_LOGS_DIR: join(root, "logs"),
      ...(process.env.RUNNER_TRACKING_ID === undefined
        ? {}
        : { RUNNER_TRACKING_ID: process.env.RUNNER_TRACKING_ID }),
    };
    const seed = await runBoundedCommand(
      process.execPath,
      [
        "scripts/seed-canvas-fixtures.ts",
        "--data-dir",
        join(root, "data"),
        "--fixture",
        "document",
      ],
      { ...env, OCTANT_DATA_DIR: join(root, "seed-controller") },
      30_000,
    );
    await writeFile(join(artifacts, "seeded-canvas.txt"), seed);
    const projectId = /Chat Project Artifact fixtures: ([0-9a-f-]{36})/.exec(seed)?.[1];
    if (projectId === undefined) throw Error("The owned artifact Project seed is missing.");
    fixtureDataDirectory = await realpath(join(root, "data"));
    if (fixtureDataDirectory !== join(await realpath(root), "data"))
      throw Error("The unique fixture data directory is not confined to its created root.");
    scratchHostScope = deriveHostRuntimeHostId(fixtureDataDirectory);
    ownerSecretStore = makeKeychainCredentialStore(
      join(bundle, "Contents/Resources/native/octant-keychain-helper"),
      {
        storeScope: scratchHostScope,
        namespace: "canvas-public-share-secret",
        serviceFamily: "octant",
        timeoutMs: 5000,
      },
    );
    pairedFixture = await seedPairedFixture(fixtureDataDirectory, projectId, controller.signal);
    const shareConfig = readShareConfig({
      OCTANT_SHARE_HOST: "127.0.0.1",
      OCTANT_SHARE_PORT: "0",
      OCTANT_SHARE_USERCONTENT_PORT: "0",
      OCTANT_SHARE_DATA_DIR: join(root, "share"),
    });
    if (shareConfig.status !== "ok") throw Error("The owned share fixture configuration refused.");
    shareService = startShareService(shareConfig.config);
    const ownService = shareService;
    if (!(await fetch(`${ownService.publicUrl}/healthz`)).ok)
      throw Error("The owned share fixture is unavailable.");
    await writeFile(
      join(artifacts, "service-origins.json"),
      JSON.stringify({
        public: ownService.publicUrl,
        content: ownService.usercontentUrl,
      }),
    );
    const keychainProbeResults: Array<{ environment: string; status: string; category?: string }> =
      [];
    for (const [name, probeEnvironment] of [
      ["runner-home", process.env],
      ["fixture-home", { ...process.env, HOME: join(root, "home") }],
    ] as const) {
      const probeRef = randomUUID();
      const probeStore = makeKeychainCredentialStore(
        join(bundle, "Contents/Resources/native/octant-keychain-helper"),
        {
          storeScope: scratchHostScope,
          namespace: "canvas-public-share-secret",
          serviceFamily: "octant",
          timeoutMs: 5000,
          execute: async (spec, limits) => {
            const result = spawnSync(spec.command, spec.args, {
              input: spec.stdin,
              env: probeEnvironment,
              encoding: "utf8",
              timeout: limits.timeoutMs,
              maxBuffer: limits.maxBytes,
            });
            if (result.error !== undefined) throw Error("Owned Keychain probe transport failed.");
            return { exitCode: result.status, stdout: result.stdout, stderr: result.stderr };
          },
        },
      );
      try {
        await probeStore.set(probeRef, randomBytes(32).toString("base64url"));
        if (!(await probeStore.has(probeRef))) throw Error("Owned fixture probe was not readable.");
        keychainProbeResults.push({ environment: name, status: "set-and-has-passed" });
      } catch (error) {
        const category =
          typeof error === "object" &&
          error !== null &&
          "category" in error &&
          typeof error.category === "string"
            ? error.category
            : "unavailable";
        keychainProbeResults.push({ environment: name, status: "failed", category });
      } finally {
        await ownerSecretStore.delete(probeRef);
        if (await ownerSecretStore.has(probeRef))
          throw Error("An owned Keychain diagnostic probe remains.");
      }
    }
    const signature = spawnSync(
      "/usr/bin/codesign",
      ["-dv", "--verbose=2", join(bundle, "Contents/Resources/native/octant-keychain-helper")],
      { encoding: "utf8", timeout: 3000 },
    );
    await writeFile(
      join(artifacts, "keychain-environment-probe.json"),
      JSON.stringify(
        {
          probes: keychainProbeResults,
          setup: "synthetic secret in exact unique scratch-host scope; values never recorded",
          helperSignatureExit: signature.status,
          helperSignatureFacts: signature.stderr
            .split("\n")
            .filter((line) => /^(CodeDirectory|Signature=|TeamIdentifier=)/.test(line)),
          exactProbeReferencesRemoved: true,
          appHomeMode:
            "ephemeral hosted runner HOME for normal OS Keychain; explicit fresh app data and tmp directories",
        },
        null,
        2,
      ),
    );
    if (keychainProbeResults[0]?.status !== "set-and-has-passed")
      throw Error(
        "Packaged Keychain synthetic environment probe failed; see sanitized fixture evidence.",
      );
    const launchedAt = Date.now();
    app = spawnPackagedApplication({ executable, env });
    const launchMarks = collectHostInteractionMarks(app.child.stderr);
    pid = app.child.pid;
    if (pid === undefined) throw Error("No owned packaged application process.");
    const ownPid = pid;
    // The app is detached. A second finite owner stops its exact process group
    // if this controller crashes before its normal finally block can run.
    watchdog = spawn(
      process.execPath,
      [
        "-e",
        String.raw`
const owner = Number(process.env.OCTANT_SMOKE_OWNER_PID);
const group = Number(process.env.OCTANT_SMOKE_APP_PID);
const deadline = Date.now() + Number(process.env.OCTANT_SMOKE_WATCHDOG_MS);
if (!Number.isFinite(deadline) || !Number.isSafeInteger(owner) || owner < 2 || !Number.isSafeInteger(group) || group < 2) process.exit(1);
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code !== "ESRCH"; } };
const signal = value => { try { process.kill(-group, value); } catch {} };
const timer = setInterval(() => {
  if (alive(owner) && alive(group) && alive(-group) && Date.now() < deadline) return;
  clearInterval(timer);
  if (!alive(-group)) process.exit(0);
  signal("SIGTERM");
  setTimeout(() => { signal("SIGKILL"); process.exit(0); }, 1000);
}, 100);
`,
      ],
      {
        detached: true,
        env: {
          ...env,
          OCTANT_SMOKE_OWNER_PID: String(process.pid),
          OCTANT_SMOKE_APP_PID: String(ownPid),
          // Outlives the run bound so the normal finally block stops the app first.
          OCTANT_SMOKE_WATCHDOG_MS: String(runBudgetMs + 30_000),
        },
        stdio: "ignore",
      },
    );
    const nativeInput = (stage: string, mode: string, label: string, value?: string) =>
      runBoundedCommand(
        nativeControllerPath,
        [
          mode,
          String(ownPid),
          join(artifacts, `${stage}.png`),
          label,
          ...(value === undefined ? [] : [value]),
        ],
        process.env,
        8000,
      );
    const Snapshot = Schema.Struct({
      pid: Schema.Number,
      windowId: Schema.Number,
      texts: Schema.Array(Schema.Struct({ text: Schema.String })),
    });
    const decodeSnapshot = Schema.decodeUnknownSync(Snapshot);
    const hasText = (snapshot: typeof Snapshot.Type, value: string) =>
      snapshot.texts.some((row) => row.text.toLowerCase().includes(value.toLowerCase()));
    const hasExactText = (snapshot: typeof Snapshot.Type, value: string) =>
      snapshot.texts.some((row) => row.text.trim().toLowerCase() === value.toLowerCase());
    // Vision reads the welcome heading as two consecutive rows on a wide window.
    const hasWelcomeTitle = (snapshot: typeof Snapshot.Type) =>
      /\bWelcome to\s+Octant\b/i.test(snapshot.texts.map((row) => row.text).join(" "));
    const hasOwnedCardAccount = (snapshot: typeof Snapshot.Type) =>
      showsCardAccount(snapshot.texts, new URL(ownService.publicUrl).host);
    const observeUntil = async (
      stage: string,
      accept: (snapshot: typeof Snapshot.Type) => boolean,
      mode: "observe" | "observe-detail" = "observe",
    ) => {
      let lastNativeError = "";
      let lastRows: ReadonlyArray<string> | undefined;
      // A cold macOS runner can still show "Connecting to Chat..." well past 20s
      // (the primary-window stage includes app start), so a stage that is merely
      // slow must not read as a failed one. Each observation keeps its own 8s bound.
      const deadline = Date.now() + 60_000;
      while (!controller.signal.aborted && Date.now() < deadline) {
        try {
          const raw = await runBoundedCommand(
            nativeControllerPath,
            [mode, String(ownPid), join(artifacts, `${stage}.png`), stage],
            process.env,
            8000,
          );
          await writeFile(join(artifacts, `${stage}.json`), raw);
          const snapshot = decodeSnapshot(JSON.parse(raw));
          if (snapshot.pid !== ownPid) throw Error("The observation belongs to another process.");
          lastNativeError = "";
          lastRows = snapshot.texts.map((row) => row.text);
          if (accept(snapshot)) {
            console.log(`Observed native stage: ${stage}`);
            return snapshot;
          }
        } catch (error) {
          lastNativeError =
            error instanceof Error ? error.message.slice(-1200) : "Native observation failed.";
        }
        await pause(150);
      }
      await writeFile(
        join(artifacts, "native-controller-diagnostic.txt"),
        lastNativeError || `The latest owned image did not contain the expected ${stage} state.`,
      );
      // The last observation otherwise exists only in the uploaded artifact,
      // and two runs that gave up at update-owned-card could not be read from
      // their job logs. The rows are what the window showed, bounded; a long
      // unbroken run of key-like characters is hidden in case a row came from
      // a field that holds a key.
      const bounded = (text: string) =>
        text.slice(0, 200).replace(/[A-Za-z0-9_+/=-]{24,}/g, "[hidden]");
      console.error(
        JSON.stringify({
          unobservedNativeStage: stage,
          // True when the whole-run bound or a signal ended the wait, not the
          // stage's own 60 s deadline: the window may never have been looked at.
          runAborted: controller.signal.aborted,
          screenshot: join(artifacts, `${stage}.png`),
          observedRows: lastRows?.length ?? null,
          rows: lastRows?.slice(0, 120).map(bounded),
          ...(lastNativeError === ""
            ? {}
            : { lastObservationError: bounded(lastNativeError.slice(-200)) }),
        }),
      );
      throw Error(`The real packaged ${stage} state was not observed.`);
    };
    // Settings is a step in the window's history, so the window's Back returns
    // to the thread under it. The controller's OCR cannot read an icon, so the
    // button is found by its accessibility description (click-described, which
    // keeps the unique-target, window and hit-owner checks). Escape is not
    // used: while the Settings search holds a query it clears the query first.
    // The stage before has seen the page, whose name can be scrolled away.
    const leaveSettings = (stage: string) => nativeInput(stage, "click-described", "Back");
    const SettingsRow = Schema.Struct({ payload_json: Schema.String });
    const Settings = Schema.Struct({ enabled: Schema.Boolean, serviceUrl: Schema.String });
    const waitForSettings = (enabled: boolean) =>
      waitForProcessCleanup(
        async () => {
          const connection = openReadOnlySqlite(join(root, "data", "octant.sqlite3"));
          try {
            const row = connection.all(
              "SELECT payload_json FROM event_journal WHERE event_name = 'canvas.public-link-settings-changed@1' ORDER BY global_sequence DESC LIMIT 1",
            )[0];
            if (row === undefined)
              throw Error("Native settings input has not reached the journal.");
            const payload = Schema.decodeUnknownSync(SettingsRow)(row).payload_json;
            const settings = Schema.decodeUnknownSync(Settings)(JSON.parse(payload));
            if (settings.enabled !== enabled || settings.serviceUrl !== ownService.publicUrl)
              throw Error("The journal has not confirmed the exact owned share settings.");
          } finally {
            connection.close();
          }
        },
        { timeoutMs: 5000 },
      );
    try {
      await observeUntil(
        "primary-window",
        (snapshot) => hasWelcomeTitle(snapshot) && hasExactText(snapshot, "Skip setup"),
      );
    } finally {
      // Reported whether or not the window arrived: a launch that never left
      // "Connecting to Chat" is the case that needs the phases most.
      const phases = coldLaunchPhases({
        launchedAt,
        marks: launchMarks(),
        ...(await readHostStartupTimes({
          dataDirectory: join(root, "data"),
          logsDirectory: join(root, "logs"),
        })),
      });
      console.log(formatColdLaunchPhases(phases));
      await writeFile(
        join(artifacts, "cold-launch-phases.json"),
        JSON.stringify(
          phases.map((phase) => ({ ...phase, sinceLaunchMs: phase.sinceLaunchMs ?? null })),
          null,
          2,
        ),
      ).catch(() => undefined);
    }
    await runBoundedCommand(
      nativeControllerPath,
      ["click", String(ownPid), join(artifacts, "skip-setup-target.png"), "Skip setup"],
      process.env,
      8000,
    );
    await observeUntil(
      "after-skip",
      (snapshot) =>
        snapshot.texts.length > 0 &&
        !hasWelcomeTitle(snapshot) &&
        !hasExactText(snapshot, "Skip setup"),
    );
    await runBoundedCommand(
      nativeControllerPath,
      ["settings", String(ownPid), join(artifacts, "before-settings.png"), "Settings"],
      process.env,
      8000,
    );
    // Settings is known by its own search field, as the later stage knows
    // it. The route waited for the General page's description, a sentence
    // that was rewritten when Profile and Notifications were folded into
    // General, so the stage could never be observed.
    await observeUntil(
      "settings",
      (snapshot) => hasText(snapshot, "Settings") && hasText(snapshot, "Search settings"),
    );
    await leaveSettings("leave-settings-target");
    // By status lists the thread directly, without its Project heading.
    const threadTitle = "Weekly signups brief";
    await observeUntil(
      "fixture-thread",
      (snapshot) => !hasText(snapshot, "Search settings") && hasExactText(snapshot, threadTitle),
    );
    await nativeInput("fixture-thread-target", "click", threadTitle, threadTitle);
    // The thread opens at the end. On the runner the table and callout can
    // fill the viewport, leaving the summary above it. Scrolling over the
    // callout also moves the pointer off the sidebar row and closes its card.
    await observeUntil("fixture-canvas-drawn", (snapshot) => hasText(snapshot, "Worth watching"));
    await nativeInput("fixture-canvas-scroll", "scroll-top", "Worth watching");
    await observeUntil(
      "fixture-canvas",
      (snapshot) =>
        hasText(snapshot, "Signups this week") &&
        hasText(snapshot, "Signups grew for the third week running."),
    );
    // Restore the end that the return from Settings must show.
    await nativeInput("fixture-canvas-return", "scroll-bottom", "Signups this week");
    await runBoundedCommand(
      nativeControllerPath,
      ["settings", String(ownPid), join(artifacts, "canvas-before-settings.png"), "Settings"],
      process.env,
      8000,
    );
    await observeUntil("canvas-settings", (snapshot) => hasText(snapshot, "Search settings"));
    await runBoundedCommand(
      nativeControllerPath,
      [
        "fill",
        String(ownPid),
        join(artifacts, "service-search-target.png"),
        "Search settings",
        "Service address",
      ],
      process.env,
      8000,
    );
    await observeUntil("service-search", (snapshot) => hasText(snapshot, "in Computers & devices"));
    await runBoundedCommand(
      nativeControllerPath,
      ["enter", String(ownPid), join(artifacts, "service-search-result.png"), "Service address"],
      process.env,
      8000,
    );
    await observeUntil(
      "public-link-settings",
      (snapshot) =>
        hasText(snapshot, "Service address") &&
        hasText(snapshot, "Where public links are published"),
    );
    await runBoundedCommand(
      nativeControllerPath,
      [
        "fill",
        String(ownPid),
        join(artifacts, "service-address-target.png"),
        "Service address",
        ownService.publicUrl,
      ],
      process.env,
      8000,
    );
    await observeUntil("service-address-entered", (snapshot) =>
      showsServiceAddress(snapshot.texts, ownService.publicUrl),
    );
    await runBoundedCommand(
      nativeControllerPath,
      ["click", String(ownPid), join(artifacts, "save-address-target.png"), "Save address"],
      process.env,
      8000,
    );
    await waitForSettings(false);
    // The Service address disclosure can precede the field in the tab order.
    await nativeInput("public-links-toggle-target", "click-described", "Public links");
    await waitForSettings(true);
    await observeUntil("public-links-configured", (snapshot) =>
      showsServiceAddress(snapshot.texts, ownService.publicUrl),
    );
    await leaveSettings("configured-leave-settings");
    await waitForSettings(true);
    if ((await readdir(join(root, "share", "shares"))).length !== 0)
      throw Error("Configuring the service unexpectedly published content.");
    await observeUntil("configured-canvas", (snapshot) => hasText(snapshot, "Worth watching"));
    await runBoundedCommand(
      nativeControllerPath,
      ["scroll-top", String(ownPid), join(artifacts, "canvas-scroll-target.png"), "Worth watching"],
      process.env,
      8000,
    );
    await observeUntil("canvas-start", (snapshot) => hasText(snapshot, "Signups this week"));
    await nativeInput("canvas-open-tab-target", "click-described", "Open artifact");
    await observeUntil("canvas-tab", (snapshot) => showsFixtureCanvasTab(snapshot.texts));
    await nativeInput("canvas-actions-menu-target", "click-described", "More artifact actions");
    await observeUntil("canvas-actions", (snapshot) => hasText(snapshot, "Export"));
    await nativeInput("canvas-export-target", "click-described", "Export…");
    // The panel names only the destinations that cannot be used yet, so a ready
    // Public link stands in the menu alone.
    const exportPanel = await observeUntil(
      "canvas-export",
      (snapshot) =>
        hasText(snapshot, "Review export") && emptyDestinationTrigger(snapshot.texts) !== undefined,
    );
    // This is the empty choice actually observed in the first export panel.
    // Opening the picker grants nothing; only the exact owned
    // Public link card below is eligible for approval. The row is clicked by
    // the text actually observed.
    const destinationTrigger = emptyDestinationTrigger(exportPanel.texts);
    if (destinationTrigger === undefined)
      throw Error("The observed empty destination choice is absent.");
    await nativeInput("destination-trigger", "click", destinationTrigger);
    const destinationMenu = await observeUntil(
      "destination-menu",
      (snapshot) => publicLinkMenuLabel(snapshot.texts) !== undefined,
    );
    const publicLinkOption = publicLinkMenuLabel(destinationMenu.texts);
    if (publicLinkOption === undefined) throw Error("Expected one ready Public link menu row.");
    await nativeInput("destination-public-link", "click", publicLinkOption, publicLinkOption);
    await observeUntil("destination-public-link-selected", (snapshot) =>
      hasText(snapshot, "Artifact page"),
    );
    await runBoundedCommand(
      nativeControllerPath,
      ["click", String(ownPid), join(artifacts, "review-export-target.png"), "Review export"],
      process.env,
      8000,
    );
    // At 1024 × 681 the card heading and the answers do not fit together.
    // Scroll over the heading, outside the JSON preview's own scroll area.
    const revealExportApproval = async (stage: "owned-publish-card" | "update-owned-card") => {
      const heading = "Export to Public link";
      const card = await observeUntil(
        stage,
        (snapshot) =>
          showsCardQuestion(snapshot.texts, heading) &&
          hasOwnedCardAccount(snapshot) &&
          hasText(snapshot, "Artifact page") &&
          hasText(snapshot, "Anyone with the link can open it"),
        "observe-detail",
      );
      await nativeInput(`${stage}-scroll`, "scroll-bottom", heading);
      await observeUntil(
        `${stage}-actions`,
        (snapshot) =>
          snapshot.windowId === card.windowId &&
          hasOwnedCardAccount(snapshot) &&
          (showsPublicShareKind(card.texts) || showsPublicShareKind(snapshot.texts)) &&
          (stage === "owned-publish-card"
            ? showsOwnedSharePayload(card.texts) || showsOwnedSharePayload(snapshot.texts)
            : hasText(snapshot, "Updates")) &&
          hasText(snapshot, "Approve export"),
        "observe-detail",
      );
    };
    await revealExportApproval("owned-publish-card");
    if ((await readdir(join(root, "share", "shares"))).length !== 0)
      throw Error("Preparing the native approval card unexpectedly published content.");
    const journalPayload = (event: "published" | "updated" | "export" | "pending" | "settled") => {
      const name = {
        published: "canvas.public-share-published@1",
        updated: "canvas.public-share-updated@1",
        export: "canvas.export@1",
        pending: "canvas.public-share-revocation-pending@1",
        settled: "canvas.public-share-revocation-settled@1",
      }[event];
      const connection = openReadOnlySqlite(join(root, "data", "octant.sqlite3"));
      try {
        const row = connection.all(
          `SELECT payload_json FROM event_journal WHERE event_name = '${name}' ORDER BY global_sequence DESC LIMIT 1`,
        )[0];
        if (row === undefined) throw Error(`The native ${event} result was not journaled.`);
        return JSON.parse(Schema.decodeUnknownSync(SettingsRow)(row).payload_json);
      } finally {
        connection.close();
      }
    };
    await nativeInput("approve-owned-export", "click-described", "Approve export");
    await observeUntil("native-published", (snapshot) => hasText(snapshot, "Exported."));
    const published = Schema.decodeUnknownSync(CanvasPublicSharePublished)(
      journalPayload("published"),
    );
    publishedCredentialRef = published.credentialRef;
    const publishedUrl = published.record.url;
    if (
      new URL(publishedUrl).origin !== ownService.publicUrl ||
      published.record.serviceUrl !== ownService.publicUrl
    )
      throw Error("The native export did not name the exact owned service.");
    const exportRecord = Schema.decodeUnknownSync(CanvasExportRecorded)(journalPayload("export"));
    if (
      exportRecord.targetId !== "public-link" ||
      exportRecord.format !== "share-document" ||
      String(exportRecord.canvasId) !== String(published.record.canvasId) ||
      exportRecord.outcome.kind !== "receipt" ||
      exportRecord.outcome.receipt.kind !== "link" ||
      exportRecord.outcome.receipt.href !== publishedUrl
    )
      throw Error("The native export receipt does not match the approved public-link target.");
    if (!(await ownerSecretStore.has(publishedCredentialRef)))
      throw Error(
        "The native link owner credential was not present in its scoped Keychain namespace.",
      );
    const viewer = await fetch(publishedUrl);
    const html = await viewer.text();
    if (
      !viewer.ok ||
      !html.includes("Signups this week") ||
      !html.includes("Referral page") ||
      viewer.headers.get("referrer-policy") !== "no-referrer" ||
      !viewer.headers.get("x-robots-tag")?.includes("noindex") ||
      !viewer.headers.get("content-security-policy")?.includes("script-src 'none'")
    )
      throw Error(
        "The actual native publication did not produce the expected private viewer response.",
      );
    await pairedFixture.connection.connect();
    if (pairedFixture.connection.state() !== "ready")
      throw Error("The actual packaged paired session is unavailable.");
    const pairedLinks = await pairedFixture.connection.authenticatedFetch({
      method: "GET",
      path: "/api/canvas/public-shares",
      query: `?canvasId=${encodeURIComponent(String(published.record.canvasId))}`,
    });
    const pairedList = await pairedLinks.text();
    if (!pairedLinks.ok || !pairedList.includes(publishedUrl))
      throw Error("The genuine paired read did not expose the owned published URL.");
    for (const path of [
      "/api/canvas/export-prepare",
      "/api/canvas/export-decide",
      "/api/canvas/public-share-revoke",
    ]) {
      const refused = await pairedFixture.connection.authenticatedFetch({
        method: "POST",
        path,
        body: "{}",
        contentType: "application/json",
      });
      if (refused.status !== 403)
        throw Error("A genuine paired client was not refused owner export authority.");
    }
    await writeFile(
      join(artifacts, "native-publish-checkpoint.json"),
      JSON.stringify(
        {
          stage: "actual native publish; later update/revoke not yet proven",
          testHead: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
          publicService: ownService.publicUrl,
          publicShareId: String(published.record.publicShareId),
          url: publishedUrl,
          targetId: exportRecord.targetId,
          format: exportRecord.format,
          nativeApproved: true,
          journalReceiptVerified: true,
          scopedOwnerCredentialPresent: true,
          viewerContentAndHeaders: true,
          pairedPinnedTLSSignedSessionRead: true,
          pairedExportAndRevokeRefused403: true,
          pairedBrowserClipboard: false,
        },
        null,
        2,
      ),
    );
    const showPublicLinks = async (stage: "published" | "updated" | "retry") => {
      // After an export, close the confirmed receipt using its own button.
      // Only the offline retry starts in the already open Share panel.
      if (stage === "retry") await nativeInput("retry-close-share", "escape", "Share");
      else await nativeInput(`${stage}-close-export`, "click-described", "Done");
      await observeUntil(`${stage}-canvas-tab`, (snapshot) =>
        showsFixtureCanvasTab(snapshot.texts),
      );
      // Chat opens a tab with its own Share button. The dialog heading
      // repeats that label, so scroll over the description inside the dialog.
      await nativeInput(`${stage}-share`, "click-described", "Share");
      const description = "read-only snapshot";
      await observeUntil(`${stage}-share-dialog`, (snapshot) => hasText(snapshot, description));
      await nativeInput(`${stage}-public-links-scroll`, "scroll-bottom", description);
      // Vision groups these buttons into one, two or three rows. Count each
      // label once across the panel, then click the unique named control.
      await observeUntil(`${stage}-public-links`, (snapshot) => {
        if (stage === "retry") return true;
        const panel = snapshot.texts.map((row) => row.text.trim()).join(" ");
        return [/\bCopy link\b/g, /\bUpdate\b/g, /\bRevoke\b/g].every(
          (label) => panel.match(label)?.length === 1,
        );
      });
    };
    // Copy and offline revoke append their notices below the link's actions,
    // which can already be at the bottom of the visible dialog.
    const observeLinkNotice = async (stage: string, notice: string) => {
      const visible = (snapshot: typeof Snapshot.Type) =>
        snapshot.texts
          .map((row) => row.text.trim())
          .join(" ")
          .toLowerCase()
          .includes(notice.toLowerCase());
      const panel = await observeUntil(
        `${stage}-panel`,
        (snapshot) =>
          visible(snapshot) ||
          (hasExactText(snapshot, "Public links") &&
            !hasText(snapshot, "Revoke this public link?")),
      );
      if (!visible(panel)) {
        await nativeInput(`${stage}-scroll`, "scroll-bottom", "Public links");
        await observeUntil(stage, visible);
      }
    };
    await showPublicLinks("published");
    await nativeInput("native-copy-link", "click-described", "Copy link");
    await observeLinkNotice("native-copy-confirmed", "Link copied.");
    if (
      (await runBoundedCommand("/usr/bin/pbpaste", [], process.env, 3000)).trim() !== publishedUrl
    )
      throw Error("The actual native clipboard did not contain the copied link.");
    await writeFile(
      join(artifacts, "native-copy-checkpoint.json"),
      JSON.stringify({
        nativeCopyLink: true,
        actualClipboardMatchesExactPublishedURL: true,
        pairedBrowserClipboard: false,
      }),
    );
    await nativeInput("native-update-link", "click-described", "Update");
    await observeUntil("update-export", (snapshot) => hasText(snapshot, "Review export"));
    await nativeInput("review-update", "click", "Review export");
    await revealExportApproval("update-owned-card");
    let renderedUpdateTarget: string | undefined;
    try {
      const native = await nativeInput("read-update-card-target", "read-text", "Updates");
      renderedUpdateTarget = Schema.decodeUnknownSync(Schema.Struct({ nativeText: Schema.String }))(
        JSON.parse(native),
      ).nativeText.trim();
    } catch {
      // This host may expose only native menus. Do not enable renderer AX.
      renderedUpdateTarget = undefined;
    }
    if (renderedUpdateTarget !== undefined && renderedUpdateTarget !== `Updates ${publishedUrl}`)
      throw Error("The exposed rendered update target differs from the original URL.");
    const publicationFiles = await readdir(join(root, "share", "shares"));
    if (
      publicationFiles.length !== 1 ||
      publicationFiles[0] !== `${published.record.publicShareId}.json`
    )
      throw Error("The update fixture does not contain exactly its single owned publication.");
    await writeFile(
      join(artifacts, "update-card-identity.json"),
      JSON.stringify(
        {
          exactRenderedURLPreRead:
            renderedUpdateTarget === undefined
              ? "unverified: native static text unavailable"
              : "verified through already-exposed native static text",
          singleOwnedPublicationInventoried: true,
          exactOwnedHostAndPayloadKind: true,
          payloadTitle: "proven from the stored publication after approval",
          mandatoryPostUpdateSameIDAndURL: true,
        },
        null,
        2,
      ),
    );
    const password = randomBytes(24).toString("base64url");
    const passwordFile = join(root, "private-viewer-input");
    await writeFile(passwordFile, password, { mode: 0o600, flag: "wx" });
    await nativeInput("native-link-password", "fill-private", "Password (optional)", passwordFile);
    await nativeInput("approve-update", "click-described", "Approve export");
    await observeUntil("native-updated", (snapshot) => hasText(snapshot, "Exported."));
    const updated = Schema.decodeUnknownSync(CanvasPublicShareRecordUpdated)(
      journalPayload("updated"),
    );
    if (
      updated.record.url !== publishedUrl ||
      updated.record.publicShareId !== published.record.publicShareId ||
      !updated.record.passwordProtected
    )
      throw Error("The native password update did not retain the same link.");
    // The update card's payload title is not read through OCR: on 2026-11-13
    // (run 43464961284) the card was fully drawn, its kind, account and
    // "Updates" rows read cleanly, but Vision read the small payload's title
    // line merged with the wrapped summary line below it ("titron. ueskly
    // sianups brief\", mpak cunnina meet eeee") on every capture for 60 s, so
    // the stage never matched. The card's layout is static, so a garbled line
    // stays garbled; whether it garbles depends on where the extra update rows
    // place the payload. The approved payload is instead proven exactly here,
    // from the single publication the owned service stored.
    const storedUpdate: unknown = JSON.parse(
      await readFile(
        join(root, "share", "shares", `${published.record.publicShareId}.json`),
        "utf8",
      ),
    );
    if (
      Schema.decodeUnknownSync(
        Schema.Struct({
          document: Schema.Struct({
            kind: Schema.Literal("canvas-public-share-document"),
            title: Schema.String,
          }),
        }),
      )(storedUpdate).document.title !== "Weekly signups brief"
    )
      throw Error("The approved update did not carry the owned artifact.");
    const locked = await fetch(publishedUrl);
    if (locked.status !== 401 || !(await locked.text()).includes("Password-protected artifact"))
      throw Error("The updated public link did not require its password.");
    const unlock = await fetch(publishedUrl, {
      method: "POST",
      redirect: "manual",
      body: new URLSearchParams({ password }),
    });
    const grant = unlock.headers.get("set-cookie");
    if (
      unlock.status !== 303 ||
      grant === null ||
      !grant.includes("HttpOnly") ||
      !grant.includes("SameSite=Strict")
    )
      throw Error("The actual viewer did not issue a bounded private view grant.");
    const cookie = grant.split(";")[0];
    if (cookie === undefined) throw Error("The private viewer grant was absent.");
    const unlocked = await fetch(publishedUrl, { headers: { cookie } });
    if (!unlocked.ok || !(await unlocked.text()).includes("Signups this week"))
      throw Error("The password view grant did not open the native publication.");
    const report = await fetch(`${publishedUrl}/report`, {
      method: "POST",
      body: new URLSearchParams({ reason: "privacy", detail: "Owned native publication fixture" }),
    });
    if (!report.ok) throw Error("The actual native publication report was not accepted.");
    const reports = await readdir(join(root, "share", "reports"));
    if (reports.length !== 1 || reports[0] === undefined)
      throw Error("The owned report was not stored once.");
    const storedReport: unknown = JSON.parse(
      await readFile(join(root, "share", "reports", reports[0]), "utf8"),
    );
    if (
      typeof storedReport !== "object" ||
      storedReport === null ||
      Object.keys(storedReport).sort().join(",") !== "createdAt,detail,reason,shareId"
    )
      throw Error("The stored report carried unexpected reporter fields.");
    await writeFile(
      join(artifacts, "native-update-checkpoint.json"),
      JSON.stringify(
        {
          sameIDAndURL: true,
          nativePasswordUpdate: true,
          actualPassword401AndViewGrant: true,
          privateViewGrantHTTPOnlySameSite: true,
          reportStoredWithoutReporterAddress: true,
          revokeAcceptance: "not yet proven",
        },
        null,
        2,
      ),
    );
    await showPublicLinks("updated");
    await nativeInput("native-revoke", "click-described", "Revoke");
    await observeUntil("native-revoke-card", (snapshot) =>
      showsRevokeCard(snapshot.texts, ownService.publicUrl),
    );
    const revokeFiles = await readdir(join(root, "share", "shares"));
    if (revokeFiles.length !== 1 || revokeFiles[0] !== `${published.record.publicShareId}.json`)
      throw Error("The revoke scope does not contain exactly its single owned publication.");
    await writeFile(
      join(artifacts, "revoke-card-identity.json"),
      JSON.stringify(
        {
          exactRenderedURLPreRead:
            "unverified; scope guarded by the single independently inventoried owned publication",
          singleOwnedPublicationInventoried: true,
          visibleOwnedOrigin: true,
          exactPendingJournalAndHTTP410Required: true,
        },
        null,
        2,
      ),
    );
    // Only the owned fixture goes offline. The native owner must journal the
    // owed revoke before the service returns, retaining its secret for retry.
    ownService.stop();
    await nativeInput("native-confirm-revoke", "click-described", "Revoke link");
    await observeLinkNotice("native-offline-revoke", "This Mac keeps trying to revoke the link.");
    const pendingRevoke = Schema.decodeUnknownSync(
      Schema.Struct({
        publicShareId: Schema.String,
        serviceUrl: Schema.String,
        credentialRef: Schema.String,
      }),
    )(journalPayload("pending"));
    if (
      pendingRevoke.publicShareId !== String(published.record.publicShareId) ||
      pendingRevoke.serviceUrl !== ownService.publicUrl ||
      pendingRevoke.credentialRef !== publishedCredentialRef
    )
      throw Error("The offline revoke intent does not bind the exact owned publication.");
    if (!(await ownerSecretStore.has(publishedCredentialRef)))
      throw Error("The offline revoke discarded the credential needed to retry.");
    const restored = startShareService({
      ...shareConfig.config,
      port: Number(new URL(ownService.publicUrl).port),
      usercontentPort: Number(new URL(ownService.usercontentUrl).port),
      publicOrigin: ownService.publicUrl,
      usercontentOrigin: ownService.usercontentUrl,
    });
    shareService = restored;
    if (
      restored.publicUrl !== ownService.publicUrl ||
      restored.usercontentUrl !== ownService.usercontentUrl
    )
      throw Error("The restored owned service changed its origins.");
    const stillLive = await fetch(publishedUrl, { headers: { cookie } });
    if (!stillLive.ok) throw Error("The offline revoke was falsely reported as already settled.");
    // Listings use the production one-minute retry throttle. Wait for that
    // real interval, then reopen the real Share panel rather than bypass it.
    for (let second = 0; second < 61 && !controller.signal.aborted; second++) await pause(1000);
    if (controller.signal.aborted) throw Error("The offline retry was interrupted.");
    await showPublicLinks("retry");
    const publicationSecrets = ownerSecretStore;
    const publicationCredentialRef = publishedCredentialRef;
    await waitForProcessCleanup(
      async () => {
        if ((await fetch(publishedUrl, { headers: { cookie } })).status !== 410)
          throw Error("The production pending-revoke retry has not settled.");
        journalPayload("settled");
        if (await publicationSecrets.has(publicationCredentialRef))
          throw Error("The background revoke has not removed its scoped credential yet.");
      },
      { timeoutMs: 15_000 },
    );
    const gone = await fetch(publishedUrl, { headers: { cookie } });
    if (gone.status !== 410) throw Error("The natively revoked publication did not return 410.");

    ownerSecretCleanupVerified = true;
    await writeFile(
      join(artifacts, "native-publication-evidence.json"),
      JSON.stringify(
        {
          source: "normal packaged window",
          publicService: ownService.publicUrl,
          canvasId: String(published.record.canvasId),
          publicShareId: String(published.record.publicShareId),
          targetId: String(exportRecord.targetId),
          format: exportRecord.format,
          approvedExport: true,
          viewerHTTP: true,
          freshViewerBrowser: false,
          sameUrlUpdate: true,
          passwordViewGrant: true,
          reportPrivacy: true,
          nativeCopy: true,
          nativeRevoke410: true,
          scopedOwnerCredentialRemoved: true,
          pairedClient: "actual-packaged-gateway-pinned-TLS-signed-session-read-and-export-refusal",
          pairedSetup: "API-seeded owned device and Project scope; no native pairing UI",
          pairedBrowserClipboard: false,
          offlineRetry: "native-offline-revoke-and-listing-retry-passed",
        },
        null,
        2,
      ),
    );
    if (controller.signal.aborted) throw Error("Native window observation was interrupted.");
    verified = true;
  } finally {
    clearTimeout(timer);
    process.removeListener("SIGTERM", interrupted);
    process.removeListener("SIGINT", interrupted);
    pairedFixture?.connection.disconnect();
    if (shareService !== undefined) shareService.stop();
    if (app !== undefined && pid !== undefined && bundle !== undefined) {
      const ownPid = pid;
      const ownedApp = app;
      const ownedBundle = bundle;
      const ownedPort = port;
      await cleanupPackagedProcess({
        child: ownedApp.child,
        requestQuit: () =>
          runBoundedCommand(
            "/usr/bin/osascript",
            ["-e", createQuitAppleScript(ownedBundle)],
            process.env,
            3000,
          ).then(() => undefined),
        waitForExit: (_child, timeout) => exited(ownedApp.child, timeout),
        signalGroup: (group, signal) => {
          if (group !== ownPid) throw Error("Refusing an unowned process group.");
          try {
            process.kill(-group, signal);
          } catch (error) {
            if (!(
              typeof error === "object" &&
              error !== null &&
              "code" in error &&
              error.code === "ESRCH"
            ))
              throw error;
          }
        },
        waitForServerCleanup: async () => {
          if (ownedPort === undefined) return;
          await waitForProcessCleanup(
            async () => {
              const response = await fetch(`http://127.0.0.1:${ownedPort}/health`, {
                signal: AbortSignal.timeout(300),
              }).catch(() => undefined);
              if (response !== undefined) throw Error("The owned listener remains available.");
            },
            { timeoutMs: 3000 },
          );
        },
        assertNoProcesses: async () => {
          if (groupProcesses(ownPid).length !== 0) throw Error("Owned native processes remain.");
          if (watchdog !== undefined && !(await exited(watchdog, 2000)))
            throw Error("The finite native cleanup watchdog did not exit.");
        },
        gracefulTimeoutMs: 3000,
        forceTimeoutMs: 2000,
      });
      if (pairedFixture !== undefined) {
        const address = new URL(pairedFixture.origin);
        const probe = createServer();
        await new Promise<void>((resolve, reject) => {
          probe.once("error", reject);
          probe.listen(Number(address.port), address.hostname, resolve);
        });
        await new Promise<void>((resolve, reject) =>
          probe.close((error) => (error ? reject(error) : resolve())),
        );
      }
      cleanupVerified = true;
    }
    if (ownerSecretStore !== undefined && publishedCredentialRef === undefined) {
      // An upload can finish before its success notice is observed. Recover
      // only this fixture's journaled reference so a later UI failure cannot
      // strand an owned Keychain item when its scratch directory is removed.
      try {
        const connection = openReadOnlySqlite(join(root, "data", "octant.sqlite3"));
        try {
          const row = connection.all(
            "SELECT payload_json FROM event_journal WHERE event_name = 'canvas.public-share-published@1' ORDER BY global_sequence DESC LIMIT 1",
          )[0];
          if (row !== undefined) {
            const payload = Schema.decodeUnknownSync(
              Schema.Struct({ payload_json: Schema.String }),
            )(row);
            publishedCredentialRef = Schema.decodeUnknownSync(CanvasPublicSharePublished)(
              JSON.parse(payload.payload_json),
            ).credentialRef;
          }
        } finally {
          connection.close();
        }
      } catch {
        ownerSecretCleanupFailed = true;
      }
    }
    if (ownerSecretStore !== undefined && publishedCredentialRef !== undefined) {
      try {
        await ownerSecretStore.delete(publishedCredentialRef);
        if (await ownerSecretStore.has(publishedCredentialRef))
          throw Error("Owned credential remains.");
        ownerSecretCleanupVerified = true;
      } catch {
        ownerSecretCleanupFailed = true;
        await writeFile(
          join(artifacts, "owner-secret-cleanup.json"),
          JSON.stringify({ result: "unverified" }),
        );
      }
    }
    if (
      ownerSecretStore !== undefined &&
      bundle !== undefined &&
      (app === undefined || cleanupVerified)
    ) {
      try {
        const currentDataDirectory = await realpath(join(root, "data"));
        if (
          fixtureDataDirectory !== currentDataDirectory ||
          currentDataDirectory !== join(await realpath(root), "data") ||
          scratchHostScope !== deriveHostRuntimeHostId(currentDataDirectory)
        )
          throw Error("The unique scratch-host scope identity changed.");
        // This helper purges all namespaces inside one store scope. This
        // brand-new scratch scope contains exclusively our synthetic fixture;
        // provider identities and all legacy fallback attribution stay empty.
        const purge = makeKeychainCredentialPurgeStore(
          join(bundle, "Contents/Resources/native/octant-keychain-helper"),
          { storeScope: scratchHostScope, serviceFamily: "octant", timeoutMs: 5000 },
        );
        const before = await purge.purge({ dryRun: true, providerInstanceIds: [] });
        if (!before.dryRun) throw Error("The fixture cleanup inventory was not read-only.");
        if (before.matchedCount > 0) {
          const removed = await purge.purge({ dryRun: false, providerInstanceIds: [] });
          if (removed.dryRun || removed.failedCount !== 0)
            throw Error("Fixture credential cleanup failed.");
        }
        const after = await purge.purge({ dryRun: true, providerInstanceIds: [] });
        if (!after.dryRun || after.matchedCount !== 0) throw Error("Fixture credentials remain.");
        ownerSecretCleanupVerified = true;
        ownerSecretCleanupFailed = false;
        await writeFile(
          join(artifacts, "owner-secret-cleanup.json"),
          JSON.stringify(
            {
              result: "verified",
              scope: scratchHostScope,
              namespaces: "all within the independently verified unique fixture host scope",
              knownReferenceDeletedFirst: publishedCredentialRef !== undefined,
              fixtureScopedMatchesBefore: before.matchedCount,
              fixtureScopedMatchesAfter: 0,
              legacyFallback: false,
              appJoinedBeforeCleanup: true,
            },
            null,
            2,
          ),
        );
      } catch {
        ownerSecretCleanupFailed = true;
        await writeFile(
          join(artifacts, "owner-secret-cleanup.json"),
          JSON.stringify({ result: "unverified" }),
        );
      }
    }
    if (shareService !== undefined) {
      const ownService = shareService;
      await waitForProcessCleanup(
        async () => {
          for (const origin of [ownService.publicUrl, ownService.usercontentUrl]) {
            const response = await fetch(origin, { signal: AbortSignal.timeout(300) }).catch(
              () => undefined,
            );
            if (response !== undefined)
              throw Error("An owned share fixture listener remains available.");
          }
        },
        { timeoutMs: 3000 },
      );
    }
    await rm(root, { recursive: true, force: true });
    if (bundle !== undefined && bundle.startsWith(join(tmpdir(), "octant-packaged-app.")))
      await rm(dirname(bundle), { recursive: true, force: true });
  }
  if (controller.signal.aborted || !verified || !cleanupVerified)
    throw Error("Native window proof or cleanup is incomplete.");
  if (
    ownerSecretCleanupFailed ||
    (publishedCredentialRef !== undefined && !ownerSecretCleanupVerified)
  )
    throw Error("The owned publication credential cleanup could not be verified.");
  await writeFile(
    join(artifacts, "native-window-evidence.json"),
    JSON.stringify(
      {
        stage: "packaged-primary-window",
        result: "observed",
        processId: pid,
        watchdogProcessId: watchdog?.pid,
        port,
        nativeInput:
          "WindowServer/Vision, named accessibility controls and guarded CoreGraphics events",
        testHead: process.env.GITHUB_SHA,
        nativeSetupSkip: true,
        nativeSettings: true,
        seededCanvasRendered: true,
        publicLinkSettingsObserved: true,
        nativeServiceConfiguration: "native journal-confirmed",
        configurationPublishedNothing: true,
        nativeCanvasTab: true,
        nativeExportPanel: true,
        nativeOwnedPublishCard: true,
        productionDebuggingUnchanged: true,
        cleanup: "verified",
        publishAcceptance: "native-publish-update-revoke-passed",
        pairedAcceptance:
          "actual pinned-TLS signed session read/export refusal; API-seeded pairing setup; browser clipboard not claimed",
        personalAccount: false,
      },
      null,
      2,
    ),
  );
}

if (import.meta.main) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Packaged native smoke failed.");
    process.exitCode = 1;
  });
}
