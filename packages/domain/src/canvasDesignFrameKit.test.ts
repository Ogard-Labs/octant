import { describe, expect, it } from "vitest";
import { CANVAS_BRAND_SCHEMES } from "@octant/contracts/canvas";
import { CHART_SERIES_WARNING_DISTANCE, oklabDistance, readsAsAmber } from "@octant/theme";
import {
  DESIGN_FRAME_OPTIONAL_THEME_TOKENS,
  DESIGN_FRAME_THEME_TOKEN_SOURCES,
  DESIGN_FRAME_THEME_TOKENS,
  defaultWorkspaceFrameTheme,
  designBrandDeclarations,
  designBrandRoleValues,
  designBrandRoles,
  designBrandStyleTags,
  designBrandTokenRefusal,
  designDeclaredFamilies,
  designFontStackFamilies,
  renderWorkspaceThemeStyleTags,
  withDrawnDesignAssetAddresses,
} from "./canvasDesignFrameKit";

describe("brand declarations", () => {
  it.each(CANVAS_BRAND_SCHEMES)(
    "draws the %s fallback's series in no amber and apart from its warning tone",
    (scheme) => {
      // A brand that names no chart palette is drawn in these; amber means
      // something is held, so a series never reads as a warning.
      const roles = designBrandRoleValues({ "color-scheme": scheme });
      const warning = roles.get("--oct-warn") ?? "";
      for (let index = 1; index <= 6; index += 1) {
        const raw = roles.get(`--oct-series-${String(index)}`) ?? "";
        const color = raw === "var(--oct-accent)" ? (roles.get("--oct-accent") ?? "") : raw;
        expect(color, `--oct-series-${String(index)}`).toMatch(/^#[0-9a-f]{6}$/);
        expect(readsAsAmber(color), `--oct-series-${String(index)} ${color}`).toBe(false);
        expect(
          oklabDistance(color, warning),
          `--oct-series-${String(index)} ${color}`,
        ).toBeGreaterThanOrEqual(CHART_SERIES_WARNING_DISTANCE);
      }
    },
  );

  it("writes each brand token as a custom property and on the kit roles it names", () => {
    const css = designBrandDeclarations({
      "color-primary": "#0a7d5a",
      "font-heading": "georgia, serif",
      "radius-card": "14px",
    });
    expect(css).toContain("--brand-color-primary: #0a7d5a;");
    expect(css).toContain("--brand-font-heading: georgia, serif;");
    expect(css).toContain("--oct-accent: #0a7d5a;");
    expect(css).toContain("--oct-series-1: #0a7d5a;");
    expect(css).toContain("--oct-radius-md: 14px;");
    // The base value of a role the brand names is replaced, not repeated.
    expect(css.match(/--oct-accent:/g)).toHaveLength(1);
  });

  it("reads each renamed frame token from an app role, under the frame's own name", () => {
    for (const [name, source] of DESIGN_FRAME_THEME_TOKEN_SOURCES) {
      expect(DESIGN_FRAME_THEME_TOKENS).toContain(name);
      expect(source).toMatch(/^--octant-/);
    }
    expect(DESIGN_FRAME_THEME_TOKEN_SOURCES.get("--oct-warn-soft")).toBe(
      "--octant-warning-surface",
    );
  });

  it("gives every kit role a value even when the brand names none", () => {
    for (const brand of [{}, { "color-scheme": "dark" }]) {
      const css = designBrandDeclarations(brand);
      for (const token of DESIGN_FRAME_THEME_TOKENS) {
        if (DESIGN_FRAME_OPTIONAL_THEME_TOKENS.has(token)) continue;
        expect(css).toContain(`${token}:`);
      }
    }
  });

  it("draws a brand that names no scheme exactly as before looks", () => {
    const brand = {
      "color-primary": "#0a7d5a",
      "color-chart-1": "#ff0000",
      "font-heading": "georgia, serif",
    };
    const css = designBrandDeclarations(brand);
    expect(css).toContain("--oct-bg: #ffffff;");
    expect(css).toContain("--oct-series-1: #0a7d5a;");
    expect(css).not.toContain("--oct-font-heading");
    expect(designBrandStyleTags(brand)).toContain(":root { color-scheme: light;");
  });

  it("draws a look on its scheme's base with its heading face and chart colours", () => {
    const brand = {
      "color-scheme": "dark",
      "color-primary": "#7dd3fc",
      "color-chart-1": "#f97316",
      "color-chart-2": "#22d3ee",
      "color-text": "#fafafa",
      "font-heading": "Fraunces, serif",
    };
    const roles = designBrandRoles(brand);
    expect(roles.get("--oct-series-1")).toBe("#f97316");
    expect(roles.get("--oct-series-2")).toBe("#22d3ee");
    expect(roles.get("--oct-accent")).toBe("#7dd3fc");
    expect(roles.get("--oct-font-heading")).toBe("Fraunces, serif");
    expect(roles.get("--oct-fg-strong")).toBe("#fafafa");
    expect(roles.has("--brand-color-scheme")).toBe(false);
    const css = designBrandDeclarations(brand);
    expect(css).toContain("--oct-bg: #131316;");
    expect(css).toContain("--brand-color-scheme: dark;");
    expect(css.match(/--oct-series-1:/g)).toHaveLength(1);
    expect(designBrandStyleTags(brand)).toContain(":root { color-scheme: dark;");
    // A light look keeps the light base and still takes the look's roles.
    const light = designBrandDeclarations({ ...brand, "color-scheme": "light" });
    expect(light).toContain("--oct-bg: #ffffff;");
    expect(light).toContain("--oct-font-heading: Fraunces, serif;");
  });

  it("admits a scheme and the bundled faces, and refuses any other scheme", () => {
    expect(designBrandTokenRefusal("color-scheme", "dark")).toBeUndefined();
    expect(designBrandTokenRefusal("color-scheme", "Light")).toBeUndefined();
    // A colour this token held before looks is still admitted; it has no role.
    expect(designBrandTokenRefusal("color-scheme", "#ffffff")).toBeUndefined();
    expect(designBrandTokenRefusal("color-scheme", "dim")).toMatch(/light or dark/);
    for (const face of [
      "Fraunces, serif",
      "Plus Jakarta Sans, sans-serif",
      "Geist, system-ui, sans-serif",
      "Geist Mono, ui-monospace, monospace",
    ]) {
      expect(designBrandTokenRefusal("font-body", face)).toBeUndefined();
    }
    expect(designBrandTokenRefusal("font-body", "Comic Neue, sans-serif")).toMatch(/safe list/);
  });

  it("admits a face the brand's owner declares, quoted whole or bare, and nothing else", () => {
    const declared = designDeclaredFamilies([{ family: "Source Serif 4" }]);
    expect(
      designBrandTokenRefusal("font-heading", "'Source Serif 4', Georgia, serif", declared),
    ).toBeUndefined();
    expect(
      designBrandTokenRefusal("font-heading", '"source serif 4", serif', declared),
    ).toBeUndefined();
    // Without the declaration the same stack is outside the safe list.
    expect(designBrandTokenRefusal("font-heading", "'Source Serif 4', serif")).toMatch(
      /a face it declares/,
    );
    expect(designBrandTokenRefusal("font-heading", "'Source Serif 4, serif", declared)).toMatch(
      /quotes a family unevenly/,
    );
    expect(designFontStackFamilies("'Source Serif 4', Georgia , serif")).toEqual([
      "source serif 4",
      "georgia",
      "serif",
    ]);
    expect(designFontStackFamilies("Geist', serif")).toBeUndefined();
  });

  it("writes a declared face into the brand's roles only when it is declared", () => {
    const brand = { "color-scheme": "light", "font-heading": "'Source Serif 4', serif" };
    expect(designBrandStyleTags(brand)).not.toContain("Source Serif 4");
    const declared = designDeclaredFamilies([{ family: "Source Serif 4" }]);
    expect(designBrandStyleTags(brand, declared)).toContain(
      "--oct-font-heading: 'Source Serif 4', serif;",
    );
    expect(designBrandRoles(brand, declared).get("--oct-font-heading")).toBe(
      "'Source Serif 4', serif",
    );
  });

  it("leaves out a token that could end a declaration, load something, or is not a token", () => {
    const css = designBrandDeclarations({
      "color-primary": "red; } body { display: none",
      "color-secondary": "url(https://example.com/a.png)",
      "font-body": "Some Web Font",
      "radius-card": "10px",
      "x-evil": "#000000",
      "color-text }": "#000000",
    });
    expect(css).not.toContain("display");
    expect(css).not.toContain("url(");
    expect(css).not.toContain("Web Font");
    expect(css).not.toContain("x-evil");
    expect(css).not.toContain("}");
    expect(css).toContain("--brand-radius-card: 10px;");
  });
});

describe("drawn design asset references", () => {
  const drawn = (markup: string, language: "html" | "css") => {
    const ids: string[] = [];
    withDrawnDesignAssetAddresses(markup, language, (id) => {
      ids.push(id);
      return "data:,";
    });
    return ids;
  };

  it("skips references a browser would never draw because they sit in a comment", () => {
    expect(
      drawn(
        [
          '<!-- <img src="octant-asset:html-comment"> -->',
          "<div style=/*background:url(octant-asset:unquoted-style)*/color:red></div>",
          '<div style="color:red; /* background:url(octant-asset:quoted-style) */"></div>',
          "<style>/* .x { background: url(octant-asset:style-comment) } */</style>",
          '<script>/* el.src = "octant-asset:script-block" */ // <img src="octant-asset:script-line">\n</script>',
        ].join(""),
        "html",
      ),
    ).toEqual([]);
    expect(drawn("/* .x { background: url(octant-asset:old) } */", "css")).toEqual([]);
  });

  it("draws references after comment markers that are only text or strings", () => {
    expect(
      drawn(
        [
          '<p>Matches docs/*</p><img src="octant-asset:after-text">',
          "<style>/* opening marker: <!-- */ .hero { background: url(octant-asset:after-css-comment) }</style>",
          '<div class="hero" style="background:url(octant-asset:style-value)">Home</div>',
        ].join(""),
        "html",
      ),
    ).toEqual(["after-text", "after-css-comment", "style-value"]);
    expect(
      drawn(
        '.a::before { content: "/*"; } .b { background: url(octant-asset:after-string) }',
        "css",
      ),
    ).toEqual(["after-string"]);
    // A quote in a regular expression opens no string; every line terminator
    // and newline reference ends a line comment.
    expect(
      drawn(
        [
          `<button onclick="this.title = this.title.replace(/&quot;/g, ''); /* url(octant-asset:after-regex) */">C</button>`,
          `<button onclick="&#47;&#47; on click&#13;this.style.backgroundImage = 'url(octant-asset:after-cr)'">D</button>`,
          `<button onclick="&#47;&#47; on click&NewLine;this.style.backgroundImage = 'url(octant-asset:after-newline)'">E</button>`,
          `<button onclick="&#47;&#47; on click&#10this.style.backgroundImage = 'url(octant-asset:after-bare-reference)'">F</button>`,
        ].join(""),
        "html",
      ),
    ).toEqual(["after-cr", "after-newline", "after-bare-reference"]);
    // Text-only elements hold text, not markup.
    expect(
      drawn(
        '<textarea><img src="octant-asset:in-textarea"></textarea><xmp><img src="octant-asset:in-xmp"></xmp><img src="octant-asset:after">',
        "html",
      ),
    ).toEqual(["after"]);
    expect(drawn('<svg><title/></svg><img src="octant-asset:after-svg">', "html")).toEqual([
      "after-svg",
    ]);
    // HTML ignores a self-closing marker on a stylesheet.
    expect(
      drawn(
        "<style/>.a{background:url(octant-asset:style-self-closed)}</style><style data-base=/assets/>.b{background:url(octant-asset:style-slash-value)}</style>",
        "html",
      ),
    ).toEqual(["style-self-closed", "style-slash-value"]);
  });

  it("does not draw a reference written as text or in an attribute that loads no image", () => {
    expect(
      drawn(
        [
          '<p>Example: src="octant-asset:in-text"</p>',
          '<img alt="Example: src=octant-asset:in-alt" src="octant-asset:shown">',
          '<a title="url(octant-asset:in-title)" href="#home">Home</a>',
          // A backslash does not escape a quote in HTML: the comment after this still hides.
          '<p title="C:\\">Drive</p><!-- <img src=octant-asset:old> -->',
          // A custom element named like a script holds HTML.
          '<script-preview><code>// Example</code><img src="octant-asset:in-custom"></script-preview>',
        ].join(""),
        "html",
      ),
    ).toEqual(["shown", "in-custom"]);
    // A running design's event handler is script, and its references draw.
    expect(
      drawn(
        `<button onclick="this.style.backgroundImage='url(octant-asset:on-click)' /* url(octant-asset:old) */">Go</button>`,
        "html",
      ),
    ).toEqual(["on-click"]);
    // The browser decodes a handler's character references before running it.
    expect(
      drawn(
        [
          `<button onclick="this.title = &quot;https://example.com&quot;; this.style.backgroundImage = 'url(octant-asset:after-string)'">A</button>`,
          `<button onclick="this.title = &quot;It's ready&quot;; /* url(octant-asset:in-comment) */">B</button>`,
        ].join(""),
        "html",
      ),
    ).toEqual(["after-string"]);
  });
});

describe("workspace frame theme style tags", () => {
  it("provides every frame theme token for both dark and light defaults", () => {
    for (const scheme of ["dark", "light"] as const) {
      const theme = defaultWorkspaceFrameTheme(scheme);
      expect(theme.scheme).toBe(scheme);
      const names = new Set(theme.tokens.map(([name]) => name));
      for (const token of DESIGN_FRAME_THEME_TOKENS) {
        if (DESIGN_FRAME_OPTIONAL_THEME_TOKENS.has(token)) {
          expect(names.has(token), `${scheme} defines optional ${token}`).toBe(false);
          continue;
        }
        expect(names.has(token), `${scheme} missing ${token}`).toBe(true);
      }
    }
  });

  it("emits semantic visual aliases, transparent document root, optional 8px gutter, and strips unsafe values", () => {
    const css = renderWorkspaceThemeStyleTags(
      {
        scheme: "dark",
        tokens: [
          ...defaultWorkspaceFrameTheme("dark").tokens,
          ["--oct-bg", "red; } body { display: none"],
          ["--not-a-kit-token", "#123456"],
        ],
      },
      { transparentRoot: true, inlineVisualGutter: true },
    );
    expect(css).toContain("color-scheme: dark;");
    expect(css).toContain("--background: var(--oct-bg);");
    expect(css).toContain("--foreground: var(--oct-fg);");
    expect(css).toContain("--card: var(--oct-surface);");
    expect(css).toContain("--primary: var(--oct-accent);");
    expect(css).toContain("--chart-1: var(--oct-series-1);");
    expect(css).toContain("background: transparent;");
    expect(css).toContain("padding: 8px;");
    expect(css).not.toContain("red; }");
    expect(css).not.toContain("--not-a-kit-token");
  });
});
