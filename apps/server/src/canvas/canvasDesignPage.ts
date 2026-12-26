import { randomBytes } from "node:crypto";
import {
  CANVAS_DESIGN_ASSET_SCHEME,
  CANVAS_DESIGN_ASSETS_MAX_BYTES,
  CANVAS_DESIGN_BRIDGE_CHANNEL,
  CANVAS_DESIGN_BRIDGE_MAX_ERROR_LENGTH,
  CANVAS_DESIGN_HEARTBEAT_INTERVAL_MS,
  CANVAS_DESIGN_PAGE_PATH,
  CANVAS_DESIGN_RUN_TICKET_TTL_MS,
  CANVAS_DESIGN_STEP_EVENT,
  CANVAS_DESIGN_VIEWPORT,
  type CanvasBlockId,
  type CanvasDesignAssetResolution,
  type CanvasDesignAssetUnavailableReason,
  type CanvasDesignBlock,
  type CanvasDesignFontFaceResolution,
  type CanvasId,
  type CanvasProvenance,
  type CanvasVersionId,
} from "@octant/contracts/canvas";
import { CANVAS_NETWORK_PROXY_PATH_PREFIX } from "@octant/contracts/canvas-network";
import {
  CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES,
  CONNECTOR_APP_CONTEXT_ID,
} from "@octant/contracts/connector-apps";
import type { CanvasStaticExportDocument } from "@octant/contracts/canvas-share";
import {
  canvasDesignDataScript,
  canvasSharedDesignPageData,
  defaultWorkspaceFrameTheme,
  designBrandStyleTags,
  designDeclaredFamilies,
  renderWorkspaceThemeStyleTags,
  type CanvasDesignPageData,
  type DesignFrameThemeValues,
} from "@octant/domain";
import { getDefaultToken } from "@octant/theme";
import { canvasDesignWithoutJsx } from "./canvasDesignJsx";
import { loadCanvasLibraryKit } from "./canvasLibraryKit";

/**
 * The page a running design is served as, and the tickets that open it.
 *
 * A running design's script cannot run in a `srcdoc` frame: that page
 * inherits Octant's own policy, which admits only Octant's script. So the host
 * serves the page itself, under a policy of its own that admits the page's
 * inline script and loads nothing. The `sandbox` directive gives the page an
 * opaque origin even if it is opened outside its frame, so it can reach no
 * cookie, storage, or Octant page, and the parent frame repeats the same
 * sandbox. Nothing here is an Octant credential: the address carries only a
 * ticket for one page, which the host forgets once it is used or expires.
 */

/** The policy a running page is served under, exactly. */
export const CANVAS_DESIGN_PAGE_POLICY =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'";

/**
 * The policy of a page whose Canvas has **Allow network** on: the same policy
 * with three directives changed, each naming a path under the page's own
 * token. `connect-src` names the proxy path through the token and the
 * trailing slash, so a script's request can go there and to no other path on
 * this host or anywhere else; `img-src` and `font-src` each gain the one path
 * the host answers with an image or a font. Media, frames, forms, and the
 * sandbox stay as they are, so the page still opens no WebSocket to anywhere
 * else, plays nothing from the network, and navigates nowhere.
 */
export function canvasDesignPageNetworkPolicy(networkBase: string): string {
  return CANVAS_DESIGN_PAGE_POLICY.replace("connect-src 'none'", `connect-src ${networkBase}`)
    .replace("img-src data: blob:", `img-src data: blob: ${networkBase}image`)
    .replace("font-src data:", `font-src data: ${networkBase}font`);
}

/**
 * Where one page's requests go: this host's origin, as the frame reached it,
 * and the page's token.
 */
export function canvasDesignPageNetworkBase(origin: string, token: string): string {
  return `${origin}${CANVAS_NETWORK_PROXY_PATH_PREFIX}${token}/`;
}

/**
 * Every response from the page route, a page or a refusal, carries these. A
 * page is handed a `networkBase` only while its Canvas's switch is on.
 */
export function canvasDesignPageHeaders(
  contentType: string,
  networkBase?: string,
  /** A connector app's page names its own policy (`connectorAppPagePolicy`). */
  policy?: string,
): Record<string, string> {
  return {
    "content-type": contentType,
    "content-security-policy":
      policy ??
      (networkBase === undefined
        ? CANVAS_DESIGN_PAGE_POLICY
        : canvasDesignPageNetworkPolicy(networkBase)),
    "referrer-policy": "no-referrer",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  };
}

/**
 * What one ticket opens: a design in one Canvas version, or in the host's
 * snapshot of a page a thread published (which is no Canvas, so it names no
 * Canvas or version), from one frame.
 */
export interface CanvasDesignRunGrant {
  readonly canvasId?: CanvasId;
  readonly versionId?: CanvasVersionId;
  readonly blockId: CanvasBlockId;
  readonly startFrameId: string;
  /** The version is immutable, so the design is kept as it was authorized. */
  readonly block: CanvasDesignBlock;
  /**
   * The authority the design's declared images resolve under. Absent for a
   * design read from a shared snapshot, which carries its images instead.
   */
  readonly provenance?: CanvasProvenance;
  /**
   * The images a shared snapshot's design shows, from the bytes the snapshot
   * carries. A snapshot's page is drawn from these and never resolves a live
   * image, since the reader's authority is the snapshot's, not the thread's.
   */
  readonly sharedAssets?: ReadonlyArray<CanvasDesignAssetResolution>;
  /**
   * The values of the tables and sheets the design reads, taken when the
   * ticket was issued from the same version (or snapshot) the reader was
   * allowed to read. The page holds them and asks for nothing more.
   */
  readonly data?: CanvasDesignPageData;
  /**
   * A local window asked for this page while its Canvas's **Allow network**
   * switch was on. Only such a ticket can be served with a proxy path; a
   * shared snapshot's, a published page's, and a paired device's never carry
   * it.
   */
  readonly network?: true;
  /** The reader's workspace theme when serving a workspace-themed running document design. */
  readonly frameTheme?: DesignFrameThemeValues;
  /**
   * The reader named the frame, as a deck slide does: a document design then
   * shows that frame alone rather than every frame in order.
   */
  readonly soleFrame?: true;
  /**
   * Principal identity that requested the ticket, checked when redeeming via
   * the authenticated `/api/canvas/design-page-document` route so one device
   * cannot redeem another principal's ticket.
   */
  readonly issuedTo?: string;
}

/**
 * What one ticket opens for a connector's app: the page its server served,
 * kept as it was read, with the call's input and result. It is its own page
 * kind: it never passes the HTML import, and it holds no Canvas, credential,
 * token, or host address.
 */
export interface CanvasConnectorAppRunGrant {
  readonly kind: "connector-app";
  /** Present only for an authenticated, fetch-only document for one paired device. */
  readonly issuedTo?: string;
  readonly html: string;
  /** `undefined` for a part that was over its bound and left out. */
  readonly inputJson: string | undefined;
  readonly resultJson: string | undefined;
  readonly domains: ConnectorAppPageDomains;
  readonly permissions: ReadonlyArray<ConnectorAppPagePermission>;
  /** Strict is on for the thread: the page runs with no network. */
  readonly strict: boolean;
  /** Told to the app in its host context, so it can lay itself out. */
  readonly platform: "web" | "desktop" | "mobile";
  readonly scheme?: "light" | "dark";
}

export interface ConnectorAppPageDomains {
  readonly connect: ReadonlyArray<string>;
  readonly resource: ReadonlyArray<string>;
  readonly frame: ReadonlyArray<string>;
}

export type ConnectorAppPagePermission = "camera" | "microphone" | "geolocation" | "clipboardWrite";

export type CanvasRunGrant = CanvasDesignRunGrant | CanvasConnectorAppRunGrant;

export function isConnectorAppRunGrant(grant: CanvasRunGrant): grant is CanvasConnectorAppRunGrant {
  return "kind" in grant && grant.kind === "connector-app";
}

// A reader asks for a ticket just before it loads the page, so only a handful
// are ever outstanding. The bound keeps a caller that asks without loading
// from holding designs in memory; the oldest ticket is forgotten first.
const MAX_OUTSTANDING_TICKETS = 64;

/**
 * Single-use tickets for running pages, held in memory only. A ticket is 32
 * random bytes; redeeming one forgets it whether or not it is still fresh, so
 * a replayed, expired, or guessed ticket opens nothing.
 */
export class CanvasDesignRunTickets {
  readonly #now: () => number;
  readonly #tickets = new Map<
    string,
    { readonly grant: CanvasRunGrant; readonly expiresAt: number }
  >();

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  issue(grant: CanvasRunGrant): string {
    const ticket = randomBytes(32).toString("base64url");
    this.#forgetExpired();
    while (this.#tickets.size >= MAX_OUTSTANDING_TICKETS) {
      const oldest = this.#tickets.keys().next().value;
      if (oldest === undefined) break;
      this.#tickets.delete(oldest);
    }
    this.#tickets.set(ticket, { grant, expiresAt: this.#now() + CANVAS_DESIGN_RUN_TICKET_TTL_MS });
    return ticket;
  }

  redeem(ticket: string): CanvasRunGrant | undefined {
    const entry = this.#tickets.get(ticket);
    if (entry === undefined) return undefined;
    this.#tickets.delete(ticket);
    return this.#now() < entry.expiresAt ? entry.grant : undefined;
  }

  #forgetExpired(): void {
    const now = this.#now();
    for (const [ticket, entry] of this.#tickets) {
      if (now >= entry.expiresAt) this.#tickets.delete(ticket);
    }
  }
}

/**
 * A ticketed page for one of a shared snapshot's prototypes, or `undefined`
 * when there is none to offer: the snapshot holds no running design by that
 * id, the frame is not one of its frames, or this host issues no tickets. The
 * caller has already decided, and journaled, that this reader may open the
 * snapshot; the page is that snapshot's own design and nothing else.
 */
export function issueSharedDesignRun(
  tickets: CanvasDesignRunTickets | undefined,
  document: Pick<CanvasStaticExportDocument, "canvasId" | "versionId" | "blocks" | "images">,
  run: { readonly blockId: CanvasBlockId; readonly frameId?: string | undefined },
  issuedTo?: string,
): string | undefined {
  if (tickets === undefined) return undefined;
  const block = document.blocks.find(
    (candidate) => candidate.kind === "design" && String(candidate.blockId) === String(run.blockId),
  );
  if (block?.kind !== "design" || block.runsScript !== true) return undefined;
  const startFrameId = run.frameId ?? block.frames[0]?.frameId;
  if (
    startFrameId === undefined ||
    !block.frames.some((frame) => String(frame.frameId) === String(startFrameId))
  ) {
    return undefined;
  }
  const images = new Map((document.images ?? []).map((image) => [String(image.imageRef), image]));
  const sharedAssets = (block.assets ?? []).flatMap((asset): CanvasDesignAssetResolution[] => {
    const image = images.get(String(asset.imageRef));
    return image?.data === undefined
      ? []
      : [
          {
            assetId: asset.assetId,
            status: "resolved",
            mediaType: image.mediaType,
            data: image.data,
          },
        ];
  });
  return canvasDesignPagePath(
    tickets.issue({
      canvasId: document.canvasId,
      versionId: document.versionId,
      blockId: run.blockId,
      startFrameId: String(startFrameId),
      ...(run.frameId === undefined ? {} : { soleFrame: true as const }),
      // A shared design names its images by the share's own references; the
      // page draws them from the bytes the snapshot carries.
      block: block as CanvasDesignBlock,
      sharedAssets,
      // A shared design reads the snapshot's own tables and sheets, as shared.
      ...(block.data === undefined
        ? {}
        : { data: canvasSharedDesignPageData(block, document.blocks) }),
      ...(issuedTo === undefined ? {} : { issuedTo }),
    }),
  );
}

/** The path a reader loads a ticket's page from. */
export function canvasDesignPagePath(ticket: string): string {
  return `${CANVAS_DESIGN_PAGE_PATH}?ticket=${ticket}`;
}

/**
 * The bridge, written first in the page so it runs before the author's script.
 * It reports the page's height, its uncaught errors, and a heartbeat, and it
 * keeps its own references so an author who replaces `setInterval` or
 * `postMessage` later does not silence it by accident. It is not a boundary:
 * the author's script can post the same messages, and the host bounds each
 * one. It asks the host for nothing. When Present asks for the next or
 * previous step it offers the page a cancelable `octant-step` event and
 * answers, under the question's id, whether the page took the step; the
 * answer is a yes or no, and Present reads it only for a question it asked.
 *
 * Because it runs first, it also stops at once any message to the page that
 * did not come from the frame that holds it, the page itself, or a frame of
 * the page's own, before the page's listeners or a library's hear it: another
 * page beside it in the same window, another running prototype, can reach it
 * through its parent's frames, and reveal.js answers its API to any message.
 */
const BRIDGE_SCRIPT = `(function () {
  "use strict";
  var channel = ${JSON.stringify(CANVAS_DESIGN_BRIDGE_CHANNEL)};
  var host = window.parent;
  var own = function (source) {
    if (source === null || source === window || source === host) return true;
    try {
      for (var at = source, hops = 0; at && hops < 32; hops++) {
        var up = at.parent;
        if (up === window) return true;
        if (!up || up === at) return false;
        at = up;
      }
    } catch (_) {}
    return false;
  };
  window.addEventListener("message", function (event) {
    if (!own(event.source)) event.stopImmediatePropagation();
  }, true);
  var send = host.postMessage.bind(host);
  var every = window.setInterval.bind(window);
  var post = function (type, fields) {
    var message = { channel: channel, type: type };
    for (var key in fields) message[key] = fields[key];
    try { send(message, "*"); } catch (_) {}
  };
  var text = function (value) {
    try { return String(value).slice(0, ${String(CANVAS_DESIGN_BRIDGE_MAX_ERROR_LENGTH)}); } catch (_) { return "Script error"; }
  };
  window.addEventListener("error", function (event) {
    post("error", { message: text(event.message || "Script error") });
  });
  window.addEventListener("unhandledrejection", function (event) {
    var reason = event.reason;
    post("error", { message: text(reason && reason.message ? reason.message : reason) });
  });
  var last = -1;
  var measure = function () {
    var body = document.body;
    if (!body) return;
    var root = document.documentElement;
    var cs = root && window.getComputedStyle ? window.getComputedStyle(root) : null;
    var padY = cs ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) : 0;
    var height = Math.ceil(body.getBoundingClientRect().height + padY);
    if (height === last) return;
    last = height;
    post("size", { height: height });
  };
  document.addEventListener("DOMContentLoaded", function () {
    measure();
    if (typeof ResizeObserver === "function") {
      new ResizeObserver(measure).observe(document.body);
    }
    if (typeof MutationObserver === "function") {
      new MutationObserver(measure).observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["class", "style", "hidden", "open", "data-view", "data-pins"],
      });
    }
    window.addEventListener("resize", measure);
  });
  var stepEvent = ${JSON.stringify(CANVAS_DESIGN_STEP_EVENT)};
  var Asked = window.CustomEvent;
  var dispatch = window.dispatchEvent.bind(window);
  var step = function (data) {
    var id = data.id;
    if ((data.step !== "next" && data.step !== "previous") || typeof id !== "number" || id < 0 || id % 1 !== 0) return;
    var used = false;
    try {
      used = !dispatch(new Asked(stepEvent, { cancelable: true, detail: { step: data.step } }));
    } catch (_) {}
    post("step-result", { id: id, used: used });
  };
  window.addEventListener("message", function (event) {
    if (event.source !== host || !event.data || event.data.channel !== channel) return;
    if (event.data.type === "step") {
      step(event.data);
      return;
    }
    if (event.data.type !== "theme") return;
    var root = document.documentElement;
    if (!root) return;
    if (event.data.scheme === "dark" || event.data.scheme === "light") {
      root.style.colorScheme = event.data.scheme;
    }
    if (Array.isArray(event.data.tokens)) {
      for (var i = 0; i < event.data.tokens.length; i++) {
        var pair = event.data.tokens[i];
        if (
          Array.isArray(pair) &&
          typeof pair[0] === "string" &&
          /^--oct-[a-z0-9-]{1,40}$/.test(pair[0]) &&
          typeof pair[1] === "string" &&
          /^[^<>{};\\\\]*$/.test(pair[1])
        ) {
          root.style.setProperty(pair[0], pair[1]);
        }
      }
    }
  });
  post("heartbeat", {});
  every(function () { post("heartbeat", {}); }, ${String(CANVAS_DESIGN_HEARTBEAT_INTERVAL_MS)});
})();`;

/**
 * Written after the bridge for a page whose Canvas has **Allow network** on.
 * The page's policy admits three paths on this host, so a request of an
 * address elsewhere would be refused by the browser; this sends each to its
 * path, and the host fetches it under the destination rule. A design's own
 * markup and style sheets name no remote address (the design policy refuses
 * one), so everything here is what the page's script does: a `fetch`, an
 * `img` element it gives a `src`, a `FontFace` it constructs, and a `url()`
 * in a `style` element it adds (a font in `@font-face`, an image anywhere
 * else). An image's `src` is sent to its path when it is assigned, by the
 * property or by `setAttribute`, so an image a script preloads and never
 * adds to the page loads too; watching the document alone left that one
 * asking for the address as written, which the page's policy refuses. Read
 * back, `src` is the proxied address, the one the element really loads and
 * the one `getAttribute` and `currentSrc` report, so the three never
 * disagree. `srcset` is not sent anywhere. It is a convenience, not a boundary: a page that replaces `fetch`
 * again, or calls a path itself, reaches the same proxy and nothing more. A
 * `fetch` may be a `GET`, or a `POST` whose body is a JSON string; none of
 * the page's own headers are passed on, and the host declares the body as
 * JSON whatever the page said.
 */
function networkScript(networkBase: string): string {
  return `(function () {
  "use strict";
  var base = ${JSON.stringify(networkBase)};
  var direct = window.fetch.bind(window);
  var each = function (list, visit) { Array.prototype.forEach.call(list, visit); };
  var elsewhere = function (value) {
    var address;
    try { address = new URL(value, document.baseURI); } catch (_) { return null; }
    if ((address.protocol !== "http:" && address.protocol !== "https:") || address.origin === location.origin) return null;
    return address.href.indexOf(base) === 0 ? null : address;
  };
  var through = function (resource, address) {
    return base + resource + "?url=" + encodeURIComponent(address.href);
  };
  window.fetch = function (input, init) {
    var address = elsewhere(typeof input === "string" ? input : input && input.url ? input.url : String(input));
    if (address === null) return direct(input, init);
    var method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
    var request = {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: init && init.signal ? init.signal : undefined
    };
    if (method === "POST") {
      if (!init || typeof init.body !== "string") {
        return Promise.reject(new TypeError("Allow network sends a POST body only as a JSON string."));
      }
      request.method = "POST";
      request.headers = { "content-type": "application/json" };
      request.body = init.body;
    } else if (method !== "GET") {
      return Promise.reject(new TypeError("Allow network offers GET, and POST with a JSON body."));
    }
    return direct(through("fetch", address), request);
  };
  var loads = function (css, resource) {
    return css.replace(/url\\(\\s*(["']?)(https?:[^"')]+)\\1\\s*\\)/gi, function (whole, quote, target) {
      var address = elsewhere(target);
      return address === null ? whole : 'url("' + through(resource, address) + '")';
    });
  };
  var routed = function (value) {
    var address = elsewhere(String(value) || "data:,");
    return address === null ? value : through("image", address);
  };
  var image = function (element) {
    var now = element.getAttribute("src") || "";
    var next = routed(now);
    if (next !== now) element.setAttribute("src", next);
  };
  if (typeof HTMLImageElement === "function") {
    var prototype = HTMLImageElement.prototype;
    var source = Object.getOwnPropertyDescriptor(prototype, "src");
    var attribute = prototype.setAttribute;
    if (source && source.set) {
      Object.defineProperty(prototype, "src", {
        configurable: true,
        enumerable: source.enumerable,
        get: source.get,
        set: function (value) { source.set.call(this, routed(value)); }
      });
    }
    prototype.setAttribute = function (name, value) {
      return attribute.call(this, name, String(name).toLowerCase() === "src" ? routed(value) : value);
    };
  }
  var rules = function (list) {
    each(list, function (rule) {
      if (rule.cssRules) rules(rule.cssRules);
      var style = rule.style;
      if (!style) return;
      var font = typeof CSSFontFaceRule === "function" && rule instanceof CSSFontFaceRule;
      (font ? ["src"] : Array.prototype.slice.call(style)).forEach(function (name) {
        var value = style.getPropertyValue(name);
        var next = loads(value, font ? "font" : "image");
        if (next !== value) style.setProperty(name, next, style.getPropertyPriority(name));
      });
    });
  };
  var sheet = function (element) {
    try { if (element.sheet) rules(element.sheet.cssRules); } catch (_) {}
  };
  var added = function (root) {
    if (root.tagName === "IMG") image(root);
    else if (root.tagName === "STYLE") sheet(root);
    else if (root.querySelectorAll) {
      each(root.querySelectorAll("img[src]"), image);
      each(root.querySelectorAll("style"), sheet);
    }
  };
  if (typeof MutationObserver === "function") {
    new MutationObserver(function (changes) {
      changes.forEach(function (change) {
        if (change.type === "attributes") { added(change.target); return; }
        if (change.target.tagName === "STYLE") sheet(change.target);
        each(change.addedNodes, added);
      });
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
  }
  if (typeof FontFace === "function") {
    var Face = FontFace;
    window.FontFace = function (family, source, descriptors) {
      return new Face(family, typeof source === "string" ? loads(source, "font") : source, descriptors);
    };
    window.FontFace.prototype = Face.prototype;
  }
  document.addEventListener("DOMContentLoaded", function () { added(document); });
})();`;
}

/**
 * One frame shown at a time on a device size, as in a static design: the one
 * the address names, the one holding the section it names, or else the start
 * frame, which holds its children's margins. A document shows every frame in
 * order and is measured by its body.
 */
const DEVICE_FRAME_RULES = [
  "html, body { margin: 0; min-height: 100%; }",
  ".octant-frame { display: none; min-height: 100vh; }",
  ".octant-frame:target, .octant-frame:has(:target) { display: flow-root; }",
  "body:not(:has(.octant-frame:target, .octant-frame :target)) .octant-frame[data-start] { display: flow-root; }",
].join("\n");
const DOCUMENT_FRAME_RULES = [
  "html, body { margin: 0; }",
  "body { display: flow-root; }",
  ".octant-frame { display: block; }",
].join("\n");
/**
 * A document drawn from a frame the reader named, as a deck slide names one:
 * that frame alone, at the top of the page the slide clips to its viewport,
 * rather than the document's first frame with the named one somewhere below.
 */
const SOLE_DOCUMENT_FRAME_RULE = ".octant-frame:not([data-start]) { display: none; }";
// A running design is the author's own page; one that sets no colours reads
// as a browser would show it, whatever theme Octant is in.
const UNTHEMED_PAGE = "html { color-scheme: light; background: white; color: black; }";

const SAFE_FONT_WEIGHT = /^[A-Za-z0-9\s.-]{1,32}$/;
const SAFE_BASE64 = /^[A-Za-z0-9+/=]+$/;

/**
 * Combined wire-size cap for `/api/canvas/design-page` so inlined images plus
 * inlined `@font-face` rules stay strictly below the 8 MiB remote gateway cap.
 */
const DESIGN_PAGE_MAX_BYTES = 8 * 1_024 * 1_024 - 64 * 1_024;
const STYLE_WRAPPER_BYTES = Buffer.byteLength("<style></style>", "utf8");

/**
 * Emit `@font-face` declarations for verified WOFF2 font faces resolved by the
 * host so standalone exports, running pages, and picture captures render the
 * design's Project and Google Fonts without any network requests.
 */
function renderDesignFontFaceStyles(
  fonts?: ReadonlyArray<CanvasDesignFontFaceResolution>,
  maxBytes?: number,
): string {
  if (fonts === undefined || fonts.length === 0) return "";
  if (maxBytes !== undefined && maxBytes <= STYLE_WRAPPER_BYTES) return "";
  const rules: string[] = [];
  let spent = STYLE_WRAPPER_BYTES;
  for (const face of fonts) {
    if (face.status !== "resolved") continue;
    if (face.mediaType !== "font/woff2") continue;
    if (!SAFE_FONT_WEIGHT.test(face.weight)) continue;
    if (!SAFE_BASE64.test(face.data)) continue;
    const escapedFamily = face.family
      .replaceAll("\\", "\\\\")
      .replaceAll('"', '\\"')
      .replace(/<\/style/gi, "<\\/style");
    const style = face.style === "italic" ? "italic" : "normal";
    const rule = `@font-face{font-family:"${escapedFamily}";font-weight:${face.weight};font-style:${style};font-display:swap;src:url(data:font/woff2;base64,${face.data}) format("woff2");}`;
    if (maxBytes !== undefined) {
      const ruleBytes = Buffer.byteLength(rule, "utf8");
      if (spent + ruleBytes > maxBytes) continue;
      spent += ruleBytes;
    }
    rules.push(rule);
  }
  return rules.length === 0 ? "" : `<style>${rules.join("")}</style>`;
}

/**
 * The script that gives a design reading the Canvas's tables and sheets their
 * values, written after the kit and before the author's markup. A design
 * handed no values still gets the reader, which finds none, so its script
 * meets a missing source rather than a missing reader.
 */
function designDataScripts(
  block: CanvasDesignBlock,
  data: CanvasDesignPageData | undefined,
): ReadonlyArray<string> {
  const declared = block.data ?? [];
  if (block.runsScript !== true || declared.length === 0) return [];
  const written = data ?? { sources: {}, leftOut: declared.map((source) => source.name) };
  return [`<script>${canvasDesignDataScript(written)}</script>`];
}

/**
 * The page for one running design. Declared images the host resolved are
 * written in as `data:` images, and any other is a placeholder, so the page
 * requests nothing, unless it is handed a `networkBase`: then its script may
 * ask the host to fetch through that path. A design in its brand gets the
 * brand's checked tokens and the frame kit ahead of its own stylesheet, as a
 * static brand frame does. The kit libraries it names are written in after
 * the bridge and before its markup, each matched to its pin; when one cannot
 * be, the page says so in place of the design, whose script never runs
 * without the library it was written for. The tables and sheets it reads
 * follow the kit, as values, and count toward the page's cap. `soleFrame`
 * draws a document design's start frame alone, for a reader that named it.
 */
export function renderCanvasDesignPage(
  design: CanvasDesignBlock,
  startFrameId: string,
  assets: ReadonlyArray<CanvasDesignAssetResolution>,
  networkBase?: string,
  fonts?: ReadonlyArray<CanvasDesignFontFaceResolution>,
  frameTheme?: DesignFrameThemeValues,
  data?: CanvasDesignPageData,
  soleFrame = false,
): string {
  // Scripts written as JSX are written into the page as plain script.
  const block = canvasDesignWithoutJsx(design);
  const isDocument = block.size === "document";
  const frameRules = isDocument
    ? soleFrame
      ? `${DOCUMENT_FRAME_RULES}\n${SOLE_DOCUMENT_FRAME_RULE}`
      : DOCUMENT_FRAME_RULES
    : DEVICE_FRAME_RULES;
  const startFrame =
    block.frames.find((frame) => String(frame.frameId) === startFrameId) ?? block.frames[0];
  const viewportWidth = isDocument
    ? "device-width"
    : startFrame?.customSize !== undefined
      ? String(startFrame.customSize.width)
      : String(CANVAS_DESIGN_VIEWPORT[block.size].width);
  const urls = new Map<string, string>();
  for (const asset of block.assets ?? []) {
    const id = String(asset.assetId);
    const outcome = assets.find((entry) => String(entry.assetId) === id);
    urls.set(
      id,
      outcome?.status === "resolved"
        ? `data:${outcome.mediaType};base64,${outcome.data}`
        : assetPlaceholder(id, outcome?.reason),
    );
  }
  // The frames and then the stylesheet, each image reference drawn from
  // `addresses`, in the order the page is charged for them.
  const drawn = (addresses: AssetAddresses) => {
    const frames = block.frames
      .map((frame) => {
        const id = String(frame.frameId);
        const start = id === startFrameId ? " data-start" : "";
        return `<div class="octant-frame" id="${escapeAttribute(id)}"${start}>${withAssets(frame.html, addresses)}</div>`;
      })
      .join("");
    // The host refuses a stylesheet that closes its element; this keeps that
    // true for a document that reached the host some other way.
    const styles = withAssets(block.styles ?? "", addresses).replace(/<\/style/gi, "<\\/style");
    return [`<style>${styles}</style>`, `</head><body>${frames}</body></html>`].join("");
  };
  const kit = loadCanvasLibraryKit(block.libraries);
  if (kit.status === "refused") return canvasLibraryKitRefusalPage(kit.library, kit.reason);
  const pageThemeStyles =
    block.theme === "workspace"
      ? renderWorkspaceThemeStyleTags(frameTheme ?? defaultWorkspaceFrameTheme("dark"), {
          transparentRoot: isDocument,
          inlineVisualGutter: isDocument && String(block.blockId) === "inline-visual",
        })
      : block.theme === "brand" && block.brand !== undefined
        ? designBrandStyleTags(block.brand, designDeclaredFamilies(block.fonts))
        : `<style>${UNTHEMED_PAGE}</style>`;
  const beforeFonts = [
    "<!doctype html>",
    '<html><head><meta charset="utf-8">',
    `<script>${BRIDGE_SCRIPT}</script>`,
    ...(networkBase === undefined ? [] : [`<script>${networkScript(networkBase)}</script>`]),
    ...kit.scripts.map((script) => `<script>${script}</script>`),
    ...kit.styles.map((style) => `<style>${style}</style>`),
    ...designDataScripts(block, data),
    `<meta name="viewport" content="width=${viewportWidth}">`,
    `<style>${frameRules}</style>`,
    pageThemeStyles,
  ].join("");
  // Images get what the page leaves of the cap once everything else is in,
  // the kit's libraries included, so a page that carries them gives up image
  // data rather than arriving cut short. Each reference is first weighed as
  // the empty image it falls back to.
  const withoutImages =
    Buffer.byteLength(beforeFonts, "utf8") + Buffer.byteLength(drawn(EMPTY_IMAGES), "utf8");
  const afterFonts = drawn(
    new PageAssetBudget(urls, Math.min(PAGE_ASSET_BUDGET, DESIGN_PAGE_MAX_BYTES - withoutImages)),
  );
  const remainingFontBytes = Math.max(
    0,
    DESIGN_PAGE_MAX_BYTES -
      Buffer.byteLength(beforeFonts, "utf8") -
      Buffer.byteLength(afterFonts, "utf8"),
  );
  const fontStyles = renderDesignFontFaceStyles(fonts, remainingFontBytes);
  const page = `${beforeFonts}${fontStyles}${afterFonts}`;
  // Only markup and libraries too large to share the cap with anything reach
  // here; such a page is refused whole rather than served cut short.
  if (Buffer.byteLength(page, "utf8") > DESIGN_PAGE_MAX_BYTES) {
    return canvasDesignTooLargePage(block.libraries !== undefined);
  }
  return page;
}

/**
 * The policy an exported static frame carries inside its own page: the frame
 * policy a reader's static frame is drawn under. An exported file has no host
 * to send a header, so the page says it itself, before anything else in it.
 */
export const CANVAS_DESIGN_EXPORT_STATIC_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";
/**
 * The same for an exported running frame: the served page's policy without
 * `sandbox`, which a page cannot declare for itself; the frame's `sandbox`
 * attribute carries that part.
 */
export const CANVAS_DESIGN_EXPORT_RUNNING_POLICY = CANVAS_DESIGN_PAGE_POLICY.replace(
  /^sandbox allow-scripts; /,
  "",
);

/** One frame of an exported design: the page and the sandbox it is drawn in. */
export interface CanvasDesignExportFrame {
  readonly title: string;
  readonly sandbox: "" | "allow-scripts";
  readonly width: number | undefined;
  readonly height: number;
  readonly page: string;
}

/**
 * A design as an exported HTML file draws it, or `undefined` for a design the
 * export cannot draw as written: one in the workspace theme when the export
 * was handed no theme to draw it in.
 *
 * A static design is one page per screen, each holding that screen alone and
 * running nothing. A running design is one page holding every screen, because
 * its script is one program. A design in the workspace theme gets the tokens
 * the person's window drew it with and the frame kit, ahead of its own styles,
 * as in the app; only the tokens a frame receives are written, and each value
 * is checked again here. A declared image resolves only under this host's
 * authority, so its place draws a placeholder unless the caller resolved it
 * for the reader and hands over `images`, which writes it in as a `data:`
 * image within the file's budget. The bridge is left out; an exported page
 * has no host to report to.
 */
export function renderCanvasDesignExportFrames(
  design: CanvasDesignBlock,
  theme?: DesignFrameThemeValues,
  images?: CanvasExportImages,
  fonts?: ReadonlyArray<CanvasDesignFontFaceResolution>,
  data?: CanvasDesignPageData,
): ReadonlyArray<CanvasDesignExportFrame> | undefined {
  // An exported page runs where no host can turn its JSX into script later.
  const block = canvasDesignWithoutJsx(design);
  const chosen = block.theme ?? (block.size === "document" ? "workspace" : "none");
  const themed = chosen === "workspace";
  if (themed && theme === undefined) return undefined;
  // A brand draws from its own tokens, so an export needs no window's theme.
  const branded = chosen === "brand" && block.brand !== undefined;
  const themeStyles = branded
    ? designBrandStyleTags(block.brand ?? {}, designDeclaredFamilies(block.fonts))
    : themed && theme !== undefined
      ? renderWorkspaceThemeStyleTags(theme, {
          transparentRoot: false,
          inlineVisualGutter:
            block.size === "document" && String(block.blockId) === "inline-visual",
        })
      : `<style>${UNTHEMED_PAGE}</style>`;
  const isDocument = block.size === "document";
  const defaultViewport =
    block.size === "document" ? undefined : CANVAS_DESIGN_VIEWPORT[block.size];
  const viewportOf = (frame?: CanvasDesignBlock["frames"][number]) =>
    frame?.customSize ?? defaultViewport;
  const running = block.runsScript === true;
  // An exported page has no host to read the kit from later, so it carries the
  // libraries it names, as the served page does.
  const kit = running ? loadCanvasLibraryKit(block.libraries) : undefined;
  const page = (
    frames: CanvasDesignBlock["frames"],
    startFrameId: string,
    frameViewport: { readonly width: number; readonly height: number } | undefined,
  ): string => {
    const budget = images?.forDesign(block) ?? new PageAssetBudget(new Map());
    const body = frames
      .map((frame) => {
        const id = String(frame.frameId);
        const start = id === startFrameId ? " data-start" : "";
        return `<div class="octant-frame" id="${escapeAttribute(id)}"${start}>${withOwnAddress(withAssets(frame.html, budget))}</div>`;
      })
      .join("");
    const fontStyles = renderDesignFontFaceStyles(fonts);
    return [
      "<!doctype html>",
      '<html><head><meta charset="utf-8">',
      `<meta http-equiv="Content-Security-Policy" content="${running ? CANVAS_DESIGN_EXPORT_RUNNING_POLICY : CANVAS_DESIGN_EXPORT_STATIC_POLICY}">`,
      `<meta name="viewport" content="width=${frameViewport === undefined ? "device-width" : String(frameViewport.width)}">`,
      ...(kit?.status === "ready"
        ? [
            ...kit.scripts.map((script) => `<script>${script}</script>`),
            ...kit.styles.map((style) => `<style>${style}</style>`),
          ]
        : []),
      ...designDataScripts(block, data),
      `<style>${isDocument ? `${DOCUMENT_FRAME_RULES}\n${EXPORT_DOCUMENT_INSET}` : DEVICE_FRAME_RULES}</style>`,
      themeStyles,
      ...(fontStyles.length === 0 ? [] : [fontStyles]),
      `<style>${withAssets(block.styles ?? "", budget).replace(/<\/style/gi, "<\\/style")}</style>`,
      `</head><body>${body}</body></html>`,
    ].join("");
  };
  if (running) {
    const firstFrame = block.frames[0];
    const first = String(firstFrame?.frameId ?? "");
    const firstViewport = viewportOf(firstFrame);
    return [
      {
        title: block.title,
        sandbox: "allow-scripts",
        width: firstViewport?.width,
        height: firstViewport?.height ?? EXPORT_DOCUMENT_HEIGHT,
        page:
          kit?.status === "refused"
            ? canvasLibraryKitRefusalPage(kit.library, kit.reason, false)
            : page(block.frames, first, firstViewport),
      },
    ];
  }
  return block.frames.map((frame) => {
    const frameViewport = viewportOf(frame);
    return {
      title: frame.title,
      sandbox: "",
      width: frameViewport?.width,
      height: frameViewport?.height ?? EXPORT_DOCUMENT_HEIGHT,
      page: page([frame], String(frame.frameId), frameViewport),
    };
  });
}

/**
 * In the app a document sits on the Canvas surface and needs no edge of its
 * own. An exported frame is a bordered box with its own ground, so its text
 * would touch that border; the page keeps it off.
 */
const EXPORT_DOCUMENT_INSET = "body { padding: 24px; }";

/** An exported document frame cannot be measured, so it scrolls at this height. */
const EXPORT_DOCUMENT_HEIGHT = 640;

/**
 * A `srcdoc` page resolves a bare fragment against the file that holds it, so
 * a link between screens would load that file into the frame. The markup
 * policy admits only fragment links, so each one is written against the
 * frame's own address, as the app's renderer writes them.
 */
function withOwnAddress(html: string): string {
  return html.replace(/([\s/"'](?:xlink:)?href\s*=\s*["']?\s*)#/gi, "$1about:srcdoc#");
}

/**
 * The page a running design gets in place of its own when a kit library it
 * names cannot be written: a line saying why. A served page also carries the
 * bridge and reports the line as its error, so the frame lists it and is not
 * taken for one that stopped responding; an exported one runs nothing.
 */
export function canvasLibraryKitRefusalPage(
  library: string,
  reason: string,
  served = true,
): string {
  return designRefusalPage(
    `This prototype uses ${library} from Octant's library kit, which could not be written in. ${reason}`,
    served,
  );
}

/**
 * The page a running design gets when its markup, with the kit libraries it
 * names, would pass the size a page is served at even with no image in it.
 */
export function canvasDesignTooLargePage(usesKit: boolean): string {
  return designRefusalPage(
    usesKit
      ? "This prototype is too large to draw with its kit libraries. Use fewer libraries or less markup."
      : "This prototype is too large to draw. Use less markup.",
    true,
  );
}

function designRefusalPage(message: string, served: boolean): string {
  const inScript = JSON.stringify(message).replace(/[<>&\u2028\u2029]/g, (character) => {
    return `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`;
  });
  return [
    "<!doctype html>",
    '<html><head><meta charset="utf-8"><title>Prototype not available</title>',
    ...(served
      ? [`<script>${BRIDGE_SCRIPT}</script>`, `<script>throw new Error(${inScript});</script>`]
      : []),
    `</head><body><p>${message.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p></body></html>`,
  ].join("");
}

/** The page a refused or spent ticket gets: a line of text that runs nothing. */
export function canvasDesignPageRefusal(): string {
  return [
    "<!doctype html>",
    '<html><head><meta charset="utf-8"><title>Prototype not available</title></head>',
    "<body><p>This prototype link was already used or has expired. Run the prototype again from Octant.</p></body></html>",
  ].join("");
}

// What stands right before an address the browser loads, in the positions the
// host's markup policy admits a reference: a `url()`, a `src`, `srcset`,
// `poster`, or `background` value (or a later srcset candidate), and a quoted
// `image-set()` candidate. The same token in prose, `alt`, or any other
// attribute is the author's text and is left as written. The Canvas renderer
// reads static frames the same way.
const ADDRESS_LEAD = String.raw`(?:url\(\s*["']?\s*|(?:^|[\s"'/])(?:src|srcset|poster|background)\s*=\s*["']?\s*|(?:^|[\s"'/])srcset\s*=\s*(?:"[^"]*?,\s*|'[^']*?,\s*)|image-set\((?:[^()]|\([^()]*\))*?["']\s*)`;
const ASSET_REFERENCE = new RegExp(
  `(?<=${ADDRESS_LEAD})${CANVAS_DESIGN_ASSET_SCHEME.replace(/[\\^$.*+?()[\]{}|-]/g, "\\$&")}([A-Za-z0-9][A-Za-z0-9._-]{0,63})`,
  "gi",
);

/**
 * The declared images the markup names where the browser loads one, read as
 * the page writes them in, so a caller resolves only the images it draws.
 */
export function designAssetsReferencedBy(markup: ReadonlyArray<string>): ReadonlySet<string> {
  const named = new Set<string>();
  for (const text of markup) {
    if (!text.includes(CANVAS_DESIGN_ASSET_SCHEME)) continue;
    for (const match of text.matchAll(ASSET_REFERENCE)) {
      const id = match[1];
      if (id !== undefined) named.add(id);
    }
  }
  return named;
}

/**
 * How much image data one page may carry: every declared image once, at the
 * host's per-design budget written as base64, and room for placeholders. A
 * reference is written in as a whole `data:` image, so a design that names a
 * 3 MiB image twice would otherwise pass the 8 MiB a remote client is served,
 * and arrive cut short.
 */
const PAGE_ASSET_BUDGET = Math.ceil(CANVAS_DESIGN_ASSETS_MAX_BYTES / 3) * 4 + 128 * 1024;

/**
 * The address each reference is drawn from, charged against the page budget.
 * Each declared image's first reference is reserved up front, in the order
 * the design declares them and while they fit, so a repeat early in the page
 * cannot crowd out a different image later. An image whose first reference
 * does not fit, and a repeat that would pass the budget, draws the
 * placeholder, and past that an empty image.
 */
class PageAssetBudget {
  readonly #urls: ReadonlyMap<string, string>;
  readonly #cap: number;
  readonly #reserved = new Set<string>();
  readonly #drawn = new Set<string>();
  #spent = 0;

  constructor(urls: ReadonlyMap<string, string>, cap: number = PAGE_ASSET_BUDGET) {
    this.#urls = urls;
    this.#cap = Math.max(0, cap);
    for (const [id, url] of urls) {
      if (this.#spent + url.length > this.#cap) continue;
      this.#spent += url.length;
      this.#reserved.add(id);
    }
  }

  address(id: string): string {
    const url = this.#urls.get(id);
    const reserved = this.#reserved.has(id);
    if (url !== undefined && reserved && !this.#drawn.has(id)) {
      this.#drawn.add(id);
      return url;
    }
    for (const candidate of [reserved ? url : undefined, assetPlaceholder(id)]) {
      if (candidate !== undefined && this.#spent + candidate.length <= this.#cap) {
        this.#spent += candidate.length;
        return candidate;
      }
    }
    return "data:,";
  }
}

/** Where each reference to a declared image is drawn from. */
interface AssetAddresses {
  address(id: string): string;
}

/** Every reference as the empty image it falls back to, for weighing a page. */
const EMPTY_IMAGES: AssetAddresses = { address: () => "data:," };

/**
 * The declared images an export writes in, across every design it holds.
 * Each reference is charged against one budget for the whole export, so an
 * image named on several screens counts each time it is written; a
 * reference past the budget, or to an image the host could not resolve,
 * draws the labelled placeholder instead. An export whose pages are drawn
 * one by one, as pictures are, also gives each page (each `forDesign` call)
 * a budget of its own within the whole, so the first pages cannot spend
 * what the later ones show. `leftOut` counts the images that resolved but
 * did not fit, which the file and the person are told about.
 */
export class CanvasExportImages {
  readonly #resolved: ReadonlyMap<string, ReadonlyArray<CanvasDesignAssetResolution>>;
  readonly #leftOut = new Set<string>();
  readonly #pageBudget: number | undefined;
  #remaining: number;

  constructor(
    resolved: ReadonlyMap<string, ReadonlyArray<CanvasDesignAssetResolution>>,
    budgetCharacters: number,
    pageBudgetCharacters?: number,
  ) {
    this.#resolved = resolved;
    this.#remaining = budgetCharacters;
    this.#pageBudget = pageBudgetCharacters;
  }

  get leftOut(): number {
    return this.#leftOut.size;
  }

  /** How many of this design's resolved images were left out so far. */
  leftOutOf(block: CanvasDesignBlock): number {
    const prefix = `${String(block.blockId)}\u0000`;
    return [...this.#leftOut].filter((key) => key.startsWith(prefix)).length;
  }

  /** Where one page of the design draws its images from. */
  forDesign(block: Pick<CanvasDesignBlock, "blockId" | "assets">): AssetAddresses {
    const blockId = String(block.blockId);
    const outcomes = this.#resolved.get(blockId) ?? [];
    const declared = new Set((block.assets ?? []).map((asset) => String(asset.assetId)));
    let page = this.#pageBudget ?? Number.POSITIVE_INFINITY;
    return {
      address: (id: string): string => {
        const outcome = declared.has(id)
          ? outcomes.find((entry) => String(entry.assetId) === id)
          : undefined;
        if (outcome?.status !== "resolved") {
          return assetPlaceholder(
            id,
            outcome?.status === "unavailable" ? outcome.reason : undefined,
          );
        }
        const url = `data:${outcome.mediaType};base64,${outcome.data}`;
        if (url.length > this.#remaining || url.length > page) {
          this.#leftOut.add(`${blockId}\u0000${id}`);
          return assetPlaceholder(id);
        }
        this.#remaining -= url.length;
        page -= url.length;
        return url;
      },
    };
  }
}

function withAssets(markup: string, budget: AssetAddresses): string {
  if (!markup.includes(CANVAS_DESIGN_ASSET_SCHEME)) return markup;
  return markup.replace(ASSET_REFERENCE, (reference: string, id: string) =>
    reference.startsWith(CANVAS_DESIGN_ASSET_SCHEME) ? budget.address(id) : reference,
  );
}

/**
 * The image drawn where a declared asset could not be: a dashed panel naming
 * the asset, in the default light theme's neutrals.
 */
function assetPlaceholder(assetId: string, reason?: CanvasDesignAssetUnavailableReason): string {
  const id = /^[A-Za-z0-9._-]{1,64}$/.test(assetId) ? assetId : "asset";
  const ground = getDefaultToken("control-hover", "light");
  const edge = getDefaultToken("border-strong", "light");
  const ink = getDefaultToken("text-secondary", "light");
  const primaryInk = getDefaultToken("text-primary", "light");
  const svg =
    reason === "changed"
      ? [
          '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200">',
          `<rect width="320" height="200" fill="${ground}"/>`,
          `<rect x="1" y="1" width="318" height="198" fill="none" stroke="${edge}" stroke-dasharray="6 4" stroke-width="2"/>`,
          `<text x="160" y="96" text-anchor="middle" font-family="system-ui, sans-serif" font-size="14" font-weight="600" fill="${primaryInk}">Image changed since this version</text>`,
          `<text x="160" y="120" text-anchor="middle" font-family="ui-monospace, monospace" font-size="12" fill="${ink}">${id}</text>`,
          "</svg>",
        ].join("")
      : [
          '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200">',
          `<rect width="320" height="200" fill="${ground}"/>`,
          `<rect x="1" y="1" width="318" height="198" fill="none" stroke="${edge}" stroke-dasharray="6 4" stroke-width="2"/>`,
          `<text x="160" y="106" text-anchor="middle" font-family="ui-monospace, monospace" font-size="12" fill="${ink}">${id}</text>`,
          "</svg>",
        ].join("");
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/**
 * A declared domain the policy can name: an `https:` or `wss:` origin with an
 * optional port and nothing else. A declaration is the server's claim, so
 * anything that could add a source keyword, a path, or a directive of its own
 * is left out rather than quoted. A `*.` wildcard is left out too: the
 * desktop's prototype host routes exact names only, so a policy that named
 * one would let a page reach a subdomain in a browser that it could not reach
 * on desktop. A subdomain is not declared on any platform.
 */
const CONNECTOR_APP_POLICY_DOMAIN =
  /^(?:https|wss):\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::[0-9]{1,5})?$/;

function policySources(domains: ReadonlyArray<string>): ReadonlyArray<string> {
  return [
    ...new Set(
      domains
        .map((domain) => domain.trim().toLowerCase().replace(/\/$/, ""))
        .filter((domain) => CONNECTOR_APP_POLICY_DOMAIN.test(domain)),
    ),
  ];
}

/**
 * The policy a connector app's page runs under. It is the running design
 * policy with `allow-forms` in its sandbox, so the app's own forms submit
 * inside the page (`form-action 'none'` still keeps them from navigating),
 * and with the domains the page declared: its resource domains may serve
 * scripts, styles, images, fonts and media, its connect domains take its
 * requests, and its frame domains (with `blob:`) may be framed. With none
 * declared, a directive stays as the running policy has it. In Strict
 * (`domains` absent) nothing is added: the app has no network.
 */
export function connectorAppPagePolicy(domains: ConnectorAppPageDomains | undefined): string {
  const formed = CANVAS_DESIGN_PAGE_POLICY.replace(
    "sandbox allow-scripts;",
    "sandbox allow-scripts allow-forms;",
  );
  if (domains === undefined) return formed;
  const resource = policySources(domains.resource);
  const connect = policySources(domains.connect);
  const frame = policySources(domains.frame);
  const add = (directive: string, sources: ReadonlyArray<string>) =>
    sources.length === 0 ? directive : `${directive} ${sources.join(" ")}`;
  return formed
    .replace("script-src 'unsafe-inline'", add("script-src 'unsafe-inline'", resource))
    .replace("style-src 'unsafe-inline'", add("style-src 'unsafe-inline'", resource))
    .replace("img-src data: blob:", add("img-src data: blob:", resource))
    .replace("font-src data:", add("font-src data:", resource))
    .replace("media-src data: blob:", add("media-src data: blob:", resource))
    .replace(
      "connect-src 'none'",
      connect.length === 0 ? "connect-src 'none'" : `connect-src ${connect.join(" ")}`,
    )
    .replace(
      "frame-src 'none'",
      frame.length === 0 ? "frame-src 'none'" : `frame-src blob: ${frame.join(" ")}`,
    );
}

/**
 * Whether `policy` is exactly one `connectorAppPagePolicy` produces: the
 * Strict policy, or the policy rebuilt from the sources it names. The remote
 * gateway keeps a design page's served policy only when this holds, so a page
 * reached through it keeps the policy checked for that app and can never
 * carry a source the host's own filter would not have written.
 */
export function isConnectorAppPagePolicy(policy: string): boolean {
  if (policy === connectorAppPagePolicy(undefined)) return true;
  const directives = new Map(
    policy.split("; ").map((directive) => {
      const [name = "", ...sources] = directive.split(" ");
      return [name, sources] as const;
    }),
  );
  const named = (directive: string, fixed: number): ReadonlyArray<string> => {
    const sources = directives.get(directive) ?? [];
    return sources[0] === "'none'" ? [] : sources.slice(fixed);
  };
  return (
    policy ===
    connectorAppPagePolicy({
      resource: named("script-src", 1),
      connect: named("connect-src", 0),
      frame: named("frame-src", 1),
    })
  );
}

/** The origins a connector app's page may frame outside Strict, as its policy names them. */
export function connectorAppFrameOrigins(domains: ConnectorAppPageDomains): ReadonlyArray<string> {
  return policySources(domains.frame);
}

/**
 * The most distinct hosts one app's page may declare across its connect,
 * resource and frame domains: the most the desktop's prototype host routes.
 */
export const CONNECTOR_APP_MAX_DECLARED_HOSTS = 32;

/**
 * The hosts a connector app's page may reach outside Strict, for the desktop's
 * resolver: every host its policy names, or `too-many` when they are more
 * than the desktop routes. The page is then refused on every platform, so its
 * policy never names a host the desktop would not route.
 */
export function connectorAppDeclaredHosts(
  domains: ConnectorAppPageDomains,
):
  | { readonly kind: "declared"; readonly hosts: ReadonlyArray<string> }
  | { readonly kind: "too-many"; readonly count: number } {
  const hosts = [
    ...new Set(
      policySources([...domains.connect, ...domains.resource, ...domains.frame]).map((source) =>
        source.replace(/^[a-z]+:\/\//, "").replace(/:[0-9]+$/, ""),
      ),
    ),
  ];
  return hosts.length > CONNECTOR_APP_MAX_DECLARED_HOSTS
    ? { kind: "too-many", count: hosts.length }
    : { kind: "declared", hosts };
}

/** The element id of the inert data island a connector app's page carries. */
/**
 * The page's own `Permissions-Policy`: each device feature the app declared
 * is allowed to the page itself, every other one to no one. A frame's `allow`
 * attribute and the desktop host's grants already hold this; the header holds
 * it where the page is a top-level document whose shell cannot refuse a
 * single request, such as the phone's Android WebView, which grants camera and
 * microphone to any page while the app holds them.
 */
export function connectorAppPermissionsPolicy(
  permissions: ReadonlyArray<ConnectorAppPagePermission>,
): string {
  const features: ReadonlyArray<readonly [ConnectorAppPagePermission, string]> = [
    ["camera", "camera"],
    ["microphone", "microphone"],
    ["geolocation", "geolocation"],
    ["clipboardWrite", "clipboard-write"],
  ];
  return features
    .map(([permission, feature]) =>
      permissions.includes(permission) ? `${feature}=(self)` : `${feature}=()`,
    )
    .join(", ");
}

export const CONNECTOR_APP_DATA_ISLAND_ID = "octant-connector-app-data";

/**
 * The one host-written script that speaks the MCP Apps wire to the page. The
 * app posts JSON-RPC to `window.parent`; the bridge above already holds the
 * real parent, so this script makes the page its own parent, as it is in the
 * desktop's prototype host, and reads every JSON-RPC message the app posts to
 * itself before the app's own listeners can. It answers `ui/initialize`
 * itself, delivers the call's input and result from the data island, sends a
 * `tools/call` to the host it captured as an `app-call` on the bridge (on the
 * phone, the WebView's message channel), and maps the app's other requests
 * (`resources/read`, `ui/message`, `ui/update-model-context`, `ui/open-link`,
 * `ui/download-file`, `ui/request-display-mode`) to Octant's request kinds sent
 * the same way. The MCP Apps names stop here. It answers every other request
 * "not supported". An `app-result` from that host becomes the request's reply:
 * the result, or an error naming the host's refusal. Replies are dispatched as
 * message events from the page's own window, which is what the app's
 * `event.source === window.parent` check expects. The page gains nothing
 * here: the adapter holds no credential and reaches only the bridge.
 */
const CONNECTOR_APP_ADAPTER_SCRIPT = `(function () {
  "use strict";
  var channel = ${JSON.stringify(CANVAS_DESIGN_BRIDGE_CHANNEL)};
  var host = window.parent;
  var page = window;
  var native = window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === "function"
    ? window.ReactNativeWebView.postMessage.bind(window.ReactNativeWebView)
    : undefined;
  var toHost = host.postMessage.bind(host);
  try { Object.defineProperty(window, "parent", { value: page, configurable: true }); } catch (_) {
    try { window.parent = page; } catch (_) {}
  }
  var data;
  var read = function () {
    if (data !== undefined) return data;
    data = {};
    try {
      var island = document.getElementById(${JSON.stringify(CONNECTOR_APP_DATA_ISLAND_ID)});
      if (island) data = JSON.parse(island.textContent || "{}") || {};
    } catch (_) { data = {}; }
    return data;
  };
  var parsed = function (text) {
    if (typeof text !== "string") return undefined;
    try { return JSON.parse(text); } catch (_) { return undefined; }
  };
  var delivering = false;
  var deliver = function (message) {
    delivering = true;
    try {
      page.dispatchEvent(new MessageEvent("message", { data: message, origin: location.origin, source: page }));
    } catch (_) {
    } finally {
      delivering = false;
    }
  };
  // A request the adapter makes on its own behalf; its answer goes to no one.
  var quiet = {};
  var answer = function (id, result) { if (id !== quiet) deliver({ jsonrpc: "2.0", id: id, result: result }); };
  var refuse = function (id, code, message) {
    if (id !== quiet) deliver({ jsonrpc: "2.0", id: id, error: { code: code, message: message } });
  };
  var notify = function (method, params) { deliver({ jsonrpc: "2.0", method: method, params: params }); };
  var scheme = function () {
    var given = read().scheme;
    if (given === "light" || given === "dark") return given;
    try { return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"; } catch (_) { return "light"; }
  };
  var displayMode = "inline";
  var context = function () {
    return {
      theme: scheme(),
      displayMode: displayMode,
      availableDisplayModes: ["inline", "fullscreen"],
      containerDimensions: { width: Math.round(window.innerWidth || 0) },
      platform: read().platform === "mobile" ? "mobile" : read().platform === "desktop" ? "desktop" : "web",
      locale: (navigator.language || "en").slice(0, 35)
    };
  };
  var delivered = false;
  var deliverCall = function () {
    if (delivered) return;
    delivered = true;
    var input = parsed(read().inputJson);
    if (input !== undefined) notify("ui/notifications/tool-input", { arguments: input });
    var result = parsed(read().resultJson);
    if (result !== undefined) notify("ui/notifications/tool-result", result);
  };
  var waiting = {};
  var lastCall = 0;
  var texts = function (content) {
    var list = Array.isArray(content) ? content : content ? [content] : [];
    var found = [];
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].type === "text" && typeof list[i].text === "string") found.push(list[i].text);
    }
    return found;
  };
  var named = function (uri) {
    var tail = typeof uri === "string" ? uri.split(/[\\/?#]/).filter(Boolean).pop() : undefined;
    return tail || "download";
  };
  var file = function (item) {
    if (item && item.type === "resource_link" && typeof item.uri === "string") {
      return { name: typeof item.name === "string" && item.name ? item.name : named(item.uri), mimeType: item.mimeType, uri: item.uri };
    }
    var resource = item && item.type === "resource" ? item.resource : undefined;
    if (!resource) return undefined;
    var base = { name: named(resource.uri), mimeType: resource.mimeType };
    if (typeof resource.text === "string") base.text = resource.text;
    else if (typeof resource.blob === "string") base.base64 = resource.blob;
    else return undefined;
    return base;
  };
  var requestOf = function (method, params) {
    params = params || {};
    if (method === "resources/read") return typeof params.uri === "string" ? { kind: "read-resource", uri: params.uri } : undefined;
    if (method === "ui/message") return params.role === "user" ? { kind: "message", text: texts(params.content).join("\\n") } : undefined;
    if (method === "ui/update-model-context") {
      var note = texts(params.content);
      if (params.structuredContent !== undefined) {
        try { note.push(JSON.stringify(params.structuredContent)); } catch (_) { return undefined; }
      }
      return { kind: "note", text: note.join("\\n") };
    }
    if (method === "ui/open-link") return typeof params.url === "string" ? { kind: "open-link", url: params.url } : undefined;
    if (method === "ui/request-display-mode") return { kind: "display-mode", mode: params.mode };
    if (method === "ui/download-file") {
      var files = Array.isArray(params.contents) ? params.contents.map(file) : [];
      return files.length > 0 && files.every(Boolean) ? { kind: "save-files", files: files } : undefined;
    }
    return undefined;
  };
  var call = function (id, params, method) {
    var payload;
    if (method === "tools/call") {
      var name = params && typeof params.name === "string" ? params.name : "";
      var args = params && params.arguments !== undefined ? params.arguments : {};
      try { payload = name === "" ? undefined : JSON.stringify({ name: name, arguments: args }); } catch (_) { payload = undefined; }
    } else {
      var asked = requestOf(method, params);
      try { payload = asked === undefined ? undefined : JSON.stringify({ request: asked }); } catch (_) { payload = undefined; }
    }
    if (typeof payload !== "string") { refuse(id, -32602, "Octant could not read the request."); return; }
    if (new Blob([payload]).size > ${String(CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES)}) { refuse(id, -32602, "The request is too large."); return; }
    lastCall += 1;
    waiting[lastCall] = id;
    var message = { channel: channel, type: "app-call", id: lastCall, payload: payload };
    try {
      if (host === page && native && read().platform === "mobile") native(JSON.stringify(message));
      else toHost(message, "*");
    } catch (_) {
      delete waiting[lastCall];
      refuse(id, -32603, "Octant could not reach the host.");
    }
  };
  var updateContext = function (mode, theme) {
    var changed = {};
    if ((mode === "inline" || mode === "fullscreen") && mode !== displayMode) {
      displayMode = mode;
      changed.displayMode = mode;
    }
    if (theme === "light" || theme === "dark") {
      if (theme !== scheme()) changed.theme = theme;
      read().scheme = theme;
    }
    if (changed.displayMode || changed.theme) notify("ui/notifications/host-context-changed", changed);
  };
  var settle = function (data) {
    if (typeof data === "string") { try { data = JSON.parse(data); } catch (_) { return; } }
    if (!data || data.channel !== channel || data.type !== "app-result" || typeof data.payload !== "string") return;
    if (data.id === ${String(CONNECTOR_APP_CONTEXT_ID)}) {
      var update = parsed(data.payload);
      if (update) updateContext(update.displayMode, update.theme);
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(waiting, data.id)) return;
    var id = waiting[data.id];
    delete waiting[data.id];
    var outcome;
    try { outcome = JSON.parse(data.payload); } catch (_) { outcome = undefined; }
    if (outcome && typeof outcome.refused === "string") refuse(id, -32000, "Octant refused the call: " + outcome.refused.slice(0, 64));
    else if (outcome && outcome.result && typeof outcome.result === "object") answer(id, outcome.result);
    else refuse(id, -32603, "Octant could not read the call's result.");
  };
  var handle = function (message) {
    var method = message.method;
    var id = message.id;
    var request = id !== undefined && id !== null;
    if (typeof method !== "string") return;
    if (method === "ui/initialize" && request) {
      var asked = message.params && typeof message.params.protocolVersion === "string"
        ? message.params.protocolVersion.slice(0, 32)
        : "2025-06-18";
      answer(id, {
        protocolVersion: asked,
        hostInfo: { name: "Octant", version: "1" },
        hostCapabilities: {
          serverTools: {},
          serverResources: {},
          openLinks: {},
          downloadFile: {},
          message: { text: {} },
          updateModelContext: { text: {}, structuredContent: {} }
        },
        hostContext: context()
      });
      return;
    }
    if (method === "ui/notifications/initialized") { deliverCall(); return; }
    if (method === "ping" && request) { answer(id, {}); return; }
    if (request && (method === "tools/call" || method === "resources/read" || method.slice(0, 3) === "ui/")) {
      call(id, message.params, method);
      return;
    }
    if (request) refuse(id, -32601, "Octant does not support " + method.slice(0, 64) + " for this app yet.");
  };
  page.addEventListener("message", function (event) {
    if (delivering || event.source !== page) return;
    var message = event.data;
    if (!message || typeof message !== "object" || message.jsonrpc !== "2.0") return;
    event.stopImmediatePropagation();
    handle(message);
  }, true);
  // In a browser the page's frame holds the keyboard, so Octant's window never
  // hears Escape; the page asks to return inline itself.
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") call(quiet, { mode: "inline" }, "ui/request-display-mode");
  }, true);
  window.addEventListener("message", function (event) {
    // Beside a frame's real parent, the desktop's preload posts the answer as
    // the page itself, and the phone's WebView with no source; a page that
    // forges one only answers itself.
    if (event.source === host && host !== page) settle(event.data);
    else if (host === page && (event.source === page || event.source === null)) settle(event.data);
  });
  window.addEventListener("message", function (event) {
    if (event.source !== host || host === page || !event.data || event.data.channel !== channel) return;
    if (event.data.type !== "theme") return;
    updateContext(undefined, event.data.scheme);
  });
})();`;

/**
 * The data island: input, result and host facts as JSON text an element of
 * type `application/json` holds inertly. Every `<`, `>` and `&` is escaped, so
 * no value can end the element, open a comment, or start markup.
 */
function connectorAppDataIsland(value: Readonly<Record<string, unknown>>): string {
  const text = JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll(" ", "\\u2028")
    .replaceAll(" ", "\\u2029");
  return `<script type="application/json" id="${CONNECTOR_APP_DATA_ISLAND_ID}">${text}</script>`;
}

/**
 * Where a page's real `<head>` starts, read as a browser reads the page's
 * opening: the doctype, comments and whitespace are passed over, and an
 * `<html>` start tag is noted. A `<head>` written inside a comment would
 * otherwise take the bridge out of the page. Any other tag or text before a
 * `<head>` (a `<script>`, `<title>` or `<body>`, or body text) means the page
 * wrote no head of its own: the browser opens one there, so the bridge goes in
 * a head of its own just after `<html>`, or ahead of all page script. With
 * no `<html>` either, it goes just past the doctype and leading comments: a
 * head ahead of the doctype would put the page in quirks mode.
 */
function pageHeadStart(html: string): {
  readonly kind: "head" | "root" | "none";
  readonly at: number;
} {
  let root: number | undefined;
  let at = 0;
  // The end of the last doctype or comment, before the whitespace after it.
  let preamble = 0;
  for (;;) {
    while (at < html.length && /\s/.test(html.charAt(at))) at += 1;
    if (html.startsWith("<!--", at)) {
      const close = html.indexOf("-->", at + 4);
      if (close === -1) break;
      at = close + 3;
      preamble = at;
      continue;
    }
    if (html.startsWith("<!", at) || html.startsWith("<?", at)) {
      const close = html.indexOf(">", at);
      if (close === -1) break;
      at = close + 1;
      preamble = at;
      continue;
    }
    const tag = /^<([a-z][^\s/>]*)/i.exec(html.slice(at, at + 64));
    const name = tag?.[1]?.toLowerCase();
    if (name !== "html" && name !== "head") break;
    const end = startTagEnd(html, at);
    if (end === undefined) break;
    if (name === "head") return { kind: "head", at: end };
    root ??= end;
    at = end;
  }
  return root === undefined ? { kind: "none", at: preamble } : { kind: "root", at: root };
}

/** The index just past a start tag's `>`, passing over quoted attribute values. */
function startTagEnd(html: string, from: number): number | undefined {
  let quote: string | undefined;
  for (let index = from + 1; index < html.length; index += 1) {
    const char = html.charAt(index);
    if (quote !== undefined) {
      if (char === quote) quote = undefined;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ">") {
      return index + 1;
    }
  }
  return undefined;
}

/**
 * A connector app's page, served as its server wrote it, with the bridge, the
 * adapter and the data island at the start of its `<head>` (a `<head>` is
 * added when it has none). The page fits the size the remote gateway carries
 * to a paired device: when the island would take it over, the result and then
 * the input are left out, as an oversized part already is.
 */
export function renderConnectorAppPage(grant: CanvasConnectorAppRunGrant): {
  readonly html: string;
  readonly leftOut: ReadonlyArray<"input" | "result">;
} {
  const leftOut: Array<"input" | "result"> = [];
  let inputJson = grant.inputJson;
  let resultJson = grant.resultJson;
  // A srcdoc has no response headers. Enforce the host's policy before any
  // connector markup, even on a page with no valid head. The containing frame
  // supplies sandbox, the one directive a meta element cannot enforce.
  const pairedPolicy =
    grant.issuedTo === undefined
      ? undefined
      : connectorAppPagePolicy(grant.strict ? undefined : grant.domains).replace(
          /^sandbox [^;]+; /,
          "",
        );
  if (inputJson === undefined) leftOut.push("input");
  if (resultJson === undefined) leftOut.push("result");
  const render = () => {
    const injected = [
      `<script>${BRIDGE_SCRIPT}</script>`,
      `<script>${CONNECTOR_APP_ADAPTER_SCRIPT}</script>`,
      connectorAppDataIsland({
        ...(inputJson === undefined ? {} : { inputJson }),
        ...(resultJson === undefined ? {} : { resultJson }),
        platform: grant.platform,
        ...(grant.scheme === undefined ? {} : { scheme: grant.scheme }),
      }),
    ].join("");
    if (pairedPolicy !== undefined) {
      return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${pairedPolicy}"><meta name="referrer" content="no-referrer">${injected}${grant.html}`;
    }
    const start = pageHeadStart(grant.html);
    if (start.kind === "head") {
      return `${grant.html.slice(0, start.at)}${injected}${grant.html.slice(start.at)}`;
    }
    return `${grant.html.slice(0, start.at)}<head>${injected}</head>${grant.html.slice(start.at)}`;
  };
  let html = render();
  while (Buffer.byteLength(html, "utf8") > DESIGN_PAGE_MAX_BYTES) {
    if (resultJson !== undefined) {
      resultJson = undefined;
      leftOut.push("result");
    } else if (inputJson !== undefined) {
      inputJson = undefined;
      leftOut.push("input");
    } else break;
    html = render();
  }
  return { html, leftOut };
}
