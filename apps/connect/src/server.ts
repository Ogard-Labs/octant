import { mkdirSync } from "node:fs";
import { answer, PRIVATE_HEADERS, refusal } from "./answers.ts";
import { handleApi, type ApiContext } from "./api.ts";
import { Circles } from "./circles.ts";
import type { ConnectConfig } from "./config.ts";
import { carrierLimits, type CarrierLimits } from "./carrier.ts";
import { clientAddress, networkKey, NetworkLimits, type Clock } from "./limits.ts";
import { sendSmtpMail, type SendMail } from "./mail.ts";
import { handlePages } from "./pages.ts";
import { Panel } from "./panel.ts";
import { Pulse } from "./pulse.ts";
import { handlePasskeys, PASSKEY_BUCKETS } from "./passkeys.ts";
import { Proofs } from "./proofs.ts";
import { SignInProvider } from "./provider.ts";
import { ConnectRelay, isRelayPath, type RelayLimits, type SocketState } from "./relay.ts";
import { SignIn } from "./signIn.ts";
import { ConnectStore } from "./store.ts";
import { Tally } from "./tally.ts";

/** An avatar is at most 96 KiB of text. Nothing else sent here comes near. */
const MAX_BODY_BYTES = 256 * 1024;
/** How soon a command run on the server is felt by what is open. */
const NOTICE_MS = 500;
const SWEEP_MS = 60_000;

export interface ConnectServiceDependencies {
  readonly clock?: Clock;
  readonly sendMail?: SendMail;
  /** Writes one line to the service's own output. */
  readonly say?: (line: string) => void;
  readonly fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  readonly beatMs?: number;
  readonly relayLimits?: Partial<RelayLimits & CarrierLimits>;
}

export interface ConnectService {
  readonly address: string;
  /** Where it listens, which behind a proxy is not its address. */
  readonly listening: string;
  stop(): void;
}

export class ConnectStartRefused extends Error {}

/**
 * Starts the service. Nothing is logged per request; the only lines it writes
 * are where it listens, a code for the panel that was not mailed and, without
 * any address, that a mail or a provider failed.
 */
export function startConnectService(
  config: ConnectConfig,
  dependencies: ConnectServiceDependencies = {},
): ConnectService {
  const clock = dependencies.clock ?? Date.now;
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  const store = new ConnectStore(config.dataDir, clock);
  store.seed(config.firstEmail);
  if (store.addresses().length === 0) {
    store.close();
    throw new ConnectStartRefused(
      "Nobody may sign in yet. Set OCTANT_CONNECT_FIRST_EMAIL before the first start, or add an address with the add command.",
    );
  }
  const { smtp } = config;
  const sendMail =
    smtp === undefined
      ? undefined
      : (dependencies.sendMail ?? ((mail) => sendSmtpMail(smtp, mail)));
  let address = config.address;
  const theAddress = () => address ?? "";
  const proofs = new Proofs(clock, theAddress);
  const tally = new Tally(clock);
  const pulse = new Pulse(clock);
  const relay = new ConnectRelay({
    store,
    proofs,
    clock,
    carrier: { ...carrierLimits(config.accountMegabits), ...dependencies.relayLimits },
    limits: { known: config.maxSockets, ...dependencies.relayLimits },
    tally,
    changes: (load) => pulse.beat(load),
    ...(dependencies.beatMs === undefined ? {} : { beatMs: dependencies.beatMs }),
  });
  const circles = new Circles({
    store,
    clock,
    changed: (accountId) => relay.circleChanged(accountId),
    proves: (entryId) => signIn.proves(entryId),
    tellWaysIn: (email, what) => signIn.tellWaysIn(email, what),
  });
  const signIn = new SignIn({
    store,
    clock,
    address: theAddress,
    sendMail,
    provider:
      config.provider === undefined
        ? undefined
        : new SignInProvider(config.provider, clock, dependencies.fetch),
    tally,
  });
  const network = new NetworkLimits(clock, () => tally.count("network-waits"));
  const context = (): ApiContext => ({
    address: theAddress(),
    mails: sendMail !== undefined,
    share: config.share,
    store,
    signIn,
    proofs,
    relay,
    circles,
    network,
    clock,
  });

  const server = Bun.serve<SocketState>({
    hostname: config.host,
    port: config.port,
    maxRequestBodySize: MAX_BODY_BYTES,
    websocket: relay.handler(),
    fetch: async (request, listener) => {
      if (address === undefined) return new Response("Starting", { status: 503 });
      const url = new URL(request.url);
      const client = clientAddress(
        request,
        listener.requestIP(request)?.address,
        config.trustProxy,
      );
      try {
        if (url.pathname === "/healthz") return answer({ status: "ok" });
        if (isRelayPath(url.pathname) && url.search === "") {
          const wait = network.take("socket", client);
          if (wait > 0) return refusal("too-many", wait);
          const from = networkKey(client);
          if (!relay.hasRoomFor(from)) {
            tally.count("network-waits");
            return refusal("too-many", 1_000);
          }
          const data: SocketState = {
            path: url.pathname,
            network: from,
            stage: "hello",
            isKnown: () => network.giveBack("socket", client),
          };
          return listener.upgrade(request, { data }) ? undefined : refusal("invalid");
        }
        const api = await handleApi(request, url, context(), client);
        if (api !== undefined) return api;
        const wait = network.take(PASSKEY_BUCKETS[url.pathname] ?? "read", client);
        if (wait > 0) return refusal("too-many", wait);
        const page =
          (await handlePasskeys(request, url, { address, signIn, store })) ??
          (await handlePages(request, url, signIn, address));
        return page ?? refusal("not-found");
      } catch {
        // A failure names nothing about the request it came from.
        return refusal("unavailable");
      }
    },
    error: () => new Response(null, { status: 503, headers: PRIVATE_HEADERS }),
  });
  const listening = `http://127.0.0.1:${String(server.port)}`;
  address ??= listening;

  const { panel: panelConfig } = config;
  const panel =
    panelConfig === undefined
      ? undefined
      : new Panel({
          config: panelConfig,
          address: theAddress,
          dataDir: config.dataDir,
          store,
          signIn,
          mails: sendMail !== undefined,
          relay,
          tally,
          pulse,
          clock,
          say: dependencies.say ?? console.log,
        });
  const panelServer =
    panelConfig === undefined || panel === undefined
      ? undefined
      : Bun.serve({
          hostname: config.host,
          port: panelConfig.port,
          maxRequestBodySize: MAX_BODY_BYTES,
          fetch: (request) => panel.handle(request).catch(() => refusal("unavailable")),
          error: () => new Response(null, { status: 503, headers: PRIVATE_HEADERS }),
        });

  signIn.tellLetIn();
  let outside = store.outsideVersion();
  const notice = setInterval(() => {
    const now = store.outsideVersion();
    if (now === outside) return;
    outside = now;
    store.admissions.sweep();
    signIn.tellLetIn();
    relay.sweep();
  }, NOTICE_MS);
  const sweep = setInterval(() => {
    signIn.sweep();
    proofs.sweep();
    circles.sweep();
    store.forgetIdle();
    store.admissions.sweep();
    relay.touch();
    relay.sweep();
    pulse.beat(relay.use());
  }, SWEEP_MS);

  return {
    address,
    listening,
    stop: () => {
      clearInterval(notice);
      clearInterval(sweep);
      signIn.stop();
      relay.stop();
      void server.stop(true);
      void panelServer?.stop(true);
      store.close();
    },
  };
}
