import {
  CloudDocumentAuthorization,
  CloudDocumentBearer,
  CloudDocumentGrant,
  CloudDocumentStatus,
  type CloudDocumentConnect,
} from "@octant/host-runtime";
import { Schema } from "effect";
import { noteIssuedSecret } from "../process/secretRedaction";

export type {
  CloudDocumentAuthorization,
  CloudDocumentBearer,
  CloudDocumentConnect,
  CloudDocumentGrant,
  CloudDocumentStatus,
};

export interface CloudDocumentBroker {
  readonly start: (input: CloudDocumentConnect) => Promise<CloudDocumentAuthorization | undefined>;
  /** Only the host sees cleanupId when delivery and local removal are both uncertain. */
  readonly status: (
    attemptId: string,
  ) => Promise<CloudDocumentStatus | { readonly status: "refused"; readonly cleanupId: string }>;
  readonly cancel: (attemptId: string) => Promise<void>;
  /** Absence means no authoritative snapshot, so the caller must retain bindings. */
  readonly list: () => Promise<readonly CloudDocumentGrant[] | undefined>;
  /** False retains a cleanup reference until the broker confirms local removal or absence. */
  readonly disconnect: (connectionId: string) => Promise<boolean>;
  /** Host adapters only. No generic URL, credential reference or caller-selected scope. */
  readonly access: (
    connectionId: string,
    generation: number,
  ) => Promise<CloudDocumentBearer | undefined>;
}

export function createCloudDocumentBroker(options: {
  readonly baseUrl: string;
  readonly token: string;
  readonly fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}): CloudDocumentBroker {
  const fetch = options.fetch ?? globalThis.fetch;
  const windows = new Map<
    string,
    { readonly windowId: string; readonly expiresAt: number; cancelled: boolean; checking: boolean }
  >();
  async function post<A>(
    operation: string,
    body: unknown,
    schema: Schema.Decoder<A>,
  ): Promise<A | undefined> {
    try {
      if (!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/?$/.test(options.baseUrl) || !options.token)
        return;
      const url = new URL("/v1/cloud-documents/" + operation, options.baseUrl);
      const response = await fetch(url, {
        method: "POST",
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        headers: {
          "content-type": "application/json",
          "x-octant-credential-broker-token": options.token,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(95_000),
      });
      if (!response.ok || response.redirected) return;
      return Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })(await response.json());
    } catch {
      return;
    }
  }
  return {
    async start(input) {
      for (const [id, entry] of windows) if (entry.expiresAt <= Date.now()) windows.delete(id);
      const start = await post("start", input, CloudDocumentAuthorization);
      if (!start) return;
      const endpoint =
        input.route === "personal"
          ? "https://accounts.google.com/o/oauth2/v2/auth?"
          : "https://login.microsoftonline.com/";
      if (!start.authorizationUrl.startsWith(endpoint)) return;
      windows.set(start.attemptId, {
        windowId: input.windowId,
        expiresAt: Date.now() + 300_000,
        cancelled: false,
        checking: false,
      });
      return start;
    },
    async status(attemptId) {
      const entry = windows.get(attemptId);
      if (!entry) return { status: "refused" };
      if (entry.checking) return { status: "pending" };
      entry.checking = true;
      const owner = { attemptId, windowId: entry.windowId };
      const status = await post("status", owner, CloudDocumentStatus);
      if (!status || status.status === "pending") {
        entry.checking = false;
        if (entry.cancelled) return { status: "cancelled" };
        if (Date.now() < entry.expiresAt) return { status: "pending" };
        windows.delete(attemptId);
        await post("cancel", owner, Schema.Boolean);
        return { status: "refused" };
      }
      if (status.status === "connected") {
        const { connectionId, generation } = status.grant;
        const confirm = () =>
          post("receipt", { ...owner, connectionId, generation }, Schema.Boolean);
        let confirmed = entry.cancelled ? false : await confirm();
        if (confirmed === undefined && !entry.cancelled) confirmed = await confirm();
        windows.delete(attemptId);
        if (confirmed && !entry.cancelled) return status;
        // The first receipt may have committed even if every response was
        // lost. Keep this candidate with a cleanup owner until proven absent.
        if (!(await post("disconnect", { connectionId }, Schema.Boolean)))
          return { status: "refused", cleanupId: connectionId };
        return { status: entry.cancelled ? "cancelled" : "refused" };
      }
      windows.delete(attemptId);
      return entry.cancelled ? { status: "cancelled" } : status;
    },
    async cancel(attemptId) {
      const entry = windows.get(attemptId);
      windows.delete(attemptId);
      if (entry) {
        entry.cancelled = true;
        await post("cancel", { attemptId, windowId: entry.windowId }, Schema.Boolean);
      }
    },
    async list() {
      return post("list", {}, Schema.Array(CloudDocumentGrant));
    },
    async disconnect(connectionId) {
      return (await post("disconnect", { connectionId }, Schema.Boolean)) === true;
    },
    async access(connectionId, generation) {
      const grant = await post("access", { connectionId, generation }, CloudDocumentBearer);
      if (grant?.connectionId !== connectionId || grant.generation !== generation) return;
      noteIssuedSecret(grant.accessToken);
      return grant;
    },
  };
}
