import {
  CANVAS_PUBLIC_SHARE_WIRE_VERSION,
  decodeCanvasPublicShareCreated,
  decodeCanvasPublicShareRefusal,
  decodeCanvasPublicShareRevoked,
  decodeCanvasPublicShareUpdated,
  type CanvasPublicShareCreated,
  type CanvasPublicShareDocument,
  type CanvasPublicShareId,
  type CanvasPublicShareRefusalCode,
  type CanvasPublicShareServiceUrl,
  type CanvasPublicShareUpdated,
} from "@octant/contracts/canvas-public-share";
import type { CanvasExportLinkExpiry } from "@octant/contracts/canvas-export";
import { CONNECT_SHARE_PASS_HEADER } from "@octant/contracts/octant-connect";

/**
 * How the host reaches the public Canvas share service.
 *
 * This is the only code that sends anything there, and it is reached only from
 * the Public link export destination after the person approved a card, and
 * from revoke. Tests replace it; nothing here runs at host start.
 */
export type CanvasPublicShareCallOutcome<T> =
  | { readonly kind: "ok"; readonly value: T }
  | {
      readonly kind: "refused";
      readonly code: CanvasPublicShareRefusalCode;
      readonly message: string;
    }
  /** No answer, or one this host cannot read: whether it happened is unknown. */
  | { readonly kind: "unreachable" };

export interface CanvasPublicShareServicePort {
  readonly create: (input: {
    readonly serviceUrl: CanvasPublicShareServiceUrl;
    readonly shareId: CanvasPublicShareId;
    readonly ownerSecret: string;
    readonly document: CanvasPublicShareDocument;
    readonly expiry: CanvasExportLinkExpiry;
    readonly password?: string;
  }) => Promise<CanvasPublicShareCallOutcome<CanvasPublicShareCreated>>;
  readonly update: (input: {
    readonly serviceUrl: CanvasPublicShareServiceUrl;
    readonly shareId: CanvasPublicShareId;
    readonly ownerSecret: string;
    readonly document: CanvasPublicShareDocument;
    readonly expiry: CanvasExportLinkExpiry;
    readonly password?: string;
  }) => Promise<CanvasPublicShareCallOutcome<CanvasPublicShareUpdated>>;
  readonly revoke: (input: {
    readonly serviceUrl: CanvasPublicShareServiceUrl;
    readonly shareId: CanvasPublicShareId;
    readonly ownerSecret: string;
  }) => Promise<CanvasPublicShareCallOutcome<{ readonly shareId: CanvasPublicShareId }>>;
}

const REQUEST_TIMEOUT_MS = 15_000;

/**
 * A pass to create one link, from the Octant Connect service that a share
 * service belongs to; undefined when it belongs to none this host is signed in
 * to, and the create then goes without.
 */
export type CanvasPublicSharePassSource = (link: {
  readonly serviceUrl: CanvasPublicShareServiceUrl;
  readonly shareId: CanvasPublicShareId;
}) => Promise<string | undefined>;

/** The port over HTTPS (or loopback HTTP), with the platform `fetch`. */
export function createHttpCanvasPublicShareServicePort(
  fetchImpl: typeof fetch = globalThis.fetch,
  passFor: CanvasPublicSharePassSource = async () => undefined,
): CanvasPublicShareServicePort {
  const call = async <T>(
    url: URL,
    init: {
      readonly method: string;
      readonly body?: unknown;
      readonly ownerSecret?: string;
      readonly pass?: string;
    },
    decode: (value: unknown) => T,
  ): Promise<CanvasPublicShareCallOutcome<T>> => {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: init.method,
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          accept: "application/json",
          ...(init.body === undefined ? {} : { "content-type": "application/json" }),
          ...(init.ownerSecret === undefined
            ? {}
            : { authorization: `Bearer ${init.ownerSecret}` }),
          ...(init.pass === undefined ? {} : { [CONNECT_SHARE_PASS_HEADER]: init.pass }),
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });
    } catch {
      return { kind: "unreachable" };
    }
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      return { kind: "unreachable" };
    }
    if (response.ok) {
      try {
        return { kind: "ok", value: decode(json) };
      } catch {
        return { kind: "unreachable" };
      }
    }
    try {
      const refusal = decodeCanvasPublicShareRefusal(json);
      return { kind: "refused", code: refusal.code, message: refusal.message };
    } catch {
      return { kind: "unreachable" };
    }
  };
  const shareUrl = (serviceUrl: string, shareId: CanvasPublicShareId) =>
    new URL(`/api/v1/shares/${encodeURIComponent(String(shareId))}`, serviceUrl);

  return {
    create: async (input) => {
      const pass = await passFor(input);
      return await call(
        new URL("/api/v1/shares", input.serviceUrl),
        {
          method: "POST",
          ...(pass === undefined ? {} : { pass }),
          body: {
            schemaVersion: CANVAS_PUBLIC_SHARE_WIRE_VERSION,
            kind: "canvas-public-share-owned-create",
            shareId: input.shareId,
            ownerSecret: input.ownerSecret,
            document: input.document,
            expiry: input.expiry,
            ...(input.password === undefined ? {} : { password: input.password }),
          },
        },
        decodeCanvasPublicShareCreated,
      );
    },
    update: (input) =>
      call(
        shareUrl(input.serviceUrl, input.shareId),
        {
          method: "PUT",
          ownerSecret: input.ownerSecret,
          body: {
            schemaVersion: CANVAS_PUBLIC_SHARE_WIRE_VERSION,
            kind: "canvas-public-share-update",
            document: input.document,
            expiry: input.expiry,
            ...(input.password === undefined ? {} : { password: input.password }),
          },
        },
        decodeCanvasPublicShareUpdated,
      ),
    revoke: (input) =>
      call(
        shareUrl(input.serviceUrl, input.shareId),
        { method: "DELETE", ownerSecret: input.ownerSecret },
        decodeCanvasPublicShareRevoked,
      ),
  };
}
