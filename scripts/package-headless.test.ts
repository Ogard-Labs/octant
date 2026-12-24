import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { inspectHeadlessArtifact } from "@octant/host-runtime";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildHeadlessArtifact,
  HEADLESS_ARTIFACT_TARGETS,
  HEADLESS_CLI_LAUNCHER,
  HEADLESS_CLI_RUNTIME_PACKAGES,
  headlessMigrationsMetadata,
  headlessRuntimeFileRole,
  isHeadlessRuntimeFile,
  pinnedBunVersion,
  renderHeadlessServiceTemplate,
  type HeadlessComponentSource,
} from "./package-headless";

const execFileAsync = promisify(execFile);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

function temporaryRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function fixtureSources(root: string): ReadonlyArray<HeadlessComponentSource> {
  const sources: ReadonlyArray<readonly [HeadlessComponentSource["role"], string, string]> = [
    ["server", "lib/server/main.mjs", "console.log('server');\n"],
    ["cli", "bin/octant", "#!/usr/bin/env bun\nconsole.log('cli');\n"],
    ["web-assets", "share/web/index.html", "<html></html>\n"],
    ["native-module", "lib/native/better_sqlite3.node", "native-bytes"],
    ["migrations", "share/migrations.json", '{"storeVersion":1}\n'],
    ["notices", "share/NOTICES.txt", "third-party notices\n"],
    ["service-template", "share/service/octant.service.template", "[Unit]\n"],
    ["runtime", "lib/runtime/bun", "runtime-bytes"],
  ];
  return sources.map(([role, path, body]) => {
    const source = join(root, "sources", path.replaceAll("/", "_"));
    mkdirSync(dirname(source), { recursive: true });
    writeFileSync(source, body);
    return { role, path, source };
  });
}

describe("buildHeadlessArtifact", () => {
  it("builds a verified artifact tree and tarball for every supported target", async () => {
    expect(HEADLESS_ARTIFACT_TARGETS).toEqual([
      { platform: "darwin", arch: "arm64" },
      { platform: "linux", arch: "x64" },
      { platform: "linux", arch: "arm64" },
      { platform: "win32", arch: "x64" },
    ]);
    for (const target of HEADLESS_ARTIFACT_TARGETS) {
      const base = temporaryRoot("octant-headless-build-");
      const built = await buildHeadlessArtifact({
        version: "1.2.3",
        target,
        wireVersion: "1",
        storeVersion: 4,
        components: fixtureSources(base),
        outputDirectory: join(base, "out"),
      });
      expect(built.artifactRoot).toBe(
        join(base, "out", `octant-1.2.3-${target.platform}-${target.arch}`),
      );
      expect(existsSync(built.tarPath)).toBe(true);
      const inspection = await inspectHeadlessArtifact({
        artifactRoot: built.artifactRoot,
        runtime: {
          platform: target.platform,
          arch: target.arch,
          wireVersion: "1",
          storeVersion: 4,
        },
      });
      expect(inspection).toMatchObject({ ok: true });
      expect(built.manifest.artifactVersion).toBe("1.2.3");
      for (const component of built.manifest.components) {
        if (
          component.role === "server" ||
          component.role === "cli" ||
          component.role === "web-assets"
        ) {
          expect(component.version).toBe("1.2.3");
        }
      }
    }
  });

  it("produces byte-identical tarballs across independent rebuilds", async () => {
    const digests: string[] = [];
    for (let build = 0; build < 2; build += 1) {
      const base = temporaryRoot("octant-headless-repro-");
      const built = await buildHeadlessArtifact({
        version: "2.0.0",
        target: { platform: "linux", arch: "x64" },
        wireVersion: "1",
        storeVersion: 2,
        components: fixtureSources(base),
        outputDirectory: join(base, "out"),
      });
      digests.push(createHash("sha256").update(readFileSync(built.tarPath)).digest("hex"));
    }
    expect(digests[0]).toBe(digests[1]);
  });

  it("extracts through system tar into an artifact that passes inspection", async () => {
    const base = temporaryRoot("octant-headless-extract-");
    const built = await buildHeadlessArtifact({
      version: "3.0.0",
      target: { platform: "linux", arch: "x64" },
      wireVersion: "1",
      storeVersion: 1,
      components: fixtureSources(base),
      outputDirectory: join(base, "out"),
    });
    const extracted = join(base, "extracted");
    mkdirSync(extracted, { recursive: true });
    await execFileAsync("tar", ["-xzf", built.tarPath, "-C", extracted]);
    const extractedRoot = join(extracted, "octant-3.0.0-linux-x64");
    const inspection = await inspectHeadlessArtifact({
      artifactRoot: extractedRoot,
      runtime: { platform: "linux", arch: "x64", wireVersion: "1", storeVersion: 1 },
    });
    expect(inspection).toMatchObject({ ok: true });
    // Executable roles keep their execute bit through the tarball.
    expect(statSync(join(extractedRoot, "bin/octant")).mode & 0o111).not.toBe(0);
  });

  it("packs a web asset whose archive path is longer than 100 bytes", async () => {
    // The built renderer ships hashed font files deep under canvas-preview;
    // with the artifact prefix their paths exceed the 100-byte ustar name.
    const base = temporaryRoot("octant-headless-long-path-");
    const longPath =
      "share/web/canvas-preview/assets/geist-cyrillic-ext-wght-normal-DjL33-gN.woff2";
    const longSource = join(base, "sources", "long-asset.woff2");
    mkdirSync(dirname(longSource), { recursive: true });
    writeFileSync(longSource, "font-bytes");
    const built = await buildHeadlessArtifact({
      version: "0.0.0-dev",
      target: { platform: "linux", arch: "x64" },
      wireVersion: "1",
      storeVersion: 1,
      components: [
        ...fixtureSources(base),
        { role: "web-assets", path: longPath, source: longSource },
      ],
      outputDirectory: join(base, "out"),
    });
    const extracted = join(base, "extracted");
    mkdirSync(extracted, { recursive: true });
    await execFileAsync("tar", ["-xzf", built.tarPath, "-C", extracted]);
    const extractedRoot = join(extracted, "octant-0.0.0-dev-linux-x64");
    expect(readFileSync(join(extractedRoot, longPath), "utf8")).toBe("font-bytes");
    const inspection = await inspectHeadlessArtifact({
      artifactRoot: extractedRoot,
      runtime: { platform: "linux", arch: "x64", wireVersion: "1", storeVersion: 1 },
    });
    expect(inspection).toMatchObject({ ok: true });
  });

  it("starts the octant command under the runtime the build carries, also through a link", async () => {
    // macOS temporary folders sit behind a /var -> /private/var link, and a
    // started process sees the resolved path, so compare from the resolved root.
    const root = realpathSync(temporaryRoot("octant-headless-launcher-"));
    const install = join(root, "install");
    mkdirSync(join(install, "bin"), { recursive: true });
    mkdirSync(join(install, "lib", "runtime"), { recursive: true });
    writeFileSync(join(install, "bin", "octant"), HEADLESS_CLI_LAUNCHER, { mode: 0o755 });
    // A stand-in runtime that prints what it was asked to run.
    writeFileSync(
      join(install, "lib", "runtime", "bun"),
      '#!/bin/sh\necho "$OCTANT_CLI_LAUNCHER" >&2\necho "$@"\n',
      {
        mode: 0o755,
      },
    );
    const environment = { PATH: "/usr/bin:/bin" };
    const direct = await execFileAsync(join(install, "bin", "octant"), ["server", "status"], {
      env: environment,
    });
    expect(direct.stdout.trim()).toBe(`${join(install, "bin")}/octant.mjs server status`);
    expect(direct.stderr.trim()).toBe(join(install, "bin", "octant"));
    mkdirSync(join(root, "path"));
    symlinkSync(join(install, "bin", "octant"), join(root, "path", "octant"));
    const linked = await execFileAsync(join(root, "path", "octant"), ["web"], { env: environment });
    expect(linked.stdout.trim()).toBe(`${join(install, "bin")}/octant.mjs web`);
    expect(linked.stderr.trim()).toBe(join(install, "bin", "octant"));
    // Started by a relative path through a `current`-style link, the launcher
    // still reports an absolute path that keeps the link.
    symlinkSync(install, join(root, "current"));
    const relative = await execFileAsync("./current/bin/octant", ["web"], {
      cwd: root,
      env: environment,
    });
    expect(relative.stderr.trim()).toBe(join(root, "current", "bin", "octant"));
    // With CDPATH set, a bare relative cd prints the directory it chose; the
    // launcher must not take that line into its path.
    const withCdpath = await execFileAsync("/bin/sh", ["-c", "current/bin/octant web"], {
      cwd: root,
      env: { ...environment, CDPATH: "." },
    });
    expect(withCdpath.stderr.trim()).toBe(join(root, "current", "bin", "octant"));
  });

  it("carries the Bun the repository pins and nothing else", () => {
    expect(pinnedBunVersion('{"packageManager":"bun@1.4.4"}')).toBe("1.4.4");
    expect(() => pinnedBunVersion('{"packageManager":"npm@10.0.0"}')).toThrow(/bun@/);
    expect(() => pinnedBunVersion("{}")).toThrow(/bun@/);
  });

  it("fails closed when a required component role is missing", async () => {
    const base = temporaryRoot("octant-headless-missing-");
    const components = fixtureSources(base).filter((component) => component.role !== "notices");
    await expect(
      buildHeadlessArtifact({
        version: "1.0.0",
        target: { platform: "linux", arch: "x64" },
        wireVersion: "1",
        storeVersion: 1,
        components,
        outputDirectory: join(base, "out"),
      }),
    ).rejects.toThrow(/notices/);
  });

  it("fails closed when a component source does not exist", async () => {
    const base = temporaryRoot("octant-headless-missing-source-");
    const components = fixtureSources(base).map((component) =>
      component.role === "server" ? { ...component, source: join(base, "absent") } : component,
    );
    await expect(
      buildHeadlessArtifact({
        version: "1.0.0",
        target: { platform: "linux", arch: "x64" },
        wireVersion: "1",
        storeVersion: 1,
        components,
        outputDirectory: join(base, "out"),
      }),
    ).rejects.toThrow();
  });
});

describe("vendored runtime dependencies", () => {
  const linux = { platform: "linux", arch: "x64" } as const;

  it("vendors every third-party package the installed octant command imports", () => {
    const sourceDirectory = join(import.meta.dirname, "..", "packages", "cli", "src");
    const imported = new Set<string>();
    for (const name of readdirSync(sourceDirectory)) {
      // The terminal launcher is its own fully bundled file; tests never ship.
      if (
        !name.endsWith(".ts") ||
        name.endsWith(".test.ts") ||
        name === "terminalLauncherMain.ts"
      ) {
        continue;
      }
      const source = readFileSync(join(sourceDirectory, name), "utf8");
      // Static imports, re-exports, side-effect imports and `import("pkg")` calls:
      // the agent screen loads its terminal toolkit that way, on demand.
      for (const match of source.matchAll(/(?:\bfrom|\bimport\s*\(?)\s*"([^"\s]+)"/g)) {
        const specifier = match[1] ?? "";
        if (
          specifier.startsWith(".") ||
          specifier.startsWith("node:") ||
          specifier.startsWith("bun:")
        ) {
          continue;
        }
        // A scoped name keeps two segments; a subpath import names its package.
        const segments = specifier.split("/");
        imported.add(
          specifier.startsWith("@") ? segments.slice(0, 2).join("/") : (segments[0] ?? ""),
        );
      }
    }
    // First-party packages are bundled into the command.
    const unvendored = [...imported].filter(
      (name) =>
        !name.startsWith("@octant/") &&
        !(HEADLESS_CLI_RUNTIME_PACKAGES as ReadonlyArray<string>).includes(name),
    );
    expect(unvendored).toEqual([]);
  });

  it("keeps the files a vendored package loads at runtime on the target", () => {
    for (const path of [
      "effect/dist/esm/index.js",
      "playwright-core/browsers.json",
      "playwright-core/cli.js",
      "playwright-core/lib/coreBundle.js",
      "playwright-core/lib/utilsBundle.js",
      "playwright-core/lib/entry/oopBrowserDownload.js",
      "effect/Schema/package.json",
      "@opentui/core/index.js",
      "better-sqlite3/lib/index.js",
      "better-sqlite3/build/Release/better_sqlite3.node",
      "better-sqlite3/prebuilds/linux-x64.node",
      "node-pty/lib/unixTerminal.js",
      "node-pty/build/Release/pty.node",
      "node-pty/prebuilds/linux-x64/pty.node",
    ]) {
      expect(isHeadlessRuntimeFile(path, linux), path).toBe(true);
    }
  });

  it("leaves out declarations, dotfiles, native build inputs and other targets' binaries", () => {
    for (const path of [
      "effect/dist/dts/index.d.ts",
      "effect/src/Effect.ts",
      "bl/.travis.yml",
      "better-sqlite3/deps/sqlite3/sqlite3.c",
      "better-sqlite3/build/Release/obj.target/better_sqlite3.o",
      "better-sqlite3/prebuilds/darwin-arm64.node",
      "better-sqlite3/prebuilds/linuxmusl-x64.node",
      "node-pty/src/unix/pty.cc",
      "node-pty/prebuilds/darwin-arm64/pty.node",
      "node-pty/lib/unixTerminal.test.js",
    ]) {
      expect(isHeadlessRuntimeFile(path, linux), path).toBe(false);
    }
  });

  it("records native binaries as native modules and everything else with the server", () => {
    expect(headlessRuntimeFileRole("node-pty/build/Release/pty.node", linux)).toBe("native-module");
    expect(headlessRuntimeFileRole("node-pty/prebuilds/darwin-arm64/spawn-helper", linux)).toBe(
      "native-module",
    );
    expect(headlessRuntimeFileRole("@opentui/core-linux-x64/libopentui.so", linux)).toBe(
      "native-module",
    );
    expect(headlessRuntimeFileRole("effect/dist/esm/index.js", linux)).toBe("server");
  });

  it("ships the target's language server whole: its executable, its standard library, and its notices", () => {
    // The server reads lib.*.d.ts beside its binary; dropping them as
    // declarations would turn every file's diagnostics into missing globals.
    for (const path of [
      "@typescript/typescript-linux-x64/lib/tsc",
      "@typescript/typescript-linux-x64/lib/lib.d.ts",
      "@typescript/typescript-linux-x64/lib/lib.es5.d.ts",
      "@typescript/typescript-linux-x64/LICENSE",
      "@typescript/typescript-linux-x64/NOTICE.txt",
    ]) {
      expect(isHeadlessRuntimeFile(path, linux), path).toBe(true);
    }
    expect(headlessRuntimeFileRole("@typescript/typescript-linux-x64/lib/tsc", linux)).toBe(
      "native-module",
    );
    expect(headlessRuntimeFileRole("@typescript/typescript-linux-x64/lib/lib.d.ts", linux)).toBe(
      "server",
    );
    // Another target's declarations are still declarations.
    expect(isHeadlessRuntimeFile("@typescript/typescript-darwin-arm64/lib/lib.d.ts", linux)).toBe(
      false,
    );
  });
});

describe("renderHeadlessServiceTemplate", () => {
  it("renders a systemd user unit template bound to the current link", () => {
    const template = renderHeadlessServiceTemplate("linux");
    expect(template).toContain("[Unit]");
    expect(template).toContain("[Service]");
    expect(template).toContain("{{OCTANT_INSTALL_ROOT}}/current");
    expect(template).toContain("KillMode=mixed");
    expect(template).toContain("Restart=on-failure");
    // Only OCTANT_* environment variables appear in the template.
    for (const match of template.matchAll(/Environment=([A-Z0-9_]+)=/g)) {
      expect(match[1]).toMatch(/^OCTANT_/);
    }
  });

  it("renders a launchd agent template with the Octant label", () => {
    const template = renderHeadlessServiceTemplate("darwin");
    expect(template).toContain("<key>Label</key><string>app.octant.host</string>");
    expect(template).toContain("{{OCTANT_INSTALL_ROOT}}/current");
    expect(template).toContain("KeepAlive");
  });
});

describe("headlessMigrationsMetadata", () => {
  it("records the latest store version and per-migration checksums", () => {
    const metadata = JSON.parse(
      headlessMigrationsMetadata([
        { version: 1, name: "initial-event-store", sql: "CREATE TABLE t (id INTEGER);" },
        { version: 2, name: "add-index", sql: "CREATE INDEX i ON t (id);" },
      ]),
    ) as {
      readonly storeVersion: number;
      readonly migrations: ReadonlyArray<{
        readonly version: number;
        readonly name: string;
        readonly checksum: string;
      }>;
    };
    expect(metadata.storeVersion).toBe(2);
    expect(metadata.migrations).toHaveLength(2);
    expect(metadata.migrations[0]).toMatchObject({ version: 1, name: "initial-event-store" });
    expect(metadata.migrations[0]?.checksum).toMatch(/^[0-9a-f]{64}$/);
  });
});
