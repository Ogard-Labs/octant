import type { SpawnOptions } from "node:child_process";
import { existsSync, lstatSync, statSync } from "node:fs";
import { basename, delimiter, dirname, isAbsolute, join, resolve, win32 } from "node:path";
import type { OpenInApplicationId } from "@octant/contracts/shell";
import type {
  OpenInApplicationDescriptor,
  TerminalPathOpenOutcome,
  TerminalPathOpenRequest,
} from "@octant/contracts/desktop-bridge";

export interface OpenInApplicationRequest {
  readonly threadId: string;
  readonly applicationId: OpenInApplicationId;
}

interface SpawnedApplication {
  readonly unref?: () => void;
  readonly once?: (event: "error" | "spawn", listener: (error?: Error) => void) => void;
}

type SpawnApplication = (
  executable: string,
  arguments_: ReadonlyArray<string>,
  options: SpawnOptions,
) => SpawnedApplication;

interface CatalogueEntry {
  readonly id: OpenInApplicationId;
  readonly label: string;
  readonly darwinSystemPaths: ReadonlyArray<string>;
  readonly darwinUserApplicationName?: string;
  readonly linuxSystemPaths: ReadonlyArray<string>;
  /** Paths under a Windows root: `programFiles`, `localAppData` or `systemRoot`. */
  readonly win32Paths: ReadonlyArray<WindowsPath>;
}

type WindowsRootName = "programFiles" | "localAppData" | "systemRoot";
type WindowsPath = readonly [root: WindowsRootName, ...segments: string[]];
type WindowsEnvironment = Readonly<Record<string, string | undefined>>;

const OPEN_IN_APPLICATIONS: ReadonlyArray<CatalogueEntry> = [
  {
    id: "vscode",
    label: "VS Code",
    darwinSystemPaths: ["/Applications/Visual Studio Code.app"],
    darwinUserApplicationName: "Visual Studio Code.app",
    linuxSystemPaths: ["/usr/share/code/code", "/usr/bin/code", "/snap/bin/code"],
    win32Paths: [
      ["localAppData", "Programs", "Microsoft VS Code", "Code.exe"],
      ["programFiles", "Microsoft VS Code", "Code.exe"],
    ],
  },
  {
    id: "cursor",
    label: "Cursor",
    darwinSystemPaths: ["/Applications/Cursor.app"],
    darwinUserApplicationName: "Cursor.app",
    linuxSystemPaths: ["/usr/bin/cursor", "/usr/share/cursor/cursor", "/snap/bin/cursor"],
    win32Paths: [
      ["localAppData", "Programs", "cursor", "Cursor.exe"],
      ["programFiles", "Cursor", "Cursor.exe"],
    ],
  },
  {
    id: "zed",
    label: "Zed",
    darwinSystemPaths: ["/Applications/Zed.app", "/Applications/Zed Preview.app"],
    darwinUserApplicationName: "Zed.app",
    linuxSystemPaths: ["/usr/bin/zed", "/usr/lib/zed/zed-editor"],
    win32Paths: [
      ["localAppData", "Programs", "Zed", "Zed.exe"],
      ["programFiles", "Zed", "Zed.exe"],
    ],
  },
  {
    id: "finder",
    label: "Finder",
    darwinSystemPaths: ["/System/Library/CoreServices/Finder.app"],
    linuxSystemPaths: [],
    win32Paths: [["systemRoot", "explorer.exe"]],
  },
  {
    id: "terminal",
    label: "Terminal",
    darwinSystemPaths: ["/System/Applications/Utilities/Terminal.app"],
    linuxSystemPaths: [
      "/usr/bin/x-terminal-emulator",
      "/usr/bin/gnome-terminal",
      "/usr/bin/konsole",
    ],
    win32Paths: [["localAppData", "Microsoft", "WindowsApps", "wt.exe"]],
  },
  {
    id: "ghostty",
    label: "Ghostty",
    darwinSystemPaths: ["/Applications/Ghostty.app"],
    darwinUserApplicationName: "Ghostty.app",
    linuxSystemPaths: ["/usr/bin/ghostty"],
    win32Paths: [],
  },
  {
    id: "xcode",
    label: "Xcode",
    darwinSystemPaths: ["/Applications/Xcode.app"],
    darwinUserApplicationName: "Xcode.app",
    linuxSystemPaths: [],
    win32Paths: [],
  },
];

const OPEN_FAILURE = "Octant could not open the selected application.";

interface DetectionOptions {
  readonly exists: (path: string) => boolean;
  readonly homeDirectory: string;
  readonly platform?: NodeJS.Platform;
  readonly pathEnv?: string;
  readonly environment?: WindowsEnvironment;
}

export function detectOpenInApplications(
  options: DetectionOptions,
): ReadonlyArray<OpenInApplicationDescriptor> {
  const platform = options.platform ?? "darwin";
  return OPEN_IN_APPLICATIONS.map((entry) => ({
    id: entry.id,
    label: applicationLabel(entry, platform),
    available:
      platform === "linux" && entry.id === "finder"
        ? resolveExecutableOnPath("xdg-open", options.exists, options.pathEnv) !== undefined
        : resolveApplicationPath(entry, options, platform) !== undefined,
  }));
}

/** Reads the icon of an application at a path this module found, or nothing. */
export type ReadApplicationIcon = (applicationPath: string) => Promise<string | undefined>;

/**
 * The same catalogue with each installed application's own icon. The path an
 * icon is read from is the one this module resolves from its fixed list, never
 * one a window names. A Linux executable carries no icon, so it gets none, and
 * an icon that cannot be read leaves its application in the list without one.
 */
export async function listOpenInApplications(
  options: DetectionOptions & { readonly readIcon: ReadApplicationIcon },
): Promise<ReadonlyArray<OpenInApplicationDescriptor>> {
  const platform = options.platform ?? "darwin";
  const applications = detectOpenInApplications(options);
  if (platform === "linux") return applications;
  return Promise.all(
    applications.map(async (application) => {
      const entry = OPEN_IN_APPLICATIONS.find((candidate) => candidate.id === application.id);
      const path =
        entry === undefined ? undefined : resolveApplicationPath(entry, options, platform);
      if (path === undefined) return application;
      const icon = await options.readIcon(path).catch(() => undefined);
      return icon === undefined ? application : { ...application, icon };
    }),
  );
}

/** The part of Electron's `NativeImage` an icon is read through. */
interface IconImage {
  readonly isEmpty: () => boolean;
  readonly toDataURL: (options?: { readonly scaleFactor?: number }) => string;
}

/** The two ways Electron draws a file. */
export interface FilePictures {
  /** The icon the system gives the file's kind. A Windows executable's is its own. */
  readonly getFileIcon: (path: string) => Promise<IconImage>;
  /** The file as the system previews it. A Mac application's is its own icon. */
  readonly createThumbnailFromPath: (
    path: string,
    size: { readonly width: number; readonly height: number },
  ) => Promise<IconImage>;
}

/** Twice the size a row draws an icon at, so it stays sharp on a dense screen. */
const ICON_PIXELS = 44;

/**
 * Reads application icons once each: a window asks for the list every time
 * Environment opens, and an installed application's icon does not change while
 * Octant runs. On a Mac the kind's icon is the same blank placeholder for every
 * application, so the application is previewed instead, and one that cannot be
 * previewed gets none.
 */
export function applicationIconReader(
  pictures: FilePictures,
  platform: NodeJS.Platform,
): ReadApplicationIcon {
  const draw =
    platform === "darwin"
      ? async (path: string) => {
          const size = { width: ICON_PIXELS, height: ICON_PIXELS };
          const image = await pictures.createThumbnailFromPath(path, size);
          return image.isEmpty() ? undefined : image.toDataURL();
        }
      : async (path: string) => {
          const image = await pictures.getFileIcon(path);
          return image.isEmpty() ? undefined : image.toDataURL({ scaleFactor: 2 });
        };
  const known = new Map<string, Promise<string | undefined>>();
  return (path) => {
    const read = known.get(path) ?? draw(path).catch(() => undefined);
    known.set(path, read);
    return read;
  };
}

export async function launchOpenInApplication(options: {
  readonly applicationId: OpenInApplicationId;
  readonly checkoutRoot: string;
  readonly exists: (path: string) => boolean;
  readonly homeDirectory: string;
  readonly platform?: NodeJS.Platform;
  readonly pathEnv?: string;
  readonly environment?: WindowsEnvironment;
  readonly shell: { readonly showItemInFolder: (path: string) => void };
  readonly spawn: SpawnApplication;
}): Promise<void> {
  const platform = options.platform ?? "darwin";
  const entry = OPEN_IN_APPLICATIONS.find((candidate) => candidate.id === options.applicationId);
  if (
    entry === undefined ||
    !isAbsoluteOn(platform, options.checkoutRoot) ||
    options.checkoutRoot.includes("\0")
  ) {
    throw new Error(OPEN_FAILURE);
  }
  if (platform === "win32") {
    // File Explorer reveals the checkout through the shell, as Finder does:
    // `explorer.exe` splits its argument at commas, so a folder named `a,b`
    // handed to it would open somewhere else.
    if (entry.id === "finder") {
      options.shell.showItemInFolder(options.checkoutRoot);
      return;
    }
    const applicationPath = resolveApplicationPath(entry, options, platform);
    if (applicationPath === undefined) throw new Error(OPEN_FAILURE);
    // An editor takes the folder as its one argument; Windows Terminal needs
    // -d, since a bare path would be run as a command, and it reads an
    // unescaped `;` as the start of a new command, so a folder named `x;calc`
    // would otherwise run calc in a new tab.
    await spawnDetachedApplication(
      options.spawn,
      applicationPath,
      entry.id === "terminal"
        ? ["-d", options.checkoutRoot.replaceAll(";", "\\;")]
        : [options.checkoutRoot],
    );
    return;
  }
  if (entry.id === "finder") {
    if (platform === "linux") {
      const xdgOpen = resolveExecutableOnPath("xdg-open", options.exists, options.pathEnv);
      if (xdgOpen === undefined) throw new Error(OPEN_FAILURE);
      await spawnDetachedApplication(options.spawn, xdgOpen, [options.checkoutRoot]);
      return;
    }
    options.shell.showItemInFolder(options.checkoutRoot);
    return;
  }
  const applicationPath = resolveApplicationPath(entry, options, platform);
  if (applicationPath === undefined) {
    throw new Error(OPEN_FAILURE);
  }
  if (platform === "linux") {
    const launch = linuxApplicationLaunch(entry.id, applicationPath, options.checkoutRoot);
    await spawnDetachedApplication(options.spawn, applicationPath, launch.arguments_, launch.cwd);
    return;
  }
  await spawnDetachedApplication(options.spawn, "/usr/bin/open", [
    "-a",
    applicationPath,
    options.checkoutRoot,
  ]);
}

/**
 * The applications a printed path may be handed to. An editor shows the file
 * and Finder reveals it; a terminal app given a path runs it as a command, so
 * text a program printed never reaches one.
 */
const FILE_APPLICATIONS: ReadonlySet<OpenInApplicationId> = new Set([
  "vscode",
  "cursor",
  "zed",
  "xcode",
  "finder",
]);

/** A regular file or a folder, following links; a socket or a device is neither. */
export function printedPathKind(path: string): PrintedPathKind {
  try {
    const info = statSync(path);
    return info.isFile() ? "file" : info.isDirectory() ? "folder" : undefined;
  } catch {
    return undefined;
  }
}

export function opensFiles(applicationId: OpenInApplicationId): boolean {
  return FILE_APPLICATIONS.has(applicationId);
}

/** A file to open at a line, or a folder, by its absolute path on this computer. */
export interface ApplicationFileTarget {
  readonly path: string;
  readonly line?: number;
  readonly column?: number;
}

/** What a printed path names on this computer; anything else is not opened. */
export type PrintedPathKind = "file" | "folder" | undefined;

/**
 * Opens one file at its line, or a folder, in an editor, or reveals it in
 * Finder. The path is absolute (it starts with `/` on macOS and Linux, and
 * with a drive letter or `\\` on Windows), so an editor's command line never
 * reads it as an option; it travels as one argument with
 * no shell, and the program is the person's chosen editor, never one the
 * printed text names.
 */
export async function launchFileInApplication(options: {
  readonly applicationId: OpenInApplicationId;
  readonly file: ApplicationFileTarget;
  readonly exists: (path: string) => boolean;
  readonly kindOf: (path: string) => PrintedPathKind;
  readonly homeDirectory: string;
  readonly platform?: NodeJS.Platform;
  readonly pathEnv?: string;
  readonly environment?: WindowsEnvironment;
  readonly shell: { readonly showItemInFolder: (path: string) => void };
  readonly spawn: SpawnApplication;
}): Promise<void> {
  const platform = options.platform ?? "darwin";
  const entry = OPEN_IN_APPLICATIONS.find((candidate) => candidate.id === options.applicationId);
  const kind =
    isAbsoluteOn(platform, options.file.path) && !options.file.path.includes("\0")
      ? options.kindOf(options.file.path)
      : undefined;
  if (entry === undefined || !opensFiles(entry.id) || kind === undefined) {
    throw new Error(OPEN_FAILURE);
  }
  // A folder opens as a folder; a line printed after one means nothing.
  const file: ApplicationFileTarget =
    kind === "folder" ? { path: options.file.path } : options.file;
  if (platform === "win32") {
    // Revealed through the shell for the reason the checkout is.
    if (entry.id === "finder") {
      options.shell.showItemInFolder(file.path);
      return;
    }
    const applicationPath = resolveApplicationPath(entry, options, platform);
    if (applicationPath === undefined) throw new Error(OPEN_FAILURE);
    const at =
      file.line === undefined ? file.path : `${file.path}:${file.line}:${file.column ?? 1}`;
    const arguments_ =
      file.line !== undefined && (entry.id === "vscode" || entry.id === "cursor")
        ? ["--goto", at]
        : [at];
    await spawnDetachedApplication(options.spawn, applicationPath, arguments_);
    return;
  }
  if (entry.id === "finder") {
    if (platform === "linux") {
      const xdgOpen = resolveExecutableOnPath("xdg-open", options.exists, options.pathEnv);
      if (xdgOpen === undefined) throw new Error(OPEN_FAILURE);
      await spawnDetachedApplication(options.spawn, xdgOpen, [dirname(file.path)]);
      return;
    }
    options.shell.showItemInFolder(file.path);
    return;
  }
  const applicationPath = resolveApplicationPath(entry, options, platform);
  if (applicationPath === undefined) throw new Error(OPEN_FAILURE);
  const at = file.line === undefined ? file.path : `${file.path}:${file.line}:${file.column ?? 1}`;
  if (platform === "linux") {
    const arguments_ =
      file.line !== undefined && (entry.id === "vscode" || entry.id === "cursor")
        ? ["--goto", at]
        : [at];
    await spawnDetachedApplication(options.spawn, applicationPath, arguments_);
    return;
  }
  if (file.line !== undefined && (entry.id === "vscode" || entry.id === "cursor")) {
    // Both take a line only through their own address; `open -a` keeps the
    // chosen copy of the app.
    const encoded = file.path.split("/").map(encodeURIComponent).join("/");
    const address = `${entry.id}://file${encoded}:${file.line}:${file.column ?? 1}`;
    await spawnDetachedApplication(options.spawn, "/usr/bin/open", [
      "-a",
      applicationPath,
      address,
    ]);
    return;
  }
  const zedCli = join(applicationPath, "Contents", "MacOS", "cli");
  if (file.line !== undefined && entry.id === "zed" && options.exists(zedCli)) {
    await spawnDetachedApplication(options.spawn, zedCli, [at]);
    return;
  }
  if (file.line !== undefined && entry.id === "xcode" && options.exists("/usr/bin/xed")) {
    await spawnDetachedApplication(options.spawn, "/usr/bin/xed", [
      "--line",
      String(file.line),
      file.path,
    ]);
    return;
  }
  await spawnDetachedApplication(options.spawn, "/usr/bin/open", [
    "-a",
    applicationPath,
    file.path,
  ]);
}

/**
 * Opens a path a terminal printed. The host resolves it from the folder its
 * shell started in, follows links, and decides where it may lead (under
 * Strict only inside the bound folders); this opens only the real path the
 * host answers with, never the printed text itself.
 */
export async function openTerminalPathInApplicationFromServer(options: {
  readonly serverUrl: string;
  readonly brokerHeaders: () => Readonly<Record<string, string>>;
  readonly windowId: string;
  readonly request: TerminalPathOpenRequest;
  readonly fetch: typeof globalThis.fetch;
  readonly launch: (input: {
    readonly applicationId: OpenInApplicationId;
    readonly file: ApplicationFileTarget;
  }) => void | Promise<void>;
}): Promise<TerminalPathOpenOutcome> {
  const { request } = options;
  if (!opensFiles(request.applicationId)) throw new Error(OPEN_FAILURE);
  let answer: TerminalPathAnswer;
  try {
    const subject =
      request.place.kind === "thread.checkout"
        ? { threadId: request.place.threadId }
        : {
            projectId: request.place.projectId,
            ...(request.place.terminalId === undefined
              ? {}
              : { terminalId: request.place.terminalId }),
          };
    const response = await options.fetch(
      new URL("/api/desktop/terminal-path-target", options.serverUrl).toString(),
      {
        method: "POST",
        headers: { "content-type": "application/json", ...options.brokerHeaders() },
        body: JSON.stringify({ windowId: options.windowId, ...subject, path: request.path }),
      },
    );
    if (!response.ok) throw new Error("unavailable");
    answer = decodeTerminalPathAnswer(await response.json());
  } catch {
    throw new Error(OPEN_FAILURE);
  }
  if (answer.status === "refused") return answer;
  try {
    await options.launch({
      applicationId: request.applicationId,
      file: {
        path: answer.path,
        ...(request.line === undefined || answer.kind === "folder" ? {} : { line: request.line }),
        ...(request.column === undefined || answer.kind === "folder"
          ? {}
          : { column: request.column }),
      },
    });
  } catch {
    throw new Error(OPEN_FAILURE);
  }
  return { status: "opened" };
}

type TerminalPathAnswer =
  | { readonly status: "resolved"; readonly path: string; readonly kind: "file" | "folder" }
  | { readonly status: "refused"; readonly reason: "missing" | "outside-folder" };

function decodeTerminalPathAnswer(value: unknown): TerminalPathAnswer {
  if (typeof value !== "object" || value === null) throw new Error("invalid");
  const record = value as Record<string, unknown>;
  if (
    record.status === "refused" &&
    (record.reason === "missing" || record.reason === "outside-folder")
  ) {
    return { status: "refused", reason: record.reason };
  }
  if (
    record.status === "resolved" &&
    typeof record.path === "string" &&
    isAbsolute(record.path) &&
    !record.path.includes("\0") &&
    (record.kind === "file" || record.kind === "folder")
  ) {
    return { status: "resolved", path: record.path, kind: record.kind };
  }
  throw new Error("invalid");
}

export async function openCodeCheckoutInApplicationFromServer(options: {
  readonly serverUrl: string;
  /** Stable's bridge secret, or a native Nightly main's own window authority. */
  readonly brokerHeaders: () => Readonly<Record<string, string>>;
  readonly windowId: string;
  readonly request: OpenInApplicationRequest;
  readonly fetch: typeof globalThis.fetch;
  readonly launch: (input: {
    readonly applicationId: OpenInApplicationId;
    readonly checkoutRoot: string;
  }) => void | Promise<void>;
}): Promise<void> {
  try {
    const response = await options.fetch(
      new URL("/api/desktop/code-checkout-open-target", options.serverUrl).toString(),
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...options.brokerHeaders(),
        },
        body: JSON.stringify({ windowId: options.windowId, threadId: options.request.threadId }),
      },
    );
    if (!response.ok) throw new Error("unavailable");
    const value: unknown = await response.json();
    if (
      typeof value !== "object" ||
      value === null ||
      Array.isArray(value) ||
      Object.keys(value).length !== 1 ||
      !("checkoutRoot" in value) ||
      typeof value.checkoutRoot !== "string" ||
      !isAbsolute(value.checkoutRoot) ||
      value.checkoutRoot.includes("\0")
    ) {
      throw new Error("invalid");
    }
    await options.launch({
      applicationId: options.request.applicationId,
      checkoutRoot: value.checkoutRoot,
    });
  } catch {
    throw new Error(OPEN_FAILURE);
  }
}

/**
 * Terminals treat a bare path as a command to run; editors take it as a folder.
 * Prefer each terminal's working-directory flag, and fall back to spawn cwd.
 */
function linuxApplicationLaunch(
  applicationId: OpenInApplicationId,
  applicationPath: string,
  checkoutRoot: string,
): { readonly arguments_: ReadonlyArray<string>; readonly cwd?: string } {
  if (applicationId === "ghostty") {
    return { arguments_: [`--working-directory=${checkoutRoot}`] };
  }
  if (applicationId === "terminal") {
    const binary = basename(applicationPath);
    if (binary === "gnome-terminal") {
      return { arguments_: [`--working-directory=${checkoutRoot}`] };
    }
    if (binary === "konsole") {
      return { arguments_: ["--workdir", checkoutRoot] };
    }
    return { arguments_: [], cwd: checkoutRoot };
  }
  return { arguments_: [checkoutRoot] };
}

async function spawnDetachedApplication(
  spawn: SpawnApplication,
  executable: string,
  arguments_: ReadonlyArray<string>,
  cwd?: string,
): Promise<void> {
  let child: SpawnedApplication;
  try {
    child = spawn(executable, arguments_, {
      detached: true,
      shell: false,
      stdio: "ignore",
      ...(cwd === undefined ? {} : { cwd }),
    });
  } catch {
    throw new Error(OPEN_FAILURE);
  }
  await awaitSpawnOutcome(child, OPEN_FAILURE);
}

/**
 * Wait for the child to finish spawning. Missing executables emit `error`
 * asynchronously (ENOENT); a bare try/catch around spawn never sees that.
 */
async function awaitSpawnOutcome(
  child: {
    readonly unref?: () => void;
    readonly once?: (event: "error" | "spawn", listener: (error?: Error) => void) => void;
  },
  failureMessage: string,
): Promise<void> {
  if (child.once === undefined) {
    child.unref?.();
    return;
  }
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const succeed = () => {
      if (settled) return;
      settled = true;
      child.unref?.();
      resolve();
    };
    const fail = () => {
      if (settled) return;
      settled = true;
      reject(new Error(failureMessage));
    };
    child.once!("error", fail);
    child.once!("spawn", succeed);
  });
}

function resolveExecutableOnPath(
  command: string,
  exists: (path: string) => boolean,
  pathEnv: string | undefined = process.env.PATH,
): string | undefined {
  if (command.includes("\0") || command.includes("/") || command.includes("\\")) {
    return undefined;
  }
  for (const directory of (pathEnv ?? "").split(delimiter)) {
    if (directory === "") continue;
    const candidate = join(directory, command);
    if (isAbsolute(candidate) && exists(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Whether an application's file is there, for the `exists` option. Windows
 * Terminal's `wt.exe` is an App Execution Alias under WindowsApps, a reparse
 * point that `stat`, and so `existsSync`, cannot follow; `lstat` reads the
 * alias itself. Other platforms keep `existsSync`.
 */
export function applicationExists(path: string): boolean {
  if (process.platform !== "win32") return existsSync(path);
  try {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return false;
  }
}

function resolveApplicationPath(
  entry: CatalogueEntry,
  options: {
    readonly exists: (path: string) => boolean;
    readonly homeDirectory: string;
    readonly environment?: WindowsEnvironment;
  },
  platform: NodeJS.Platform,
): string | undefined {
  if (platform === "linux") {
    return entry.linuxSystemPaths.find((path) => options.exists(path));
  }
  if (platform === "win32") {
    const roots = windowsRoots(options.environment ?? process.env, options.homeDirectory);
    return entry.win32Paths
      .map(([root, ...segments]) => win32.join(roots[root], ...segments))
      .find((path) => options.exists(path));
  }
  const candidates = [
    ...entry.darwinSystemPaths,
    ...(entry.darwinUserApplicationName === undefined
      ? []
      : [join(options.homeDirectory, "Applications", entry.darwinUserApplicationName)]),
  ];
  return candidates.find((path) => options.exists(path));
}

function applicationLabel(entry: CatalogueEntry, platform: NodeJS.Platform): string {
  if (entry.id === "finder") {
    if (platform === "linux") return "Files";
    if (platform === "win32") return "File Explorer";
  }
  if (entry.id === "terminal" && platform === "win32") return "Windows Terminal";
  return entry.label;
}

/** `node:path` judges by the running platform, so a path for another one needs its own rule. */
function isAbsoluteOn(platform: NodeJS.Platform, path: string): boolean {
  return platform === "win32" ? win32.isAbsolute(path) : isAbsolute(path);
}

function windowsRoots(
  environment: WindowsEnvironment,
  homeDirectory: string,
): Readonly<Record<WindowsRootName, string>> {
  return {
    programFiles: environment.ProgramFiles ?? "C:\\Program Files",
    localAppData: environment.LOCALAPPDATA ?? win32.join(homeDirectory, "AppData", "Local"),
    systemRoot: environment.SystemRoot ?? "C:\\Windows",
  };
}
