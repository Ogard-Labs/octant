import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { Option, Schema } from "effect";
import { MAX_FOLDERLESS_TURN_ATTACHMENTS, SideChatDraftReturnReferences } from "@octant/contracts";
import { redactSecretsInValue } from "@octant/domain/secret-guard-policy";
import type { KeptPairing } from "./keptThreads";
import type { DraftMode, KeptDraft } from "./threadDrafts";

const VERSION = 1;
/** A person rarely has more unsent words than this, and the file stays small. */
export const KEPT_DRAFTS = 100;
/** The entry's JSON in UTF-8: a longer one stays in memory while the app runs. */
export const KEPT_DRAFT_MAX_BYTES = 32 * 1024;
export const KEPT_DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

interface StoredDraft extends KeptDraft {
  readonly hostId: string;
  readonly fingerprint: string;
  readonly keyId: string;
}

const MODES: ReadonlySet<unknown> = new Set<DraftMode>([
  THREAD_ROUTE.text,
  THREAD_ROUTE.folder,
  THREAD_ROUTE.checkout,
]);
const isText = (value: unknown): value is string => typeof value === "string";

/** Draft keys begin with the computer's key and id, which binds them to it. */
const prefixOf = (pairing: KeptPairing) => `${pairing.hostKeyFingerprint}:${pairing.hostId}:`;

function pairingOf(thread: string, pairings: ReadonlyArray<KeptPairing>): KeptPairing | undefined {
  return pairings.find((pairing) => thread.startsWith(prefixOf(pairing)));
}

const byteLength = (text: string) => new TextEncoder().encode(text).length;

/** Unknown, path-shaped or private names leave an unnamed placeholder. */
export function draftAttachmentName(name: unknown): string {
  if (!isText(name) || name.length > 255 || /[\\/:]/.test(name) || name.trim().length === 0)
    return "";
  if (Array.from(name).some((letter) => letter.charCodeAt(0) < 32)) return "";
  return redactSecretsInValue(name) === name ? name : "";
}

const safeNames = (names: unknown) =>
  Array.isArray(names) && names.length > 0
    ? names.slice(0, MAX_FOLDERLESS_TURN_ATTACHMENTS).map(draftAttachmentName)
    : undefined;

/** Words that hold secret-shaped text: they stay in memory and never reach the file. */
const holdsSecret = (entry: KeptDraft) =>
  [entry.text, entry.unanswered?.words, entry.mayBeSent].some(
    (words) => words !== undefined && redactSecretsInValue(words) !== words,
  );

/** Whether these words outlast the app: secret-shaped or very long ones stay in memory. */
export function draftIsKept(entry: Omit<KeptDraft, "at">): boolean {
  // The pairing written beside a draft takes some of its room.
  return !holdsSecret({ ...entry, at: 0 }) && byteLength(JSON.stringify(entry)) < 31 * 1024;
}

const readReturns = Schema.decodeUnknownOption(SideChatDraftReturnReferences);

/**
 * The text to keep for these drafts, or none when nothing is left. A draft is
 * bound to the pairing it was written under, dropped after seven days without
 * a change, never kept when its entry is over 32 KB, and never kept when its
 * thread is one the computer marks Leave no trace (`untraced`, by computer, as
 * `${mode}:${threadId}`) or its words hold secret-shaped text.
 */
export function keptDraftsText(
  entries: ReadonlyArray<KeptDraft>,
  pairings: ReadonlyArray<KeptPairing>,
  now: number,
  untraced: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
): string | undefined {
  const drafts: StoredDraft[] = [];
  for (const entry of entries) {
    const pairing = pairingOf(entry.thread, pairings);
    if (pairing === undefined || now - entry.at > KEPT_DRAFT_MAX_AGE_MS) continue;
    if (untraced.get(pairing.hostId)?.has(entry.thread.slice(prefixOf(pairing).length))) continue;
    if (holdsSecret(entry)) continue;
    const { attachmentNames, ...words } = entry;
    const names = safeNames(attachmentNames);
    let stored: StoredDraft = {
      ...words,
      ...(names === undefined ? {} : { attachmentNames: names }),
      hostId: pairing.hostId,
      fingerprint: pairing.hostKeyFingerprint,
      keyId: pairing.keyId,
    };
    if (names !== undefined && byteLength(JSON.stringify(stored)) > KEPT_DRAFT_MAX_BYTES) {
      stored = { ...stored, attachmentNames: names.map(() => "") };
    }
    if (byteLength(JSON.stringify(stored)) > KEPT_DRAFT_MAX_BYTES) continue;
    drafts.push(stored);
  }
  if (drafts.length === 0) return undefined;
  drafts.sort((a, b) => b.at - a.at);
  return JSON.stringify({ version: VERSION, drafts: drafts.slice(0, KEPT_DRAFTS) });
}

function asDraft(value: unknown): StoredDraft | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const entry = value as Record<string, unknown>;
  const { thread, text, at, hostId, fingerprint, keyId } = entry;
  if (
    !isText(thread) ||
    !isText(text) ||
    typeof at !== "number" ||
    !isText(hostId) ||
    !isText(fingerprint) ||
    !isText(keyId)
  )
    return undefined;
  const { fileMentions, sideChatReturns, mode, projectId, unanswered, mayBeSent } = entry;
  const files = Array.isArray(fileMentions) ? fileMentions.filter(isText) : undefined;
  const names = safeNames(entry.attachmentNames);
  const returns = Option.getOrUndefined(readReturns(sideChatReturns));
  const pending =
    typeof unanswered === "object" && unanswered !== null
      ? (unanswered as Record<string, unknown>)
      : undefined;
  return {
    thread,
    text,
    at,
    hostId,
    fingerprint,
    keyId,
    ...(files === undefined || files.length === 0 ? {} : { fileMentions: files }),
    ...(names === undefined ? {} : { attachmentNames: names }),
    ...(returns === undefined || returns.length === 0 ? {} : { sideChatReturns: returns }),
    ...(MODES.has(mode) ? { mode: mode as DraftMode } : {}),
    ...(isText(projectId) && (mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout)
      ? { projectId }
      : {}),
    ...(pending !== undefined && isText(pending.words) && isText(pending.id)
      ? { unanswered: { words: pending.words, id: pending.id } }
      : {}),
    ...(isText(mayBeSent) ? { mayBeSent } : {}),
  };
}

/**
 * What was kept for the computers paired now. A computer paired again, under
 * its key or this phone's, or no longer paired, gets nothing back.
 */
export function restoreKeptDrafts(
  text: string | null,
  pairings: ReadonlyArray<KeptPairing>,
  now: number,
): ReadonlyArray<KeptDraft> {
  if (text === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (typeof parsed !== "object" || parsed === null) return [];
  const { version, drafts } = parsed as { version?: unknown; drafts?: unknown };
  if (version !== VERSION || !Array.isArray(drafts)) return [];
  const restored: KeptDraft[] = [];
  for (const raw of drafts) {
    const stored = asDraft(raw);
    if (stored === undefined || now - stored.at > KEPT_DRAFT_MAX_AGE_MS) continue;
    const pairing = pairingOf(stored.thread, pairings);
    if (
      pairing === undefined ||
      pairing.hostId !== stored.hostId ||
      pairing.hostKeyFingerprint !== stored.fingerprint ||
      pairing.keyId !== stored.keyId
    )
      continue;
    const { hostId: _hostId, fingerprint: _fingerprint, keyId: _keyId, ...draft } = stored;
    restored.push(draft);
  }
  return restored.slice(0, KEPT_DRAFTS);
}
