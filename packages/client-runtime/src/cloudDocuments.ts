import { decodeHostAnswer } from "@octant/contracts";
import {
  CloudDocumentAuthorization,
  CloudDocumentBrowseResult,
  type CloudDocumentConnect,
  type CloudDocumentConnection,
  CloudDocumentConnections,
  type CloudDocumentContext,
  CloudDocumentDisconnected,
  CloudDocumentLinkResult,
  CloudDocumentOpenResult,
  type CloudDocumentRequest,
  CloudDocumentReconciliation,
  CloudDocumentResult,
  CloudDocumentRoots,
  CloudDocumentStatus,
} from "@octant/contracts/cloud-documents";

interface Options {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
  readonly context: CloudDocumentContext;
  readonly onAccessLost?: () => void;
}
type Command = CloudDocumentRequest["command"];
type Call<K extends Command["kind"], R = CloudDocumentResult> = (
  input: Omit<Extract<Command, { kind: K }>, "kind">,
  signal?: AbortSignal,
) => Promise<R>;
export interface CloudDocumentClient {
  readonly open: Call<"open", CloudDocumentOpenResult>;
  readonly browse: Call<"browse", CloudDocumentBrowseResult>;
  readonly openLink?: Call<"open-link", CloudDocumentLinkResult>;
  readonly save: Call<"save">;
  readonly saveCopy: Call<"save-copy">;
  readonly create?: Call<"create">;
  readonly reconcile: Call<"reconcile", CloudDocumentReconciliation>;
}
export interface CloudDocumentSetupClient {
  list(): Promise<readonly CloudDocumentConnection[] | undefined>;
  start(input: CloudDocumentConnect): Promise<CloudDocumentAuthorization | undefined>;
  status(attemptId: string): Promise<CloudDocumentStatus>;
  cancel(attemptId: string): Promise<void>;
  disconnect(connectionId: string): Promise<boolean>;
}

// A transport failure says nothing about a commit. Never replay a mutation.
function transport(options: Options) {
  const url = new URL("/api/cloud-documents", options.baseUrl).toString();
  return async function send<T>(
    command: Command,
    decode: (value: unknown) => T,
    signal?: AbortSignal,
  ): Promise<T | undefined> {
    const notify = () => {
      if (command.kind !== "roots" && !signal?.aborted) options.onAccessLost?.();
    };
    try {
      const response = await options.fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": options.windowCapability,
        },
        body: JSON.stringify({ context: options.context, command }),
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        ...(signal ? { signal } : {}),
      });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) notify();
        return undefined;
      }
      const decoded = decode(await response.json());
      if (
        typeof decoded === "object" &&
        decoded !== null &&
        "outcome" in decoded &&
        (decoded.outcome === "refused" ||
          decoded.outcome === "write-refused" ||
          decoded.outcome === "unconfirmed")
      ) {
        notify();
      }
      return decoded;
    } catch {
      return undefined;
    }
  };
}

const refused = { outcome: "refused" } as const;
export function createCloudDocumentClient(
  options: Options,
): CloudDocumentClient & { roots(signal?: AbortSignal): Promise<CloudDocumentRoots> } {
  const send = transport(options);
  async function mutation(command: Command, signal?: AbortSignal): Promise<CloudDocumentResult> {
    return (
      (await send(command, decodeHostAnswer(CloudDocumentResult), signal)) ?? {
        outcome: "unconfirmed",
      }
    );
  }
  return {
    async roots(signal) {
      return (
        (await send({ kind: "roots" }, decodeHostAnswer(CloudDocumentRoots), signal)) ?? {
          roots: [],
          destinations: [],
        }
      );
    },
    async open(input, signal) {
      return (
        (await send(
          { ...input, kind: "open" },
          decodeHostAnswer(CloudDocumentOpenResult),
          signal,
        )) ?? refused
      );
    },
    async browse(input, signal) {
      return (
        (await send(
          { ...input, kind: "browse" },
          decodeHostAnswer(CloudDocumentBrowseResult),
          signal,
        )) ?? refused
      );
    },
    async openLink(input, signal) {
      return (
        (await send(
          { ...input, kind: "open-link" },
          decodeHostAnswer(CloudDocumentLinkResult),
          signal,
        )) ?? refused
      );
    },
    save: (input, signal) => mutation({ ...input, kind: "save" }, signal),
    saveCopy: (input, signal) => mutation({ ...input, kind: "save-copy" }, signal),
    create: (input, signal) => mutation({ ...input, kind: "create" }, signal),
    reconcile: async (input, signal) =>
      (await send(
        { ...input, kind: "reconcile" },
        decodeHostAnswer(CloudDocumentReconciliation),
        signal,
      )) ?? { outcome: "unconfirmed" },
  };
}

export function createCloudDocumentSetupClient(
  options: Options & { readonly onChange?: () => void },
): CloudDocumentSetupClient {
  const send = transport(options);
  return {
    async list() {
      return send({ kind: "list" }, decodeHostAnswer(CloudDocumentConnections));
    },
    async start(input) {
      const answer = await send(
        { ...input, kind: "connect" },
        decodeHostAnswer(CloudDocumentAuthorization),
      );
      if (!answer) return undefined;
      const expected =
        input.route === "personal"
          ? "https://accounts.google.com/"
          : "https://login.microsoftonline.com/";
      return answer.authorizationUrl.startsWith(expected) ? answer : undefined;
    },
    async status(attemptId) {
      const answer = await send(
        { kind: "status", attemptId },
        decodeHostAnswer(CloudDocumentStatus),
      );
      if (answer?.status === "connected") options.onChange?.();
      return answer ?? { status: "refused" };
    },
    async cancel(attemptId) {
      await send({ kind: "cancel", attemptId }, decodeHostAnswer(CloudDocumentStatus));
    },
    async disconnect(connectionId) {
      const answer = await send(
        { kind: "disconnect", connectionId },
        decodeHostAnswer(CloudDocumentDisconnected),
      );
      // The host can retire local access before cleanup fails or the reply is lost.
      options.onChange?.();
      return answer?.disconnected === true;
    },
  };
}
