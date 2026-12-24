import { execFile } from "node:child_process";
import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";

import {
  createReleaseFeedVerifier,
  decodeHeadlessArtifactManifest,
  encodeHeadlessArtifactSignature,
  signHeadlessArtifactManifest,
} from "@octant/host-runtime";
import { rehearseUpgradeRecovery } from "./rehearse-headless-recovery";
import { installerPath } from "./headless-installer-tools";

const execFileAsync = promisify(execFile);
const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

interface ScenarioResult {
  readonly name: string;
  readonly status: "passed" | "failed" | "skipped";
  readonly mode: "native" | "simulated" | "maintainer";
  readonly detail: string;
}

function targetForHost(): "linux-x64" | "linux-arm64" | "darwin-arm64" {
  if (process.platform === "darwin" && process.arch === "arm64") return "darwin-arm64";
  if (process.platform === "linux" && process.arch === "arm64") return "linux-arm64";
  if (process.platform === "linux" && process.arch === "x64") return "linux-x64";
  throw new Error(`Unsupported rehearsal host ${process.platform}-${process.arch}`);
}

function makeSelfSignedCert(dir: string) {
  const keyPath = join(dir, "tls.key");
  const certPath = join(dir, "tls.crt");
  return execFileAsync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-days",
      "1",
      "-nodes",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1,DNS:localhost",
    ],
    { env: { PATH: installerPath } },
  ).then(() => ({ key: readFileSync(keyPath), cert: readFileSync(certPath), certPath }));
}

function canonicalReleaseJson(release: Readonly<Record<string, string>>): string {
  const ordered: Record<string, string> = {};
  for (const k of Object.keys(release).sort()) {
    const v = release[k];
    if (v !== undefined) ordered[k] = v;
  }
  return JSON.stringify(ordered);
}

function tarHeader(name: string, size: number, typeFlag: "0" | "5", mode: string): Buffer {
  const header = Buffer.alloc(512, 0);
  header.write(name, 0, Math.min(name.length, 100), "utf8");
  header.write(`${mode}\0`, 100, 8, "ascii");
  header.write("0000000\0", 108, 8, "ascii");
  header.write("0000000\0", 116, 8, "ascii");
  header.write(`${size.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
  header.write("00000000000\0", 136, 12, "ascii");
  header.write("        ", 148, 8, "ascii");
  header.write(typeFlag, 156, 1, "ascii");
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += header[i] ?? 0;
  header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
  return header;
}

interface FixtureBuild {
  readonly version: string;
  readonly target: string;
  readonly ring: "stable" | "candidate" | "preview";
  readonly storeVersion: number;
  readonly privateKey: KeyObject;
}

function makeFixtureFiles(input: FixtureBuild) {
  const [platform, arch] = input.target.split("-") as [string, string];
  const cliScript = Buffer.from(
    [
      "#!/bin/sh",
      "set -eu",
      'if [ "${1:-}" = "--version" ]; then',
      `  echo "octant ${input.version}"`,
      "  exit 0",
      "fi",
      'if [ "${1:-}" = "server" ] && { [ "${2:-}" = "install" ] || [ "${2:-}" = "upgrade" ]; }; then',
      '  action="$2"; shift 2; artifact=""; root=""; origin="cli-install"',
      '  while [ "$#" -gt 0 ]; do',
      '    case "$1" in',
      '      --artifact) artifact="$2"; shift 2 ;;',
      '      --install-root) root="$2"; shift 2 ;;',
      '      --origin) origin="$2"; shift 2 ;;',
      "      *) shift ;;",
      "    esac",
      "  done",
      '  mkdir -p "$root/versions" "$root"',
      // The installed CLI handles upgrades. Its own version is the one we must keep.
      '  version=$("$artifact/bin/octant" --version)',
      "  version=${version#octant }",
      '  case "$version" in 0.1.0|0.2.0) ;; *) exit 1 ;; esac',
      '  dest="$root/versions/$version"',
      '  [ ! -e "$dest" ] && cp -R "$artifact" "$dest" || exit 1',
      '  ln -sfn "$dest" "$root/current"',
      `  printf '{"schemaVersion":1,"owner":"self-managed","origin":"%s","ring":"${input.ring}","installedAt":"2026-12-18T12:00:00.000Z","updatedAt":"2026-12-18T12:00:00.000Z","lastHealthyVersion":"%s"}\\n' "$origin" "$version" > "$root/installation.json"`,
      '  chmod 600 "$root/installation.json"',
      `  echo "Octant $version \${action}ed."`,
      "  exit 0",
      "fi",
      'echo "unexpected args: $*" >&2; exit 1',
    ].join("\n"),
    "utf8",
  );
  const files: ReadonlyArray<{
    readonly rel: string;
    readonly role: string;
    readonly versioned: boolean;
    readonly data: Buffer;
    readonly mode: string;
  }> = [
    { rel: "bin/octant", role: "cli", versioned: true, data: cliScript, mode: "0000755" },
    {
      rel: "server/index.js",
      role: "server",
      versioned: true,
      data: Buffer.from(`// ${input.version}\n`),
      mode: "0000644",
    },
    {
      rel: "web/index.html",
      role: "web-assets",
      versioned: true,
      data: Buffer.from(`<html>${input.version}</html>`),
      mode: "0000644",
    },
    {
      rel: "native/addon.node",
      role: "native-module",
      versioned: false,
      data: Buffer.from("n"),
      mode: "0000644",
    },
    {
      rel: "migrations/001.sql",
      role: "migrations",
      versioned: false,
      data: Buffer.from("select 1;"),
      mode: "0000644",
    },
    {
      rel: "NOTICES.txt",
      role: "notices",
      versioned: false,
      data: Buffer.from("ok"),
      mode: "0000644",
    },
    {
      rel: "templates/octant.service",
      role: "service-template",
      versioned: false,
      data: Buffer.from("[Unit]\n"),
      mode: "0000644",
    },
    {
      rel: "runtime/bun",
      role: "runtime",
      versioned: false,
      data: Buffer.from("#!/bin/sh\n"),
      mode: "0000755",
    },
  ];
  const manifest = {
    schemaVersion: 1,
    product: "octant",
    artifactVersion: input.version,
    target: { platform, arch },
    wireVersion: "1",
    storeVersion: input.storeVersion,
    components: files.map((f) => ({
      path: f.rel,
      role: f.role,
      sha256: createHash("sha256").update(f.data).digest("hex"),
      byteLength: f.data.byteLength,
      ...(f.versioned ? { version: input.version } : {}),
    })),
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifest), "utf8");
  const sigBytes = Buffer.from(
    encodeHeadlessArtifactSignature(
      signHeadlessArtifactManifest(
        decodeHeadlessArtifactManifest(manifestBytes.toString("utf8")),
        input.ring,
        input.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
      ),
    ),
  );
  return [
    ...files,
    { rel: "octant-artifact.json", data: manifestBytes, mode: "0000644" },
    { rel: "octant-artifact.sig", data: sigBytes, mode: "0000644" },
  ];
}

function makeFixtureArtifact(
  input: FixtureBuild & { readonly baseUrl: string; readonly tamperTar?: boolean },
) {
  const prefix = `octant-${input.version}-${input.target}`;
  const blocks: Buffer[] = [tarHeader(`${prefix}/`, 0, "5", "0000755")];
  for (const d of ["bin", "server", "web", "native", "migrations", "templates", "runtime"]) {
    blocks.push(tarHeader(`${prefix}/${d}/`, 0, "5", "0000755"));
  }
  const add = (rel: string, data: Buffer, mode: string) => {
    blocks.push(tarHeader(`${prefix}/${rel}`, data.byteLength, "0", mode));
    blocks.push(data);
    const pad = (512 - (data.byteLength % 512)) % 512;
    if (pad > 0) blocks.push(Buffer.alloc(pad, 0));
  };
  for (const f of makeFixtureFiles(input)) add(f.rel, f.data, f.mode);
  blocks.push(Buffer.alloc(1024, 0));
  const tarBytes = gzipSync(Buffer.concat(blocks));
  const sha256 = createHash("sha256").update(tarBytes).digest("hex");
  const servedTar = input.tamperTar ? Buffer.concat([tarBytes, Buffer.from("tamper")]) : tarBytes;
  const release = {
    product: "octant",
    releasedAt: "2026-12-18T12:00:00.000Z",
    ring: input.ring,
    sha256,
    target: input.target,
    url: `${input.baseUrl}/artifacts/${prefix}.tar.gz`,
    version: input.version,
  };
  const listing = JSON.stringify({
    schemaVersion: 1,
    release,
    signature: sign(
      null,
      Buffer.from(canonicalReleaseJson(release), "utf8"),
      input.privateKey,
    ).toString("base64"),
  });
  return { servedTar, listing };
}

function fixtureKeys() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pubBase64 = publicKey.export({ type: "spki", format: "der" }).toString("base64");
  return { privateKey, pubBase64 };
}

function writeFixture(root: string, input: FixtureBuild) {
  const source = join(root, input.version);
  for (const file of makeFixtureFiles(input)) {
    const path = join(source, file.rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.data, { mode: parseInt(file.mode, 8) });
  }
  return source;
}

function scenarioChecks(results: ScenarioResult[]) {
  return async (
    name: string,
    detail: string,
    test: () => Promise<boolean>,
    mode: ScenarioResult["mode"] = "native",
  ) => {
    // Only emit fixed descriptions and verdicts, never raw installer output or file paths.
    const passed = await test().catch(() => false);
    results.push({
      name,
      status: passed ? "passed" : "failed",
      mode,
      detail: passed ? detail : `Expected ${detail}`,
    });
  };
}

async function main() {
  const outIdx = process.argv.indexOf("--out");
  const outPath = outIdx !== -1 ? process.argv[outIdx + 1] : undefined;
  const target = targetForHost();
  const expectedTarget = process.env.OCTANT_REHEARSAL_TARGET;
  if (expectedTarget !== undefined && target !== expectedTarget) {
    throw new Error(`Expected ${expectedTarget}, running on ${target}`);
  }
  const work = mkdtempSync(join(tmpdir(), "octant-rehearsal-"));
  const results: ScenarioResult[] = [];
  const offline = process.argv.includes("--offline-recovery");
  try {
    const { privateKey, pubBase64 } = fixtureKeys();
    const check = scenarioChecks(results);
    const verifier = createReleaseFeedVerifier({ stable: [pubBase64], candidate: [], preview: [] });
    for (const [name, detail] of [
      [
        "unhealthy-candidate",
        "0.1.0 ready after 0.2.0 failed, identity and journal intact without restore",
      ],
      [
        "unhealthy-after-migration",
        "0.1.0 ready after 0.2.0 failed, identity and journal restored",
      ],
      [
        "unusable-migration-backup",
        "0.2.0 stopped for recovery, migrated identity and journal intact",
      ],
    ] as const) {
      const root = join(work, name);
      await check(
        name,
        detail,
        async () => {
          await rehearseUpgradeRecovery({
            root,
            fault: name,
            verifier,
            writeArtifact: (version, storeVersion) =>
              writeFixture(root, { version, storeVersion, target, ring: "stable", privateKey }),
          });
          return true;
        },
        "simulated",
      );
    }
    if (!offline) await rehearseInstaller(work, target, results);
    const summary = {
      schemaVersion: 1,
      recordedAt: new Date().toISOString(),
      platform: process.platform,
      arch: process.arch,
      target,
      nativePackageEvidence: "unavailable",
      installer: offline
        ? "offline upgrade coordinator with signed fixtures"
        : "shell with signed fixture CLI and loopback HTTPS",
      passed: results.filter((r) => r.status === "passed").length,
      failed: results.filter((r) => r.status === "failed").length,
      skipped: results.filter((r) => r.status === "skipped").length,
      results,
    };
    const json = `${JSON.stringify(summary, null, 2)}\n`;
    if (outPath !== undefined) {
      mkdirSync(dirname(resolve(outPath)), { recursive: true });
      writeFileSync(resolve(outPath), json, "utf8");
    }
    process.stdout.write(json);
    if (summary.failed > 0) process.exitCode = 1;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function rehearseInstaller(work: string, target: string, results: ScenarioResult[]) {
  const check = scenarioChecks(results);
  const { privateKey, pubBase64 } = fixtureKeys();
  const roguePriv = generateKeyPairSync("ed25519").privateKey;
  let currentVersion = "0.1.0";
  type Fault = "offline-feed" | "offline-archive" | "signature" | "digest" | "space" | "owner";
  let fault: Fault | undefined;
  const requests: string[] = [];
  const tls = await makeSelfSignedCert(work);
  const server = createServer({ key: tls.key, cert: tls.cert }, (req, res) => {
    const url = req.url ?? "/";
    const listing = url === `/stable/${target}.octant-headless.json`;
    const archive = url === `/artifacts/octant-${currentVersion}-${target}.tar.gz`;
    requests.push(listing ? "feed" : archive ? "archive" : "unexpected");
    if (!listing && !archive) {
      res.writeHead(404).end();
      return;
    }
    if ((listing && fault === "offline-feed") || (archive && fault === "offline-archive")) {
      res.writeHead(503).end();
      return;
    }
    const active = makeFixtureArtifact({
      version: currentVersion,
      target,
      ring: "stable",
      storeVersion: 1,
      baseUrl,
      privateKey: fault === "signature" ? roguePriv : privateKey,
      tamperTar: fault === "digest",
    });
    res.writeHead(200, { "content-type": listing ? "application/json" : "application/gzip" });
    res.end(listing ? active.listing : active.servedTar);
  });
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const port = (server.address() as { readonly port: number }).port;
  const baseUrl = `https://127.0.0.1:${port}`;

  try {
    const installerSrc = readFileSync(join(REPO_ROOT, "scripts", "install-headless.sh"), "utf8");
    const patchedInstaller = installerSrc.replace(
      /OCTANT_STABLE_PUBLIC_KEY="[^"]+"/,
      `OCTANT_STABLE_PUBLIC_KEY="${pubBase64}"`,
    );
    const installerCopy = join(work, "install-headless.sh");
    writeFileSync(installerCopy, patchedInstaller, "utf8");
    chmodSync(installerCopy, 0o755);

    const home = join(work, "home");
    const installRoot = join(work, "install");
    const binDir = join(work, "bin");
    const dataDir = join(work, "data");
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const env = {
      HOME: home,
      TMPDIR: work,
      CURL_CA_BUNDLE: tls.certPath,
      OCTANT_UPDATE_FEED_BASE_URL: baseUrl,
      PATH: installerPath,
    };

    const lowSpace = join(work, "low-space");
    mkdirSync(lowSpace);
    writeFileSync(
      join(lowSpace, "df"),
      "#!/bin/sh\necho header\necho fixture 1024 1023 1 99% /\n",
      { mode: 0o700 },
    );
    const current = join(installRoot, "current");
    const marker = join(installRoot, "installation.json");
    const launcher = join(binDir, "octant");
    const sentinel = join(dataDir, "sentinel.txt");
    const versionDir = (version: string) => join(installRoot, "versions", version);
    const versionOf = async (path: string) =>
      (await execFileAsync(path, ["--version"], { env })).stdout.trim();

    // Check both the process exit and the single machine-readable result. An unrelated
    // failure (e.g. a missing verifier) must never count as an expected refusal.
    const run = async (expected: string, network: string, failure?: Fault) => {
      fault = failure;
      requests.length = 0;
      const args = [
        installerCopy,
        "--install-root",
        installRoot,
        "--bin-dir",
        binDir,
        "--data-dir",
        dataDir,
        "--channel",
        "stable",
        "--yes",
        "--json",
      ];
      const { exit, stdout } = await new Promise<{
        exit: number | string | undefined;
        stdout: string;
      }>((done) => {
        execFile(
          "/bin/sh",
          args,
          {
            env: failure === "space" ? { ...env, PATH: `${lowSpace}:${installerPath}` } : env,
          },
          (error, stdout) => done({ exit: error ? error.code : 0, stdout }),
        );
      });
      const reply: unknown = JSON.parse(stdout);
      if (!reply || typeof reply !== "object" || !("ok" in reply) || requests.join(",") !== network)
        return false;
      if (failure !== undefined) {
        return exit === 1 && reply.ok === false && "code" in reply && reply.code === expected;
      }
      return (
        exit === 0 &&
        reply.ok === true &&
        "outcome" in reply &&
        reply.outcome === expected &&
        "version" in reply &&
        reply.version === currentVersion &&
        "target" in reply &&
        reply.target === target
      );
    };
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    writeFileSync(sentinel, "keep-me");
    const intact = async (version: string) => {
      const record: unknown = JSON.parse(readFileSync(marker, "utf8"));
      return (
        readlinkSync(current) === versionDir(version) &&
        (await versionOf(launcher)) === `octant ${version}` &&
        !!record &&
        typeof record === "object" &&
        "lastHealthyVersion" in record &&
        record.lastHealthyVersion === version &&
        readFileSync(sentinel, "utf8") === "keep-me"
      );
    };

    // 1. A package manager owns this prefix. The installer must stop before any request.
    mkdirSync(installRoot, { recursive: true, mode: 0o700 });
    const external = JSON.stringify({
      schemaVersion: 1,
      owner: "package-manager",
      origin: "deb",
      installedAt: "2026-12-18T12:00:00.000Z",
      updatedAt: "2026-12-18T12:00:00.000Z",
    });
    writeFileSync(marker, external);
    await check(
      "refuse-external-package-manager-owner",
      "external-owner before feed fetch",
      async () =>
        (await run("external-owner", "", "owner")) &&
        readFileSync(marker, "utf8") === external &&
        !existsSync(current) &&
        !existsSync(launcher),
    );
    rmSync(marker, { force: true });

    for (const [failure, code, network] of [
      ["signature", "untrusted-signature", "feed"],
      ["digest", "digest-mismatch", "feed,archive"],
    ] as const) {
      await check(
        `fresh-install-reject-${failure}`,
        `${code} before installation`,
        async () =>
          (await run(code, network, failure)) &&
          !existsSync(current) &&
          !existsSync(marker) &&
          !existsSync(launcher) &&
          !existsSync(versionDir("0.1.0")),
      );
    }

    // 2. A first install followed by the same release must fetch only one archive.
    await check(
      "fresh-install-no-bun-node",
      "Install 0.1.0 from the signed local feed",
      async () => (await run("installed", "feed,archive")) && (await intact("0.1.0")),
    );
    const initial = existsSync(marker) ? readFileSync(marker, "utf8") : undefined;
    const preserved = async () =>
      (await intact("0.1.0")) &&
      readFileSync(marker, "utf8") === initial &&
      !existsSync(versionDir("0.2.0"));
    await check(
      "idempotent-repeat-install",
      "Repeat 0.1.0 without downloading the archive again",
      async () => (await run("already-installed", "feed")) && (await preserved()),
    );

    // 3. Exercise all refusals against the same working installation, then retry.
    currentVersion = "0.2.0";
    for (const [name, failure, code, network] of [
      ["reject-low-space", "space", "insufficient-space", ""],
      ["unavailable-feed", "offline-feed", "release-not-found", "feed"],
      ["reject-untrusted-signature", "signature", "untrusted-signature", "feed"],
      ["unavailable-archive", "offline-archive", "download-failed", "feed,archive"],
      ["reject-digest-mismatch", "digest", "digest-mismatch", "feed,archive"],
    ] as const) {
      await check(
        name,
        `${code} with 0.1.0 intact and no 0.2.0 installation`,
        async () => (await run(code, network, failure)) && (await preserved()),
        failure === "space" ? "simulated" : "native",
      );
    }

    // 4. Check the switch, both executable versions and the exact data contents.
    await check(
      "upgrade-and-preserve-data",
      "Retry 0.1.0 to 0.2.0 and retain 0.1.0",
      async () =>
        (await run("upgraded", "feed,archive")) &&
        (await intact("0.2.0")) &&
        (await versionOf(join(versionDir("0.1.0"), "bin/octant"))) === "octant 0.1.0",
    );

    // 5. Record cold reboot & real phone pairing as out-of-band maintainer smokes.
    results.push({
      name: "cold-reboot-persistence",
      status: "skipped",
      mode: "maintainer",
      detail: "Requires a rebootable systemd Linux host (recorded in maintainer live smokes).",
    });
    results.push({
      name: "real-phone-pairing-and-live-release-feed",
      status: "skipped",
      mode: "maintainer",
      detail: "Requires a published signed release and physical iOS/Android device.",
    });
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
}

await main();
