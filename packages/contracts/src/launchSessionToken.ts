import { Schema } from "effect";

/** Canonical 256-bit base64url token shape shared with window authority. */
export const LAUNCH_SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

/**
 * Opaque, single-use, short-lived token that bootstraps a browser client
 * session. The launcher creates it through the desktop bridge secret and the
 * renderer exchanges it once, from the origin it was minted for, for the
 * per-window capability. It is transmitted
 * in a URL fragment so it never reaches the server access log.
 */
export const LaunchSessionToken = Schema.String.pipe(
  Schema.check(Schema.isPattern(LAUNCH_SESSION_TOKEN_PATTERN)),
  Schema.brand("LaunchSessionToken"),
);
export type LaunchSessionToken = typeof LaunchSessionToken.Type;

export function isCanonicalLaunchSessionToken(value: unknown): value is string {
  return typeof value === "string" && LAUNCH_SESSION_TOKEN_PATTERN.test(value);
}
