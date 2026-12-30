import { directSetup } from "./directSetup";
import { directSignIn } from "./directSignIn";
import {
  decodeComputerLinkCommand,
  decodeEventActor,
  decodeUtcTimestamp,
  decodeProviderUsageLimitsSnapshot,
} from "@octant/contracts";
import type { ComputerLinkAccess, RelayAddress } from "@octant/contracts";
// A whole Octant computer for the linked-computer tests: its journal, its real
// remote gateway behind a real TLS listener serving a certificate it made
// itself, and its direct links and public services wired as the server wires
// them. The network seams are the only difference from a real pair of computers:
// each one's Tailscale address is dialled on loopback.

import {
  createHash,
  generateKeyPairSync,
  randomUUID,
  sign as cryptoSign,
  type KeyObject,
} from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpsServer, type Server } from "node:https";
import { connect as connectTcp, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import type { AppReleaseRing, HubMembershipChangedPayload, HubSignInKind } from "@octant/contracts";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { PersonMemoryStore } from "../personMemory/personMemoryStore";
import { createPersonMemorySyncTransport } from "../personMemory/personMemorySyncTransport";
import type { PersonMemorySyncNetwork } from "../personMemory/personMemorySynchronization";
import type { RemoteRouteFacts } from "../remoteRoutePolicy";
import { openSqlite } from "../persistence/sqlitePort";
import { nodeServe } from "../nodeServe";
import type { RequestTransportFacts, Serve, ServeOptions } from "../server";
import type { LocalDeviceAdministrationPort } from "../remote/localDeviceAdministrationRoutes";
import type { PrivateListenerHostStatus } from "../remote/privateListenerLifecycleController";
import {
  createRemoteGateway,
  type RemoteGateway,
  type RemoteProductDispatch,
} from "../remote/remoteGateway";
import { createSelfMadeListenerCertificateStore } from "../remote/selfMadeListenerCertificate";
import { endedGroupRoutes } from "./endedGroupRoutes";
import { createLinkedComputerUsageRoute, LinkedComputerUsage } from "./linkedComputerUsage";
import { HubWebhookService } from "./hubWebhookService";
import { SpokeWebhookService } from "./spokeWebhookService";
import { webhookBodyFiles } from "./webhookBodyFiles";
import { HubVisitorService } from "./hubVisitorService";
import { SpokeVisitorService, type VisitorThreadSource } from "./spokeVisitorService";
import { HubRelayService, hubRelayAddress } from "./hubRelayService";
import { hubPublicOrigin } from "./hubPublicOrigin";
import { SpokeRelayService } from "./spokeRelayService";
import {
  WEBSOCKET_RELAY_MAX_MESSAGE_BYTES,
  WebSocketEndpoint,
  takeWebSocketUpgrade,
  webSocketAcceptFor,
} from "../webSocketRelay";
import { connectOwnPublicServices, publicServiceAccess } from "./ownPublicServices";
import { createHubStateStore, type HubStatePort } from "./hubStateStore";
import type { HubHostIdentity } from "./hubLink";
import { createDirectComputerLinks, type DirectComputerLinks } from "./directComputerLinks";
import {
  createSharedPullRequests,
  type SharedPullRequestForge,
  type SharedPullRequests,
} from "./sharedPullRequests";
import {
  createPeerThreadActionsJournal,
  type PeerThreadActionsJournal,
} from "./peerThreadActionsJournal";
import { createPeerThreadsJournal } from "./peerThreadsJournal";
import { createPeerThreadsRouteHandler } from "./peerThreadsRoutes";
import {
  PeerThreadsService,
  type PeerThreadActionsHostPort,
  type PeerThreadsHostPort,
} from "./peerThreadsService";
import { createRemoteThreadsClient, type RemoteThreadsPort } from "./remoteThreadsClient";
import { createPinnedHubTransport, type HubNetwork, type HubTransport } from "./pinnedHubTransport";
import { personalMoveTransport } from "./personalMoveTransport";
import type { PersonalThreadMoves } from "../environment/personalThreadMoves";
import type { PushDeliveryTransport } from "../automation/pushDeliveryTransport";
import { createDirectPushDeliveryTransport } from "../push/directPushDeliveryTransport";
import type { DirectPushSendInput, DirectPushSendOutcome } from "@octant/push-sender";
import { PushSenderService } from "../push/pushSenderService";
import { createHubPushDeliveryTransport } from "./hubPushTransport";
import { ProvisionService } from "./provisionService";
import { SignInService } from "./signInService";
import { SpokeProvisionService, type ProvisionHostPorts } from "./spokeProvisionService";
import { SpokeSignInService, type SignInAccountState } from "./spokeSignInService";
import { createDirectWake, servedWakeAddress, type WakeRoutineView } from "./directWake";
import { createDirectPush } from "./directPush";
import { PairedDeviceAlerts } from "../remote/pairedDeviceAlerts";

/** What a test host's services did for applied offers. */
export interface ProvisionedByOffer {
  channel: AppReleaseRing | undefined;
  readonly profiles: Array<{ displayName: string }>;
  readonly endpoints: Array<{ displayName: string; enabled: boolean }>;
  readonly routines: Array<{ displayName: string; projectId: string; authoredBy: "local-window" }>;
  /** Makes every apply on this host fail, as a service that refused would. */
  fail: boolean;
}

const tailscaleFacts: RequestTransportFacts = {
  listenerTrust: "remote",
  sourceClass: "tailscale",
  sourceKey: "opaque-tailscale-source-key",
  // Every test caller arrives from one tailnet address.
  privateAddress: "100.101.102.250",
};

/** Maps each host's private address to the loopback port its listener really serves on. */
export class HubTestNetwork {
  readonly #ports = new Map<string, number>();
  readonly #stopped = new Set<string>();
  readonly dialled: string[] = [];

  register(address: string, port: number): void {
    this.#ports.set(address, port);
  }

  /** Makes a host unreachable to every other host, as a stopped machine is; its own state stays. */
  stop(address: string): void {
    this.#stopped.add(address);
  }

  start(address: string): void {
    this.#stopped.delete(address);
  }

  readonly #split = new Set<string>();

  /** Makes two hosts unreachable to each other only, as a split network does; others reach both. */
  split(a: string, b: string): void {
    this.#split.add(`${a}|${b}`).add(`${b}|${a}`);
  }

  heal(a: string, b: string): void {
    this.#split.delete(`${a}|${b}`);
    this.#split.delete(`${b}|${a}`);
  }

  /** The network as the host at `from` sees it, so a split between two hosts holds. */
  networkFor(from: string): HubNetwork {
    return {
      resolve: this.network.resolve,
      dial: (address, port, signal) =>
        this.#split.has(`${from}|${address}`)
          ? Promise.reject(new Error(`${address} is split from ${from}.`))
          : this.network.dial(address, port, signal),
    };
  }

  readonly network: HubNetwork = {
    resolve: async (hostname) => [hostname],
    dial: (address) =>
      new Promise<Socket>((resolve, reject) => {
        const port = this.#ports.get(address);
        if (port === undefined || this.#stopped.has(address)) {
          reject(new Error(`No test host at ${address}.`));
          return;
        }
        this.dialled.push(address);
        const socket = connectTcp({ host: "127.0.0.1", port });
        socket.once("error", reject);
        socket.once("connect", () => {
          Object.defineProperty(socket, "remoteAddress", { value: address });
          resolve(socket);
        });
      }),
  };
}

export interface HubTestHost {
  readonly moves: ReturnType<typeof personalMoveTransport>;
  readonly direct: DirectComputerLinks;
  readonly sharing: SharedPullRequests;
  readonly reopenLinks: () => DirectComputerLinks;
  readonly hostId: string;
  readonly origin: string;
  readonly address: string;
  readonly name: string;
  readonly directory: string;
  readonly networkPort: number;
  readonly administration: LocalDeviceAdministrationPort;
  readonly gateway: RemoteGateway;
  /** The new-device alerts this host raised for devices it paired or admitted itself. */
  readonly pairedDeviceAlerts: PairedDeviceAlerts;
  /** Plan limits read from the computers linked to this one. */
  readonly usage: LinkedComputerUsage;
  readonly reminders: ReturnType<typeof createDirectWake>;
  readonly restartReminders: () => void;
  /** This host's own direct push sender service and what it sent to Apple and Google. */
  readonly directPush: PushSenderService;
  readonly phoneStatus: ReturnType<typeof createDirectPush>["status"];
  readonly directSent: DirectPushSendInput[];
  /** The transport this host's notifications are sent through: a linked sender where one is allowed, else its own. */
  readonly pushDelivery: PushDeliveryTransport;
  /** The offers this host sends, their delivery, and the mirror it serves. */
  readonly provision: ProvisionService;
  /** The offers this host received: proposals, apply, dismiss, auto-apply. */
  readonly spokeProvision: SpokeProvisionService;
  /** What this host's services did with applied offers, and a switch to make them fail. */
  readonly provisioned: ProvisionedByOffer;
  /** The sign-ins this host asked for, and the outcome word it keeps. */
  readonly signIn: SignInService;
  /** The sign-ins asked of this host. */
  readonly spokeSignIn: SpokeSignInService;
  /** The half of webhooks that faces the internet: its sealing key, the addresses, and the queue. */
  readonly webhooks: HubWebhookService;
  /** The half of webhooks that owns the addresses. */
  readonly spokeWebhooks: SpokeWebhookService;
  /** The half of read-only links that faces the internet: signed grants, and the visitor routes. */
  readonly visitors: HubVisitorService;
  /** The half of the device relay that faces the internet. */
  readonly relayHub: HubRelayService;
  /** The half of the device relay that owns the list of devices. */
  readonly spokeRelay: SpokeRelayService;
  /** The half of read-only links that owns them; its one thread is a fixed checkout thread. */
  readonly spokeVisitors: SpokeVisitorService;
  /** Whether the provider's own app on this host holds each sign-in; a test changes it as the person would in a terminal. */
  readonly accounts: Record<HubSignInKind, SignInAccountState>;
  /** The sign-in command this host's provider settings would show for each kind; unset means none. */
  readonly signInCommands: Partial<Record<HubSignInKind, string>>;
  /** While set, reading an account waits on it, so a test can interleave requests. */
  readonly accountGate: { current: Promise<void> | undefined };
  /** The magic packets this host's wake service sent, as the fake socket saw them. */
  readonly magicPackets: Uint8Array[];
  /** This host's routines as the wake service may read them: a test edits it to schedule, disable, or remove one. */
  readonly routines: WakeRoutineView[];
  /** How many times a nudge woke this host's own scheduler. */
  readonly schedulerPokes: { count: number };
  readonly state: HubStatePort;
  readonly records: HubMembershipChangedPayload[];
  /** Changes to what members' agents may do here, kept apart from membership changes. */
  /** The cross-computer thread status/read/state client of this host. */
  readonly remoteThreads: RemoteThreadsPort;
  /** This host's record of thread actions between members, both directions. */
  readonly peerThreadActions: PeerThreadActionsJournal;
  readonly startPersonMemory: () => {
    readonly store: PersonMemoryStore;
    readonly network: PersonMemorySyncNetwork;
  };
  readonly journal: Journal;
  readonly connection: ReturnType<typeof openSqlite>;
  readonly listener: PrivateListenerHostStatus;
  /** Serves this host's listener at another private address, as after a network change; its devices stay. */
  readonly moveListener: (address: string) => Promise<void>;
  /** Every request this host's listener answered, as `METHOD path`. */
  readonly requests: string[];
  /** The listener, called as a linked computer would call it. */
  /** What this computer's listener does with a request another computer signed. */
  readonly hubLink: (request: Request, facts?: RemoteRouteFacts) => Promise<Response | undefined>;
  readonly signHostPayload: (payload: string) => string;
  readonly hostPublicKey: string;
  readonly privateKey: KeyObject;
}

export async function startHubTestHost(input: {
  readonly hostId?: string;
  readonly movePhones?: () => ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly moveReceiver?: Pick<PersonalThreadMoves, "receive">;
  readonly name: string;
  readonly address: string;
  readonly network: HubTestNetwork;
  readonly cleanups: Array<() => Promise<void> | void>;
  readonly listenerStatus?: Partial<PrivateListenerHostStatus>;
  /** Additional served LAN addresses, all on this host's private listener. */
  readonly lanAddresses?: ReadonlyArray<string>;
  readonly sshRoute?: Parameters<typeof createDirectComputerLinks>[0]["sshRoute"];
  readonly directTransport?: (transport: HubTransport) => HubTransport;
  /**
   * The relay address this host names; absent, it works it out from its own
   * entrance. A test names its loopback entrance here.
   */
  readonly relayAddress?: () => RelayAddress | undefined;
  /** The authenticated product surface; the tests that prove a linked computer reaches none of it pass a spy. */
  readonly productDispatch?: RemoteProductDispatch;
  /** What else hears that a device changed its own key, before the device has its answer. */
  readonly onDeviceKeyRotated?: () => void;
  /** The clock the links read, so a test can let one expire. */
  readonly now?: () => number;
  /**
   * The clock the wake service and the services between linked computers read,
   * so a test can move to just before a routine is due. Every host in one test
   * shares it.
   */
  readonly wakeClock?: () => number;
  /** Makes the fake socket report that it could not send. */
  readonly wakeSocketFails?: boolean;
  /** Wraps the transport this host's wake reports go through, so a test can read the bodies sent. */
  readonly wakeTransport?: (transport: HubTransport) => HubTransport;
  /** Wraps the transport this host hands sealed notifications to a linked sender through, so a test can read what is sent. */
  readonly pushHandoffTransport?: (transport: HubTransport) => HubTransport;
  readonly sendOutcome?: (
    delivery: DirectPushSendInput,
  ) => DirectPushSendOutcome | Promise<DirectPushSendOutcome>;
  /** The release keys this host trusts for a mirrored update feed; absent, it cannot check one. */
  readonly updateFeedVerifier?: ProvisionHostPorts["verifyUpdateSignature"];
  /** How long a proposal this host holds stays open; absent, the service's own. */
  readonly proposalLifetimeMs?: number;
  /** How many proposals this host holds; absent, the service's own. */
  readonly maxProposals?: number;
  /** Serve this host's listener over the shipped Node HTTP/WebSocket adapter (`nodeServe`) instead of the test HTTPS upgrade bridge. */
  readonly useNodeServe?: boolean;
  /** Asked-host thread provider for cross-computer thread status/read/state tests. */
  readonly peerThreadsHost?: PeerThreadsHostPort;
  readonly sharedForge?: SharedPullRequestForge;
  /** What this host does when another computer's agent acts on a thread here. */
  readonly peerThreadActionsHost?: Pick<PeerThreadActionsHostPort, "thread" | "run">;
  /** What this host does to hold a computer's threads when a launch outruns a lowered grant. */
  readonly peerThreadsHoldMember?: (memberId: string) => Promise<void>;
  /** How long this host's agents wait for an action on another computer to answer. */
  readonly remoteThreadsActTimeoutMs?: number;
  /** When true, omits `/api/computers/threads*` so the host behaves like an older build (404). */
  readonly peerThreadsDisabled?: boolean;
  /** Optional rate limit override for `/api/computers/threads*`. */
  readonly peerThreadsMaxPerMinute?: number;
}): Promise<HubTestHost> {
  const directory = mkdtempSync(join(tmpdir(), "octant-hub-"));
  input.cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const hostId = decodeStableHostId(input.hostId ?? randomUUID());
  let origin = `https://${input.address}:8443`;
  const connection = openSqlite(join(directory, "store.sqlite3"));
  const isoNow = () => new Date().toISOString();
  applyMigrations(connection, MIGRATIONS, isoNow);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: isoNow,
  });
  const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const publicDer = keys.publicKey.export({ format: "der", type: "spki" });
  const hostKeyFingerprint = createHash("sha256").update(publicDer).digest("hex");
  const signHostPayload = (payload: string) =>
    cryptoSign("sha256", Buffer.from(payload, "utf8"), {
      key: keys.privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
  journal.append({
    aggregate: { aggregateType: "remote-host", aggregateId: hostId },
    expectedVersion: 0,
    events: [
      {
        eventId: randomUUID(),
        eventName: "remote.host-identity-initialized@1",
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: { kind: "system", actorId: randomUUID() },
        occurredAt: isoNow(),
        payload: {
          hostId,
          displayName: input.name,
          hostKeyFingerprint,
          keyGeneration: 1,
          createdAt: isoNow(),
        },
      },
    ],
  });
  const certificates = createSelfMadeListenerCertificateStore({ dataDirectory: directory });
  const certificate = certificates.ensure(input.address);
  if (certificate.status !== "ready") throw new Error(certificate.code);
  const requests: string[] = [];
  let gatewayFetch: ServeOptions["fetch"] | undefined;
  let listenerPort = 8443;
  let networkPort = 8443;
  if (input.useNodeServe === true) {
    const served = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      listenerTrust: "remote",
      tls: certificate.tls,
      tailnetTls: {
        serverName: input.address,
        cert: certificate.tls.cert,
        key: certificate.tls.key,
      },
      fetch: async (request, facts) => {
        requests.push(`${request.method} ${new URL(request.url).pathname}`);
        if (gatewayFetch === undefined) throw new Error("The gateway is not serving.");
        return gatewayFetch(request, {
          ...(facts ?? tailscaleFacts),
          sourceClass: "tailscale",
          ...(tailscaleFacts.privateAddress === undefined
            ? {}
            : { privateAddress: tailscaleFacts.privateAddress }),
        });
      },
    });
    listenerPort = Number(served.url.port);
    networkPort = listenerPort;
    origin = `https://${input.address}:${listenerPort}`;
    input.network.register(input.address, networkPort);
    input.cleanups.push(() => served.stop(true));
  }
  const identity: HubHostIdentity = {
    hostId,
    displayName: input.name,
    signing: {
      hostKeyFingerprint,
      hostPublicKey: publicDer.toString("base64url"),
      signHostPayload,
    },
  };
  const listener: PrivateListenerHostStatus = {
    enabled: true,
    state: "ready",
    hostname: input.address,
    port: listenerPort,
    origin,
    exposureClass: "tailscale",
    certificateFingerprint: hostKeyFingerprint,
    certificateReady: true,
    certificateSource: "self-made",
    tlsPin: certificate.tlsPin,
    addresses:
      input.lanAddresses?.map((address) => ({
        address,
        origin: `https://${address}:${listenerPort}`,
        addressClass: "lan-private" as const,
        primary: false,
        serving: "served" as const,
      })) ?? [],
    ...input.listenerStatus,
  };

  const state = createHubStateStore(directory);
  const records: HubMembershipChangedPayload[] = [];
  const transport = createPinnedHubTransport(input.network.networkFor(input.address));
  let gateway: RemoteGateway | undefined;
  const pairedDeviceAlerts = new PairedDeviceAlerts({
    state,
    journal,
    connection,
    hostId: () => String(hostId),
    localActorId: randomUUID(),
    uuid: randomUUID,
    now: Date.now,
  });
  const wakeNow = input.wakeClock ?? Date.now;
  const magicPackets: Uint8Array[] = [];
  const wakeOnLan = {
    broadcast: async (packet: Uint8Array) => {
      if (input.wakeSocketFails === true) return false;
      magicPackets.push(packet);
      return true;
    },
  };
  const routines: WakeRoutineView[] = [];
  const schedulerPokes = { count: 0 };
  // Direct sending with an in-memory credential store and a sender that records what reached Apple and Google.
  const directCredentials = new Map<string, string>();
  const directPush = new PushSenderService({
    dataDirectory: directory,
    credentials: {
      has: async (ref) => directCredentials.has(ref),
      resolve: async (ref) => directCredentials.get(ref) ?? "",
      set: async (ref, value) => void directCredentials.set(ref, value),
      delete: async (ref) => void directCredentials.delete(ref),
    },
    journal,
    uuid: randomUUID,
    clock: isoNow,
    hostActorId: randomUUID(),
    // Any address answers as a notification service that reaches iPhones.
    servicePlatforms: async () => ({ ios: true, android: false }),
  });
  const directSent: DirectPushSendInput[] = [];
  const directSender = {
    send: async (sendInput: DirectPushSendInput) => {
      directSent.push(sendInput);
      return input.sendOutcome?.(sendInput) ?? ("accepted" as const);
    },
    sendDetailed: async (sendInput: DirectPushSendInput) => {
      directSent.push(sendInput);
      return { outcome: "accepted" as const };
    },
    // No hub test starts a Live Activity: the channel half answers as a host with no Apple key.
    liveActivityChannels: {
      create: async () => ({ outcome: "unavailable" as const }),
      remove: async () => "unavailable" as const,
      start: async () => ({ outcome: "unavailable" as const }),
      broadcast: async () => ({ outcome: "unavailable" as const }),
    },
  };
  const pushDelivery = createHubPushDeliveryTransport({
    audience: directPush.audience,
    // These synthetic registrations opt in to the checked labels to exercise the sender's second check.
    showLabels: () => true,
    direct: createDirectPushDeliveryTransport({
      pushSender: directPush,
      sender: directSender,
    }),
    handoff: () => computerPush.handoff,
  });
  // This host's own services for each kind of offer, as fakes a test reads: what it
  // would change, add, or author is recorded here, and a test can make any of them fail.
  const provisioned: ProvisionedByOffer = {
    channel: undefined,
    profiles: [],
    endpoints: [],
    routines: [],
    fail: false,
  };
  const provision = new ProvisionService({
    links: () => direct,
    state,
    identity: () => identity,
    transport,
    record: (change) => records.push(change),
    now: wakeNow,
  });
  const spokeProvision = new SpokeProvisionService({
    links: () => direct,
    state,
    identity: () => identity,
    transport,
    ports: {
      updateChannel: {
        current: () => provisioned.channel,
        set: async (channel) => {
          if (provisioned.fail) return { status: "failed", kind: "apply-failed" };
          provisioned.channel = channel;
          return { status: "applied" };
        },
      },
      agentProfile: {
        add: async (offer) => {
          if (provisioned.fail) return { status: "failed", kind: "apply-failed" };
          provisioned.profiles.push({ displayName: offer.displayName });
          return { status: "applied" };
        },
      },
      modelEndpoint: {
        add: async (offer) => {
          if (provisioned.fail) return { status: "failed", kind: "apply-failed" };
          provisioned.endpoints.push({ displayName: offer.displayName, enabled: false });
          return { status: "applied" };
        },
      },
      routine: {
        author: async (offer, projectId) => {
          if (provisioned.fail) return { status: "failed", kind: "apply-failed" };
          provisioned.routines.push({
            displayName: offer.displayName,
            projectId,
            // The person's own window authors it, never the computer that offered it.
            authoredBy: "local-window",
          });
          return { status: "applied" };
        },
      },
      ...(input.updateFeedVerifier === undefined
        ? {}
        : { verifyUpdateSignature: input.updateFeedVerifier }),
    },
    record: (change) => records.push(change),
    now: wakeNow,
    ...(input.proposalLifetimeMs === undefined
      ? {}
      : { proposalLifetimeMs: input.proposalLifetimeMs }),
    ...(input.maxProposals === undefined ? {} : { maxProposals: input.maxProposals }),
  });
  const accounts: Record<HubSignInKind, SignInAccountState> = {
    "claude-subscription": "signed-out",
    "codex-subscription": "signed-out",
  };
  const signInCommands: Partial<Record<HubSignInKind, string>> = {};
  const accountGate: { current: Promise<void> | undefined } = { current: undefined };
  const signIn = new SignInService({
    links: () => direct,
    state,
    identity: () => identity,
    transport,
    record: (change) => records.push(change),
    now: wakeNow,
  });
  const spokeSignIn = new SpokeSignInService({
    links: () => direct,
    state,
    identity: () => identity,
    transport,
    ports: {
      accountState: async (kind) => {
        await accountGate.current;
        return accounts[kind];
      },
      signInCommand: async (kind) => signInCommands[kind],
    },
    record: (change) => records.push(change),
    now: wakeNow,
  });
  const ownMemberId = () => String(hostId);
  const publicAccess = publicServiceAccess(state, () => identity);
  const publicServices = connectOwnPublicServices({
    state,
    identity: () => identity,
    own: () => ({ webhooks, visitors, spokeWebhooks, spokeVisitors, relay: relayHub, spokeRelay }),
  });
  const webhooks = new HubWebhookService({
    state,
    identity: () => identity,
    hubMemberId: ownMemberId,
    serving: publicAccess.serving,
    send: publicServices.deliverWebhook,
    record: (change) => records.push(change),
    now: wakeNow,
  });
  const spokeWebhooks = new SpokeWebhookService({
    state,
    publicGranted: publicAccess.endpoints,
    remoteAccessPaused: () => false,
    hub: publicServices.webhookHub,
    record: (change) => records.push(change),
    now: wakeNow,
    bodies: webhookBodyFiles(directory),
  });
  const visitorSource: VisitorThreadSource = {
    read: () => ({
      status: "found",
      title: "Fix the login page",
      archived: false,
      state: "idle",
      messages: [{ role: "agent", text: "Working on it." }],
    }),
  };
  const spokeVisitors = new SpokeVisitorService({
    state,
    publicGranted: publicAccess.visitors,
    remoteAccessPaused: () => false,
    hub: publicServices.visitorHub,
    signing: () => ({
      memberId: publicAccess.signer(),
      publicKey: identity.signing.hostPublicKey,
      sign: (payload) => identity.signing.signHostPayload(payload),
    }),
    source: visitorSource,
    record: (change) => records.push(change),
    now: Date.now,
  });
  const visitors = new HubVisitorService({
    state,
    serving: publicAccess.serving,
    remoteAccessPaused: () => false,
    hubMemberId: ownMemberId,
    rosterFingerprintFor: publicAccess.fingerprint,
    ask: publicServices.askVisitorLink,
    publicOrigin: () => hubPublicOrigin(state.load(), ownMemberId()),
    record: (change) => records.push(change),
    now: Date.now,
  });
  const relayHub = new HubRelayService({
    state,
    serving: publicAccess.serving,
    hubMemberId: ownMemberId,
    openTunnel: publicServices.openRelayTunnel,
    record: (change) => records.push(change),
    address:
      input.relayAddress ??
      (() => (publicAccess.serving() ? hubRelayAddress(state.load(), ownMemberId()) : undefined)),
  });
  const spokeRelay = new SpokeRelayService({
    state,
    relayGranted: publicAccess.relay,
    hub: publicServices.relayHub,
    devices: () =>
      (gateway?.localDeviceAdministration()?.listDevices() ?? []).map((device) => ({
        deviceId: String(device.deviceId),
        fingerprint: device.deviceKeyFingerprint,
        active: device.state === "active",
      })),
    paused: () => gateway?.localDeviceAdministration()?.remoteAccessPaused() ?? false,
    serve: (socket, facts) => gateway?.listener()?.serveRelayed(socket, facts) ?? false,
    record: (change) => records.push(change),
  });
  const usage = new LinkedComputerUsage({
    links: () => direct,
    identity: () => identity,
    transport: input.directTransport?.(transport) ?? transport,
    now: Date.now,
  });
  const usageRoute = createLinkedComputerUsageRoute({
    links: () => direct,
    readUsageLimits: () =>
      decodeProviderUsageLimitsSnapshot({
        version: 1,
        refreshedAt: "2026-08-23T12:00:00.000Z",
        entries: [
          {
            providerInstanceId: "11111111-1111-4111-8111-111111111111",
            status: "unavailable",
            source: "provider-runtime",
            reason: "unsupported",
            observedAt: "2026-08-23T12:00:00.000Z",
          },
        ],
      }),
  });
  const reopenLinks = () =>
    createDirectComputerLinks({
      ...(input.movePhones ? { movePhones: input.movePhones } : {}),
      journal,
      connection,
      identity: () => identity,
      listener: () => listener,
      transport: input.directTransport?.(transport) ?? transport,
      now: input.now ?? Date.now,
      ...(input.sshRoute ? { sshRoute: input.sshRoute } : {}),
      hold: input.peerThreadsHoldMember ?? (async () => {}),
    });
  const direct = reopenLinks();
  const computerPush = createDirectPush({
    links: direct,
    identity: () => identity,
    transport: input.pushHandoffTransport?.(transport) ?? transport,
    now: wakeNow,
    local: directPush,
    sender: directSender,
    readHeldSecrets: async () => ({ status: "ready", values: [] }),
  });
  const makeReminders = () =>
    createDirectWake({
      links: direct,
      connection,
      identity: () => identity,
      transport: input.wakeTransport?.(transport) ?? transport,
      routines: () => routines,
      scheduler: {
        poke: () => {
          schedulerPokes.count += 1;
        },
      },
      now: wakeNow,
      wakeOnLan,
      hardwareAddress: () =>
        servedWakeAddress(direct.endpoint()?.routes ?? [], {
          en0: [
            {
              address: "192.168.1.12",
              family: "IPv4",
              internal: false,
              cidr: "192.168.1.12/24",
              netmask: "255.255.255.0",
              mac: "02:03:04:05:06:07",
            },
          ],
        }),
    });
  let reminders = makeReminders();
  const sharing = createSharedPullRequests({
    links: direct,
    transport,
    identity: () => identity,
    journal,
    forge: input.sharedForge,
  });
  const peerThreadsJournal = createPeerThreadsJournal({
    journal,
    connection,
    hostId: () => String(hostId),
    localActorId: randomUUID(),
    uuid: randomUUID,
    clock: isoNow,
  });
  const peerThreadActions = createPeerThreadActionsJournal({
    journal,
    connection,
    hostId: () => String(hostId),
    localActorId: randomUUID(),
    uuid: randomUUID,
    clock: isoNow,
  });
  const actionsHost = input.peerThreadActionsHost;
  const threadSenders = direct.senders;
  const peerThreadsRoutes =
    input.peerThreadsDisabled === true || input.peerThreadsHost === undefined
      ? undefined
      : createPeerThreadsRouteHandler({
          peerThreads: new PeerThreadsService({
            authenticate: threadSenders.authenticate,
            host: input.peerThreadsHost,
            ...(actionsHost === undefined
              ? {}
              : {
                  actions: {
                    ...actionsHost,
                    startedBy: peerThreadActions.startedBy,
                    record: peerThreadActions.recordReceived,
                  },
                }),
            record: peerThreadsJournal,
            now: input.now ?? Date.now,
            clock: isoNow,
            liveThreadActionLevel: threadSenders.threadActionsLevel,
            ...(input.peerThreadsHoldMember === undefined
              ? {}
              : { holdMemberThreads: input.peerThreadsHoldMember }),
            ...(input.peerThreadsMaxPerMinute === undefined
              ? {}
              : { maxRequestsPerMinute: input.peerThreadsMaxPerMinute }),
          }),
        });
  const remoteThreads = createRemoteThreadsClient({
    senders: threadSenders,
    identity: () => identity,
    transport: input.directTransport?.(transport) ?? transport,
    now: input.now ?? Date.now,
    ...(input.remoteThreadsActTimeoutMs === undefined
      ? {}
      : { actTimeoutMs: input.remoteThreadsActTimeoutMs }),
  });
  let memory: PersonMemoryStore | undefined;
  let memoryRoute: ReturnType<typeof createPersonMemorySyncTransport>["route"] | undefined;
  input.cleanups.push(() => memory?.close());
  const startPersonMemory = () => {
    memory?.close();
    const store = new PersonMemoryStore({
      connection,
      journal,
      uuid: randomUUID,
      clock: () => decodeUtcTimestamp(isoNow()),
      actor: decodeEventActor({ kind: "local-user", actorId: String(hostId) }),
      namesProtectedPath: (text) => text.includes("~/.ssh/"),
    });
    const sync = createPersonMemorySyncTransport({
      links: direct,
      identity: () => identity,
      transport: input.directTransport?.(transport) ?? transport,
      synchronization: store.synchronization,
      now: input.now ?? Date.now,
    });
    store.synchronization.bind(sync.network);
    memory = store;
    memoryRoute = sync.route;
    return { store, network: sync.network };
  };
  const moves = personalMoveTransport({
    senders: direct.senders,
    identity: () => identity,
    transport: input.directTransport?.(transport) ?? transport,
  });
  const hubLink = async (request: Request, facts?: RemoteRouteFacts) =>
    (input.moveReceiver && (await moves.route(request, input.moveReceiver))) ??
    (await usageRoute(request)) ??
    (await reminders.route(request, facts)) ??
    (await computerPush.route(request, facts)) ??
    (await directSetup(request, facts, direct, provision, spokeProvision)) ??
    (await directSignIn(request, facts, direct, signIn, spokeSignIn)) ??
    (await sharing.route(request)) ??
    (peerThreadsRoutes === undefined ? undefined : await peerThreadsRoutes(request)) ??
    (await memoryRoute?.(request, facts)) ??
    endedGroupRoutes(request);

  const lan = new Map<string, { readonly origin: string; readonly fetch: ServeOptions["fetch"] }>();
  const serve: Serve = (serveOptions) => {
    if (input.lanAddresses?.includes(serveOptions.hostname)) {
      const url = new URL(`https://${serveOptions.hostname}:${serveOptions.port}`);
      lan.set(url.host, { origin: url.origin, fetch: serveOptions.fetch });
      return {
        url,
        stop: vi.fn(async () => {
          lan.delete(url.host);
        }),
      };
    }
    gatewayFetch = serveOptions.fetch;
    return { url: new URL(origin), stop: vi.fn(async () => {}) };
  };
  const startGateway = async (
    hostname: string,
    tls: typeof certificate.tls,
  ): Promise<RemoteGateway> => {
    const started = createRemoteGateway({
      connection,
      journal,
      hostId,
      displayName: input.name,
      serverBuildVersion: "0.1.0",
      signing: identity.signing,
      webAssets: () => Promise.resolve(new Response("web", { status: 200 })),
      hubLink,
      pushStatus: computerPush.status,
      relayAddressFor: (deviceId) => spokeRelay.relayAddressFor(deviceId),
      onDeviceRemoved: (deviceId) => {
        pairedDeviceAlerts.dropDevice(deviceId);
        void spokeRelay.deviceRemoved(deviceId);
      },
      onDeviceKeyRotated: () => {
        spokeRelay.sweep();
        void spokeRelay.publish().catch(() => undefined);
        input.onDeviceKeyRotated?.();
      },
      ...(input.productDispatch === undefined ? {} : { productDispatch: input.productDispatch }),
      serve,
      clock: isoNow,
      config: { listener: { hostname, port: listenerPort, origin, tls } },
    });
    await started.start();
    if (input.lanAddresses)
      await started.setRoutes(
        input.lanAddresses.map((name) => {
          const route = certificates.ensureRoute(name);
          if (route.status !== "ready" || route.tlsPin !== certificate.tlsPin)
            throw new Error("Missing route certificate");
          return {
            hostname: name,
            port: listenerPort,
            tls: route.tls,
            origin: `https://${name}:${listenerPort}`,
          };
        }),
      );
    return started;
  };
  gateway = await startGateway(input.address, certificate.tls);
  input.cleanups.push(() => gateway?.stop());
  const administration = gateway.localDeviceAdministration();
  if (administration === undefined) throw new Error("No local administration.");

  let server: Server | undefined;
  if (input.useNodeServe !== true) {
    const testServer: Server = createHttpsServer(certificate.tls, (incoming, outgoing) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("end", () => {
        requests.push(`${incoming.method} ${incoming.url?.split("?")[0]}`);
        const headers = new Headers();
        for (const [name, value] of Object.entries(incoming.headers)) {
          if (typeof value === "string") headers.set(name, value);
        }
        const body = chunks.length === 0 ? undefined : Buffer.concat(chunks);
        const alternate = incoming.headers.host ? lan.get(incoming.headers.host) : undefined;
        const target = alternate?.origin ?? origin;
        const request = new Request(`${target}${incoming.url}`, {
          method: incoming.method ?? "GET",
          headers,
          ...(body === undefined ? {} : { body }),
        });
        void (async () => {
          if (gatewayFetch === undefined) throw new Error("The gateway is not serving.");
          const response = alternate
            ? await alternate.fetch(request, tailscaleFacts)
            : await gatewayFetch(request, tailscaleFacts);
          outgoing.writeHead(response.status, Object.fromEntries(response.headers));
          outgoing.end(Buffer.from(await response.arrayBuffer()));
        })();
      });
    });
    // A WebSocket upgrade reaches the gateway as the listener's own transport
    // hands it over: the device relay's tunnel opens this way.
    testServer.on("upgrade", (incoming, socket: Socket, head: Buffer) => {
      socket.on("error", () => undefined);
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (typeof value === "string") headers.set(name, value);
      }
      void (async () => {
        if (gatewayFetch === undefined) throw new Error("The gateway is not serving.");
        const response = await gatewayFetch(
          new Request(`${origin}${incoming.url}`, { method: "GET", headers }),
          tailscaleFacts,
        );
        const acceptance = takeWebSocketUpgrade(response);
        const key = incoming.headers["sec-websocket-key"];
        if (acceptance === undefined || typeof key !== "string") {
          socket.end(`HTTP/1.1 ${response.status} Refused\r\nconnection: close\r\n\r\n`);
          return;
        }
        socket.write(
          `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${webSocketAcceptFor(key)}\r\n\r\n`,
        );
        const client = new WebSocketEndpoint(socket, "server", WEBSOCKET_RELAY_MAX_MESSAGE_BYTES);
        client.start(acceptance.open(client), head);
      })().catch(() => socket.destroy());
    });
    testServer.on("tlsClientError", () => undefined);
    await new Promise<void>((resolve) => testServer.listen(0, "127.0.0.1", resolve));
    const address = testServer.address();
    if (address === null || typeof address === "string") throw new Error("No listener port.");
    networkPort = address.port;
    input.network.register(input.address, networkPort);
    for (const name of input.lanAddresses ?? []) input.network.register(name, networkPort);
    server = testServer;
    input.cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          testServer.closeAllConnections();
          testServer.close(() => resolve());
        }),
    );
  }

  return {
    hostId: String(hostId),
    origin,
    address: input.address,
    name: input.name,
    directory,
    networkPort,
    administration,
    gateway,
    usage,
    pairedDeviceAlerts,
    get reminders() {
      return reminders;
    },
    restartReminders: () => {
      reminders = makeReminders();
    },
    directPush,
    phoneStatus: computerPush.status,
    directSent,
    pushDelivery,
    provision,
    spokeProvision,
    provisioned,
    signIn,
    spokeSignIn,
    webhooks,
    spokeWebhooks,
    visitors,
    spokeVisitors,
    relayHub,
    spokeRelay,
    accounts,
    signInCommands,
    accountGate,
    magicPackets,
    routines,
    schedulerPokes,
    state,
    records,
    direct,
    sharing,
    reopenLinks,
    moves,
    remoteThreads,
    peerThreadActions,
    startPersonMemory,
    journal,
    connection,
    listener,
    moveListener: async (moved) => {
      await gateway?.stop();
      origin = `https://${moved}:8443`;
      // The certificate is made again for the new address under the same key,
      // so the pin the roster states stays true.
      const renamed = createSelfMadeListenerCertificateStore({ dataDirectory: directory }).ensure(
        moved,
      );
      if (renamed.status !== "ready") throw new Error(renamed.code);
      Object.assign(listener, { hostname: moved, origin, tlsPin: renamed.tlsPin });
      server?.setSecureContext(renamed.tls);
      gateway = await startGateway(moved, renamed.tls);
      input.network.register(moved, networkPort);
    },
    requests,
    hubLink,
    signHostPayload,
    hostPublicKey: publicDer.toString("base64url"),
    privateKey: keys.privateKey,
  };
}

/** Saves what the person at `host` decides about `peer`, as their own window does. */
export async function allowComputer(
  host: HubTestHost,
  peer: HubTestHost,
  access: Partial<ComputerLinkAccess>,
): Promise<void> {
  const command = decodeComputerLinkCommand({
    kind: "approve",
    peer: peer.direct.endpoint(),
    expectedVersion: host.direct.permissionVersion(peer.hostId),
    access: {
      incoming: "off",
      outgoing: false,
      projects: "all",
      sendMoves: false,
      receiveMoves: false,
      ...access,
    },
  });
  if (command.kind !== "approve") throw new Error("Expected an approval.");
  const saved = await host.direct.change(
    command,
    decodeEventActor({ kind: "local-user", actorId: randomUUID() }),
    () => true,
  );
  if (saved.status !== "saved") throw new Error(JSON.stringify(saved));
}

/** Links two computers so agents on `asker` may act on `asked` as `access` says. */
export async function linkForThreads(
  asker: HubTestHost,
  asked: HubTestHost,
  access: Partial<ComputerLinkAccess> = { incoming: "ask" },
): Promise<void> {
  await allowComputer(asked, asker, access);
  await allowComputer(asker, asked, { outgoing: true });
}
