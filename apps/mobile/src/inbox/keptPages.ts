import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  MobileCheckoutConversation,
  MobilePullRequestSwitchTarget,
} from "@octant/client-runtime";
import {
  FolderlessThreadView,
  CodeProjectPullRequestDetailView,
  CodeProjectPullRequestRow,
  decodeHostAnswer,
  FolderTurnState,
} from "@octant/contracts";
import { redactSecretsInValue } from "@octant/domain/secret-guard-policy";
import type { KeptPairing } from "./keptThreads";

export const KEPT_THREAD_PAGES = 30;
export const KEPT_PULL_REQUEST_PAGES = 30;
/** The sealed JSON of one page: a larger one is not kept. */
export const KEPT_PAGE_MAX_BYTES = 2 * 1024 * 1024;

const VERSION = 1;

export type KeptPageKind = "thread" | "pull-request";

/** The transcript page last loaded for a thread, as its mode draws it. */
export type KeptThreadPage =
  | { readonly mode: typeof THREAD_ROUTE.text; readonly view: FolderlessThreadView }
  | { readonly mode: typeof THREAD_ROUTE.folder; readonly turns: ReadonlyArray<FolderTurnState> }
  | {
      readonly mode: typeof THREAD_ROUTE.checkout;
      readonly conversation: MobileCheckoutConversation;
    };

/** The detail and diff last loaded for a pull request, with its row in the list. */
export interface KeptPullRequestPage {
  readonly view: CodeProjectPullRequestDetailView;
  readonly row?: CodeProjectPullRequestRow;
}

export type KeptPagePage = KeptThreadPage | KeptPullRequestPage;

/** One page's place in the index: which slot holds it, and what it was read under. */
export interface KeptPageEntry {
  readonly kind: KeptPageKind;
  readonly slot: number;
  readonly hostId: string;
  readonly fingerprint: string;
  readonly keyId: string;
  /** `${mode}:${threadId}` for a thread, `${projectId}:${owner}/${name}#${number}` for a pull request. */
  readonly ref: string;
  readonly savedAt: string;
  /** A pull request's row, so the list can show it while its computer is out of reach. */
  readonly row?: CodeProjectPullRequestRow;
}

/** What the thread and pull request screens use of the saved pages. */
export interface KeptPages {
  /** After a live read of the thread: keeps this page unless the computer marks it Leave no trace. */
  readonly noteThreadPage: (
    hostId: string,
    mode: KeptThreadPage["mode"],
    threadId: string,
    page: KeptThreadPage,
  ) => Promise<void>;
  readonly notePullRequestPage: (
    hostId: string,
    ref: string,
    page: KeptPullRequestPage,
  ) => Promise<void>;
  readonly threadPage: (
    hostId: string,
    mode: KeptThreadPage["mode"],
    threadId: string,
  ) => Promise<{ readonly page: KeptThreadPage; readonly savedAt: string } | undefined>;
  readonly pullRequestPage: (
    hostId: string,
    ref: string,
  ) => Promise<{ readonly page: KeptPullRequestPage; readonly savedAt: string } | undefined>;
  /** A computer answered and refused the read: its saved page of this pull request goes. */
  readonly forgetPullRequestPage: (hostId: string, ref: string) => Promise<void>;
  /** Resolves once the saved list has been read, before which `pullRequestRows` is empty. */
  readonly whenLoaded: () => Promise<void>;
  /** The pull requests saved from one computer, newest saved first. */
  readonly pullRequestRows: (hostId: string) => ReadonlyArray<CodeProjectPullRequestRow>;
}

const isText = (value: unknown): value is string => typeof value === "string";

/**
 * A saved value as its contract draws it now, or none. A page sealed by an
 * older build can lack a field the screens now read, and drawing it would fail
 * on the offline open; it is dropped instead.
 */
function decoded<Schema extends Parameters<typeof decodeHostAnswer>[0]>(
  schema: Schema,
  value: unknown,
): Schema["Type"] | undefined {
  try {
    return decodeHostAnswer(schema)(value);
  } catch {
    return undefined;
  }
}

function asEntry(value: unknown): KeptPageEntry | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const entry = value as Record<string, unknown>;
  const { kind, slot, hostId, fingerprint, keyId, ref, savedAt, row } = entry;
  if (
    (kind !== "thread" && kind !== "pull-request") ||
    typeof slot !== "number" ||
    !Number.isInteger(slot) ||
    slot < 0 ||
    slot >= (kind === "thread" ? KEPT_THREAD_PAGES : KEPT_PULL_REQUEST_PAGES) ||
    !isText(hostId) ||
    !isText(fingerprint) ||
    !isText(keyId) ||
    !isText(ref) ||
    !isText(savedAt)
  )
    return undefined;
  const keptRow = kind === "pull-request" ? decoded(CodeProjectPullRequestRow, row) : undefined;
  return {
    kind,
    slot,
    hostId,
    fingerprint,
    keyId,
    ref,
    savedAt,
    ...(keptRow === undefined ? {} : { row: keptRow }),
  };
}

/**
 * The index of what is kept, for the computers paired now. An entry of a
 * computer paired again, under its key or this phone's, or no longer paired,
 * is left out, and so is a second entry for one slot.
 */
export function parseKeptPagesIndex(
  text: string | null,
  pairings: ReadonlyArray<KeptPairing>,
): ReadonlyArray<KeptPageEntry> {
  if (text === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (typeof parsed !== "object" || parsed === null) return [];
  const { version, entries } = parsed as { version?: unknown; entries?: unknown };
  if (version !== VERSION || !Array.isArray(entries)) return [];
  const kept: KeptPageEntry[] = [];
  for (const raw of entries) {
    const entry = asEntry(raw);
    if (entry === undefined) continue;
    const pairing = pairings.find((candidate) => candidate.hostId === entry.hostId);
    if (
      pairing === undefined ||
      pairing.hostKeyFingerprint !== entry.fingerprint ||
      pairing.keyId !== entry.keyId ||
      kept.some((other) => other.kind === entry.kind && other.slot === entry.slot)
    )
      continue;
    kept.push(entry);
  }
  return kept;
}

/** The text of the index, or none when no page is kept. */
export function keptPagesIndexText(entries: ReadonlyArray<KeptPageEntry>): string | undefined {
  return entries.length === 0 ? undefined : JSON.stringify({ version: VERSION, entries });
}

/** The slots of one kind that no entry holds. */
export function unusedSlots(entries: ReadonlyArray<KeptPageEntry>, kind: KeptPageKind): number[] {
  const total = kind === "thread" ? KEPT_THREAD_PAGES : KEPT_PULL_REQUEST_PAGES;
  return Array.from({ length: total }, (_, slot) => slot).filter(
    (slot) => !entries.some((entry) => entry.kind === kind && entry.slot === slot),
  );
}

/**
 * Where a page goes: the slot its ref already has, else a free one, else the
 * one that holds the page read longest ago, which is then `evicted`.
 */
export function placePage(
  entries: ReadonlyArray<KeptPageEntry>,
  kind: KeptPageKind,
  hostId: string,
  ref: string,
): { readonly slot: number; readonly evicted?: KeptPageEntry } {
  const same = entries.find(
    (entry) => entry.kind === kind && entry.hostId === hostId && entry.ref === ref,
  );
  if (same !== undefined) return { slot: same.slot };
  const [free] = unusedSlots(entries, kind);
  if (free !== undefined) return { slot: free };
  const oldest = entries
    .filter((entry) => entry.kind === kind)
    .reduce((a, b) => (Date.parse(b.savedAt) < Date.parse(a.savedAt) ? b : a));
  return { slot: oldest.slot, evicted: oldest };
}

/**
 * A page as it is sealed: secret-shaped text replaced first (the computer
 * already replaced the values it issued or holds), and none at all when the
 * result is over 2 MiB.
 */
export function sealablePage(
  page: KeptPagePage,
): { readonly status: "kept"; readonly text: string } | { readonly status: "too-large" } {
  const text = JSON.stringify({ version: VERSION, page: redactSecretsInValue(page) });
  return new TextEncoder().encode(text).length > KEPT_PAGE_MAX_BYTES
    ? { status: "too-large" }
    : { status: "kept", text };
}

/** The page a slot holds, or none when it is of another version or kind. */
export function readKeptPage(text: string, kind: "thread"): KeptThreadPage | undefined;
export function readKeptPage(text: string, kind: "pull-request"): KeptPullRequestPage | undefined;
export function readKeptPage(
  text: string,
  kind: KeptPageKind,
): KeptThreadPage | KeptPullRequestPage | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const { version, page } = parsed as { version?: unknown; page?: unknown };
  if (version !== VERSION || typeof page !== "object" || page === null) return undefined;
  const body = page as Record<string, unknown>;
  if (kind === "pull-request") {
    const view = decoded(CodeProjectPullRequestDetailView, body.view);
    const row = decoded(CodeProjectPullRequestRow, body.row);
    return view === undefined ? undefined : { view, ...(row === undefined ? {} : { row }) };
  }
  if (body.mode === THREAD_ROUTE.text) {
    const view = decoded(FolderlessThreadView, body.view);
    return view === undefined ? undefined : { mode: THREAD_ROUTE.text, view };
  }
  if (body.mode === THREAD_ROUTE.folder) {
    const turns = Array.isArray(body.turns)
      ? body.turns.map((turn: unknown) => decoded(FolderTurnState, turn))
      : [];
    return Array.isArray(body.turns) && turns.every((turn) => turn !== undefined)
      ? { mode: THREAD_ROUTE.folder, turns: turns.filter((turn) => turn !== undefined) }
      : undefined;
  }
  // A checkout conversation is a client shape with no contract schema of its own.
  const conversation = body.conversation;
  if (
    body.mode === THREAD_ROUTE.checkout &&
    typeof conversation === "object" &&
    conversation !== null &&
    "turns" in conversation &&
    Array.isArray(conversation.turns)
  ) {
    // Its `text` is a Map of parts a later read need not fetch again, which
    // JSON seals as `{}`. A saved page is only drawn, never re-read from, so it
    // comes back with none rather than with an object posing as a Map.
    const kept = page as Extract<KeptThreadPage, { readonly mode: typeof THREAD_ROUTE.checkout }>;
    return { ...kept, conversation: { ...kept.conversation, text: new Map() } };
  }
  return undefined;
}

/** Keep the original GitHub page keys and distinguish GitLab even for a two-part path. */
export const pullRequestRef = (target: MobilePullRequestSwitchTarget): string =>
  `${target.projectId}:${target.repositoryOwner}/${target.repositoryName}${target.forge === "gitlab" ? "!" : "#"}${target.number}`;
