import { execFile } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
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

const execFileAsync = promisify(execFile);
const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

interface ScenarioResult {
  readonly name: string;
  readonly status: "passed" | "failed" | "skipped";
  readonly mode: "native" | "simulated";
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
  return execFileAsync("openssl", [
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
  ]).then(() => ({ key: readFileSync(keyPath), cert: readFileSync(certPath), certPath }));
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

function makeFixtureArtifact(input: {
  readonly version: string;
  readonly target: string;
  readonly ring: "stable" | "candidate" | "preview";
  readonly storeVersion: number;
  readonly baseUrl: string;
  readonly privateKeyPem: string;
  readonly tamperTar?: boolean;
}) {
  const [platform, arch] = input.target.split("-") as [string, string];
  const prefix = `octant-${input.version}-${input.target}`;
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
      `  dest="$root/versions/${input.version}"`,
      '  if [ "$action" = "install" ] && [ -e "$dest" ]; then echo "already installed" >&2; exit 1; fi',
      '  rm -rf "$dest" && cp -R "$artifact" "$dest"',
      '  ln -sfn "$dest" "$root/current"',
      `  printf '{"schemaVersion":1,"owner":"self-managed","origin":"%s","ring":"${input.ring}","installedAt":"2026-12-18T12:00:00.000Z","updatedAt":"2026-12-18T12:00:00.000Z","lastHealthyVersion":"${input.version}"}\\n' "$origin" > "$root/installation.json"`,
      '  chmod 600 "$root/installation.json"',
      `  echo "Octant ${input.version} \${action}ed."`,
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
    JSON.stringify({
      schemaVersion: 1,
      ring: input.ring,
      signature: sign(null, manifestBytes, input.privateKeyPem).toString("base64"),
    }),
    "utf8",
  );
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
  for (const f of files) add(f.rel, f.data, f.mode);
  add("octant-artifact.json", manifestBytes, "0000644");
  add("octant-artifact.sig", sigBytes, "0000644");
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
      input.privateKeyPem,
    ).toString("base64"),
  });
  return { servedTar, listing, prefix };
}

async function main() {
  const outIdx = process.argv.indexOf("--out");
  const outPath = outIdx !== -1 ? process.argv[outIdx + 1] : undefined;
  const target = targetForHost();
  const work = mkdtempSync(join(tmpdir(), "octant-rehearsal-"));
  const results: ScenarioResult[] = [];
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pubBase64 = publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const privPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const roguePriv = generateKeyPairSync("ed25519")
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();

  let currentVersion = "0.1.0";
  let serveBadSig = false;
  let serveBadDigest = false;
  const tls = await makeSelfSignedCert(work);
  const server = createServer({ key: tls.key, cert: tls.cert }, (req, res) => {
    const url = req.url ?? "/";
    const port = (server.address() as { readonly port: number }).port;
    const baseUrl = `https://127.0.0.1:${port}`;
    const v1 = makeFixtureArtifact({
      version: "0.1.0",
      target,
      ring: "stable",
      storeVersion: 1,
      baseUrl,
      privateKeyPem: serveBadSig ? roguePriv : privPem,
      tamperTar: serveBadDigest,
    });
    const v2 = makeFixtureArtifact({
      version: "0.2.0",
      target,
      ring: "stable",
      storeVersion: 1,
      baseUrl,
      privateKeyPem: serveBadSig ? roguePriv : privPem,
      tamperTar: serveBadDigest,
    });
    const active = currentVersion === "0.2.0" ? v2 : v1;
    if (url === `/stable/${target}.octant-headless.json`) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(active.listing);
      return;
    }
    if (url === `/artifacts/${v1.prefix}.tar.gz`) {
      res.writeHead(200, { "content-type": "application/gzip" });
      res.end(v1.servedTar);
      return;
    }
    if (url === `/artifacts/${v2.prefix}.tar.gz`) {
      res.writeHead(200, { "content-type": "application/gzip" });
      res.end(v2.servedTar);
      return;
    }
    res.writeHead(404);
    res.end("not found");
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
      ...process.env,
      HOME: home,
      CURL_CA_BUNDLE: tls.certPath,
      OCTANT_UPDATE_FEED_BASE_URL: baseUrl,
      PATH: "/usr/bin:/bin",
    };

    const run = async (args: readonly string[]) =>
      execFileAsync(
        "/bin/sh",
        [
          installerCopy,
          "--install-root",
          installRoot,
          "--bin-dir",
          binDir,
          "--data-dir",
          dataDir,
          ...args,
        ],
        { env },
      );

    // 1. Fresh install 0.1.0 with minimal PATH (no bun/node required).
    await run(["--channel", "stable", "--yes"]);
    const ver1 = (
      await execFileAsync(join(binDir, "octant"), ["--version"], { env })
    ).stdout.trim();
    results.push({
      name: "fresh-install-no-bun-node",
      status: ver1 === "octant 0.1.0" ? "passed" : "failed",
      mode: "native",
      detail: `installed version output: ${ver1}`,
    });

    // 2. Idempotent repeat install of 0.1.0.
    await run(["--channel", "stable", "--yes"]);
    results.push({
      name: "idempotent-repeat-install",
      status: readlinkSync(join(installRoot, "current")).endsWith("0.1.0") ? "passed" : "failed",
      mode: "native",
      detail: "repeat install succeeded without corrupting current symlink",
    });

    // 3. Upgrade 0.1.0 -> 0.2.0 preserving data sentinel.
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dataDir, "sentinel.txt"), "keep-me");
    currentVersion = "0.2.0";
    await run(["--channel", "stable", "--yes"]);
    const ver2 = (
      await execFileAsync(join(binDir, "octant"), ["--version"], { env })
    ).stdout.trim();
    const sentinelOk = existsSync(join(dataDir, "sentinel.txt"));
    results.push({
      name: "upgrade-and-preserve-data",
      status: ver2 === "octant 0.2.0" && sentinelOk ? "passed" : "failed",
      mode: "native",
      detail: `version=${ver2}, dataPreserved=${sentinelOk}`,
    });

    // 4. Reject untrusted signature without changing current.
    serveBadSig = true;
    const badSigRoot = join(work, "install-badsig");
    let badSigRejected = false;
    try {
      await execFileAsync(
        "/bin/sh",
        [
          installerCopy,
          "--install-root",
          badSigRoot,
          "--bin-dir",
          join(work, "bin-badsig"),
          "--yes",
        ],
        { env },
      );
    } catch {
      badSigRejected = !existsSync(join(badSigRoot, "current"));
    }
    serveBadSig = false;
    results.push({
      name: "reject-untrusted-signature",
      status: badSigRejected ? "passed" : "failed",
      mode: "native",
      detail: badSigRejected ? "refused untrusted Ed25519 signature" : "did not refuse",
    });

    // 5. Reject tampered digest without changing current.
    serveBadDigest = true;
    const badDigRoot = join(work, "install-baddig");
    let badDigRejected = false;
    try {
      await execFileAsync(
        "/bin/sh",
        [
          installerCopy,
          "--install-root",
          badDigRoot,
          "--bin-dir",
          join(work, "bin-baddig"),
          "--yes",
        ],
        { env },
      );
    } catch {
      badDigRejected = !existsSync(join(badDigRoot, "current"));
    }
    serveBadDigest = false;
    results.push({
      name: "reject-digest-mismatch",
      status: badDigRejected ? "passed" : "failed",
      mode: "native",
      detail: badDigRejected ? "refused tampered tarball digest" : "did not refuse",
    });

    // 6. Refuse externally managed owner (package-manager).
    const extRoot = join(work, "install-ext");
    mkdirSync(extRoot, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(extRoot, "installation.json"),
      JSON.stringify({
        schemaVersion: 1,
        owner: "package-manager",
        origin: "deb",
        installedAt: "2026-12-18T12:00:00.000Z",
        updatedAt: "2026-12-18T12:00:00.000Z",
      }),
    );
    let extRefused = false;
    try {
      await execFileAsync(
        "/bin/sh",
        [installerCopy, "--install-root", extRoot, "--bin-dir", join(work, "bin-ext"), "--yes"],
        { env },
      );
    } catch {
      extRefused = !existsSync(join(extRoot, "current"));
    }
    results.push({
      name: "refuse-external-package-manager-owner",
      status: extRefused ? "passed" : "failed",
      mode: "native",
      detail: extRefused ? "refused modifying package-manager install" : "did not refuse",
    });

    // 7. Record cold reboot & real phone pairing as out-of-band maintainer smokes.
    results.push({
      name: "cold-reboot-persistence",
      status: "skipped",
      mode: "simulated",
      detail: "Requires a rebootable systemd Linux host (recorded in maintainer live smokes).",
    });
    results.push({
      name: "real-phone-pairing-and-live-release-feed",
      status: "skipped",
      mode: "simulated",
      detail: "Requires a published signed release and physical iOS/Android device.",
    });

    const summary = {
      schemaVersion: 1,
      recordedAt: new Date().toISOString(),
      platform: process.platform,
      arch: process.arch,
      target,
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
    await new Promise<void>((done) => server.close(() => done()));
    rmSync(work, { recursive: true, force: true });
  }
}

await main();
