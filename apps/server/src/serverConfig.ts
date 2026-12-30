import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import {
  DESKTOP_FLAVOR_IDENTITIES,
  type HostRuntimeServiceMode,
  KEYCHAIN_SERVICE_FAMILY_ENVIRONMENT,
  nightlyOwnHostPlatform,
  resolveDesktopPackageFlavor,
} from "@octant/host-runtime";
import type { TerminalLauncher } from "./checkout/terminalService";

const DEFAULT_SERVER_PORT = 13_773;
const TRUSTED_PACKAGED_GH_DIRECTORIES = [
  "/usr/bin",
  "/bin",
  "/opt/homebrew/bin",
  "/usr/local/bin",
] as const;

export function parseServerPort(value: string | undefined): number {
  if (value === undefined) return DEFAULT_SERVER_PORT;

  const port = Number(value);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error("OCTANT_SERVER_PORT must be an integer between 1 and 65535");
  }
  return port;
}

export function parseDesktopBridgeSecret(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value)) {
    throw new Error("OCTANT_DESKTOP_BRIDGE_SECRET is invalid");
  }
  return value;
}

export function parseCodeFileHelperPath(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!isAbsolute(value)) {
    throw new Error("OCTANT_CODE_FILE_HELPER_PATH must be an absolute path");
  }
  return value;
}

/**
 * Only the desktop app carries the speech helper: it is signed with the app,
 * and what it transcribes is spoken at the Mac the app runs on.
 */
export function parseSpeechHelperPath(
  value: string | undefined,
  serviceMode: string | undefined,
): string | undefined {
  if (value === undefined || serviceMode !== "desktop") return undefined;
  if (!isAbsolute(value)) {
    throw new Error("OCTANT_SPEECH_HELPER_PATH must be an absolute path");
  }
  return value;
}

/** A Browser-granted terminal reads only its scoped CLI and the Node runtime it uses. */
export function parseTerminalLauncher(
  value: string | undefined,
  runtime: {
    readonly packaged: boolean;
    readonly platform: NodeJS.Platform;
    readonly execPath: string;
  },
): TerminalLauncher | undefined {
  if (value === undefined) return undefined;
  if (!isAbsolute(value)) {
    throw new Error("OCTANT_TERMINAL_LAUNCHER_DIRECTORY must be an absolute path");
  }
  if (!runtime.packaged || runtime.platform !== "darwin") {
    throw new Error("OCTANT_TERMINAL_LAUNCHER_DIRECTORY is only for the packaged macOS app");
  }
  // A folder whose path holds the separator cannot be one PATH entry; such a
  // terminal gets no launcher rather than a broken PATH.
  if (value.includes(delimiter)) return undefined;
  const workerSuffix = "/Contents/Frameworks/Octant Runtime.app/Contents/MacOS/Octant Runtime";
  if (runtime.execPath.endsWith(workerSuffix)) {
    // The actual host executable determines the primary bundle. A supplied
    // launcher path cannot nominate another bundle or add arbitrary read roots.
    const primary = runtime.execPath.slice(0, -workerSuffix.length);
    const directory = join(primary, "Contents/Resources/terminal-launcher");
    if (!primary.endsWith(".app") || resolve(value) !== directory) {
      throw new Error("The terminal launcher does not match its packaged desktop runtime.");
    }
    return {
      directory,
      readRoots: [
        directory,
        runtime.execPath,
        join(dirname(dirname(runtime.execPath)), "Frameworks"),
      ],
    };
  }
  const legacySuffix = "/Contents/MacOS/Octant";
  const primary = runtime.execPath.endsWith(legacySuffix)
    ? runtime.execPath.slice(0, -legacySuffix.length)
    : undefined;
  if (
    primary === undefined ||
    !primary.endsWith(".app") ||
    resolve(value) !== join(primary, "Contents/Resources/terminal-launcher")
  ) {
    throw new Error("The terminal launcher does not match its packaged desktop runtime.");
  }
  return {
    directory: value,
    readRoots: [value, runtime.execPath, join(dirname(dirname(runtime.execPath)), "Frameworks")],
  };
}

/**
 * Resolve the host's `gh` command once during launch. Child processes later
 * receive this canonical absolute executable instead of consulting PATH again.
 */
export function resolveGhExecutableFromPath(
  pathValue: string | undefined,
  options: { readonly trustedOnly?: boolean } = {},
): string | undefined {
  return resolveCliExecutableFromPath("gh", pathValue, options);
}

/**
 * The first executable called `name` on PATH, as a canonical absolute path.
 * A packaged app looks only in the system's and Homebrew's own folders, so a
 * folder an app or a checkout prepended to PATH cannot stand in for the CLI.
 */
export function resolveCliExecutableFromPath(
  name: "gh" | "glab",
  pathValue: string | undefined,
  options: { readonly trustedOnly?: boolean } = {},
): string | undefined {
  if (pathValue === undefined) return undefined;
  for (const directory of pathValue.split(delimiter)) {
    if (!isAbsolute(directory)) continue;
    if (
      options.trustedOnly === true &&
      !TRUSTED_PACKAGED_GH_DIRECTORIES.includes(
        directory as (typeof TRUSTED_PACKAGED_GH_DIRECTORIES)[number],
      )
    )
      continue;
    try {
      const executable = realpathSync(join(directory, name));
      if (!isAbsolute(executable) || !statSync(executable).isFile()) continue;
      accessSync(executable, constants.X_OK);
      return executable;
    } catch {
      // A host can legitimately have no supported CLI installed.
    }
  }
  return undefined;
}

export type ServerLaunchEnvironment = Readonly<Record<string, string | undefined>>;

export interface ServerLaunchConfig {
  readonly codeFileHelperPath?: string;
  readonly speechHelperPath?: string;
  readonly terminalLauncher?: TerminalLauncher;
  readonly ghExecutable?: string;
  readonly credentialBrokerToken?: string;
  readonly credentialBrokerUrl?: string;
  readonly port: number;
  readonly instanceId?: string;
  readonly desktopBridgeSecret?: string;
  readonly allowedRendererHttpOrigin?: string | null;
  readonly packagedProviderSmokeControl?: true;
  readonly nightlyWorktreePreview?: true;
  readonly hostServiceMode: Exclude<HostRuntimeServiceMode, "maintenance">;
  readonly linearOAuthClientId?: string;
  readonly linearOAuthRedirectUri?: string;
}

export function parseHostServiceMode(
  value: string | undefined,
): Exclude<HostRuntimeServiceMode, "maintenance"> {
  if (value === undefined) return "foreground";
  if (value === "desktop" || value === "foreground" || value === "web" || value === "service") {
    return value;
  }
  throw new Error("OCTANT host service mode is invalid");
}

export function parseServerInstanceId(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error("OCTANT server instance id is invalid");
  }
  return value;
}

// This desktop already tells its own host which packaged runtime, data
// family and parent lifetime it serves. A dev URL never enables rotation.
function isPackagedNightlyTestHost(
  environment: ServerLaunchEnvironment,
  platform: NodeJS.Platform,
): boolean {
  const { testHost } = DESKTOP_FLAVOR_IDENTITIES.nightly;
  if (
    environment.OCTANT_PACKAGED_RUNTIME !== "1" ||
    environment.ELECTRON_RUN_AS_NODE !== "1" ||
    environment.OCTANT_HOST_SERVICE_MODE !== "desktop" ||
    environment.OCTANT_DESKTOP_PARENT_WATCH !== "1" ||
    environment.OCTANT_DESKTOP_BRIDGE_SECRET === undefined ||
    environment.OCTANT_SERVER_PORT !== String(testHost.serverPort) ||
    environment[KEYCHAIN_SERVICE_FAMILY_ENVIRONMENT] !== testHost.keychainServiceFamily ||
    !nightlyOwnHostPlatform(platform)
  )
    return false;
  try {
    return (
      resolveDesktopPackageFlavor(
        { OCTANT_PACKAGE_FLAVOR: "nightly" },
        environment.OCTANT_ARTIFACT_VERSION ?? "",
      ) === "nightly"
    );
  } catch {
    return false;
  }
}

export function parseServerLaunchConfig(
  environment: ServerLaunchEnvironment,
  runtime: { readonly platform: NodeJS.Platform; readonly execPath: string } = {
    platform: process.platform,
    execPath: process.execPath,
  },
): ServerLaunchConfig {
  const packagedRuntime = environment.OCTANT_PACKAGED_RUNTIME;
  if (packagedRuntime !== undefined && packagedRuntime !== "1") {
    throw new Error("OCTANT packaged runtime is invalid");
  }
  const isPackagedRuntime = packagedRuntime === "1" || environment.ELECTRON_RUN_AS_NODE === "1";
  const instanceId = parseServerInstanceId(environment.OCTANT_SERVER_INSTANCE_ID);
  const codeFileHelperPath = parseCodeFileHelperPath(environment.OCTANT_CODE_FILE_HELPER_PATH);
  const speechHelperPath = parseSpeechHelperPath(
    environment.OCTANT_SPEECH_HELPER_PATH,
    environment.OCTANT_HOST_SERVICE_MODE,
  );
  const terminalLauncher = parseTerminalLauncher(environment.OCTANT_TERMINAL_LAUNCHER_DIRECTORY, {
    packaged: isPackagedRuntime,
    ...runtime,
  });
  const ghExecutable = resolveGhExecutableFromPath(environment.PATH, {
    trustedOnly: isPackagedRuntime,
  });
  const desktopBridgeSecret = parseDesktopBridgeSecret(environment.OCTANT_DESKTOP_BRIDGE_SECRET);
  const credentialBroker = parseCredentialBrokerConfig(
    environment.OCTANT_CREDENTIAL_BROKER_URL,
    environment.OCTANT_CREDENTIAL_BROKER_TOKEN,
  );
  const packagedProviderSmokeControl = environment.OCTANT_PACKAGED_PROVIDER_SMOKE_CONTROL;
  if (packagedProviderSmokeControl !== undefined && packagedProviderSmokeControl !== "1") {
    throw new Error("OCTANT packaged provider smoke control is invalid");
  }
  const linearOAuthClientId = parseLinearOAuthClientId(environment.OCTANT_LINEAR_OAUTH_CLIENT_ID);
  const linearOAuthRedirectUri = parseLinearOAuthRedirectUri(
    environment.OCTANT_LINEAR_OAUTH_REDIRECT_URI,
  );
  const allowedRendererHttpOrigin = parseAllowedRendererHttpOrigin(
    environment.OCTANT_WEB_URL,
    isPackagedRuntime,
  );
  return {
    port: parseServerPort(environment.OCTANT_SERVER_PORT),
    hostServiceMode: parseHostServiceMode(environment.OCTANT_HOST_SERVICE_MODE),
    ...(codeFileHelperPath === undefined ? {} : { codeFileHelperPath }),
    ...(speechHelperPath === undefined ? {} : { speechHelperPath }),
    ...(terminalLauncher === undefined ? {} : { terminalLauncher }),
    ...(ghExecutable === undefined ? {} : { ghExecutable }),
    ...(instanceId === undefined ? {} : { instanceId }),
    ...(desktopBridgeSecret === undefined ? {} : { desktopBridgeSecret }),
    ...(allowedRendererHttpOrigin === undefined ? {} : { allowedRendererHttpOrigin }),
    ...(isPackagedNightlyTestHost(environment, runtime.platform)
      ? { nightlyWorktreePreview: true }
      : {}),
    ...(packagedProviderSmokeControl === "1"
      ? { packagedProviderSmokeControl: true as const }
      : {}),
    ...(credentialBroker === undefined
      ? {}
      : {
          credentialBrokerUrl: credentialBroker.url,
          credentialBrokerToken: credentialBroker.token,
        }),
    ...(linearOAuthClientId === undefined ? {} : { linearOAuthClientId }),
    ...(linearOAuthRedirectUri === undefined ? {} : { linearOAuthRedirectUri }),
  };
}

function parseAllowedRendererHttpOrigin(
  developmentWebUrl: string | undefined,
  isPackagedRuntime: boolean,
): string | null | undefined {
  if (isPackagedRuntime) return null;
  if (developmentWebUrl === undefined || developmentWebUrl === "") return undefined;
  try {
    const url = new URL(developmentWebUrl);
    if (url.username !== "" || url.password !== "") return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

export function parseLinearOAuthClientId(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed.length < 8 || trimmed.length > 128 || !/^[A-Za-z0-9_-]+$/.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

export function parseLinearOAuthRedirectUri(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    if (url.username !== "" || url.password !== "") return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

export function parseCredentialBrokerConfig(
  url: string | undefined,
  token: string | undefined,
): { readonly url: string; readonly token: string } | undefined {
  if (url === undefined && token === undefined) return undefined;
  if (url === undefined || token === undefined) {
    throw new Error("OCTANT credential broker URL and token must be configured together");
  }
  if (!/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(token)) {
    throw new Error("OCTANT credential broker token is invalid");
  }
  try {
    const parsed = new URL(url);
    if (
      parsed.protocol !== "http:" ||
      parsed.hostname !== "127.0.0.1" ||
      parsed.port === "" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== ""
    ) {
      throw new Error("invalid");
    }
  } catch {
    throw new Error("OCTANT credential broker URL is invalid");
  }
  return { url, token };
}
