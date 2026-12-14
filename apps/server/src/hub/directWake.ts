import { randomBytes, randomUUID } from "node:crypto";
import { type networkInterfaces } from "node:os";
import { Schema } from "effect";
import {
  decodeDirectWakeOffer,
  decodeDirectWakeReport,
  decodeDirectWakeRequest,
  HUB_WAKE_MAX_TIMES_PER_SPOKE,
  WakeRoutineId,
  type ComputerEndpoint,
  type DirectWakeRequest,
  type DirectWakeReport,
  type HubWakeTime,
} from "@octant/contracts";
import {
  buildWakeOnLanPacket,
  classifyRemoteListenerAddress,
  normalizeHardwareAddress,
  wakeIsDue,
} from "@octant/domain";
import type { SqliteConnection } from "../persistence/sqlitePort";
import type { RemoteRouteFacts } from "../remoteRoutePolicy";
import type { DirectComputerLinks } from "./directComputerLinks";
import { listenerPinFromDigest } from "./hubCrypto";
import { HUB_LINK_HEADER, HUB_PEER_KEY_HEADER, sendHubLinkRequest } from "./hubLink";
import { readBody } from "./hubLinkRoutes";
import type { HubHostIdentity } from "./hubService";
import type { HubTransport } from "./pinnedHubTransport";
import type { WakeRoutineView } from "./spokeWakeService";
import type { WakeOnLanPort } from "./wakeOnLan";

const path = "/api/computers/wake";
const decodeRoutineId = Schema.decodeUnknownSync(WakeRoutineId);
type Peer = NonNullable<ReturnType<DirectComputerLinks["wakePeer"]>>;
type Scheduled = WakeRoutineView & {
  readonly nextDueAt: NonNullable<WakeRoutineView["nextDueAt"]>;
};
type Held = {
  readonly peer_id: string;
  readonly link_version: number;
  readonly ticket: string;
  readonly report_json: string;
  readonly last_packet_at: number | null;
};

function usableAddress(mac: string) {
  return mac !== "00:00:00:00:00:00" && !(Number.parseInt(mac.slice(0, 2), 16) & 1);
}

export function servedWakeAddress(
  origins: readonly string[],
  interfaces: ReturnType<typeof networkInterfaces>,
) {
  for (const origin of origins) {
    const address = new URL(origin).hostname.replace(/^\[|\]$/g, "");
    if (classifyRemoteListenerAddress(address) !== "lan-private") continue;
    for (const group of Object.values(interfaces)) {
      const nic = group?.find((item) => !item.internal && item.address === address);
      const mac = nic && normalizeHardwareAddress(nic.mac);
      if (mac && usableAddress(mac)) return mac;
    }
  }
}

type Delivery = {
  readonly transport: HubTransport;
  readonly identity: () => HubHostIdentity;
  readonly now: () => number;
};

async function deliver(
  options: Delivery,
  peer: { readonly peer: ComputerEndpoint; readonly current: () => boolean },
  message: DirectWakeRequest,
) {
  if (!peer.current()) return;
  const { signing, hostId } = options.identity();
  const answer = await sendHubLinkRequest({
    transport: options.transport,
    target: {
      origin: peer.peer.origin,
      pin: listenerPinFromDigest(peer.peer.pin),
      ...(peer.peer.routes ? { routes: peer.peer.routes } : {}),
      current: peer.current,
    },
    senderMemberId: hostId,
    recipientMemberId: peer.peer.id,
    signHostPayload: signing.signHostPayload,
    method: "POST",
    path,
    headers: { [HUB_PEER_KEY_HEADER]: signing.hostPublicKey },
    body: JSON.stringify(message),
    now: options.now(),
    ...(message.kind === "withdraw" ? { timeoutMs: 1200 } : {}),
    maxResponseBytes: 1024,
  });
  if (answer.status === "answered" && peer.current()) return answer.response;
}

// A local revocation is already durable. A sleeping sender cannot acknowledge
// it, so this notice carries only the obsolete grant version and never blocks access changes.
export async function withdrawReminders(
  options: Delivery,
  peer: ComputerEndpoint,
  ownerVersion: number,
) {
  await deliver(options, { peer, current: () => true }, { kind: "withdraw", ownerVersion }).catch(
    () => undefined,
  );
}

export function createDirectWake(
  options: Delivery & {
    readonly links: Pick<DirectComputerLinks, "wakePeer" | "wakeSender">;
    readonly connection: SqliteConnection;
    readonly routines: () => ReadonlyArray<WakeRoutineView>;
    readonly scheduler: { readonly poke: () => void };
    readonly wakeOnLan: WakeOnLanPort;
    readonly hardwareAddress: () => string | undefined;
  },
) {
  const { links, connection, now } = options;
  const tickets = new Map<
    string,
    {
      readonly ticket: string;
      readonly version: number;
      readonly ownerVersion: number;
      readonly until: number;
    }
  >();
  let announced:
    | {
        readonly ownerVersion: number;
        readonly senderVersion: number;
        readonly expiresAt: string | undefined;
        readonly peer: string;
        readonly names: ReadonlyMap<string, HubWakeTime>;
      }
    | undefined;
  let sent: string | undefined;
  let nextCheck = 0;
  const nudged = new Map<string, string>();
  let reporting = false;
  let ticking = false;

  const send = (peer: Peer, message: DirectWakeRequest) => deliver(options, peer, message);

  // Only the routine owner knows what an id means. A restart replaces the
  // mapping and sends the next occurrences again, including withdrawals.
  async function report() {
    if (reporting) return;
    reporting = true;
    try {
      const id = links.wakeSender();
      const owner = id && links.wakePeer(id);
      if (!owner || !owner.use) {
        announced = undefined;
        sent = undefined;
        return;
      }
      const upcoming = options
        .routines()
        .filter((r): r is Scheduled => r.enabled && r.nextDueAt !== null)
        .sort(
          (a, b) => Date.parse(a.nextDueAt) - Date.parse(b.nextDueAt) || a.id.localeCompare(b.id),
        )
        .slice(0, HUB_WAKE_MAX_TIMES_PER_SPOKE);
      const address = owner.use === "lan" ? options.hardwareAddress() : undefined;
      const signature = JSON.stringify([
        id,
        owner.version,
        address,
        upcoming.map((r) => [r.id, r.nextDueAt]),
      ]);
      const unchanged = sent === signature;
      if (unchanged && (now() < nextCheck || !upcoming.length)) return;
      // A missing reply can mean the changed report was installed. If the
      // schedule changes back, it still needs to replace that report.
      if (!unchanged) sent = undefined;
      const probe = await send(owner, { kind: "check", ownerVersion: owner.version });
      if (!probe?.ok) return;
      const offer = decodeDirectWakeOffer(await probe.json());
      if (!owner.current()) return;
      nextCheck = now() + 5 * 60_000;
      if (
        unchanged &&
        announced?.senderVersion === offer.version &&
        announced.expiresAt === owner.expiresAt
      )
        return;
      sent = undefined;
      const names = new Map<string, HubWakeTime>();
      for (const routine of upcoming) {
        const routineId = decodeRoutineId(randomBytes(18).toString("base64url"));
        names.set(routine.id, { routineId, nextAt: routine.nextDueAt });
      }
      announced = {
        ownerVersion: owner.version,
        senderVersion: offer.version,
        expiresAt: owner.expiresAt,
        peer: owner.peer.id,
        names,
      };
      for (const [key, time] of nudged) if (names.get(key)?.nextAt !== time) nudged.delete(key);
      const accepted = await send(owner, {
        kind: "report",
        ticket: offer.ticket,
        report: {
          ownerVersion: owner.version,
          times: [...names.values()],
          ...(address && offer.mode === "lan" && names.size ? { hardwareAddress: address } : {}),
          ...(owner.expiresAt ? { expiresAt: owner.expiresAt } : {}),
        },
      });
      if (accepted?.status === 204 && owner.current()) {
        sent = signature;
        if (names.size && !unchanged) owner.used();
      }
    } finally {
      reporting = false;
    }
  }

  function receive(peer: Peer, message: DirectWakeRequest) {
    const id = peer.peer.id;
    const result = (status: number) =>
      new Response(null, { status, headers: { "cache-control": "no-store" } });
    if (message.kind === "nudge") {
      const mapping = announced;
      if (
        !peer.use ||
        mapping?.peer !== id ||
        peer.version !== message.ownerVersion ||
        mapping.ownerVersion !== peer.version ||
        mapping.senderVersion !== message.senderVersion
      )
        return result(403);
      const at = Date.parse(message.occurrenceAt);
      if (at > now() + 120_000) return result(425);
      if (!wakeIsDue({ occurrenceAtMs: at, nowMs: now(), leadMs: 120_000, staleAfterMs: 600_000 }))
        return result(409);
      const due = options.routines().find((r) => {
        const known = mapping.names.get(r.id);
        return (
          r.enabled &&
          r.nextDueAt === message.occurrenceAt &&
          known?.routineId === message.routineId &&
          known.nextAt === r.nextDueAt
        );
      });
      if (!due) return result(409);
      if (nudged.get(due.id) === message.occurrenceAt) return result(204);
      // A reminder has no run authority. The local scheduler still checks
      // the due time, missed-run policy and permissions on its own clock.
      options.scheduler.poke();
      nudged.set(due.id, message.occurrenceAt);
      peer.used();
      return result(204);
    }
    if (!peer.offer) return result(403);
    if (message.kind === "withdraw") {
      const pending = tickets.get(id);
      if (pending && pending.ownerVersion <= message.ownerVersion) tickets.delete(id);
      connection
        .prepare(
          "DELETE FROM direct_wake_report WHERE peer_id=? AND json_extract(report_json,'$.ownerVersion')<=?",
        )
        .run(id, message.ownerVersion);
      return result(204);
    }
    if (message.kind === "check") {
      const ticket = randomUUID();
      tickets.set(id, {
        ticket,
        version: peer.version,
        ownerVersion: message.ownerVersion,
        until: now() + 30_000,
      });
      return Response.json(
        { ticket, version: peer.version, mode: peer.offer },
        { headers: { "cache-control": "no-store" } },
      );
    }
    const pending = tickets.get(id);
    if (
      pending?.ticket !== message.ticket ||
      pending.version !== peer.version ||
      pending.ownerVersion !== message.report.ownerVersion ||
      pending.until <= now()
    )
      return result(409);
    tickets.delete(id);
    const { report } = message;
    if (report.hardwareAddress && (peer.offer !== "lan" || !usableAddress(report.hardwareAddress)))
      return result(403);
    if (report.times.length) {
      connection
        .prepare(`INSERT INTO direct_wake_report (peer_id,link_version,ticket,report_json) VALUES(?,?,?,?)
        ON CONFLICT(peer_id) DO UPDATE SET link_version=excluded.link_version,ticket=excluded.ticket,report_json=excluded.report_json`)
        .run(id, peer.version, message.ticket, JSON.stringify(report));
      peer.used();
    } else connection.prepare("DELETE FROM direct_wake_report WHERE peer_id=?").run(id);
    return result(204);
  }

  async function route(request: Request, facts?: RemoteRouteFacts) {
    const url = new URL(request.url);
    if (url.pathname !== path) return;
    if (request.method !== "POST" || url.search) return new Response(null, { status: 405 });
    if (
      facts?.relayed ||
      (facts?.sourceClass !== "lan-private" && facts?.sourceClass !== "tailscale")
    )
      return new Response(null, { status: 403 });
    const header = request.headers.get(HUB_LINK_HEADER);
    const id = header?.split(".", 2)[1];
    const peer = id && links.wakePeer(id);
    if (!peer) return new Response(null, { status: 403 });
    const body = await readBody(request, 32768);
    if (body === undefined) return new Response(null, { status: 413 });
    if (
      !peer.verify({
        header,
        publicKey: request.headers.get(HUB_PEER_KEY_HEADER),
        method: "POST",
        path,
        body,
      })
    )
      return new Response(null, { status: 403 });
    let decoded: DirectWakeRequest;
    try {
      decoded = decodeDirectWakeRequest(JSON.parse(body));
    } catch {
      return new Response(null, { status: 400 });
    }
    return receive(peer, decoded);
  }

  // A replacement report can arrive while the socket is open. Only the
  // original ticket can consume occurrences from the original report.
  async function wake(row: Held) {
    const { peer_id: id, ticket } = row;
    const remove = () =>
      connection
        .prepare("DELETE FROM direct_wake_report WHERE peer_id=? AND ticket=?")
        .run(id, ticket);
    const peer = links.wakePeer(id);
    if (!peer?.offer || peer.version !== row.link_version) {
      remove();
      return;
    }
    let report: DirectWakeReport;
    try {
      report = decodeDirectWakeReport(JSON.parse(row.report_json));
    } catch {
      remove();
      return;
    }
    const start = now();
    if (report.expiresAt && Date.parse(report.expiresAt) <= start) {
      remove();
      return;
    }
    const times = report.times.filter((t) => Date.parse(t.nextAt) >= start - 600_000);
    const due = times.find((t) => Date.parse(t.nextAt) <= start + 120_000);
    if (!times.length) {
      remove();
      return;
    }
    if (!due) return;
    const current = () =>
      peer.current() &&
      (!report.expiresAt || Date.parse(report.expiresAt) > now()) &&
      Boolean(
        connection
          .prepare("SELECT 1 FROM direct_wake_report WHERE peer_id=? AND ticket=?")
          .get(id, ticket),
      );
    const at = Date.parse(due.nextAt);
    if (
      peer.offer === "lan" &&
      report.hardwareAddress &&
      (row.last_packet_at === null || row.last_packet_at < at - 120_000)
    ) {
      const packet = buildWakeOnLanPacket(report.hardwareAddress);
      if (packet) {
        connection
          .prepare("UPDATE direct_wake_report SET last_packet_at=? WHERE peer_id=? AND ticket=?")
          .run(start, id, ticket);
        await options.wakeOnLan.broadcast(packet);
      }
    }
    if (!current()) return;
    const response = await send(
      { ...peer, current },
      {
        kind: "nudge",
        routineId: due.routineId,
        occurrenceAt: due.nextAt,
        ownerVersion: report.ownerVersion,
        senderVersion: peer.version,
      },
    );
    if (
      !current() ||
      ((!response || response.status === 425 || response.status >= 500) && now() < at)
    )
      return;
    if (response?.status === 204) peer.used();
    const remaining = times.filter((t) => t.nextAt !== due.nextAt);
    if (!remaining.length) remove();
    else
      connection
        .prepare("UPDATE direct_wake_report SET report_json=? WHERE peer_id=? AND ticket=?")
        .run(JSON.stringify({ ...report, times: remaining }), id, ticket);
  }
  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      for (const [id, offer] of tickets) if (offer.until <= now()) tickets.delete(id);
      const rows = connection.prepare("SELECT * FROM direct_wake_report").all() as readonly Held[];
      await Promise.allSettled(rows.map(wake));
    } finally {
      ticking = false;
    }
  }
  return { report, tick, route };
}
