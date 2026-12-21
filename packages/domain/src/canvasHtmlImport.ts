import {
  CANVAS_HTML_IMPORT_DROP_EXAMPLES,
  CANVAS_HTML_IMPORT_DROP_EXAMPLE_MAX_CHARS,
  CANVAS_HTML_IMPORT_MAX_BYTES,
  type CanvasHtmlImportDrop,
  type CanvasHtmlImportDropKind,
  type CanvasHtmlImportFrame,
  type CanvasHtmlImportRefusalReason,
} from "@octant/contracts/canvas-cards";
import {
  CANVAS_DESIGN_ASSET_SCHEME,
  CANVAS_DESIGN_KIT_LIBRARIES,
  CANVAS_MAX_DESIGN_MARKUP_LENGTH,
  CANVAS_MAX_MOCKUP_TEXT_LENGTH,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasDesignAsset,
  type CanvasDesignBlock,
  type CanvasDesignKitLibrary,
} from "@octant/contracts/canvas";
import { canvasDesignMarkupRefusal, canvasDesignStylesheetRefusal } from "./canvasDesignPolicy";
import { CANVAS_LIBRARY_KIT, canvasLibraryKitOrder } from "./canvasLibraryKit";

/**
 * Turns an HTML page a person brought (a file or pasted markup) into one
 * `design` block.
 *
 * The page becomes a `document`-size design in its own look (`theme: "none"`),
 * so it is as wide as the Canvas and as tall as its content. A page that uses
 * reveal.js from the kit is a slideshow, which fills a fixed screen rather
 * than growing with its content, so it becomes a `slide`-size design. Its
 * tier is read the way the design policy reads any design: a page that still
 * holds an inline script or an event handler is a design that runs script,
 * and every other page is a static frame. The import never chooses a looser
 * tier.
 *
 * A design frame loads nothing and leaves nothing, so the import takes out
 * what the page would fetch or where it would go: script files, stylesheets
 * and `@import`s, images, fonts, and media that are not inline, links out of
 * the page, embedded pages, form destinations, `meta`, `base`, and `link`
 * elements, and SVG animation (which can rewrite a link after it is checked).
 * Each is counted with a few examples so the person is told what is missing.
 * A script file that is a library of Octant's kit, at the very version the
 * kit pins, is not missing: the design names that library instead, and the
 * host writes its own pinned copy into the page (`canvasHtmlImportKitLibrary`).
 * So is that library's own stylesheet, which the host writes with it
 * (`canvasHtmlImportKitStylesheet`).
 * Comments are dropped: they draw nothing, and the design policy reads prose
 * for loads.
 *
 * This is a light left-to-right scan, not a parser, like the design policy.
 * It need not be exact, because the result is checked afterwards by that same
 * policy: anything the scan misreads is refused there (`unsupported`), never
 * drawn under a looser rule.
 */

export type CanvasHtmlImport =
  | {
      readonly status: "imported";
      readonly block: CanvasDesignBlock;
      readonly frame: CanvasHtmlImportFrame;
      readonly dropped: ReadonlyArray<CanvasHtmlImportDrop>;
      /** The kit libraries the page now uses in place of the files it loaded. */
      readonly libraries: ReadonlyArray<CanvasDesignKitLibrary>;
      /** The page's own `<title>`, when it has one. */
      readonly pageTitle?: string;
    }
  | {
      readonly status: "refused";
      readonly reason: CanvasHtmlImportRefusalReason;
      readonly message: string;
    };

const DROP_ORDER: ReadonlyArray<CanvasHtmlImportDropKind> = [
  "script-file",
  "stylesheet",
  "file",
  "link",
  "embedded-document",
  "form-target",
  "page-setting",
  "svg-animation",
];

/** Elements whose page or plugin the frame would load; dropped with what they hold. */
const EMBEDDED_ELEMENTS = new Set([
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "portal",
]);
/** Elements a browser reads as text until their own end tag; kept as written. */
const RAW_TEXT_ELEMENTS = new Set(["textarea", "xmp", "noembed", "noframes"]);
const VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "frame",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);
/** Elements whose `href` loads a file rather than naming a place to go. */
const HREF_LOADS = new Set(["image", "feimage", "use"]);
const SOURCE_ATTRIBUTES = new Set(["src", "poster", "background"]);
const SEND_ATTRIBUTES = new Set(["action", "formaction", "ping"]);
// The same reading of an attribute as the design policy's.
const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
// A link that names a frame or a section, as the design policy admits.
const FRAGMENT = /^#[A-Za-z0-9._:-]+$/;
const SRCSET_CANDIDATE = /(?:^|,)\s*([^\s,]\S*)/g;
const CSS_IMPORT = /@import\s+(?:url\(\s*)?(["']?)([^"');\s]*)\1[^;]*;?/gi;
const CSS_URL_CALL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi;

interface Attribute {
  readonly name: string;
  readonly lower: string;
  /** As written, character references unresolved; absent for a bare attribute. */
  readonly value: string | undefined;
}

interface Tag {
  readonly closing: boolean;
  /** Lower case, prefix and all, as the end tag must match it. */
  readonly name: string;
  /** Lower case, after any prefix: what the element is. */
  readonly local: string;
  readonly attributes: ReadonlyArray<Attribute>;
  readonly selfClosing: boolean;
  /** Index just past the tag's `>`. */
  readonly end: number;
}

class Unparseable extends Error {}

export function importCanvasHtmlPage(
  html: string,
  options: {
    readonly title?: string;
    readonly blockId?: string;
    readonly theme?: "none" | "workspace";
    readonly assets?: ReadonlyArray<CanvasDesignAsset>;
  } = {},
): CanvasHtmlImport {
  if (new TextEncoder().encode(html).byteLength > CANVAS_HTML_IMPORT_MAX_BYTES) {
    return refusal(
      "too-large",
      `This page is larger than ${formatBytes(CANVAS_HTML_IMPORT_MAX_BYTES)}, the most Octant imports.`,
    );
  }
  // Text decoded from an image, archive, or other binary file holds NUL.
  if (html.includes("\u0000") || !/<[A-Za-z]/.test(html)) {
    return refusal("not-html", "This is not an HTML page: it holds no HTML elements.");
  }
  const declaredAssetIds = new Set((options.assets ?? []).map((asset) => String(asset.assetId)));
  let page: ReadPage;
  try {
    page = readPage(html, declaredAssetIds);
  } catch (error) {
    if (error instanceof Unparseable) return refusal("unparseable", error.message);
    throw error;
  }
  const markup = page.markup.trim();
  const styles = page.styles.trim();
  if (markup.length === 0) {
    return refusal("empty", "This page has nothing to draw once what it loads is taken out.");
  }
  if (
    markup.length > CANVAS_MAX_DESIGN_MARKUP_LENGTH ||
    styles.length > CANVAS_MAX_DESIGN_MARKUP_LENGTH
  ) {
    return refusal(
      "too-large",
      `This page is ${formatCount(markup.length)} characters of markup and ${formatCount(styles.length)} of styles once what it loads is taken out; one design holds ${formatCount(CANVAS_MAX_DESIGN_MARKUP_LENGTH)} of each.`,
    );
  }
  const runsScript = page.runsScript;
  const refused =
    (styles.length === 0 ? undefined : canvasDesignStylesheetRefusal(styles, declaredAssetIds)) ??
    canvasDesignMarkupRefusal(markup, declaredAssetIds, runsScript);
  if (refused !== undefined) {
    return refusal("unsupported", `Octant cannot draw this page as a design: it ${refused}`);
  }
  const requestedTitle = shortened(options.title?.trim() ?? "", CANVAS_MAX_MOCKUP_TEXT_LENGTH);
  const title =
    options.blockId === "inline-visual" && requestedTitle.length > 0
      ? requestedTitle
      : (page.title ?? requestedTitle);
  const block = decodeCanvasBlock({
    blockId: options.blockId ?? "imported-page",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "design",
    title: title.length === 0 ? "Imported page" : title,
    size: page.libraries.includes("reveal") ? "slide" : "document",
    theme: options.theme ?? "none",
    ...(runsScript ? { runsScript: true } : {}),
    ...(page.libraries.length === 0 ? {} : { libraries: page.libraries }),
    ...(styles.length === 0 ? {} : { styles }),
    ...(options.assets === undefined || options.assets.length === 0
      ? {}
      : { assets: options.assets }),
    frames: [{ frameId: "page", title: "Page", html: markup }],
  });
  if (block.kind !== "design") throw new Error("An imported page decoded as another block.");
  return {
    status: "imported",
    block,
    frame: runsScript ? "running" : "static",
    dropped: page.dropped,
    libraries: page.libraries,
    ...(page.title === undefined ? {} : { pageTitle: page.title }),
  };
}

interface ReadPage {
  readonly markup: string;
  readonly styles: string;
  readonly runsScript: boolean;
  readonly title: string | undefined;
  readonly dropped: ReadonlyArray<CanvasHtmlImportDrop>;
  readonly libraries: ReadonlyArray<CanvasDesignKitLibrary>;
}

/**
 * One pass over the page. What the head keeps (inline script) goes ahead of
 * the body, as it ran first; the body's own look and handlers move to a
 * wrapping element and a load listener, because the host writes the frame's
 * real `body`.
 */
function readPage(html: string, declaredAssets: ReadonlySet<string>): ReadPage {
  const lower = html.toLowerCase();
  const drops = new Map<CanvasHtmlImportDropKind, { count: number; examples: string[] }>();
  const drop = (kind: CanvasHtmlImportDropKind, example?: string) => {
    const entry = drops.get(kind) ?? { count: 0, examples: [] };
    entry.count += 1;
    const shown = example === undefined ? "" : dropExample(example);
    if (
      shown.length > 0 &&
      entry.examples.length < CANVAS_HTML_IMPORT_DROP_EXAMPLES &&
      !entry.examples.includes(shown)
    ) {
      entry.examples.push(shown);
    }
    drops.set(kind, entry);
  };
  const head: string[] = [];
  const beforeBody: string[] = [];
  const body: string[] = [];
  const styles: string[] = [];
  let title: string | undefined;
  let inHead = false;
  let bodyOpened = false;
  let bodyAttributes: ReadonlyArray<Attribute> = [];
  let foreign = 0;
  let runsScript = false;
  // Kit libraries the page loads as files, with the addresses it named them by.
  const pointed = new Map<CanvasDesignKitLibrary, string[]>();
  // Kit libraries whose own stylesheet the page links, by the same.
  const styled = new Map<CanvasDesignKitLibrary, string[]>();
  const emit = (text: string) => {
    if (inHead) {
      if (text.trim().length > 0) head.push(text);
    } else {
      (bodyOpened ? body : beforeBody).push(text);
    }
  };
  /** Index just past the end tag that closes a text-only element, or a refusal. */
  const textEnd = (
    name: string,
    from: number,
  ): { readonly close: number; readonly after: number } => {
    const close = new RegExp(`</${name}(?=[\\s/>]|$)`, "g");
    close.lastIndex = from;
    const found = close.exec(lower);
    if (found === null) throw new Unparseable(`A <${name}> element in this page never ends.`);
    const gt = lower.indexOf(">", found.index);
    return { close: found.index, after: gt === -1 ? html.length : gt + 1 };
  };

  let cursor = 0;
  while (cursor < html.length) {
    const open = html.indexOf("<", cursor);
    if (open === -1) {
      emit(html.slice(cursor));
      break;
    }
    if (open > cursor) emit(html.slice(cursor, open));
    if (lower.startsWith("<!--", open)) {
      const end = lower.indexOf("-->", open + 4);
      if (end === -1) throw new Unparseable("A comment in this page never ends.");
      cursor = end + 3;
      continue;
    }
    if (foreign > 0 && lower.startsWith("<![cdata[", open)) {
      const end = lower.indexOf("]]>", open);
      if (end === -1) throw new Unparseable("A CDATA section in this page never ends.");
      emit(html.slice(open, end + 3));
      cursor = end + 3;
      continue;
    }
    const tag = readTag(html, open);
    if (tag === undefined) {
      // `<!doctype>`, `<?xml?>`, and `</ ...>` draw nothing; any other `<` is text.
      const next = html.charAt(open + 1);
      if (next === "!" || next === "?" || next === "/") {
        const end = html.indexOf(">", open);
        if (end === -1) throw new Unparseable("A tag in this page never ends.");
        cursor = end + 1;
      } else {
        emit("<");
        cursor = open + 1;
      }
      continue;
    }
    cursor = tag.end;
    const name = tag.local;

    if (tag.closing) {
      if (name === "head") inHead = false;
      else if (name === "html" || name === "body") {
        // The host writes the frame's own html and body.
      } else if (VOID_ELEMENTS.has(name) || isDroppedElement(name)) {
        // Nothing was opened for it.
      } else {
        if ((name === "svg" || name === "math") && foreign > 0) foreign -= 1;
        emit(`</${tag.name}>`);
      }
      continue;
    }

    if (name === "html") continue;
    if (name === "head") {
      inHead = !bodyOpened;
      continue;
    }
    if (name === "body") {
      inHead = false;
      if (!bodyOpened) {
        bodyOpened = true;
        bodyAttributes = tag.attributes;
      }
      continue;
    }
    if (foreign === 0 && name === "title") {
      const { close, after } = textEnd("title", cursor);
      title ??= pageTitle(html.slice(cursor, close));
      cursor = after;
      continue;
    }
    if (foreign === 0 && name === "style") {
      const { close, after } = textEnd("style", cursor);
      const media = attributeValue(tag.attributes, "media");
      const css = cssWithoutLoads(html.slice(cursor, close), drop, declaredAssets);
      styles.push(
        media === undefined || /^\s*(?:all|screen)?\s*$/i.test(media)
          ? css
          : `@media ${media} {\n${css}\n}`,
      );
      cursor = after;
      continue;
    }
    if (name === "script") {
      const { close, after } = tag.selfClosing
        ? { close: cursor, after: cursor }
        : textEnd(tag.name, cursor);
      const source =
        attributeValue(tag.attributes, "src") ??
        attributeValue(tag.attributes, "href") ??
        attributeValue(tag.attributes, "xlink:href");
      if (source !== undefined) {
        // Only an HTML script's own `src` is read for a library of the kit.
        const src = foreign === 0 ? attributeValue(tag.attributes, "src") : undefined;
        const library =
          src === undefined
            ? undefined
            : canvasHtmlImportKitLibrary(src, attributeValue(tag.attributes, "type"));
        if (library === undefined) drop("script-file", source);
        else pointed.set(library, [...(pointed.get(library) ?? []), source]);
      } else {
        runsScript = true;
        emit(
          `<${tag.name}${keptAttributes(tag, drop, declaredAssets)}>${html.slice(cursor, close)}</${tag.name}>`,
        );
      }
      cursor = after;
      continue;
    }
    if (EMBEDDED_ELEMENTS.has(name)) {
      drop(
        "embedded-document",
        attributeValue(tag.attributes, "src") ?? attributeValue(tag.attributes, "data") ?? name,
      );
      if (!VOID_ELEMENTS.has(name) && !tag.selfClosing) {
        cursor =
          name === "iframe" ? textEnd("iframe", cursor).after : elementEnd(lower, tag.name, cursor);
      }
      continue;
    }
    if (name === "set" || name === "animate") {
      drop("svg-animation", attributeValue(tag.attributes, "attributename") ?? name);
      if (!tag.selfClosing) cursor = elementEnd(lower, tag.name, cursor);
      continue;
    }
    if (name === "meta") {
      // The host writes the frame's own charset and viewport, so dropping the
      // page's is not worth telling anyone about.
      const setting =
        attributeValue(tag.attributes, "name") ??
        attributeValue(tag.attributes, "http-equiv") ??
        attributeValue(tag.attributes, "property");
      const charset = attributeValue(tag.attributes, "charset") !== undefined;
      if (!charset && setting?.trim().toLowerCase() !== "viewport")
        drop("page-setting", setting ?? "meta");
      continue;
    }
    if (name === "base") {
      drop("page-setting", "base");
      continue;
    }
    if (name === "link") {
      const rel = (attributeValue(tag.attributes, "rel") ?? "").trim().toLowerCase();
      if (rel.split(/\s+/).includes("stylesheet")) {
        const href = attributeValue(tag.attributes, "href");
        const library =
          foreign === 0 && href !== undefined ? canvasHtmlImportKitStylesheet(href) : undefined;
        if (href === undefined || library === undefined) drop("stylesheet", href ?? "stylesheet");
        else styled.set(library, [...(styled.get(library) ?? []), href]);
      } else {
        drop("page-setting", rel.length === 0 ? "link" : rel);
      }
      continue;
    }

    if (name === "svg" || name === "math") {
      if (!tag.selfClosing) foreign += 1;
    }
    if (foreign > 0 && name === "style") {
      const { close, after } = textEnd("style", cursor);
      emit(
        `<${tag.name}${keptAttributes(tag, drop, declaredAssets)}>${cssWithoutLoads(html.slice(cursor, close), drop, declaredAssets)}</${tag.name}>`,
      );
      cursor = after;
      continue;
    }
    const attributes = keptAttributes(tag, drop, declaredAssets);
    if (tag.attributes.some(isEventHandler)) runsScript = true;
    emit(`<${tag.name}${attributes}${tag.selfClosing ? " />" : ">"}`);
    if (foreign === 0 && RAW_TEXT_ELEMENTS.has(name) && !tag.selfClosing) {
      const { close, after } = textEnd(name, cursor);
      emit(`${html.slice(cursor, close)}</${tag.name}>`);
      cursor = after;
    }
  }

  // The body's own look and listeners: its attributes on an element that
  // wraps the page, and a handler such as `onload` as a listener on the
  // window, which is what a body handler attribute listens to.
  const handlers = bodyAttributes.filter(isEventHandler);
  const look = keptAttributes(
    { attributes: bodyAttributes.filter((attribute) => !isEventHandler(attribute)), local: "div" },
    drop,
    declaredAssets,
  );
  const listeners = handlers.map(
    (handler) =>
      `window.addEventListener(${JSON.stringify(handler.lower.slice(2))}, function (event) { ${withoutReferences(
        handler.value ?? "",
      ).replace(/<\/script/gi, "<\\/script")} });`,
  );
  if (listeners.length > 0) runsScript = true;
  // A library runs only beside the page's own script; a page left with none
  // is static, so the files it loaded are taken out as any other is.
  if (!runsScript) {
    for (const sources of pointed.values())
      for (const source of sources) drop("script-file", source);
  }
  const libraries = runsScript ? canvasLibraryKitOrder([...pointed.keys()]) : [];
  // A library's stylesheet comes only with the library, so one linked for a
  // library the page does not get is taken out as any stylesheet is.
  for (const [library, sources] of styled) {
    if (!libraries.includes(library)) for (const source of sources) drop("stylesheet", source);
  }
  const wrapped = look.length === 0 ? body.join("") : `<div${look}>${body.join("")}</div>`;
  const markup = [
    head.join(""),
    beforeBody.join(""),
    wrapped,
    listeners.length === 0 ? "" : `<script>${listeners.join("\n")}</script>`,
  ].join("");

  return {
    markup,
    styles: styles
      .map((css) => css.trim())
      .filter((css) => css.length > 0)
      .join("\n"),
    runsScript,
    title,
    libraries,
    dropped: DROP_ORDER.flatMap((kind) => {
      const entry = drops.get(kind);
      return entry === undefined ? [] : [{ kind, count: entry.count, examples: entry.examples }];
    }),
  };
}

/** A script `type` a browser runs as a classic script. */
const CLASSIC_SCRIPT_TYPE =
  /^(?:|text\/javascript|application\/javascript|text\/ecmascript|application\/ecmascript)\s*(?:;.*)?$/i;
/** `<package>@<version>` at the start of a registry mirror's path. */
const PACKAGE_AT_VERSION = /^([a-z0-9][a-z0-9._-]*)@([0-9][0-9A-Za-z.+-]*)(?:\/|$)/;

interface RegistryAddress {
  readonly packageName: string;
  readonly version: string;
  /** The file's path inside the package, empty when the address names the package alone. */
  readonly path: string;
}

/**
 * A package's file on a registry mirror that serves files by package and
 * version (`https://cdn.jsdelivr.net/npm/<package>@<version>/…` or
 * `https://unpkg.com/<package>@<version>/…`), or `undefined`.
 */
function registryAddress(source: string): RegistryAddress | undefined {
  let url: URL;
  try {
    url = new URL(source.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== "") {
    return undefined;
  }
  const path =
    url.hostname === "cdn.jsdelivr.net" && url.pathname.startsWith("/npm/")
      ? url.pathname.slice("/npm/".length)
      : url.hostname === "unpkg.com"
        ? url.pathname.slice(1)
        : undefined;
  const named = path === undefined ? null : PACKAGE_AT_VERSION.exec(path);
  if (path === undefined || named === null) return undefined;
  const [whole, packageName = "", version = ""] = named;
  return { packageName, version, path: path.slice(whole.length) };
}

/**
 * The kit library a script file's address names, or `undefined`. Only an
 * address that names the package and the very version the kit pins counts,
 * on a registry mirror that serves a package's files by those two, and only
 * for a classic script, whose library defines the global the page's own
 * script reads. Only the kit's own files of the package count, the same
 * build published another way (`scriptPaths`), or the package named alone:
 * any other file of it, an add-on, a plugin, or another build, is not the
 * library and is taken out with any other version, address, or script type,
 * as any script file is.
 */
export function canvasHtmlImportKitLibrary(
  source: string,
  type: string | undefined,
): CanvasDesignKitLibrary | undefined {
  if (type !== undefined && !CLASSIC_SCRIPT_TYPE.test(type.trim())) return undefined;
  const address = registryAddress(source);
  if (address === undefined) return undefined;
  return CANVAS_DESIGN_KIT_LIBRARIES.find((library) => {
    const entry = CANVAS_LIBRARY_KIT[library];
    const own = entry.packageName === address.packageName;
    if (entry.version !== address.version) return false;
    if (!own && !(entry.companions ?? []).includes(address.packageName)) return false;
    return (
      address.path === "" ||
      entry.files.some(
        (file) =>
          (file.packageName ?? entry.packageName) === address.packageName &&
          file.path === address.path,
      ) ||
      (own && (entry.scriptPaths ?? []).includes(address.path))
    );
  });
}

/**
 * The kit library whose own stylesheet a linked stylesheet's address names,
 * or `undefined`: its package at the very version the kit pins, on the same
 * mirrors, and a file the kit writes with the library. Its themes and any
 * other file are taken out as any stylesheet is.
 */
export function canvasHtmlImportKitStylesheet(source: string): CanvasDesignKitLibrary | undefined {
  const address = registryAddress(source);
  if (address === undefined) return undefined;
  return CANVAS_DESIGN_KIT_LIBRARIES.find((library) => {
    const entry = CANVAS_LIBRARY_KIT[library];
    return (
      entry.version === address.version &&
      entry.packageName === address.packageName &&
      (entry.stylesheets ?? []).some((file) => file.path === address.path)
    );
  });
}

function isDroppedElement(name: string): boolean {
  return (
    EMBEDDED_ELEMENTS.has(name) ||
    name === "title" ||
    name === "style" ||
    name === "script" ||
    name === "set" ||
    name === "animate"
  );
}

function isEventHandler(attribute: Attribute): boolean {
  // `open` (a details element shown expanded) starts like a handler and is not one.
  return /^on[a-z]+$/.test(attribute.lower) && attribute.lower !== "open";
}

/**
 * The tag that starts at `open`, or `undefined` when `<` starts no tag there.
 * A quote opens an attribute value only right after its `=`, as a browser
 * reads it; a tag left open at the end of the page refuses the page.
 */
function readTag(html: string, open: number): Tag | undefined {
  const closing = html.charAt(open + 1) === "/";
  const nameStart = closing ? open + 2 : open + 1;
  if (!/[A-Za-z]/.test(html.charAt(nameStart))) return undefined;
  let cursor = nameStart;
  while (cursor < html.length && !/[\s/>]/.test(html.charAt(cursor))) cursor += 1;
  const name = html.slice(nameStart, cursor).toLowerCase();
  const attributesStart = cursor;
  let awaitingValue = false;
  while (cursor < html.length) {
    const char = html.charAt(cursor);
    if (char === ">") break;
    if (awaitingValue && (char === '"' || char === "'")) {
      const end = html.indexOf(char, cursor + 1);
      if (end === -1) throw new Unparseable("An attribute value in this page never ends.");
      cursor = end + 1;
      awaitingValue = false;
      continue;
    }
    if (char === "=") awaitingValue = true;
    else if (!/\s/.test(char)) awaitingValue = false;
    cursor += 1;
  }
  if (cursor >= html.length) throw new Unparseable("A tag in this page never ends.");
  const raw = html.slice(attributesStart, cursor);
  const colon = name.lastIndexOf(":");
  return {
    closing,
    name,
    local: colon === -1 ? name : name.slice(colon + 1),
    attributes: closing ? [] : readAttributes(raw),
    selfClosing: /\/\s*$/.test(raw),
    end: cursor + 1,
  };
}

function readAttributes(raw: string): ReadonlyArray<Attribute> {
  return Array.from(raw.matchAll(ATTRIBUTE), (match) => {
    const name = match[1] ?? "";
    return { name, lower: name.toLowerCase(), value: match[2] ?? match[3] ?? match[4] };
  }).filter((attribute) => attribute.name !== "/");
}

function attributeValue(attributes: ReadonlyArray<Attribute>, lower: string): string | undefined {
  return attributes.find((attribute) => attribute.lower === lower)?.value;
}

/**
 * The attributes a design frame may keep, written back with double quotes.
 * Links that leave the page, sources that are not inline images, and
 * destinations a form or ping would send to are taken out and counted.
 */
function isDeclaredAssetAddress(value: string, declaredAssets: ReadonlySet<string>): boolean {
  if (!value.startsWith(CANVAS_DESIGN_ASSET_SCHEME)) return false;
  const id = value.slice(CANVAS_DESIGN_ASSET_SCHEME.length);
  return declaredAssets.has(id);
}

function keptAttributes(
  tag: Pick<Tag, "attributes" | "local">,
  drop: (kind: CanvasHtmlImportDropKind, example?: string) => void,
  declaredAssets: ReadonlySet<string>,
): string {
  let kept = "";
  for (const attribute of tag.attributes) {
    const value = attribute.value;
    const plain = withoutReferences(value ?? "").trim();
    if (attribute.lower === "href" || attribute.lower === "xlink:href") {
      if (FRAGMENT.test(plain)) {
        kept += written(attribute.name, value);
      } else if (HREF_LOADS.has(tag.local)) {
        if (isDeclaredAssetAddress(plain, declaredAssets)) {
          kept += written(attribute.name, value);
        } else {
          drop("file", plain);
        }
      } else if (plain.length > 0 && plain !== "#" && !/^javascript:/i.test(plain)) {
        // An empty, bare `#`, or `javascript:` link goes nowhere, so taking
        // it out leaves nothing to report; the element keeps its handlers.
        drop("link", plain);
      }
      continue;
    }
    if (SOURCE_ATTRIBUTES.has(attribute.lower)) {
      if (
        plain.toLowerCase().startsWith("data:image/") ||
        isDeclaredAssetAddress(plain, declaredAssets)
      ) {
        kept += written(attribute.name, value);
      } else {
        drop("file", plain);
      }
      continue;
    }
    if (attribute.lower === "srcset") {
      const candidates = Array.from(plain.matchAll(SRCSET_CANDIDATE), (match) => match[1] ?? "");
      const outside = candidates.find(
        (candidate) =>
          !candidate.toLowerCase().startsWith("data:image/") &&
          !isDeclaredAssetAddress(candidate, declaredAssets),
      );
      if (outside === undefined) kept += written(attribute.name, value);
      else drop("file", outside);
      continue;
    }
    if (SEND_ATTRIBUTES.has(attribute.lower)) {
      drop("form-target", plain.length === 0 ? attribute.lower : plain);
      continue;
    }
    if (attribute.lower === "style" && value !== undefined) {
      kept += written(attribute.name, cssWithoutLoads(value, drop, declaredAssets));
      continue;
    }
    kept += written(attribute.name, value);
  }
  return kept;
}

function written(name: string, value: string | undefined): string {
  return value === undefined ? ` ${name}` : ` ${name}="${value.replaceAll('"', "&quot;")}"`;
}

/**
 * The CSS with every `@import` taken out and every `url()` that is not inline
 * or a fragment replaced with `none`, which leaves the rest of its rule valid
 * where a rule can take `none` and drops just that declaration elsewhere.
 */
function cssWithoutLoads(
  css: string,
  drop: (kind: CanvasHtmlImportDropKind, example?: string) => void,
  declaredAssets: ReadonlySet<string>,
): string {
  return css
    .replace(CSS_IMPORT, (_statement, _quote: string, address: string) => {
      drop("stylesheet", address);
      return "";
    })
    .replace(
      CSS_URL_CALL,
      (
        call: string,
        doubled: string | undefined,
        single: string | undefined,
        bare: string | undefined,
      ) => {
        const address = withoutReferences(doubled ?? single ?? bare ?? "")
          .trim()
          .replace(/^["']|["']$/g, "");
        const lowerAddress = address.toLowerCase();
        if (
          lowerAddress.startsWith("data:") ||
          lowerAddress.startsWith("#") ||
          isDeclaredAssetAddress(address, declaredAssets)
        ) {
          return call;
        }
        drop("file", address);
        return "none";
      },
    );
}

const REFERENCE = /&(?:#[xX]([0-9a-fA-F]+)|#([0-9]+)|(amp|lt|gt|quot|apos|nbsp));?/g;
const NAMED: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** Text with the common character references resolved, for reading a value or a title. */
function withoutReferences(text: string): string {
  return text.replace(
    REFERENCE,
    (reference, hex: string | undefined, decimal: string | undefined, name: string | undefined) => {
      if (name !== undefined) return NAMED[name] ?? reference;
      const code =
        hex === undefined ? Number.parseInt(decimal ?? "", 10) : Number.parseInt(hex, 16);
      const valid = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
      return valid ? String.fromCodePoint(code) : "�";
    },
  );
}

function pageTitle(raw: string): string | undefined {
  const text = withoutReferences(raw).replace(/\s+/g, " ").trim();
  return text.length === 0 ? undefined : shortened(text, CANVAS_MAX_MOCKUP_TEXT_LENGTH);
}

/** The index just past the end tag that closes this element, counting ones nested in it. */
function elementEnd(lower: string, name: string, from: number): number {
  const tags = new RegExp(`<(/?)${escapeRegExp(name)}(?=[\\s/>])[^>]*>`, "g");
  tags.lastIndex = from;
  let depth = 1;
  for (let found = tags.exec(lower); found !== null; found = tags.exec(lower)) {
    const selfClosing = found[0].endsWith("/>");
    if (found[1] === "/") depth -= 1;
    else if (!selfClosing) depth += 1;
    if (depth === 0) return found.index + found[0].length;
  }
  throw new Unparseable(`A <${name}> element in this page never ends.`);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** An address or name as the person is shown it: a data URL by its type, everything cut short. */
function dropExample(example: string): string {
  const trimmed = example.trim();
  const data = /^data:([^;,]*)/i.exec(trimmed);
  const shown = data === null ? trimmed : `data:${data[1] ?? ""} (inline)`;
  return shortened(shown.replace(/\s+/g, " "), CANVAS_HTML_IMPORT_DROP_EXAMPLE_MAX_CHARS);
}

function shortened(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function formatCount(count: number): string {
  return count.toLocaleString("en-US");
}

function formatBytes(bytes: number): string {
  return `${formatCount(Math.round(bytes / 1024))} KB`;
}

function refusal(reason: CanvasHtmlImportRefusalReason, message: string): CanvasHtmlImport {
  return { status: "refused", reason, message };
}
