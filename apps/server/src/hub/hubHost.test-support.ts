import {
  decodeEventActor,
  decodeUtcTimestamp,
  decodeProviderUsageLimitsSnapshot,
} from "@octant/contracts";
import type { ProjectId, RelayAddress } from "@octant/contracts";
import type { OwnerApprovalHost } from "./ownerApprovalHost";
// A whole Octant host for the hub tests: its journal, its real remote gateway
// behind a real TLS listener serving a certificate it made itself, and the hub
// role and spoke link wired as the server wires them. The network seams are
// the only difference from a real pair of hosts: each host's Tailscale address
// is dialled on loopback.

import {
  createHash,
  generateKeyPairSync,
  randomUUID,
  sign as cryptoSign,
  type KeyObject,
} from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { createServer as createHttpsServer, type Server } from "node:https";
import { connect as connectTcp, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import type {
  AppReleaseRing,
  HubDelegationRecordedPayload,
  HubMembershipChangedPayload,
  HubThreadActionsGrantChangedPayload,
  HubSignInKind,
  PublicForwardAnswer,
  PublicForwardEnvelope,
} from "@octant/contracts";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { PersonMemoryStore } from "../personMemory/personMemoryStore";
import { createPersonMemorySyncTransport } from "../personMemory/personMemorySyncTransport";
import type { PersonMemorySyncNetwork } from "../personMemory/personMemorySynchronization";
import type { RemoteRouteFacts } from "../remoteRoutePolicy";
import { openSqlite } from "../persistence/sqlitePort";
import { nodeServe } from "../nodeServe";
import type { RequestTransportFacts, Serve } from "../server";
import type { LocalDeviceAdministrationPort } from "../remote/localDeviceAdministrationRoutes";
import type { PrivateListenerHostStatus } from "../remote/privateListenerLifecycleController";
import {
  createRemoteGateway,
  type RemoteGateway,
  type RemoteProductDispatch,
} from "../remote/remoteGateway";
import { createSelfMadeListenerCertificateStore } from "../remote/selfMadeListenerCertificate";
import { DelegatingSpokeService, type DelegatingParentPort } from "./delegatingSpokeService";
import {
  createDelegationStateStore,
  delegationAcceptingSwitch,
  type DelegationStatePort,
} from "./delegationStateStore";
import { FailoverService } from "./failoverService";
import { createHubLinkRouteHandler } from "./hubLinkRoutes";
import { HubWebhookService } from "./hubWebhookService";
import { SpokeWebhookService } from "./spokeWebhookService";
import { webhookBodyFiles } from "./webhookBodyFiles";
import { sendWebhookDelivery, spokeWebhookHubPort } from "./webhookLinks";
import { HubVisitorService } from "./hubVisitorService";
import { SpokeVisitorService, type VisitorThreadSource } from "./spokeVisitorService";
import { askVisitorSpoke, spokeVisitorHubPort } from "./visitorLinks";
import { HubRelayService, hubRelayAddress } from "./hubRelayService";
import { hubPublicOrigin } from "./hubPublicOrigin";
import { SpokeRelayService } from "./spokeRelayService";
import type { PublicEntrance } from "./publicEntrance";
import { createForwardRelayToActingHub, forwardToActingHub } from "./publicEntranceForwarding";
import { openRelayTunnel, spokeRelayHubPort } from "./relayLinks";
import {
  WEBSOCKET_RELAY_MAX_MESSAGE_BYTES,
  WebSocketEndpoint,
  takeWebSocketUpgrade,
  webSocketAcceptFor,
} from "../webSocketRelay";
import {
  handBackPublicQueue,
  servesOwnPublicEndpoints,
  servesPublicEntrance,
  servingRosterMemberIds,
  servingRosterMembers,
} from "./publicStandIn";
import { createHubOwnerRouteHandler } from "./hubOwnerRoutes";
import { TestCredentialBroker, TestPostureHost, TestThreadWakeHost } from "./hubOwner.test-support";
import { OwnerCredentialCopyService } from "./ownerCredentialCopy";
import { createPeerCredentialRouteHandler } from "./peerCredentialRoutes";
import { OwnerUnlockService } from "./ownerUnlock";
import { PairedMergeUnlockService } from "./pairedMergeUnlock";
import { OwnerApprovalAnswerUnlock } from "./ownerApprovalAnswerUnlock";
import { createHubStateStore, type HubStatePort } from "./hubStateStore";
import { HubService, type HubHostIdentity, type HubPairingPort } from "./hubService";
import { createPeerDelegationRouteHandler } from "./peerDelegationRoutes";
import {
  PeerDelegationService,
  type DelegatedThreadRequests,
  type PeerDelegationHost,
} from "./peerDelegationService";
import { createHubMemberSenders } from "./memberSenders";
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
import { createRosterSigningKeyStore } from "./rosterSigningKey";
import { deviceLifecycleAt, SpokeLinkService } from "./spokeLinkService";
import type { PushDeliveryTransport } from "../automation/pushDeliveryTransport";
import { createDirectPushDeliveryTransport } from "../push/directPushDeliveryTransport";
import type { DirectPushSendInput } from "../push/directPushSenders";
import { PushSenderService } from "../push/pushSenderService";
import { createHubPushDeliveryTransport } from "./hubPushTransport";
import { ProvisionService } from "./provisionService";
import { PushService } from "./pushService";
import { SignInService } from "./signInService";
import { SpokeProvisionService, type ProvisionHostPorts } from "./spokeProvisionService";
import { SpokePushService } from "./spokePushService";
import { SpokeSignInService, type SignInAccountState } from "./spokeSignInService";
import { SpokeWakeService, type WakeRoutineView } from "./spokeWakeService";
import { WakeService } from "./wakeService";
import { createThreadMoveRouteHandler } from "./threadMoveRoutes";
import { createThreadMoveSenders } from "./threadMoveSenders";
import { createThreadMoveTicketClient } from "./threadMoveTicketClient";
import { ThreadMovesFromWindow, type ThreadMovesFromWindowOptions } from "./threadMovesFromWindow";
import {
  ThreadMoveService,
  type ThreadMoveDestinationHost,
  type ThreadMoveServiceOptions,
  type ThreadMoveSourceHost,
} from "./threadMoveService";
import { createThreadMoveStateStore } from "./threadMoveStateStore";
import {
  HUB_ACT_WITHDRAWN_REASON,
  HUB_OWNER_STANDING_ENDED_REASON,
} from "../remoteCredentialLifecycleService";
import { PairedDeviceAlerts } from "../remote/pairedDeviceAlerts";

/** What a test host's services did for applied offers. */
export interface ProvisionedByOffer {
  channel: AppReleaseRing | undefined;
  readonly plugins: Array<{ entryId: string; trusted: boolean; enabled: boolean }>;
  readonly profiles: Array<{ displayName: string }>;
  readonly endpoints: Array<{ displayName: string; enabled: boolean }>;
  readonly routines: Array<{ displayName: string; projectId: string; authoredBy: "local-window" }>;
  /** Makes every apply on this host fail, as a service that refused would. */
  fail: boolean;
}

function deviceIsActive(
  administration: Pick<LocalDeviceAdministrationPort, "listDevices">,
  deviceId: string,
): boolean {
  return administration
    .listDevices()
    .some((device) => device.deviceId === deviceId && device.state === "active");
}

const tailscaleFacts: RequestTransportFacts = {
  listenerTrust: "remote",
  sourceClass: "tailscale",
  sourceKey: "opaque-tailscale-source-key",
  // Every test caller arrives from one tailnet address, which a new-device
  // alert shows for a guest that reaches a spoke.
  privateAddress: "100.101.102.250",
};

const NO_DELEGATION_HOST: PeerDelegationHost = {
  projectAuthority: () => undefined,
  startThread: async () => ({ status: "refused", kind: "project-unavailable" }),
  readThread: async () => undefined,
  interrupt: async () => "unavailable",
};

const NO_PARENT: DelegatingParentPort = {
  check: () => ({ status: "refused", kind: "parent-unavailable" }),
  ingest: () => "refused",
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
  /** This host's thread moves, both halves, over the real member routes. */
  readonly threadMoves: ThreadMoveService;
  /** What a window on this host asks of a move, through the same pieces production wires. */
  readonly threadMovesFromWindow: ThreadMovesFromWindow;
  /** What the move recorder wrote, in order, by step name. */
  readonly threadMoveRecords: string[];
  readonly hostId: string;
  readonly origin: string;
  readonly address: string;
  readonly name: string;
  readonly directory: string;
  readonly administration: LocalDeviceAdministrationPort;
  readonly gateway: RemoteGateway;
  readonly hub: HubService;
  /** The new-device alerts this host raised for devices it paired or admitted itself. */
  readonly pairedDeviceAlerts: PairedDeviceAlerts;
  readonly spoke: SpokeLinkService;
  readonly failover: FailoverService;
  /** The hub side of the wake service, and what a standing-in standby wakes with. */
  readonly wake: WakeService;
  /** This host's side of the wake service as a spoke. */
  readonly spokeWake: SpokeWakeService;
  /** The hub side of push through the hub, and what a standing-in standby forwards with. */
  readonly push: PushService;
  /** This host's side of push through the hub as a spoke. */
  readonly spokePush: SpokePushService;
  /** This host's own direct push sender service and what it sent to Apple and Google. */
  readonly directPush: PushSenderService;
  readonly directSent: DirectPushSendInput[];
  /** The transport this host's notifications are sent through: the hub's way where the grant ticks Push, else its own direct sender. */
  readonly pushDelivery: PushDeliveryTransport;
  /** The hub side of provisioning: offers, delivery, and the mirror it serves. */
  readonly provision: ProvisionService;
  /** This host's side of provisioning as a spoke: proposals, apply, dismiss, auto-apply. */
  readonly spokeProvision: SpokeProvisionService;
  /** What this host's services did with applied offers, and a switch to make them fail. */
  readonly provisioned: ProvisionedByOffer;
  /** The hub side of hub-started sign-in: the question it relays and the outcome word it keeps. */
  readonly signIn: SignInService;
  /** This host's side of hub-started sign-in as a spoke. */
  readonly spokeSignIn: SpokeSignInService;
  /** The acting hub's webhook receipt: its sealing key, each spoke's endpoints, and the queue. */
  readonly webhooks: HubWebhookService;
  /** This host's own webhook endpoints, as a spoke. */
  readonly spokeWebhooks: SpokeWebhookService;
  /** The acting hub's visitor links: each spoke's signed grants, and the visitor routes. */
  readonly visitors: HubVisitorService;
  /** The acting hub's device relay. */
  readonly relayHub: HubRelayService;
  /** This host's side of the device relay. */
  readonly spokeRelay: SpokeRelayService;
  /** This host's own visitor links, as a spoke; its one thread is a fixed Code thread. */
  readonly spokeVisitors: SpokeVisitorService;
  /** The owner unlock a paired client's merge may need here, over the same challenges the owner route issues. */
  readonly pairedMergeUnlock: PairedMergeUnlockService;
  /** Whether each owner approval answer needs its own unlock here, as a window on this host sets it. */
  readonly ownerApprovalAnswerUnlock: OwnerApprovalAnswerUnlock;
  /** Whether the provider's own app on this host holds each sign-in; a test changes it as the person would in a terminal. */
  readonly accounts: Record<HubSignInKind, SignInAccountState>;
  /** The sign-in command this host's provider settings would show for each kind; unset means none. */
  readonly signInCommands: Partial<Record<HubSignInKind, string>>;
  /** While set, reading an account waits on it, so a test can interleave requests. */
  readonly accountGate: { current: Promise<void> | undefined };
  /** Starts a new wake service over the same state, as a restart of the server does; `spokeWake` is then the new one. */
  readonly restartSpokeWake: () => SpokeWakeService;
  /** The magic packets this host's wake service sent, as the fake socket saw them. */
  readonly magicPackets: Uint8Array[];
  /** This host's routines as the wake service may read them: a test edits it to schedule, disable, or remove one. */
  readonly routines: WakeRoutineView[];
  /** How many times a nudge woke this host's own scheduler. */
  readonly schedulerPokes: { count: number };
  readonly state: HubStatePort;
  readonly records: HubMembershipChangedPayload[];
  /** Changes to what members' agents may do here, kept apart from membership changes. */
  readonly grantRecords: HubThreadActionsGrantChangedPayload[];
  /** This host's delegations, sent and received, as the delegation routes keep them. */
  readonly delegationState: DelegationStatePort;
  readonly delegationRecords: HubDelegationRecordedPayload[];
  /** The delegating side of this host: what its agents' remote child runs go through. */
  readonly delegating: DelegatingSpokeService;
  /** A new sending service over the same saved state, as after this host restarts. */
  readonly restartDelegating: () => DelegatingSpokeService;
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
  /** This host's switch for taking delegated work, as its window turns it. */
  readonly setDelegationAccepting: (accepting: boolean) => void;
  /** This host's credential broker: the sign-ins it holds and the provider rows that take one. */
  readonly credentials: TestCredentialBroker;
  /** This host's Code postures, as the owner posture routes read and change them. */
  readonly postures: TestPostureHost;
  /** This host's Code wake switches, as the owner wake routes read and change them. */
  readonly threadWakes: TestThreadWakeHost;
  readonly listener: PrivateListenerHostStatus;
  /** Serves this host's listener at another private address, as after a network change; its devices stay. */
  readonly moveListener: (address: string) => Promise<void>;
  /** Every request this host's listener answered, as `METHOD path`. */
  readonly requests: string[];
  /** The listener, called as a signed member would call it. */
  readonly hubLink: (request: Request) => Promise<Response | undefined>;
  readonly signHostPayload: (payload: string) => string;
  readonly hostPublicKey: string;
  readonly privateKey: KeyObject;
  /** Moves the clock the owner routes read; the rest of the host keeps real time. */
  readonly clock: { offset: number };
  /** Attaches a test public entrance so forwarded member requests reach its route table. */
  readonly attachPublicEntrance: (entrance: Pick<PublicEntrance, "dispatchForwarded">) => void;
  /** Forwards an admitted public request to the acting hub over the signed private transport. */
  readonly forwardPublicRequest: (
    envelope: PublicForwardEnvelope,
  ) => Promise<PublicForwardAnswer | undefined>;
  /** Forwards an admitted `/relay/v1` WebSocket upgrade to the acting hub over the signed private transport. */
  readonly forwardPublicRelay: (request: IncomingMessage, socket: Duplex, head: Buffer) => void;
}

function isThreadActionsGrantChange(
  change: HubMembershipChangedPayload | HubThreadActionsGrantChangedPayload,
): change is HubThreadActionsGrantChangedPayload {
  return (
    change.change === "accept-thread-actions-changed" ||
    change.change === "peer-thread-actions-changed" ||
    change.change === "peer-grant-level-changed"
  );
}

export async function startHubTestHost(input: {
  readonly ownerApprovals?: OwnerApprovalHost;
  readonly name: string;
  readonly address: string;
  readonly network: HubTestNetwork;
  readonly cleanups: Array<() => Promise<void> | void>;
  readonly listenerStatus?: Partial<PrivateListenerHostStatus>;
  /**
   * The relay address this host names as hub; absent, it works it out from
   * its own state as a real hub does. A test names its loopback entrance here.
   */
  readonly relayAddress?: () => RelayAddress | undefined;
  /** What a delegation to this host becomes; absent, this host has no Project open for delegated work. */
  readonly delegationHost?: PeerDelegationHost;
  /** What a delegated thread here waits on its person for, and the answer to its question. */
  readonly delegationRequests?: DelegatedThreadRequests;
  /** The clock the received-delegation service reads, so a test can let its memory lapse. */
  readonly delegationNow?: () => number;
  /** This host's active Projects, for the list a member asks for. */
  readonly delegationProjects?: () => ReadonlyArray<{
    readonly projectId: ProjectId;
    readonly name: string;
  }>;
  /** Whether a Project here shares a repository with a member's remotes. */
  readonly delegationSharesRepository?: (
    projectId: ProjectId,
    repositoryRemotes: ReadonlyArray<string>,
  ) => Promise<boolean>;
  /** The threads this host can send and receive in a move; absent, it holds none. */
  readonly threadMoveHosts?: {
    readonly source: ThreadMoveSourceHost;
    readonly destination: ThreadMoveDestinationHost;
    /** The Projects a move may name here; absent, none. */
    readonly projects?: ThreadMoveServiceOptions["projects"];
    /** Every thread here as Prepare to shut down reads it; absent, none. */
    readonly listThreads?: ThreadMovesFromWindowOptions["listThreads"];
    /** The turn a move an agent asked for starts here once it commits; absent, none. */
    readonly continueMoved?: ThreadMoveServiceOptions["continueMoved"];
  };
  /** This host's own rules for a parent thread; absent, it has no parent thread to delegate for. */
  readonly parent?: DelegatingParentPort;
  /** Told when a remote helper's result is recorded, or the helper failed. */
  readonly onDelegationResultOwed?: (parentThreadId: string) => void;
  /** Wraps the transport this host's delegating side sends through, so a test can lose an answer. */
  readonly delegatingTransport?: (transport: HubTransport) => HubTransport;
  /** Wraps the transport this host's hub side sends through, so a test can hold a roster publication in flight. */
  readonly hubTransport?: (transport: HubTransport) => HubTransport;
  /** The authenticated product surface; the tests that prove a member reaches none of it pass a spy. */
  readonly productDispatch?: RemoteProductDispatch;
  /** The clock the spoke role reads, so a test can let a device's inactivity window pass. */
  readonly now?: () => number;
  /** Wraps the transport this host's failover side sends through, so a test can hold a hand-back in flight. */
  readonly failoverTransport?: (transport: HubTransport) => HubTransport;
  /** Wraps the transport this host's spoke side sends through, so a test can change state while an answer is awaited. */
  readonly spokeTransport?: (transport: HubTransport) => HubTransport;
  /** The failover time in milliseconds; absent, the roster's own. A test cannot wait five minutes. */
  readonly failoverAfterMs?: number;
  /**
   * The clock the wake service, the spoke's wake reports, and the member-link
   * checks read, so a test can move to just before a routine is due. Every
   * host in one test shares it.
   */
  readonly wakeClock?: () => number;
  /** How long before an occurrence the hub starts waking; absent, the service's own. */
  readonly wakeLeadMs?: number;
  /** Makes the fake socket report that it could not send. */
  readonly wakeSocketFails?: boolean;
  /** Wraps the transport this host's wake reports go through, so a test can read the bodies sent. */
  readonly wakeTransport?: (transport: HubTransport) => HubTransport;
  /** Wraps the transport this host hands sealed notifications to the hub through, so a test can read what is sent. */
  readonly pushHandoffTransport?: (transport: HubTransport) => HubTransport;
  /** How many forwards one spoke may ask of this host in a minute; absent, the service's own. */
  readonly pushMaxPerMinute?: number;
  /** The release keys this host trusts for a mirrored update feed; absent, it cannot check one. */
  readonly updateFeedVerifier?: ProvisionHostPorts["verifyUpdateSignature"];
  /** How long a proposal this host holds stays open; absent, the service's own. */
  readonly proposalLifetimeMs?: number;
  /** How many proposals this host holds; absent, the service's own. */
  readonly maxProposals?: number;
  /** How long one hub-link request waits before it counts as unreachable; absent, the service's own. A test cannot wait eight seconds. */
  readonly hubLinkTimeoutMs?: number;
  /** Serve this host's listener over the shipped Node HTTP/WebSocket adapter (`nodeServe`) instead of the test HTTPS upgrade bridge. */
  readonly useNodeServe?: boolean;
  /** Asked-host thread provider for cross-computer thread status/read/state tests. */
  readonly peerThreadsHost?: PeerThreadsHostPort;
  /** What this host does when another member's agent acts on a thread here. */
  readonly peerThreadActionsHost?: Pick<PeerThreadActionsHostPort, "thread" | "run">;
  /** What this host does to hold a member's threads when a launch outruns a lowered grant. */
  readonly peerThreadsHoldMember?: (memberId: string) => Promise<void>;
  /** How long this host's agents wait for an action on another computer to answer. */
  readonly remoteThreadsActTimeoutMs?: number;
  /** When true, omits `/api/hub/peer/threads*` so the host behaves like an older build (404). */
  readonly peerThreadsDisabled?: boolean;
  /** Optional rate limit override for `/api/hub/peer/threads*`. */
  readonly peerThreadsMaxPerMinute?: number;
}): Promise<HubTestHost> {
  const directory = mkdtempSync(join(tmpdir(), "octant-hub-"));
  input.cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const hostId = decodeStableHostId(randomUUID());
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
  const certificate = createSelfMadeListenerCertificateStore({ dataDirectory: directory }).ensure(
    input.address,
  );
  if (certificate.status !== "ready") throw new Error(certificate.code);
  const requests: string[] = [];
  let gatewayFetch:
    | ((request: Request, facts?: RequestTransportFacts) => Promise<Response>)
    | undefined;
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
    ...input.listenerStatus,
  };

  const state = createHubStateStore(directory);
  const records: HubMembershipChangedPayload[] = [];
  const grantRecords: HubThreadActionsGrantChangedPayload[] = [];
  const keep = (change: HubMembershipChangedPayload | HubThreadActionsGrantChangedPayload) => {
    if (isThreadActionsGrantChange(change)) {
      grantRecords.push(change);
    } else {
      records.push(change);
    }
  };
  const transport = createPinnedHubTransport(input.network.networkFor(input.address));
  let gateway: RemoteGateway | undefined;
  const hubPairing = (): HubPairingPort | undefined => {
    const administration = gateway?.localDeviceAdministration();
    if (gateway === undefined || administration === undefined) return undefined;
    const current = gateway;
    return {
      createTicket: (sourceClass) => {
        const ticket = administration.createPairingTicket({ sourceClass });
        return {
          ticketId: String(ticket.ticketId),
          ticketProof: ticket.ticketProof,
          expiresAt: ticket.expiresAt,
        };
      },
      approvedDeviceFor: (ticket) => current.approvedPairingDevice(ticket),
      revokeDevice: (deviceId) => {
        administration.revokeDevice({ deviceId });
      },
      deviceKeyFingerprint: (deviceId) => current.pairedDeviceKeyFingerprint(deviceId),
      deviceActive: (deviceId) => deviceIsActive(administration, deviceId),
      admitIntroducedDevice: (input) => current.admitIntroducedDevice(input),
      deviceLifecycle: (deviceId, now) =>
        deviceLifecycleAt(administration.listDevices(), deviceId, now),
      deviceOrigin: (deviceId) =>
        administration.listDevices().find((device) => device.deviceId === deviceId)?.origin,
      endOwnerSessions: (deviceIds) => {
        current.endDeviceSessions(deviceIds, HUB_OWNER_STANDING_ENDED_REASON);
      },
    };
  };
  const pairedDeviceAlerts = new PairedDeviceAlerts({
    state,
    journal,
    connection,
    hostId: () => String(hostId),
    localActorId: randomUUID(),
    uuid: randomUUID,
    now: Date.now,
  });
  const hub = new HubService({
    state,
    rosterKey: createRosterSigningKeyStore(directory),
    identity: () => identity,
    listener: () => listener,
    pairing: hubPairing,
    transport: input.hubTransport?.(transport) ?? transport,
    record: keep,
    onWindowAdmitted: (device) => {
      pairedDeviceAlerts.raise(device);
    },
    onMemberJoinedDevice: (deviceId) => {
      pairedDeviceAlerts.dropDevice(deviceId);
    },
    now: Date.now,
  });
  const spoke = new SpokeLinkService({
    state,
    identity: () => identity,
    listener: () => listener,
    transport: input.spokeTransport?.(transport) ?? transport,
    devices: () => {
      const administration = gateway?.localDeviceAdministration();
      if (gateway === undefined || administration === undefined) return undefined;
      const current = gateway;
      return {
        admitIntroducedDevice: (input) => current.admitIntroducedDevice(input),
        deviceLifecycle: (deviceId, now) =>
          deviceLifecycleAt(administration.listDevices(), deviceId, now),
        deviceOrigin: (deviceId) =>
          administration.listDevices().find((device) => device.deviceId === deviceId)?.origin,
        revokeDevice: (deviceId) => {
          administration.revokeDevice({ deviceId });
        },
        deviceActive: (deviceId) => deviceIsActive(administration, deviceId),
        endActSessions: (deviceIds) => {
          current.endDeviceSessions(deviceIds, HUB_ACT_WITHDRAWN_REASON);
        },
        deviceKeyFingerprint: (deviceId) => current.pairedDeviceKeyFingerprint(deviceId),
        endOwnerSessions: (deviceIds) => {
          current.endDeviceSessions(deviceIds, HUB_OWNER_STANDING_ENDED_REASON);
        },
      };
    },
    record: keep,
    serverBuildVersion: "0.1.0",
    now: input.now ?? input.wakeClock ?? Date.now,
  });
  // Moves this host's clock for the owner routes only, so a challenge can
  // outlive its minute without the test waiting for it.
  const clock = { offset: 0 };
  const ownerNow = () => Date.now() + clock.offset;
  const failover = new FailoverService({
    state,
    identity: () => identity,
    listener: () => listener,
    pairing: hubPairing,
    transport: input.failoverTransport?.(transport) ?? transport,
    spoke,
    record: (change) => records.push(change),
    onMemberJoinedDevice: (deviceId) => {
      pairedDeviceAlerts.dropDevice(deviceId);
    },
    now: Date.now,
    ...(input.hubLinkTimeoutMs === undefined ? {} : { linkTimeoutMs: input.hubLinkTimeoutMs }),
    noteHubWakeGeneration: (generation) => spokeWake.noteHubWakeGeneration(generation),
    ...(input.failoverAfterMs === undefined
      ? {}
      : { failoverAfterMs: () => input.failoverAfterMs }),
    handBackPublic: (link) =>
      handBackPublicQueue({ webhooks, link, identity, transport, now: Date.now }),
    onStandInFrozen: () => relayHub.closeAll(),
  });
  const wakeNow = input.wakeClock ?? Date.now;
  const magicPackets: Uint8Array[] = [];
  const wake = new WakeService({
    state,
    identity: () => identity,
    transport,
    wakeOnLan: {
      broadcast: async (packet) => {
        if (input.wakeSocketFails === true) return false;
        magicPackets.push(packet);
        return true;
      },
    },
    record: (change) => records.push(change),
    now: wakeNow,
    ...(input.wakeLeadMs === undefined ? {} : { leadMs: input.wakeLeadMs }),
  });
  const routines: WakeRoutineView[] = [];
  const schedulerPokes = { count: 0 };
  let routineSerial = 0;
  const makeSpokeWake = () =>
    new SpokeWakeService({
      state,
      identity: () => identity,
      transport: input.wakeTransport?.(transport) ?? transport,
      spoke,
      routines: () => routines,
      scheduler: {
        poke: () => {
          schedulerPokes.count += 1;
        },
      },
      hubUnreachable: () => failover.hubUnreachable(),
      record: (change) => records.push(change),
      now: wakeNow,
      // Distinct, well-formed ids so a test can tell routines apart without reading the map.
      newRoutineId: () => `routine${String((routineSerial += 1)).padStart(16, "0")}`,
    });
  let spokeWake = makeSpokeWake();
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
  });
  const directSent: DirectPushSendInput[] = [];
  const directSender = {
    send: async (sendInput: DirectPushSendInput) => {
      directSent.push(sendInput);
      return "accepted" as const;
    },
  };
  const push = new PushService({
    state,
    identity: () => identity,
    transport,
    direct: {
      enabled: () => directPush.enabled(),
      sender: directSender,
    },
    readHeldSecrets: async () => ({ status: "ready", values: [] }),
    record: (change) => records.push(change),
    now: wakeNow,
    ...(input.pushMaxPerMinute === undefined ? {} : { maxPerMinute: input.pushMaxPerMinute }),
    ...(input.hubLinkTimeoutMs === undefined ? {} : { linkTimeoutMs: input.hubLinkTimeoutMs }),
  });
  const spokePush = new SpokePushService({
    state,
    identity: () => identity,
    transport: input.pushHandoffTransport?.(transport) ?? transport,
    spoke,
    hubUnreachable: () => failover.hubUnreachable(),
    record: (change) => records.push(change),
    now: wakeNow,
    ...(input.hubLinkTimeoutMs === undefined ? {} : { linkTimeoutMs: input.hubLinkTimeoutMs }),
  });
  const pushDelivery = createHubPushDeliveryTransport({
    direct: createDirectPushDeliveryTransport({
      pushSender: directPush,
      sender: directSender,
    }),
    handoff: () => ({
      granted: () => spokePush.granted(),
      hand: (delivery) => spokePush.hand(delivery),
    }),
  });
  // This host's own services for each kind of offer, as fakes a test reads: what the spoke
  // would install, add, or author is recorded here, and a test can make any of them fail.
  const provisioned: ProvisionedByOffer = {
    channel: undefined,
    plugins: [],
    profiles: [],
    endpoints: [],
    routines: [],
    fail: false,
  };
  const provision = new ProvisionService({
    state,
    identity: () => identity,
    transport,
    record: (change) => records.push(change),
    now: wakeNow,
  });
  const spokeProvision = new SpokeProvisionService({
    state,
    identity: () => identity,
    transport,
    spoke,
    ports: {
      updateChannel: {
        current: () => provisioned.channel,
        set: async (channel) => {
          if (provisioned.fail) return { status: "failed", kind: "apply-failed" };
          provisioned.channel = channel;
          return { status: "applied" };
        },
      },
      plugin: {
        install: async (offer) => {
          if (provisioned.fail) return { status: "failed", kind: "apply-failed" };
          // Installed only: untrusted and disabled, whatever the offer said.
          provisioned.plugins.push({
            entryId: String(offer.entryId),
            trusted: false,
            enabled: false,
          });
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
            // The spoke's own window authors it, never the hub that offered it.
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
    state,
    identity: () => identity,
    transport,
    record: (change) => records.push(change),
    now: wakeNow,
  });
  const spokeSignIn = new SpokeSignInService({
    state,
    identity: () => identity,
    transport,
    spoke,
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
  const standbyGranted = () => spoke.hubMayUse("standby").status === "allowed";
  const webhookLinks = {
    state,
    identity: () => identity,
    transport,
    now: wakeNow,
    standbyGranted,
    own: () => ({ webhooks, visitors, spokeWebhooks, spokeVisitors, relay: relayHub, spokeRelay }),
  };
  const servesPublicNow = () =>
    servesPublicEntrance({ hubEnabled: hub.status().enabled, state: state.load() });
  const webhooks = new HubWebhookService({
    state,
    identity: () => identity,
    hubMemberId: () => hub.hubMemberId(),
    serving: servesPublicNow,
    send: (spokeMemberId, envelope) =>
      sendWebhookDelivery(
        { ...webhookLinks, selfMemberId: () => hub.hubMemberId() },
        spokeMemberId,
        envelope,
      ),
    wake: async (spokeMemberId) => void (await wake.wakeForDelivery(spokeMemberId)),
    servesOwnEndpoints: () => servesOwnPublicEndpoints(state.load()),
    record: (change) => records.push(change),
    now: wakeNow,
  });
  const spokeWebhooks = new SpokeWebhookService({
    state,
    publicGranted: () => spoke.hubMayUse("public").status === "allowed",
    remoteAccessPaused: () => false,
    hub: spokeWebhookHubPort(webhookLinks),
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
    publicGranted: () => spoke.hubMayUse("public").status === "allowed",
    remoteAccessPaused: () => false,
    hub: spokeVisitorHubPort(webhookLinks),
    signing: () => ({
      memberId: state.load().link?.selfMemberId,
      publicKey: identity.signing.hostPublicKey,
      sign: (payload) => identity.signing.signHostPayload(payload),
    }),
    source: visitorSource,
    taint: () => true,
    record: (change) => records.push(change),
    now: Date.now,
  });
  const visitors = new HubVisitorService({
    state,
    serving: servesPublicNow,
    standingIn: () => !hub.status().enabled && servesPublicNow(),
    remoteAccessPaused: () => false,
    hubMemberId: () => hub.hubMemberId(),
    rosterFingerprintFor: (memberId) =>
      servingRosterMembers(state.load()).find((member) => String(member.memberId) === memberId)
        ?.identityKeyFingerprint,
    ask: (spokeMemberId, request) =>
      askVisitorSpoke(
        { ...webhookLinks, selfMemberId: () => hub.hubMemberId() },
        spokeMemberId,
        request,
      ),
    publicOrigin: () => hubPublicOrigin(state.load(), hub.hubMemberId()),
    record: (change) => records.push(change),
    now: Date.now,
  });
  const relayHub = new HubRelayService({
    state,
    serving: servesPublicNow,
    standingIn: () => !hub.status().enabled && servesPublicNow(),
    members: () => servingRosterMemberIds(state.load()),
    hubMemberId: () =>
      hub.status().enabled
        ? hub.hubMemberId()
        : String(state.load().link?.hubMemberId ?? hub.hubMemberId()),
    openTunnel: (targetMemberId, fingerprint) =>
      openRelayTunnel(
        {
          ...webhookLinks,
          selfMemberId: () => hub.hubMemberId(),
          network: input.network.networkFor(input.address),
        },
        targetMemberId,
        fingerprint,
      ),
    record: (change) => records.push(change),
    address:
      input.relayAddress ??
      (() => (hub.status().enabled ? hubRelayAddress(state.load(), hub.hubMemberId()) : undefined)),
  });
  const spokeRelay = new SpokeRelayService({
    state,
    relayGranted: () => spoke.hubMayUse("relay").status === "allowed",
    hub: spokeRelayHubPort(webhookLinks),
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
  const forwardRelay = createForwardRelayToActingHub({
    state,
    identity: () => identity,
    now: Date.now,
    followingStandby: () => failover.status().followingStandby,
    network: input.network.networkFor(input.address),
  });
  input.cleanups.push(() => forwardRelay.closeAll());
  let attachedPublicEntrance: Pick<PublicEntrance, "dispatchForwarded"> | undefined;
  const hubLinkRoutes = createHubLinkRouteHandler({
    hub,
    spoke,
    failover,
    wake,
    spokeWake,
    push,
    spokePush,
    provision,
    spokeProvision,
    signIn,
    spokeSignIn,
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
    webhooks,
    spokeWebhooks,
    visitors,
    spokeVisitors,
    relay: relayHub,
    spokeRelay,
    publicEntrance: {
      dispatchForwarded: async (envelope) =>
        attachedPublicEntrance === undefined
          ? { status: 404, headers: {}, body: "" }
          : attachedPublicEntrance.dispatchForwarded(envelope),
    },
    publicState: () => state.load(),
    ...(input.wakeClock === undefined ? {} : { now: input.wakeClock }),
  });
  const credentials = new TestCredentialBroker();
  const postures = new TestPostureHost();
  const threadWakes = new TestThreadWakeHost();
  const credentialCopy = new OwnerCredentialCopyService({
    broker: credentials,
    identity: () => identity,
    target: (memberId) => spoke.memberTarget(memberId),
    transport,
    authenticate: (request) => spoke.authenticatePeer(request),
    ownerIsCurrent: (ownerMemberId) => {
      const context = spoke.ownerContext();
      return (
        context !== undefined &&
        context.owners.some((owner) => String(owner.memberId) === ownerMemberId) &&
        !context.inactiveDeviceMemberIds.includes(ownerMemberId)
      );
    },
    record: (change) => records.push(change),
    now: Date.now,
  });
  const ownerUnlock = new OwnerUnlockService({
    now: ownerNow,
    hostMemberId: () => hub.hubMemberId(),
  });
  const pairedMergeUnlock = new PairedMergeUnlockService({
    state,
    hub,
    spoke,
    unlock: ownerUnlock,
    record: (change) => records.push(change),
  });
  const ownerApprovalAnswerUnlock = new OwnerApprovalAnswerUnlock({
    state,
    record: (change) => records.push(change),
  });
  const threadMoveRecords: string[] = [];
  const recordStep = (name: string) => () => {
    threadMoveRecords.push(name);
  };
  const noThreads = {
    source: {
      read: async () => ({ status: "missing" as const }),
      freeze: () => {},
      unfreeze: () => {},
      isFrozen: () => false,
      measure: async () => ({ status: "unknown" as const }),
      pack: async () => ({ status: "refused" as const, reason: "refused" as const }),
      erase: async () => ({ worktreeKept: false }),
    },
    destination: {
      acceptsProject: () => false,
      arrive: async () => ({ status: "refused" as const, reason: "no-eligible-project" as const }),
      activate: async () => {},
      discard: async () => {},
    },
  };
  const moveHosts = input.threadMoveHosts ?? noThreads;
  const threadMoveState = createThreadMoveStateStore(directory);
  const threadMoveSenders = createThreadMoveSenders({ spoke, hub, now: Date.now });
  const threadMoves = new ThreadMoveService({
    state: threadMoveState,
    source: moveHosts.source,
    destination: moveHosts.destination,
    record: {
      moveStarted: recordStep("move-started"),
      movedIn: recordStep("moved-in"),
      moveCommitted: recordStep("move-committed"),
      movedOut: recordStep("moved-out"),
      moveFailed: recordStep("move-failed"),
      moveContinued: recordStep("move-continued"),
    },
    identity: () => identity,
    target: threadMoveSenders.target,
    transport,
    authenticate: threadMoveSenders.authenticate,
    ownerIsCurrent: threadMoveSenders.ownerIsCurrent,
    projects: input.threadMoveHosts?.projects ?? (() => []),
    ...(input.threadMoveHosts?.continueMoved === undefined
      ? {}
      : { continueMoved: input.threadMoveHosts.continueMoved }),
    now: Date.now,
  });
  const threadMoveRoutes = createThreadMoveRouteHandler({ moves: threadMoves });
  const threadMovesFromWindow = new ThreadMovesFromWindow({
    moves: threadMoves,
    // These hosts run no turns, so nothing is ever there to stop.
    stopWork: async () => ({ status: "stopped" }),
    state: threadMoveState,
    tickets: createThreadMoveTicketClient({
      identity: () => identity,
      target: threadMoveSenders.target,
      transport,
      now: Date.now,
    }),
    source: moveHosts.source,
    members: () => {
      const status = spoke.status();
      return status.membership === "member" ? status.roster.roster.members : [];
    },
    selfMemberId: () => hub.hubMemberId(),
    listThreads: input.threadMoveHosts?.listThreads ?? (async () => []),
    now: Date.now,
    pollMs: 50,
  });
  input.cleanups.push(() => threadMovesFromWindow.close());
  const hubOwnerRoutes = createHubOwnerRouteHandler({
    ...(input.ownerApprovals === undefined ? {} : { approvals: input.ownerApprovals }),
    approvalAnswerNeedsOwnUnlock: () => ownerApprovalAnswerUnlock.required(),
    hub,
    spoke,
    unlock: ownerUnlock,
    postures,
    threadWakes,
    credentials: credentialCopy,
    threadMoves,
    phoneMoves: threadMovesFromWindow,
    provision: spokeProvision,
    signIn,
    spokeSignIn,
    record: (change) => records.push(change),
    now: ownerNow,
  });
  const peerCredentialRoutes = createPeerCredentialRouteHandler({ copy: credentialCopy });
  const delegationState = createDelegationStateStore(directory);
  const delegationRecords: HubDelegationRecordedPayload[] = [];
  const peerDelegationRoutes = createPeerDelegationRouteHandler({
    delegation: new PeerDelegationService({
      authenticate: (request) => spoke.authenticatePeer(request),
      currentPeer: (memberId) => spoke.currentPeer(memberId),
      host: input.delegationHost ?? NO_DELEGATION_HOST,
      ...(input.delegationProjects === undefined ? {} : { projects: input.delegationProjects }),
      ...(input.delegationSharesRepository === undefined
        ? {}
        : { sharesRepository: input.delegationSharesRepository }),
      ...(input.delegationRequests === undefined ? {} : { requests: input.delegationRequests }),
      load: () => "busy",
      state: delegationState,
      record: (change) => delegationRecords.push(change),
      now: input.delegationNow ?? Date.now,
    }),
  });
  const startDelegating = () =>
    new DelegatingSpokeService({
      state: delegationState,
      identity: () => identity,
      target: (memberId) => spoke.memberTarget(memberId),
      members: () => {
        const status = spoke.status();
        return status.membership === "member" ? status.acceptedMemberIds : [];
      },
      transport: input.delegatingTransport?.(transport) ?? transport,
      parent: input.parent ?? NO_PARENT,
      record: (change) => delegationRecords.push(change),
      ...(input.onDelegationResultOwed === undefined
        ? {}
        : { onResultOwed: input.onDelegationResultOwed }),
      now: Date.now,
    });
  const delegating = startDelegating();
  const memberSenders = createHubMemberSenders({ spoke, hub, now: Date.now });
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
  const peerThreadsRoutes =
    input.peerThreadsDisabled === true || input.peerThreadsHost === undefined
      ? undefined
      : createPeerThreadsRouteHandler({
          peerThreads: new PeerThreadsService({
            authenticate: memberSenders.authenticate,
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
            liveThreadActionLevel: memberSenders.threadActionsLevel,
            ...(input.peerThreadsHoldMember === undefined
              ? {}
              : { holdMemberThreads: input.peerThreadsHoldMember }),
            ...(input.peerThreadsMaxPerMinute === undefined
              ? {}
              : { maxRequestsPerMinute: input.peerThreadsMaxPerMinute }),
          }),
        });
  const remoteThreads = createRemoteThreadsClient({
    senders: memberSenders,
    identity: () => identity,
    transport,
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
      senders: memberSenders,
      identity: () => identity,
      transport,
      synchronization: store.synchronization,
      now: input.now ?? Date.now,
    });
    store.synchronization.bind(sync.network);
    memory = store;
    memoryRoute = sync.route;
    return { store, network: sync.network };
  };
  const hubLink = async (request: Request, facts?: RemoteRouteFacts) =>
    (await hubLinkRoutes(request, facts)) ??
    (await peerDelegationRoutes(request)) ??
    (peerThreadsRoutes === undefined ? undefined : await peerThreadsRoutes(request)) ??
    (await memoryRoute?.(request, facts)) ??
    (await peerCredentialRoutes(request)) ??
    (await threadMoveRoutes(request)) ??
    hubOwnerRoutes(request);

  const serve: Serve = (serveOptions) => {
    gatewayFetch = serveOptions.fetch as typeof gatewayFetch;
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
      ownerDeviceActsAsPerson: (deviceId) =>
        hub.ownerDeviceActsAsPerson(deviceId) || spoke.ownerDeviceActsAsPerson(deviceId),
      pushStatus: () => directPush.pushStatusForPhone(spokePush.granted()),
      relayAddressFor: (deviceId) => spokeRelay.relayAddressFor(deviceId),
      onDeviceRemoved: (deviceId) => {
        pairedDeviceAlerts.dropDevice(deviceId);
        void spokeRelay.deviceRemoved(deviceId);
      },
      onDeviceKeyRotated: () => {
        spokeRelay.sweep();
        void spokeRelay.publish().catch(() => undefined);
      },
      ...(input.productDispatch === undefined ? {} : { productDispatch: input.productDispatch }),
      serve,
      clock: isoNow,
      config: { listener: { hostname, port: listenerPort, origin, tls } },
    });
    await started.start();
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
        const request = new Request(`${origin}${incoming.url}`, {
          method: incoming.method ?? "GET",
          headers,
          ...(body === undefined ? {} : { body }),
        });
        void (async () => {
          if (gatewayFetch === undefined) throw new Error("The gateway is not serving.");
          const response = await gatewayFetch(request, tailscaleFacts);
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
    threadMoves,
    threadMovesFromWindow,
    threadMoveRecords,
    hostId: String(hostId),
    origin,
    address: input.address,
    name: input.name,
    directory,
    administration,
    gateway,
    hub,
    pairedDeviceAlerts,
    spoke,
    failover,
    wake,
    get spokeWake() {
      return spokeWake;
    },
    restartSpokeWake: () => {
      spokeWake = makeSpokeWake();
      return spokeWake;
    },
    push,
    spokePush,
    directPush,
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
    pairedMergeUnlock,
    ownerApprovalAnswerUnlock,
    accounts,
    signInCommands,
    accountGate,
    magicPackets,
    routines,
    schedulerPokes,
    state,
    records,
    grantRecords,
    delegationState,
    delegationRecords,
    delegating,
    restartDelegating: startDelegating,
    remoteThreads,
    peerThreadActions,
    startPersonMemory,
    journal,
    connection,
    setDelegationAccepting: (accepting: boolean) =>
      delegationAcceptingSwitch(delegationState).set(accepting),
    credentials,
    postures,
    threadWakes,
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
    clock,
    attachPublicEntrance: (entrance) => {
      attachedPublicEntrance = entrance;
    },
    forwardPublicRequest: (envelope) =>
      forwardToActingHub({
        state,
        identity: () => identity,
        transport,
        envelope,
        now: Date.now(),
        followingStandby: failover.status().followingStandby,
      }),
    forwardPublicRelay: forwardRelay.handle,
  };
}
