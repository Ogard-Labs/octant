import type { ConnectAddress } from "@octant/contracts";

/**
 * The phone notification service this version of Octant comes with: the Octant
 * Connect that holds the published app's push keys. A computer nobody set up
 * otherwise sends through it.
 *
 * It is undefined until that service runs. A computer then sends through no
 * service unless its person gives an address, and contacts nobody by itself.
 */
export const BUILT_IN_NOTIFICATION_SERVICE = undefined as ConnectAddress | undefined;
