import type { SitePorts } from "./openSite";

/**
 * The web build of the phone app has no native module that opens a port or
 * holds a connection to a computer's pin, so it opens no site.
 */
export const sitePorts: SitePorts | undefined = undefined;
