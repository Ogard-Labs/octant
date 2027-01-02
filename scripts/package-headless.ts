import { createHash } from "node:crypto";
import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import {
  encodeHeadlessArtifactManifest,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  inspectHeadlessArtifact,
  type HeadlessArtifactComponentRole,
  type HeadlessArtifactManifest,
  type HeadlessArtifactTarget,
} from "@octant/host-runtime";
import { MIGRATIONS, type Migration } from "../apps/server/src/persistence/migrations";
import { buildWindowsNativeArtifacts } from "./build-windows-native-artifacts";
import {
  BUNDLED_LANGUAGE_SERVER_BINARY,
  bundledLanguageServerPackage,
  bundledLanguageServerPaths,
  EXTERNAL_RUNTIME_PACKAGES,
  stageBundledLanguageServer,
  stageRuntimePackages,
  validatePackagedRuntimeImports,
} from "./package-desktop";

// Reproducible headless artifact build. The same component inputs always
// produce byte-identical trees and tarballs: components are ordered by path,
// tar entries carry fixed ownership and zero timestamps, and the manifest is
// the canonical JSON encoding from @octant/host-runtime.

export const HEADLESS_ARTIFACT_TARGETS: ReadonlyArray<HeadlessArtifactTarget> = [
  { platform: "darwin", arch: "arm64" },
  { platform: "linux", arch: "x64" },
  { platform: "linux", arch: "arm64" },
  { platform: "win32", arch: "x64" },
];

const REQUIRED_ROLES: ReadonlyArray<HeadlessArtifactComponentRole> = [
  "server",
  "cli",
  "web-assets",
  "native-module",
  "migrations",
  "notices",
  "service-template",
  "runtime",
];

const VERSIONED_ROLES = new Set<HeadlessArtifactComponentRole>(["server", "cli", "web-assets"]);
const EXECUTABLE_ROLES = new Set<HeadlessArtifactComponentRole>([
  "cli",
  "native-module",
  "runtime",
]);

/**
 * `bin/octant`: runs the CLI bundle under the Bun the build carries, so the
 * computer needs no Bun of its own. A link to it (one on `PATH`) is followed to
 * the launcher itself, but the directory it names is not resolved further, so
 * a launcher reached through an install's `current` link keeps that path and
 * the service it writes follows the next upgrade. Bun resolves its entry
 * point's links before the CLI reads it, so the launcher hands its own path
 * over in `OCTANT_CLI_LAUNCHER` rather than leaving the CLI to work it out.
 */
export const HEADLESS_CLI_LAUNCHER = `#!/bin/sh
self=$0
while [ -L "$self" ]; do
  target=$(readlink -- "$self")
  case $target in
    /*) self=$target ;;
    *) self=$(dirname -- "$self")/$target ;;
  esac
done
# Made absolute without resolving links (pwd -L), so a relative start through
# the current link still reports a path the service can keep.
dir=$(CDPATH= cd -- "$(dirname -- "$self")" && pwd -L)
OCTANT_CLI_LAUNCHER="$dir/octant"
export OCTANT_CLI_LAUNCHER
exec "$dir/../lib/runtime/bun" "$dir/octant.mjs" "$@"
`;

/** `bin/octant.cmd` for Windows headless installs: preserves the current-junction path. */
export const HEADLESS_CLI_LAUNCHER_CMD = [
  "@echo off",
  "setlocal",
  'set "OCTANT_CLI_LAUNCHER=%~f0"',
  '"%~dp0..\\lib\\runtime\\bun.exe" "%~dp0octant.mjs" %*',
  "",
].join("\r\n");

/** The Bun version the repository's `packageManager` pins, which the build carries. */
export function pinnedBunVersion(rootPackageJson: string): string {
  const parsed: unknown = JSON.parse(rootPackageJson);
  const packageManager =
    typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as { readonly packageManager?: unknown }).packageManager
      : undefined;
  const match =
    typeof packageManager === "string" ? /^bun@(\d+\.\d+\.\d+)$/.exec(packageManager) : null;
  if (match?.[1] === undefined) {
    throw new Error("The root package.json must pin Bun as packageManager bun@<version>.");
  }
  return match[1];
}

export interface HeadlessComponentSource {
  readonly role: HeadlessArtifactComponentRole;
  /** Confined relative path inside the artifact. */
  readonly path: string;
  /** Absolute path of the source file on the build host. */
  readonly source: string;
}

export interface BuildHeadlessArtifactOptions {
  readonly version: string;
  readonly target: HeadlessArtifactTarget;
  readonly wireVersion: string;
  readonly storeVersion: number;
  readonly components: ReadonlyArray<HeadlessComponentSource>;
  readonly outputDirectory: string;
}

export interface BuiltHeadlessArtifact {
  readonly artifactRoot: string;
  readonly tarPath: string;
  readonly manifest: HeadlessArtifactManifest;
}

export async function buildHeadlessArtifact(
  options: BuildHeadlessArtifactOptions,
): Promise<BuiltHeadlessArtifact> {
  for (const role of REQUIRED_ROLES) {
    if (!options.components.some((component) => component.role === role)) {
      throw new Error(`Headless artifact build is missing a required ${role} component.`);
    }
  }

  const artifactName = `octant-${options.version}-${options.target.platform}-${options.target.arch}`;
  const artifactRoot = join(options.outputDirectory, artifactName);
  await rm(artifactRoot, { force: true, recursive: true });
  await mkdir(artifactRoot, { recursive: true });

  const ordered = [...options.components].sort((left, right) =>
    left.path.localeCompare(right.path),
  );
  const manifestComponents = [];
  for (const component of ordered) {
    const contents = await readFile(component.source);
    const destination = join(artifactRoot, component.path);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, contents);
    await chmod(destination, EXECUTABLE_ROLES.has(component.role) ? 0o755 : 0o644);
    manifestComponents.push({
      role: component.role,
      path: component.path,
      sha256: createHash("sha256").update(contents).digest("hex"),
      byteLength: contents.byteLength,
      ...(VERSIONED_ROLES.has(component.role) ? { version: options.version } : {}),
    });
  }

  const manifest: HeadlessArtifactManifest = {
    schemaVersion: 1,
    product: "octant",
    artifactVersion: options.version,
    target: options.target,
    wireVersion: options.wireVersion,
    storeVersion: options.storeVersion,
    components: manifestComponents,
  };
  await writeFile(
    join(artifactRoot, HEADLESS_ARTIFACT_MANIFEST_FILENAME),
    encodeHeadlessArtifactManifest(manifest),
  );
  await chmod(join(artifactRoot, HEADLESS_ARTIFACT_MANIFEST_FILENAME), 0o644);

  // Static self-inspection: the build fails closed rather than shipping an
  // artifact that its own runtime would refuse. Native-module loading is
  // skipped because artifacts are routinely built for foreign targets.
  const inspection = await inspectHeadlessArtifact({
    artifactRoot,
    runtime: {
      platform: options.target.platform,
      arch: options.target.arch,
      wireVersion: options.wireVersion,
      storeVersion: options.storeVersion,
    },
  });
  if (!inspection.ok) {
    throw new Error(`Built headless artifact failed inspection: ${inspection.rejection.code}.`);
  }

  const tarPath = join(options.outputDirectory, `${artifactName}.tar.gz`);
  await writeFile(tarPath, await createDeterministicTarball(artifactRoot, artifactName));
  return { artifactRoot, tarPath, manifest };
}

/**
 * Builds a gzip-compressed POSIX ustar archive with fully deterministic
 * metadata: entries sorted by path, uid/gid 0, mtime 0, and role-derived
 * permissions. Byte-identical inputs produce byte-identical tarballs.
 */
export async function createDeterministicTarball(
  artifactRoot: string,
  archivePrefix: string,
): Promise<Buffer> {
  const files = await collectFiles(artifactRoot);
  files.sort((left, right) => left.localeCompare(right));
  const blocks: Buffer[] = [];
  for (const relativePath of files) {
    const absolutePath = join(artifactRoot, relativePath);
    const contents = await readFile(absolutePath);
    const metadata = await stat(absolutePath);
    const mode = (metadata.mode & 0o111) === 0 ? 0o644 : 0o755;
    blocks.push(tarHeader(`${archivePrefix}/${relativePath}`, contents.byteLength, mode));
    blocks.push(contents);
    const remainder = contents.byteLength % 512;
    if (remainder !== 0) blocks.push(Buffer.alloc(512 - remainder));
  }
  blocks.push(Buffer.alloc(1_024));
  return gzipSync(Buffer.concat(blocks), { level: 9 });
}

function tarHeader(path: string, size: number, mode: number): Buffer {
  const { name, prefix } = splitUstarPath(path);
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, "utf8");
  writeOctal(header, 100, 8, mode);
  writeOctal(header, 108, 8, 0); // uid
  writeOctal(header, 116, 8, 0); // gid
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0); // mtime
  header.fill(" ", 148, 156); // checksum placeholder
  header.write("0", 156, 1, "utf8"); // regular file
  header.write("ustar", 257, 5, "utf8");
  header.write("00", 263, 2, "utf8");
  header.write(prefix, 345, 155, "utf8");
  let checksum = 0;
  for (const byte of header) checksum += byte;
  header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "utf8");
  return header;
}

/**
 * Fits a path into ustar's 100-byte name and 155-byte prefix fields, split at
 * a directory separator. Vendored dependencies and the renderer's hashed
 * assets sit deep enough that their paths pass 100 bytes, and every tar
 * reader joins the prefix back on.
 */
function splitUstarPath(path: string): { readonly name: string; readonly prefix: string } {
  if (Buffer.byteLength(path) <= 100) return { name: path, prefix: "" };
  for (let index = path.indexOf("/"); index !== -1; index = path.indexOf("/", index + 1)) {
    const prefix = path.slice(0, index);
    const name = path.slice(index + 1);
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(name) <= 100) return { name, prefix };
  }
  throw new Error(`Headless artifact path is too long for a ustar header: ${path}`);
}

function writeOctal(buffer: Buffer, offset: number, length: number, value: number): void {
  buffer.write(`${value.toString(8).padStart(length - 1, "0")}\0`, offset, length, "utf8");
}

async function collectFiles(root: string, directory = root): Promise<string[]> {
  const output: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolutePath = join(directory, entry.name);
    if (entry.isDirectory()) {
      output.push(...(await collectFiles(root, absolutePath)));
    } else if (entry.isFile()) {
      output.push(relative(root, absolutePath).split(sep).join("/"));
    }
  }
  return output;
}

/**
 * Service descriptor templates shipped inside the artifact. `{{OCTANT_*}}`
 * placeholders are substituted at install time; the live service manager in
 * @octant/cli remains the authority for enabled installations.
 */
export function renderHeadlessServiceTemplate(platform: "darwin" | "linux" | "win32"): string {
  if (platform === "win32") {
    return [
      '<?xml version="1.0" encoding="UTF-16"?>',
      '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
      "  <RegistrationInfo><Description>Octant Headless per-user background host</Description></RegistrationInfo>",
      "  <Triggers><LogonTrigger><Enabled>true</Enabled></LogonTrigger></Triggers>",
      '  <Principals><Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>',
      "  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><Hidden>true</Hidden><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><RestartOnFailure><Interval>PT1M</Interval><Count>5</Count></RestartOnFailure></Settings>",
      '  <Actions Context="Author"><Exec><Command>{{OCTANT_INSTALL_ROOT}}\\current\\lib\\runtime\\bun.exe</Command><Arguments>{{OCTANT_INSTALL_ROOT}}\\current\\bin\\octant.mjs server run</Arguments><WorkingDirectory>{{OCTANT_INSTALL_ROOT}}\\current</WorkingDirectory></Exec></Actions>',
      "</Task>",
      "",
    ].join("\r\n");
  }
  if (platform === "linux") {
    return [
      "[Unit]",
      "Description=Octant per-user host service",
      "StartLimitIntervalSec=60s",
      "StartLimitBurst=5",
      "",
      "[Service]",
      "ExecStart={{OCTANT_INSTALL_ROOT}}/current/bin/octant server run",
      "Environment=OCTANT_DATA_DIR={{OCTANT_DATA_DIR}}",
      "Environment=OCTANT_ARTIFACT_ROOT={{OCTANT_INSTALL_ROOT}}/current",
      "KillMode=mixed",
      "Restart=on-failure",
      "RestartSec=1s",
      "",
      "[Install]",
      "WantedBy=default.target",
      "",
    ].join("\n");
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0"><dict>',
    "<key>Label</key><string>app.octant.host</string>",
    "<key>ProgramArguments</key><array>",
    "<string>{{OCTANT_INSTALL_ROOT}}/current/bin/octant</string>",
    "<string>server</string>",
    "<string>run</string>",
    "</array>",
    "<key>EnvironmentVariables</key><dict>",
    "<key>OCTANT_DATA_DIR</key><string>{{OCTANT_DATA_DIR}}</string>",
    "<key>OCTANT_ARTIFACT_ROOT</key><string>{{OCTANT_INSTALL_ROOT}}/current</string>",
    "</dict>",
    "<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>",
    "<key>ThrottleInterval</key><integer>30</integer>",
    "<key>RunAtLoad</key><true/>",
    "</dict></plist>",
    "",
  ].join("\n");
}

/** Store migration metadata shipped as `share/migrations.json`. */
export function headlessMigrationsMetadata(
  migrations: ReadonlyArray<Pick<Migration, "version" | "name" | "sql">>,
): string {
  const storeVersion = migrations.at(-1)?.version ?? 0;
  return `${JSON.stringify(
    {
      storeVersion,
      migrations: migrations.map((migration) => ({
        version: migration.version,
        name: migration.name,
        checksum: createHash("sha256").update(migration.sql).digest("hex"),
      })),
    },
    null,
    2,
  )}\n`;
}

// Real-build assembly: gathers built outputs from the repository and produces
// the artifact for the build host's own target. The server and CLI bundles
// leave their third-party dependencies external, the same split the desktop
// package uses, so those dependencies are vendored into the artifact's
// top-level node_modules, where both `bin/octant` and `lib/server/main.mjs`
// resolve them. Native modules come from this host's install, so a build only
// produces its own platform and architecture.

/**
 * Third-party packages the CLI bundle leaves external. OpenTUI 0.8.0 is the
 * last MIT-only native package. Review redistribution before upgrading past
 * it because 0.8.1 statically links FFmpeg into the terminal library.
 */
export const HEADLESS_CLI_RUNTIME_PACKAGES = [
  "@1password/sdk",
  "@opentui/core",
  "effect",
  "lean-qr",
] as const;

const NATIVE_RUNTIME_FILE = /(?:\.node|\.so|\.dylib|\.exe|\.dll)$|(?:^|\/)spawn-helper$/;

/**
 * Whether a file inside a vendored package is needed at runtime on `target`.
 * Type declarations, dotfiles, native build sources and intermediates, and other
 * targets' prebuilt binaries are left out; everything else is kept, so a
 * package's own module resolution is not second-guessed.
 */
export function isHeadlessRuntimeFile(path: string, target: HeadlessArtifactTarget): boolean {
  // Package-manager and CI dotfiles; the manifest refuses hidden segments.
  if (path.split("/").some((segment) => segment.startsWith("."))) return false;
  const [scopeOrName, maybeName] = path.split("/");
  const packageName = scopeOrName?.startsWith("@") ? `${scopeOrName}/${maybeName}` : scopeOrName;
  // The language server reads its standard library declarations at run time;
  // without them every file reports missing global types.
  if (packageName === bundledLanguageServerPackage(target)) return true;
  if (/\.d\.[cm]?ts$/.test(path)) return false;
  const inner = path.slice((packageName ?? "").length + 1);
  if (packageName === "effect") return !inner.startsWith("src/");
  if (packageName === "better-sqlite3") {
    if (inner.startsWith("build/")) return inner === "build/Release/better_sqlite3.node";
    // Since 13 the package carries one prebuilt N-API binary per platform and
    // loads the host's when nothing was compiled, which a plain install is.
    if (inner.startsWith("prebuilds/"))
      return inner === `prebuilds/${target.platform}-${target.arch}.node`;
    return !/^(?:deps|src)\/|^binding\.gyp$/.test(inner);
  }
  if (packageName === "node-pty") {
    if (inner.startsWith("build/")) {
      return inner === "build/Release/pty.node" || inner === "build/Release/spawn-helper";
    }
    if (inner.startsWith("prebuilds/")) {
      return inner.startsWith(`prebuilds/${target.platform}-${target.arch}/`);
    }
    if (inner.endsWith(".test.js")) return false;
    return !/^(?:deps|src|third_party|scripts|typings)\/|^binding\.gyp$/.test(inner);
  }
  return true;
}

export function headlessRuntimeFileRole(
  path: string,
  target: HeadlessArtifactTarget,
): HeadlessArtifactComponentRole {
  // The manifest has no dedicated dependency role, and an installed CLI
  // refuses a manifest with a role it does not know, so vendored JavaScript is
  // recorded as part of the server it runs with. The language server's binary
  // is a native executable, so it takes the role that installs executable.
  if (
    path === `${bundledLanguageServerPackage(target)}/${BUNDLED_LANGUAGE_SERVER_BINARY}` ||
    (target.platform === "win32" &&
      path === `${bundledLanguageServerPackage(target)}/${BUNDLED_LANGUAGE_SERVER_BINARY}.exe`)
  ) {
    return "native-module";
  }
  return NATIVE_RUNTIME_FILE.test(path) ? "native-module" : "server";
}

export function hostHeadlessTarget(
  platform: string = process.platform,
  arch: string = process.arch,
): HeadlessArtifactTarget | undefined {
  return HEADLESS_ARTIFACT_TARGETS.find(
    (candidate) => candidate.platform === platform && candidate.arch === arch,
  );
}

async function assembleRepositoryArtifact(
  repositoryRoot: string,
  target: HeadlessArtifactTarget,
): Promise<BuiltHeadlessArtifact> {
  const host = hostHeadlessTarget();
  if (host === undefined || host.platform !== target.platform || host.arch !== target.arch) {
    throw new Error(
      `The headless artifact for ${target.platform}-${target.arch} vendors native modules built on that target; build it there.`,
    );
  }
  const version = process.env.OCTANT_ARTIFACT_VERSION ?? "0.0.0-dev";
  const outputDirectory = resolve(repositoryRoot, "out", "headless");
  const scratch = join(outputDirectory, ".generated");
  await rm(scratch, { force: true, recursive: true });
  await mkdir(scratch, { recursive: true });

  const components: HeadlessComponentSource[] = [];
  const push = (role: HeadlessArtifactComponentRole, path: string, source: string) =>
    components.push({ role, path, source });

  await requireBuiltFile(repositoryRoot, "apps/server/dist/main.mjs");
  const serverDist = resolve(repositoryRoot, "apps/server/dist");
  for (const file of await collectFiles(serverDist)) {
    push(
      file === "native/octant-sandbox-launch" || file === "native/octant-mediation"
        ? "native-module"
        : "server",
      `lib/server/${file}`,
      join(serverDist, file),
    );
  }
  if (target.platform === "linux") {
    await requireBuiltFile(repositoryRoot, "apps/server/dist/native/octant-sandbox-launch");
    await requireBuiltFile(repositoryRoot, "apps/server/dist/native/octant-mediation");
  } else if (target.platform === "darwin") {
    await requireBuiltFile(repositoryRoot, "apps/desktop/dist/native/octant-sandbox-scope");
    push(
      "native-module",
      "lib/server/native/octant-sandbox-scope",
      resolve(repositoryRoot, "apps/desktop/dist/native/octant-sandbox-scope"),
    );
  } else {
    const nativeDir = join(scratch, "windows-native");
    await mkdir(nativeDir, { recursive: true });
    await buildWindowsNativeArtifacts(
      nativeDir,
      process.env.OCTANT_WINDOWS_NATIVE_DIR === undefined
        ? {}
        : { prebuiltDirectory: process.env.OCTANT_WINDOWS_NATIVE_DIR },
    );
    for (const file of ["octant-windows-host-owner.node", "octant-credential-helper.exe"]) {
      push("native-module", `lib/server/native/${file}`, resolve(nativeDir, file));
    }
  }
  await requireBuiltFile(repositoryRoot, "packages/cli/dist/bin.mjs");
  push("cli", "bin/octant.mjs", resolve(repositoryRoot, "packages/cli/dist/bin.mjs"));
  if (target.platform === "win32") {
    const cmdPath = join(scratch, "octant.cmd");
    await writeFile(cmdPath, HEADLESS_CLI_LAUNCHER_CMD);
    push("cli", "bin/octant.cmd", cmdPath);
  } else {
    const launcherPath = join(scratch, "octant");
    await writeFile(launcherPath, HEADLESS_CLI_LAUNCHER);
    push("cli", "bin/octant", launcherPath);
  }

  // The build carries the Bun that runs this script, which must be the one the
  // repository pins: on a release runner that is the official build setup-bun
  // installed, and its digest goes into the signed manifest like any file.
  const bunVersion = pinnedBunVersion(
    await readFile(resolve(repositoryRoot, "package.json"), "utf8"),
  );
  if (Bun.version !== bunVersion) {
    throw new Error(
      `The headless build carries the Bun that builds it; this is Bun ${Bun.version} and the repository pins ${bunVersion}. Build it with Bun ${bunVersion}.`,
    );
  }
  push(
    "runtime",
    target.platform === "win32" ? "lib/runtime/bun.exe" : "lib/runtime/bun",
    process.execPath,
  );

  const webDist = resolve(repositoryRoot, "apps/web/dist");
  for (const file of await collectFiles(webDist)) {
    push("web-assets", `share/web/${file}`, join(webDist, file));
  }

  const runtimeNodeModules = join(scratch, "node_modules");
  const stagedVersions = new Map<string, string>();
  await stageRuntimePackages({
    requesterManifest: resolve(repositoryRoot, "apps/server/package.json"),
    destinationNodeModules: runtimeNodeModules,
    packageNames: EXTERNAL_RUNTIME_PACKAGES,
    stagedVersions,
  });
  await stageRuntimePackages({
    requesterManifest: resolve(repositoryRoot, "packages/cli/package.json"),
    destinationNodeModules: runtimeNodeModules,
    packageNames: HEADLESS_CLI_RUNTIME_PACKAGES,
    stagedVersions,
  });
  await stageBundledLanguageServer({
    repositoryRoot,
    destinationNodeModules: runtimeNodeModules,
    target,
    stagedVersions,
  });
  for (const file of await collectFiles(runtimeNodeModules)) {
    if (!isHeadlessRuntimeFile(file, target)) continue;
    push(
      headlessRuntimeFileRole(file, target),
      `node_modules/${file}`,
      join(runtimeNodeModules, file),
    );
  }
  for (const required of bundledLanguageServerPaths(target, "node_modules")) {
    if (!components.some((component) => component.path === required)) {
      throw new Error(`Headless artifact is missing the bundled language server's ${required}.`);
    }
  }

  const migrationsPath = join(scratch, "migrations.json");
  await writeFile(migrationsPath, headlessMigrationsMetadata(MIGRATIONS));
  push("migrations", "share/migrations.json", migrationsPath);

  const noticesPath = join(scratch, "NOTICES.txt");
  await writeFile(
    noticesPath,
    [
      await readFile(resolve(repositoryRoot, "LICENSE"), "utf8"),
      `---\n\nBun ${bunVersion} (lib/runtime/bun), https://bun.sh\n`,
      await readFile(resolve(repositoryRoot, "scripts/licenses/bun-LICENSE.txt"), "utf8"),
    ].join("\n"),
  );
  push("notices", "share/NOTICES.txt", noticesPath);

  const templatePath = join(scratch, `service.${target.platform}.template`);
  await writeFile(templatePath, renderHeadlessServiceTemplate(target.platform));
  push(
    "service-template",
    target.platform === "linux"
      ? "share/service/octant.service.template"
      : target.platform === "darwin"
        ? "share/service/app.octant.host.plist.template"
        : "share/service/octant-task.xml.template",
    templatePath,
  );

  const built = await buildHeadlessArtifact({
    version,
    target,
    wireVersion: "1",
    storeVersion: MIGRATIONS.at(-1)?.version ?? 0,
    components,
    outputDirectory,
  });
  // Fail closed if the server's or the CLI's external imports do not resolve
  // inside the artifact alone. scripts/smoke-headless-install.ts proves the
  // full install.
  await validatePackagedRuntimeImports(built.artifactRoot, EXTERNAL_RUNTIME_PACKAGES, "lib/server");
  await validatePackagedRuntimeImports(built.artifactRoot, HEADLESS_CLI_RUNTIME_PACKAGES, "bin");
  return built;
}

async function requireBuiltFile(repositoryRoot: string, repositoryPath: string): Promise<void> {
  const metadata = await stat(resolve(repositoryRoot, repositoryPath)).catch(() => undefined);
  if (!metadata?.isFile()) {
    throw new Error(
      `Required built output is missing: ${repositoryPath}. Run bun run build first.`,
    );
  }
}

if (import.meta.main) {
  const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const requested = process.argv[2];
  const target =
    requested === undefined
      ? hostHeadlessTarget()
      : HEADLESS_ARTIFACT_TARGETS.find(
          (candidate) => `${candidate.platform}-${candidate.arch}` === requested,
        );
  if (target === undefined) {
    throw new Error(
      `Unknown headless target ${requested ?? `${process.platform}-${process.arch}`}. Supported: ${HEADLESS_ARTIFACT_TARGETS.map(
        (candidate) => `${candidate.platform}-${candidate.arch}`,
      ).join(", ")}.`,
    );
  }
  const built = await assembleRepositoryArtifact(repositoryRoot, target);
  console.log(`Built headless artifact: ${built.tarPath}`);
}
