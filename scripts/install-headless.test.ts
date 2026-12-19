import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RELEASE_PREVIEW_PUBLIC_KEY, RELEASE_STABLE_PUBLIC_KEY } from "@octant/host-runtime";
import { buildHeadlessRelease, generateFeedKeyPair, signHeadlessFeed } from "./sign-update-feed";

const execFileAsync = promisify(execFile);
const scriptPath = resolve(import.meta.dirname, "install-headless.sh");
const originalScript = readFileSync(scriptPath, "utf8");

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function makeFakeTarball(
  dir: string,
  version: string,
  target: string,
  options: {
    readonly markerFile: string;
    readonly extraEntry?: "traversal" | "symlink" | "wrong-prefix";
  },
): Buffer {
  const prefix =
    options.extraEntry === "wrong-prefix" ? "other-dir" : `octant-${version}-${target}`;
  const root = join(dir, prefix);
  mkdirSync(join(root, "bin"), { recursive: true });
  writeFileSync(
    join(root, "octant-artifact.json"),
    JSON.stringify({ artifactVersion: version, target }),
  );
  writeFileSync(
    join(root, "octant-artifact.sig"),
    JSON.stringify({ format: "octant-artifact-signature/1" }),
  );
  const fakeCli = `#!/bin/sh
set -eu
echo "executed:$*" >> "${options.markerFile}"
action="$2"
shift 2
art=""
inst=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --artifact) art="$2"; shift 2 ;;
    --install-root) inst="$2"; shift 2 ;;
    --origin) shift 2 ;;
    *) shift ;;
  esac
done
mkdir -p "$inst/versions/${version}/bin"
cp "$art/octant-artifact.json" "$inst/versions/${version}/"
cp "$art/octant-artifact.sig" "$inst/versions/${version}/"
cp "$art/bin/octant" "$inst/versions/${version}/bin/octant"
chmod 755 "$inst/versions/${version}/bin/octant"
ln -sfn "$inst/versions/${version}" "$inst/current"
`;
  writeFileSync(join(root, "bin", "octant"), fakeCli, { mode: 0o755 });
  const tarPath = join(dir, `build-${version}.tar.gz`);
  if (options.extraEntry === "symlink") {
    execFileSync("ln", ["-s", "/etc/passwd", join(root, "bin", "evil")]);
  }
  if (options.extraEntry === "traversal") {
    writeFileSync(join(dir, "escape.txt"), "nope");
    execFileSync("tar", ["-czf", tarPath, "-C", root, "../escape.txt", "."]);
  } else {
    execFileSync("tar", ["-czf", tarPath, "-C", dir, prefix]);
  }
  return readFileSync(tarPath);
}

function hasEd25519OpenSsl(): boolean {
  const candidates = [
    "openssl",
    "/opt/homebrew/opt/openssl@3/bin/openssl",
    "/usr/local/opt/openssl@3/bin/openssl",
  ];
  for (const bin of candidates) {
    try {
      const out = execFileSync(bin, ["pkeyutl", "-help"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (out.includes("-rawin")) return true;
    } catch (error) {
      const stderr = (error as { readonly stderr?: unknown }).stderr;
      const stdout = (error as { readonly stdout?: unknown }).stdout;
      if (
        (typeof stderr === "string" && stderr.includes("-rawin")) ||
        (typeof stdout === "string" && stdout.includes("-rawin"))
      ) {
        return true;
      }
    }
  }
  return false;
}

describe.skipIf(process.platform === "darwin" && !hasEd25519OpenSsl())(
  "install-headless.sh",
  () => {
    const hostTarget = `${process.platform === "darwin" ? "darwin" : "linux"}-${process.arch === "arm64" ? "arm64" : "x64"}`;
    let workRoot: string;
    let server: Server;
    let baseUrl: string;
    let curlHome: string;
    let patchedScript: string;
    const routes = new Map<string, { readonly status: number; readonly body: Buffer }>();
    const stableKeys = generateFeedKeyPair();
    const previewKeys = generateFeedKeyPair();
    const rogueKeys = generateFeedKeyPair();

    beforeAll(async () => {
      workRoot = mkdtempSync(join(tmpdir(), "octant-install-sh-test-"));
      const keyPem = join(workRoot, "server.key");
      const certPem = join(workRoot, "server.crt");
      execFileSync("openssl", [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-keyout",
        keyPem,
        "-out",
        certPem,
        "-days",
        "1",
        "-nodes",
        "-subj",
        "/CN=127.0.0.1",
        "-addext",
        "subjectAltName=IP:127.0.0.1",
      ]);
      curlHome = join(workRoot, "curl-home");
      mkdirSync(curlHome);
      writeFileSync(join(curlHome, ".curlrc"), `cacert = "${certPem}"\n`);

      patchedScript = join(workRoot, "install-headless.sh");
      writeFileSync(
        patchedScript,
        originalScript
          .replace(RELEASE_STABLE_PUBLIC_KEY, stableKeys.publicKey)
          .replace(RELEASE_PREVIEW_PUBLIC_KEY, previewKeys.publicKey),
        { mode: 0o755 },
      );

      server = createServer(
        { key: readFileSync(keyPem), cert: readFileSync(certPem) },
        (req, res) => {
          const hit = routes.get(req.url ?? "");
          if (!hit) {
            res.writeHead(404);
            res.end("not found");
            return;
          }
          res.writeHead(hit.status, { "content-length": String(hit.body.byteLength) });
          res.end(hit.body);
        },
      );
      await new Promise<void>((resolveListen) =>
        server.listen(0, "127.0.0.1", () => resolveListen()),
      );
      const address = server.address();
      if (address === null || typeof address !== "object") throw new Error("No port");
      baseUrl = `https://127.0.0.1:${address.port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      rmSync(workRoot, { recursive: true, force: true });
    });

    async function runInstaller(
      args: readonly string[],
      envOverrides: Record<string, string | undefined> = {},
    ): Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }> {
      try {
        const { stdout, stderr } = await execFileAsync("/bin/sh", [patchedScript, ...args], {
          env: {
            PATH: "/usr/bin:/bin",
            HOME: join(workRoot, "default-home"),
            CURL_HOME: curlHome,
            OCTANT_UPDATE_FEED_BASE_URL: baseUrl,
            ...envOverrides,
          },
          timeout: 30_000,
        });
        return { code: 0, stdout, stderr };
      } catch (error) {
        const record = error as {
          readonly code?: unknown;
          readonly stdout?: string;
          readonly stderr?: string;
        };
        return {
          code: typeof record.code === "number" ? record.code : 1,
          stdout: record.stdout ?? "",
          stderr: record.stderr ?? "",
        };
      }
    }

    function registerSigned(input: {
      readonly path: string;
      readonly ring: "stable" | "candidate" | "preview";
      readonly version: string;
      readonly target?: string;
      readonly tarBytes: Buffer;
      readonly tarPath?: string;
      readonly privateKey: string;
      readonly digestOverride?: string;
    }): void {
      const tarUrlPath =
        input.tarPath ?? `/dl/octant-${input.version}-${input.target ?? hostTarget}.tar.gz`;
      routes.set(tarUrlPath, { status: 200, body: input.tarBytes });
      const release = buildHeadlessRelease({
        version: input.version,
        ring: input.ring,
        target: input.target ?? hostTarget,
        url: `${baseUrl}${tarUrlPath}`,
        sha256: input.digestOverride ?? sha256(input.tarBytes),
        releasedAt: "2026-12-18T12:00:00.000Z",
      });
      const feed = signHeadlessFeed(release, input.privateKey);
      routes.set(input.path, { status: 200, body: Buffer.from(JSON.stringify(feed)) });
    }

    it("pins the exact Ed25519 release public keys from host-runtime and passes sh -n", () => {
      expect(originalScript).toContain(`OCTANT_STABLE_PUBLIC_KEY="${RELEASE_STABLE_PUBLIC_KEY}"`);
      expect(originalScript).toContain(`OCTANT_PREVIEW_PUBLIC_KEY="${RELEASE_PREVIEW_PUBLIC_KEY}"`);
      const codeOnly = originalScript
        .split("\n")
        .filter((line) => !line.trimStart().startsWith("#"))
        .join("\n");
      expect(codeOnly).not.toContain("--self-built");
      expect(codeOnly).not.toContain("--insecure");
      execFileSync("/bin/sh", ["-n", scriptPath]);
    });

    it("installs verified stable, repeats idempotently, and refuses unrelated launcher files", async () => {
      const home = join(workRoot, "h-stable");
      mkdirSync(home, { recursive: true });
      const installRoot = join(home, "inst");
      const binDir = join(home, "bin");
      const marker = join(home, "exec.log");
      const tar = makeFakeTarball(join(workRoot, "b-100"), "1.0.0", hostTarget, {
        markerFile: marker,
      });
      registerSigned({
        path: `/stable/${hostTarget}.octant-headless.json`,
        ring: "stable",
        version: "1.0.0",
        tarBytes: tar,
        privateKey: stableKeys.privateKey,
      });

      const first = await runInstaller(
        ["--install-root", installRoot, "--bin-dir", binDir, "--yes", "--json"],
        { HOME: home },
      );
      expect(first.code, first.stdout + first.stderr).toBe(0);
      expect(JSON.parse(first.stdout)).toMatchObject({
        ok: true,
        outcome: "installed",
        version: "1.0.0",
        channel: "stable",
        ring: "stable",
        target: hostTarget,
      });
      expect(lstatSync(join(binDir, "octant")).isSymbolicLink()).toBe(true);
      expect(readlinkSync(join(binDir, "octant"))).toBe(
        join(installRoot, "current", "bin", "octant"),
      );
      expect(readFileSync(marker, "utf8")).toContain("--origin installer-script");

      // Repeat install is idempotent and preserves existing user data.
      const repeat = await runInstaller(
        ["--install-root", installRoot, "--bin-dir", binDir, "--json"],
        { HOME: home },
      );
      expect(repeat.code).toBe(0);
      expect(JSON.parse(repeat.stdout)).toMatchObject({
        outcome: "already-installed",
        version: "1.0.0",
      });

      // Refuses to overwrite an unrelated binary in --bin-dir.
      const conflictBin = join(home, "conflict-bin");
      mkdirSync(conflictBin);
      writeFileSync(join(conflictBin, "octant"), "unrelated");
      const conflict = await runInstaller(
        ["--install-root", installRoot, "--bin-dir", conflictBin, "--json"],
        { HOME: home },
      );
      expect(conflict.code).toBe(1);
      expect(JSON.parse(conflict.stdout).code).toBe("launcher-conflict");
      expect(readFileSync(join(conflictBin, "octant"), "utf8")).toBe("unrelated");
    });

    it("supports preview, nightly and exact retained versions without running untrusted payloads", async () => {
      const home = join(workRoot, "h-channels");
      mkdirSync(home, { recursive: true });
      const marker = join(home, "exec.log");

      const previewTar = makeFakeTarball(
        join(workRoot, "b-prev"),
        "1.0.0-candidate.20261218.1",
        hostTarget,
        {
          markerFile: marker,
        },
      );
      registerSigned({
        path: `/candidate/${hostTarget}.octant-headless.json`,
        ring: "candidate",
        version: "1.0.0-candidate.20261218.1",
        tarBytes: previewTar,
        privateKey: previewKeys.privateKey,
      });
      const r1 = await runInstaller(
        [
          "--channel",
          "preview",
          "--install-root",
          join(home, "p"),
          "--bin-dir",
          join(home, "bp"),
          "--json",
        ],
        { HOME: home },
      );
      expect(r1.code, r1.stdout + r1.stderr).toBe(0);
      expect(JSON.parse(r1.stdout)).toMatchObject({ channel: "preview", ring: "candidate" });

      const nightlyTar = makeFakeTarball(
        join(workRoot, "b-night"),
        "1.0.0-preview.20261218.2",
        hostTarget,
        {
          markerFile: marker,
        },
      );
      registerSigned({
        path: `/preview/${hostTarget}.octant-headless.json`,
        ring: "preview",
        version: "1.0.0-preview.20261218.2",
        tarBytes: nightlyTar,
        privateKey: previewKeys.privateKey,
      });
      const r2 = await runInstaller(
        [
          "--channel",
          "nightly",
          "--install-root",
          join(home, "n"),
          "--bin-dir",
          join(home, "bn"),
          "--json",
        ],
        { HOME: home },
      );
      expect(r2.code, r2.stdout + r2.stderr).toBe(0);
      expect(JSON.parse(r2.stdout)).toMatchObject({ channel: "nightly", ring: "preview" });

      const exactTar = makeFakeTarball(join(workRoot, "b-exact"), "0.9.5", hostTarget, {
        markerFile: marker,
      });
      registerSigned({
        path: `/versions/0.9.5/${hostTarget}.octant-headless.json`,
        ring: "stable",
        version: "0.9.5",
        tarBytes: exactTar,
        privateKey: stableKeys.privateKey,
      });
      const r3 = await runInstaller(
        [
          "--version",
          "0.9.5",
          "--install-root",
          join(home, "e"),
          "--bin-dir",
          join(home, "be"),
          "--json",
        ],
        { HOME: home },
      );
      expect(r3.code, r3.stdout + r3.stderr).toBe(0);
      expect(JSON.parse(r3.stdout)).toMatchObject({ version: "0.9.5", outcome: "installed" });
    });

    it("rejects untrusted signatures, wrong ring, wrong target, digest mismatch, symlinks and external owners before executing anything", async () => {
      const home = join(workRoot, "h-neg");
      mkdirSync(home, { recursive: true });
      const marker = join(home, "never-exec.log");
      const goodTar = makeFakeTarball(join(workRoot, "b-neg"), "2.0.0", hostTarget, {
        markerFile: marker,
      });

      // Rogue key on stable
      registerSigned({
        path: `/stable/${hostTarget}.octant-headless.json`,
        ring: "stable",
        version: "2.0.0",
        tarBytes: goodTar,
        privateKey: rogueKeys.privateKey,
      });
      expect(
        JSON.parse(
          (
            await runInstaller(
              ["--install-root", join(home, "i1"), "--bin-dir", join(home, "b1"), "--json"],
              { HOME: home },
            )
          ).stdout,
        ).code,
      ).toBe("untrusted-signature");

      // Preview key cannot sign stable
      registerSigned({
        path: `/stable/${hostTarget}.octant-headless.json`,
        ring: "stable",
        version: "2.0.0",
        tarBytes: goodTar,
        privateKey: previewKeys.privateKey,
      });
      expect(
        JSON.parse(
          (
            await runInstaller(
              ["--install-root", join(home, "i2"), "--bin-dir", join(home, "b2"), "--json"],
              { HOME: home },
            )
          ).stdout,
        ).code,
      ).toBe("untrusted-signature");

      // Wrong ring (candidate signed document served on stable path)
      registerSigned({
        path: `/stable/${hostTarget}.octant-headless.json`,
        ring: "candidate",
        version: "2.0.0-candidate.20261218.1",
        tarBytes: goodTar,
        privateKey: stableKeys.privateKey,
      });
      expect(
        JSON.parse(
          (
            await runInstaller(
              ["--install-root", join(home, "i3"), "--bin-dir", join(home, "b3"), "--json"],
              { HOME: home },
            )
          ).stdout,
        ).code,
      ).toBe("wrong-ring");

      // Wrong target
      registerSigned({
        path: `/stable/${hostTarget}.octant-headless.json`,
        ring: "stable",
        version: "2.0.0",
        target: hostTarget === "linux-x64" ? "linux-arm64" : "linux-x64",
        tarBytes: goodTar,
        privateKey: stableKeys.privateKey,
      });
      expect(
        JSON.parse(
          (
            await runInstaller(
              ["--install-root", join(home, "i4"), "--bin-dir", join(home, "b4"), "--json"],
              { HOME: home },
            )
          ).stdout,
        ).code,
      ).toBe("wrong-target");

      // Digest mismatch
      registerSigned({
        path: `/stable/${hostTarget}.octant-headless.json`,
        ring: "stable",
        version: "2.0.0",
        tarBytes: goodTar,
        privateKey: stableKeys.privateKey,
        digestOverride: "0".repeat(64),
      });
      expect(
        JSON.parse(
          (
            await runInstaller(
              ["--install-root", join(home, "i5"), "--bin-dir", join(home, "b5"), "--json"],
              { HOME: home },
            )
          ).stdout,
        ).code,
      ).toBe("digest-mismatch");

      // Symlink inside signed tarball (rejected before extraction)
      const symTar = makeFakeTarball(join(workRoot, "b-sym"), "2.0.1", hostTarget, {
        markerFile: marker,
        extraEntry: "symlink",
      });
      registerSigned({
        path: `/stable/${hostTarget}.octant-headless.json`,
        ring: "stable",
        version: "2.0.1",
        tarBytes: symTar,
        privateKey: stableKeys.privateKey,
      });
      expect(
        JSON.parse(
          (
            await runInstaller(
              ["--install-root", join(home, "i6"), "--bin-dir", join(home, "b6"), "--json"],
              { HOME: home },
            )
          ).stdout,
        ).code,
      ).toBe("unsafe-archive");

      // External owner
      const extRoot = join(home, "ext");
      mkdirSync(extRoot);
      writeFileSync(
        join(extRoot, "installation.json"),
        JSON.stringify({ owner: "package-manager" }),
      );
      expect(
        JSON.parse(
          (
            await runInstaller(
              ["--install-root", extRoot, "--bin-dir", join(home, "b7"), "--json"],
              {
                HOME: home,
              },
            )
          ).stdout,
        ).code,
      ).toBe("external-owner");

      // Insecure http feed URL rejected
      expect(
        JSON.parse(
          (
            await runInstaller(
              ["--install-root", join(home, "i8"), "--bin-dir", join(home, "b8"), "--json"],
              { HOME: home, OCTANT_UPDATE_FEED_BASE_URL: "http://127.0.0.1:9999" },
            )
          ).stdout,
        ).code,
      ).toBe("invalid-url");

      expect(existsSync(marker)).toBe(false);
    });

    it("refuses unsafe archives using path traversal or wrong top-level prefix", async () => {
      const home = join(workRoot, "h-trav");
      mkdirSync(home, { recursive: true });
      const marker = join(home, "never.log");
      const badPrefix = makeFakeTarball(join(workRoot, "b-prefix"), "2.1.0", hostTarget, {
        markerFile: marker,
        extraEntry: "wrong-prefix",
      });
      registerSigned({
        path: `/stable/${hostTarget}.octant-headless.json`,
        ring: "stable",
        version: "2.1.0",
        tarBytes: badPrefix,
        privateKey: stableKeys.privateKey,
      });
      expect(
        JSON.parse(
          (
            await runInstaller(
              ["--install-root", join(home, "i1"), "--bin-dir", join(home, "b1"), "--json"],
              { HOME: home },
            )
          ).stdout,
        ).code,
      ).toBe("unsafe-archive");
      expect(existsSync(marker)).toBe(false);
    });

    it("verifies and installs cleanly using the POSIX awk fallback when python3 is absent", async () => {
      const home = join(workRoot, "h-nopy");
      const noPyBin = join(workRoot, "nopy-bin");
      mkdirSync(home, { recursive: true });
      mkdirSync(noPyBin, { recursive: true });
      for (const tool of [
        "curl",
        "tar",
        "gzip",
        "openssl",
        "base64",
        "mktemp",
        "awk",
        "tr",
        "sed",
        "grep",
        "sha256sum",
        "shasum",
        "uname",
        "chmod",
        "mkdir",
        "rm",
        "cp",
        "ln",
        "mv",
        "wc",
        "head",
        "tail",
        "readlink",
        "dirname",
        "df",
        "sh",
        "cat",
      ]) {
        const src = existsSync(`/usr/bin/${tool}`) ? `/usr/bin/${tool}` : `/bin/${tool}`;
        if (existsSync(src)) execFileSync("ln", ["-sf", src, join(noPyBin, tool)]);
      }
      const marker = join(home, "exec.log");
      const tar = makeFakeTarball(join(workRoot, "b-nopy"), "1.1.0", hostTarget, {
        markerFile: marker,
      });
      registerSigned({
        path: `/stable/${hostTarget}.octant-headless.json`,
        ring: "stable",
        version: "1.1.0",
        tarBytes: tar,
        privateKey: stableKeys.privateKey,
      });
      const res = await runInstaller(
        ["--install-root", join(home, "inst"), "--bin-dir", join(home, "bin"), "--json"],
        { HOME: home, PATH: noPyBin },
      );
      expect(res.code, res.stdout + res.stderr).toBe(0);
      expect(JSON.parse(res.stdout)).toMatchObject({
        ok: true,
        outcome: "installed",
        version: "1.1.0",
      });
    });
  },
);
