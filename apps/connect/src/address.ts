import { decodeUserEmailAddress } from "@octant/contracts/user-profile";
import { connectEmailKey } from "@octant/domain/octant-connect-policy";

/** Characters that show as nothing, or change how the text around them shows. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** The one spelling of an email address this service keeps, or none for what is no address. */
export function addressKey(text: string): string | undefined {
  try {
    return connectEmailKey(decodeUserEmailAddress(text));
  } catch {
    return undefined;
  }
}

/**
 * The same, for an address that is new here. A stranger's ends up on the
 * operator's screen and in their terminal, so nothing in it may show as
 * something else, and a domain has one way to be written.
 */
export function readAddress(text: string): string | undefined {
  const key = addressKey(text);
  if (key === undefined || HIDDEN.test(key)) return undefined;
  const labels = key.slice(key.lastIndexOf("@") + 1).split(".");
  return labels.includes("") ? undefined : key;
}

/** Second levels under a country where names are handed out, as in `example.co.uk`. */
const SHARED_SECOND_LEVEL = /^(ac|co|com|edu|gob|gov|mil|ne|net|nom|or|org)$/;
const DOTS_DO_NOT_COUNT = new Set(["gmail.com", "googlemail.com"]);

/** The name somebody registered, near enough for a limit: subdomains of it cost nothing. */
export function siteOf(email: string): string {
  const labels = email.slice(email.lastIndexOf("@") + 1).split(".");
  const [second = "", top = ""] = labels.slice(-2);
  const kept = top.length === 2 && SHARED_SECOND_LEVEL.test(second) ? 3 : 2;
  return labels.slice(-kept).join(".");
}

/** The mailbox an address most likely ends up in, for a limit alone: many spellings lead to one. */
export function mailboxOf(email: string): string {
  const at = email.lastIndexOf("@");
  const domain = email.slice(at + 1);
  const name = email.slice(0, at).replace(/(?<=.)\+.*$/s, "");
  return DOTS_DO_NOT_COUNT.has(domain)
    ? `${name.replaceAll(".", "")}@gmail.com`
    : `${name}@${domain}`;
}
