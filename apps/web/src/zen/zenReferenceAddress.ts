import { normalizeZenReferenceUrl } from "@octant/contracts/zen";

export type ZenReferenceAddress =
  | { readonly kind: "address"; readonly url: string }
  | { readonly kind: "refused"; readonly message: string };

const UNREADABLE: ZenReferenceAddress = {
  kind: "refused",
  message: "Write a full web address, such as https://example.com.",
};

/**
 * What a person typed in the link field, as the address the desk keeps. A site
 * written without its scheme, as people write them, is read as https.
 */
export function readReferenceAddress(typed: string): ZenReferenceAddress {
  const value = typed.trim();
  if (value.length === 0 || /\s/.test(value)) return UNREADABLE;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
  if (!hasScheme) {
    const site = value.split(/[/?#]/, 1)[0] ?? "";
    // A scheme without slashes, such as mailto:, is not a site name.
    if (!site.includes(".") || /^[a-z]+:(?!\d)/i.test(value)) return UNREADABLE;
  }
  try {
    const url = new URL(hasScheme ? value : `https://${value}`);
    if (url.username.length > 0 || url.password.length > 0) {
      return { kind: "refused", message: "Leave the user name and password out of the address." };
    }
    return { kind: "address", url: normalizeZenReferenceUrl(url.toString()) };
  } catch {
    return UNREADABLE;
  }
}
