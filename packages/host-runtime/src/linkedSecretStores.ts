/**
 * Linked external secret stores.
 *
 * A person can link a secret store they already use (the 1Password CLI today)
 * and point a provider API key or a connector credential at an item in it
 * instead of pasting the value. Octant keeps only the pointer: the store name
 * and the item reference, stored in the host credential store under the same
 * id the value would have had. The credential broker follows the pointer when
 * the value is used, hands the value to the caller that asked, and holds on to
 * nothing. A reference names an item and is not a secret; the value is never
 * journaled, logged, written to disk, or returned to a renderer.
 *
 * Every adapter answers with a value the caller must handle (`read`, `locked`,
 * `missing`, `unavailable`, ...), never an exception, and a store that cannot
 * answer fails closed: no value is invented, cached, or taken from elsewhere.
 * Adding another tool (the Bitwarden CLI, a macOS Keychain item) means adding
 * an adapter to {@link LINKED_SECRET_STORE_KINDS} and nothing else.
 */

import type {
  SecretStoreBrowseResult,
  SecretStoreBrowseStep,
} from "@octant/contracts/secret-stores";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  consumeOnePasswordBrowserCredential,
  type BrowserCredentialValues,
  type BrowserCredentialConsumption,
} from "./onePasswordBrowserCredential";
import {
  readOnePasswordBrowserMetadata,
  type BrowserCredentialItemPin,
  type BrowserItemMetadata,
} from "./onePasswordBrowserMetadata";
import {
  listOnePasswordBrowserCandidates,
  type BrowserCandidates,
} from "./onePasswordBrowserCandidates";
import {
  MAX_ONE_PASSWORD_LIST_BYTES,
  onePasswordBrowseArguments,
  readOnePasswordBrowse,
} from "./onePasswordBrowse";
import { constants } from "node:fs";
import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** Closed list of tools Octant can link. A new tool is a new adapter here. */
export const LINKED_SECRET_STORE_KINDS = ["onepassword"] as const;
export type LinkedSecretStoreKind = (typeof LINKED_SECRET_STORE_KINDS)[number];

export function isLinkedSecretStoreKind(value: unknown): value is LinkedSecretStoreKind {
  return LINKED_SECRET_STORE_KINDS.some((kind) => kind === value);
}

/** The longest reference Octant keeps. Real references are far shorter. */
export const MAX_LINKED_SECRET_REFERENCE_LENGTH = 512;
/** A fetched value larger than this is refused, matching the broker's credential bound. */
export const MAX_LINKED_SECRET_VALUE_BYTES = 12 * 1_024;

export type LinkedSecretRead =
  | { readonly status: "read"; readonly value: string }
  | { readonly status: "locked" }
  | { readonly status: "missing" }
  | { readonly status: "unavailable" }
  | { readonly status: "not-linked" }
  | { readonly status: "invalid-reference" };

/** What a read says without the value, for the check that proves a reference works. */
export type LinkedSecretCheck =
  | { readonly status: "found" }
  | Exclude<LinkedSecretRead, { readonly status: "read" }>;

export type LinkedSecretToolState = "ready" | "locked" | "not-installed" | "unavailable";

export interface LinkedSecretStoreAdapter {
  readonly kind: LinkedSecretStoreKind;
  /** Shown in Settings. */
  readonly label: string;
  /** Whether the reference has the shape this tool understands. */
  readonly isValidReference: (reference: string) => boolean;
  /** Whether the tool is installed and the store is open to it. */
  readonly probe: () => Promise<LinkedSecretToolState>;
  readonly read: (reference: string) => Promise<LinkedSecretRead>;
  /** The names one step lists, and never anything an item holds. */
  readonly browse?: (step: SecretStoreBrowseStep) => Promise<SecretStoreBrowseResult>;
  readonly browserMetadata?: (item: BrowserCredentialItemPin) => Promise<BrowserItemMetadata>;
  /** The names and ids of Login items saved for one exact HTTPS origin, never anything they hold. */
  readonly browserCandidates?: (origin: string) => Promise<BrowserCandidates>;
  readonly consumeBrowserCredential?: (
    metadata: Omit<Extract<BrowserItemMetadata, { readonly status: "described" }>, "status">,
    consume: (values: BrowserCredentialValues) => Promise<void>,
  ) => Promise<BrowserCredentialConsumption>;
}

export interface LinkedSecretStoreStatus {
  readonly kind: LinkedSecretStoreKind;
  readonly label: string;
  readonly linked: boolean;
  readonly linkedAt?: string;
  readonly tool: LinkedSecretToolState;
}

export type LinkSecretStoreResult =
  | { readonly status: "linked" }
  | { readonly status: "locked" }
  | { readonly status: "not-installed" }
  | { readonly status: "unavailable" };

export interface LinkedSecretStores {
  readonly commandLinkRevision?: () => Promise<string | undefined>;
  readonly consumeBrowserCredential?: (
    metadata: Omit<Extract<BrowserItemMetadata, { readonly status: "described" }>, "status"> & {
      readonly storeRevision: string;
    },
    consume: (values: BrowserCredentialValues) => Promise<void>,
  ) => Promise<BrowserCredentialConsumption>;
  readonly browserRevisionCurrent?: (revision: string) => boolean;
  readonly status: () => Promise<ReadonlyArray<LinkedSecretStoreStatus>>;
  readonly link: (kind: LinkedSecretStoreKind) => Promise<LinkSecretStoreResult>;
  readonly unlink: (kind: LinkedSecretStoreKind) => Promise<void>;
  readonly isLinked: (kind: LinkedSecretStoreKind) => Promise<boolean>;
  readonly isValidReference: (kind: LinkedSecretStoreKind, reference: string) => boolean;
  /** Fetches the value now. Fails closed when the store is not linked. */
  readonly read: (kind: LinkedSecretStoreKind, reference: string) => Promise<LinkedSecretRead>;
  /** Lists names for the person to pick from. Fails closed when the store is not linked. */
  readonly browse?: (
    kind: LinkedSecretStoreKind,
    step: SecretStoreBrowseStep,
  ) => Promise<SecretStoreBrowseResult>;
  /** Proves a reference resolves without returning the value. */
  readonly check: (kind: LinkedSecretStoreKind, reference: string) => Promise<LinkedSecretCheck>;
  /** Where the AWS command line's key pair lives, if the person pointed it at items. */
  readonly awsCliPointer: () => Promise<AwsCliPointer | undefined>;
  /** Writes or removes that pointer. It names items; it never holds their values. */
  readonly setAwsCliPointer: (pointer: AwsCliPointer | undefined) => Promise<void>;
  readonly googleCliPointer?: () => Promise<GoogleCliPointerState>;
  readonly setGoogleCliPointer?: (pointer: GoogleCliPointer | undefined) => Promise<void>;
  readonly browserMetadata?: (item: BrowserCredentialItemPin) => Promise<
    | (Extract<BrowserItemMetadata, { readonly status: "described" }> & {
        readonly storeRevision: string;
      })
    | Exclude<BrowserItemMetadata, { readonly status: "described" }>
    | { readonly status: "not-linked" | "changed" }
  >;
  /** Lists saved logins for a Browser page's site. Fails closed when the store is not linked. */
  readonly browserCandidates?: (
    kind: LinkedSecretStoreKind,
    origin: string,
  ) => Promise<BrowserCandidates | { readonly status: "not-linked" | "changed" }>;
}

/**
 * The two items that hold the person's AWS access key pair. The broker reads
 * them only to ask AWS for a short-lived session, and hands out that session
 * alone (see `awsCliSessions.ts`).
 */
export interface AwsCliPointer {
  readonly store: LinkedSecretStoreKind;
  readonly accessKeyIdReference: string;
  readonly secretAccessKeyReference: string;
}

/** Public metadata only; the JSON key is read from the linked item inside the broker. */
export interface GoogleCliPointer {
  readonly store: LinkedSecretStoreKind;
  readonly reference: string;
  readonly serviceAccountEmail: string;
  readonly scopes: ReadonlyArray<string>;
}

export type GoogleCliPointerState =
  | { readonly status: "none" }
  | { readonly status: "unavailable" }
  | { readonly status: "configured"; readonly pointer: GoogleCliPointer };

export function googleCliPointerOf(value: unknown): GoogleCliPointer | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).sort().join(",") !== "reference,scopes,serviceAccountEmail,store")
    return undefined;
  const { store, reference, serviceAccountEmail, scopes } = record;
  if (
    !isLinkedSecretStoreKind(store) ||
    typeof reference !== "string" ||
    !isPlainReference(reference) ||
    typeof serviceAccountEmail !== "string" ||
    serviceAccountEmail.length > 256 ||
    !/^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.gserviceaccount\.com$/.test(serviceAccountEmail) ||
    !Array.isArray(scopes) ||
    scopes.length < 1 ||
    scopes.length > 16 ||
    !scopes.every(
      (scope): scope is string =>
        typeof scope === "string" &&
        scope.length <= 256 &&
        /^https:\/\/www\.googleapis\.com\/auth\/[a-zA-Z0-9._/-]+$/.test(scope),
    ) ||
    new Set(scopes).size !== scopes.length
  )
    return undefined;
  return { store, reference, serviceAccountEmail, scopes };
}

// ---------------------------------------------------------------------------
// The pointer kept in the credential store.

const MATERIAL_PREFIX = "octant-linked-secret:v1:";

export interface LinkedSecretPointer {
  readonly store: LinkedSecretStoreKind;
  readonly reference: string;
}

export function encodeLinkedSecretPointer(pointer: LinkedSecretPointer): string {
  return `${MATERIAL_PREFIX}${JSON.stringify({ store: pointer.store, reference: pointer.reference })}`;
}

/** True for a stored value that is a pointer, so no route returns it as a key. */
export function isLinkedSecretMaterial(value: string): boolean {
  return value.startsWith(MATERIAL_PREFIX);
}

/** The pointer a stored value holds; undefined when it is not one or is malformed. */
export function decodeLinkedSecretPointer(value: string): LinkedSecretPointer | undefined {
  if (!isLinkedSecretMaterial(value)) return undefined;
  try {
    const parsed: unknown = JSON.parse(value.slice(MATERIAL_PREFIX.length));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
    const record = parsed as Record<string, unknown>;
    if (Object.keys(record).length !== 2) return undefined;
    const { store, reference } = record;
    if (!isLinkedSecretStoreKind(store) || typeof reference !== "string") return undefined;
    if (!isPlainReference(reference)) return undefined;
    return { store, reference };
  } catch {
    return undefined;
  }
}

function isPlainReference(reference: string): boolean {
  return (
    reference.length > 0 &&
    reference.length <= MAX_LINKED_SECRET_REFERENCE_LENGTH &&
    // eslint-disable-next-line no-control-regex
    !/[\u0000-\u001f\u007f]/.test(reference)
  );
}

// ---------------------------------------------------------------------------
// 1Password CLI adapter.

export interface CommandResult {
  readonly kind: "exited";
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export type CommandOutcome =
  | CommandResult
  | { readonly kind: "not-found" }
  | { readonly kind: "failed" };

export type CommandRunner = (
  file: string,
  args: ReadonlyArray<string>,
  options: {
    readonly timeoutMs: number;
    readonly env: NodeJS.ProcessEnv;
    readonly maxOutputBytes?: number;
  },
) => Promise<CommandOutcome>;

/** `execFile` without a shell: the reference is one argument and is never interpreted. */
export const runCommand: CommandRunner = (file, args, options) =>
  new Promise((resolve) => {
    execFile(
      file,
      [...args],
      {
        timeout: options.timeoutMs,
        env: options.env,
        maxBuffer: options.maxOutputBytes ?? 4 * MAX_LINKED_SECRET_VALUE_BYTES,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve({ kind: "exited", exitCode: 0, stdout, stderr });
          return;
        }
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT" || code === "EACCES") {
          resolve({ kind: "not-found" });
          return;
        }
        if (typeof code === "number") {
          resolve({ kind: "exited", exitCode: code, stdout, stderr });
          return;
        }
        resolve({ kind: "failed" });
      },
    );
  });

const ONE_PASSWORD_OTP_SUFFIX = "?attribute=otp";
const ONE_PASSWORD_REFERENCE = /^op:\/\/[^/?\s][^/?]*\/[^/?]+(\/[^/?]+){1,2}(?:\?attribute=otp)?$/;

/** True when a 1Password reference requests a live one-time code (`?attribute=otp`). */
export function isOnePasswordOtpReference(reference: string): boolean {
  return (
    isPlainReference(reference) &&
    reference.endsWith(ONE_PASSWORD_OTP_SUFFIX) &&
    ONE_PASSWORD_REFERENCE.test(reference)
  );
}
const ONE_PASSWORD_LOCATIONS = [
  "/opt/homebrew/bin/op",
  "/usr/local/bin/op",
  "/usr/bin/op",
  "/snap/bin/op",
] as const;
const LOCKED_TEXT = /not signed in|sign in|signed out|locked|unlock|authoriz|authenticat/i;
const MISSING_TEXT =
  /isn't an item|isn't a vault|isn't a field|isn't a section|could not be found|does not exist/i;

export interface OnePasswordAdapterOptions {
  /** A fixed path to `op`; otherwise the usual install locations and PATH are searched. */
  readonly executablePath?: string;
  readonly run?: CommandRunner;
  readonly env?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
}

export async function resolveOnePasswordExecutable(
  options: Pick<OnePasswordAdapterOptions, "executablePath" | "env"> = {},
): Promise<string | undefined> {
  if (options.executablePath !== undefined) return options.executablePath;
  const candidates = [
    ...ONE_PASSWORD_LOCATIONS,
    ...((options.env ?? process.env).PATH?.split(process.platform === "win32" ? ";" : ":")
      .filter((directory) => directory.startsWith("/"))
      .map((directory) => join(directory, "op")) ?? []),
  ];
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Try the next location.
    }
  }
  return undefined;
}

export function makeOnePasswordAdapter(
  options: OnePasswordAdapterOptions = {},
): LinkedSecretStoreAdapter {
  const run = options.run ?? runCommand;
  const timeoutMs = options.timeoutMs ?? 45_000;
  const environment = (): NodeJS.ProcessEnv => {
    const source = options.env ?? process.env;
    // The tool needs the person's own environment (HOME, its session
    // variables); Octant's own variables are none of its business.
    return Object.fromEntries(
      Object.entries(source).filter(([name]) => !name.toUpperCase().startsWith("OCTANT_")),
    );
  };
  const executable = () => resolveOnePasswordExecutable(options);
  const classify = (outcome: CommandOutcome): "ok" | "locked" | "missing" | "unavailable" => {
    if (outcome.kind !== "exited") return "unavailable";
    if (outcome.exitCode === 0) return "ok";
    // Only the wording is read, and it is dropped here: it is never kept or
    // passed on, so nothing the tool prints can reach a log or a response.
    // The tool echoes the item and vault names, which a person can name
    // "Locked", so the specific missing-item wording is read first.
    if (MISSING_TEXT.test(outcome.stderr)) return "missing";
    if (LOCKED_TEXT.test(outcome.stderr)) return "locked";
    return "unavailable";
  };

  return {
    kind: "onepassword",
    label: "1Password",
    browserMetadata: async (item) => {
      const file = await executable();
      if (file === undefined) return { status: "unavailable" };
      return readOnePasswordBrowserMetadata(item, {
        executable: file,
        run,
        env: environment(),
        timeoutMs,
      });
    },
    browserCandidates: async (origin) => {
      const file = await executable();
      if (file === undefined) return { status: "unavailable" };
      return listOnePasswordBrowserCandidates(origin, {
        executable: file,
        run,
        env: environment(),
        timeoutMs,
      });
    },
    consumeBrowserCredential: async (metadata, consume) => {
      const file = await executable();
      if (file === undefined) return { status: "unavailable" };
      return consumeOnePasswordBrowserCredential(
        metadata,
        { executable: file, run, env: environment(), timeoutMs },
        consume,
      );
    },
    isValidReference: (reference) =>
      isPlainReference(reference) && ONE_PASSWORD_REFERENCE.test(reference),
    probe: async () => {
      const file = await executable();
      if (file === undefined) return "not-installed";
      const outcome = await run(file, ["whoami"], { timeoutMs, env: environment() });
      if (outcome.kind === "not-found") return "not-installed";
      const result = classify(outcome);
      return result === "ok" ? "ready" : result === "locked" ? "locked" : "unavailable";
    },
    browse: async (step) => {
      const args = onePasswordBrowseArguments(step);
      if (args === undefined) return { status: "missing" };
      const file = await executable();
      if (file === undefined) return { status: "unavailable" };
      const outcome = await run(file, args, {
        timeoutMs,
        env: environment(),
        maxOutputBytes: MAX_ONE_PASSWORD_LIST_BYTES,
      });
      const result = classify(outcome);
      if (result !== "ok" || outcome.kind !== "exited")
        return { status: result === "ok" ? "unavailable" : result };
      return readOnePasswordBrowse(step, outcome.stdout);
    },
    read: async (reference) => {
      if (!ONE_PASSWORD_REFERENCE.test(reference) || !isPlainReference(reference)) {
        return { status: "invalid-reference" };
      }
      const file = await executable();
      if (file === undefined) return { status: "unavailable" };
      const outcome = await run(file, ["read", "--no-newline", reference], {
        timeoutMs,
        env: environment(),
      });
      const result = classify(outcome);
      if (result !== "ok") return { status: result };
      const value = outcome.kind === "exited" ? outcome.stdout : "";
      if (value.length === 0) return { status: "missing" };
      if (Buffer.byteLength(value, "utf8") > MAX_LINKED_SECRET_VALUE_BYTES) {
        return { status: "unavailable" };
      }
      return { status: "read", value };
    },
  };
}

// ---------------------------------------------------------------------------
// The registry of linked stores, and the service the broker uses.

export interface LinkedSecretStoresOptions {
  /** Where the linked-store record is kept (a small non-secret JSON file, mode 0600). */
  readonly statePath: string;
  readonly adapters?: ReadonlyArray<LinkedSecretStoreAdapter>;
  readonly now?: () => string;
}

interface LinkedState {
  readonly stores: Readonly<Partial<Record<LinkedSecretStoreKind, { readonly linkedAt: string }>>>;
  readonly aws?: AwsCliPointer;
  readonly google?: GoogleCliPointer;
}

export function linkedSecretStoresStatePath(dataDirectory: string): string {
  return join(dataDirectory, "secret-stores", "linked-secret-stores.json");
}

export function makeLinkedSecretStores(options: LinkedSecretStoresOptions): LinkedSecretStores {
  const adapters = options.adapters ?? [makeOnePasswordAdapter()];
  const commandSession = randomUUID();
  let commandGeneration = 0;
  const now = options.now ?? (() => new Date().toISOString());
  const browserSession = randomUUID();
  let browserRevision = 0;
  let lastBrowserRevision: string | undefined;
  const adapterFor = (kind: LinkedSecretStoreKind): LinkedSecretStoreAdapter | undefined =>
    adapters.find((adapter) => adapter.kind === kind);

  // A missing or unreadable record means nothing is linked: fail closed.
  const load = async (): Promise<LinkedState> => {
    try {
      const parsed: unknown = JSON.parse(await readFile(options.statePath, "utf8"));
      if (typeof parsed !== "object" || parsed === null) return { stores: {} };
      const stores = (parsed as { stores?: unknown }).stores;
      if (typeof stores !== "object" || stores === null) return { stores: {} };
      const result: Partial<Record<LinkedSecretStoreKind, { linkedAt: string }>> = {};
      for (const kind of LINKED_SECRET_STORE_KINDS) {
        const entry = (stores as Record<string, unknown>)[kind];
        const linkedAt =
          typeof entry === "object" && entry !== null
            ? (entry as { linkedAt?: unknown }).linkedAt
            : undefined;
        if (typeof linkedAt === "string") result[kind] = { linkedAt };
      }
      const aws = awsCliPointerOf((parsed as { aws?: unknown }).aws);
      const google = googleCliPointerOf((parsed as { google?: unknown }).google);
      return {
        stores: result,
        ...(aws === undefined ? {} : { aws }),
        ...(google === undefined ? {} : { google }),
      };
    } catch {
      return { stores: {} };
    }
  };
  let writes: Promise<unknown> = Promise.resolve();
  const update = (change: (state: LinkedState) => LinkedState): Promise<void> => {
    const run = writes.then(async () => {
      const state = change(await load());
      await mkdir(dirname(options.statePath), { recursive: true, mode: 0o700 });
      const staging = `${options.statePath}.${process.pid}.tmp`;
      await writeFile(staging, `${JSON.stringify({ version: 1, ...state })}\n`, { mode: 0o600 });
      await rename(staging, options.statePath);
    });
    writes = run.catch(() => undefined);
    return run;
  };

  return {
    browserRevisionCurrent: (revision) =>
      lastBrowserRevision === revision &&
      revision.startsWith(`${browserSession}:${browserRevision}:`),
    consumeBrowserCredential: async (metadata, consume) => {
      const adapter = adapterFor(metadata.item.store);
      if (adapter?.consumeBrowserCredential === undefined) return { status: "unavailable" };
      const before = (await load()).stores[metadata.item.store];
      const revision = browserRevision;
      if (before === undefined) return { status: "not-linked" };
      if (metadata.storeRevision !== `${browserSession}:${revision}:${before.linkedAt}`)
        return { status: "changed" };
      let refused = false;
      const result = await adapter.consumeBrowserCredential(metadata, async (values) => {
        const after = (await load()).stores[metadata.item.store];
        if (
          after === undefined ||
          after.linkedAt !== before.linkedAt ||
          browserRevision !== revision
        ) {
          refused = true;
          return;
        }
        lastBrowserRevision = metadata.storeRevision;
        await consume(values);
      });
      return refused ? { status: "changed" } : result;
    },
    status: async () => {
      const state = await load();
      return Promise.all(
        adapters.map(async (adapter) => {
          const entry = state.stores[adapter.kind];
          return {
            kind: adapter.kind,
            label: adapter.label,
            linked: entry !== undefined,
            ...(entry === undefined ? {} : { linkedAt: entry.linkedAt }),
            tool: await adapter.probe(),
          };
        }),
      );
    },
    link: async (kind) => {
      commandGeneration += 1;
      const adapter = adapterFor(kind);
      if (adapter === undefined) return { status: "unavailable" };
      // Linking is the person's decision, and it needs the store open now: a
      // locked or missing tool is reported and nothing is linked.
      const tool = await adapter.probe();
      if (tool !== "ready") return { status: tool };
      browserRevision += 1;
      await update((state) => ({
        ...state,
        stores: { ...state.stores, [kind]: { linkedAt: now() } },
      }));
      return { status: "linked" };
    },
    unlink: async (kind) => {
      browserRevision += 1;
      commandGeneration += 1;
      // A pointer stays, and fails closed until the store is linked again.
      await update((state) => {
        const { [kind]: _removed, ...rest } = state.stores;
        return { ...state, stores: rest };
      });
    },
    commandLinkRevision: async () => {
      const generation = commandGeneration;
      const linked = (await load()).stores.onepassword;
      return linked === undefined || generation !== commandGeneration
        ? undefined
        : `${commandSession}:${generation}:${linked.linkedAt}`;
    },
    isLinked: async (kind) => (await load()).stores[kind] !== undefined,
    browserMetadata: async (item) => {
      const adapter = adapterFor(item.store);
      if (adapter?.browserMetadata === undefined) return { status: "unavailable" };
      const before = (await load()).stores[item.store];
      if (before === undefined) return { status: "not-linked" };
      const revision = browserRevision;
      const result = await adapter.browserMetadata(item);
      const after = (await load()).stores[item.store];
      if (after === undefined || after.linkedAt !== before.linkedAt || revision !== browserRevision)
        return { status: "changed" };
      lastBrowserRevision = `${browserSession}:${revision}:${before.linkedAt}`;
      return result.status === "described"
        ? { ...result, storeRevision: `${browserSession}:${revision}:${before.linkedAt}` }
        : result;
    },
    browserCandidates: async (kind, origin) => {
      const adapter = adapterFor(kind);
      if (adapter?.browserCandidates === undefined) return { status: "unavailable" };
      const before = (await load()).stores[kind];
      if (before === undefined) return { status: "not-linked" };
      const revision = browserRevision;
      const result = await adapter.browserCandidates(origin);
      const after = (await load()).stores[kind];
      // An unlink or relink while it listed must not show what the person closed off.
      return after?.linkedAt === before.linkedAt && revision === browserRevision
        ? result
        : { status: "changed" };
    },
    isValidReference: (kind, reference) => adapterFor(kind)?.isValidReference(reference) ?? false,
    read: async (kind, reference) => {
      const adapter = adapterFor(kind);
      if (adapter === undefined) return { status: "unavailable" };
      if (!adapter.isValidReference(reference)) return { status: "invalid-reference" };
      if ((await load()).stores[kind] === undefined) return { status: "not-linked" };
      return adapter.read(reference);
    },
    browse: async (kind, step) => {
      const adapter = adapterFor(kind);
      if (adapter?.browse === undefined) return { status: "unavailable" };
      const linked = async () => (await load()).stores[kind]?.linkedAt;
      const generation = commandGeneration;
      const before = await linked();
      if (before === undefined) return { status: "not-linked" };
      const result = await adapter.browse(step);
      // An unlink while it listed must not show what the person closed off.
      return (await linked()) === before && commandGeneration === generation
        ? result
        : { status: "changed" };
    },
    check: async (kind, reference) => {
      const adapter = adapterFor(kind);
      if (adapter === undefined) return { status: "unavailable" };
      if (!adapter.isValidReference(reference)) return { status: "invalid-reference" };
      if ((await load()).stores[kind] === undefined) return { status: "not-linked" };
      const result = await adapter.read(reference);
      return result.status === "read" ? { status: "found" } : result;
    },
    awsCliPointer: async () => (await load()).aws,
    googleCliPointer: async () => {
      try {
        const text = await readFile(options.statePath, "utf8");
        if (Buffer.byteLength(text, "utf8") > 64 * 1024) return { status: "unavailable" };
        const parsed: unknown = JSON.parse(text);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
          return { status: "unavailable" };
        const record = parsed as Record<string, unknown>;
        if (
          record.version !== 1 ||
          typeof record.stores !== "object" ||
          record.stores === null ||
          Array.isArray(record.stores)
        )
          return { status: "unavailable" };
        if (record.google === undefined) return { status: "none" };
        const pointer = googleCliPointerOf(record.google);
        return pointer === undefined
          ? { status: "unavailable" }
          : { status: "configured", pointer };
      } catch (error) {
        return error instanceof Error && "code" in error && error.code === "ENOENT"
          ? { status: "none" }
          : { status: "unavailable" };
      }
    },
    setGoogleCliPointer: async (pointer) => {
      await update((current) => {
        const { google: _removed, ...state } = current;
        return pointer === undefined ? state : { ...state, google: pointer };
      });
    },
    setAwsCliPointer: async (pointer) => {
      await update((current) => {
        const { aws: _removed, ...state } = current;
        return pointer === undefined ? state : { ...state, aws: pointer };
      });
    },
  };
}

function awsCliPointerOf(value: unknown): AwsCliPointer | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { store, accessKeyIdReference, secretAccessKeyReference } = value as Record<
    string,
    unknown
  >;
  if (
    !isLinkedSecretStoreKind(store) ||
    typeof accessKeyIdReference !== "string" ||
    typeof secretAccessKeyReference !== "string"
  ) {
    return undefined;
  }
  return { store, accessKeyIdReference, secretAccessKeyReference };
}
