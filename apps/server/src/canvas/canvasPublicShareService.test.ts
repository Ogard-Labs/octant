import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Schema } from "effect";
import {
  decodeCanvasId,
  decodeCanvasVersionId,
  type CanvasBlock,
  type CanvasId,
} from "@octant/contracts/canvas";
import { decodeCanvasExportPrepareRequest } from "@octant/contracts/canvas-export";
import {
  decodeCanvasPublicShareDocument,
  decodeCanvasPublicShareRecord,
  decodeCanvasPublicShareServiceUrl,
  decodeCanvasPublicShareCreated,
  type CanvasPublicShareDocument,
  type CanvasPublicShareId,
} from "@octant/contracts/canvas-public-share";
import { CANVAS_SHARE_SCHEMA_VERSION } from "@octant/contracts/canvas-share";
import { AggregateVersion, EventActor, ReplayCursor, decodeUtcTimestamp } from "@octant/contracts";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { CanvasExportEventStore, registerCanvasExportEvents } from "./canvasExportEventStore";
import {
  CanvasExportService,
  type CanvasExportDocument,
  type CanvasExportServiceOptions,
} from "./canvasExportService";
import { canvasExportTargetBindings } from "./canvasExportTargets";
import { createCanvasExportFilePort } from "./canvasExportFilePort";
import {
  CanvasPublicShareService,
  registerCanvasPublicShareEvents,
  type CanvasPublicShareSecretStore,
} from "./canvasPublicShareService";
import type {
  CanvasPublicShareCallOutcome,
  CanvasPublicShareServicePort,
} from "./canvasPublicShareServicePort";
import { PUBLIC_LINK_EXPORT_TARGET_ID } from "./publicLinkExportTarget";

import { buildThreadSnapshot } from "../threadShareSnapshot";

const directories: string[] = [];
const now = "2026-10-20T10:00:00.000Z";
const beforeExpiry = "2026-11-19T09:59:59.000Z";
const expiresAt = "2026-11-19T10:00:00.000Z";
const canvasId = decodeCanvasId("11111111-1111-4111-8111-111111111111");
const versionId = decodeCanvasVersionId("22222222-2222-4222-8222-222222222222");
const projectId = "33333333-3333-4333-8333-333333333333";
const sourceId = "77777777-7777-4777-8777-777777777777";
const decodeActor = Schema.decodeUnknownSync(EventActor);
const localActor = decodeActor({
  kind: "local-user",
  actorId: "99999999-9999-4999-8999-999999999999",
});
const remoteActor = decodeActor({
  kind: "remote-device",
  actorId: "16161616-1616-4161-8161-161616161616",
  deviceId: "16161616-1616-4161-8161-161616161616",
});
const shareId = "AbCdEfGhIjKlMnOpQrSt_-" as CanvasPublicShareId;
const ownerSecret = "o".repeat(43);
const serviceUrl = decodeCanvasPublicShareServiceUrl("https://canvas.octant.sh");

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-public-share-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

function canvas(blocks: ReadonlyArray<unknown>): CanvasExportDocument {
  return {
    canvasId,
    versionId,
    sequence: 1,
    title: "Launch plan",
    blocks: blocks as ReadonlyArray<CanvasBlock>,
  };
}

const sourcedCanvas = canvas([
  { blockId: "intro", schemaVersion: 1, kind: "heading", level: 1, text: "Launch" },
  { blockId: "src", schemaVersion: 1, kind: "source-reference", label: "Brief", sourceId },
]);

/** A stand-in for the share service that records each call and answers as told. */
function fakeService() {
  const calls: Array<{ readonly kind: string; readonly input: Record<string, unknown> }> = [];
  let revokeAnswer:
    | CanvasPublicShareCallOutcome<{ readonly shareId: CanvasPublicShareId }>
    | undefined;
  let createdId = shareId;
  let createdSecret = ownerSecret;
  let passwordProtected = false;
  const port: CanvasPublicShareServicePort = {
    create: async (input) => {
      calls.push({ kind: "create", input: { ...input } });
      createdId = input.shareId;
      createdSecret = input.ownerSecret;
      passwordProtected = input.password !== undefined;
      return {
        kind: "ok",
        value: decodeCanvasPublicShareCreated({
          schemaVersion: 1,
          kind: "canvas-public-share-created",
          shareId: input.shareId,
          url: `https://canvas.octant.sh/s/${input.shareId}`,
          ownerSecret: input.ownerSecret,
          expiresAt,
        }),
      };
    },
    update: async (input) => {
      calls.push({ kind: "update", input: { ...input } });
      passwordProtected ||= input.password !== undefined;
      return {
        kind: "ok",
        value: {
          schemaVersion: 1,
          kind: "canvas-public-share-updated",
          shareId: input.shareId,
          url: decodeCanvasPublicShareServiceUrl(`https://canvas.octant.sh/s/${input.shareId}`),
          expiresAt: null,
          updatedAt: decodeUtcTimestamp(now),
          passwordProtected,
        },
      };
    },
    revoke: async (input) => {
      calls.push({ kind: "revoke", input: { ...input } });
      return revokeAnswer ?? { kind: "ok", value: { shareId: input.shareId } };
    },
  };
  return {
    port,
    calls,
    get shareId() {
      return createdId;
    },
    get ownerSecret() {
      return createdSecret;
    },
    answerRevokeWith: (answer: typeof revokeAnswer) => {
      revokeAnswer = answer;
    },
  };
}

function memorySecrets(): CanvasPublicShareSecretStore & { readonly held: Map<string, string> } {
  const held = new Map<string, string>();
  return {
    held,
    set: async (ref, secret) => {
      held.set(ref, secret);
    },
    resolve: async (ref) => {
      const secret = held.get(ref);
      if (secret === undefined) throw new Error("missing");
      return secret;
    },
    delete: async (ref) => {
      held.delete(ref);
    },
  };
}

function harness(options?: {
  readonly connection?: SqliteConnection;
  readonly service?: ReturnType<typeof fakeService>;
  readonly secrets?: ReturnType<typeof memorySecrets>;
  readonly doc?: CanvasExportDocument;
  readonly clock?: () => string;
  readonly resolveShareImages?: CanvasExportServiceOptions["resolveShareImages"];
  readonly planMode?: (canvasId: CanvasId) => boolean;
  readonly mostDays?: (serviceUrl: string) => number | undefined;
}) {
  const connection = options?.connection ?? openConnection();
  const service = options?.service ?? fakeService();
  const secrets = options?.secrets ?? memorySecrets();
  const clock = options?.clock ?? (() => now);
  const journal = new Journal({
    connection,
    registry: registerCanvasPublicShareEvents(registerCanvasExportEvents(new EventRegistry())),
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock,
  });
  /** Event names the links' journal refuses to append, as a full disk would. */
  const refusedEvents = new Set<string>();
  const links = new CanvasPublicShareService({
    journal: {
      append: (input) => {
        const appended = JSON.stringify(input);
        if ([...refusedEvents].some((name) => appended.includes(`"eventName":"${name}"`))) {
          throw new Error("database or disk is full");
        }
        return journal.append(input);
      },
      replayAggregateType: (...args) => journal.replayAggregateType(...args),
    },
    service: service.port,
    secrets,
    uuid: () => crypto.randomUUID(),
    clock: () => decodeUtcTimestamp(clock()),
    actor: localActor,
    ...(options?.planMode === undefined ? {} : { planMode: options.planMode }),
    ...(options?.mostDays === undefined ? {} : { mostDays: options.mostDays }),
  });
  const exports = new CanvasExportService({
    load: () => options?.doc ?? sourcedCanvas,
    targets: (id) =>
      canvasExportTargetBindings(
        {
          folderAvailability: () => ({ kind: "not-chosen" }),
          files: createCanvasExportFilePort(),
          newTempId: () => crypto.randomUUID(),
          publicLinks: links,
        },
        id,
      ),
    eventStore: new CanvasExportEventStore({ journal, uuid: () => crypto.randomUUID() }),
    uuid: () => crypto.randomUUID(),
    clock: () => decodeUtcTimestamp(clock()),
    ...(options?.resolveShareImages === undefined
      ? {}
      : { resolveShareImages: options.resolveShareImages }),
  });
  const turnOn = (address = serviceUrl) =>
    links.changeSettings({
      schemaVersion: 1,
      kind: "set-canvas-public-link-settings",
      enabled: true,
      serviceUrl: address,
      expectedVersion: links.settings().version,
    });
  const journalText = () =>
    JSON.stringify(
      journal.replay(Schema.decodeUnknownSync(ReplayCursor)({ afterSequence: 0, limit: 500 })),
    );
  return { connection, service, secrets, links, exports, turnOn, journalText, refusedEvents };
}

/** The publish input an approved card carries, for driving the links service directly. */
async function approvedInput(h: ReturnType<typeof harness>) {
  const prepared = await h.exports.prepare(prepare(), true, "local-window");
  if (prepared.kind !== "approval") throw new Error("Expected an approval card.");
  return {
    canvasId,
    versionId,
    sequence: 1,
    document: decodeCanvasPublicShareDocument(JSON.parse(prepared.card.payload ?? "")),
    choice: { expiry: { kind: "days" as const, days: 30 } },
    review: h.links.reviewFor(canvasId),
  };
}

const prepare = (format: "share-document" | "markdown" = "share-document") =>
  decodeCanvasExportPrepareRequest({
    schemaVersion: 1,
    kind: "canvas-export-prepare",
    canvasId,
    versionId,
    expectedSequence: 1,
    targetId: PUBLIC_LINK_EXPORT_TARGET_ID,
    format,
  });

async function review(h: ReturnType<typeof harness>) {
  const prepared = await h.exports.prepare(prepare(), true, "local-window");
  if (prepared.kind !== "approval") throw new Error(`Expected a card, got ${prepared.message}`);
  return {
    card: prepared.card,
    approve: (link?: Parameters<CanvasExportService["decide"]>[0]["link"]) =>
      h.exports.decide({
        canvasId,
        approvalId: prepared.card.approvalId,
        decision: "approved",
        permitted: true,
        actor: localActor,
        ...(link === undefined ? {} : { link }),
      }),
  };
}

async function publish(
  h: ReturnType<typeof harness>,
  link?: Parameters<CanvasExportService["decide"]>[0]["link"],
) {
  const { card, approve } = await review(h);
  return { card, decided: await approve(link) };
}

const staleReview = {
  kind: "exported",
  record: { outcome: { kind: "refused", message: expect.stringMatching(/review/i) } },
};

describe("public links", () => {
  it("offers the built-in destinations without consulting legacy package registrations", () => {
    const h = harness();
    const pluginsFor = vi.fn(() => []);
    const registration = {
      folderAvailability: () => ({ kind: "not-chosen" as const }),
      files: createCanvasExportFilePort(),
      newTempId: () => crypto.randomUUID(),
      gist: {
        availability: () => ({ kind: "not-connected" as const }),
        gists: { create: vi.fn() },
      },
      sharehtml: { pages: { createPage: vi.fn() } },
      publicLinks: h.links,
      pluginsFor,
    };
    const targets = () =>
      canvasExportTargetBindings(registration, canvasId).map(
        ({ target }) => target.contribution.targetId,
      );
    try {
      expect(targets()).toEqual(["folder-on-this-mac", "github-gist", "sharehtml"]);
      h.turnOn();
      expect(targets()).toEqual(["folder-on-this-mac", "github-gist", "sharehtml", "public-link"]);
      expect(pluginsFor).not.toHaveBeenCalled();
      expect(h.service.calls).toEqual([]);
    } finally {
      h.connection.close();
    }
  });

  it("publishes only the frozen thread text approved by the owner", async () => {
    const entries = [{ role: "user" as const, text: "Which release?" }];
    const definition = buildThreadSnapshot({
      title: "Release",
      entries,
      changes: { excerpts: ["src/lib.ts\n+first"], missingTurns: 0 },
    });
    const h = harness({ doc: { ...canvas([]), ...definition } });
    h.turnOn();
    entries.push({ role: "user", text: "Private follow-up" });
    const review = await h.exports.prepare(prepare(), true, "local-window");
    if (review.kind !== "approval") throw new Error("Expected review");
    expect(review.card.payload).toContain("Which release?");
    expect(review.card.payload).toContain("src/lib.ts");
    expect(review.card.payload).not.toContain("Private follow-up");
    expect(h.service.calls).toHaveLength(0);
    const result = await h.exports.decide({
      canvasId,
      approvalId: review.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });
    expect(result.kind).toBe("exported");
    expect(h.service.calls).toHaveLength(1);
    expect(h.service.calls[0]?.input.document).toEqual(JSON.parse(review.card.payload ?? ""));
  });
  it("offers no destination and sends nothing while Public links is off", async () => {
    const h = harness();
    const offers = await h.exports.offers(canvasId);
    expect(offers?.targets.map((target) => String(target.targetId))).not.toContain(
      PUBLIC_LINK_EXPORT_TARGET_ID,
    );
    const prepared = await h.exports.prepare(prepare(), true, "local-window");
    expect(prepared.kind).toBe("refused");
    expect(h.service.calls).toEqual([]);
  });

  it("sends nothing until the person approves the card that names the service, audience, and expiry", async () => {
    const h = harness();
    h.turnOn();
    const prepared = await h.exports.prepare(prepare(), true, "local-window");
    if (prepared.kind !== "approval") throw new Error("Expected an approval card.");
    expect(prepared.card.destinationLabel).toBe("Public link");
    expect(prepared.card.destinationAccount).toBe("canvas.octant.sh");
    expect(prepared.card.destinationVisibility).toBe("secret");
    expect(prepared.card.destinationNote).toContain("Anyone with the link");
    expect(prepared.card.destinationNote).toContain("can read it");
    expect(prepared.card.destinationLinkTerms?.defaultExpiryDays).toBe(30);
    expect(h.service.calls).toEqual([]);

    const denied = await h.exports.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "denied",
      permitted: true,
      actor: localActor,
    });
    expect(denied.kind).toBe("denied");
    expect(h.service.calls).toEqual([]);
  });

  it("says how long a link may last where the account has a limit, beside the card", async () => {
    let mostDays: number | undefined = 7;
    const asked: string[] = [];
    const h = harness({
      mostDays: (address) => {
        asked.push(address);
        return mostDays;
      },
    });
    h.turnOn();
    const limited = await h.exports.prepare(prepare(), true, "local-window");
    if (limited.kind !== "approval") throw new Error("Expected an approval card.");
    expect(limited.mostLinkDays).toBe(7);
    expect(limited.card.destinationLinkTerms?.defaultExpiryDays).toBe(7);
    expect(limited.card.destinationNote).toContain(
      "A link from your account lasts 7 days at most.",
    );
    // A window or phone from before reads the card strictly, so nothing new may be inside it.
    expect(limited.card).not.toHaveProperty("mostLinkDays");
    expect(asked).toContain(serviceUrl);

    mostDays = 90;
    const roomier = await h.exports.prepare(prepare(), true, "local-window");
    if (roomier.kind !== "approval") throw new Error("Expected an approval card.");
    expect(roomier.mostLinkDays).toBe(90);
    expect(roomier.card.destinationLinkTerms?.defaultExpiryDays).toBe(30);

    mostDays = undefined;
    const free = await h.exports.prepare(prepare(), true, "local-window");
    if (free.kind !== "approval") throw new Error("Expected an approval card.");
    expect(free).not.toHaveProperty("mostLinkDays");
    expect(free.card.destinationNote).not.toContain("at most");
  });

  it.each([
    [1, "Your computers have 1 public link together"],
    [100, "Your computers have 100 public links together"],
  ])("says that the account has its %i already, and what to do about it", async (most, says) => {
    const h = harness();
    h.turnOn();
    vi.spyOn(h.service.port, "create").mockResolvedValue({
      kind: "refused",
      code: "unauthorized",
      message: "This account has as many links as it may.",
      mostLinks: most,
    });
    const { decided } = await publish(h);
    expect(decided).toMatchObject({
      kind: "exported",
      record: {
        outcome: {
          kind: "refused",
          message: expect.stringContaining(
            `${says}, which is as many as your account may have at once. Revoke one first.`,
          ),
        },
      },
    });
    expect(h.links.list(canvasId).shares).toEqual([]);
    expect(h.secrets.held.size).toBe(0);
  });

  it("sends exactly the filtered share document the card showed, without host, Project, or source identity", async () => {
    const h = harness();
    h.turnOn();
    const { card, decided } = await publish(h);
    expect(decided.kind).toBe("exported");
    const sent = h.service.calls[0]?.input.document as CanvasPublicShareDocument;
    expect(decodeCanvasPublicShareDocument(JSON.parse(card.payload ?? ""))).toEqual(sent);
    const wire = JSON.stringify(sent);
    for (const id of [String(canvasId), String(versionId), projectId, sourceId]) {
      expect(wire).not.toContain(id);
    }
    expect(h.service.calls[0]?.input.expiry).toEqual({ kind: "days", days: 30 });
  });

  it.each(["-", "_", "A"])(
    "journals the complete link when the share id begins with %s",
    async (first) => {
      const h = harness();
      h.turnOn();
      const publicShareId = `${first}bCdEfGhIjKlMnOpQrSt_Q`;
      const url = `${serviceUrl}/s/${publicShareId}`;
      vi.spyOn(h.links, "publish").mockResolvedValue({
        kind: "published",
        record: decodeCanvasPublicShareRecord({
          publicShareId,
          canvasId,
          url,
          serviceUrl,
          versionId,
          sequence: 1,
          publishedAt: now,
          updatedAt: now,
          expiresAt: null,
          passwordProtected: false,
          status: "active",
        }),
      });

      const { decided } = await publish(h);
      if (decided.kind !== "exported") throw new Error("Expected a recorded export.");
      expect(decided.record.outcome).toEqual({
        kind: "receipt",
        receipt: {
          kind: "link",
          href: url,
          expiresAt: null,
          ...(first === "A" ? { remoteId: publicShareId } : {}),
        },
      });
      expect(JSON.parse(h.journalText())).toContainEqual(
        expect.objectContaining({ eventName: "canvas.export@1", payload: decided.record }),
      );
    },
  );

  it("shows every generated image on the card and sends exactly those images with the document", async () => {
    const imageId = "9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a";
    const pixel = {
      mediaType: "image/png" as const,
      data: "iVBORw0KGgo=",
      byteLength: 8,
      sha256: "b".repeat(64),
    };
    const resolveShareImages = vi.fn(async () => new Map([[`generated-image:${imageId}`, pixel]]));
    const doc = {
      ...canvas([
        {
          blockId: "cover",
          schemaVersion: 30,
          kind: "image",
          generatedImageId: imageId,
          alt: "A lighthouse at dusk",
        },
      ]),
      // The resolver reads the version's provenance; this stand-in is never read.
      definition: {} as never,
    };
    const h = harness({ doc, resolveShareImages });
    h.turnOn();
    const { card, decided } = await publish(h);
    expect(decided.kind).toBe("exported");
    expect(card.images).toEqual([{ imageRef: "image-1", ...pixel }]);
    // The card shows the text whole and each image on its own: no bytes in the text.
    expect(card.payload).not.toContain(pixel.data);
    expect(card.payload).toContain('"imageRef": "image-1"');
    const sent = h.service.calls[0]?.input.document as CanvasPublicShareDocument;
    expect(sent.images).toEqual(card.images);
    expect(JSON.stringify(sent)).not.toContain(imageId);
  });

  it("carries a design's markup only on a card that says it leaves as written, and refuses an action block", async () => {
    const design = {
      blockId: "screen",
      schemaVersion: 16,
      kind: "design",
      title: "Home",
      size: "phone",
      frames: [{ frameId: "home", title: "Home", html: "<main><h1>Hi</h1></main>" }],
    };
    const withDesign = harness({ doc: canvas([design]) });
    withDesign.turnOn();
    const prepared = await withDesign.exports.prepare(prepare(), true, "local-window");
    if (prepared.kind !== "approval") throw new Error("Expected an approval card.");
    expect(prepared.card.writesDesignMarkup).toBe(true);

    const withAction = harness({
      doc: canvas([
        {
          blockId: "go",
          schemaVersion: 1,
          kind: "action",
          label: "Refresh",
          command: { command: "canvas.request-refresh" },
        },
      ]),
    });
    withAction.turnOn();
    expect((await withAction.exports.prepare(prepare(), true, "local-window")).kind).toBe(
      "refused",
    );
    expect(withAction.service.calls).toEqual([]);
  });

  it("carries a running frame's JSX beside it as the plain script the host's transform makes", async () => {
    const counter = {
      blockId: "counter",
      schemaVersion: 53,
      kind: "design",
      title: "Counter",
      size: "phone",
      runsScript: true,
      libraries: ["react"],
      frames: [
        {
          frameId: "start",
          title: "Start",
          html: '<div id="root"></div><script type="text/jsx">ReactDOM.createRoot(root).render(<b>1</b>);</script>',
        },
      ],
    };
    const h = harness({ doc: canvas([counter]) });
    h.turnOn();
    const document = (await approvedInput(h)).document;
    const shared = document.blocks[0];
    if (shared?.kind !== "design") throw new Error("Expected the design.");
    // The author's JSX stays as written; the card shows the script beside it.
    expect(shared.frames[0]?.html).toContain('type="text/jsx"');
    expect(shared.frames[0]?.runningHtml).toContain("React.createElement");
    expect(shared.frames[0]?.runningHtml).not.toContain("text/jsx");
    expect(document.shareSchemaVersion).toBe(CANVAS_SHARE_SCHEMA_VERSION);
  });

  it("refuses to publish from a paired device, at prepare and at approval", async () => {
    const h = harness();
    h.turnOn();
    expect(await h.exports.prepare(prepare(), true, "remote-device")).toMatchObject({
      kind: "refused",
      code: "unauthorized",
    });
    const prepared = await h.exports.prepare(prepare(), true, "local-window");
    if (prepared.kind !== "approval") throw new Error("Expected an approval card.");
    const decided = await h.exports.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: remoteActor,
    });
    expect(decided).toMatchObject({ kind: "refused", code: "unauthorized" });
    expect(h.service.calls).toEqual([]);
  });

  it("keeps the owner secret in the credential store and never in the journal", async () => {
    const h = harness();
    h.turnOn();
    await publish(h, { expiry: { kind: "never" }, password: "correct horse" });
    expect([...h.secrets.held.values()]).toEqual([h.service.ownerSecret]);
    const journal = h.journalText();
    expect(journal).not.toContain(h.service.ownerSecret);
    expect(journal).not.toContain("correct horse");
    expect(h.service.calls[0]?.input).toMatchObject({
      expiry: { kind: "never" },
      password: "correct horse",
    });
    expect(h.links.list(canvasId).shares[0]).toMatchObject({
      status: "active",
      passwordProtected: true,
    });
  });

  it("updates the reviewed link with the chosen expiry and keeps its existing password", async () => {
    const h = harness();
    h.turnOn();
    const terms = { expiry: { kind: "days", days: 30 }, password: "original password" } as const;
    // As the service has it, which may be sooner than what the person chose.
    expect((await publish(h, terms)).decided).toMatchObject({
      record: { outcome: { kind: "receipt", receipt: { expiresAt } } },
    });
    const { card, decided } = await publish(h, { expiry: { kind: "never" } });
    expect(card.destinationLinkTerms?.updatesLink).toBe(
      `https://canvas.octant.sh/s/${h.service.shareId}`,
    );
    expect(card.destinationLinkTerms?.hasPassword).toBe(true);
    expect(decided).toMatchObject({
      kind: "exported",
      record: {
        outcome: {
          kind: "receipt",
          receipt: { href: card.destinationLinkTerms?.updatesLink, expiresAt: null },
        },
      },
    });
    expect(h.service.calls.map((call) => call.kind)).toEqual(["create", "update"]);
    expect(h.service.calls[1]?.input).toMatchObject({
      ownerSecret: h.service.ownerSecret,
      serviceUrl,
      shareId: h.service.shareId,
      expiry: { kind: "never" },
    });
    expect(h.service.calls[1]?.input).not.toHaveProperty("password");
    const restarted = harness({ connection: h.connection, service: h.service, secrets: h.secrets });
    expect(restarted.links.list(canvasId).shares).toMatchObject([
      { status: "active", passwordProtected: true, expiresAt: null },
    ]);
    expect(h.journalText()).not.toContain("original password");
  });

  it.each(["shareId", "url"] as const)(
    "keeps the last confirmed version if the update receipt has a different %s",
    async (field) => {
      const h = harness();
      h.turnOn();
      await publish(h);
      const before = h.links.list(canvasId);
      const update = h.service.port.update;
      vi.spyOn(h.service.port, "update").mockImplementationOnce(async (input) => {
        const result = await update(input);
        if (result.kind !== "ok") throw new Error("Expected the update receipt.");
        const mismatch =
          field === "shareId"
            ? { shareId }
            : { url: decodeCanvasPublicShareServiceUrl(`${serviceUrl}/s/${shareId}`) };
        return { ...result, value: { ...result.value, ...mismatch } };
      });
      const { decided } = await publish(h);
      expect(decided).toMatchObject({
        kind: "exported",
        record: { outcome: { kind: "refused", message: expect.stringMatching(/confirm/i) } },
      });
      expect(h.service.calls.map((call) => call.kind)).toEqual(["create", "update"]);
      expect(h.links.list(canvasId)).toEqual(before);
      expect(h.journalText()).not.toContain("canvas.public-share-updated");
    },
  );

  it.each(["revoking", "revoked", "replaced", "expired", "updated"] as const)(
    "requires a new review when the link on the card was %s before approval",
    async (change) => {
      let clock = now;
      const h = harness({ clock: () => clock });
      h.turnOn();
      await publish(h, { expiry: { kind: "days", days: 30 }, password: "original password" });
      if (change === "expired") clock = beforeExpiry;
      const pending = await review(h);
      expect(pending.card.destinationLinkTerms).toMatchObject({
        updatesLink: `${serviceUrl}/s/${h.service.shareId}`,
        hasPassword: true,
      });
      if (change === "expired") {
        clock = expiresAt;
      } else if (change === "updated") {
        await publish(h);
      } else {
        if (change === "revoking") h.service.answerRevokeWith({ kind: "unreachable" });
        await h.links.revoke(canvasId, h.service.shareId);
        if (change === "replaced") await publish(h);
      }
      const calls = h.service.calls.length;
      const before = h.links.list(canvasId);
      const readSecret = vi.spyOn(h.secrets, "resolve");
      const storeSecret = vi.spyOn(h.secrets, "set");
      expect(await pending.approve()).toMatchObject(staleReview);
      expect(h.service.calls).toHaveLength(calls);
      expect(readSecret).not.toHaveBeenCalled();
      expect(storeSecret).not.toHaveBeenCalled();
      expect(h.links.list(canvasId)).toEqual(before);
      expect(await pending.approve()).toMatchObject({ kind: "refused", code: "approval-required" });
    },
  );

  it("requires a fresh review if a first publication changed while its card was open", async () => {
    const h = harness();
    h.turnOn();
    const first = await review(h);
    h.turnOn(decodeCanvasPublicShareServiceUrl("https://other.example"));
    expect(await first.approve()).toMatchObject(staleReview);
    expect(h.service.calls).toEqual([]);
    h.turnOn();
    const delayed = await review(h);
    await publish(h);
    expect(await delayed.approve()).toMatchObject(staleReview);
    expect(h.service.calls.map((call) => call.kind)).toEqual(["create"]);
  });

  it("does not send to a different service or offer an update under the wrong account", async () => {
    const h = harness();
    h.turnOn();
    await publish(h);
    const update = await review(h);
    h.turnOn(decodeCanvasPublicShareServiceUrl("https://other.example"));
    expect(await update.approve()).toMatchObject(staleReview);
    expect(await h.exports.prepare(prepare(), true)).toMatchObject({
      kind: "refused",
      message: expect.stringMatching(/service/i),
    });
    expect(h.service.calls.map((call) => call.kind)).toEqual(["create"]);
    h.turnOn();
    expect((await publish(h)).decided).toMatchObject({
      kind: "exported",
      record: { outcome: { kind: "receipt" } },
    });
    expect(h.service.calls.map((call) => call.kind)).toEqual(["create", "update"]);
  });

  it("does not create a new link when a revoke finishes ahead of the approved update", async () => {
    const h = harness();
    h.turnOn();
    await publish(h);
    const pending = await review(h);
    // Queue both before the revoke starts, while the approved link is still active.
    const [revoked, updated] = await Promise.all([
      h.links.revoke(canvasId, h.service.shareId),
      pending.approve(),
    ]);
    expect(revoked.kind).toBe("revoked");
    expect(updated).toMatchObject(staleReview);
    expect(h.service.calls.map((call) => call.kind)).toEqual(["create", "revoke"]);
    expect(h.secrets.held.size).toBe(0);
  });

  it.each(["expired", "disabled", "re-enabled", "redirected", "purged", "in Plan"] as const)(
    "rechecks publication when %s during owner secret lookup",
    async (change) => {
      let clock = now;
      let inPlan = false;
      const h = harness({ clock: () => clock, planMode: () => inPlan });
      h.turnOn();
      await publish(h);
      if (change === "expired") clock = beforeExpiry;
      const pending = await review(h);
      const started = Promise.withResolvers<void>();
      const gate = Promise.withResolvers<void>();
      const resolve = h.secrets.resolve;
      vi.spyOn(h.secrets, "resolve").mockImplementationOnce(async (ref) => {
        const secret = await resolve(ref);
        started.resolve();
        await gate.promise;
        return secret;
      });
      const updating = pending.approve();
      await started.promise;
      if (change === "expired") {
        clock = expiresAt;
      } else if (change === "in Plan") {
        inPlan = true;
      } else if (change === "purged") {
        h.links.revokeForPurge([String(canvasId)]);
        h.links.forget([String(canvasId)]);
        await h.links.retryPendingRevocations();
      } else if (change === "redirected") {
        h.turnOn(decodeCanvasPublicShareServiceUrl("https://other.example"));
      } else {
        h.links.changeSettings({
          schemaVersion: 1,
          kind: "set-canvas-public-link-settings",
          enabled: false,
          serviceUrl,
          expectedVersion: h.links.settings().version,
        });
        if (change === "re-enabled") h.turnOn();
      }
      gate.resolve();
      expect(await updating).toMatchObject(
        inPlan
          ? { record: { outcome: { kind: "refused", message: expect.stringContaining("Plan") } } }
          : staleReview,
      );
      expect(h.service.calls.map((call) => call.kind)).toEqual(
        change === "purged" ? ["create", "revoke"] : ["create"],
      );
      expect(h.journalText()).not.toContain("canvas.public-share-updated@1");
    },
  );

  it("revokes at the service with the owner secret, then forgets the secret", async () => {
    const h = harness();
    h.turnOn();
    await publish(h);
    const revoked = await h.links.revoke(canvasId, h.service.shareId);
    expect(revoked.kind).toBe("revoked");
    expect(h.service.calls.at(-1)).toMatchObject({
      kind: "revoke",
      input: { shareId: h.service.shareId, ownerSecret: h.service.ownerSecret },
    });
    expect(h.secrets.held.size).toBe(0);
    expect(h.links.list(canvasId).shares[0]?.status).toBe("revoked");
  });

  it("keeps a revoke it could not deliver, and finishes it after a restart", async () => {
    const connection = openConnection();
    const service = fakeService();
    const secrets = memorySecrets();
    const first = harness({ connection, service, secrets });
    first.turnOn();
    await publish(first);
    service.answerRevokeWith({ kind: "unreachable" });
    const revoking = await first.links.revoke(canvasId, service.shareId);
    expect(revoking.kind).toBe("revoking");
    expect(first.links.list(canvasId).shares[0]?.status).toBe("revoking");

    service.answerRevokeWith({ kind: "refused", code: "gone", message: "Gone." });
    const second = harness({ connection, service, secrets });
    await second.links.retryPendingRevocations();
    expect(second.links.list(canvasId).shares[0]?.status).toBe("revoked");
    expect(secrets.held.size).toBe(0);
  });

  it("revokes a purged Canvas's links, and the owed revoke survives the Canvas", async () => {
    const connection = openConnection();
    const service = fakeService();
    const secrets = memorySecrets();
    const first = harness({ connection, service, secrets });
    first.turnOn();
    await publish(first);
    service.answerRevokeWith({ kind: "unreachable" });
    first.links.revokeForPurge([String(canvasId)]);
    first.links.forget([String(canvasId)]);
    await first.links.retryPendingRevocations();
    expect(service.calls.filter((call) => call.kind === "revoke")).not.toHaveLength(0);
    expect(secrets.held.size).toBe(1);

    service.answerRevokeWith({ kind: "ok", value: { shareId: service.shareId } });
    const restarted = harness({ connection, service, secrets });
    await restarted.links.retryPendingRevocations();
    expect(secrets.held.size).toBe(0);
  });

  it("refuses to send a document when its owner secret cannot be stored, even when withdrawal is unavailable", async () => {
    const secrets = {
      ...memorySecrets(),
      set: async () => {
        throw Error("vault unavailable");
      },
    };
    const h = harness({ secrets });
    h.turnOn();
    h.service.answerRevokeWith({ kind: "unreachable" });
    const outcome = await h.links.publish(await approvedInput(h));
    expect(outcome).toMatchObject({ kind: "refused", code: "unavailable" });
    expect(h.service.calls).toEqual([]);
    expect(outcome).not.toMatchObject({ message: expect.stringContaining("was withdrawn") });
    expect(secrets.held.size).toBe(0);
  });

  it("withdraws a new link and forgets its secret when the journal cannot record it", async () => {
    const h = harness();
    h.turnOn();
    h.refusedEvents.add("canvas.public-share-published@1");
    const outcome = await h.links.publish(await approvedInput(h));
    expect(outcome).toMatchObject({ kind: "refused", code: "unavailable" });
    expect(h.service.calls.map((call) => call.kind)).toEqual(["create", "revoke"]);
    expect(h.service.calls[1]?.input).toMatchObject({
      shareId: h.service.shareId,
      ownerSecret: h.service.ownerSecret,
    });
    expect(h.secrets.held.size).toBe(0);
  });

  it("keeps withdrawing an unrecorded link the service could not be reached for", async () => {
    const h = harness();
    h.turnOn();
    h.refusedEvents.add("canvas.public-share-published@1");
    h.service.answerRevokeWith({ kind: "unreachable" });
    const outcome = await h.links.publish(await approvedInput(h));
    expect(outcome).toMatchObject({ kind: "refused", code: "unavailable" });
    expect(h.secrets.held.size).toBe(1);

    h.service.answerRevokeWith({ kind: "ok", value: { shareId: h.service.shareId } });
    await h.links.retryPendingRevocations();
    expect(h.service.calls.filter((call) => call.kind === "revoke")).toHaveLength(2);
    expect(h.secrets.held.size).toBe(0);
  });

  it("commits ownership before upload and keeps listing retries out of an active create", async () => {
    const connection = openConnection();
    const base = fakeService();
    const secrets = memorySecrets();
    let entered = () => {};
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const service = {
      ...base,
      port: {
        ...base.port,
        create: async (input: Parameters<CanvasPublicShareServicePort["create"]>[0]) => {
          expect([...secrets.held.values()].includes(input.ownerSecret)).toBe(true);
          expect(h.journalText()).toContain("canvas.public-share-publication-pending@1");
          const response = await base.port.create(input);
          entered();
          await gate;
          return response;
        },
      },
    };
    const h = harness({ connection, service, secrets });
    h.turnOn();
    const publishing = h.links.publish(await approvedInput(h));
    await started;
    h.links.list(canvasId);
    await h.links.retryPendingRevocations();
    expect(base.calls.map((call) => call.kind)).toEqual(["create"]);
    release();
    expect((await publishing).kind).toBe("published");
    const restarted = harness({ connection, service: base, secrets });
    await restarted.links.retryPendingRevocations();
    expect(base.calls.map((call) => call.kind)).toEqual(["create"]);
    expect(restarted.links.list(canvasId).shares[0]?.status).toBe("active");
  });

  it.each(["unreachable", "unauthorized", "not-found"] as const)(
    "keeps an uncertain create owned after %s and recovers after restart",
    async (failure) => {
      const connection = openConnection();
      const base = fakeService();
      const secrets = memorySecrets();
      const service = {
        ...base,
        port: {
          ...base.port,
          create: async (input: Parameters<CanvasPublicShareServicePort["create"]>[0]) => {
            await base.port.create(input);
            return { kind: "unreachable" as const };
          },
        },
      };
      base.answerRevokeWith(
        failure === "unreachable"
          ? { kind: "unreachable" }
          : { kind: "refused", code: failure, message: "Cancellation is not confirmed." },
      );
      const first = harness({ connection, service, secrets });
      first.turnOn();
      const outcome = await first.links.publish(await approvedInput(first));
      expect(outcome).toMatchObject({
        kind: "refused",
        message: expect.stringContaining("keeps trying"),
      });
      expect(secrets.held.size).toBe(1);
      expect(first.journalText().includes(base.ownerSecret)).toBe(false);
      base.answerRevokeWith({ kind: "ok", value: { shareId: base.shareId } });
      const restarted = harness({ connection, service: base, secrets });
      await restarted.links.retryPendingRevocations();
      expect(base.calls.at(-1)?.input.shareId).toBe(base.shareId);
      expect(secrets.held.size).toBe(0);
      expect(restarted.links.list(canvasId).shares).toEqual([]);
    },
  );

  it("retains ownership when the journal cannot confirm a withdrawal", async () => {
    const h = harness();
    h.turnOn();
    h.refusedEvents.add("canvas.public-share-published@1");
    h.refusedEvents.add("canvas.public-share-revocation-settled@1");
    await h.links.publish(await approvedInput(h));
    expect(h.secrets.held.size).toBe(1);
    await expect(h.links.retryPendingRevocations()).resolves.toBeUndefined();
    expect(h.secrets.held.size).toBe(1);
    h.refusedEvents.clear();
    const restarted = harness({ connection: h.connection, service: h.service, secrets: h.secrets });
    await restarted.links.retryPendingRevocations();
    expect(h.secrets.held.size).toBe(0);
  });

  it("rechecks the settings after vault persistence before sending a document", async () => {
    let entered = () => {};
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held = memorySecrets();
    const secrets = {
      ...held,
      set: async (ref: string, secret: string) => {
        await held.set(ref, secret);
        entered();
        await gate;
      },
    };
    const h = harness({ secrets });
    h.turnOn();
    const publishing = h.links.publish(await approvedInput(h));
    await started;
    h.links.changeSettings({
      schemaVersion: 1,
      kind: "set-canvas-public-link-settings",
      enabled: false,
      serviceUrl,
      expectedVersion: h.links.settings().version,
    });
    release();
    expect((await publishing).kind).toBe("refused");
    expect(h.service.calls).toEqual([]);
    expect(secrets.held.size).toBe(0);
  });

  it("sends nothing when ownership intent cannot be committed", async () => {
    const h = harness();
    h.turnOn();
    h.refusedEvents.add("canvas.public-share-publication-pending@1");
    const result = await h.links.publish(await approvedInput(h));
    expect(result).toMatchObject({ kind: "refused", code: "unavailable" });
    expect(h.service.calls).toEqual([]);
    expect(h.secrets.held.size).toBe(0);
  });

  it("keeps one active link when two approved publishes of a Canvas arrive together", async () => {
    const h = harness();
    h.turnOn();
    const cards = [await review(h), await review(h)];
    const outcomes = await Promise.all(cards.map((card) => card.approve()));
    for (const outcome of outcomes) {
      expect(outcome).toMatchObject({
        kind: "exported",
        record: {
          outcome: { kind: "receipt", receipt: { href: `${serviceUrl}/s/${h.service.shareId}` } },
        },
      });
    }
    expect(h.service.calls.map((call) => call.kind)).toEqual(["create", "update"]);
    expect(h.links.list(canvasId).shares).toHaveLength(1);
    expect(h.secrets.held.size).toBe(1);
  });

  it("deletes an expired link's owner secret and keeps it expired after a restart", async () => {
    const connection = openConnection();
    const service = fakeService();
    const secrets = memorySecrets();
    let clock = now;
    const first = harness({ connection, service, secrets, clock: () => clock });
    first.turnOn();
    await publish(first);
    expect(secrets.held.size).toBe(1);

    clock = "2026-11-20T10:00:00.000Z";
    await first.links.settleExpired();
    expect(secrets.held.size).toBe(0);
    expect(first.journalText()).toContain("canvas.public-share-expired@1");

    const restarted = harness({ connection, service, secrets, clock: () => clock });
    expect(restarted.links.list(canvasId).shares[0]?.status).toBe("expired");
    expect(service.calls.map((call) => call.kind)).toEqual(["create"]);
  });

  it("journals a paired device's public-link settings change with the device as its actor, and a local window's as the local user", () => {
    const deviceId = "00000000-0000-4000-8000-0000000000d1";
    const device = { kind: "remote-device", actorId: deviceId, deviceId };
    const h = harness();
    const change = () => ({
      schemaVersion: 1 as const,
      kind: "set-canvas-public-link-settings" as const,
      enabled: true,
      serviceUrl: "https://share.example",
      expectedVersion: h.links.settings().version,
    });
    h.links.changeSettings(change(), device as never);
    h.links.changeSettings({ ...change(), enabled: false });
    const actors = (
      JSON.parse(h.journalText()) as ReadonlyArray<{ eventName: string; actor: unknown }>
    )
      .filter((event) => event.eventName.startsWith("canvas.public-link-settings"))
      .map((event) => event.actor);
    expect(actors).toEqual([device, expect.objectContaining({ kind: "local-user" })]);
  });

  it("refuses a stale settings change instead of overwriting another window's", () => {
    const h = harness();
    h.turnOn();
    const stale = h.links.changeSettings({
      schemaVersion: 1,
      kind: "set-canvas-public-link-settings",
      enabled: false,
      serviceUrl,
      expectedVersion: Schema.decodeUnknownSync(AggregateVersion)(0),
    });
    expect(stale).toMatchObject({
      kind: "canvas-public-link-settings-refused",
      reason: "stale-version",
    });
    expect(h.links.enabled()).toBe(true);
  });

  it("refuses creating or updating a public link for a Plan thread's Canvas while allowing revoke", async () => {
    let inPlan = true;
    const h = harness({ planMode: () => inPlan });
    h.turnOn();

    // Create is refused while in Plan mode, storing no secrets and making no service call.
    const refusedCreate = await h.links.publish(await approvedInput(h));
    expect(refusedCreate).toMatchObject({ kind: "refused", code: "refused" });
    expect(h.service.calls).toEqual([]);
    expect(h.secrets.held.size).toBe(0);

    // Publish while not in Plan mode.
    inPlan = false;
    const created = await h.links.publish(await approvedInput(h));
    expect(created.kind).toBe("published");
    if (created.kind !== "published") return;
    expect(h.service.calls.map((call) => call.kind)).toEqual(["create"]);

    // Updating the active link is refused once the thread enters Plan mode.
    inPlan = true;
    const refusedUpdate = await h.links.publish(await approvedInput(h));
    expect(refusedUpdate).toMatchObject({ kind: "refused", code: "refused" });
    expect(h.service.calls.map((call) => call.kind)).toEqual(["create"]);

    // Revoking an existing link remains allowed in Plan mode.
    const revoked = await h.links.revoke(canvasId, created.record.publicShareId);
    expect(revoked.kind).toBe("revoked");
    expect(h.service.calls.map((call) => call.kind)).toEqual(["create", "revoke"]);
  });
});
