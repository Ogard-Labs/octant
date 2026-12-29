import { mkdirSync } from "node:fs";
import { answer, PRIVATE_HEADERS, refusal } from "./answers.ts";
import {
  CONNECT_LIBRARY_MAX_SENT_BYTES,
  CONNECT_LIBRARY_ROUTES,
} from "@octant/contracts/connect-library-store";
import { CONNECT_SHARED_ROUTES } from "@octant/contracts/connect-shared-store";
import { handleApi, type ApiContext } from "./api.ts";
import { Circles } from "./circles.ts";
import type { ConnectConfig } from "./config.ts";
import { carrierLimits, type CarrierLimits } from "./carrier.ts";
import { KeptRoom } from "./keptRoom.ts";
import { Leaving } from "./leaving.ts";
import { Library } from "./library.ts";
import { LibraryApi } from "./libraryApi.ts";
import { clientAddress, networkKey, NetworkLimits, type Clock } from "./limits.ts";
import { accountStaysMail, sendSmtpMail, type SendMail } from "./mail.ts";
import { handlePages } from "./pages.ts";
import { Panel } from "./panel.ts";
import { Pulse } from "./pulse.ts";
import { handlePasskeys, PASSKEY_BUCKETS } from "./passkeys.ts";
import { Proofs } from "./proofs.ts";
import { SignInProvider } from "./provider.ts";
import { ConnectRelay, isRelayPath, type RelayLimits, type SocketState } from "./relay.ts";
import { readBody, SignedRequests } from "./signedRequests.ts";
import { Shares } from "./shared.ts";
import { SharedApi } from "./sharedApi.ts";
import { SignIn } from "./signIn.ts";
import { ConnectStore } from "./store.ts";
import { Tally } from "./tally.ts";
import { Telling } from "./telling.ts";

/** An avatar is at most 96 KiB of text. Nothing else comes near, but for the files of a library. */
const MAX_BODY_BYTES = 256 * 1024;
const BODY_MS = 30_000;
/** How soon a command run on the server is felt by what is open. */
const NOTICE_MS = 500;
const SWEEP_MS = 60_000;
/** How often the disk is looked over, which reads the names of all that is there. */
const LOOK_OVER_MS = 24 * 60 * 60 * 1000;
/** How long a connection with files on it may stand still, where an account waits for its turn. */
const LIBRARY_IDLE_SECONDS = 120;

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
    tellStays: (email) => {
      const mail = accountStaysMail({ to: email, address: theAddress(), at: clock() });
      void signIn.mail("a notice", mail);
    },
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
  const requests = new SignedRequests({ store, proofs, relay, network, clock });
  const room = new KeptRoom(store);
  const library = new Library({
    store,
    room,
    changed: (accountId) => relay.libraryChanged(accountId),
  });
  const libraryApi = new LibraryApi({ library, requests, signIn, clock });
  const shares = new Shares({
    store,
    room,
    clock,
    changed: (accountId) => relay.sharesChanged(accountId),
    ...(config.reportTo === undefined ? {} : { reportTo: config.reportTo }),
  });
  const sharedApi = new SharedApi({ shares, requests });
  // An account from before its use was written down counts from now.
  store.departures.countFromNow();
  const leaving = new Leaving({
    store,
    library,
    circles,
    signIn,
    relay,
    tally,
    clock,
    address: theAddress,
    share: config.share,
    fetch: dependencies.fetch ?? fetch,
  });
  const telling = new Telling({
    store,
    signIn,
    address: theAddress,
    mails: sendMail !== undefined,
    clock,
  });
  const context = (): ApiContext => ({
    address: theAddress(),
    mails: sendMail !== undefined,
    share: config.share,
    store,
    signIn,
    proofs,
    relay,
    circles,
    leaving,
    network,
    clock,
  });

  const server = Bun.serve<SocketState>({
    hostname: config.host,
    port: config.port,
    maxRequestBodySize: CONNECT_LIBRARY_MAX_SENT_BYTES,
    websocket: relay.handler(),
    fetch: async (asked, listener) => {
      let request = asked;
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
        if (url.pathname.startsWith(CONNECT_LIBRARY_ROUTES.library)) {
          listener.timeout(request, LIBRARY_IDLE_SECONDS);
          const kept = await libraryApi.handle(request, url, client, address);
          if (kept !== undefined) return kept;
        }
        if (url.pathname.startsWith(CONNECT_SHARED_ROUTES.shares)) {
          listener.timeout(request, LIBRARY_IDLE_SECONDS);
          const shared = await sharedApi.handle(request, url, client);
          if (shared !== undefined) return shared;
        }
        const bounded = await withBoundedBody(request);
        if (bounded === undefined) return refusal("invalid");
        request = bounded;
        const api = await handleApi(request, url, context(), client);
        if (api !== undefined) return api;
        const wait = network.take(PASSKEY_BUCKETS[url.pathname] ?? "read", client);
        if (wait > 0) return refusal("too-many", wait);
        const page =
          (await handlePasskeys(request, url, { address, signIn, store })) ??
          (await handlePages(request, url, { address, signIn, store }));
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

  /** What it could not do now is done the next time, and says nothing about whose it was. */
  const quietly = (
    work: Promise<void>,
    problem = "The disk with the locked files could not be written.",
  ) => {
    work.catch(() => tally.problem(problem));
  };
  const leave = () => quietly(leaving.sweep(), "An account that is due could not be deleted.");
  signIn.tellLetIn();
  leave();
  let outside = store.outsideVersion();
  const notice = setInterval(() => {
    const now = store.outsideVersion();
    if (now === outside) return;
    outside = now;
    store.admissions.sweep();
    signIn.tellLetIn();
    relay.sweep();
    // A command may have deleted an account, whose links end from here.
    leave();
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
    quietly(library.sweep());
    quietly(shares.sweep());
    leave();
    quietly(telling.sweep(), "What was mailed could not be written down.");
  }, SWEEP_MS);
  const lookOverAll = () => {
    quietly(library.lookOver());
    quietly(shares.lookOver());
  };
  const lookOver = setInterval(lookOverAll, LOOK_OVER_MS);
  lookOverAll();

  return {
    address,
    listening,
    stop: () => {
      clearInterval(notice);
      clearInterval(sweep);
      clearInterval(lookOver);
      signIn.stop();
      relay.stop();
      void server.stop(true);
      void panelServer?.stop(true);
      store.close();
    },
  };
}

/** The request with no more of a body than anything but a library file has. */
async function withBoundedBody(request: Request): Promise<Request | undefined> {
  if (request.body === null) return request;
  const said = request.headers.get("content-length");
  if (said !== null) return Number(said) <= MAX_BODY_BYTES ? request : undefined;
  // Nobody said how long it is, so it is read no further than it may be.
  const body = await readBody(request, MAX_BODY_BYTES, BODY_MS, false);
  const { headers, method, url } = request;
  return body === undefined ? undefined : new Request(url, { method, headers, body });
}
