export {
  HIDE_ACCOUNT_IDENTITIES_EVENT,
  HIDE_ACCOUNT_IDENTITIES_STORAGE_KEY,
  readHideAccountIdentities,
} from "./hideAccountIdentitiesKey";
export { useHideAccountIdentities, writeHideAccountIdentities } from "./hideAccountIdentitiesStore";
import { readHideAccountIdentities } from "./hideAccountIdentitiesKey";

/**
 * What a masked value is, for the reveal tooltip and accessible name. Later
 * masking of addresses and keys adds kinds here without changing callers of
 * kinds they already pass.
 */
export type MaskedValueKind = "email" | "username" | "name" | "account";

export function hiddenIdentityName(kind: MaskedValueKind): string {
  switch (kind) {
    case "email":
      return "hidden email";
    case "username":
      return "hidden username";
    case "name":
      return "hidden name";
    case "account":
      return "hidden account";
  }
}

export function revealIdentityLabel(kind: MaskedValueKind): string {
  switch (kind) {
    case "email":
      return "Reveal email";
    case "username":
      return "Reveal username";
    case "name":
      return "Reveal name";
    case "account":
      return "Reveal account";
  }
}

export function revealIdentityHint(kind: MaskedValueKind): string {
  switch (kind) {
    case "email":
      return "Click to reveal email";
    case "username":
      return "Click to reveal username";
    case "name":
      return "Click to reveal name";
    case "account":
      return "Click to reveal account";
  }
}

/** The identity itself, or a spoken placeholder that does not name it. */
export function spokenIdentity(
  kind: MaskedValueKind,
  value: string,
  hiding: boolean = readHideAccountIdentities(),
): string {
  return hiding ? hiddenIdentityName(kind) : value;
}
