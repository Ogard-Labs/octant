import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { StorageOnlineSetup } from "@octant/contracts/storage-online";
import type {
  CloudDocumentBroker,
  CloudDocumentConnect,
} from "../../documents/cloudDocumentBroker";
import { consumerTenant } from "../../documents/graphDocumentTransport";
import { dropboxScopes, type DropboxSetup, type DropboxProof } from "./dropbox";
import { documentLocation } from "./documentLocation";
import { operation, requireStorage, type Location, type Transport } from "./transport";

const redirect = "http://127.0.0.1:53683/octant/storage/dropbox";
type SignInSetup = Extract<StorageOnlineSetup, { clientId: string }>;
type BindDropbox = (
  id: string,
  setup: DropboxSetup,
  signal: AbortSignal,
  proof: DropboxProof,
) => Promise<Location>;
interface Attempt {
  readonly profileId: string;
  readonly controller: AbortController;
  readonly windowId: string;
  readonly setup: SignInSetup;
  readonly exchange: () => Promise<Location | undefined>;
  readonly cancel: () => Promise<void>;
  readonly timer: ReturnType<typeof setTimeout>;
  checking: boolean;
}

async function startDropbox(
  setup: DropboxSetup,
  signal: AbortSignal,
  profileId: string,
  bind: BindDropbox,
) {
  requireStorage(/^[a-zA-Z0-9_-]{1,128}$/.test(setup.clientId));
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(32).toString("base64url");
  const url = new URL("https://www.dropbox.com/oauth2/authorize");
  url.search = new URLSearchParams({
    client_id: setup.clientId,
    response_type: "code",
    redirect_uri: redirect,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    state,
    scope: dropboxScopes(setup).join(" "),
    token_access_type: setup.remember ? "offline" : "online",
    include_granted_scopes: "none",
  }).toString();
  let code: string | undefined;
  const callback = new URL(redirect);
  const server = createServer({ headersTimeout: 10_000, requestTimeout: 15_000 }, (req, res) => {
    const raw = req.url ?? "";
    const query = new URLSearchParams(raw.slice(callback.pathname.length + 1));
    const value = query.get("code");
    const ok =
      !signal.aborted &&
      code === undefined &&
      req.method === "GET" &&
      req.headers.host === callback.host &&
      !req.headers.origin &&
      req.rawHeaders.filter((key, i) => i % 2 === 0 && key.toLowerCase() === "host").length === 1 &&
      raw.startsWith(callback.pathname + "?") &&
      !raw.includes("#") &&
      query.size === 2 &&
      query.get("state") === state &&
      value &&
      /^[!-~]{1,8192}$/.test(value);
    if (ok) {
      code = value;
      server.close();
    }
    res.writeHead(ok ? 200 : 400, {
      "content-type": "text/plain",
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'",
      "referrer-policy": "no-referrer",
      connection: "close",
    });
    res.end(ok ? "Return to Octant to finish connecting." : "Octant could not complete sign-in.");
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(Number(callback.port), callback.hostname, resolve);
  });
  server.unref();
  return {
    attemptId: randomUUID(),
    authorizationUrl: url.href,
    async exchange() {
      if (!code) return;
      return bind(profileId, setup, signal, {
        code,
        code_verifier: verifier,
        redirect_uri: redirect,
      });
    },
    async cancel() {
      server.close();
      server.closeAllConnections();
    },
  };
}

async function startDocuments(
  setup: Exclude<SignInSetup, DropboxSetup>,
  windowId: string,
  broker: CloudDocumentBroker,
  signal: AbortSignal,
  transport?: Transport,
) {
  const picker = setup.provider === "google-drive" && !setup.browse;
  // Google Picker only offers drive.file. The local policy can be narrower.
  const input: CloudDocumentConnect = {
    windowId,
    clientId: setup.clientId,
    permission: picker || setup.write ? "read-write" : "read-only",
    offline: false,
    picker,
    ...(setup.provider === "onedrive"
      ? { route: "microsoft", service: "onedrive", tenant: setup.tenant ?? "consumers" }
      : { route: "personal", service: "drive" }),
  };
  const authorization = await broker.start(input);
  requireStorage(authorization);
  const { attemptId } = authorization;
  return {
    ...authorization,
    async exchange() {
      const result = await broker.status(attemptId);
      if (result.status === "pending") return;
      requireStorage(result.status === "connected");
      const { grant } = result;
      try {
        const tid = input.tenant === "consumers" ? consumerTenant : input.tenant?.toLowerCase();
        requireStorage(
          !signal.aborted &&
            grant.route === input.route &&
            grant.service === input.service &&
            grant.clientId === input.clientId &&
            grant.permission === input.permission &&
            grant.tenant === tid &&
            !grant.offline &&
            grant.picker === picker &&
            (!picker || grant.candidates?.length),
        );
        return await documentLocation(
          broker,
          grant,
          setup,
          operation(AbortSignal.any([signal, AbortSignal.timeout(30_000)]), () => true, transport),
        );
      } catch (error) {
        await broker.disconnect(grant.connectionId);
        throw error;
      }
    },
    async cancel() {
      await broker.cancel(attemptId);
    },
  };
}

export function signIn(bind: BindDropbox, broker?: CloudDocumentBroker, transport?: Transport) {
  const pending = new Map<string, Attempt>();
  let closed = false;
  async function cancel(id: string, windowId: string) {
    const attempt = pending.get(id);
    if (!attempt || attempt.windowId !== windowId) return;
    pending.delete(id);
    clearTimeout(attempt.timer);
    attempt.controller.abort();
    await attempt.cancel();
  }
  return {
    async start(setup: StorageOnlineSetup, windowId: string) {
      requireStorage(!closed && windowId && pending.size < 32 && "clientId" in setup);
      const profileId = randomUUID();
      const controller = new AbortController();
      const flow =
        setup.provider === "dropbox"
          ? await startDropbox(setup, controller.signal, profileId, bind)
          : broker && (await startDocuments(setup, windowId, broker, controller.signal, transport));
      requireStorage(flow);
      if (closed || pending.size >= 32) {
        await flow.cancel();
        requireStorage(false);
      }
      const { attemptId, authorizationUrl } = flow;
      const timer = setTimeout(() => void cancel(attemptId, windowId), 300_000);
      timer.unref();
      pending.set(attemptId, {
        profileId,
        windowId,
        controller,
        timer,
        setup,
        checking: false,
        exchange: flow.exchange,
        cancel: flow.cancel,
      });
      return { attemptId, authorizationUrl };
    },
    async finish(id: string, windowId: string) {
      const attempt = pending.get(id);
      requireStorage(attempt && attempt.windowId === windowId);
      if (attempt.checking) return;
      attempt.checking = true;
      try {
        const location = await attempt.exchange();
        if (!location) return;
        if (attempt.controller.signal.aborted) {
          location.close?.();
          requireStorage(false);
        }
        pending.delete(id);
        clearTimeout(attempt.timer);
        return {
          provider: attempt.setup.provider,
          location,
          id: attempt.profileId,
          remember: attempt.setup.provider === "dropbox" && attempt.setup.remember === true,
        };
      } catch (error) {
        await cancel(id, windowId);
        throw error;
      } finally {
        attempt.checking = false;
      }
    },
    cancel,
    close() {
      closed = true;
      for (const [id, attempt] of pending) void cancel(id, attempt.windowId);
    },
  };
}
