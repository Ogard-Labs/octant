import { describe, expect, it, vi } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasDefinition,
  type CanvasDefinition,
  type CanvasDesignBlock,
} from "@octant/contracts/canvas";
import { decodeCanvasContextSelection } from "@octant/contracts/canvasContext";
import { enqueueCanvasCommentTurn } from "../canvasCommentAgentTurn";
import { folderlessProvenance } from "../test-fixtures";
import {
  buildDesignStudioHost,
  designStudioDirectionId,
  designStudioNewPage,
  designStudioPages,
  designStudioSelectionLabel,
  designStudioTurnSelections,
  MAX_HELD_STUDIO_ASKS,
  type DesignStudioHostInput,
  type DesignStudioTurn,
} from "./designStudioHostValue";

const canvasId = "11111111-1111-4111-8111-111111111111" as never;
const versionId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" as never;
const savedVersionId = "ffffffff-ffff-4fff-8fff-ffffffffffff" as never;

function design(blockId: string, extra: Record<string, unknown> = {}) {
  return {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId,
    kind: "design",
    title: `Page ${blockId}`,
    size: "desktop",
    frames: [
      {
        frameId: "home",
        title: "Home / landing",
        html: '<section data-octant-id="root"><h1 data-octant-id="title">Hi</h1></section>',
      },
      { frameId: "pricing", title: "Pricing", html: '<section data-octant-id="root"></section>' },
    ],
    ...extra,
  };
}

function canvas(blocks: ReadonlyArray<Record<string, unknown>>): CanvasDefinition {
  return decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Launch / site",
    provenance: { ...folderlessProvenance, mode: "work" },
    sourceManifest: [],
    blocks,
  });
}

function pageOf(definition: CanvasDefinition, index = 0): CanvasDesignBlock {
  const block = definition.blocks[index];
  if (block?.kind !== "design") throw new Error("Expected a design block.");
  return block;
}

function hostInput(
  definition: CanvasDefinition,
  extra: Partial<DesignStudioHostInput> = {},
): DesignStudioHostInput {
  return {
    definition,
    canvasId,
    versionId,
    sequence: 4,
    mode: "work",
    activeBlockId: "a",
    onSelectPage: vi.fn(),
    ...extra,
  };
}

describe("Design Studio host", () => {
  it("treats a Canvas as Studio pages only when every block is a design that is not a document", () => {
    expect(
      designStudioPages(canvas([design("a"), design("b", { runsScript: true })])),
    ).toHaveLength(2);
    expect(designStudioPages(canvas([design("a"), design("doc", { size: "document" })]))).toBe(
      undefined,
    );
    expect(
      designStudioPages(
        canvas([
          design("a"),
          { schemaVersion: CANVAS_SCHEMA_VERSION, blockId: "note", kind: "rich-text", text: "x" },
        ]),
      ),
    ).toBe(undefined);
  });

  it("sends the design first, then each picked frame or layer, as selections the contract takes", () => {
    const definition = canvas([design("a")]);
    const selections = designStudioTurnSelections({
      canvasId,
      versionId,
      sequence: 4,
      displayName: definition.title,
      block: pageOf(definition),
      targets: [
        { frameId: "home", layerId: "title" },
        { frameId: "pricing" },
        { frameId: "gone" },
        { frameId: "pricing", layerId: "has space" },
        ...Array.from({ length: 30 }, (_, index) => ({
          frameId: "home",
          layerId: `layer-${String(index)}`,
        })),
      ],
    });
    expect(selections).toHaveLength(16);
    expect(selections[0]).toMatchObject({
      displayName: "Launch - site",
      target: { kind: "block", blockId: "a", label: "Page a" },
    });
    expect(selections[1]).toMatchObject({
      target: {
        kind: "frame",
        frameId: "home",
        elementId: "title",
        label: "Home - landing #title",
      },
    });
    expect(selections[2]).toMatchObject({ target: { kind: "frame", frameId: "pricing" } });
    expect(selections[2]).not.toHaveProperty("target.elementId");
    expect(selections[3]).toMatchObject({ target: { frameId: "pricing", label: "Pricing" } });
    expect(selections[3]).not.toHaveProperty("target.elementId");
    for (const selection of selections) {
      expect(() =>
        decodeCanvasContextSelection({ ...selection, id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }),
      ).not.toThrow();
    }
    expect(designStudioSelectionLabel(" / ")).toBe("-");
    expect(designStudioSelectionLabel("   ")).toBe("Design");
  });

  it("names each direction once, among the ones the Canvas already holds", () => {
    const taken = new Set(["dir-bold"]);
    expect(designStudioDirectionId("Bold!", taken)).toBe("dir-bold-2");
    expect(designStudioDirectionId("Calm and airy", taken)).toBe("dir-calm-and-airy");
    expect(designStudioDirectionId("☀️", taken)).toBe("dir-direction");
  });

  it("adds a page after the open one in its size and styles, without its script", () => {
    const definition = canvas([
      design("a", { runsScript: true, styles: "body { margin: 0 }" }),
      design("b"),
    ]);
    const added = designStudioNewPage(definition, pageOf(definition));
    if (!added.ok) throw new Error(added.message);
    expect(added.blocks.map((block) => String(block.blockId))).toEqual(["a", "page-3", "b"]);
    expect(added.page).toMatchObject({ size: "desktop", styles: "body { margin: 0 }" });
    expect(added.page.runsScript).toBe(undefined);
    expect(() => canvas(added.blocks)).not.toThrow();
  });

  it("saves the person's changes before asking, and names the version that save made", async () => {
    const definition = canvas([design("a")]);
    const send = vi.fn(async (_turn: DesignStudioTurn) => ({ status: "sent" as const }));
    const settle = vi.fn(async () => ({
      ok: true as const,
      versionId: savedVersionId,
      sequence: 5,
    }));
    const host = buildDesignStudioHost(hostInput(definition, { send, settle }));
    const outcome = await host.ask?.({
      askId: "ask-1",
      blockId: "a",
      prompt: "Bigger title",
      picks: [{ kind: "layer", frameId: "home", layerId: "title" }],
      marks: [],
    });
    expect(outcome).toEqual({ status: "sent" });
    expect(settle).toHaveBeenCalledOnce();
    const turn = send.mock.calls[0]?.[0];
    expect(turn?.prompt).toContain("version 5");
    expect(turn?.selections[0]).toMatchObject({ versionId: savedVersionId, sequence: 5 });
    expect(turn?.selections[1]).toMatchObject({ target: { elementId: "title" } });
  });

  it("sends a picture of the marked frame drawn from the saved version, and drops it if the send fails", async () => {
    const definition = canvas([design("a")]);
    const discard = vi.fn(async () => undefined);
    const stageMarksPictures = vi.fn(async () => ({
      attachmentIds: ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],
      frameIds: ["home"],
      discard,
    }));
    const settle = async () => ({ ok: true as const, versionId: savedVersionId, sequence: 5 });
    const marks = [
      {
        markId: "m1",
        frameId: "home",
        kind: "arrow" as const,
        points: [
          { x: 10, y: 10 },
          { x: 120, y: 40 },
        ],
        layerIds: ["title"],
      },
    ];
    const sent = vi.fn(async (_turn: DesignStudioTurn) => ({ status: "sent" as const }));
    const host = buildDesignStudioHost(
      hostInput(definition, { send: sent, settle, stageMarksPictures }),
    );
    expect(
      await host.ask?.({ askId: "ask-1", blockId: "a", prompt: "Move it", picks: [], marks }),
    ).toEqual({
      status: "sent",
    });
    expect(stageMarksPictures).toHaveBeenCalledWith(
      expect.objectContaining({ versionId: savedVersionId, marks }),
    );
    const turn = sent.mock.calls[0]?.[0];
    expect(turn?.attachmentIds).toEqual(["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]);
    expect(turn?.prompt).toContain('Attached: a picture of frame "Home / landing" (frameId home)');
    expect(turn?.prompt).toContain("an arrow in");
    expect(discard).not.toHaveBeenCalled();

    const refused = buildDesignStudioHost(
      hostInput(definition, {
        send: async () => ({ status: "refused" as const, message: "Busy." }),
        settle,
        stageMarksPictures,
      }),
    );
    expect(
      await refused.ask?.({ askId: "ask-2", blockId: "a", prompt: "Move it", picks: [], marks }),
    ).toEqual({
      status: "refused",
      message: "Busy.",
    });
    expect(discard).toHaveBeenCalledOnce();
  });

  it("retries an ask the host never answered with the same pictures, so the host answers it as a duplicate", async () => {
    const definition = canvas([design("a")]);
    const threadId = "22222222-2222-4222-8222-222222222222";
    // A queue that keeps each request's whole command, as the host does, and
    // takes the first send without answering.
    let version = 7;
    let answered = false;
    const receipts = new Map<string, string>();
    const execute = vi.fn(async (command: { readonly requestId: string }) => {
      const fingerprint = JSON.stringify(command);
      const receipt = receipts.get(command.requestId);
      if (receipt !== undefined) {
        return receipt === fingerprint
          ? { status: "duplicate" as const, requestId: command.requestId }
          : { status: "refused" as const, requestId: command.requestId, reason: "invalid-payload" };
      }
      receipts.set(command.requestId, fingerprint);
      version += 1;
      if (!answered) {
        answered = true;
        throw new Error("The connection dropped.");
      }
      return { status: "applied" as const, requestId: command.requestId };
    });
    const queue = {
      read: async () =>
        ({ scope: { mode: "work", threadId }, version, paused: false, items: [] }) as never,
      execute: execute as never,
    };
    let staged = 0;
    const discard = vi.fn(async () => undefined);
    const stageMarksPictures = vi.fn(async () => {
      staged += 1;
      return {
        attachmentIds: [`aaaaaaaa-aaaa-4aaa-8aaa-00000000000${String(staged)}`],
        frameIds: ["home"],
        discard,
      };
    });
    const host = buildDesignStudioHost(
      hostInput(definition, {
        send: async (turn) => {
          const [first, ...more] = turn.selections;
          if (first === undefined) throw new Error("Expected the design.");
          return enqueueCanvasCommentTurn(queue, {
            mode: "work",
            threadId,
            prompt: turn.prompt,
            attemptKey: turn.attemptKey,
            canvasSelection: first,
            moreSelections: more,
            ...(turn.attachmentIds === undefined ? {} : { attachmentIds: turn.attachmentIds }),
          });
        },
        stageMarksPictures,
        heldAsks: new Map(),
      }),
    );
    const ask = {
      askId: "ask-retried",
      blockId: "a",
      prompt: "Retry me",
      picks: [],
      marks: [
        {
          markId: "m1",
          frameId: "home",
          kind: "circle" as const,
          points: [
            { x: 10, y: 10 },
            { x: 60, y: 40 },
          ],
          layerIds: [],
        },
      ],
    };
    expect(await host.ask?.(ask)).toMatchObject({ status: "refused", unconfirmed: true });
    expect(discard).not.toHaveBeenCalled();
    expect(await host.ask?.(ask)).toEqual({ status: "sent" });
    expect(stageMarksPictures).toHaveBeenCalledOnce();
    const [first, retry] = execute.mock.calls.map(([command]) => command);
    expect(retry).toEqual(first);
    expect(first).toMatchObject({
      payload: { attachmentIds: ["aaaaaaaa-aaaa-4aaa-8aaa-000000000001"] },
    });
  });

  it("retries an ask under its id after the head moved, so the agent is not asked twice", async () => {
    const definition = canvas([design("a")]);
    const threadId = "22222222-2222-4222-8222-222222222222";
    // The queue takes the first send without answering, and the agent's
    // revision then moves the head before the person retries.
    let version = 7;
    let answered = false;
    const receipts = new Map<string, string>();
    const execute = vi.fn(async (command: { readonly requestId: string }) => {
      const fingerprint = JSON.stringify(command);
      const receipt = receipts.get(command.requestId);
      if (receipt !== undefined) {
        return receipt === fingerprint
          ? { status: "duplicate" as const, requestId: command.requestId }
          : { status: "refused" as const, requestId: command.requestId, reason: "invalid-payload" };
      }
      receipts.set(command.requestId, fingerprint);
      version += 1;
      if (!answered) {
        answered = true;
        throw new Error("The connection dropped.");
      }
      return { status: "applied" as const, requestId: command.requestId };
    });
    const queue = {
      read: async () =>
        ({ scope: { mode: "work", threadId }, version, paused: false, items: [] }) as never,
      execute: execute as never,
    };
    let sequence = 4;
    const settle = vi.fn(async () => {
      sequence += 1;
      return { ok: true as const, versionId: savedVersionId, sequence };
    });
    const discard = vi.fn(async () => undefined);
    const stageMarksPictures = vi.fn(async () => ({
      attachmentIds: ["aaaaaaaa-aaaa-4aaa-8aaa-000000000001"],
      frameIds: ["home"],
      discard,
    }));
    const heldAsks = new Map();
    const hostAt = () =>
      buildDesignStudioHost(
        hostInput(definition, {
          sequence,
          send: async (turn) => {
            const [first, ...more] = turn.selections;
            if (first === undefined) throw new Error("Expected the design.");
            return enqueueCanvasCommentTurn(queue, {
              mode: "work",
              threadId,
              prompt: turn.prompt,
              attemptKey: turn.attemptKey,
              canvasSelection: first,
              moreSelections: more,
              ...(turn.attachmentIds === undefined ? {} : { attachmentIds: turn.attachmentIds }),
            });
          },
          settle,
          stageMarksPictures,
          heldAsks,
        }),
      );
    const ask = {
      askId: "ask-after-the-head-moved",
      blockId: "a",
      prompt: "Retry me",
      picks: [],
      marks: [
        {
          markId: "m1",
          frameId: "home",
          kind: "circle" as const,
          points: [
            { x: 10, y: 10 },
            { x: 60, y: 40 },
          ],
          layerIds: [],
        },
      ],
    };
    expect(await hostAt().ask?.(ask)).toMatchObject({ status: "refused", unconfirmed: true });
    sequence += 3;
    // The window rebuilds the host for the new head; the held ask outlives it.
    expect(await hostAt().ask?.(ask)).toEqual({ status: "sent" });
    const [first, retry] = execute.mock.calls.map(([command]) => command);
    expect(retry).toEqual(first);
    expect(first).toMatchObject({ payload: { prompt: expect.stringContaining("version 5") } });
    expect(stageMarksPictures).toHaveBeenCalledOnce();
    expect(discard).not.toHaveBeenCalled();
    expect(heldAsks.size).toBe(0);
  });

  it("drops an unanswered ask's pictures when the person lets go of it, and keeps only a few", async () => {
    const definition = canvas([design("a")]);
    const discards: string[] = [];
    let staged = 0;
    const stageMarksPictures = vi.fn(async () => {
      staged += 1;
      const id = `aaaaaaaa-aaaa-4aaa-8aaa-00000000000${String(staged)}`;
      return {
        attachmentIds: [id],
        frameIds: ["home"],
        discard: async () => {
          discards.push(id);
        },
      };
    });
    const send = vi.fn(async (_turn: DesignStudioTurn) => ({
      status: "refused" as const,
      message: "This computer did not confirm the message.",
      unconfirmed: true as const,
    }));
    const heldAsks = new Map();
    const host = buildDesignStudioHost(
      hostInput(definition, { send, stageMarksPictures, heldAsks }),
    );
    const ask = (askId: string) => ({
      askId,
      blockId: "a",
      prompt: "Circle this",
      picks: [],
      marks: [
        {
          markId: "m1",
          frameId: "home",
          kind: "circle" as const,
          points: [
            { x: 10, y: 10 },
            { x: 60, y: 40 },
          ],
          layerIds: [],
        },
      ],
    });
    await host.ask?.(ask("ask-1"));
    host.forgetAsk?.("ask-1");
    expect(discards).toEqual(["aaaaaaaa-aaaa-4aaa-8aaa-000000000001"]);
    expect(heldAsks.has("ask-1")).toBe(false);

    // A new ask is a new turn, under a new key.
    await host.ask?.(ask("ask-2"));
    const [firstTurn, secondTurn] = send.mock.calls.map(([turn]) => turn);
    expect(secondTurn?.attemptKey).not.toBe(firstTurn?.attemptKey);

    for (const askId of ["ask-3", "ask-4", "ask-5", "ask-6"]) await host.ask?.(ask(askId));
    expect([...heldAsks.keys()]).toEqual(["ask-3", "ask-4", "ask-5", "ask-6"]);
    expect(heldAsks.size).toBe(MAX_HELD_STUDIO_ASKS);
    expect(discards).toEqual([
      "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
      "aaaaaaaa-aaaa-4aaa-8aaa-000000000002",
    ]);
  });

  it("sends marks as text alone when no picture could be drawn", async () => {
    const send = vi.fn(async (_turn: DesignStudioTurn) => ({ status: "sent" as const }));
    const host = buildDesignStudioHost(
      hostInput(canvas([design("a")]), {
        send,
        stageMarksPictures: async () => undefined,
      }),
    );
    await host.ask?.({
      askId: "ask-1",
      blockId: "a",
      prompt: "Look here",
      picks: [],
      marks: [
        {
          markId: "m1",
          frameId: "home",
          kind: "note",
          points: [{ x: 4, y: 4 }],
          text: "Too loud",
          layerIds: [],
        },
      ],
    });
    const turn = send.mock.calls[0]?.[0];
    expect(turn?.attachmentIds).toBeUndefined();
    expect(turn?.prompt).not.toContain("Attached:");
    expect(turn?.prompt).toContain('"Too loud"');
  });

  it("asks nothing when the changes could not be saved", async () => {
    const send = vi.fn(async (_turn: DesignStudioTurn) => ({ status: "sent" as const }));
    const host = buildDesignStudioHost(
      hostInput(canvas([design("a")]), {
        send,
        settle: async () => ({ ok: false as const, message: "Could not save." }),
      }),
    );
    expect(await host.critique?.({ blockId: "a", frameIds: [] })).toEqual({
      status: "refused",
      message: "Could not save.",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("offers directions and pictures only in Work and Code, and only with somewhere to send", () => {
    const definition = canvas([design("a")]);
    const send = vi.fn(async () => ({ status: "sent" as const }));
    const branchDirections = vi.fn();
    const offline = buildDesignStudioHost(hostInput(definition));
    expect(offline.ask).toBe(undefined);
    expect(offline.critique).toBe(undefined);
    expect(offline.pages?.list.map((page) => page.blockId)).toEqual(["a"]);
    const chat = buildDesignStudioHost(
      hostInput(definition, { mode: "chat", send, branchDirections, providerGroups: [] }),
    );
    expect(chat.ask).toBeTypeOf("function");
    expect(chat.explore).toBe(undefined);
    expect(chat.startFrom).toBe(undefined);
    const work = buildDesignStudioHost(
      hostInput(definition, { send, branchDirections, providerGroups: [] }),
    );
    expect(work.explore).toBeDefined();
    expect(work.startFrom).toBeTypeOf("function");
    expect(work.buildInCode).toBe(undefined);
  });

  it("branches and saves a direction per brief, then asks the thread to delegate each", async () => {
    const definition = canvas([design("a")]);
    const send = vi.fn(async (_turn: DesignStudioTurn) => ({ status: "sent" as const }));
    const settle = vi.fn();
    const branchDirections = vi.fn(async () => ({
      ok: true as const,
      directions: [
        { directionId: "dir-bold", blockId: "a-dir-bold" },
        { directionId: "dir-calm", blockId: "a-dir-calm" },
      ],
      versionId: savedVersionId,
      sequence: 6,
    }));
    const host = buildDesignStudioHost(
      hostInput(definition, { send, settle, branchDirections, providerGroups: [] }),
    );
    const outcome = await host.explore?.start({
      blockId: "a",
      briefs: [
        { name: "Bold", brief: "Big type" },
        { name: "Calm", brief: "Air" },
      ],
    });
    expect(outcome).toEqual({ status: "sent" });
    expect(branchDirections).toHaveBeenCalledWith("a", [
      { directionId: "dir-bold", name: "Bold", brief: "Big type" },
      { directionId: "dir-calm", name: "Calm", brief: "Air" },
    ]);
    expect(settle).not.toHaveBeenCalled();
    const turn = send.mock.calls[0]?.[0];
    expect(turn?.prompt).toContain('compareGroup "explore-a-6"');
    expect(turn?.prompt).toContain("blockId a-dir-calm");
    expect(turn?.selections[0]).toMatchObject({ versionId: savedVersionId, sequence: 6 });
  });

  it("keeps the compare group within what a delegate accepts, however long the names", async () => {
    const longId = `page-${"x".repeat(80)}`;
    const definition = canvas([design(longId)]);
    const send = vi.fn(async (_turn: DesignStudioTurn) => ({ status: "sent" as const }));
    const names = ["Minimal Scandinavian layout", "Editorial magazine spread", "Playful hero"];
    const host = buildDesignStudioHost(
      hostInput(definition, {
        send,
        providerGroups: [],
        branchDirections: async (_blockId, named) => ({
          ok: true as const,
          directions: named.map((entry) => ({
            directionId: entry.directionId,
            blockId: `${longId.slice(0, 40)}-${entry.directionId}`,
          })),
          versionId: savedVersionId,
          sequence: 123_456,
        }),
      }),
    );
    await host.explore?.start({
      blockId: longId,
      briefs: names.map((name) => ({ name, brief: "A direction" })),
    });
    const group = /compareGroup "([^"]+)"/.exec(send.mock.calls[0]?.[0].prompt ?? "")?.[1];
    expect(group).toBeDefined();
    expect(group?.length).toBeLessThanOrEqual(64);
  });

  it("asks the thread to build a design system component, and offers none without a catalog", async () => {
    const send = vi.fn(async (_turn: DesignStudioTurn) => ({ status: "sent" as const }));
    const systemComponents = {
      systemName: "Acme",
      components: [{ id: "card", name: "Card", states: [], props: ["title"] }],
    };
    const host = buildDesignStudioHost(
      hostInput(canvas([design("a")]), { send, systemComponents }),
    );
    expect(host.systemComponents?.components).toEqual(systemComponents.components);
    expect(
      await host.systemComponents?.add?.({
        blockId: "a",
        frameId: "home",
        componentId: "card",
        afterLayerId: "title",
      }),
    ).toEqual({ status: "sent" });
    const turn = send.mock.calls[0]?.[0];
    expect(turn?.prompt).toContain(
      'Add the Card component from the Project\'s design system "Acme"',
    );
    expect(turn?.selections[1]).toMatchObject({ target: { elementId: "title" } });
    expect(
      await host.systemComponents?.add?.({ blockId: "a", frameId: "home", componentId: "gone" }),
    ).toMatchObject({ status: "refused" });
    // Without a thread to ask, the catalog is listed but nothing offers to build it.
    expect(
      buildDesignStudioHost(hostInput(canvas([design("a")]), { systemComponents })).systemComponents
        ?.add,
    ).toBeUndefined();
    expect(
      buildDesignStudioHost(
        hostInput(canvas([design("a")]), {
          send,
          systemComponents: { systemName: "Acme", components: [] },
        }),
      ).systemComponents,
    ).toBeUndefined();
  });

  it("hands the design to a checkout thread draft, sending nothing itself", () => {
    const startCheckoutThread = vi.fn();
    const host = buildDesignStudioHost(hostInput(canvas([design("a")]), { startCheckoutThread }));
    host.buildInCode?.({ blockId: "a", frameIds: ["pricing"] });
    expect(startCheckoutThread).toHaveBeenCalledWith(
      expect.stringContaining('Frames to build: frame "Pricing" (frameId pricing).'),
    );
  });
});
