// What a person reads when Octant Connect, or their own computer on its
// behalf, would not do what they asked. The window, the phone and `octant
// connect` say it in the same words.

import type {
  ConnectHostRefusalKind,
  ConnectHostSignIn,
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
    "That address already has an account here. Sign in with an email code, then link the account on a computer, in Settings › Octant Connect.",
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
};

export function connectRefusalWords(kind: ConnectHostRefusalKind): string {
  return REFUSALS[kind];
}

const ADD_REFUSALS: Readonly<Partial<Record<ConnectAddRefusal, string>>> = {
  offline: "It is offline, or its Octant is closed.",
  "not-accepted": "It does not know yet that this device was accepted. Try again in a moment.",
  "removed-there":
    "This device was removed there. Let it back in there, in Settings › Octant Connect.",
  "clock-differs": "The time there differs from the time here. Set both automatically.",
  "not-reachable": "Remote access or reaching it through Connect is off there.",
  "own-certificate":
    "It uses a certificate of its own, so pair with it once, in its Remote access.",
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
 * Why a code did not sign the person in. The address is named, since a code
 * made for another one is refused in the same way.
 */
export function connectCodeRefusalWords(
  kind: ConnectHostRefusalKind,
  { via }: Pick<ConnectHostSignIn, "via">,
): string {
  return kind === "code-refused" && via.kind === "email"
    ? `That code did not work. It must be the newest one for ${via.email}.`
    : REFUSALS[kind];
}

/** Where the person finds the code a sign-in waits for. */
export function connectCodeWords({ address, linking, via }: ConnectHostSignIn): string {
  if (via.kind === "provider") {
    return `${linking === true ? "Choose the account to link" : "Sign in"} with ${via.name} in your browser, then type the code it shows.`;
  }
  switch (via.delivery) {
    case "mail":
      return `If ${via.email} may sign in to ${connectAddressName(address)}, a code is on its way to it.`;
    case "too-many":
      return `Too many codes were asked for ${via.email}. Wait an hour, or print one where Octant Connect runs.`;
    case "not-set-up":
      return `Print a code for ${via.email} where Octant Connect runs.`;
  }
}
