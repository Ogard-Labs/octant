import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildHeadlessArtifact } from "./package-headless";
import { buildHeadlessDeb, debianVersionFromOctant } from "./package-headless-deb";
import { signHeadlessArtifactTarball } from "./sign-headless-artifact";
import { generateFeedKeyPair } from "./sign-update-feed";

const hasDpkgDeb = existsSync("/usr/bin/dpkg-deb");
const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

async function makeFixtureTarball(dir: string, version: string, arch: "x64" | "arm64") {
  const src = join(dir, "src");
  mkdirSync(src, { recursive: true });
  const write = (name: string, body: string) => {
    const p = join(src, name);
    writeFileSync(p, body);
    return p;
  };
  return await buildHeadlessArtifact({
    version,
    target: { platform: "linux", arch },
    wireVersion: "1",
    storeVersion: 7,
    outputDirectory: join(dir, "out"),
    components: [
      { role: "cli", path: "bin/octant", source: write("octant", "#!/bin/sh\necho ok\n") },
      { role: "server", path: "lib/server/main.mjs", source: write("main.mjs", "// s\n") },
      { role: "web-assets", path: "share/web/index.html", source: write("index.html", "<html/>") },
      { role: "native-module", path: "lib/native/a.node", source: write("a.node", "n") },
      { role: "migrations", path: "share/migrations.json", source: write("m.json", "{}") },
      { role: "notices", path: "share/NOTICES.txt", source: write("n.txt", "ok") },
      {
        role: "service-template",
        path: "share/service/octant.service.template",
        source: write("u", "[Unit]\n"),
      },
      { role: "runtime", path: "lib/runtime/bun", source: write("bun", "#!/bin/sh\n") },
    ],
  });
}

describe("package-headless-deb and container Dockerfile invariants", () => {
  it("normalizes prerelease versions with ~ so dpkg orders them before stable", () => {
    expect(debianVersionFromOctant("0.2.0")).toBe("0.2.0");
    expect(debianVersionFromOctant("0.2.0-preview.20261218.1")).toBe("0.2.0~preview.20261218.1");
    expect(debianVersionFromOctant("0.2.0-candidate.20261218.1")).toBe(
      "0.2.0~candidate.20261218.1",
    );
    expect(() => debianVersionFromOctant("not-a-version")).toThrow();
  });

  it.skipIf(!hasDpkgDeb)(
    "builds a valid package-manager-owned .deb from a signed tarball and rejects wrong arch or unsigned input",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "octant-deb-test-"));
      tempDirs.push(dir);
      const keys = generateFeedKeyPair();
      const trusted = { stable: [], candidate: [], preview: [keys.publicKey] };
      const built = await makeFixtureTarball(dir, "0.2.0-preview.20261218.1", "x64");
      const signedPath = join(dir, "signed.tar.gz");
      const signed = await signHeadlessArtifactTarball({
        tarball: built.tarPath,
        out: signedPath,
        ring: "preview",
        privateKeyBase64: keys.privateKey,
        trustedKeys: trusted,
      });
      expect(signed.status).toBe("signed");

      // Rejects wrong architecture.
      await expect(
        buildHeadlessDeb({
          tarballPath: signedPath,
          expectedVersion: "0.2.0-preview.20261218.1",
          arch: "arm64",
          outputDirectory: join(dir, "deb"),
          requireSignature: true,
          trustedKeys: trusted,
        }),
      ).rejects.toThrow(/does not match/);

      // Rejects unsigned tarball when --require-signature is set.
      await expect(
        buildHeadlessDeb({
          tarballPath: built.tarPath,
          expectedVersion: "0.2.0-preview.20261218.1",
          arch: "amd64",
          outputDirectory: join(dir, "deb"),
          requireSignature: true,
          trustedKeys: trusted,
        }),
      ).rejects.toThrow(/signature/i);

      // Rejects wrong version.
      await expect(
        buildHeadlessDeb({
          tarballPath: signedPath,
          expectedVersion: "0.3.0",
          arch: "amd64",
          outputDirectory: join(dir, "deb"),
          requireSignature: true,
          trustedKeys: trusted,
        }),
      ).rejects.toThrow(/does not match expected/);

      // Builds valid signed .deb and verifies contents with dpkg-deb.
      const deb = await buildHeadlessDeb({
        tarballPath: signedPath,
        expectedVersion: "0.2.0-preview.20261218.1",
        arch: "amd64",
        outputDirectory: join(dir, "deb"),
        ring: "preview",
        requireSignature: true,
        trustedKeys: trusted,
      });
      const fieldOut = execFileSync("dpkg-deb", ["-f", deb.debPath], { encoding: "utf8" });
      expect(fieldOut).toContain("Package: octant-headless");
      expect(fieldOut).toContain("Version: 0.2.0~preview.20261218.1");
      expect(fieldOut).toContain("Architecture: amd64");
      expect(fieldOut).toContain("libatomic1");
      expect(fieldOut).toContain("procps");
      expect(fieldOut).toContain("Recommends: bubblewrap, lsof, git");

      const listing = execFileSync("dpkg-deb", ["-c", deb.debPath], { encoding: "utf8" });
      expect(listing).toContain("./opt/octant-headless/installation.json");
      expect(listing).toContain(
        "./opt/octant-headless/current -> versions/0.2.0-preview.20261218.1",
      );
      expect(listing).toContain("./usr/bin/octant -> /opt/octant-headless/current/bin/octant");
      expect(listing).toContain("./usr/lib/systemd/user/octant.service");

      const extracted = join(dir, "extract");
      execFileSync("dpkg-deb", ["-x", deb.debPath, extracted]);
      const unit = readFileSync(join(extracted, "usr/lib/systemd/user/octant.service"), "utf8");
      expect(unit).toContain("KillMode=mixed");
      expect(unit).toContain("Restart=on-failure");
      const rec = JSON.parse(
        readFileSync(join(extracted, "opt/octant-headless/installation.json"), "utf8"),
      );
      expect(rec).toMatchObject({
        owner: "package-manager",
        origin: "deb",
        packageManager: "apt",
        ring: "preview",
      });
      expect(readFileSync(deb.sha256Path, "utf8")).toContain(deb.sha256);
    },
  );

  it.runIf(process.platform === "linux")(
    "refuses a second container writer until the first exits and leaves control commands available",
    () => {
      const data = mkdtempSync(join(tmpdir(), "octant-container-"));
      tempDirs.push(data);
      const entrypoint = resolve(import.meta.dirname, "../deploy/headless/entrypoint.sh");
      const cli = join(data, "octant");
      writeFileSync(cli, '#!/bin/sh\nprintf "%s\\n" "$*"\n', { mode: 0o700 });
      const options = {
        env: { ...process.env, OCTANT_DATA_DIR: data },
        encoding: "utf8" as const,
        timeout: 3000,
      };
      const contender = (args: string[]) =>
        spawnSync("flock", [data, "sh", entrypoint, cli, ...args], options);

      const refused = contender(["server", "run", "--port", "4260"]);
      expect(refused.status).toBe(75);
      expect(refused.stderr).toContain("already in use");
      expect(refused.stdout).toBe("");
      expect(contender(["server", "--port", "4260", "run"]).status).toBe(75);
      expect(contender(["server", "--port", "--port", "4260", "run"]).status).toBe(75);
      expect(contender(["web", "--no-open"]).status).toBe(75);
      expect(contender(["server", "status", "--hostname", "run"]).stdout).toBe(
        "server status --hostname run\n",
      );
      const missing = spawnSync("sh", [entrypoint, cli, "server", "run"], {
        ...options,
        env: { ...options.env, OCTANT_DATA_DIR: join(data, "missing") },
      });
      expect(missing.status).toBe(1);
      expect(missing.stdout).toBe("");

      // The CLI runs in place of the entrypoint and must still hold the lock.
      writeFileSync(
        cli,
        `#!/bin/sh
flock -n -E 75 "$OCTANT_DATA_DIR" true
test "$?" = 75 || exit 1
echo "started with exclusive access"
`,
      );
      const replacement = spawnSync("sh", [entrypoint, cli, "server", "run"], options);
      expect(replacement.status).toBe(0);
      expect(replacement.stdout).toBe("started with exclusive access\n");
      execFileSync("flock", ["-n", data, "true"], options);
    },
  );

  it("enforces non-root, digest verification, and container ownership in deploy/headless/Dockerfile", () => {
    const dockerfile = readFileSync(
      resolve(import.meta.dirname, "..", "deploy", "headless", "Dockerfile"),
      "utf8",
    );
    expect(dockerfile).toContain("FROM debian:bookworm-slim");
    expect(dockerfile).toContain("USER 10001:10001");
    expect(dockerfile).toContain('"owner":"container"');
    expect(dockerfile).toContain("sha256sum");
    expect(dockerfile).toContain("HEALTHCHECK");
    expect(dockerfile).toContain("${OCTANT_SERVER_PORT:-4096}/health");
    expect(dockerfile).toContain("EXPOSE 8443");
    expect(dockerfile).toContain("util-linux");
    expect(dockerfile).toContain("COPY entrypoint.sh /usr/local/bin/octant-entrypoint");
    expect(dockerfile).toContain(
      'ENTRYPOINT ["/usr/local/bin/octant-entrypoint", "/opt/octant-headless/current/bin/octant"]',
    );
    expect(dockerfile).toContain('CMD ["server", "run"]');
    expect(dockerfile).toContain("STOPSIGNAL SIGTERM");
    expect(dockerfile).toContain("libatomic1");
    expect(dockerfile).toContain("procps");
    expect(dockerfile).not.toContain("-p 127.0.0.1:4096:4096");
    const instructions = dockerfile
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("#"))
      .join("\n");
    expect(instructions).not.toContain("EXPOSE 4096");
    expect(instructions).not.toContain("--privileged");
    expect(instructions).not.toContain("--self-built");
  });
});
