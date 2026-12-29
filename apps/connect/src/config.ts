import { readFileSync } from "node:fs";
import { isConnectAddress } from "@octant/contracts/octant-connect";
import { readAddress } from "./address.ts";
import { DEFAULT_ACCOUNT_MEGABITS } from "./carrier.ts";
import { passkeyHost } from "./passkeys.ts";
import { DEFAULT_MAX_SOCKETS } from "./relay.ts";

export interface SmtpConfig {
  readonly host: string;
  readonly port: number;
  /** `tls` from the first byte, or `starttls`, which is required and never skipped. `none` only on loopback. */
  readonly security: "tls" | "starttls" | "none";
  readonly user: string | undefined;
  readonly password: string | undefined;
  readonly from: string;
}

export interface ProviderConfig {
  readonly name: string;
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
}

export interface ShareServiceConfig {
  readonly origin: string;
  /** Where this service finds it, which can be closer than its public address. */
  readonly reachedAt: string;
  /** Shared with the share service only; it signs one pass for one link. */
  readonly passKey: string;
}

/** The page for whoever runs the service, on a port and a name of its own. */
export interface PanelConfig {
  readonly port: number;
  /** Where the browser finds it, which its passkeys belong to. Never the service's own address. */
  readonly address: string;
  /** Whose it is: the one address its codes are mailed to. */
  readonly email: string;
}

export interface ConnectConfig {
  readonly host: string;
  /** 0 asks the system for a free port; tests use it. */
  readonly port: number;
  /** Absent only when the port is 0: the address is then the bound loopback one. */
  readonly address: string | undefined;
  readonly dataDir: string;
  readonly firstEmail: string | undefined;
  readonly smtp: SmtpConfig | undefined;
  readonly provider: ProviderConfig | undefined;
  readonly share: ShareServiceConfig | undefined;
  /** Whether `X-Forwarded-For` names the client; only behind the deployment's own proxy. */
  readonly trustProxy: boolean;
  /** What one account's connections may carry in a second, in megabits; 0 for no limit. */
  readonly accountMegabits: number;
  /** How many sockets of signed-in apps and computers may be open. */
  readonly maxSockets: number;
  /** Absent unless it is set up: then nothing listens for it. */
  readonly panel: PanelConfig | undefined;
  /** Whom to write to about misuse of a shared artifact, if set by environment. */
  readonly reportTo?: string | undefined;
}

export type ConnectConfigResult =
  | { readonly status: "ok"; readonly config: ConnectConfig }
  | { readonly status: "refused"; readonly reason: string };

export type Environment = Readonly<Record<string, string | undefined>>;

const MIN_PASS_KEY_LENGTH = 32;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** A setting that cannot be used, with the reason to print. */
export class Refused extends Error {}

export function value(env: Environment, name: string): string | undefined {
  const raw = env[name]?.trim();
  return raw === undefined || raw === "" ? undefined : raw;
}

/** A secret from the environment, or from the file `<name>_FILE` names. Never both, and never quoted back. */
export function secret(
  env: Environment,
  name: string,
  readFile: (path: string) => string,
): string | undefined {
  const direct = value(env, name);
  const path = value(env, `${name}_FILE`);
  if (direct !== undefined && path !== undefined) {
    throw new Refused(`Set ${name} or ${name}_FILE, not both.`);
  }
  if (path === undefined) return direct;
  let read: string;
  try {
    read = readFile(path).trim();
  } catch {
    throw new Refused(`The file ${name}_FILE names cannot be read.`);
  }
  if (read === "") throw new Refused(`The file ${name}_FILE names is empty.`);
  return read;
}

export function port(env: Environment, name: string, fallback: number, minimum: number): number {
  const raw = value(env, name);
  if (raw === undefined) return fallback;
  const parsed = /^\d{1,5}$/.test(raw) ? Number(raw) : Number.NaN;
  if (!(parsed >= minimum && parsed <= 65_535)) throw new Refused(`${name} is not a port number.`);
  return parsed;
}

function megabits(env: Environment, name: string): number {
  const raw = value(env, name);
  if (raw === undefined) return DEFAULT_ACCOUNT_MEGABITS;
  if (!/^\d{1,6}$/.test(raw)) {
    throw new Refused(`${name} is a whole number of megabits a second, or 0 for no limit.`);
  }
  return Number(raw);
}

/** A proxy has about 28,000 ports to reach this service from, and needs some for all else. */
const MOST_SOCKETS = 24_000;

function sockets(env: Environment, name: string): number {
  const raw = value(env, name);
  if (raw === undefined) return DEFAULT_MAX_SOCKETS;
  const parsed = /^\d{1,5}$/.test(raw) ? Number(raw) : 0;
  if (parsed < 1 || parsed > MOST_SOCKETS) {
    throw new Refused(`${name} is a whole number from 1 to ${String(MOST_SOCKETS)}.`);
  }
  return parsed;
}

function email(env: Environment, name: string): string | undefined {
  const raw = value(env, name);
  if (raw === undefined) return undefined;
  const address = readAddress(raw);
  if (address === undefined) throw new Refused(`${name} is not an email address.`);
  return address;
}

function smtp(env: Environment, readFile: (path: string) => string): SmtpConfig | undefined {
  const host = value(env, "OCTANT_CONNECT_SMTP_HOST");
  if (host === undefined) return undefined;
  const from = email(env, "OCTANT_CONNECT_SMTP_FROM");
  if (from === undefined) throw new Refused("OCTANT_CONNECT_SMTP_FROM is needed to send mail.");
  const security = value(env, "OCTANT_CONNECT_SMTP_SECURITY") ?? "starttls";
  if (security !== "tls" && security !== "starttls" && security !== "none") {
    throw new Refused("OCTANT_CONNECT_SMTP_SECURITY is tls, starttls or none.");
  }
  if (security === "none" && !LOOPBACK.has(host)) {
    throw new Refused("Mail without TLS is only for a server on this same computer.");
  }
  const user = value(env, "OCTANT_CONNECT_SMTP_USER");
  const password = secret(env, "OCTANT_CONNECT_SMTP_PASSWORD", readFile);
  if ((user === undefined) !== (password === undefined)) {
    throw new Refused("Set both OCTANT_CONNECT_SMTP_USER and its password, or neither.");
  }
  return {
    host,
    port: port(env, "OCTANT_CONNECT_SMTP_PORT", security === "tls" ? 465 : 587, 1),
    security,
    user,
    password,
    from,
  };
}

/**
 * Resend's own mail server, so an API key and a sender are all it takes. Its
 * port 2465 speaks TLS from the first byte, and is open on hosts that close
 * the usual mail ports.
 */
function resend(env: Environment, readFile: (path: string) => string): SmtpConfig | undefined {
  const apiKey = secret(env, "OCTANT_CONNECT_RESEND_API_KEY", readFile);
  if (apiKey === undefined) return undefined;
  const from = email(env, "OCTANT_CONNECT_RESEND_FROM");
  if (from === undefined) throw new Refused("OCTANT_CONNECT_RESEND_FROM is needed to send mail.");
  return {
    host: "smtp.resend.com",
    port: 2465,
    security: "tls",
    user: "resend",
    password: apiKey,
    from,
  };
}

function mail(env: Environment, readFile: (path: string) => string): SmtpConfig | undefined {
  const own = smtp(env, readFile);
  const throughResend = resend(env, readFile);
  if (own !== undefined && throughResend !== undefined) {
    throw new Refused(
      "Set OCTANT_CONNECT_SMTP_HOST or OCTANT_CONNECT_RESEND_API_KEY to send mail, not both.",
    );
  }
  return own ?? throughResend;
}

function provider(
  env: Environment,
  readFile: (path: string) => string,
): ProviderConfig | undefined {
  const issuer = value(env, "OCTANT_CONNECT_OIDC_ISSUER");
  if (issuer === undefined) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(issuer);
  } catch {
    throw new Refused("OCTANT_CONNECT_OIDC_ISSUER is not an address.");
  }
  const loopback = parsed.protocol === "http:" && LOOPBACK.has(parsed.hostname);
  if (parsed.protocol !== "https:" && !loopback) {
    throw new Refused("OCTANT_CONNECT_OIDC_ISSUER must be https.");
  }
  const clientId = value(env, "OCTANT_CONNECT_OIDC_CLIENT_ID");
  const clientSecret = secret(env, "OCTANT_CONNECT_OIDC_CLIENT_SECRET", readFile);
  if (clientId === undefined || clientSecret === undefined) {
    throw new Refused("OCTANT_CONNECT_OIDC_CLIENT_ID and its secret are needed with an issuer.");
  }
  const name =
    value(env, "OCTANT_CONNECT_OIDC_NAME") ??
    (parsed.hostname === "accounts.google.com" ? "Google" : parsed.hostname);
  if (name.length > 64 || /[\p{Cc}\p{Cf}]/u.test(name)) {
    throw new Refused("OCTANT_CONNECT_OIDC_NAME is at most 64 plain characters.");
  }
  // Compared as the provider writes it, so only a trailing slash is forgiven.
  return { name, issuer: issuer.replace(/\/$/, ""), clientId, clientSecret };
}

function share(
  env: Environment,
  readFile: (path: string) => string,
): ShareServiceConfig | undefined {
  const origin = value(env, "OCTANT_CONNECT_SHARE_ORIGIN");
  const passKey = secret(env, "OCTANT_CONNECT_SHARE_PASS_KEY", readFile);
  if (origin === undefined && passKey === undefined) return undefined;
  if (origin === undefined || passKey === undefined) {
    throw new Refused(
      "Set both OCTANT_CONNECT_SHARE_ORIGIN and OCTANT_CONNECT_SHARE_PASS_KEY, or neither.",
    );
  }
  if (!isConnectAddress(origin)) {
    throw new Refused("OCTANT_CONNECT_SHARE_ORIGIN must be an https origin.");
  }
  if (passKey.length < MIN_PASS_KEY_LENGTH) {
    throw new Refused("OCTANT_CONNECT_SHARE_PASS_KEY must be at least 32 characters.");
  }
  const reachedAt = value(env, "OCTANT_CONNECT_SHARE_REACHED_AT") ?? origin;
  if (!/^https?:\/\/[^/?#@\s]+$/.test(reachedAt)) {
    throw new Refused(
      "OCTANT_CONNECT_SHARE_REACHED_AT is an address without a path, such as http://share:4100.",
    );
  }
  return { origin, reachedAt, passKey };
}

function panel(
  env: Environment,
  serviceAddress: string | undefined,
  firstEmail: string | undefined,
): PanelConfig | undefined {
  const address = value(env, "OCTANT_CONNECT_PANEL_ADDRESS");
  if (address === undefined) return undefined;
  if (!isConnectAddress(address) || passkeyHost(address) === undefined) {
    throw new Refused(
      "OCTANT_CONNECT_PANEL_ADDRESS must be an https origin with a name, such as https://connect.example.ts.net, or http://localhost with a port.",
    );
  }
  if (
    serviceAddress !== undefined &&
    new URL(address).hostname === new URL(serviceAddress).hostname &&
    !LOOPBACK.has(new URL(address).hostname)
  ) {
    throw new Refused(
      "OCTANT_CONNECT_PANEL_ADDRESS needs a name of its own, which the internet cannot reach.",
    );
  }
  const operator = email(env, "OCTANT_CONNECT_PANEL_EMAIL") ?? firstEmail;
  if (operator === undefined) {
    throw new Refused(
      "OCTANT_CONNECT_PANEL_EMAIL or OCTANT_CONNECT_FIRST_EMAIL is needed for the panel, to mail its codes to.",
    );
  }
  return { address, email: operator, port: port(env, "OCTANT_CONNECT_PANEL_PORT", 4120, 1) };
}

/**
 * Reads the service's configuration. Anything unusable is a refusal with its
 * reason, never a quiet default: a service that starts with a wrong address
 * would hand out proofs and links for a place it does not serve.
 */
export function readConnectConfig(
  env: Environment,
  readFile: (path: string) => string = (path) => readFileSync(path, "utf8"),
): ConnectConfigResult {
  try {
    const host = value(env, "OCTANT_CONNECT_HOST") ?? "127.0.0.1";
    const boundPort = port(env, "OCTANT_CONNECT_PORT", 4110, 0);
    const dataDir = value(env, "OCTANT_CONNECT_DATA_DIR");
    if (dataDir === undefined) throw new Refused("OCTANT_CONNECT_DATA_DIR is required.");
    const stated = value(env, "OCTANT_CONNECT_ADDRESS");
    if (stated === undefined && !LOOPBACK.has(host)) {
      throw new Refused("OCTANT_CONNECT_ADDRESS is required.");
    }
    const address =
      stated ?? (boundPort === 0 ? undefined : `http://127.0.0.1:${String(boundPort)}`);
    if (address !== undefined && !isConnectAddress(address)) {
      throw new Refused(
        "OCTANT_CONNECT_ADDRESS must be an https origin such as https://octant.example.com, or http on a loopback address.",
      );
    }
    const sender = mail(env, readFile);
    const oidc = provider(env, readFile);
    const firstEmail = email(env, "OCTANT_CONNECT_FIRST_EMAIL");
    if (sender === undefined && oidc === undefined && env["OCTANT_CONNECT_SERVER_CODES"] !== "1") {
      throw new Refused(
        "Set up mail (OCTANT_CONNECT_SMTP_HOST or OCTANT_CONNECT_RESEND_API_KEY) or a sign-in provider (OCTANT_CONNECT_OIDC_ISSUER). To sign in only with codes printed on this server, set OCTANT_CONNECT_SERVER_CODES=1.",
      );
    }
    const reportTo = value(env, "OCTANT_CONNECT_REPORT_TO");
    if (reportTo !== undefined && (reportTo.length > 500 || /[\p{Cc}\p{Cf}]/u.test(reportTo))) {
      throw new Refused("OCTANT_CONNECT_REPORT_TO must be at most 500 plain characters.");
    }
    return {
      status: "ok",
      config: {
        host,
        port: boundPort,
        address,
        dataDir,
        firstEmail,
        smtp: sender,
        provider: oidc,
        share: share(env, readFile),
        trustProxy: env["OCTANT_CONNECT_TRUST_PROXY"] === "1",
        accountMegabits: megabits(env, "OCTANT_CONNECT_ACCOUNT_MEGABITS"),
        maxSockets: sockets(env, "OCTANT_CONNECT_MAX_SOCKETS"),
        panel: panel(env, address, firstEmail),
        ...(reportTo === undefined ? {} : { reportTo }),
      },
    };
  } catch (error) {
    if (error instanceof Refused) return { status: "refused", reason: error.message };
    throw error;
  }
}
