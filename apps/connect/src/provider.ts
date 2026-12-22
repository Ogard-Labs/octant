import { createHash, createPublicKey, verify, type JsonWebKeyInput } from "node:crypto";
import type { ConnectProviderIdentity } from "@octant/domain/octant-connect-policy";
import type { ProviderConfig } from "./config.ts";
import type { Clock } from "./limits.ts";

const FETCH_TIMEOUT_MS = 10_000;
const DISCOVERY_LIFETIME_MS = 60 * 60 * 1000;
const KEYS_REFETCH_MS = 60_000;
const CLOCK_SKEW_MS = 60_000;
const MAX_ANSWER_BYTES = 256 * 1024;

type JsonWebKey = JsonWebKeyInput["key"];
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

interface Discovery {
  readonly at: number;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly keysUrl: string;
  readonly postsSecret: boolean;
}

interface ProviderKey {
  readonly kid: string | undefined;
  readonly alg: "RS256" | "ES256";
  readonly jwk: JsonWebKey;
}

export interface ProviderAnswer extends ConnectProviderIdentity {
  readonly name?: string;
}

const record = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/**
 * One OpenID Connect provider the service's owner registered a client with.
 * Every failure is thrown without the provider's own words; the caller
 * answers all of them the same way.
 */
export class SignInProvider {
  readonly #config: ProviderConfig;
  readonly #clock: Clock;
  readonly #fetch: Fetch;
  #discovery: Discovery | undefined;
  #keys: { readonly at: number; readonly keys: ReadonlyArray<ProviderKey> } | undefined;

  constructor(config: ProviderConfig, clock: Clock, fetchImpl: Fetch = globalThis.fetch) {
    this.#config = config;
    this.#clock = clock;
    this.#fetch = fetchImpl;
  }

  get name(): string {
    return this.#config.name;
  }

  async authorizationUrl(input: {
    readonly redirectUri: string;
    readonly state: string;
    readonly nonce: string;
    readonly verifier: string;
  }): Promise<string> {
    const { authorizationEndpoint } = await this.#discover();
    const url = new URL(authorizationEndpoint);
    for (const [name, value] of Object.entries({
      response_type: "code",
      client_id: this.#config.clientId,
      redirect_uri: input.redirectUri,
      scope: "openid email profile",
      state: input.state,
      nonce: input.nonce,
      code_challenge: pkceChallenge(input.verifier),
      code_challenge_method: "S256",
      // The person picks which account, even when only one is signed in.
      prompt: "select_account",
    })) {
      url.searchParams.set(name, value);
    }
    return url.href;
  }

  /** Trades the code for an ID token and reads it. No token outlives this call. */
  async identify(input: {
    readonly code: string;
    readonly redirectUri: string;
    readonly nonce: string;
    readonly verifier: string;
  }): Promise<ProviderAnswer> {
    const discovery = await this.#discover();
    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      code_verifier: input.verifier,
    });
    const headers: Record<string, string> = {
      accept: "application/json",
      "content-type": "application/x-www-form-urlencoded",
    };
    if (discovery.postsSecret) {
      form.set("client_id", this.#config.clientId);
      form.set("client_secret", this.#config.clientSecret);
    } else {
      const pair = [this.#config.clientId, this.#config.clientSecret]
        .map((part) => encodeURIComponent(part))
        .join(":");
      headers["authorization"] = `Basic ${Buffer.from(pair).toString("base64")}`;
    }
    const answer = await this.#json(discovery.tokenEndpoint, {
      method: "POST",
      headers,
      body: form.toString(),
    });
    const token = text(answer["id_token"]);
    if (token === undefined) throw new Error("The provider gave no ID token.");
    return await this.#read(token, input.nonce, discovery.keysUrl);
  }

  async #read(token: string, nonce: string, keysUrl: string): Promise<ProviderAnswer> {
    const parts = token.split(".");
    const [head, body, signature] = parts;
    if (parts.length !== 3 || head === undefined || body === undefined || signature === undefined) {
      throw new Error("The ID token is malformed.");
    }
    const header = record(JSON.parse(Buffer.from(head, "base64url").toString("utf8")));
    const alg = header?.["alg"];
    if (alg !== "RS256" && alg !== "ES256") throw new Error("The ID token's algorithm is refused.");
    const kid = text(header?.["kid"]);
    const key = await this.#key(keysUrl, alg, kid);
    const holds = verify(
      "sha256",
      Buffer.from(`${head}.${body}`),
      alg === "ES256" ? { key, dsaEncoding: "ieee-p1363" } : key,
      Buffer.from(signature, "base64url"),
    );
    if (!holds) throw new Error("The ID token's signature does not hold.");
    const claims = record(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
    if (claims === undefined) throw new Error("The ID token is malformed.");
    if (!this.#isIssuer(claims["iss"])) throw new Error("The ID token is another issuer's.");
    const audience = claims["aud"];
    const audiences: ReadonlyArray<unknown> = Array.isArray(audience) ? audience : [audience];
    if (!audiences.includes(this.#config.clientId)) {
      throw new Error("The ID token is for another client.");
    }
    const party = claims["azp"];
    if ((audiences.length > 1 || party !== undefined) && party !== this.#config.clientId) {
      throw new Error("The ID token is for another client.");
    }
    const now = this.#clock();
    const ends = claims["exp"];
    if (typeof ends !== "number" || ends * 1000 + CLOCK_SKEW_MS <= now) {
      throw new Error("The ID token ended.");
    }
    if (claims["nonce"] !== nonce) throw new Error("The ID token answers another request.");
    const subject = text(claims["sub"]);
    if (subject === undefined || subject.length > 255)
      throw new Error("The ID token names nobody.");
    const email = text(claims["email"]);
    const name = text(claims["name"]);
    return {
      issuer: this.#config.issuer,
      subject,
      emailVerified: claims["email_verified"] === true,
      ...(email === undefined ? {} : { email }),
      ...(name === undefined ? {} : { name }),
    };
  }

  /** Google documents its issuer both with and without the scheme. */
  #isIssuer(value: unknown): boolean {
    if (value === this.#config.issuer) return true;
    return this.#config.issuer === "https://accounts.google.com" && value === "accounts.google.com";
  }

  async #key(keysUrl: string, alg: "RS256" | "ES256", kid: string | undefined) {
    const find = (keys: ReadonlyArray<ProviderKey>) => {
      const fitting = keys.filter((key) => key.alg === alg);
      if (kid !== undefined) return fitting.find((key) => key.kid === kid);
      return fitting.length === 1 ? fitting[0] : undefined;
    };
    let found = this.#keys === undefined ? undefined : find(this.#keys.keys);
    // A key not seen before may be a new one, but asking is limited so a made-up token cannot drive it.
    if (
      found === undefined &&
      (this.#keys === undefined || this.#clock() - this.#keys.at >= KEYS_REFETCH_MS)
    ) {
      const listed = (await this.#json(keysUrl))["keys"];
      const keys = (Array.isArray(listed) ? listed : []).flatMap((value): ProviderKey[] => {
        const key = record(value);
        if (key === undefined || (key["use"] !== undefined && key["use"] !== "sig")) return [];
        const kind =
          key["kty"] === "RSA"
            ? "RS256"
            : key["kty"] === "EC" && key["crv"] === "P-256"
              ? "ES256"
              : undefined;
        if (kind === undefined || (key["alg"] !== undefined && key["alg"] !== kind)) return [];
        return [{ kid: text(key["kid"]), alg: kind, jwk: key as JsonWebKey }];
      });
      this.#keys = { at: this.#clock(), keys };
      found = find(keys);
    }
    if (found === undefined) throw new Error("The ID token's key is unknown.");
    const key = createPublicKey({ key: found.jwk, format: "jwk" });
    const bits = key.asymmetricKeyDetails?.modulusLength;
    if (alg === "RS256" && (bits === undefined || bits < 2048)) {
      throw new Error("The ID token's key is too short.");
    }
    return key;
  }

  async #discover(): Promise<Discovery> {
    const held = this.#discovery;
    if (held !== undefined && this.#clock() - held.at < DISCOVERY_LIFETIME_MS) return held;
    const { issuer } = this.#config;
    const answer = await this.#json(`${issuer}/.well-known/openid-configuration`);
    if (text(answer["issuer"])?.replace(/\/$/, "") !== issuer) {
      throw new Error("The provider names another issuer.");
    }
    const secure = new URL(issuer).protocol;
    const endpoint = (name: string): string => {
      const url = text(answer[name]);
      if (url === undefined || new URL(url).protocol !== secure) {
        throw new Error("The provider's setup cannot be read.");
      }
      return url;
    };
    const methods = answer["token_endpoint_auth_methods_supported"];
    this.#discovery = {
      at: this.#clock(),
      authorizationEndpoint: endpoint("authorization_endpoint"),
      tokenEndpoint: endpoint("token_endpoint"),
      keysUrl: endpoint("jwks_uri"),
      postsSecret: Array.isArray(methods) && !methods.includes("client_secret_basic"),
    };
    return this.#discovery;
  }

  async #json(url: string, init: RequestInit = {}): Promise<Readonly<Record<string, unknown>>> {
    const response = await this.#fetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const body = await response.text();
    if (!response.ok || body.length > MAX_ANSWER_BYTES) {
      throw new Error("The provider did not answer as expected.");
    }
    const answer = record(JSON.parse(body));
    if (answer === undefined) throw new Error("The provider did not answer as expected.");
    return answer;
  }
}
