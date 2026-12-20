/**
 * Developer ID signing, hardened runtime, and notarization.
 *
 * Signing is not a finishing touch on the packaged app: it is
 * a prerequisite of the updater, because Squirrel
 * checks a replacement against the running app's designated requirement and an
 * unsigned app has none to check against. So this runs inside the packaging
 * pipeline, and a release build that cannot sign fails rather than emitting
 * something that looks shippable.
 *
 * The credentials live with the maintainer. Everything here that decides *what*
 * to run is pure and tested; the running itself is injected, so the pipeline is
 * exercised on hosts that hold no certificate.
 */

import { desktopIdentity, type DesktopIdentity } from "@octant/host-runtime";
import {
  DESKTOP_NODE_RUNTIME_APP,
  DESKTOP_NODE_RUNTIME_NAME,
} from "../apps/desktop/src/runtimePaths";
import { packagedNativePath } from "./desktop-client-runtime";
import { mkdtemp, open, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const ENTITLEMENTS_PATH = "apps/desktop/resources/entitlements.plist";

const ELECTRON_FRAMEWORK = "Contents/Frameworks/Electron Framework.framework";

/**
 * Where the Electron framework keeps its own libraries and helper executables.
 *
 * Apple notarization checks each of them apart from the framework seal, and
 * the set changes with Electron: 45 dropped libEGL and libGLESv2 and added
 * app_shim_loader, and the 29 November 2026 macOS Nightly failed to package
 * because a fixed list still named the two that were gone. So they are found
 * by content at signing time, as the vendored tools are.
 */
export const ELECTRON_FRAMEWORK_PAYLOAD_DIRECTORIES = [
  `${ELECTRON_FRAMEWORK}/Versions/A/Libraries`,
  `${ELECTRON_FRAMEWORK}/Versions/A/Helpers`,
] as const;

/** Signed innermost-first: a bundle's seal covers what is already inside it. */
export const SIGNING_ORDER = [
  "Contents/Resources/native/octant-keychain-helper",
  "Contents/Resources/native/octant-code-file-helper",
  "Contents/Resources/native/octant-device-helper",
  "Contents/Resources/native/octant-desktop-peer-status.node",
  "Contents/Resources/native/octant-browser-text-input.node",
  "Contents/Resources/native/octant-window-glass.node",
  "Contents/Resources/app/apps/desktop/node_modules/@trycua/cua-driver-darwin-arm64/libcua_driver_sdk.dylib",
  "Contents/Resources/app/apps/desktop/node_modules/@trycua/cua-driver-darwin-arm64/cua_driver_node_runtime.node",
  "Contents/Resources/app/apps/desktop/node_modules/objc-js/prebuilds/darwin-arm64/node.napi.armv8.node",
  "Contents/Resources/app/apps/server/node_modules/better-sqlite3/build/Release/better_sqlite3.node",
  "Contents/Resources/app/apps/server/node_modules/node-pty/build/Release/pty.node",
  "Contents/Resources/app/apps/server/node_modules/node-pty/build/Release/spawn-helper",
  // Its libraries and helpers are found inside it and signed just before it.
  ELECTRON_FRAMEWORK,
  // The updater frameworks ship linker-adhoc signatures that strict
  // verification refuses ("code has no resources but signature indicates they
  // must be present" at ReactiveObjC), so they are re-signed like every other
  // nested payload. ShipIt lives inside Squirrel's resources and goes first.
  "Contents/Frameworks/Mantle.framework",
  "Contents/Frameworks/ReactiveObjC.framework",
  "Contents/Frameworks/Squirrel.framework/Versions/A/Resources/ShipIt",
  "Contents/Frameworks/Squirrel.framework",
  "Contents/Frameworks/Octant Helper.app",
  "Contents/Frameworks/Octant Helper (GPU).app",
  "Contents/Frameworks/Octant Helper (Plugin).app",
  "Contents/Frameworks/Octant Helper (Renderer).app",
] as const;

/**
 * Vendored tools whose binaries are not listed above.
 *
 * Their file set changes with each pinned release, so they are found by content
 * at signing time. Notarization rejected the `serve-sim` camera helper, its
 * injector dylib, its accessibility helper, and its native module when they
 * kept their upstream ad-hoc signatures (no Developer ID, no hardened runtime,
 * no secure timestamp).
 */
export const MANAGED_TOOLS_PATH = "Contents/Resources/managed-tools";

/**
 * The bundled TypeScript language server, a Mach-O executable the host runs
 * as a confined child for the Code editor. Notarization refuses any
 * executable in the bundle without a Developer ID signature, the hardened
 * runtime, and a secure timestamp, so it is signed like the vendored tools:
 * without Octant's entitlements, because it compiles no JavaScript and
 * records nothing, and an entitlement would only widen what it may do.
 */
export const BUNDLED_LANGUAGE_SERVER_SIGNING_PATH =
  "Contents/Resources/app/apps/server/node_modules/@typescript/typescript-darwin-arm64/lib/tsc";

/**
 * The helper that enters a command's sandbox before running it. Apple refused
 * every macOS Nightly from 18 to 25 November 2026 because it shipped unsigned.
 * It takes none of Octant's entitlements: it compiles no JavaScript and records
 * nothing, and it starts the commands the sandbox exists to hold.
 */
export const SANDBOX_SCOPE_SIGNING_PATH = "Contents/Resources/native/octant-sandbox-scope";

/**
 * The on-device speech helper. It takes none of Octant's entitlements: it
 * compiles no JavaScript and never opens the microphone; it reads a clip the
 * person already recorded.
 */
export const SPEECH_HELPER_SIGNING_PATH = "Contents/Resources/native/octant-speech-helper";

/**
 * The FIDO USB HID helper. It takes none of Octant's entitlements: it compiles
 * no JavaScript and opens only USB HID devices matching FIDO usage page 0xF1D0.
 */
export const FIDO_HELPER_SIGNING_PATH = "Contents/Resources/native/octant-fido-helper";

// Thin 64-bit Mach-O and universal (fat, 32- and 64-bit offset) binaries, in
// either byte order.
const MACH_O_MAGIC = new Set([
  0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca,
]);

/** Every Mach-O file under `root`, deepest first; none when `root` is absent. */
export async function findMachOFiles(root: string): Promise<ReadonlyArray<string>> {
  let entries;
  try {
    entries = await readdir(root, { recursive: true, withFileTypes: true });
  } catch {
    return [];
  }
  const found: Array<string> = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const handle = await open(path, "r");
    try {
      const header = Buffer.alloc(4);
      const { bytesRead } = await handle.read(header, 0, 4, 0);
      if (bytesRead === 4 && MACH_O_MAGIC.has(header.readUInt32BE(0))) found.push(path);
    } finally {
      await handle.close();
    }
  }
  return found.sort((a, b) => b.split("/").length - a.split("/").length || a.localeCompare(b));
}

/** The Electron framework's own Mach-O files inside `bundle`, deepest first. */
async function findElectronFrameworkPayloads(bundle: string): Promise<ReadonlyArray<string>> {
  const found: Array<string> = [];
  for (const directory of ELECTRON_FRAMEWORK_PAYLOAD_DIRECTORIES) {
    found.push(...(await findMachOFiles(`${bundle}/${directory}`)));
  }
  return found;
}

export interface SigningCredentials {
  /** The Developer ID Application identity, as `security find-identity` names it. */
  readonly identity: string;
  /** A `notarytool` keychain profile the maintainer stored ahead of time. */
  readonly notaryProfile: string;
  readonly teamId: string;
  /**
   * The Developer ID provisioning profile that authorizes Octant's passkey
   * Keychain group, as a file path. Optional: without it Stable signs exactly
   * as before and serves no passkeys.
   */
  readonly passkeyProfile?: string;
}

export type SigningCredentialsResolution =
  | { readonly kind: "available"; readonly credentials: SigningCredentials }
  | { readonly kind: "absent"; readonly missing: ReadonlyArray<string> };

export const SIGNING_ENVIRONMENT_VARIABLES = [
  "OCTANT_SIGNING_IDENTITY",
  "OCTANT_NOTARY_PROFILE",
  "OCTANT_SIGNING_TEAM_ID",
] as const;

/** Optional; see `SigningCredentials.passkeyProfile`. */
export const PASSKEY_PROFILE_ENVIRONMENT_VARIABLE = "OCTANT_PASSKEY_PROVISIONING_PROFILE";

/**
 * Read signing credentials from the environment, reporting exactly what is
 * missing.
 *
 * Absent is a first-class answer rather than an error: a contributor packaging
 * locally has no certificate and should still get a working app, as long as
 * nobody can mistake it for a release. What turns absence into a failure is
 * `requireSigned`, not this.
 */
export function resolveSigningCredentials(
  environment: Record<string, string | undefined>,
): SigningCredentialsResolution {
  const read = (name: string): string => (environment[name] ?? "").trim();
  const missing = SIGNING_ENVIRONMENT_VARIABLES.filter((name) => read(name) === "");
  if (missing.length > 0) return { kind: "absent", missing };
  const passkeyProfile = read(PASSKEY_PROFILE_ENVIRONMENT_VARIABLE);
  return {
    kind: "available",
    credentials: {
      identity: read("OCTANT_SIGNING_IDENTITY"),
      notaryProfile: read("OCTANT_NOTARY_PROFILE"),
      teamId: read("OCTANT_SIGNING_TEAM_ID"),
      ...(passkeyProfile === "" ? {} : { passkeyProfile }),
    },
  };
}

/**
 * Whether this build must be signed.
 *
 * A release is declared, never inferred. Inferring it from "credentials happen
 * to be present" would mean a release quietly became unsigned the day a secret
 * failed to load, which is exactly the failure this flag exists to make loud.
 */
export function requireSigned(environment: Record<string, string | undefined>): boolean {
  return (environment.OCTANT_RELEASE_BUILD ?? "").trim() === "1";
}

export function createCodesignArgv(input: {
  readonly identity: string;
  readonly target: string;
  /** Omitted for vendored tools, which get no exceptions to the hardened runtime. */
  readonly entitlements?: string;
}): ReadonlyArray<string> {
  return [
    "/usr/bin/codesign",
    "--force",
    // Hardened runtime is what notarization requires and what makes the
    // entitlements below meaningful rather than advisory.
    "--options",
    "runtime",
    "--timestamp",
    ...(input.entitlements === undefined ? [] : ["--entitlements", input.entitlements]),
    "--sign",
    input.identity,
    input.target,
  ];
}

/** Verify what was signed, rather than trusting that `codesign` exited zero. */
export function createVerifyArgv(target: string): ReadonlyArray<string> {
  return ["/usr/bin/codesign", "--verify", "--deep", "--strict", "--verbose=2", target];
}

export function createNotarizeArgv(input: {
  readonly archivePath: string;
  readonly notaryProfile: string;
}): ReadonlyArray<string> {
  return [
    "/usr/bin/xcrun",
    "notarytool",
    "submit",
    input.archivePath,
    "--keychain-profile",
    input.notaryProfile,
    // Without this the pipeline would report success while the submission was
    // still in a queue, and staple a ticket that does not exist yet.
    "--wait",
    "--output-format",
    "json",
  ];
}

export function createNotarizationLogArgv(input: {
  readonly submissionId: string;
  readonly notaryProfile: string;
}): ReadonlyArray<string> {
  return [
    "/usr/bin/xcrun",
    "notarytool",
    "log",
    input.submissionId,
    "--keychain-profile",
    input.notaryProfile,
  ];
}

export function createStapleArgv(appPath: string): ReadonlyArray<string> {
  return ["/usr/bin/xcrun", "stapler", "staple", appPath];
}

/** Zip preserving symlinks and metadata, which a plain `zip` would flatten. */
export function createArchiveArgv(input: {
  readonly appPath: string;
  readonly archivePath: string;
}): ReadonlyArray<string> {
  return [
    "/usr/bin/ditto",
    "-c",
    "-k",
    "--keepParent",
    "--sequesterRsrc",
    input.appPath,
    input.archivePath,
  ];
}

/**
 * Where macOS looks for the profile that authorizes a provisioning-backed
 * entitlement. Without it macOS ignores `keychain-access-groups`, or refuses
 * to launch an app that claims the group.
 */
export const EMBEDDED_PROVISIONING_PROFILE_PATH = "Contents/embedded.provisionprofile";

/** Decode a provisioning profile's signed envelope into its plist. */
export function createProvisioningProfileDecodeArgv(input: {
  readonly profilePath: string;
  readonly outputPath: string;
}): ReadonlyArray<string> {
  return ["/usr/bin/security", "cms", "-D", "-i", input.profilePath, "-o", input.outputPath];
}

/** Reads one top-level field of a decoded profile onto standard output. */
export function createProfileFieldArgv(
  plistPath: string,
  key: "Entitlements" | "ExpirationDate" | "Platform" | "ProvisionsAllDevices",
  format: "json" | "raw",
): ReadonlyArray<string> {
  return ["/usr/bin/plutil", "-extract", key, format, "-o", "-", plistPath];
}

/**
 * True for a Developer ID profile for macOS that has not expired. macOS
 * refuses to launch an app whose embedded profile has expired, names another
 * platform, or lists devices (a development profile), so a profile like that
 * would turn a signed release into one that never opens.
 */
export function passkeyProfileFits(
  profile: {
    /** `ExpirationDate` as `plutil -extract … raw` prints it (ISO 8601). */
    readonly expiration: string;
    /** `Platform`, as JSON. */
    readonly platforms: unknown;
    /** `ProvisionsAllDevices` as `plutil -extract … raw` prints it. */
    readonly allDevices: string;
  },
  now: Date,
): boolean {
  const expires = Date.parse(profile.expiration.trim());
  return (
    Number.isFinite(expires) &&
    expires > now.getTime() &&
    Array.isArray(profile.platforms) &&
    profile.platforms.includes("OSX") &&
    profile.allDevices.trim() === "true"
  );
}

export function createCopyArgv(input: {
  readonly from: string;
  readonly to: string;
}): ReadonlyArray<string> {
  return ["/bin/cp", input.from, input.to];
}

/** The profile file's SHA-256, as `shasum` prints it (`<hex>  <path>`). */
export function createProfileDigestArgv(profilePath: string): ReadonlyArray<string> {
  return ["/usr/bin/shasum", "-a", "256", profilePath];
}

async function profileDigest(
  runForOutput: CommandOutputRunner,
  profilePath: string,
): Promise<string | undefined> {
  const read = await runForOutput(createProfileDigestArgv(profilePath));
  const digest = read.exitCode === 0 ? read.stdout.trim().split(/\s+/)[0] : undefined;
  return digest !== undefined && /^[0-9a-f]{64}$/.test(digest) ? digest : undefined;
}

/** Octant's own passkey Keychain group for a team and bundle. */
function passkeyKeychainGroup(app: { readonly teamId: string; readonly bundleId: string }) {
  return `${app.teamId}.${app.bundleId}.webauthn`;
}

const TEAM_ID = /^[A-Z0-9]{10}$/;

/** True when a profile entry names the value exactly or by a prefix ending in `*`. */
function profileEntryCovers(entry: unknown, value: string): boolean {
  return (
    typeof entry === "string" &&
    (entry === value || (entry.endsWith("*") && value.startsWith(entry.slice(0, -1))))
  );
}

/**
 * The Keychain group passkeys are kept in, when the profile authorizes it,
 * or undefined. A profile lists groups exactly or by a prefix ending in `*`.
 * The profile must also be issued to this team and this App ID: macOS refuses
 * to launch an app whose embedded profile names another one, so a profile
 * for a different App ID would turn a signed release into one that never opens.
 */
export function passkeyKeychainGroupFromProfile(
  entitlements: unknown,
  app: { readonly teamId: string; readonly bundleId: string },
): string | undefined {
  if (!TEAM_ID.test(app.teamId) || typeof entitlements !== "object" || entitlements === null)
    return undefined;
  const profile = entitlements as {
    readonly "keychain-access-groups"?: unknown;
    readonly "com.apple.application-identifier"?: unknown;
    readonly "com.apple.developer.team-identifier"?: unknown;
  };
  if (profile["com.apple.developer.team-identifier"] !== app.teamId) return undefined;
  if (
    !profileEntryCovers(
      profile["com.apple.application-identifier"],
      `${app.teamId}.${app.bundleId}`,
    )
  )
    return undefined;
  const listed = profile["keychain-access-groups"];
  if (!Array.isArray(listed)) return undefined;
  const group = passkeyKeychainGroup(app);
  return listed.some((entry: unknown) => profileEntryCovers(entry, group)) ? group : undefined;
}

/** Apple's entitlement for a browser that asks for passkeys on a site's behalf. */
export const BROWSER_PASSKEY_ENTITLEMENT = "com.apple.developer.web-browser.public-key-credential";

/** True only when the profile grants Apple's browser passkey entitlement. */
export function browserPasskeysGrantedByProfile(entitlements: unknown): boolean {
  return (
    typeof entitlements === "object" &&
    entitlements !== null &&
    (entitlements as { readonly [BROWSER_PASSKEY_ENTITLEMENT]?: unknown })[
      BROWSER_PASSKEY_ENTITLEMENT
    ] === true
  );
}

/**
 * The app bundle's own entitlements when it keeps passkeys: the shared file's
 * keys plus the application and team identifiers and the one Keychain group.
 * Nested payloads keep the shared file; only the app reads the Keychain.
 */
export function createPasskeyEntitlements(
  baseText: string,
  app: {
    readonly teamId: string;
    readonly bundleId: string;
    readonly keychainGroup: string;
    /** Apple's browser passkey entitlement, only when the profile grants it. */
    readonly browserPasskeys?: boolean;
  },
): string {
  const close = baseText.lastIndexOf("</dict>");
  if (close === -1) throw new Error("The entitlements file has no top-level dict.");
  const keys = [
    "    <!-- Passkeys: added for the app bundle alone, from the provisioning profile. -->",
    "    <key>com.apple.application-identifier</key>",
    `    <string>${app.teamId}.${app.bundleId}</string>`,
    "    <key>com.apple.developer.team-identifier</key>",
    `    <string>${app.teamId}</string>`,
    "    <key>keychain-access-groups</key>",
    "    <array>",
    `      <string>${app.keychainGroup}</string>`,
    "    </array>",
    ...(app.browserPasskeys === true
      ? [`    <key>${BROWSER_PASSKEY_ENTITLEMENT}</key>`, "    <true/>"]
      : []),
  ];
  const line = baseText.lastIndexOf("\n", close) + 1;
  return `${baseText.slice(0, line)}${keys.join("\n")}\n${baseText.slice(line)}`;
}

/** What a Stable build signed for passkeys carries. */
export interface PasskeySigning {
  readonly profilePath: string;
  /**
   * The SHA-256 of the profile file that was checked. Signing copies the file
   * into the app only while it still has this digest, so the embedded profile
   * is the one the manifest was written for.
   */
  readonly profileSha256: string;
  readonly keychainGroup: string;
  /** The profile grants Apple's browser passkey entitlement: system passkeys are served. */
  readonly systemPasskeys: boolean;
}

export type PasskeySigningResolution =
  | { readonly kind: "on"; readonly signing: PasskeySigning }
  | {
      readonly kind: "off";
      readonly reason:
        | "no-profile"
        | "not-stable"
        | "profile-unreadable"
        | "profile-unfit"
        | "not-authorized";
    };

/**
 * Read the passkey profile with macOS's own tools and decide whether this
 * Stable build keeps passkeys. Off is the answer for every doubt: the build
 * then signs as before and its manifest names no group.
 */
export async function resolvePasskeySigning(input: {
  readonly credentials: SigningCredentials;
  readonly identity: DesktopIdentity;
  readonly run: CommandRunner;
  readonly runForOutput: CommandOutputRunner;
  readonly now?: Date;
}): Promise<PasskeySigningResolution> {
  const profilePath = input.credentials.passkeyProfile;
  if (profilePath === undefined) return { kind: "off", reason: "no-profile" };
  if (input.identity.flavor !== "stable") return { kind: "off", reason: "not-stable" };
  const directory = await mkdtemp(join(tmpdir(), "octant-passkey-profile-"));
  try {
    const decoded = join(directory, "profile.plist");
    let entitlements: unknown;
    let fits: boolean;
    let profileSha256: string | undefined;
    try {
      profileSha256 = await profileDigest(input.runForOutput, profilePath);
      if (profileSha256 === undefined) return { kind: "off", reason: "profile-unreadable" };
      await input.run(createProvisioningProfileDecodeArgv({ profilePath, outputPath: decoded }));
      const field = async (
        key: Parameters<typeof createProfileFieldArgv>[1],
        format: Parameters<typeof createProfileFieldArgv>[2],
      ): Promise<string | undefined> => {
        const read = await input.runForOutput(createProfileFieldArgv(decoded, key, format));
        return read.exitCode === 0 ? read.stdout : undefined;
      };
      const read = await field("Entitlements", "json");
      if (read === undefined) return { kind: "off", reason: "profile-unreadable" };
      entitlements = JSON.parse(read);
      const platforms = await field("Platform", "json");
      fits = passkeyProfileFits(
        {
          expiration: (await field("ExpirationDate", "raw")) ?? "",
          platforms: platforms === undefined ? undefined : JSON.parse(platforms),
          allDevices: (await field("ProvisionsAllDevices", "raw")) ?? "",
        },
        input.now ?? new Date(),
      );
    } catch {
      return { kind: "off", reason: "profile-unreadable" };
    }
    if (!fits) return { kind: "off", reason: "profile-unfit" };
    const keychainGroup = passkeyKeychainGroupFromProfile(entitlements, {
      teamId: input.credentials.teamId,
      bundleId: input.identity.bundleId,
    });
    return keychainGroup === undefined
      ? { kind: "off", reason: "not-authorized" }
      : {
          kind: "on",
          signing: {
            profilePath,
            profileSha256,
            keychainGroup,
            systemPasskeys: browserPasskeysGrantedByProfile(entitlements),
          },
        };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** The one line a build prints when a passkey profile was given but is not used. */
export function passkeysOffMessage(resolution: PasskeySigningResolution): string | undefined {
  if (resolution.kind === "on" || resolution.reason === "no-profile") return undefined;
  const why = {
    "not-stable": "only Stable keeps passkeys",
    "profile-unreadable": "the provisioning profile could not be read",
    "profile-unfit":
      "the provisioning profile has expired, is not for macOS, or is not a Developer ID profile",
    "not-authorized": "the provisioning profile does not authorize Octant's Keychain group",
  }[resolution.reason];
  return `Passkeys are off in this build: ${why}.`;
}

export type CommandRunner = (argv: ReadonlyArray<string>) => Promise<void>;
export interface CommandOutput {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}
export type CommandOutputRunner = (argv: ReadonlyArray<string>) => Promise<CommandOutput>;

export interface NotarizationSubmission {
  readonly id: string;
  readonly status: string;
}

export function parseNotarizationSubmission(output: string): NotarizationSubmission {
  const value: unknown = JSON.parse(output);
  if (
    typeof value !== "object" ||
    value === null ||
    !("id" in value) ||
    typeof value.id !== "string" ||
    value.id.trim() === ""
  ) {
    throw new Error("Apple notarization did not return a submission id.");
  }
  if (!("status" in value) || typeof value.status !== "string" || value.status.trim() === "") {
    throw new Error("Apple notarization did not return a status.");
  }
  return { id: value.id, status: value.status };
}

/**
 * Sign every nested payload, then the bundle, then notarize, staple and
 * re-archive.
 *
 * The order is the point: `codesign` seals a bundle including whatever is
 * inside it, so a nested binary signed afterwards invalidates the outer seal.
 * Verification runs against the finished bundle rather than being assumed from
 * exit codes. The archive the notary service is given is built before the
 * staple, because the ticket does not exist yet; the archive that ships is
 * built after it, because a ticket stapled into the bundle after the archive
 * was written is not in the archive, and the app inside it would have to reach
 * Apple before it could launch.
 */
export async function signAndNotarizeDesktop(input: {
  readonly repositoryRoot: string;
  readonly appPath: string;
  readonly archivePath: string;
  readonly credentials: SigningCredentials;
  readonly identity?: DesktopIdentity;
  /** Stable only; absent, the app is signed exactly as before. */
  readonly passkeys?: PasskeySigning;
  readonly run: CommandRunner;
  readonly runForOutput: CommandOutputRunner;
}): Promise<void> {
  const identity = input.identity ?? desktopIdentity("stable");
  if (input.passkeys !== undefined && identity.flavor !== "stable")
    throw new Error("Only Stable keeps passkeys.");
  const temporary =
    input.passkeys === undefined
      ? undefined
      : await mkdtemp(join(tmpdir(), "octant-passkey-entitlements-"));
  try {
    await signAndNotarizeBundle(input, identity, temporary);
  } finally {
    if (temporary !== undefined) await rm(temporary, { recursive: true, force: true });
  }
}

async function signAndNotarizeBundle(
  input: Parameters<typeof signAndNotarizeDesktop>[0],
  identity: DesktopIdentity,
  temporary: string | undefined,
): Promise<void> {
  const entitlements = resolve(input.repositoryRoot, ENTITLEMENTS_PATH);
  // The app bundle alone gets the passkey keys; the profile that authorizes
  // them is in place before anything is sealed.
  let appEntitlements = entitlements;
  if (input.passkeys !== undefined && temporary !== undefined) {
    if (
      (await profileDigest(input.runForOutput, input.passkeys.profilePath)) !==
      input.passkeys.profileSha256
    )
      throw new Error(
        "The passkey provisioning profile changed after packaging read it. Package again.",
      );
    await input.run(
      createCopyArgv({
        from: input.passkeys.profilePath,
        to: `${input.appPath}/${EMBEDDED_PROVISIONING_PROFILE_PATH}`,
      }),
    );
    appEntitlements = join(temporary, "entitlements.plist");
    await writeFile(
      appEntitlements,
      createPasskeyEntitlements(await readFile(entitlements, "utf8"), {
        teamId: input.credentials.teamId,
        bundleId: identity.bundleId,
        keychainGroup: input.passkeys.keychainGroup,
        browserPasskeys: input.passkeys.systemPasskeys,
      }),
      "utf8",
    );
  }
  // Both apps carry the worker runtime; it is signed before the app that seals it.
  {
    const runtime = `${input.appPath}/${DESKTOP_NODE_RUNTIME_APP}`;
    for (const path of SIGNING_ORDER.filter((path) => path.startsWith("Contents/Frameworks/"))) {
      if (path === ELECTRON_FRAMEWORK) {
        for (const target of await findElectronFrameworkPayloads(runtime)) {
          await input.run(
            createCodesignArgv({ identity: input.credentials.identity, target, entitlements }),
          );
        }
      }
      await input.run(
        createCodesignArgv({
          identity: input.credentials.identity,
          target: `${runtime}/${path.replace("Octant Helper", `${DESKTOP_NODE_RUNTIME_NAME} Helper`)}`,
          entitlements,
        }),
      );
    }
    await input.run(
      createCodesignArgv({ identity: input.credentials.identity, target: runtime, entitlements }),
    );
  }

  // Vendored tools are signed without Octant's entitlements: JIT, unsigned
  // executable memory, and audio input are exceptions Electron and dictation
  // need, not these helpers.
  for (const target of await findMachOFiles(`${input.appPath}/${MANAGED_TOOLS_PATH}`)) {
    await input.run(createCodesignArgv({ identity: input.credentials.identity, target }));
  }
  for (const path of [
    BUNDLED_LANGUAGE_SERVER_SIGNING_PATH,
    SANDBOX_SCOPE_SIGNING_PATH,
    SPEECH_HELPER_SIGNING_PATH,
    FIDO_HELPER_SIGNING_PATH,
  ]) {
    await input.run(
      createCodesignArgv({
        identity: input.credentials.identity,
        target: `${input.appPath}/${packagedNativePath(path)}`,
      }),
    );
  }
  for (const relativePath of SIGNING_ORDER) {
    if (relativePath === ELECTRON_FRAMEWORK) {
      for (const target of await findElectronFrameworkPayloads(input.appPath)) {
        await input.run(
          createCodesignArgv({ identity: input.credentials.identity, target, entitlements }),
        );
      }
    }
    await input.run(
      createCodesignArgv({
        identity: input.credentials.identity,
        target: `${input.appPath}/${packagedNativePath(relativePath).replace("Contents/Frameworks/Octant Helper", `Contents/Frameworks/${identity.productName} Helper`)}`,
        entitlements,
      }),
    );
  }
  await input.run(
    createCodesignArgv({
      identity: input.credentials.identity,
      target: input.appPath,
      entitlements: appEntitlements,
    }),
  );
  await input.run(createVerifyArgv(input.appPath));
  await input.run(createArchiveArgv({ appPath: input.appPath, archivePath: input.archivePath }));
  const notarizationCommand = createNotarizeArgv({
    archivePath: input.archivePath,
    notaryProfile: input.credentials.notaryProfile,
  });
  const notarizationResult = await input.runForOutput(notarizationCommand);
  const submission = parseNotarizationSubmission(notarizationResult.stdout);
  if (notarizationResult.exitCode !== 0 || submission.status !== "Accepted") {
    await input.run(
      createNotarizationLogArgv({
        submissionId: submission.id,
        notaryProfile: input.credentials.notaryProfile,
      }),
    );
    throw new Error(
      `Apple notarization returned ${submission.status} for submission ${submission.id}.`,
    );
  }
  await input.run(createStapleArgv(input.appPath));
  await input.run(createArchiveArgv({ appPath: input.appPath, archivePath: input.archivePath }));
}
