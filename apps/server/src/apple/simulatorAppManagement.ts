import type { AppleSimulatorRequest } from "@octant/contracts";

/**
 * The `simctl` calls that manage an app on a Simulator, or the Simulator's own
 * settings. Every value is one argv entry, never a shell word. `files` holds
 * the paths the host resolved for this action: the app bundle inside the
 * checkout, and the private file a push payload was written to, because
 * `simctl` reads a payload from a file or from standard input only.
 */
export function simulatorManagementCommands(
  request: AppleSimulatorRequest,
  files: { readonly appPath?: string; readonly payloadPath?: string } = {},
): ReadonlyArray<ReadonlyArray<string>> | undefined {
  const { bundleIdentifier, location, simulatorId } = request;
  const simctl = (command: string, ...rest: ReadonlyArray<string>) => [
    "xcrun",
    "simctl",
    command,
    String(simulatorId),
    ...rest,
  ];
  switch (request.kind) {
    case "install":
      return files.appPath === undefined ? undefined : [simctl("install", files.appPath)];
    case "uninstall":
    case "launch":
      return bundleIdentifier === undefined ? undefined : [simctl(request.kind, bundleIdentifier)];
    case "push":
      return bundleIdentifier === undefined || files.payloadPath === undefined
        ? undefined
        : [simctl("push", bundleIdentifier, files.payloadPath)];
    case "set-permission":
      return bundleIdentifier === undefined ||
        request.permission === undefined ||
        request.permissionChange === undefined
        ? undefined
        : [simctl("privacy", request.permissionChange, request.permission, bundleIdentifier)];
    case "set-appearance": {
      const commands = [
        ...(request.appearance === undefined
          ? []
          : [simctl("ui", "appearance", request.appearance)]),
        ...(request.textSize === undefined ? [] : [simctl("ui", "content_size", request.textSize)]),
      ];
      return commands.length === 0 ? undefined : commands;
    }
    case "set-location":
      if (location === undefined) return undefined;
      return [
        location === "none"
          ? simctl("location", "clear")
          : simctl("location", "set", `${location.latitude},${location.longitude}`),
      ];
    default:
      return undefined;
  }
}

/** One installed app, as `simctl listapps` names it. */
export interface SimulatorApp {
  readonly bundleIdentifier: string;
  readonly name: string;
  /** Put there by a person or an agent, rather than part of iOS. */
  readonly installed: boolean;
}

export const MAX_LISTED_SIMULATOR_APPS = 300;

/**
 * The apps in `simctl listapps`' property list. It prints the old text form,
 * which nothing in Node reads, and nests an app's own dictionaries inside its
 * entry, so entries are told apart by their indentation and only the keys at
 * an entry's own depth are read.
 */
export function parseSimulatorApps(output: string): ReadonlyArray<SimulatorApp> {
  const apps: SimulatorApp[] = [];
  const entries = /^ {4}(?:"((?:[^"\\]|\\.)*)"|([^\s"=]+))\s*=\s*\{\n([\s\S]*?)^ {4}\};/gm;
  for (const match of output.replaceAll("\r\n", "\n").matchAll(entries)) {
    const bundleIdentifier = unescaped(match[1]) ?? match[2];
    const body = match[3];
    if (bundleIdentifier === undefined || body === undefined) continue;
    const value = (key: string): string | undefined => {
      const found = new RegExp(
        `^ {8}${key}\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|([^;]+));`,
        "m",
      ).exec(body);
      return unescaped(found?.[1]) ?? found?.[2]?.trim();
    };
    apps.push({
      bundleIdentifier,
      name: value("CFBundleDisplayName") ?? value("CFBundleName") ?? bundleIdentifier,
      installed: value("ApplicationType") === "User",
    });
  }
  return apps.sort(
    (left, right) =>
      Number(right.installed) - Number(left.installed) ||
      left.bundleIdentifier.localeCompare(right.bundleIdentifier),
  );
}

/** The list as an agent reads it: the apps somebody installed first, one per line. */
export function describedSimulatorApps(apps: ReadonlyArray<SimulatorApp>): {
  readonly text: string;
  readonly truncated: boolean;
} {
  const shown = apps.slice(0, MAX_LISTED_SIMULATOR_APPS);
  return {
    text:
      shown.length === 0
        ? "No apps."
        : shown
            .map(
              (app) =>
                `${app.bundleIdentifier}  ${app.name.replace(/\s+/g, " ")}  (${app.installed ? "installed" : "part of iOS"})`,
            )
            .join("\n"),
    truncated: shown.length < apps.length,
  };
}

function unescaped(value: string | undefined): string | undefined {
  return value
    ?.replace(/\\U([0-9A-Fa-f]{4})/g, (_match, code: string) =>
      String.fromCharCode(Number.parseInt(code, 16)),
    )
    .replace(/\\(.)/g, "$1");
}

/** The device types with a hinge. A Simulator's name is the person's to change; its type is not. */
const FOLDABLE_DEVICE_TYPE = /^com\.apple\.CoreSimulator\.SimDeviceType\.iPhone-Duo(?:-|$)/;

/** The UDIDs of the Simulators that fold, from `simctl list devices --json`. */
export function foldableSimulators(listing: string): ReadonlyArray<string> {
  try {
    const { devices } = JSON.parse(listing) as { readonly devices?: unknown };
    if (typeof devices !== "object" || devices === null) return [];
    return Object.values(devices).flatMap((entries: unknown) =>
      Array.isArray(entries)
        ? entries.flatMap((device: unknown) => {
            if (typeof device !== "object" || device === null) return [];
            const udid: unknown = Reflect.get(device, "udid");
            const type: unknown = Reflect.get(device, "deviceTypeIdentifier");
            return typeof udid === "string" &&
              typeof type === "string" &&
              FOLDABLE_DEVICE_TYPE.test(type)
              ? [udid]
              : [];
          })
        : [],
    );
  } catch {
    return [];
  }
}
