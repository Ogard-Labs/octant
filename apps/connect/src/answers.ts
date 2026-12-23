import type { ConnectRefusal, ConnectRefusalKind } from "@octant/contracts/octant-connect";

/** Headers that keep any answer out of caches, indexes, frames and referrers. */
export const PRIVATE_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
};

const STATUS: Readonly<Record<ConnectRefusalKind, number>> = {
  "not-signed-in": 401,
  "bad-proof": 401,
  "clock-differs": 401,
  "not-allowed": 403,
  "code-refused": 403,
  "provider-refused": 403,
  "provider-not-linked": 403,
  "too-many": 429,
  "profile-changed": 409,
  "thread-settings-changed": 409,
  "circle-changed": 409,
  "not-found": 404,
  "not-offered": 404,
  invalid: 400,
  unavailable: 503,
};

export function answer(body: object, status = 200): Response {
  return Response.json(body, { status, headers: PRIVATE_HEADERS });
}

export function refusal(kind: ConnectRefusalKind, retryAfterMs?: number): Response {
  const body: ConnectRefusal = {
    status: "refused",
    kind,
    ...(retryAfterMs === undefined
      ? {}
      : { retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)) }),
  };
  const response = answer(body, STATUS[kind]);
  if (body.retryAfterSeconds !== undefined) {
    response.headers.set("retry-after", String(body.retryAfterSeconds));
  }
  return response;
}
