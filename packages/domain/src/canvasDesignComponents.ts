import {
  CANVAS_MAX_DESIGN_COMPONENTS,
  CANVAS_MAX_DESIGN_MARKUP_LENGTH,
  type CanvasDesignBlock,
  type CanvasDesignComponent,
} from "@octant/contracts/canvas";
import { CanvasDesignComponentId } from "@octant/contracts/canvas-identity";
import { Schema } from "effect";
import {
  DESIGN_MAX_ELEMENTS_PER_FRAME,
  parseDesignHtmlTree,
  parseInlineStyle,
  serializeDesignHtmlTree,
  serializeInlineStyle,
  type DesignHtmlAttribute,
  type DesignHtmlNode,
} from "./canvasDesignLayerPolicy";
import { canvasDesignMarkupRefusal } from "./canvasDesignPolicy";

/**
 * Design components: markup a design defines once and places as instances.
 *
 * An instance is stored in its frame as drawn, so every renderer, export, and
 * share draws it with no knowledge of components. Its root names the
 * component in `data-octant-component`; elements marked `data-octant-slot`
 * hold the text an instance may change, and the style properties the
 * component `exposes` are the only ones an instance may set on its root.
 * Drawing an instance again from its component keeps those, takes everything
 * else from the component, and numbers the elements inside it
 * `<instance id>.<n>` in the component's own order, so the same component
 * always gives the same layer ids.
 */

export const DESIGN_COMPONENT_ATTRIBUTE = "data-octant-component";
export const DESIGN_SLOT_ATTRIBUTE = "data-octant-slot";
const LAYER_ID_ATTRIBUTE = "data-octant-id";
const SLOT_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const ANY_COMPONENT_ATTRIBUTE = /[\s"'/]data-octant-component\s*=/i;

type DesignHtmlElement = Extract<DesignHtmlNode, { readonly kind: "element" }>;

function isElement(node: DesignHtmlNode): node is DesignHtmlElement {
  return node.kind === "element";
}

function attributeOf(node: DesignHtmlElement, name: string): string | undefined {
  const found = node.attributes.find((attribute) => attribute.name.toLowerCase() === name);
  return found === undefined ? undefined : (found.value ?? "");
}

function withoutAttributes(
  attributes: ReadonlyArray<DesignHtmlAttribute>,
  names: ReadonlyArray<string>,
): ReadonlyArray<DesignHtmlAttribute> {
  return attributes.filter((attribute) => !names.includes(attribute.name.toLowerCase()));
}

/** The one element a component's markup holds, or `undefined` when it holds more or none. */
function componentRoot(html: string): DesignHtmlElement | undefined {
  const nodes = parseDesignHtmlTree(html).filter(
    (node) => node.kind !== "comment" && !(node.kind === "text" && node.text.trim() === ""),
  );
  const [root] = nodes;
  return nodes.length === 1 && root !== undefined && isElement(root) ? root : undefined;
}

function* elementsOf(nodes: ReadonlyArray<DesignHtmlNode>): Generator<DesignHtmlElement> {
  for (const node of nodes) {
    if (!isElement(node)) continue;
    yield node;
    yield* elementsOf(node.children);
  }
}

/** The slots a component's markup names, in its order. */
export function designComponentSlots(component: Pick<CanvasDesignComponent, "html">) {
  const root = componentRoot(component.html);
  if (root === undefined) return [];
  return [...elementsOf([root])].flatMap((element) => {
    const slot = attributeOf(element, DESIGN_SLOT_ATTRIBUTE);
    return slot === undefined ? [] : [slot];
  });
}

/**
 * Why a component cannot be kept as written, or `undefined` when it can. It
 * is static markup with one root element, places no other component, and
 * names each slot once.
 */
export function designComponentRefusal(
  component: Pick<CanvasDesignComponent, "html">,
  declaredAssets: ReadonlySet<string>,
): string | undefined {
  const root = componentRoot(component.html);
  if (root === undefined) return "must be one element, such as a card or a button.";
  const markup = canvasDesignMarkupRefusal(component.html, declaredAssets, false);
  if (markup !== undefined) return markup;
  if (ANY_COMPONENT_ATTRIBUTE.test(component.html)) {
    return "places another component; a component holds markup and slots only.";
  }
  if (attributeOf(root, DESIGN_SLOT_ATTRIBUTE) !== undefined) {
    return "makes its root a slot; mark the elements inside it that hold text.";
  }
  const seen = new Set<string>();
  for (const slot of designComponentSlots(component)) {
    if (!SLOT_NAME.test(slot)) {
      return `names the slot "${slot}"; a slot name starts with a letter and holds letters, digits, - and _.`;
    }
    if (seen.has(slot)) return `names the slot ${slot} twice.`;
    seen.add(slot);
  }
  return undefined;
}

/**
 * Why a frame's instances cannot be drawn from the design's components, or
 * `undefined` when they can: each names a component the design defines, and
 * no instance sits inside another.
 */
export function designInstancesRefusal(
  html: string,
  componentIds: ReadonlySet<string>,
): string | undefined {
  if (!ANY_COMPONENT_ATTRIBUTE.test(html)) return undefined;
  const visit = (nodes: ReadonlyArray<DesignHtmlNode>, inside: boolean): string | undefined => {
    for (const node of nodes) {
      if (!isElement(node)) continue;
      const named = attributeOf(node, DESIGN_COMPONENT_ATTRIBUTE);
      if (named !== undefined) {
        if (inside) return "places a component inside another component's instance.";
        if (!componentIds.has(named)) {
          return `places the component ${named}, which the design does not define.`;
        }
      }
      const refusal = visit(node.children, inside || named !== undefined);
      if (refusal !== undefined) return refusal;
    }
    return undefined;
  };
  return visit(parseDesignHtmlTree(html), false);
}

/**
 * Why drawing a frame's instances would make the frame larger than a frame
 * may be, or `undefined` when it would not. It is measured before anything
 * is drawn, as each component's own length and elements times the instances
 * that place it, so a component placed many times is refused by name before
 * it costs anything to draw. The drawn frame's length is checked again after.
 */
export function designInstancesSizeRefusal(
  html: string,
  components: ReadonlyArray<CanvasDesignComponent>,
): string | undefined {
  if (!ANY_COMPONENT_ATTRIBUTE.test(html)) return undefined;
  return drawnSizeRefusal(parseDesignHtmlTree(html), components);
}

function drawnSizeRefusal(
  tree: ReadonlyArray<DesignHtmlNode>,
  components: ReadonlyArray<CanvasDesignComponent>,
): string | undefined {
  const sizes = new Map<string, { readonly length: number; readonly elements: number }>();
  for (const component of components) {
    const root = componentRoot(component.html);
    if (root === undefined) continue;
    sizes.set(String(component.componentId), {
      length: component.html.length,
      elements: [...elementsOf([root])].length,
    });
  }
  const placed = new Map<string, number>();
  let length = 0;
  let elements = 0;
  const visit = (nodes: ReadonlyArray<DesignHtmlNode>): void => {
    for (const node of nodes) {
      if (!isElement(node)) continue;
      const componentId = attributeOf(node, DESIGN_COMPONENT_ATTRIBUTE) ?? "";
      const size = sizes.get(componentId);
      if (size === undefined) {
        elements += 1;
        visit(node.children);
        continue;
      }
      placed.set(componentId, (placed.get(componentId) ?? 0) + 1);
      length += size.length;
      elements += size.elements;
    }
  };
  visit(tree);
  if (placed.size === 0) return undefined;
  const tooLong = length > CANVAS_MAX_DESIGN_MARKUP_LENGTH;
  if (!tooLong && elements <= DESIGN_MAX_ELEMENTS_PER_FRAME) return undefined;
  // Name the component that draws the most of what is over.
  let largest: { readonly componentId: string; readonly times: number; readonly drawn: number } = {
    componentId: "",
    times: 0,
    drawn: -1,
  };
  for (const [componentId, times] of placed) {
    const size = sizes.get(componentId);
    const drawn = times * (size === undefined ? 0 : tooLong ? size.length : size.elements);
    if (drawn > largest.drawn) largest = { componentId, times, drawn };
  }
  const limit = tooLong
    ? `${String(CANVAS_MAX_DESIGN_MARKUP_LENGTH)} characters`
    : `${String(DESIGN_MAX_ELEMENTS_PER_FRAME)} elements`;
  const times = largest.times === 1 ? "once" : `${String(largest.times)} times`;
  return `places the component ${largest.componentId} ${times}, which would draw the frame past ${limit}; place it fewer times or make it smaller.`;
}

/** What an instance keeps when it is drawn again: its slots' contents and its exposed styles. */
interface InstanceOverrides {
  readonly slots: ReadonlyMap<string, ReadonlyArray<DesignHtmlNode>>;
  readonly styles: Readonly<Record<string, string>>;
}

const NO_OVERRIDES: InstanceOverrides = { slots: new Map(), styles: {} };

function overridesOf(
  instance: DesignHtmlElement,
  exposes: ReadonlyArray<string>,
): InstanceOverrides {
  const slots = new Map<string, ReadonlyArray<DesignHtmlNode>>();
  for (const element of elementsOf(instance.children)) {
    const slot = attributeOf(element, DESIGN_SLOT_ATTRIBUTE);
    if (slot !== undefined && !slots.has(slot)) slots.set(slot, element.children);
  }
  const own = parseInlineStyle(attributeOf(instance, "style") ?? "");
  const styles = Object.fromEntries(
    Object.entries(own).filter(([property]) => exposes.includes(property)),
  );
  return { slots, styles };
}

/** An instance of `component` with the id `instanceId`, keeping `overrides`. */
function drawInstance(
  component: CanvasDesignComponent,
  root: DesignHtmlElement,
  instanceId: string,
  overrides: InstanceOverrides,
): DesignHtmlElement {
  // Number the component's own elements in its order, whether or not a slot
  // hides some of them, so an override never shifts the ids after it.
  const numbers = new Map<DesignHtmlElement, number>();
  for (const element of elementsOf(root.children)) numbers.set(element, numbers.size + 1);
  const draw = (element: DesignHtmlElement, isRoot: boolean): DesignHtmlElement => {
    const kept = withoutAttributes(element.attributes, [
      LAYER_ID_ATTRIBUTE,
      DESIGN_COMPONENT_ATTRIBUTE,
      ...(isRoot ? ["style"] : []),
    ]);
    const attributes: DesignHtmlAttribute[] = [...kept];
    if (isRoot) {
      const style = serializeInlineStyle({
        ...parseInlineStyle(attributeOf(element, "style") ?? ""),
        ...overrides.styles,
      });
      if (style !== "") attributes.push({ name: "style", value: style });
    }
    attributes.push({
      name: LAYER_ID_ATTRIBUTE,
      value: isRoot ? instanceId : `${instanceId}.${String(numbers.get(element) ?? 0)}`,
    });
    if (isRoot) {
      attributes.push({ name: DESIGN_COMPONENT_ATTRIBUTE, value: String(component.componentId) });
    }
    const slot = attributeOf(element, DESIGN_SLOT_ATTRIBUTE);
    const slotted = slot === undefined ? undefined : overrides.slots.get(slot);
    const children =
      slotted ?? element.children.map((child) => (isElement(child) ? draw(child, false) : child));
    return { ...element, attributes, children };
  };
  return draw(root, true);
}

/** The markup of a new instance of `component`, for a frame that has no layer `instanceId` yet. */
export function designComponentInstanceHtml(
  component: CanvasDesignComponent,
  instanceId: string,
): string | undefined {
  const root = componentRoot(component.html);
  return root === undefined
    ? undefined
    : serializeDesignHtmlTree([drawInstance(component, root, instanceId, NO_OVERRIDES)]);
}

function usedLayerIds(nodes: ReadonlyArray<DesignHtmlNode>): Set<string> {
  const used = new Set<string>();
  for (const element of elementsOf(nodes)) {
    const id = attributeOf(element, LAYER_ID_ATTRIBUTE);
    if (id !== undefined) used.add(id);
  }
  return used;
}

/** A layer id no element of the frame uses, for a new instance of `componentId`. */
export function designInstanceId(html: string, componentId: string): string {
  return designInstanceIdFrom(usedLayerIds(parseDesignHtmlTree(html)), componentId);
}

/**
 * A frame with every instance drawn again from its component. A frame with
 * no instance, or one whose instances already match, comes back unchanged,
 * and so does one whose instances would draw it past a frame's size: it is
 * never drawn, and policy refuses it by name.
 */
export function redrawDesignFrameInstances(
  html: string,
  components: ReadonlyArray<CanvasDesignComponent>,
): string {
  if (!ANY_COMPONENT_ATTRIBUTE.test(html)) return html;
  const byId = new Map(components.map((component) => [String(component.componentId), component]));
  const tree = parseDesignHtmlTree(html);
  if (drawnSizeRefusal(tree, components) !== undefined) return html;
  const used = usedLayerIds(tree);
  const redraw = (nodes: ReadonlyArray<DesignHtmlNode>): ReadonlyArray<DesignHtmlNode> =>
    nodes.map((node) => {
      if (!isElement(node)) return node;
      const component = byId.get(attributeOf(node, DESIGN_COMPONENT_ATTRIBUTE) ?? "");
      const root = component === undefined ? undefined : componentRoot(component.html);
      if (component === undefined || root === undefined) {
        return { ...node, children: redraw(node.children) };
      }
      let instanceId = attributeOf(node, LAYER_ID_ATTRIBUTE);
      if (instanceId === undefined || instanceId === "") {
        instanceId = designInstanceIdFrom(used, String(component.componentId));
        used.add(instanceId);
      }
      return drawInstance(component, root, instanceId, overridesOf(node, component.exposes ?? []));
    });
  const next = serializeDesignHtmlTree(redraw(tree));
  return next === serializeDesignHtmlTree(tree) ? html : next;
}

function designInstanceIdFrom(used: ReadonlySet<string>, componentId: string): string {
  let index = 1;
  while (used.has(`${componentId}-${String(index)}`)) index += 1;
  return `${componentId}-${String(index)}`;
}

/** A design with every frame's instances drawn again from its components. */
export function redrawDesignComponentInstances(block: CanvasDesignBlock): CanvasDesignBlock {
  const components = block.components;
  if (components === undefined) return block;
  let changed = false;
  const frames = block.frames.map((frame) => {
    const html = redrawDesignFrameInstances(frame.html, components);
    if (html === frame.html) return frame;
    changed = true;
    return { ...frame, html };
  });
  return changed ? { ...block, frames } : block;
}

export type DesignComponentEdit =
  | { readonly ok: true; readonly block: CanvasDesignBlock; readonly componentId: string }
  | { readonly ok: false; readonly message: string };

function findLayer(
  nodes: ReadonlyArray<DesignHtmlNode>,
  layerId: string,
): DesignHtmlElement | undefined {
  for (const element of elementsOf(nodes)) {
    if (attributeOf(element, LAYER_ID_ATTRIBUTE) === layerId) return element;
  }
  return undefined;
}

function replaceLayer(
  nodes: ReadonlyArray<DesignHtmlNode>,
  layerId: string,
  replace: (element: DesignHtmlElement) => DesignHtmlElement,
): ReadonlyArray<DesignHtmlNode> {
  return nodes.map((node) => {
    if (!isElement(node)) return node;
    if (attributeOf(node, LAYER_ID_ATTRIBUTE) === layerId) return replace(node);
    return { ...node, children: replaceLayer(node.children, layerId, replace) };
  });
}

/** Markup with no layer ids and no instance marks, as a component holds it. */
function asComponentMarkup(element: DesignHtmlElement, slotText: boolean): DesignHtmlElement {
  let slots = 0;
  const strip = (node: DesignHtmlElement, isRoot: boolean): DesignHtmlElement => {
    const attributes = withoutAttributes(node.attributes, [
      LAYER_ID_ATTRIBUTE,
      DESIGN_COMPONENT_ATTRIBUTE,
    ]);
    const holdsOnlyText =
      node.children.length > 0 &&
      node.children.every((child) => child.kind === "text") &&
      node.children.some((child) => child.kind === "text" && child.text.trim() !== "");
    const marked =
      slotText &&
      !isRoot &&
      holdsOnlyText &&
      attributeOf(node, DESIGN_SLOT_ATTRIBUTE) === undefined;
    if (marked) slots += 1;
    return {
      ...node,
      attributes: marked
        ? [...attributes, { name: DESIGN_SLOT_ATTRIBUTE, value: `text-${String(slots)}` }]
        : attributes,
      children: node.children.map((child) => (isElement(child) ? strip(child, false) : child)),
    };
  };
  return strip(element, true);
}

// What Studio sets when a placed copy is recoloured, sized, or moved, so
// each copy keeps its own colours, size, and place.
const STUDIO_COMPONENT_EXPOSES = [
  "background-color",
  "color",
  "width",
  "height",
  "left",
  "top",
  "margin-left",
  "margin-top",
];

function componentIdFor(name: string, taken: ReadonlySet<string>): string {
  // The first pass leaves at most one dash at either end, so trimming needs no pattern.
  const dashed = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const trimmed = dashed.slice(
    dashed.startsWith("-") ? 1 : 0,
    dashed.endsWith("-") ? -1 : undefined,
  );
  const slug = trimmed.slice(0, 32) || "component";
  let id = slug;
  for (let index = 2; taken.has(id); index += 1) id = `${slug}-${String(index)}`;
  return id;
}

/**
 * Makes a layer a component: its markup becomes the component, each element
 * inside it that holds only text becomes a slot, and the layer becomes the
 * first instance, keeping its id.
 */
export function makeDesignComponent(
  block: CanvasDesignBlock,
  input: { readonly frameId: string; readonly layerId: string; readonly name: string },
): DesignComponentEdit {
  const frame = block.frames.find((entry) => String(entry.frameId) === input.frameId);
  if (frame === undefined) return { ok: false, message: "That frame is not in the design." };
  const tree = parseDesignHtmlTree(frame.html);
  const layer = findLayer(tree, input.layerId);
  if (layer === undefined) return { ok: false, message: "That layer is not in the frame." };
  if (
    ANY_COMPONENT_ATTRIBUTE.test(serializeDesignHtmlTree([layer])) ||
    instanceAround(tree, input.layerId) !== undefined
  ) {
    return { ok: false, message: "That layer is, holds, or sits in an instance already." };
  }
  const existing = block.components ?? [];
  if (existing.length >= CANVAS_MAX_DESIGN_COMPONENTS) {
    return {
      ok: false,
      message: `A design holds at most ${String(CANVAS_MAX_DESIGN_COMPONENTS)} components.`,
    };
  }
  const componentId = componentIdFor(
    input.name,
    new Set(existing.map((component) => String(component.componentId))),
  );
  const component: CanvasDesignComponent = {
    componentId: Schema.decodeUnknownSync(CanvasDesignComponentId)(componentId),
    name: input.name.trim().slice(0, 80) || "Component",
    html: serializeDesignHtmlTree([asComponentMarkup(layer, true)]),
    exposes: STUDIO_COMPONENT_EXPOSES,
  };
  const refusal = designComponentRefusal(component, assetIdsOf(block));
  if (refusal !== undefined) return { ok: false, message: `That layer ${refusal}` };
  // The layer takes the slot marks too, so its text stays its own.
  const marked = replaceLayer(tree, input.layerId, () => {
    const root = componentRoot(component.html);
    return root === undefined
      ? layer
      : {
          ...root,
          attributes: [
            ...root.attributes,
            { name: LAYER_ID_ATTRIBUTE, value: input.layerId },
            { name: DESIGN_COMPONENT_ATTRIBUTE, value: componentId },
          ],
        };
  });
  const components = [...existing, component];
  const html = redrawDesignFrameInstances(serializeDesignHtmlTree(marked), components);
  return {
    ok: true,
    componentId,
    block: {
      ...block,
      components,
      frames: block.frames.map((entry) => (entry === frame ? { ...entry, html } : entry)),
    },
  };
}

function assetIdsOf(block: CanvasDesignBlock): ReadonlySet<string> {
  return new Set((block.assets ?? []).map((asset) => String(asset.assetId)));
}

function componentFromInstance(
  component: CanvasDesignComponent,
  instance: DesignHtmlElement,
): CanvasDesignComponent {
  return { ...component, html: serializeDesignHtmlTree([asComponentMarkup(instance, false)]) };
}

/**
 * Makes an instance's markup its component's, and draws every instance again
 * from it. The instance's slot text becomes the component's own.
 */
export function updateDesignComponentFromInstance(
  block: CanvasDesignBlock,
  input: { readonly frameId: string; readonly layerId: string },
): DesignComponentEdit {
  const frame = block.frames.find((entry) => String(entry.frameId) === input.frameId);
  const layer =
    frame === undefined ? undefined : findLayer(parseDesignHtmlTree(frame.html), input.layerId);
  const componentId =
    layer === undefined ? undefined : attributeOf(layer, DESIGN_COMPONENT_ATTRIBUTE);
  const index = (block.components ?? []).findIndex(
    (component) => String(component.componentId) === componentId,
  );
  const current = block.components?.[index];
  if (layer === undefined || componentId === undefined || current === undefined) {
    return { ok: false, message: "That layer is not an instance of a component." };
  }
  const next = componentFromInstance(current, layer);
  const refusal = designComponentRefusal(next, assetIdsOf(block));
  if (refusal !== undefined) return { ok: false, message: `That instance ${refusal}` };
  const components = (block.components ?? []).map((component, at) =>
    at === index ? next : component,
  );
  return {
    ok: true,
    componentId,
    block: redrawDesignComponentInstances({ ...block, components }),
  };
}

/** Makes an instance ordinary markup again: it keeps what it draws and leaves its component. */
export function detachDesignInstance(
  block: CanvasDesignBlock,
  input: { readonly frameId: string; readonly layerId: string },
): DesignComponentEdit {
  const frame = block.frames.find((entry) => String(entry.frameId) === input.frameId);
  if (frame === undefined) return { ok: false, message: "That frame is not in the design." };
  const tree = parseDesignHtmlTree(frame.html);
  const layer = findLayer(tree, input.layerId);
  const componentId =
    layer === undefined ? undefined : attributeOf(layer, DESIGN_COMPONENT_ATTRIBUTE);
  if (layer === undefined || componentId === undefined) {
    return { ok: false, message: "That layer is not an instance of a component." };
  }
  const unmark = (node: DesignHtmlElement): DesignHtmlElement => ({
    ...node,
    attributes: withoutAttributes(node.attributes, [
      DESIGN_COMPONENT_ATTRIBUTE,
      DESIGN_SLOT_ATTRIBUTE,
    ]),
    children: node.children.map((child) => (isElement(child) ? unmark(child) : child)),
  });
  const html = serializeDesignHtmlTree(replaceLayer(tree, input.layerId, unmark));
  return {
    ok: true,
    componentId,
    block: {
      ...block,
      frames: block.frames.map((entry) => (entry === frame ? { ...entry, html } : entry)),
    },
  };
}

/** The instance a layer is or sits in, if any. */
function instanceAround(
  nodes: ReadonlyArray<DesignHtmlNode>,
  layerId: string,
  around?: DesignHtmlElement,
): DesignHtmlElement | undefined {
  for (const node of nodes) {
    if (!isElement(node)) continue;
    const instance =
      around ?? (attributeOf(node, DESIGN_COMPONENT_ATTRIBUTE) === undefined ? undefined : node);
    if (attributeOf(node, LAYER_ID_ATTRIBUTE) === layerId) return instance;
    const found = instanceAround(node.children, layerId, instance);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The instance a layer of a frame is or sits in: its layer id and component. */
export function designLayerInstance(
  html: string,
  layerId: string,
): { readonly instanceId: string; readonly componentId: string } | undefined {
  if (!ANY_COMPONENT_ATTRIBUTE.test(html)) return undefined;
  const instance = instanceAround(parseDesignHtmlTree(html), layerId);
  const instanceId = instance === undefined ? undefined : attributeOf(instance, LAYER_ID_ATTRIBUTE);
  const componentId =
    instance === undefined ? undefined : attributeOf(instance, DESIGN_COMPONENT_ATTRIBUTE);
  return instanceId === undefined || componentId === undefined
    ? undefined
    : { instanceId, componentId };
}

/** Markup compared without regard to attribute order or the order of style properties. */
function canonicalElement(element: DesignHtmlElement): DesignHtmlElement {
  const attributes = element.attributes
    .flatMap((attribute): DesignHtmlAttribute[] => {
      const name = attribute.name.toLowerCase();
      if (name !== "style") return [{ name, value: attribute.value }];
      const styles = parseInlineStyle(attribute.value ?? "");
      const sorted = Object.fromEntries(
        Object.keys(styles)
          .sort()
          .map((property) => [property, styles[property] ?? ""]),
      );
      const value = serializeInlineStyle(sorted);
      return value === "" ? [] : [{ name, value }];
    })
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  return {
    ...element,
    attributes,
    children: element.children.map((child) => (isElement(child) ? canonicalElement(child) : child)),
  };
}

function* instancesOf(nodes: ReadonlyArray<DesignHtmlNode>): Generator<DesignHtmlElement> {
  for (const node of nodes) {
    if (!isElement(node)) continue;
    if (attributeOf(node, DESIGN_COMPONENT_ATTRIBUTE) !== undefined) yield node;
    else yield* instancesOf(node.children);
  }
}

export type DesignInstanceEdits =
  | {
      readonly ok: true;
      readonly block: CanvasDesignBlock;
      /** The components an edit inside one of their instances changed. */
      readonly componentIds: ReadonlyArray<string>;
    }
  | { readonly ok: false; readonly message: string };

/**
 * Keeps an edit made inside an instance. What an instance owns, its slots'
 * text and the styles its component exposes, stays its own; any other
 * change to it becomes its component's, so every instance takes it. Without
 * this, drawing the instances again would undo the edit.
 */
export function keepDesignInstanceEdits(
  block: CanvasDesignBlock,
  frameId: string,
): DesignInstanceEdits {
  const frame = block.frames.find((entry) => String(entry.frameId) === frameId);
  const components = block.components;
  if (frame === undefined || components === undefined) {
    return { ok: true, block, componentIds: [] };
  }
  const next = [...components];
  const changed = new Set<string>();
  for (const instance of instancesOf(parseDesignHtmlTree(frame.html))) {
    const componentId = attributeOf(instance, DESIGN_COMPONENT_ATTRIBUTE) ?? "";
    const index = next.findIndex((component) => String(component.componentId) === componentId);
    const component = next[index];
    const root = component === undefined ? undefined : componentRoot(component.html);
    const instanceId = attributeOf(instance, LAYER_ID_ATTRIBUTE);
    if (
      component === undefined ||
      root === undefined ||
      instanceId === undefined ||
      instanceId === "" ||
      changed.has(componentId)
    ) {
      continue;
    }
    const drawn = drawInstance(
      component,
      root,
      instanceId,
      overridesOf(instance, component.exposes ?? []),
    );
    const same =
      serializeDesignHtmlTree([canonicalElement(drawn)]) ===
      serializeDesignHtmlTree([canonicalElement(instance)]);
    if (same) continue;
    const updated = componentFromInstance(component, instance);
    const refusal = designComponentRefusal(updated, assetIdsOf(block));
    if (refusal !== undefined) return { ok: false, message: `That instance ${refusal}` };
    next[index] = updated;
    changed.add(componentId);
  }
  return {
    ok: true,
    block: redrawDesignComponentInstances(
      changed.size === 0 ? block : { ...block, components: next },
    ),
    componentIds: [...changed],
  };
}
