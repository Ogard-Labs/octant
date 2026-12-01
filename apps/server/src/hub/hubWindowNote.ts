// A desktop window's note: the window's own computer signs it with its
// identity key each time the window asks a member for a device, and that
// member reads it at admission. The note is the only way a host learns which
// computer a window belongs to: the hub's roster says nothing of it, and a host
// believes no other member's word about it.
//
// The header carries the note as base64url JSON. The window forwards it
// unread, so only computers write it and only hosts read it.

import {
  decodeHubWindowNote,
  type HostOwnerEntry,
  type HubMemberId,
  type HubWindowNote,
  type OwnerWindowAcceptance,
} from "@octant/contracts";
import {
  acceptHubWindowNote,
  HUB_WINDOW_NOTE_LIFETIME_MS,
  hubWindowNoteSigningPayload,
  type HubWindowNoteReading,
} from "@octant/domain";
import { publicKeyFingerprint, verifySignature } from "./hubCrypto";

/** Longer than any note a computer writes: a P-256 key, a signature, three ids, and a fingerprint. */
export const MAX_HUB_WINDOW_NOTE_CHARS = 2_048;

/** The header value for a note this computer signs for its own desktop window. */
export function signHubWindowNote(input: {
  readonly hubMemberId: HubMemberId;
  readonly computerMemberId: HubMemberId;
  readonly windowMemberId: HubMemberId;
  readonly windowKeyFingerprint: string;
  /** The computer's identity public key, SubjectPublicKeyInfo base64url. */
  readonly computerPublicKey: string;
  readonly sign: (payload: string) => string;
  readonly now: number;
}): string {
  const fields = {
    hubMemberId: input.hubMemberId,
    computerMemberId: input.computerMemberId,
    windowMemberId: input.windowMemberId,
    windowKeyFingerprint: input.windowKeyFingerprint,
    signedAt: input.now,
    expiresAt: input.now + HUB_WINDOW_NOTE_LIFETIME_MS,
  };
  const note: HubWindowNote = {
    ...fields,
    computerPublicKey: input.computerPublicKey,
    signature: input.sign(hubWindowNoteSigningPayload(fields)),
  };
  return Buffer.from(JSON.stringify(note), "utf8").toString("base64url");
}

export type HubWindowNoteHeaderReading =
  | HubWindowNoteReading
  | { readonly status: "absent" }
  | { readonly status: "refused"; readonly kind: "malformed" };

/**
 * Reads the note a window presented with its admission against this host's
 * own owner list. Every refusal leaves the window the guest it is; none
 * refuses the admission itself, because a host that predates notes admits the
 * same window without reading one.
 */
export function readHubWindowNote(input: {
  readonly header: string | null | undefined;
  readonly owners: ReadonlyArray<HostOwnerEntry>;
  readonly hubMemberId: HubMemberId | string;
  readonly windowMemberId: HubMemberId | string;
  /** The key the window signed its admission with, SubjectPublicKeyInfo base64url. */
  readonly windowPublicKey: string;
  readonly now: number;
}): HubWindowNoteHeaderReading {
  if (input.header === null || input.header === undefined || input.header.length === 0) {
    return { status: "absent" };
  }
  if (input.header.length > MAX_HUB_WINDOW_NOTE_CHARS) {
    return { status: "refused", kind: "malformed" };
  }
  let note: HubWindowNote;
  try {
    note = decodeHubWindowNote(JSON.parse(Buffer.from(input.header, "base64url").toString("utf8")));
  } catch {
    return { status: "refused", kind: "malformed" };
  }
  return acceptHubWindowNote({
    note,
    computerKeyFingerprint: publicKeyFingerprint(note.computerPublicKey),
    signatureVerified: verifySignature({
      payload: hubWindowNoteSigningPayload(note),
      signature: note.signature,
      publicKey: note.computerPublicKey,
    }),
    owners: input.owners,
    hubMemberId: input.hubMemberId,
    windowMemberId: input.windowMemberId,
    windowKeyFingerprint: publicKeyFingerprint(input.windowPublicKey),
    now: input.now,
  });
}

/** Whether two kept acceptances name the same computer, computer key, and window key. */
export function sameOwnerWindow(
  held: OwnerWindowAcceptance | undefined,
  next: OwnerWindowAcceptance | undefined,
): boolean {
  if (held === undefined || next === undefined) return held === next;
  return (
    String(held.computerMemberId) === String(next.computerMemberId) &&
    held.computerKeyFingerprint === next.computerKeyFingerprint &&
    held.windowKeyFingerprint === next.windowKeyFingerprint
  );
}
