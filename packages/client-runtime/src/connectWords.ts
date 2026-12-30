// What a person reads when Octant Connect, or their own computer on its
// behalf, would not do what they asked. The window, the phone and `octant
// connect` say it in the same words.

import type {
  ConnectHostRefusalKind,
  ConnectHostSignIn,
  ConnectHostStatus,
  ConnectPlatform,
} from "@octant/contracts/octant-connect";
import type { ConnectAddRefusal } from "@octant/contracts/octant-connect-circle";

export const PLATFORM_NAMES: Readonly<Record<ConnectPlatform, string>> = {
  macos: "macOS",
  windows: "Windows",
  linux: "Linux",
  ios: "iPhone or iPad",
  android: "Android",
  browser: "Browser",
};

const REFUSALS: Readonly<Record<ConnectHostRefusalKind, string>> = {
  "not-signed-in": "This sign-in has ended. Sign in to Octant Connect again.",
  "bad-proof":
    "Octant Connect did not accept this app's signature. Sign out here and sign in again.",
  "clock-differs":
    "The time here differs from Octant Connect's. Set the date and time automatically and try again.",
  "not-allowed": "This sign-in may not do that.",
  "code-refused": "That code did not work. Check it, or ask for a new one.",
  "provider-refused": "That account may not sign in here.",
  "provider-not-linked":
    "That address already has an account here. Sign in with an email code, then link the account on a computer, in Settings › Computers & devices.",
  "too-many": "Too many tries. Wait a while and try again.",
  "thread-settings-unverified":
    "The copy on Connect could not be verified against your accepted computers. Check the list before deleting that copy and starting again.",
  "thread-settings-unsupported": "Update your Octant Connect service to sync thread settings.",
  "thread-settings-changed": "Thread settings changed. Review both copies again.",
  "profile-changed": "The profile changed on another computer. Look at it again and choose.",
  "circle-changed": "Another of your computers changed this just now. Look again.",
  "not-found": "That is no longer there.",
  "not-offered": "This Octant Connect does not offer that way to sign in.",
  invalid: "Octant Connect could not read that.",
  unavailable: "Octant Connect cannot do that right now. Try again later.",
  unreachable: "Octant Connect did not answer. Check the address and your connection.",
  "not-connect": "That address is not an Octant Connect.",
  "other-address":
    "That Octant Connect was set up with another address. Use the one it was set up with.",
  "no-key-storage": "There is no protected place here to keep the sign-in key.",
  "no-sign-in": "Nothing is waiting for a code, or it ran out. Start again.",
  "list-full":
    "The list of your computers and devices is full. Sign out everywhere, then sign in again.",
  "wrong-code":
    "That is not the code on its screen. The code from the mail is typed on the new device.",
  "needs-proof": "Show that this is you first. A mailed code is not enough for this.",
  "another-account":
    "That is another account than the one this computer uses, so nothing was changed. To change account, sign out here first.",
  "list-ended": "This computer was signed out of that list, so it cannot be put back.",
  "still-accepted": "Your other computers may still accept it. Take it off on one of them.",
  "service-older":
    "This Octant Connect is older than this app and cannot do that yet. Update it where it runs.",
  "terms-changed": "The terms changed just now. Read them again before you accept.",
  "library-no-end":
    "This computer cannot check what that one sent last. Another of your computers that syncs artifacts can.",
  "library-last":
    "Only that one can open the artifacts on Octant Connect. After this, nobody can without a recovery code. What is on each computer stays.",
  "library-short-end":
    "This computer cannot open everything that one sent yet. Another of your computers that syncs artifacts may.",
  "shares-last":
    "Only that computer is in some of your shared artifacts. After this, nobody can come back to those shares.",
  "shares-unchecked":
    "Octant could not check whether this is your only computer in any shared artifacts. Taking it off may end your access to those shares.",
  "shares-incomplete":
    "Octant could not finish closing or leaving your shared artifacts. If you continue, other people may still have access, and you may need another accepted computer to stop sharing.",
};

export function connectRefusalWords(kind: ConnectHostRefusalKind): string {
  return REFUSALS[kind];
}

const ADD_REFUSALS: Readonly<Partial<Record<ConnectAddRefusal, string>>> = {
  offline: "It is offline, or its Octant is closed.",
  "not-accepted": "It does not know yet that this device was accepted. Try again in a moment.",
  "removed-there":
    "This device was removed there. Let it back in there, in Settings › Computers & devices.",
  "clock-differs": "The time there differs from the time here. Set both automatically.",
  "not-reachable": "Remote access is off or paused there, or its Octant needs an update.",
  "own-certificate":
    "It uses a certificate of its own, so pair with it once, in its Settings › Computers & devices.",
};

/** Why one of the person's computers did not add this device. */
export function connectAddRefusalWords(kind: ConnectAddRefusal): string {
  return ADD_REFUSALS[kind] ?? REFUSALS[kind as ConnectHostRefusalKind];
}

/** `https://octant.example.com` as a person says it. */
export function connectAddressName(address: string): string {
  return address.replace(/^https:\/\//, "");
}

/**
 * What is said before anyone signs in where there are terms. The words in
 * brackets are the links to them and to the privacy notice, in that order.
 */
export const connectTermsWords = (address: string): string =>
  `By signing in you accept the [terms] of ${connectAddressName(address)}. Its [privacy notice] says what it keeps about you.`;

/** What goes and what stays, said before a person deletes their account. */
export const connectDeletionWords = (address: string): string =>
  `${connectAddressName(address)} deletes your sign-ins, passkeys and profile, the artifacts kept there and your public links. Nothing brings them back. Every artifact on your computers stays, and so does what you paired with a code.`;

/** A sentence in its parts, with what each of the bracketed ones opens. */
export function connectLinkedWords(
  words: string,
  links: ReadonlyArray<string>,
): ReadonlyArray<{ readonly text: string; readonly opens?: string }> {
  // Every other part stood in brackets.
  return words.split(/[[\]]/).flatMap((text, place) => {
    if (text === "") return [];
    const opens = place % 2 === 1 ? links[(place - 1) / 2] : undefined;
    return [opens === undefined ? { text } : { text, opens }];
  });
}

/** What the account's public links may be, or nothing where there is no limit. */
export function connectLinksWords(
  links: NonNullable<ConnectHostStatus["signedIn"]>["links"],
): string | undefined {
  const { most, mostDays } = links ?? {};
  const days =
    mostDays === undefined
      ? undefined
      : `${mostDays === 1 ? "1 day" : `${String(mostDays)} days`} at most`;
  if (most === undefined) return days === undefined ? undefined : `Each lasts ${days}.`;
  const many = `Your account may have ${String(most)} at once`;
  return days === undefined ? `${many}.` : `${many}, each for ${days}.`;
}

/**
 * Why a code did not sign the person in. The address is named, since a code
 * made for another one is refused in the same way. After a browser that hands
 * its answer back there is no code the person could check.
 */
export function connectCodeRefusalWords(
  kind: ConnectHostRefusalKind,
  { returns, via }: Pick<ConnectHostSignIn, "returns" | "via">,
): string {
  if (kind !== "code-refused") return REFUSALS[kind];
  if (via.kind === "passkey" || returns === true) return "That did not work. Start again.";
  return via.kind === "email"
    ? `That code did not work. It must be the newest one for ${via.email}.`
    : REFUSALS[kind];
}

/** Where the person finds the code a sign-in waits for, or that there is none to type. */
export function connectCodeWords({ address, linking, returns, via }: ConnectHostSignIn): string {
  if (via.kind === "passkey" || returns === true) {
    return "Octant goes on by itself when you are done.";
  }
  if (via.kind === "provider") {
    return `${linking === true ? "Choose the account to link" : "Sign in"} with ${via.name} in your browser, then type the code it shows.`;
  }
  switch (via.delivery) {
    case "mail":
      return `If ${via.email} may sign in to ${connectAddressName(address)}, an eight-digit code is on its way to that address.`;
    case "too-many":
      return `Too many codes were asked for ${via.email}. Wait an hour, or print one where Octant Connect runs.`;
    case "not-set-up":
      return `Print a code for ${via.email} where Octant Connect runs.`;
  }
}

/** "just now", "1 minute ago", "12 minutes ago", for a request that lasts half an hour. */
export function connectAskedAgo(askedAt: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(askedAt)) / 60_000);
  if (minutes < 1) return "just now";
  return minutes === 1 ? "1 minute ago" : `${String(minutes)} minutes ago`;
}

const withoutBreaks = (typed: string): string => typed.replace(/[\s-]/g, "");

/**
 * Why what was typed cannot be the code a new device shows, or nothing. Octant
 * showed six digits before it showed eight, and six are never taken.
 */
export function connectJoinCodeProblem(typed: string): string | undefined {
  const bare = withoutBreaks(typed);
  if (/^\d{8}$/.test(bare)) return undefined;
  if (/^\d{0,7}$/.test(bare)) {
    return "Type all eight digits. If the new device shows six, update Octant on it first.";
  }
  return "A code has eight digits.";
}

/** `48291507`, `4829-1507` or `4829 1507` as `4829 1507`. */
export function connectJoinCodeFrom(typed: string): string | undefined {
  const bare = withoutBreaks(typed);
  return /^\d{8}$/.test(bare) ? `${bare.slice(0, 4)} ${bare.slice(4)}` : undefined;
}
