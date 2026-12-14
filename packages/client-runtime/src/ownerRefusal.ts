const REFUSAL_COPY: Readonly<Record<string, string>> = {
  "unlock-no-such-challenge":
    "That unlock was already used or never issued. Unlock again for this action.",
  "unlock-expired": "The unlock ran out after 60 seconds. Unlock again.",
  "unlock-wrong-owner": "That unlock was issued to a different device. Unlock again.",
  "unlock-action-mismatch": "That unlock was for a different action. Unlock again.",
  "unlock-signature-invalid":
    "The unlock did not check out against the key this computer recorded for you.",
  "unlock-user-verification-missing":
    "The passkey did not confirm that you were present. Try again.",
  "unlock-required": "This needs a fresh unlock.",
  "own-unlock-required":
    "This needs its own unlock. An open session covers only administration screens.",
  "no-such-session": "That unlock session is over. Unlock again.",
  "session-expired": "The five-minute unlock session is over. Unlock again.",
  "session-owner-changed": "The list of owners changed, so the unlock session ended.",
  "subscription-sign-in":
    "Subscription sign-ins stay on the computer that holds them. Only API keys copy.",
  "no-such-credential": "That computer holds no key under that name.",
  "no-such-provider": "The other computer has no provider by that name to keep the key for.",
  "already-stored": "That computer already holds a key under that name. It is not replaced.",
  "several-keys":
    "That provider holds several keys. Copy them one at a time after removing the rest.",
  "ticket-expired": "The copy was not finished in time. Start it again.",
  "no-such-ticket": "The other computer did not expect that copy. Start it again.",
  "target-unreachable": "The other computer could not be reached.",
  "not-an-owner": "This computer does not list this device as an owner.",
  "owners-not-honored": "This computer does not let owner devices act. Its person can change that.",
  "hub-principal": "The hub cannot act as an owner.",
  "no-such-alert": "That alert is already gone.",
  "no-such-confirmation":
    "That move is no longer waiting: it ran out, was cancelled, or was already confirmed.",
  "not-awaiting-confirmation": "That member is not waiting for confirmation here.",
  "confirmation-invalid": "That confirmation did not check out, so the member stays as it was.",
  "confirmed-by-mismatch": "The confirmation was signed for a different owner.",
  "not-a-spoke": "This computer has not joined a hub.",
  "hub-revoked": "The hub removed this computer.",
  "too-many-challenges": "This computer is busy with other unlocks. Try again in a moment.",
  "posture-stale":
    "The task or Project changed. Refresh its level, then unlock again to apply your choice.",
  "wake-stale":
    "The thread or its Project changed. Read its wake switches again, then unlock again to apply your choice.",
  "not-a-worker":
    "That thread is not a coordinator's worker any more, so it has no Wake for coordinator switch.",
  unsupported: "This target does not support that change on this host.",
  "not-found": "That task or Project is no longer active. Refresh the list.",
  "device-revoked": "This computer revoked this device.",
  stale: "This phone's clock is too far from the computer's. Check the time.",
  replayed: "That request was already seen. Try again.",
  "signature-invalid": "The computer did not accept this device's signature.",
  "unknown-sender": "This computer does not know this device.",
};

/** A host's refusal as a plain sentence the person can act on. */
export function describeOwnerRefusal(kind: string): string {
  return REFUSAL_COPY[kind] ?? "The computer refused that.";
}
