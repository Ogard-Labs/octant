import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Schema } from "effect";
import {
  decodeCanvasBlockId,
  decodeCanvasId,
  decodeCanvasVersionId,
  type CanvasBlock,
  type CanvasDefinition,
  type CanvasDesignBlock,
} from "@octant/contracts/canvas";
import {
  CANVAS_EXPORT_APPROVAL_TTL_MS,
  CANVAS_EXPORT_MAX_PENDING_PER_CANVAS,
  CanvasExportApprovalId,
  decodeCanvasExportContribution,
  decodeCanvasExportPrepareRequest,
  type CanvasExportFrameTheme,
  type CanvasExportRenderedOutput,
} from "@octant/contracts/canvas-export";
import {
  EventActor,
  ReplayCursor,
  decodeUtcTimestamp,
  type EventEnvelope,
} from "@octant/contracts";
import {
  canvasDeckSlideBlocks,
  canvasLookDesignSystem,
  defaultWorkspaceFrameTheme,
} from "@octant/domain";
import type { CanvasExportTarget } from "@octant/plugin-host/ports/canvas-export";
import * as powerPointImport from "@octant/domain/canvas-powerpoint-import";
import type { CanvasExportActivationFacts } from "@octant/plugin-host/canvas-export-contributions";
import type { ExtensionEffectiveState } from "@octant/contracts/extensions";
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
  type CanvasExportTargetBinding,
} from "./canvasExportService";
import { measureCanvasExportFolder } from "./canvasExportFolderService";
import { createCanvasExportFilePort } from "./canvasExportFilePort";
import {
  CANVAS_PICTURE_DRAWINGS_WAITING,
  createPlaywrightCanvasPreviewRenderer,
  type CanvasExportPictureRequest,
  type CanvasExportRenderer,
} from "./canvasPreviewRenderer";
import {
  canvasExportTargetBindings,
  type CanvasExportTargetRegistration,
} from "./canvasExportTargets";
import { FOLDER_EXPORT_TARGET_ID } from "./folderExportTarget";
import { GIST_EXPORT_TARGET_ID, type GistExportAvailability } from "./gistExportTarget";
import type { GistCreationRequest, GistCreationResult } from "../github/gistCreationPort";

const directories: string[] = [];
const start = Date.parse("2026-08-01T21:00:00.000Z");
const now = new Date(start).toISOString();
const canvasId = decodeCanvasId("11111111-1111-4111-8111-111111111111");
const versionId = decodeCanvasVersionId("22222222-2222-4222-8222-222222222222");
const decodeApprovalId = Schema.decodeUnknownSync(CanvasExportApprovalId);
const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeReplayCursor = Schema.decodeUnknownSync(ReplayCursor);

const localActor = decodeActor({
  kind: "local-user",
  actorId: "99999999-9999-4999-8999-999999999999",
});
const remoteActor = decodeActor({
  kind: "remote-device",
  actorId: "16161616-1616-4161-8161-161616161616",
  deviceId: "16161616-1616-4161-8161-161616161616",
});

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-canvas-export-service-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

/**
 * A real folder on this machine for the folder destination to write into, and
 * the registration that offers it. Nobody else can read it, and it is never a
 * real person's folder. Both it and the home it sits in are named by their real
 * paths, as the host names them: the system temporary folder on macOS sits
 * behind a link.
 */
function exportFolder(options?: { readonly chosen?: boolean }): {
  readonly folder: string;
  readonly registration: CanvasExportTargetRegistration;
} {
  const home = realpathSync(tmpdir());
  const folder = join(home, `octant-export-${randomUUID()}`);
  mkdirSync(folder, { mode: 0o700 });
  directories.push(folder);
  const chosen = options?.chosen !== false;
  const files = createCanvasExportFilePort();
  return {
    folder,
    registration: {
      folderAvailability: () =>
        chosen
          ? measureCanvasExportFolder({ files, home, standingOutsideApproval: false }, folder)
          : { kind: "not-chosen" },
      files,
      newTempId: randomUUID,
    },
  };
}

function document(text = "Scope"): CanvasExportDocument {
  return {
    canvasId,
    versionId,
    sequence: 1,
    title: "Launch plan",
    blocks: [
      {
        blockId: "heading-1",
        schemaVersion: 1,
        kind: "heading",
        level: 1,
        text,
      },
    ] as unknown as ReadonlyArray<CanvasBlock>,
  };
}

/**
 * The folder registration plus a fake GitHub client, so a gist export runs
 * through the same service and journal a real one would.
 */
function gistRegistration(availability: GistExportAvailability): {
  readonly registration: CanvasExportTargetRegistration;
  readonly requests: GistCreationRequest[];
} {
  const requests: GistCreationRequest[] = [];
  return {
    requests,
    registration: {
      ...exportFolder().registration,
      gist: {
        availability: () => availability,
        gists: {
          create: async (input): Promise<GistCreationResult> => {
            requests.push(input);
            return {
              kind: "created",
              gist: {
                id: "aa11bb22cc33dd44",
                url: "https://gist.github.com/octocat/aa11bb22cc33dd44",
              },
            };
          },
        },
      },
    },
  };
}

interface FactOverrides {
  readonly installed?: boolean;
  readonly trusted?: boolean;
  readonly desiredEnabled?: boolean;
  readonly effectiveState?: ExtensionEffectiveState;
  readonly connected?: boolean;
}

function binding(
  targetId: string,
  calls: CanvasExportRenderedOutput[],
  facts?: FactOverrides,
): CanvasExportTargetBinding {
  const target: CanvasExportTarget = {
    contribution: decodeCanvasExportContribution({
      schemaVersion: 1,
      kind: "canvas-export-contribution",
      targetId,
      label: "Reading copy",
      formats: ["markdown", "html"],
    }),
    exportDocument: async (output) => {
      calls.push(output);
      return { kind: "receipt", receipt: { kind: "remote-id", remoteId: `copy-${targetId}` } };
    },
  };
  const activation: CanvasExportActivationFacts = {
    installed: true,
    trusted: true,
    desiredEnabled: true,
    effectiveState: { kind: "effective" },
    connected: true,
    ...facts,
  };
  return { facts: activation, target };
}

function harness(
  bindings?: () => ReadonlyArray<CanvasExportTargetBinding>,
  options?: {
    readonly doc?: CanvasExportDocument;
    readonly renderer?: CanvasExportRenderer;
    readonly resolveDesignAssets?: CanvasExportServiceOptions["resolveDesignAssets"];
    readonly resolveDesignFonts?: CanvasExportServiceOptions["resolveDesignFonts"];
    readonly planMode?: CanvasExportServiceOptions["planMode"];
  },
) {
  const calls: CanvasExportRenderedOutput[] = [];
  const held = bindings ?? (() => [binding("reading-copy", calls)]);
  let n = 0;
  const nextId = () => {
    n += 1;
    return `55555555-5555-4555-8555-${n.toString(16).padStart(12, "0")}`;
  };
  // A mutable clock: tests advance it to cross an approval's deadline.
  let clockMs = start;
  const connection = openConnection();
  const journal = new Journal({
    connection,
    registry: registerCanvasExportEvents(new EventRegistry()),
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock: () => now,
  });
  const eventStore = new CanvasExportEventStore({ journal, uuid: nextId });
  const makeService = () =>
    new CanvasExportService({
      load: () => options?.doc ?? document(),
      targets: held,
      eventStore,
      uuid: nextId,
      clock: () => decodeUtcTimestamp(new Date(clockMs).toISOString()),
      ...(options?.renderer === undefined ? {} : { renderer: options.renderer }),
      ...(options?.resolveDesignAssets === undefined
        ? {}
        : { resolveDesignAssets: options.resolveDesignAssets }),
      ...(options?.resolveDesignFonts === undefined
        ? {}
        : { resolveDesignFonts: options.resolveDesignFonts }),
      ...(options?.planMode === undefined ? {} : { planMode: options.planMode }),
    });
  const service = makeService();
  const envelopes = (): ReadonlyArray<EventEnvelope> =>
    journal.replay(decodeReplayCursor({ afterSequence: 0, limit: 100 }));
  return {
    calls,
    service,
    /** A fresh service over the same journal, as the next start would build. */
    restart: makeService,
    eventStore,
    envelopes,
    connection,
    advanceClock: (ms: number) => {
      clockMs += ms;
    },
  };
}

function prepareRequest(targetId = "reading-copy") {
  return decodeCanvasExportPrepareRequest({
    schemaVersion: 1,
    kind: "canvas-export-prepare",
    canvasId,
    versionId,
    expectedSequence: 1,
    targetId,
    format: "markdown",
  });
}

/** A three-slide deck: a design of three static frames. */
function deck(): CanvasExportDocument {
  return {
    ...document(),
    blocks: [
      {
        blockId: "deck",
        schemaVersion: 18,
        kind: "design",
        title: "Deck",
        size: "slide",
        theme: "none",
        frames: ["one", "two", "three"].map((name) => ({
          frameId: name,
          title: name,
          html: `<h1>${name}</h1>`,
        })),
      },
    ] as unknown as ReadonlyArray<CanvasBlock>,
  };
}

/** A Canvas definition holding these blocks, for a deck's picture export. */
function deckDefinition(blocks: ReadonlyArray<unknown>): CanvasDefinition {
  return {
    schemaVersion: 37,
    title: "Launch plan",
    provenance: {
      mode: "work",
      hostId: "local",
      projectId: "22222222-2222-4222-8222-222222222222",
      threadId: "33333333-3333-4333-8333-333333333333",
      actor: { kind: "local-user", actorId: "55555555-5555-4555-8555-555555555555" },
      providerInstanceId: "44444444-4444-4444-8444-444444444444",
      modelId: "octant-test-model",
      createdAt: "2026-08-01T21:00:00.000Z",
    },
    sourceManifest: [],
    blocks,
  } as unknown as CanvasDefinition;
}

/** The browser seam, faked: one PNG per frame, or one PDF. */
function fakeRenderer(requests: CanvasExportPictureRequest[]): CanvasExportRenderer {
  return {
    available: async () => true,
    renderPictures: async (request) => {
      requests.push(request);
      const subject = request.subject;
      const deckSlides = (): number => {
        if (subject.kind !== "slides") return 0;
        const deck = subject.definition.blocks.find((block) => block.kind === "deck");
        return deck?.kind === "deck"
          ? canvasDeckSlideBlocks(deck, subject.definition.blocks).length
          : 0;
      };
      const count =
        subject.kind === "frames"
          ? subject.frames.length
          : subject.kind === "slides"
            ? deckSlides() + (subject.frames?.length ?? 0)
            : 1;
      return {
        kind: "rendered",
        files:
          request.format === "pdf"
            ? [new TextEncoder().encode("%PDF-fake")]
            : Array.from({ length: count }, (_, index) => Uint8Array.of(137, 80, 78, 71, index)),
      };
    },
  };
}

function pictureRequest(format: "png" | "pdf" | "pptx") {
  return decodeCanvasExportPrepareRequest({
    ...prepareRequest(FOLDER_EXPORT_TARGET_ID),
    format,
  });
}

describe("canvas export service", () => {
  it("offers an export destination through activation and publishes only its approved payload", async () => {
    const target: CanvasExportTarget = {
      contribution: decodeCanvasExportContribution({
        schemaVersion: 1,
        kind: "canvas-export-contribution",
        targetId: "example-page-host",
        label: "Example page host",
        formats: ["markdown", "html"],
      }),
      describeDestination: async () => ({
        host: "pages.example",
        account: "Example",
        note: "This host can read it once published.",
      }),
      exportDocument: async (output) => {
        const response = await fetch(
          new Request("https://pages.example/api/pages", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              title: output.title,
              format: output.format,
              body: "body" in output ? output.body : "",
            }),
          }),
        );
        const body = (await response.json()) as { readonly url: string };
        return { kind: "receipt", receipt: { kind: "link", href: body.url } };
      },
    };
    let facts: CanvasExportActivationFacts = {
      installed: false,
      trusted: false,
      desiredEnabled: false,
      effectiveState: { kind: "blocked", reason: "waiting" },
      connected: true,
    };
    const { service, eventStore, connection } = harness(() => [{ target, facts }]);
    const upload = vi.fn(async (_input: Request) =>
      Response.json({ url: "https://pages.example/launch", id: "page-1" }, { status: 201 }),
    );
    const originalFetch = globalThis.fetch;
    vi.stubGlobal("fetch", upload);
    try {
      expect((await service.offers(canvasId))?.targets).toEqual([]);
      facts = { ...facts, installed: true };
      expect((await service.offers(canvasId))?.targets).toEqual([]);
      facts = { ...facts, trusted: true };
      expect((await service.offers(canvasId))?.targets).toEqual([]);
      facts = { ...facts, desiredEnabled: true };
      expect((await service.offers(canvasId))?.targets).toEqual([]);
      facts = { ...facts, effectiveState: { kind: "effective" } };
      expect((await service.offers(canvasId))?.targets).toMatchObject([
        { targetId: "example-page-host", status: "ready" },
      ]);

      const prepared = await service.prepare(prepareRequest("example-page-host"), true);
      expect(prepared.kind).toBe("approval");
      expect(upload).not.toHaveBeenCalled();
      expect(eventStore.replay()).toEqual([]);
      if (prepared.kind !== "approval") throw new Error("Expected a held export card.");
      expect(prepared.card.destinationNote).toContain("host can read it");
      await service.decide({
        canvasId,
        approvalId: prepared.card.approvalId,
        decision: "denied",
        permitted: true,
        actor: localActor,
      });
      expect(upload).not.toHaveBeenCalled();

      const accepted = await service.prepare(prepareRequest("example-page-host"), true);
      if (accepted.kind !== "approval") throw new Error("Expected a held export card.");
      const delivery = await service.decide({
        canvasId,
        approvalId: accepted.card.approvalId,
        decision: "approved",
        permitted: true,
        actor: localActor,
      });
      expect(delivery).toMatchObject({
        kind: "exported",
        record: {
          outcome: {
            kind: "receipt",
            receipt: { kind: "link", href: "https://pages.example/launch" },
          },
        },
      });
      expect(upload).toHaveBeenCalledTimes(1);
      expect(upload.mock.calls[0]?.[0]?.url).toBe("https://pages.example/api/pages");
      expect(await upload.mock.calls[0]?.[0]?.json()).toEqual({
        title: accepted.card.title,
        format: accepted.card.format,
        body: accepted.card.payload,
      });
      expect(eventStore.replay()).toHaveLength(1);

      const revoked = await service.prepare(prepareRequest("example-page-host"), true);
      if (revoked.kind !== "approval") throw new Error("Expected a held export card.");
      facts = { ...facts, desiredEnabled: false };
      expect(
        await service.decide({
          canvasId,
          approvalId: revoked.card.approvalId,
          decision: "approved",
          permitted: true,
          actor: localActor,
        }),
      ).toMatchObject({ kind: "refused", code: "not-offered" });
      expect(upload).toHaveBeenCalledTimes(1);
    } finally {
      vi.stubGlobal("fetch", originalFetch);
      connection.close();
    }
  });

  it("keeps a design the deck does not place as its own sheets after the slides", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    const blocks = [
      {
        blockId: "site",
        schemaVersion: 26,
        kind: "design",
        title: "Site",
        size: "phone",
        theme: "none",
        frames: [{ frameId: "home", title: "Home", html: "<h1>Home</h1>" }],
      },
      {
        blockId: "signups",
        schemaVersion: 1,
        kind: "metric",
        label: "Weekly signups",
        value: 1284,
      },
      {
        blockId: "visits",
        schemaVersion: 1,
        kind: "metric",
        label: "Weekly visits",
        value: 9021,
      },
      {
        blockId: "deck",
        schemaVersion: 26,
        kind: "deck",
        title: "Launch review",
        slides: [
          { slideId: "a", blockId: "signups" },
          { slideId: "b", blockId: "visits" },
        ],
      },
    ];
    const doc: CanvasExportDocument = {
      ...document(),
      definition: deckDefinition(blocks),
      blocks: blocks as unknown as ReadonlyArray<CanvasBlock>,
    };
    const { registration } = exportFolder();
    const { service, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      { doc, renderer: fakeRenderer(requests) },
    );
    const prepared = await service.prepare(pictureRequest("png"), true);
    if (prepared.kind !== "approval") throw new Error("expected an approval");
    const subject = requests[0]?.subject;
    if (subject?.kind !== "slides") throw new Error("expected a slides subject");
    expect(subject.deckBlockId).toBe("deck");
    expect(prepared.card.destinationNote).toContain(
      "Only the slides and any separate device frames",
    );
    // The design the deck does not place keeps its own sheet after the slides.
    expect(subject.frames?.[0]).toMatchObject({ width: 390, height: 844 });
    expect(prepared.card.files?.map((file) => file.name)).toEqual([
      "Launch plan 1.png",
      "Launch plan 2.png",
      "Launch plan 3.png",
    ]);
    // That sheet is a design's frame, drawn as written.
    expect(prepared.card.drawsDesignFrames).toBe(true);
    const pdf = await service.prepare(pictureRequest("pdf"), true);
    if (pdf.kind !== "approval") throw new Error("expected an approval");
    expect(pdf.card.pages).toBe(3);
    connection.close();
  });

  it("draws one frame still for the window that asked, journaling nothing", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    const blocks = [
      {
        blockId: "site",
        schemaVersion: 26,
        kind: "design",
        title: "Site",
        size: "phone",
        theme: "none",
        frames: [
          { frameId: "home", title: "Home", html: "<h1>Home</h1>" },
          { frameId: "about", title: "About", html: "<h1>About</h1>" },
        ],
      },
      {
        blockId: "app",
        schemaVersion: 26,
        kind: "design",
        title: "App",
        size: "phone",
        theme: "none",
        runsScript: true,
        frames: [{ frameId: "start", title: "Start", html: "<h1>Start</h1>" }],
      },
      {
        blockId: "page",
        schemaVersion: 26,
        kind: "design",
        title: "Page",
        size: "document",
        theme: "none",
        frames: [{ frameId: "body", title: "Body", html: "<h1>Body</h1>" }],
      },
    ];
    const doc: CanvasExportDocument = {
      ...document(),
      definition: deckDefinition(blocks),
      blocks: blocks as unknown as ReadonlyArray<CanvasBlock>,
    };
    const { service, eventStore, connection } = harness(undefined, {
      doc,
      renderer: fakeRenderer(requests),
    });
    // A document-size design has no frame of a fixed size to draw.
    expect(
      await service.framePicture({
        canvasId,
        versionId,
        blockId: "page",
        frameId: "body",
        frameTheme: undefined,
      }),
    ).toMatchObject({
      kind: "refused",
      code: "unavailable",
      message: "A document-size design has no frame picture. Export it whole.",
    });
    expect(requests).toEqual([]);
    const picture = await service.framePicture({
      canvasId,
      versionId,
      blockId: "site",
      frameId: "about",
      frameTheme: undefined,
    });
    expect(picture).toMatchObject({ kind: "picture", title: "About" });
    expect(requests[0]?.format).toBe("png");
    const subject = requests[0]?.subject;
    if (subject?.kind !== "frames") throw new Error("expected a frames subject");
    expect(subject.frames).toHaveLength(1);
    expect(subject.frames[0]).toMatchObject({ sandbox: "", width: 390, height: 844 });
    expect(subject.frames[0]?.page).toContain("About");
    expect(subject.frames[0]?.page).not.toContain("Home");
    // A running design is drawn as Studio's Design draws it: still.
    const still = await service.framePicture({
      canvasId,
      versionId,
      blockId: "app",
      frameId: "start",
      frameTheme: undefined,
    });
    expect(still.kind).toBe("picture");
    const running = requests[1]?.subject;
    if (running?.kind !== "frames") throw new Error("expected a frames subject");
    expect(running.frames[0]?.sandbox).toBe("");
    expect(
      await service.framePicture({
        canvasId,
        versionId,
        blockId: "site",
        frameId: "missing",
        frameTheme: undefined,
      }),
    ).toMatchObject({ kind: "refused", code: "unavailable" });
    expect(eventStore.replay()).toEqual([]);
    connection.close();
  });

  it("says why this computer drew no frame picture: busy with others, or past its deadline", async () => {
    const blocks = [
      {
        blockId: "site",
        schemaVersion: 26,
        kind: "design",
        title: "Site",
        size: "phone",
        theme: "none",
        frames: [{ frameId: "home", title: "Home", html: "<h1>Home</h1>" }],
      },
    ];
    const doc: CanvasExportDocument = {
      ...document(),
      definition: deckDefinition(blocks),
      blocks: blocks as unknown as ReadonlyArray<CanvasBlock>,
    };
    // The renderer gives every picture its turn and its deadline; a frame
    // picture says which one it met, as a slide and an export do.
    for (const [reason, message] of [
      ["busy", "This computer is drawing other pictures. Try again in a moment."],
      ["timed-out", "The browser took too long to draw this frame."],
    ] as const) {
      const { service, eventStore, connection } = harness(undefined, {
        doc,
        renderer: {
          available: async () => true,
          renderPictures: async () => ({ kind: "unavailable", reason }),
        },
      });
      expect(
        await service.framePicture({
          canvasId,
          versionId,
          blockId: "site",
          frameId: "home",
          frameTheme: undefined,
        }),
      ).toEqual({ kind: "refused", code: "unavailable", message });
      expect(eventStore.replay()).toEqual([]);
      connection.close();
    }
  });

  it("exports only the chosen frames of one design, in its order, and journals which", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    const blocks = [
      {
        blockId: "site",
        schemaVersion: 26,
        kind: "design",
        title: "Site",
        size: "phone",
        theme: "none",
        frames: [
          { frameId: "home", title: "Home", html: "<h1>Home</h1>" },
          { frameId: "about", title: "About", html: "<h1>About</h1>" },
          { frameId: "pricing", title: "Pricing", html: "<h1>Pricing</h1>" },
        ],
      },
      {
        blockId: "app",
        schemaVersion: 26,
        kind: "design",
        title: "App",
        size: "phone",
        theme: "none",
        runsScript: true,
        frames: [{ frameId: "start", title: "Start", html: "<h1>Start</h1>" }],
      },
    ];
    const doc: CanvasExportDocument = {
      ...document(),
      definition: deckDefinition(blocks),
      blocks: blocks as unknown as ReadonlyArray<CanvasBlock>,
    };
    const { folder, registration } = exportFolder();
    const { service, eventStore, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      { doc, renderer: fakeRenderer(requests) },
    );
    const chosen = (format: "png" | "pdf", blockId: string, frameIds: ReadonlyArray<string>) =>
      decodeCanvasExportPrepareRequest({
        ...prepareRequest(FOLDER_EXPORT_TARGET_ID),
        format,
        frames: { blockId, frameIds },
      });

    const prepared = await service.prepare(chosen("png", "site", ["pricing", "home"]), true);
    if (prepared.kind !== "approval") throw new Error("expected an approval");
    const subject = requests[0]?.subject;
    if (subject?.kind !== "frames") throw new Error("expected a frames subject");
    // Drawn in the design's order, and nothing else on the Canvas beside them.
    expect(subject.frames.map((frame) => frame.page.includes('id="home"'))).toEqual([true, false]);
    expect(subject.frames[1]?.page).toContain('id="pricing"');
    expect(subject.frames.some((frame) => frame.page.includes('id="about"'))).toBe(false);
    expect(prepared.card.frames).toEqual({ blockId: "site", frameIds: ["pricing", "home"] });
    expect(prepared.card.drawsDesignFrames).toBe(true);
    expect(prepared.card.files).toHaveLength(2);

    const exported = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });
    expect(exported.kind).toBe("exported");
    expect(readdirSync(folder)).toHaveLength(2);
    expect(eventStore.replay()[0]?.frames).toEqual({
      blockId: "site",
      frameIds: ["pricing", "home"],
    });

    const pdf = await service.prepare(chosen("pdf", "site", ["about"]), true);
    if (pdf.kind !== "approval") throw new Error("expected an approval");
    expect(pdf.card.pages).toBe(1);

    // A running design is one program, and a frame must be the design's own.
    expect(await service.prepare(chosen("png", "app", ["start"]), true)).toMatchObject({
      kind: "refused",
      code: "refused",
    });
    expect(await service.prepare(chosen("png", "site", ["missing"]), true)).toMatchObject({
      kind: "refused",
      code: "malformed",
    });
    // Only a picture of frames chooses some.
    expect(() =>
      decodeCanvasExportPrepareRequest({
        ...prepareRequest(FOLDER_EXPORT_TARGET_ID),
        format: "html",
        frames: { blockId: "site", frameIds: ["home"] },
      }),
    ).toThrow();
    expect(() => chosen("png", "site", ["home", "home"])).toThrow();
    connection.close();
  });

  it("draws a frame's images in its picture, a chosen-frames export, and a whole design's export", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    const site = {
      blockId: "site",
      schemaVersion: 26,
      kind: "design",
      title: "Site",
      size: "phone",
      theme: "none",
      assets: [{ assetId: "shot", source: { kind: "project-file", path: "screens/home.png" } }],
      frames: [
        { frameId: "home", title: "Home", html: '<img src="octant-asset:shot" alt="Home">' },
        { frameId: "about", title: "About", html: "<h1>About</h1>" },
      ],
    };
    const doc: CanvasExportDocument = {
      ...document(),
      definition: deckDefinition([site]),
      blocks: [site] as unknown as ReadonlyArray<CanvasBlock>,
    };
    const resolveDesignAssets = vi.fn(async () => [
      {
        assetId: "shot" as never,
        status: "resolved" as const,
        mediaType: "image/png" as const,
        data: "iVBORw0KGgo=",
      },
    ]);
    const { registration } = exportFolder();
    const { service, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      { doc, renderer: fakeRenderer(requests), resolveDesignAssets },
    );
    // Copy as PNG and the marks picture draw one frame through this.
    expect(
      await service.framePicture({
        canvasId,
        versionId: doc.versionId,
        blockId: "site",
        frameId: "home",
        frameTheme: undefined,
      }),
    ).toMatchObject({ kind: "picture" });
    const chosen = decodeCanvasExportPrepareRequest({
      ...prepareRequest(FOLDER_EXPORT_TARGET_ID),
      format: "pdf",
      frames: { blockId: "site", frameIds: ["home"] },
    });
    expect(await service.prepare(chosen, true)).toMatchObject({ kind: "approval" });
    expect(await service.prepare(pictureRequest("png"), true)).toMatchObject({
      kind: "approval",
    });
    expect(requests).toHaveLength(3);
    for (const request of requests) {
      if (request.subject.kind !== "frames") throw new Error("expected a frames subject");
      const home = request.subject.frames[0]?.page ?? "";
      expect(home).toContain('id="home"');
      // The image the person sees, not the dashed placeholder drawn in its place.
      expect(home).toContain("data:image/png;base64,iVBORw0KGgo=");
      expect(home).not.toContain("data:image/svg+xml;base64,");
    }
    expect(resolveDesignAssets).toHaveBeenCalledWith(
      expect.objectContaining({ blockId: "site" }),
      doc.definition?.provenance,
      { canvasId, versionId: doc.versionId, marks: "labelled" },
    );
    connection.close();
  });

  it("draws a frame picture in the one turn every picture shares, and says when that turn is full", async () => {
    const site = {
      blockId: "site",
      schemaVersion: 26,
      kind: "design",
      title: "Site",
      size: "phone",
      theme: "none",
      frames: [{ frameId: "home", title: "Home", html: "<h1>Home</h1>" }],
    };
    const doc: CanvasExportDocument = {
      ...document(),
      definition: deckDefinition([site]),
      blocks: [site] as unknown as ReadonlyArray<CanvasBlock>,
    };
    const waiting: Array<() => void> = [];
    let drawing = 0;
    let mostAtOnce = 0;
    // The renderer's own turn, with a browser that holds until the test lets
    // it go and then fails, so no real browser starts.
    const renderer = createPlaywrightCanvasPreviewRenderer({
      webAssetsPath: "/nonexistent/web/dist",
      executableCandidates: ["/nonexistent/chromium"],
      executable: async () => true,
      launch: async () => {
        drawing += 1;
        mostAtOnce = Math.max(mostAtOnce, drawing);
        await new Promise<void>((resolve) => waiting.push(resolve));
        drawing -= 1;
        throw new Error("Let go by the test.");
      },
    });
    const { registration } = exportFolder();
    const { service, eventStore, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      { doc, renderer },
    );
    const draw = () =>
      service.framePicture({
        canvasId,
        versionId: doc.versionId,
        blockId: "site",
        frameId: "home",
        frameTheme: undefined,
      });
    const asked = Array.from({ length: CANVAS_PICTURE_DRAWINGS_WAITING + 1 }, draw);
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    // One draws and the rest wait for it, so one more frame picture is
    // refused at once, with the reason the person reads.
    expect(await draw()).toEqual({
      kind: "refused",
      code: "unavailable",
      message: "This computer is drawing other pictures. Try again in a moment.",
    });
    // The turn is the one an export's or a slide's picture takes too.
    await expect(
      renderer.renderPictures({
        format: "png",
        theme: "light",
        subject: {
          kind: "frames",
          frames: [{ page: "<p>a</p>", sandbox: "", width: 10, height: 10 }],
        },
      }),
    ).resolves.toEqual({ kind: "unavailable", reason: "busy" });
    // Each waits for the one before it to end.
    for (let turn = 1; turn <= asked.length; turn += 1) {
      await vi.waitFor(() => expect(waiting).toHaveLength(turn));
      waiting[turn - 1]?.();
    }
    for (const outcome of await Promise.all(asked)) {
      expect(outcome).toEqual({
        kind: "refused",
        code: "unavailable",
        message: "The browser could not draw this frame.",
      });
    }
    expect(mostAtOnce).toBe(1);
    // With none waiting, the next is drawn rather than refused as busy.
    const next = draw();
    await vi.waitFor(() => expect(waiting).toHaveLength(asked.length + 1));
    waiting.at(-1)?.();
    expect(await next).toMatchObject({
      kind: "refused",
      message: "The browser could not draw this frame.",
    });
    expect(eventStore.replay()).toEqual([]);
    connection.close();
  });

  it("gives each page of a multi-frame export its own image budget, resolving only the images drawn", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    // Three images, each too large to share one picture's budget with
    // another, but each well within a page's own.
    const big = "A".repeat(3_000_000);
    const screens = ["one", "two", "three"];
    const site = {
      blockId: "site",
      schemaVersion: 26,
      kind: "design",
      title: "Site",
      size: "phone",
      theme: "none",
      assets: screens.map((id) => ({
        assetId: id,
        source: { kind: "project-file", path: `screens/${id}.png` },
      })),
      frames: screens.map((id) => ({
        frameId: id,
        title: id,
        html: `<img src="octant-asset:${id}" alt="${id}">`,
      })),
    };
    // A second design the chosen frames leave out, whose image nothing draws.
    const other = {
      blockId: "other",
      schemaVersion: 26,
      kind: "design",
      title: "Other",
      size: "phone",
      theme: "none",
      assets: [{ assetId: "unused", source: { kind: "project-file", path: "screens/unused.png" } }],
      frames: [{ frameId: "x", title: "X", html: '<img src="octant-asset:unused" alt="X">' }],
    };
    const doc: CanvasExportDocument = {
      ...document(),
      definition: deckDefinition([site, other]),
      blocks: [site, other] as unknown as ReadonlyArray<CanvasBlock>,
    };
    const resolveDesignAssets = vi.fn(
      async (block: Pick<CanvasDesignBlock, "blockId" | "assets">) =>
        (block.assets ?? []).map((asset) => ({
          assetId: asset.assetId,
          status: "resolved" as const,
          mediaType: "image/png" as const,
          data: big,
        })),
    );
    const { registration } = exportFolder();
    const { service, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      { doc, renderer: fakeRenderer(requests), resolveDesignAssets },
    );
    const chosen = decodeCanvasExportPrepareRequest({
      ...prepareRequest(FOLDER_EXPORT_TARGET_ID),
      format: "pdf",
      frames: { blockId: "site", frameIds: screens },
    });
    const prepared = await service.prepare(chosen, true);
    expect(prepared).toMatchObject({ kind: "approval" });
    if (prepared.kind !== "approval") throw new Error("expected an approval");
    expect(prepared.card.imagesLeftOut).toBeUndefined();
    const subject = requests[0]?.subject;
    if (subject?.kind !== "frames") throw new Error("expected a frames subject");
    expect(subject.frames).toHaveLength(3);
    for (const frame of subject.frames) {
      expect(frame.page).toContain(`data:image/png;base64,${big.slice(0, 64)}`);
      expect(frame.page).not.toContain("data:image/svg+xml;base64,");
    }
    // Only the drawn design's named images are resolved.
    expect(resolveDesignAssets).toHaveBeenCalledTimes(1);
    expect(resolveDesignAssets.mock.calls[0]?.[0].blockId).toBe("site");

    // One chosen frame resolves the one image it names.
    resolveDesignAssets.mockClear();
    const one = decodeCanvasExportPrepareRequest({
      ...prepareRequest(FOLDER_EXPORT_TARGET_ID),
      format: "png",
      frames: { blockId: "site", frameIds: ["two"] },
    });
    expect(await service.prepare(one, true)).toMatchObject({ kind: "approval" });
    expect(resolveDesignAssets.mock.calls.map(([block]) => block.assets)).toEqual([
      [site.assets[1]],
    ]);
    connection.close();
  });

  it("says how many images an export left out once its pages pass the export's own bound", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    // Five pages of one image each fit a page apiece; together they pass
    // the four pages' worth an export may carry, so the last is left out.
    const big = "A".repeat(5_000_000);
    const screens = ["a", "b", "c", "d", "e"];
    const site = {
      blockId: "site",
      schemaVersion: 26,
      kind: "design",
      title: "Site",
      size: "phone",
      theme: "none",
      assets: [{ assetId: "shot", source: { kind: "project-file", path: "screens/shot.png" } }],
      frames: screens.map((id) => ({
        frameId: id,
        title: id,
        html: '<img src="octant-asset:shot" alt="Shot">',
      })),
    };
    const doc: CanvasExportDocument = {
      ...document(),
      definition: deckDefinition([site]),
      blocks: [site] as unknown as ReadonlyArray<CanvasBlock>,
    };
    const resolveDesignAssets = vi.fn(async () => [
      {
        assetId: "shot" as never,
        status: "resolved" as const,
        mediaType: "image/png" as const,
        data: big,
      },
    ]);
    const { registration } = exportFolder();
    const { service, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      { doc, renderer: fakeRenderer(requests), resolveDesignAssets },
    );
    const prepared = await service.prepare(pictureRequest("pdf"), true);
    if (prepared.kind !== "approval") throw new Error("expected an approval");
    expect(prepared.card.imagesLeftOut).toBe(1);
    const subject = requests[0]?.subject;
    if (subject?.kind !== "frames") throw new Error("expected a frames subject");
    const drawn = subject.frames.map((frame) =>
      frame.page.includes(`data:image/png;base64,${big.slice(0, 64)}`),
    );
    expect(drawn).toEqual([true, true, true, true, false]);
    connection.close();
  });

  it("draws a deck block as one picture per slide, a design slide showing its named frame", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    const doc: CanvasExportDocument = {
      ...document(),
      definition: {
        schemaVersion: 26,
        title: "Launch plan",
        provenance: {
          mode: "work",
          hostId: "local",
          projectId: "22222222-2222-4222-8222-222222222222",
          threadId: "33333333-3333-4333-8333-333333333333",
          actor: { kind: "local-user", actorId: "55555555-5555-4555-8555-555555555555" },
          providerInstanceId: "44444444-4444-4444-8444-444444444444",
          modelId: "octant-test-model",
          createdAt: "2026-08-01T21:00:00.000Z",
        },
        sourceManifest: [],
        blocks: [
          {
            blockId: "site",
            schemaVersion: 26,
            kind: "design",
            title: "Site",
            size: "phone",
            theme: "none",
            frames: [
              { frameId: "home", title: "Home", html: "<h1>Home</h1>" },
              { frameId: "about", title: "About", html: "<h1>About</h1>" },
            ],
          },
          {
            blockId: "signups",
            schemaVersion: 1,
            kind: "metric",
            label: "Weekly signups",
            value: 1284,
          },
          {
            blockId: "deck",
            schemaVersion: 26,
            kind: "deck",
            title: "Launch review",
            slides: [
              { slideId: "a", blockId: "site", frameId: "about" },
              { slideId: "b", blockId: "signups" },
            ],
          },
        ] as unknown as CanvasDefinition["blocks"],
      } as unknown as CanvasDefinition,
      blocks: [
        {
          blockId: "site",
          schemaVersion: 26,
          kind: "design",
          title: "Site",
          size: "phone",
          theme: "none",
          frames: [
            { frameId: "home", title: "Home", html: "<h1>Home</h1>" },
            { frameId: "about", title: "About", html: "<h1>About</h1>" },
          ],
        },
        {
          blockId: "signups",
          schemaVersion: 1,
          kind: "metric",
          label: "Weekly signups",
          value: 1284,
        },
        {
          blockId: "deck",
          schemaVersion: 26,
          kind: "deck",
          title: "Launch review",
          slides: [
            { slideId: "a", blockId: "site", frameId: "about" },
            { slideId: "b", blockId: "signups" },
          ],
        },
      ] as unknown as ReadonlyArray<CanvasBlock>,
    };
    const { registration } = exportFolder();
    const { service, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      { doc, renderer: fakeRenderer(requests) },
    );

    const prepared = await service.prepare(pictureRequest("png"), true);
    expect(prepared).toMatchObject({ kind: "approval" });
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }
    // The subject is the whole Canvas and the deck the page draws, so each
    // slide is drawn as Present draws it; the design the deck places is not
    // drawn again on a sheet of its own.
    const subject = requests[0]?.subject;
    if (subject?.kind !== "slides") throw new Error("expected a slides subject");
    expect(subject.deckBlockId).toBe("deck");
    expect(subject.definition.blocks.map((block) => block.kind)).toEqual([
      "design",
      "metric",
      "deck",
    ]);
    expect(subject).not.toHaveProperty("frames");
    expect(subject).not.toHaveProperty("designPages");
    expect(prepared.card.files).toHaveLength(2);
    expect(prepared.card.drawsDesignFrames).toBe(true);
    connection.close();
  });

  it("draws a deck's slide as a PNG for a reader, the whole deck once for every slide", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    const blocks = [
      {
        blockId: "signups",
        schemaVersion: 1,
        kind: "metric",
        label: "Weekly signups",
        value: 1284,
      },
      { blockId: "churn", schemaVersion: 1, kind: "metric", label: "Churn", value: 2 },
      {
        blockId: "deck",
        schemaVersion: 26,
        kind: "deck",
        title: "Launch review",
        slides: [
          { slideId: "a", blockId: "signups" },
          { slideId: "b", blockId: "churn" },
        ],
      },
    ];
    const doc: CanvasExportDocument = {
      ...document(),
      blocks: blocks as unknown as ReadonlyArray<CanvasBlock>,
      definition: deckDefinition(blocks),
    };
    const { service, eventStore, connection } = harness(undefined, {
      doc,
      renderer: fakeRenderer(requests),
    });
    const ask = (slideId: string, deckBlockId = "deck") =>
      service.slidePicture({
        canvasId,
        versionId,
        deckBlockId: decodeCanvasBlockId(deckBlockId),
        slideId,
        frameTheme: undefined,
      });
    expect(await ask("b")).toEqual({
      kind: "drawn",
      png: Uint8Array.of(137, 80, 78, 71, 1),
      position: 2,
    });
    expect(await ask("a")).toEqual({
      kind: "drawn",
      png: Uint8Array.of(137, 80, 78, 71, 0),
      position: 1,
    });
    // One drawing of the version serves every slide a reader steps to.
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      format: "png",
      theme: "light",
      subject: { kind: "slides", deckBlockId: "deck" },
    });
    // A slide or deck the version does not hold is answered, not drawn.
    expect(await ask("missing")).toMatchObject({ kind: "unavailable" });
    expect(await ask("a", "signups")).toMatchObject({ kind: "unavailable" });
    expect(requests).toHaveLength(1);
    // Drawing a slide is a read: nothing is held for approval or journaled.
    expect(eventStore.replay()).toEqual([]);
    connection.close();
  });

  it("draws a slide that runs script from its running page, and its still for a share", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    const blocks = [
      {
        blockId: "orbit",
        schemaVersion: 52,
        kind: "design",
        title: "Orbit",
        size: "slide",
        runsScript: true,
        frames: [
          { frameId: "intro", title: "Intro", html: "<p>Intro</p>" },
          {
            frameId: "scene",
            title: "Scene",
            html: '<p id="count">0</p><script>document.getElementById("count").textContent = "1";</script>',
          },
        ],
      },
      { blockId: "churn", schemaVersion: 1, kind: "metric", label: "Churn", value: 2 },
      {
        blockId: "deck",
        schemaVersion: 52,
        kind: "deck",
        title: "Launch review",
        slides: [
          { slideId: "a", blockId: "orbit", frameId: "scene" },
          { slideId: "b", blockId: "churn" },
        ],
      },
    ];
    const { service, eventStore, connection } = harness(undefined, {
      doc: {
        ...document(),
        blocks: blocks as unknown as ReadonlyArray<CanvasBlock>,
        definition: deckDefinition(blocks),
      },
      renderer: fakeRenderer(requests),
    });
    expect(
      await service.slidePicture({
        canvasId,
        versionId,
        deckBlockId: decodeCanvasBlockId("deck"),
        slideId: "a",
        frameTheme: undefined,
      }),
    ).toMatchObject({ kind: "drawn", position: 1 });
    // The slide's page is the design's running page, started at the frame
    // the slide shows, so the picture is its still.
    const subject = requests[0]?.subject;
    const pages = subject?.kind === "slides" ? (subject.designPages ?? []) : [];
    expect(pages.map(({ blockId, frameId }) => ({ blockId, frameId }))).toEqual([
      { blockId: "orbit", frameId: "scene" },
    ]);
    expect(pages[0]?.html).toContain('id="scene" data-start');
    expect(pages[0]?.html).toContain('document.getElementById("count")');
    // A share's still is the same drawing, named by its slide.
    const stills = await service.shareStills({ canvasId, versionId }, [
      { kind: "slide-still", deckBlockId: decodeCanvasBlockId("deck"), slideId: "a" as never },
    ]);
    expect([...stills.keys()]).toEqual(["slide-still:deck:a"]);
    expect(stills.get("slide-still:deck:a")).toEqual(Uint8Array.of(137, 80, 78, 71, 0));
    expect(requests).toHaveLength(1);
    expect(eventStore.replay()).toEqual([]);
    connection.close();
  });

  it("draws a share's stills from the blocks it carries, leaving a discarded direction behind", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    const blocks = [
      {
        blockId: "orbit",
        schemaVersion: 52,
        kind: "design",
        title: "Orbit",
        size: "slide",
        runsScript: true,
        data: [{ name: "sales", blockId: "sales" }],
        frames: [
          {
            frameId: "scene",
            title: "Scene",
            html: '<p id="total"></p><script>document.getElementById("total").textContent = "1";</script>',
          },
        ],
      },
      {
        blockId: "sales",
        schemaVersion: 1,
        kind: "table",
        columns: [
          { id: "month", label: "Month", type: "text" },
          { id: "revenue", label: "Revenue", type: "number" },
        ],
        rows: [["May", 987654]],
      },
      { blockId: "churn", schemaVersion: 1, kind: "metric", label: "Churn", value: 2 },
      {
        blockId: "deck",
        schemaVersion: 52,
        kind: "deck",
        title: "Launch review",
        slides: [
          { slideId: "a", blockId: "orbit", frameId: "scene" },
          { slideId: "b", blockId: "churn" },
        ],
      },
    ];
    const definition = {
      ...deckDefinition(blocks),
      directions: [
        {
          directionId: "old-numbers",
          name: "Old numbers",
          status: "discarded",
          origin: { versionId, sequence: 1, blockId: "sales" },
          blockIds: ["sales"],
        },
      ],
    } as unknown as CanvasDefinition;
    const { service, connection } = harness(undefined, {
      doc: {
        ...document(),
        blocks: blocks as unknown as ReadonlyArray<CanvasBlock>,
        definition,
      },
      renderer: fakeRenderer(requests),
    });
    const pageOf = (index: number) => {
      const subject = requests[index]?.subject;
      return subject?.kind === "slides" ? (subject.designPages?.[0]?.html ?? "") : "";
    };
    // A reader of the version draws the slide's page with the table it reads.
    expect(
      await service.slidePicture({
        canvasId,
        versionId,
        deckBlockId: decodeCanvasBlockId("deck"),
        slideId: "a",
        frameTheme: undefined,
      }),
    ).toMatchObject({ kind: "drawn", position: 1 });
    expect(pageOf(0)).toContain("987654");
    // A share leaves the discarded direction's table behind, and so does its still.
    const stills = await service.shareStills({ canvasId, versionId }, [
      { kind: "slide-still", deckBlockId: decodeCanvasBlockId("deck"), slideId: "a" as never },
    ]);
    expect([...stills.keys()]).toEqual(["slide-still:deck:a"]);
    expect(requests).toHaveLength(2);
    expect(pageOf(1)).not.toContain("987654");
    const shared = requests[1]?.subject;
    expect(
      shared?.kind === "slides" ? shared.definition.blocks.map((block) => block.blockId) : [],
    ).toEqual(["orbit", "churn", "deck"]);
    connection.close();
  });

  it("draws a document design's slide from the frame it names alone", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    const blocks = [
      {
        blockId: "report",
        schemaVersion: 52,
        kind: "design",
        title: "Report",
        size: "document",
        runsScript: true,
        frames: [
          { frameId: "summary", title: "Summary", html: "<h1>Summary</h1>" },
          {
            frameId: "detail",
            title: "Detail",
            html: '<p id="detail">Detail</p><script>document.body.dataset.ready = "yes";</script>',
          },
        ],
      },
      { blockId: "churn", schemaVersion: 1, kind: "metric", label: "Churn", value: 2 },
      {
        blockId: "deck",
        schemaVersion: 52,
        kind: "deck",
        title: "Launch review",
        slides: [
          { slideId: "a", blockId: "report", frameId: "detail" },
          { slideId: "b", blockId: "churn" },
        ],
      },
    ];
    const { service, connection } = harness(undefined, {
      doc: {
        ...document(),
        blocks: blocks as unknown as ReadonlyArray<CanvasBlock>,
        definition: deckDefinition(blocks),
      },
      renderer: fakeRenderer(requests),
    });
    expect(
      await service.slidePicture({
        canvasId,
        versionId,
        deckBlockId: decodeCanvasBlockId("deck"),
        slideId: "a",
        frameTheme: undefined,
      }),
    ).toMatchObject({ kind: "drawn", position: 1 });
    // The still is the frame the slide shows, as Present runs it, not the
    // top of the document above it.
    const subject = requests[0]?.subject;
    const html = subject?.kind === "slides" ? (subject.designPages?.[0]?.html ?? "") : "";
    expect(html).toContain('<div class="octant-frame" id="detail" data-start>');
    expect(html).toContain(".octant-frame:not([data-start]) { display: none; }");
    connection.close();
  });

  it("draws a workspace-themed running slide in the theme its picture is drawn in", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    const blocks = [
      {
        blockId: "report",
        schemaVersion: 52,
        kind: "design",
        title: "Report",
        size: "document",
        theme: "workspace",
        runsScript: true,
        frames: [
          {
            frameId: "summary",
            title: "Summary",
            html: '<h1>Summary</h1><script>document.body.dataset.ready = "yes";</script>',
          },
        ],
      },
      { blockId: "churn", schemaVersion: 1, kind: "metric", label: "Churn", value: 2 },
      {
        blockId: "deck",
        schemaVersion: 52,
        kind: "deck",
        title: "Launch review",
        slides: [
          { slideId: "a", blockId: "report", frameId: "summary" },
          { slideId: "b", blockId: "churn" },
        ],
      },
    ];
    const { service, connection } = harness(undefined, {
      doc: {
        ...document(),
        blocks: blocks as unknown as ReadonlyArray<CanvasBlock>,
        definition: deckDefinition(blocks),
      },
      renderer: fakeRenderer(requests),
    });
    const ask = (frameTheme: CanvasExportFrameTheme | undefined) =>
      service.slidePicture({
        canvasId,
        versionId,
        deckBlockId: decodeCanvasBlockId("deck"),
        slideId: "a",
        frameTheme,
      });
    const pageOf = (index: number) => {
      const subject = requests[index]?.subject;
      return subject?.kind === "slides" ? (subject.designPages?.[0]?.html ?? "") : "";
    };
    // A dark window's copy draws the page dark, as Present runs it there.
    expect(await ask({ scheme: "dark", tokens: [["--oct-bg", "#101010"]] })).toMatchObject({
      kind: "drawn",
    });
    expect(requests[0]?.theme).toBe("dark");
    expect(pageOf(0)).toContain(":root { color-scheme: dark;");
    expect(pageOf(0)).toContain("--oct-bg: #101010;");
    // A light window's, or one that named no theme, draws it light, as the
    // picture around it is drawn, never the dark a page with no theme takes.
    await ask({ scheme: "light", tokens: [] });
    expect(pageOf(1)).toContain(":root { color-scheme: light;");
    await ask(undefined);
    expect(requests[2]?.theme).toBe("light");
    expect(pageOf(2)).toContain(":root { color-scheme: light;");
    connection.close();
  });

  it("answers that a host with no browser cannot draw a slide", async () => {
    const blocks = [
      { blockId: "signups", schemaVersion: 1, kind: "metric", label: "Weekly signups", value: 1 },
      { blockId: "churn", schemaVersion: 1, kind: "metric", label: "Churn", value: 2 },
      {
        blockId: "deck",
        schemaVersion: 26,
        kind: "deck",
        title: "Launch review",
        slides: [
          { slideId: "a", blockId: "signups" },
          { slideId: "b", blockId: "churn" },
        ],
      },
    ];
    const { service, connection } = harness(undefined, {
      doc: {
        ...document(),
        blocks: blocks as unknown as ReadonlyArray<CanvasBlock>,
        definition: deckDefinition(blocks),
      },
      renderer: {
        available: async () => false,
        renderPictures: async () => {
          throw new Error("A host with no browser draws nothing.");
        },
      },
    });
    expect(
      await service.slidePicture({
        canvasId,
        versionId,
        deckBlockId: decodeCanvasBlockId("deck"),
        slideId: "a",
        frameTheme: undefined,
      }),
    ).toEqual({
      kind: "unavailable",
      message: "This computer has no browser to draw slides with.",
    });
    connection.close();
  });

  it("draws a deck once for every reader who asks while it is drawn, in the theme it resolves to", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    const drawn = fakeRenderer(requests);
    const held: Array<() => void> = [];
    let refusing: "busy" | "timed-out" | undefined;
    const blocks = [
      { blockId: "signups", schemaVersion: 1, kind: "metric", label: "Weekly signups", value: 1 },
      { blockId: "churn", schemaVersion: 1, kind: "metric", label: "Churn", value: 2 },
      {
        blockId: "deck",
        schemaVersion: 26,
        kind: "deck",
        title: "Launch review",
        slides: [
          { slideId: "a", blockId: "signups" },
          { slideId: "b", blockId: "churn" },
        ],
      },
    ];
    const { service, connection } = harness(undefined, {
      doc: {
        ...document(),
        blocks: blocks as unknown as ReadonlyArray<CanvasBlock>,
        definition: deckDefinition(blocks),
      },
      renderer: {
        available: async () => true,
        // Each drawing waits until the test lets it go, or is refused.
        renderPictures: async (request) => {
          if (refusing !== undefined) return { kind: "unavailable", reason: refusing };
          await new Promise<void>((resolve) => held.push(resolve));
          return drawn.renderPictures(request);
        },
      },
    });
    const ask = (slideId: string, frameTheme: CanvasExportFrameTheme | undefined) =>
      service.slidePicture({
        canvasId,
        versionId,
        deckBlockId: decodeCanvasBlockId("deck"),
        slideId,
        frameTheme,
      });
    // Two readers ask while the deck is drawn: they meet one drawing.
    const first = ask("a", undefined);
    const second = ask("b", undefined);
    await vi.waitFor(() => expect(held).toHaveLength(1));
    held[0]?.();
    expect(await first).toMatchObject({ kind: "drawn", position: 1 });
    expect(await second).toMatchObject({ kind: "drawn", position: 2 });
    expect(requests).toHaveLength(1);
    // No theme draws light, so light named with its tokens in another order is the same drawing.
    const light = defaultWorkspaceFrameTheme("light");
    expect(await ask("a", { scheme: "light", tokens: [...light.tokens].reverse() })).toMatchObject({
      kind: "drawn",
    });
    expect(requests).toHaveLength(1);
    expect(held).toHaveLength(1);
    // A computer already drawing as many as may wait says so, and keeps nothing.
    refusing = "busy";
    const dark = { scheme: "dark" as const, tokens: [["--oct-bg", "#101010"] as const] };
    expect(await ask("a", dark)).toEqual({
      kind: "unavailable",
      message: "This computer is drawing other pictures. Try again in a moment.",
    });
    // So does a drawing closed at its deadline, and that is not kept either.
    refusing = "timed-out";
    expect(await ask("a", dark)).toEqual({
      kind: "unavailable",
      message: "The browser took too long to draw this deck.",
    });
    refusing = undefined;
    const again = ask("a", dark);
    await vi.waitFor(() => expect(held).toHaveLength(2));
    held[1]?.();
    expect(await again).toMatchObject({ kind: "drawn" });
    expect(requests).toHaveLength(2);
    expect(requests[1]?.theme).toBe("dark");
    connection.close();
  });

  it("writes a deck's PowerPoint file of one slide picture each, named for its outline", async () => {
    const { folder, registration } = exportFolder();
    const requests: CanvasExportPictureRequest[] = [];
    const blocks = [
      {
        blockId: "site",
        schemaVersion: 26,
        kind: "design",
        title: "Site",
        size: "phone",
        theme: "none",
        frames: [
          { frameId: "home", title: "Home", html: "<h1>Home</h1>" },
          { frameId: "about", title: "About", html: "<h1>About</h1>" },
        ],
      },
      { blockId: "signups", schemaVersion: 1, kind: "metric", label: "Weekly signups", value: 1 },
      {
        blockId: "checkout",
        schemaVersion: 26,
        kind: "design",
        title: "Checkout",
        size: "phone",
        theme: "none",
        frames: [{ frameId: "cart", title: "Cart", html: "<h1>Cart</h1>" }],
      },
      {
        blockId: "deck",
        schemaVersion: 37,
        kind: "deck",
        title: "Launch review",
        slides: [
          { slideId: "a", blockId: "site", frameId: "about" },
          { slideId: "b", blockId: "signups", title: "Signups doubled" },
        ],
      },
    ];
    const { service, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      {
        doc: {
          ...document(),
          createdAt: decodeUtcTimestamp(now),
          definition: deckDefinition(blocks),
          blocks: blocks as unknown as ReadonlyArray<CanvasBlock>,
        },
        renderer: fakeRenderer(requests),
      },
    );

    const folderOffer = (await service.offers(canvasId))?.targets.find(
      (candidate) => candidate.targetId === FOLDER_EXPORT_TARGET_ID,
    );
    expect(folderOffer?.formats).toContain("pptx");
    expect(folderOffer?.editableDecks).toMatchObject([
      { blockId: "deck", unavailable: expect.stringMatching(/Slide 1.*PDF/) },
    ]);
    expect(
      await service.prepare(
        {
          ...pictureRequest("pptx"),
          editableDeck: { blockId: decodeCanvasBlockId("deck") },
        },
        true,
      ),
    ).toMatchObject({
      kind: "refused",
      code: "unavailable",
      message: expect.stringMatching(/Slide 1.*PDF/),
    });
    expect(requests).toEqual([]);
    expect(readdirSync(folder)).toEqual([]);
    const prepared = await service.prepare(pictureRequest("pptx"), true);
    if (prepared.kind !== "approval") throw new Error("expected an approval");
    expect(prepared.card.destinationNote).toContain("Only the deck slides");
    expect(prepared.card.editableDeck).toBeUndefined();
    // The slides are drawn as PNGs, without the design the deck does not place.
    expect(requests[0]?.format).toBe("png");
    expect(requests[0]?.subject).not.toHaveProperty("frames");
    expect(prepared.card.files?.map((file) => file.name)).toEqual(["Launch plan.pptx"]);
    expect(prepared.card).not.toHaveProperty("pages");

    await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });
    const written = readFileSync(join(folder, "Launch plan.pptx"));
    // A zip, whose slides are named by the frame and the slide's own title.
    expect([...written.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const text = written.toString("latin1");
    expect(text).toContain("<a:t>About</a:t>");
    expect(text).toContain("<a:t>Signups doubled</a:t>");
    expect(text).toContain("ppt/media/slide2.png");
    expect(text).not.toContain("ppt/slides/slide3.xml");
    connection.close();
  });

  it("keeps editable slide fields separate while redacting credentials inside a multiline field", async () => {
    const { registration } = exportFolder();
    const definition = deckDefinition([
      { blockId: "intro", schemaVersion: 1, kind: "rich-text", text: "Research highlights" },
      { blockId: "other", schemaVersion: 1, kind: "rich-text", text: "Basic\ndGVzdGluZw==" },
      {
        blockId: "deck",
        schemaVersion: 37,
        kind: "deck",
        title: "Review",
        slides: [
          { slideId: "a", blockId: "intro", title: "Basic" },
          { slideId: "b", blockId: "other", title: "Notes" },
        ],
      },
    ]);
    const { service, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      {
        doc: {
          ...document(),
          definition,
          createdAt: decodeUtcTimestamp(now),
          blocks: definition.blocks,
        },
      },
    );
    try {
      const result = await service.prepare(
        { ...pictureRequest("pptx"), editableDeck: { blockId: decodeCanvasBlockId("deck") } },
        true,
      );
      if (result.kind !== "approval") throw new Error(result.message);
      expect(result.card.editableDeck?.preview).toContain("Basic\nResearch highlights");
      expect(result.card.editableDeck?.preview).toContain("Notes\n[redacted]");
      expect(result.card.editableDeck?.preview).not.toContain("dGVzdGluZw==");
    } finally {
      connection.close();
    }
  });

  it("holds only a verified editable file, rechecks authority and replays the result without its preview", async () => {
    const { folder, registration } = exportFolder();
    const definition = deckDefinition([
      { blockId: "text", schemaVersion: 1, kind: "rich-text", text: "Only in the slides" },
      { blockId: "metric", schemaVersion: 1, kind: "metric", label: "Signups", value: 25 },
      {
        blockId: "deck",
        schemaVersion: 37,
        kind: "deck",
        title: "/private/title.txt",
        slides: [
          { slideId: "a", blockId: "text" },
          { slideId: "b", blockId: "metric" },
        ],
      },
    ]);
    let plan = false;
    const { service, restart, envelopes, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      {
        doc: {
          ...document(),
          definition,
          createdAt: decodeUtcTimestamp(now),
          blocks: definition.blocks,
        },
        planMode: () => plan,
      },
    );
    const request = {
      ...pictureRequest("pptx"),
      editableDeck: { blockId: decodeCanvasBlockId("deck") },
    };
    expect(await service.prepare(request, false, "remote-device")).toMatchObject({
      code: "unauthorized",
    });
    expect(await service.prepare({ ...request, expectedSequence: 2 }, true)).toMatchObject({
      code: "malformed",
    });
    const read = vi.spyOn(powerPointImport, "readCanvasPowerPointImport").mockReturnValueOnce({
      ok: false,
      reason: "empty",
      message: "Missing slides",
    });
    try {
      expect(await service.prepare(request, true)).toMatchObject({
        kind: "refused",
        code: "unavailable",
        message: expect.stringMatching(/verified.*PDF/),
      });
    } finally {
      read.mockRestore();
    }
    const review = async () => {
      const result = await service.prepare(request, true);
      if (result.kind !== "approval") throw new Error(result.message);
      expect(result.card.editableDeck?.title).toBe("[redacted]");
      return { canvasId, approvalId: result.card.approvalId, permitted: true, actor: localActor };
    };
    expect(await service.decide({ ...(await review()), decision: "denied" })).toMatchObject({
      kind: "denied",
    });
    const stale = await review();
    plan = true;
    expect(await service.decide({ ...stale, decision: "approved" })).toMatchObject({
      code: "unauthorized",
    });
    expect(await service.prepare(request, true)).toMatchObject({ code: "unauthorized" });
    expect(envelopes()).toEqual([]);
    expect(readdirSync(folder)).toEqual([]);
    plan = false;
    const collision = await review();
    const taken = join(folder, "Launch plan.pptx");
    writeFileSync(taken, "Previous content");
    expect(await service.decide({ ...collision, decision: "approved" })).toMatchObject({
      kind: "exported",
      record: { outcome: { kind: "refused" } },
    });
    expect(readFileSync(taken, "utf8")).toBe("Previous content");
    const saved = await review();
    expect(await service.decide({ ...saved, decision: "approved" })).toMatchObject({
      kind: "exported",
      record: { format: "pptx", outcome: { kind: "receipt" } },
    });
    expect(JSON.stringify(envelopes())).not.toMatch(
      /Only in the slides|editableDeck|private\/title/,
    );
    const replay = restart();
    replay.settleUnconfirmed(localActor);
    expect(replay.history(canvasId, "folder")).toEqual(service.history(canvasId, "folder"));
    expect(await replay.decide({ ...saved, decision: "approved" })).toMatchObject({
      code: "approval-required",
    });
    expect(readdirSync(folder)).toHaveLength(2);
    connection.close();
  });

  it("refuses a PowerPoint file for a Canvas that holds no deck, drawing nothing", async () => {
    const { registration } = exportFolder();
    const requests: CanvasExportPictureRequest[] = [];
    const { service, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      { doc: deck(), renderer: fakeRenderer(requests) },
    );
    // Nor is one offered.
    const formats = (await service.offers(canvasId))?.targets.find(
      (candidate) => String(candidate.targetId) === FOLDER_EXPORT_TARGET_ID,
    )?.formats;
    expect(formats).toContain("png");
    expect(formats).not.toContain("pptx");

    const prepared = await service.prepare(pictureRequest("pptx"), true);

    expect(prepared).toMatchObject({
      kind: "refused",
      code: "refused",
      message: "Only a deck exports to PowerPoint. This Canvas holds none.",
    });
    expect(requests).toEqual([]);
    connection.close();
  });

  it("draws a document picture with the images its image blocks and prototypes show, resolved under the version's provenance", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    const cover = {
      blockId: "cover",
      schemaVersion: 30,
      kind: "image",
      generatedImageId: "9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a",
      alt: "A lighthouse at dusk",
    };
    const prototype = {
      blockId: "checkout",
      schemaVersion: 30,
      kind: "design",
      title: "Checkout",
      size: "document",
      runsScript: true,
      assets: [
        {
          assetId: "hero",
          source: { kind: "generated-image", imageId: "9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a" },
        },
      ],
      frames: [{ frameId: "cart", title: "Cart", html: '<img src="octant-asset:hero" alt="">' }],
    };
    const provenance = { mode: "work", projectId: "p", threadId: "t" };
    const doc = {
      ...document(),
      blocks: [cover, prototype] as unknown as ReadonlyArray<CanvasBlock>,
      definition: { title: "Launch plan", blocks: [cover, prototype], provenance } as never,
    };
    const resolveDesignAssets = vi.fn(
      async (block: {
        readonly assets?: ReadonlyArray<{ readonly assetId: string }> | undefined;
      }) => [
        {
          assetId: (block.assets?.[0]?.assetId ?? "image") as never,
          status: "resolved" as const,
          mediaType: "image/png" as const,
          data: "iVBORw0KGgo=",
        },
      ],
    );
    const { registration } = exportFolder();
    const { service, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      { doc, renderer: fakeRenderer(requests), resolveDesignAssets },
    );
    const prepared = await service.prepare(pictureRequest("png"), true);
    expect(prepared).toMatchObject({ kind: "approval" });
    const subject = requests[0]?.subject;
    if (subject?.kind !== "document") throw new Error("expected a document subject");
    expect(subject.designAssets?.[0]).toEqual({
      blockId: "cover",
      assets: [
        { assetId: "image", status: "resolved", mediaType: "image/png", data: "iVBORw0KGgo=" },
      ],
    });
    // A running design's own page is built with the images it shows.
    expect(subject.designPages?.[0]?.html).toContain("data:image/png;base64,iVBORw0KGgo=");
    expect(resolveDesignAssets).toHaveBeenCalledWith(
      expect.objectContaining({ blockId: "cover" }),
      provenance,
      { canvasId, versionId: doc.versionId, marks: "labelled" },
    );
    connection.close();
  });

  it("draws a PNG or PDF of a Canvas wearing a dark look in that look, whatever window asked", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    const heading = { blockId: "h", schemaVersion: 35, kind: "heading", level: 1, text: "Plan" };
    const designSystem = canvasLookDesignSystem("editorial", "dark");
    const doc = {
      ...document(),
      blocks: [heading] as unknown as ReadonlyArray<CanvasBlock>,
      definition: {
        title: "Launch plan",
        blocks: [heading],
        designSystem,
        provenance: { mode: "work", projectId: "p", threadId: "t" },
      } as never,
    };
    const { registration } = exportFolder();
    const { service, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      { doc, renderer: fakeRenderer(requests) },
    );
    for (const format of ["png", "pdf"] as const) {
      expect(await service.prepare(pictureRequest(format), true)).toMatchObject({
        kind: "approval",
      });
    }
    expect(requests.map((request) => request.theme)).toEqual(["dark", "dark"]);
    const subject = requests[1]?.subject;
    if (subject?.kind !== "document") throw new Error("expected a document subject");
    expect(subject.definition.designSystem?.source).toBe("octant-look:editorial");
    connection.close();
  });

  it("writes an HTML export of a Canvas wearing a look in that look, its themed designs' faces too", async () => {
    const heading = { blockId: "h", schemaVersion: 35, kind: "heading", level: 1, text: "Plan" };
    const design = {
      blockId: "cover",
      schemaVersion: 35,
      kind: "design",
      title: "Cover",
      size: "desktop",
      theme: "workspace",
      frames: [{ frameId: "home", title: "Home", html: "<h1>Story</h1>" }],
    };
    const designSystem = canvasLookDesignSystem("editorial", "dark");
    const doc = {
      ...document(),
      blocks: [heading, design] as unknown as ReadonlyArray<CanvasBlock>,
      definition: {
        title: "Launch plan",
        blocks: [heading, design],
        designSystem,
        provenance: { mode: "work", projectId: "p", threadId: "t" },
      } as never,
    };
    const resolveDesignFonts = vi.fn(async () => []);
    const { registration } = exportFolder();
    const { service, connection } = harness(
      () => [binding("reading-copy", []), ...canvasExportTargetBindings(registration, canvasId)],
      { doc, resolveDesignFonts },
    );
    const prepared = await service.prepare(
      decodeCanvasExportPrepareRequest({ ...prepareRequest(), format: "html" }),
      true,
    );
    if (prepared.kind !== "approval") throw new Error("expected an approval");
    expect(prepared.card.payload).toContain(":root{color-scheme:dark}");
    expect(prepared.card.payload).toContain("background:#17130f");
    // The themed design is drawn in the look, so the faces the look names are
    // resolved with it, not the window's.
    expect(resolveDesignFonts).toHaveBeenCalledWith(
      expect.objectContaining({
        blockId: "cover",
        frameTheme: expect.objectContaining({ scheme: "dark" }),
      }),
      expect.anything(),
    );
    connection.close();
  });

  it("withholds a changed Project image when exporting a picture of a superseded version", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    const design = {
      blockId: "brief",
      schemaVersion: 30,
      kind: "design",
      title: "Brief",
      size: "document",
      runsScript: true,
      assets: [{ assetId: "shot", source: { kind: "project-file", path: "screens/home.png" } }],
      frames: [{ frameId: "home", title: "Home", html: '<img src="octant-asset:shot" alt="">' }],
    };
    const provenance = { mode: "work", projectId: "p", threadId: "t" };
    const doc = {
      ...document(),
      blocks: [design] as unknown as ReadonlyArray<CanvasBlock>,
      definition: { title: "Launch plan", blocks: [design], provenance } as never,
    };
    const resolveDesignAssets = vi.fn(async () => [
      { assetId: "shot" as never, status: "unavailable" as const, reason: "changed" as const },
    ]);
    const { registration } = exportFolder();
    const { service, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      { doc, renderer: fakeRenderer(requests), resolveDesignAssets },
    );
    const prepared = await service.prepare(pictureRequest("png"), true);
    expect(prepared).toMatchObject({ kind: "approval" });
    const subject = requests[0]?.subject;
    if (subject?.kind !== "document") throw new Error("expected a document subject");
    expect(subject.designAssets?.[0]).toEqual({
      blockId: "brief",
      assets: [{ assetId: "shot", status: "unavailable", reason: "changed" }],
    });
    // The prototype page draws the placeholder instead of any replaced bytes.
    expect(subject.designPages?.[0]?.html).toContain("data:image/svg+xml;base64,");
    expect(subject.designPages?.[0]?.html).not.toContain("data:image/png;base64,");
    expect(resolveDesignAssets).toHaveBeenCalledWith(
      expect.objectContaining({ blockId: "brief" }),
      provenance,
      { canvasId, versionId: doc.versionId, marks: "labelled" },
    );
    connection.close();
  });

  it("embeds referenced bundled fonts into HTML and picture exports even without block.fonts", async () => {
    const requests: CanvasExportPictureRequest[] = [];
    const design = {
      blockId: "editorial",
      schemaVersion: 32,
      kind: "design",
      title: "Editorial",
      size: "desktop",
      styles: "h1 { font-family: 'Fraunces', serif; }",
      frames: [{ frameId: "home", title: "Home", html: "<h1>Story</h1>" }],
    };
    const provenance = { mode: "work", projectId: "p", threadId: "t" };
    const doc = {
      ...document(),
      blocks: [design] as unknown as ReadonlyArray<CanvasBlock>,
      definition: { title: "Launch plan", blocks: [design], provenance } as never,
    };
    const resolveDesignFonts = vi.fn(async () => [
      {
        family: "Fraunces",
        status: "resolved" as const,
        weight: "100 900",
        style: "normal" as const,
        mediaType: "font/woff2" as const,
        data: "d09GMg==",
      },
    ]);
    const { registration } = exportFolder();
    const { service, connection } = harness(
      () => [binding("reading-copy", []), ...canvasExportTargetBindings(registration, canvasId)],
      { doc, renderer: fakeRenderer(requests), resolveDesignFonts },
    );

    const htmlPrepared = await service.prepare(
      decodeCanvasExportPrepareRequest({ ...prepareRequest(), format: "html" }),
      true,
    );
    expect(htmlPrepared.kind).toBe("approval");
    if (htmlPrepared.kind === "approval") {
      expect(htmlPrepared.card.payload).toContain("@font-face{font-family:&quot;Fraunces&quot;");
      expect(htmlPrepared.card.payload).toContain("data:font/woff2;base64,d09GMg==");
    }

    const pngPrepared = await service.prepare(pictureRequest("png"), true);
    expect(pngPrepared.kind).toBe("approval");
    const subject = requests[0]?.subject;
    expect(subject?.kind).toBe("frames");
    if (subject?.kind === "frames") {
      expect(subject.frames[0]?.page).toContain('@font-face{font-family:"Fraunces"');
      expect(subject.frames[0]?.page).toContain("data:font/woff2;base64,d09GMg==");
    }
    expect(resolveDesignFonts).toHaveBeenCalledTimes(2);
    connection.close();
  });

  it("writes one PNG per slide into the folder once the person approves", async () => {
    const { folder, registration } = exportFolder();
    const requests: CanvasExportPictureRequest[] = [];
    const { service, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      { doc: deck(), renderer: fakeRenderer(requests) },
    );

    const prepared = await service.prepare(pictureRequest("png"), true);
    expect(prepared).toMatchObject({ kind: "approval" });
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }
    expect(prepared.card.files?.map((file) => file.name)).toEqual([
      "Launch plan 1.png",
      "Launch plan 2.png",
      "Launch plan 3.png",
    ]);
    expect(prepared.card.drawsDesignFrames).toBe(true);
    expect(prepared.card).not.toHaveProperty("payload");
    const text = await service.prepare(prepareRequest(FOLDER_EXPORT_TARGET_ID), true);
    expect(text).toMatchObject({
      kind: "approval",
      card: { destinationNote: expect.stringContaining("design titles only") },
    });
    expect(readdirSync(folder)).toEqual([]);

    const exported = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });

    expect(exported.kind).toBe("exported");
    expect(readdirSync(folder).sort()).toEqual([
      "Launch plan 1.png",
      "Launch plan 2.png",
      "Launch plan 3.png",
    ]);
    expect(requests).toHaveLength(1);
    connection.close();
  });

  it("writes one PDF with a page for every slide", async () => {
    const { folder, registration } = exportFolder();
    const { service, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      { doc: deck(), renderer: fakeRenderer([]) },
    );

    const prepared = await service.prepare(pictureRequest("pdf"), true);
    if (prepared.kind === "refused") {
      console.log("REFUSAL:", prepared.code, prepared.message);
    }
    expect(prepared).toMatchObject({ kind: "approval" });
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }
    expect(prepared.card.pages).toBe(3);
    expect(prepared.card.files?.map((file) => file.name)).toEqual(["Launch plan.pdf"]);

    await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });

    expect(readFileSync(join(folder, "Launch plan.pdf"), "utf8")).toBe("%PDF-fake");
    connection.close();
  });

  it("refuses a picture export when the host has no browser, holding nothing", async () => {
    const { registration } = exportFolder();
    const noBrowser: CanvasExportRenderer = {
      available: async () => false,
      renderPictures: async () => ({ kind: "unavailable", reason: "no-browser" }),
    };
    const { service, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      { doc: deck(), renderer: noBrowser },
    );

    expect((await service.offers(canvasId, versionId))?.targets[0]?.formats).toEqual([
      "markdown",
      "html",
    ]);
    const prepared = await service.prepare(pictureRequest("png"), true);

    expect(prepared).toMatchObject({ kind: "refused", code: "unavailable" });
    connection.close();
  });

  it("refuses a picture export when this build has no renderer at all", async () => {
    const { registration } = exportFolder();
    const { service, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      { doc: deck() },
    );

    const prepared = await service.prepare(pictureRequest("pdf"), true);

    expect(prepared).toMatchObject({ kind: "refused", code: "unavailable" });
    connection.close();
  });

  it("does not offer a picture format to a destination that declared only text", async () => {
    const { service, connection } = harness(undefined, {
      doc: deck(),
      renderer: fakeRenderer([]),
    });

    const prepared = await service.prepare(
      decodeCanvasExportPrepareRequest({ ...prepareRequest(), format: "png" }),
      true,
    );

    expect(prepared).toMatchObject({ kind: "refused", code: "refused" });
    connection.close();
  });

  it("does not call a destination or journal an export without approval", async () => {
    const { calls, service, eventStore, connection } = harness();

    const prepared = await service.prepare(prepareRequest(), true);
    if (prepared.kind === "refused") {
      console.log("REFUSAL:", prepared.code, prepared.message);
    }
    expect(prepared).toMatchObject({ kind: "approval" });
    expect(calls).toHaveLength(0);
    expect(eventStore.replay()).toEqual([]);

    const missing = await service.decide({
      canvasId,
      approvalId: decodeApprovalId("44444444-4444-4444-8444-000000000099"),
      decision: "approved",
      permitted: true,
      actor: localActor,
    });
    expect(missing).toMatchObject({ kind: "refused", code: "approval-required" });
    expect(calls).toHaveLength(0);

    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }
    const denied = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "denied",
      permitted: true,
      actor: localActor,
    });
    expect(denied.kind).toBe("denied");
    expect(calls).toHaveLength(0);
    expect(eventStore.replay()).toEqual([]);
    connection.close();
  });

  it("writes a prototype's frame into an HTML export and names its markup on the card the person approves", async () => {
    const doc = {
      ...document(),
      blocks: [
        {
          blockId: "cart",
          schemaVersion: 18,
          kind: "design",
          title: "Cart",
          size: "phone",
          runsScript: true,
          frames: [
            { frameId: "cart", title: "Cart", html: '<button onclick="add()">Add</button>' },
          ],
        },
      ] as unknown as ReadonlyArray<CanvasBlock>,
    };
    const { service, connection } = harness(undefined, { doc });
    const request = (format: "html" | "markdown") =>
      decodeCanvasExportPrepareRequest({ ...prepareRequest(), format });

    const html = await service.prepare(request("html"), true);
    expect(html.kind).toBe("approval");
    if (html.kind === "approval") {
      // Approving this card is the acknowledgement that markup leaves as written.
      expect(html.card.writesDesignMarkup).toBe(true);
      expect(html.card.payload).toContain('<iframe sandbox="allow-scripts" ');
      expect(html.card.payload).toContain("connect-src &apos;none&apos;");
    }

    // The Markdown form carries titles only, so its card names no markup.
    const markdown = await service.prepare(request("markdown"), true);
    expect(markdown.kind).toBe("approval");
    if (markdown.kind === "approval") {
      expect(markdown.card).not.toHaveProperty("writesDesignMarkup");
      expect(markdown.card.payload).not.toContain("onclick");
    }
    connection.close();
  });

  it("calls the destination only after approval and journals the receipt under the local actor", async () => {
    const { calls, service, eventStore, envelopes, connection } = harness();
    const prepared = await service.prepare(prepareRequest(), true);
    if (prepared.kind === "refused") {
      console.log("REFUSAL:", prepared.code, prepared.message);
    }
    expect(prepared).toMatchObject({ kind: "approval" });
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }

    const exported = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });

    expect(calls).toHaveLength(1);
    expect(exported.kind).toBe("exported");
    expect(eventStore.replay()[0]?.outcome).toEqual({
      kind: "receipt",
      receipt: { kind: "remote-id", remoteId: "copy-reading-copy" },
    });
    expect(envelopes()[0]?.actor.kind).toBe("local-user");
    connection.close();
  });

  it("journals a remote approval as that device, never as the local user", async () => {
    const { service, envelopes, connection } = harness();
    const prepared = await service.prepare(prepareRequest(), true);
    if (prepared.kind === "refused") {
      console.log("REFUSAL:", prepared.code, prepared.message);
    }
    expect(prepared).toMatchObject({ kind: "approval" });
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }
    const exported = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: remoteActor,
    });
    expect(exported.kind).toBe("exported");
    expect(envelopes()[0]?.actor).toEqual(remoteActor);
    connection.close();
  });

  it("refuses delivery when the destination drops the approved format", async () => {
    const calls: CanvasExportRenderedOutput[] = [];
    const target = binding("reading-copy", calls);
    let formats = ["markdown", "html"];
    const { service, connection, eventStore } = harness(() => [
      {
        ...target,
        target: {
          ...target.target,
          contribution: decodeCanvasExportContribution({ ...target.target.contribution, formats }),
        },
      },
    ]);
    const prepared = await service.prepare(prepareRequest(), true);
    if (prepared.kind !== "approval") throw new Error("Expected approval");
    formats = ["html"];
    expect(
      await service.decide({
        canvasId,
        approvalId: prepared.card.approvalId,
        decision: "approved",
        permitted: true,
        actor: localActor,
      }),
    ).toMatchObject({ kind: "refused", code: "not-offered" });
    expect(calls).toEqual([]);
    expect(eventStore.replay()).toEqual([]);
    connection.close();
  });

  it("refuses a format the destination did not declare without calling it", async () => {
    const { calls, service, connection } = harness();
    const refused = await service.prepare(
      decodeCanvasExportPrepareRequest({
        schemaVersion: 1,
        kind: "canvas-export-prepare",
        canvasId,
        versionId,
        expectedSequence: 1,
        targetId: "reading-copy",
        format: "pdf",
      }),
      true,
    );

    expect(refused).toMatchObject({ kind: "refused", code: "refused" });
    expect(calls).toHaveLength(0);
    connection.close();
  });

  it("never offers or delivers an id declared by two bindings, whichever is admitted", async () => {
    const disabledCalls: CanvasExportRenderedOutput[] = [];
    const admittedCalls: CanvasExportRenderedOutput[] = [];
    const { service, connection } = harness(() => [
      binding("shared-target", disabledCalls, { trusted: false }),
      binding("shared-target", admittedCalls),
    ]);

    // The ambiguous id is absent from the offer list entirely.
    const offers = await service.offers(canvasId);
    expect(offers?.targets.map((offer) => String(offer.targetId))).toEqual([]);

    // Preparing it is refused, so no card can name one while the other sends.
    const prepared = await service.prepare(prepareRequest("shared-target"), true);
    expect(prepared).toMatchObject({ kind: "refused", code: "not-offered" });

    // A unique id beside the ambiguity is still offered and delivered.
    const both = harness(() => [
      binding("shared-target", disabledCalls, { trusted: false }),
      binding("shared-target", admittedCalls),
      binding("unique-target", admittedCalls),
    ]);
    expect(
      (await both.service.offers(canvasId))?.targets.map((offer) => String(offer.targetId)),
    ).toEqual(["unique-target"]);
    const preparedUnique = await both.service.prepare(prepareRequest("unique-target"), true);
    expect(preparedUnique.kind).toBe("approval");
    if (preparedUnique.kind === "approval") {
      const exported = await both.service.decide({
        canvasId,
        approvalId: preparedUnique.card.approvalId,
        decision: "approved",
        permitted: true,
        actor: localActor,
      });
      expect(exported.kind).toBe("exported");
      expect(disabledCalls).toHaveLength(0);
      expect(admittedCalls).toHaveLength(1);
    }
    both.connection.close();
    connection.close();
  });

  it("refuses an approval answered after its deadline and releases it", async () => {
    const { calls, service, connection, advanceClock } = harness();
    const prepared = await service.prepare(prepareRequest(), true);
    if (prepared.kind === "refused") {
      console.log("REFUSAL:", prepared.code, prepared.message);
    }
    expect(prepared).toMatchObject({ kind: "approval" });
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }
    expect(prepared.card.expiresAt).toBe(
      new Date(start + CANVAS_EXPORT_APPROVAL_TTL_MS).toISOString(),
    );

    advanceClock(CANVAS_EXPORT_APPROVAL_TTL_MS);
    const expired = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });
    expect(expired).toMatchObject({ kind: "refused", code: "expired" });
    expect(calls).toHaveLength(0);

    // The entry is gone: a second answer is no longer an expiry, just unknown.
    const again = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });
    expect(again).toMatchObject({ kind: "refused", code: "approval-required" });
    connection.close();
  });

  it("evicts the oldest pending approval once the per-canvas bound is reached", async () => {
    const { calls, service, connection } = harness();
    const approvalIds: string[] = [];
    for (let index = 0; index < CANVAS_EXPORT_MAX_PENDING_PER_CANVAS; index += 1) {
      const prepared = await service.prepare(prepareRequest(), true);
      if (prepared.kind === "refused") {
        console.log("REFUSAL:", prepared.code, prepared.message);
      }
      expect(prepared).toMatchObject({ kind: "approval" });
      if (prepared.kind === "approval") {
        approvalIds.push(String(prepared.card.approvalId));
      }
    }
    const extra = await service.prepare(prepareRequest(), true);
    expect(extra.kind).toBe("approval");

    // The oldest approval was evicted; answering it refuses, never delivers.
    const evicted = await service.decide({
      canvasId,
      approvalId: decodeApprovalId(approvalIds[0] ?? ""),
      decision: "approved",
      permitted: true,
      actor: localActor,
    });
    expect(evicted).toMatchObject({ kind: "refused", code: "expired" });
    expect(calls).toHaveLength(0);

    // The newest approval is still answerable.
    if (extra.kind === "approval") {
      const answered = await service.decide({
        canvasId,
        approvalId: extra.card.approvalId,
        decision: "approved",
        permitted: true,
        actor: localActor,
      });
      expect(answered.kind).toBe("exported");
    }
    connection.close();
  });

  it("answering the same approval twice delivers once and journals once", async () => {
    const { calls, service, eventStore, connection } = harness();
    const prepared = await service.prepare(prepareRequest(), true);
    if (prepared.kind === "refused") {
      console.log("REFUSAL:", prepared.code, prepared.message);
    }
    expect(prepared).toMatchObject({ kind: "approval" });
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }
    const first = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });
    const second = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });
    expect(first.kind).toBe("exported");
    expect(second).toMatchObject({ kind: "refused", code: "approval-required" });
    expect(calls).toHaveLength(1);
    expect(eventStore.replay()).toHaveLength(1);
    connection.close();
  });

  it("journals the export's intent before the destination is called", async () => {
    const calls: CanvasExportRenderedOutput[] = [];
    let journaledAtCall: ReadonlyArray<string> = [];
    const plain = binding("reading-copy", calls);
    const watching: CanvasExportTargetBinding = {
      ...plain,
      target: {
        ...plain.target,
        exportDocument: async (output, destination) => {
          journaledAtCall = envelopesRef().map((envelope) => envelope.eventName);
          return plain.target.exportDocument(output, destination);
        },
      },
    };
    const { service, envelopes, connection } = harness(() => [watching]);
    const envelopesRef = envelopes;
    const prepared = await service.prepare(prepareRequest(), true);
    if (prepared.kind !== "approval") throw new Error("expected an approval card");

    await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });

    expect(journaledAtCall).toEqual(["canvas.export-intent@1"]);
    expect(envelopes().map((envelope) => envelope.eventName)).toEqual([
      "canvas.export-intent@1",
      "canvas.export@1",
    ]);
    connection.close();
  });

  it("sends nothing when the host cannot record the export's intent", async () => {
    const { calls, service, eventStore, connection } = harness();
    const prepared = await service.prepare(prepareRequest(), true);
    if (prepared.kind !== "approval") throw new Error("expected an approval card");
    vi.spyOn(eventStore, "recordIntent").mockImplementation(() => {
      throw new Error("journal unavailable");
    });

    const result = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });

    expect(calls).toHaveLength(0);
    expect(result).toMatchObject({ kind: "refused", code: "unavailable" });
    connection.close();
  });

  it("settles an export a restart cut off as not confirmed, shows it, and never sends it again", async () => {
    const { calls, service, eventStore, restart, connection } = harness();
    const prepared = await service.prepare(prepareRequest(), true);
    if (prepared.kind !== "approval") throw new Error("expected an approval card");
    // The destination was called, then the host stopped before the outcome
    // reached the journal: only the intent survives.
    const lost = vi.spyOn(eventStore, "append").mockImplementation(() => {
      throw new Error("host stopped");
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });
    lost.mockRestore();
    logged.mockRestore();
    expect(calls).toHaveLength(1);
    expect(service.history(canvasId, "all")?.entries).toMatchObject([
      { approvalId: prepared.card.approvalId, outcome: { kind: "unconfirmed" } },
    ]);

    const next = restart();
    next.settleUnconfirmed(localActor);
    restart().settleUnconfirmed(localActor);

    expect(calls).toHaveLength(1);
    const records = eventStore.replay();
    expect(records).toHaveLength(1);
    expect(records[0]?.outcome.kind).toBe("unconfirmed");
    expect(next.history(canvasId, "all")?.entries).toMatchObject([
      { approvalId: prepared.card.approvalId, outcome: { kind: "unconfirmed", interrupted: true } },
    ]);
    expect((await next.offers(canvasId))?.unconfirmed).toEqual([
      expect.objectContaining({ targetId: "reading-copy", destinationLabel: "Reading copy" }),
    ]);

    const again = await next.prepare(prepareRequest(), true);
    if (again.kind !== "approval") throw new Error("expected an approval card");
    await next.decide({
      canvasId,
      approvalId: again.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });
    expect(calls).toHaveLength(2);
    expect((await next.offers(canvasId))?.unconfirmed).toEqual([]);
    connection.close();
  });

  it("keeps an interrupted save visible when the next copy is refused, including after replay", async () => {
    const { folder, registration } = exportFolder();
    const { service, eventStore, restart, connection } = harness(() =>
      canvasExportTargetBindings(registration, canvasId),
    );
    const first = await service.prepare(prepareRequest(FOLDER_EXPORT_TARGET_ID), true);
    if (first.kind !== "approval") throw new Error("Expected approval");
    vi.spyOn(eventStore, "append").mockImplementationOnce(() => {
      throw new Error("host stopped");
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const decision = {
      canvasId,
      decision: "approved" as const,
      permitted: true,
      actor: localActor,
    };
    try {
      expect(
        await service.decide({ ...decision, approvalId: first.card.approvalId }),
      ).toMatchObject({
        kind: "unrecorded",
        outcome: { kind: "receipt", receipt: { kind: "path", path: first.card.destinationPath } },
      });
    } finally {
      logged.mockRestore();
    }
    const saved = readdirSync(folder);
    expect(saved).toHaveLength(1);
    const next = restart();
    next.settleUnconfirmed(localActor);
    expect(await next.decide({ ...decision, approvalId: first.card.approvalId })).toMatchObject({
      kind: "refused",
      code: "approval-required",
    });
    expect(readdirSync(folder)).toEqual(saved);
    const second = await next.prepare(prepareRequest(FOLDER_EXPORT_TARGET_ID), true);
    if (second.kind !== "approval" || !second.card.destinationPath)
      throw new Error("Expected a path");
    writeFileSync(second.card.destinationPath, "taken");
    await next.decide({ ...decision, approvalId: second.card.approvalId });
    const later = restart();
    later.settleUnconfirmed(localActor);
    for (const host of [next, later]) {
      expect((await host.offers(canvasId))?.unconfirmed).toHaveLength(1);
      expect(host.history(canvasId, "folder")?.entries).toMatchObject([
        { approvalId: second.card.approvalId, outcome: { kind: "refused" } },
        { approvalId: first.card.approvalId, outcome: { kind: "unconfirmed" } },
      ]);
    }
    connection.close();
  });

  it("dismisses an unconfirmed export only for a local window, and it stays dismissed after a restart", async () => {
    const { calls, service, eventStore, restart, connection } = harness();
    const prepared = await service.prepare(prepareRequest(), true);
    if (prepared.kind !== "approval") throw new Error("expected an approval card");
    const lost = vi.spyOn(eventStore, "append").mockImplementation(() => {
      throw new Error("host stopped");
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });
    lost.mockRestore();
    logged.mockRestore();
    const next = restart();
    next.settleUnconfirmed(localActor);
    const notice = (await next.offers(canvasId))?.unconfirmed?.[0];
    if (notice === undefined) throw new Error("expected an unconfirmed notice");

    const fromDevice = next.dismissUnconfirmed({
      canvasId,
      exportId: notice.exportId,
      permitted: true,
      actor: remoteActor,
    });
    expect(fromDevice).toMatchObject({ kind: "refused", code: "unauthorized" });
    expect((await next.offers(canvasId))?.unconfirmed).toHaveLength(1);

    expect(
      next.dismissUnconfirmed({
        canvasId,
        exportId: notice.exportId,
        permitted: true,
        actor: localActor,
      }),
    ).toEqual({ kind: "dismissed", exportId: notice.exportId });
    expect((await next.offers(canvasId))?.unconfirmed).toEqual([]);

    const later = restart();
    later.settleUnconfirmed(localActor);
    expect((await later.offers(canvasId))?.unconfirmed).toEqual([]);
    expect(calls).toHaveLength(1);
    connection.close();
  });

  it("keeps an older notice retired after the newer one to that destination is dismissed and the host restarts", async () => {
    const { service, eventStore, restart, connection } = harness();
    const lost = vi.spyOn(eventStore, "append").mockImplementation(() => {
      throw new Error("host stopped");
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (let round = 0; round < 2; round += 1) {
      const prepared = await service.prepare(prepareRequest(), true);
      if (prepared.kind !== "approval") throw new Error("expected an approval card");
      await service.decide({
        canvasId,
        approvalId: prepared.card.approvalId,
        decision: "approved",
        permitted: true,
        actor: localActor,
      });
    }
    lost.mockRestore();
    logged.mockRestore();
    const next = restart();
    next.settleUnconfirmed(localActor);
    const notices = (await next.offers(canvasId))?.unconfirmed ?? [];
    expect(notices).toHaveLength(1);
    const newer = notices[0];
    if (newer === undefined) throw new Error("expected a notice");
    expect(
      next.dismissUnconfirmed({
        canvasId,
        exportId: newer.exportId,
        permitted: true,
        actor: localActor,
      }),
    ).toMatchObject({ kind: "dismissed" });

    const later = restart();
    later.settleUnconfirmed(localActor);

    expect((await later.offers(canvasId))?.unconfirmed).toEqual([]);
    connection.close();
  });

  it("preserves a refused copy when recording the outcome fails", async () => {
    const { folder, registration } = exportFolder();
    const { service, eventStore, connection } = harness(() =>
      canvasExportTargetBindings(registration, canvasId),
    );
    const prepared = await service.prepare(prepareRequest(FOLDER_EXPORT_TARGET_ID), true);
    if (prepared.kind !== "approval") throw new Error("expected an approval card");
    const path = join(folder, "Launch plan.md");
    writeFileSync(path, "another copy");
    vi.spyOn(eventStore, "append").mockImplementation(() => {
      throw new Error("journal unavailable");
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const result = await service.decide({
        canvasId,
        approvalId: prepared.card.approvalId,
        decision: "approved",
        permitted: true,
        actor: localActor,
      });
      expect(result).toMatchObject({
        kind: "unrecorded",
        outcome: {
          kind: "refused",
          message: "The folder or a file name changed. Review the copy again.",
        },
        message: "Octant could not record the export result.",
      });
      expect(logged).toHaveBeenCalledOnce();
      expect(logged).not.toHaveBeenCalledWith(expect.stringMatching(/delivered/i));
      expect(readFileSync(path, "utf8")).toBe("another copy");
    } finally {
      logged.mockRestore();
      connection.close();
    }
  });

  it("reports a delivered export the journal could not record instead of failing it", async () => {
    const { calls, service, eventStore, connection } = harness();
    const prepared = await service.prepare(prepareRequest(), true);
    if (prepared.kind === "refused") {
      console.log("REFUSAL:", prepared.code, prepared.message);
    }
    expect(prepared).toMatchObject({ kind: "approval" });
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }
    vi.spyOn(eventStore, "append").mockImplementation(() => {
      throw new Error("journal unavailable");
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });

    expect(calls).toHaveLength(1);
    expect(result).toEqual({
      kind: "unrecorded",
      outcome: {
        kind: "receipt",
        receipt: { kind: "remote-id", remoteId: "copy-reading-copy" },
      },
      message: "The export was delivered, but Octant could not record it.",
    });
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
    connection.close();
  });

  it("measures the payload in UTF-8 bytes, not code units", async () => {
    const { service, connection } = harness(undefined, { doc: document("Préparons 🚀 le Café") });
    const prepared = await service.prepare(prepareRequest(), true);
    if (prepared.kind === "refused") {
      console.log("REFUSAL:", prepared.code, prepared.message);
    }
    expect(prepared).toMatchObject({ kind: "approval" });
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }
    const payload = prepared.card.payload ?? "";
    const bytes = new TextEncoder().encode(payload).length;
    expect(prepared.card.byteLength).toBe(bytes);
    expect(bytes).toBeGreaterThan(payload.length);
    connection.close();
  });

  it("refuses an unauthorized decide without delivering", async () => {
    const { calls, service, connection } = harness();
    const prepared = await service.prepare(prepareRequest(), true);
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }
    const refused = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: false,
      actor: remoteActor,
    });
    expect(refused).toMatchObject({ kind: "refused", code: "unauthorized" });
    expect(calls).toHaveLength(0);
    connection.close();
  });

  it("keeps the last confirmed folder receipt through refusals and replay, even after changing folders", async () => {
    const { folder, registration } = exportFolder();
    const { service, restart, advanceClock, connection } = harness(() =>
      canvasExportTargetBindings(registration, canvasId),
    );
    const save = async (block: boolean) => {
      const prepared = await service.prepare(prepareRequest(FOLDER_EXPORT_TARGET_ID), true);
      if (prepared.kind !== "approval") throw new Error("Expected approval");
      if (block && prepared.card.destinationPath)
        writeFileSync(prepared.card.destinationPath, "taken");
      await service.decide({
        canvasId,
        approvalId: prepared.card.approvalId,
        decision: "approved",
        permitted: true,
        actor: localActor,
      });
      return prepared.card;
    };
    const card = await save(false);
    for (let i = 0; i < 10; i++) {
      advanceClock(1_000);
      await save(true);
    }
    const history = service.history(canvasId, "folder");
    expect(history?.entries).toHaveLength(9);
    expect(history?.entries[0]?.outcome.kind).toBe("refused");
    expect(history?.entries.at(-1)).toMatchObject({
      approvalId: card.approvalId,
      versionId,
      sequence: 1,
      format: "markdown",
      recordedAt: now,
      outcome: { kind: "saved", path: card.destinationPath },
    });
    rmSync(folder, { recursive: true, force: true });
    const next = restart();
    next.settleUnconfirmed(localActor);
    next.settleUnconfirmed(localActor);
    expect(next.history(canvasId, "folder")).toEqual(history);
    connection.close();
  });

  it("shows a dispatched intent as uncertain until its own receipt is recorded, without disclosing links", async () => {
    const plain = binding("reading-copy", []);
    const approval = Promise.withResolvers<void>();
    const exportDocument = vi.fn(async () => {
      await approval.promise;
      return {
        kind: "receipt" as const,
        receipt: { kind: "link" as const, href: "https://example.com/private" },
      };
    });
    const { service, connection } = harness(() => [
      { ...plain, target: { ...plain.target, exportDocument } },
    ]);
    const prepared = await service.prepare(prepareRequest(), true);
    if (prepared.kind !== "approval") throw new Error("Expected approval");
    const input = {
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved" as const,
      permitted: true,
      actor: localActor,
    };
    const pending = service.decide(input);
    expect(service.history(canvasId, "all")?.entries).toMatchObject([
      { approvalId: input.approvalId, outcome: { kind: "unconfirmed" } },
    ]);
    expect(service.history(canvasId, "folder")?.entries).toEqual([]);
    expect(await service.decide(input)).toMatchObject({ kind: "refused" });
    approval.resolve();
    await pending;
    const history = service.history(canvasId, "all");
    expect(history?.entries).toMatchObject([
      { approvalId: input.approvalId, outcome: { kind: "exported" } },
    ]);
    expect(JSON.stringify(history)).not.toMatch(/example.com|payload|private/);
    expect(exportDocument).toHaveBeenCalledOnce();
    connection.close();
  });

  it("writes the exported file where the card named it, and journals the written path", async () => {
    const { folder, registration } = exportFolder();
    const { service, eventStore, connection } = harness(() =>
      canvasExportTargetBindings(registration, canvasId),
    );

    const prepared = await service.prepare(prepareRequest(FOLDER_EXPORT_TARGET_ID), true);
    if (prepared.kind === "refused") {
      console.log("REFUSAL:", prepared.code, prepared.message);
    }
    expect(prepared).toMatchObject({ kind: "approval" });
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }
    expect(prepared.card.destinationLabel).toBe("A folder on this computer");
    expect(prepared.card.destinationPath).toBe(join(folder, "Launch plan.md"));
    expect(prepared.card.replacesExisting).toBe(false);
    // Preparing shows the person the payload and the place; it writes neither.
    expect(readdirSync(folder)).toEqual([]);

    const exported = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });

    expect(exported.kind).toBe("exported");
    expect(readFileSync(join(folder, "Launch plan.md"), "utf8")).toBe(prepared.card.payload);
    expect(eventStore.replay()[0]?.outcome).toEqual({
      kind: "receipt",
      receipt: { kind: "path", path: join(folder, "Launch plan.md") },
    });
    connection.close();
  });

  it("reviews and records the new numbered copy while preserving the original", async () => {
    const { folder, registration } = exportFolder();
    writeFileSync(join(folder, "Launch plan.md"), "what the person kept", "utf8");
    const { service, connection } = harness(() =>
      canvasExportTargetBindings(registration, canvasId),
    );

    const prepared = await service.prepare(prepareRequest(FOLDER_EXPORT_TARGET_ID), true);
    if (prepared.kind === "refused") {
      console.log("REFUSAL:", prepared.code, prepared.message);
    }
    expect(prepared).toMatchObject({ kind: "approval" });
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }
    expect(prepared.card.destinationPath).toBe(join(folder, "Launch plan (2).md"));
    expect(prepared.card.replacesExisting).toBe(false);
    const saved = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });
    expect(saved).toMatchObject({
      kind: "exported",
      record: { versionId, outcome: { receipt: { path: prepared.card.destinationPath } } },
    });
    expect(readFileSync(join(folder, "Launch plan.md"), "utf8")).toBe("what the person kept");
    expect(readFileSync(join(folder, "Launch plan (2).md"), "utf8")).toBe(prepared.card.payload);
    connection.close();
  });

  it("reviews the numbered destinations for all the images it will save", async () => {
    const { folder, registration } = exportFolder();
    writeFileSync(join(folder, "Launch plan 2.png"), "kept");
    const { service, connection } = harness(
      () => canvasExportTargetBindings(registration, canvasId),
      {
        doc: deck(),
        renderer: fakeRenderer([]),
      },
    );
    const prepared = await service.prepare(pictureRequest("png"), true);
    expect(prepared).toMatchObject({
      kind: "approval",
      card: {
        files: [
          { name: "Launch plan 1.png" },
          { name: "Launch plan 2 (2).png" },
          { name: "Launch plan 3.png" },
        ],
      },
    });
    connection.close();
  });

  it("writes nothing at all when the person declines", async () => {
    const { folder, registration } = exportFolder();
    const { service, eventStore, connection } = harness(() =>
      canvasExportTargetBindings(registration, canvasId),
    );
    const prepared = await service.prepare(prepareRequest(FOLDER_EXPORT_TARGET_ID), true);
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }

    const denied = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "denied",
      permitted: true,
      actor: localActor,
    });

    expect(denied.kind).toBe("denied");
    expect(readdirSync(folder)).toEqual([]);
    expect(eventStore.replay()).toEqual([]);
    connection.close();
  });

  it("offers the folder destination as not connected until a folder is chosen", async () => {
    const { registration } = exportFolder({ chosen: false });
    const { service, connection } = harness(() =>
      canvasExportTargetBindings(registration, canvasId),
    );

    const offer = (await service.offers(canvasId))?.targets.find(
      (candidate) => String(candidate.targetId) === FOLDER_EXPORT_TARGET_ID,
    );

    expect(offer?.status).toBe("not-connected");
    expect(offer?.formats).toEqual(["markdown", "html"]);
    connection.close();
  });

  it("reports the folder destination refused once the folder has gone", async () => {
    const { folder, registration } = exportFolder();
    const { service, connection } = harness(() =>
      canvasExportTargetBindings(registration, canvasId),
    );
    rmSync(folder, { recursive: true, force: true });

    const offer = (await service.offers(canvasId))?.targets.find(
      (candidate) => String(candidate.targetId) === FOLDER_EXPORT_TARGET_ID,
    );

    expect(offer?.status).toBe("refused");
    expect(offer?.message).toContain("could not be read");
    connection.close();
  });

  it("offers the gist destination as not connected until GitHub is connected", async () => {
    const { registration } = gistRegistration({ kind: "not-connected" });
    const { service, connection } = harness(() =>
      canvasExportTargetBindings(registration, canvasId),
    );

    const offer = (await service.offers(canvasId))?.targets.find(
      (candidate) => String(candidate.targetId) === GIST_EXPORT_TARGET_ID,
    );

    expect(offer?.status).toBe("not-connected");
    expect(offer?.formats).toEqual(["markdown"]);
    connection.close();
  });

  it("shows the account, the audience, and the public note on the card, and posts nothing until approved", async () => {
    const { registration, requests } = gistRegistration({ kind: "ready", account: "octocat" });
    const { service, connection } = harness(() =>
      canvasExportTargetBindings(registration, canvasId),
    );

    const prepared = await service.prepare(prepareRequest(GIST_EXPORT_TARGET_ID), true);
    if (prepared.kind === "refused") {
      console.log("REFUSAL:", prepared.code, prepared.message);
    }
    expect(prepared).toMatchObject({ kind: "approval" });
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }
    expect(prepared.card.destinationAccount).toBe("octocat");
    expect(prepared.card.destinationVisibility).toBe("secret");
    expect(prepared.card.destinationNote).toContain("visible to anyone");
    // The gist has no URL until it exists, so the card names no path.
    expect(prepared.card.destinationPath).toBeUndefined();
    expect(requests).toHaveLength(0);

    const exported = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });

    expect(exported.kind).toBe("exported");
    expect(requests).toHaveLength(1);
    connection.close();
  });

  it("offers no gist destination and refuses to prepare one while the GitHub plugin is off", async () => {
    const { registration, requests } = gistRegistration({ kind: "ready", account: "octocat" });
    const gist = registration.gist;
    if (gist === undefined) throw new Error("the registration carries a gist destination");
    const off: CanvasExportTargetRegistration = {
      ...registration,
      gist: { ...gist, isEffective: () => false },
    };
    const on: CanvasExportTargetRegistration = {
      ...registration,
      gist: { ...gist, isEffective: () => true },
    };
    const ids = (r: CanvasExportTargetRegistration) =>
      canvasExportTargetBindings(r, canvasId).map(
        (binding) => binding.target.contribution.targetId,
      );
    expect(ids(off)).not.toContain(GIST_EXPORT_TARGET_ID);
    expect(ids(on)).toContain(GIST_EXPORT_TARGET_ID);

    const { service, connection } = harness(() => canvasExportTargetBindings(off, canvasId));
    const prepared = await service.prepare(prepareRequest(GIST_EXPORT_TARGET_ID), true);
    expect(prepared.kind).toBe("refused");
    expect(requests).toHaveLength(0);
    connection.close();
  });

  it("posts a public gist when the person chose public on the card, and journals the URL", async () => {
    const { registration, requests } = gistRegistration({ kind: "ready", account: "octocat" });
    const { service, eventStore, connection } = harness(() =>
      canvasExportTargetBindings(registration, canvasId),
    );
    const prepared = await service.prepare(prepareRequest(GIST_EXPORT_TARGET_ID), true);
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }

    await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
      visibility: "public",
    });

    expect(requests[0]?.visibility).toBe("public");
    expect(eventStore.replay()[0]?.outcome).toEqual({
      kind: "receipt",
      receipt: {
        kind: "link",
        href: "https://gist.github.com/octocat/aa11bb22cc33dd44",
        remoteId: "aa11bb22cc33dd44",
      },
    });
    connection.close();
  });

  it("does not pass a client's audience choice to a destination that offered none", async () => {
    // A destination that describes nothing — no path, no account, no audience —
    // is the shape a third-party target with no card facts has. The route
    // forwards whatever visibility the client sent, so the service is what must
    // keep that choice from arriving as a confirmed audience.
    const seen: Array<{ readonly path?: string; readonly visibility?: string }> = [];
    const silent: CanvasExportTargetBinding = {
      facts: {
        installed: true,
        trusted: true,
        desiredEnabled: true,
        effectiveState: { kind: "effective" },
        connected: true,
      },
      target: {
        contribution: decodeCanvasExportContribution({
          schemaVersion: 1,
          kind: "canvas-export-contribution",
          targetId: "silent-destination",
          label: "Silent destination",
          formats: ["markdown"],
        }),
        exportDocument: async (output, confirmed) => {
          seen.push({ ...(confirmed === undefined ? {} : confirmed) });
          return { kind: "receipt", receipt: { kind: "remote-id", remoteId: "copy-1" } };
        },
      },
    };
    const { service, connection } = harness(() => [silent]);
    const prepared = await service.prepare(prepareRequest("silent-destination"), true);
    if (prepared.kind === "refused") {
      console.log("REFUSAL:", prepared.code, prepared.message);
    }
    expect(prepared).toMatchObject({ kind: "approval" });
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }

    const exported = await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
      visibility: "public",
    });

    expect(exported.kind).toBe("exported");
    expect(seen).toEqual([{}]);
    connection.close();
  });

  it("keeps the destination's own audience when no choice arrives", async () => {
    // The gist card offered an audience, so its destination hears the choice
    // only as a change to that audience — and with no choice at all, the
    // description the card showed stands.
    const { registration, requests } = gistRegistration({ kind: "ready", account: "octocat" });
    const { service, connection } = harness(() =>
      canvasExportTargetBindings(registration, canvasId),
    );
    const prepared = await service.prepare(prepareRequest(GIST_EXPORT_TARGET_ID), true);
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }

    await service.decide({
      canvasId,
      approvalId: prepared.card.approvalId,
      decision: "approved",
      permitted: true,
      actor: localActor,
    });

    expect(requests[0]?.visibility).toBe("secret");
    connection.close();
  });
});

describe("asynchronous destination descriptions", () => {
  it("waits for the destination before showing the approval card", async () => {
    const calls: CanvasExportRenderedOutput[] = [];
    const original = binding("reading-copy", calls);
    const target = {
      ...original.target,
      describeDestination: async () => ({ account: "Review account" }),
    };
    const { service, connection } = harness(() => [{ ...original, target }]);
    const prepared = await service.prepare(prepareRequest(), true);
    expect(prepared).toMatchObject({
      kind: "approval",
      card: { destinationAccount: "Review account" },
    });
    expect(calls).toHaveLength(0);
    connection.close();
  });

  it("refuses a destination disabled while its description is pending", async () => {
    const calls: CanvasExportRenderedOutput[] = [];
    const original = binding("reading-copy", calls);
    let enabled = true;
    const target = {
      ...original.target,
      describeDestination: async () => {
        enabled = false;
        return { account: "Review account" };
      },
    };
    const { service, connection } = harness(() => (enabled ? [{ ...original, target }] : []));
    expect(await service.prepare(prepareRequest(), true)).toMatchObject({
      kind: "refused",
      code: "not-offered",
    });
    expect(calls).toHaveLength(0);
    connection.close();
  });

  it("refuses a rejected description without exporting or recording an event", async () => {
    const calls: CanvasExportRenderedOutput[] = [];
    const original = binding("reading-copy", calls);
    const target = {
      ...original.target,
      describeDestination: async () => {
        throw new Error("private plugin diagnostic");
      },
    };
    const { service, connection, envelopes } = harness(() => [{ ...original, target }]);
    expect(await service.prepare(prepareRequest(), true)).toMatchObject({
      kind: "refused",
      code: "unavailable",
    });
    expect(calls).toHaveLength(0);
    expect(envelopes()).toHaveLength(0);
    connection.close();
  });
});

describe("export package identity", () => {
  it("requires a new approval after a destination package changes", async () => {
    const calls: CanvasExportRenderedOutput[] = [];
    const original = binding("reading-copy", calls);
    let identity = "reviewed-package-digest";
    const { service, connection } = harness(() => [{ ...original, identity }]);
    const prepared = await service.prepare(prepareRequest(), true);
    if (prepared.kind !== "approval") throw new Error("expected approval");
    identity = "replacement-package-digest";
    expect(
      await service.decide({
        canvasId,
        approvalId: prepared.card.approvalId,
        decision: "approved",
        permitted: true,
        actor: localActor,
      }),
    ).toMatchObject({ kind: "refused", code: "not-offered" });
    expect(calls).toHaveLength(0);
    connection.close();
  });

  it("lets a person-paired device prepare and approve a public-link export journaled as that device while refusing restricted remote devices", async () => {
    const calls: CanvasExportRenderedOutput[] = [];
    const original = binding("reading-copy", calls);
    const publicLinkBinding = {
      ...original,
      target: {
        ...original.target,
        describeDestination: async () => ({
          linkTerms: {
            defaultExpiryDays: 7,
            allowsPassword: true,
          },
        }),
      },
    };
    const { service, connection, envelopes } = harness(() => [publicLinkBinding]);

    // A restricted remote device is refused at prepare and cannot approve a link export.
    expect(await service.prepare(prepareRequest(), true, "remote-device")).toMatchObject({
      kind: "refused",
      code: "unauthorized",
    });

    const preparedForRestricted = await service.prepare(prepareRequest(), true, "local-window");
    if (preparedForRestricted.kind !== "approval") throw new Error("expected approval card");
    expect(
      await service.decide({
        canvasId,
        approvalId: preparedForRestricted.card.approvalId,
        decision: "approved",
        permitted: true,
        actor: remoteActor,
      }),
    ).toMatchObject({ kind: "refused", code: "unauthorized" });
    expect(calls).toHaveLength(0);

    // A person-paired device prepares and approves the public-link export,
    // keeping its own remote-device actor on the journaled export record.
    const preparedForPerson = await service.prepare(prepareRequest(), true, "local-window");
    if (preparedForPerson.kind !== "approval") throw new Error("expected approval card");
    const approved = await service.decide({
      canvasId,
      approvalId: preparedForPerson.card.approvalId,
      decision: "approved",
      permitted: true,
      personPairedDevice: true,
      actor: remoteActor,
    });
    expect(approved).toMatchObject({ kind: "exported" });
    expect(calls).toHaveLength(1);
    const recordedActors = envelopes().map((envelope) => envelope.actor);
    expect(recordedActors.length).toBeGreaterThan(0);
    expect(recordedActors.every((actor) => actor.kind === "remote-device")).toBe(true);
    connection.close();
  });

  it("refuses export prepare and decide for a Plan thread's Canvas, including when the thread enters Plan mid-approval", async () => {
    let inPlan = true;
    const { calls, service, eventStore, connection } = harness(undefined, {
      planMode: () => inPlan,
    });

    expect(await service.prepare(prepareRequest(), true)).toMatchObject({
      kind: "refused",
      code: "unauthorized",
    });

    inPlan = false;
    const prepared = await service.prepare(prepareRequest(), true);
    expect(prepared.kind).toBe("approval");
    if (prepared.kind !== "approval") {
      connection.close();
      return;
    }

    inPlan = true;
    expect(
      await service.decide({
        canvasId,
        approvalId: prepared.card.approvalId,
        decision: "approved",
        permitted: true,
        actor: localActor,
      }),
    ).toMatchObject({ kind: "refused", code: "unauthorized" });
    expect(calls).toHaveLength(0);
    expect(eventStore.replay()).toEqual([]);
    connection.close();
  });
});
