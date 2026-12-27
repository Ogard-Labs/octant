import type { ConnectAddress } from "@octant/contracts/octant-connect";

/**
 * The Octant Connect that Ogard Labs runs for everyone, which also holds the
 * published phone app's push keys. The phone, the desktop window and the
 * computer all read it here: a person signs in there without typing an address,
 * and a computer nobody set up otherwise sends phone notifications through it.
 *
 * It is undefined until that service runs. Octant then asks for an address to
 * sign in at, sends notifications through no service unless its person gives
 * one, and contacts nobody by itself.
 */
export const PUBLIC_OCTANT_CONNECT = undefined as ConnectAddress | undefined;
