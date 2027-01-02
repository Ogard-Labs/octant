import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { join } from "node:path";
import { decodeProjectId } from "@octant/contracts";
import { CLAUDE_ACCOUNT_PROFILE, CODEX_ACCOUNT_PROFILE } from "@octant/domain";
import { keychainServicePrefix, type KeychainServiceFamily } from "@octant/host-runtime";
import { THREAD_ATTACHMENT_DIRECTORIES } from "./attachments/threadAttachmentPaths";
import { localHostDisplayName } from "./localHostDisplayName";
import type {
  HostDataMap,
  HostDataMapCredentials,
  HostDataMapHostKind,
  HostDataMapLocation,
  HostDataMapNamedLocation,
  HostDataMapOutboundCategory,
  HostDataMapProject,
  HostDataMapProjectType,
} from "@octant/contracts/host-data-map";
import type { HostControlServiceMode } from "@octant/contracts/host-control";
import type { HostUpdatePolicyMode } from "@octant/contracts/host-update";

const JOURNAL_FILENAME = "octant.sqlite3";
const PROVIDER_CREDENTIAL_SERVICE = "provider-credentials";
const HOST_IDENTITY_CREDENTIAL_SERVICE = "host-identity.v1";
const REPLICA_DEVICE_KEY_CREDENTIAL_SERVICE = "replica-device-keys.v1";
const REPLICA_STORE_CREDENTIAL_SERVICE = "replica-store-credentials.v1";
const MCP_SERVER_CREDENTIAL_SERVICE = "mcp-server-credentials.v1";
const DESKTOP_PROVIDER_CREDENTIAL_SERVICE = "desktop-provider-credentials.v1";
const PUSH_PLATFORM_CREDENTIAL_SERVICE = "push-platform-credentials.v1";
const SSH_KEY_CREDENTIAL_SERVICE = "ssh-keys.v1";
const WEB_SEARCH_CREDENTIAL_SERVICE = "web-search-credentials.v1";
const THREAD_SECRET_CREDENTIAL_SERVICE = "thread-secret-credentials.v1";
const CLOUD_MACHINE_CREDENTIAL_SERVICE = "cloud-machine-credentials.v1";
const CONNECT_KEY_CREDENTIAL_SERVICE = "connect-keys.v1";
const CLOUD_DOCUMENT_CREDENTIAL_SERVICE = "cloud-documents.v1";
const STORAGE_VAULT_KEY_SERVICE = "storage-vault-keys.v1";
const STORAGE_ACCOUNT_CREDENTIAL_SERVICE = "storage-account-credentials.v1";
const ONEPASSWORD_SERVICE_ACCOUNT_CREDENTIAL_SERVICE = "onepassword-service-accounts.v1";

const ARTIFACT_DIRECTORIES: ReadonlyArray<{ readonly name: string; readonly relative: string }> = [
  { name: "Apple toolchain artifacts", relative: "artifacts" },
  // What a computer keeps for artifacts that are in step through Octant Connect.
  // A thread that is deleted for good takes its part of both along.
  { name: "Pictures and videos of synced artifacts", relative: "artifact-enclosures" },
  { name: "Copy of the artifact library on Octant Connect", relative: "remote/connect-library" },
];

// Every directory the confirmed thread purge sweep reaches outside the
// journal must appear here, or the map under-states the erasure scope.
// The host roots its chat stores at <dataDirectory>/chat, so a relative
// path below "chat/" names where the running host actually writes.
const CACHE_DIRECTORIES: ReadonlyArray<{ readonly name: string; readonly relative: string }> = [
  { name: "Local provider usage history", relative: "local-usage-cache.sqlite3" },
  { name: "Provider plan usage", relative: "providers/plan-usage.json" },
  { name: "Provider usage readings", relative: "providers/usage-readings.json" },
  { name: "Scratch space for text conversations", relative: "chat/scratch" },
  {
    name: "Attachments in text conversations",
    relative: THREAD_ATTACHMENT_DIRECTORIES[THREAD_ROUTE.text],
  },
  {
    name: "Attachments in folder threads",
    relative: THREAD_ATTACHMENT_DIRECTORIES[THREAD_ROUTE.folder],
  },
  {
    name: "Attachments in general threads",
    relative: THREAD_ATTACHMENT_DIRECTORIES[THREAD_ROUTE.checkout],
  },
  // V8 code the host and desktop compiled, reused so the next launch starts faster.
  { name: "Compiled code cache", relative: "compile-cache" },
  { name: "Generated images", relative: "generated-images" },
  { name: "Browser captures", relative: "browser-captures" },
  { name: "Agent messages", relative: "agent-messages" },
  { name: "Agent-run scratch", relative: "agent-run-scratch" },
  { name: "Provider runtime scratch", relative: "runtime-scratch" },
  { name: "Agent-run workspace receipts", relative: "agent-run-workspace-receipts" },
  { name: "Managed worktree receipts", relative: "managed-worktree-receipts" },
  { name: "External linked worktree bindings", relative: "external-linked-worktrees" },
  { name: "Installed extensions", relative: "extensions" },
  { name: "Browser extensions", relative: "browser-extensions" },
  // The desktop app installs the computer-use driver here, and the host keeps
  // its runtime receipts under it, so a person inspecting the store sees it.
  { name: "Computer use driver", relative: "computer-use" },
  // A leftover of the removed SSH targets: the owner-only known-hosts files
  // they pinned. Nothing reads or writes them now, and Octant leaves them in
  // place; the person may delete the folder.
  { name: "Leftover SSH target host-key pins (unused)", relative: "ssh-targets" },
];

// Octant assigns each extra provider account a folder under the person's
// home. The provider's own CLI fills it with that account's sign-in and
// history, and removing the account in Octant leaves the folder in place, so
// the map names where those folders live.
const ACCOUNT_DIRECTORIES: ReadonlyArray<{ readonly name: string; readonly relative: string }> = [
  { name: "Claude account folders", relative: CLAUDE_ACCOUNT_PROFILE.extraAccountsDirectoryName },
  { name: "Codex account homes", relative: CODEX_ACCOUNT_PROFILE.extraAccountsDirectoryName },
];

const RELATED_RETENTION = {
  kind: "thread-retention" as const,
  settings: { section: "data" as const, setting: "thread-retention" },
};

const RELATED_EXPORT = {
  kind: "thread-export" as const,
  guidance:
    "Export everything this host holds from Data & storage. This map does not export or purge.",
};

export interface HostDataMapProjectInput {
  readonly id: string;
  readonly name: string;
  readonly type: HostDataMapProjectType;
  readonly boundRoot?: string;
}

export interface HostDataMapCredentialStoreInput {
  readonly backend: "keychain" | "secret-service";
  readonly entries: ReadonlyArray<{ readonly service: string }>;
}

export interface ComposeHostDataMapInput {
  readonly hostId: string;
  readonly serviceMode: HostControlServiceMode;
  readonly platform?: "darwin" | "linux";
  readonly dataDirectory?: string;
  readonly homeDirectory?: string;
  readonly credentialStore?: HostDataMapCredentialStoreInput;
  /** Absolute folder of the desktop app's Browser profile stores, when it has one. */
  readonly browserProfilesDirectory?: string;
  /** Whether this host carries the on-device speech helper. */
  readonly speechModelDownloads?: boolean;
  /** Active headless automatic update mode; omitted or `manual` means no background checks. */
  readonly autoUpdateMode?: HostUpdatePolicyMode;
  readonly projects?: ReadonlyArray<HostDataMapProjectInput>;
}

/**
 * Builds the read-only data map from host-runtime paths and verified Project
 * facts. Missing inputs become `unknown`; nothing is inferred from platform
 * folklore.
 */
export function composeHostDataMap(input: ComposeHostDataMapInput): HostDataMap {
  const kind: HostDataMapHostKind = input.serviceMode === "desktop" ? "desktop" : "headless";
  const store = knownPath(input.dataDirectory);
  const journal: HostDataMapLocation =
    store === undefined
      ? { kind: "unknown" }
      : { kind: "known", path: join(store, JOURNAL_FILENAME) };
  const credentials = composeCredentials(input.credentialStore);
  const hostCaches = [
    ...namedLocations(store, CACHE_DIRECTORIES),
    ...namedLocations(knownPath(input.homeDirectory), ACCOUNT_DIRECTORIES),
    // Sign-ins kept by Project and Personal Browser profiles. They live in the
    // desktop app's own data folder, not the host's, and a person inspecting the
    // store should see that they exist and where.
    ...(input.browserProfilesDirectory === undefined
      ? []
      : [
          {
            name: "Browser profiles (sign-ins)",
            location: locationFromPath(input.browserProfilesDirectory),
          },
        ]),
  ];

  return {
    host: {
      hostId: input.hostId,
      displayName: localHostDisplayName(input.platform ?? process.platform),
      kind,
      serviceMode: input.serviceMode,
      journal,
      projections: journal,
      artifacts: namedLocations(store, ARTIFACT_DIRECTORIES),
      caches: hostCaches,
      credentials,
      outbound: composeOutbound(kind, input.speechModelDownloads === true, input.autoUpdateMode),
    },
    projects:
      input.projects === undefined
        ? { kind: "unknown" }
        : {
            kind: "known",
            projects: input.projects.flatMap((project) => composeProject(project, journal)),
          },
    related: [RELATED_RETENTION, RELATED_EXPORT],
  };
}

/** The Keychain services this host's desktop keeps, under its service family's names. */
export function desktopCredentialStore(
  family: KeychainServiceFamily = "octant",
): HostDataMapCredentialStoreInput {
  const prefix = keychainServicePrefix(family);
  return {
    backend: "keychain",
    entries: [
      PROVIDER_CREDENTIAL_SERVICE,
      HOST_IDENTITY_CREDENTIAL_SERVICE,
      REPLICA_DEVICE_KEY_CREDENTIAL_SERVICE,
      REPLICA_STORE_CREDENTIAL_SERVICE,
      MCP_SERVER_CREDENTIAL_SERVICE,
      DESKTOP_PROVIDER_CREDENTIAL_SERVICE,
      PUSH_PLATFORM_CREDENTIAL_SERVICE,
      SSH_KEY_CREDENTIAL_SERVICE,
      WEB_SEARCH_CREDENTIAL_SERVICE,
      THREAD_SECRET_CREDENTIAL_SERVICE,
      CLOUD_MACHINE_CREDENTIAL_SERVICE,
      CONNECT_KEY_CREDENTIAL_SERVICE,
      CLOUD_DOCUMENT_CREDENTIAL_SERVICE,
      STORAGE_VAULT_KEY_SERVICE,
      STORAGE_ACCOUNT_CREDENTIAL_SERVICE,
      ONEPASSWORD_SERVICE_ACCOUNT_CREDENTIAL_SERVICE,
    ].map((service) => ({ service: `${prefix}${service}` })),
  };
}

function composeProject(
  project: HostDataMapProjectInput,
  journal: HostDataMapLocation,
): ReadonlyArray<HostDataMapProject> {
  let projectId;
  try {
    projectId = decodeProjectId(project.id);
  } catch {
    return [];
  }
  const name = project.name.trim();
  if (name.length === 0) return [];

  const boundRoot =
    project.type === THREAD_ROUTE.text
      ? undefined
      : project.boundRoot === undefined
        ? { kind: "unknown" as const }
        : locationFromPath(project.boundRoot);

  const mapped: HostDataMapProject = {
    projectId,
    name,
    type: project.type,
    journal,
    projections: journal,
    artifacts: [{ name: "Artifacts and saved library files", location: journal }],
    caches: [{ name: "Thread attachments and scratch", location: { kind: "unknown" } }],
    credentials: { kind: "unknown" },
    ...(boundRoot === undefined ? {} : { boundRoot }),
  };
  return [mapped];
}

function composeCredentials(
  store: HostDataMapCredentialStoreInput | undefined,
): HostDataMapCredentials {
  if (store === undefined || store.entries.length === 0) return { kind: "unknown" };
  const entries = store.entries
    .map((entry) => entry.service.trim())
    .filter((service) => service.length > 0)
    .map((service) => ({ service }));
  if (entries.length === 0) return { kind: "unknown" };
  return { kind: "known", backend: store.backend, entries };
}

function composeOutbound(
  kind: HostDataMapHostKind,
  speechModelDownloads: boolean,
  autoUpdateMode?: HostUpdatePolicyMode,
): ReadonlyArray<HostDataMapOutboundCategory> {
  const provider: HostDataMapOutboundCategory = {
    kind: "known",
    category: "provider-calls",
    leavesMachine: true,
    purpose: "Requests you send to a configured provider leave this machine.",
  };
  const marketplace: HostDataMapOutboundCategory = {
    kind: "known",
    category: "marketplace-fetches",
    leavesMachine: true,
    purpose: "Provider version checks and package downloads contact registries or publishers.",
  };
  const headlessAutoUpdatesActive =
    autoUpdateMode !== undefined && autoUpdateMode !== "manual" && autoUpdateMode !== "pinned";
  const updates: HostDataMapOutboundCategory =
    kind === "desktop"
      ? {
          kind: "known",
          category: "update-checks",
          leavesMachine: true,
          purpose: "Signed update checks send version, platform, and architecture.",
        }
      : {
          kind: "known",
          category: "update-checks",
          leavesMachine: true,
          purpose: headlessAutoUpdatesActive
            ? `Automatic updates are set to ${autoUpdateMode}: this headless host periodically checks the signed release feed for its channel and system (no user data is sent).`
            : "Only when you ask to update this headless host, it checks the signed release feed for its ring and system. No automatic check runs.",
        };
  const speechModel: HostDataMapOutboundCategory = {
    kind: "known",
    category: "speech-model-downloads",
    leavesMachine: true,
    purpose:
      "When you press Download model in Settings › Voice, images & video, macOS fetches Apple's speech model for your language from Apple. No audio and no text is sent.",
  };
  return [provider, updates, marketplace, ...(speechModelDownloads ? [speechModel] : [])];
}

function namedLocations(
  dataDirectory: string | undefined,
  entries: ReadonlyArray<{ readonly name: string; readonly relative: string }>,
): ReadonlyArray<HostDataMapNamedLocation> {
  return entries.map((entry) => ({
    name: entry.name,
    location:
      dataDirectory === undefined
        ? { kind: "unknown" }
        : { kind: "known", path: join(dataDirectory, entry.relative) },
  }));
}

function knownPath(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || !trimmed.startsWith("/") || trimmed.includes("\0")) return undefined;
  return trimmed;
}

function locationFromPath(value: string): HostDataMapLocation {
  const path = knownPath(value);
  return path === undefined ? { kind: "unknown" } : { kind: "known", path };
}
