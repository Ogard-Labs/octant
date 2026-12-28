import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeCodeCheckoutId,
  decodeCodeFileId,
  decodeCodeRuntimeWorkId,
  type CheckoutRuntimeRemoteStep,
} from "@octant/contracts";
import { Effect, Result } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  readCodeCheckout,
  readCodeFileReference,
  readCheckoutRuntimeWork,
} from "./checkoutThreadProjection";
import { Journal } from "./journal";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { Persistence, makePersistenceLive } from "./persistenceService";
import { rebuildProjection } from "./projection";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import { openSqlite } from "./sqlitePort";

const directories: Array<string> = [];
const now = "2026-07-20T22:30:00.000Z";
const restartedAt = "2026-07-20T22:31:00.000Z";
const ids = {
  actor: "84000000-0000-4000-8000-000000000001",
  correlation: "84000000-0000-4000-8000-000000000002",
  thread: "84000000-0000-4000-8000-000000000003",
  checkout: "84000000-0000-4000-8000-000000000004",
  managedCheckout: "84000000-0000-4000-8000-000000000008",
  receipt: "84000000-0000-4000-8000-000000000009",
  file: "84000000-0000-4000-8000-000000000005",
  running: "84000000-0000-4000-8000-000000000006",
  ambiguous: "84000000-0000-4000-8000-000000000007",
  runningTerminal: "84000000-0000-4000-8000-00000000000a",
  runningPush: "84000000-0000-4000-8000-00000000000b",
  runningPullRequest: "84000000-0000-4000-8000-00000000000c",
  runningCommit: "84000000-0000-4000-8000-00000000000d",
  otherThread: "84000000-0000-4000-8000-00000000000e",
  otherAmbiguous: "84000000-0000-4000-8000-00000000000f",
} as const;

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("Code persistence restart", () => {
  it("fails stale checkout identity closed and reconciles running work without inventing completion or reordering turns", async () => {
    const directory = temporaryDirectory();
    const path = join(directory, "octant.sqlite3");
    const first = openSqlite(path);
    applyMigrations(first, MIGRATIONS, () => now);
    const runtime = createPhase1RuntimeRegistries();
    const journal = new Journal({
      connection: first,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => now,
    });
    appendRuntime(journal, ids.running, "running", 101);
    appendRuntime(journal, ids.ambiguous, "ambiguous", 102);
    appendRuntime(journal, ids.runningTerminal, "running", 107, "terminal");
    appendRuntime(journal, ids.runningPush, "running", 108, "git", {
      remoteStep: {
        kind: "push",
        remote: "origin",
        remoteRef: "refs/heads/feature",
        commitOid: "a".repeat(40),
      },
    });
    appendRuntime(journal, ids.runningPullRequest, "running", 109, "delivery", {
      remoteStep: { kind: "pull-request", action: "create" },
    });
    appendRuntime(journal, ids.runningCommit, "running", 110, "git");
    // Unknown, but no remote step: nothing on a remote can settle it.
    appendRuntime(journal, ids.otherAmbiguous, "ambiguous", 111, "delivery", {
      threadId: ids.otherThread,
    });
    appendCheckout(journal, {
      id: ids.checkout,
      kind: "existing-worktree",
      eventId: "84000000-0000-4000-8000-000000000105",
    });
    appendCheckout(journal, {
      id: ids.managedCheckout,
      kind: "managed-worktree",
      eventId: "84000000-0000-4000-8000-000000000106",
    });
    journal.append({
      aggregate: { aggregateType: "code-file", aggregateId: ids.file },
      expectedVersion: 0,
      events: [
        {
          eventId: "84000000-0000-4000-8000-000000000103",
          eventName: "thread.checkout.file-reference-updated@1",
          eventVersion: 1,
          correlationId: ids.correlation,
          actor: { kind: "system", actorId: ids.actor },
          occurredAt: now,
          payload: {
            kind: "file-reference-updated",
            file: {
              id: ids.file,
              threadId: ids.thread,
              checkoutId: ids.checkout,
              digest: "c".repeat(64),
              byteLength: 12,
              state: "saving",
              version: 1,
              updatedAt: now,
            },
          },
        },
      ],
    });
    first.close();

    const states = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const persistence = yield* Persistence;
          return {
            running: persistence.readCheckoutRuntimeWork(decodeCodeRuntimeWorkId(ids.running)),
            ambiguous: persistence.readCheckoutRuntimeWork(decodeCodeRuntimeWorkId(ids.ambiguous)),
            runningTerminal: persistence.readCheckoutRuntimeWork(
              decodeCodeRuntimeWorkId(ids.runningTerminal),
            ),
            runningPush: persistence.readCheckoutRuntimeWork(
              decodeCodeRuntimeWorkId(ids.runningPush),
            ),
            runningPullRequest: persistence.readCheckoutRuntimeWork(
              decodeCodeRuntimeWorkId(ids.runningPullRequest),
            ),
            runningCommit: persistence.readCheckoutRuntimeWork(
              decodeCodeRuntimeWorkId(ids.runningCommit),
            ),
            file: persistence.readCodeFileReference(decodeCodeFileId(ids.file)),
            existingCheckout: persistence.readCodeCheckout(decodeCodeCheckoutId(ids.checkout)),
            managedCheckout: persistence.readCodeCheckout(
              decodeCodeCheckoutId(ids.managedCheckout),
            ),
            unconfirmedRemoteSteps: persistence
              .readCheckoutThreadsWithUnconfirmedRemoteSteps()
              .map(String),
          };
        }).pipe(
          Effect.provide(
            makePersistenceLive({ dataDirectory: directory, clock: () => restartedAt }),
          ),
        ),
      ),
    );

    // A provider turn may still be owed a resume or an approval, so it waits.
    // Its `updatedAt` keeps the moment the work last actually moved: stamping
    // the restart would make a frozen turn look newer than one that finished
    // after it, and the board reads the latest turn to decide what is owed.
    expect(states.running).toMatchObject({ state: "waiting", updatedAt: now });
    // An outcome that could not be established stays unresolved rather than
    // being rewritten into a conclusion nobody observed.
    expect(states.ambiguous).toMatchObject({ state: "ambiguous", updatedAt: now });
    // A terminal's OS process did not survive the restart; it is interrupted,
    // not waiting, so it can never hold its thread in Waiting forever.
    expect(states.runningTerminal).toMatchObject({
      state: "interrupted",
      updatedAt: now,
    });
    // A push or pull request cut off mid-flight may already have landed on the
    // remote, so the restart cannot say it ended; it holds the thread instead
    // of letting it read Ready. A local commit's result is in the checkout.
    expect(states.runningPush).toMatchObject({ state: "ambiguous", updatedAt: now });
    expect(states.runningPullRequest).toMatchObject({ state: "ambiguous", updatedAt: now });
    expect(states.runningCommit).toMatchObject({ state: "interrupted", updatedAt: now });
    // Those two are what the host settles at start by looking at the remote,
    // listed once for their thread.
    expect(states.unconfirmedRemoteSteps).toEqual([ids.thread]);
    expect(states.file).toMatchObject({
      state: "interrupted",
      version: 2,
      updatedAt: restartedAt,
    });
    expect(states.existingCheckout).toMatchObject({
      kind: "existing-worktree",
      availability: "waiting",
      observedAt: restartedAt,
    });
    expect(states.managedCheckout).toMatchObject({
      kind: "managed-worktree",
      availability: "waiting",
      observedAt: restartedAt,
    });
    expect(JSON.stringify(states)).not.toContain("completed");

    const rebuilt = openSqlite(path);
    const rebuiltRuntime = createPhase1RuntimeRegistries();
    const checkoutThreadProjection = rebuiltRuntime.projections.get("code");
    if (checkoutThreadProjection === undefined)
      throw new Error("Code projection must be registered");
    const rebuiltJournal = new Journal({
      connection: rebuilt,
      registry: rebuiltRuntime.events,
      projections: rebuiltRuntime.projections,
      clock: () => restartedAt,
    });
    const checkoutEvents = rebuilt
      .prepare(`
        SELECT aggregate_id, aggregate_version, payload_json
        FROM event_journal
        WHERE event_name = 'checkout.observed@1'
        ORDER BY global_sequence
      `)
      .all() as ReadonlyArray<{
      readonly aggregate_id: string;
      readonly aggregate_version: number;
      readonly payload_json: string;
    }>;
    expect(checkoutEvents).toHaveLength(4);
    expect(checkoutEvents.filter(({ aggregate_version }) => aggregate_version === 2)).toHaveLength(
      2,
    );
    expect(
      checkoutEvents
        .slice(-2)
        .every(({ payload_json }) => payload_json.includes('"availability":"waiting"')),
    ).toBe(true);
    expect(JSON.stringify(checkoutEvents)).not.toContain("canonicalPath");
    rebuildProjection({
      connection: rebuilt,
      journal: rebuiltJournal,
      projection: checkoutThreadProjection,
      clock: () => restartedAt,
    });
    expect(readCheckoutRuntimeWork(rebuilt, decodeCodeRuntimeWorkId(ids.running))).toMatchObject({
      state: "waiting",
    });
    expect(readCheckoutRuntimeWork(rebuilt, decodeCodeRuntimeWorkId(ids.ambiguous))).toMatchObject({
      state: "ambiguous",
    });
    expect(
      readCheckoutRuntimeWork(rebuilt, decodeCodeRuntimeWorkId(ids.runningTerminal)),
    ).toMatchObject({ state: "interrupted" });
    expect(readCodeFileReference(rebuilt, decodeCodeFileId(ids.file))).toMatchObject({
      state: "interrupted",
      version: 2,
    });
    expect(readCodeCheckout(rebuilt, decodeCodeCheckoutId(ids.checkout))).toMatchObject({
      availability: "waiting",
    });
    expect(readCodeCheckout(rebuilt, decodeCodeCheckoutId(ids.managedCheckout))).toMatchObject({
      availability: "waiting",
    });
    rebuilt.close();
  });

  it("quarantines a future Code event version across the global journal projections", async () => {
    const directory = temporaryDirectory();
    const path = join(directory, "octant.sqlite3");
    const seeded = openSqlite(path);
    applyMigrations(seeded, MIGRATIONS, () => now);
    seeded
      .prepare(`
        INSERT INTO event_journal (
          event_id, stream, aggregate_id, aggregate_version, event_name,
          event_version, correlation_id, causation_id, actor_kind, actor_id,
          occurred_at, payload_json
        ) VALUES (?, 'code-runtime', ?, 1, 'thread.checkout.runtime-work-updated@1', 2, ?, NULL, 'system', ?, ?, ?)
      `)
      .run(
        "84000000-0000-4000-8000-000000000104",
        ids.running,
        ids.correlation,
        ids.actor,
        now,
        JSON.stringify({ private: "future-code-payload" }),
      );
    seeded.close();

    const result = await Effect.runPromise(
      Effect.result(
        Effect.scoped(
          Effect.provide(
            Persistence,
            makePersistenceLive({ dataDirectory: directory, clock: () => restartedAt }),
          ),
        ),
      ),
    );
    expect(Result.isFailure(result)).toBe(true);

    const inspected = openSqlite(path);
    expect(
      inspected
        .prepare("SELECT projection_name, reason FROM event_quarantine ORDER BY projection_name")
        .all(),
    ).toEqual([
      { projection_name: "activity-history", reason: "unsupported-event-version" },
      { projection_name: "agent-access", reason: "unsupported-event-version" },
      { projection_name: "agent-profiles", reason: "unsupported-event-version" },
      { projection_name: "agent-runs", reason: "unsupported-event-version" },
      { projection_name: "aggregate-heads", reason: "unsupported-event-version" },
      { projection_name: "automations", reason: "unsupported-event-version" },
      { projection_name: "browser-page", reason: "unsupported-event-version" },
      { projection_name: "bundled-plugin-switches", reason: "unsupported-event-version" },
      { projection_name: "canvas", reason: "unsupported-event-version" },
      { projection_name: "chat", reason: "unsupported-event-version" },
      { projection_name: "code", reason: "unsupported-event-version" },
      { projection_name: "code-transcript-search", reason: "unsupported-event-version" },
      { projection_name: "code-usage", reason: "unsupported-event-version" },
      { projection_name: "contexts", reason: "unsupported-event-version" },
      { projection_name: "desktop-leases", reason: "unsupported-event-version" },
      { projection_name: "diagnostics-exports", reason: "unsupported-event-version" },
      { projection_name: "extension-new-thread-offers", reason: "unsupported-event-version" },
      { projection_name: "extension-project-pins", reason: "unsupported-event-version" },
      { projection_name: "extension-tool-grants", reason: "unsupported-event-version" },
      { projection_name: "extensions", reason: "unsupported-event-version" },
      { projection_name: "github-clones", reason: "unsupported-event-version" },
      { projection_name: "host-memory-limits", reason: "unsupported-event-version" },
      { projection_name: "image-jobs", reason: "unsupported-event-version" },
      { projection_name: "product-feedback", reason: "unsupported-event-version" },
      { projection_name: "project-terminal", reason: "unsupported-event-version" },
      { projection_name: "projects", reason: "unsupported-event-version" },
      { projection_name: "providers", reason: "unsupported-event-version" },
      { projection_name: "push-delivery-recent", reason: "unsupported-event-version" },
      { projection_name: "remote-access", reason: "unsupported-event-version" },
      { projection_name: "remote-server-grant", reason: "unsupported-event-version" },
      { projection_name: "replica-artifacts", reason: "unsupported-event-version" },
      { projection_name: "replica-membership", reason: "unsupported-event-version" },
      { projection_name: "scripted-workflows", reason: "unsupported-event-version" },
      { projection_name: "shell", reason: "unsupported-event-version" },
      { projection_name: "spend-ceilings", reason: "unsupported-event-version" },
      { projection_name: "theme", reason: "unsupported-event-version" },
      { projection_name: "thread-checkpoint", reason: "unsupported-event-version" },
      { projection_name: "thread-external-content-taint", reason: "unsupported-event-version" },
      { projection_name: "thread-folder-snapshots", reason: "unsupported-event-version" },
      { projection_name: "thread-folders", reason: "unsupported-event-version" },
      { projection_name: "thread-message-queue", reason: "unsupported-event-version" },
      { projection_name: "thread-native-setup", reason: "unsupported-event-version" },
      { projection_name: "thread-read-positions", reason: "unsupported-event-version" },
      { projection_name: "thread-retention", reason: "unsupported-event-version" },
      { projection_name: "thread-search", reason: "unsupported-event-version" },
      { projection_name: "usage", reason: "unsupported-event-version" },
      { projection_name: "usage-resume", reason: "unsupported-event-version" },
      { projection_name: "validation-evidence", reason: "unsupported-event-version" },
      { projection_name: "video-jobs", reason: "unsupported-event-version" },
      { projection_name: "web-search-settings", reason: "unsupported-event-version" },
      { projection_name: "zen", reason: "unsupported-event-version" },
    ]);
    inspected.close();
  });
});

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "octant-code-restart-"));
  directories.push(directory);
  return directory;
}

function appendCheckout(
  journal: Journal,
  input:
    | { readonly id: string; readonly kind: "existing-worktree"; readonly eventId: string }
    | { readonly id: string; readonly kind: "managed-worktree"; readonly eventId: string },
): void {
  journal.append({
    aggregate: { aggregateType: "code-checkout", aggregateId: input.id },
    expectedVersion: 0,
    events: [
      {
        eventId: input.eventId,
        eventName: "checkout.observed@1",
        eventVersion: 1,
        correlationId: ids.correlation,
        actor: { kind: "system", actorId: ids.actor },
        occurredAt: now,
        payload: {
          kind: "checkout-observed",
          checkout: {
            id: input.id,
            repositoryId: `repo_${"a".repeat(64)}`,
            kind: input.kind,
            availability: "available",
            head: { kind: "branch", name: "feature/phase-7", oid: "b".repeat(40) },
            ...(input.kind === "managed-worktree" ? { ownershipReceiptId: ids.receipt } : {}),
            observedAt: now,
          },
        },
      },
    ],
  });
}

function appendRuntime(
  journal: Journal,
  runtimeWorkId: string,
  state: "running" | "ambiguous",
  eventSuffix: number,
  kind: "provider-turn" | "terminal" | "git" | "delivery" = "provider-turn",
  reach: { readonly remoteStep?: CheckoutRuntimeRemoteStep; readonly threadId?: string } = {},
): void {
  journal.append({
    aggregate: { aggregateType: "code-runtime", aggregateId: runtimeWorkId },
    expectedVersion: 0,
    events: [
      {
        eventId: `84000000-0000-4000-8000-000000000${eventSuffix}`,
        eventName: "thread.checkout.runtime-work-updated@1",
        eventVersion: 1,
        correlationId: ids.correlation,
        actor: { kind: "system", actorId: ids.actor },
        occurredAt: now,
        payload: {
          kind: "runtime-work-updated",
          work: {
            id: runtimeWorkId,
            threadId: ids.thread,
            kind,
            state,
            updatedAt: now,
            ...reach,
          },
        },
      },
    ],
  });
}
