import { isIP } from "node:net";
import {
  CONNECT_RETURN_PATH,
  ConnectRegistration,
  ConnectSignInRequestId,
  type ConnectWayBack,
} from "@octant/contracts/octant-connect";
import { connectReturnLink } from "@octant/domain/octant-connect-policy";
import { Schema } from "effect";
import { answer, refusal } from "./answers.ts";
import { isP256PublicKey } from "./keys.ts";
import type { NetworkBucket } from "./limits.ts";
import type { HandedBack, PasskeyOutcome, SignIn } from "./signIn.ts";
import type { ConnectStore } from "./store.ts";
import { checkAssertion, PASSKEY_ALGORITHMS, readNewPasskey } from "./webauthn.ts";

const MAX_BODY_BYTES = 16 * 1024;
/** How long the browser keeps its own prompt open. */
const PROMPT_MS = 120_000;

/** What the pages here post, none of it to be asked by an app. */
const PATHS = {
  start: "/sign-in/passkey/start",
  ask: "/sign-in/passkey/ask",
  answer: "/sign-in/passkey/answer",
} as const;
export const PASSKEY_BUCKETS: Readonly<Record<string, NetworkBucket>> = {
  [PATHS.start]: "sign-in",
  [PATHS.ask]: "sign-in",
  [PATHS.answer]: "code",
};

const strict = { onExcessProperty: "error" } as const;
const base64Url = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]*$/));
const said = { id: base64Url, clientDataJSON: base64Url, authenticatorData: base64Url };
export const Assertion = Schema.Struct({ ...said, signature: base64Url, userHandle: base64Url });
export const Creation = Schema.Struct({ ...said, publicKey: base64Url, algorithm: Schema.Int });

const decodeStart = Schema.decodeUnknownSync(
  Schema.Struct({ registration: ConnectRegistration }),
  strict,
);
const decodeAsk = Schema.decodeUnknownSync(
  Schema.Struct({ requestId: ConnectSignInRequestId }),
  strict,
);
const decodeAnswer = Schema.decodeUnknownSync(
  Schema.Struct({
    requestId: ConnectSignInRequestId,
    credential: Schema.Union([Assertion, Creation]),
  }),
  strict,
);

export function read<A>(decode: (value: unknown) => A, body: string): A | undefined {
  try {
    return decode(JSON.parse(body));
  } catch {
    return undefined;
  }
}

/**
 * The name passkeys for this address belong to: its own host name and nothing
 * wider. An address that is a number has none, since no browser makes one there.
 */
export function passkeyHost(address: string): string | undefined {
  const name = new URL(address).hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return isIP(name) === 0 ? name : undefined;
}

/** What a browser goes to with its answer, for its page to submit or follow. */
export type BackTo =
  | {
      readonly kind: "loopback";
      readonly action: string;
      readonly requestId: string;
      readonly code: string;
    }
  | { readonly kind: "app"; readonly url: string };

export const loopbackOrigin = (port: number) => `http://127.0.0.1:${String(port)}`;

export function backTo({ back, code, requestId }: HandedBack<ConnectWayBack>): BackTo {
  if (back.kind === "app") return { kind: "app", url: connectReturnLink({ requestId, code }) };
  const action = `${loopbackOrigin(back.port)}${CONNECT_RETURN_PATH}`;
  return { kind: "loopback", action, requestId, code };
}

/** No list of passkeys: the browser offers the ones it has, and the answer says whose it is. */
export const usePasskeyOptions = (challenge: string, rpId: string) => ({
  challenge,
  rpId,
  userVerification: "required",
  timeout: PROMPT_MS,
});

export const makePasskeyOptions = ({
  challenge,
  held,
  rpId,
  user,
}: {
  readonly challenge: string;
  readonly rpId: string;
  /** Whose it is to be, and what the browser calls them. */
  readonly user: { readonly id: string; readonly name: string };
  /** The credential ids of those there are already. */
  readonly held: ReadonlyArray<string>;
}) => ({
  challenge,
  rp: { id: rpId, name: "Octant Connect" },
  user: {
    id: Buffer.from(user.id, "utf8").toString("base64url"),
    name: user.name,
    displayName: user.name,
  },
  pubKeyCredParams: PASSKEY_ALGORITHMS.map((alg) => ({ type: "public-key", alg })),
  excludeCredentials: held.map((id) => ({ type: "public-key", id })),
  authenticatorSelection: {
    residentKey: "required",
    requireResidentKey: true,
    userVerification: "required",
  },
  attestation: "none",
  timeout: PROMPT_MS,
});

/**
 * What this service's own pages ask and answer about a passkey. Nothing here is
 * signed by a Connect key: the request id names an app's own sign-in, and what
 * comes of it works only with that app's key.
 */
export async function handlePasskeys(
  request: Request,
  url: URL,
  context: { readonly address: string; readonly signIn: SignIn; readonly store: ConnectStore },
): Promise<Response | undefined> {
  if (request.method !== "POST" || PASSKEY_BUCKETS[url.pathname] === undefined) return undefined;
  const { address, signIn, store } = context;
  const rpId = passkeyHost(address);
  if (rpId === undefined) return refusal("not-offered");
  // Only a page of this service's own asks. A browser fills this in itself.
  if (request.headers.get("origin") !== address) return refusal("not-allowed");
  if (request.headers.get("content-type") !== "application/json") return refusal("invalid");
  const body = await request.text();
  if (Buffer.byteLength(body) > MAX_BODY_BYTES) return refusal("invalid");

  if (url.pathname === PATHS.start) {
    const asked = read(decodeStart, body);
    if (asked === undefined || !isP256PublicKey(asked.registration.publicKey)) {
      return refusal("invalid");
    }
    const { challenge, requestId } = signIn.startPage(asked.registration);
    return answer({ status: "ok", requestId, options: usePasskeyOptions(challenge, rpId) });
  }

  if (url.pathname === PATHS.ask) {
    const asked = read(decodeAsk, body);
    if (asked === undefined) return refusal("invalid");
    const started = signIn.askPasskey(asked.requestId);
    if (started === undefined) return refusal("code-refused");
    const { addFor, challenge, registration } = started;
    return answer({
      status: "ok",
      does: addFor === undefined ? "sign-in" : "add",
      platform: registration.platform,
      options:
        addFor === undefined
          ? usePasskeyOptions(challenge, rpId)
          : makePasskeyOptions({
              challenge,
              rpId,
              user: { id: addFor.accountId, name: addFor.email },
              held: store.passkeys(addFor.accountId).map(({ credentialId }) => credentialId),
            }),
    });
  }

  const answered = read(decodeAnswer, body);
  if (answered === undefined) return refusal("invalid");
  const { credential, requestId } = answered;
  const handed = signIn.answerPasskey(
    requestId,
    ({ adds, challenge }): PasskeyOutcome | undefined => {
      const asked = { challenge, origin: address, rpId };
      if (adds) {
        if (!("publicKey" in credential)) return undefined;
        const passkey = readNewPasskey({ ...asked, credential });
        return passkey === undefined ? undefined : { kind: "new", passkey };
      }
      if (!("signature" in credential)) return undefined;
      const held = store.passkeyByCredential(credential.id);
      if (held === undefined) return undefined;
      const used = checkAssertion({ ...asked, credential, held, accountId: held.accountId });
      return used === undefined ? undefined : { kind: "used", ...used };
    },
  );
  if (handed === undefined) return refusal("code-refused");
  const { back, code } = handed;
  return answer({
    status: "ok",
    // This service's own page has the key itself, so it only needs the code.
    back: back.kind === "page" ? { kind: "page", code } : backTo({ back, code, requestId }),
  });
}
