import type { StorageOnlineSetup } from "@octant/contracts/storage-online";
import { object } from "../../documents/googleDocumentApi";
import { noteIssuedSecret } from "../../process/secretRedaction";
import { json, requireStorage, type IO } from "./transport";

export type DropboxSetup = Extract<StorageOnlineSetup, { provider: "dropbox" }>;
export type DropboxSession = DropboxSetup & {
  readonly account: string;
  readonly namespace: string;
  readonly remember: true;
  readonly refresh: string;
};
export interface DropboxProof {
  readonly code: string;
  readonly code_verifier: string;
  readonly redirect_uri: string;
}

export function dropboxScopes(setup: DropboxSetup) {
  return [
    "account_info.read",
    "files.metadata.read",
    "files.content.read",
    ...(setup.write ? ["files.content.write"] : []),
    ...(setup.audience ? ["sharing.read"] : []),
  ];
}

async function verify(io: IO, account: string, authorization: string) {
  const body = await json(
    await io.send("https://api.dropboxapi.com/2/users/get_current_account", {
      method: "POST",
      headers: { authorization },
    }),
  );
  const namespace = object(body.root_info)?.home_namespace_id;
  requireStorage(
    body.account_id === account &&
      body.disabled !== true &&
      typeof namespace === "string" &&
      /^\d+$/.test(namespace),
    "reconnect",
  );
  return namespace;
}

// Recheck the identity and namespace even when a refresh returns a valid
// bearer. Only a refresh may omit the old grant's unchanged scope list.
export async function session(
  io: IO,
  setup: DropboxSetup | DropboxSession,
  proof?: DropboxProof,
  persist?: (value: DropboxSession) => Promise<void>,
) {
  async function exchange(io: IO, previous?: DropboxSession) {
    requireStorage(previous || proof);
    const form = new URLSearchParams({
      client_id: setup.clientId,
      ...(previous
        ? { grant_type: "refresh_token", refresh_token: previous.refresh }
        : { grant_type: "authorization_code", ...proof }),
    });
    const token = await json(
      await io.send("https://api.dropboxapi.com/oauth2/token", { method: "POST", body: form }),
      65536,
    );
    const { access_token, expires_in } = token;
    const expected = dropboxScopes(setup);
    const account = token.account_id ?? previous?.account;
    const scope = token.scope ?? (previous ? expected.join(" ") : undefined);
    requireStorage(
      typeof access_token === "string" &&
        /^[!-~]{1,16384}$/.test(access_token) &&
        typeof account === "string" &&
        /^dbid:[\w-]{1,256}$/.test(account) &&
        typeof scope === "string" &&
        expected.every((s) => scope.split(" ").includes(s)) &&
        scope.split(" ").length === expected.length &&
        typeof expires_in === "number" &&
        expires_in > 0 &&
        Number.isSafeInteger(expires_in) &&
        token.token_type === "bearer" &&
        (!previous || previous.account === account),
    );
    const expires = Date.now() + expires_in * 1000;
    noteIssuedSecret(access_token);
    const authorization = "Bearer " + access_token;
    const namespace = await verify(io, account, authorization);
    requireStorage(io.live() && (!previous || previous.namespace === namespace), "reconnect");
    let stored: DropboxSession | undefined;
    if (setup.remember) {
      const refresh = token.refresh_token ?? previous?.refresh;
      requireStorage(typeof refresh === "string" && /^[!-~]{1,16384}$/.test(refresh) && persist);
      noteIssuedSecret(refresh);
      stored = { ...setup, account, namespace, refresh, remember: true };
      await persist(stored);
    }
    requireStorage(io.live());
    return { expires, authorization, account, namespace, stored };
  }
  let state = await exchange(io, "refresh" in setup ? setup : undefined);
  let waiting: Promise<void> | undefined;
  async function current(io: IO) {
    if (state.expires <= Date.now() + 60_000 && state.stored) {
      waiting ??= exchange(io, state.stored)
        .then((next) => {
          state = next;
        })
        .finally(() => {
          waiting = undefined;
        });
      await waiting;
    }
    requireStorage(io.live() && state.expires > Date.now(), "reconnect");
    return state.authorization;
  }
  const { account, namespace } = state;
  return {
    account,
    namespace,
    verify: async (io: IO) => verify(io, account, await current(io)),
    async headers(io: IO) {
      return {
        authorization: await current(io),
        ...(setup.fullDropbox
          ? {
              "Dropbox-API-Path-Root": JSON.stringify({
                ".tag": "namespace_id",
                namespace_id: namespace,
              }),
            }
          : {}),
      };
    },
  };
}
