import type { ConnectAddress } from "@octant/contracts/octant-connect";

/**
 * The Octant Connect that Ogard Labs runs for everyone, which also holds the
 * published phone app's push keys. The phone, the desktop window and the
 * computer all read it here: a person signs in there without typing an address,
 * and a computer nobody set up otherwise sends phone notifications through it.
 *
 * A build without one sets it to undefined. Octant then asks for an address to
 * sign in at, sends notifications through no service unless its person gives
 * one, and contacts nobody by itself.
 */
export const PUBLIC_OCTANT_CONNECT = "https://connect.octant.sh" as ConnectAddress | undefined;

/**
 * What signing in there accepts, and what it says it keeps about people. Known
 * here, so that they are shown before the person has it asked for anything.
 */
export const PUBLIC_OCTANT_CONNECT_PAGES = {
  terms: "https://octant.sh/connect-terms.html",
  privacy: "https://octant.sh/website-privacy.html#connect",
} as const;
