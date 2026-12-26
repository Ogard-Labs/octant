import { randomBytes, randomUUID } from "node:crypto";
import {
  COMPUTER_LINK_CHANGED,
  COMPUTER_LINK_USED,
  COMPUTER_ROUTES_ORDERED,
  decodeComputerRoutesOrdered,
  MAX_COMPUTER_LINK_ALTERNATES,
  HubMemberId,
  decodeComputerLinkChanged,
  decodeComputerLinkUsed,
  decodeHostAnswer,
  decodeUtcTimestamp,
  type ComputerEndpoint,
  type ComputerLinkAccess,
  type ComputerLinkChanged,
  type ComputerLinkCommand,
  type ComputerLinkInventory,
  type EventActor,
  type PeerGrant,
  type RosterMember,
  type UtcTimestamp,
  type WorkAccess,
} from "@octant/contracts";
import type { PersonMemorySyncComputer } from "@octant/contracts/person-memory";
import { HOST_HELLO_CLIENT_NONCE_PARAMETER, HostHelloV1 } from "@octant/contracts/remote-access";
import {
  isAutoApplyKind,
  peerAgentsMayDo,
  peerGrantReadThreadsScope,
  peerGrantThreadActionLevel,
  peerGrantLevel,
  peerThreadActionAllowed,
} from "@octant/domain";
import { Schema } from "effect";
import type { Journal } from "../persistence/journal";
import type { SqliteConnection } from "../persistence/sqlitePort";
import type { PrivateListenerHostStatus } from "../remote/privateListenerLifecycleController";
import { publicKeyFingerprint, listenerPinFromDigest } from "./hubCrypto";
import { withdrawReminders } from "./directWake";
import { HubLinkVerifier } from "./hubLink";
import { helloIsProven } from "./hubPairing";
import type { HubHostIdentity } from "./hubService";
import type { HubMemberSenders, MemberSignedRequest } from "./memberSenders";
import { HubDialFailed, type HubTransport } from "./pinnedHubTransport";
import { originIsPrivate, readPrivateListener } from "./privateListenerReading";
import { PrivateComputerRoutes, type ComputerSshRoute } from "./privateRouteOrder";

const memberId = Schema.decodeUnknownSync(HubMemberId);
const aggregateType = "direct-computer-link";
const useAggregateType = "direct-computer-link-use";
const routeAggregateType = "direct-computer-link-routes";
const useWriteIntervalMs = 15 * 60_000;

interface LinkState {
  readonly routes: PrivateComputerRoutes | undefined;
  readonly version: number;
  readonly change: ComputerLinkChanged;
  useVersion: number;
  lastUsedAt?: UtcTimestamp;
  nextWriteAt: number;
  pendingUse?: boolean;
}

interface DirectLinkOptions {
  readonly journal: Journal;
  readonly connection: SqliteConnection;
  readonly identity: () => HubHostIdentity;
  readonly listener: () => PrivateListenerHostStatus;
  readonly transport: HubTransport;
  readonly sshRoute?: (peer: ComputerEndpoint) => ComputerSshRoute | undefined;
  readonly now: () => number;
  readonly hold: (id: string) => Promise<void>;
  readonly movePhones?: () => NonNullable<ComputerLinkInventory["movePhones"]>;
  readonly projects?: () => ComputerLinkInventory["projects"];
}

function memberFor(peer: ComputerEndpoint): RosterMember {
  const url = new URL(peer.origin);
  // Only the existing private signed transport and scope policy use this shape.
  // There is no enrollment, owner device, roster record or delegation item.
  return {
    memberId: peer.id,
    name: peer.name,
    role: "spoke",
    owner: false,
    identityKeyFingerprint: peer.fingerprint,
    listenerPin: peer.pin,
    addresses: [url.hostname.replace(/^\[|\]$/g, "")],
    privateNames: [],
    listenerPort: Number(url.port || 443),
  };
}

function incomingGrant(change: ComputerLinkChanged) {
  const access = change.access;
  if (!access || (access.incoming === "off" && !access.receiveMoves)) return undefined;
  const member = memberFor(change.peer);
  if (access.incoming === "off") {
    const grant: PeerGrant = { memberId: member.memberId, readStatus: false };
    return { member, grant };
  }
  const scope = { projects: access.projects, identityKeyFingerprint: change.peer.fingerprint };
  const grant: PeerGrant = {
    memberId: member.memberId,
    readStatus: true,
    readThreads: { ...scope, depth: "status-and-text" },
    ...(access.incoming === "view"
      ? {}
      : {
          threadActions: {
            ...scope,
            level: "approval-gated",
            ...(access.incoming === "full"
              ? {
                  fullAccess: {
                    chosenAt: change.changedAt,
                    chosenBy: change.localId,
                    projects: access.projects,
                  },
                }
              : {}),
          },
        }),
  };
  return { grant, member };
}

async function proveRoutes(
  peer: ComputerEndpoint,
  options: DirectLinkOptions,
  current: () => boolean,
  proveSsh?: ComputerSshRoute,
): Promise<
  { readonly peer: ComputerEndpoint; readonly timings: ReadonlyMap<string, number> } | undefined
> {
  const timings = new Map<string, number>();
  const candidates = proveSsh ? [proveSsh.origin] : [peer.origin, ...(peer.routes ?? [])];
  if (
    !candidates.every(originIsPrivate) ||
    new Set(candidates).size !== candidates.length ||
    candidates.some((origin) => new URL(origin).port !== new URL(peer.origin).port)
  )
    return undefined;
  const proven: string[] = [];
  for (const origin of candidates) {
    if (!current()) return undefined;
    const nonce = randomBytes(32).toString("base64url");
    const url = new URL("/api/remote/hello", origin);
    url.searchParams.set(HOST_HELLO_CLIENT_NONCE_PARAMETER, nonce);
    const signal = AbortSignal.timeout(candidates.length === 1 ? 10000 : 2000);
    try {
      const fetch = options.transport({
        origin,
        pin: listenerPinFromDigest(peer.pin),
        current,
        ...(proveSsh ? { proveSsh } : {}),
      });
      const start = options.now();
      const response = await fetch(url.toString(), { signal });
      if (!response.ok) return undefined;
      const hello = decodeHostAnswer(HostHelloV1)(await response.json());
      if (
        String(hello.hostId) !== peer.id ||
        hello.remoteOrigin !== origin ||
        hello.hostKeyFingerprint !== peer.fingerprint ||
        !helloIsProven(hello, nonce, options.now())
      )
        return undefined;
      timings.set(origin, Math.max(0, options.now() - start));
      proven.push(origin);
    } catch (error) {
      // The host may advertise a LAN we cannot reach. Only unavailability
      // can be skipped. A different pin, key or signed origin stops approval.
      if (!(error instanceof HubDialFailed) && error !== signal.reason) return undefined;
    }
  }
  const [origin, ...routes] = proven;
  if (!origin) return undefined;
  return { peer: peer.routes ? { ...peer, origin, routes } : peer, timings };
}

function singleOrigin({ routes: _routes, ...peer }: ComputerEndpoint): ComputerEndpoint {
  return peer;
}

// Keep old link events decodable, but never carry a retired automatic action
// into the current grant or an approval sent by an older client.
function currentLinkChange(value: unknown): ComputerLinkChanged {
  const change = decodeComputerLinkChanged(value);
  const access = change.access;
  if (!access?.autoApplySetup) return change;
  return {
    ...change,
    access: { ...access, autoApplySetup: access.autoApplySetup.filter(isAutoApplyKind) },
  };
}

function validAccess(access: ComputerLinkAccess, now: number) {
  const independent =
    access.offerUsage ||
    access.useUsage ||
    access.syncMemory ||
    access.offerWake ||
    access.useWake ||
    access.offerSetup ||
    access.receiveSetup ||
    access.requestSignIn ||
    access.receiveSignIn ||
    access.offerPush ||
    access.usePush;
  return (
    (access.outgoing || access.receiveMoves || access.incoming !== "off" || independent) &&
    (access.projects === "all" ||
      access.projects.length > 0 ||
      (access.incoming === "off" && independent)) &&
    (!access.autoApplySetup || access.receiveSetup) &&
    (!access.sendMoves || access.outgoing) &&
    (!access.receiveMoves || access.projects === "all") &&
    (!access.movePhone || access.receiveMoves) &&
    (!access.sendCheckpoints || (access.sendMoves && access.incoming !== "off")) &&
    (!access.receiveCheckpoints || (access.receiveMoves && access.outgoing && !access.movePhone)) &&
    (!access.usePullRequests || access.outgoing) &&
    (!access.offerPullRequests ||
      (access.incoming !== "off" &&
        (access.offerPullRequests.level === "read" || access.incoming === "full") &&
        (access.projects === "all" ||
          access.projects.includes(access.offerPullRequests.projectId)))) &&
    (!access.expiresAt || Date.parse(access.expiresAt) > now)
  );
}

/** One stream per other computer. Even a revoked or expired direct decision
 * shadows an older introduction, so losing a permission cannot resurrect it. */
export function createDirectComputerLinks(options: DirectLinkOptions) {
  const { identity, now } = options;
  const verifier = new HubLinkVerifier({ now });
  const links = new Map<string, LinkState>();
  function verifiedRoutes(
    change: ComputerLinkChanged,
    version: number,
    timings?: ReadonlyMap<string, number>,
  ) {
    if (!change.access || (!change.peer.routes?.length && !options.sshRoute)) return;
    const latest = options.journal.latestAggregateEvent({
      aggregateType: routeAggregateType,
      aggregateId: change.peer.id,
    });
    const saved = latest && decodeComputerRoutesOrdered(latest.payload);
    return new PrivateComputerRoutes(
      change.peer,
      now,
      latest?.aggregateVersion ?? 0,
      saved?.linkVersion === version ? saved.order : null,
      timings,
      () => options.sshRoute?.(change.peer),
      saved?.linkVersion === version ? saved.sshBinding : undefined,
    );
  }
  const rows = options.connection
    .prepare(
      `SELECT e.aggregate_id, e.aggregate_version, e.payload_json,
       u.aggregate_version AS use_version, u.payload_json AS use_json
     FROM event_journal e
     JOIN aggregate_heads h ON h.aggregate_type=e.aggregate_type AND h.aggregate_id=e.aggregate_id
       AND h.aggregate_version=e.aggregate_version
     LEFT JOIN aggregate_heads a ON a.aggregate_type=? AND a.aggregate_id=e.aggregate_id
     LEFT JOIN event_journal u ON u.aggregate_type=a.aggregate_type AND u.aggregate_id=a.aggregate_id
       AND u.aggregate_version=a.aggregate_version WHERE e.aggregate_type=?`,
    )
    .all(useAggregateType, aggregateType) as ReadonlyArray<{
    readonly aggregate_id: string;
    readonly aggregate_version: number;
    readonly payload_json: string;
    readonly use_version: number | null;
    readonly use_json: string | null;
  }>;
  for (const row of rows) {
    const change = currentLinkChange(JSON.parse(row.payload_json));
    if (change.peer.id !== row.aggregate_id)
      throw new Error("The computer link has a different identity.");
    const use =
      row.use_json === null ? undefined : decodeComputerLinkUsed(JSON.parse(row.use_json));
    const lastUsedAt = use?.linkVersion === row.aggregate_version ? use.lastUsedAt : undefined;
    links.set(row.aggregate_id, {
      routes: verifiedRoutes(change, row.aggregate_version),
      version: row.aggregate_version,
      change,
      useVersion: row.use_version ?? 0,
      nextWriteAt: lastUsedAt ? Date.parse(lastUsedAt) + useWriteIntervalMs : 0,
      ...(lastUsedAt ? { lastUsedAt } : {}),
    });
  }

  function endpoint(includeRoutes = true): ComputerEndpoint | null {
    const status = options.listener();
    const listener = readPrivateListener(status);
    if (listener.status !== "private") return null;
    const local = identity();
    const routes = (status.addresses ?? []).flatMap(({ origin, serving }) =>
      serving === "served" && origin && origin !== listener.origin && originIsPrivate(origin)
        ? [origin]
        : [],
    );
    return {
      id: memberId(local.hostId),
      ...(includeRoutes
        ? { routes: Array.from(new Set(routes)).slice(0, MAX_COMPUTER_LINK_ALTERNATES) }
        : {}),
      name: local.displayName,
      origin: listener.origin,
      pin: listener.pinDigest,
      fingerprint: local.signing.hostKeyFingerprint,
    };
  }

  function expiresAt(link: LinkState) {
    const access = link.change.access;
    return Math.min(
      access?.expiresAt ? Date.parse(access.expiresAt) : Infinity,
      access?.inactivityDays
        ? Date.parse(link.lastUsedAt ?? link.change.changedAt) + access.inactivityDays * 86_400_000
        : Infinity,
    );
  }

  function expired(link: LinkState) {
    return expiresAt(link) <= now();
  }

  function active(id: string) {
    const link = links.get(id);
    if (!link?.change.access || expired(link)) return undefined;
    const entry = link.change;
    const local = identity();
    if (
      entry.localId !== String(local.hostId) ||
      entry.localKey !== local.signing.hostKeyFingerprint
    )
      return undefined;
    return entry;
  }

  // Persist first use immediately. A live preview can refresh every five seconds,
  // so the expiry sweep also saves the most recent observation after the burst.
  function flushUse(link: LinkState) {
    const { lastUsedAt } = link;
    if (!link.pendingUse || !lastUsedAt || now() < link.nextWriteAt) return;
    link.nextWriteAt = now() + useWriteIntervalMs;
    try {
      options.journal.append({
        aggregate: { aggregateType: useAggregateType, aggregateId: link.change.peer.id },
        expectedVersion: link.useVersion,
        events: [
          {
            eventId: randomUUID(),
            eventName: COMPUTER_LINK_USED,
            eventVersion: 1,
            actor: { kind: "system", actorId: link.change.localId },
            correlationId: randomUUID(),
            occurredAt: lastUsedAt,
            payload: { linkVersion: link.version, lastUsedAt },
          },
        ],
      });
      link.useVersion += 1;
      link.pendingUse = false;
    } catch {
      // Never repeat an already completed operation for a timestamp. Retry on
      // the next sweep interval. Restarting first can only shorten the lease.
    }
  }

  function used(id: string, record: ComputerLinkChanged) {
    const link = links.get(id);
    if (!link || active(id) !== record) return;
    const time = now();
    if (link.lastUsedAt && Date.parse(link.lastUsedAt) >= time) return;
    link.lastUsedAt = decodeUtcTimestamp(new Date(time).toISOString());
    link.pendingUse = true;
    flushUse(link);
  }
  function incoming(id: string) {
    const entry = active(id);
    return entry && incomingGrant(entry);
  }
  function inventory(
    includeRoutes = true,
    includeRouteStatus = false,
    local = false,
  ): ComputerLinkInventory {
    return {
      ...(local && options.movePhones ? { movePhones: options.movePhones() } : {}),
      endpoint: endpoint(includeRoutes),
      projects: options.projects?.() ?? [],
      links: Array.from(links, ([id, { change, version, lastUsedAt, routes }]) => ({
        peer: includeRoutes ? change.peer : singleOrigin(change.peer),
        ...(includeRoutes && includeRouteStatus && routes && active(id)
          ? { routing: routes.describe(local) }
          : {}),
        access: active(id)?.access ?? null,
        version,
        ...(lastUsedAt ? { lastUsedAt } : {}),
      })),
    };
  }

  function wakeSender() {
    for (const id of links.keys()) if (active(id)?.access?.useWake) return id;
  }

  function pushSender() {
    for (const id of links.keys()) if (active(id)?.access?.usePush) return id;
  }

  function saveOrder(
    id: string,
    linkVersion: number,
    expectedVersion: number,
    order: readonly string[] | null,
    actor: EventActor,
    sshBinding?: string,
  ) {
    options.journal.append({
      aggregate: { aggregateType: routeAggregateType, aggregateId: id },
      expectedVersion,
      events: [
        {
          eventId: randomUUID(),
          eventName: COMPUTER_ROUTES_ORDERED,
          eventVersion: 1,
          actor,
          correlationId: randomUUID(),
          occurredAt: new Date(now()).toISOString(),
          payload: { linkVersion, order, ...(sshBinding ? { sshBinding } : {}) },
        },
      ],
    });
  }
  async function change(
    command: Extract<
      ComputerLinkCommand,
      { kind: "approve" | "revoke" | "order-routes" | "ssh-route" }
    >,
    actor: EventActor,
    current: () => boolean,
  ) {
    const refuse = (message: string) => ({ status: "refused" as const, message });
    const id = command.kind === "approve" ? command.peer.id : command.id;
    const previous = links.get(id);
    if (!current() || command.expectedVersion !== (previous?.version ?? 0))
      return refuse("The link changed. Review the computers again.");
    if (command.kind === "ssh-route") {
      const routes = previous?.routes;
      const binding = command.binding ?? undefined;
      if (
        !routes ||
        !previous ||
        routes.version !== command.expectedOrderVersion ||
        !active(id) ||
        !!routes.sshBinding === !!binding
      )
        return refuse("The routes changed. Review this computer again.");
      if (binding) {
        const peer = previous.change.peer;
        const offer = options.sshRoute?.(peer);
        const valid = () =>
          current() &&
          links.get(id) === previous &&
          !!active(id) &&
          routes.version === command.expectedOrderVersion &&
          options.sshRoute?.(peer)?.binding === binding;
        if (
          !offer ||
          offer.binding !== binding ||
          !(await proveRoutes(peer, options, valid, offer)) ||
          !valid()
        )
          return refuse("Couldn’t verify this computer over SSH. Check the server and try again.");
      }
      saveOrder(id, previous.version, routes.version, routes.orderWithSsh(binding), actor, binding);
      routes.selectSsh(binding);
      return { status: "saved" as const, version: routes.version };
    }
    if (command.kind === "order-routes") {
      const routes = previous?.routes;
      if (
        !routes ||
        !active(id) ||
        routes.version !== command.expectedOrderVersion ||
        !routes.accepts(command.order)
      )
        return refuse("The verified routes changed. Review the link again.");
      // Route preferences must not renew access, reset idle expiry, or
      // invalidate a pending move that reviewed this grant.
      saveOrder(
        id,
        command.expectedVersion,
        command.expectedOrderVersion,
        command.order,
        actor,
        routes.sshBinding,
      );
      routes.ordered(command.order);
      return { status: "saved" as const, version: command.expectedOrderVersion + 1 };
    }
    const local = identity();
    let timings: ReadonlyMap<string, number> | undefined;
    let peer = command.kind === "approve" ? command.peer : previous?.change.peer;
    if (
      !peer ||
      peer.id === String(local.hostId) ||
      peer.fingerprint === local.signing.hostKeyFingerprint
    )
      return refuse("Choose a different computer.");
    if (command.kind === "approve") {
      if (
        actor.kind !== "local-user" &&
        (command.access.sendCheckpoints !== previous?.change.access?.sendCheckpoints ||
          command.access.receiveCheckpoints !== previous?.change.access?.receiveCheckpoints ||
          ((command.access.sendCheckpoints || command.access.receiveCheckpoints) &&
            (!active(id) || previous?.change.peer.pin !== peer.pin)))
      )
        return refuse("Change checkpoints from a window on this computer.");
      if (!endpoint() || !validAccess(command.access, now()))
        return refuse("Check the private listener and the selected access.");
      if (previous?.change.access && previous.change.peer.fingerprint !== peer.fingerprint)
        return refuse("The computer identity changed. Revoke the old link and pair it again.");
      const proof = await proveRoutes(peer, options, () => current() && links.get(id) === previous);
      if (!proof) return refuse("Could not verify the computer at its private address.");
      peer = proof.peer;
      timings = proof.timings;
      if (!endpoint() || !validAccess(command.access, now()))
        return refuse("Review this link again.");
      const phone = command.access.movePhone;
      if (actor.kind !== "local-user" && phone !== previous?.change.access?.movePhone)
        return refuse("Change phone confirmation on the receiving computer.");
      if (phone && !options.movePhones?.().some((device) => device.id === phone))
        return refuse("Choose a full, directly paired phone on this computer.");
      if (
        command.access.sendCheckpoints &&
        Array.from(links.keys()).some((other) => other !== id && canCheckpoint(other, "send"))
      )
        return refuse(
          "Turn off sending checkpoints to the current computer before choosing another one.",
        );
      if (command.access.useWake) {
        const selected = wakeSender();
        if (selected && selected !== id)
          return refuse(
            "Turn off routine reminders from the current computer before choosing another one.",
          );
      }
      if (command.access.usePush) {
        const selected = pushSender();
        if (selected && selected !== id)
          return refuse(
            "Turn off phone notifications via the current sender before choosing another computer.",
          );
      }
    }
    if (!current() || links.get(id) !== previous)
      return refuse("The link or your access changed. Review it again.");
    const changedAt = new Date(now()).toISOString();
    // Keep a withdrawal across reapproval and restart, even when the
    // next memory sweep never saw the revoked or expired link. Reordering
    // routes or changing an unrelated permission keeps the enrollment.
    const memoryReset =
      command.kind === "revoke" ||
      (previous &&
        (!active(id) ||
          previous.change.peer.pin !== peer.pin ||
          (previous.change.access?.syncMemory && !command.access.syncMemory)))
        ? command.expectedVersion + 1
        : previous?.change.memoryReset;
    const payload = currentLinkChange({
      ...(memoryReset === undefined ? {} : { memoryReset }),
      localId: local.hostId,
      localKey: local.signing.hostKeyFingerprint,
      peer,
      access: command.kind === "revoke" ? null : command.access,
      changedAt,
    });
    const retained =
      command.kind === "approve" && previous?.change.peer.pin === peer.pin && active(id)
        ? previous.routes?.preferenceFor(peer)
        : undefined;
    options.journal.transaction(() => {
      options.journal.append({
        aggregate: { aggregateType, aggregateId: id },
        expectedVersion: command.expectedVersion,
        events: [
          {
            eventId: randomUUID(),
            eventName: COMPUTER_LINK_CHANGED,
            eventVersion: 1,
            actor,
            correlationId: randomUUID(),
            occurredAt: changedAt,
            payload,
          },
        ],
      });
      if (retained)
        saveOrder(
          id,
          command.expectedVersion + 1,
          retained.version,
          retained.order,
          actor,
          retained.binding,
        );
    });
    links.set(id, {
      routes: verifiedRoutes(payload, command.expectedVersion + 1, timings),
      version: command.expectedVersion + 1,
      change: payload,
      useVersion: previous?.useVersion ?? 0,
      nextWriteAt: 0,
    });
    if (previous?.change.access?.offerWake)
      options.connection.prepare("DELETE FROM direct_wake_report WHERE peer_id=?").run(id);
    const withdrawal =
      previous?.change.access?.useWake &&
      previous.change.localKey === local.signing.hostKeyFingerprint &&
      previous.change.localId === String(local.hostId)
        ? withdrawReminders(options, previous.change.peer, previous.version, previous.routes)
        : undefined;
    await Promise.all([options.hold(id), withdrawal]);
    return { status: "saved" as const, version: command.expectedVersion + 1 };
  }

  async function expire(actor: EventActor) {
    for (const [id, link] of links) {
      const { version, change: record } = link;
      if (expired(link)) {
        await change(
          { kind: "revoke", id: record.peer.id, expectedVersion: version },
          actor,
          () => links.get(id)?.version === version,
        );
      } else flushUse(link);
    }
  }
  function canMoveThreads(id: string, direction: "send" | "receive") {
    const access = active(id)?.access;
    return direction === "send"
      ? access?.outgoing === true && access.sendMoves
      : access?.receiveMoves === true;
  }
  function canCheckpoint(id: string, direction: "send" | "receive") {
    const access = active(id)?.access;
    return (
      !!access &&
      canMoveThreads(id, direction) &&
      (direction === "send"
        ? access.sendCheckpoints === true && access.incoming !== "off"
        : access.receiveCheckpoints === true && access.outgoing && !access.movePhone)
    );
  }
  function signedBy(id: string, record: ComputerLinkChanged, request: MemberSignedRequest) {
    const key = request.publicKey;
    if (!key || publicKeyFingerprint(key) !== record.peer.fingerprint) return false;
    return (
      verifier.verify({
        ...request,
        recipientMemberId: record.localId,
        publicKeyFor: (sender) => (sender === id ? key : undefined),
      }).status === "verified"
    );
  }
  // Usage alone confers no thread access in either direction. Keep these
  // computers out of the generic worker and thread target list.
  function usageTargets() {
    return Array.from(links).flatMap(([id, link]) => {
      const record = active(id);
      if (!record?.access?.useUsage) return [];
      return [
        {
          member: memberFor(record.peer),
          origin: record.peer.origin,
          routes: link.routes,
          version: link.version,
          current: () => active(id) === record,
          used: () => used(id, record),
        },
      ];
    });
  }
  // Memory has its own local enrollment on both hosts. Never reuse
  // thread actions to nominate or authenticate a memory computer.
  function memoryPeer(id: string) {
    const record = active(id);
    if (!record?.access?.syncMemory) return;
    return {
      peer: record.peer,
      routes: links.get(id)?.routes,
      self: record.localId,
      memoryReset: record.memoryReset,
      current: () => active(id) === record,
      verify: (request: MemberSignedRequest) =>
        active(id) === record && signedBy(id, record, request),
      used: () => used(id, record),
    };
  }
  function authorizeUsage(request: MemberSignedRequest) {
    const id = request.header?.split(".", 2)[1];
    if (!id) return undefined;
    const record = active(id);
    if (!record?.access?.offerUsage || !signedBy(id, record, request)) return undefined;
    return () => used(id, record);
  }
  function outgoingComputers() {
    return Array.from(links, ([id, link]) => {
      const record = active(id);
      if (record?.access?.outgoing)
        return { memberId: record.peer.id, name: record.peer.name, version: link.version };
    }).filter((computer) => computer !== undefined);
  }
  const senders: HubMemberSenders & {
    readonly canMoveThreads: typeof canMoveThreads;
    readonly canCheckpoint: typeof canCheckpoint;
  } = {
    canCheckpoint,
    canMoveThreads,
    awaitingLink: (id) => !links.has(id),
    authenticate(request) {
      const id = request.header?.split(".", 2)[1];
      if (!id) return { status: "refused" };
      const record = active(id);
      const peer = incoming(id);
      if (!peer || !record || !signedBy(id, record, request)) return { status: "refused" };
      return {
        status: "member",
        selfMemberId: record.localId,
        member: peer.member,
        actingPrincipal: { kind: "peer", memberId: peer.member.memberId },
        readThreads: peerGrantReadThreadsScope(peer),
        mayDo: peerAgentsMayDo(peer),
        current: () => active(id) === record,
        used: () => used(id, record),
        threadActions: (input) => {
          if (active(id) !== record) return { status: "refused" };
          const decision = peerThreadActionAllowed({ peer, ...input });
          return decision.status === "allowed" ? { ...decision, fenced: true } : decision;
        },
      };
    },
    target(id) {
      const record = active(id);
      const routes = links.get(id)?.routes;
      return record?.access?.outgoing
        ? {
            status: "member",
            self: record.localId,
            member: memberFor(record.peer),
            ...(routes ? { routes } : {}),
            current: () => active(id) === record,
            used: () => used(id, record),
          }
        : { status: "refused", kind: "not-in-roster" };
    },
    listFullMembers() {
      return outgoingComputers().map(({ memberId, name }) => ({ memberId, name }));
    },
    threadActionsLevel(id, project) {
      const peer = incoming(id);
      return peer && peerGrantThreadActionLevel(peer, project);
    },
    threadLevelIn(id, project) {
      const peer = incoming(id);
      if (!peer) return undefined;
      const scope = peer.grant.threadActions?.projects;
      if (scope === "all") return peerGrantLevel(peer.grant);
      const match = scope?.find((item) => item === project);
      return match === undefined ? undefined : peerGrantThreadActionLevel(peer, match);
    },
  };
  function level(id: string): WorkAccess | undefined {
    const peer = incoming(id);
    return peer && peerGrantLevel(peer.grant);
  }
  return {
    senders,
    setupComputers(grant: "requestSignIn" | "receiveSignIn" | "offerSetup" | "receiveSetup") {
      return Array.from(links.keys(), (id) => active(id)).flatMap((record) =>
        record?.access?.[grant] ? [{ memberId: record.peer.id, name: record.peer.name }] : [],
      );
    },
    setupPeer(id: string) {
      const record = active(id);
      const link = links.get(id);
      if (
        !link ||
        !record?.access ||
        !(
          record.access.requestSignIn ||
          record.access.receiveSignIn ||
          record.access.offerSetup ||
          record.access.receiveSetup
        )
      )
        return;
      return {
        peer: record.peer,
        version: link.version,
        access: record.access,
        routes: link.routes,
        current: () => active(id) === record,
        verify: (request: MemberSignedRequest) =>
          active(id) === record && signedBy(id, record, request),
        used: () => used(id, record),
      };
    },
    pushSender,
    pushPeer(id: string) {
      const record = active(id);
      if (!record || !(record.access?.offerPush || record.access?.usePush)) return;
      return {
        peer: record.peer,
        routes: links.get(id)?.routes,
        offer: record.access.offerPush,
        use: record.access.usePush,
        current: () => active(id) === record,
        verify: (request: MemberSignedRequest) =>
          active(id) === record && signedBy(id, record, request),
        used: () => used(id, record),
      };
    },
    wakeSender,
    wakePeer(id: string) {
      const record = active(id);
      const link = links.get(id);
      if (!record || !link || !(record.access?.offerWake || record.access?.useWake)) return;
      const end = expiresAt(link);
      return {
        version: link.version,
        peer: record.peer,
        routes: link.routes,
        use: record.access.useWake,
        offer: record.access.offerWake,
        expiresAt: Number.isFinite(end)
          ? decodeUtcTimestamp(new Date(end).toISOString())
          : undefined,
        current: () => active(id) === record,
        verify: (request: MemberSignedRequest) =>
          active(id) === record && signedBy(id, record, request),
        used: () => used(id, record),
      };
    },
    memoryPeer,
    memoryPeerIds: () => Array.from(links.keys()).filter((id) => active(id)?.access?.syncMemory),
    memoryRevoked: ({ id, key, pin, memoryReset }: PersonMemorySyncComputer) => {
      const record = active(id);
      return (
        !record ||
        record.peer.fingerprint !== key ||
        record.peer.pin !== pin ||
        record.memoryReset !== memoryReset
      );
    },
    usageTargets,
    authorizeUsage,
    endpoint,
    inventory,
    change,
    expire,
    level,
    permissionVersion: (id: string) => links.get(id)?.version ?? 0,
    movePhone: (id: string) => active(id)?.access?.movePhone,
    moveSourceName(id: string) {
      const link = active(id);
      return link?.access?.receiveMoves ? link.peer.name : undefined;
    },
    outgoingComputers,
    outgoing: (id: string, version: number) =>
      links.get(id)?.version === version && active(id)?.access?.outgoing === true,
    has: (id: string) => links.has(id),
  };
}
export type DirectComputerLinks = ReturnType<typeof createDirectComputerLinks>;
export type SetupPeer = NonNullable<ReturnType<DirectComputerLinks["setupPeer"]>>;
export type SetupLinks = () => Pick<DirectComputerLinks, "setupPeer" | "has" | "setupComputers">;
