import type {
  ProductFeedbackBrowserContext,
  ProductFeedbackElement,
} from "@octant/contracts/product-feedback";

export interface BrowserFeedbackElementRead {
  readonly element: Omit<
    Extract<ProductFeedbackElement, { readonly kind: "browser-element" }>,
    "kind" | "url" | "title" | "context"
  >;
  readonly context: Omit<ProductFeedbackBrowserContext, "captureId">;
  readonly cropBounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly cropBlocked: boolean;
  /** The element's own markup, read only for the Browser element picker. */
  readonly markup?: { readonly html: string; readonly truncated: boolean };
}

export interface BrowserFeedbackReaderArgument {
  readonly x: number;
  readonly y: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly pageX?: number;
  readonly pageY?: number;
  readonly markup?: boolean;
  /**
   * The picker keeps the element in this isolated world, where page scripts
   * cannot see it, so the host's component read names exactly this node.
   */
  readonly keep?: boolean;
  /**
   * The picker follows a click into a child frame: a frame element is reported
   * (and kept) so the host can enter the frame it shows. A note's read never
   * asks, and a frame element answers nothing.
   */
  readonly frames?: boolean;
}

/** The picker's click landed on a frame element, now kept for the host. */
export interface BrowserFeedbackFrameHit {
  readonly frame: true;
}

/**
 * Fixed host script, serialized into the document's isolated world. It reads
 * one selected element and a small structural neighborhood, never outerHTML or
 * form/editable values. Only the element picker asks for `markup`: a bounded
 * copy without values, editable text, script/style bodies, inline styles,
 * event handlers or addresses. The surrounding host owns origin/node/capture
 * checks.
 */
export function readBrowserFeedbackElement(
  argument: BrowserFeedbackReaderArgument & { readonly frames: true },
): BrowserFeedbackElementRead | BrowserFeedbackFrameHit | null;
export function readBrowserFeedbackElement(
  argument: BrowserFeedbackReaderArgument & { readonly frames?: false },
): BrowserFeedbackElementRead | null;
export function readBrowserFeedbackElement(
  argument: BrowserFeedbackReaderArgument,
): BrowserFeedbackElementRead | BrowserFeedbackFrameHit | null {
  const element = document.elementFromPoint(argument.x, argument.y);
  if (element === null) return null;
  if (/^(?:iframe|frame)$/i.test(element.tagName)) {
    if (argument.frames !== true) return null;
    Reflect.set(globalThis, "octantPickedElement", element);
    return { frame: true };
  }
  if (argument.keep === true) Reflect.set(globalThis, "octantPickedElement", element);
  const tag = element.tagName.toLowerCase().slice(0, 64);
  const step = (node: Element): string => {
    const id = node.getAttribute("id");
    if (id !== null && /^[A-Za-z][\w-]{0,127}$/.test(id)) return `#${id}`;
    const name = node.tagName.toLowerCase();
    const parent = node.parentElement;
    if (parent === null) return name;
    let ordinal = 0;
    let count = 0;
    for (const child of parent.children) {
      if (child.tagName === node.tagName) {
        count += 1;
        if (child === node) ordinal = count;
      }
    }
    return count <= 1 ? name : `${name}:nth-of-type(${String(ordinal)})`;
  };
  const path: string[] = [];
  let parent: Element | null = element;
  while (parent !== null && path.length < 6 && parent.tagName.toLowerCase() !== "html") {
    const piece = step(parent);
    path.unshift(piece);
    if (piece.startsWith("#")) break;
    parent = parent.parentElement;
  }
  const editable = "input, textarea, select, [contenteditable]:not([contenteditable=false])";
  const textNodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let text = "";
  let visited = 0;
  for (
    let node = textNodes.nextNode();
    node !== null && visited < 256 && text.length < 2_048;
    node = textNodes.nextNode()
  ) {
    visited += 1;
    if (node.parentElement?.closest(`${editable}, script, style, noscript`) !== null) continue;
    text += (node.textContent ?? "").slice(0, 2_048 - text.length);
  }
  text = text.replace(/\s+/g, " ").trim();
  const identity = (node: Element): string => {
    const role = node.getAttribute("role");
    return `${node.tagName.toLowerCase()}${role === null ? "" : ` [role=${role.slice(0, 64)}]`}`.slice(
      0,
      128,
    );
  };
  const ancestors: string[] = [];
  for (
    let node = element.parentElement;
    node !== null && ancestors.length < 4;
    node = node.parentElement
  ) {
    ancestors.push(identity(node).slice(0, 64));
  }
  const children: string[] = [];
  for (let index = 0; index < Math.min(8, element.children.length); index += 1) {
    const child = element.children.item(index);
    if (child !== null) children.push(identity(child));
  }
  const properties = [
    "display",
    "position",
    "box-sizing",
    "gap",
    "padding",
    "margin",
    "width",
    "height",
    "font-family",
    "font-size",
    "font-weight",
    "line-height",
    "text-align",
    "color",
    "background-color",
    "border-color",
    "border-width",
    "border-radius",
  ] as const;
  const computed = getComputedStyle(element);
  const styles = properties.map((property) => ({
    property,
    value: computed.getPropertyValue(property).slice(0, 128),
  }));
  const rect = element.getBoundingClientRect();
  const padX = Math.min(24, argument.viewportWidth * 0.05);
  const padY = Math.min(24, argument.viewportHeight * 0.05);
  const pageX = argument.pageX ?? 0;
  const pageY = argument.pageY ?? 0;
  // Inspect exactly the same viewport-clipped document rectangle the host captures.
  const cropX = Math.max(pageX, Math.floor(pageX + rect.left - padX));
  const cropY = Math.max(pageY, Math.floor(pageY + rect.top - padY));
  const right = Math.min(pageX + argument.viewportWidth, Math.ceil(pageX + rect.right + padX));
  const bottom = Math.min(pageY + argument.viewportHeight, Math.ceil(pageY + rect.bottom + padY));
  const cropBounds = {
    x: cropX,
    y: cropY,
    width: Math.max(0, right - cropX),
    height: Math.max(0, bottom - cropY),
  };
  const cropLeft = cropX - pageX;
  const cropTop = cropY - pageY;
  const cropRight = cropLeft + cropBounds.width;
  const cropBottom = cropTop + cropBounds.height;
  let cropBlocked = element.closest(editable) !== null;
  // A host's box does not contain absolutely positioned shadow descendants.
  // Walk each open root and inspect the actual editable/opaque regions there.
  const roots: Array<Document | ShadowRoot> = [document];
  let scanned = 0;
  let controls = 0;
  let inspectedRects = 0;
  let opaqueCrop = false;
  const overlaps = (box: DOMRectReadOnly) =>
    box.width > 0 &&
    box.height > 0 &&
    box.right > cropLeft &&
    box.left < cropRight &&
    box.bottom > cropTop &&
    box.top < cropBottom;
  for (let index = 0; index < roots.length && !cropBlocked; index += 1) {
    const root = roots[index];
    if (root === undefined) break;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node !== null && !cropBlocked; node = walker.nextNode()) {
      if (++scanned > 2_048 || roots.length > 64) {
        cropBlocked = true;
        opaqueCrop = true;
        break;
      }
      if (!(node instanceof Element)) continue;
      if (node.shadowRoot !== null) roots.push(node.shadowRoot);
      if (node.matches(`${editable}, iframe, frame, embed, object`)) {
        if (++controls > 256) {
          cropBlocked = true;
          opaqueCrop = true;
          break;
        }
        const boxes = [node.getBoundingClientRect()];
        if (node.matches("[contenteditable]:not([contenteditable=false])")) {
          const range = document.createRange();
          range.selectNodeContents(node);
          if (typeof range.getClientRects !== "function") {
            cropBlocked = true;
            opaqueCrop = true;
            break;
          }
          const contents = Array.from(range.getClientRects());
          inspectedRects += contents.length;
          if (inspectedRects > 2_048) {
            cropBlocked = true;
            opaqueCrop = true;
            break;
          }
          boxes.push(...contents);
        }
        if (boxes.some(overlaps)) {
          cropBlocked = true;
          opaqueCrop = /^(?:iframe|frame|embed|object)$/i.test(node.tagName);
        }
      } else if (
        node.shadowRoot === null &&
        node.tagName.includes("-") &&
        overlaps(node.getBoundingClientRect())
      ) {
        cropBlocked = true;
        opaqueCrop = true;
      }
    }
  }
  // A bounded copy, not outerHTML of the live node: a picked <body> would
  // otherwise serialize the whole page, and the live markup carries typed
  // values (`value` on inputs, editable text) the reads above never return.
  // Inline styles, event handlers and addresses are dropped too: a style's
  // url(...) or a link's query can carry a token the page never displays.
  const markupLimit = 4_096;
  const addressAttributes =
    /^(?:href|src|srcset|action|formaction|poster|data|ping|cite|background|xlink:href|value|style)$/i;
  let nodeBudget = 400;
  let markupCut = false;
  const withheld = "script, style, noscript, template, textarea, select";
  const copyOf = (source: Element): Element | null => {
    const copy = source.cloneNode(false);
    if (!(copy instanceof Element)) return null;
    for (const name of copy.getAttributeNames()) {
      const value = copy.getAttribute(name) ?? "";
      if (
        addressAttributes.test(name) ||
        /^on/i.test(name) ||
        /:\/\/|url\(|^\s*(?:data|javascript):/i.test(value)
      )
        copy.removeAttribute(name);
    }
    // Ancestry, not the node's own attributes: an element picked inside an
    // editable region holds the person's typed text, as the text read above
    // already treats it.
    if (source.closest(`${withheld}, [contenteditable]:not([contenteditable=false])`) !== null)
      return copy;
    for (const child of source.childNodes) {
      if (nodeBudget <= 0) {
        markupCut = true;
        break;
      }
      nodeBudget -= 1;
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.textContent ?? "";
        if (text.length > 2_048) markupCut = true;
        copy.appendChild(document.createTextNode(text.slice(0, 2_048)));
      } else if (child instanceof Element) {
        const nested = copyOf(child);
        if (nested !== null) copy.appendChild(nested);
      }
    }
    return copy;
  };
  const serialized = argument.markup === true ? (copyOf(element)?.outerHTML ?? "") : "";
  const markup = {
    html: serialized.slice(0, markupLimit),
    truncated: markupCut || serialized.length > markupLimit,
  };
  const name = element.getAttribute("aria-label")?.trim();
  const role = element.getAttribute("role")?.trim();
  return {
    element: {
      selector: path.length === 0 ? tag : path.join(" > ").slice(0, 1_024),
      role: (role || tag).slice(0, 64),
      ...(name === undefined || name.length === 0 ? {} : { accessibleName: name.slice(0, 512) }),
      ...(text.length === 0 ? {} : { text }),
      bounds: {
        x: Math.min(1, Math.max(0, rect.left / argument.viewportWidth)),
        y: Math.min(1, Math.max(0, rect.top / argument.viewportHeight)),
        width: Math.min(1, Math.max(0, rect.width / argument.viewportWidth)),
        height: Math.min(1, Math.max(0, rect.height / argument.viewportHeight)),
      },
    },
    context: {
      viewport: { width: argument.viewportWidth, height: argument.viewportHeight },
      tag,
      ancestors,
      children,
      styles,
      omissions: [
        "bounded-neighborhood",
        "form-values-excluded",
        "shadow-content-excluded",
        ...(opaqueCrop ? ["crop-withheld-for-uninspected-region" as const] : []),
      ],
    },
    cropBounds,
    cropBlocked,
    ...(argument.markup === true ? { markup } : {}),
  };
}
