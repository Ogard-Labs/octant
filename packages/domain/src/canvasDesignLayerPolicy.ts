import {
  CANVAS_DESIGN_FRAME_MAX_WIDTH,
  CANVAS_DESIGN_FRAME_MIN_WIDTH,
  CANVAS_FLOW_TRANSITIONS,
  CANVAS_MAX_DESIGN_MARKUP_LENGTH,
  type CanvasDesignFrame,
  type CanvasFlowTransition,
} from "@octant/contracts/canvas";
import { canvasDesignMarkupRefusal, canvasDesignStylesheetRefusal } from "./canvasDesignPolicy";

export const DESIGN_MAX_LAYER_OPS_PER_EDIT = 48;
export const DESIGN_MAX_ELEMENTS_PER_FRAME = 3_000;
const LAYER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const CSS_PROP_PATTERN = /^(?:--[A-Za-z0-9_-]+|[a-zA-Z][a-zA-Z0-9-]{0,63})$/;
const SAFE_ATTR_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9:._-]{0,63}$/;
const REFUSED_ATTR_NAMES = new Set(["action", "formaction", "ping", "srcdoc"]);

const VOID_HTML_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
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

/** HTML raw-text and RCDATA elements whose contents are literal text, never child elements. */
const RAW_TEXT_HTML_TAGS = new Set(["style", "script", "textarea", "title", "xmp"]);

/** Start tags that implicitly close an open `<p>` element in HTML5 tree construction. */
const P_CLOSING_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "details",
  "dialog",
  "div",
  "dl",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hgroup",
  "hr",
  "main",
  "menu",
  "nav",
  "ol",
  "p",
  "pre",
  "search",
  "section",
  "table",
  "ul",
]);
const P_TARGETS = new Set(["p"]);
const P_SCOPE_BARRIERS = new Set([
  "applet",
  "button",
  "caption",
  "html",
  "marquee",
  "math",
  "object",
  "svg",
  "table",
  "td",
  "template",
  "th",
]);
const LI_TARGETS = new Set(["li"]);
const LI_SCOPE_BARRIERS = new Set([
  "caption",
  "math",
  "menu",
  "ol",
  "svg",
  "table",
  "td",
  "template",
  "th",
  "ul",
]);
const DL_ITEM_TARGETS = new Set(["dd", "dt"]);
const DL_SCOPE_BARRIERS = new Set([
  "caption",
  "dl",
  "math",
  "svg",
  "table",
  "td",
  "template",
  "th",
]);
const OPTION_TARGETS = new Set(["option"]);
const OPTION_SCOPE_BARRIERS = new Set([
  "datalist",
  "math",
  "optgroup",
  "select",
  "svg",
  "template",
]);
const OPTION_OPTGROUP_TARGETS = new Set(["optgroup", "option"]);
const SELECT_SCOPE_BARRIERS = new Set(["math", "select", "svg", "template"]);
const RUBY_ITEM_TARGETS = new Set(["rb", "rp", "rt"]);
const RUBY_ITEM_BARRIERS = new Set(["math", "rtc", "ruby", "svg", "template"]);
const RUBY_ALL_TARGETS = new Set(["rb", "rp", "rt", "rtc"]);
const RUBY_GROUP_BARRIERS = new Set(["math", "ruby", "svg", "template"]);
const TABLE_CELL_TARGETS = new Set(["caption", "colgroup", "td", "th"]);
const TABLE_ROW_BARRIERS = new Set([
  "math",
  "svg",
  "table",
  "tbody",
  "template",
  "tfoot",
  "thead",
  "tr",
]);
const TABLE_ROW_TARGETS = new Set(["caption", "colgroup", "td", "th", "tr"]);
const TABLE_SECTION_BARRIERS = new Set([
  "math",
  "svg",
  "table",
  "tbody",
  "template",
  "tfoot",
  "thead",
]);
const TABLE_CHILD_TARGETS = new Set([
  "caption",
  "colgroup",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
]);
const TABLE_BARRIERS = new Set(["math", "svg", "table", "template"]);
const CAPTION_TARGETS = new Set(["caption"]);
const COL_BARRIERS = new Set(["colgroup", "math", "svg", "table", "template"]);

export interface DesignHtmlAttribute {
  readonly name: string;
  readonly value: string | null;
  /** Original raw attribute text from parsed HTML so untouched character references round-trip verbatim. */
  readonly rawValue?: string;
}

export type DesignHtmlNode =
  | {
      readonly kind: "element";
      readonly tag: string;
      readonly attributes: ReadonlyArray<DesignHtmlAttribute>;
      readonly selfClosing: boolean;
      readonly children: ReadonlyArray<DesignHtmlNode>;
    }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "comment"; readonly text: string };

export interface DesignLayerSummary {
  readonly id: string;
  readonly tag: string;
  readonly label: string;
  readonly depth: number;
  readonly parentId?: string;
  readonly hidden: boolean;
  /** Previous authored inline `display` value stashed in `data-octant-display` while hidden. */
  readonly savedDisplay?: string;
  /**
   * The layer's text as a row shows it, at most 64 characters with an
   * ellipsis: its own text where it has any, otherwise the text of the
   * layers inside it, each apart from the next.
   */
  readonly textPreview?: string;
  /** The same text in full, for the row's accessible name. */
  readonly readingText?: string;
  /**
   * Whether that text is the layer's own to show. False where it is only the
   * text of the layers inside, which show it themselves.
   */
  readonly showsText: boolean;
  /** What the design calls the layer, absent where it only has a made-up id. */
  readonly name?: string;
  /** Full HTML-decoded text content for inspector editing (never truncated like `textPreview`). */
  readonly textContent?: string;
  readonly childIds: ReadonlyArray<string>;
  readonly styles: Readonly<Record<string, string>>;
}

export type CanvasDesignLayerOp =
  | {
      readonly op: "insert-html";
      readonly parentId?: string;
      readonly beforeId?: string;
      readonly html: string;
    }
  | {
      readonly op: "set-text";
      readonly targetId: string;
      readonly text: string;
    }
  | {
      readonly op: "set-style";
      readonly targetId: string;
      readonly styles: Readonly<Record<string, string | null>>;
      /**
       * Writes the styles for screens up to this width instead of on the
       * layer itself: a rule in the frame's responsive stylesheet, which
       * beats the layer's own style while the frame is that narrow.
       */
      readonly media?: { readonly maxWidth: number };
    }
  | {
      readonly op: "set-attribute";
      readonly targetId: string;
      readonly attributes: Readonly<Record<string, string | null>>;
    }
  | {
      readonly op: "duplicate";
      readonly targetId: string;
      readonly count?: number;
    }
  | {
      readonly op: "delete";
      readonly targetId: string;
    }
  | {
      readonly op: "reorder";
      readonly targetId: string;
      readonly parentId?: string;
      readonly beforeId?: string;
    }
  | {
      /**
       * Makes a layer open another frame when clicked, with a fragment link:
       * the layer's own `href` when it is a link, or a link around it that
       * takes no room of its own. `null` removes the link.
       */
      readonly op: "link";
      readonly targetId: string;
      readonly frameId: string | null;
      /**
       * How Play moves to that frame: `fade` or `push`, or `null` for a cut.
       * Absent leaves the link's motion as it is.
       */
      readonly transition?: CanvasFlowTransition | null;
    };

export type ApplyDesignFrameLayerOpsOutcome =
  | {
      readonly ok: true;
      readonly frame: CanvasDesignFrame;
      readonly createdIds: ReadonlyArray<string>;
      readonly duplicatedIdMap: Readonly<Record<string, string>>;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export interface CuratedDesignFontPreset {
  readonly family: string;
  readonly category: "sans" | "serif" | "display" | "mono";
  readonly source: "bundled" | "google-font";
}

export const BUNDLED_DESIGN_FONTS: ReadonlyArray<CuratedDesignFontPreset> = [
  { family: "Geist Variable", category: "sans", source: "bundled" },
  { family: "Geist Mono Variable", category: "mono", source: "bundled" },
  { family: "Fraunces", category: "serif", source: "bundled" },
  { family: "Plus Jakarta Sans", category: "sans", source: "bundled" },
];

const BUNDLED_DESIGN_FONT_MATCHERS: ReadonlyArray<{
  readonly family: string;
  readonly lower: string;
}> = [
  ...BUNDLED_DESIGN_FONTS.map((font) => ({
    family: font.family,
    lower: font.family.toLowerCase(),
  })),
  { family: "Fraunces Variable", lower: "fraunces variable" },
  { family: "Plus Jakarta Sans Variable", lower: "plus jakarta sans variable" },
  // The plain names a look's brand uses for the Geist faces.
  { family: "Geist", lower: "geist" },
  { family: "Geist Mono", lower: "geist mono" },
];

function haystackMentionsFontFamily(haystack: string, familyLower: string): boolean {
  // A longer bundled name that starts with this one (`fraunces variable`,
  // `geist mono`) is matched by its own entry, not as this one.
  const longer = BUNDLED_DESIGN_FONT_MATCHERS.filter(
    (candidate) => candidate.lower !== familyLower && candidate.lower.startsWith(`${familyLower} `),
  ).map((candidate) => candidate.lower);
  let idx = haystack.indexOf(familyLower);
  while (idx !== -1) {
    const before = idx === 0 ? "" : haystack.charAt(idx - 1);
    const after = haystack.charAt(idx + familyLower.length);
    const beforeBoundary = before === "" || !/[a-z0-9-]/.test(before);
    const afterBoundary = after === "" || !/[a-z0-9-]/.test(after);
    const partOfLonger = longer.some((name) => haystack.startsWith(name, idx));
    if (beforeBoundary && afterBoundary && !partOfLonger) {
      return true;
    }
    idx = haystack.indexOf(familyLower, idx + 1);
  }
  return false;
}

/**
 * Return the canonical names of Octant's offline bundled font families
 * referenced in a design's styles, frame markup, brand tokens, or workspace
 * theme so standalone exports and unthemed playback can embed those same faces.
 * A themed design is drawn in the theme it is given (a Canvas's look, say),
 * so the faces that theme's font roles name are referenced too.
 */
export function referencedBundledDesignFonts(block: {
  readonly styles?: string | undefined;
  readonly frames?: ReadonlyArray<{ readonly html: string }> | undefined;
  readonly brand?: Readonly<Record<string, string>> | undefined;
  readonly theme?: string | undefined;
  readonly size?: string | undefined;
  readonly frameTheme?:
    | { readonly tokens: ReadonlyArray<readonly [name: string, value: string]> }
    | undefined;
}): ReadonlyArray<string> {
  const haystacks: string[] = [];
  if (block.styles !== undefined && block.styles.length > 0) {
    haystacks.push(block.styles.toLowerCase());
  }
  for (const frame of block.frames ?? []) {
    if (frame.html.length > 0) haystacks.push(frame.html.toLowerCase());
  }
  if (block.brand !== undefined) {
    for (const value of Object.values(block.brand)) {
      if (value.length > 0) haystacks.push(value.toLowerCase());
    }
  }
  const matched: string[] = [];
  const seen = new Set<string>();
  const add = (family: string) => {
    const key = family.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    matched.push(family);
  };
  if (block.theme === "workspace" || (block.theme === undefined && block.size === "document")) {
    add("Geist Variable");
    add("Geist Mono Variable");
    for (const [name, value] of block.frameTheme?.tokens ?? []) {
      if (name.startsWith("--oct-font-") && value.length > 0) haystacks.push(value.toLowerCase());
    }
  }
  for (const candidate of BUNDLED_DESIGN_FONT_MATCHERS) {
    if (haystacks.some((text) => haystackMentionsFontFamily(text, candidate.lower))) {
      add(candidate.family);
    }
  }
  return matched;
}

export const CURATED_GOOGLE_FONTS: ReadonlyArray<CuratedDesignFontPreset> = [
  { family: "Inter", category: "sans", source: "google-font" },
  { family: "Instrument Serif", category: "serif", source: "google-font" },
  { family: "Newsreader", category: "serif", source: "google-font" },
  { family: "Playfair Display", category: "serif", source: "google-font" },
  { family: "DM Sans", category: "sans", source: "google-font" },
  { family: "Space Grotesk", category: "display", source: "google-font" },
  { family: "Bricolage Grotesque", category: "display", source: "google-font" },
  { family: "Syne", category: "display", source: "google-font" },
  { family: "Outfit", category: "sans", source: "google-font" },
  { family: "Manrope", category: "sans", source: "google-font" },
  { family: "Sora", category: "sans", source: "google-font" },
  { family: "Cormorant Garamond", category: "serif", source: "google-font" },
  { family: "Lora", category: "serif", source: "google-font" },
  { family: "Source Serif 4", category: "serif", source: "google-font" },
  { family: "JetBrains Mono", category: "mono", source: "google-font" },
  { family: "IBM Plex Mono", category: "mono", source: "google-font" },
  { family: "IBM Plex Sans", category: "sans", source: "google-font" },
  { family: "Work Sans", category: "sans", source: "google-font" },
  { family: "Rubik", category: "sans", source: "google-font" },
  { family: "Archivo", category: "display", source: "google-font" },
];

/**
 * Verify a byte buffer starts with the WOFF2 signature (`wOF2`) and meets the
 * 44-byte WOFF2 header minimum.
 */
export function sniffWoff2FontBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 44 &&
    bytes[0] === 0x77 &&
    bytes[1] === 0x4f &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x32
  );
}

/**
 * Normalize and validate a Google Font family name for host-side catalog
 * downloads. Rejects control characters, URL delimiters, and CSS injection.
 */
export function normalizeGoogleFontFamily(raw: string): string | undefined {
  const normalized = raw.trim().replace(/\s+/g, " ");
  if (!/^[A-Za-z0-9][A-Za-z0-9 -]{0,79}$/.test(normalized)) return undefined;
  return normalized;
}

/** Standard HTML named character references decoded before editing text or attributes. */
const HTML_NAMED_ENTITIES: Readonly<Record<string, string>> = {
  // Core XML/HTML & whitespace
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  ensp: "\u2002",
  emsp: "\u2003",
  thinsp: "\u2009",
  zwnj: "\u200c",
  zwj: "\u200d",
  lrm: "\u200e",
  rlm: "\u200f",
  shy: "\u00ad",
  // Punctuation, quotes, dashes, and common typography
  ndash: "\u2013",
  mdash: "\u2014",
  lsquo: "\u2018",
  rsquo: "\u2019",
  sbquo: "\u201a",
  ldquo: "\u201c",
  rdquo: "\u201d",
  bdquo: "\u201e",
  laquo: "\u00ab",
  raquo: "\u00bb",
  lsaquo: "\u2039",
  rsaquo: "\u203a",
  hellip: "\u2026",
  bull: "\u2022",
  middot: "\u00b7",
  dagger: "\u2020",
  Dagger: "\u2021",
  permil: "\u2030",
  prime: "\u2032",
  Prime: "\u2033",
  oline: "\u203e",
  frasl: "\u2044",
  iexcl: "\u00a1",
  iquest: "\u00bf",
  sect: "\u00a7",
  para: "\u00b6",
  brvbar: "\u00a6",
  uml: "\u00a8",
  macr: "\u00af",
  acute: "\u00b4",
  cedil: "\u00b8",
  circ: "\u02c6",
  tilde: "\u02dc",
  // Legal, currency, units, and UI symbols
  copy: "\u00a9",
  reg: "\u00ae",
  trade: "\u2122",
  cent: "\u00a2",
  pound: "\u00a3",
  curren: "\u00a4",
  yen: "\u00a5",
  euro: "\u20ac",
  deg: "\u00b0",
  plusmn: "\u00b1",
  sup1: "\u00b9",
  sup2: "\u00b2",
  sup3: "\u00b3",
  ordf: "\u00aa",
  ordm: "\u00ba",
  frac14: "\u00bc",
  frac12: "\u00bd",
  frac34: "\u00be",
  micro: "\u00b5",
  times: "\u00d7",
  divide: "\u00f7",
  not: "\u00ac",
  check: "\u2713",
  checkmark: "\u2713",
  cross: "\u2717",
  star: "\u2606",
  starf: "\u2605",
  spades: "\u2660",
  clubs: "\u2663",
  hearts: "\u2665",
  diams: "\u2666",
  loz: "\u25ca",
  // Arrows
  larr: "\u2190",
  uarr: "\u2191",
  rarr: "\u2192",
  darr: "\u2193",
  harr: "\u2194",
  crarr: "\u21b5",
  lArr: "\u21d0",
  uArr: "\u21d1",
  rArr: "\u21d2",
  dArr: "\u21d3",
  hArr: "\u21d4",
  // Math & technical
  minus: "\u2212",
  lowast: "\u2217",
  radic: "\u221a",
  prop: "\u221d",
  infin: "\u221e",
  ang: "\u2220",
  and: "\u2227",
  or: "\u2228",
  cap: "\u2229",
  cup: "\u222a",
  int: "\u222b",
  there4: "\u2234",
  sim: "\u223c",
  cong: "\u2245",
  asymp: "\u2248",
  ne: "\u2260",
  equiv: "\u2261",
  le: "\u2264",
  ge: "\u2265",
  sub: "\u2282",
  sup: "\u2283",
  nsub: "\u2284",
  sube: "\u2286",
  supe: "\u2287",
  oplus: "\u2295",
  otimes: "\u2297",
  perp: "\u22a5",
  sdot: "\u22c5",
  forall: "\u2200",
  part: "\u2202",
  exist: "\u2203",
  empty: "\u2205",
  nabla: "\u2207",
  isin: "\u2208",
  notin: "\u2209",
  ni: "\u220b",
  prod: "\u220f",
  sum: "\u2211",
  lceil: "\u2308",
  rceil: "\u2309",
  lfloor: "\u230a",
  rfloor: "\u230b",
  lang: "\u2329",
  rang: "\u232a",
  fnof: "\u0192",
  weierp: "\u2118",
  image: "\u2111",
  real: "\u211c",
  alefsym: "\u2135",
  // Latin-1 & extended Latin
  Agrave: "\u00c0",
  Aacute: "\u00c1",
  Acirc: "\u00c2",
  Atilde: "\u00c3",
  Auml: "\u00c4",
  Aring: "\u00c5",
  AElig: "\u00c6",
  Ccedil: "\u00c7",
  Egrave: "\u00c8",
  Eacute: "\u00c9",
  Ecirc: "\u00ca",
  Euml: "\u00cb",
  Igrave: "\u00cc",
  Iacute: "\u00cd",
  Icirc: "\u00ce",
  Iuml: "\u00cf",
  ETH: "\u00d0",
  Ntilde: "\u00d1",
  Ograve: "\u00d2",
  Oacute: "\u00d3",
  Ocirc: "\u00d4",
  Otilde: "\u00d5",
  Ouml: "\u00d6",
  Oslash: "\u00d8",
  Ugrave: "\u00d9",
  Uacute: "\u00da",
  Ucirc: "\u00db",
  Uuml: "\u00dc",
  Yacute: "\u00dd",
  THORN: "\u00de",
  szlig: "\u00df",
  agrave: "\u00e0",
  aacute: "\u00e1",
  acirc: "\u00e2",
  atilde: "\u00e3",
  auml: "\u00e4",
  aring: "\u00e5",
  aelig: "\u00e6",
  ccedil: "\u00e7",
  egrave: "\u00e8",
  eacute: "\u00e9",
  ecirc: "\u00ea",
  euml: "\u00eb",
  igrave: "\u00ec",
  iacute: "\u00ed",
  icirc: "\u00ee",
  iuml: "\u00ef",
  eth: "\u00f0",
  ntilde: "\u00f1",
  ograve: "\u00f2",
  oacute: "\u00f3",
  ocirc: "\u00f4",
  otilde: "\u00f5",
  ouml: "\u00f6",
  oslash: "\u00f8",
  ugrave: "\u00f9",
  uacute: "\u00fa",
  ucirc: "\u00fb",
  uuml: "\u00fc",
  yacute: "\u00fd",
  thorn: "\u00fe",
  yuml: "\u00ff",
  OElig: "\u0152",
  oelig: "\u0153",
  Scaron: "\u0160",
  scaron: "\u0161",
  Yuml: "\u0178",
  // Greek
  Alpha: "\u0391",
  Beta: "\u0392",
  Gamma: "\u0393",
  Delta: "\u0394",
  Epsilon: "\u0395",
  Zeta: "\u0396",
  Eta: "\u0397",
  Theta: "\u0398",
  Iota: "\u0399",
  Kappa: "\u039a",
  Lambda: "\u039b",
  Mu: "\u039c",
  Nu: "\u039d",
  Xi: "\u039e",
  Omicron: "\u039f",
  Pi: "\u03a0",
  Rho: "\u03a1",
  Sigma: "\u03a3",
  Tau: "\u03a4",
  Upsilon: "\u03a5",
  Phi: "\u03a6",
  Chi: "\u03a7",
  Psi: "\u03a8",
  Omega: "\u03a9",
  alpha: "\u03b1",
  beta: "\u03b2",
  gamma: "\u03b3",
  delta: "\u03b4",
  epsilon: "\u03b5",
  zeta: "\u03b6",
  eta: "\u03b7",
  theta: "\u03b8",
  iota: "\u03b9",
  kappa: "\u03ba",
  lambda: "\u03bb",
  mu: "\u03bc",
  nu: "\u03bd",
  xi: "\u03be",
  omicron: "\u03bf",
  pi: "\u03c0",
  rho: "\u03c1",
  sigmaf: "\u03c2",
  sigma: "\u03c3",
  tau: "\u03c4",
  upsilon: "\u03c5",
  phi: "\u03c6",
  chi: "\u03c7",
  psi: "\u03c8",
  omega: "\u03c9",
  thetasym: "\u03d1",
  upsih: "\u03d2",
  piv: "\u03d6",
};

function unescapeHtmlEntities(text: string): string {
  return text.replace(
    /&(?:#[xX]([0-9a-fA-F]+)|#([0-9]+)|([A-Za-z][A-Za-z0-9]{1,31}));/g,
    (match, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
      if (hex !== undefined) {
        const code = Number.parseInt(hex, 16);
        return Number.isFinite(code) &&
          code > 0 &&
          code <= 0x10ffff &&
          (code < 0xd800 || code > 0xdfff)
          ? String.fromCodePoint(code)
          : match;
      }
      if (dec !== undefined) {
        const code = Number.parseInt(dec, 10);
        return Number.isFinite(code) &&
          code > 0 &&
          code <= 0x10ffff &&
          (code < 0xd800 || code > 0xdfff)
          ? String.fromCodePoint(code)
          : match;
      }
      if (named !== undefined && Object.hasOwn(HTML_NAMED_ENTITIES, named)) {
        return HTML_NAMED_ENTITIES[named] ?? match;
      }
      return match;
    },
  );
}

function unescapeAttrValue(raw: string): string {
  return unescapeHtmlEntities(raw);
}

function escapeAttrValue(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeTextNode(raw: string): string {
  return raw.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function parseAttributes(raw: string): ReadonlyArray<DesignHtmlAttribute> {
  const attrs: DesignHtmlAttribute[] = [];
  let i = 0;
  const len = raw.length;
  while (i < len) {
    while (i < len && /\s/.test(raw.charAt(i))) i += 1;
    if (i >= len) break;
    if (raw.charAt(i) === "/") {
      i += 1;
      continue;
    }
    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(raw.charAt(i))) i += 1;
    const name = raw.slice(nameStart, i);
    if (name.length === 0) {
      i += 1;
      continue;
    }
    while (i < len && /\s/.test(raw.charAt(i))) i += 1;
    if (raw.charAt(i) !== "=") {
      attrs.push({ name, value: null });
      continue;
    }
    i += 1; // skip '='
    while (i < len && /\s/.test(raw.charAt(i))) i += 1;
    const quote = raw.charAt(i);
    if (quote === '"' || quote === "'") {
      i += 1;
      const valStart = i;
      while (i < len && raw.charAt(i) !== quote) i += 1;
      const rawValue = raw.slice(valStart, i);
      const value = unescapeAttrValue(rawValue);
      if (i < len) i += 1;
      attrs.push({ name, value, rawValue });
    } else {
      const valStart = i;
      while (i < len && !/[\s>]/.test(raw.charAt(i))) i += 1;
      const rawValue = raw.slice(valStart, i);
      attrs.push({ name, value: unescapeAttrValue(rawValue), rawValue });
    }
  }
  return attrs;
}

function findTagEnd(html: string, start: number): number {
  let quote: '"' | "'" | undefined;
  for (let i = start; i < html.length; i += 1) {
    const ch = html.charAt(i);
    if (quote !== undefined) {
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

interface MutableElement {
  readonly kind: "element";
  readonly tag: string;
  attributes: DesignHtmlAttribute[];
  readonly selfClosing: boolean;
  children: Array<
    | MutableElement
    | { readonly kind: "text"; text: string }
    | { readonly kind: "comment"; readonly text: string }
  >;
}

type MutableNode =
  | MutableElement
  | { readonly kind: "text"; text: string }
  | { readonly kind: "comment"; readonly text: string };

function popImplicitScope(
  stack: MutableElement[],
  targets: ReadonlySet<string>,
  barriers: ReadonlySet<string>,
  deepest: boolean,
): void {
  let matchIdx = -1;
  for (let idx = stack.length - 1; idx >= 0; idx -= 1) {
    const tag = stack[idx]?.tag.toLowerCase();
    if (tag === undefined) break;
    if (targets.has(tag)) {
      matchIdx = idx;
      if (!deepest) break;
    } else if (barriers.has(tag)) {
      break;
    }
  }
  if (matchIdx !== -1) {
    stack.length = matchIdx;
  }
}

function closeImplicitlyEndedTags(stack: MutableElement[], lowerTag: string): void {
  if (stack.length === 0) return;
  for (const open of stack) {
    const openLower = open.tag.toLowerCase();
    if (openLower === "svg" || openLower === "math") return;
  }
  if (P_CLOSING_TAGS.has(lowerTag)) {
    popImplicitScope(stack, P_TARGETS, P_SCOPE_BARRIERS, false);
  }
  if (lowerTag === "li") {
    popImplicitScope(stack, LI_TARGETS, LI_SCOPE_BARRIERS, false);
  } else if (lowerTag === "dt" || lowerTag === "dd") {
    popImplicitScope(stack, DL_ITEM_TARGETS, DL_SCOPE_BARRIERS, false);
  } else if (lowerTag === "option") {
    popImplicitScope(stack, OPTION_TARGETS, OPTION_SCOPE_BARRIERS, false);
  } else if (lowerTag === "optgroup" || lowerTag === "hr") {
    popImplicitScope(stack, OPTION_OPTGROUP_TARGETS, SELECT_SCOPE_BARRIERS, true);
  } else if (lowerTag === "rt" || lowerTag === "rp") {
    popImplicitScope(stack, RUBY_ITEM_TARGETS, RUBY_ITEM_BARRIERS, false);
  } else if (lowerTag === "rb" || lowerTag === "rtc") {
    popImplicitScope(stack, RUBY_ALL_TARGETS, RUBY_GROUP_BARRIERS, true);
  } else if (lowerTag === "td" || lowerTag === "th") {
    popImplicitScope(stack, TABLE_CELL_TARGETS, TABLE_ROW_BARRIERS, true);
  } else if (lowerTag === "tr") {
    popImplicitScope(stack, TABLE_ROW_TARGETS, TABLE_SECTION_BARRIERS, true);
  } else if (
    lowerTag === "thead" ||
    lowerTag === "tbody" ||
    lowerTag === "tfoot" ||
    lowerTag === "caption" ||
    lowerTag === "colgroup"
  ) {
    popImplicitScope(stack, TABLE_CHILD_TARGETS, TABLE_BARRIERS, true);
  } else if (lowerTag === "col") {
    popImplicitScope(stack, CAPTION_TARGETS, COL_BARRIERS, false);
  }
}

/**
 * Parse a design frame's HTML/SVG fragment into a deterministic element tree
 * suitable for layer inspection and targeted edits.
 */
export function parseDesignHtmlTree(html: string): ReadonlyArray<DesignHtmlNode> {
  const rootChildren: MutableNode[] = [];
  const stack: MutableElement[] = [];
  const currentList = (): MutableNode[] => {
    const top = stack.at(-1);
    return top === undefined ? rootChildren : top.children;
  };
  const pushText = (text: string) => {
    if (text.length === 0) return;
    const list = currentList();
    const prev = list.at(-1);
    if (prev?.kind === "text") {
      prev.text += text;
    } else {
      list.push({ kind: "text", text });
    }
  };

  let cursor = 0;
  const len = html.length;
  while (cursor < len) {
    const nextLt = html.indexOf("<", cursor);
    if (nextLt === -1) {
      pushText(html.slice(cursor));
      break;
    }
    if (nextLt > cursor) {
      pushText(html.slice(cursor, nextLt));
    }
    if (html.startsWith("<!--", nextLt)) {
      const commentEnd = html.indexOf("-->", nextLt + 4);
      if (commentEnd === -1) {
        currentList().push({ kind: "comment", text: html.slice(nextLt + 4) });
        break;
      }
      currentList().push({ kind: "comment", text: html.slice(nextLt + 4, commentEnd) });
      cursor = commentEnd + 3;
      continue;
    }
    if (html.startsWith("</", nextLt)) {
      if (!/^[A-Za-z]/.test(html.charAt(nextLt + 2))) {
        pushText("<");
        cursor = nextLt + 1;
        continue;
      }
      const closeEnd = html.indexOf(">", nextLt + 2);
      if (closeEnd === -1) {
        pushText(html.slice(nextLt));
        break;
      }
      const closeTag = html
        .slice(nextLt + 2, closeEnd)
        .trim()
        .toLowerCase();
      for (let idx = stack.length - 1; idx >= 0; idx -= 1) {
        if (stack[idx]?.tag.toLowerCase() === closeTag) {
          stack.length = idx;
          break;
        }
      }
      cursor = closeEnd + 1;
      continue;
    }
    // HTML5 tag open state requires an ASCII alpha immediately after `<`;
    // otherwise `<` is literal text (e.g. `x < y and y > z` or `a < 5<span>`).
    if (!/^[A-Za-z]/.test(html.charAt(nextLt + 1))) {
      pushText("<");
      cursor = nextLt + 1;
      continue;
    }
    const tagEnd = findTagEnd(html, nextLt + 1);
    if (tagEnd === -1) {
      pushText(html.slice(nextLt));
      break;
    }
    const rawInside = html.slice(nextLt + 1, tagEnd);
    const nameMatch = /^([A-Za-z][A-Za-z0-9:-]*)(?=[\s/]|$)/.exec(rawInside);
    if (nameMatch === null || nameMatch[1] === undefined) {
      pushText("<");
      cursor = nextLt + 1;
      continue;
    }
    const tag = nameMatch[1];
    const lowerTag = tag.toLowerCase();
    const trimmed = rawInside.trimEnd();
    const explicitSelfClosing = trimmed.endsWith("/");
    const attrSlice = trimmed.slice(
      tag.length,
      explicitSelfClosing ? trimmed.length - 1 : trimmed.length,
    );
    const selfClosing = explicitSelfClosing || VOID_HTML_TAGS.has(lowerTag);
    closeImplicitlyEndedTags(stack, lowerTag);
    const element: MutableElement = {
      kind: "element",
      tag,
      attributes: [...parseAttributes(attrSlice)],
      selfClosing,
      children: [],
    };
    currentList().push(element);
    cursor = tagEnd + 1;

    if (!selfClosing && RAW_TEXT_HTML_TAGS.has(lowerTag)) {
      const closeRe = new RegExp(`<\\/${lowerTag}\\s*>`, "i");
      const rest = html.slice(cursor);
      const closeMatch = closeRe.exec(rest);
      if (closeMatch === null) {
        if (rest.length > 0) element.children.push({ kind: "text", text: rest });
        break;
      }
      if (closeMatch.index > 0) {
        element.children.push({ kind: "text", text: rest.slice(0, closeMatch.index) });
      }
      cursor += closeMatch.index + closeMatch[0].length;
      continue;
    }

    if (!selfClosing) {
      stack.push(element);
    }
  }

  return rootChildren;
}

/** Serialize a parsed design HTML tree back into canonical HTML markup. */
export function serializeDesignHtmlTree(nodes: ReadonlyArray<DesignHtmlNode>): string {
  const parts: string[] = [];
  const visit = (node: DesignHtmlNode, rawParent: boolean) => {
    if (node.kind === "text") {
      parts.push(rawParent ? node.text : node.text);
      return;
    }
    if (node.kind === "comment") {
      parts.push(`<!--${node.text}-->`);
      return;
    }
    parts.push(`<${node.tag}`);
    for (const attr of node.attributes) {
      if (attr.value === null) {
        parts.push(` ${attr.name}`);
      } else if (attr.rawValue !== undefined) {
        const safeRaw = attr.rawValue
          .replaceAll('"', "&quot;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;");
        parts.push(` ${attr.name}="${safeRaw}"`);
      } else {
        parts.push(` ${attr.name}="${escapeAttrValue(attr.value)}"`);
      }
    }
    if (node.selfClosing) {
      parts.push(VOID_HTML_TAGS.has(node.tag.toLowerCase()) ? ">" : " />");
      return;
    }
    parts.push(">");
    const isRaw = node.tag.toLowerCase() === "style" || node.tag.toLowerCase() === "script";
    for (const child of node.children) {
      visit(child, isRaw);
    }
    parts.push(`</${node.tag}>`);
  };
  for (const node of nodes) visit(node, false);
  return parts.join("");
}

function normalizeCssPropertyName(raw: string): string {
  const trimmed = raw.trim();
  // CSS custom properties (`--brandColor`) are case-sensitive by spec.
  return trimmed.startsWith("--") ? trimmed : trimmed.toLowerCase();
}

const CSS_IMPORTANT_SUFFIX = /!\s*important$/i;

function isImportantCssValue(value: string): boolean {
  return CSS_IMPORTANT_SUFFIX.test(value.trim());
}

/**
 * Strip CSS comments outside quoted strings (including unterminated trailing
 * comments per CSS Syntax Level 3) so comments with `;` or `:` never split or
 * swallow adjacent inline declarations on re-serialization.
 */
function stripInlineCssComments(raw: string): string {
  if (!raw.includes("/*")) return raw;
  let out = "";
  let quote: '"' | "'" | undefined;
  let i = 0;
  const len = raw.length;
  while (i < len) {
    const ch = raw.charAt(i);
    if (quote !== undefined) {
      out += ch;
      if (ch === "\\" && i + 1 < len) {
        out += raw.charAt(i + 1);
        i += 2;
        continue;
      }
      if (ch === quote) quote = undefined;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && raw.charAt(i + 1) === "*") {
      const end = raw.indexOf("*/", i + 2);
      out += " ";
      if (end === -1) break;
      i = end + 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** Parse an inline CSS `style="..."` string into a normalized property map. */
export function parseInlineStyle(raw: string): Record<string, string> {
  const cleaned = stripInlineCssComments(raw);
  const result: Record<string, string> = {};
  let depth = 0;
  let quote: '"' | "'" | undefined;
  let start = 0;
  const pushDecl = (segment: string) => {
    const colon = segment.indexOf(":");
    if (colon === -1) return;
    const prop = normalizeCssPropertyName(segment.slice(0, colon));
    const val = segment.slice(colon + 1).trim();
    if (prop.length === 0 || val.length === 0) return;
    const existing = result[prop];
    if (existing !== undefined && isImportantCssValue(existing) && !isImportantCssValue(val)) {
      return;
    }
    // Re-insert so the winning declaration keeps its true position in cascade order.
    delete result[prop];
    result[prop] = val;
  };
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned.charAt(i);
    if (quote !== undefined) {
      if (ch === "\\" && i + 1 < cleaned.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(") {
      depth += 1;
    } else if (ch === ")" && depth > 0) {
      depth -= 1;
    } else if (ch === ";" && depth === 0) {
      pushDecl(cleaned.slice(start, i));
      start = i + 1;
    }
  }
  pushDecl(cleaned.slice(start));
  return result;
}

/** Serialize a CSS property map into an inline `style` attribute value. */
export function serializeInlineStyle(styles: Readonly<Record<string, string>>): string {
  return Object.entries(styles)
    .filter(([prop, val]) => prop.trim().length > 0 && val.trim().length > 0)
    .map(([prop, val]) => `${prop.trim()}: ${val.trim()}`)
    .join("; ");
}

function getAttr(
  element: DesignHtmlNode & { readonly kind: "element" },
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  const found = element.attributes.find((attr) => attr.name.toLowerCase() === lower);
  return found?.value ?? undefined;
}

function setAttr(
  attributes: ReadonlyArray<DesignHtmlAttribute>,
  name: string,
  value: string | null,
): DesignHtmlAttribute[] {
  const lower = name.toLowerCase();
  const next = attributes.filter((attr) => attr.name.toLowerCase() !== lower);
  if (value !== null) {
    next.push({ name, value });
  }
  return next;
}

function collectUsedIds(nodes: ReadonlyArray<DesignHtmlNode>, out: Set<string>): void {
  for (const node of nodes) {
    if (node.kind !== "element") continue;
    const id = getAttr(node, "data-octant-id");
    if (id !== undefined && id.length > 0) out.add(id);
    collectUsedIds(node.children, out);
  }
}

function countElements(nodes: ReadonlyArray<DesignHtmlNode>): number {
  let count = 0;
  for (const node of nodes) {
    if (node.kind !== "element") continue;
    count += 1 + countElements(node.children);
  }
  return count;
}

function nextUniqueId(used: Set<string>, prefix = "layer"): string {
  let n = used.size + 1;
  while (used.has(`${prefix}-${String(n)}`)) n += 1;
  const candidate = `${prefix}-${String(n)}`;
  used.add(candidate);
  return candidate;
}

function cloneWithFreshIds(
  node: DesignHtmlNode,
  used: Set<string>,
  idMap: Record<string, string>,
): DesignHtmlNode {
  if (node.kind !== "element") return node;
  const oldId = getAttr(node, "data-octant-id");
  const basePrefix = oldId === undefined ? node.tag.toLowerCase() : `${oldId}-copy`;
  const freshId = nextUniqueId(
    used,
    basePrefix.slice(0, 48).replace(/[^A-Za-z0-9_-]/g, "") || "layer",
  );
  if (oldId !== undefined) {
    idMap[oldId] = freshId;
  }
  const nextAttrs = setAttr(node.attributes, "data-octant-id", freshId);
  return {
    ...node,
    attributes: nextAttrs,
    children: node.children.map((child) => cloneWithFreshIds(child, used, idMap)),
  };
}

function reserveExplicitFragmentIds(
  nodes: ReadonlyArray<DesignHtmlNode>,
  used: Set<string>,
): string | undefined {
  for (const node of nodes) {
    if (node.kind !== "element") continue;
    const rawId = getAttr(node, "data-octant-id");
    if (rawId !== undefined) {
      const id = rawId.trim();
      if (id.length > 0) {
        if (used.has(id)) {
          return `layer id "${id}" already exists in this frame.`;
        }
        used.add(id);
      }
    }
    const childErr = reserveExplicitFragmentIds(node.children, used);
    if (childErr !== undefined) return childErr;
  }
  return undefined;
}

function releaseSubtreeIds(nodes: ReadonlyArray<DesignHtmlNode>, used: Set<string>): void {
  for (const node of nodes) {
    if (node.kind !== "element") continue;
    const rawId = getAttr(node, "data-octant-id");
    if (rawId !== undefined) {
      const id = rawId.trim();
      if (id.length > 0) used.delete(id);
    }
    releaseSubtreeIds(node.children, used);
  }
}

function findDuplicateLayerId(
  nodes: ReadonlyArray<DesignHtmlNode>,
  seen: Set<string> = new Set(),
): string | undefined {
  for (const node of nodes) {
    if (node.kind !== "element") continue;
    const lowerTag = node.tag.toLowerCase();
    if (lowerTag === "style" || lowerTag === "script") continue;
    const rawId = getAttr(node, "data-octant-id");
    if (rawId !== undefined) {
      const id = rawId.trim();
      if (id.length > 0) {
        if (seen.has(id)) return id;
        seen.add(id);
      }
    }
    const childDup = findDuplicateLayerId(node.children, seen);
    if (childDup !== undefined) return childDup;
  }
  return undefined;
}

function stampMissingIds(
  nodes: ReadonlyArray<DesignHtmlNode>,
  used: Set<string>,
  assigned: string[],
  insideSvg = false,
  seen?: Set<string>,
): ReadonlyArray<DesignHtmlNode> {
  return nodes.map((node) => {
    if (node.kind !== "element") return node;
    const lowerTag = node.tag.toLowerCase();
    if (lowerTag === "style" || lowerTag === "script") return node;
    const existing = getAttr(node, "data-octant-id");
    const trimmedExisting = existing?.trim() ?? "";
    let attributes = node.attributes;
    if (trimmedExisting.length > 0) {
      if (seen !== undefined) {
        if (seen.has(trimmedExisting)) {
          const basePrefix =
            trimmedExisting.slice(0, 48).replace(/[^A-Za-z0-9_-]/g, "") || lowerTag;
          const fresh = nextUniqueId(used, basePrefix);
          assigned.push(fresh);
          seen.add(fresh);
          attributes = setAttr(attributes, "data-octant-id", fresh);
        } else {
          seen.add(trimmedExisting);
        }
      }
    } else if (!insideSvg) {
      const fresh = nextUniqueId(used, lowerTag);
      assigned.push(fresh);
      seen?.add(fresh);
      attributes = setAttr(attributes, "data-octant-id", fresh);
    }
    const nextInsideSvg = insideSvg || lowerTag === "svg";
    return {
      ...node,
      attributes,
      children: stampMissingIds(node.children, used, assigned, nextInsideSvg, seen),
    };
  });
}

/**
 * Ensure every editable HTML element (and root `<svg>` element) in a static
 * design frame carries a stable unique `data-octant-id` attribute.
 */
export function ensureDesignLayerIds(html: string): {
  readonly html: string;
  readonly assignedIds: ReadonlyArray<string>;
} {
  const tree = parseDesignHtmlTree(html);
  const used = new Set<string>();
  collectUsedIds(tree, used);
  const assigned: string[] = [];
  const seen = new Set<string>();
  const stamped = stampMissingIds(tree, used, assigned, false, seen);
  return {
    html: serializeDesignHtmlTree(stamped),
    assignedIds: assigned,
  };
}

function extractRawText(node: DesignHtmlNode): string {
  if (node.kind === "text") return unescapeHtmlEntities(node.text);
  if (node.kind === "comment") return "";
  if (node.tag.toLowerCase() === "style" || node.tag.toLowerCase() === "script") return "";
  return node.children.map(extractRawText).join("");
}

const LAYER_PREVIEW_LENGTH = 64;

function textPieces(node: DesignHtmlNode): ReadonlyArray<string> {
  if (node.kind === "text") return [unescapeHtmlEntities(node.text)];
  if (node.kind === "comment") return [];
  if (node.tag.toLowerCase() === "style" || node.tag.toLowerCase() === "script") return [];
  return node.children.flatMap(textPieces);
}

/**
 * A layer's text as a person reads it in the Layers panel. A layer with text
 * of its own reads as its text, inline markup and all, as a heading or a
 * paragraph does; a layer that only holds others reads as their text, each
 * piece apart, so "Shared" and "Everyone edits one plan." do not run together.
 */
function layerReadingText(node: DesignHtmlNode & { readonly kind: "element" }): string {
  const ownText = node.children.some((child) => child.kind === "text" && child.text.trim() !== "");
  const text = ownText ? extractRawText(node) : textPieces(node).join(" ");
  return text.replace(/\s+/g, " ").trim();
}

/** Tags whose words are theirs even when an inline element wraps them. */
const TEXT_LAYER_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "span",
  "strong",
  "em",
  "small",
  "label",
  "figcaption",
  "summary",
  "button",
]);

/** A link shows its text too, unless it wraps a whole card of several. */
function layerShowsText(node: DesignHtmlNode & { readonly kind: "element" }): boolean {
  const tag = node.tag.toLowerCase();
  if (tag === "svg") return false;
  const pieces = textPieces(node).filter((piece) => piece.trim() !== "");
  if (pieces.length === 0) return false;
  if (node.children.some((child) => child.kind === "text" && child.text.trim() !== "")) return true;
  return TEXT_LAYER_TAGS.has(tag) || (tag === "a" && pieces.length === 1);
}

/** The name a design gives a layer, or its id read as words when a person or an agent chose it. */
function layerName(
  node: DesignHtmlNode & { readonly kind: "element" },
  id: string,
): string | undefined {
  for (const attribute of ["aria-label", "data-name", "alt"]) {
    const given = getAttr(node, attribute)?.trim();
    if (given !== undefined && given.length > 0) return unescapeHtmlEntities(given);
  }
  // "root", "div-3" and "f1" say nothing about what a layer is for.
  const made = id === "root" || /^-?\d*$/.test(id.replace(node.tag.toLowerCase(), ""));
  if (made || !/[a-z]{3}/i.test(id)) return undefined;
  const words = id.replace(/[-_.:]+/g, " ").trim();
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/**
 * Read the flat ordered layer hierarchy for a design frame so both the Design
 * Studio Layers panel and agent tools inspect the same layer tree.
 */
export function readDesignFrameLayers(html: string): ReadonlyArray<DesignLayerSummary> {
  const tree = parseDesignHtmlTree(html);
  const summaries: DesignLayerSummary[] = [];

  const visit = (
    nodes: ReadonlyArray<DesignHtmlNode>,
    depth: number,
    parentId: string | undefined,
    insideSvg: boolean,
  ): string[] => {
    const directIds: string[] = [];
    for (const node of nodes) {
      if (node.kind !== "element") continue;
      const lowerTag = node.tag.toLowerCase();
      if (lowerTag === "style" || lowerTag === "script") continue;
      const id = getAttr(node, "data-octant-id");
      const nextInsideSvg = insideSvg || lowerTag === "svg";
      if (id !== undefined && id.trim().length > 0) {
        const styleAttr = getAttr(node, "style") ?? "";
        const styles = parseInlineStyle(styleAttr);
        const hidden =
          /^none(?:\s*!\s*important)?$/i.test(styles["display"] ?? "") ||
          /^hidden(?:\s*!\s*important)?$/i.test(styles["visibility"] ?? "");
        const savedDisplay = getAttr(node, "data-octant-display")?.trim();
        const textContent = lowerTag === "svg" ? "" : extractRawText(node);
        const readingText = lowerTag === "svg" ? "" : layerReadingText(node);
        const textPreview =
          readingText.length === 0
            ? undefined
            : readingText.length <= LAYER_PREVIEW_LENGTH
              ? readingText
              : `${readingText.slice(0, LAYER_PREVIEW_LENGTH - 1).trimEnd()}…`;
        const name = layerName(node, id);
        const placeholderIndex = summaries.length;
        const label =
          textPreview !== undefined && textPreview.length <= 28
            ? textPreview
            : (getAttr(node, "aria-label") ?? getAttr(node, "data-name") ?? id);
        summaries.push({
          id,
          tag: lowerTag,
          label,
          depth,
          ...(parentId === undefined ? {} : { parentId }),
          hidden,
          ...(savedDisplay === undefined || savedDisplay.length === 0 ? {} : { savedDisplay }),
          ...(textPreview === undefined ? {} : { textPreview, readingText }),
          showsText: layerShowsText(node),
          ...(name === undefined ? {} : { name }),
          ...(textContent.length === 0 ? {} : { textContent }),
          childIds: [],
          styles,
        });
        const childIds =
          lowerTag === "svg" ? [] : visit(node.children, depth + 1, id, nextInsideSvg);
        const entry = summaries[placeholderIndex];
        if (entry !== undefined && childIds.length > 0) {
          summaries[placeholderIndex] = { ...entry, childIds };
        }
        directIds.push(id);
      } else if (!nextInsideSvg) {
        const nested = visit(node.children, depth, parentId, false);
        directIds.push(...nested);
      }
    }
    return directIds;
  };

  visit(tree, 0, undefined, false);
  return summaries;
}

function containsTargetId(node: DesignHtmlNode, targetId: string): boolean {
  if (node.kind !== "element") return false;
  if (getAttr(node, "data-octant-id") === targetId) return true;
  return node.children.some((child) => containsTargetId(child, targetId));
}

function findElementById(
  nodes: ReadonlyArray<DesignHtmlNode>,
  targetId: string,
): (DesignHtmlNode & { readonly kind: "element" }) | undefined {
  for (const node of nodes) {
    if (node.kind !== "element") continue;
    if (getAttr(node, "data-octant-id") === targetId) return node;
    const nested = findElementById(node.children, targetId);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

function mapElementById(
  nodes: ReadonlyArray<DesignHtmlNode>,
  targetId: string,
  transform: (
    element: DesignHtmlNode & { readonly kind: "element" },
  ) => DesignHtmlNode | ReadonlyArray<DesignHtmlNode> | null,
): { readonly nodes: ReadonlyArray<DesignHtmlNode>; readonly matched: boolean } {
  let matched = false;
  const out: DesignHtmlNode[] = [];
  for (const node of nodes) {
    if (node.kind !== "element") {
      out.push(node);
      continue;
    }
    if (getAttr(node, "data-octant-id") === targetId) {
      matched = true;
      const replacement = transform(node);
      if (replacement === null) continue;
      if ("kind" in replacement) {
        out.push(replacement);
      } else {
        out.push(...replacement);
      }
      continue;
    }
    const childResult = mapElementById(node.children, targetId, transform);
    if (childResult.matched) {
      matched = true;
      out.push({ ...node, children: childResult.nodes });
    } else {
      out.push(node);
    }
  }
  return { nodes: out, matched };
}

function insertIntoList(
  list: ReadonlyArray<DesignHtmlNode>,
  inserted: ReadonlyArray<DesignHtmlNode>,
  beforeId: string | undefined,
):
  | { readonly ok: true; readonly nodes: ReadonlyArray<DesignHtmlNode> }
  | { readonly ok: false; readonly message: string } {
  if (beforeId === undefined) {
    return { ok: true, nodes: [...list, ...inserted] };
  }
  const idx = list.findIndex(
    (node) => node.kind === "element" && getAttr(node, "data-octant-id") === beforeId,
  );
  if (idx === -1) {
    return { ok: false, message: `beforeId "${beforeId}" was not found in the target container.` };
  }
  return {
    ok: true,
    nodes: [...list.slice(0, idx), ...inserted, ...list.slice(idx)],
  };
}

const VALID_LAYER_OP_NAMES = [
  "insert-html",
  "set-text",
  "set-style",
  "set-attribute",
  "duplicate",
  "delete",
  "reorder",
  "link",
] as const;

function parseRequiredLayerIdField(
  record: Record<string, unknown>,
  field: string,
  opName: string,
):
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly message: string } {
  const value = record[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    return { ok: false, message: `${opName} requires a non-empty string ${field}.` };
  }
  return { ok: true, value };
}

function parseOptionalLayerIdField(
  record: Record<string, unknown>,
  field: string,
  opName: string,
):
  | { readonly ok: true; readonly value: string | undefined }
  | { readonly ok: false; readonly message: string } {
  const value = record[field];
  if (value === undefined) return { ok: true, value: undefined };
  if (typeof value !== "string" || value.trim().length === 0) {
    return { ok: false, message: `${opName} ${field} must be a non-empty string when given.` };
  }
  return { ok: true, value };
}

function parseNullableStringMap(
  raw: unknown,
  field: string,
  opName: string,
):
  | { readonly ok: true; readonly map: Readonly<Record<string, string | null>> }
  | { readonly ok: false; readonly message: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return {
      ok: false,
      message: `${opName} requires ${field} as an object of string or null values.`,
    };
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0) {
    return { ok: false, message: `${opName} ${field} must include at least one entry.` };
  }
  const map: Record<string, string | null> = {};
  for (const [key, value] of entries) {
    if (typeof value !== "string" && value !== null) {
      return {
        ok: false,
        message: `${opName} ${field}["${key}"] must be a string or null.`,
      };
    }
    map[key] = value;
  }
  return { ok: true, map };
}

function unknownLayerOpField(
  record: Record<string, unknown>,
  allowed: ReadonlyArray<string>,
  opName: string,
): string | undefined {
  const unknown = Object.keys(record).find((key) => !allowed.includes(key));
  return unknown === undefined ? undefined : `${opName} does not accept field "${unknown}".`;
}

/**
 * Validate and decode one untrusted layer operation before applying a batch so
 * unknown op names, unknown fields, and missing/mistyped fields fail atomically.
 */
export function parseDesignLayerOp(
  raw: unknown,
):
  | { readonly ok: true; readonly op: CanvasDesignLayerOp }
  | { readonly ok: false; readonly message: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, message: "Layer operation must be an object." };
  }
  const record = raw as Record<string, unknown>;
  const opName = record["op"];
  if (typeof opName !== "string") {
    return {
      ok: false,
      message: `Layer operation requires string op (${VALID_LAYER_OP_NAMES.join(", ")}).`,
    };
  }

  switch (opName) {
    case "insert-html": {
      const extra = unknownLayerOpField(record, ["op", "parentId", "beforeId", "html"], opName);
      if (extra !== undefined) return { ok: false, message: extra };
      const parentId = parseOptionalLayerIdField(record, "parentId", opName);
      if (!parentId.ok) return parentId;
      const beforeId = parseOptionalLayerIdField(record, "beforeId", opName);
      if (!beforeId.ok) return beforeId;
      const html = record["html"];
      if (typeof html !== "string") {
        return { ok: false, message: `${opName} requires html as a string.` };
      }
      return {
        ok: true,
        op: {
          op: "insert-html",
          ...(parentId.value === undefined ? {} : { parentId: parentId.value }),
          ...(beforeId.value === undefined ? {} : { beforeId: beforeId.value }),
          html,
        },
      };
    }
    case "set-text": {
      const extra = unknownLayerOpField(record, ["op", "targetId", "text"], opName);
      if (extra !== undefined) return { ok: false, message: extra };
      const targetId = parseRequiredLayerIdField(record, "targetId", opName);
      if (!targetId.ok) return targetId;
      const text = record["text"];
      if (typeof text !== "string") {
        return { ok: false, message: `${opName} requires text as a string.` };
      }
      return { ok: true, op: { op: "set-text", targetId: targetId.value, text } };
    }
    case "set-style": {
      const extra = unknownLayerOpField(record, ["op", "targetId", "styles", "media"], opName);
      if (extra !== undefined) return { ok: false, message: extra };
      const targetId = parseRequiredLayerIdField(record, "targetId", opName);
      if (!targetId.ok) return targetId;
      const styles = parseNullableStringMap(record["styles"], "styles", opName);
      if (!styles.ok) return styles;
      const media = parseLayerMedia(record["media"], opName);
      if (!media.ok) return media;
      return {
        ok: true,
        op: {
          op: "set-style",
          targetId: targetId.value,
          styles: styles.map,
          ...(media.value === undefined ? {} : { media: media.value }),
        },
      };
    }
    case "set-attribute": {
      const extra = unknownLayerOpField(record, ["op", "targetId", "attributes"], opName);
      if (extra !== undefined) return { ok: false, message: extra };
      const targetId = parseRequiredLayerIdField(record, "targetId", opName);
      if (!targetId.ok) return targetId;
      const attributes = parseNullableStringMap(record["attributes"], "attributes", opName);
      if (!attributes.ok) return attributes;
      return {
        ok: true,
        op: { op: "set-attribute", targetId: targetId.value, attributes: attributes.map },
      };
    }
    case "duplicate": {
      const extra = unknownLayerOpField(record, ["op", "targetId", "count"], opName);
      if (extra !== undefined) return { ok: false, message: extra };
      const targetId = parseRequiredLayerIdField(record, "targetId", opName);
      if (!targetId.ok) return targetId;
      const count = record["count"];
      if (
        count !== undefined &&
        (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 12)
      ) {
        return { ok: false, message: `${opName} count must be an integer between 1 and 12.` };
      }
      return {
        ok: true,
        op: {
          op: "duplicate",
          targetId: targetId.value,
          ...(count === undefined ? {} : { count }),
        },
      };
    }
    case "delete": {
      const extra = unknownLayerOpField(record, ["op", "targetId"], opName);
      if (extra !== undefined) return { ok: false, message: extra };
      const targetId = parseRequiredLayerIdField(record, "targetId", opName);
      if (!targetId.ok) return targetId;
      return { ok: true, op: { op: "delete", targetId: targetId.value } };
    }
    case "reorder": {
      const extra = unknownLayerOpField(record, ["op", "targetId", "parentId", "beforeId"], opName);
      if (extra !== undefined) return { ok: false, message: extra };
      const targetId = parseRequiredLayerIdField(record, "targetId", opName);
      if (!targetId.ok) return targetId;
      const parentId = parseOptionalLayerIdField(record, "parentId", opName);
      if (!parentId.ok) return parentId;
      const beforeId = parseOptionalLayerIdField(record, "beforeId", opName);
      if (!beforeId.ok) return beforeId;
      return {
        ok: true,
        op: {
          op: "reorder",
          targetId: targetId.value,
          ...(parentId.value === undefined ? {} : { parentId: parentId.value }),
          ...(beforeId.value === undefined ? {} : { beforeId: beforeId.value }),
        },
      };
    }
    case "link": {
      const extra = unknownLayerOpField(
        record,
        ["op", "targetId", "frameId", "transition"],
        opName,
      );
      if (extra !== undefined) return { ok: false, message: extra };
      const targetId = parseRequiredLayerIdField(record, "targetId", opName);
      if (!targetId.ok) return targetId;
      const frameId = record["frameId"];
      if (frameId !== null && (typeof frameId !== "string" || !LAYER_ID_PATTERN.test(frameId))) {
        return { ok: false, message: `${opName} requires frameId as a frame id or null.` };
      }
      const rawTransition = record["transition"];
      const transition =
        rawTransition === undefined || rawTransition === null
          ? rawTransition
          : designFrameTransitionOf(rawTransition);
      if (transition === undefined && rawTransition !== undefined) {
        return {
          ok: false,
          message: `${opName} requires transition as ${CANVAS_FLOW_TRANSITIONS.join(" or ")}, or null for a cut.`,
        };
      }
      if (frameId === null && typeof transition === "string") {
        return { ok: false, message: `${opName} moves to a frame; give frameId with transition.` };
      }
      return {
        ok: true,
        op: {
          op: "link",
          targetId: targetId.value,
          frameId,
          ...(transition === undefined ? {} : { transition }),
        },
      };
    }
    default:
      return {
        ok: false,
        message: `Unknown layer op "${opName}". Use one of: ${VALID_LAYER_OP_NAMES.join(", ")}.`,
      };
  }
}

/**
 * Apply an atomic batch of layer operations to one `CanvasDesignFrame`.
 * Every CSS value and resulting HTML document is re-checked against Octant's
 * design markup policy before returning.
 */
export function applyDesignFrameLayerOps(input: {
  readonly frame: CanvasDesignFrame;
  readonly ops: ReadonlyArray<CanvasDesignLayerOp>;
  readonly declaredAssets?: ReadonlySet<string>;
  readonly runsScript?: boolean;
}): ApplyDesignFrameLayerOpsOutcome {
  if (input.ops.length === 0) {
    return { ok: false, message: "At least one layer operation is required." };
  }
  if (input.ops.length > DESIGN_MAX_LAYER_OPS_PER_EDIT) {
    return {
      ok: false,
      message: `At most ${String(DESIGN_MAX_LAYER_OPS_PER_EDIT)} layer operations are allowed per frame edit.`,
    };
  }
  const validatedOps: CanvasDesignLayerOp[] = [];
  for (const [index, rawOp] of input.ops.entries()) {
    const parsed = parseDesignLayerOp(rawOp);
    if (!parsed.ok) {
      return {
        ok: false,
        message: `Layer operation ${String(index + 1)} invalid: ${parsed.message}`,
      };
    }
    validatedOps.push(parsed.op);
  }
  const declaredAssets = input.declaredAssets ?? new Set<string>();
  const runsScript = input.runsScript ?? false;

  let tree = parseDesignHtmlTree(input.frame.html);
  const duplicateId = findDuplicateLayerId(tree);
  if (duplicateId !== undefined) {
    return {
      ok: false,
      message: `Frame contains duplicate data-octant-id "${duplicateId}"; disambiguate duplicate IDs before applying targeted layer edits.`,
    };
  }
  const usedIds = new Set<string>();
  collectUsedIds(tree, usedIds);
  const createdIds: string[] = [];
  const duplicatedIdMap: Record<string, string> = {};

  for (const [index, op] of validatedOps.entries()) {
    const step = `Layer operation ${String(index + 1)} (${op.op})`;

    if (op.op === "insert-html") {
      const fragmentRefusal = canvasDesignMarkupRefusal(op.html, declaredAssets, runsScript);
      if (fragmentRefusal !== undefined) {
        return { ok: false, message: `${step} refused: ${fragmentRefusal}` };
      }
      const parsedFragment = parseDesignHtmlTree(op.html);
      if (parsedFragment.length === 0) {
        return { ok: false, message: `${step} has empty HTML.` };
      }
      const idCollision = reserveExplicitFragmentIds(parsedFragment, usedIds);
      if (idCollision !== undefined) {
        return { ok: false, message: `${step} refused: ${idCollision}` };
      }
      const newlyAssigned: string[] = [];
      const stampedFragment = stampMissingIds(parsedFragment, usedIds, newlyAssigned, false);
      for (const node of stampedFragment) {
        if (node.kind === "element") {
          const id = getAttr(node, "data-octant-id");
          if (id !== undefined && !createdIds.includes(id)) createdIds.push(id);
        }
      }
      if (op.parentId === undefined) {
        const res = insertIntoList(tree, stampedFragment, op.beforeId);
        if (!res.ok) return { ok: false, message: `${step} refused: ${res.message}` };
        tree = res.nodes;
      } else {
        let insertErr: string | undefined;
        const mapped = mapElementById(tree, op.parentId, (parent) => {
          if (parent.selfClosing || RAW_TEXT_HTML_TAGS.has(parent.tag.toLowerCase())) {
            insertErr = `Element "${op.parentId}" cannot hold child layers.`;
            return parent;
          }
          const res = insertIntoList(parent.children, stampedFragment, op.beforeId);
          if (!res.ok) {
            insertErr = res.message;
            return parent;
          }
          return { ...parent, children: res.nodes };
        });
        if (!mapped.matched) {
          return { ok: false, message: `${step} refused: parent "${op.parentId}" was not found.` };
        }
        if (insertErr !== undefined) {
          return { ok: false, message: `${step} refused: ${insertErr}` };
        }
        tree = mapped.nodes;
      }
      continue;
    }

    if (op.op === "set-text") {
      const mapped = mapElementById(tree, op.targetId, (el) => {
        releaseSubtreeIds(el.children, usedIds);
        return {
          ...el,
          children: op.text.length === 0 ? [] : [{ kind: "text", text: escapeTextNode(op.text) }],
        };
      });
      if (!mapped.matched) {
        return { ok: false, message: `${step} refused: layer "${op.targetId}" was not found.` };
      }
      tree = mapped.nodes;
      continue;
    }

    if (op.op === "set-style") {
      for (const [prop, value] of Object.entries(op.styles)) {
        if (!CSS_PROP_PATTERN.test(prop.trim())) {
          return { ok: false, message: `${step} refused: invalid CSS property "${prop}".` };
        }
        if (value !== null) {
          const cssRefusal = canvasDesignStylesheetRefusal(
            `.x { ${prop.trim()}: ${value}; }`,
            declaredAssets,
          );
          if (cssRefusal !== undefined) {
            return { ok: false, message: `${step} refused: ${cssRefusal}` };
          }
        }
      }
      if (op.media !== undefined) {
        const responsive = writeResponsiveStyles(tree, op.targetId, op.media.maxWidth, op.styles);
        if (!responsive.ok) return { ok: false, message: `${step} refused: ${responsive.message}` };
        tree = responsive.nodes;
        continue;
      }
      const mapped = mapElementById(tree, op.targetId, (el) => {
        const currentStyle = parseInlineStyle(getAttr(el, "style") ?? "");
        for (const [prop, value] of Object.entries(op.styles)) {
          const key = normalizeCssPropertyName(prop);
          delete currentStyle[key];
          if (value !== null && value.trim().length > 0) {
            currentStyle[key] = value.trim();
          }
        }
        const serialized = serializeInlineStyle(currentStyle);
        return {
          ...el,
          attributes: setAttr(el.attributes, "style", serialized.length === 0 ? null : serialized),
        };
      });
      if (!mapped.matched) {
        return { ok: false, message: `${step} refused: layer "${op.targetId}" was not found.` };
      }
      tree = mapped.nodes;
      continue;
    }

    if (op.op === "set-attribute") {
      let renamedId: string | undefined;
      let removedId = false;
      for (const [attrName, attrVal] of Object.entries(op.attributes)) {
        const lower = attrName.trim().toLowerCase();
        if (!SAFE_ATTR_NAME_PATTERN.test(attrName.trim())) {
          return { ok: false, message: `${step} refused: invalid attribute name "${attrName}".` };
        }
        if (REFUSED_ATTR_NAMES.has(lower) || (!runsScript && lower.startsWith("on"))) {
          return { ok: false, message: `${step} refused: attribute "${attrName}" is not allowed.` };
        }
        if (lower === "data-octant-id") {
          if (attrVal === null) {
            removedId = true;
          } else {
            const trimmedId = attrVal.trim();
            if (!LAYER_ID_PATTERN.test(trimmedId)) {
              return {
                ok: false,
                message: `${step} refused: invalid data-octant-id "${attrVal}".`,
              };
            }
            if (trimmedId !== op.targetId && usedIds.has(trimmedId)) {
              return {
                ok: false,
                message: `${step} refused: layer id "${trimmedId}" already exists in this frame.`,
              };
            }
            renamedId = trimmedId;
          }
        }
      }
      const mapped = mapElementById(tree, op.targetId, (el) => {
        let nextAttrs = el.attributes;
        for (const [attrName, attrVal] of Object.entries(op.attributes)) {
          const trimmedName = attrName.trim();
          const nextValue =
            trimmedName.toLowerCase() === "data-octant-id" && attrVal !== null
              ? attrVal.trim()
              : attrVal;
          nextAttrs = setAttr(nextAttrs, trimmedName, nextValue);
        }
        return { ...el, attributes: nextAttrs };
      });
      if (!mapped.matched) {
        return { ok: false, message: `${step} refused: layer "${op.targetId}" was not found.` };
      }
      if (renamedId !== undefined && renamedId !== op.targetId) {
        usedIds.delete(op.targetId);
        usedIds.add(renamedId);
      } else if (removedId) {
        usedIds.delete(op.targetId);
      }
      tree = mapped.nodes;
      continue;
    }

    if (op.op === "duplicate") {
      const count = Math.min(12, Math.max(1, Math.trunc(op.count ?? 1)));
      // Each copy's own ids, original to fresh, so its responsive rules follow it.
      const copiedIds: Array<Record<string, string>> = [];
      const mapped = mapElementById(tree, op.targetId, (el) => {
        const copies: DesignHtmlNode[] = [el];
        for (let c = 0; c < count; c += 1) {
          const ids: Record<string, string> = {};
          const clone = cloneWithFreshIds(el, usedIds, ids);
          Object.assign(duplicatedIdMap, ids);
          copiedIds.push(ids);
          if (clone.kind === "element") {
            const id = getAttr(clone, "data-octant-id");
            if (id !== undefined) createdIds.push(id);
          }
          copies.push(clone);
        }
        return copies;
      });
      if (!mapped.matched) {
        return { ok: false, message: `${step} refused: layer "${op.targetId}" was not found.` };
      }
      tree = copyResponsiveRules(mapped.nodes, copiedIds);
      continue;
    }

    if (op.op === "delete") {
      const mapped = mapElementById(tree, op.targetId, (el) => {
        releaseSubtreeIds([el], usedIds);
        return null;
      });
      if (!mapped.matched) {
        return { ok: false, message: `${step} refused: layer "${op.targetId}" was not found.` };
      }
      tree = mapped.nodes;
      continue;
    }

    if (op.op === "reorder") {
      const target = findElementById(tree, op.targetId);
      if (target === undefined) {
        return { ok: false, message: `${step} refused: layer "${op.targetId}" was not found.` };
      }
      if (op.parentId !== undefined && containsTargetId(target, op.parentId)) {
        return {
          ok: false,
          message: `${step} refused: cannot move "${op.targetId}" inside itself or its descendant "${op.parentId}".`,
        };
      }
      if (op.beforeId === op.targetId) continue;
      const removed = mapElementById(tree, op.targetId, () => null);
      if (op.parentId === undefined) {
        const inserted = insertIntoList(removed.nodes, [target], op.beforeId);
        if (!inserted.ok) return { ok: false, message: `${step} refused: ${inserted.message}` };
        tree = inserted.nodes;
      } else {
        let moveErr: string | undefined;
        const reinserted = mapElementById(removed.nodes, op.parentId, (parent) => {
          if (parent.selfClosing || RAW_TEXT_HTML_TAGS.has(parent.tag.toLowerCase())) {
            moveErr = `Element "${op.parentId}" cannot hold child layers.`;
            return parent;
          }
          const inserted = insertIntoList(parent.children, [target], op.beforeId);
          if (!inserted.ok) {
            moveErr = inserted.message;
            return parent;
          }
          return { ...parent, children: inserted.nodes };
        });
        if (!reinserted.matched) {
          return { ok: false, message: `${step} refused: parent "${op.parentId}" was not found.` };
        }
        if (moveErr !== undefined) {
          return { ok: false, message: `${step} refused: ${moveErr}` };
        }
        tree = reinserted.nodes;
      }
      continue;
    }

    if (op.op === "link") {
      const linked = linkLayerToFrame(
        tree,
        op.targetId,
        { frameId: op.frameId, transition: op.transition },
        usedIds,
        createdIds,
      );
      if (!linked.ok) return { ok: false, message: `${step} refused: ${linked.message}` };
      tree = linked.nodes;
      continue;
    }

    const unsupportedOp: never = op;
    return { ok: false, message: `Unsupported layer operation: ${String(unsupportedOp)}` };
  }

  if (countElements(tree) > DESIGN_MAX_ELEMENTS_PER_FRAME) {
    return {
      ok: false,
      message: `Frame exceeds the ${String(DESIGN_MAX_ELEMENTS_PER_FRAME)}-element limit.`,
    };
  }

  const nextHtml = serializeDesignHtmlTree(tree);
  if (nextHtml.length > CANVAS_MAX_DESIGN_MARKUP_LENGTH) {
    return {
      ok: false,
      message: `Frame markup exceeds ${String(CANVAS_MAX_DESIGN_MARKUP_LENGTH)} characters.`,
    };
  }
  const finalRefusal = canvasDesignMarkupRefusal(nextHtml, declaredAssets, runsScript);
  if (finalRefusal !== undefined) {
    return { ok: false, message: `Resulting frame refused: ${finalRefusal}` };
  }

  return {
    ok: true,
    frame: {
      ...input.frame,
      html: nextHtml,
    },
    createdIds,
    duplicatedIdMap,
  };
}

function parseLayerMedia(
  raw: unknown,
  opName: string,
):
  | { readonly ok: true; readonly value: { readonly maxWidth: number } | undefined }
  | { readonly ok: false; readonly message: string } {
  if (raw === undefined) return { ok: true, value: undefined };
  const maxWidth =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)["maxWidth"]
      : undefined;
  if (
    typeof maxWidth !== "number" ||
    !Number.isInteger(maxWidth) ||
    maxWidth < CANVAS_DESIGN_FRAME_MIN_WIDTH ||
    maxWidth > CANVAS_DESIGN_FRAME_MAX_WIDTH ||
    Object.keys(raw as Record<string, unknown>).some((key) => key !== "maxWidth")
  ) {
    return {
      ok: false,
      message: `${opName} media must be { maxWidth } with a whole number of pixels from ${String(CANVAS_DESIGN_FRAME_MIN_WIDTH)} to ${String(CANVAS_DESIGN_FRAME_MAX_WIDTH)}.`,
    };
  }
  return { ok: true, value: { maxWidth } };
}

/**
 * The attribute that marks the frame's responsive stylesheet: a `<style>`
 * element at the top of the frame that only these edits write, holding one
 * `@media (max-width)` block per width with one rule per layer.
 */
export const DESIGN_RESPONSIVE_STYLE_ATTRIBUTE = "data-octant-responsive";
/** The marker of a link Studio put around a layer that is not a link itself. */
export const DESIGN_FRAME_LINK_ATTRIBUTE = "data-octant-link";
/**
 * How a frame link moves to its frame when followed: one of the flow
 * transitions, on the link itself. Absent, or any other value, is a cut.
 */
export const DESIGN_FRAME_TRANSITION_ATTRIBUTE = "data-octant-transition";

/** A frame link's motion, when it names one Octant draws. */
export function designFrameTransitionOf(value: unknown): CanvasFlowTransition | undefined {
  return typeof value === "string" &&
    (CANVAS_FLOW_TRANSITIONS as ReadonlyArray<string>).includes(value)
    ? (value as CanvasFlowTransition)
    : undefined;
}

/** Styles that apply to one layer while its frame is at most `maxWidth` pixels wide. */
export interface DesignResponsiveRule {
  readonly maxWidth: number;
  readonly layerId: string;
  readonly styles: Readonly<Record<string, string>>;
}

const RESPONSIVE_MEDIA_BLOCK = /@media \(max-width: (\d+)px\) \{\n([\s\S]*?)\n\}/g;
const RESPONSIVE_RULE = /^\[data-octant-id="([A-Za-z0-9][A-Za-z0-9._:-]{0,127})"\] \{ (.*) \}$/;
// A declaration value is written into a stylesheet, so nothing in it may end
// the declaration, the rule, or the element, or start an at-rule or escape.
const RESPONSIVE_VALUE_REFUSED = /[{};<>@\\]|!\s*important/i;

function responsiveStyleElement(
  nodes: ReadonlyArray<DesignHtmlNode>,
): (DesignHtmlNode & { readonly kind: "element" }) | undefined {
  return nodes.find(
    (node): node is DesignHtmlNode & { readonly kind: "element" } =>
      node.kind === "element" &&
      node.tag.toLowerCase() === "style" &&
      getAttr(node, DESIGN_RESPONSIVE_STYLE_ATTRIBUTE) !== undefined,
  );
}

/** A raw-text element's text as written: a stylesheet is never entity-decoded. */
function rawElementText(element: DesignHtmlNode & { readonly kind: "element" }): string {
  return element.children.map((child) => (child.kind === "text" ? child.text : "")).join("");
}

function parseResponsiveRules(
  text: string,
): ReadonlyArray<DesignResponsiveRule> | { readonly unreadable: true } {
  const rules: DesignResponsiveRule[] = [];
  let consumed = "";
  for (const match of text.matchAll(RESPONSIVE_MEDIA_BLOCK)) {
    consumed += match[0];
    const maxWidth = Number(match[1]);
    for (const line of (match[2] ?? "").split("\n")) {
      const rule = RESPONSIVE_RULE.exec(line.trim());
      if (rule === null || rule[1] === undefined || rule[2] === undefined) {
        return { unreadable: true };
      }
      const styles: Record<string, string> = {};
      for (const [prop, value] of Object.entries(parseInlineStyle(rule[2]))) {
        styles[prop] = value.replace(CSS_IMPORTANT_SUFFIX, "").trim();
      }
      rules.push({ maxWidth, layerId: rule[1], styles });
    }
  }
  if (consumed.replace(/\s+/g, "") !== text.replace(/\s+/g, "")) return { unreadable: true };
  return rules;
}

function serializeResponsiveRules(rules: ReadonlyArray<DesignResponsiveRule>): string {
  const widths = [...new Set(rules.map((rule) => rule.maxWidth))].toSorted((a, b) => b - a);
  // Wider first, so the rule for the narrowest screen that matches comes last
  // and wins. Every declaration is important so it beats the layer's own style.
  return widths
    .map((width) => {
      const lines = rules
        .filter((rule) => rule.maxWidth === width)
        .toSorted((a, b) => a.layerId.localeCompare(b.layerId))
        .map(
          (rule) =>
            `[data-octant-id="${rule.layerId}"] { ${Object.entries(rule.styles)
              .map(([prop, value]) => `${prop}: ${value} !important;`)
              .join(" ")} }`,
        );
      return `@media (max-width: ${String(width)}px) {\n${lines.join("\n")}\n}`;
    })
    .join("\n");
}

/** The responsive rules a frame holds, for the Studio to show which widths a layer changes at. */
export function readDesignResponsiveRules(html: string): ReadonlyArray<DesignResponsiveRule> {
  const element = responsiveStyleElement(parseDesignHtmlTree(html));
  if (element === undefined) return [];
  const parsed = parseResponsiveRules(rawElementText(element));
  return "unreadable" in parsed ? [] : parsed;
}

function writeResponsiveStyles(
  tree: ReadonlyArray<DesignHtmlNode>,
  targetId: string,
  maxWidth: number,
  styles: Readonly<Record<string, string | null>>,
):
  | { readonly ok: true; readonly nodes: ReadonlyArray<DesignHtmlNode> }
  | { readonly ok: false; readonly message: string } {
  if (findElementById(tree, targetId) === undefined) {
    return { ok: false, message: `layer "${targetId}" was not found.` };
  }
  for (const value of Object.values(styles)) {
    if (value !== null && RESPONSIVE_VALUE_REFUSED.test(value)) {
      return {
        ok: false,
        message: `a value for one screen width may not hold {, }, ;, <, >, @, a backslash, or !important.`,
      };
    }
  }
  const existing = responsiveStyleElement(tree);
  const parsed = existing === undefined ? [] : parseResponsiveRules(rawElementText(existing));
  if ("unreadable" in parsed) {
    return {
      ok: false,
      message: `the frame's responsive stylesheet holds rules Studio did not write; edit it as markup.`,
    };
  }
  const current = parsed.find((rule) => rule.maxWidth === maxWidth && rule.layerId === targetId);
  const nextStyles: Record<string, string> = { ...current?.styles };
  for (const [prop, value] of Object.entries(styles)) {
    const key = normalizeCssPropertyName(prop);
    delete nextStyles[key];
    if (value !== null && value.trim().length > 0) nextStyles[key] = value.trim();
  }
  const others = parsed.filter((rule) => rule !== current);
  const rules =
    Object.keys(nextStyles).length === 0
      ? others
      : [...others, { maxWidth, layerId: targetId, styles: nextStyles }];
  const rest = tree.filter((node) => node !== existing);
  if (rules.length === 0) return { ok: true, nodes: rest };
  const element: DesignHtmlNode = {
    kind: "element",
    tag: "style",
    attributes: [{ name: DESIGN_RESPONSIVE_STYLE_ATTRIBUTE, value: "" }],
    selfClosing: false,
    children: [{ kind: "text", text: serializeResponsiveRules(rules) }],
  };
  return { ok: true, nodes: [element, ...rest] };
}

/**
 * The frame with each copied layer given its original's responsive rules. A
 * rule sits in the frame's own stylesheet, keyed by layer id, so a copy with
 * fresh ids would otherwise draw at every width as the original does only at
 * its widest. A stylesheet Studio did not write is left as it is.
 */
function copyResponsiveRules(
  tree: ReadonlyArray<DesignHtmlNode>,
  copies: ReadonlyArray<Readonly<Record<string, string>>>,
): ReadonlyArray<DesignHtmlNode> {
  const existing = responsiveStyleElement(tree);
  if (existing === undefined) return tree;
  const parsed = parseResponsiveRules(rawElementText(existing));
  if ("unreadable" in parsed) return tree;
  const added = copies.flatMap((ids) =>
    parsed.flatMap((rule) => {
      const layerId = Object.hasOwn(ids, rule.layerId) ? ids[rule.layerId] : undefined;
      return layerId === undefined ? [] : [{ ...rule, layerId }];
    }),
  );
  if (added.length === 0) return tree;
  const element: DesignHtmlNode = {
    ...existing,
    children: [{ kind: "text", text: serializeResponsiveRules([...parsed, ...added]) }],
  };
  return tree.map((node) => (node === existing ? element : node));
}

function findParentElement(
  nodes: ReadonlyArray<DesignHtmlNode>,
  targetId: string,
  parent?: DesignHtmlNode & { readonly kind: "element" },
): { readonly found: boolean; readonly parent?: DesignHtmlNode & { readonly kind: "element" } } {
  for (const node of nodes) {
    if (node.kind !== "element") continue;
    if (getAttr(node, "data-octant-id") === targetId) {
      return parent === undefined ? { found: true } : { found: true, parent };
    }
    const nested = findParentElement(node.children, targetId, node);
    if (nested.found) return nested;
  }
  return { found: false };
}

function containsTag(node: DesignHtmlNode, tag: string): boolean {
  if (node.kind !== "element") return false;
  return node.children.some(
    (child) =>
      child.kind === "element" && (child.tag.toLowerCase() === tag || containsTag(child, tag)),
  );
}

function hasAncestorTag(nodes: ReadonlyArray<DesignHtmlNode>, targetId: string, tag: string) {
  const visit = (list: ReadonlyArray<DesignHtmlNode>, inside: boolean): boolean | undefined => {
    for (const node of list) {
      if (node.kind !== "element") continue;
      if (getAttr(node, "data-octant-id") === targetId) return inside;
      const nested = visit(node.children, inside || node.tag.toLowerCase() === tag);
      if (nested !== undefined) return nested;
    }
    return undefined;
  };
  return visit(nodes, false) === true;
}

function linkLayerToFrame(
  tree: ReadonlyArray<DesignHtmlNode>,
  targetId: string,
  link: {
    readonly frameId: string | null;
    readonly transition: CanvasFlowTransition | null | undefined;
  },
  usedIds: Set<string>,
  createdIds: string[],
):
  | { readonly ok: true; readonly nodes: ReadonlyArray<DesignHtmlNode> }
  | { readonly ok: false; readonly message: string } {
  const { frameId, transition } = link;
  const target = findElementById(tree, targetId);
  if (target === undefined) return { ok: false, message: `layer "${targetId}" was not found.` };
  const href = frameId === null ? null : `#${frameId}`;
  // Removing a link takes its motion with it; otherwise the motion changes
  // only when the edit names one.
  const linked = (attributes: ReadonlyArray<DesignHtmlAttribute>) => {
    const withHref = setAttr(attributes, "href", href);
    if (frameId === null) return setAttr(withHref, DESIGN_FRAME_TRANSITION_ATTRIBUTE, null);
    return transition === undefined
      ? withHref
      : setAttr(withHref, DESIGN_FRAME_TRANSITION_ATTRIBUTE, transition);
  };
  if (target.tag.toLowerCase() === "a") {
    if (getAttr(target, DESIGN_FRAME_LINK_ATTRIBUTE) !== undefined && frameId === null) {
      return unwrapLink(tree, targetId, usedIds);
    }
    const mapped = mapElementById(tree, targetId, (el) => ({
      ...el,
      attributes: linked(el.attributes),
    }));
    return { ok: true, nodes: mapped.nodes };
  }
  const { parent } = findParentElement(tree, targetId);
  if (parent !== undefined && getAttr(parent, DESIGN_FRAME_LINK_ATTRIBUTE) !== undefined) {
    const wrapperId = getAttr(parent, "data-octant-id");
    if (wrapperId === undefined) return { ok: false, message: "the link around it has no id." };
    if (frameId === null) return unwrapLink(tree, wrapperId, usedIds);
    const mapped = mapElementById(tree, wrapperId, (el) => ({
      ...el,
      attributes: linked(el.attributes),
    }));
    return { ok: true, nodes: mapped.nodes };
  }
  if (frameId === null) return { ok: true, nodes: tree };
  if (hasAncestorTag(tree, targetId, "a") || containsTag(target, "a")) {
    return {
      ok: false,
      message: `layer "${targetId}" is inside a link or holds one; link that one instead.`,
    };
  }
  if (target.tag.toLowerCase() === "button" || hasAncestorTag(tree, targetId, "button")) {
    // A link inside a button, or a button inside a link, is not one control.
    return { ok: false, message: `a button cannot open a frame by a link; use a link instead.` };
  }
  const wrapperId = usedIds.has(`${targetId}-link`)
    ? nextUniqueId(usedIds, `${targetId}-link`)
    : `${targetId}-link`;
  usedIds.add(wrapperId);
  createdIds.push(wrapperId);
  const mapped = mapElementById(tree, targetId, (el) => ({
    kind: "element",
    tag: "a",
    attributes: [
      { name: "data-octant-id", value: wrapperId },
      { name: DESIGN_FRAME_LINK_ATTRIBUTE, value: "" },
      { name: "href", value: `#${frameId}` },
      ...(transition === undefined || transition === null
        ? []
        : [{ name: DESIGN_FRAME_TRANSITION_ATTRIBUTE, value: transition }]),
      { name: "style", value: "display:contents;color:inherit;text-decoration:none" },
    ],
    selfClosing: false,
    children: [el],
  }));
  return { ok: true, nodes: mapped.nodes };
}

function unwrapLink(
  tree: ReadonlyArray<DesignHtmlNode>,
  wrapperId: string,
  usedIds: Set<string>,
): { readonly ok: true; readonly nodes: ReadonlyArray<DesignHtmlNode> } {
  usedIds.delete(wrapperId);
  const mapped = mapElementById(tree, wrapperId, (el) => el.children);
  return { ok: true, nodes: mapped.nodes };
}

/** One layer that opens a frame: the layer a person linked, the frame it opens, and how. */
export interface DesignFrameLink {
  readonly layerId: string;
  readonly frameId: string;
  /** How Play moves to the frame; absent is a cut. */
  readonly transition?: CanvasFlowTransition;
}

/**
 * The fragment links a frame holds, by the layer a person linked: a link
 * Studio put around a layer names the layer inside it.
 */
export function readDesignFrameLinks(html: string): ReadonlyArray<DesignFrameLink> {
  const links: DesignFrameLink[] = [];
  const visit = (nodes: ReadonlyArray<DesignHtmlNode>) => {
    for (const node of nodes) {
      if (node.kind !== "element") continue;
      const href = node.tag.toLowerCase() === "a" ? getAttr(node, "href") : undefined;
      if (href !== undefined && href.startsWith("#") && href.length > 1) {
        const wrapped =
          getAttr(node, DESIGN_FRAME_LINK_ATTRIBUTE) === undefined
            ? undefined
            : node.children.find(
                (child): child is DesignHtmlNode & { readonly kind: "element" } =>
                  child.kind === "element",
              );
        const layerId =
          (wrapped === undefined ? undefined : getAttr(wrapped, "data-octant-id")) ??
          getAttr(node, "data-octant-id");
        const transition = designFrameTransitionOf(
          getAttr(node, DESIGN_FRAME_TRANSITION_ATTRIBUTE),
        );
        if (layerId !== undefined) {
          links.push({
            layerId,
            frameId: href.slice(1),
            ...(transition === undefined ? {} : { transition }),
          });
        }
      }
      visit(node.children);
    }
  };
  visit(parseDesignHtmlTree(html));
  return links;
}
