import { randomUUID } from "node:crypto";
import {
  THREAD_RETENTION_EVENT_NAMES,
  decodeProjectId,
  decodeComputerLinkCommand,
  decodeEventActor,
  decodeMentionableThreadId,
  decodeUtcTimestamp,
  decodeProviderInstanceId,
  type RosterMember,
} from "@octant/contracts";
import {
  PERSON_MEMORY_SYNC_AGGREGATE,
  PERSON_MEMORY_SYNC_PATH,
  decodePersonMemoryCommand,
  type PersonMemorySyncView,
} from "@octant/contracts/person-memory";
import { hubRosterSigningPayload } from "@octant/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PersonMemoryStore } from "../personMemory/personMemoryStore";
import { HubTestNetwork, startHubTestHost, type HubTestHost } from "./hubHost.test-support";
import { createRosterSigningKeyStore } from "./rosterSigningKey";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const project = decodeProjectId("aaaaaaaa-0000-4000-8000-000000000001");
const provider = decodeProviderInstanceId("bbbbbbbb-0000-4000-8000-000000000001");
const privateTitle = "Local source title";
const preference = "I prefer CSV files.";
const outputFormat = "Use tables for comparisons.";

function learn(store: PersonMemoryStore, content: string, fromProject = false): string {
  const threadId = decodeMentionableThreadId(randomUUID());
  expect(
    store.saveFromOpenThread({
      source: {
        mode: "chat",
        threadId,
        title: privateTitle,
        providerInstanceId: provider,
        ...(fromProject ? { projectId: project } : {}),
      },
      kind: "preference",
      content,
    }),
  ).toEqual({ status: "saved", created: true });
  return threadId;
}

function block(store: PersonMemoryStore, cutOff = "2099-01-01T00:00:00.000Z"): string | undefined {
  return store.blockFor({ mode: "chat", threadId: randomUUID(), cutOff });
}

function sync(store: PersonMemoryStore): PersonMemorySyncView {
  const view = store.view().sync;
  if (view === undefined) throw new Error("expected memory sync settings");
  return view;
}

function setRole(
  store: PersonMemoryStore,
  role: PersonMemorySyncView["role"],
  computers: string[] = [],
): void {
  expect(
    store.change(
      decodePersonMemoryCommand({ kind: "configure-person-memory-sync", role, computers }),
    ).kind,
  ).toBe("person-memory");
}

function journalText(host: HubTestHost): string {
  return JSON.stringify(host.connection.prepare("SELECT payload_json FROM event_journal").all());
}

async function join(hub: HubTestHost, spoke: HubTestHost): Promise<void> {
  const minted = hub.hub.mintJoinCode({ owner: false });
  if (minted.status !== "minted") throw new Error(minted.status);
  const started = await spoke.spoke.startJoin({ code: minted.code });
  if (started.status !== "awaiting-approval") throw new Error(started.status);
  const [pending] = hub.administration.listPendingPairings();
  if (pending === undefined) throw new Error("expected pending pairing");
  hub.administration.approvePairing({ ticketId: pending.ticketId });
  const finished = await spoke.spoke.finishJoin({ kind: "local-window" });
  if (finished.status !== "joined") throw new Error(finished.status);
}

async function pair() {
  const network = new HubTestNetwork();
  const a = await startHubTestHost({ name: "Desktop", address: "100.64.2.1", network, cleanups });
  const b = await startHubTestHost({ name: "Laptop", address: "100.64.2.2", network, cleanups });
  a.hub.enable({ kind: "local-window" });
  await join(a, b);
  const primary = a.startPersonMemory();
  const replica = b.startPersonMemory();
  const [laptop] = sync(primary.store).availableComputers;
  const [desktop] = sync(replica.store).availableComputers;
  if (laptop === undefined || desktop === undefined)
    throw new Error("expected regular paired computers");
  return { network, a, b, primary, replica, laptop, desktop };
}

async function memoryLink(
  local: HubTestHost,
  remote: HubTestHost,
  mode: "allow" | "threads" | "revoke" = "allow",
) {
  const peer = remote.direct.endpoint();
  const expectedVersion =
    local.direct.inventory().links.find((link) => String(link.peer.id) === remote.hostId)
      ?.version ?? 0;
  const command = decodeComputerLinkCommand(
    mode === "revoke"
      ? { kind: "revoke", id: remote.hostId, expectedVersion }
      : {
          kind: "approve",
          peer,
          expectedVersion,
          access: {
            incoming: mode === "threads" ? "view" : "off",
            outgoing: mode === "threads",
            projects: mode === "threads" ? "all" : [],
            sendMoves: false,
            receiveMoves: false,
            ...(mode === "allow" ? { syncMemory: true } : {}),
          },
        },
  );
  if (command.kind !== "approve" && command.kind !== "revoke")
    throw new Error("Expected a link decision.");
  expect(
    await local.direct.change(
      command,
      decodeEventActor({ kind: "local-user", actorId: randomUUID() }),
      () => true,
    ),
  ).toMatchObject({ status: "saved" });
}

describe("personal memory on independent computers", () => {
  it("requires separate enrollment on both ends of a memory-only link, replays an offline deletion and renews no revoked enrollment", async () => {
    const network = new HubTestNetwork();
    const a = await startHubTestHost({
      name: "Desktop",
      address: "100.64.2.1",
      lanAddresses: ["192.168.2.1"],
      network,
      cleanups,
    });
    const b = await startHubTestHost({ name: "Laptop", address: "100.64.2.2", network, cleanups });
    const primary = a.startPersonMemory().store;
    const replica = b.startPersonMemory().store;
    learn(primary, preference);
    await memoryLink(a, b, "threads");
    await memoryLink(b, a, "threads");
    expect(sync(replica).availableComputers).toEqual([]);
    await memoryLink(b, a);
    setRole(replica, "replica", [a.hostId]);
    await replica.synchronization.tick();
    expect(block(replica)).toBeUndefined();
    await memoryLink(a, b);
    await replica.synchronization.tick();
    expect(sync(replica)).toMatchObject({ pending: true, entries: [] });
    expect(a.direct.inventory().links[0]).not.toHaveProperty("lastUsedAt");
    setRole(primary, "primary", [b.hostId]);
    network.stop(a.address);
    await replica.synchronization.tick();
    expect(block(replica)).toContain(preference);
    for (const host of [a, b]) {
      expect(host.reopenLinks().inventory().links[0]).toHaveProperty("lastUsedAt");
      expect(host.direct.senders.listFullMembers()).toEqual([]);
    }
    const [entry] = sync(replica).entries;
    if (!entry) throw new Error("Expected the enrolled memory.");
    network.stop("192.168.2.1");
    replica.change(
      decodePersonMemoryCommand({ kind: "delete-person-memory-entry", entryId: entry.id }),
    );
    setRole(replica, "off");
    for (let i = 0; i < 2; i++) {
      const replay = b.startPersonMemory().store;
      await replay.synchronization.tick();
      expect(sync(replay)).toMatchObject({ role: "off", pendingErasure: true });
    }
    const enrolled = b.startPersonMemory().store;
    network.start(a.address);
    setRole(enrolled, "replica", [a.hostId]);
    await enrolled.synchronization.tick();
    expect(sync(enrolled).pendingErasure).toBe(false);
    expect(block(primary)).toBeUndefined();
    learn(primary, outputFormat);
    await enrolled.synchronization.tick();
    expect(block(enrolled)).toContain(outputFormat);
    await memoryLink(b, a, "revoke");
    expect(block(enrolled)).toBeUndefined();
    await memoryLink(b, a);
    const restarted = b.startPersonMemory().store;
    await restarted.synchronization.tick();
    expect(sync(restarted)).toMatchObject({ role: "off", entries: [] });
    expect(journalText(b)).not.toContain(outputFormat);
  });

  it("drops an in-flight reply when the direct grant changes and never falls through to an older membership", async () => {
    const network = new HubTestNetwork();
    const a = await startHubTestHost({ name: "Desktop", address: "100.64.2.1", network, cleanups });
    let afterReply: (() => Promise<void>) | undefined;
    const b = await startHubTestHost({
      name: "Laptop",
      address: "100.64.2.2",
      network,
      cleanups,
      directTransport: (transport) => (target) => async (url, init) => {
        const reply = await transport(target)(url, init);
        if (new URL(url).pathname === PERSON_MEMORY_SYNC_PATH) await afterReply?.();
        return reply;
      },
    });
    a.hub.enable({ kind: "local-window" });
    await join(a, b);
    const primary = a.startPersonMemory().store;
    const replica = b.startPersonMemory().store;
    learn(primary, preference);
    setRole(primary, "primary", [b.hostId]);
    setRole(replica, "replica", [a.hostId]);
    await memoryLink(a, b);
    await memoryLink(b, a);
    expect(sync(replica).availableComputers).toHaveLength(1);
    afterReply = () => memoryLink(b, a, "revoke");
    await replica.synchronization.tick();
    expect(journalText(b)).not.toContain(preference);
    expect(sync(replica).availableComputers).toEqual([]);
    expect(a.requests.filter((request) => request.includes(PERSON_MEMORY_SYNC_PATH))).toHaveLength(
      1,
    );
    await replica.synchronization.tick();
    expect(a.requests.filter((request) => request.includes(PERSON_MEMORY_SYNC_PATH))).toHaveLength(
      1,
    );
  });
});

describe("person memory between paired computers", () => {
  it("shares eligible notes only after enrollment on both computers", async () => {
    const { a, b, primary, replica, laptop, desktop } = await pair();
    learn(primary.store, preference);
    learn(primary.store, "A note about ~/.ssh/custom-identity.");
    learn(primary.store, "password: sample-person-memory-secret");
    expect(sync(primary.store).role).toBe("off");
    expect(sync(replica.store).role).toBe("off");
    setRole(primary.store, "primary");
    await replica.store.synchronization.tick();
    expect(a.requests.filter((request) => request.includes(PERSON_MEMORY_SYNC_PATH))).toEqual([]);
    setRole(replica.store, "replica", [desktop.id]);
    await replica.store.synchronization.tick();
    expect(sync(replica.store)).toMatchObject({ pending: true, entries: [] });
    expect(block(replica.store)).toBeUndefined();
    expect(a.requests).toContain(`POST ${PERSON_MEMORY_SYNC_PATH}`);

    setRole(primary.store, "primary", [laptop.id]);
    await replica.store.synchronization.tick();
    expect(sync(replica.store).entries).toEqual([
      expect.objectContaining({ content: preference, computers: ["Desktop"] }),
    ]);
    expect(block(replica.store)).toContain(preference);
    expect(block(replica.store, "2000-01-01T00:00:00.000Z")).toBeUndefined();
    expect(journalText(b)).not.toContain("custom-identity");
    expect(journalText(b)).not.toContain("sample-person-memory-secret");
    expect(journalText(b)).not.toContain(privateTitle);
    expect(journalText(b)).not.toContain(provider);
    await replica.store.synchronization.tick();
    expect(sync(primary.store).unconfirmedComputers).toEqual([]);

    setRole(primary.store, "primary", []);
    await replica.store.synchronization.tick();
    expect(sync(replica.store).role).toBe("off");
    expect(journalText(b)).not.toContain(preference);
    expect(block(replica.store)).toBeUndefined();
  });

  it("replays offline erasure before accepting new text and never restores a stale upload", async () => {
    const { network, a, b, primary, replica, laptop, desktop } = await pair();
    learn(primary.store, preference);
    setRole(primary.store, "primary", [laptop.id]);
    setRole(replica.store, "replica", [desktop.id]);
    await replica.store.synchronization.tick();
    const [entry] = sync(replica.store).entries;
    if (entry === undefined) throw new Error("expected an applied memory");
    const owner = replica.network.computers().find(({ id }) => id === desktop.id);
    if (owner === undefined) throw new Error("expected live owner pin");
    const before = await replica.network.request(
      owner,
      { kind: "pull", revision: 0, pending: { deleted: [] } },
      new AbortController().signal,
    );
    if (before === undefined || before === "revoked" || before.snapshot === undefined)
      throw new Error("expected a snapshot");

    network.split(a.address, b.address);
    expect(
      replica.store.change(
        decodePersonMemoryCommand({ kind: "delete-person-memory-entry", entryId: entry.id }),
      ).kind,
    ).toBe("person-memory");
    learn(replica.store, "An unpublished note during the disconnect.");
    expect(sync(replica.store).pendingErasure).toBe(true);
    expect(journalText(b)).not.toContain(preference);
    expect(journalText(a)).toContain(preference);
    const restarted = b.startPersonMemory();
    await restarted.store.synchronization.tick();
    expect(sync(restarted.store)).toMatchObject({
      pending: true,
      pendingErasure: true,
      entries: [],
    });
    network.heal(a.address, b.address);
    await restarted.store.synchronization.tick();
    expect(sync(primary.store).pendingComputers).toEqual(["Laptop"]);
    expect(sync(primary.store).entries).toEqual([]);
    expect(journalText(a)).not.toContain(preference);
    expect(journalText(b)).not.toContain("An unpublished note");
    await restarted.store.synchronization.tick();
    expect(sync(primary.store).pendingComputers).toEqual([]);
    expect(sync(restarted.store).pendingErasure).toBe(false);
    const stale = await restarted.network.request(
      owner,
      {
        kind: "push",
        generation: before.snapshot.generation,
        revision: before.snapshot.revision,
        contributions: [
          {
            id: entry.id,
            kind: "preference",
            content: preference,
            edited: false,
            sources: [
              { source: "a".repeat(64), learnedAt: decodeUtcTimestamp("2026-11-01T09:00:00.000Z") },
            ],
          },
        ],
      },
      new AbortController().signal,
    );
    expect(stale).toMatchObject({ accepted: false });
    expect(block(primary.store)).toBeUndefined();
    expect(
      a.journal.replayAggregateType({
        aggregateType: PERSON_MEMORY_SYNC_AGGREGATE,
        afterSequence: 0,
        limit: 10,
      }),
    ).toHaveLength(1);
  });

  it("combines equal learning, rejects competing edits, and resets memory across a disconnect", async () => {
    const { network, a, b, primary, replica, laptop, desktop } = await pair();
    learn(primary.store, preference);
    learn(replica.store, "i prefer CSV files");
    setRole(primary.store, "primary", [laptop.id]);
    setRole(replica.store, "replica", [desktop.id]);
    await replica.store.synchronization.tick();
    const [same] = sync(replica.store).entries;
    if (same === undefined) throw new Error("expected the shared entry");
    expect(sync(replica.store).entries).toHaveLength(1);
    expect(same.computers).toEqual(["Desktop", "This computer"]);
    const edit = (content: string) =>
      decodePersonMemoryCommand({
        kind: "edit-person-memory-entry",
        entryId: same.id,
        content,
        syncRevision: same.revision,
      });
    const first = edit("I prefer parquet files.");
    const second = edit("I prefer plain text.");
    if (first.kind !== "edit-person-memory-entry" || second.kind !== "edit-person-memory-entry")
      throw new Error("expected edit commands");
    expect((await primary.store.editSharedEntry(first)).kind).toBe("person-memory");
    expect(await replica.store.editSharedEntry(second)).toMatchObject({ reason: "stale-version" });
    expect(sync(replica.store).entries[0]?.content).toBe("I prefer parquet files.");
    expect(journalText(a)).not.toContain(preference);
    expect(journalText(b)).not.toContain("i prefer CSV files");
    network.split(a.address, b.address);
    primary.store.change(
      decodePersonMemoryCommand({ kind: "forget-person-memory", confirmed: true }),
    );
    expect(sync(primary.store).pendingComputers).toEqual(["Laptop"]);
    expect(block(replica.store)).toContain("parquet");
    network.heal(a.address, b.address);
    await replica.store.synchronization.tick();
    expect(block(replica.store)).toBeUndefined();
    expect(journalText(b)).not.toContain("parquet");
    expect(journalText(b)).not.toContain("i prefer CSV files");
    await replica.store.synchronization.tick();
    expect(sync(primary.store).pendingComputers).toEqual([]);
  });

  it("withdraws the sources of kept-out, no-trace and purged threads from the shared set", async () => {
    const { network, a, b, primary, replica, laptop, desktop } = await pair();
    const purged = learn(primary.store, preference);
    learn(replica.store, outputFormat, true);
    const noTrace = learn(replica.store, "Use ISO dates.");
    setRole(primary.store, "primary", [laptop.id]);
    setRole(replica.store, "replica", [desktop.id]);
    await replica.store.synchronization.tick();
    expect(sync(primary.store).entries).toHaveLength(3);

    network.split(a.address, b.address);
    replica.store.change(
      decodePersonMemoryCommand({
        kind: "set-thread-leaves-no-trace",
        mode: "chat",
        threadId: noTrace,
        leavesNoTrace: true,
      }),
    );
    const view = replica.store.view();
    replica.store.change(
      decodePersonMemoryCommand({
        kind: "change-person-memory-settings",
        expectedVersion: view.version,
        settings: { ...view.settings, excludedProjectIds: [project] },
      }),
    );
    expect(block(replica.store)).not.toContain(outputFormat);
    expect(journalText(b)).not.toContain("Use ISO dates.");
    expect(sync(replica.store).pendingErasure).toBe(true);
    const now = new Date().toISOString();
    a.journal.append({
      aggregate: { aggregateType: "thread-retention", aggregateId: randomUUID() },
      expectedVersion: 0,
      events: [
        {
          eventId: randomUUID(),
          eventName: THREAD_RETENTION_EVENT_NAMES.threadPurged,
          eventVersion: 1,
          correlationId: randomUUID(),
          actor: { kind: "local-user", actorId: a.hostId },
          occurredAt: now,
          payload: { kind: "thread-purged", mode: "chat", threadId: purged, purgedAt: now },
        },
      ],
    });
    expect(journalText(a)).not.toContain(preference);
    network.heal(a.address, b.address);
    await replica.store.synchronization.tick();
    expect(sync(primary.store).entries).toEqual([]);
    expect(sync(replica.store).entries).toEqual([]);
    expect(journalText(a)).not.toContain(outputFormat);
    expect(journalText(b)).not.toContain(preference);
    expect(sync(replica.store).pendingErasure).toBe(false);
  });

  it("keeps an offline erasure queued across turning sync off and rejoining", async () => {
    const { network, a, b, primary, replica, laptop, desktop } = await pair();
    learn(primary.store, preference);
    setRole(primary.store, "primary", [laptop.id]);
    setRole(replica.store, "replica", [desktop.id]);
    await replica.store.synchronization.tick();
    const [entry] = sync(replica.store).entries;
    if (entry === undefined) throw new Error("expected applied memory");
    network.split(a.address, b.address);
    replica.store.change(
      decodePersonMemoryCommand({ kind: "delete-person-memory-entry", entryId: entry.id }),
    );
    setRole(replica.store, "off");
    const restarted = b.startPersonMemory().store;
    expect(sync(restarted)).toMatchObject({ role: "off", pendingErasure: true, entries: [] });
    await restarted.synchronization.tick();
    expect(sync(restarted).pendingErasure).toBe(true);
    network.heal(a.address, b.address);
    await restarted.synchronization.tick();
    expect(block(primary.store)).toContain(preference);
    setRole(restarted, "replica", [desktop.id]);
    await restarted.synchronization.tick();
    expect(block(primary.store)).toBeUndefined();
    expect(journalText(b)).not.toContain(preference);
  });

  it("keeps a queued erasure while an earlier signed roster is unavailable", async () => {
    const { a, primary, laptop } = await pair();
    setRole(primary.store, "replica", [laptop.id]);
    primary.store.change(
      decodePersonMemoryCommand({ kind: "forget-person-memory", confirmed: true }),
    );
    setRole(primary.store, "off");
    const status = vi.spyOn(a.hub, "status").mockReturnValue({ enabled: true, alerts: [] });
    const restarted = a.startPersonMemory().store;
    await restarted.synchronization.tick();
    expect(sync(restarted)).toMatchObject({
      role: "off",
      availableComputers: [],
      pendingErasure: true,
    });
    status.mockRestore();
    expect(sync(restarted)).toMatchObject({ availableComputers: [laptop], pendingErasure: true });
  });

  it("retires a queued erasure while sync is off after the pairing is revoked", async () => {
    const { a, b, replica, desktop } = await pair();
    setRole(replica.store, "replica", [desktop.id]);
    replica.store.change(
      decodePersonMemoryCommand({ kind: "forget-person-memory", confirmed: true }),
    );
    setRole(replica.store, "off");
    learn(replica.store, outputFormat);
    expect(sync(replica.store).pendingErasure).toBe(true);

    expect(
      await a.hub.removeMember({ memberId: b.hostId }, { kind: "local-window" }),
    ).toMatchObject({ status: "removed" });
    await replica.store.synchronization.tick();
    expect(a.requests).not.toContain(`POST ${PERSON_MEMORY_SYNC_PATH}`);

    const restarted = b.startPersonMemory().store;
    expect(sync(restarted)).toMatchObject({ role: "off", pendingErasure: false });
    expect(restarted.view().entries).toEqual([expect.objectContaining({ content: outputFormat })]);
    setRole(restarted, "primary");
  });

  it("keeps a queued erasure when its computer loses its address and retires it when the pin changes", async () => {
    const { a, b, replica, desktop } = await pair();
    setRole(replica.store, "replica", [desktop.id]);
    replica.store.change(
      decodePersonMemoryCommand({ kind: "forget-person-memory", confirmed: true }),
    );
    setRole(replica.store, "off");
    const signer = createRosterSigningKeyStore(a.directory).signer();
    const updateDesktop = (change: Partial<RosterMember>) => {
      const held = b.spoke.status();
      if (held.membership !== "member") throw new Error("expected a paired computer");
      const roster = {
        ...held.roster.roster,
        sequence: held.roster.roster.sequence + 1,
        members: held.roster.roster.members.map((member) =>
          String(member.memberId) === desktop.id ? { ...member, ...change } : member,
        ),
      };
      expect(
        b.spoke.receiveRoster({
          roster,
          signedBy: held.roster.signedBy,
          signature: signer.sign(hubRosterSigningPayload(roster)),
        }),
      ).toMatchObject({ status: "accepted" });
    };

    updateDesktop({ addresses: [], privateNames: [] });
    await replica.store.synchronization.tick();
    expect(sync(replica.store)).toMatchObject({ availableComputers: [], pendingErasure: true });

    updateDesktop({ listenerPin: "a".repeat(64), addresses: [a.address] });
    await replica.store.synchronization.tick();
    expect(sync(replica.store)).toMatchObject({ role: "off", pendingErasure: false });

    setRole(replica.store, "replica", [desktop.id]);
    replica.store.change(
      decodePersonMemoryCommand({ kind: "forget-person-memory", confirmed: true }),
    );
    setRole(replica.store, "off");
    expect(sync(replica.store).pendingErasure).toBe(true);
    await memoryLink(b, a);
    await replica.store.synchronization.tick();
    expect(sync(replica.store)).toMatchObject({ role: "off", pendingErasure: false });
    expect(a.requests).not.toContain(`POST ${PERSON_MEMORY_SYNC_PATH}`);
  });

  it("lets a replica enroll with a replacement computer without transferring the queued erasure", async () => {
    const { network, a, b, primary, replica, laptop, desktop } = await pair();
    learn(primary.store, preference);
    setRole(primary.store, "primary", [laptop.id]);
    setRole(replica.store, "replica", [desktop.id]);
    replica.store.change(
      decodePersonMemoryCommand({ kind: "forget-person-memory", confirmed: true }),
    );
    setRole(replica.store, "off");
    const restarted = b.startPersonMemory().store;
    expect(sync(restarted)).toMatchObject({ role: "off", pendingErasure: true });

    expect(
      await a.hub.removeMember({ memberId: b.hostId }, { kind: "local-window" }),
    ).toMatchObject({ status: "removed" });
    const replacement = await startHubTestHost({
      name: desktop.name,
      address: "100.64.2.3",
      network,
      cleanups,
    });
    replacement.hub.enable({ kind: "local-window" });
    await join(replacement, b);
    const nextPrimary = replacement.startPersonMemory().store;
    learn(nextPrimary, outputFormat);
    setRole(nextPrimary, "primary", [laptop.id]);

    setRole(restarted, "replica", [replacement.hostId]);
    expect(sync(restarted).pendingErasure).toBe(false);
    await restarted.synchronization.tick();
    await restarted.synchronization.tick();
    expect(block(restarted)).toContain(outputFormat);
    expect(sync(nextPrimary)).toMatchObject({ lastErasureRevision: 0 });
    expect(block(primary.store)).toContain(preference);
    expect(a.requests).not.toContain(`POST ${PERSON_MEMORY_SYNC_PATH}`);
  });
});
