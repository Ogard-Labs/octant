import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasDesignBlock,
} from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import {
  designComponentInstanceHtml,
  designComponentRefusal,
  designInstancesRefusal,
  designInstancesSizeRefusal,
  designLayerInstance,
  detachDesignInstance,
  keepDesignInstanceEdits,
  makeDesignComponent,
  redrawDesignComponentInstances,
  redrawDesignFrameInstances,
  updateDesignComponentFromInstance,
} from "./canvasDesignComponents";
import { CanvasPolicyRejected, validateCanvasDefinition } from "./canvasPolicy";

const CARD =
  '<article class="card" style="padding: 16px; background: white"><h3 data-octant-slot="title">Plan</h3><p data-octant-slot="price">$9</p><span class="badge">New</span></article>';

function design(frames: ReadonlyArray<string>, extra: Record<string, unknown> = {}) {
  const block = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "site",
    kind: "design",
    title: "Site",
    size: "desktop",
    frames: frames.map((html, index) => ({
      frameId: `f${String(index + 1)}`,
      title: `Frame ${String(index + 1)}`,
      html,
    })),
    ...extra,
  });
  if (block.kind !== "design") throw new Error("Expected a design.");
  return block;
}

const withCard = (frames: ReadonlyArray<string>) =>
  design(frames, {
    components: [{ componentId: "card", name: "Card", html: CARD, exposes: ["background"] }],
  });

function cardComponent() {
  const [component] = withCard(["<p>Plans</p>"]).components ?? [];
  if (component === undefined) throw new Error("Expected a component.");
  return component;
}

function html(block: CanvasDesignBlock, index = 0): string {
  return block.frames[index]?.html ?? "";
}

function canvasOf(blocks: ReadonlyArray<CanvasDesignBlock>) {
  return {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Components",
    provenance: {
      mode: "chat",
      hostId: "local",
      projectId: "22222222-2222-4222-8222-222222222222",
      threadId: "33333333-3333-4333-8333-333333333333",
      actor: { kind: "local-user", actorId: "55555555-5555-4555-8555-555555555555" },
      providerInstanceId: "44444444-4444-4444-8444-444444444444",
      modelId: "octant-test-model",
      createdAt: "2026-12-21T09:00:00.000Z",
    },
    sourceManifest: [],
    blocks,
  };
}

function refusal(action: () => unknown): CanvasPolicyRejected {
  try {
    action();
  } catch (error) {
    if (error instanceof CanvasPolicyRejected) return error;
    throw error;
  }
  throw new Error("Expected a policy refusal.");
}

/** A design whose frames place the component `id`, written as `component`. */
function placing(id: string, component: string, frames: ReadonlyArray<string>) {
  return design(frames, { components: [{ componentId: id, name: id, html: component }] });
}

describe("design components", () => {
  it("draws a new instance with the component's markup and ids numbered in its order", () => {
    expect(designComponentInstanceHtml(cardComponent(), "card-1")).toBe(
      '<article class="card" style="padding: 16px; background: white" data-octant-id="card-1" data-octant-component="card"><h3 data-octant-slot="title" data-octant-id="card-1.1">Plan</h3><p data-octant-slot="price" data-octant-id="card-1.2">$9</p><span class="badge" data-octant-id="card-1.3">New</span></article>',
    );
  });

  it("keeps an instance's slot text and exposed styles, and takes the rest from its component", () => {
    const stale =
      '<section data-octant-id="root"><article data-octant-component="card" data-octant-id="pro" style="background: black; padding: 2px"><h3 data-octant-slot="title">Pro</h3><span>Old badge</span></article></section>';
    const block = redrawDesignComponentInstances(withCard([stale]));
    expect(html(block)).toBe(
      '<section data-octant-id="root"><article class="card" style="padding: 16px; background: black" data-octant-id="pro" data-octant-component="card"><h3 data-octant-slot="title" data-octant-id="pro.1">Pro</h3><p data-octant-slot="price" data-octant-id="pro.2">$9</p><span class="badge" data-octant-id="pro.3">New</span></article></section>',
    );
    // Drawing it again changes nothing, and a frame with no instance is left as written.
    expect(redrawDesignComponentInstances(block)).toBe(block);
    const plain = withCard(["<p data-octant-id=a>Hi</p>"]);
    expect(redrawDesignComponentInstances(plain)).toBe(plain);
  });

  it("makes a layer a component, with its text as slots, and the layer its first instance", () => {
    const block = design([
      '<div data-octant-id="hero"><div data-octant-id="tile" style="color: red"><h2 data-octant-id="t">Fast</h2><p data-octant-id="d">It is quick.</p></div></div>',
    ]);
    const made = makeDesignComponent(block, {
      frameId: "f1",
      layerId: "tile",
      name: "Feature tile",
    });
    if (!made.ok) throw new Error(made.message);
    expect(made.componentId).toBe("feature-tile");
    expect(made.block.components?.[0]).toMatchObject({
      componentId: "feature-tile",
      name: "Feature tile",
      html: '<div style="color: red"><h2 data-octant-slot="text-1">Fast</h2><p data-octant-slot="text-2">It is quick.</p></div>',
    });
    expect(html(made.block)).toBe(
      '<div data-octant-id="hero"><div style="color: red" data-octant-id="tile" data-octant-component="feature-tile"><h2 data-octant-slot="text-1" data-octant-id="tile.1">Fast</h2><p data-octant-slot="text-2" data-octant-id="tile.2">It is quick.</p></div></div>',
    );
    expect(makeDesignComponent(made.block, { frameId: "f1", layerId: "tile", name: "x" })).toEqual({
      ok: false,
      message: "That layer is, holds, or sits in an instance already.",
    });
    expect(
      makeDesignComponent(made.block, { frameId: "f1", layerId: "tile.1", name: "x" }),
    ).toMatchObject({ ok: false });
    expect(made.block.components?.[0]?.exposes).toContain("margin-left");
  });

  it("changes every instance when one instance's markup becomes its component's", () => {
    const one = designComponentInstanceHtml(cardComponent(), "a");
    if (one === undefined) throw new Error("Expected an instance.");
    const block = withCard([one, one]);
    expect(redrawDesignComponentInstances(block)).toBe(block);
    const edited = {
      ...block,
      frames: block.frames.map((frame, index) =>
        index === 0 ? { ...frame, html: one.replace('class="badge"', 'class="badge hot"') } : frame,
      ),
    };
    const updated = updateDesignComponentFromInstance(edited, { frameId: "f1", layerId: "a" });
    if (!updated.ok) throw new Error(updated.message);
    expect(updated.block.components?.[0]?.html).toContain('class="badge hot"');
    expect(updated.block.components?.[0]?.html).not.toContain("data-octant-id");
    expect(html(updated.block, 1)).toContain('class="badge hot"');
  });

  it("keeps an instance's own edits to it, and gives its component every other edit", () => {
    const block = redrawDesignComponentInstances(
      withCard([
        '<main><article data-octant-component="card" data-octant-id="a"></article><article data-octant-component="card" data-octant-id="b"></article></main>',
      ]),
    );
    const edit = (from: string, to: string) => ({
      ...block,
      frames: block.frames.map((frame) => ({ ...frame, html: frame.html.replace(from, to) })),
    });
    // A slot's text and an exposed style, written in another order, stay the instance's own.
    const own = edit(
      '<article class="card" style="padding: 16px; background: white" data-octant-id="a"',
      '<article data-octant-id="a" style="background: black; padding: 16px" class="card"',
    );
    const ownText = {
      ...own,
      frames: own.frames.map((frame) => ({
        ...frame,
        html: frame.html.replace(">Plan<", ">Pro<"),
      })),
    };
    const kept = keepDesignInstanceEdits(ownText, "f1");
    if (!kept.ok) throw new Error(kept.message);
    expect(kept.componentIds).toEqual([]);
    expect(kept.block.components).toBe(block.components);
    expect(html(kept.block)).toContain(">Pro<");
    expect(html(kept.block)).toContain("background: black");
    // Any other change becomes the component's, so the other instance takes it.
    const shared = keepDesignInstanceEdits(
      edit(
        '<span class="badge" data-octant-id="a.3">New</span>',
        '<span class="badge" data-octant-id="a.3">Sale</span>',
      ),
      "f1",
    );
    if (!shared.ok) throw new Error(shared.message);
    expect(shared.componentIds).toEqual(["card"]);
    expect(html(shared.block)).toContain('<span class="badge" data-octant-id="b.3">Sale</span>');
    expect(shared.block.components?.[0]?.html).toContain(">Sale<");
    // An edit the component cannot hold is refused.
    expect(
      keepDesignInstanceEdits(
        edit(
          'data-octant-slot="price" data-octant-id="a.2"',
          'data-octant-slot="title" data-octant-id="a.2"',
        ),
        "f1",
      ),
    ).toMatchObject({ ok: false });
  });

  it("finds the instance a layer is or sits in", () => {
    const frame = html(
      redrawDesignComponentInstances(
        withCard([
          '<main data-octant-id="m"><article data-octant-component="card" data-octant-id="a"></article></main>',
        ]),
      ),
    );
    expect(designLayerInstance(frame, "a")).toEqual({ instanceId: "a", componentId: "card" });
    expect(designLayerInstance(frame, "a.2")).toEqual({ instanceId: "a", componentId: "card" });
    expect(designLayerInstance(frame, "m")).toBe(undefined);
  });

  it("detaches an instance into ordinary markup that keeps what it drew", () => {
    const block = redrawDesignComponentInstances(
      withCard(['<article data-octant-component="card" data-octant-id="x"></article>']),
    );
    const detached = detachDesignInstance(block, { frameId: "f1", layerId: "x" });
    if (!detached.ok) throw new Error(detached.message);
    expect(html(detached.block)).not.toContain("data-octant-component");
    expect(html(detached.block)).not.toContain("data-octant-slot");
    expect(html(detached.block)).toContain('<h3 data-octant-id="x.1">Plan</h3>');
  });

  it("refuses a component that is not one element of static markup with named slots", () => {
    const none = new Set<string>();
    expect(designComponentRefusal({ html: "<p>a</p><p>b</p>" }, none)).toMatch(/one element/);
    expect(designComponentRefusal({ html: "<div><script>x()</script></div>" }, none)).toBeDefined();
    expect(
      designComponentRefusal({ html: '<div><i data-octant-component="card"></i></div>' }, none),
    ).toMatch(/places another component/);
    expect(
      designComponentRefusal(
        { html: '<div><b data-octant-slot="a">1</b><i data-octant-slot="a">2</i></div>' },
        none,
      ),
    ).toMatch(/twice/);
    expect(designComponentRefusal({ html: '<div data-octant-slot="a">1</div>' }, none)).toMatch(
      /root a slot/,
    );
    expect(designComponentRefusal({ html: CARD }, none)).toBe(undefined);
  });

  it("refuses an instance of a component the design does not define, or one inside another", () => {
    const ids = new Set(["card"]);
    expect(designInstancesRefusal('<div data-octant-component="gone"></div>', ids)).toMatch(
      /does not define/,
    );
    expect(
      designInstancesRefusal(
        '<div data-octant-component="card"><b data-octant-component="card"></b></div>',
        ids,
      ),
    ).toMatch(/inside another/);
    expect(designInstancesRefusal("<p>none</p>", ids)).toBe(undefined);
    expect(redrawDesignFrameInstances('<div data-octant-component="gone"></div>', [])).toBe(
      '<div data-octant-component="gone"></div>',
    );
  });

  it("draws instances again whenever a Canvas is validated, and refuses one with no component", () => {
    const definition = canvasOf([
      withCard(['<article data-octant-component="card" data-octant-id="c"></article>']),
    ]);
    const validated = validateCanvasDefinition(definition);
    const block = validated.blocks[0];
    expect(block?.kind === "design" ? html(block) : "").toContain(
      '<h3 data-octant-slot="title" data-octant-id="c.1">Plan</h3>',
    );
    expect(() =>
      validateCanvasDefinition({
        ...definition,
        blocks: [design(['<article data-octant-component="card"></article>'])],
      }),
    ).toThrow(/does not define/);
  });

  it("refuses, before drawing any, instances that would draw a frame past its size", () => {
    // About 52 KB of spans placed over and over in three full frames: drawn,
    // that is millions of elements and hundreds of megabytes.
    const instance = '<div data-octant-component="big"></div>';
    const full = instance.repeat(Math.floor(60_000 / instance.length));
    const big = placing("big", `<div>${"<span></span>".repeat(4_000)}</div>`, [full, full, full]);
    expect(refusal(() => validateCanvasDefinition(canvasOf([big])))).toMatchObject({
      code: "design-markup-refused",
      message: expect.stringMatching(
        /frame f1 places the component big \d+ times, which would draw the frame past 65536 characters/,
      ),
    });
    // Nothing draws it, whoever asks.
    expect(redrawDesignFrameInstances(full, big.components ?? [])).toBe(full);
    expect(redrawDesignComponentInstances(big)).toBe(big);

    // A 3 KB component placed 30 times is refused by name, not by the store.
    const note = placing("note", `<p>${"x".repeat(3_000)}</p>`, [
      '<p data-octant-component="note"></p>'.repeat(30),
    ]);
    expect(refusal(() => validateCanvasDefinition(canvasOf([note])))).toMatchObject({
      code: "design-markup-refused",
      message: expect.stringMatching(
        /places the component note 30 times, which would draw the frame past 65536 characters/,
      ),
    });

    // A short component of many elements is counted by its elements.
    const list = `<ul>${"<li></li>".repeat(100)}</ul>`;
    expect(
      designInstancesSizeRefusal(
        '<ul data-octant-component="list"></ul>'.repeat(30),
        placing("list", list, ["<p>Plans</p>"]).components ?? [],
      ),
    ).toMatch(/places the component list 30 times, which would draw the frame past 3000 elements/);
    expect(
      designInstancesSizeRefusal(
        '<ul data-octant-component="list"></ul>'.repeat(29),
        placing("list", list, ["<p>Plans</p>"]).components ?? [],
      ),
    ).toBeUndefined();
  });

  it("measures a frame again once its instances are drawn", () => {
    // Under the estimate, but each drawn element gains its layer id.
    const box = `<p>${"<b></b>".repeat(100)}</p>`;
    const frame = '<p data-octant-component="box"></p>'.repeat(29);
    expect(designInstancesSizeRefusal(frame, placing("box", box, [frame]).components ?? [])).toBe(
      undefined,
    );
    expect(
      refusal(() => validateCanvasDefinition(canvasOf([placing("box", box, [frame])]))),
    ).toMatchObject({
      code: "design-markup-refused",
      message: expect.stringMatching(
        /frame f1 draws its component instances past 65536 characters/,
      ),
    });
  });
});
