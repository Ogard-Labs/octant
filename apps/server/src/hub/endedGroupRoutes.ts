// Groups of computers ended, but an older computer may still think this one is in
// its group, and an older phone app may still ask it as one. Each gets the same
// refusal a computer in no group always gave, in the shape it already reads, and
// nothing else: no request here is authenticated, and none changes anything.

import { refused } from "./linkedRequestBody";

export const ENDED_GROUP_PREFIX = "/api/hub";

/** What the group's coordinator asked of a member; a member of nothing answers that it is none. */
const ASKED_OF_A_MEMBER: ReadonlySet<string> = new Set([
  "/api/hub/roster",
  "/api/hub/status",
  "/api/hub/usage",
  "/api/hub/standby",
  "/api/hub/wake-nudge",
  "/api/hub/wake-copy",
  "/api/hub/push-grant",
  "/api/hub/push-copy",
  "/api/hub/provision-offer",
  "/api/hub/sign-in-request",
  "/api/hub/guest",
  "/api/hub/public/visitor-fetch",
  "/api/hub/public/webhook-delivery",
]);

export function endedGroupRoutes(request: Request): Response | undefined {
  const { pathname } = new URL(request.url);
  if (pathname !== ENDED_GROUP_PREFIX && !pathname.startsWith(`${ENDED_GROUP_PREFIX}/`)) {
    return undefined;
  }
  return ASKED_OF_A_MEMBER.has(pathname) || pathname.startsWith("/api/hub/relay/")
    ? refused(401, "not-a-spoke")
    : refused(403, "hub-role-off");
}
