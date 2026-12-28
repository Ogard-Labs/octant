import {
  CheckoutThreadBootstrap,
  CheckoutSettings,
  FolderSettings,
  FolderThreadBootstrap,
  decodeHostAnswer,
} from "@octant/contracts";
import type { MobileRemoteTransport } from "./mobileInboxClient";

/**
 * A mode's settings without its thread list, as a response and the way to read
 * it. A host from before the settings reads answers 404, and the settings come
 * from its bootstrap as before.
 */
export async function fetchMobileCheckoutSettings(transport: MobileRemoteTransport) {
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: "/api/code/settings",
  });
  if (response.status !== 404) return { response, decode: decodeHostAnswer(CheckoutSettings) };
  return {
    response: await transport.authenticatedFetch({ method: "GET", path: "/api/code/bootstrap" }),
    decode: (body: unknown): CheckoutSettings =>
      decodeHostAnswer(CheckoutThreadBootstrap)(body).settings,
  };
}

export async function fetchMobileFolderSettings(transport: MobileRemoteTransport) {
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: "/api/work/settings",
  });
  if (response.status !== 404) return { response, decode: decodeHostAnswer(FolderSettings) };
  return {
    response: await transport.authenticatedFetch({
      method: "GET",
      path: "/api/work/threads/bootstrap",
    }),
    // Absent from a host that predates Work settings.
    decode: (body: unknown): FolderSettings | undefined =>
      decodeHostAnswer(FolderThreadBootstrap)(body).settings,
  };
}
