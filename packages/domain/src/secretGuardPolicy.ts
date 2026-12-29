import type {
  BuiltInProtectedFilesId,
  ProtectedFilesChannel,
} from "@octant/contracts/protected-files";

/**
 * The secret guard: one list of secret files that Octant's own tools never read
 * or write at any guardrail level, and that no runtime, and no command a
 * runtime runs, may read or write below Full access. Full access is no
 * sandbox: there the list is a soft guard (Octant's tools, tags from the
 * Judge and Watcher, redaction) and a shell command can read the files
 * (maintainer decision, 2026-10-31: "softer guard — full access is full
 * access").
 *
 * Friction stays low because the work these files serve goes through a channel
 * instead of the file: SSH through the agent socket, Git over HTTPS through the
 * system credential helper, keys through the credential broker. So the list
 * names what a channel replaces, and leaves readable what tools need to work at
 * all: SSH `config`, `known_hosts`, and public keys stay readable.
 *
 * This module is the list and its meaning. Turning it into Seatbelt rules or
 * Bubblewrap covers is the host's job, because only the host can see which of
 * the files exist.
 */

/**
 * `win32` entries are home-relative like the others, spelled with `/`; a
 * Windows path is compared in the form `windowsGuardPath` gives it.
 */
export type SecretGuardPlatform = "darwin" | "linux" | "win32";

/** Where an entry's path is rooted. */
export type ProtectedFilesBase = "home" | "data" | "runtime";

export type ProtectedFilesEntry =
  /** A file, or a folder and everything beneath it. */
  | { readonly kind: "path"; readonly base: ProtectedFilesBase; readonly path: string }
  /**
   * Files at most `depth` levels below `directory` whose name matches `name`,
   * a POSIX extended regular expression body (no anchors, no `/`). The same
   * text is used by Seatbelt's regex filter and by a JavaScript `RegExp`, so
   * it stays inside the syntax both accept: no look-around, no back-references.
   */
  | {
      readonly kind: "names";
      readonly base: ProtectedFilesBase;
      readonly directory: string;
      readonly name: string;
      readonly depth: number;
      /**
       * Names, at the same depths, that stay reachable although `name`
       * matches them. Applied only where the launch could reach them anyway,
       * so an exception never widens what a launch may read. The same syntax
       * limits apply as to `name`; Seatbelt also has no `{m,n}` intervals.
       */
      readonly except?: string;
    };

export interface ProtectedFilesRule {
  readonly id: BuiltInProtectedFilesId;
  readonly label: string;
  readonly channel: ProtectedFilesChannel;
  /**
   * Whether a runtime's own account paths are exempt. Only sign-ins are: a
   * runtime may read its own sign-in and no other tool's, and never an SSH key
   * or a cloud credential whatever it was granted.
   */
  readonly ownAccountExempt: boolean;
  readonly entries: ReadonlyArray<ProtectedFilesEntry>;
}

const home = (path: string): ProtectedFilesEntry => ({ kind: "path", base: "home", path });
const names = (
  directory: string,
  name: string,
  depth: number,
  options: { readonly base?: ProtectedFilesBase; readonly except?: string } = {},
): ProtectedFilesEntry => ({
  kind: "names",
  base: options.base ?? "home",
  directory,
  name,
  depth,
  ...(options.except === undefined ? {} : { except: options.except }),
});

/** The login keychain database and its SQLite companions. */
export const LOGIN_KEYCHAIN_NAME = "login\\.keychain-db(-wal|-shm|-journal)?";

/**
 * A file name starting `id_`; its `.pub` companion is the exception. The
 * exception is a separate pattern rather than one expression that excludes
 * `.pub`: Seatbelt's regex filter has no interval syntax, and measured on
 * macOS 27 an alternation of the form `[^/]*[^./][^/][^/][^/]$` matched
 * `id_test.pub`, so the one-expression form denied public keys too.
 */
export const SSH_PRIVATE_KEY_NAME = "id_[^/]*";
export const SSH_PUBLIC_KEY_NAME = "[^/]*\\.pub";

/** One browser engine family's profile stores: cookies, saved passwords, and autofill. */
const PROFILE_STORE_NAME =
  "(Cookies|Login Data|Login Data For Account|Web Data|Safe Browsing Cookies)(-journal|-wal|-shm)?";
/** The other engine family's profile stores: cookies, saved logins, and the key database. */
const PROFILE_LOGIN_STORE_NAME =
  "(cookies\\.sqlite|logins\\.json|key[34]\\.db|signons\\.sqlite)(-wal|-shm)?";

function builtInRules(platform: SecretGuardPlatform): ReadonlyArray<ProtectedFilesRule> {
  const darwin = platform === "darwin";
  const win32 = platform === "win32";
  return [
    {
      id: "ssh-private-keys",
      label: "SSH private keys",
      channel: "ssh-agent",
      ownAccountExempt: false,
      entries: [
        names(".ssh", SSH_PRIVATE_KEY_NAME, 2, { except: SSH_PUBLIC_KEY_NAME }),
        names(".ssh", "[^/]*\\.(pem|key|p12|pfx|ppk)", 2),
        names(".ssh", "identity", 1),
      ],
    },
    {
      id: "cloud-credentials",
      label: "Cloud command-line credentials",
      channel: "credential-broker",
      ownAccountExempt: false,
      entries: [
        home(".aws/credentials"),
        home(".aws/sso/cache"),
        home(".aws/cli/cache"),
        ...[
          "credentials.db",
          "access_tokens.db",
          "application_default_credentials.json",
          "legacy_credentials",
        ].map((name) => home(`${win32 ? "AppData/Roaming/gcloud" : ".config/gcloud"}/${name}`)),
        home(".azure/msal_token_cache.json"),
        home(".azure/msal_token_cache.bin"),
        home(".azure/accessTokens.json"),
        home(".azure/service_principal_entries.json"),
      ],
    },
    {
      id: "cluster-configuration",
      label: "Cluster configuration",
      channel: "credential-broker",
      ownAccountExempt: false,
      entries: [home(".kube/config")],
    },
    {
      id: "container-registry-sign-in",
      label: "Container registry sign-in",
      channel: "credential-broker",
      ownAccountExempt: false,
      entries: [home(".docker/config.json")],
    },
    {
      id: "package-registry-tokens",
      label: "Package registry tokens",
      channel: "credential-broker",
      ownAccountExempt: false,
      entries: [
        home(".npmrc"),
        home(".pypirc"),
        home(".gem/credentials"),
        home(".cargo/credentials"),
        home(".cargo/credentials.toml"),
      ],
    },
    {
      id: "git-credential-files",
      label: "Git and network credential files",
      channel: "git-credential-helper",
      ownAccountExempt: false,
      entries: [
        home(".git-credentials"),
        home(".config/git/credentials"),
        home(".netrc"),
        // Git for Windows and curl read `_netrc` in the home folder there.
        ...(win32 ? [home("_netrc")] : []),
      ],
    },
    {
      id: "forge-cli-sign-in",
      label: "Forge command-line sign-in",
      channel: "git-credential-helper",
      ownAccountExempt: false,
      entries: [home(win32 ? "AppData/Roaming/GitHub CLI/hosts.yml" : ".config/gh/hosts.yml")],
    },
    {
      id: "keychains-and-vaults",
      label: "Keychains and password vaults",
      channel: "keychain-api",
      ownAccountExempt: false,
      entries: darwin
        ? [
            // The login keychain itself stays readable: the Security framework
            // opens it in the calling process, so `git credential-osxkeychain`,
            // `security`, and a runtime's own Keychain sign-in fail without it.
            // Its items stay encrypted and unlock only through that service.
            names("Library/Keychains", "[^/]*", 3, { except: LOGIN_KEYCHAIN_NAME }),
            home(
              "Library/Group Containers/2BUA8C4S2C.com.1password/Library/Application Support/1Password/Data",
            ),
            home("Library/Application Support/1Password"),
            home("Library/Application Support/Bitwarden"),
            home(
              "Library/Containers/com.bitwarden.desktop/Data/Library/Application Support/Bitwarden",
            ),
          ]
        : win32
          ? [
              // Credential Manager and DPAPI answer through their system
              // services, not by the caller opening these folders, so `git
              // credential-manager` and a runtime's own sign-in keep working.
              home("AppData/Roaming/Microsoft/Credentials"),
              home("AppData/Local/Microsoft/Credentials"),
              home("AppData/Roaming/Microsoft/Protect"),
              home("AppData/Roaming/Microsoft/Vault"),
              home("AppData/Local/Microsoft/Vault"),
              home("AppData/Local/1Password"),
              home("AppData/Roaming/Bitwarden"),
            ]
          : [home(".local/share/keyrings"), home(".config/1Password"), home(".config/Bitwarden")],
    },
    {
      id: "browser-cookies-and-logins",
      label: "Browser cookies and saved logins",
      channel: "none",
      ownAccountExempt: false,
      entries: darwin
        ? [
            names("Library/Application Support", PROFILE_STORE_NAME, 5),
            names("Library/Application Support/Firefox/Profiles", PROFILE_LOGIN_STORE_NAME, 2),
            home("Library/Cookies"),
            home("Library/Containers/com.apple.Safari/Data/Library/Cookies"),
            // Desktop chat apps are embedded browser profiles: their Cookies
            // already match the profile stores above, but each keeps its
            // signed-in session token in Local Storage, which replays as the
            // person. Only that folder is listed; the rest of each app's
            // settings stay readable.
            home("Library/Application Support/Slack/Local Storage"),
            home(
              "Library/Containers/com.tinyspeck.slackmacgap/Data/Library/Application Support/Slack/Local Storage",
            ),
            home("Library/Application Support/discord/Local Storage"),
          ]
        : win32
          ? [
              // `AppData/Local/Google/Chrome/User Data/Default/Network/Cookies`
              // is six levels down, one more than the macOS spelling.
              names("AppData/Local", PROFILE_STORE_NAME, 6),
              names("AppData/Roaming", PROFILE_STORE_NAME, 6),
              names("AppData/Roaming/Mozilla/Firefox/Profiles", PROFILE_LOGIN_STORE_NAME, 2),
              home("AppData/Roaming/Slack/Local Storage"),
              home("AppData/Roaming/discord/Local Storage"),
            ]
          : [
              names(".config", PROFILE_STORE_NAME, 5),
              names(".mozilla/firefox", PROFILE_LOGIN_STORE_NAME, 2),
              home(".config/Slack/Local Storage"),
              home(".config/discord/Local Storage"),
            ],
    },
    {
      id: "octant-credentials",
      label: "Octant credentials and key files",
      channel: "credential-broker",
      ownAccountExempt: false,
      entries: [
        { kind: "path", base: "data", path: "octant-bridge-secret" },
        { kind: "path", base: "data", path: "remote" },
        { kind: "path", base: "data", path: "integrations" },
        { kind: "path", base: "data", path: "harness/cloud-cli" },
        names("", "[^/]*\\.secret", 1, { base: "runtime" }),
        // Secrets a person gave a thread: the runtime directory, or the data
        // directory on Windows, which has no runtime directory.
        { kind: "path", base: "runtime", path: "thread-secrets" },
        { kind: "path", base: "data", path: "thread-secrets" },
      ],
    },
    {
      id: "provider-sign-ins",
      label: "Provider sign-ins",
      channel: "provider-sign-in",
      ownAccountExempt: true,
      entries: [
        home(".claude/.credentials.json"),
        home(".codex/auth.json"),
        home(".local/share/opencode/auth.json"),
        home(".gemini/oauth_creds.json"),
        home(".qwen/oauth_creds.json"),
        home(".pi/agent/auth.json"),
        home(".config/github-copilot/hosts.json"),
        home(".config/github-copilot/apps.json"),
        ...(win32
          ? [
              home("AppData/Local/github-copilot/hosts.json"),
              home("AppData/Local/github-copilot/apps.json"),
            ]
          : []),
        // Octant's managed account homes, one per provider account. A runtime
        // is launched with its own one re-allowed.
        { kind: "path", base: "data", path: "providers" },
      ],
    },
  ];
}

export function builtInProtectedFiles(
  platform: SecretGuardPlatform,
): ReadonlyArray<ProtectedFilesRule> {
  return builtInRules(platform);
}

export interface ProtectedFilesLocations {
  readonly platform: SecretGuardPlatform;
  readonly home: string;
  /** Octant's data directory; absent where the host has not resolved one. */
  readonly dataDirectory?: string | undefined;
  /** Octant's owner-only runtime directory. */
  readonly runtimeDirectory?: string | undefined;
}

/** What the person changed: paths added, and built-in groups removed after confirming. */
export interface ProtectedFilesChoice {
  readonly added: ReadonlyArray<string>;
  readonly removed: ReadonlyArray<BuiltInProtectedFilesId>;
}

export const NO_PROTECTED_FILES_CHANGES: ProtectedFilesChoice = { added: [], removed: [] };

/** An entry with its base resolved to an absolute location. */
export type ResolvedProtectedEntry = {
  readonly ruleId: BuiltInProtectedFilesId | "added";
  readonly label: string;
  readonly channel: ProtectedFilesChannel;
  readonly ownAccountExempt: boolean;
  /**
   * A Windows entry: its location is in `windowsGuardPath` form, and a path
   * is matched whatever its letter case, as Windows opens it.
   */
  readonly foldCase?: true;
} & (
  | { readonly kind: "path"; readonly path: string }
  | {
      readonly kind: "names";
      readonly directory: string;
      readonly name: string;
      readonly depth: number;
      readonly except?: string;
    }
);

/** The protected list in force on this host: built-ins not removed, plus what was added. */
export function resolveProtectedFiles(
  locations: ProtectedFilesLocations,
  choice: ProtectedFilesChoice,
): ReadonlyArray<ResolvedProtectedEntry> {
  const removed = new Set(choice.removed);
  const resolved: ResolvedProtectedEntry[] = [];
  const win32 = locations.platform === "win32";
  // A Windows base that is not drive-absolute resolves no entry here; the
  // host refuses outright when it cannot spell the home folder this way.
  const located = (base: string | undefined, relative: string): string | undefined => {
    if (base === undefined) return undefined;
    if (!win32) return joinPosix(base, relative);
    const guardBase = windowsGuardPath(base);
    return guardBase === undefined ? undefined : joinPosix(guardBase, relative).toLowerCase();
  };
  for (const rule of builtInRules(locations.platform)) {
    if (removed.has(rule.id)) continue;
    for (const entry of rule.entries) {
      const base = baseDirectory(locations, entry.base);
      const location = located(base, entry.kind === "path" ? entry.path : entry.directory);
      if (location === undefined) continue;
      const meta = {
        ruleId: rule.id,
        label: rule.label,
        channel: rule.channel,
        ownAccountExempt: rule.ownAccountExempt,
        ...(win32 ? { foldCase: true as const } : {}),
      };
      if (entry.kind === "path") {
        resolved.push({ ...meta, kind: "path", path: location });
      } else {
        resolved.push({
          ...meta,
          kind: "names",
          directory: location,
          name: entry.name,
          depth: entry.depth,
          ...(entry.except === undefined ? {} : { except: entry.except }),
        });
      }
    }
  }
  for (const added of choice.added) {
    // An absolute added path is a POSIX path, which names no file on Windows;
    // there only a `~/` path resolves.
    const path = win32
      ? added.trim().startsWith("~/")
        ? located(locations.home, normalizePosix(added.trim().slice(1)).slice(1))
        : undefined
      : expandProtectedPath(added, locations.home);
    if (path === undefined) continue;
    resolved.push({
      ruleId: "added",
      label: "Added by you",
      channel: "none",
      ownAccountExempt: false,
      ...(win32 ? { foldCase: true as const } : {}),
      kind: "path",
      path,
    });
  }
  return resolved;
}

function baseDirectory(
  locations: ProtectedFilesLocations,
  base: ProtectedFilesBase,
): string | undefined {
  switch (base) {
    case "home":
      return locations.home;
    case "data":
      return locations.dataDirectory;
    case "runtime":
      return locations.runtimeDirectory;
  }
}

/** `~/x` against the home folder; an absolute path as it is; anything else refused. */
export function expandProtectedPath(path: string, homeDirectory: string): string | undefined {
  const trimmed = withoutTrailingSlashes(path.trim());
  if (trimmed.startsWith("~/")) return normalizePosix(joinPosix(homeDirectory, trimmed.slice(2)));
  if (trimmed.startsWith("/") && trimmed.length > 1) return normalizePosix(trimmed);
  return undefined;
}

/**
 * The entry that protects `path`, or undefined. `path` is absolute; pass every
 * form the host resolved it to (the lexical path and its real path) so a link
 * into a protected folder is caught. `ownAccountPaths` are the launching
 * runtime's own sign-in locations, exempt only for sign-in entries.
 */
export function protectedEntryFor(
  paths: ReadonlyArray<string>,
  entries: ReadonlyArray<ResolvedProtectedEntry>,
  ownAccountPaths: ReadonlyArray<string> = [],
): ResolvedProtectedEntry | undefined {
  const forms = paths.map(normalizePosix);
  const own = ownAccountPaths.map(normalizePosix);
  const windowsForms = paths.map(windowsComparable);
  const windowsOwn = ownAccountPaths.map(windowsComparable);
  for (const entry of entries) {
    const foldCase = entry.foldCase === true;
    for (const form of foldCase ? windowsForms : forms) {
      if (!entryCovers(entry, form)) continue;
      const owns = foldCase ? windowsOwn : own;
      if (entry.ownAccountExempt && owns.some((owned) => isSameOrInside(form, owned))) continue;
      return entry;
    }
  }
  return undefined;
}

function entryCovers(entry: ResolvedProtectedEntry, path: string): boolean {
  if (entry.kind === "path") return isSameOrInside(path, entry.path);
  if (!isInside(path, entry.directory)) return false;
  const relative = path.slice(entry.directory.length + (entry.directory === "/" ? 0 : 1));
  const segments = relative.split("/");
  if (segments.length > entry.depth) return false;
  const name = segments[segments.length - 1] ?? "";
  const foldCase = entry.foldCase === true;
  if (entry.except !== undefined && wholeName(entry.except, foldCase).test(name)) return false;
  return wholeName(entry.name, foldCase).test(name);
}

function wholeName(pattern: string, foldCase = false): RegExp {
  return new RegExp(`^(?:${pattern})$`, foldCase ? "iu" : "u");
}

/** A path in the form a Windows entry is compared with. */
function windowsComparable(path: string): string {
  return windowsGuardPath(path) ?? normalizePosix(path).toLowerCase();
}

/**
 * The secret guard's spelling of a Windows drive-absolute path, or undefined
 * for any other form. `C:\Users\Ada\.ssh\id_rsa` reads
 * `/c:/users/ada/.ssh/id_rsa`: slashes one way, letters folded (NTFS opens
 * names case-insensitively), `..` resolved without leaving the drive, and each
 * name stripped the way Windows strips it before opening, so `id_rsa.`,
 * `id_rsa ` and the stream `id_rsa::$DATA` all name `id_rsa`. A share, device
 * (`\\?\`) or drive-relative path is not spelled; the host refuses such a
 * path rather than judge it.
 */
export function windowsGuardPath(path: string): string | undefined {
  if (!/^[A-Za-z]:[\\/]/u.test(path)) return undefined;
  const rest = path.slice(3).split(/[\\/]/u).map(windowsName).join("/");
  return `/${path.slice(0, 2)}${normalizePosix(rest)}`.replace(/\/$/u, "").toLowerCase();
}

function windowsName(segment: string): string {
  if (segment === "." || segment === "..") return segment;
  const colon = segment.indexOf(":");
  const name = colon === -1 ? segment : segment.slice(0, colon);
  // One backward pass: a trailing-run regular expression backtracks
  // quadratically on long runs of dots and spaces that end in a letter.
  let end = name.length;
  while (end > 0 && (name.charCodeAt(end - 1) === 46 || name.charCodeAt(end - 1) === 32)) end -= 1;
  return name.slice(0, end);
}

/** The person-facing form of an entry: home-relative where it is. */
export function protectedEntryDisplay(
  entry: ResolvedProtectedEntry,
  homeDirectory: string,
): string {
  const home = entry.foldCase === true ? windowsComparable(homeDirectory) : homeDirectory;
  const shown = (path: string) =>
    isSameOrInside(path, home) && path !== home ? `~/${path.slice(home.length + 1)}` : path;
  if (entry.kind === "path") return shown(entry.path);
  return `${shown(entry.directory)}/${describeNamePattern(entry.name)}`;
}

function describeNamePattern(name: string): string {
  if (name === SSH_PRIVATE_KEY_NAME) return "id_* (not .pub)";
  if (name === "[^/]*") return "* (not the login keychain)";
  if (name === PROFILE_STORE_NAME || name === PROFILE_LOGIN_STORE_NAME)
    return "…/cookie and login stores";
  return name
    .replace(/\[\^\/\]\*/gu, "*")
    .replace(/\\\./gu, ".")
    .replace(/[()]/gu, "");
}

const CHANNEL_GUIDANCE: Record<ProtectedFilesChannel, string> = {
  "ssh-agent":
    "Use SSH through your SSH agent instead: the socket in SSH_AUTH_SOCK stays reachable, a password manager's agent included.",
  "git-credential-helper":
    "Git over HTTPS signs in through the system credential helper instead, and a forge command-line tool through its keychain sign-in.",
  "credential-broker":
    "Link the credential in Octant instead: the credential broker hands the runtime the key or a short-lived token.",
  "keychain-api": "Programs reach keychain items through the system keychain service instead.",
  "provider-sign-in":
    "Each runtime reads only its own sign-in. Sign that provider in from Settings › Providers & Models.",
  none: "No agent channel replaces these files.",
};

export function protectedFilesChannelGuidance(channel: ProtectedFilesChannel): string {
  return CHANNEL_GUIDANCE[channel];
}

/**
 * The refusal an agent and the person read when a protected file is asked for:
 * which rule refused it and which channel does the work instead. Never silent.
 */
export function protectedFileRefusal(entry: ResolvedProtectedEntry, homeDirectory: string): string {
  return [
    `Refused by the secret guard: ${protectedEntryDisplay(entry, homeDirectory)} is a protected file (${entry.label}).`,
    "Octant's own tools leave it alone here, and with Strict on no command can open it.",
    protectedFilesChannelGuidance(entry.channel),
    "The list is in Settings › Permissions › Protected files.",
  ].join(" ");
}

/** Matches no real path: what the server list becomes when the person removed every group. */
const NOTHING_ON_A_SERVER = "^$";

/**
 * What a server refuses beyond the list's own files, for a group that is on:
 * the whole folder, where the list names one file in it, and key files by
 * name anywhere. Octant's file tools on a server have no use for SSH `config`
 * or AWS `config`, which the list leaves readable only because local programs
 * need them, and refusing the folder has been the server rule from the start.
 */
const SERVER_WIDENED: Partial<Record<BuiltInProtectedFilesId, ReadonlyArray<string>>> = {
  "ssh-private-keys": ["(^|/)\\.ssh(/|$)", "\\.(pem|key|p12|pfx|ppk)$"],
  "cloud-credentials": ["(^|/)\\.aws(/|$)"],
  "cluster-configuration": ["(^|/)\\.kube(/|$)"],
  "container-registry-sign-in": ["(^|/)\\.docker(/|$)"],
  "forge-cli-sign-in": ["(^|/)\\.config/gh(/|$)"],
  "keychains-and-vaults": ["(^|/)\\.gnupg(/|$)"],
};

function regexLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/**
 * The secret guard's list as one POSIX extended regular expression for paths
 * on a person's server, the same text for the server's `grep -Ei` and this
 * host's check. The one list: both platforms' home entries (a server may be
 * either), and what the person changed.
 *
 * A home entry is matched by name below any folder, not under one home: the
 * server's home is not known here, and `/root/.aws/credentials` is as secret
 * as the login user's. An entry's exception is not kept (a regular expression
 * of this dialect cannot say it), since it exists for programs a launch runs,
 * and these are Octant's file tools. Entries under Octant's data and runtime
 * folders are left out: they name this host's folders. A person's `~/x` is
 * matched as a home entry is, and an absolute path as that path on the server.
 */
export function serverProtectedPathPattern(choice: ProtectedFilesChoice): string {
  const removed = new Set(choice.removed);
  const parts = new Set<string>();
  for (const platform of ["darwin", "linux"] as const) {
    for (const rule of builtInRules(platform)) {
      if (removed.has(rule.id)) continue;
      for (const entry of rule.entries) {
        if (entry.base !== "home") continue;
        if (entry.kind === "path") {
          parts.add(`(^|/)${regexLiteral(entry.path)}(/|$)`);
          continue;
        }
        const between = entry.depth > 1 ? `([^/]*/){0,${String(entry.depth - 1)}}` : "";
        parts.add(`(^|/)${regexLiteral(entry.directory)}/${between}(${entry.name})$`);
      }
      for (const widened of SERVER_WIDENED[rule.id] ?? []) parts.add(widened);
    }
  }
  for (const added of choice.added) {
    const trimmed = withoutTrailingSlashes(added.trim());
    if (trimmed.startsWith("~/")) {
      parts.add(`(^|/)${regexLiteral(normalizePosix(trimmed.slice(1)).slice(1))}(/|$)`);
    } else if (trimmed.startsWith("/") && trimmed.length > 1) {
      parts.add(`^${regexLiteral(normalizePosix(trimmed))}(/|$)`);
    }
  }
  return parts.size === 0 ? NOTHING_ON_A_SERVER : [...parts].join("|");
}

/**
 * Credential shapes that identify themselves, so text can be redacted without
 * knowing the value in advance. Each is specific enough that ordinary prose and
 * code do not match it.
 */
const SECRET_SHAPES: ReadonlyArray<RegExp> = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gu,
  /\bsk-ant-[A-Za-z0-9_-]{16,}/gu,
  /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9][A-Za-z0-9_-]{14,}[A-Za-z0-9]\b/gu,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/gu,
  // GitLab's documented token prefixes. A routable token carries a dotted
  // version and checksum after its secret, which belong to the same value.
  /\b(?:glpat|gloas|gldt|glrtr?|glcbt|gljsrt|glptt|glft|glimt|glagent|glwt|glsoat|glffct)-[A-Za-z0-9_-]{20,}(?:\.[A-Za-z0-9_-]+)*/gu,
  // A runner registration token (deprecated, still issued by older instances).
  /\bGR1348941[A-Za-z0-9_-]{20,}/gu,
  // Octant's own app sign-in token. Its secret is base64url, so it may end in
  // `-`: a closing word boundary would stop short and leave that character.
  /\boat_[0-9a-f]{32}_[A-Za-z0-9_-]{16,}/gu,
  /\bnpm_[A-Za-z0-9]{36}\b/gu,
  /\bpypi-AgE[A-Za-z0-9_-]{40,}\b/gu,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/gu,
  /\bAIza[A-Za-z0-9_-]{35}\b/gu,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/gu,
  /\blin_api_[A-Za-z0-9][A-Za-z0-9_-]{8,}[A-Za-z0-9]\b/gu,
  /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/gu,
  // Octant's own direct agent key, `oak_<grant>_<secret>`. Its base64url
  // secret can end in `-`, where a closing `\b` would fail and leave it whole.
  /\boak_[0-9a-f]{32}_[A-Za-z0-9_-]{16,}/gu,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/gu,
  /(?<=\b(?:aws_secret_access_key|AWS_SECRET_ACCESS_KEY)\s*[=:]\s*["']?)[A-Za-z0-9/+=]{40}\b/gu,
  /(?<=\bAuthorization:\s*(?:Bearer|Basic|token)\s+)[A-Za-z0-9._~+/=-]{8,}/giu,
  // GitLab's own token headers, whatever the token's form (an OAuth token has no prefix).
  /(?<=\b(?:PRIVATE|JOB)-TOKEN:\s*)[A-Za-z0-9._~+/=-]{8,}/giu,
  /(?<=\/\/[^/\s:@]{1,256}:)[^/\s@]{1,256}(?=@)/gu,
  /(?<=_authToken\s*=\s*)[^\s"']{8,}/gu,
];

export const SECRET_REDACTION = "[redacted secret]";

/** Below this a value occurs in too much ordinary text to replace. */
const MINIMUM_HELD_LENGTH = 8;
/** Shorter than that, only a value no ordinary word or number looks like. */
const MINIMUM_MIXED_LENGTH = 6;

/**
 * Whether a value can be replaced wherever it occurs: long enough, or short
 * and mixed, and not part of the replacement, which every later pass would
 * grow again.
 */
export function isHoldableSecretValue(value: string): boolean {
  if (SECRET_REDACTION.includes(value.trim())) return false;
  if (value.length >= MINIMUM_HELD_LENGTH) return true;
  return value.length >= MINIMUM_MIXED_LENGTH && !/^(?:\p{L}+|\p{N}+)$/u.test(value);
}

/** What a label calls a one-time code or a PIN, even one it also calls a password or a token. */
const ONE_TIME_CODE =
  /\b(?:one[- ]?time|(?:two|2)[- ]?factor|[ht]?otp|2fa|mfa|passcodes?|pins?)\b/iu;
/** "Code" alone says so too, but not in "Code signing key". */
const CODE = /\bcodes?\b/iu;
const LONGER_SECRET = /\b(?:tokens?|password|passphrase|keys?)\b/iu;

/** What a card knows of a secret answer: the host will hide it, it is too short for that, or neither. */
export type SecretAnswerCover = "hidden" | "too-short" | "unknown";

/**
 * What a card can say of a secret answer before it is sent, by what is typed so
 * far. An empty field is told what a value that is long enough gets. Nothing is
 * known of an answer from a store, given here as `undefined`, and nothing is
 * promised for a one-time code or a PIN, which are seldom long enough.
 */
export function secretAnswerCover(label: string, typed: string | undefined): SecretAnswerCover {
  if (typed === undefined) return "unknown";
  if (typed.trim() !== "" && !isHoldableSecretValue(typed)) return "too-short";
  const code = ONE_TIME_CODE.test(label) || (CODE.test(label) && !LONGER_SECRET.test(label));
  return code ? "unknown" : "hidden";
}

/** The word a person uses for a secret answer. */
export type SecretAnswerWord =
  | "Account password"
  | "Token"
  | "Password"
  | "Key"
  | "Code"
  | "Secret";

const NAMED_SECRETS: ReadonlyArray<readonly [RegExp, SecretAnswerWord]> = [
  [/\btokens?\b/i, "Token"],
  [/\b(?:password|passphrase)\b/i, "Password"],
  [/\bkeys?\b/i, "Key"],
  [/\b(?:code|passcode|otp|pin)\b/i, "Code"],
];

/**
 * The word a card uses for one secret answer. A request only tells an account
 * password from everything else, so the rest is read from the label, and what
 * the label does not say is a secret.
 */
export function secretAnswerWord(accountPassword: boolean, label: string): SecretAnswerWord {
  if (accountPassword) return "Account password";
  return NAMED_SECRETS.find(([words]) => words.test(label))?.[1] ?? "Secret";
}

/** Shorter values are too likely to occur in ordinary text to be replaced. */
const MINIMUM_ISSUED_VALUE_LENGTH = 8;

export interface SecretRedaction {
  readonly text: string;
  readonly redacted: boolean;
}

/** Sorted matches in the original string. They can overlap, including across rules. */
export function secretGuardMatches(
  text: string,
  issuedValues: ReadonlyArray<string>,
  heldValues: ReadonlyArray<string>,
): ReadonlyArray<readonly [start: number, end: number]> {
  const spans: Array<readonly [start: number, end: number]> = [];
  for (const value of issuedValues)
    if (value.length >= MINIMUM_ISSUED_VALUE_LENGTH) addOccurrences(spans, text, value);
  for (const value of heldValues) addOccurrences(spans, text, value);
  addPuttyKeys(spans, text);
  for (const shape of SECRET_SHAPES)
    for (const match of text.matchAll(shape))
      if (match[0].length > 0) spans.push([match.index, match.index + match[0].length]);
  if (spans.length > 1) spans.sort((left, right) => left[0] - right[0] || right[1] - left[1]);
  return spans;
}

/**
 * Redacts known key formats, every value the credential broker handed out
 * (`issuedValues`), and every value a person gave a thread (`heldValues`) from
 * text bound for tool output, a transcript, the journal, a log, an export, or
 * diagnostics. Applied at every level.
 *
 * Every match is found in the original text and overlapping ones are replaced
 * as one. Replacing them in turn let one secret hide part of another: a held
 * key's header line removed the header the key-format rule looks for, and a
 * held value that began a longer issued one left the rest of it readable.
 */
export function redactSecrets(
  text: string,
  issuedValues: ReadonlyArray<string> = [],
  heldValues: ReadonlyArray<string> = [],
): SecretRedaction {
  const spans = secretGuardMatches(text, issuedValues, heldValues);
  if (spans.length === 0) return { text, redacted: false };
  let output = "";
  let cursor = 0;
  let [start, end] = spans[0] ?? [0, 0];
  for (const [nextStart, nextEnd] of spans) {
    if (nextStart < end) {
      end = Math.max(end, nextEnd);
      continue;
    }
    output += text.slice(cursor, start) + SECRET_REDACTION;
    cursor = end;
    start = nextStart;
    end = nextEnd;
  }
  output += text.slice(cursor, start) + SECRET_REDACTION + text.slice(end);
  return { text: output, redacted: output !== text };
}

function addOccurrences(
  spans: Array<readonly [start: number, end: number]>,
  text: string,
  value: string,
): void {
  if (value.length === 0) return;
  // One step at a time: an occurrence can begin inside the one before it, and
  // a long run of them is kept as one span.
  let last: [start: number, end: number] | undefined;
  for (let at = text.indexOf(value); at !== -1; at = text.indexOf(value, at + 1)) {
    if (last !== undefined && at < last[1]) {
      last[1] = at + value.length;
      continue;
    }
    last = [at, at + value.length];
    spans.push(last);
  }
}

const PUTTY_HEADER = "PuTTY-User-Key-File-";
const PUTTY_MAC = "Private-MAC: ";

/**
 * A PuTTY private key, from its header to the end of its `Private-MAC` line,
 * or to the end of the text when the MAC is missing. Found with `indexOf` in
 * one forward pass: a lazy regular expression spanning the key restarted at
 * every repeated header and took quadratic time on text that never closed it.
 */
function addPuttyKeys(spans: Array<readonly [start: number, end: number]>, text: string): void {
  let cursor = 0;
  for (;;) {
    const start = text.indexOf(PUTTY_HEADER, cursor);
    if (start === -1) return;
    const mac = text.indexOf(PUTTY_MAC, start + PUTTY_HEADER.length);
    if (mac === -1) {
      spans.push([start, text.length]);
      return;
    }
    const lineEnd = text.indexOf("\n", mac);
    cursor = lineEnd === -1 ? text.length : lineEnd;
    spans.push([start, cursor]);
  }
}

/** A path without its trailing slashes, trimmed in one backward pass. */
function withoutTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path.charCodeAt(end - 1) === 47) end -= 1;
  return path.slice(0, end);
}

/**
 * Redacts every string inside a JSON-shaped value. A key is redacted too when
 * it holds a secret, unless it reads as a field name: renaming a field Octant
 * itself reads would break the value rather than hide anything.
 */
export function redactSecretsInValue<T>(
  value: T,
  issuedValues: ReadonlyArray<string> = [],
  heldValues: ReadonlyArray<string> = [],
): T {
  if (typeof value === "string") return redactSecrets(value, issuedValues, heldValues).text as T;
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item: unknown) => {
      const redacted = redactSecretsInValue(item, issuedValues, heldValues);
      if (redacted !== item) changed = true;
      return redacted;
    });
    return (changed ? next : value) as T;
  }
  if (typeof value !== "object" || value === null) return value;
  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    const redacted = redactSecretsInValue(item, issuedValues, heldValues);
    const shown = FIELD_NAME.test(key) ? key : redactSecrets(key, issuedValues, heldValues).text;
    if (redacted !== item || shown !== key) changed = true;
    next[shown] = redacted;
  }
  return (changed ? next : value) as T;
}

const FIELD_NAME = /^[a-z][A-Za-z]*$/u;

export function joinPosix(base: string, relative: string): string {
  if (relative === "") return base;
  return base.endsWith("/") ? `${base}${relative}` : `${base}/${relative}`;
}

/** Collapses repeated slashes and `.` segments; resolves `..` lexically. */
export function normalizePosix(path: string): string {
  const segments: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") segments.pop();
    else segments.push(segment);
  }
  return `/${segments.join("/")}`;
}

export function isSameOrInside(path: string, parent: string): boolean {
  return path === parent || isInside(path, parent);
}

function isInside(path: string, parent: string): boolean {
  if (parent === "/") return path !== "/";
  return path.startsWith(`${parent}/`);
}

/** Most words of one command read for paths. */
const MAX_COMMAND_PATH_WORDS = 256;

/**
 * The words of a shell command that read as paths, as the agent wrote them:
 * anything with a slash, or starting `~` or `$HOME`. Quotes are taken off,
 * a `--flag=` or `NAME=` prefix and an upload's `@` (`curl -d @file`) are
 * dropped, and shell operators split words.
 * It reads the text only, so a path a command builds at run time (`cat
 * "$DIR"/key`) is not seen; this is a flag for a person to read, never what
 * stands between a command and a file.
 */
export function commandPathWords(
  command: string,
  options: {
    /**
     * Also plain words that could name a file in the working directory
     * (`token`), for a caller that resolves them there. A flag, an
     * assignment, or a word with `:` is left out.
     */
    readonly bareNames?: boolean;
  } = {},
): ReadonlyArray<string> {
  const words: string[] = [];
  for (const raw of command.split(/[\s;&|<>()`]+/)) {
    if (words.length >= MAX_COMMAND_PATH_WORDS) break;
    const unquoted = raw.replace(/["']/g, "");
    const value = unquoted
      .replace(/^(?:-{1,2}[\w-]+=|[A-Za-z_][A-Za-z0-9_]*=)/, "")
      .replace(/^@/, "");
    if (value.length === 0) continue;
    if (value.includes("/") || value.startsWith("~")) words.push(value);
    else if (options.bareNames === true && /^[\w.][\w.@+-]*$/.test(value) && value === raw) {
      words.push(value);
    }
  }
  return words;
}
